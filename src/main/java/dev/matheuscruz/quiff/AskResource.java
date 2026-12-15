package dev.matheuscruz.quiff;

import java.util.List;
import java.util.regex.Pattern;

import jakarta.inject.Inject;
import jakarta.ws.rs.BadRequestException;
import jakarta.ws.rs.Consumes;
import jakarta.ws.rs.GET;
import jakarta.ws.rs.POST;
import jakarta.ws.rs.Path;
import jakarta.ws.rs.Produces;
import jakarta.ws.rs.core.MediaType;

import org.jboss.resteasy.reactive.RestStreamElementType;

import com.fasterxml.jackson.annotation.JsonInclude;

import io.quarkus.runtime.annotations.RegisterForReflection;
import io.smallrye.common.annotation.Blocking;
import io.smallrye.mutiny.Multi;

/** Ask Claude about the comparison under review; the answer streams back as NDJSON {@link AskEvent}s. */
@Path("/api/ask")
public class AskResource {

    static final int MAX_QUESTION = 10_000;
    static final int MAX_LINES = 500;
    static final int MAX_LINES_CHARS = 100_000;
    private static final Pattern UUID = Pattern.compile("[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}");
    private static final Pattern SHA = Pattern.compile("[0-9a-f]{40}");

    @Inject
    ClaudeRunner claude;

    @Inject
    Repo repo;

    // Only JSON POSTs: a cross-site form or simple request can't send this content type without a CORS preflight.
    @POST
    @Blocking
    @Consumes(MediaType.APPLICATION_JSON)
    @Produces("application/x-ndjson")
    @RestStreamElementType(MediaType.APPLICATION_JSON)
    public Multi<AskEvent> ask(AskRequest request) {
        validate(request);
        return claude.run(request);
    }

    @GET
    @Path("/status")
    public ClaudeRunner.Status status() {
        return claude.status();
    }

    private void validate(AskRequest request) {
        if (request == null || request.question() == null || request.question().isBlank()) {
            throw new BadRequestException("Missing question");
        }
        if (request.question().length() > MAX_QUESTION) {
            throw new BadRequestException("Question is longer than " + MAX_QUESTION + " characters");
        }
        if (request.sessionId() != null && !UUID.matcher(request.sessionId()).matches()) {
            throw new BadRequestException("Invalid session id");
        }
        AskContext ctx = request.context();
        if (ctx == null) {
            throw new BadRequestException("Missing context");
        }
        repo.resolve(ctx.base());
        if (!CompareResource.WORKTREE.equals(ctx.head())) {
            repo.resolve(ctx.head());
        }
        if (ctx.mergeBase() == null || !SHA.matcher(ctx.mergeBase()).matches()) {
            throw new BadRequestException("Invalid merge base");
        }
        if (ctx.path() != null) {
            repo.repoPath(ctx.path());
            if (!"old".equals(ctx.side()) && !"new".equals(ctx.side())) {
                throw new BadRequestException("Invalid side: " + ctx.side());
            }
            if (ctx.startLine() == null || ctx.endLine() == null || ctx.startLine() < 1
                    || ctx.endLine() < ctx.startLine()) {
                throw new BadRequestException("Invalid line range");
            }
            if (ctx.lines() == null || ctx.lines().isEmpty() || ctx.lines().size() > MAX_LINES
                    || ctx.lines().stream().mapToInt(line -> line == null ? 0 : line.length()).sum() > MAX_LINES_CHARS) {
                throw new BadRequestException("Select between 1 and " + MAX_LINES + " lines");
            }
        }
    }

    /**
     * What the question is about. {@code path} to {@code lines} are null for whole-change threads; {@code side} is
     * {@code old} or {@code new}; {@code lines} are diff lines with their {@code +}/{@code -}/space prefix.
     */
    @RegisterForReflection
    public record AskContext(String base, String head, String mergeBase, String path, String side, Integer startLine,
            Integer endLine, List<String> lines) {
    }

    @RegisterForReflection
    public record AskRequest(String question, String sessionId, AskContext context) {
    }

    /**
     * One streamed event; {@code type} is text, session, tool, done (with the answer's cost and token usage) or error
     * (whose message is in {@code text}).
     */
    @RegisterForReflection
    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record AskEvent(String type, String text, String sessionId, String tool, String target, Double costUsd,
            Usage usage) {

        public static AskEvent text(String text) {
            return new AskEvent("text", text, null, null, null, null, null);
        }

        public static AskEvent session(String sessionId) {
            return new AskEvent("session", null, sessionId, null, null, null, null);
        }

        public static AskEvent tool(String name, String target) {
            return new AskEvent("tool", null, null, name, target, null, null);
        }

        public static AskEvent done(Double costUsd) {
            return done(costUsd, null);
        }

        public static AskEvent done(Double costUsd, Usage usage) {
            return new AskEvent("done", null, null, null, null, costUsd, usage);
        }

        public static AskEvent error(String message) {
            return new AskEvent("error", message, null, null, null, null, null);
        }
    }

    /**
     * Tokens one answer used, as Claude Code reports them. Input is split three ways: {@code inputTokens} not cached,
     * {@code cacheReadTokens} read from the prompt cache, {@code cacheCreationTokens} written to it.
     */
    @RegisterForReflection
    public record Usage(long inputTokens, long outputTokens, long cacheReadTokens, long cacheCreationTokens) {
    }
}
