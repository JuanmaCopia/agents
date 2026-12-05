import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import type { ModuleDefinition } from "./types.js";

/** One entry while only `knowledge` exists; a second entry is what turns on a module picker. */
export const MODULES: readonly ModuleDefinition[] = [{ id: "knowledge", skills: ["curate-knowledge"] }];

export interface ModulePayload {
  readonly module: ModuleDefinition;
  readonly instructions: string;
  readonly skills: readonly { readonly name: string; readonly sourceDir: string }[];
}

/** The package root, whether this runs from `src/` or the compiled `dist/`. */
export function packageRoot(): string {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
}

/** Loads a module's shipped files and fails when the package is missing any, before a repository is touched. */
export async function loadModulePayload(root: string, module: ModuleDefinition): Promise<ModulePayload> {
  const moduleRel = `modules/${module.id}`;
  const instructionsRel = `${moduleRel}/instructions.md`;
  let instructions: string;
  try {
    instructions = await readFile(path.join(root, instructionsRel), "utf8");
  } catch {
    throw incompletePayload(instructionsRel);
  }
  if (instructions.trim() === "") {
    throw incompletePayload(instructionsRel);
  }

  const skills = [];
  for (const name of module.skills) {
    const skillRel = `${moduleRel}/skills/${name}`;
    const isFile = await stat(path.join(root, skillRel, "SKILL.md")).then(
      (entry) => entry.isFile(),
      () => false
    );
    if (!isFile) {
      throw incompletePayload(`${skillRel}/SKILL.md`);
    }
    skills.push({ name, sourceDir: path.join(root, skillRel) });
  }
  return { module, instructions, skills };
}

function incompletePayload(rel: string): Error {
  return new Error(`The @juancopia/agents package is incomplete: ${rel} is missing or empty. Reinstall the package.`);
}
