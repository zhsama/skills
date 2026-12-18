import json
import os
import subprocess
import tempfile
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
SKILL_DIR = REPO_ROOT / "skills" / "shared" / "split-architecture-review"
AUDIT_SCRIPT = SKILL_DIR / "scripts" / "audit-split-boundary.mjs"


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


class SplitArchitectureReviewSkillTests(unittest.TestCase):
    def test_required_files_links_and_catalog_entries_exist(self):
        expected = [
            SKILL_DIR / "SKILL.md",
            SKILL_DIR / "agents" / "openai.yaml",
            SKILL_DIR / "references" / "governance-and-packaging.md",
            SKILL_DIR / "references" / "backend-contracts.md",
            SKILL_DIR / "references" / "spa-and-proxy.md",
            AUDIT_SCRIPT,
        ]
        for path in expected:
            self.assertTrue(path.is_file(), f"Missing expected file: {path}")

        readme = (REPO_ROOT / "README.md").read_text(encoding="utf-8")
        provenance = (REPO_ROOT / "PROVENANCE.md").read_text(encoding="utf-8")
        self.assertIn("skills/shared/split-architecture-review/SKILL.md", readme)
        self.assertIn("`split-architecture-review`", provenance)

    def test_cli_help_flag_works(self):
        res = run_node([str(AUDIT_SCRIPT), "--help"])
        self.assertEqual(res.returncode, 0, msg=res.stderr)
        self.assertIn("Usage:", res.stdout)

    def test_detects_nginx_html_dockerfile_package_barrel_and_shutdown_signals(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            # 1. Nginx: missing 'always', child location dropping parent headers, AND clean included snippet counterexample
            nginx_dir = root / "deploy" / "nginx"
            nginx_dir.mkdir(parents=True)
            (nginx_dir / "security-headers.conf").write_text(
                'add_header Referrer-Policy "no-referrer" always;\n'
                'add_header X-Content-Type-Options "nosniff" always;\n',
                encoding="utf-8",
            )
            (nginx_dir / "nginx.conf").write_text(
                """server {
    add_header Referrer-Policy "no-referrer";
    add_header X-Content-Type-Options "nosniff" always;

    location /assets/ {
        add_header Cache-Control "public, max-age=31536000, immutable";
    }

    location /safe-assets/ {
        include security-headers.conf;
        add_header Cache-Control "public, max-age=31536000, immutable";
    }
}
""",
                encoding="utf-8",
            )

            # 2. SPA HTML: blocking external font + sync external script, plus clean counterexamples
            spa_dir = root / "apps" / "web"
            spa_dir.mkdir(parents=True)
            (spa_dir / "index.html").write_text(
                """<!doctype html>
<html>
  <head>
    <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter" />
    <!-- <link rel="stylesheet" href="https://commented.example.com/ignored.css" /> -->
    <link rel="stylesheet" media="print" href="https://example.com/print.css" />
    <script src="https://cdn.example.com/blocking.js"></script>
    <script defer src="https://cdn.example.com/deferred.js"></script>
    <script type="module" src="https://cdn.example.com/module.js"></script>
  </head>
  <body><div id="root"></div></body>
</html>
""",
                encoding="utf-8",
            )

            # 3. pnpm-workspace.yaml + packages (catalog drift + missing sideEffects + declared entry vs internal barrel)
            (root / "pnpm-workspace.yaml").write_text(
                "packages:\n  - 'apps/*'\n  - 'packages/*'\ncatalog:\n  hono: ^4.13.0\n  react: ^19.0.0\n",
                encoding="utf-8",
            )
            (root / "package.json").write_text(
                json.dumps(
                    {
                        "name": "monorepo-root",
                        "scripts": {
                            "typecheck": "tsc --noEmit",
                            "build": "pnpm typecheck && pnpm -r build",
                        },
                    }
                ),
                encoding="utf-8",
            )
            pkg_ui = root / "packages" / "ui"
            (pkg_ui / "src").mkdir(parents=True)
            (pkg_ui / "package.json").write_text(
                json.dumps(
                    {
                        "name": "@demo/ui",
                        "exports": {".": "./src/index.ts"},
                        "dependencies": {"react": "^19.0.0"},
                    }
                ),
                encoding="utf-8",
            )
            # Root package entrypoint star export must NOT be flagged as INTERNAL_STAR_BARREL
            (pkg_ui / "src" / "index.ts").write_text("export * from './button'\n", encoding="utf-8")
            # Internal app barrel MUST be flagged
            (spa_dir / "src" / "features").mkdir(parents=True)
            (spa_dir / "src" / "features" / "index.ts").write_text(
                "export * from './keys'\nexport { BillingCard } from './billing'\n",
                encoding="utf-8",
            )

            # 4. Dockerfile raw build bypass candidate
            (root / "Dockerfile").write_text(
                "FROM node:22-alpine AS builder\n"
                "RUN pnpm --filter web exec \\\n"
                "  vite build\n",
                encoding="utf-8",
            )

            # 5. Backend entrypoints: one missing signals, one closing server but not DB pool, one clean
            api_src = root / "apps" / "api" / "src"
            api_src.mkdir(parents=True)
            (api_src / "server.ts").write_text(
                "import { serve } from '@hono/node-server'\n"
                "import { app } from './routes'\n"
                "serve({ fetch: app.fetch, port: 3000 })\n",
                encoding="utf-8",
            )
            (api_src / "worker.ts").write_text(
                "import { createServer } from 'node:http'\n"
                "import { Pool } from 'pg'\n"
                "const pool = new Pool()\n"
                "const server = createServer(() => {})\n"
                "server.listen(3001)\n"
                "process.on('SIGTERM', () => server.close())\n",
                encoding="utf-8",
            )
            (api_src / "app.ts").write_text(
                "import { createServer } from 'node:http'\n"
                "import { Pool } from 'pg'\n"
                "const pool = new Pool()\n"
                "const server = createServer(() => {})\n"
                "server.listen(3002)\n"
                "process.on('SIGTERM', async () => { server.close(); await pool.end() })\n",
                encoding="utf-8",
            )

            res = run_node([str(AUDIT_SCRIPT), str(root), "--json"])
            self.assertEqual(res.returncode, 0, msg=res.stderr)
            report = json.loads(res.stdout)
            by_rule = report["summary"]["byRule"]

            self.assertEqual(by_rule.get("NGINX_MISSING_ALWAYS"), 1)
            self.assertEqual(by_rule.get("NGINX_HEADER_DROP"), 1)  # /assets/ only, NOT /safe-assets/
            self.assertEqual(by_rule.get("HTML_BLOCKING_EXTERNAL_RESOURCE"), 2)  # font link + sync script only
            self.assertEqual(by_rule.get("PACKAGE_MISSING_SIDE_EFFECTS"), 1)
            self.assertEqual(by_rule.get("CATALOG_DRIFT"), 1)
            self.assertEqual(by_rule.get("INTERNAL_STAR_BARREL"), 1)  # apps/web/src/features/index.ts only
            self.assertEqual(by_rule.get("DOCKERFILE_RAW_BUILD_BYPASS"), 1)
            self.assertEqual(by_rule.get("BACKEND_SHUTDOWN_CHECK"), 2)  # server.ts + worker.ts, NOT app.ts

            dropped_finding = next(f for f in report["findings"] if f["rule"] == "NGINX_HEADER_DROP")
            self.assertIn("referrer-policy", dropped_finding["detail"])
            self.assertIn("x-content-type-options", dropped_finding["detail"])

            barrel_finding = next(f for f in report["findings"] if f["rule"] == "INTERNAL_STAR_BARREL")
            self.assertEqual(barrel_finding["file"], "apps/web/src/features/index.ts")

    def test_base_attribution_separates_changed_from_untouched_files(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            git(root, "init", "-q")
            git(root, "config", "user.email", "test@example.com")
            git(root, "config", "user.name", "Test User")
            (root / "base.html").write_text(
                '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Base" />\n',
                encoding="utf-8",
            )
            git(root, "add", ".")
            git(root, "commit", "-q", "-m", "base")
            base_sha = git(root, "rev-parse", "HEAD").stdout.strip()

            git(root, "checkout", "-q", "-b", "feat/split")
            (root / "new.html").write_text(
                '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=New" />\n',
                encoding="utf-8",
            )
            git(root, "add", ".")
            git(root, "commit", "-q", "-m", "split")

            res = run_node([str(AUDIT_SCRIPT), str(root), "--base", base_sha, "--json"])
            self.assertEqual(res.returncode, 0, msg=res.stderr)
            report = json.loads(res.stdout)
            attrs = {f["file"]: f["attribution"] for f in report["findings"]}
            self.assertEqual(attrs["base.html"], "untouched-vs-base")
            self.assertEqual(attrs["new.html"], "changed-in-branch")


if __name__ == "__main__":
    unittest.main()
