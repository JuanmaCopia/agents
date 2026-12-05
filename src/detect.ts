import { constants } from "node:fs";
import { access, stat } from "node:fs/promises";
import path from "node:path";

import { TOOLS } from "./targets.js";
import type { ToolId } from "./types.js";

interface Hints {
  /** Repository entries that show the tool is in use; a trailing slash means a directory. */
  readonly markers: readonly string[];
  readonly commands: readonly string[];
}

const HINTS: Record<ToolId, Hints> = {
  claude: { markers: [".claude/", "CLAUDE.md"], commands: ["claude"] },
  codex: { markers: [".codex/"], commands: ["codex"] },
  // Not the generic `agent` command: unrelated programs install a binary with that name.
  cursor: { markers: [".cursor/", ".cursorrules"], commands: ["cursor", "cursor-agent"] },
  antigravity: { markers: ["GEMINI.md"], commands: ["antigravity", "agy"] },
  opencode: { markers: [".opencode/", "opencode.json"], commands: ["opencode"] }
};

export interface DetectOptions {
  readonly repoDir: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly platform: NodeJS.Platform;
}

/** Tools the repository already uses or that are installed on PATH. Read-only. */
export async function detectTools({ repoDir, env, platform }: DetectOptions): Promise<ToolId[]> {
  const windows = platform === "win32";
  const directories = (envValue(env, "PATH", windows) ?? "").split(windows ? ";" : ":").filter(Boolean);
  const extensions = windows ? (envValue(env, "PATHEXT", windows) ?? ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean) : [""];

  const detected: ToolId[] = [];
  for (const tool of TOOLS) {
    const { markers, commands } = HINTS[tool.id];
    const candidates = commands.flatMap((command) =>
      directories.flatMap((directory) => extensions.map((extension) => path.join(directory, command + extension)))
    );
    if ((await some(markers, (marker) => hasMarker(repoDir, marker))) || (await some(candidates, (file) => isExecutable(file, windows)))) {
      detected.push(tool.id);
    }
  }
  return detected;
}

/** Windows environment variable names are case-insensitive (`Path`), which a plain object does not give us. */
function envValue(env: DetectOptions["env"], name: string, caseInsensitive: boolean): string | undefined {
  if (!caseInsensitive) {
    return env[name];
  }
  const key = Object.keys(env).find((candidate) => candidate.toUpperCase() === name);
  return key === undefined ? undefined : env[key];
}

async function hasMarker(repoDir: string, marker: string): Promise<boolean> {
  const wantsDirectory = marker.endsWith("/");
  const entry = await stat(path.join(repoDir, marker)).catch(() => null);
  return entry !== null && (!wantsDirectory || entry.isDirectory());
}

async function isExecutable(file: string, windows: boolean): Promise<boolean> {
  try {
    // Windows has no execute bit; there the PATHEXT extension is what makes a file runnable.
    await access(file, windows ? constants.F_OK : constants.X_OK);
    return (await stat(file)).isFile();
  } catch {
    return false;
  }
}

async function some<T>(items: readonly T[], predicate: (item: T) => Promise<boolean>): Promise<boolean> {
  for (const item of items) {
    if (await predicate(item)) {
      return true;
    }
  }
  return false;
}
