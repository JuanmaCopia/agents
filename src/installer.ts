import { readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";

import {
  type SkillState,
  installSkill,
  lstatOrNull,
  pruneEmptyDirectory,
  removeDirectoryInside,
  resolveRepoRoot,
  skillState
} from "./fs-ops.js";
import { MODULES, type ModulePayload, loadModulePayload } from "./modules.js";
import {
  LAYOUTS,
  type Resolution,
  TOOLS,
  isCounterpartLinkTarget,
  layoutToolNames,
  layoutsFor,
  otherLayout,
  repoPath,
  resolveInstructionFile,
  resolveSkillsDir
} from "./targets.js";
import { decodeStrictUtf8, encodeUtf8, instructionMarkers, removeManagedBlock, upsertManagedBlock, validateManagedBlock } from "./text.js";
import type {
  InitAction,
  InitOptions,
  InitSummary,
  InstallerDeps,
  KeptPath,
  PathChange,
  RemoveAction,
  RemoveOptions,
  RemoveSummary,
  TargetLayoutId,
  ToolId
} from "./types.js";

/** The options both prompts offer. Tools that share a layout get exactly the same files, so they are one option. */
const LAYOUT_LABELS: Record<TargetLayoutId, string> = {
  standard: `${layoutToolNames("standard")}: AGENTS.md + .agents/skills/`,
  claude: "Claude Code: .claude/skills/ + its instruction file"
};

type InstructionState =
  | { readonly kind: "absent" }
  | { readonly kind: "irregular" }
  | { readonly kind: "text"; readonly text: string; readonly hasBom: boolean };

type ReadInstruction = (rel: string) => Promise<InstructionState>;

// ---------------------------------------------------------------------------------------------- init

interface InitPlan {
  /** `bytes` is null when the file already has the current block. */
  readonly instructions: readonly { rel: string; action: InitAction; bytes: Uint8Array | null }[];
  readonly skills: readonly { rel: string; action: InitAction; sourceDir: string }[];
  readonly notes: readonly string[];
}

export async function runInit(options: InitOptions, deps: InstallerDeps): Promise<InitSummary> {
  const repoRoot = await resolveRepoRoot(deps.repoDir, deps.homeDir);
  const payloads = await Promise.all(MODULES.map((module) => loadModulePayload(deps.packageRoot, module)));

  const selection = await selectLayouts(options, deps, repoRoot);
  if (selection.layouts.length === 0) {
    return { repoDir: repoRoot, layouts: [], changes: [], notes: [], message: selection.emptyMessage };
  }

  // Everything is validated and computed first, so a refusal on any layout leaves the repository untouched.
  const plan = await planInit(repoRoot, selection.layouts, payloads);
  for (const instruction of plan.instructions) {
    if (instruction.bytes) {
      await writeFile(repoPath(repoRoot, instruction.rel), instruction.bytes);
    }
  }
  for (const skill of plan.skills) {
    await installSkill(skill.sourceDir, repoPath(repoRoot, skill.rel));
  }

  return {
    repoDir: repoRoot,
    layouts: selection.layouts,
    changes: [...plan.instructions, ...plan.skills].map(({ rel, action }) => ({ path: rel, action })),
    notes: plan.notes
  };
}

async function selectLayouts(
  options: InitOptions,
  deps: InstallerDeps,
  repoRoot: string
): Promise<{ layouts: readonly TargetLayoutId[]; emptyMessage: string }> {
  if (options.tools.length > 0) {
    return { layouts: layoutsFor(options.tools), emptyMessage: "" };
  }
  const detected = layoutsFor(await deps.detectTools(repoRoot));
  if (options.yes) {
    return {
      layouts: detected,
      emptyMessage:
        "No supported tools were detected in this repository or on PATH, so nothing was installed. " +
        "Name the tools yourself, for example: --claude --codex."
    };
  }
  const chosen = await deps.promptSelect(
    "Install for which tools? (detected ones are preselected)",
    LAYOUTS.map((layout) => ({ value: layout, label: LAYOUT_LABELS[layout], checked: detected.includes(layout) }))
  );
  return { layouts: LAYOUTS.filter((layout) => chosen.includes(layout)), emptyMessage: "No tools selected, so nothing was installed." };
}

async function planInit(
  repoRoot: string,
  layouts: readonly TargetLayoutId[],
  payloads: readonly ModulePayload[]
): Promise<InitPlan> {
  const instructionRels: string[] = [];
  const skillsDirRels: string[] = [];
  const notes: string[] = [];
  for (const layout of layouts) {
    const skillsDir = await resolveSkillsDir(repoRoot, layout);
    const instruction = await resolveInstructionFile(repoRoot, layout);
    if (!skillsDir.ok) {
      throw installRefusal(`${skillsDir.rel} ${skillsDir.reason}`);
    }
    if (!instruction.ok) {
      throw installRefusal(`${instruction.rel} ${instruction.reason}`);
    }
    addUnique(instructionRels, instruction.rel);
    addUnique(skillsDirRels, skillsDir.rel);
    if (instruction.via) {
      addUnique(notes, `${instruction.via} is a symlink to ${instruction.rel}, so the instructions went into ${instruction.rel}.`);
    } else if (instruction.reusedAgentsMd) {
      notes.push(
        "Claude Code reads AGENTS.md when a repository has no CLAUDE.md, so its instructions are in AGENTS.md and no CLAUDE.md was created."
      );
    }
    if (skillsDir.via) {
      addUnique(notes, `${skillsDir.via} is a symlink to ${skillsDir.rel}, so the skill was installed once, in ${skillsDir.rel}.`);
    }
  }

  const read = instructionReader(repoRoot);
  const instructions: Array<InitPlan["instructions"][number]> = [];
  for (const rel of instructionRels) {
    const state = await read(rel);
    if (state.kind === "irregular") {
      throw installRefusal(`${rel} exists and is not a regular file`);
    }
    const current = state.kind === "text" ? state : { text: "", hasBom: false };
    let next = current.text;
    for (const payload of payloads) {
      next = upsertManagedBlock(next, instructionMarkers(payload.module.id), payload.instructions);
    }
    if (state.kind === "absent") {
      instructions.push({ rel, action: "created", bytes: encodeUtf8(next, false) });
    } else if (next === current.text) {
      instructions.push({ rel, action: "unchanged", bytes: null });
    } else {
      instructions.push({ rel, action: "updated", bytes: encodeUtf8(next, current.hasBom) });
    }
  }

  const skills: Array<InitPlan["skills"][number]> = [];
  for (const skillsDirRel of skillsDirRels) {
    for (const skill of payloads.flatMap((payload) => payload.skills)) {
      const rel = `${skillsDirRel}/${skill.name}`;
      const state = await skillState(repoPath(repoRoot, rel));
      if (state === "symlink") {
        throw installRefusal(`${rel} is a symlink`);
      }
      skills.push({ rel, action: state === "present" ? "updated" : "installed", sourceDir: skill.sourceDir });
    }
  }
  return { instructions, skills, notes };
}

function installRefusal(problem: string): Error {
  return new Error(`Cannot install: ${problem}. No files were changed.`);
}

// -------------------------------------------------------------------------------------------- remove

interface LayoutState {
  readonly skillsDir: Resolution;
  /** The layout's skill folders in their resolved directory; empty when that directory is unusable. */
  readonly skillFolders: readonly { rel: string; state: SkillState }[];
  readonly instruction: Resolution;
}

type LayoutStates = Record<TargetLayoutId, LayoutState>;

interface RemovePlan {
  readonly skillRels: readonly string[];
  /** `bytes` is null when the file is to be deleted. */
  readonly instructions: readonly { rel: string; action: RemoveAction; bytes: Uint8Array | null }[];
  /** Directories to remove if they end up empty, children before parents. */
  readonly pruneRels: readonly string[];
  readonly kept: readonly KeptPath[];
  readonly notes: readonly string[];
}

export async function runRemove(options: RemoveOptions, deps: InstallerDeps): Promise<RemoveSummary> {
  const repoRoot = await resolveRepoRoot(deps.repoDir, deps.homeDir);
  const states: LayoutStates = {
    standard: await inspectLayout(repoRoot, "standard"),
    claude: await inspectLayout(repoRoot, "claude")
  };
  const read = instructionReader(repoRoot);
  const nothing = (message: string): RemoveSummary => ({ repoDir: repoRoot, layouts: [], changes: [], kept: [], notes: [], message });

  let layouts: readonly TargetLayoutId[];
  if (options.tools.length > 0) {
    layouts = layoutsFor(options.tools);
  } else {
    const installed = await installedLayouts(states, read);
    if (installed.length === 0) {
      return nothing("Nothing managed by @juancopia/agents was found in this repository.");
    }
    if (options.yes) {
      layouts = installed;
    } else {
      const chosen = await deps.promptSelect(
        "Remove @juancopia/agents from which layouts?",
        installed.map((layout) => ({ value: layout, label: LAYOUT_LABELS[layout], checked: false }))
      );
      layouts = LAYOUTS.filter((layout) => chosen.includes(layout));
      if (layouts.length === 0) {
        return nothing("Nothing selected, so nothing was removed.");
      }
    }
  }

  // As in init, every read and validation happens before the first deletion.
  const plan = await planRemove(repoRoot, layouts, states, read, options.tools);
  const changes: PathChange<RemoveAction>[] = [];
  for (const rel of plan.skillRels) {
    await removeDirectoryInside(repoRoot, repoPath(repoRoot, rel));
    changes.push({ path: rel, action: "skill removed" });
  }
  for (const instruction of plan.instructions) {
    const target = repoPath(repoRoot, instruction.rel);
    await (instruction.bytes ? writeFile(target, instruction.bytes) : rm(target));
    changes.push({ path: instruction.rel, action: instruction.action });
  }
  for (const rel of plan.pruneRels) {
    // A directory a counterpart symlink points at stays, even empty, so the symlink never dangles.
    if (!(await isCounterpartLinkTarget(repoRoot, rel)) && (await pruneEmptyDirectory(repoRoot, repoPath(repoRoot, rel)))) {
      changes.push({ path: rel, action: "directory removed" });
    }
  }
  return { repoDir: repoRoot, layouts, changes, kept: plan.kept, notes: plan.notes };
}

async function inspectLayout(repoRoot: string, layout: TargetLayoutId): Promise<LayoutState> {
  const skillsDir = await resolveSkillsDir(repoRoot, layout);
  const skillFolders = [];
  if (skillsDir.ok) {
    for (const name of MODULES.flatMap((module) => module.skills)) {
      const rel = `${skillsDir.rel}/${name}`;
      skillFolders.push({ rel, state: await skillState(repoPath(repoRoot, rel)) });
    }
  }
  return { skillsDir, skillFolders, instruction: await resolveInstructionFile(repoRoot, layout) };
}

/**
 * A layout counts as installed when its skill is, or when its instruction file still has a block that the
 * other layout's skill does not account for. A block left in a file both layouts read, with neither skill
 * installed, belongs to the shared layout.
 */
async function installedLayouts(states: LayoutStates, read: ReadInstruction): Promise<TargetLayoutId[]> {
  const hasSkill = (layout: TargetLayoutId): boolean => states[layout].skillFolders.some((folder) => folder.state === "present");
  const hasBlock = async (layout: TargetLayoutId): Promise<boolean> => {
    const instruction = states[layout].instruction;
    const state = instruction.ok ? await read(instruction.rel) : undefined;
    return state?.kind === "text" && withoutManagedBlocks(state.text) !== state.text;
  };
  const sameFile = instructionRel(states.standard) !== undefined && instructionRel(states.standard) === instructionRel(states.claude);

  const installed: TargetLayoutId[] = [];
  if (hasSkill("standard") || ((await hasBlock("standard")) && !(sameFile && hasSkill("claude")))) {
    installed.push("standard");
  }
  if (hasSkill("claude") || (!sameFile && (await hasBlock("claude")))) {
    installed.push("claude");
  }
  return installed;
}

async function planRemove(
  repoRoot: string,
  layouts: readonly TargetLayoutId[],
  states: LayoutStates,
  read: ReadInstruction,
  explicitTools: readonly ToolId[]
): Promise<RemovePlan> {
  const skillRels: string[] = [];
  const instructions: Array<RemovePlan["instructions"][number]> = [];
  const pruneRels: string[] = [];
  const kept: KeptPath[] = [];
  const notes: string[] = [];
  const keep = (rel: string, reason: string): void => {
    if (!kept.some((entry) => entry.path === rel)) {
      kept.push({ path: rel, reason: `${reason}; left untouched` });
    }
  };

  const sharedTools = TOOLS.filter((tool) => tool.layout === "standard");
  const namedSharedTools = sharedTools.filter((tool) => explicitTools.includes(tool.id));
  if (namedSharedTools.length > 0 && namedSharedTools.length < sharedTools.length) {
    notes.push(
      `${namedSharedTools.map((tool) => tool.flags[0]).join(" ")} targets the shared AGENTS.md + .agents/skills/ layout, ` +
        `which ${layoutToolNames("standard")} all read, so this removal applies to all of them.`
    );
  }

  for (const layout of layouts) {
    const { skillsDir, skillFolders } = states[layout];
    if (!skillsDir.ok) {
      keep(skillsDir.rel, skillsDir.reason);
      continue;
    }
    for (const folder of skillFolders) {
      if (folder.state === "present") {
        addUnique(skillRels, folder.rel);
        addUnique(pruneRels, skillsDir.rel);
        addUnique(pruneRels, path.posix.dirname(skillsDir.rel));
      } else if (folder.state === "symlink") {
        keep(folder.rel, "is a symlink");
      }
    }
    const other = otherLayout(layout);
    const otherSkillsDir = states[other].skillsDir;
    const removesSkill = skillFolders.some((folder) => folder.state === "present");
    if (removesSkill && !layouts.includes(other) && otherSkillsDir.ok && otherSkillsDir.rel === skillsDir.rel) {
      notes.push(
        `${skillsDir.via ?? otherSkillsDir.via} is a symlink to ${skillsDir.rel}, so removing the skill there also removes it for ${layoutToolNames(other)}.`
      );
    }
  }

  // A layout that is staying and still has its own skill needs the block in the file it reads.
  const remainingSkill = (layout: TargetLayoutId): string | undefined =>
    layouts.includes(layout)
      ? undefined
      : states[layout].skillFolders.find((folder) => folder.state === "present" && !skillRels.includes(folder.rel))?.rel;

  const instructionRels: string[] = [];
  for (const layout of layouts) {
    const instruction = states[layout].instruction;
    if (instruction.ok) {
      addUnique(instructionRels, instruction.rel);
    } else {
      keep(instruction.rel, instruction.reason);
    }
  }
  for (const rel of instructionRels) {
    const state = await read(rel);
    if (state.kind === "irregular") {
      keep(rel, "is not a regular file");
    }
    if (state.kind !== "text") {
      continue;
    }
    const next = withoutManagedBlocks(state.text);
    if (next === state.text) {
      continue;
    }
    const dependent = LAYOUTS.find((layout) => instructionRel(states[layout]) === rel && remainingSkill(layout) !== undefined);
    if (dependent) {
      notes.push(
        `Kept the managed block in ${rel}: ${layoutToolNames(dependent)} still read${dependent === "claude" ? "s" : ""} it ` +
          `and the skill at ${remainingSkill(dependent)} is still installed. Remove that layout too to delete the block.`
      );
    } else if (next.trim() !== "") {
      instructions.push({ rel, action: "block removed", bytes: encodeUtf8(next, state.hasBom) });
    } else if (await isCounterpartLinkTarget(repoRoot, rel)) {
      instructions.push({ rel, action: "file emptied", bytes: encodeUtf8("", state.hasBom) });
    } else {
      instructions.push({ rel, action: "file deleted", bytes: null });
      if (rel.includes("/")) {
        addUnique(pruneRels, path.posix.dirname(rel));
      }
    }
  }
  return { skillRels, instructions, pruneRels, kept, notes };
}

// -------------------------------------------------------------------------------------------- shared

function instructionRel(state: LayoutState): string | undefined {
  return state.instruction.ok ? state.instruction.rel : undefined;
}

function withoutManagedBlocks(text: string): string {
  return MODULES.reduce((current, module) => removeManagedBlock(current, instructionMarkers(module.id)), text);
}

function addUnique(list: string[], value: string): void {
  if (!list.includes(value)) {
    list.push(value);
  }
}

/**
 * Reads instruction files once each, strictly: a file that is not UTF-8 or whose markers are malformed
 * throws here, during planning, so it is never rewritten from a lossy or guessed reading.
 */
function instructionReader(repoRoot: string): ReadInstruction {
  const cache = new Map<string, Promise<InstructionState>>();
  return (rel) => {
    let state = cache.get(rel);
    if (!state) {
      state = readInstruction(repoRoot, rel);
      cache.set(rel, state);
    }
    return state;
  };
}

async function readInstruction(repoRoot: string, rel: string): Promise<InstructionState> {
  const target = repoPath(repoRoot, rel);
  const entry = await lstatOrNull(target);
  if (!entry) {
    return { kind: "absent" };
  }
  if (!entry.isFile()) {
    return { kind: "irregular" };
  }
  const bytes = await readFile(target);
  let decoded: { text: string; hasBom: boolean };
  try {
    decoded = decodeStrictUtf8(bytes);
  } catch {
    throw new Error(`${rel} is not valid UTF-8 (it may be UTF-16). Convert it to UTF-8 and run again. No files were changed.`);
  }
  for (const module of MODULES) {
    try {
      validateManagedBlock(decoded.text, instructionMarkers(module.id));
    } catch (error) {
      throw new Error(`${rel} has a ${(error as Error).message}. Fix the markers by hand and run again. No files were changed.`);
    }
  }
  return { kind: "text", ...decoded };
}
