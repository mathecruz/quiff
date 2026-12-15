package dev.matheuscruz.quiff;

import dev.matheuscruz.quiff.AskResource.AskContext;

/** The prompts quiff gives Claude: a system prompt for a new thread, and the message for each question. */
final class AskPrompt {

    private AskPrompt() {
    }

    static String systemPrompt(AskContext ctx) {
        String head = CompareResource.WORKTREE.equals(ctx.head())
                ? "WORKTREE (the working tree: committed, staged, unstaged and untracked changes on top of HEAD)"
                : ctx.head();
        return """
                You are helping someone review a change in quiff, a local GitHub-style compare page.
                The comparison is base `%s` ... head `%s`, a three-dot compare: it shows what head adds since it \
                forked from base, at merge base %s.

                Tools:
                - `git_diff` (pass base `%s` and head `%s`, optionally a path) shows the compared change.
                - `git_log`, `git_show` and `git_blame` show history.
                - `Read`, `Grep` and `Glob` read files in the repository.

                Do not modify anything: you only answer questions. Answer concisely in GitHub Markdown, and refer to \
                code as `path:line`.
                """.formatted(ctx.base(), head, ctx.mergeBase(), ctx.base(), ctx.head());
    }

    static String message(String question, AskContext ctx, boolean followUp) {
        if (followUp) {
            return question;
        }
        if (ctx.path() == null) {
            return "Question about the whole change:\n\n" + question;
        }
        String range = ctx.startLine().equals(ctx.endLine()) ? "line " + ctx.startLine()
                : "lines " + ctx.startLine() + "-" + ctx.endLine();
        return "Question about `" + ctx.path() + "`, " + range + " (" + ctx.side() + " side) of the diff:\n\n"
                + "```diff\n" + String.join("\n", ctx.lines()) + "\n```\n\n" + question;
    }
}
