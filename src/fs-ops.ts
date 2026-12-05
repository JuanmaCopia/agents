import type { Stats } from "node:fs";
import { copyFile, lstat, mkdir, readdir, readlink, realpath, rm, rmdir } from "node:fs/promises";
import path from "node:path";

/**
 * What sits at a shipped skill's path. Skill folders are owned by name alone: whatever is there is replaced by
 * `init` and deleted by `remove`, except a symlink, which is never followed.
 */
export type SkillState = "absent" | "present" | "symlink";

export async function lstatOrNull(target: string): Promise<Stats | null> {
  try {
    return await lstat(target);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") {
      return null;
    }
    throw error;
  }
}

/**
 * Returns the repository's real path, refusing the home directory: there the same relative paths are the
 * tools' user-level configuration (`~/.claude/skills`, `~/CLAUDE.md`), which this package must never write.
 */
export async function resolveRepoRoot(repoDir: string, homeDir: string): Promise<string> {
  const repoRoot = await realpath(repoDir);
  const home = await realpath(homeDir).catch(() => path.resolve(homeDir));
  if (repoRoot === home) {
    throw new Error(
      `Refusing to run in your home directory (${repoRoot}). ` +
        "cd into a project repository and run the command there. No files were changed."
    );
  }
  return repoRoot;
}

export interface Counterpart {
  /** Absolute path under the resolved repository root. */
  readonly path: string;
  /** Its repository-relative name, for messages. */
  readonly rel: string;
  readonly isDirectory: boolean;
}

const TRAILING_SEPARATORS = path.sep === "/" ? /\/+$/ : /[\\/]+$/;

/**
 * Says why the symlink at `linkPath` does not lead straight to `counterpart`, or returns null when it does.
 * The directory the link points into is resolved by the OS, not read off the link text: `sub/../AGENTS.md`
 * reads as the counterpart, but the OS resolves `sub` first and can end up anywhere, or nowhere. The
 * counterpart itself may be missing, since the caller can create it, but it must not be another symlink.
 */
export async function counterpartLinkProblem(linkPath: string, counterpart: Counterpart): Promise<string | null> {
  const target = await readlink(linkPath);
  // Joined without normalizing, so the OS sees the same `..` segments it would when following the link.
  const written = path.isAbsolute(target) ? target : path.dirname(linkPath) + path.sep + target;
  // A trailing separator is harmless on a directory; on a file it makes the link unresolvable.
  const end = counterpart.isDirectory ? written.replace(TRAILING_SEPARATORS, "") : written;
  const cut = Math.max(end.lastIndexOf("/"), end.lastIndexOf(path.sep));
  const directory = await realpath(end.slice(0, cut + 1)).catch(() => null);
  if (directory === null) {
    return `is a symlink to ${target}, whose directory does not exist or cannot be resolved`;
  }
  if (directory !== path.dirname(counterpart.path) || end.slice(cut + 1) !== path.basename(counterpart.path)) {
    return `is a symlink to ${target}; only a direct symlink to ${counterpart.rel} is supported`;
  }
  const entry = await lstatOrNull(counterpart.path);
  return entry?.isSymbolicLink() ? `is a symlink to ${target}, which is itself a symlink` : null;
}

export async function skillState(skillDir: string): Promise<SkillState> {
  const entry = await lstatOrNull(skillDir);
  if (!entry) {
    return "absent";
  }
  return entry.isSymbolicLink() ? "symlink" : "present";
}

/** Replaces `targetDir` with a copy of the skill. The caller has verified it is not a symlink. */
export async function installSkill(sourceDir: string, targetDir: string): Promise<void> {
  await rm(targetDir, { recursive: true, force: true });
  await copyDirectory(sourceDir, targetDir);
}

async function copyDirectory(sourceDir: string, targetDir: string): Promise<void> {
  await mkdir(targetDir, { recursive: true });
  for (const entry of await readdir(sourceDir, { withFileTypes: true })) {
    const source = path.join(sourceDir, entry.name);
    const target = path.join(targetDir, entry.name);
    if (entry.isDirectory()) {
      await copyDirectory(source, target);
    } else if (entry.isFile()) {
      await copyFile(source, target);
    }
  }
}

/** Deletes a directory tree only when no symlink leads to it and it lies inside the repository. */
export async function removeDirectoryInside(repoRoot: string, directory: string): Promise<void> {
  if (!(await isRealPathInside(repoRoot, directory))) {
    throw new Error(`Refusing to delete ${directory}: it does not resolve inside ${repoRoot}.`);
  }
  await rm(directory, { recursive: true });
}

/** Removes `directory` when it is a real, empty directory inside the repository; reports whether it did. */
export async function pruneEmptyDirectory(repoRoot: string, directory: string): Promise<boolean> {
  const entry = await lstatOrNull(directory);
  if (!entry?.isDirectory() || !(await isRealPathInside(repoRoot, directory))) {
    return false;
  }
  if ((await readdir(directory)).length > 0) {
    return false;
  }
  await rmdir(directory);
  return true;
}

async function isRealPathInside(repoRoot: string, target: string): Promise<boolean> {
  const real = await realpath(target).catch(() => null);
  return real === target && target.startsWith(repoRoot + path.sep);
}
