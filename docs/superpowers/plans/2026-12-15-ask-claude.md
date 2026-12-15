# Ask Claude While Reviewing — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let the reviewer ask Claude about selected diff lines (inline threads) or the whole comparison (side panel), answered by a read-only Claude Code run in the repository.

**Architecture:** A new `POST /api/ask` endpoint starts `claude -p` (no shell, prompt on stdin) in the repo, isolated from the user's Claude Code config, and streams its `stream-json` output to the browser as NDJSON events. Claude's only tools are `Read`/`Grep`/`Glob` (confined to the repo by `--restricted`) and four git tools that quiff itself serves over MCP at `/mcp`, implemented on top of the existing `Git` class. The Preact frontend keeps threads in `localStorage`, renders line threads as rows portaled into diff2html's table, and whole-change threads in a side panel.

**Tech Stack:** Quarkus 3.40 (`quarkus-rest-jackson`, Mutiny `Multi`), `io.quarkiverse.mcp:quarkus-mcp-server-http` 2.1.1, Preact 11 via `quarkus-web-bundler`, diff2html, marked + DOMPurify, JUnit 5 + RestAssured.

**Spec:** `docs/superpowers/specs/2026-12-15-ask-claude-design.md`

## Global Constraints

- Claude never edits, runs arbitrary commands, or reaches the network. Every run passes: `-p --output-format stream-json --verbose --include-partial-messages --restricted --strict-mcp-config --tools Read,Grep,Glob --mcp-config <quiff MCP json> --allowedTools Read,Grep,Glob,mcp__quiff__git_log,mcp__quiff__git_show,mcp__quiff__git_blame,mcp__quiff__git_diff`.
- No API key; no `--bare`; no `--model` override; no `--no-session-persistence` (follow-ups use `--resume <sessionId>`).
- External processes start via `ProcessBuilder` with an argument list, never a shell. The question goes on **stdin**, never as an argument (a question starting with `-` would be parsed as a flag).
- Refs from the browser/Claude must match the existing `SAFE_REF` and resolve to a commit; paths must stay inside the repo (existing `repoPath` rules). Git commands always include `--no-ext-diff --no-textconv` where they apply and `--end-of-options` before refs.
- `/api/ask` accepts only `POST` with `Content-Type: application/json`. Requests to `/api/ask*` and `/mcp*` carrying an `Origin` header other than quiff's own (`http://localhost:<port>` or `http://127.0.0.1:<port>`) get 403.
- If `claude` is missing or fails, the UI says so and the rest of quiff works.
- Threads persist in `localStorage` key `quiff:threads:<repository>:<base>...<head>` (not split by "Hide whitespace").
- Light and dark color schemes both work; look matches the existing GitHub-like page.
- Commit messages: no `Co-Authored-By` or AI attribution lines.

## Review Focus

1. **Claude CLI not installed / not logged in:** status endpoint reports unavailable; the "Ask Claude" controls are disabled with the message; no 500s on page load. → test in Task 3 (`status_reports_unavailable_when_command_missing`).
2. **User closes the thread / clicks Stop / reloads mid-answer:** the `claude` process is killed, the concurrency slot is released. → test in Task 3 (`cancelling_the_stream_kills_the_process`).
3. **Hostile tool arguments from Claude** (`--output=/tmp/x` as a ref, `../../etc/passwd` as a path, `-c` options): rejected with an error string returned to Claude, nothing written. → tests in Task 2.
4. **Huge outputs** (`git_show` of a giant commit, a 50k-line selection): tool output truncated with a marker; ask request with over-limit `lines`/`question` rejected with 400. → tests in Task 2 and Task 3.
5. **Lines moved in the working tree between reloads:** thread re-attaches by text; only shows under "Outdated" when the text is gone. → manual check in Task 5.

---

## File Structure

Backend (`src/main/java/dev/matheuscruz/quiff/`):
- `Repo.java` (create) — shared, validated git queries extracted from `CompareResource`: `resolve`, `repoPath`, `diff`, `untrackedFiles`. Used by `CompareResource` and `GitTools`.
- `GitTools.java` (create) — the four MCP tools.
- `ClaudeEvents.java` (create) — pure: one `stream-json` line → zero or more `AskEvent`s.
- `AskPrompt.java` (create) — pure: builds the system prompt and the stdin message from an `AskRequest`.
- `ClaudeRunner.java` (create) — builds the command line, starts/kills the process, exposes `Multi<AskEvent>`, availability check, concurrency cap.
- `AskResource.java` (create) — `POST /api/ask`, `GET /api/ask/status`, request records, validation.
- `OriginFilter.java` (create) — Vert.x route filter for the Origin rule.
- `CompareResource.java` (modify) — delegate to `Repo`.

Frontend (`src/main/resources/web/app/components/`):
- `ask.js` (create) — `askClaude`, `claudeStatus`.
- `threads.js` (create) — thread model, storage, re-anchoring.
- `Thread.jsx` (create) — one thread: messages, streaming, tools, follow-up, Stop/Resolve/Delete.
- `AskPanel.jsx` (create) — side panel with whole-change and outdated threads.
- `lineSelection.js` (create) — click/shift-click selection on diff2html line numbers.
- `DiffView.jsx`, `App.jsx`, `style.css` (modify).

Tests (`src/test/java/dev/matheuscruz/quiff/`): `GitToolsTest.java`, `ClaudeEventsTest.java`, `AskPromptTest.java`, `AskResourceTest.java` (create); `TempRepoResource.java` (modify: fake `claude` script).

---

### Task 1: Pure helpers — `ClaudeEvents` and `AskPrompt`

**Files:**
- Create: `src/main/java/dev/matheuscruz/quiff/ClaudeEvents.java`, `src/main/java/dev/matheuscruz/quiff/AskPrompt.java`, `src/main/java/dev/matheuscruz/quiff/AskResource.java` (records only for now)
- Test: `src/test/java/dev/matheuscruz/quiff/ClaudeEventsTest.java`, `src/test/java/dev/matheuscruz/quiff/AskPromptTest.java`

**Interfaces:**
- Produces (in `AskResource.java`, `@RegisterForReflection`):
  - `record AskContext(String base, String head, String mergeBase, String path, String side, Integer startLine, Integer endLine, List<String> lines)` — `side` is `"old"` or `"new"`; `path`..`lines` are null for whole-change threads; `lines` are diff lines with their `+`/`-`/` ` prefix.
  - `record AskRequest(String question, String sessionId, AskContext context)`
  - `record AskEvent(String type, String text, String sessionId, String tool, String target, Double costUsd)` with static factories `text(String)`, `session(String)`, `tool(String name, String target)`, `done(Double costUsd)`, `error(String message)` (error message goes in `text`). `type` ∈ `text|session|tool|done|error`.
- Produces: `ClaudeEvents.parse(String jsonLine) -> List<AskEvent>` (static; uses a static Jackson `ObjectMapper`).
- Produces: `AskPrompt.systemPrompt(AskContext ctx) -> String`, `AskPrompt.message(String question, AskContext ctx, boolean followUp) -> String`.

- [ ] **Step 1: Capture a real `stream-json` sample to pin the event shapes**

Run (spends a trivial amount of the user's Claude usage):
`cd /tmp && echo "Say hi, then read /etc/hostname" | claude -p --output-format stream-json --verbose --include-partial-messages --restricted --tools Read 2>&1 | head -40`
Expected shapes (confirm; adjust the parser and tests if the CLI differs):
- `{"type":"system","subtype":"init","session_id":"…",…}`
- `{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"…"}},…}`
- `{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Read","input":{"file_path":"…"}}]},…}`
- `{"type":"result","subtype":"success","is_error":false,"result":"…","session_id":"…","total_cost_usd":0.01}`
Save 4–6 representative lines (trimmed) as test fixtures in `ClaudeEventsTest`.

- [ ] **Step 2: Write failing tests**

`ClaudeEventsTest`:
- `init_line_yields_session_event` → `[session("abc")]`
- `text_delta_yields_text_event` → `[text("Hel")]`
- `assistant_tool_use_yields_tool_event_with_target` → for `Read {file_path:"src/A.java"}` → `tool("Read","src/A.java")`; for `Grep {pattern:"foo",path:"src"}` → `tool("Grep","foo")`; for `mcp__quiff__git_log {path:"a.txt"}` → `tool("git_log","a.txt")` (strip the `mcp__quiff__` prefix; target = first present of `file_path`, `pattern`, `path`, `commit`, `ref`, else `""`).
- `assistant_text_blocks_are_ignored` (text already arrived via deltas) → `[]`
- `success_result_yields_done_with_cost` → `[done(0.01)]`
- `error_result_yields_error` (`is_error:true`, `result:"boom"`) → `[error("boom")]`
- `unknown_or_invalid_lines_are_ignored` (`{"type":"user"…}`, `not json`) → `[]`

`AskPromptTest`:
- `system_prompt_names_refs_and_rules` — contains `"main"`, `"WORKTREE"`, the merge-base sha, `"git_diff"`, `"Do not modify"`, `"path:line"`.
- `line_message_includes_path_range_and_lines` — for path `app.txt`, side `new`, lines 2–3, lines `["+two staged"," three"]`: contains `"app.txt"`, `"lines 2-3"`, `"+two staged"`, and the question last.
- `whole_change_message_is_just_the_question_with_a_heading`
- `follow_up_message_is_only_the_question` — `message(q, ctx, true).equals(q)`.

- [ ] **Step 3: Run tests to verify they fail**

Run: `mvn -q test -Dtest='ClaudeEventsTest,AskPromptTest'`
Expected: compilation failure (classes missing).

- [ ] **Step 4: Implement the records, `ClaudeEvents.parse`, and `AskPrompt`**

`ClaudeEvents` and `AskPrompt` have no CDI or Quarkus dependencies (plain JUnit tests, no `@QuarkusTest`). System prompt content: Claude is helping review a comparison in quiff; base/head (head `WORKTREE` = working tree incl. staged, unstaged, untracked); merge base sha; use `git_diff` (pass base/head) for the change and `git_log`/`git_show`/`git_blame` for history; Read/Grep/Glob for files; do not modify anything; answer concisely in GitHub Markdown with `path:line` references. Line message format:

```
Question about `app.txt`, lines 2-3 (new side) of the diff:

```diff
+two staged
 three
```

<question>
```

- [ ] **Step 5: Run tests to verify they pass**

Run: `mvn -q test -Dtest='ClaudeEventsTest,AskPromptTest'`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/main/java/dev/matheuscruz/quiff/{ClaudeEvents,AskPrompt,AskResource}.java src/test/java/dev/matheuscruz/quiff/{ClaudeEventsTest,AskPromptTest}.java
git commit -m "Parse Claude Code stream-json and build review prompts"
```

---

### Task 2: Git tools for Claude over MCP

**Files:**
- Modify: `pom.xml` (add `io.quarkiverse.mcp:quarkus-mcp-server-http:2.1.1`), `src/main/java/dev/matheuscruz/quiff/CompareResource.java`, `src/main/resources/application.properties`
- Create: `src/main/java/dev/matheuscruz/quiff/Repo.java`, `src/main/java/dev/matheuscruz/quiff/GitTools.java`
- Test: `src/test/java/dev/matheuscruz/quiff/GitToolsTest.java` (`@QuarkusTest @WithTestResource(TempRepoResource.class)`, inject `GitTools`)

**Interfaces:**
- Produces `@ApplicationScoped Repo`: `String resolve(String ref)` (throws `BadRequestException`), `java.nio.file.Path repoPath(String path)` (throws `BadRequestException`), `String relative(java.nio.file.Path file)`, `String diff(String base, String head, boolean ignoreWhitespace)` returning `record Diff(String mergeBase, String headCommit, String text)`, `List<String> untrackedFiles()`. Move the bodies from `CompareResource` unchanged; `CompareResource` calls `Repo`.
- Produces `GitTools` (`@Tool` methods, `@ToolArg` params, all return `String`; any `BadRequestException`/`Git.GitException` is caught and returned as `"Error: <message>"`; output over 100,000 chars is cut and ends with `"\n[output truncated]"`):
  - `git_log(String path /*optional*/, String ref /*optional, default HEAD*/, Integer maxCount /*default 20, max 100*/)` — `log --no-color --no-ext-diff --format=%h %ad %an%n  %s --date=short -n <N> --end-of-options <ref> -- [path]`
  - `git_show(String commit)` — `show --no-color --no-ext-diff --no-textconv --stat --patch --end-of-options <sha>`
  - `git_blame(String path, Integer startLine, Integer endLine, String ref /*optional; WORKTREE or blank = working tree*/)` — `blame --no-color [-L s,e] [--end-of-options <sha>] -- <path>`
  - `git_diff(String base, String head, String path /*optional*/)` — `Repo.diff(base, head, false).text()`, filtered to `path` when given (for `WORKTREE` with an untracked `path`, the `--no-index` diff of that file).
- MCP endpoint path: `/mcp` (set `quarkus.mcp.server.http.root-path=/mcp` if it isn't the default; server name `quiff`).

- [ ] **Step 1: Write failing tests**

Against `TempRepoResource` (main: `app.txt`, `logo.png`; feature: `feature.txt`; worktree: staged `app.txt`, unstaged `feature.txt`, untracked `new.txt`):
- `log_lists_commits_for_a_path` — `git_log("feature.txt", "feature", null)` contains `"add feature"`, not `"initial"`.
- `show_prints_a_commit_patch` — `git_show("feature")` contains `"+feature"`.
- `blame_works_on_the_working_tree_and_a_ref` — `git_blame("app.txt", 2, 2, "WORKTREE")` contains `"two staged"`; with ref `"main"` contains `"two"` and not `"staged"`.
- `diff_covers_the_compared_range` — `git_diff("main","WORKTREE",null)` contains `"+two staged"` and `"new.txt"`; `git_diff("main","WORKTREE","new.txt")` contains `"+untracked"` and not `"app.txt"`.
- `hostile_arguments_return_errors_and_write_nothing` — `git_log(null, "--output=/tmp/quiff-pwn", null)`, `git_show("-c")`, `git_blame("../../etc/passwd", null, null, null)`, `git_diff("main", "HEAD~1;rm", null)` each start with `"Error:"`; `/tmp/quiff-pwn` does not exist.
- `max_count_is_capped` — `git_log(null, "feature", 10_000)` succeeds (capped to 100, no error).
- `long_output_is_truncated` — call the package-private `GitTools.cap(String)` with 150,000 chars → length ≤ 100,000 + marker, ends with `"[output truncated]"`.
- `mcp_endpoint_lists_the_tools` — in `AskResourceTest` later is fine; here: `POST /mcp` with a JSON-RPC `initialize` then `tools/list` (follow the extension's test docs; if session handling makes this awkward, use `io.quarkiverse.mcp:quarkus-mcp-server-test`'s `McpAssured`) → names include all four tools.

- [ ] **Step 2: Run tests to verify they fail**

Run: `mvn -q test -Dtest=GitToolsTest`
Expected: compilation failure.

- [ ] **Step 3: Add the dependency, extract `Repo`, implement `GitTools`**

- [ ] **Step 4: Run the full suite (refactor must keep `CompareResourceTest` green)**

Run: `mvn -q test`
Expected: all tests PASS.

- [ ] **Step 5: Commit**

```bash
git add pom.xml src/main/resources/application.properties src/main/java/dev/matheuscruz/quiff/{Repo,GitTools,CompareResource}.java src/test/java/dev/matheuscruz/quiff/GitToolsTest.java
git commit -m "Serve read-only git tools to Claude over MCP"
```

---

### Task 3: `POST /api/ask` — run Claude and stream its answer

**Files:**
- Create: `src/main/java/dev/matheuscruz/quiff/ClaudeRunner.java`, `src/main/java/dev/matheuscruz/quiff/OriginFilter.java`
- Modify: `src/main/java/dev/matheuscruz/quiff/AskResource.java`, `src/main/resources/application.properties`, `src/test/java/dev/matheuscruz/quiff/TempRepoResource.java`
- Test: `src/test/java/dev/matheuscruz/quiff/AskResourceTest.java`

**Interfaces:**
- Consumes: `AskRequest`, `AskContext`, `AskEvent`, `ClaudeEvents.parse`, `AskPrompt` (Task 1); `Repo.resolve`, `Repo.repoPath` (Task 2).
- Config: `quiff.claude.command` (default `claude`), `quiff.claude.max-concurrent` (default `3`).
- Produces `ClaudeRunner`:
  - `List<String> command(AskRequest req, String mcpUrl)` — the full argument list from Global Constraints, plus `--append-system-prompt <AskPrompt.systemPrompt>` on a first question, or `--resume <sessionId>` on a follow-up (no system prompt). MCP json: `{"mcpServers":{"quiff":{"type":"http","url":"<mcpUrl>"}}}` with `mcpUrl = http://localhost:<actual port>/mcp`.
  - `Multi<AskEvent> run(AskRequest req)` — acquires a permit (none free → fails with `WebApplicationException(429)` before starting), starts the process in the repo dir, writes `AskPrompt.message(...)` to stdin then closes it, reads stdout lines on a worker thread → `ClaudeEvents.parse` → emit; drains stderr concurrently. On exit: if no `done`/`error` was emitted, emit `error("Claude exited with code N: <stderr tail>")`. On cancellation/termination: `destroyForcibly()` and release the permit (exactly once).
  - `Status status()` → `record Status(boolean available, String message)`; runs `<command> --version` once (5 s timeout) and caches the result.
- Produces `AskResource`:
  - `POST /api/ask`, `@Consumes(APPLICATION_JSON)`, `@Produces("application/x-ndjson")`, `@RestStreamElementType(APPLICATION_JSON)`, returns `Multi<AskEvent>`. Validation (400): question blank or > 10,000 chars; `sessionId` present and not a UUID; context missing; `base`/`head` invalid per `Repo.resolve` (`WORKTREE` allowed for head); `mergeBase` not 40-hex; `path` outside repo; `lines` > 500 entries or > 100,000 chars total; `side` not `old`/`new`.
  - `GET /api/ask/status` → `Status`.
- Produces `OriginFilter` (`@RouteFilter`): on paths starting `/api/ask` or `/mcp`, an `Origin` header not in {`http://localhost:<port>`, `http://127.0.0.1:<port>`} → 403.
- Test fixture: `TempRepoResource` writes an executable `fake-claude` script into its temp dir and adds `quiff.claude.command=<script path>` to its config map. The script: if `$1` is `--version`, prints `fake 1.0` and exits 0; otherwise saves `"$@"` (one per line) to `<tmp>/claude-args` and stdin to `<tmp>/claude-stdin`, then: if stdin contains `FAIL`, prints `oops` to stderr and exits 2; if it contains `SLOW`, prints the init line and sleeps 30 s; else prints canned init, two text deltas (`"Hel"`, `"lo"`), one `Read` tool_use, and a success result with `total_cost_usd: 0.02`. Expose the args/stdin paths as static fields for assertions.

- [ ] **Step 1: Write failing tests (`AskResourceTest`)**

- `ask_streams_events_from_claude` — POST valid whole-change request → 200, body lines parse to types `session, text, text, tool, done`; texts `"Hel"`,`"lo"`; `done.costUsd == 0.02`.
- `first_question_isolates_claude_and_sends_question_on_stdin` — args contain `-p`, `--restricted`, `--strict-mcp-config`, `--tools` followed by `Read,Grep,Glob`, `--allowedTools` value containing `mcp__quiff__git_diff`, `--mcp-config` value containing `/mcp`, `--append-system-prompt`; args do **not** contain the question text, `--bare`, `--model`, `--dangerously-skip-permissions`; stdin ends with the question.
- `follow_up_resumes_the_session_without_system_prompt` — with `sessionId` = a UUID → args contain `--resume <uuid>`, no `--append-system-prompt`; stdin equals the question.
- `question_starting_with_a_dash_is_not_a_flag` — question `"--help me"` → args don't contain it; stdin does.
- `claude_failure_becomes_an_error_event` — question containing `FAIL` → last event `error` with text containing `"oops"`.
- `invalid_requests_are_rejected` — blank question, 10,001-char question, `sessionId:"x"`, base `--output=/x`, path `../outside.txt`, 501 lines → 400 each; `Content-Type: text/plain` → 415.
- `foreign_origin_is_forbidden` — `Origin: https://evil.example` on `/api/ask` and `/mcp` → 403; `Origin: http://localhost:<test port>` → not 403.
- `status_reports_available_with_the_fake_command` → `available: true`.
- `status_reports_unavailable_when_command_missing` — unit-test `ClaudeRunner` status logic with a nonexistent command path (construct directly or via a test profile) → `available: false`, message mentions the command.
- `cancelling_the_stream_kills_the_process` — question `SLOW`; read the first line with a raw `HttpURLConnection`, close it; within 5 s no process whose command line contains the fake script remains (`ProcessHandle.allProcesses()`), and `quiff.claude.max-concurrent` more `SLOW`-free requests still succeed (permit released).
- `too_many_concurrent_runs_get_429` — open `max-concurrent` `SLOW` streams, the next request → 429; close them.

- [ ] **Step 2: Run tests to verify they fail**

Run: `mvn -q test -Dtest=AskResourceTest`
Expected: FAIL (404/compilation).

- [ ] **Step 3: Implement `ClaudeRunner`, the endpoints, and `OriginFilter`**

Use `Multi.createFrom().emitter(...)` with `emitter.onTermination(...)` for cleanup; run blocking reads on `Infrastructure.getDefaultWorkerPool()`.

- [ ] **Step 4: Run the full suite**

Run: `mvn -q test`
Expected: all PASS.

- [ ] **Step 5: Commit**

```bash
git add src/main/java/dev/matheuscruz/quiff/{ClaudeRunner,OriginFilter,AskResource}.java src/main/resources/application.properties src/test/java/dev/matheuscruz/quiff/{TempRepoResource,AskResourceTest}.java
git commit -m "Ask Claude Code about a comparison through a read-only, streamed run"
```

---

### Task 4: Frontend — threads and the "Ask about this change" panel

**Files:**
- Create: `src/main/resources/web/app/components/ask.js`, `threads.js`, `Thread.jsx`, `AskPanel.jsx`
- Modify: `App.jsx`, `style.css`

**Interfaces:**
- Consumes: `POST /api/ask` (NDJSON of `AskEvent`), `GET /api/ask/status` (Task 3).
- Produces `ask.js`:
  - `claudeStatus() -> Promise<{available, message}>`
  - `askClaude({ question, sessionId, context }, onEvent, signal) -> Promise<void>` — fetch POST JSON, read `res.body` with a reader, split on `\n`, `JSON.parse` each non-empty line, call `onEvent(event)`; non-OK response → throws `Error(await res.text())`.
- Produces `threads.js`:
  - Thread shape: `{ id, kind: 'line'|'change', anchor: null | { path, side: 'old'|'new', start, end, text: string[] }, sessionId, resolved, createdAt, messages: [{ role: 'user', text } | { role: 'assistant', text, tools: [{ tool, target }], error, costUsd }] }`
  - `threadsKey(repository, { base, head }) -> string` = `quiff:threads:<repository>:<base>...<head>`
  - `loadThreads(key) -> Thread[]`, `saveThreads(key, threads)` (swallow storage errors like `viewed.js`; assistant messages still streaming are saved with what they have).
  - `newThread(kind, anchor) -> Thread` (id via `crypto.randomUUID()`).
- Produces `Thread.jsx`: `<Thread thread context onChange onDelete status />` — renders messages (assistant `text` via `marked` + `DOMPurify`, same as `FileView.jsx`), a compact "Looked at" list (`tool target`), the follow-up textarea (Ctrl/Cmd+Enter sends), Stop while streaming (aborts the `AbortController`), Resolve/Reopen, Delete. Sending: appends a user message and an empty assistant message, calls `askClaude` with `sessionId` (null on first question) and `context`; on `session` stores `sessionId`; on `text` appends; on `tool` pushes; on `done` sets `costUsd`; on `error`/exception sets `error`. Each change calls `onChange(updatedThread)`. Disabled with `status.message` when `!status.available`.
- Produces `AskPanel.jsx`: `<AskPanel threads outdated context status onChange onDelete onClose />` — "New question" textarea creating a `change` thread; list of `change` threads newest first; "Outdated" section listing outdated line threads with path, lines and quoted text.
- `App.jsx`: owns `threads` (loaded on compare load with `threadsKey`, saved on change), `claudeStatus`, `panelOpen`. An "Ask about this change" button sits right of the tabs. Context for asks: `{ base: range.base, head: range.head, mergeBase: data.mergeBase }` (+ line fields for line threads, Task 5). Layout: `.layout.with-panel` → `grid-template-columns: 300px minmax(0,1fr) 380px`; panel is sticky like `.tree`.

- [ ] **Step 1: Build and run the app against this repo with a working-tree change**

Run: `mvn -q package -DskipTests && java -Dquiff.repo="$PWD" -jar target/quarkus-app/quarkus-run.jar` (use the `run` skill to drive the browser).
Expected: baseline page loads (before changes).

- [ ] **Step 2: Implement `ask.js`, `threads.js`, `Thread.jsx`, `AskPanel.jsx`, wire into `App.jsx`, style**

- [ ] **Step 3: Verify in the browser**

Checklist (all must hold):
- Open panel, ask "Summarize this change" → answer streams in as Markdown; "Looked at" shows git_diff/Read entries; a follow-up ("which file is riskiest?") answers with prior context.
- Stop mid-answer → streaming stops; partial answer kept; a new follow-up still works.
- Reload → thread and answers restored; Resolve collapses, Reopen expands; Delete removes it.
- With `-Dquiff.claude.command=/nonexistent`: panel shows the unavailable message, input disabled, diff still works.
- Dark mode (OS setting) readable.
- `mvn -q test` still PASS.

- [ ] **Step 4: Commit**

```bash
git add src/main/resources/web/app
git commit -m "Ask Claude about the whole change from a side panel"
```

---

### Task 5: Frontend — line selection and inline line threads

**Files:**
- Create: `src/main/resources/web/app/components/lineSelection.js`
- Modify: `DiffView.jsx`, `App.jsx`, `threads.js`, `style.css`, `README.md`

**Interfaces:**
- Consumes: `Thread`, `newThread`, thread shape (Task 4); `diffId`, `DiffView` slots pattern (existing).
- Produces `lineSelection.js`: `attachLineSelection(wrapper, file, onSelect)` — click on a diff2html line-number cell (`td.d2h-code-linenumber`) selects that row; shift-click extends within the same file to a contiguous range; adds class `selected-line` to rows; calls `onSelect({ side, start, end, rows, text, lines })` where `side` is `new` unless every selected row is a deletion, `start`/`end` are line numbers on that side (from `.line-num2` / `.line-num1`), `text` = the selected lines' content without prefix, `lines` = with `+`/`-`/` ` prefix. Clicking outside the diff or Escape clears. Returns a detach function.
- Produces in `threads.js`: `anchorThreads(threads, files) -> { placed: Map<fileIndex, Array<{ thread, afterLine: number, side }>>, outdated: Thread[] }` — for each `line` thread, find the file whose `fileName` equals `anchor.path`; collect that side's diff lines (number + content, from `file.blocks[].lines`, skipping the other side's-only lines); find every position where `anchor.text.length` consecutive lines equal `anchor.text`; pick the one whose start is nearest `anchor.start`; `afterLine` = that match's last line number. No file or no match → outdated.
- `DiffView.jsx` gains props `threads` (placed entries for this file), `context`, `status`, `onThreadChange`, `onThreadDelete`, `onNewThread(anchor)`. After drawing, it attaches line selection; when a selection exists, shows an "Ask Claude" button row after the last selected row; for each placed thread, inserts `<tr class="thread-row"><td colspan="2"></td></tr>` after the row for `afterLine` on `side` and portals `<Thread>` into the `td`. Rows are recreated whenever diff2html redraws (same effect deps as today plus the placed list). "Ask Claude" creates a thread via `onNewThread({ path, side, start, end, text })` whose first send uses context `{ ...base context, path, side, startLine: start, endLine: end, lines }`.
- `App.jsx` passes each file's placed threads and sends outdated ones to `AskPanel`.
- `README.md`: a short "Ask Claude" section: requires the Claude Code CLI logged in; Claude is read-only (Read/Grep/Glob inside the repo + quiff's git tools), ignores your Claude Code settings/hooks/plugins/MCP servers, and threads appear in `claude --resume`.

- [ ] **Step 1: Implement `lineSelection.js`, `anchorThreads`, the `DiffView` changes, wiring, styles, README**

- [ ] **Step 2: Verify in the browser**

Checklist:
- Click a line number → row highlighted, "Ask Claude" appears; shift-click extends; Escape clears.
- Ask about 2 selected added lines → thread renders under the last line; answer references the right file/lines; follow-up works.
- Selecting only deleted lines anchors on the old side.
- Expand context ("show more lines") and toggle Diff/Source/Rendered: threads stay; "Viewed" collapse hides them with the file.
- Edit the file in the working tree to insert 3 lines above the thread's lines, click Refresh → thread re-attaches 3 lines lower. Change the thread's lines' text, Refresh → thread moves to the panel's "Outdated" with its original text.
- "Hide whitespace" on/off shows the same threads.
- `mvn -q test` PASS.

- [ ] **Step 3: Commit**

```bash
git add src/main/resources/web/app README.md
git commit -m "Ask Claude about selected lines in an inline thread"
```
