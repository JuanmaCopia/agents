# @juancopia/agents

Most teams manage coding-agent context the same way at first. You write one `AGENTS.md` or `CLAUDE.md`, and every time an agent makes a mistake, you add another rule. A few months later the file is huge, half of it is outdated, and your agents start missing the rules you actually care about.

`@juancopia/agents` installs a lightweight knowledge setup into any repository for **Claude Code, Codex, Cursor, Antigravity, and OpenCode**. Instead of loading every rule on every task, your agent reads one small routing index up front and opens only the files that match the work. On [Strent](https://strent.dev), the SaaS this grew out of, about 6,000 lines of project docs sit behind a 100-line index.

```sh
cd your-project
npx @juancopia/agents init
```

It installs only into your repository, runs nothing in the background, and comes back out cleanly with `npx @juancopia/agents remove`.

**Prefer to install manually?** That is all `init` does:

1. Paste [`modules/knowledge/instructions.md`](modules/knowledge/instructions.md) into your `AGENTS.md` (or `CLAUDE.md`) so your agent checks `.agents/knowledge/REGISTRY.yaml` before working and keeps it current.
2. Copy [`modules/knowledge/skills/curate-knowledge`](modules/knowledge/skills/curate-knowledge) into `.agents/skills/curate-knowledge/` (and `.claude/skills/curate-knowledge/` if you use Claude Code). This skill builds, updates, and tidies your knowledge base.

## How it works

Three habits keep this working months later instead of turning into another stale docs folder.

### 1. One small index instead of a giant prompt

The always-loaded file stays short, and the rest lives behind one routing index:

```text
AGENTS.md                               always loaded: a few lines
└─ .agents/knowledge/REGISTRY.yaml      read before each task: one line per domain
   └─ .agents/knowledge/<domain>/*.md   opened only when the summary matches the task
```

The habit that keeps `REGISTRY.yaml` small for months: **each summary says when to read the file, never what is inside it.**

```yaml
domains:
  - id: engineering
    summary: Read when changing application code, its tests, or the release pipeline.
    files:
      - engineering/architecture.md  # read before adding a module or crossing a layer boundary
      - engineering/testing.md       # read when writing or changing tests

  - id: product
    summary: Read when deciding user-facing behavior, wording, pricing, or what is in scope.
    files:
      - product/principles.md
      - product/rejected-ideas.md    # read before proposing a feature
```

When summaries describe contents, they grow with every edit and fall out of sync. When they describe the task that needs the file, you can add ten new rules inside a doc without touching the index.

Notice what else fits in the same index: product scope, wording, and rejected ideas right next to code architecture. An agent editing landing page copy loads product decisions and skips database rules; an agent changing backend code skips marketing guidelines. See [`examples/REGISTRY.yaml`](examples/REGISTRY.yaml) for a fuller example.

### 2. Stop project docs from rotting

Writing docs for agents is easy in week one. Keeping them trustworthy six months later is the hard part.

The `curate-knowledge` skill puts anything entering `.agents/knowledge/` through one test: **would a future agent, months from now, make a concrete mistake without this?**

Only what the code cannot show makes the cut: rejected approaches and why, scope boundaries, cross-cutting invariants, and hard-won gotchas. Two real examples from a production repo:

- Do not spread database rows that have a `level` column into logs, because it silently overwrites the log's severity.
- Keep static sites on the same host as the API, because proxying authenticated API traffic through another vendor would add a new data subprocessor to our privacy terms.

Everything else stays out: code mechanics, schemas, Git history, and status words like "currently" or "not yet". If a number lives in code, the doc points to that file and records only the why, so it cannot go stale when the number changes.

Updating happens during normal work. Before adding a rule, the skill searches existing docs and instruction files to avoid duplicates. When a code change makes an entry false, the agent fixes it in the same task. When a code review catches a bug from an unwritten rule, that lesson goes straight into `.agents/knowledge/`. And when older parts of a repo drift anyway, you can ask your agent to run a sweep and prune what is stale.

### 3. Stop your own docs from blocking you

Once project docs stay thorough and clean, a weirder problem shows up. You ask for a change that clashes with an older decision, and instead of asking whether that decision still makes sense, the agent applies the rule literally and quotes your own doc back at you as a blocker.

The installed instructions include one rule for this: treat `.agents/knowledge/` as the decisions made so far, not law. Before applying a rule, the agent checks whether it still fits the current task and still serves its original reason. If it does not, it flags the conflict, proposes an exception or a rule change, waits for your okay, and updates the doc once you approve.

## Getting started

Run `init` from the root of a project repository (requires Node.js 22+):

```sh
cd your-project
npx @juancopia/agents init
```

Without flags, it detects which tools you use (from files like `.claude/` or `.cursor/`, or from your `PATH`) and asks you to confirm before writing anything.

### Migrating an existing `AGENTS.md`, `CLAUDE.md`, or docs

Right after installing, paste this prompt to your coding agent:

> Use the curate-knowledge skill to initialize `.agents/knowledge/` for this repository, migrating the durable rules that are in `AGENTS.md`, `CLAUDE.md`, or the docs today.

The skill keeps only rules a future agent would make a concrete mistake without, groups them by the task that needs them, and asks before trimming anything out of your existing instruction files.

### Starting fresh

You do not need to create `.agents/knowledge/` upfront. Leave it empty and let your agent create it with the first decision worth keeping.

### Day to day

Once set up, there is no extra ceremony:

- **Before each task**, your agent reads `REGISTRY.yaml` and opens only the files that match the work.
- **After a task or review**, it runs `curate-knowledge` to record durable decisions and fix anything your change made false.
- **Periodically**, ask your agent to *"use curate-knowledge to sweep `.agents/knowledge/`"* to clean out drift in areas you rarely touch.

To undo everything `init` added:

```sh
npx @juancopia/agents remove
```

`remove` deletes only the managed block and the `curate-knowledge` skill folder. It never touches your own instructions, your other skills, or `.agents/knowledge/`.

## Why it installs per repository

`@juancopia/agents` installs into the repository only, never into your home directory:

- **You can review it.** Every change shows up in `git diff`, and removing it is a revert.
- **Your team gets it.** Whoever clones the repository has the same instructions, skill, and knowledge base, with nothing else to install.
- **It is safe.** User-level paths differ by tool and operating system, and some tools keep a single global instruction slot that an installer would have to overwrite.

## Reference

<details>
<summary>CLI flags (<code>init</code> and <code>remove</code>)</summary>

Skip the interactive prompt with `--yes` (or `-y`) or explicit tool flags:

```sh
npx @juancopia/agents init --yes               # every detected tool
npx @juancopia/agents init --claude --codex    # exactly these tools

npx @juancopia/agents remove                   # asks which installed layouts to remove
npx @juancopia/agents remove --yes             # everything it installed
npx @juancopia/agents remove --claude          # only the Claude Code layout
```

Available tool flags:

- `--claude` for Claude Code
- `--codex`, `--cursor`, `--antigravity` (or `--agy`), `--opencode` for the other four

Codex, Cursor, Antigravity, and OpenCode read the same files, so passing any one of their flags installs or removes the shared layout for all four.

</details>

<details>
<summary>Files written per tool and safety guarantees</summary>

| Tool | Instructions | Skill |
| --- | --- | --- |
| Codex, Cursor, Antigravity, OpenCode | `AGENTS.md` | `.agents/skills/curate-knowledge/` |
| Claude Code | `AGENTS.md`, or your existing `CLAUDE.md` / `.claude/CLAUDE.md` | `.claude/skills/curate-knowledge/` |

Claude Code reads `AGENTS.md` as long as the repository has no `CLAUDE.md`, `.claude/CLAUDE.md`, or `CLAUDE.local.md`, so `init` does not create a `CLAUDE.md` that would hide your `AGENTS.md`. It writes to a Claude-specific file only where one already exists (or when `CLAUDE.local.md` is present). Claude Code loads project skills only from `.claude/skills/`, so the skill is copied there as well.

Safety guarantees:

- `init` edits only the block between `<!-- BEGIN agents:knowledge -->` and `<!-- END agents:knowledge -->`. Everything else in the file stays byte for byte, including line endings and a UTF-8 BOM. Running `init` again updates the block in place. If you installed manually and later want `init` or `remove` to manage the block, wrap what you pasted in those two marker lines.
- Every target is checked before anything is written. If a file is not UTF-8 or a path is an unexpected symlink, the command stops with nothing changed.
- `init` owns the `curate-knowledge` skill folder by name. Running it again replaces `.agents/skills/curate-knowledge/` and `.claude/skills/curate-knowledge/` with the packaged copy, so keep your own skill edits in a separate folder.
- If `CLAUDE.md` is a symlink to `AGENTS.md`, or `.claude/skills` to `.agents/skills` (either direction), the real target is written once.
- `init` refuses to run in your home directory, never touches user-level tool config, and never creates `.agents/knowledge/` on its own.
- When Claude Code and the shared layout both use `AGENTS.md`, removing one keeps the managed block until the other is removed too, and `remove` cleans up directories it leaves empty.

</details>

## License

MIT
