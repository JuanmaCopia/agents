# Installer safety

`init` and `remove` run inside someone else's repository. A wrong write or delete there cannot be undone by
this package, so these rules hold for every command that touches it.

- Plan, then apply. Do every read, path resolution, and validation before the first write or delete
  (`planInit` and `planRemove` in `src/installer.ts`). A refusal must leave the repository byte for byte as it
  was, so never add a check after the apply step has started.
- Never decide where a symlink leads from its text. `sub/../AGENTS.md` reads as `AGENTS.md`, but the OS
  resolves `sub` first and can land outside the repository, or nowhere. Ask the OS (`counterpartLinkProblem`
  in `src/fs-ops.ts`); do not replace that with `path.resolve` or `path.normalize` on the link target.
- Route every "is this path usable, and where does it lead" question through `resolvePath` in
  `src/targets.ts`. `remove` must use the same resolver as `init`: a link that `init` would refuse must never
  make `remove` keep or protect a file.
- Follow only the links listed in `COUNTERPART` (`src/targets.ts`), and only when they lead straight to a
  counterpart that is not itself a symlink. Refuse every other symlink instead of following it.
- Never look through a symlinked `.agents` or `.claude`: not to read, not to check that a file exists, not to
  prune.
- Delete only what is ours: the marked block, whatever sits at a shipped skill's path, and directories this
  run emptied. An empty directory or any other skill folder found in the repository belongs to the user.
- Skill folders are owned by name alone: `init` replaces and `remove` deletes whatever sits at a shipped
  skill's path, unless it is a symlink. Do not reintroduce an ownership marker file or a content check to
  protect hand-edited copies: the user rejected leaving an installer file in every repository that adopts
  the package, and accepted that such copies are overwritten.
- Start every command that touches the repository with `resolveRepoRoot` (`src/fs-ops.ts`). In the home
  directory the same relative paths are the tools' user-level configuration.
- The block markers (`instructionMarkers` in `src/text.ts`) and the skill folder names (`MODULES` in
  `src/modules.ts`) are a compatibility contract with repositories that already ran `init`. Do not rename
  either without still recognizing the old one, or `remove` and a later `init` stop finding earlier
  installs.
- Instruction files are the user's text. Decode them as strict UTF-8 and refuse on invalid bytes instead of
  replacing them; keep the BOM and the line ending the file already has.
