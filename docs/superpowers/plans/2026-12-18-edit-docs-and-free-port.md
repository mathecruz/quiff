# Edit documentation in the browser, and pick a free port: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `bin/quiff` starts on the first free port, and Markdown/AsciiDoc files can be edited next to a live preview
and saved to disk from a Working tree compare.

**Architecture:** The port probe lives in `bin/quiff`. Saving is a new `PUT /api/file` on `CompareResource`, guarded
by `OriginFilter`, that writes atomically only after checking the file's SHA-256 against the one the page loaded. The
page gets an "Edit" mode in `DiffView`'s toggle, rendered by a new `DocEditor` component that reuses
`renderDocument` from `render.js` for the preview.

**Tech Stack:** Quarkus REST (Java 17), JUnit 5 + RestAssured, Preact, bash.

**Spec:** `docs/superpowers/specs/2026-12-18-edit-docs-and-free-port-design.md`

## Global Constraints

- Editable extensions: `.md`, `.markdown`, `.adoc`, `.asciidoc`, `.asc` (case-insensitive). Nothing else.
- Editing only when compare is `WORKTREE`, never for deleted files; only existing regular files inside the repo.
- Port: start at `${QUIFF_PORT:-8790}`, next port while `lsof -iTCP:<port> -sTCP:LISTEN` finds a listener, up to 50
  tries, then exit with an error.
- Expected-hash header name: `X-Quiff-Expected-SHA256` (lowercase hex SHA-256 of the file bytes as loaded).
- Save responses: 204 saved; 400 bad path/type/missing header; 404 no such file; 409 file changed on disk; 403
  foreign or missing Origin.
- The working tree has uncommitted user changes in `Repo.java`, `CompareResourceTest.java` and
  `TempRepoResource.java`: do not edit those files, and commit only by explicit path.
- Commits go straight to `main`, with no Co-Authored-By or AI attribution.

## Review Focus

- A file starting with a UTF-8 BOM must keep it after a save (the page decodes with `ignoreBOM: true`) → Task 3 check.
- A file edited in the IDE while open in quiff must not be overwritten → Task 2 `refuses_when_file_changed_on_disk`.
- Deleting all the text and saving writes an empty file rather than failing → Task 2 `saves_empty_text`.
- A `..` path or a symlink pointing out of the repository is refused → Task 2 `refuses_paths_outside_and_symlinks`.
- Saving after another tab saved the same file gives the 409 message, not a silent overwrite → covered by the same
  hash check; Task 3 checks the message appears.

---

### Task 1: Free port in `bin/quiff`

**Files:**
- Modify: `bin/quiff`
- Modify: `README.md` (section "Change the port")

**Interfaces:**
- Produces: nothing other tasks use.

- [ ] **Step 1: Probe for a free port** before `URL=` is built: loop from `PORT` while `lsof` reports a listener,
  incrementing, at most 50 tries; on exhaustion print `No free port from <start> to <end>` to stderr and exit 1.
  Build `URL` from the chosen port, so the browser opener and `-Dquarkus.http.port` use it.

- [ ] **Step 2: Verify with a busy port**

Run: `python3 -m http.server 8899 >/dev/null 2>&1 & sleep 1; git init -q /tmp/qp-test; cd /tmp/qp-test && (QUIFF_PORT=8899 ~/workspace/quiff/bin/quiff > /tmp/qp.log 2>&1 &); sleep 6; head -1 /tmp/qp.log; curl -sf localhost:8900/api/refs >/dev/null && echo up; pkill -f "quarkus.http.port=8900"; kill %1`
Expected: `Quifferentiating ... at http://localhost:8900/ ...` and `up` (the script also opens a browser tab).

- [ ] **Step 3: README**: under "Change the port", one sentence: if the port is in use quiff takes the next free
  one; "Viewed" marks and Claude threads are kept per port, so another port starts without them.

- [ ] **Step 4: Commit**

```bash
git commit -m "Start on the next free port when 8790 is taken" -- bin/quiff README.md
```

### Task 2: `PUT /api/file` with origin check

**Files:**
- Modify: `src/main/java/dev/matheuscruz/quiff/CompareResource.java`
- Modify: `src/main/java/dev/matheuscruz/quiff/OriginFilter.java`
- Create: `src/test/java/dev/matheuscruz/quiff/SaveFileTest.java`
- Create: `src/test/java/dev/matheuscruz/quiff/DocsRepoResource.java`

**Interfaces:**
- Produces: `PUT /api/file?path=<repo path>`, body = new file content (`text/plain; charset=utf-8`, raw bytes
  written as sent), header `X-Quiff-Expected-SHA256`. Status codes per Global Constraints.

- [ ] **Step 1: Test repo** `DocsRepoResource implements QuarkusTestResourceLifecycleManager`: a fresh temp git repo
  with one commit containing `docs/guide.md` = `"# Guide\n\nHello\n"`, `crlf.adoc` = `"= T\r\n\r\nLine\r\n"`,
  `Hello.java` = `"class Hello {}\n"`, `link.md` = symlink to a file outside the repo, and an empty-able
  `empty.md` = `"x\n"`. Returns `Map.of("quiff.repo", repo.toString())` and exposes `static Path repo`.

- [ ] **Step 2: Failing tests** in `SaveFileTest` (`@QuarkusTest @WithTestResource(DocsRepoResource.class)`), every
  request sending `Origin: http://localhost:<RestAssured.port>` unless stated, helper `sha(String)` = hex SHA-256 of
  UTF-8 bytes:

```java
@Test void saves_markdown_and_keeps_bytes_exact()        // PUT docs/guide.md "# Guide\n\nBye\n" with sha of old → 204; file bytes equal body
@Test void keeps_crlf_as_sent()                          // PUT crlf.adoc "= T\r\n\r\nEdited\r\n" → 204; bytes equal body
@Test void saves_empty_text()                            // PUT empty.md "" with sha("x\n") → 204; file size 0
@Test void refuses_when_file_changed_on_disk()           // expected sha of "stale" → 409; file unchanged
@Test void refuses_other_types()                         // Hello.java → 400; unchanged
@Test void refuses_paths_outside_and_symlinks()          // "../x.md" → 400; link.md → 400; target unchanged
@Test void refuses_missing_file_and_missing_header()     // nope.md → 404; guide.md without header → 400
@Test void refuses_foreign_or_missing_origin()           // Origin https://evil.example → 403; no Origin → 403; file unchanged
```

- [ ] **Step 3: Run to see them fail**

Run: `mvn -q test -Dtest=SaveFileTest`
Expected: FAIL (405 Method Not Allowed / assertion errors).

- [ ] **Step 4: Implement** `@PUT @Path("/file") @Consumes(MediaType.TEXT_PLAIN) public Response save(@QueryParam("path") String path, @HeaderParam("X-Quiff-Expected-SHA256") String expected, byte[] body)` in
  `CompareResource`. Order: missing header → 400; extension not in the list → 400; `repo.repoPath(path)`; not a
  regular file → 404; `toRealPath()` outside `git.repo().toRealPath()` or `Files.isSymbolicLink` → 400; SHA-256 of
  current bytes ≠ `expected` (case-insensitive) → 409 with text `File changed on disk`; write body to
  `Files.createTempFile(file.getParent(), ".quiff-", ".tmp")` then `Files.move(tmp, file, REPLACE_EXISTING,
  ATOMIC_MOVE)`; 204. Reuse `readWorktreeFile` where it fits.

- [ ] **Step 5: Origin rule** in `OriginFilter`: for method `PUT` on `/api/file`, refuse with 403 when Origin is
  missing or not `http://localhost:<port>` / `http://127.0.0.1:<port>`. Update the class comment.

- [ ] **Step 6: Run all tests**

Run: `mvn -q verify`
Expected: BUILD SUCCESS, all tests pass (existing 43 + 8 new).

- [ ] **Step 7: Commit**

```bash
git commit -m "Save documentation files from the page with PUT /api/file" -- src/main/java/dev/matheuscruz/quiff/CompareResource.java src/main/java/dev/matheuscruz/quiff/OriginFilter.java src/test/java/dev/matheuscruz/quiff/SaveFileTest.java src/test/java/dev/matheuscruz/quiff/DocsRepoResource.java
```

### Task 3: Edit view on the page

**Files:**
- Create: `src/main/resources/web/app/components/DocEditor.jsx`
- Modify: `src/main/resources/web/app/components/render.js`
- Modify: `src/main/resources/web/app/components/DiffView.jsx`
- Modify: `src/main/resources/web/app/components/App.jsx`
- Modify: `src/main/resources/web/app/style.css`
- Modify: `README.md` (feature list line)

**Interfaces:**
- Consumes: `PUT /api/file` (Task 2); `renderDocument(kind, text, ref, path, hljs)`, `renderKind(file)`,
  `rawUrl(ref, path)` from `render.js`.
- Produces: `isEditable(file, head) -> boolean` in `render.js`;
  `DocEditor({ file, hljs, onSaved, onDirty })` in `DocEditor.jsx`; `DiffView` prop `onSaved()`.

- [ ] **Step 1: `isEditable(file, head)`** in `render.js`: `head === WORKTREE && !file.isDeleted &&` kind is
  `markdown` or `asciidoc` (`.html` is not editable).

- [ ] **Step 2: `DocEditor`**:
  - Load: `fetch(rawUrl('WORKTREE', path))` → `arrayBuffer`; `sha` = hex of `crypto.subtle.digest('SHA-256', bytes)`;
    text = `new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes)`; remember `crlf = text.includes('\r\n')` and
    show the text with `\r\n` → `\n`.
  - Layout: `.doc-editor` grid, `<textarea class="doc-editor-text" spellcheck>` left, `.markdown-body` preview right
    re-rendered with `renderDocument(kind, text, 'WORKTREE', path, hljs)` 200 ms after the last keystroke.
  - Bar: "Unsaved changes" when text ≠ loaded; **Discard** (restore loaded text); **Save ⌘S** (disabled when clean).
    ⌘S/Ctrl+S inside the textarea saves and calls `preventDefault`.
  - Save: body = text with `\n` → `\r\n` when `crlf`; `PUT` with the header; on 204 the saved text and its new sha
    become the baseline, then `onSaved()`; on 409 show `This file changed on disk.` with **Reload** (drops the edit)
    and keep the text; other errors shown inline.
  - `onDirty(boolean)` on every clean/dirty change; while dirty, a `beforeunload` listener asks before leaving.

- [ ] **Step 3: `DiffView`**: toggle gets `['edit', 'Edit']` when `isEditable(file, head)`; mode `edit` renders
  `DocEditor` in the file-view slot instead of `FileView`. Leaving `edit` while dirty asks
  `confirm('Discard unsaved changes?')`. The draw effect resets `mode` to `diff` only when `fileName(file)` changed
  (so the reload after a save keeps the Edit view open).

- [ ] **Step 4: `App`** passes `onSaved={() => setReloads(n => n + 1)}` to each `DiffView`.

- [ ] **Step 5: CSS**: `.doc-editor` two equal columns at `min-height: 60vh`, textarea monospace 13px/20px, no
  resize; on narrow screens (< 900px) one column. Save bar like the existing toolbar buttons.

- [ ] **Step 6: README**: extend the "View a whole file" line with "and edit Markdown/AsciiDoc next to a live
  preview (Working tree only)".

- [ ] **Step 7: Build and check in Chrome** against a temp repo with `docs/guide.adoc` (with BOM), `notes.md`
  (CRLF), `index.html`, `Hello.java`, compared as Working tree:
  - Edit button only on the `.adoc` and `.md`; not with `head=<branch>`.
  - Typing updates the preview; ⌘S saves; diff shows the change; Edit view stays open.
  - After saving, `guide.adoc` still starts with `EF BB BF` and `notes.md` still has CRLF (`xxd | head -1`,
    `file notes.md`).
  - Changing the file on disk, then saving → "This file changed on disk." and disk content untouched.

Run: `mvn -q package -DskipTests` then the Playwright script in `/tmp/quiff-pw` (channel `chrome`).
Expected: all checks above pass, no page errors.

- [ ] **Step 8: Commit**

```bash
git commit -m "Edit Markdown and AsciiDoc next to a live preview" -- src/main/resources/web/app/components/DocEditor.jsx src/main/resources/web/app/components/render.js src/main/resources/web/app/components/DiffView.jsx src/main/resources/web/app/components/App.jsx src/main/resources/web/app/style.css README.md
```

### Task 4: Install

- [ ] **Step 1:** `mvn -q verify` in `~/workspace/quiff` (on `main`), confirm the bundle contains `doc-editor`, and
  tell the user to restart their running quiff.
