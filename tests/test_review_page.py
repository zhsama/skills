from pathlib import Path
import re
import unittest


ROOT = Path(__file__).resolve().parents[1]
SKILL_DIR = ROOT / "skills/shared/review-page"
EXPECTED_FILES = {
    "SKILL.md",
    "references/visual-and-ui-diffs.md",
}


class ReviewPageSkillTests(unittest.TestCase):
    def test_exact_two_file_pure_markdown_layout(self):
        actual = {
            path.relative_to(SKILL_DIR).as_posix()
            for path in SKILL_DIR.rglob("*")
            if path.is_file() and path.name != ".DS_Store"
        }
        self.assertEqual(actual, EXPECTED_FILES)

    def test_frontmatter_and_relative_links_resolve(self):
        skill_md = (SKILL_DIR / "SKILL.md").read_text(encoding="utf-8")
        self.assertTrue(skill_md.startswith("---\n"))
        self.assertIn("\nname: review-page\n", skill_md)
        self.assertIn("\ndescription:", skill_md)

        link_re = re.compile(r"\[[^\]]+\]\(([^)#]+)(?:#[^)]+)?\)")
        for rel in EXPECTED_FILES:
            src = SKILL_DIR / rel
            text = src.read_text(encoding="utf-8")
            for target in link_re.findall(text):
                if target.startswith(("http://", "https://", "file://")):
                    continue
                self.assertTrue((src.parent / target).resolve().exists(), f"{rel} -> broken link {target}")

    def test_core_review_page_and_global_rule_invariants(self):
        skill = (SKILL_DIR / "SKILL.md").read_text(encoding="utf-8")
        visual = (SKILL_DIR / "references/visual-and-ui-diffs.md").read_text(encoding="utf-8")
        rules = (ROOT / "rules/AGENTS.md").read_text(encoding="utf-8")

        for phrase in ("When to use vs. skip", "Use Visual Explainer mode", "never ASCII/`text` pseudo-diagrams", "Hard prose budget", "Plan page", "Acceptance page", "Title each item by what you chose", "Never attach an unviewed image"):
            self.assertIn(phrase, skill)
        for phrase in ("UI before/after capture protocol", "Mandatory self-check", "Split Slider", "html_render"):
            self.assertIn(phrase, visual)
        self.assertIn("review-page", rules)
        self.assertIn("回答格式标准", rules)


if __name__ == "__main__":
    unittest.main()
