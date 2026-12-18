# Skills

My agent skills and coding preferences. Codex-only workflows are marked below.

| Skill | Agent scope | Purpose |
| --- | --- | --- |
| [project-init](skills/shared/project-init/SKILL.md) | Cross-agent | Start JavaScript and TypeScript projects with my preferred tools. |
| [simplified](skills/shared/simplified/SKILL.md) | Cross-agent | Review and simplify TypeScript code. |
| [git-workflow](skills/shared/git-workflow/SKILL.md) | Cross-agent | Handle issues, commits, pull requests, and stacks. |
| [issue-brief](skills/shared/issue-brief/SKILL.md) | Cross-agent | Find and explain an open-source bug worth working on. |
| [ablation-experiment](skills/shared/ablation-experiment/SKILL.md) | Cross-agent | Test whether code or a design choice is necessary. |
| [split-architecture-review](skills/shared/split-architecture-review/SKILL.md) | Cross-agent | Design and review architecture splits, migrations, and reverse-proxy boundaries. |
| [empirical-ab-verify](skills/shared/empirical-ab-verify/SKILL.md) | Cross-agent | Verify high-risk review claims and fixes live in isolated Base-vs-Candidate A/B runs. |
| [node-modules-inspector](skills/shared/node-modules-inspector/SKILL.md) | Cross-agent | Inspect dependency duplicates, sizes, and maintenance opportunities. |
| [codex-downgrade](plugins/codex-tools/skills/codex-downgrade/SKILL.md) | Codex plugin (`codex-tools`) | Audit the serving model using local Codex sessions and routing evidence. |
| [agent-conversation-coordination](plugins/codex-tools/skills/agent-conversation-coordination/SKILL.md) | Codex plugin (`codex-tools`) | Coordinate with another agent in its existing conversation and verify its reply. Supports Claude Code and agy. |

Cross-agent skills live in `skills/shared/` and still require the tools and platform described in each skill.
Codex-only skills live in the `codex-tools` Codex plugin (`plugins/codex-tools/`), so `npx skills` installs only cross-agent skills and never places Codex-only workflows in shared `~/.agents/skills`.

## Install

### Cross-agent skills

Install all shared public skills globally:

```sh
npx skills add zhsama/skills -g -a codex --skill '*'
```

Or target another agent or choose individual skills:

```sh
npx skills add zhsama/skills -g -a claude-code --skill '*'
npx skills add zhsama/skills -g -a codex --skill git-workflow simplified
```

### Codex-only plugin

Install the Codex-only skills into Codex's own plugin store (`~/.codex/plugins/`):

```sh
codex plugin marketplace add zhsama/skills
codex plugin add codex-tools@zhsama-skills
```

To update the plugin later:

```sh
codex plugin marketplace upgrade zhsama-skills
```

See [AGENTS.md](AGENTS.md) for detailed installation, migration, and maintenance instructions.

## Private skills

These workflows are maintained in
[zhsama/skills-private](https://github.com/zhsama/skills-private), which requires
repository access. This public repository contains only these references:

| Skill | Source |
| --- | --- |
| `disk-junk-scan` | [Private skill](https://github.com/zhsama/skills-private/tree/main/skills/disk-junk-scan) |
| `anime-infuse` | [Private skill](https://github.com/zhsama/skills-private/tree/main/skills/anime-infuse) |
| `personal-context` | [Personal defaults](https://github.com/zhsama/skills-private/tree/main/skills/personal-context) |

```sh
npx skills add zhsama/skills-private -g -a codex --skill disk-junk-scan anime-infuse personal-context
```

Markdown references do not install dependencies. Install the private source
separately; installing all public skills does not install these workflows.

## Usage

```text
$simplified Review the current diff.
$git-workflow Create a draft pull request.
$codex-tools:codex-downgrade Audit recent sessions for model changes.
$codex-tools:agent-conversation-coordination Relay this review to the Claude Code session.
```

## For agents

See [AGENTS.md](AGENTS.md) for installation options, updates, and maintenance.
My global instructions live in [rules/AGENTS.md](rules/AGENTS.md).

Some workflows were informed by [Anthony Fu's skills](https://github.com/antfu/skills).

## License

[MIT](LICENSE). Adapted third-party files retain their own copyright notices;
see [PROVENANCE.md](PROVENANCE.md).
