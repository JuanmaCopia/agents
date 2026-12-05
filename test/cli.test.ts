import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cp, lstat, readFile, symlink } from "node:fs/promises";
import path from "node:path";
import test, { type TestContext } from "node:test";

import { BEGIN, PACKAGE_ROOT, exists, makeRepo, snapshot, tempDir, tree } from "./helpers.js";

const CLI = path.join(PACKAGE_ROOT, "dist", "cli.js");

interface CliResult {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

/** Runs the compiled CLI as a user would, with piped (non-TTY) stdio, an isolated home, and an empty PATH. */
async function cli(t: TestContext, cwd: string, args: string[], home?: string): Promise<CliResult> {
  const isolatedHome = home ?? (await tempDir(t, "agents-home-"));
  const emptyPath = await tempDir(t, "agents-path-");
  const result = spawnSync(process.execPath, [CLI, ...args], {
    cwd,
    encoding: "utf8",
    env: { HOME: isolatedHome, USERPROFILE: isolatedHome, PATH: emptyPath }
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

test("the compiled CLI exists (run `npm run build` or `npm test`) and is what the `agents` command runs", async () => {
  assert.ok((await lstat(CLI)).isFile());
  assert.match(await readFile(CLI, "utf8"), /^#!\/usr\/bin\/env node\n/);
  const pkg = JSON.parse(await readFile(path.join(PACKAGE_ROOT, "package.json"), "utf8")) as { bin: Record<string, string> };
  assert.equal(path.resolve(PACKAGE_ROOT, pkg.bin.agents ?? ""), CLI);
});

test("--help and -h print usage for both commands and every flag", async (t) => {
  const repo = await makeRepo(t);
  for (const args of [["--help"], ["-h"], ["init", "--help"], ["remove", "-h"]]) {
    const result = await cli(t, repo, args);
    assert.equal(result.status, 0, args.join(" "));
    assert.equal(result.stderr, "");
    for (const expected of ["init", "remove", "--claude", "--codex", "--cursor", "--antigravity", "--agy", "--opencode", "--yes", "-y", "--help", "-h"]) {
      assert.ok(result.stdout.includes(expected), `help should mention ${expected}`);
    }
  }
  assert.deepEqual(await tree(repo), []);
});

test("unknown commands and flags exit non-zero with a short stderr message and write nothing", async (t) => {
  const repo = await makeRepo(t, { "AGENTS.md": "# Project\n" });
  const before = await snapshot(repo);
  // Each case: the arguments, and the one the error must name.
  const cases: Array<[string[], string]> = [
    [["install"], "install"],
    [["--module", "knowledge"], "--module"],
    [["init", "--claude", "--force"], "--force"],
    [["remove", "--all"], "--all"],
    [["remove", "--claude", "extra"], "extra"],
    [["init", "--bogus", "--help"], "--bogus"]
  ];
  for (const [args, offender] of cases) {
    const result = await cli(t, repo, args);
    assert.notEqual(result.status, 0, args.join(" "));
    assert.equal(result.stdout, "", args.join(" "));
    assert.ok(result.stderr.includes(offender), `${args.join(" ")}: ${result.stderr}`);
    assert.ok(result.stderr.trim().split("\n").length <= 2, `error should be concise: ${result.stderr}`);
  }
  assert.deepEqual(await snapshot(repo), before);
});

test("without flags on a non-TTY, init and remove fail and name --yes and the tool flags", async (t) => {
  const repo = await makeRepo(t);
  const init = await cli(t, repo, []);
  assert.notEqual(init.status, 0);
  assert.match(init.stderr, /--yes/);
  assert.match(init.stderr, /--claude/);
  assert.deepEqual(await tree(repo), []);

  assert.equal((await cli(t, repo, ["--codex"])).status, 0);
  const before = await snapshot(repo);
  const remove = await cli(t, repo, ["remove"]);
  assert.notEqual(remove.status, 0);
  assert.match(remove.stderr, /--yes/);
  assert.match(remove.stderr, /--codex/);
  assert.deepEqual(await snapshot(repo), before);
});

test("--yes with no detected tool exits 0 with an explanation and writes nothing", async (t) => {
  const repo = await makeRepo(t, { "README.md": "x\n" });
  const result = await cli(t, repo, ["init", "-y"]);
  assert.equal(result.status, 0);
  assert.notEqual(result.stdout.trim(), "");
  assert.deepEqual(await tree(repo), ["README.md"]);

  const remove = await cli(t, repo, ["remove", "--yes"]);
  assert.equal(remove.status, 0);
  assert.notEqual(remove.stdout.trim(), "");
  assert.deepEqual(await tree(repo), ["README.md"]);
});

test("--yes detects tools from repository markers", async (t) => {
  const repo = await makeRepo(t, { "GEMINI.md": "x\n", ".claude/settings.json": "{}\n" });
  const result = await cli(t, repo, ["--yes"]);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(await exists(path.join(repo, ".agents/skills/curate-knowledge", "SKILL.md")), true);
  assert.equal(await exists(path.join(repo, ".claude/skills/curate-knowledge", "SKILL.md")), true);
});

test("init prints the repository, what it wrote, the notes, and the next step; remove undoes it", async (t) => {
  const repo = await makeRepo(t, { "AGENTS.md": "# Project\n" });
  const original = await snapshot(repo);

  const init = await cli(t, repo, ["init", "--claude", "--agy"]);
  assert.equal(init.status, 0, init.stderr);
  assert.equal(init.stderr, "");
  for (const expected of [
    repo,
    "AGENTS.md",
    ".agents/skills/curate-knowledge",
    ".claude/skills/curate-knowledge",
    // Only the note names the tool, and only the next step names the knowledge folder.
    "Claude Code",
    ".agents/knowledge/"
  ]) {
    assert.ok(init.stdout.includes(expected), `init output should mention ${expected}:\n${init.stdout}`);
  }
  assert.ok((await readFile(path.join(repo, "AGENTS.md"), "utf8")).startsWith(BEGIN));
  assert.equal(await exists(path.join(repo, ".agents/knowledge")), false);

  const remove = await cli(t, repo, ["remove", "-y"]);
  assert.equal(remove.status, 0, remove.stderr);
  for (const expected of [repo, "AGENTS.md", ".agents/skills/curate-knowledge", ".claude/skills/curate-knowledge"]) {
    assert.ok(remove.stdout.includes(expected), `remove output should mention ${expected}:\n${remove.stdout}`);
  }
  assert.deepEqual(await snapshot(repo), original);
});

test("remove --cursor says it targeted the layout shared by four tools, and partial removal explains the kept block", async (t) => {
  const repo = await makeRepo(t);
  assert.equal((await cli(t, repo, ["--cursor", "--claude"])).status, 0);

  const partial = await cli(t, repo, ["remove", "--claude"]);
  assert.equal(partial.status, 0, partial.stderr);
  // The skill that stays is named only by the note that explains why the block was kept.
  assert.ok(partial.stdout.includes(".agents/skills/curate-knowledge"), partial.stdout);

  const shared = await cli(t, repo, ["remove", "--cursor"]);
  assert.equal(shared.status, 0, shared.stderr);
  for (const tool of ["Codex", "Cursor", "Antigravity", "OpenCode"]) {
    assert.ok(shared.stdout.includes(tool), `the output should name ${tool}:\n${shared.stdout}`);
  }
  assert.deepEqual(await tree(repo), []);
});

test("the CLI refuses to run in the home directory", async (t) => {
  const home = await makeRepo(t);
  for (const args of [["init", "--claude"], ["init", "--yes"], ["remove", "--yes"], []]) {
    const result = await cli(t, home, args, home);
    assert.notEqual(result.status, 0, args.join(" "));
    assert.match(result.stderr, /home directory/i);
  }
  assert.deepEqual(await tree(home), []);
});

test("npm pack --dry-run from a tree without dist/ builds the CLI and lists the published files", async (t) => {
  const packed = await tempDir(t, "agents-pack-");
  for (const entry of ["package.json", "tsconfig.json", "src", "modules", "examples", "README.md", "LICENSE"]) {
    await cp(path.join(PACKAGE_ROOT, entry), path.join(packed, entry), { recursive: true });
  }
  // The build needs the compiler; a junction works on Windows without elevation.
  await symlink(path.join(PACKAGE_ROOT, "node_modules"), path.join(packed, "node_modules"), "junction");
  assert.equal(await exists(path.join(packed, "dist")), false);

  const result = spawnSync("npm", ["pack", "--dry-run", "--json"], {
    cwd: packed,
    encoding: "utf8",
    shell: process.platform === "win32"
  });
  assert.equal(result.status, 0, result.stderr);
  assert.ok((await lstat(path.join(packed, "dist", "cli.js"))).isFile(), "prepack should build dist/cli.js");

  const report = JSON.parse(result.stdout.slice(result.stdout.indexOf("["))) as Array<{ files: Array<{ path: string }> }>;
  const files = (report[0]?.files ?? []).map((file) => file.path);
  for (const expected of [
    "dist/cli.js",
    "modules/knowledge/instructions.md",
    "modules/knowledge/skills/curate-knowledge/SKILL.md",
    "examples/REGISTRY.yaml",
    "README.md",
    "LICENSE",
    "package.json"
  ]) {
    assert.ok(files.includes(expected), `tarball should contain ${expected}; got ${files.join(", ")}`);
  }
  const unexpected = files.filter((file) => /^(?:src|test|node_modules|\.mentor)\//.test(file) || file.endsWith(".tgz"));
  assert.deepEqual(unexpected, [], "tarball must not ship sources, tests, or records");
  assert.equal((await tree(packed)).some((entry) => entry.endsWith(".tgz")), false, "--dry-run must not write a tarball");
});
