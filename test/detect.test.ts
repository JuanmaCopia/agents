import assert from "node:assert/strict";
import { chmod } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

import { detectTools } from "../src/detect.js";
import type { ToolId } from "../src/types.js";
import { makeRepo, tempDir, write } from "./helpers.js";

async function executable(dir: string, name: string): Promise<void> {
  await write(dir, name, "#!/bin/sh\n");
  await chmod(path.join(dir, name), 0o755);
}

test("each repository marker detects its tool, and a bare repository detects none", async (t) => {
  const markers: Array<[string, ToolId]> = [
    [".claude/settings.json", "claude"],
    ["CLAUDE.md", "claude"],
    [".codex/config.toml", "codex"],
    [".cursor/rules/a.mdc", "cursor"],
    [".cursorrules", "cursor"],
    ["GEMINI.md", "antigravity"],
    [".opencode/agent.md", "opencode"],
    ["opencode.json", "opencode"]
  ];
  for (const [marker, tool] of markers) {
    const repo = await makeRepo(t, { [marker]: "x" });
    assert.deepEqual(await detectTools({ repoDir: repo, env: { PATH: "" }, platform: "linux" }), [tool], marker);
  }

  const bare = await makeRepo(t, { "AGENTS.md": "x", "README.md": "x" });
  assert.deepEqual(await detectTools({ repoDir: bare, env: {}, platform: "linux" }), []);
});

test("executables on PATH detect their tool, and a generic `agent` binary does not mean Cursor", { skip: process.platform === "win32" }, async (t) => {
  const repo = await makeRepo(t);
  const first = await tempDir(t);
  const second = await tempDir(t);
  await executable(first, "agent");
  await executable(first, "agy");
  await executable(second, "cursor-agent");
  await write(second, "codex", "not executable");
  await write(second, "opencode/placeholder", "a directory is not an executable");

  const env = { PATH: [first, path.join(first, "missing"), second].join(path.delimiter) };
  assert.deepEqual(await detectTools({ repoDir: repo, env, platform: "linux" }), ["cursor", "antigravity"]);

  await executable(second, "antigravity");
  await executable(second, "cursor");
  await executable(first, "claude");
  await executable(first, "opencode");
  assert.deepEqual(await detectTools({ repoDir: repo, env, platform: "linux" }), [
    "claude",
    "cursor",
    "antigravity",
    "opencode"
  ]);
});

test("on Windows, PATH entries need a PATHEXT extension and the variable name is case-insensitive", async (t) => {
  const repo = await makeRepo(t);
  const bin = await tempDir(t);
  await write(bin, "codex.CMD", "@echo off\n");
  await write(bin, "claude", "no extension, so Windows would not run it\n");
  await write(bin, "agent.EXE", "generic agent binary\n");

  const env = { Path: `C:\\nowhere;${bin}`, PATHEXT: ".EXE;.CMD" };
  assert.deepEqual(await detectTools({ repoDir: repo, env, platform: "win32" }), ["codex"]);

  // Without PATHEXT, Windows' default extension list applies.
  await write(bin, "opencode.EXE", "x");
  await write(bin, "cursor.PS1", "not in the default list\n");
  assert.deepEqual(await detectTools({ repoDir: repo, env: { PATH: bin }, platform: "win32" }), ["codex", "opencode"]);
});

test("repository markers and PATH are unioned in a stable tool order", { skip: process.platform === "win32" }, async (t) => {
  const repo = await makeRepo(t, { "GEMINI.md": "x", ".codex/config.toml": "x" });
  const bin = await tempDir(t);
  await executable(bin, "codex");
  await executable(bin, "claude");
  assert.deepEqual(await detectTools({ repoDir: repo, env: { PATH: bin }, platform: "linux" }), [
    "claude",
    "codex",
    "antigravity"
  ]);
});
