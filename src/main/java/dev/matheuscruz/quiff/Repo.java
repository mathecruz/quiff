package dev.matheuscruz.quiff;

import java.nio.file.InvalidPathException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Set;
import java.util.regex.Pattern;

import jakarta.enterprise.context.ApplicationScoped;
import jakarta.inject.Inject;
import jakarta.ws.rs.BadRequestException;

/** Validated git queries shared by the compare page and Claude's git tools. Refs and paths come from outside. */
@ApplicationScoped
public class Repo {

    // Refuse anything git could read as an option or a revision expression (~ ^ : @{ .. and the like), but accept
    // the other characters branch names use, such as '#' in "user/Fix_#123".
    private static final Pattern SAFE_REF = Pattern.compile("[A-Za-z0-9][A-Za-z0-9._/#+,=@!%\\-]*");

    @Inject
    Git git;

    /** The commit a ref names; {@link BadRequestException} if the ref is unsafe or unknown. */
    public String resolve(String ref) {
        if (ref == null || ref.isBlank() || !SAFE_REF.matcher(ref).matches() || ref.contains("..")) {
            throw new BadRequestException("Invalid ref: " + ref);
        }
        String sha = git.run(Set.of(0, 1, 128), "rev-parse", "--verify", "--quiet", "--end-of-options",
                ref + "^{commit}").strip();
        if (sha.isEmpty()) {
            throw new BadRequestException("Unknown ref: " + ref);
        }
        return sha;
    }

    /** A path inside the repository; {@link BadRequestException} for anything outside it. */
    public java.nio.file.Path repoPath(String path) {
        if (path == null || path.isBlank()) {
            throw new BadRequestException("Missing path");
        }
        try {
            java.nio.file.Path file = git.repo().resolve(path).normalize();
            if (!file.startsWith(git.repo()) || file.equals(git.repo())) {
                throw new BadRequestException("Path outside the repository: " + path);
            }
            return file;
        } catch (InvalidPathException e) {
            throw new BadRequestException("Invalid path: " + path);
        }
    }

    /** A repository path as git spells it: relative, with forward slashes. */
    public String relative(java.nio.file.Path file) {
        return git.repo().relativize(file).toString().replace('\\', '/');
    }

    public Diff diff(String base, String head, boolean ignoreWhitespace) {
        return diff(base, head, ignoreWhitespace, null);
    }

    /**
     * Like GitHub's three-dot compare: what head adds since it forked from base. Head {@link CompareResource#WORKTREE}
     * is the working tree, staged and untracked files included. {@code path}, when given, limits the diff to it.
     */
    public Diff diff(String base, String head, boolean ignoreWhitespace, String path) {
        String baseCommit = resolve(base);
        boolean worktree = CompareResource.WORKTREE.equals(head);
        String headCommit = resolve(worktree ? "HEAD" : head);
        String only = path == null ? null : relative(repoPath(path));
        String mergeBase = git.run(Set.of(0, 1), "merge-base", baseCommit, headCommit).strip();
        if (mergeBase.isEmpty()) {
            throw new BadRequestException(base + " and " + head + " have no common history");
        }

        List<String> diffArgs = new ArrayList<>(List.of("diff", "--no-color", "--no-ext-diff", "-M"));
        if (ignoreWhitespace) {
            diffArgs.add("-w");
        }
        // Literal, so a path like ":(glob)*" is a file name and not pathspec magic.
        List<String> pathspec = only == null ? List.of("--") : List.of("--", ":(literal)" + only);
        StringBuilder diff = new StringBuilder();
        if (worktree) {
            // A single commit argument diffs that commit against the working tree, staged changes included.
            diff.append(git.run(args(diffArgs, List.of(mergeBase), pathspec)));
            for (String file : untrackedFiles()) {
                if (only == null || file.equals(only) || file.startsWith(only + "/")) {
                    diff.append(git.run(Set.of(0, 1), args(diffArgs, List.of("--no-index", "--", "/dev/null", file))));
                }
            }
        } else {
            diff.append(git.run(args(diffArgs, List.of(mergeBase, headCommit), pathspec)));
        }
        return new Diff(mergeBase, headCommit, diff.toString());
    }

    public List<String> untrackedFiles() {
        return Arrays.stream(git.run("ls-files", "--others", "--exclude-standard", "-z").split("\0"))
                .filter(file -> !file.isEmpty())
                .toList();
    }

    @SafeVarargs
    private static String[] args(List<String>... parts) {
        List<String> all = new ArrayList<>();
        for (List<String> part : parts) {
            all.addAll(part);
        }
        return all.toArray(String[]::new);
    }

    public record Diff(String mergeBase, String headCommit, String text) {
    }
}
