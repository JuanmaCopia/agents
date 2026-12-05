import assert from "node:assert/strict";
import test from "node:test";

import {
  decodeStrictUtf8,
  encodeUtf8,
  instructionMarkers,
  removeManagedBlock,
  upsertManagedBlock,
  validateManagedBlock
} from "../src/text.js";
import { BEGIN, END } from "./helpers.js";

const markers = instructionMarkers("knowledge");
const other = instructionMarkers("review");
const BODY = "Read the registry.\nThen work.";
const BLOCK = `${BEGIN}\nRead the registry.\nThen work.\n${END}`;

test("markers are keyed per module", () => {
  assert.deepEqual(markers, { begin: BEGIN, end: END });
  assert.deepEqual(other, {
    begin: "<!-- BEGIN agents:review -->",
    end: "<!-- END agents:review -->"
  });
});

test("upsert into empty content writes only the block", () => {
  assert.equal(upsertManagedBlock("", markers, BODY), `${BLOCK}\n`);
});

test("upsert prepends above user content, one blank line apart, leaving user bytes intact", () => {
  const user = "# Project\n\nKeep  this trailing space  \nNo final newline";
  assert.equal(upsertManagedBlock(user, markers, BODY), `${BLOCK}\n\n${user}`);
});

test("upsert replaces an existing block in place and is idempotent", () => {
  const stale = `Intro\n\n${BEGIN}\nold text\n${END}\n\nOutro\n`;
  const updated = upsertManagedBlock(stale, markers, BODY);
  assert.equal(updated, `Intro\n\n${BLOCK}\n\nOutro\n`);
  assert.equal(upsertManagedBlock(updated, markers, BODY), updated);

  const fresh = upsertManagedBlock("# Project\n", markers, BODY);
  assert.equal(upsertManagedBlock(fresh, markers, BODY), fresh);
});

test("upsert keeps CRLF line endings and writes the block with them", () => {
  const user = "# Project\r\nRules\r\n";
  const result = upsertManagedBlock(user, markers, BODY);
  assert.equal(result, `${BEGIN}\r\nRead the registry.\r\nThen work.\r\n${END}\r\n\r\n${user}`);
  assert.equal(removeManagedBlock(result, markers), user);
});

test("a marker mentioned inside a sentence is user text, not a marker", () => {
  const user = `Our block starts with \`${BEGIN}\` and ends with \`${END}\`.\n`;
  assert.equal(validateManagedBlock(user, markers), null);
  const installed = upsertManagedBlock(user, markers, BODY);
  assert.equal(installed, `${BLOCK}\n\n${user}`);
  assert.equal(removeManagedBlock(installed, markers), user);
});

test("strict decoding reports and strips a leading BOM, and encoding restores it at byte 0", () => {
  const bytes = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from("# Título\n", "utf8")]);
  const decoded = decodeStrictUtf8(bytes);
  assert.deepEqual(decoded, { text: "# Título\n", hasBom: true });

  const updated = Buffer.from(encodeUtf8(upsertManagedBlock(decoded.text, markers, BODY), decoded.hasBom));
  assert.deepEqual([...updated.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
  assert.equal(updated.subarray(3).toString("utf8"), `${BLOCK}\n\n# Título\n`);
  assert.equal(updated.indexOf(Buffer.from([0xef, 0xbb, 0xbf]), 3), -1);

  assert.deepEqual(decodeStrictUtf8(Buffer.from("plain\n")), { text: "plain\n", hasBom: false });
  assert.deepEqual([...encodeUtf8("plain\n", false)], [...Buffer.from("plain\n")]);
});

test("strict decoding rejects UTF-16 and other invalid UTF-8 bytes", () => {
  const utf16le = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("# Project\n", "utf16le")]);
  assert.throws(() => decodeStrictUtf8(utf16le), TypeError);
  const utf16be = Buffer.from([0xfe, 0xff, 0x00, 0x23]);
  assert.throws(() => decodeStrictUtf8(utf16be), TypeError);
  assert.throws(() => decodeStrictUtf8(Buffer.from([0x61, 0xc3, 0x28])), TypeError);
});

test("another module's block is untouched when knowledge is updated or removed", () => {
  const otherBlock = `${other.begin}\nreview rules\n${other.end}`;
  const content = `${otherBlock}\n\n# Project\n`;
  const installed = upsertManagedBlock(content, markers, BODY);
  assert.equal(installed, `${BLOCK}\n\n${content}`);
  const updated = upsertManagedBlock(installed, markers, "New text.");
  assert.equal(updated, `${BEGIN}\nNew text.\n${END}\n\n${content}`);
  assert.equal(removeManagedBlock(updated, markers), content);
});

test("remove deletes the block and only the blank lines next to it", () => {
  assert.equal(removeManagedBlock(`${BLOCK}\n`, markers), "");
  assert.equal(removeManagedBlock(BLOCK, markers), "");
  assert.equal(removeManagedBlock(`${BLOCK}\n\n# Project\n\nText\n`, markers), "# Project\n\nText\n");
  assert.equal(removeManagedBlock(`# Top  \n\n\n${BLOCK}\n\n\nBottom\n\nEnd`, markers), "# Top  \n\nBottom\n\nEnd");
  assert.equal(removeManagedBlock(`# Top\n\n${BLOCK}\n`, markers), "# Top\n");
  assert.equal(removeManagedBlock("no block here\n", markers), "no block here\n");
});

test("remove on a BOM-only file leaves empty text and keeps the BOM flag for the caller", () => {
  const bytes = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(`${BEGIN}\r\ntext\r\n${END}\r\n`)]);
  const decoded = decodeStrictUtf8(bytes);
  assert.equal(decoded.hasBom, true);
  assert.equal(removeManagedBlock(decoded.text, markers), "");
});

test("malformed, inverted, and duplicated markers are rejected instead of guessed at", () => {
  const cases: Record<string, string> = {
    "begin without end": `${BEGIN}\ntext\n`,
    "end without begin": `text\n${END}\n`,
    "end before begin": `${END}\ntext\n${BEGIN}\n`,
    "duplicated block": `${BLOCK}\n\n${BLOCK}\n`,
    "duplicated begin": `${BEGIN}\n${BEGIN}\ntext\n${END}\n`,
    "end joined to user text": `${BEGIN}\ntext ${END}\n`
  };
  for (const [name, content] of Object.entries(cases)) {
    assert.throws(() => validateManagedBlock(content, markers), /managed block/i, `validate: ${name}`);
    assert.throws(() => upsertManagedBlock(content, markers, BODY), /managed block/i, `upsert: ${name}`);
    assert.throws(() => removeManagedBlock(content, markers), /managed block/i, `remove: ${name}`);
  }
});
