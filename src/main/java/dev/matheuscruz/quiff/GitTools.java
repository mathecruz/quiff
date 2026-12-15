package dev.matheuscruz.quiff;

import java.util.ArrayList;
import java.util.List;
import java.util.function.Supplier;

import jakarta.inject.Inject;
import jakarta.ws.rs.WebApplicationException;

import io.quarkiverse.mcp.server.Tool;
import io.quarkiverse.mcp.server.ToolArg;

/**
 * Read-only git tools that quiff serves to Claude over MCP at {@code /mcp}. Arguments come from the model, so they
 * get the same validation as the browser's; failures go back to Claude as an error string.
 */
public class GitTools {

    static final int MAX_OUTPUT = 100_000;
    static final String TRUNCATED = "\n[output truncated]";
    private static final int DEFAULT_LOG = 20;
    private static final int MAX_LOG = 100;

    @Inject
    Git git;

    @Inject
    Repo repo;

    @Tool(name = "git_log", description = "Commit history (short sha, date, author, subject), newest first.")
    public String git_log(
            @ToolArg(name = "path", description = "Only commits touching this file or directory", required = false) String path,
            @ToolArg(name = "ref", description = "Branch, tag or commit to start from (default HEAD)", required = false) String ref,
            @ToolArg(name = "maxCount", description = "How many commits (default 20, at most 100)", required = false) Integer maxCount) {
        return safely(() -> {
            String commit = repo.resolve(ref == null || ref.isBlank() || CompareResource.WORKTREE.equals(ref) ? "HEAD" : ref);
            int count = maxCount == null || maxCount < 1 ? DEFAULT_LOG : Math.min(maxCount, MAX_LOG);
            List<String> args = new ArrayList<>(List.of("log", "--no-color", "--no-ext-diff", "--format=%h %ad %an%n  %s",
                    "--date=short", "-n", String.valueOf(count), "--end-of-options", commit, "--"));
            if (path != null && !path.isBlank()) {
                args.add(":(literal)" + repo.relative(repo.repoPath(path)));
            }
            return git.run(args.toArray(String[]::new));
        });
    }

    @Tool(name = "git_show", description = "A commit's message, file stats and patch.")
    public String git_show(@ToolArg(name = "commit", description = "Branch, tag or commit sha") String commit) {
        return safely(() -> git.run("show", "--no-color", "--no-ext-diff", "--no-textconv", "--stat", "--patch",
                "--end-of-options", repo.resolve(commit)));
    }

    @Tool(name = "git_blame", description = "Who last changed each line of a file, and in which commit.")
    public String git_blame(
            @ToolArg(name = "path", description = "File to blame") String path,
            @ToolArg(name = "startLine", description = "First line (1-based)", required = false) Integer startLine,
            @ToolArg(name = "endLine", description = "Last line", required = false) Integer endLine,
            @ToolArg(name = "ref", description = "Commit to blame at; WORKTREE or empty for the working tree", required = false) String ref) {
        return safely(() -> {
            String file = repo.relative(repo.repoPath(path));
            List<String> args = new ArrayList<>(List.of("blame"));
            if (startLine != null || endLine != null) {
                int start = startLine == null ? 1 : startLine;
                int end = endLine == null ? start : endLine;
                if (start < 1 || end < start) {
                    throw new WebApplicationException("Invalid line range: " + start + "-" + end, 400);
                }
                args.add("-L");
                args.add(start + "," + end);
            }
            if (ref != null && !ref.isBlank() && !CompareResource.WORKTREE.equals(ref)) {
                // blame accepts no --end-of-options; a resolved sha cannot be read as an option anyway.
                args.add(repo.resolve(ref));
            }
            args.add("--");
            args.add(file);
            return git.run(args.toArray(String[]::new));
        });
    }

    @Tool(name = "git_diff", description = "The diff under review: what head adds since it forked from base. Head "
            + "WORKTREE is the working tree, with staged, unstaged and untracked changes.")
    public String git_diff(
            @ToolArg(name = "base", description = "Base branch, tag or commit") String base,
            @ToolArg(name = "head", description = "Head branch, tag or commit, or WORKTREE") String head,
            @ToolArg(name = "path", description = "Only this file or directory", required = false) String path) {
        return safely(() -> repo.diff(base, head == null || head.isBlank() ? CompareResource.WORKTREE : head, false,
                path == null || path.isBlank() ? null : path).text());
    }

    static String cap(String output) {
        return output.length() <= MAX_OUTPUT ? output : output.substring(0, MAX_OUTPUT) + TRUNCATED;
    }

    private static String safely(Supplier<String> command) {
        try {
            String output = command.get();
            return output.isEmpty() ? "(no output)" : cap(output);
        } catch (WebApplicationException | Git.GitException e) {
            return "Error: " + e.getMessage();
        }
    }
}
