import json
import socket
import subprocess
import tempfile
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
SKILL_DIR = REPO_ROOT / "skills" / "shared" / "empirical-ab-verify"
WORKTREE_SCRIPT = SKILL_DIR / "scripts" / "ab-worktree.mjs"


def run_node(args, *, cwd=None):
    return subprocess.run(
        ["node", *args],
        cwd=cwd,
        text=True,
        capture_output=True,
        check=False,
    )


def git(cwd, *args):
    return subprocess.run(
        ["git", *args],
        cwd=cwd,
        text=True,
        capture_output=True,
        check=True,
    )


class EmpiricalAbVerifySkillTests(unittest.TestCase):
    def _create_sample_repo(self, root: Path):
        git(root, "init", "-q")
        git(root, "config", "user.email", "test@example.com")
        git(root, "config", "user.name", "Test User")
        (root / "app.txt").write_text("base-version\n", encoding="utf-8")
        git(root, "add", ".")
        git(root, "commit", "-q", "-m", "base commit")
        base_sha = git(root, "rev-parse", "HEAD").stdout.strip()

        git(root, "checkout", "-q", "-b", "feat/candidate")
        (root / "app.txt").write_text("candidate-version\n", encoding="utf-8")
        git(root, "add", ".")
        git(root, "commit", "-q", "-m", "candidate commit")
        head_sha = git(root, "rev-parse", "HEAD").stdout.strip()
        return base_sha, head_sha

    def test_required_files_and_catalog_entries_exist(self):
        for path in (
            SKILL_DIR / "SKILL.md",
            SKILL_DIR / "agents" / "openai.yaml",
            SKILL_DIR / "references" / "probe-patterns.md",
            WORKTREE_SCRIPT,
        ):
            self.assertTrue(path.is_file(), f"Missing expected file: {path}")

        readme = (REPO_ROOT / "README.md").read_text(encoding="utf-8")
        provenance = (REPO_ROOT / "PROVENANCE.md").read_text(encoding="utf-8")
        self.assertIn("skills/shared/empirical-ab-verify/SKILL.md", readme)
        self.assertIn("`empirical-ab-verify`", provenance)

    def test_cli_help_flag_works(self):
        res = run_node([str(WORKTREE_SCRIPT), "--help"])
        self.assertEqual(res.returncode, 0, msg=res.stderr)
        self.assertIn("Usage:", res.stdout)

    def test_setup_verify_clean_and_teardown_lifecycle(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            repo = tmp_path / "repo"
            work = tmp_path / "ab-work"
            repo.mkdir()
            base_sha, head_sha = self._create_sample_repo(repo)

            setup_res = run_node(
                [
                    str(WORKTREE_SCRIPT),
                    "setup",
                    str(repo),
                    "--base",
                    base_sha,
                    "--head",
                    head_sha,
                    "--dir",
                    str(work),
                    "--with-patch",
                    "--json",
                ]
            )
            self.assertEqual(setup_res.returncode, 0, msg=setup_res.stderr)
            manifest_data = json.loads(setup_res.stdout)
            manifest_path = Path(manifest_data["manifestPath"])
            self.assertTrue(manifest_path.is_file())
            self.assertEqual((work / "base" / "app.txt").read_text(encoding="utf-8"), "base-version\n")
            self.assertEqual((work / "head" / "app.txt").read_text(encoding="utf-8"), "candidate-version\n")
            self.assertEqual((work / "patch" / "app.txt").read_text(encoding="utf-8"), "candidate-version\n")

            # Mutating the isolated patch worktree must NOT affect source cleanliness
            (work / "patch" / "app.txt").write_text("patched-version\n", encoding="utf-8")

            # Bind a temporary TCP socket to verify verify-clean catches active listeners
            sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            sock.bind(("127.0.0.1", 0))
            sock.listen(1)
            busy_port = sock.getsockname()[1]
            try:
                busy_res = run_node(
                    [
                        str(WORKTREE_SCRIPT),
                        "verify-clean",
                        str(repo),
                        "--manifest",
                        str(manifest_path),
                        "--ports",
                        str(busy_port),
                        "--json",
                    ]
                )
                self.assertEqual(busy_res.returncode, 1)
                busy_json = json.loads(busy_res.stdout)
                self.assertFalse(busy_json["clean"])
                self.assertEqual(busy_json["activePorts"], [busy_port])
            finally:
                sock.close()

            # Once socket is closed, verify-clean passes
            clean_res = run_node(
                [
                    str(WORKTREE_SCRIPT),
                    "verify-clean",
                    str(repo),
                    "--manifest",
                    str(manifest_path),
                    "--ports",
                    str(busy_port),
                    "--json",
                ]
            )
            self.assertEqual(clean_res.returncode, 0, msg=clean_res.stdout + clean_res.stderr)
            self.assertTrue(json.loads(clean_res.stdout)["clean"])

            # Mutating source repo must be caught by verify-clean
            (repo / "app.txt").write_text("accidental-edit\n", encoding="utf-8")
            dirty_res = run_node(
                [
                    str(WORKTREE_SCRIPT),
                    "verify-clean",
                    str(repo),
                    "--manifest",
                    str(manifest_path),
                    "--json",
                ]
            )
            self.assertEqual(dirty_res.returncode, 1)
            self.assertFalse(json.loads(dirty_res.stdout)["statusMatches"])

            # Restore source edit, then run teardown
            (repo / "app.txt").write_text("candidate-version\n", encoding="utf-8")
            td_res = run_node(
                [
                    str(WORKTREE_SCRIPT),
                    "teardown",
                    str(repo),
                    "--manifest",
                    str(manifest_path),
                    "--json",
                ]
            )
            self.assertEqual(td_res.returncode, 0, msg=td_res.stderr)
            td_json = json.loads(td_res.stdout)
            self.assertTrue(td_json["workDirRemoved"])
            self.assertTrue(td_json["sourceClean"])
            self.assertFalse(work.exists())

            wt_list = git(repo, "worktree", "list", "--porcelain").stdout
            self.assertNotIn(str(work), wt_list)

    def test_refuses_unsafe_workdir_matching_repo_root(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo = Path(tmp) / "repo"
            repo.mkdir()
            base_sha, head_sha = self._create_sample_repo(repo)
            res = run_node(
                [
                    str(WORKTREE_SCRIPT),
                    "setup",
                    str(repo),
                    "--base",
                    base_sha,
                    "--head",
                    head_sha,
                    "--dir",
                    str(repo),
                ]
            )
            self.assertEqual(res.returncode, 2)
            self.assertIn("Refusing", res.stderr)


if __name__ == "__main__":
    unittest.main()
