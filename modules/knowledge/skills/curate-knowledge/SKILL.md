---
name: curate-knowledge
description: Keep durable repository knowledge in `.agents/knowledge/` small, correct, and routable. Use after a task or a code review settles a decision, invariant, or convention that future sessions could not recover from the code; when asked to sweep, review, or tidy existing knowledge; and when asked to initialize the knowledge base or migrate rules out of an existing `AGENTS.md`, `CLAUDE.md`, or docs. Run it without being asked when finished work settled such an outcome.
---

# Goal

Keep `.agents/knowledge/` small, correct, and routable, so a future agent finds
the rules it cannot see in the code. Changing nothing is a good outcome when
nothing qualifies.

Pick the workflow that matches the request:

- **Curate** when a task, review, or discussion reached a settled outcome.
- **Sweep** when invoked without a settled outcome, or asked to review or tidy
  knowledge.
- **Bootstrap or migrate** when `.agents/knowledge/REGISTRY.yaml` does not exist
  yet and the user asks to initialize knowledge or to migrate existing
  instruction files or docs.

Every workflow applies the same admission bar and the same registry format.

# What qualifies

An entry earns its place only if it is one of:

1. Intent the code cannot show: planned units, deferred decisions, scope
   boundaries, and rejected approaches with the reason.
2. Cross-cutting invariants that span many files and are easy to violate, such
   as dependency direction.
3. Norms that constrain new code: naming, layout, error namespaces, required
   commands.

It must also pass this test: would a future agent, months from now, make a
concrete mistake without it? That excludes:

- what was done, which Git history keeps, and progress or status;
- mechanics the code, schema, config, or tests already show, such as flow
  steps, data shapes, or a table of commands or settings;
- feature descriptions a spec or the code already holds, and anything an agent
  learns in its first few file reads;
- task lists and current gaps, which belong wherever the project tracks work;
  knowledge keeps only the principle behind them;
- anything knowledge or an instruction file already states.

Check each claim against the current source. A claim only the conversation
supports is recorded as intent or dropped.

Never copy a value that lives in source or config, such as a limit or a count.
Name the file that owns it and record only the rule or the reason, so the entry
cannot go stale.

Words such as "today", "currently", "not yet", "is implemented", or "was
removed" mark status or history. Rewrite the entry as a lasting rule or delete
it. A removal survives only as "do not reintroduce X because Y".

# Registry

`.agents/knowledge/REGISTRY.yaml` is how agents find knowledge. Every agent
reads it before each task, so keep it cheap to read. It is a single top-level
`domains:` sequence, and each entry has exactly these keys:

- `id`: a kebab-case identifier for the domain.
- `summary`: one sentence naming the work that needs the domain. It is a
  trigger ("Read when ..."), not a description of what the files say.
- `files`: a non-empty list of markdown paths relative to `.agents/knowledge/`.
  A path may carry an inline `# read ...` comment that routes within the
  domain when not every task needs every file.

```yaml
domains:
  - id: testing-norms
    summary: Read when writing or changing tests for the API or its fixtures.
    files:
      - testing-norms/fixtures.md
      - testing-norms/api-contracts.md  # read when a test crosses the HTTP boundary
```

Update a summary only when the work that needs its files changes, as when
content moves between files or a file gains a new kind of reader. Adding detail
within a covered topic leaves it alone. When you edit a domain whose summary
lists contents, rewrite that summary as a trigger.

# Curate

Use after a task, a code review, or a discussion reached a stable outcome.

1. Read `REGISTRY.yaml`, then only the files that could own each rule.
2. In the files covering areas the work touched, correct entries the work made
   false and delete ones the code now makes obvious. In each section you write
   into, also delete entries that fail What qualifies, before adding anything.
3. Before adding or moving a rule, grep `.agents/knowledge/` and every
   `AGENTS.md` and `CLAUDE.md` for its distinctive tokens, such as identifiers,
   numbers, and environment variable names. The registry alone misses
   statements made elsewhere.
4. Put each rule in one place: the narrowest existing file that covers all its
   future uses. Consolidate any other statement of it into that file, leaving a
   pointer where readers of the old location still need one. When an
   instruction file already states the rule, the knowledge copy goes.
5. Create a file only when no existing one owns the topic. When
   `.agents/knowledge/` or its `REGISTRY.yaml` does not exist yet, create them
   together with the first admitted entry, never empty.
6. Write entries in place as short imperatives, then apply the registry rule
   above.

Split a file when it serves readers doing different tasks, signaled by a
summary that lists unrelated topics or a section only one kind of change needs.
Size alone is not a reason.

Write only under `.agents/knowledge/`. If an instruction file such as
`AGENTS.md` or `CLAUDE.md` contradicts the outcome, report it instead of
editing it.

# Sweep

Drift also accumulates outside the areas recent work touched. When invoked
without a settled outcome, or asked to review or tidy knowledge, check all of
it:

- compare every registry summary with the content of its files;
- check every claim against current source and config;
- find facts stated more than once across `.agents/knowledge/` and any
  `AGENTS.md` or `CLAUDE.md`;
- find status and history phrasing;
- find files that serve unrelated readers.

Fix each finding by the rules above where the evidence settles it, and report
what needs the user's judgment.

# Bootstrap or migrate

Use when `.agents/knowledge/REGISTRY.yaml` does not exist yet and the user asks
to initialize knowledge, or to migrate what is in `AGENTS.md`, `CLAUDE.md`, or
docs.

1. Inspect those files and the codebase. List candidate rules and keep only
   the ones that pass What qualifies, each checked against the current source.
   Most of a long instruction file is mechanics the code already shows.
2. Group what survives by the task that needs it, not by the file it came
   from, and write one file per group under `.agents/knowledge/<domain>/`.
3. Create `REGISTRY.yaml` with one domain per group.
4. State each fact once. A rule every task needs stays in the instruction file
   and is not copied into knowledge; a rule that moved into knowledge leaves
   the instruction file. What remains in `AGENTS.md` or `CLAUDE.md` is the
   high-level overview and the pointers agents need on every task.
5. Changing the user's existing instruction files or docs needs their explicit
   approval. Show which lines you would trim or move and where each went, and
   edit those files only after the user approves. Until then, write only under
   `.agents/knowledge/` and report the duplicates you left in place.

If nothing passes the bar, say so and create nothing.
