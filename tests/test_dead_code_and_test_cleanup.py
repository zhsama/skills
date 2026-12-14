import json
import os
import stat
import subprocess
import tempfile
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
SKILL_DIR = REPO_ROOT / "skills" / "shared" / "dead-code-and-test-cleanup"
AUDIT_SCRIPT = SKILL_DIR / "scripts" / "audit-tests.mjs"
UNUSED_SCRIPT = SKILL_DIR / "scripts" / "check-prod-unused.mjs"


def run_node(args, *, env=None, cwd=None):
    merged_env = os.environ.copy()
    if env:
        merged_env.update(env)
    return subprocess.run(
        ["node", *args],
        cwd=cwd,
        env=merged_env,
        text=True,
        capture_output=True,
        check=False,
    )


def find_typescript_node_path():
    if os.environ.get("NODE_PATH"):
        probe = run_node(["-e", "require.resolve('typescript')"])
        if probe.returncode == 0:
            return os.environ["NODE_PATH"]
    probe = run_node(["-e", "require.resolve('typescript')"])
    if probe.returncode == 0:
        return ""
    return None


class SkillStructureTests(unittest.TestCase):
    def test_required_files_and_catalog_entries_exist(self):
        self.assertTrue((SKILL_DIR / "SKILL.md").is_file())
        self.assertTrue((SKILL_DIR / "agents" / "openai.yaml").is_file())
        self.assertTrue(AUDIT_SCRIPT.is_file())
        self.assertTrue(UNUSED_SCRIPT.is_file())

        readme = (REPO_ROOT / "README.md").read_text(encoding="utf-8")
        provenance = (REPO_ROOT / "PROVENANCE.md").read_text(encoding="utf-8")
        self.assertIn("skills/shared/dead-code-and-test-cleanup/SKILL.md", readme)
        self.assertIn("`dead-code-and-test-cleanup`", provenance)

    def test_cli_help_flags_work(self):
        for script in (AUDIT_SCRIPT, UNUSED_SCRIPT):
            res = run_node([str(script), "--help"])
            self.assertEqual(res.returncode, 0, msg=res.stderr)
            self.assertIn("Usage:", res.stdout)


class CompareSnapshotTests(unittest.TestCase):
    def _write_snapshot(self, directory: Path, name: str, files_map: dict, scopes=None):
        payload = {
            "schema": "dead-code-and-test-cleanup-v1",
            "root": str(directory),
            "scopes": scopes or ["."],
            "focus": "quality",
            "files": files_map,
        }
        p = directory / name
        p.write_text(json.dumps(payload), encoding="utf-8")
        return p

    def _counts(self, **overrides):
        base = {k: 0 for k in ("M1", "M2", "M3", "A1", "A2", "A3", "F1", "F2")}
        base.update(overrides)
        return base

    def test_detects_hidden_debt_moved_to_helper(self):
        with tempfile.TemporaryDirectory() as tmp:
            d = Path(tmp)
            before = self._write_snapshot(
                d,
                "before.json",
                {
                    "src/__tests__/form.spec.tsx": {
                        "kind": "spec",
                        "counts": self._counts(M2=2, F1=1),
                    }
                },
            )
            after = self._write_snapshot(
                d,
                "after.json",
                {
                    "src/__tests__/form.spec.tsx": {
                        "kind": "spec",
                        "counts": self._counts(M2=0, F1=0),
                    },
                    "src/test/helper.tsx": {
                        "kind": "support",
                        "counts": self._counts(M2=2, F1=1),
                    },
                },
            )
            res = run_node(
                [str(AUDIT_SCRIPT), "compare", str(before), str(after), "--fail-on-hidden-debt", "--json"]
            )
            self.assertEqual(res.returncode, 1, msg=res.stdout + res.stderr)
            data = json.loads(res.stdout)
            self.assertTrue(data["hiddenDebtDetected"])
            self.assertEqual(data["hiddenDebtRules"], ["M2", "F1"])
            self.assertEqual(data["wholeDelta"]["M2"], 0)
            self.assertEqual(data["outsideIncreases"][0]["file"], "src/test/helper.tsx")

    def test_genuine_cleanup_passes_hidden_debt_check(self):
        with tempfile.TemporaryDirectory() as tmp:
            d = Path(tmp)
            before = self._write_snapshot(
                d,
                "before.json",
                {"src/__tests__/form.spec.tsx": {"kind": "spec", "counts": self._counts(M1=2, A1=1)}},
            )
            after = self._write_snapshot(
                d,
                "after.json",
                {"src/__tests__/form.spec.tsx": {"kind": "spec", "counts": self._counts(M1=0, A1=0)}},
            )
            res = run_node(
                [str(AUDIT_SCRIPT), "compare", str(before), str(after), "--fail-on-hidden-debt", "--json"]
            )
            self.assertEqual(res.returncode, 0, msg=res.stdout + res.stderr)
            data = json.loads(res.stdout)
            self.assertFalse(data["hiddenDebtDetected"])
            self.assertEqual(data["wholeDelta"]["M1"], -2)

    def test_rejects_mismatched_scopes(self):
        with tempfile.TemporaryDirectory() as tmp:
            d = Path(tmp)
            before = self._write_snapshot(d, "before.json", {}, scopes=["web"])
            after = self._write_snapshot(d, "after.json", {}, scopes=["packages"])
            res = run_node([str(AUDIT_SCRIPT), "compare", str(before), str(after)])
            self.assertEqual(res.returncode, 2)
            self.assertIn("scope mismatch", res.stderr)


class CheckProdUnusedTests(unittest.TestCase):
    def _init_git_repo(self, root: Path):
        subprocess.run(["git", "init", "-q"], cwd=root, check=True)
        subprocess.run(["git", "config", "user.email", "test@example.com"], cwd=root, check=True)
        subprocess.run(["git", "config", "user.name", "Test User"], cwd=root, check=True)
        (root / "src").mkdir()
        (root / "src" / "dead.ts").write_text("export function deadHelper() { return 1 }\n", encoding="utf-8")
        subprocess.run(["git", "add", "."], cwd=root, check=True)
        subprocess.run(["git", "commit", "-q", "-m", "init"], cwd=root, check=True)

    def _make_executable(self, path: Path, content: str):
        path.write_text(content, encoding="utf-8")
        path.chmod(path.stat().st_mode | stat.S_IXUSR)

    def test_refuses_dirty_worktree(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            self._init_git_repo(root)
            (root / "src" / "dead.ts").write_text("export function deadHelper() { return 2 }\n", encoding="utf-8")
            res = run_node([str(UNUSED_SCRIPT), str(root)])
            self.assertEqual(res.returncode, 2)
            self.assertIn("dirty git worktree", res.stderr)

    def test_reports_unused_after_knip_fix_and_restores_worktree(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / "repo"
            bins = Path(tmp) / "bins"
            root.mkdir()
            bins.mkdir()
            self._init_git_repo(root)

            knip_stub = bins / "fake-knip"
            self._make_executable(
                knip_stub,
                """#!/usr/bin/env node
const fs = require('node:fs')
const p = 'src/dead.ts'
fs.writeFileSync(p, fs.readFileSync(p, 'utf8').replace(/^export /m, ''))
""",
            )
            oxlint_stub = bins / "fake-oxlint"
            self._make_executable(
                oxlint_stub,
                """#!/usr/bin/env node
const fs = require('node:fs')
const content = fs.readFileSync('src/dead.ts', 'utf8')
const hasExport = content.startsWith('export ')
const diagnostics = hasExport ? [] : [{
  filename: 'src/dead.ts',
  code: 'eslint(no-unused-vars)',
  message: "Function 'deadHelper' is declared but never used.",
  labels: [{ file: 'src/dead.ts', span: { line: 1, column: 10 } }],
}]
console.log(JSON.stringify({ diagnostics }))
process.exit(diagnostics.length ? 1 : 0)
""",
            )

            res = run_node(
                [
                    str(UNUSED_SCRIPT),
                    str(root),
                    "--linter",
                    "oxlint",
                    "--knip-bin",
                    str(knip_stub),
                    "--linter-bin",
                    str(oxlint_stub),
                ]
            )
            self.assertEqual(res.returncode, 1, msg=res.stdout + res.stderr)
            self.assertIn("deadHelper", res.stderr)
            # Tracked file must be restored byte-for-byte after knip --fix
            self.assertEqual(
                (root / "src" / "dead.ts").read_text(encoding="utf-8"),
                "export function deadHelper() { return 1 }\n",
            )
            status = subprocess.run(
                ["git", "status", "--porcelain=v1"], cwd=root, text=True, capture_output=True, check=True
            )
            self.assertEqual(status.stdout.strip(), "")

    def test_restores_worktree_even_when_knip_fails_after_partial_edit(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / "repo"
            bins = Path(tmp) / "bins"
            root.mkdir()
            bins.mkdir()
            self._init_git_repo(root)

            knip_stub = bins / "failing-knip"
            self._make_executable(
                knip_stub,
                """#!/usr/bin/env node
const fs = require('node:fs')
fs.writeFileSync('src/dead.ts', 'CORRUPTED\\n')
process.exit(1)
""",
            )
            oxlint_stub = bins / "fake-oxlint"
            self._make_executable(oxlint_stub, "#!/usr/bin/env node\nprocess.exit(0)\n")

            res = run_node(
                [
                    str(UNUSED_SCRIPT),
                    str(root),
                    "--linter",
                    "oxlint",
                    "--knip-bin",
                    str(knip_stub),
                    "--linter-bin",
                    str(oxlint_stub),
                ]
            )
            self.assertEqual(res.returncode, 2)
            self.assertEqual(
                (root / "src" / "dead.ts").read_text(encoding="utf-8"),
                "export function deadHelper() { return 1 }\n",
            )


class AstScanTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.ts_node_path = find_typescript_node_path()
        if cls.ts_node_path is None:
            raise unittest.SkipTest("typescript package not available in test environment")

    def _scan(self, root: Path, *extra_args):
        env = {"NODE_PATH": self.ts_node_path} if self.ts_node_path else None
        return run_node([str(AUDIT_SCRIPT), "scan", str(root), "--json", *extra_args], env=env)

    def test_detects_all_eight_rules_and_respects_boundary_and_counterexamples(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            spec_dir = root / "src" / "__tests__"
            spec_dir.mkdir(parents=True)

            # File 1: puppet-show mocks, callback capture (destructured + props.onXxx), boundary exemption, blank-line non-exemption
            (spec_dir / "mocks.spec.tsx").write_text(
                """import { vi, describe, it, expect } from 'vitest'
import { render } from '@testing-library/react'

let capturedOnSave: (() => void) | null = null
let capturedOnClose: (() => void) | null = null

vi.mock('../hooks/use-billing', () => ({ useBilling: vi.fn() }))

vi.mock('../modal', () => ({
  default: ({ onSave }: { onSave: () => void }) => {
    capturedOnSave = onSave
    return <button onClick={onSave}>Fake Save</button>
  },
}))

vi.mock('../drawer', () => ({
  default: (props: { onClose: () => void }) => {
    capturedOnClose = props.onClose
    return null
  },
}))

// boundary: external SDK canvas cannot run in happy-dom
vi.mock('../hooks/use-canvas-sdk', () => ({
  default: () => <div />,
}))

// boundary: separated by blank line below so must NOT exempt the mock

vi.mock('../store/editor-store', () => ({ useEditorStore: vi.fn() }))

// service boundary mock must never trigger M1
vi.mock('@/service/billing', () => ({ fetchBilling: vi.fn() }))

describe('mocks', () => {
  it('only asserts spy calls', () => {
    const fn = vi.fn()
    fn('a')
    expect(fn).toHaveBeenCalledWith('a')
  })

  it('has smoke, class, snapshot, unsafe cast, ts-ignore, setState, sleep, and unawaited async', async () => {
    const view = render(<div />)
    const { container } = render(<div />)
    expect(view).toBeDefined()
    expect(container).toBeTruthy()
    // Counterexample: querying a child element is NOT a render smoke check
    expect(container.querySelector('button')).toBeTruthy()
    expect(container).toHaveClass('active')
    expect(container).toMatchSnapshot()
    const fake = {} as unknown as { id: string }
    const literal = '/* @ts-ignore inside string literal must not count */'
    // @ts-ignore real suppression comment
    const bad = 1
    store.setState({ open: true })
    await sleep(50)
    screen.findByText('done')
    expect(fake.id || literal || bad).toBeTruthy()
  })
})
""",
                encoding="utf-8",
            )

            # File 2: pure store unit test (no render) using store.setState must NOT trigger F2
            (spec_dir / "pure-store.spec.ts").write_text(
                """import { describe, it, expect } from 'vitest'
import { useCounterStore } from '../store/counter'

describe('counter store', () => {
  it('updates count via setState', () => {
    useCounterStore.setState({ count: 3 })
    expect(useCounterStore.getState().count).toBe(3)
  })
})
""",
                encoding="utf-8",
            )

            res = self._scan(root, "--focus", "all")
            self.assertEqual(res.returncode, 0, msg=res.stderr)
            report = json.loads(res.stdout)

            f1 = report["files"]["src/__tests__/mocks.spec.tsx"]
            self.assertEqual(f1["boundaryAnnotatedMocks"], 1)
            self.assertEqual(f1["counts"]["M1"], 2)  # use-billing + editor-store (NOT use-canvas-sdk, NOT @/service/billing)
            self.assertEqual(f1["counts"]["M2"], 1)  # ../modal JSX factory (NOT use-canvas-sdk)
            self.assertEqual(f1["counts"]["M3"], 2)  # capturedOnSave + capturedOnClose (props.onClose)
            self.assertEqual(f1["counts"]["A1"], 1)  # 'only asserts spy calls'
            self.assertEqual(f1["counts"]["A2"], 2)  # view.toBeDefined + container.toBeTruthy (NOT querySelector)
            self.assertEqual(f1["counts"]["A3"], 2)  # toHaveClass + toMatchSnapshot
            self.assertEqual(f1["counts"]["F1"], 2)  # as unknown as + real @ts-ignore (NOT string literal)
            self.assertEqual(f1["counts"]["F2"], 3)  # setState + sleep + unawaited findByText

            f2 = report["files"]["src/__tests__/pure-store.spec.ts"]
            self.assertEqual(f2["counts"]["F2"], 0)
            self.assertEqual(sum(f2["counts"].values()), 0)

    def test_hard_fails_on_syntax_errors(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            spec = root / "broken.spec.ts"
            spec.write_text("export const x = (\n", encoding="utf-8")
            res = self._scan(root)
            self.assertEqual(res.returncode, 2)
            self.assertIn("Cannot reliably parse", res.stderr)


if __name__ == "__main__":
    unittest.main()
