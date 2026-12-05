import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

import { MODULES } from "../src/modules.js";
import { PACKAGE_ROOT } from "./helpers.js";

// The skill, the instructions, and the README are prose that changes freely, so nothing here checks their
// wording. These tests read the shipped files only for what a machine or a reader outside this project
// depends on.

test("every shipped skill has the frontmatter a tool needs to load it", async () => {
  for (const module of MODULES) {
    for (const name of module.skills) {
      const skill = await readFile(path.join(PACKAGE_ROOT, "modules", module.id, "skills", name, "SKILL.md"), "utf8");
      const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(skill)?.[1];
      assert.ok(frontmatter, `${name}: SKILL.md must start with YAML frontmatter`);
      const field = (key: string): string => new RegExp(`^${key}: *(.+)$`, "m").exec(frontmatter)?.[1]?.trim() ?? "";
      // The Agent Skills format: the name is the folder's name, and the description is required and capped.
      assert.equal(field("name"), name);
      const description = field("description");
      assert.ok(description.length > 0 && description.length <= 1024, `${name}: description must be 1 to 1024 characters`);
    }
  }
});

test("nothing published names the private tooling this package was extracted from", async () => {
  const published = ["README.md"];
  for (const dir of ["modules", "examples"]) {
    for (const entry of await readdir(path.join(PACKAGE_ROOT, dir), { recursive: true, withFileTypes: true })) {
      if (entry.isFile()) {
        published.push(path.relative(PACKAGE_ROOT, path.join(entry.parentPath, entry.name)));
      }
    }
  }
  for (const rel of published) {
    const content = await readFile(path.join(PACKAGE_ROOT, rel), "utf8");
    assert.equal(/mentor/i.test(content), false, `${rel} must stand alone: it mentions Mentor`);
  }
});
