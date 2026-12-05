import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

import { runInit } from "../src/installer.js";
import { PACKAGE_ROOT, makeRepo, snapshot, testDeps } from "./helpers.js";

// This repository installs its own package, and the installed copies are committed. They go stale when the
// payload under modules/ changes and nobody reruns init, or when someone edits a copy instead of the payload.
test("this repository's own install is what init writes", async (t) => {
  const fresh = await makeRepo(t);
  await runInit({ yes: false, tools: ["claude", "codex"] }, testDeps(fresh));
  const fix =
    "Edit the skill and the block under modules/, never the installed copies, then run " +
    "`npm run build && node dist/cli.js init --claude --codex` and commit the result.";

  for (const skill of [".agents/skills/curate-knowledge", ".claude/skills/curate-knowledge"]) {
    assert.deepEqual(await snapshot(PACKAGE_ROOT, skill), await snapshot(fresh, skill), `${skill} is out of date. ${fix}`);
  }
  const block = (await readFile(path.join(fresh, "AGENTS.md"), "utf8")).trimEnd();
  const installed = await readFile(path.join(PACKAGE_ROOT, "AGENTS.md"), "utf8");
  assert.ok(installed.includes(block), `The managed block in AGENTS.md is out of date. ${fix}`);
});
