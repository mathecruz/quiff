# Change markers in the file views

## Intent

When reviewing documentation in the Rendered or Edit view, you cannot see what changed against the base; only the
diff shows it. Reviewing doc changes (often made by Claude) means going back and forth between the diff and the
rendered file. The file views should mark what changed, like an editor's gutter.

## Goals

- **Rendered** (Markdown, AsciiDoc): a green bar in the left margin of each block (paragraph, heading, list item, table
  row, code block) that contains an added or changed line. Where lines were deleted, a thin red mark between blocks;
  hovering it shows the removed text.
- **Edit**: a line-number column beside the textarea, with a green bar on added/changed lines and a red mark where lines
  were deleted, like VS Code's gutter. Compared against the base and updated as you type. Saving refreshes the diff as
  it does today.
- **Source**: the same bars in the existing line-number gutter.
- New file: no markers (everything would be green); show a short "New file" note instead.

## Non-goals

- Word-level highlighting inside a block.
- Markers in the HTML Preview (iframe).
- Rendering removed content inline in the page (it only appears on hover).

## Constraints

- Rendered/Source use the diff already loaded on the page (`file.blocks`, line numbers on the new side); no new server
  call.
- In Rendered a source line is not a page line: markers are per block, mapped through the line ranges each block came
  from (marked tokens' `raw` text for Markdown; Asciidoctor `sourcemap` line numbers for AsciiDoc).
- Edit diffs the textarea text against the base version in the browser with the `diff` package (already in
  node_modules via diff2html; add it as a direct dependency). The base text comes from `/api/raw` at the base ref
  (three-dot: the merge base, matching what the diff compares against).
- "Hide whitespace" does not need to affect the markers.

## Approaches

1. **Per-block markers from line ranges + live client diff in Edit** (picked). Reuses the loaded diff where it stays
   valid and diffs locally where it would go stale.
2. Use the loaded diff in Edit too. Rejected: markers go wrong at the first keystroke.
3. Rich diff with removed content rendered inline (GitHub "rich diff"). Rejected for now: much larger, and the user
   asked to see which lines changed, not a second diff view.

## Left to the builder

- Exact colors (reuse the diff's add/delete tokens), mark sizes, hover styling.
- How to sync the Edit gutter with the textarea scroll and wrapped lines (a mirrored backdrop or turning wrapping off).
- Which ref the Edit view diffs against when the base is a branch: must match the compare's merge base.
