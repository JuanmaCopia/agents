#!/usr/bin/env node

import os from "node:os";

import { detectTools } from "./detect.js";
import { runInit, runRemove } from "./installer.js";
import { packageRoot } from "./modules.js";
import { promptSelect } from "./prompts.js";
import { TOOLS } from "./targets.js";
import type { InitSummary, InstallerDeps, RemoveSummary, ToolId } from "./types.js";

interface ParsedArgs {
  readonly command: "init" | "remove";
  readonly tools: readonly ToolId[];
  readonly yes: boolean;
  readonly help: boolean;
}

const HELP = `Usage:
  agents [init] [options]    Install the knowledge instructions and the curate-knowledge skill
  agents remove [options]    Remove what init installed

Both commands act on the current directory, which must be a project repository.

Tools:
  --claude              Claude Code
  --codex, --cursor, --antigravity, --agy, --opencode
                        Codex, Cursor, Antigravity, and OpenCode. They read the same
                        files, so any one of these flags sets up all four.

Options:
  --yes, -y             Do not prompt: init uses the detected tools, remove takes everything installed
  --help, -h            Show this help

Without tool flags or --yes, both commands ask which tools to use.
`;

function parseArgs(args: readonly string[]): ParsedArgs {
  let command: ParsedArgs["command"] = "init";
  let flags = args;
  const first = args[0];
  if (first !== undefined && !first.startsWith("-")) {
    if (first !== "init" && first !== "remove") {
      throw new Error(`Unknown command: ${first}`);
    }
    command = first;
    flags = args.slice(1);
  }
  const tools: ToolId[] = [];
  let yes = false;
  let help = false;
  for (const arg of flags) {
    const tool = TOOLS.find((candidate) => candidate.flags.includes(arg));
    if (tool) {
      if (!tools.includes(tool.id)) {
        tools.push(tool.id);
      }
    } else if (arg === "--yes" || arg === "-y") {
      yes = true;
    } else if (arg === "--help" || arg === "-h") {
      help = true;
    } else {
      throw new Error(arg.startsWith("-") ? `Unknown flag: ${arg}` : `Unexpected argument: ${arg}`);
    }
  }
  return { command, tools, yes, help };
}

function formatInit(summary: InitSummary): string {
  if (summary.message !== undefined) {
    return `${summary.message}\n`;
  }
  return [
    `Installed the knowledge module in ${summary.repoDir}`,
    "",
    ...summary.changes.map((change) => `  ${change.action.padEnd(10)}${change.path}`),
    ...summary.notes.flatMap((note) => ["", `Note: ${note}`]),
    "",
    "Next step: ask your coding agent to build the knowledge base, for example:",
    "",
    '  "Use the curate-knowledge skill to initialize .agents/knowledge/ for this repository,',
    '   migrating the durable rules that are in AGENTS.md, CLAUDE.md, or the docs today."',
    ""
  ].join("\n");
}

function formatRemove(summary: RemoveSummary): string {
  if (summary.message !== undefined) {
    return `${summary.message}\n`;
  }
  return [
    summary.changes.length > 0 ? `Removed @juancopia/agents from ${summary.repoDir}` : `Nothing was removed from ${summary.repoDir}`,
    "",
    ...summary.changes.map((change) => `  ${change.action.padEnd(19)}${change.path}`),
    ...summary.kept.map((entry) => `  kept               ${entry.path}: ${entry.reason}`),
    ...summary.notes.flatMap((note) => ["", `Note: ${note}`]),
    ""
  ].join("\n");
}

async function main(): Promise<void> {
  // Arguments are fully parsed before any file or prompt, so a typo never changes the repository.
  const parsed = parseArgs(process.argv.slice(2));
  if (parsed.help) {
    process.stdout.write(HELP);
    return;
  }
  const deps: InstallerDeps = {
    repoDir: process.cwd(),
    homeDir: os.homedir(),
    packageRoot: packageRoot(),
    detectTools: (repoDir) => detectTools({ repoDir, env: process.env, platform: process.platform }),
    promptSelect
  };
  const options = { yes: parsed.yes, tools: parsed.tools };
  process.stdout.write(
    parsed.command === "init" ? formatInit(await runInit(options, deps)) : formatRemove(await runRemove(options, deps))
  );
}

main().catch((error: unknown) => {
  process.stderr.write(`Error: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
