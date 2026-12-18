# Edit documentation in the browser, and pick a free port

## Why

While reviewing a change in quiff, fixing a typo, a broken link or an unclear paragraph in the docs means leaving
for the IDE. quiff already renders Markdown and AsciiDoc, so editing next to a live preview keeps the fix in the
review. Separately, `bin/quiff` fails when port 8790 is taken (another repository already open in quiff), and it
should just use the next free port.

## Goals

- Edit `.md`/`.markdown` and `.adoc`/`.asciidoc`/`.asc` files from the compare page and save them to disk.
- `bin/quiff` starts on the first free port from 8790 (or from `QUIFF_PORT`) and opens the browser there.

## Non-goals

- Editing code, HTML or CSS, or any file outside a Working tree compare (branches and commits are read-only).
- Creating, renaming or deleting files.
- A full code editor (search and replace, auto-indent, syntax colors). The browser's own ⌘F is enough for now.

## Anti-goals

- Another web page being able to write files through quiff.
- Silently overwriting changes made in the IDE after the file was opened in quiff.
- Changing line endings or the final newline of a file the user only touched in one place.

## Approaches

Editor:

1. **Plain textarea with the live rendered preview beside it (picked).** Light, no new dependency; the preview
   gives the feedback syntax colors would. CodeMirror has no AsciiDoc mode anyway.
2. CodeMirror 6 with the Markdown mode. Colors and search, but a few hundred KB more on a bundle Asciidoctor already
   grew by ~1.7 MB, and only Markdown would benefit.

Free port:

1. **`bin/quiff` probes ports before starting Java (picked).** A few lines of bash with `lsof`; the browser opener
   already lives there, so it knows the port.
2. Let Quarkus pick (`quarkus.http.port=0`) and report the port back. Needs the script to parse logs or the app to
   write the port somewhere; more moving parts.

## Design

### Free port

`bin/quiff` starts from `${QUIFF_PORT:-8790}` and moves to the next port while one is listening on it (checked with
`lsof -iTCP:<port> -sTCP:LISTEN`), up to 50 tries, then fails with a clear message. It prints and opens the URL of
the port it chose. README documents it. Known effect: "Viewed" marks and Claude threads live in the browser's
localStorage, which is per origin, so a session on another port starts without them.

### Editing

- **Where:** a fourth button, **Edit**, in a file's view toggle (Diff / Source / Rendered / Edit). Shown only for
  Markdown and AsciiDoc files, only when compare is Working tree, and not for deleted files.
- **Screen:** two columns, the file's text in a monospace textarea on the left and the rendered result on the right,
  re-rendered as you type (debounced). Below: "Unsaved changes" when the text differs from what was loaded,
  **Discard** and **Save ⌘S**.
- **Saving:** ⌘S (Ctrl+S elsewhere) or the button writes the file, then the compare reloads so the diff shows the
  edit. Leaving the Edit view, or the page, with unsaved changes asks for confirmation.
- **Exact text:** the editor loads the file's exact text (`/api/raw`, not the line array of `/api/file`) and saves
  exactly what is in the textarea, so line endings and the final newline stay as they were. If the file uses CRLF,
  the text is converted to LF for the textarea and back to CRLF on save.
- **Overwrite protection:** the save request carries the SHA-256 of the text that was loaded. The server refuses
  with 409 if the file on disk no longer matches it; the page says the file changed on disk and offers to reload
  (losing the edit) or keep editing.
- **Server:** `PUT /api/file?path=...` with the new text as the body and the expected hash in a header. It only
  writes Markdown or AsciiDoc files that already exist as regular files inside the repository: paths go through
  `Repo.repoPath`, and symlinks or paths whose real location is outside the repository are refused. The write goes
  to a temporary file in the same folder and is moved over the original.
- **Origin check:** `OriginFilter` also refuses requests to `PUT /api/file` from other origins, and, unlike
  `/api/ask`, also refuses requests with no Origin header, so only quiff's own page can save.
- **Claude threads** already follow their lines' text through edits, so they survive saving.

## Left to the builder

Debounce interval, exact layout and styles, wording of messages, how the compare reload is triggered from the file
view, and the tests' shape (server tests for the PUT rules: wrong type, outside path, symlink, hash mismatch,
CRLF/final newline preserved, foreign Origin).
