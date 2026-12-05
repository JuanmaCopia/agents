import assert from "node:assert/strict";
import { lstat, mkdir, readFile, readdir, readlink, symlink } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

import { runInit } from "../src/installer.js";
import type { InitSummary, InstallerDeps, PromptChoice, ToolId } from "../src/types.js";
import {
  BEGIN,
  END,
  PACKAGE_ROOT,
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

function init(repo: string, tools: ToolId[], overrides: Partial<InstallerDeps> = {}): Promise<InitSummary> {
  return runInit({ yes: false, tools }, testDeps(repo, overrides));
}

async function text(repo: string, rel: string): Promise<string> {
  return readFile(path.join(repo, rel), "utf8");
}

function count(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

/** The folder holds the packaged skill and nothing else: no leftovers, and no file of the installer's own. */
async function assertSkillInstalled(repo: string, skillRel: string): Promise<void> {
  const sourceDir = path.join(PACKAGE_ROOT, "modules/knowledge/skills/curate-knowledge");
  assert.equal(await text(repo, `${skillRel}/SKILL.md`), await readFile(path.join(sourceDir, "SKILL.md"), "utf8"));
  assert.deepEqual((await readdir(path.join(repo, skillRel))).sort(), (await readdir(sourceDir)).sort());
}

test("init refuses to run in the home directory before touching anything", async (t) => {
  const repo = await makeRepo(t, { "AGENTS.md": "# Home notes\n" });
  const before = await snapshot(repo);
  const deps = testDeps(repo, {
    homeDir: repo,
    detectTools: async () => assert.fail("detection ran before the home check"),
    promptSelect: async () => assert.fail("prompt ran before the home check")
  });
  await assert.rejects(runInit({ yes: false, tools: [] }, deps), /home directory/i);
  await assert.rejects(runInit({ yes: true, tools: ["claude"] }, deps), /home directory/i);
  assert.deepEqual(await snapshot(repo), before);
});

test("init compares real paths, so a symlinked spelling of home is still refused", symlinkTest, async (t) => {
  const repo = await makeRepo(t);
  const parent = await tempDir(t);
  const alias = path.join(parent, "home-alias");
  await symlink(repo, alias);
  await assert.rejects(init(repo, ["codex"], { homeDir: alias }), /home directory/i);
  await assert.rejects(runInit({ yes: false, tools: ["codex"] }, testDeps(alias, { homeDir: repo })), /home directory/i);
  assert.deepEqual(await tree(repo), []);
});

test("--codex --cursor share one layout and write it once, without creating .agents/knowledge", async (t) => {
  const repo = await makeRepo(t);
  const summary = await init(repo, ["codex", "cursor"]);

  assert.equal(await text(repo, "AGENTS.md"), `${managedBlock(await payloadInstructions())}\n`);
  await assertSkillInstalled(repo, STANDARD_SKILL);
  assert.deepEqual(await tree(repo), [
    ".agents/",
    ".agents/skills/",
    `${STANDARD_SKILL}/`,
    `${STANDARD_SKILL}/SKILL.md`,
    "AGENTS.md"
  ]);
  assert.equal(summary.repoDir, repo);
  assert.deepEqual(summary.layouts, ["standard"]);
  assert.deepEqual(summary.changes, [
    { path: "AGENTS.md", action: "created" },
    { path: STANDARD_SKILL, action: "installed" }
  ]);
  assert.deepEqual(summary.notes, []);
});

test("--claude in a fresh repository reuses AGENTS.md and creates no CLAUDE.md", async (t) => {
  const repo = await makeRepo(t);
  const summary = await init(repo, ["claude"]);

  assert.deepEqual(await tree(repo), [
    ".claude/",
    ".claude/skills/",
    `${CLAUDE_SKILL}/`,
    `${CLAUDE_SKILL}/SKILL.md`,
    "AGENTS.md"
  ]);
  await assertSkillInstalled(repo, CLAUDE_SKILL);
  assert.deepEqual(summary.changes, [
    { path: "AGENTS.md", action: "created" },
    { path: CLAUDE_SKILL, action: "installed" }
  ]);
  assert.equal(summary.notes.length, 1);
  assert.ok(someNoteNames(summary.notes, ["AGENTS.md", "CLAUDE.md"]));
});

test("--claude with only AGENTS.md updates it and keeps the user's content", async (t) => {
  const user = "# Project\n\nUse pnpm.\n";
  const repo = await makeRepo(t, { "AGENTS.md": user });
  const summary = await init(repo, ["claude"]);

  assert.equal(await text(repo, "AGENTS.md"), `${managedBlock(await payloadInstructions())}\n\n${user}`);
  assert.equal(await exists(path.join(repo, "CLAUDE.md")), false);
  assert.equal(await exists(path.join(repo, ".agents")), false);
  assert.deepEqual(summary.changes[0], { path: "AGENTS.md", action: "updated" });
});

test("--claude prefers an existing CLAUDE.md, then .claude/CLAUDE.md", async (t) => {
  const root = await makeRepo(t, { "CLAUDE.md": "# Claude rules\n", ".claude/CLAUDE.md": "nested\n" });
  await init(root, ["claude"]);
  assert.equal(count(await text(root, "CLAUDE.md"), BEGIN), 1);
  assert.ok((await text(root, "CLAUDE.md")).endsWith("\n\n# Claude rules\n"));
  assert.equal(await text(root, ".claude/CLAUDE.md"), "nested\n");
  assert.equal(await exists(path.join(root, "AGENTS.md")), false);

  const nested = await makeRepo(t, { ".claude/CLAUDE.md": "nested\n", "CLAUDE.local.md": "mine\n" });
  const summary = await init(nested, ["claude"]);
  assert.equal(count(await text(nested, ".claude/CLAUDE.md"), BEGIN), 1);
  assert.equal(await exists(path.join(nested, "CLAUDE.md")), false);
  assert.equal(await exists(path.join(nested, "AGENTS.md")), false);
  assert.equal(await text(nested, "CLAUDE.local.md"), "mine\n");
  assert.deepEqual(summary.changes[0], { path: ".claude/CLAUDE.md", action: "updated" });
  assert.deepEqual(summary.notes, []);
});

test("--claude with only CLAUDE.local.md creates CLAUDE.md and never edits the personal file", async (t) => {
  const repo = await makeRepo(t, { "CLAUDE.local.md": "my private notes\n", "AGENTS.md": "# Shared\n" });
  const summary = await init(repo, ["claude"]);

  assert.equal(await text(repo, "CLAUDE.md"), `${managedBlock(await payloadInstructions())}\n`);
  assert.equal(await text(repo, "CLAUDE.local.md"), "my private notes\n");
  assert.equal(await text(repo, "AGENTS.md"), "# Shared\n");
  assert.deepEqual(summary.changes[0], { path: "CLAUDE.md", action: "created" });
});

test("--codex --claude writes AGENTS.md once and installs the skill in both skills directories", async (t) => {
  const repo = await makeRepo(t);
  const summary = await init(repo, ["codex", "claude"]);

  assert.equal(await text(repo, "AGENTS.md"), `${managedBlock(await payloadInstructions())}\n`);
  assert.equal(await exists(path.join(repo, "CLAUDE.md")), false);
  await assertSkillInstalled(repo, STANDARD_SKILL);
  await assertSkillInstalled(repo, CLAUDE_SKILL);
  assert.deepEqual(summary.changes, [
    { path: "AGENTS.md", action: "created" },
    { path: STANDARD_SKILL, action: "installed" },
    { path: CLAUDE_SKILL, action: "installed" }
  ]);
});

test("--codex --claude with an existing CLAUDE.md puts a block in each instruction file", async (t) => {
  const repo = await makeRepo(t, { "CLAUDE.md": "# Claude\n" });
  await init(repo, ["claude", "codex"]);
  assert.equal(count(await text(repo, "AGENTS.md"), BEGIN), 1);
  assert.equal(count(await text(repo, "CLAUDE.md"), BEGIN), 1);
  assert.ok((await text(repo, "CLAUDE.md")).endsWith("# Claude\n"));
});

test("re-running init is idempotent and replaces the skill folder", async (t) => {
  const repo = await makeRepo(t, { "AGENTS.md": "# Project\r\n\r\nRules\r\n" });
  await init(repo, ["codex", "claude"]);
  const installed = await snapshot(repo);

  await write(repo, `${STANDARD_SKILL}/stale.md`, "left over from an older version\n");
  const summary = await init(repo, ["codex", "claude"]);
  assert.deepEqual(await snapshot(repo), installed);
  assert.deepEqual(summary.changes, [
    { path: "AGENTS.md", action: "unchanged" },
    { path: STANDARD_SKILL, action: "updated" },
    { path: CLAUDE_SKILL, action: "updated" }
  ]);
});

// Skill folders are owned by name: there is no ownership marker, so a folder someone wrote is replaced too.
test("init replaces an existing curate-knowledge folder, whatever it holds", async (t) => {
  const repo = await makeRepo(t, {
    [`${CLAUDE_SKILL}/SKILL.md`]: "a skill someone wrote by hand\n",
    [`${CLAUDE_SKILL}/notes/extra.md`]: "extra\n"
  });
  const summary = await init(repo, ["claude"]);

  await assertSkillInstalled(repo, CLAUDE_SKILL);
  assert.deepEqual(summary.changes, [
    { path: "AGENTS.md", action: "created" },
    { path: CLAUDE_SKILL, action: "updated" }
  ]);
});

test("init keeps a leading BOM at byte 0 and CRLF line endings in an existing file", async (t) => {
  const user = "# Proyecto\r\n\r\nReglas en español.\r\n";
  const repo = await makeRepo(t, { "AGENTS.md": Buffer.concat([UTF8_BOM, Buffer.from(user)]) });
  await init(repo, ["codex"]);

  const bytes = await readFile(path.join(repo, "AGENTS.md"));
  assert.deepEqual(bytes.subarray(0, 3), UTF8_BOM);
  assert.equal(bytes.indexOf(UTF8_BOM, 3), -1);
  const body = bytes.subarray(3).toString("utf8");
  assert.equal(body, `${managedBlock(await payloadInstructions(), "\r\n")}\r\n\r\n${user}`);
  assert.equal(/[^\r]\n/.test(body), false);
});

test("an existing block is updated in place, wherever the user moved it", async (t) => {
  const repo = await makeRepo(t, { "AGENTS.md": `# Project\n\n${BEGIN}\nold instructions\n${END}\n\n## More\n` });
  await init(repo, ["cursor"]);
  assert.equal(await text(repo, "AGENTS.md"), `# Project\n\n${managedBlock(await payloadInstructions())}\n\n## More\n`);
});

test("CLAUDE.md symlinked to AGENTS.md resolves to the real file and is written once", symlinkTest, async (t) => {
  const user = "# Shared rules\n";
  for (const tools of [["claude"], ["claude", "codex"]] as ToolId[][]) {
    const repo = await makeRepo(t, { "AGENTS.md": user });
    await symlink("AGENTS.md", path.join(repo, "CLAUDE.md"));
    const summary = await init(repo, tools);

    assert.equal(await text(repo, "AGENTS.md"), `${managedBlock(await payloadInstructions())}\n\n${user}`);
    assert.equal(await readlink(path.join(repo, "CLAUDE.md")), "AGENTS.md");
    assert.deepEqual(summary.changes.filter((change) => change.path.endsWith(".md")), [
      { path: "AGENTS.md", action: "updated" }
    ]);
    assert.ok(someNoteNames(summary.notes, ["CLAUDE.md", "AGENTS.md"]), summary.notes.join("\n"));
  }
});

test("a dangling CLAUDE.md -> AGENTS.md symlink gets its target created", symlinkTest, async (t) => {
  const repo = await makeRepo(t);
  await symlink("./AGENTS.md", path.join(repo, "CLAUDE.md"));
  await init(repo, ["claude"]);
  assert.equal(await text(repo, "AGENTS.md"), `${managedBlock(await payloadInstructions())}\n`);
  assert.equal(await readlink(path.join(repo, "CLAUDE.md")), "./AGENTS.md");
  assert.equal(await text(repo, "CLAUDE.md"), await text(repo, "AGENTS.md"));
});

test("AGENTS.md symlinked to CLAUDE.md resolves to the real CLAUDE.md", symlinkTest, async (t) => {
  const repo = await makeRepo(t, { "CLAUDE.md": "# Claude first\n" });
  await symlink(path.join(repo, "CLAUDE.md"), path.join(repo, "AGENTS.md"));
  const summary = await init(repo, ["codex", "claude"]);

  assert.equal(count(await text(repo, "CLAUDE.md"), BEGIN), 1);
  assert.ok((await lstat(path.join(repo, "AGENTS.md"))).isSymbolicLink());
  assert.deepEqual(summary.changes[0], { path: "CLAUDE.md", action: "updated" });
  assert.ok(someNoteNames(summary.notes, ["AGENTS.md", "CLAUDE.md"]));
});

test(".claude/skills symlinked to .agents/skills installs once in the real directory", symlinkTest, async (t) => {
  for (const tools of [["claude"], ["codex", "claude"]] as ToolId[][]) {
    const repo = await makeRepo(t, { ".agents/skills/mine/SKILL.md": "my own skill\n" });
    await mkdir(path.join(repo, ".claude"));
    await symlink("../.agents/skills", path.join(repo, ".claude/skills"));
    const summary = await init(repo, tools);

    await assertSkillInstalled(repo, STANDARD_SKILL);
    assert.equal(await readlink(path.join(repo, ".claude/skills")), "../.agents/skills");
    assert.equal(await text(repo, ".agents/skills/mine/SKILL.md"), "my own skill\n");
    assert.deepEqual(summary.changes.filter((change) => change.path.includes("skills")), [
      { path: STANDARD_SKILL, action: "installed" }
    ]);
    assert.ok(someNoteNames(summary.notes, [".claude/skills", ".agents/skills"]));
  }
});

test("a counterpart link stays direct with a trailing slash on a directory or another spelling of the repository path", symlinkTest, async (t) => {
  const slash = await makeRepo(t, { ".agents/skills/mine/SKILL.md": "my own skill\n" });
  await mkdir(path.join(slash, ".claude"));
  await symlink("../.agents/skills/", path.join(slash, ".claude/skills"));
  await init(slash, ["claude"]);
  await assertSkillInstalled(slash, STANDARD_SKILL);

  const repo = await makeRepo(t, { "AGENTS.md": "# Shared\n" });
  const alias = path.join(await tempDir(t), "repo-alias");
  await symlink(repo, alias);
  await symlink(path.join(alias, "AGENTS.md"), path.join(repo, "CLAUDE.md"));
  const summary = await init(repo, ["claude"]);
  assert.equal(count(await text(repo, "AGENTS.md"), BEGIN), 1);
  assert.ok((await lstat(path.join(repo, "CLAUDE.md"))).isSymbolicLink());
  assert.deepEqual(summary.changes[0], { path: "AGENTS.md", action: "updated" });
});

test(".agents/skills symlinked to .claude/skills resolves the other way too", symlinkTest, async (t) => {
  const repo = await makeRepo(t);
  await mkdir(path.join(repo, ".claude"));
  await mkdir(path.join(repo, ".agents"));
  await symlink("../.claude/skills", path.join(repo, ".agents/skills"));
  await init(repo, ["opencode"]);
  await assertSkillInstalled(repo, CLAUDE_SKILL);
  assert.ok((await lstat(path.join(repo, ".agents/skills"))).isSymbolicLink());
});

interface RefusalCase {
  readonly name: string;
  readonly tools: ToolId[];
  readonly error: RegExp;
  readonly needsSymlink?: boolean;
  readonly setup: (repo: string, outside: string) => Promise<void>;
}

const UTF16_FILE = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("# Project\r\n", "utf16le")]);

const refusals: RefusalCase[] = [
  {
    name: "CLAUDE.md is a symlink to a file outside the repository",
    tools: ["codex", "claude"],
    error: /CLAUDE\.md.*symlink/s,
    needsSymlink: true,
    setup: async (repo, outside) => {
      await write(outside, "AGENTS.md", "outside\n");
      await symlink(path.join(outside, "AGENTS.md"), path.join(repo, "CLAUDE.md"));
    }
  },
  {
    name: "CLAUDE.md is a symlink to an unrelated file in the repository",
    tools: ["codex", "claude"],
    error: /CLAUDE\.md.*symlink/s,
    needsSymlink: true,
    setup: async (repo) => {
      await write(repo, "docs/rules.md", "rules\n");
      await symlink("docs/rules.md", path.join(repo, "CLAUDE.md"));
    }
  },
  {
    name: "CLAUDE.md -> AGENTS.md -> other.md is a symlink chain",
    tools: ["claude"],
    error: /CLAUDE\.md.*symlink/s,
    needsSymlink: true,
    setup: async (repo) => {
      await write(repo, "other.md", "other\n");
      await symlink("other.md", path.join(repo, "AGENTS.md"));
      await symlink("AGENTS.md", path.join(repo, "CLAUDE.md"));
    }
  },
  {
    name: "AGENTS.md and CLAUDE.md are symlinks to each other",
    tools: ["codex"],
    error: /AGENTS\.md.*symlink/s,
    needsSymlink: true,
    setup: async (repo) => {
      await symlink("CLAUDE.md", path.join(repo, "AGENTS.md"));
      await symlink("AGENTS.md", path.join(repo, "CLAUDE.md"));
    }
  },
  {
    name: "CLAUDE.md reads as a link to a missing AGENTS.md but goes through a symlinked directory",
    tools: ["codex", "claude"],
    error: /CLAUDE\.md.*symlink/s,
    needsSymlink: true,
    setup: async (repo, outside) => {
      await mkdir(path.join(outside, "nested"));
      await symlink(path.join(outside, "nested"), path.join(repo, "sub"));
      await symlink("sub/../AGENTS.md", path.join(repo, "CLAUDE.md"));
    }
  },
  {
    name: "CLAUDE.md reads as a link to a missing AGENTS.md but goes through a missing directory",
    tools: ["codex", "claude"],
    error: /CLAUDE\.md.*symlink/s,
    needsSymlink: true,
    setup: async (repo) => symlink("missing/../AGENTS.md", path.join(repo, "CLAUDE.md"))
  },
  {
    name: "AGENTS.md reads as a link to a missing CLAUDE.md but goes through a symlinked directory",
    tools: ["codex"],
    error: /AGENTS\.md.*symlink/s,
    needsSymlink: true,
    setup: async (repo, outside) => {
      await mkdir(path.join(outside, "nested"));
      await symlink(path.join(outside, "nested"), path.join(repo, "sub"));
      await symlink("sub/../CLAUDE.md", path.join(repo, "AGENTS.md"));
    }
  },
  {
    name: "CLAUDE.md links to AGENTS.md/ with a trailing slash, which no file can satisfy",
    tools: ["codex", "claude"],
    error: /CLAUDE\.md.*symlink/s,
    needsSymlink: true,
    setup: async (repo) => symlink("AGENTS.md/", path.join(repo, "CLAUDE.md"))
  },
  {
    name: ".claude/skills reads as a link to .agents/skills but goes through a symlinked directory",
    tools: ["claude"],
    error: /\.claude\/skills.*symlink/s,
    needsSymlink: true,
    setup: async (repo, outside) => {
      await mkdir(path.join(outside, "nested"));
      await mkdir(path.join(repo, ".claude"));
      await mkdir(path.join(repo, ".agents"));
      await symlink(path.join(outside, "nested"), path.join(repo, ".claude/sub"));
      await symlink("sub/../../.agents/skills", path.join(repo, ".claude/skills"));
    }
  },
  {
    name: ".claude/skills links into a .agents directory that does not exist",
    tools: ["codex", "claude"],
    error: /\.claude\/skills.*symlink.*does not exist/s,
    needsSymlink: true,
    setup: async (repo) => {
      await mkdir(path.join(repo, ".claude"));
      await symlink("../.agents/skills", path.join(repo, ".claude/skills"));
    }
  },
  {
    name: ".claude/CLAUDE.md is a symlink",
    tools: ["codex", "claude"],
    error: /\.claude\/CLAUDE\.md.*symlink/s,
    needsSymlink: true,
    setup: async (repo) => {
      await write(repo, "AGENTS.md", "shared\n");
      await mkdir(path.join(repo, ".claude"));
      await symlink("../AGENTS.md", path.join(repo, ".claude/CLAUDE.md"));
    }
  },
  {
    name: ".claude is a symlink",
    tools: ["codex", "claude"],
    error: /\.claude.*symlink/s,
    needsSymlink: true,
    setup: async (repo) => {
      await mkdir(path.join(repo, "real-claude/skills"), { recursive: true });
      await symlink("real-claude", path.join(repo, ".claude"));
    }
  },
  {
    name: ".agents is a regular file",
    tools: ["claude", "codex"],
    error: /\.agents.*not a directory/s,
    setup: async (repo) => write(repo, ".agents", "not a directory\n")
  },
  {
    name: ".claude/skills is a symlink to an unrelated directory",
    tools: ["codex", "claude"],
    error: /\.claude\/skills.*symlink/s,
    needsSymlink: true,
    setup: async (repo) => {
      await mkdir(path.join(repo, "shared-skills"));
      await mkdir(path.join(repo, ".claude"));
      await symlink("../shared-skills", path.join(repo, ".claude/skills"));
    }
  },
  {
    name: ".claude/skills and .agents/skills are symlinks to each other",
    tools: ["claude"],
    error: /\.claude\/skills.*symlink/s,
    needsSymlink: true,
    setup: async (repo) => {
      await mkdir(path.join(repo, ".claude"));
      await mkdir(path.join(repo, ".agents"));
      await symlink("../.agents/skills", path.join(repo, ".claude/skills"));
      await symlink("../.claude/skills", path.join(repo, ".agents/skills"));
    }
  },
  {
    name: ".claude/skills links into a symlinked .agents directory",
    tools: ["claude"],
    error: /\.agents.*symlink/s,
    needsSymlink: true,
    setup: async (repo, outside) => {
      await mkdir(path.join(repo, ".claude"));
      await symlink(outside, path.join(repo, ".agents"));
      await symlink("../.agents/skills", path.join(repo, ".claude/skills"));
    }
  },
  {
    name: ".claude/skills is a regular file",
    tools: ["codex", "claude"],
    error: /\.claude\/skills.*not a directory/s,
    setup: async (repo) => write(repo, ".claude/skills", "file\n")
  },
  {
    name: "curate-knowledge is a symlink",
    tools: ["codex", "claude"],
    error: /\.claude\/skills\/curate-knowledge.*symlink/s,
    needsSymlink: true,
    setup: async (repo) => {
      await write(repo, "shared/curate-knowledge/SKILL.md", "x");
      await mkdir(path.join(repo, ".claude/skills"), { recursive: true });
      await symlink("../../shared/curate-knowledge", path.join(repo, CLAUDE_SKILL));
    }
  },
  {
    name: "CLAUDE.md is UTF-16, not UTF-8",
    tools: ["codex", "claude"],
    error: /CLAUDE\.md.*UTF-8/s,
    setup: async (repo) => write(repo, "CLAUDE.md", UTF16_FILE)
  },
  {
    name: "CLAUDE.md has a BEGIN marker without END",
    tools: ["codex", "claude"],
    error: /CLAUDE\.md.*managed block/s,
    setup: async (repo) => write(repo, "CLAUDE.md", `${BEGIN}\nhalf a block\n`)
  },
  {
    name: "CLAUDE.md has a duplicated block",
    tools: ["codex", "claude"],
    error: /CLAUDE\.md.*managed block/s,
    setup: async (repo) => write(repo, "CLAUDE.md", `${BEGIN}\na\n${END}\n\n${BEGIN}\nb\n${END}\n`)
  },
  {
    name: "CLAUDE.md has END before BEGIN",
    tools: ["codex", "claude"],
    error: /CLAUDE\.md.*managed block/s,
    setup: async (repo) => write(repo, "CLAUDE.md", `${END}\ntext\n${BEGIN}\n`)
  },
  {
    name: "AGENTS.md is a directory",
    tools: ["claude", "codex"],
    error: /AGENTS\.md.*not a regular file/s,
    setup: async (repo) => write(repo, "AGENTS.md/notes.txt", "x")
  }
];

for (const refusal of refusals) {
  const options = refusal.needsSymlink ? symlinkTest : {};
  test(`init fails before writing anything when ${refusal.name}`, options, async (t) => {
    const repo = await makeRepo(t);
    const outside = await tempDir(t);
    await refusal.setup(repo, outside);
    const before = await snapshot(repo);
    const outsideBefore = await snapshot(outside);

    await assert.rejects(init(repo, refusal.tools), refusal.error);
    assert.deepEqual(await snapshot(repo), before);
    assert.deepEqual(await snapshot(outside), outsideBefore);
  });
}

test("explicit tool flags override detection and never prompt", async (t) => {
  const repo = await makeRepo(t);
  const summary = await runInit(
    { yes: true, tools: ["codex"] },
    testDeps(repo, { detectTools: async () => ["claude"] })
  );
  assert.deepEqual(summary.layouts, ["standard"]);
  assert.equal(await exists(path.join(repo, ".claude")), false);
  assert.equal(await exists(path.join(repo, STANDARD_SKILL)), true);
});

test("--yes installs for every detected tool without prompting", async (t) => {
  const repo = await makeRepo(t);
  const summary = await runInit(
    { yes: true, tools: [] },
    testDeps(repo, {
      detectTools: async (repoDir) => {
        assert.equal(repoDir, repo);
        return ["claude", "opencode"];
      }
    })
  );
  assert.deepEqual(summary.layouts, ["standard", "claude"]);
  assert.equal(await exists(path.join(repo, STANDARD_SKILL)), true);
  assert.equal(await exists(path.join(repo, CLAUDE_SKILL)), true);
});

test("--yes with nothing detected explains itself and writes nothing", async (t) => {
  const repo = await makeRepo(t, { "README.md": "x\n" });
  const before = await snapshot(repo);
  const summary = await runInit({ yes: true, tools: [] }, testDeps(repo));
  assert.deepEqual(summary.layouts, []);
  assert.deepEqual(summary.changes, []);
  assert.ok(summary.message, "an empty result says why");
  assert.deepEqual(await snapshot(repo), before);
});

// Codex, Cursor, Antigravity, and OpenCode get exactly the same files, so the prompt offers them as one option.
test("without flags, init offers one option per layout and preselects the ones a detected tool reads", async (t) => {
  const cases: Array<[ToolId[], Array<[string, boolean]>]> = [
    [["antigravity"], [["standard", true], ["claude", false]]],
    [["claude"], [["standard", false], ["claude", true]]]
  ];
  for (const [detected, expected] of cases) {
    const repo = await makeRepo(t);
    let offered: readonly PromptChoice<string>[] = [];
    const summary = await runInit(
      { yes: false, tools: [] },
      testDeps(repo, {
        detectTools: async () => detected,
        promptSelect: async (_message, choices) => {
          offered = choices;
          return choices.filter((choice) => choice.value === "claude").map((choice) => choice.value);
        }
      })
    );
    assert.deepEqual(offered.map((choice) => [choice.value, choice.checked]), expected);
    assert.match(offered[0]?.label ?? "", /Codex.*Cursor.*Antigravity.*OpenCode/s);
    assert.match(offered[1]?.label ?? "", /Claude Code/);
    assert.deepEqual(summary.layouts, ["claude"]);
    assert.equal(await exists(path.join(repo, CLAUDE_SKILL)), true);
    assert.equal(await exists(path.join(repo, ".agents")), false);
  }
});

test("confirming the prompt with nothing selected exits cleanly with zero writes", async (t) => {
  const repo = await makeRepo(t, { "AGENTS.md": "# Project\n" });
  const before = await snapshot(repo);
  const summary = await runInit({ yes: false, tools: [] }, testDeps(repo, { promptSelect: async () => [] }));
  assert.deepEqual(summary.changes, []);
  assert.ok(summary.message, "an empty result says why");
  assert.deepEqual(await snapshot(repo), before);
});

test("a prompt that cannot run (non-TTY) fails init with zero writes", async (t) => {
  const repo = await makeRepo(t);
  const promptSelect = async (): Promise<never> => {
    throw new Error("not interactive: pass --yes or tool flags");
  };
  await assert.rejects(runInit({ yes: false, tools: [] }, testDeps(repo, { promptSelect })), /--yes or tool flags/);
  assert.deepEqual(await tree(repo), []);
});

test("an incomplete package payload fails before any write", async (t) => {
  const repo = await makeRepo(t);
  const brokenPackage = await tempDir(t);
  await write(brokenPackage, "modules/knowledge/instructions.md", "instructions\n");
  await assert.rejects(init(repo, ["codex"], { packageRoot: brokenPackage }), /curate-knowledge.*SKILL\.md/s);
  assert.deepEqual(await tree(repo), []);
});
