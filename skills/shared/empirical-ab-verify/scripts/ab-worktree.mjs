#!/usr/bin/env node

import cp from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'

const MANIFEST_SCHEMA = 'empirical-ab-verify-v1'

function usage() {
  console.log(`Usage:
  node ab-worktree.mjs setup <repo-root> --base <ref> --head <ref> --dir <tmp-dir> [--with-patch] [--json]
  node ab-worktree.mjs verify-clean <repo-root> --manifest <manifest.json> [--ports <p1,p2,...>] [--json]
  node ab-worktree.mjs teardown <repo-root> --manifest <manifest.json> [--json]

Manage isolated detached Git worktrees and verify clean teardown for live A/B verification.`)
}

function runGit(cwd, args) {
  const res = cp.spawnSync('git', args, {
    cwd,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
  })
  if (res.error) throw res.error
  return res
}

function assertGitRepo(repoRoot) {
  const res = runGit(repoRoot, ['rev-parse', '--is-inside-work-tree'])
  if (res.status !== 0 || res.stdout.trim() !== 'true') {
    throw new Error(`Not a Git work tree: ${repoRoot}`)
  }
}

function resolveCommit(repoRoot, ref) {
  const res = runGit(repoRoot, ['rev-parse', '--verify', `${ref}^{commit}`])
  if (res.status !== 0) {
    throw new Error(`Cannot resolve Git commit '${ref}': ${(res.stderr || '').trim()}`)
  }
  return res.stdout.trim()
}

function snapshotRepoState(repoRoot) {
  const headRes = runGit(repoRoot, ['rev-parse', 'HEAD'])
  if (headRes.status !== 0) {
    throw new Error(`Cannot read HEAD in ${repoRoot}: ${(headRes.stderr || '').trim()}`)
  }
  const statusRes = runGit(repoRoot, ['status', '--porcelain=v1'])
  if (statusRes.status !== 0) {
    throw new Error(`git status failed in ${repoRoot}: ${(statusRes.stderr || '').trim()}`)
  }
  return {
    headSha: headRes.stdout.trim(),
    statusPorcelain: statusRes.stdout,
  }
}

function resolveRealOrDeepest(targetPath) {
  let current = path.resolve(targetPath)
  const suffix = []
  while (!fs.existsSync(current)) {
    const parent = path.dirname(current)
    if (parent === current) break
    suffix.unshift(path.basename(current))
    current = parent
  }
  const realBase = fs.existsSync(current) ? fs.realpathSync(current) : current
  return path.join(realBase, ...suffix)
}

function isParentOrSame(candidateDir, targetDir) {
  const rel = path.relative(candidateDir, targetDir)
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))
}

function assertSafeWorkDir(workDir, repoRoot) {
  const normalizedWork = resolveRealOrDeepest(workDir)
  const normalizedRepo = resolveRealOrDeepest(repoRoot)
  const parsedRoot = path.parse(normalizedWork).root
  if (normalizedWork === parsedRoot) {
    throw new Error(`Refusing to use filesystem root as work directory: ${normalizedWork}`)
  }
  if (isParentOrSame(normalizedWork, normalizedRepo)) {
    throw new Error(`Refusing to use repo root or an ancestor of repo root as work directory: ${normalizedWork}`)
  }
}

function runSetup(argv) {
  const positional = []
  let baseRef = null
  let headRef = null
  let workDirRaw = null
  let withPatch = false
  let asJson = false

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--base') baseRef = argv[++i]
    else if (arg === '--head') headRef = argv[++i]
    else if (arg === '--dir') workDirRaw = argv[++i]
    else if (arg === '--with-patch') withPatch = true
    else if (arg === '--json') asJson = true
    else if (arg.startsWith('-')) throw new Error(`Unknown option: ${arg}`)
    else positional.push(arg)
  }

  if (positional.length !== 1) throw new Error('setup requires <repo-root>')
  if (!baseRef || !headRef || !workDirRaw) {
    throw new Error('setup requires --base <ref>, --head <ref>, and --dir <tmp-dir>')
  }

  const repoRoot = fs.realpathSync(path.resolve(positional[0]))
  assertGitRepo(repoRoot)

  const resolvedWorkDir = path.resolve(workDirRaw)
  assertSafeWorkDir(resolvedWorkDir, repoRoot)

  const baseSha = resolveCommit(repoRoot, baseRef)
  const headSha = resolveCommit(repoRoot, headRef)
  const preState = snapshotRepoState(repoRoot)

  if (fs.existsSync(resolvedWorkDir)) {
    const entries = fs.readdirSync(resolvedWorkDir)
    if (entries.length > 0) {
      throw new Error(`Target --dir already exists and is not empty: ${resolvedWorkDir}`)
    }
  } else {
    fs.mkdirSync(resolvedWorkDir, { recursive: true })
  }

  const workDir = fs.realpathSync(resolvedWorkDir)
  assertSafeWorkDir(workDir, repoRoot)

  const targets = [
    { name: 'base', ref: baseRef, sha: baseSha, dir: path.join(workDir, 'base') },
    { name: 'head', ref: headRef, sha: headSha, dir: path.join(workDir, 'head') },
  ]
  if (withPatch) {
    targets.push({ name: 'patch', ref: headRef, sha: headSha, dir: path.join(workDir, 'patch') })
  }

  const created = []
  try {
    for (const target of targets) {
      const addRes = runGit(repoRoot, ['worktree', 'add', '--detach', target.dir, target.sha])
      if (addRes.status !== 0) {
        throw new Error(`git worktree add failed for ${target.name}: ${(addRes.stderr || addRes.stdout).trim()}`)
      }
      created.push(target)
    }
    fs.mkdirSync(path.join(workDir, 'evidence'), { recursive: true })
  } catch (err) {
    for (const target of created.reverse()) {
      runGit(repoRoot, ['worktree', 'remove', '--force', target.dir])
    }
    runGit(repoRoot, ['worktree', 'prune'])
    throw err
  }

  const manifest = {
    schema: MANIFEST_SCHEMA,
    createdAt: new Date().toISOString(),
    repoRoot,
    workDir,
    evidenceDir: path.join(workDir, 'evidence'),
    preRunState: preState,
    worktrees: created,
  }

  const manifestPath = path.join(workDir, 'manifest.json')
  fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')

  const output = { ...manifest, manifestPath }
  if (asJson) {
    console.log(JSON.stringify(output, null, 2))
    return
  }

  console.log(`Created isolated A/B worktrees in ${workDir}`)
  for (const wt of created) {
    console.log(`  [${wt.name}] ${wt.sha.slice(0, 12)} -> ${wt.dir}`)
  }
  console.log(`Evidence dir: ${manifest.evidenceDir}`)
  console.log(`Manifest: ${manifestPath}`)
}

function loadManifest(manifestPathRaw, expectedRepoRoot) {
  const abs = path.resolve(manifestPathRaw)
  if (!fs.existsSync(abs)) {
    throw new Error(`Manifest file not found: ${abs}`)
  }
  const manifest = JSON.parse(fs.readFileSync(abs, 'utf8'))
  if (manifest.schema !== MANIFEST_SCHEMA) {
    throw new Error(`Unexpected manifest schema '${manifest.schema}'. Expected '${MANIFEST_SCHEMA}'.`)
  }
  if (manifest.repoRoot !== expectedRepoRoot) {
    throw new Error(`Manifest repoRoot mismatch: manifest='${manifest.repoRoot}' vs requested='${expectedRepoRoot}'`)
  }
  return manifest
}

function checkSingleHostPort(host, port, timeoutMs = 300) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port })
    let settled = false
    const done = (listening) => {
      if (settled) return
      settled = true
      socket.destroy()
      resolve(listening)
    }
    socket.setTimeout(timeoutMs)
    socket.once('connect', () => done(true))
    socket.once('timeout', () => done(false))
    socket.once('error', () => done(false))
  })
}

async function isPortListening(port) {
  const [v4, v6] = await Promise.all([
    checkSingleHostPort('127.0.0.1', port),
    checkSingleHostPort('::1', port),
  ])
  return v4 || v6
}

function parsePorts(raw) {
  if (!raw) return []
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => {
      const n = Number.parseInt(s, 10)
      if (!Number.isInteger(n) || n < 1 || n > 65535) {
        throw new Error(`Invalid port number: '${s}'`)
      }
      return n
    })
}

async function runVerifyClean(argv) {
  const positional = []
  let manifestPathRaw = null
  let portsRaw = null
  let asJson = false

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--manifest') manifestPathRaw = argv[++i]
    else if (arg === '--ports') portsRaw = argv[++i]
    else if (arg === '--json') asJson = true
    else if (arg.startsWith('-')) throw new Error(`Unknown option: ${arg}`)
    else positional.push(arg)
  }

  if (positional.length !== 1) throw new Error('verify-clean requires <repo-root>')
  if (!manifestPathRaw) throw new Error('verify-clean requires --manifest <manifest.json>')

  const repoRoot = fs.realpathSync(path.resolve(positional[0]))
  assertGitRepo(repoRoot)
  const manifest = loadManifest(manifestPathRaw, repoRoot)
  const currentState = snapshotRepoState(repoRoot)
  const ports = parsePorts(portsRaw)

  const activePorts = []
  for (const port of ports) {
    if (await isPortListening(port)) activePorts.push(port)
  }

  const headMatches = currentState.headSha === manifest.preRunState.headSha
  const statusMatches = currentState.statusPorcelain === manifest.preRunState.statusPorcelain
  const clean = headMatches && statusMatches && activePorts.length === 0

  const result = {
    repoRoot,
    clean,
    headMatches,
    statusMatches,
    expectedHead: manifest.preRunState.headSha,
    actualHead: currentState.headSha,
    checkedPorts: ports,
    activePorts,
  }

  if (asJson) {
    console.log(JSON.stringify(result, null, 2))
  } else if (clean) {
    console.log(
      `Cleanliness verified: HEAD (${currentState.headSha.slice(0, 12)}) and git status match pre-run state; ${ports.length} checked port(s) clear.`,
    )
  } else {
    if (!headMatches) {
      console.error(`HEAD changed: expected ${manifest.preRunState.headSha}, got ${currentState.headSha}`)
    }
    if (!statusMatches) {
      console.error('Source repository git status differs from pre-run state.')
    }
    if (activePorts.length > 0) {
      console.error(`Active TCP listener(s) remain on port(s): ${activePorts.join(', ')}`)
    }
  }

  if (!clean) process.exitCode = 1
}

function runTeardown(argv) {
  const positional = []
  let manifestPathRaw = null
  let asJson = false

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--manifest') manifestPathRaw = argv[++i]
    else if (arg === '--json') asJson = true
    else if (arg.startsWith('-')) throw new Error(`Unknown option: ${arg}`)
    else positional.push(arg)
  }

  if (positional.length !== 1) throw new Error('teardown requires <repo-root>')
  if (!manifestPathRaw) throw new Error('teardown requires --manifest <manifest.json>')

  const repoRoot = fs.realpathSync(path.resolve(positional[0]))
  assertGitRepo(repoRoot)
  const manifest = loadManifest(manifestPathRaw, repoRoot)
  assertSafeWorkDir(manifest.workDir, repoRoot)

  const removed = []
  for (const wt of manifest.worktrees || []) {
    if (!wt?.dir) continue
    const wtDir = path.resolve(wt.dir)
    if (!isParentOrSame(manifest.workDir, wtDir)) {
      throw new Error(`Refusing to remove worktree outside manifest workDir: ${wtDir}`)
    }
    if (fs.existsSync(wtDir)) {
      const rmRes = runGit(repoRoot, ['worktree', 'remove', '--force', wtDir])
      if (rmRes.status !== 0) {
        throw new Error(`git worktree remove failed for ${wtDir}: ${(rmRes.stderr || rmRes.stdout).trim()}`)
      }
      removed.push(wtDir)
    }
  }
  runGit(repoRoot, ['worktree', 'prune'])

  if (fs.existsSync(manifest.workDir)) {
    fs.rmSync(manifest.workDir, { recursive: true, force: true })
  }

  const currentState = snapshotRepoState(repoRoot)
  const clean =
    currentState.headSha === manifest.preRunState.headSha &&
    currentState.statusPorcelain === manifest.preRunState.statusPorcelain

  const result = {
    repoRoot,
    workDirRemoved: !fs.existsSync(manifest.workDir),
    removedWorktrees: removed,
    sourceClean: clean,
  }

  if (asJson) {
    console.log(JSON.stringify(result, null, 2))
  } else {
    console.log(`Removed ${removed.length} worktree(s) and cleaned ${manifest.workDir}. Source repo clean: ${clean}.`)
  }

  if (!clean) process.exitCode = 1
}

async function main() {
  const argv = process.argv.slice(2)
  if (argv.length === 0 || argv[0] === '--help' || argv[0] === '-h') {
    usage()
    return
  }
  const [cmd, ...rest] = argv
  if (cmd === 'setup') runSetup(rest)
  else if (cmd === 'verify-clean') await runVerifyClean(rest)
  else if (cmd === 'teardown') runTeardown(rest)
  else throw new Error(`Unknown subcommand '${cmd}'. Expected setup, verify-clean, or teardown.`)
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err))
  process.exit(2)
})
