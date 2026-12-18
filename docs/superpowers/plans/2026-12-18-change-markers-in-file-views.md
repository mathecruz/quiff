# Change markers in the file views: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Source, Rendered and Edit views mark what changed against the base: green for added/changed lines or
blocks, red where lines were deleted (hover shows the removed text).

**Architecture:** A new pure module `changes.js` turns either the loaded diff (`file.blocks`) or two texts into one
list of `Change`s, and maps changes onto rendered blocks. `FileView` draws them in the Source gutter and passes them
to `renderDocument`, which tags each rendered block with its source line and applies the marks. `DocEditor` fetches
the base text, recomputes changes as you type, and draws them in a line-number backdrop behind the textarea and in
its preview.

**Tech Stack:** Preact, marked 18, Asciidoctor.js 3, `diff` 5.1.0 (mvnpm), `node --test` for the pure module.

**Spec:** `docs/superpowers/specs/2026-12-18-change-markers-in-file-views-design.md`

## Global Constraints

- One shape everywhere: `Change = { start: number, count: number, removed: string[] }`. New-side lines
  `start .. start+count-1` (1-based) were added or changed; `removed` are the old lines deleted at that spot. A pure
  deletion has `count === 0` and sits before line `start` (`start = lineCount + 1` means at the end).
- Green = `var(--add)`, red = `var(--del)` (existing tokens in `style.css`). Red marks appear only for pure deletions
  (`count === 0`); replaced lines are green only.
- No markers and a one-line note `New file` for `file.isNew`. No markers and no note for `file.isDeleted`. No markers
  in the HTML Preview.
- Renamed files: the base path is `file.oldName`. The base ref is the `base` prop DiffView already passes (the merge
  base).
- Lines whose new text is blank never turn a rendered block green.
- `node` is only needed for `make test-js`; the build and `make test` stay Node-free.
- Commits go straight to `main`, by explicit path, with no Co-Authored-By or AI attribution.

## Review Focus

- A CRLF file in Edit must not show every line changed → Task 1 `changesFromTexts ignores CRLF`.
- A file without a final newline must not mark its last line → Task 1 `changesFromTexts ignores trailing newline`.
- Adding a blank line between two paragraphs must not paint either paragraph → Task 1 `changedBlocks skips blank lines`.
- Reference-style links (`[x][ref]`) still resolve when Markdown is rendered token by token → Task 3 Step 4 check.
- A long wrapped line in Edit keeps the line numbers and bars aligned with the text, also after scrolling → Task 4
  Step 5 check.

---

### Task 1: `changes.js`, the pure change model

**Files:**
- Create: `src/main/resources/web/app/components/changes.js`
- Create: `src/test/js/changes.test.js`
- Modify: `pom.xml` (add `org.mvnpm:diff:5.1.0`, `provided`, next to diff2html, with a comment that diff2html
  already pulls it in and quiff now imports it directly)
- Modify: `Makefile` (target `test-js`: `node --test src/test/js/`; comment: needs Node and a prior `mvn package`
  for `node_modules`)

**Interfaces:**
- Produces:
  - `changesFromBlocks(blocks: diff2html block[]): Change[]`. Walk each block's lines; consecutive non-context lines
    form one run; inserts give `start`/`count` from their `newNumber`, deletes give `removed` (text without the
    leading `-`). A run of only deletes gets `start` = new-side number of the next line (previous line's
    `newNumber + 1`, or the block's `newStartLine` for a run at the block start).
  - `changesFromTexts(oldText: string, newText: string): Change[]`. Normalise `\r\n` to `\n`, split into lines, drop
    one trailing empty line, compare with `diffArrays` from `diff`, and group adjacent removed/added parts into one
    `Change`.
  - `tokenLines(tokens: marked token[], first = 1): void`. Sets `token.line` (start line) on each token by counting
    `\n` in `raw`; for `list` tokens also `item.line` on every item; for `table` tokens `token.rowLines: number[]`
    with the header row's line followed by one line per body row (header line + 2).
  - `changedBlocks(starts: number[], lineCount: number, changes: Change[], lines: string[]):
    { added: boolean[], deletedBefore: Map<number, string[]>, deletedAtEnd: string[] }`. `starts` are the blocks'
    start lines in document order. A block's range runs to the next strictly greater start − 1 (last block:
    `lineCount`); when several blocks share a start, only the last one (innermost) can be marked. `added[i]` is true
    when the range holds an added line whose text in `lines` is not blank. Pure deletions go to the first markable
    block whose start ≥ `change.start` (`deletedBefore`, keyed by block index, removed lines concatenated), else
    `deletedAtEnd`.

- [ ] **Step 1: Write the failing tests** in `src/test/js/changes.test.js` with `node:test` and `node:assert/strict`,
  importing `../../main/resources/web/app/components/changes.js` and `marked` (`lexer`):
  - `changesFromBlocks splits added, replaced and deleted runs`: one hand-built block
    (`{ newStartLine: 1, lines: [{ type: 'context'|'insert'|'delete', content, newNumber }] }`, `content` with its
    `' '`/`+`/`-` prefix) for old `a b c z` → new `a B c e`, written as context `a`, delete `b`, insert `B`,
    context `c`, insert `e`, delete `z` → `[{ start: 2, count: 1, removed: ['b'] }, { start: 4, count: 1,
    removed: ['z'] }]`; and a second block for old `a b z` → new `a b` (delete `z` at the end) →
    `[{ start: 3, count: 0, removed: ['z'] }]`.
  - `changesFromTexts groups replaced lines`: `changesFromTexts('a\nb\nc\nz\n', 'a\nB\nc\ne\n')` deep-equals
    `[{ start: 2, count: 1, removed: ['b'] }, { start: 4, count: 1, removed: ['z'] }]`.
  - `changesFromTexts ignores CRLF`: `changesFromTexts('a\r\nb\r\n', 'a\nb\n')` → `[]`.
  - `changesFromTexts ignores trailing newline`: `changesFromTexts('a\nb\n', 'a\nb')` → `[]`.
  - `changesFromTexts on deleted first line`: `changesFromTexts('x\na\n', 'a\n')` → `[{ start: 1, count: 0, removed: ['x'] }]`.
  - `tokenLines numbers blocks, items and rows`: lexing `'# T\n\npara\nmore\n\n- a\n- b\n\n| h |\n|---|\n| 1 |\n| 2 |\n'`
    gives heading `line` 1, paragraph 3, list 6 with items 6 and 7, table 9 with `rowLines` `[9, 11, 12]`; also
    assert the tokens' `raw` joined equals the input.
  - `changedBlocks marks the innermost block`: starts `[1, 3, 6, 6, 7]`, lineCount 8, change `{ start: 7, count: 1,
    removed: [] }`, lines with line 7 = `'- b'` → `added` is `[false, false, false, false, true]`.
  - `changedBlocks skips blank lines`: starts `[1, 3]`, lineCount 4, lines `['p', '', 'q', '']` with line 2 just
    added → `added` `[false, false]`.
  - `changedBlocks places deletions`: starts `[1, 3]`, lineCount 4, change `{ start: 3, count: 0, removed: ['old'] }`
    → `deletedBefore` maps `1 → ['old']`; change `{ start: 5, count: 0, removed: ['end'] }` → `deletedAtEnd`
    `['end']`.

- [ ] **Step 2: Run the tests to make sure they fail**

Run: `make test-js`
Expected: FAIL, `changes.js` not found.

- [ ] **Step 3: Implement the four functions** in `changes.js` (header comment: what a `Change` is, per Global
  Constraints). Import `diffArrays` from `diff`.

- [ ] **Step 4: Run the tests**

Run: `make test-js`
Expected: all pass. Then `mvn -q package -DskipTests` succeeds (the bundle resolves `diff`).

- [ ] **Step 5: Commit** `changes.js`, `changes.test.js`, `pom.xml`, `Makefile`:
  `Model what changed in a file as one list of changes`.

### Task 2: Markers in the Source view

**Files:**
- Modify: `src/main/resources/web/app/components/FileView.jsx`
- Modify: `src/main/resources/web/app/style.css`

**Interfaces:**
- Consumes: `changesFromBlocks` (Task 1).
- Produces: in `FileView`, `const changes = file.isNew || file.isDeleted ? null : changesFromBlocks(file.blocks)`
  (memoised on `file`), used again in Task 3; a `ChangeNote` (`<div class="change-note">New file</div>` when
  `file.isNew`) rendered above every FileView mode except the HTML Preview.

- [ ] **Step 1: Draw the gutter marks** inside `.file-source`, positioned like `.source-line-mark` with
  `LINE_HEIGHT`/`PADDING_TOP`: for each change with `count > 0`, a `div.gutter-added` (`top` at line `start`,
  `height = count * LINE_HEIGHT`); for each `count === 0`, a `div.gutter-deleted` at the top edge of line `start`
  with `title` = removed lines joined by `\n`. Both sit on the gutter's left edge, 3px wide; deleted is a small red
  triangle or bar, `pointer-events: auto` so the title shows.

- [ ] **Step 2: Check in the browser.** In a scratch repo with a committed `doc.md`, change one line, add one, delete
  one; run `~/workspace/quiff/bin/quiff`, open Source for `doc.md`.
  Expected: green bars on the changed and added lines, a red mark where the line was deleted whose tooltip is the
  deleted text; a new untracked `new.md` shows `New file` and no bars.

- [ ] **Step 3: Commit** `FileView.jsx`, `style.css`: `Mark changed lines in the Source view`.

### Task 3: Markers in the Rendered view

**Files:**
- Modify: `src/main/resources/web/app/components/render.js`
- Modify: `src/main/resources/web/app/components/FileView.jsx`
- Modify: `src/main/resources/web/app/style.css`

**Interfaces:**
- Consumes: `tokenLines`, `changedBlocks` (Task 1); `changes` from Task 2.
- Produces: `renderDocument(kind, text, ref, path, hljs, changes = null)`; with `changes === null` it behaves exactly
  as today.

- [ ] **Step 1: Tag blocks with their source line** (only when `changes` is given), as `data-line` attributes that
  survive `DOMPurify.sanitize`:
  - Markdown: `tokens = marked.lexer(text)`, `tokenLines(tokens)`, then render each non-`space` top-level token with
    `marked.parser(Object.assign([token], { links: tokens.links }))`, sanitize, and set `data-line` on its top-level
    elements; inside a `list`, the n-th `li` child gets `items[n].line`; inside a `table`, the n-th `tr` gets
    `rowLines[n]`.
  - AsciiDoc: `asciidoctor.load(text, { safe: 'secure', sourcemap: true, attributes: { showtitle: true } })`, add
    role `quiff-line-<n>` to every block from `doc.findBy()` that has `getLineNumber()`, `doc.convert()`, sanitize,
    then turn each `quiff-line-<n>` class into `data-line="<n>"` and drop the class.

- [ ] **Step 2: Apply the marks.** Collect `[data-line]` elements in document order, call
  `changedBlocks(starts, lines.length, changes, lines)`, add class `change-added` where `added[i]`, insert
  `<div class="change-deleted" title="…">` before block `i` for each `deletedBefore` entry and at the end of the body
  for `deletedAtEnd`. CSS: `.change-added` gets a 4px `var(--add)` bar in the left padding (`position: relative` +
  `::before` at `left: -16px`); `.change-deleted` is a 4px-tall `var(--del)` bar across the same left gutter, with a
  slightly larger hover area.

- [ ] **Step 3: Pass `changes`** from `FileView` into `renderDocument` in the rendered branch.

- [ ] **Step 4: Check in the browser** with the scratch repo: `doc.md` containing a heading, two paragraphs, a list,
  a table, a fenced code block and a reference link `[site][ref]` with `[ref]: https://example.com`; change one
  list item, one table row and a line inside the code block, add a blank line between the paragraphs, delete a
  paragraph. Do the same with a `doc.adoc` (section, paragraph, list, listing block).
  Expected: green bar only on the edited list item, table row and code block; nothing on the paragraphs next to the
  blank line; a red mark where the paragraph was deleted, tooltip shows its text; the reference link still points to
  example.com; rendering of an unchanged file looks exactly as before.

- [ ] **Step 5: Commit** `render.js`, `FileView.jsx`, `style.css`: `Mark changed blocks in the Rendered view`.

### Task 4: Markers in the Edit view

**Files:**
- Modify: `src/main/resources/web/app/components/DocEditor.jsx`
- Modify: `src/main/resources/web/app/components/DiffView.jsx` (pass `base={base}` to `DocEditor`)
- Modify: `src/main/resources/web/app/style.css`
- Modify: `README.md` (the "View a whole file" bullet: changed lines are marked in Source, Rendered and Edit)

**Interfaces:**
- Consumes: `changesFromTexts` (Task 1), `renderDocument(..., changes)` (Task 3), `rawUrl` (render.js).
- Produces: `DocEditor({ file, base, hljs, onSaved })`.

- [ ] **Step 1: Load the base text** once per path: unless `file.isNew`, fetch `rawUrl(base, file.oldName)` as text
  (a failed fetch means no markers, not an error). `file.isNew` shows the `New file` note above the editor.

- [ ] **Step 2: Recompute changes** in the existing 200 ms preview timer: `changesFromTexts(baseText, text)`, stored
  in state, and pass them to `renderDocument` so the preview gets block marks too.

- [ ] **Step 3: Draw the gutter as a backdrop.** Wrap the textarea in `div.doc-editor-field` (`position:
  relative`). Behind it, `div.doc-editor-backdrop` (`aria-hidden`) holds one `div` per line with the line's text
  (`white-space: pre-wrap`, same font, line height, padding and `tab-size` as the textarea, text colour
  transparent), `data-n` for the number and class `added` on changed lines; a pure deletion adds class
  `deleted-before` to the line at `start` (or `deleted-after` on the last line) with `title` = removed text. The
  textarea gets `padding-left: 56px` and a transparent background; each backdrop line shows its number with
  `::before { content: attr(data-n) }` in that left padding, and its bar with `::after`. Keep the backdrop's width
  equal to the textarea's `clientWidth` (ResizeObserver) and its `transform: translateY(-scrollTop)` in sync on the
  textarea's `scroll` event. The deleted marks need the tooltip, so give the gutter column `pointer-events: auto`
  only over the marks (the textarea stays clickable everywhere else).

- [ ] **Step 4: Check in the browser** with the scratch repo in Edit on `doc.md`.
  Expected: on open, the same lines as in Source are marked; typing a new line marks it within ~200 ms; undoing the
  edit back to the base text clears its mark; deleting a line shows a red mark with the deleted text as tooltip; the
  preview shows the block marks; a CRLF file (`printf 'a\r\nb\r\n' > crlf.md`, committed, then one line edited) marks
  only the edited line; a renamed doc (`git mv doc.md moved.md`, then edit) marks only the edited lines.

- [ ] **Step 5: Check alignment.** Add a paragraph of a single 600-character line near the top and 80 more lines;
  scroll to the bottom and resize the window.
  Expected: numbers and bars stay level with their lines, including the wrapped one, while scrolling and after the
  resize.

- [ ] **Step 6: Run everything**

Run: `make test-js && make test`
Expected: both pass.

- [ ] **Step 7: Commit** `DocEditor.jsx`, `DiffView.jsx`, `style.css`, `README.md`: `Mark changed lines while
  editing, live against the base`.
