const BOM = "﻿";

export interface Markers {
  readonly begin: string;
  readonly end: string;
}

interface BlockSpan {
  /** Offset of the BEGIN marker's line. */
  readonly start: number;
  /** Offset just past the END marker's line, before its line terminator. */
  readonly end: number;
  /** Offset of the line after the END marker. */
  readonly next: number;
}

/** Decodes without replacing invalid bytes, so a UTF-16 or binary file is refused instead of rewritten. */
export function decodeStrictUtf8(bytes: Uint8Array): { text: string; hasBom: boolean } {
  const decoded = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  const hasBom = decoded.startsWith(BOM);
  return { text: hasBom ? decoded.slice(BOM.length) : decoded, hasBom };
}

export function encodeUtf8(text: string, hasBom: boolean): Uint8Array {
  return new TextEncoder().encode(hasBom ? BOM + text : text);
}

export function instructionMarkers(moduleId: string): Markers {
  return {
    begin: `<!-- BEGIN agents:${moduleId} -->`,
    end: `<!-- END agents:${moduleId} -->`
  };
}

/**
 * Finds the module's block. A marker counts only when it is alone on its line, so prose that mentions a
 * marker stays user text. Returns null when the file has no block and throws when the markers are unmatched,
 * inverted, or duplicated, because any guess about where the block ends could delete user text.
 */
export function validateManagedBlock(content: string, markers: Markers): BlockSpan | null {
  const begins = markerLines(content, markers.begin);
  const ends = markerLines(content, markers.end);
  if (begins.length === 0 && ends.length === 0) {
    return null;
  }
  const begin = begins[0];
  const end = ends[0];
  if (begins.length !== 1 || ends.length !== 1 || !begin || !end || end.start < begin.start) {
    throw new Error(
      `malformed managed block: expected one "${markers.begin}" line followed by one "${markers.end}" line, ` +
        `found ${begins.length} and ${ends.length}`
    );
  }
  return { start: begin.start, end: end.end, next: end.next };
}

/** Inserts the block above existing content, or replaces it where it already is. */
export function upsertManagedBlock(content: string, markers: Markers, block: string): string {
  const span = validateManagedBlock(content, markers);
  const eol = lineEnding(content);
  const body = block.replace(/\r\n/g, "\n").trim().split("\n").join(eol);
  const managed = `${markers.begin}${eol}${body}${eol}${markers.end}`;
  if (span) {
    return content.slice(0, span.start) + managed + content.slice(span.end);
  }
  return content.trim() === "" ? managed + eol : managed + eol + eol + content;
}

/** Removes the block and the blank lines directly around it; every other byte of user text stays. */
export function removeManagedBlock(content: string, markers: Markers): string {
  const span = validateManagedBlock(content, markers);
  if (!span) {
    return content;
  }
  const before = content.slice(0, span.start);
  const after = content.slice(span.next);
  const keptBefore = before.trim() === "" ? "" : before.replace(/(\r?\n)(?:[ \t]*\r?\n)*$/, "$1");
  const keptAfter = after.trim() === "" ? "" : after.replace(/^(?:[ \t]*\r?\n)+/, "");
  return keptBefore !== "" && keptAfter !== "" ? keptBefore + lineEnding(content) + keptAfter : keptBefore + keptAfter;
}

function markerLines(content: string, marker: string): BlockSpan[] {
  const spans: BlockSpan[] = [];
  let start = 0;
  while (start <= content.length) {
    const newline = content.indexOf("\n", start);
    const next = newline === -1 ? content.length : newline + 1;
    let end = newline === -1 ? content.length : newline;
    if (end > start && content[end - 1] === "\r") {
      end -= 1;
    }
    if (content.slice(start, end).trim() === marker) {
      spans.push({ start, end, next });
    }
    if (newline === -1) {
      break;
    }
    start = next;
  }
  return spans;
}

/** The file's own line ending, taken from its first line; new files get `\n`. */
function lineEnding(content: string): "\r\n" | "\n" {
  const newline = content.indexOf("\n");
  return newline > 0 && content[newline - 1] === "\r" ? "\r\n" : "\n";
}
