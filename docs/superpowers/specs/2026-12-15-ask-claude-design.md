# Ask Claude while reviewing — design

## Intent

quiff is becoming a review tool, not just a diff viewer. While reviewing a change (usually the working tree,
often written by an AI agent), the reviewer wants to ask Claude questions and get clarifications without leaving
the page: "why was this done?", "is this safe?", "what calls this?", "summarize the risk in this change".

Answers must be able to look beyond the diff (full files, callers, history), because the diff alone rarely explains
*why*.

## Goals

- **Line threads:** select one line or a range of lines in a diff and ask Claude about them. The thread appears
  inline under the selected lines.
- **"Ask about this change" panel:** one side panel for questions about the whole comparison.
- Answers stream in, render as Markdown, and show what Claude looked at (e.g. "Read Git.java", "git log -- Git.java").
- Each thread is a conversation: follow-up questions keep that thread's context.
- Threads can be resolved (collapsed) and survive a page refresh.

## Non-goals

- Claude changing code. It answers; it never edits.
- Plain human-only notes/comments without Claude (possible later, not now).
- Exporting threads (Markdown copy, PR comments) — later.
- The other review features discussed (progress bar, keyboard shortcuts, "changed since you viewed", split view) —
  separate follow-up.

## Anti-goals (would make this a failure even if it works)

- Claude being able to modify files, run arbitrary commands, or reach the network.
- Another web page in the browser being able to trigger Claude runs through quiff.
- Requiring an API key or a separate bill.
- The page freezing or the diff re-rendering (losing expanded context / "Viewed" state) while an answer streams.

## Constraints

- Backend is Quarkus (Java 17, `quarkus-rest-jackson`), frontend is Preact bundled with `quarkus-web-bundler`;
  diffs are drawn by diff2html into a container Preact doesn't own (see `DiffView.jsx`, which uses portals into
  slots inside diff2html's DOM — threads must follow the same pattern).
- quiff listens on `localhost` only and runs in the repository passed as `quiff.repo`.
- Requires the Claude Code CLI (`claude`) on `PATH`, logged in. If it is missing or fails, the UI shows a clear
  message and the rest of quiff keeps working.
- External processes are started without a shell (like `Git.runBytes`), so nothing from the browser is ever
  interpreted as shell syntax.

## Approaches considered

| Approach | Trade-off |
|---|---|
| **A. Run Claude Code (`claude -p`) from the server** — **chosen** | Uses the user's existing Claude Code login (no key, no extra bill); Claude can read the whole repo and git history. Cost: a few seconds of startup per question, depends on the CLI being installed. |
| B. Anthropic Java SDK, calling `claude-opus-5-5` directly | Faster, full prompt control; but needs an API key, per-token billing, and Claude only sees what quiff sends unless custom tools are built. |
| C. Copy a prompt to the clipboard for a terminal session | Simplest; answers live outside the review. |

The user picked A.

## How it works

### Backend

- New resource (e.g. `AskResource`) with an endpoint that takes a question and streams the answer as
  Server-Sent Events:
  - Request (JSON): `question`, optional `sessionId` (for follow-ups), and context: `base`, `head`, `mergeBase`,
    and for line threads `path`, the line range (old/new side numbers) and the selected diff lines' text.
  - Runs `claude -p --output-format stream-json --verbose --include-partial-messages` with the working directory set
    to the repository, the question passed as an argument or on stdin (never through a shell).
  - First question in a thread: a system prompt (via `--append-system-prompt`) tells Claude it is helping someone
    review a comparison in quiff, which refs are compared, that the `git_diff` tool shows the compared range
    (working tree includes untracked files), that it must not modify anything, and to answer concisely in Markdown
    with `path:line` references.
  - Follow-ups: `--resume <sessionId>`; only the new question is sent.
  - Events forwarded to the browser: text deltas, tool-use summaries (tool name + target, e.g. path or command),
    the session id, a final "done" (with cost if the CLI reports it), and errors.
- **Isolated from the user's Claude Code config (builder's-check call):** runs use `--restricted` (ignores user,
  project and local settings files, removes command-running tools and WebFetch, confines file tools to the
  working directory) plus `--strict-mcp-config` (no user MCP servers), with `--tools` naming only what quiff allows.
  Reason: the user's own allow rules, `bypassPermissions`, hooks and plugins would otherwise be added on top of
  quiff's rules and break the "read-only, no network" promise. The model is the CLI's default for the logged-in
  account; quiff passes no override.
- **Read-only tools:** `Read`, `Grep`, `Glob`, confined to the repository (`--restricted`), so files like `~/.ssh`
  or other projects are out of reach. No `Bash`, `Edit`, `Write`, `WebFetch`, `WebSearch`. Prefix rules such as
  `Bash(git diff:*)` are not safe (`--output=<file>`, `--ext-diff`, `-c`, compound commands), so raw Bash is not
  used.
- **Git history through a quiff-owned tool (user decision):** quiff exposes a small MCP server on its own
  localhost port (e.g. the Quarkiverse MCP server extension) with fixed read-only tools: `git_log` (optional path,
  ref, max count), `git_show` (commit), `git_blame` (path, optional line range, ref), `git_diff` (the compared
  range, optional path). Each runs through `Git.java` with the existing ref/path validation (`SAFE_REF`, no
  option-looking arguments, no `--output`/`--ext-diff`/`-c`). The `claude` run gets it via `--mcp-config` with
  `--strict-mcp-config`, and `--allowedTools` lists only these tools plus `Read`, `Grep`, `Glob`. The MCP endpoint
  gets the same cross-site protection as the ask endpoint.
- **Session history (user decision):** runs keep session persistence (needed for `--resume`), so quiff threads also
  appear in the user's `claude --resume` list for the repo. Accepted.
- **Cancellation:** closing the stream (user clicks "Stop", or leaves the page) kills the `claude` process.
- **Cross-site protection:** the endpoint only accepts `POST` with `Content-Type: application/json` (forces a CORS
  preflight that quiff doesn't answer), so other sites cannot start runs. Also reject requests whose `Origin` is not
  quiff's own.
- **Availability check:** an endpoint (or a field on `/api/refs`) tells the UI whether `claude` is available, so the
  UI can hide or disable "Ask Claude" with an explanation.

### Frontend

- **Line selection:** clicking a line number in a diff selects that line; shift-click extends to a range (same
  file, contiguous). An "Ask Claude" button appears next to the selection.
- **Line threads:** rendered inline after the last selected line, inside diff2html's table, via a portal slot (a
  full-width row). A thread shows: the question(s), streaming answer(s) as Markdown (reuse the existing `marked` +
  `dompurify` setup), a compact list of what Claude looked at, a follow-up input, "Stop" while streaming, "Resolve"
  (collapses to a one-line marker that expands on click) and "Delete".
- **Panel:** an "Ask about this change" button opens a side panel on the right of the Files tab. Same thread UI, but
  the context is the whole comparison. The panel holds a list of whole-change threads, newest first, with a "New
  question" input.
- **Persistence:** threads (questions, final answers, tool summaries, session id, resolved flag, anchor) are saved
  in `localStorage` per repository and compare range, like "Viewed" (`viewed.js`). Restored on load and re-attached
  to their lines.
- **Anchors follow the code (builder's-check call):** a line thread stores the file path, side (old/new), line
  numbers *and* the selected lines' text. On load it is re-attached where that text now appears in the file's diff
  (nearest match to the old position). Only if the text is gone does it move to the panel under "Outdated", with
  its original file, lines and text. Threads are keyed per repository and base...head, independent of "Hide
  whitespace".
- Diff re-renders must not happen while answers stream: thread state lives outside the diff2html container.

## Decided by the user

- Use the Claude Code CLI (approach A).
- Both line threads and the whole-change panel.
- Git history via a quiff-owned MCP tool rather than Bash.
- Quiff threads appearing in `claude --resume` history is fine.

## Calls made after the builder check (user may revisit)

- Runs are isolated from the user's Claude Code settings, hooks, plugins and MCP servers (`--restricted`,
  `--strict-mcp-config`); the project's CLAUDE.md is therefore not loaded either.
- File tools are confined to the repository.
- Line threads re-anchor by line text; "Outdated" only when the text is gone. Not split by "Hide whitespace".

## Left to the builder

- Exact SSE event names/shape, class names, and how stream-json events map to UI events.
- Which model / effort the CLI uses (default: whatever the user's Claude Code is configured with; no override).
- Exact styling, as long as it matches the GitHub-like look of the page and works in light and dark color schemes.
- Testing approach for the backend without calling the real CLI (e.g. make the command configurable so tests can
  point it at a fake script that emits canned stream-json).
- Limits on how many concurrent runs are allowed (a small cap is sensible).
