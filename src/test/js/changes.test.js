// Tests for the pure change model behind the file views' markers. Run with `make test-js`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lexer } from 'marked';
import { changedBlocks, changesFromBlocks, changesFromTexts, tokenLines } from '../../main/resources/web/app/components/changes.js';

const ctx = (content, newNumber) => ({ type: 'context', content: ' ' + content, newNumber });
const ins = (content, newNumber) => ({ type: 'insert', content: '+' + content, newNumber });
const del = content => ({ type: 'delete', content: '-' + content });

test('changesFromBlocks splits added, replaced and deleted runs', () => {
  const replaced = { newStartLine: 1, lines: [ctx('a', 1), del('b'), ins('B', 2), ctx('c', 3), ins('e', 4), del('z')] };
  assert.deepEqual(changesFromBlocks([replaced]), [
    { start: 2, count: 1, removed: ['b'] },
    { start: 4, count: 1, removed: ['z'] },
  ]);
  const deletedAtEnd = { newStartLine: 1, lines: [ctx('a', 1), ctx('b', 2), del('z')] };
  assert.deepEqual(changesFromBlocks([deletedAtEnd]), [{ start: 3, count: 0, removed: ['z'] }]);
});

test('changesFromBlocks places a deletion at the start of a block', () => {
  const block = { newStartLine: 5, lines: [del('x'), ctx('a', 5)] };
  assert.deepEqual(changesFromBlocks([block]), [{ start: 5, count: 0, removed: ['x'] }]);
});

test('changesFromTexts groups replaced lines', () => {
  assert.deepEqual(changesFromTexts('a\nb\nc\nz\n', 'a\nB\nc\ne\n'), [
    { start: 2, count: 1, removed: ['b'] },
    { start: 4, count: 1, removed: ['z'] },
  ]);
});

test('changesFromTexts ignores CRLF', () => {
  assert.deepEqual(changesFromTexts('a\r\nb\r\n', 'a\nb\n'), []);
});

test('changesFromTexts ignores trailing newline', () => {
  assert.deepEqual(changesFromTexts('a\nb\n', 'a\nb'), []);
});

test('changesFromTexts on deleted first line', () => {
  assert.deepEqual(changesFromTexts('x\na\n', 'a\n'), [{ start: 1, count: 0, removed: ['x'] }]);
});

test('changesFromTexts on added lines', () => {
  assert.deepEqual(changesFromTexts('a\n', 'a\nb\nc\n'), [{ start: 2, count: 2, removed: [] }]);
});

test('tokenLines numbers blocks, items and rows', () => {
  const text = '# T\n\npara\nmore\n\n- a\n- b\n\n| h |\n|---|\n| 1 |\n| 2 |\n';
  const tokens = lexer(text);
  assert.equal(tokens.map(t => t.raw).join(''), text);
  tokenLines(tokens);
  const byType = type => tokens.find(t => t.type === type);
  assert.equal(byType('heading').line, 1);
  assert.equal(byType('paragraph').line, 3);
  assert.equal(byType('list').line, 6);
  assert.deepEqual(byType('list').items.map(i => i.line), [6, 7]);
  assert.equal(byType('table').line, 9);
  assert.deepEqual(byType('table').rowLines, [9, 11, 12]);
});

test('changedBlocks marks the innermost block', () => {
  const lines = ['# T', '', 'para', 'more', '', '- a', '- b', ''];
  const { added } = changedBlocks([1, 3, 6, 6, 7], 8, [{ start: 7, count: 1, removed: [] }], lines);
  assert.deepEqual(added, [false, false, false, false, true]);
});

test('changedBlocks skips blank lines', () => {
  const { added } = changedBlocks([1, 3], 4, [{ start: 2, count: 1, removed: [] }], ['p', '', 'q', '']);
  assert.deepEqual(added, [false, false]);
});

test('changedBlocks places deletions', () => {
  const lines = ['p', '', 'q', ''];
  const before = changedBlocks([1, 3], 4, [{ start: 3, count: 0, removed: ['old'] }], lines);
  assert.deepEqual([...before.deletedBefore], [[1, ['old']]]);
  assert.deepEqual(before.deletedAtEnd, []);
  const atEnd = changedBlocks([1, 3], 4, [{ start: 5, count: 0, removed: ['end'] }], lines);
  assert.deepEqual([...atEnd.deletedBefore], []);
  assert.deepEqual(atEnd.deletedAtEnd, ['end']);
});

test('changesFromTexts gives up on huge rewrites', () => {
  const old = Array.from({ length: 5000 }, (_, i) => 'old ' + i).join('\n');
  const rewritten = Array.from({ length: 5000 }, (_, i) => 'new ' + i).join('\n');
  const began = performance.now();
  assert.equal(changesFromTexts(old, rewritten), null);
  assert.ok(performance.now() - began < 500, 'took ' + (performance.now() - began) + ' ms');
});

test('changedBlocks ends ranges at boundaries it never marks', () => {
  // A heading at 1, raw HTML at 3..5 (a boundary), a paragraph at 7: a change on line 4 paints nothing.
  const lines = ['# T', '', '<p>', 'x', '</p>', '', 'para'];
  const { added } = changedBlocks([1, 7], 7, [{ start: 4, count: 1, removed: [] }], lines, [3]);
  assert.deepEqual(added, [false, false]);
});
