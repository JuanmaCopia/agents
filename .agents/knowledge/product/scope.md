# Product scope

Decisions that shape what `@juancopia/agents` installs and what it leaves out. The code shows only the
result; the reasons are here.

## Install targets

- Install per repository only. Do not add a global or user-level install; the reasons are in the README
  section "Why it installs per repository".
- Do not create `CLAUDE.md` by default. Claude Code stops reading `AGENTS.md` once any Claude-specific
  instruction file exists, so a new one would hide the repository's `AGENTS.md` from it. Create it only in
  the cases `claudeInstructionFile` in `src/targets.ts` handles.
- Write only the layouts defined in `src/targets.ts`. Do not add tool-specific folders such as `.cursor/`: a
  new tool joins the layout it already reads.
- Offer one prompt option per layout, not per tool: tools that share a layout get exactly the same files, and
  separate options suggest a difference that does not exist. A new tool that reads an existing layout joins
  that option and gets a flag that is a synonym for it.
- Copy skills; do not symlink them. Symlinks need Developer Mode on Windows.

## Modules

- A second module must need no migration in repositories that installed the first: do not change the first
  module's block markers or skill folder names to make room for it.
- Add the module picker and a module flag together with the second entry in `MODULES` (`src/modules.ts`),
  not before.

## Dependencies and prompts

- Keep prompts to the plain `@inquirer/prompts` ones. Do not add a TUI framework.
- Every runtime dependency must support the whole `engines` range in `package.json`. This is why
  `@inquirer/prompts` stays on the major pinned there: the next major drops part of that range. Raising
  `engines` is a breaking change the user decides.

## Shipped payload

- `modules/`, `examples/`, and `README.md` are the public product and must stand alone: no reference to
  Mentor, `.mentor/`, or any task-tracking tool.
