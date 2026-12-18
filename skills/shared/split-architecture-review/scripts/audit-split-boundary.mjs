#!/usr/bin/env node

import cp from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  '.next',
  '.nuxt',
  '.svelte-kit',
  '.output',
  '.turbo',
  '.local',
  'coverage',
  '.venv',
  '__pycache__',
])

const SECURITY_HEADERS = new Set([
  'referrer-policy',
  'x-content-type-options',
  'x-frame-options',
  'content-security-policy',
  'content-security-policy-report-only',
  'strict-transport-security',
  'permissions-policy',
  'cross-origin-opener-policy',
  'cross-origin-embedder-policy',
  'cross-origin-resource-policy',
])

const TEST_PATH_RE = /(?:^|\/)(?:__tests__|__mocks__|test|tests|test-utils|e2e|fixtures?)\/|\.(?:spec|test|stories)\.[cm]?[jt]sx?$/
const CODE_EXT_RE = /\.[cm]?[jt]sx?$/
const RAW_BUILD_CMD_RE = /\b(?:vite\s+build|rolldown\b|tsup\b|esbuild\b|next\s+build|tsc\s+-b|tsc\b(?!.*--noEmit))/

function usage() {
  console.log(`Usage:
  node audit-split-boundary.mjs <repo-root> [--base <git-ref>] [--scope <subdir>...] [--json] [--help]

Read-only preflight audit for architecture splits, framework migrations, and reverse-proxy boundaries.

Deterministic findings:
  NGINX_HEADER_DROP              Child location add_header drops inherited parent security headers
  NGINX_MISSING_ALWAYS           Security add_header omits 'always' (dropped on 4xx/5xx responses)
  HTML_BLOCKING_EXTERNAL_RESOURCE  Render-blocking external stylesheet or synchronous external script
  PACKAGE_MISSING_SIDE_EFFECTS   Workspace package exposes exports/entry without 'sideEffects'
  CATALOG_DRIFT                  Workspace package pins raw version for a pnpm catalog: dependency
  INTERNAL_STAR_BARREL           Pure 'export *' barrel file outside published package root entrypoints

Manual inspection candidates:
  DOCKERFILE_RAW_BUILD_BYPASS    Dockerfile runs raw bundler command instead of package build/typecheck script
  BACKEND_SHUTDOWN_CHECK         Standalone server entrypoint missing SIGTERM/SIGINT or DB pool close signal`)
}

function toPosix(p) {
  return p.split(path.sep).join('/')
}

function parseArgs(argv) {
  const positional = []
  let baseRef = null
  const scopes = []
  let asJson = false

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--help' || arg === '-h') return { help: true }
    if (arg === '--base') {
      baseRef = argv[++i]
      if (!baseRef) throw new Error('--base requires a Git ref')
    } else if (arg === '--scope') {
      const s = argv[++i]
      if (!s) throw new Error('--scope requires a path')
      scopes.push(s)
    } else if (arg === '--json') {
      asJson = true
    } else if (arg.startsWith('-')) {
      throw new Error(`Unknown option: ${arg}`)
    } else {
      positional.push(arg)
    }
  }

  if (positional.length !== 1) {
    throw new Error('Expected exactly one <repo-root> argument.')
  }

  return {
    help: false,
    root: fs.realpathSync(path.resolve(positional[0])),
    baseRef,
    scopes,
    asJson,
  }
}

function walkFiles(root, requestedScopes) {
  const scopes = requestedScopes.length
    ? requestedScopes.map((s) => {
        const rel = toPosix(path.relative(root, path.resolve(root, s)))
        return rel === '' ? '.' : rel
      })
    : ['.']

  let files = null
  const gitCheck = cp.spawnSync('git', ['rev-parse', '--is-inside-work-tree'], {
    cwd: root,
    encoding: 'utf8',
  })
  if (gitCheck.status === 0 && gitCheck.stdout.trim() === 'true') {
    const res = cp.spawnSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z', '--', ...scopes], {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    })
    if (res.status === 0) {
      files = res.stdout.split('\0').filter(Boolean)
    }
  }

  if (files === null) {
    files = []
    const walk = (absDir) => {
      for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
        if (entry.isDirectory()) {
          if (IGNORED_DIRS.has(entry.name)) continue
          walk(path.join(absDir, entry.name))
        } else if (entry.isFile()) {
          files.push(toPosix(path.relative(root, path.join(absDir, entry.name))))
        }
      }
    }
    for (const scope of scopes) {
      const abs = path.resolve(root, scope)
      if (!fs.existsSync(abs)) continue
      const stat = fs.statSync(abs)
      if (stat.isFile()) files.push(toPosix(path.relative(root, abs)))
      else if (stat.isDirectory()) walk(abs)
    }
  }

  return [...new Set(files)]
    .filter((rel) => {
      const parts = rel.split('/')
      if (parts.some((p) => IGNORED_DIRS.has(p))) return false
      const abs = path.join(root, rel)
      return fs.existsSync(abs) && fs.statSync(abs).isFile()
    })
    .sort()
}

function getChangedFilesVsBase(root, baseRef) {
  if (!baseRef) return null
  const diffRes = cp.spawnSync('git', ['diff', '--name-only', '-z', `${baseRef}...HEAD`], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
  })
  if (diffRes.status !== 0) {
    throw new Error(`git diff against '${baseRef}' failed: ${(diffRes.stderr || '').trim()}`)
  }
  const changed = new Set(diffRes.stdout.split('\0').filter(Boolean))
  const statusRes = cp.spawnSync('git', ['status', '--porcelain=v1', '-z'], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
  })
  if (statusRes.status === 0) {
    for (const entry of statusRes.stdout.split('\0')) {
      if (entry.length > 3) changed.add(entry.slice(3))
    }
  }
  return changed
}

// --- 1. Nginx tokenizer and block parser ---

function tokenizeNginx(text) {
  const tokens = []
  let i = 0
  let line = 1

  while (i < text.length) {
    const ch = text[i]
    if (ch === '\n') {
      line += 1
      i += 1
      continue
    }
    if (/\s/.test(ch)) {
      i += 1
      continue
    }
    if (ch === '#') {
      while (i < text.length && text[i] !== '\n') i += 1
      continue
    }
    if (ch === '{' || ch === '}' || ch === ';') {
      tokens.push({ type: ch, value: ch, line })
      i += 1
      continue
    }
    if (ch === '"' || ch === "'") {
      const quote = ch
      const startLine = line
      let value = ''
      i += 1
      while (i < text.length && text[i] !== quote) {
        if (text[i] === '\\' && i + 1 < text.length) {
          i += 1
          if (text[i] === '\n') line += 1
          value += text[i]
          i += 1
        } else {
          if (text[i] === '\n') line += 1
          value += text[i]
          i += 1
        }
      }
      if (i < text.length) i += 1
      tokens.push({ type: 'word', value, line: startLine })
      continue
    }
    const startLine = line
    let value = ''
    while (i < text.length && !/[\s{};#]/.test(text[i])) {
      value += text[i]
      i += 1
    }
    tokens.push({ type: 'word', value, line: startLine })
  }
  return tokens
}

function parseNginxBlocks(tokens) {
  let idx = 0

  function parseBlock(name, args, line) {
    const node = { name, args, line, directives: [], children: [] }
    let current = []
    let stmtLine = line

    while (idx < tokens.length) {
      const tok = tokens[idx++]
      if (tok.type === '}') {
        break
      }
      if (tok.type === ';') {
        if (current.length > 0) {
          node.directives.push({ name: current[0], args: current.slice(1), line: stmtLine })
          current = []
        }
        continue
      }
      if (tok.type === '{') {
        const blockName = current[0] || ''
        const blockArgs = current.slice(1)
        const child = parseBlock(blockName, blockArgs, stmtLine)
        node.children.push(child)
        current = []
        continue
      }
      if (current.length === 0) stmtLine = tok.line
      current.push(tok.value)
    }
    return node
  }

  return parseBlock('<root>', [], 1)
}

function checkNginxFile(file, text, findings, rootDir) {
  const rootBlock = parseNginxBlocks(tokenizeNginx(text))

  const collectIncludedSecurityHeaders = (block, seen) => {
    const found = new Set()
    let hasUnresolvedInclude = false
    for (const d of block.directives) {
      if (d.name !== 'include' || d.args.length === 0) continue
      const target = d.args[0]
      const candidatePath = path.resolve(rootDir, path.posix.dirname(file), target)
      if (!target.includes('*') && fs.existsSync(candidatePath) && fs.statSync(candidatePath).isFile()) {
        if (seen.has(candidatePath)) continue
        seen.add(candidatePath)
        const subBlock = parseNginxBlocks(tokenizeNginx(fs.readFileSync(candidatePath, 'utf8')))
        for (const subDir of subBlock.directives) {
          if (subDir.name === 'add_header' && subDir.args.length >= 2) {
            const h = subDir.args[0].toLowerCase()
            if (SECURITY_HEADERS.has(h)) found.add(h)
          }
        }
      } else {
        hasUnresolvedInclude = true
      }
    }
    return { found, hasUnresolvedInclude }
  }

  const inspectBlock = (block, inheritedSecHeaders) => {
    const ownAddHeaders = block.directives.filter((d) => d.name === 'add_header' && d.args.length >= 2)
    const ownHeaderNames = new Set()

    for (const d of ownAddHeaders) {
      const headerLower = d.args[0].toLowerCase()
      ownHeaderNames.add(headerLower)
      const hasAlways = d.args.at(-1)?.toLowerCase() === 'always'
      if (SECURITY_HEADERS.has(headerLower) && !hasAlways) {
        findings.push({
          rule: 'NGINX_MISSING_ALWAYS',
          kind: 'deterministic',
          severity: 'high',
          file,
          line: d.line,
          detail: `add_header ${d.args[0]} omits 'always' and will be dropped on 4xx/5xx responses`,
        })
      }
    }

    const { found: includedSecHeaders, hasUnresolvedInclude } = collectIncludedSecurityHeaders(block, new Set())
    for (const h of includedSecHeaders) ownHeaderNames.add(h)

    if (block.name === 'location' && ownAddHeaders.length > 0 && inheritedSecHeaders.size > 0) {
      const dropped = [...inheritedSecHeaders].filter((h) => !ownHeaderNames.has(h)).sort()
      if (dropped.length > 0) {
        findings.push({
          rule: 'NGINX_HEADER_DROP',
          kind: hasUnresolvedInclude ? 'candidate' : 'deterministic',
          severity: 'high',
          file,
          line: ownAddHeaders[0].line,
          detail: hasUnresolvedInclude
            ? `location ${block.args.join(' ')} defines add_header alongside an unresolved include — verify included snippet re-declares: ${dropped.join(', ')}`
            : `location ${block.args.join(' ')} defines add_header and silently drops inherited parent security header(s): ${dropped.join(', ')}`,
        })
      }
    }

    const nextInherited = new Set(ownAddHeaders.length > 0 ? [] : inheritedSecHeaders)
    for (const h of ownHeaderNames) {
      if (SECURITY_HEADERS.has(h)) nextInherited.add(h)
    }

    for (const child of block.children) {
      inspectBlock(child, nextInherited)
    }
  }

  inspectBlock(rootBlock, new Set())
}

// --- 2. SPA HTML blocking external resources ---

function getLineNumber(text, index) {
  let line = 1
  for (let i = 0; i < index && i < text.length; i += 1) {
    if (text[i] === '\n') line += 1
  }
  return line
}

function stripHtmlComments(text) {
  return text.replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, ' '))
}

function checkHtmlFile(file, rawText, findings) {
  const text = stripHtmlComments(rawText)

  const linkRe = /<link\b([^>]*?)>/gi
  for (const match of text.matchAll(linkRe)) {
    const attrs = match[1]
    const rel = attrs.match(/\brel\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i)
    const href = attrs.match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i)
    const relVal = (rel?.[1] || rel?.[2] || rel?.[3] || '').toLowerCase()
    const hrefVal = href?.[1] || href?.[2] || href?.[3] || ''
    const isMediaPrint = /\bmedia\s*=\s*(?:"print"|'print'|print\b)/i.test(attrs)

    if (
      relVal.split(/\s+/).includes('stylesheet') &&
      /^(?:https?:)?\/\//i.test(hrefVal) &&
      !isMediaPrint
    ) {
      findings.push({
        rule: 'HTML_BLOCKING_EXTERNAL_RESOURCE',
        kind: 'deterministic',
        severity: 'high',
        file,
        line: getLineNumber(text, match.index),
        detail: `Render-blocking external stylesheet in HTML entrypoint: ${hrefVal}`,
      })
    }
  }

  const scriptRe = /<script\b([^>]*?)>/gi
  for (const match of text.matchAll(scriptRe)) {
    const attrs = match[1]
    const src = attrs.match(/\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i)
    const srcVal = src?.[1] || src?.[2] || src?.[3] || ''
    if (!/^(?:https?:)?\/\//i.test(srcVal)) continue
    const isAsyncOrDefer = /\b(?:async|defer)\b/i.test(attrs)
    const isModule = /\btype\s*=\s*(?:"module"|'module'|module\b)/i.test(attrs)
    if (!isAsyncOrDefer && !isModule) {
      findings.push({
        rule: 'HTML_BLOCKING_EXTERNAL_RESOURCE',
        kind: 'deterministic',
        severity: 'high',
        file,
        line: getLineNumber(text, match.index),
        detail: `Synchronous external <script> without async/defer: ${srcVal}`,
      })
    }
  }
}

// --- 3. Dockerfile vs package.json build parity ---

function parseDockerfileInstructions(text) {
  const lines = text.split(/\r?\n/)
  const instructions = []
  let acc = ''
  let startLine = 0

  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i]
    const trimmed = raw.trim()
    if (!acc && (!trimmed || trimmed.startsWith('#'))) continue
    if (!acc) startLine = i + 1
    if (trimmed.startsWith('#')) continue
    if (trimmed.endsWith('\\')) {
      acc += `${trimmed.slice(0, -1)} `
    } else {
      acc += trimmed
      const m = acc.match(/^([A-Za-z]+)\s+([\s\S]+)$/)
      if (m) {
        instructions.push({ keyword: m[1].toUpperCase(), rest: m[2].trim(), line: startLine })
      }
      acc = ''
    }
  }
  return instructions
}

function checkDockerfile(file, text, pkgSummaries, findings) {
  const instructions = parseDockerfileInstructions(text)
  const hasRichBuildOrTypecheck = pkgSummaries.some(
    (p) => Boolean(p.scripts?.typecheck) || (p.scripts?.build && p.scripts.build.includes('&&')),
  )

  for (const inst of instructions) {
    if (inst.keyword !== 'RUN') continue
    if (RAW_BUILD_CMD_RE.test(inst.rest) && hasRichBuildOrTypecheck) {
      findings.push({
        rule: 'DOCKERFILE_RAW_BUILD_BYPASS',
        kind: 'candidate',
        severity: 'medium',
        file,
        line: inst.line,
        detail: `Dockerfile RUN invokes raw build command ('${inst.rest.slice(0, 90)}') while workspace package.json defines typecheck/chained build scripts — verify no gate is bypassed`,
      })
    }
  }
}

// --- 4. Package boundaries, pnpm catalog: drift, internal export * barrels ---

function parsePnpmCatalogDeps(yamlText) {
  const catalogNames = new Set()
  const lines = yamlText.split(/\r?\n/)
  let mode = null // 'catalog' | 'catalogs'
  let baseIndent = -1

  for (const raw of lines) {
    if (!raw.trim() || raw.trim().startsWith('#')) continue
    const indent = raw.match(/^(\s*)/)[1].length
    const trimmed = raw.trim()

    if (indent === 0) {
      if (trimmed === 'catalog:') {
        mode = 'catalog'
        baseIndent = 0
      } else if (trimmed === 'catalogs:') {
        mode = 'catalogs'
        baseIndent = 0
      } else {
        mode = null
      }
      continue
    }

    if (mode === 'catalog' && indent > baseIndent) {
      const m = trimmed.match(/^(['"]?)(@?[^:'"\s]+)\1\s*:\s*\S/)
      if (m) catalogNames.add(m[2])
    } else if (mode === 'catalogs' && indent >= 4) {
      const m = trimmed.match(/^(['"]?)(@?[^:'"\s]+)\1\s*:\s*\S/)
      if (m) catalogNames.add(m[2])
    }
  }
  return catalogNames
}

function collectPackageEntrypoints(pkgDir, pkg) {
  const entries = new Set()
  const addTarget = (val) => {
    if (typeof val === 'string') {
      entries.add(toPosix(path.posix.normalize(path.posix.join(pkgDir, val))))
    } else if (val && typeof val === 'object') {
      for (const v of Object.values(val)) addTarget(v)
    }
  }
  addTarget(pkg.main)
  addTarget(pkg.module)
  addTarget(pkg.exports)
  return entries
}

function isPureStarBarrel(text) {
  const stripped = text
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n]*/g, '')
    .trim()
  if (!stripped) return false

  const stmtRe = /\s*(?:(export\s+\*\s+(?:as\s+[A-Za-z_$][\w$]*\s+)?from\s+['"][^'"]+['"])|(export\s+(?:type\s+)?\{[\s\S]*?\}\s+from\s+['"][^'"]+['"]))\s*;?/y
  let pos = 0
  let starCount = 0
  while (pos < stripped.length) {
    stmtRe.lastIndex = pos
    const m = stmtRe.exec(stripped)
    if (!m) return false
    if (m[1]) starCount += 1
    pos = stmtRe.lastIndex
  }
  return starCount > 0
}

// --- 5. Standalone backend shutdown candidate check ---

function checkBackendShutdown(file, text, findings) {
  if (TEST_PATH_RE.test(file)) return
  const base = path.posix.basename(file)
  if (!/(?:^|[-_.])(?:server|index|main|app|worker)\.[cm]?[jt]sx?$/i.test(base)) return

  const listenMatch = text.match(/\b(?:serve|createServer|createHTTPServer)\s*\(|\.(?:listen)\s*\(|(?:Bun|Deno)\.serve\s*\(/)
  if (!listenMatch) return

  const hasSignalHandler = /\b(?:SIGTERM|SIGINT)\b/.test(text)
  const mentionsDb = /\b(?:Pool|createPool|postgres|drizzle|PrismaClient|pg|mysql2|kysely)\b/.test(text)
  const hasDbPoolClose =
    /\b(?:pool|db|sql|client|prisma|dbPool|pgPool|connection|conn)\s*\.\s*(?:end|close|destroy|\$disconnect)\s*\(|\b(?:close|shutdown|destroy|end)(?:Db|Database|Pool|Sql|Connection)\w*\s*\(/i.test(
      text,
    )
  const line = getLineNumber(text, listenMatch.index)

  if (!hasSignalHandler) {
    findings.push({
      rule: 'BACKEND_SHUTDOWN_CHECK',
      kind: 'candidate',
      severity: 'medium',
      file,
      line,
      detail: 'Standalone server entrypoint starts a listener without an explicit SIGTERM/SIGINT handler in this file — verify graceful HTTP drain and DB pool cleanup',
    })
  } else if (mentionsDb && !hasDbPoolClose) {
    findings.push({
      rule: 'BACKEND_SHUTDOWN_CHECK',
      kind: 'candidate',
      severity: 'medium',
      file,
      line,
      detail: 'Server entrypoint handles SIGTERM/SIGINT and references a database client without a visible DB pool close (.end()/.close()/$disconnect()) in this file — verify DB pool termination',
    })
  }
}

function runAudit(opts) {
  const files = walkFiles(opts.root, opts.scopes)
  const changedVsBase = getChangedFilesVsBase(opts.root, opts.baseRef)
  const findings = []

  const workspaceYamlPath = path.join(opts.root, 'pnpm-workspace.yaml')
  const catalogDeps = fs.existsSync(workspaceYamlPath)
    ? parsePnpmCatalogDeps(fs.readFileSync(workspaceYamlPath, 'utf8'))
    : new Set()

  const pkgSummaries = []
  const declaredPkgEntries = new Set()

  for (const file of files) {
    if (path.posix.basename(file) !== 'package.json') continue
    let pkg
    try {
      pkg = JSON.parse(fs.readFileSync(path.join(opts.root, file), 'utf8'))
    } catch {
      continue
    }
    const pkgDir = path.posix.dirname(file)
    pkgSummaries.push({ file, pkgDir, scripts: pkg.scripts || {} })
    for (const entry of collectPackageEntrypoints(pkgDir, pkg)) {
      declaredPkgEntries.add(entry)
    }

    const isWorkspacePkg = pkgDir !== '.' && (pkg.exports || pkg.main || pkg.module)
    if (isWorkspacePkg && pkg.sideEffects === undefined) {
      findings.push({
        rule: 'PACKAGE_MISSING_SIDE_EFFECTS',
        kind: 'deterministic',
        severity: 'low',
        file,
        line: 1,
        detail: `Workspace package '${pkg.name || pkgDir}' defines exports/entry without declaring 'sideEffects'`,
      })
    }

    if (catalogDeps.size > 0) {
      for (const section of ['dependencies', 'devDependencies']) {
        const deps = pkg[section]
        if (!deps || typeof deps !== 'object') continue
        for (const [depName, depVer] of Object.entries(deps)) {
          if (
            catalogDeps.has(depName) &&
            typeof depVer === 'string' &&
            !depVer.startsWith('catalog:') &&
            !depVer.startsWith('workspace:')
          ) {
            findings.push({
              rule: 'CATALOG_DRIFT',
              kind: 'deterministic',
              severity: 'low',
              file,
              line: 1,
              detail: `${section}.${depName} is pinned to '${depVer}' instead of 'catalog:' (defined in pnpm-workspace.yaml)`,
            })
          }
        }
      }
    }
  }

  for (const file of files) {
    const base = path.posix.basename(file)
    const abs = path.join(opts.root, file)

    if (/nginx.*\.conf$/i.test(base) || (/(?:^|\/)nginx\//i.test(file) && base.endsWith('.conf'))) {
      checkNginxFile(file, fs.readFileSync(abs, 'utf8'), findings, opts.root)
    }

    if (base.endsWith('.html') && !TEST_PATH_RE.test(file)) {
      checkHtmlFile(file, fs.readFileSync(abs, 'utf8'), findings)
    }

    if (/^Dockerfile(?:\..+)?$/i.test(base) || /\.dockerfile$/i.test(base)) {
      checkDockerfile(file, fs.readFileSync(abs, 'utf8'), pkgSummaries, findings)
    }

    if (CODE_EXT_RE.test(file) && !file.endsWith('.d.ts') && !TEST_PATH_RE.test(file)) {
      const text = fs.readFileSync(abs, 'utf8')
      if (/^index\.[cm]?[jt]sx?$/.test(base) && !declaredPkgEntries.has(file) && isPureStarBarrel(text)) {
        findings.push({
          rule: 'INTERNAL_STAR_BARREL',
          kind: 'deterministic',
          severity: 'low',
          file,
          line: 1,
          detail: "Internal pure 'export *' barrel file outside declared package root entrypoints",
        })
      }
      checkBackendShutdown(file, text, findings)
    }
  }

  for (const f of findings) {
    if (changedVsBase) {
      f.attribution = changedVsBase.has(f.file) ? 'changed-in-branch' : 'untouched-vs-base'
    } else {
      f.attribution = 'unverified'
    }
  }

  findings.sort(
    (a, b) =>
      (a.kind === b.kind ? 0 : a.kind === 'deterministic' ? -1 : 1) ||
      a.file.localeCompare(b.file) ||
      a.line - b.line ||
      a.rule.localeCompare(b.rule),
  )

  const summary = {
    filesScanned: files.length,
    baseRef: opts.baseRef,
    deterministicCount: findings.filter((f) => f.kind === 'deterministic').length,
    candidateCount: findings.filter((f) => f.kind === 'candidate').length,
    byRule: findings.reduce((acc, f) => {
      acc[f.rule] = (acc[f.rule] || 0) + 1
      return acc
    }, {}),
  }

  return {
    schema: 'split-architecture-review-v1',
    root: opts.root,
    summary,
    findings,
  }
}

function main() {
  const opts = parseArgs(process.argv.slice(2))
  if (opts.help) {
    usage()
    return
  }

  const report = runAudit(opts)
  if (opts.asJson) {
    console.log(JSON.stringify(report, null, 2))
    return
  }

  const { summary, findings } = report
  console.log(
    `Scanned ${summary.filesScanned} files (${summary.deterministicCount} deterministic findings, ${summary.candidateCount} manual candidates)${summary.baseRef ? ` [base=${summary.baseRef}]` : ''}`,
  )

  if (findings.length === 0) {
    console.log('No split-boundary findings or candidates detected.')
    return
  }

  for (const group of ['deterministic', 'candidate']) {
    const items = findings.filter((f) => f.kind === group)
    if (items.length === 0) continue
    console.log(`\n${group === 'deterministic' ? 'Deterministic findings' : 'Manual inspection candidates'} (${items.length}):`)
    for (const item of items) {
      const attr = item.attribution !== 'unverified' ? ` [${item.attribution}]` : ''
      console.log(`  [${item.rule}/${item.severity}]${attr} ${item.file}:${item.line} — ${item.detail}`)
    }
  }
}

try {
  main()
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err))
  process.exit(2)
}
