package dev.matheuscruz.quiff;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.nio.file.attribute.PosixFileAttributeView;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Arrays;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

import jakarta.inject.Inject;
import jakarta.ws.rs.BadRequestException;
import jakarta.ws.rs.ClientErrorException;
import jakarta.ws.rs.Consumes;
import jakarta.ws.rs.DefaultValue;
import jakarta.ws.rs.GET;
import jakarta.ws.rs.HeaderParam;
import jakarta.ws.rs.NotFoundException;
import jakarta.ws.rs.PUT;
import jakarta.ws.rs.Path;
import jakarta.ws.rs.QueryParam;
import jakarta.ws.rs.ForbiddenException;
import jakarta.ws.rs.core.Context;
import jakarta.ws.rs.core.MediaType;
import jakarta.ws.rs.core.Response;
import jakarta.ws.rs.ext.ExceptionMapper;
import jakarta.ws.rs.ext.Provider;

import io.quarkus.runtime.annotations.RegisterForReflection;
import io.vertx.core.http.HttpServerRequest;

@Path("/api")
public class CompareResource {

    /** Pseudo-ref for uncommitted changes: staged, unstaged and untracked files on top of HEAD. */
    public static final String WORKTREE = "WORKTREE";

    private static final String FIELD = "\u001f";
    private static final String RECORD = "\u001e";

    // Served by /api/raw; any other file is shown as plain text, like GitHub's "Raw" button.
    private static final Map<String, String> RAW_TYPES = Map.of(
            "png", "image/png", "jpg", "image/jpeg", "jpeg", "image/jpeg", "gif", "image/gif",
            "webp", "image/webp", "svg", "image/svg+xml", "ico", "image/x-icon", "pdf", "application/pdf");

    // The documentation files the page can edit and save (see save()).
    private static final Pattern EDITABLE = Pattern.compile("(?i).+\\.(md|markdown|adoc|asciidoc|asc)");

    @Inject
    Git git;

    @Inject
    Repo repo;

    @GET
    @Path("/refs")
    public Refs refs() {
        String current = git.run("branch", "--show-current").strip();
        List<String> branches = lines(git.run("branch", "--format=%(refname:short)"));
        List<String> remotes = lines(git.run("branch", "-r", "--format=%(refname:short)")).stream()
                .filter(ref -> !ref.endsWith("/HEAD") && ref.contains("/"))
                .toList();
        List<String> tags = lines(git.run("tag", "--sort=-creatordate")).stream().limit(50).toList();

        String defaultBase = branches.contains("main") ? "main"
                : branches.contains("master") ? "master"
                        : current.isEmpty() ? "HEAD" : current;
        return new Refs(git.repo().getFileName().toString(), current.isEmpty() ? "HEAD" : current, defaultBase,
                branches, remotes, tags);
    }

    @GET
    @Path("/compare")
    public Comparison compare(@QueryParam("base") String base, @QueryParam("head") @DefaultValue(WORKTREE) String head,
            @QueryParam("w") @DefaultValue("false") boolean ignoreWhitespace) {
        Repo.Diff diff = repo.diff(base, head, ignoreWhitespace);
        return new Comparison(base, head, diff.mergeBase(), commits(diff.mergeBase(), diff.headCommit()), diff.text());
    }

    /** Lines of a file on the compare side, used to expand the context around diff hunks. */
    @GET
    @Path("/file")
    public FileContent file(@QueryParam("ref") String ref, @QueryParam("path") String path) {
        String content = new String(content(ref, path), StandardCharsets.UTF_8);
        // Split on \n only, like git numbers lines; a trailing newline does not start another line.
        String body = content.endsWith("\n") ? content.substring(0, content.length() - 1) : content;
        return new FileContent(content.isEmpty() ? List.of() : List.of(body.split("\n", -1)));
    }

    /**
     * Raw bytes of a file, for images and links in rendered Markdown. The sandbox CSP keeps an SVG or HTML file
     * from running scripts when it is opened directly.
     */
    @GET
    @Path("/raw")
    public Response raw(@QueryParam("ref") String ref, @QueryParam("path") String path) {
        String name = path == null ? "" : path.toLowerCase(Locale.ROOT);
        String type = RAW_TYPES.getOrDefault(name.substring(name.lastIndexOf('.') + 1), "text/plain; charset=utf-8");
        return Response.ok(content(ref, path), type)
                .header("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox")
                .header("X-Content-Type-Options", "nosniff")
                .build();
    }

    /**
     * Saves a Markdown or AsciiDoc file of the working tree, edited on the page. {@code expected} is the SHA-256 of
     * the file as the page loaded it: if the file changed on disk since (in an editor, say), nothing is written and
     * the answer is 409. Only existing regular files inside the repository; OriginFilter keeps other pages out.
     */
    @PUT
    @Path("/file")
    @Consumes(MediaType.TEXT_PLAIN)
    public Response save(@QueryParam("path") String path, @HeaderParam("X-Quiff-Expected-SHA256") String expected,
            @HeaderParam("Origin") String origin, @Context HttpServerRequest request, byte[] body) {
        // OriginFilter already refuses other origins; checked again here so no route spelling can skip it.
        int port = request.localAddress().port();
        if (!("http://localhost:" + port).equals(origin) && !("http://127.0.0.1:" + port).equals(origin)) {
            throw new ForbiddenException("Forbidden origin: " + origin);
        }
        if (expected == null || expected.isBlank()) {
            throw new BadRequestException("Missing X-Quiff-Expected-SHA256");
        }
        if (path == null || !EDITABLE.matcher(path).matches()) {
            throw new BadRequestException("Only Markdown and AsciiDoc files can be edited: " + path);
        }
        java.nio.file.Path file = repo.repoPath(path);
        if (Files.isSymbolicLink(file)) {
            throw new BadRequestException("Symlinks cannot be edited: " + path);
        }
        byte[] current = readWorktreeFile(file);
        if (!sha256(current).equalsIgnoreCase(expected.strip())) {
            throw new ClientErrorException(Response.status(409).type(MediaType.TEXT_PLAIN)
                    .entity("File changed on disk").build());
        }
        try {
            java.nio.file.Path temp = Files.createTempFile(file.getParent(), ".quiff-", ".tmp");
            try {
                Files.write(temp, body == null ? new byte[0] : body);
                // The temp file is created private (rw-------); give it the original's permissions.
                if (Files.getFileAttributeView(file, PosixFileAttributeView.class) != null) {
                    Files.setPosixFilePermissions(temp, Files.getPosixFilePermissions(file));
                }
                Files.move(temp, file, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
            } finally {
                Files.deleteIfExists(temp);
            }
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
        return Response.noContent().build();
    }

    private static String sha256(byte[] bytes) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    /** A file at a commit, or on disk for {@link #WORKTREE}. */
    private byte[] content(String ref, String path) {
        java.nio.file.Path file = repo.repoPath(path);
        if (WORKTREE.equals(ref)) {
            return readWorktreeFile(file);
        }
        String relative = repo.relative(file);
        String blob = git.run(Set.of(0, 1, 128), "rev-parse", "--verify", "--quiet", "--end-of-options",
                repo.resolve(ref) + ":" + relative).strip();
        if (blob.isEmpty()) {
            throw new NotFoundException("No " + path + " in " + ref);
        }
        return git.runBytes(Set.of(0), "cat-file", "blob", blob);
    }

    private byte[] readWorktreeFile(java.nio.file.Path file) {
        try {
            if (!Files.isRegularFile(file)) {
                throw new NotFoundException("No such file: " + git.repo().relativize(file));
            }
            // Symlinks could still point outside the repository.
            if (!file.toRealPath().startsWith(git.repo().toRealPath())) {
                throw new BadRequestException("Path outside the repository: " + git.repo().relativize(file));
            }
            return Files.readAllBytes(file);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    private List<Commit> commits(String from, String to) {
        String format = String.join(FIELD, "%H", "%h", "%an", "%aI", "%s") + RECORD;
        return Arrays.stream(git.run("log", "--reverse", "--format=" + format, from + ".." + to).split(RECORD))
                .map(String::strip)
                .filter(record -> !record.isEmpty())
                .map(record -> record.split(FIELD, -1))
                .map(f -> new Commit(f[0], f[1], f[2], f[3], f[4]))
                .toList();
    }

    private static List<String> lines(String output) {
        return output.lines().map(String::strip).filter(line -> !line.isEmpty()).toList();
    }

    @RegisterForReflection
    public record Refs(String repository, String current, String defaultBase, List<String> branches,
            List<String> remotes, List<String> tags) {
    }

    @RegisterForReflection
    public record Commit(String sha, String shortSha, String author, String date, String subject) {
    }

    @RegisterForReflection
    public record Comparison(String base, String head, String mergeBase, List<Commit> commits, String diff) {
    }

    @RegisterForReflection
    public record FileContent(List<String> lines) {
    }

    @Provider
    public static class GitExceptionMapper implements ExceptionMapper<Git.GitException> {
        @Override
        public Response toResponse(Git.GitException e) {
            return Response.status(500).type(MediaType.TEXT_PLAIN).entity(e.getMessage()).build();
        }
    }
}
