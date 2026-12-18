// What changed in a file against the base, for the markers in the Source, Rendered and Edit views. A change is
// { start, count, removed }: new-side lines start .. start+count-1 (1-based) were added or changed, and `removed` are
// the old lines deleted at that spot. A pure deletion has count 0 and sits before line `start` (lineCount + 1 is the
// end of the file).
import { diffArrays } from 'diff';

/** The changes in a file's diff as parsed by diff2html (`file.blocks`). */
export function changesFromBlocks(blocks) {
  const changes = [];
  for (const block of blocks) {
    let next = Math.max(1, block.newStartLine); // the new-side number of the next line
    let run = null;
    const flush = () => {
      if (run) changes.push({ start: run.start ?? next, count: run.count, removed: run.removed });
      run = null;
    };
    for (const line of block.lines) {
      if (line.type === 'context') {
        flush();
        next = line.newNumber + 1;
        continue;
      }
      run ??= { start: undefined, count: 0, removed: [] };
      if (line.type === 'insert') {
        run.start ??= line.newNumber;
        run.count++;
        next = line.newNumber + 1;
      } else {
        run.removed.push(line.content.slice(1));
      }
    }
    flush();
  }
  return changes;
}

// A text's lines, ignoring CRLF line endings and the final newline.
function splitLines(text) {
  const lines = text.replaceAll('\r\n', '\n').split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  return lines;
}

// Past this many inserted plus deleted lines the diff costs seconds on every pause in typing, so it gives up.
const MAX_EDIT_LENGTH = 1000;

/** The changes that turn oldText into newText, or null when they are too many to work out quickly. */
export function changesFromTexts(oldText, newText) {
  const parts = diffArrays(splitLines(oldText), splitLines(newText), { maxEditLength: MAX_EDIT_LENGTH });
  if (!parts) return null;
  const changes = [];
  let line = 1;
  let pending = null;
  for (const part of parts) {
    if (!part.added && !part.removed) {
      if (pending) changes.push(pending);
      pending = null;
      line += part.value.length;
      continue;
    }
    pending ??= { start: line, count: 0, removed: [] };
    if (part.added) {
      pending.count += part.value.length;
      line += part.value.length;
    } else {
      pending.removed.push(...part.value);
    }
  }
  if (pending) changes.push(pending);
  return changes;
}

const newlines = text => text.split('\n').length - 1;

/**
 * Sets `line` (the 1-based line it starts on) on marked's top-level tokens and on the items of lists, and
 * `rowLines` on tables: the header row's line, then one line per body row.
 */
export function tokenLines(tokens, first = 1) {
  let line = first;
  for (const token of tokens) {
    token.line = line;
    if (token.type === 'list') {
      let itemLine = line;
      for (const item of token.items) {
        item.line = itemLine;
        itemLine += newlines(item.raw);
      }
    }
    if (token.type === 'table') token.rowLines = [line, ...token.rows.map((_, i) => line + 2 + i)];
    line += newlines(token.raw);
  }
}

/**
 * Maps changes onto rendered blocks, given each block's start line in document order. A block runs to the line
 * before the next greater start (the last one to lineCount); of blocks sharing a start only the last, the innermost,
 * is marked. `boundaries` are start lines of content that ends the block before it but is never marked itself (raw
 * HTML, link definitions). added[i]: block i holds an added line that is not blank. Pure deletions go before the
 * first marked block at or after them (deletedBefore, by block index), or after everything (deletedAtEnd).
 */
export function changedBlocks(starts, lineCount, changes, lines, boundaries = []) {
  const last = new Map(starts.map((start, i) => [start, i]));
  const markable = starts.map((start, i) => last.get(start) === i);
  const sorted = [...new Set([...last.keys(), ...boundaries])].sort((a, b) => a - b);
  const end = start => {
    const next = sorted.find(s => s > start);
    return next === undefined ? lineCount : next - 1;
  };

  const addedLines = [];
  for (const { start, count } of changes) {
    for (let line = start; line < start + count; line++) {
      if (lines[line - 1]?.trim()) addedLines.push(line);
    }
  }
  const added = starts.map((start, i) => {
    if (!markable[i]) return false;
    const to = end(start);
    return addedLines.some(line => line >= start && line <= to);
  });

  const deletedBefore = new Map();
  const deletedAtEnd = [];
  for (const { start, count, removed } of changes) {
    if (count > 0) continue;
    let target = -1;
    starts.forEach((s, i) => {
      if (markable[i] && s >= start && (target < 0 || s < starts[target])) target = i;
    });
    if (target < 0) deletedAtEnd.push(...removed);
    else deletedBefore.set(target, [...(deletedBefore.get(target) ?? []), ...removed]);
  }
  return { added, deletedBefore, deletedAtEnd };
}
