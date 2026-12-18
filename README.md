<p align="center">
  <img src="docs/images/quiff.svg" alt="quiff logo" width="240">
</p>

<p align="center">Local GitHub-style compare page for any Git repository. No GitHub, no push.</p>

---

- Pick **base** and **compare** refs (branches, remote branches, tags, or *Working tree*).
- *Working tree* = current branch + staged, unstaged and untracked files.
- Three-dot compare, like GitHub: shows what compare adds since it forked from base.
- Unified diff, file tree with filter, "Viewed" checkboxes, hide whitespace, commits tab.
- View a whole file as source, Markdown and AsciiDoc rendered, or a preview of an HTML page with its CSS (scripts
  never run), and edit Markdown/AsciiDoc next to a live preview (Working tree only). Source, Rendered and Edit mark
  what changed against the base: green beside added or changed lines, red where lines were deleted (hover to read
  them). Edit updates the marks as you type.
- Ask Claude about selected lines or the whole change while you review (optional, see below).
- Listens on `localhost:8790` only.

## Requirements

- Java 17 or newer
- Maven 3.9+
- Git
- `curl` and `open` (macOS) or `xdg-open` (Linux), used to open the browser
- Optional: the [Claude Code](https://claude.com/claude-code) CLI (`claude`), logged in, to ask Claude about a change

## Install

```bash
git clone https://github.com/mathecruz/quiff.git ~/workspace/quiff
cd ~/workspace/quiff
mvn package
```

`mvn package` builds `target/quarkus-app/quarkus-run.jar` and runs the tests. You can skip this step:
`bin/quiff` builds the jar on its first run if it is missing.

## Run

From inside any Git repository:

```bash
cd /path/to/any/repo
~/workspace/quiff/bin/quiff          # base = main/master
~/workspace/quiff/bin/quiff develop  # explicit base, compared against the working tree
```

quiff starts the server, opens `http://localhost:8790/` in your browser and keeps running until you press
`Ctrl+C`.

### Change the port

```bash
QUIFF_PORT=9000 ~/workspace/quiff/bin/quiff
```

If the port is in use (say, another repository is already open in quiff), quiff takes the next free one. "Viewed"
marks and Claude threads are kept per port, so a session on another port starts without them.

### Use it as `git quiff`

```bash
git config --global alias.quiff '!~/workspace/quiff/bin/quiff'
```

Then, in any repository:

```bash
git quiff
git quiff develop
```

### Ask Claude

Click a line number in a diff (shift-click to select a range) and press **Ask Claude** to start a thread under those
lines, or use **Ask about this change** for questions about the whole comparison. Answers stream in; each thread
keeps its conversation for follow-ups and is saved in your browser, so it survives a refresh. Threads follow their
lines when the code moves; if the lines are gone, the thread moves to the panel under "Outdated".

quiff runs `claude -p` in the repository with your Claude Code login (no API key). Claude is read-only:

- It can only use `Read`, `Grep` and `Glob`, limited to the repository, plus quiff's own read-only git tools
  (`git_log`, `git_show`, `git_blame`, `git_diff`). No shell, no edits, no web access.
- It ignores your Claude Code settings, hooks, plugins and MCP servers, so the project's `CLAUDE.md` is not loaded
  either.
- Conversations appear in `claude --resume` for the repository.

Each answer shows the tokens it used and Claude Code's cost estimate; the panel adds them up for the whole review.
With a Claude subscription the dollars are an estimate of API cost, not a charge.

Without the `claude` CLI, the rest of quiff works as usual and the Ask Claude buttons explain what is missing.

### Update

`bin/quiff` only builds the jar when it does not exist. After pulling new changes, rebuild it:

```bash
cd ~/workspace/quiff
git pull
make          # same as mvn package -DskipTests; `make test` also runs the tests
```

## Develop

```bash
mvn quarkus:dev -Dquiff.repo=/path/to/repo   # live reload, compares /path/to/repo
mvn package                                  # runs the tests against a temporary Git repository
```
