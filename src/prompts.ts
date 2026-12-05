import { checkbox } from "@inquirer/prompts";

import { TOOLS } from "./targets.js";
import type { PromptChoice } from "./types.js";

/** Multi-select prompt. Confirming with nothing selected is allowed and returns an empty list. */
export async function promptSelect<T extends string>(message: string, choices: readonly PromptChoice<T>[]): Promise<T[]> {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    const toolFlags = TOOLS.map((tool) => tool.flags[0]).join(", ");
    throw new Error(`Cannot ask which tools to use because this is not an interactive terminal. Pass --yes or tool flags (${toolFlags}).`);
  }
  return checkbox<T>({
    message,
    choices: choices.map((choice) => ({ value: choice.value, name: choice.label, checked: choice.checked }))
  });
}
