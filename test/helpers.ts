import { lstat, mkdir, mkdtemp, readFile, readdir, readlink, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { TestContext } from "node:test";
import { fileURLToPath } from "node:url";

import type { InstallerDeps, PromptSelect } from "../src/types.js";

export const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const BEGIN = "<!-- BEGIN agents:knowledge -->";
export const END = "<!-- END agents:knowledge -->";
export const UTF8_BOM = Buffer.from([0xef, 0xbb, 0xbf]);

// Creating symlinks on Windows needs Developer Mode or elevation, which CI and most users lack.
export const symlinkTest = { skip: process.platform === "win32" ? "symlink creation needs elevated privileges on Windows" : false };

export async function tempDir(t: TestContext, prefix = "agents-test-"): Promise<string> {
  const dir = await realpath(await mkdtemp(path.join(os.tmpdir(), prefix)));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

export async function write(root: string, rel: string, content: string | Uint8Array): Promise<void> {
  const target = path.join(root, rel);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, content);
}

export async function makeRepo(t: TestContext, files: Record<string, string | Uint8Array> = {}): Promise<string> {
  const repo = await tempDir(t);
  for (const [rel, content] of Object.entries(files)) {
    await write(repo, rel, content);
  }
  return repo;
}

export async function exists(target: string): Promise<boolean> {
  try {
    await lstat(target);
    return true;
  } catch {
    return false;
  }
}

/** Every entry under `root`, so a test can assert exactly what a command created, changed, or left alone. */
export async function snapshot(root: string, rel = ""): Promise<Record<string, string>> {
  const entries: Record<string, string> = {};
  for (const entry of await readdir(path.join(root, rel), { withFileTypes: true })) {
    const entryRel = rel === "" ? entry.name : `${rel}/${entry.name}`;
    const entryPath = path.join(root, entryRel);
    if (entry.isSymbolicLink()) {
      entries[entryRel] = `link:${await readlink(entryPath)}`;
    } else if (entry.isDirectory()) {
      entries[`${entryRel}/`] = "dir";
      Object.assign(entries, await snapshot(root, entryRel));
    } else {
      entries[entryRel] = `file:${(await readFile(entryPath)).toString("base64")}`;
    }
  }
  return entries;
}

export async function tree(root: string): Promise<string[]> {
  return Object.keys(await snapshot(root)).sort();
}

export async function payloadInstructions(): Promise<string> {
  return (await readFile(path.join(PACKAGE_ROOT, "modules/knowledge/instructions.md"), "utf8")).trim();
}

export function managedBlock(instructions: string, eol = "\n"): string {
  return [BEGIN, ...instructions.split("\n"), END].join(eol);
}

/**
 * Whether one note names every given path, flag, or tool. Tests check what a message refers to, never how it
 * is worded.
 */
export function someNoteNames(notes: readonly string[], names: readonly string[]): boolean {
  return notes.some((note) => names.every((name) => note.includes(name)));
}

export const failingPrompt: PromptSelect = async () => {
  throw new Error("unexpected prompt");
};

export function testDeps(repoDir: string, overrides: Partial<InstallerDeps> = {}): InstallerDeps {
  return {
    repoDir,
    homeDir: path.join(repoDir, "..", "agents-test-no-such-home"),
    packageRoot: PACKAGE_ROOT,
    detectTools: async () => [],
    promptSelect: failingPrompt,
    ...overrides
  };
}
