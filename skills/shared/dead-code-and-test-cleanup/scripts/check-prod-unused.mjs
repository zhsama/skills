#!/usr/bin/env node

import cp from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'

const DEFAULT_IGNORE_PATTERNS = [
  '**/__tests__/**',
  '**/__mocks__/**',
  '**/*.spec.*',
  '**/*.test.*',
  '**/*.stories.*',
  '**/*.d.ts',
  'dist/**',
  '.next/**',
  'coverage/**',
  'node_modules/**',
]

function usage() {
  console.log(`Usage:
  node check-prod-unused.mjs <repo-root> [options]

Options:
  --cwd <subdir>              Subdirectory to lint (relative to repo-root; defaults to repo-root)
  --workspace <name>          Workspace passed to knip (--workspace <name>)
  --linter <auto|oxlint|eslint>  Linter engine for single-rule no-unused-vars (default: auto)
  --knip-bin <path>           Explicit knip executable
  --linter-bin <path>         Explicit oxlint or eslint executable
  --ignore <glob>             Extra ignore pattern for unused-vars scan (repeatable)
  --help                      Show this help

Mechanism:
  1. Verifies the git worktree is completely clean.
  2. Runs "knip --production --fix" to strip "export" from symbols unused in production.
  3. Runs an isolated single-rule "no-unused-vars: error" scan (ignoring tests).
  4. Always restores the git worktree in finally.`)
}

function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = cp.spawn(command, args, {
      cwd: options.cwd,
      env: process.env,
      shell: false,
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk) => {
      stdout += chunk
    })
    child.stderr.on('data', (chunk) => {
      stderr += chunk
    })
    child.on('error', reject)
    child.on('close', (status) => resolve({ status, stdout, stderr }))
  })
}

function findLocalBin(name, dirs) {
  const suffix = process.platform === 'win32' ? '.cmd' : ''
  for (const dir of dirs) {
    const candidate = path.join(dir, 'node_modules', '.bin', `${name}${suffix}`)
    if (fs.existsSync(candidate)) return candidate
  }
  return null
}

function findBundledOxlint(dirs) {
  for (const dir of dirs) {
    try {
      const req = createRequire(path.join(dir, 'package.json'))
      const vpEntry = fs.realpathSync(req.resolve('vite-plus'))
      const vpReq = createRequire(vpEntry)
      const pkgPath = vpReq.resolve('oxlint/package.json')
      const manifest = vpReq(pkgPath)
      const relBin = typeof manifest.bin === 'string' ? manifest.bin : manifest.bin?.oxlint
      if (relBin) return { command: process.execPath, prefixArgs: [path.resolve(path.dirname(pkgPath), relBin)] }
    } catch {
      // vite-plus not installed in this directory
    }
  }
  return null
}

function resolveKnip(explicitBin, dirs) {
  if (explicitBin) return { command: explicitBin, prefixArgs: [] }
  const local = findLocalBin('knip', dirs)
  if (local) return { command: local, prefixArgs: [] }
  return { command: 'knip', prefixArgs: [] }
}

function resolveLinter(mode, explicitBin, dirs) {
  if (explicitBin) {
    const guessed =
      mode !== 'auto'
        ? mode
        : path.basename(explicitBin).toLowerCase().includes('eslint')
          ? 'eslint'
          : 'oxlint'
    return { kind: guessed, command: explicitBin, prefixArgs: [] }
  }

  if (mode === 'auto' || mode === 'oxlint') {
    const bundled = findBundledOxlint(dirs)
    if (bundled) return { kind: 'oxlint', ...bundled }
    const localOxlint = findLocalBin('oxlint', dirs)
    if (localOxlint) return { kind: 'oxlint', command: localOxlint, prefixArgs: [] }
    if (mode === 'oxlint') return { kind: 'oxlint', command: 'oxlint', prefixArgs: [] }
  }

  if (mode === 'auto' || mode === 'eslint') {
    const localEslint = findLocalBin('eslint', dirs)
    if (localEslint) return { kind: 'eslint', command: localEslint, prefixArgs: [] }
    if (mode === 'eslint') return { kind: 'eslint', command: 'eslint', prefixArgs: [] }
  }

  throw new Error('Could not find oxlint or eslint in target project. Install one or pass --linter-bin.')
}

function parseJsonFromOutput(stdout, label) {
  const objIdx = stdout.indexOf('{')
  const arrIdx = stdout.indexOf('[')
  const starts = [objIdx, arrIdx].filter((i) => i !== -1)
  if (starts.length === 0) {
    throw new Error(`${label} produced no JSON output.`)
  }
  return JSON.parse(stdout.slice(Math.min(...starts)))
}

async function runOxlintUnused(linter, targetDir, tmpDir, ignorePatterns) {
  const cfgPath = path.join(tmpDir, 'oxlint.unused.json')
  fs.writeFileSync(
    cfgPath,
    `${JSON.stringify(
      {
        plugins: [],
        categories: {
          correctness: 'off',
          suspicious: 'off',
          pedantic: 'off',
          perf: 'off',
          style: 'off',
          restriction: 'off',
          nursery: 'off',
        },
        rules: {
          'no-unused-vars': 'error',
        },
      },
      null,
      2,
    )}\n`,
    'utf8',
  )

  const args = [
    ...linter.prefixArgs,
    '--config',
    cfgPath,
    ...ignorePatterns.flatMap((p) => ['--ignore-pattern', p]),
    '--format',
    'json',
    '.',
  ]
  const res = await run(linter.command, args, { cwd: targetDir })
  let parsed
  try {
    parsed = parseJsonFromOutput(res.stdout, 'oxlint')
  } catch {
    process.stdout.write(res.stdout)
    process.stderr.write(res.stderr)
    throw new Error(`oxlint unused check failed (exit ${res.status}).`)
  }

  const diagnostics = (parsed.diagnostics ?? []).map((d) => {
    const label = d.labels?.[0]
    const rawFile = label?.file ?? d.filename
    const rel = rawFile
      ? path.relative(targetDir, path.isAbsolute(rawFile) ? rawFile : path.join(targetDir, rawFile))
      : '<unknown>'
    const span = label?.span ? `:${label.span.line}:${label.span.column}` : ''
    return `${rel}${span} ${d.code ?? ''} ${d.message ?? ''}`.trim()
  })

  if (res.status !== 0 && diagnostics.length === 0) {
    process.stdout.write(res.stdout)
    process.stderr.write(res.stderr)
    throw new Error(`oxlint exited with status ${res.status} without diagnostics.`)
  }
  return diagnostics
}

function findTsParserPath(dirs) {
  for (const dir of dirs) {
    try {
      const req = createRequire(path.join(dir, 'package.json'))
      return req.resolve('@typescript-eslint/parser')
    } catch {
      // try next
    }
  }
  return null
}

async function runEslintUnused(linter, targetDir, searchDirs, tmpDir, ignorePatterns) {
  const tsParser = findTsParserPath(searchDirs)
  const cfgPath = path.join(tmpDir, 'eslint.unused.mjs')
  const parserImport = tsParser
    ? `import { createRequire } from 'node:module'\nconst tsParser = createRequire(import.meta.url)(${JSON.stringify(tsParser)})\n`
    : ''
  const tsBlock = tsParser
    ? `{
    files: ['**/*.{ts,tsx,mts,cts}'],
    languageOptions: { parser: tsParser, parserOptions: { ecmaFeatures: { jsx: true } } },
    rules: { 'no-unused-vars': 'error' },
  },`
    : ''

  fs.writeFileSync(
    cfgPath,
    `${parserImport}export default [
  { ignores: ${JSON.stringify(ignorePatterns)} },
  {
    files: ['**/*.{js,jsx,mjs,cjs}'],
    languageOptions: { ecmaVersion: 'latest', sourceType: 'module', parserOptions: { ecmaFeatures: { jsx: true } } },
    rules: { 'no-unused-vars': 'error' },
  },
  ${tsBlock}
]\n`,
    'utf8',
  )

  const args = [
    ...linter.prefixArgs,
    '--no-config-lookup',
    '--config',
    cfgPath,
    '--format',
    'json',
    '.',
  ]
  const res = await run(linter.command, args, { cwd: targetDir })
  let parsed
  try {
    parsed = parseJsonFromOutput(res.stdout, 'eslint')
  } catch {
    process.stdout.write(res.stdout)
    process.stderr.write(res.stderr)
    throw new Error(`eslint unused check failed (exit ${res.status}).`)
  }

  const diagnostics = []
  for (const fileEntry of parsed) {
    const rel = path.relative(targetDir, fileEntry.filePath)
    for (const msg of fileEntry.messages ?? []) {
      diagnostics.push(`${rel}:${msg.line ?? 0}:${msg.column ?? 0} ${msg.ruleId ?? ''} ${msg.message}`.trim())
    }
  }
  if (res.status !== 0 && diagnostics.length === 0) {
    process.stdout.write(res.stdout)
    process.stderr.write(res.stderr)
    throw new Error(`eslint exited with status ${res.status} without diagnostics.`)
  }
  return diagnostics
}

function parseArgs(argv) {
  const positional = []
  let subCwd = null
  let workspace = null
  let linterMode = 'auto'
  let knipBin = null
  let linterBin = null
  const extraIgnores = []

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--help' || arg === '-h') return { help: true }
    if (arg === '--cwd') subCwd = argv[++i]
    else if (arg === '--workspace') workspace = argv[++i]
    else if (arg === '--linter') linterMode = argv[++i]
    else if (arg === '--knip-bin') knipBin = argv[++i]
    else if (arg === '--linter-bin') linterBin = argv[++i]
    else if (arg === '--ignore') extraIgnores.push(argv[++i])
    else if (arg.startsWith('-')) throw new Error(`Unknown option: ${arg}`)
    else positional.push(arg)
  }

  if (positional.length !== 1) {
    throw new Error('Expected exactly one <repo-root> argument.')
  }
  if (!['auto', 'oxlint', 'eslint'].includes(linterMode)) {
    throw new Error(`Invalid --linter '${linterMode}'. Expected auto, oxlint, or eslint.`)
  }

  return {
    help: false,
    repoRoot: fs.realpathSync(path.resolve(positional[0])),
    subCwd,
    workspace,
    linterMode,
    knipBin,
    linterBin,
    ignorePatterns: [...DEFAULT_IGNORE_PATTERNS, ...extraIgnores],
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2))
  if (opts.help) {
    usage()
    return
  }

  const targetDir = opts.subCwd ? path.resolve(opts.repoRoot, opts.subCwd) : opts.repoRoot
  const searchDirs = [...new Set([targetDir, opts.repoRoot])]

  // 1. Refuse to run on a dirty worktree so restore is strictly safe.
  const statusRes = await run('git', ['status', '--porcelain=v1'], { cwd: opts.repoRoot })
  if (statusRes.status !== 0) {
    process.stderr.write(statusRes.stderr)
    throw new Error('git status failed; <repo-root> must be a Git repository.')
  }
  if (statusRes.stdout.trim()) {
    console.error('Refusing to run knip --production --fix on a dirty git worktree.')
    console.error('Commit, stash, or clean your changes first:')
    console.error(statusRes.stdout.trim())
    process.exit(2)
  }

  const knip = resolveKnip(opts.knipBin, searchDirs)
  const linter = resolveLinter(opts.linterMode, opts.linterBin, searchDirs)
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'check-prod-unused-'))
  let shouldRestore = false
  let diagnostics = []

  try {
    shouldRestore = true
    const knipArgs = [...knip.prefixArgs]
    if (opts.workspace) knipArgs.push('--workspace', opts.workspace)
    knipArgs.push('--production', '--fix')

    console.log(`Running ${knip.command} ${knipArgs.join(' ')}...`)
    const knipRes = await run(knip.command, knipArgs, { cwd: opts.repoRoot })
    if (knipRes.status !== 0) {
      process.stdout.write(knipRes.stdout)
      process.stderr.write(knipRes.stderr)
      throw new Error(`knip --production --fix failed with exit code ${knipRes.status}.`)
    }

    console.log(`Running isolated ${linter.kind} no-unused-vars scan in ${path.relative(opts.repoRoot, targetDir) || '.'}...`)
    diagnostics =
      linter.kind === 'oxlint'
        ? await runOxlintUnused(linter, targetDir, tmpDir, opts.ignorePatterns)
        : await runEslintUnused(linter, targetDir, searchDirs, tmpDir, opts.ignorePatterns)
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
    if (shouldRestore) {
      console.log('Restoring git worktree...')
      const restoreRes = await run('git', ['restore', '--staged', '--worktree', '.'], { cwd: opts.repoRoot })
      if (restoreRes.status !== 0) {
        process.stderr.write(restoreRes.stderr)
        throw new Error('Failed to restore git worktree after knip --fix.')
      }
    }
  }

  if (diagnostics.length > 0) {
    console.error(`Found ${diagnostics.length} unused declaration(s) after knip --production --fix:`)
    console.error('Remove dead declarations; if referenced only by tests, remove those tests too.')
    for (const line of diagnostics) console.error(`  ${line}`)
    process.exit(1)
  }

  console.log('No unused production declarations remain after knip --production --fix.')
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err))
  process.exit(2)
})
