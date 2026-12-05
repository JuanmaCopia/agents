# Validation

## Tests

- Never test text. The skills this package installs (`modules/<module>/skills/`), the instruction block, the
  README, and the program's messages are prose that changes freely, and a test that pins a phrase has to be
  rewritten whenever the text is, only to pass again. For a shipped skill, test only its format (the
  frontmatter a tool needs to load it), never its body.
- Assert the state a command leaves. For a message, assert only what it refers to: paths, flags, and tool
  names (`someNoteNames` in `test/helpers.ts`). A refusal test may also match one term for the kind of
  problem, to prove the right check fired.
- Tests must never delete or rebuild this repository's `dist/`. Test files run in parallel and
  `test/cli.test.ts` runs `dist/cli.js`, which `pretest` built. Test packaging on a temporary copy of the
  sources, as the `npm pack` test does.
- Cover each new symlink or path case for both commands (`test/init.test.ts` and `test/remove.test.ts`).
  `remove` reads the same paths as `init` and is easy to leave untested.
- Pass `symlinkTest` from `test/helpers.ts` as the options of every test that creates a symlink; it skips the
  test where creating symlinks needs privileges.

## Checking the declared Node minimum

The local Node is usually newer than the minimum in `package.json` `engines`, so `npm test` does not cover
it. To run the suite on that line:

    npm run build
    npx -y -p node@<major> node --import tsx --test "test/**/*.test.ts"

On the exact first release of that line, leave out `test/cli.test.ts` (its packaging test shells out to an
npm that does not run there) and run `dist/cli.js init` and `remove` by hand in a temporary directory.

## Exercising the real prompts

The tests inject the prompt, so only a pseudo-terminal exercises the `@inquirer/prompts` UI. Run
`dist/cli.js` under one (Python `pty.fork` works) in a temporary repository, starting `node` by its absolute
path, with `HOME` set to another temporary directory and `PATH` to an empty one, so detection sees only what
the repository holds. Wait for the prompt text before sending keys: Space is `b" "`, Enter is `b"\r"`. Kill
the child on a timeout, or a waiting prompt hangs the run.
