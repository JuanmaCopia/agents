export type ToolId = "claude" | "codex" | "cursor" | "antigravity" | "opencode";

/** `standard` is the AGENTS.md + .agents/skills layout that every tool except Claude Code reads. */
export type TargetLayoutId = "standard" | "claude";

export type ModuleId = "knowledge";

export interface ModuleDefinition {
  readonly id: ModuleId;
  /** Skill folder names under `modules/<id>/skills/`. */
  readonly skills: readonly string[];
}

export interface InitOptions {
  readonly yes: boolean;
  /** Tools named by explicit flags; empty when none were passed. */
  readonly tools: readonly ToolId[];
}

export type RemoveOptions = InitOptions;

export interface PromptChoice<T extends string> {
  readonly value: T;
  readonly label: string;
  readonly checked: boolean;
}

export type PromptSelect = <T extends string>(message: string, choices: readonly PromptChoice<T>[]) => Promise<T[]>;

export interface InstallerDeps {
  readonly repoDir: string;
  readonly homeDir: string;
  readonly packageRoot: string;
  readonly detectTools: (repoDir: string) => Promise<ToolId[]>;
  readonly promptSelect: PromptSelect;
}

export type InitAction = "created" | "updated" | "unchanged" | "installed";
export type RemoveAction = "skill removed" | "block removed" | "file deleted" | "file emptied" | "directory removed";

export interface PathChange<Action extends string> {
  /** Relative to the repository root, with forward slashes. */
  readonly path: string;
  readonly action: Action;
}

export interface KeptPath {
  readonly path: string;
  readonly reason: string;
}

export interface InitSummary {
  readonly repoDir: string;
  readonly layouts: readonly TargetLayoutId[];
  readonly changes: readonly PathChange<InitAction>[];
  readonly notes: readonly string[];
  /** Set instead of changes when there was nothing to install. */
  readonly message?: string;
}

export interface RemoveSummary {
  readonly repoDir: string;
  readonly layouts: readonly TargetLayoutId[];
  readonly changes: readonly PathChange<RemoveAction>[];
  readonly kept: readonly KeptPath[];
  readonly notes: readonly string[];
  /** Set instead of changes when there was nothing to remove. */
  readonly message?: string;
}
