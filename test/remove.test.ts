import assert from "node:assert/strict";
import { lstat, mkdir, readFile, readlink, rm, symlink } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

import { runInit, runRemove } from "../src/installer.js";
import type { InstallerDeps, PromptChoice, RemoveSummary, ToolId } from "../src/types.js";
import {
  BEGIN,
  END,
  UTF8_BOM,
  exists,
  makeRepo,
  managedBlock,
  payloadInstructions,
  snapshot,
  someNoteNames,
  symlinkTest,
  tempDir,
  testDeps,
  tree,
  write
} from "./helpers.js";

const STANDARD_SKILL = ".agents/skills/curate-knowledge";
const CLAUDE_SKILL = ".claude/skills/curate-knowledge";

async function init(repo: string, tools: ToolId[]): Promise<void> {
  await runInit({ yes: false, tools }, testDeps(repo));
}

function remove(repo: string, tools: ToolId[], overrides: Partial<InstallerDeps> = {}): Promise<RemoveSummary> {
  return runRemove({ yes: false, tools }, testDeps(repo, overrides));
}

function removeAll(repo: string): Promise<RemoveSummary> {
  return runRemove({ yes: true, tools: [] }, testDeps(repo));
}

async function text(repo: string, rel: string): Promise<string> {
  return readFile(path.join(repo, rel), "utf8");
}

test("remove refuses to run in the home directory before touching anything", async (t) => {
  const repo = await makeRepo(t);
  await init(repo, ["codex", "claude"]);
  const before = await snapshot(repo);
  const deps = testDeps(repo, { homeDir: repo, promptSelect: async () => assert.fail("prompt ran before the home check") });
  await assert.rejects(runRemove({ yes: true, tools: [] }, deps), /home directory/i);
  await assert.rejects(runRemove({ yes: false, tools: ["claude"] }, deps), /home directory/i);
  await assert.rejects(runRemove({ yes: false, tools: [] }, deps), /home directory/i);
  assert.deepEqual(await snapshot(repo), before);
});

test("init then remove --yes restores the repository byte for byte", async (t) => {
  const repo = await makeRepo(t, {
    "AGENTS.md": Buffer.concat([UTF8_BOM, Buffer.from("# Proyecto\r\n\r\nReglas  \r\n")]),
    "CLAUDE.md": "# Claude\n\nNo final newline",
    ".agents/knowledge/REGISTRY.yaml": "domains: []\n",
    ".agents/skills/mine/SKILL.md": "my skill\n",
    ".claude/settings.json": "{}\n",
    "src/index.ts": "export {};\n"
  });
  const original = await snapshot(repo);

  await init(repo, ["codex", "claude"]);
  assert.notDeepEqual(await snapshot(repo), original);
  const summary = await removeAll(repo);

  assert.deepEqual(await snapshot(repo), original);
  assert.deepEqual(summary.layouts, ["standard", "claude"]);
  assert.deepEqual(summary.changes, [
    { path: STANDARD_SKILL, action: "skill removed" },
    { path: CLAUDE_SKILL, action: "skill removed" },
    { path: "AGENTS.md", action: "block removed" },
    { path: "CLAUDE.md", action: "block removed" },
    { path: ".claude/skills", action: "directory removed" }
  ]);
  assert.deepEqual(summary.kept, []);
});

test("remove deletes files and directories that init created, leaving a fresh repository empty", async (t) => {
  const repo = await makeRepo(t);
  await init(repo, ["codex", "claude"]);
  const summary = await removeAll(repo);
  assert.deepEqual(await tree(repo), []);
  assert.deepEqual(summary.changes, [
    { path: STANDARD_SKILL, action: "skill removed" },
    { path: CLAUDE_SKILL, action: "skill removed" },
    { path: "AGENTS.md", action: "file deleted" },
    { path: ".agents/skills", action: "directory removed" },
    { path: ".agents", action: "directory removed" },
    { path: ".claude/skills", action: "directory removed" },
    { path: ".claude", action: "directory removed" }
  ]);
});

test("removing one layout keeps the shared AGENTS.md block until the other layout goes too", async (t) => {
  const repo = await makeRepo(t, { "AGENTS.md": "# Project\n" });
  await init(repo, ["codex", "claude"]);
  const installedAgents = await text(repo, "AGENTS.md");

  const partial = await remove(repo, ["claude"]);
  assert.equal(await text(repo, "AGENTS.md"), installedAgents);
  assert.equal(await exists(path.join(repo, ".claude")), false);
  assert.equal(await exists(path.join(repo, STANDARD_SKILL, "SKILL.md")), true);
  assert.deepEqual(partial.layouts, ["claude"]);
  assert.deepEqual(partial.changes, [
    { path: CLAUDE_SKILL, action: "skill removed" },
    { path: ".claude/skills", action: "directory removed" },
    { path: ".claude", action: "directory removed" }
  ]);
  // The note says which file kept its block and which skill still needs it.
  assert.equal(partial.notes.length, 1);
  assert.ok(someNoteNames(partial.notes, ["AGENTS.md", STANDARD_SKILL]));

  const rest = await remove(repo, ["codex"]);
  assert.equal(await text(repo, "AGENTS.md"), "# Project\n");
  assert.deepEqual(await tree(repo), ["AGENTS.md"]);
  assert.deepEqual(rest.changes, [
    { path: STANDARD_SKILL, action: "skill removed" },
    { path: "AGENTS.md", action: "block removed" },
    { path: ".agents/skills", action: "directory removed" },
    { path: ".agents", action: "directory removed" }
  ]);
});

test("removing the shared layout keeps the AGENTS.md block that Claude Code still reads", async (t) => {
  const repo = await makeRepo(t);
  await init(repo, ["claude"]);
  const before = await snapshot(repo);

  const summary = await remove(repo, ["cursor"]);
  assert.deepEqual(await snapshot(repo), before);
  assert.deepEqual(summary.changes, []);
  assert.ok(someNoteNames(summary.notes, ["AGENTS.md", CLAUDE_SKILL]));

  await remove(repo, ["claude"]);
  assert.deepEqual(await tree(repo), []);
});

test("a single shared-layout flag says which tools the shared layout serves", async (t) => {
  const repo = await makeRepo(t);
  await init(repo, ["cursor"]);
  const summary = await remove(repo, ["cursor"]);
  assert.deepEqual(await tree(repo), []);
  assert.deepEqual(summary.layouts, ["standard"]);
  assert.ok(
    someNoteNames(summary.notes, ["AGENTS.md", ".agents/skills", "Codex", "Cursor", "Antigravity", "OpenCode"]),
    summary.notes.join("\n")
  );

  const claudeOnly = await makeRepo(t);
  await init(claudeOnly, ["claude"]);
  const claudeSummary = await remove(claudeOnly, ["claude"]);
  assert.deepEqual(claudeSummary.notes, []);
});

test("remove never touches other skills, user instructions, or .agents/knowledge", async (t) => {
  const repo = await makeRepo(t, {
    "AGENTS.md": "# Project\n\nRules.\n",
    ".agents/knowledge/REGISTRY.yaml": "domains: []\n",
    ".agents/knowledge/engineering/testing.md": "- rule\n",
    ".claude/skills/mine/SKILL.md": "my skill\n"
  });
  await init(repo, ["codex", "claude"]);
  await removeAll(repo);

  assert.deepEqual(await tree(repo), [
    ".agents/",
    ".agents/knowledge/",
    ".agents/knowledge/REGISTRY.yaml",
    ".agents/knowledge/engineering/",
    ".agents/knowledge/engineering/testing.md",
    ".claude/",
    ".claude/skills/",
    ".claude/skills/mine/",
    ".claude/skills/mine/SKILL.md",
    "AGENTS.md"
  ]);
  assert.equal(await text(repo, "AGENTS.md"), "# Project\n\nRules.\n");
});

// Skill folders are owned by name: there is no ownership marker, so a folder someone wrote is deleted too.
test("remove deletes a curate-knowledge folder, whatever it holds", async (t) => {
  const repo = await makeRepo(t, {
    [`${STANDARD_SKILL}/SKILL.md`]: "a skill someone wrote by hand\n",
    [`${STANDARD_SKILL}/notes/extra.md`]: "extra\n",
    "AGENTS.md": `${BEGIN}\nours\n${END}\n\n# Project\n`
  });
  const summary = await remove(repo, ["codex"]);

  assert.deepEqual(await tree(repo), ["AGENTS.md"]);
  assert.equal(await text(repo, "AGENTS.md"), "# Project\n");
  assert.deepEqual(summary.kept, []);
});

test("remove keeps a leading BOM and CRLF line endings around the removed block", async (t) => {
  const user = "# Proyecto\r\n\r\nReglas.\r\n";
  const repo = await makeRepo(t, { "CLAUDE.md": Buffer.concat([UTF8_BOM, Buffer.from(user)]) });
  await init(repo, ["claude"]);
  assert.ok((await readFile(path.join(repo, "CLAUDE.md"))).includes(Buffer.from(BEGIN)));

  await remove(repo, ["claude"]);
  assert.deepEqual(await readFile(path.join(repo, "CLAUDE.md")), Buffer.concat([UTF8_BOM, Buffer.from(user)]));
});

test("an instruction file holding only a BOM and the block is deleted", async (t) => {
  const repo = await makeRepo(t, { "AGENTS.md": Buffer.concat([UTF8_BOM, Buffer.from(`${BEGIN}\r\nours\r\n${END}\r\n\r\n`)]) });
  const summary = await remove(repo, ["codex"]);
  assert.deepEqual(await tree(repo), []);
  assert.deepEqual(summary.changes, [{ path: "AGENTS.md", action: "file deleted" }]);
});

test("invalid UTF-8 or malformed markers in a targeted file fail before anything is removed", async (t) => {
  const broken: Record<string, [string | Uint8Array, RegExp]> = {
    "UTF-16": [Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("# Project\r\n", "utf16le")]), /AGENTS\.md.*UTF-8/s],
    "unmatched marker": [`${BEGIN}\nhalf\n`, /AGENTS\.md.*managed block/s],
    "duplicated block": [`${BEGIN}\na\n${END}\n${BEGIN}\nb\n${END}\n`, /AGENTS\.md.*managed block/s]
  };
  for (const [name, [content, error]] of Object.entries(broken)) {
    const repo = await makeRepo(t);
    await init(repo, ["codex", "claude"]);
    await write(repo, "AGENTS.md", content);
    const before = await snapshot(repo);

    await assert.rejects(remove(repo, ["codex"]), error, name);
    await assert.rejects(removeAll(repo), error, name);
    assert.deepEqual(await snapshot(repo), before, name);
  }
});

test("CLAUDE.md -> AGENTS.md: remove cleans the real file, keeps the symlink, and never leaves it dangling", symlinkTest, async (t) => {
  const withContent = await makeRepo(t, { "AGENTS.md": "# Shared\n" });
  await symlink("AGENTS.md", path.join(withContent, "CLAUDE.md"));
  await init(withContent, ["claude", "codex"]);
  const summary = await removeAll(withContent);
  assert.equal(await text(withContent, "AGENTS.md"), "# Shared\n");
  assert.equal(await readlink(path.join(withContent, "CLAUDE.md")), "AGENTS.md");
  assert.deepEqual(summary.changes.filter((change) => change.path.endsWith(".md")), [
    { path: "AGENTS.md", action: "block removed" }
  ]);

  const blockOnly = await makeRepo(t);
  await symlink("AGENTS.md", path.join(blockOnly, "CLAUDE.md"));
  await init(blockOnly, ["claude"]);
  const emptied = await remove(blockOnly, ["claude"]);
  assert.deepEqual(await tree(blockOnly), ["AGENTS.md", "CLAUDE.md"]);
  assert.equal(await text(blockOnly, "AGENTS.md"), "");
  assert.equal(await text(blockOnly, "CLAUDE.md"), "");
  assert.ok((await lstat(path.join(blockOnly, "CLAUDE.md"))).isSymbolicLink());
  assert.deepEqual(emptied.changes.find((change) => change.path === "AGENTS.md"), {
    path: "AGENTS.md",
    action: "file emptied"
  });
});

test("CLAUDE.md -> AGENTS.md: removing one layout keeps the block for the other", symlinkTest, async (t) => {
  const repo = await makeRepo(t, { "AGENTS.md": "# Shared\n" });
  await symlink("AGENTS.md", path.join(repo, "CLAUDE.md"));
  await init(repo, ["claude", "codex"]);
  const installed = await text(repo, "AGENTS.md");

  const summary = await remove(repo, ["codex"]);
  assert.equal(await text(repo, "AGENTS.md"), installed);
  assert.equal(await exists(path.join(repo, ".agents")), false);
  assert.ok(someNoteNames(summary.notes, ["AGENTS.md", CLAUDE_SKILL]));
});

test(".claude/skills -> .agents/skills: remove cleans the real directory and keeps the symlink target", symlinkTest, async (t) => {
  const repo = await makeRepo(t);
  await mkdir(path.join(repo, ".claude"));
  await mkdir(path.join(repo, ".agents"));
  await symlink("../.agents/skills", path.join(repo, ".claude/skills"));
  await init(repo, ["claude"]);

  const summary = await remove(repo, ["claude"]);
  assert.deepEqual(await tree(repo), [".agents/", ".agents/skills/", ".claude/", ".claude/skills"]);
  assert.equal(await readlink(path.join(repo, ".claude/skills")), "../.agents/skills");
  assert.deepEqual(summary.changes, [
    { path: STANDARD_SKILL, action: "skill removed" },
    { path: "AGENTS.md", action: "file deleted" }
  ]);
});

test(".claude/skills -> .agents/skills: removing one layout removes the shared skill, says so, and drops the block", symlinkTest, async (t) => {
  for (const flag of ["claude", "codex"] as ToolId[]) {
    const repo = await makeRepo(t, { "AGENTS.md": "# Project\n" });
    await mkdir(path.join(repo, ".claude"));
    await mkdir(path.join(repo, ".agents"));
    await symlink("../.agents/skills", path.join(repo, ".claude/skills"));
    await init(repo, ["codex", "claude"]);

    const summary = await remove(repo, [flag]);
    assert.equal(await exists(path.join(repo, STANDARD_SKILL)), false, flag);
    assert.equal(await text(repo, "AGENTS.md"), "# Project\n", flag);
    assert.ok((await lstat(path.join(repo, ".agents/skills"))).isDirectory(), flag);
    assert.ok((await lstat(path.join(repo, ".claude/skills"))).isSymbolicLink(), flag);
    // The note names the link and the tools of the layout that lost its skill too.
    const alsoAffected = flag === "claude" ? "Codex" : "Claude Code";
    assert.ok(someNoteNames(summary.notes, [".claude/skills", alsoAffected]), `${flag}: ${summary.notes.join(" | ")}`);
  }
});

test("symlinks that init would reject are left untouched and reported as kept", symlinkTest, async (t) => {
  const repo = await makeRepo(t, { "docs/rules.md": `${BEGIN}\nours\n${END}\n` });
  const outside = await tempDir(t);
  await write(outside, "curate-knowledge/SKILL.md", "x");
  await symlink("docs/rules.md", path.join(repo, "CLAUDE.md"));
  await mkdir(path.join(repo, ".claude"));
  await symlink(outside, path.join(repo, ".claude/skills"));
  await mkdir(path.join(repo, ".agents/skills"), { recursive: true });
  await symlink(path.join(outside, "curate-knowledge"), path.join(repo, STANDARD_SKILL));
  const before = await snapshot(repo);
  const outsideBefore = await snapshot(outside);

  const summary = await remove(repo, ["claude", "codex"]);
  assert.deepEqual(await snapshot(repo), before);
  assert.deepEqual(await snapshot(outside), outsideBefore);
  assert.deepEqual(summary.changes, []);
  assert.deepEqual(summary.kept.map((entry) => entry.path).sort(), [".claude/skills", STANDARD_SKILL, "CLAUDE.md"].sort());
  for (const entry of summary.kept) {
    assert.match(entry.reason, /symlink/i, entry.path);
  }
});

test("a symlinked .claude directory is not followed", symlinkTest, async (t) => {
  const repo = await makeRepo(t);
  const outside = await tempDir(t);
  await write(outside, "skills/curate-knowledge/SKILL.md", "x");
  await write(outside, "CLAUDE.md", `${BEGIN}\nours\n${END}\n`);
  await symlink(outside, path.join(repo, ".claude"));
  const outsideBefore = await snapshot(outside);

  const summary = await remove(repo, ["claude"]);
  assert.deepEqual(await snapshot(outside), outsideBefore);
  assert.deepEqual(summary.changes, []);
  assert.deepEqual(summary.kept.map((entry) => entry.path), [".claude"]);
});

test("a skills link inside a symlinked .claude is never read, so it cannot keep empty directories alive", symlinkTest, async (t) => {
  const repo = await makeRepo(t);
  const outside = await tempDir(t);
  await init(repo, ["codex"]);
  await symlink("../.agents/skills", path.join(outside, "skills"));
  await symlink(outside, path.join(repo, ".claude"));
  const outsideBefore = await snapshot(outside);

  const summary = await remove(repo, ["codex"]);
  assert.deepEqual(await tree(repo), [".claude"]);
  assert.deepEqual(await snapshot(outside), outsideBefore);
  assert.deepEqual(summary.changes, [
    { path: STANDARD_SKILL, action: "skill removed" },
    { path: "AGENTS.md", action: "file deleted" },
    { path: ".agents/skills", action: "directory removed" },
    { path: ".agents", action: "directory removed" }
  ]);
});

test("a CLAUDE.md that only reads like a link to AGENTS.md does not keep an emptied AGENTS.md", symlinkTest, async (t) => {
  const repo = await makeRepo(t);
  const outside = await tempDir(t);
  await mkdir(path.join(outside, "nested"));
  await init(repo, ["codex"]);
  await symlink(path.join(outside, "nested"), path.join(repo, "sub"));
  await symlink("sub/../AGENTS.md", path.join(repo, "CLAUDE.md"));

  const summary = await remove(repo, ["codex"]);
  assert.deepEqual(await tree(repo), ["CLAUDE.md", "sub"]);
  assert.deepEqual(summary.changes.find((change) => change.path === "AGENTS.md"), {
    path: "AGENTS.md",
    action: "file deleted"
  });
});

test("--yes removes every installed layout, including an orphaned block, and reports when nothing is installed", async (t) => {
  const repo = await makeRepo(t, { "README.md": "x\n" });
  const nothing = await removeAll(repo);
  assert.deepEqual(nothing.changes, []);
  assert.deepEqual(nothing.layouts, []);
  assert.ok(nothing.message, "an empty result says why");
  assert.deepEqual(await tree(repo), ["README.md"]);

  await init(repo, ["claude"]);
  await rm(path.join(repo, ".claude"), { recursive: true });
  const orphan = await removeAll(repo);
  assert.deepEqual(orphan.layouts, ["standard"]);
  assert.deepEqual(orphan.changes, [{ path: "AGENTS.md", action: "file deleted" }]);
  assert.deepEqual(await tree(repo), ["README.md"]);
});

test("--yes after Claude Code moved off AGENTS.md still cleans both files in one run", async (t) => {
  const repo = await makeRepo(t);
  await init(repo, ["claude"]);
  await write(repo, "CLAUDE.md", "# Added later\n");

  const summary = await removeAll(repo);
  assert.deepEqual(summary.layouts, ["standard", "claude"]);
  assert.deepEqual(await tree(repo), ["CLAUDE.md"]);
  assert.equal(await text(repo, "CLAUDE.md"), "# Added later\n");
});

test("without flags, remove prompts over the installed layouts only", async (t) => {
  const repo = await makeRepo(t, { "CLAUDE.md": "# Claude\n" });
  await init(repo, ["codex", "claude"]);
  let offered: readonly PromptChoice<string>[] = [];
  const summary = await remove(repo, [], {
    promptSelect: async (_message, choices) => {
      offered = choices;
      return choices.filter((choice) => choice.value === "claude").map((choice) => choice.value);
    }
  });

  assert.deepEqual(offered.map((choice) => [choice.value, choice.checked]), [
    ["standard", false],
    ["claude", false]
  ]);
  assert.match(offered[0]?.label ?? "", /Codex.*Cursor.*Antigravity.*OpenCode/s);
  assert.match(offered[1]?.label ?? "", /Claude Code/);
  assert.deepEqual(summary.layouts, ["claude"]);
  assert.equal(await text(repo, "CLAUDE.md"), "# Claude\n");
  assert.equal(await exists(path.join(repo, CLAUDE_SKILL)), false);
  assert.equal(await exists(path.join(repo, STANDARD_SKILL)), true);

  const second = await remove(repo, [], {
    promptSelect: async (_message, choices) => {
      assert.deepEqual(choices.map((choice) => choice.value), ["standard"]);
      return [];
    }
  });
  assert.deepEqual(second.changes, []);
  assert.ok(second.message, "an empty result says why");
  assert.equal(await exists(path.join(repo, STANDARD_SKILL)), true);
});

test("a block in the AGENTS.md both layouts read counts for the layout whose skill is installed", async (t) => {
  const cases: Array<[ToolId[], string[]]> = [
    [["claude"], ["claude"]],
    [["opencode"], ["standard"]],
    [["claude", "opencode"], ["standard", "claude"]]
  ];
  for (const [tools, expected] of cases) {
    const repo = await makeRepo(t);
    await init(repo, tools);
    let offered: string[] = [];
    await remove(repo, [], {
      promptSelect: async (_message, choices) => {
        offered = choices.map((choice) => choice.value);
        return [];
      }
    });
    assert.deepEqual(offered, expected, tools.join("+"));
    assert.deepEqual((await removeAll(repo)).layouts, expected, tools.join("+"));
    assert.deepEqual(await tree(repo), [], tools.join("+"));
  }
});

test("without flags and with nothing installed, remove says so without prompting", async (t) => {
  const repo = await makeRepo(t, { "AGENTS.md": "# Project\n" });
  const summary = await remove(repo, []);
  assert.ok(summary.message, "an empty result says why");
  assert.deepEqual(summary.changes, []);
  assert.deepEqual(await tree(repo), ["AGENTS.md"]);
});

test("a prompt that cannot run (non-TTY) fails remove without removing anything", async (t) => {
  const repo = await makeRepo(t);
  await init(repo, ["codex"]);
  const before = await snapshot(repo);
  const promptSelect = async (): Promise<never> => {
    throw new Error("not interactive: pass --yes or tool flags");
  };
  await assert.rejects(remove(repo, [], { promptSelect }), /--yes or tool flags/);
  assert.deepEqual(await snapshot(repo), before);
});

test("explicit flags for a layout that is not installed change nothing", async (t) => {
  const repo = await makeRepo(t, { "AGENTS.md": "# Project\n" });
  await init(repo, ["codex"]);
  const before = await snapshot(repo);
  const summary = await remove(repo, ["claude"]);
  assert.deepEqual(await snapshot(repo), before);
  assert.deepEqual(summary.changes, []);
  assert.ok(someNoteNames(summary.notes, ["AGENTS.md", STANDARD_SKILL]));
  assert.equal((await text(repo, "AGENTS.md")).startsWith(managedBlock(await payloadInstructions())), true);
});
