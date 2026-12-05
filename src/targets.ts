import path from "node:path";

import { counterpartLinkProblem, lstatOrNull } from "./fs-ops.js";
import type { TargetLayoutId, ToolId } from "./types.js";

export interface ToolDefinition {
  readonly id: ToolId;
  readonly label: string;
  readonly flags: readonly string[];
  readonly layout: TargetLayoutId;
}

export const TOOLS: readonly ToolDefinition[] = [
  { id: "claude", label: "Claude Code", flags: ["--claude"], layout: "claude" },
  { id: "codex", label: "Codex", flags: ["--codex"], layout: "standard" },
  { id: "cursor", label: "Cursor", flags: ["--cursor"], layout: "standard" },
  { id: "antigravity", label: "Antigravity", flags: ["--antigravity", "--agy"], layout: "standard" },
  { id: "opencode", label: "OpenCode", flags: ["--opencode"], layout: "standard" }
];

export const LAYOUTS: readonly TargetLayoutId[] = ["standard", "claude"];

const SKILLS_DIR: Record<TargetLayoutId, string> = { standard: ".agents/skills", claude: ".claude/skills" };

/** The only symlinks that are followed: each path may be a direct link to its counterpart. */
const COUNTERPART: Readonly<Record<string, string>> = {
  "AGENTS.md": "CLAUDE.md",
  "CLAUDE.md": "AGENTS.md",
  ".agents/skills": ".claude/skills",
  ".claude/skills": ".agents/skills"
};

/** A repository-relative path that is usable, or the path that blocks it and why. */
export type Resolution =
  | {
      readonly ok: true;
      readonly rel: string;
      /** The counterpart symlink that led to `rel`. */
      readonly via?: string;
      /** Claude Code's instructions fall back to AGENTS.md because the repository has no Claude-specific file. */
      readonly reusedAgentsMd?: boolean;
    }
  | { readonly ok: false; readonly rel: string; readonly reason: string };

export function repoPath(repoRoot: string, rel: string): string {
  return path.join(repoRoot, ...rel.split("/"));
}

export function layoutsFor(tools: readonly ToolId[]): TargetLayoutId[] {
  return LAYOUTS.filter((layout) => TOOLS.some((tool) => tool.layout === layout && tools.includes(tool.id)));
}

export function otherLayout(layout: TargetLayoutId): TargetLayoutId {
  return layout === "standard" ? "claude" : "standard";
}

/** "Codex, Cursor, Antigravity, and OpenCode" or "Claude Code". */
export function layoutToolNames(layout: TargetLayoutId): string {
  const names = TOOLS.filter((tool) => tool.layout === layout).map((tool) => tool.label);
  return names.length > 1 ? `${names.slice(0, -1).join(", ")}, and ${names.at(-1)}` : (names[0] ?? "");
}

/**
 * Whether the counterpart of `rel` is an allowed symlink to it, in which case `rel` must keep existing.
 * It asks the same resolver `init` uses, so a link that `init` would refuse never protects anything.
 */
export async function isCounterpartLinkTarget(repoRoot: string, rel: string): Promise<boolean> {
  const counterpart = COUNTERPART[rel];
  if (counterpart === undefined) {
    return false;
  }
  const resolved = await resolvePath(repoRoot, counterpart);
  return resolved.ok && resolved.via === counterpart && resolved.rel === rel;
}

/**
 * The file that holds a layout's instructions. Claude Code reads AGENTS.md unless a Claude-specific file
 * shadows it, so AGENTS.md is the default and a CLAUDE.md is used only where the repository already has one.
 */
export async function resolveInstructionFile(repoRoot: string, layout: TargetLayoutId): Promise<Resolution> {
  const nominal = layout === "claude" ? await claudeInstructionFile(repoRoot) : "AGENTS.md";
  const resolved = await resolvePath(repoRoot, nominal);
  return resolved.ok && !resolved.via ? { ...resolved, reusedAgentsMd: layout === "claude" && nominal === "AGENTS.md" } : resolved;
}

async function claudeInstructionFile(repoRoot: string): Promise<string> {
  if (await lstatOrNull(repoPath(repoRoot, "CLAUDE.md"))) {
    return "CLAUDE.md";
  }
  // Only a real .claude directory is looked into; a symlinked one is never followed.
  const claudeDir = await lstatOrNull(repoPath(repoRoot, ".claude"));
  if (claudeDir?.isDirectory() && (await lstatOrNull(repoPath(repoRoot, ".claude/CLAUDE.md")))) {
    return ".claude/CLAUDE.md";
  }
  // CLAUDE.local.md stops Claude Code from reading AGENTS.md and is personal, so the block needs a CLAUDE.md.
  if (await lstatOrNull(repoPath(repoRoot, "CLAUDE.local.md"))) {
    return "CLAUDE.md";
  }
  return "AGENTS.md";
}

/** The directory that holds a layout's skills. */
export async function resolveSkillsDir(repoRoot: string, layout: TargetLayoutId): Promise<Resolution> {
  const resolved = await resolvePath(repoRoot, SKILLS_DIR[layout]);
  if (!resolved.ok) {
    return resolved;
  }
  const entry = await lstatOrNull(repoPath(repoRoot, resolved.rel));
  return entry && !entry.isDirectory() ? notADirectory(resolved.rel) : resolved;
}

/**
 * `rel` itself, or its counterpart when `rel` is an allowed symlink to it. Any other symlink is refused, and
 * nothing is looked up through a symlinked `.agents` or `.claude`.
 */
async function resolvePath(repoRoot: string, rel: string): Promise<Resolution> {
  const blocked = await parentProblem(repoRoot, rel);
  if (blocked) {
    return blocked;
  }
  const entry = await lstatOrNull(repoPath(repoRoot, rel));
  if (!entry?.isSymbolicLink()) {
    return { ok: true, rel };
  }
  const counterpart = COUNTERPART[rel];
  if (counterpart === undefined) {
    return { ok: false, rel, reason: "is a symlink, which is supported only between CLAUDE.md and AGENTS.md" };
  }
  const blockedCounterpart = await parentProblem(repoRoot, counterpart);
  if (blockedCounterpart) {
    return blockedCounterpart;
  }
  const problem = await counterpartLinkProblem(repoPath(repoRoot, rel), {
    path: repoPath(repoRoot, counterpart),
    rel: counterpart,
    isDirectory: Object.values(SKILLS_DIR).includes(counterpart)
  });
  return problem ? { ok: false, rel, reason: problem } : { ok: true, rel: counterpart, via: rel };
}

/** Why the `.agents` or `.claude` directory that `rel` lives in cannot be used; null for root-level paths. */
async function parentProblem(repoRoot: string, rel: string): Promise<Resolution | null> {
  const separator = rel.indexOf("/");
  if (separator === -1) {
    return null;
  }
  const parent = rel.slice(0, separator);
  const entry = await lstatOrNull(repoPath(repoRoot, parent));
  if (entry?.isSymbolicLink()) {
    return { ok: false, rel: parent, reason: "is a symlink" };
  }
  return entry && !entry.isDirectory() ? notADirectory(parent) : null;
}

function notADirectory(rel: string): Resolution {
  return { ok: false, rel, reason: "exists and is not a directory" };
}
