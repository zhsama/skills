#!/usr/bin/env node

import cp from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'

const RULE_META = {
  M1: { queue: 'mock-boundary', weight: 3, label: 'Mock of internal hook or store' },
  M2: { queue: 'mock-boundary', weight: 4, label: 'Local mock factory containing JSX' },
  M3: { queue: 'mock-boundary', weight: 4, label: 'Callback capture inside mock factory' },
  A1: { queue: 'assertion-quality', weight: 3, label: 'Test with only call-spy assertions' },
  A2: { queue: 'assertion-quality', weight: 4, label: 'Render-existence smoke assertion' },
  A3: { queue: 'assertion-quality', weight: 3, label: 'CSS class or snapshot assertion' },
  F1: { queue: 'fakes-and-fragility', weight: 3, label: 'Unsafe cast chain or @ts-ignore/@ts-nocheck' },
  F2: { queue: 'fakes-and-fragility', weight: 3, label: 'Post-render setState, fixed wait, or unawaited async call' },
}

const RULE_IDS = Object.keys(RULE_META)
const METRIC_CAP = 5
const DEFAULT_BOUNDARY_RE = /(?:^|\/)(?:service|services|api|next|navigation|router|i18n|test|__mocks__)(?:\/|$)/
const HOOK_OR_STORE_RE = /(?:^|\/)(?:use-[^/]+|hooks?|stores?)(?:\/|$)/
const CALLBACK_PARAM_RE = /^(?:on[A-Z]|handle[A-Z]|set[A-Z])|(?:Callback|Handler|Fn)$/
const CALL_MATCHERS = new Set([
  'toHaveBeenCalled',
  'toHaveBeenCalledOnce',
  'toHaveBeenCalledTimes',
  'toHaveBeenCalledWith',
  'toHaveBeenExactlyCalledWith',
  'toHaveBeenCalledExactlyOnceWith',
  'toHaveBeenLastCalledWith',
  'toHaveBeenNthCalledWith',
  'toBeCalled',
  'toBeCalledTimes',
  'toBeCalledWith',
  'lastCalledWith',
  'nthCalledWith',
])
const CLASS_EQUALITY_MATCHERS = new Set(['toBe', 'toEqual', 'toStrictEqual', 'toContain', 'toMatch'])
const EXECUTABLE_RE = /\.[cm]?[jt]sx?$/
const DECLARATION_RE = /\.d\.[cm]?ts$/
const SPEC_RE = /\.(?:spec|test)\.[cm]?[jt]sx?$/
const SUPPORT_RE = /(?:^|\/)(?:__tests__|__mocks__|test|tests|test-utils)\/|(?:^|\/)vitest(?:\.[^/]+)?\.setup\.[cm]?[jt]s$/
const IGNORED_DIRS = new Set(['node_modules', '.git', 'dist', '.next', 'coverage', '.turbo', 'build'])
const FOCUS_QUEUES = {
  quality: ['mock-boundary', 'assertion-quality'],
  all: ['mock-boundary', 'assertion-quality', 'fakes-and-fragility'],
  mock: ['mock-boundary'],
  assertion: ['assertion-quality'],
  fragility: ['fakes-and-fragility'],
}

function usage() {
  console.log(`Usage:
  node audit-tests.mjs scan <repo-root> [scope...] [--out <file.json>] [--top <N>] [--focus quality|all|mock|assertion|fragility] [--boundary-regex <regex>] [--json]
  node audit-tests.mjs compare <before.json> <after.json> [--selected <file1,file2,...>] [--fail-on-hidden-debt] [--json]

Vitest AST scanner for low-value tests (rules M1-M3, A1-A3, F1-F2).
Put "// boundary: <reason>" immediately above a retained local vi.mock/vi.doMock to exclude it from M1-M3 suspect queues.`)
}

function loadTypeScript(root) {
  const candidates = []
  let dir = root
  while (true) {
    candidates.push(path.join(dir, 'package.json'))
    const parent = path.dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  if (process.env.NODE_PATH) {
    for (const entry of process.env.NODE_PATH.split(path.delimiter).filter(Boolean)) {
      candidates.push(path.join(entry, '_virtual.js'))
    }
  }
  candidates.push(import.meta.url)

  for (const candidate of candidates) {
    try {
      const req = createRequire(candidate)
      return req('typescript')
    } catch {
      // try next resolution anchor
    }
  }
  throw new Error(
    `Cannot resolve 'typescript' from ${root} or NODE_PATH. Install typescript in the target project or set NODE_PATH.`,
  )
}

function toPosix(p) {
  return p.split(path.sep).join('/')
}

function discoverFiles(root, requestedScopes) {
  const scopes = requestedScopes.length
    ? requestedScopes.map((s) => {
        const rel = toPosix(path.relative(root, path.resolve(root, s)))
        return rel === '' ? '.' : rel
      })
    : ['.']

  let allFiles = null
  const gitCheck = cp.spawnSync('git', ['rev-parse', '--is-inside-work-tree'], {
    cwd: root,
    encoding: 'utf8',
  })
  if (gitCheck.status === 0 && gitCheck.stdout.trim() === 'true') {
    const args = ['ls-files', '--cached', '--others', '--exclude-standard', '-z', '--', ...scopes]
    const res = cp.spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    if (res.status === 0) {
      allFiles = res.stdout.split('\0').filter(Boolean)
    }
  }

  if (allFiles === null) {
    allFiles = []
    const walk = (absDir) => {
      for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
        if (entry.isDirectory()) {
          if (IGNORED_DIRS.has(entry.name)) continue
          walk(path.join(absDir, entry.name))
        } else if (entry.isFile()) {
          allFiles.push(toPosix(path.relative(root, path.join(absDir, entry.name))))
        }
      }
    }
    for (const scope of scopes) {
      const abs = path.resolve(root, scope)
      if (!fs.existsSync(abs)) continue
      const stat = fs.statSync(abs)
      if (stat.isFile()) {
        allFiles.push(toPosix(path.relative(root, abs)))
      } else if (stat.isDirectory()) {
        walk(abs)
      }
    }
  }

  const explicitFiles = new Set(
    scopes.filter((s) => {
      const abs = path.resolve(root, s)
      return fs.existsSync(abs) && fs.statSync(abs).isFile()
    }),
  )

  const unique = [...new Set(allFiles)].sort()
  const matched = []
  for (const rel of unique) {
    const abs = path.join(root, rel)
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) continue
    if (!EXECUTABLE_RE.test(rel) || DECLARATION_RE.test(rel)) continue
    if (SPEC_RE.test(rel)) {
      matched.push({ file: rel, kind: 'spec' })
    } else if (SUPPORT_RE.test(rel) || explicitFiles.has(rel)) {
      matched.push({ file: rel, kind: 'support' })
    }
  }
  return { scopes, files: matched }
}

function unwrap(ts, node) {
  let cur = node
  while (cur && ts.isParenthesizedExpression(cur)) cur = cur.expression
  return cur
}

function getExprName(ts, node) {
  const cur = unwrap(ts, node)
  if (!cur) return ''
  if (ts.isIdentifier(cur)) return cur.text
  if (ts.isPropertyAccessExpression(cur)) {
    const left = getExprName(ts, cur.expression)
    return left ? `${left}.${cur.name.text}` : cur.name.text
  }
  return ''
}

function getExpectSubject(ts, expr) {
  let cur = unwrap(ts, expr)
  while (cur && ts.isPropertyAccessExpression(cur)) {
    cur = unwrap(ts, cur.expression)
  }
  if (cur && ts.isCallExpression(cur) && getExprName(ts, cur.expression) === 'expect' && cur.arguments.length > 0) {
    return unwrap(ts, cur.arguments[0])
  }
  return null
}

function hasNegatedModifier(ts, expr) {
  let cur = unwrap(ts, expr)
  while (cur && ts.isPropertyAccessExpression(cur)) {
    if (cur.name.text === 'not') return true
    cur = unwrap(ts, cur.expression)
  }
  return false
}

function containsJsx(ts, node) {
  let found = false
  const visit = (n) => {
    if (found) return
    if (ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n) || ts.isJsxFragment(n)) {
      found = true
      return
    }
    ts.forEachChild(n, visit)
  }
  if (node) visit(node)
  return found
}

function containsClassRead(ts, node) {
  let found = false
  const visit = (n) => {
    if (found) return
    if (ts.isPropertyAccessExpression(n) && (n.name.text === 'className' || n.name.text === 'classList')) {
      found = true
      return
    }
    if (
      ts.isCallExpression(n) &&
      ts.isPropertyAccessExpression(n.expression) &&
      n.expression.name.text === 'getAttribute' &&
      n.arguments.length > 0 &&
      ts.isStringLiteralLike(n.arguments[0]) &&
      n.arguments[0].text === 'class'
    ) {
      found = true
      return
    }
    ts.forEachChild(n, visit)
  }
  if (node) visit(node)
  return found
}

function hasBoundaryComment(ts, sf, text, callNode) {
  let anchor = callNode
  while (anchor.parent && !ts.isStatement(anchor)) {
    anchor = anchor.parent
  }
  const ranges = ts.getLeadingCommentRanges(text, anchor.getFullStart()) || []
  if (ranges.length === 0) return false

  let expectedNextLine = sf.getLineAndCharacterOfPosition(anchor.getStart(sf)).line
  for (let i = ranges.length - 1; i >= 0; i -= 1) {
    const range = ranges[i]
    const endLine = sf.getLineAndCharacterOfPosition(range.end).line
    if (endLine < expectedNextLine - 1) break
    const comment = text.slice(range.pos, range.end)
    if (/^\s*\/\/\s*boundary:\s*\S/m.test(comment) || /^\s*\/\*\*?[\s*]*boundary:\s*\S/m.test(comment)) {
      return true
    }
    expectedNextLine = sf.getLineAndCharacterOfPosition(range.pos).line
  }
  return false
}

function collectBindingNames(ts, nameNode, out) {
  if (!nameNode) return
  if (ts.isIdentifier(nameNode)) {
    out.add(nameNode.text)
    return
  }
  if (ts.isObjectBindingPattern(nameNode) || ts.isArrayBindingPattern(nameNode)) {
    for (const el of nameNode.elements) {
      if (ts.isBindingElement(el)) collectBindingNames(ts, el.name, out)
    }
  }
}

function collectLocalDeclNames(ts, rootNode) {
  const declared = new Set()
  const visit = (n) => {
    if (ts.isVariableDeclaration(n)) collectBindingNames(ts, n.name, declared)
    if (ts.isFunctionDeclaration(n) && n.name) declared.add(n.name.text)
    if (ts.isParameter(n)) collectBindingNames(ts, n.name, declared)
    ts.forEachChild(n, visit)
  }
  visit(rootNode)
  return declared
}

function getRootIdentifier(ts, lhs) {
  let cur = unwrap(ts, lhs)
  while (cur && (ts.isPropertyAccessExpression(cur) || ts.isElementAccessExpression(cur))) {
    cur = unwrap(ts, cur.expression)
  }
  return cur && ts.isIdentifier(cur) ? cur.text : null
}

function referencesCallbackParam(ts, node, callbackNames, propObjNames) {
  let found = false
  const visit = (n) => {
    if (found) return
    if (ts.isIdentifier(n) && callbackNames.has(n.text)) {
      found = true
      return
    }
    if (
      ts.isPropertyAccessExpression(n) &&
      ts.isIdentifier(n.expression) &&
      propObjNames.has(n.expression.text) &&
      CALLBACK_PARAM_RE.test(n.name.text)
    ) {
      found = true
      return
    }
    ts.forEachChild(n, visit)
  }
  if (node) visit(node)
  return found
}

function normalizeLocalTarget(file, rawTarget) {
  if (rawTarget.startsWith('.')) {
    return toPosix(path.posix.normalize(path.posix.join(path.posix.dirname(file), rawTarget)))
  }
  if (rawTarget.startsWith('@/')) return rawTarget.slice(2)
  if (rawTarget.startsWith('~/')) return rawTarget.slice(2)
  return null
}

function extractMockTarget(ts, arg0) {
  if (!arg0) return null
  const cur = unwrap(ts, arg0)
  if (ts.isStringLiteralLike(cur)) return cur.text
  if (
    ts.isCallExpression(cur) &&
    cur.expression.kind === ts.SyntaxKind.ImportKeyword &&
    cur.arguments.length > 0 &&
    ts.isStringLiteralLike(cur.arguments[0])
  ) {
    return cur.arguments[0].text
  }
  return null
}

function scanFile(ts, root, file, kind, boundaryRe) {
  const abs = path.join(root, file)
  const text = fs.readFileSync(abs, 'utf8')
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  if (sf.parseDiagnostics && sf.parseDiagnostics.length > 0) {
    const first = sf.parseDiagnostics[0]
    const msg = ts.flattenDiagnosticMessageText(first.messageText, ' ')
    throw new Error(`Cannot reliably parse ${file}: ${msg}`)
  }

  const findings = []
  let boundaryAnnotatedMocks = 0
  let totalMocks = 0

  const emit = (rule, node, detail = '') => {
    const pos = sf.getLineAndCharacterOfPosition(node.getStart(sf))
    findings.push({ rule, file, kind, line: pos.line + 1, column: pos.character + 1, detail })
  }

  // Pass 1: resolve imports, userEvent.setup() bindings, and render() bindings
  const vitestNames = new Set(['vi', 'vitest'])
  const userApis = new Set(['userEvent'])
  const users = new Set()
  const renderApis = new Set(['render'])
  const renderResults = new Set()
  const renderRoots = new Set()
  let fileUsesRender = false

  for (const stmt of sf.statements) {
    if (!ts.isImportDeclaration(stmt) || !ts.isStringLiteralLike(stmt.moduleSpecifier)) continue
    const mod = stmt.moduleSpecifier.text
    const clause = stmt.importClause
    if (!clause) continue
    if (clause.name && mod.includes('user-event')) {
      userApis.add(clause.name.text)
    }
    const bindings = clause.namedBindings
    if (bindings && ts.isNamedImports(bindings)) {
      for (const el of bindings.elements) {
        const orig = (el.propertyName || el.name).text
        if (/vitest|vite-plus\/test/.test(mod) && (orig === 'vi' || orig === 'vitest')) {
          vitestNames.add(el.name.text)
        }
        if (orig === 'userEvent') userApis.add(el.name.text)
        if (orig === 'render') {
          renderApis.add(el.name.text)
          fileUsesRender = true
        }
      }
    }
  }

  const prePass = (n) => {
    if (ts.isVariableDeclaration(n) && n.initializer) {
      const init = unwrap(ts, n.initializer)
      const callExpr = ts.isAwaitExpression(init) ? unwrap(ts, init.expression) : init
      if (callExpr && ts.isCallExpression(callExpr)) {
        const callee = getExprName(ts, callExpr.expression)
        if (renderApis.has(callee)) {
          fileUsesRender = true
          if (ts.isIdentifier(n.name)) {
            renderResults.add(n.name.text)
          } else if (ts.isObjectBindingPattern(n.name)) {
            for (const el of n.name.elements) {
              const prop = el.propertyName ? el.propertyName.text : ts.isIdentifier(el.name) ? el.name.text : ''
              if ((prop === 'container' || prop === 'baseElement') && ts.isIdentifier(el.name)) {
                renderRoots.add(el.name.text)
              }
            }
          }
        }
        if ([...userApis].some((api) => callee === `${api}.setup`) && ts.isIdentifier(n.name)) {
          users.add(n.name.text)
        }
      }
    }
    if (ts.isCallExpression(n) && renderApis.has(getExprName(ts, n.expression))) {
      fileUsesRender = true
    }
    ts.forEachChild(n, prePass)
  }
  prePass(sf)

  const isRenderSmokeSubject = (subject) => {
    const s = unwrap(ts, subject)
    if (!s) return false
    if (ts.isCallExpression(s) && renderApis.has(getExprName(ts, s.expression))) return true
    if (ts.isIdentifier(s) && (renderResults.has(s.text) || renderRoots.has(s.text))) return true
    if (ts.isPropertyAccessExpression(s) && (s.name.text === 'container' || s.name.text === 'baseElement')) {
      const base = unwrap(ts, s.expression)
      if (ts.isCallExpression(base) && renderApis.has(getExprName(ts, base.expression))) return true
      if (ts.isIdentifier(base) && renderResults.has(base.text)) return true
    }
    return false
  }

  const inspectCallbackCapture = (factoryNode, rawTarget) => {
    if (!factoryNode) return
    const factoryDecls = collectLocalDeclNames(ts, factoryNode)
    const walkFactory = (n, callbackParams, propObjParams) => {
      let nextCallbacks = callbackParams
      let nextPropObjs = propObjParams
      if (
        (ts.isArrowFunction(n) || ts.isFunctionExpression(n) || ts.isMethodDeclaration(n)) &&
        n !== factoryNode
      ) {
        const cbNames = new Set(callbackParams)
        const objNames = new Set(propObjParams)
        for (const p of n.parameters) {
          if (ts.isIdentifier(p.name)) {
            if (CALLBACK_PARAM_RE.test(p.name.text)) cbNames.add(p.name.text)
            else objNames.add(p.name.text)
          } else {
            const collected = new Set()
            collectBindingNames(ts, p.name, collected)
            for (const name of collected) {
              if (CALLBACK_PARAM_RE.test(name)) cbNames.add(name)
            }
          }
        }
        nextCallbacks = cbNames
        nextPropObjs = objNames
      }

      if (
        ts.isBinaryExpression(n) &&
        n.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
        (nextCallbacks.size > 0 || nextPropObjs.size > 0)
      ) {
        const rootId = getRootIdentifier(ts, n.left)
        if (
          rootId &&
          !factoryDecls.has(rootId) &&
          rootId !== 'globalThis' &&
          rootId !== 'window' &&
          rootId !== 'module' &&
          rootId !== 'exports' &&
          referencesCallbackParam(ts, n.right, nextCallbacks, nextPropObjs)
        ) {
          emit('M3', n, `${rawTarget} -> ${n.left.getText(sf)}`)
        }
      }
      ts.forEachChild(n, (child) => walkFactory(child, nextCallbacks, nextPropObjs))
    }
    walkFactory(factoryNode, new Set(), new Set())
  }

  const countTestBodyExpects = (body) => {
    let assertions = 0
    let callAssertions = 0
    const walk = (n) => {
      if (ts.isCallExpression(n)) {
        const full = getExprName(ts, n.expression)
        if (full === 'it' || full === 'test') return
        const method = ts.isPropertyAccessExpression(n.expression) ? n.expression.name.text : ''
        if (method && getExpectSubject(ts, n.expression)) {
          assertions += 1
          if (CALL_MATCHERS.has(method)) callAssertions += 1
        }
      }
      ts.forEachChild(n, walk)
    }
    walk(body)
    return { assertions, callAssertions }
  }

  const walk = (n, ctx) => {
    // F1: unsafe type assertion chains (outermost only, skipping `as const`)
    if (
      (ts.isAsExpression(n) || ts.isTypeAssertionExpression(n)) &&
      !(n.parent && (ts.isAsExpression(n.parent) || ts.isTypeAssertionExpression(n.parent)))
    ) {
      const types = []
      let cur = n
      while (cur && (ts.isAsExpression(cur) || ts.isTypeAssertionExpression(cur))) {
        const t = cur.type.getText(sf).trim()
        if (t !== 'const') types.push(t)
        cur = unwrap(ts, cur.expression)
      }
      if (
        types.some((t) => t === 'any' || t === 'never') ||
        (types.length > 1 && types.includes('unknown'))
      ) {
        emit('F1', n, types.reverse().join(' as '))
      }
    }

    if (ts.isCallExpression(n)) {
      const full = getExprName(ts, n.expression)
      const parts = full.split('.')
      const method = parts.at(-1) || ''
      const receiver = parts.slice(0, -1).join('.')

      // M1 / M2 / M3: Vitest vi.mock / vi.doMock
      if (vitestNames.has(receiver) && (method === 'mock' || method === 'doMock')) {
        totalMocks += 1
        const rawTarget = extractMockTarget(ts, n.arguments[0])
        if (rawTarget) {
          const local = normalizeLocalTarget(file, rawTarget)
          const isBoundary = local ? boundaryRe.test(local) : true
          if (local && !isBoundary) {
            if (hasBoundaryComment(ts, sf, text, n)) {
              boundaryAnnotatedMocks += 1
            } else {
              if (HOOK_OR_STORE_RE.test(local)) {
                emit('M1', n, rawTarget)
              }
              if (n.arguments[1] && containsJsx(ts, n.arguments[1])) {
                emit('M2', n, rawTarget)
              }
              if (n.arguments[1]) {
                inspectCallbackCapture(n.arguments[1], rawTarget)
              }
            }
          }
        }
      }

      // A1: direct named it/test with 100% call-spy assertions
      const isDirectTest =
        (full === 'it' || full === 'test' || full === 'it.concurrent' || full === 'test.concurrent') &&
        n.arguments.length >= 2 &&
        ts.isStringLiteralLike(n.arguments[0]) &&
        (ts.isArrowFunction(n.arguments[1]) || ts.isFunctionExpression(n.arguments[1]))

      if (isDirectTest) {
        const { assertions, callAssertions } = countTestBodyExpects(n.arguments[1].body)
        if (assertions > 0 && assertions === callAssertions) {
          emit('A1', n, n.arguments[0].text)
        }
        walk(n.arguments[1], { ...ctx, insideTest: true })
        return
      }

      // Expect-based rules: A2, A3
      const subject = method ? getExpectSubject(ts, n.expression) : null
      if (subject) {
        if (
          (method === 'toBeDefined' || method === 'toBeTruthy') &&
          !hasNegatedModifier(ts, n.expression) &&
          isRenderSmokeSubject(subject)
        ) {
          emit('A2', n, `${subject.getText(sf)}.${method}`)
        }
        if (method === 'toHaveClass') {
          emit('A3', n, 'toHaveClass')
        } else if (
          method === 'toHaveAttribute' &&
          n.arguments.length > 0 &&
          ts.isStringLiteralLike(n.arguments[0]) &&
          n.arguments[0].text === 'class'
        ) {
          emit('A3', n, 'toHaveAttribute(class)')
        } else if (CLASS_EQUALITY_MATCHERS.has(method) && containsClassRead(ts, subject)) {
          emit('A3', n, `${method}(class read)`)
        } else if (method === 'toMatchSnapshot' || method === 'toMatchInlineSnapshot') {
          emit('A3', n, method)
        }
      }

      // F2: post-render setState inside component test body
      if (ctx.insideTest && fileUsesRender && method === 'setState' && receiver) {
        emit('F2', n, `${full}(...)`)
      }

      // F2: fixed waits
      if (method === 'sleep' || method === 'delay' || method === 'waitForTimeout') {
        emit('F2', n, full)
      } else if (ctx.insideNewPromise && method === 'setTimeout') {
        emit('F2', n, 'new Promise(setTimeout)')
      }

      // F2: unawaited async testing calls
      if (ts.isExpressionStatement(n.parent)) {
        const isAsyncQuery =
          /^find(?:All)?By/.test(method) ||
          method === 'waitFor' ||
          method === 'waitForElementToBeRemoved' ||
          ((users.has(receiver) || userApis.has(receiver)) && method !== 'setup')
        if (isAsyncQuery) {
          emit('F2', n, `unawaited ${full}`)
        }
      }
    }

    const nextCtx =
      ts.isNewExpression(n) && getExprName(ts, n.expression) === 'Promise'
        ? { ...ctx, insideNewPromise: true }
        : ctx
    ts.forEachChild(n, (child) => walk(child, nextCtx))
  }

  walk(sf, { insideTest: false, insideNewPromise: false })

  // F1: @ts-ignore / @ts-nocheck strictly from parser comment ranges (ignores string literals)
  const seenCommentPos = new Set()
  const scanComments = (n) => {
    const ranges = [
      ...(ts.getLeadingCommentRanges(text, n.getFullStart()) || []),
      ...(ts.getTrailingCommentRanges(text, n.getEnd()) || []),
    ]
    for (const r of ranges) {
      if (seenCommentPos.has(r.pos)) continue
      seenCommentPos.add(r.pos)
      const raw = text.slice(r.pos, r.end)
      const m = raw.match(/@ts-(?:ignore|nocheck)\b/)
      if (m) {
        const pos = sf.getLineAndCharacterOfPosition(r.pos)
        findings.push({ rule: 'F1', file, kind, line: pos.line + 1, column: pos.character + 1, detail: m[0] })
      }
    }
    ts.forEachChild(n, scanComments)
  }
  scanComments(sf)

  const counts = Object.fromEntries(RULE_IDS.map((r) => [r, 0]))
  for (const f of findings) counts[f.rule] += 1

  const queueScores = {
    'mock-boundary': 0,
    'assertion-quality': 0,
    'fakes-and-fragility': 0,
  }
  for (const [rule, meta] of Object.entries(RULE_META)) {
    queueScores[meta.queue] += Math.min(counts[rule], METRIC_CAP) * meta.weight
  }

  return {
    file,
    kind,
    totalMocks,
    boundaryAnnotatedMocks,
    counts,
    totalHits: findings.length,
    queueScores,
    findings,
  }
}

function rankFiles(fileRecords, focus, top) {
  const queues = FOCUS_QUEUES[focus]
  if (!queues) throw new Error(`Unknown --focus '${focus}'. Expected one of: ${Object.keys(FOCUS_QUEUES).join(', ')}`)

  const specRecords = fileRecords.filter((r) => r.kind === 'spec')
  const sortedByQueue = Object.fromEntries(
    queues.map((q) => [
      q,
      specRecords
        .filter((r) => r.queueScores[q] > 0)
        .sort(
          (a, b) =>
            b.queueScores[q] - a.queueScores[q] ||
            b.totalHits - a.totalHits ||
            a.file.localeCompare(b.file),
        ),
    ]),
  )

  const picked = []
  const seen = new Set()
  const indices = Object.fromEntries(queues.map((q) => [q, 0]))

  while (picked.length < top) {
    let progressed = false
    for (const q of queues) {
      if (picked.length >= top) break
      const list = sortedByQueue[q]
      while (indices[q] < list.length && seen.has(list[indices[q]].file)) {
        indices[q] += 1
      }
      if (indices[q] < list.length) {
        const rec = list[indices[q]++]
        seen.add(rec.file)
        picked.push({ queue: q, score: rec.queueScores[q], ...rec })
        progressed = true
      }
    }
    if (!progressed) break
  }

  return picked
}

function summarizeRules(records) {
  const totals = Object.fromEntries(RULE_IDS.map((r) => [r, 0]))
  const filesWithRule = Object.fromEntries(RULE_IDS.map((r) => [r, 0]))
  let totalMocks = 0
  let boundaryAnnotatedMocks = 0
  for (const rec of records) {
    totalMocks += rec.totalMocks
    boundaryAnnotatedMocks += rec.boundaryAnnotatedMocks
    for (const r of RULE_IDS) {
      totals[r] += rec.counts[r]
      if (rec.counts[r] > 0) filesWithRule[r] += 1
    }
  }
  return {
    filesScanned: records.length,
    specFiles: records.filter((r) => r.kind === 'spec').length,
    supportFiles: records.filter((r) => r.kind === 'support').length,
    totalMocks,
    boundaryAnnotatedMocks,
    ruleTotals: totals,
    filesWithRule,
  }
}

function runScan(argv) {
  const positional = []
  let outPath = null
  let top = 10
  let focus = 'quality'
  let boundaryRe = DEFAULT_BOUNDARY_RE
  let asJson = false

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--out') {
      outPath = argv[++i]
    } else if (arg === '--top') {
      top = Number.parseInt(argv[++i], 10)
      if (!Number.isFinite(top) || top < 0) throw new Error('--top must be a non-negative integer')
    } else if (arg === '--focus') {
      focus = argv[++i]
    } else if (arg === '--boundary-regex') {
      boundaryRe = new RegExp(argv[++i])
    } else if (arg === '--json') {
      asJson = true
    } else if (arg.startsWith('-')) {
      throw new Error(`Unknown option: ${arg}`)
    } else {
      positional.push(arg)
    }
  }

  if (positional.length === 0) {
    throw new Error('scan requires <repo-root>')
  }

  const root = fs.realpathSync(path.resolve(positional[0]))
  const requestedScopes = positional.slice(1)
  const ts = loadTypeScript(root)
  const { scopes, files } = discoverFiles(root, requestedScopes)
  const records = files.map(({ file, kind }) => scanFile(ts, root, file, kind, boundaryRe))
  const summary = summarizeRules(records)
  const shortlist = rankFiles(records, focus, top)

  const report = {
    schema: 'dead-code-and-test-cleanup-v1',
    root,
    scopes,
    focus,
    summary,
    shortlist: shortlist.map(({ file, queue, score, counts, findings }) => ({
      file,
      queue,
      score,
      counts,
      findings,
    })),
    files: Object.fromEntries(
      records.map((r) => [
        r.file,
        {
          kind: r.kind,
          totalMocks: r.totalMocks,
          boundaryAnnotatedMocks: r.boundaryAnnotatedMocks,
          counts: r.counts,
          queueScores: r.queueScores,
          findings: r.findings,
        },
      ]),
    ),
  }

  if (outPath) {
    const absOut = path.resolve(outPath)
    fs.mkdirSync(path.dirname(absOut), { recursive: true })
    fs.writeFileSync(absOut, `${JSON.stringify(report, null, 2)}\n`, 'utf8')
  }

  if (asJson) {
    console.log(JSON.stringify(report, null, 2))
    return
  }

  console.log(
    `Scanned ${summary.filesScanned} files (${summary.specFiles} specs, ${summary.supportFiles} support) in ${scopes.join(', ')}`,
  )
  console.log(
    `Mocks: ${summary.totalMocks} total (${summary.boundaryAnnotatedMocks} annotated with // boundary:)`,
  )
  console.log(
    `Rule totals: ${RULE_IDS.map((r) => `${r}=${summary.ruleTotals[r]}`).join(' ')}`,
  )

  if (shortlist.length === 0) {
    console.log(`\nTop suspects (focus=${focus}): none.`)
  } else {
    console.log(`\nTop ${shortlist.length} suspects (focus=${focus}):`)
    for (const item of shortlist) {
      const nonzero = RULE_IDS.filter((r) => item.counts[r] > 0)
        .map((r) => `${r}:${item.counts[r]}`)
        .join(' ')
      console.log(`  [${item.queue} score=${item.score}] ${item.file} (${nonzero})`)
    }
  }
  if (outPath) console.log(`\nSaved snapshot to ${outPath}`)
}

function zeroCounts() {
  return Object.fromEntries(RULE_IDS.map((r) => [r, 0]))
}

function addCounts(acc, c) {
  for (const r of RULE_IDS) acc[r] += c?.[r] ?? 0
}

function diffCounts(before, after) {
  return Object.fromEntries(RULE_IDS.map((r) => [r, (after[r] ?? 0) - (before[r] ?? 0)]))
}

function runCompare(argv) {
  const positional = []
  let selectedOpt = null
  let failOnHiddenDebt = false
  let asJson = false

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--selected') {
      selectedOpt = argv[++i]
    } else if (arg === '--fail-on-hidden-debt') {
      failOnHiddenDebt = true
    } else if (arg === '--json') {
      asJson = true
    } else if (arg.startsWith('-')) {
      throw new Error(`Unknown option: ${arg}`)
    } else {
      positional.push(arg)
    }
  }

  if (positional.length !== 2) {
    throw new Error('compare requires <before.json> <after.json>')
  }

  const before = JSON.parse(fs.readFileSync(path.resolve(positional[0]), 'utf8'))
  const after = JSON.parse(fs.readFileSync(path.resolve(positional[1]), 'utf8'))

  if (JSON.stringify(before.scopes) !== JSON.stringify(after.scopes)) {
    throw new Error(
      `Snapshot scope mismatch: before=${JSON.stringify(before.scopes)} vs after=${JSON.stringify(after.scopes)}`,
    )
  }

  const allPaths = new Set([...Object.keys(before.files), ...Object.keys(after.files)])
  const addedFiles = []
  const removedFiles = []
  const changedFiles = []

  for (const file of [...allPaths].sort()) {
    const b = before.files[file]
    const a = after.files[file]
    if (!b && a) addedFiles.push(file)
    else if (b && !a) removedFiles.push(file)
    else if (JSON.stringify(b.counts) !== JSON.stringify(a.counts)) changedFiles.push(file)
  }

  let selectedSet
  if (selectedOpt) {
    const requested = selectedOpt
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
    for (const p of requested) {
      if (!allPaths.has(p)) {
        throw new Error(`Selected file not found in either snapshot: ${p}`)
      }
    }
    selectedSet = new Set(requested)
  } else {
    selectedSet = new Set([...removedFiles, ...changedFiles])
  }

  const selectedBefore = zeroCounts()
  const selectedAfter = zeroCounts()
  const outsideBefore = zeroCounts()
  const outsideAfter = zeroCounts()
  const wholeBefore = zeroCounts()
  const wholeAfter = zeroCounts()
  const outsideIncreases = []

  for (const file of [...allPaths].sort()) {
    const bCounts = before.files[file]?.counts ?? zeroCounts()
    const aCounts = after.files[file]?.counts ?? zeroCounts()
    addCounts(wholeBefore, bCounts)
    addCounts(wholeAfter, aCounts)
    if (selectedSet.has(file)) {
      addCounts(selectedBefore, bCounts)
      addCounts(selectedAfter, aCounts)
    } else {
      addCounts(outsideBefore, bCounts)
      addCounts(outsideAfter, aCounts)
      const delta = diffCounts(bCounts, aCounts)
      const bumped = RULE_IDS.filter((r) => delta[r] > 0).map((r) => `${r}+${delta[r]}`)
      if (bumped.length > 0) {
        outsideIncreases.push({
          file,
          kind: after.files[file]?.kind ?? 'unknown',
          status: before.files[file] ? 'modified' : 'added',
          increases: bumped,
        })
      }
    }
  }

  const selectedDelta = diffCounts(selectedBefore, selectedAfter)
  const outsideDelta = diffCounts(outsideBefore, outsideAfter)
  const wholeDelta = diffCounts(wholeBefore, wholeAfter)

  const hiddenDebtRules = RULE_IDS.filter((r) => selectedDelta[r] < 0 && outsideDelta[r] > 0)
  const hiddenDebtDetected = hiddenDebtRules.length > 0

  const result = {
    scopes: before.scopes,
    addedFiles,
    removedFiles,
    changedFiles,
    selectedDelta,
    outsideDelta,
    wholeDelta,
    outsideIncreases,
    hiddenDebtRules,
    hiddenDebtDetected,
  }

  if (asJson) {
    console.log(JSON.stringify(result, null, 2))
  } else {
    const fmt = (d) => RULE_IDS.map((r) => `${r}=${d[r] >= 0 ? `+${d[r]}` : d[r]}`).join(' ')
    console.log(`Files: +${addedFiles.length} added, -${removedFiles.length} removed, ~${changedFiles.length} changed`)
    console.log(`Selected delta: ${fmt(selectedDelta)}`)
    console.log(`Outside delta:  ${fmt(outsideDelta)}`)
    console.log(`Whole delta:    ${fmt(wholeDelta)}`)
    if (outsideIncreases.length > 0) {
      console.log('\nIncreases outside selection:')
      for (const entry of outsideIncreases) {
        console.log(`  [${entry.status}/${entry.kind}] ${entry.file}: ${entry.increases.join(', ')}`)
      }
    }
    if (hiddenDebtDetected) {
      console.error(
        `\nHidden debt detected: rules [${hiddenDebtRules.join(', ')}] decreased in selected files while increasing outside selection.`,
      )
    }
  }

  if (failOnHiddenDebt && hiddenDebtDetected) {
    process.exitCode = 1
  }
}

function main() {
  const argv = process.argv.slice(2)
  if (argv.length === 0 || argv[0] === '--help' || argv[0] === '-h') {
    usage()
    return
  }
  const [cmd, ...rest] = argv
  if (cmd === 'scan') {
    runScan(rest)
  } else if (cmd === 'compare') {
    runCompare(rest)
  } else {
    throw new Error(`Unknown subcommand '${cmd}'. Expected 'scan' or 'compare'.`)
  }
}

try {
  main()
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err))
  process.exit(2)
}
