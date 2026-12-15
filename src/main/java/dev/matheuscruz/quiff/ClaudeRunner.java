package dev.matheuscruz.quiff;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

import jakarta.enterprise.context.ApplicationScoped;
import jakarta.inject.Inject;
import jakarta.ws.rs.WebApplicationException;
import jakarta.ws.rs.core.MediaType;
import jakarta.ws.rs.core.Response;

import org.eclipse.microprofile.config.ConfigProvider;
import org.eclipse.microprofile.config.inject.ConfigProperty;

import dev.matheuscruz.quiff.AskResource.AskEvent;
import dev.matheuscruz.quiff.AskResource.AskRequest;
import io.quarkus.runtime.LaunchMode;
import io.quarkus.runtime.annotations.RegisterForReflection;
import io.smallrye.mutiny.Multi;
import io.smallrye.mutiny.infrastructure.Infrastructure;
import io.smallrye.mutiny.subscription.MultiEmitter;

/**
 * Runs Claude Code ({@code claude -p}) in the repository, read-only and isolated from the user's Claude Code
 * settings, and streams its answer. Started without a shell; the question goes on stdin, never as an argument.
 */
@ApplicationScoped
public class ClaudeRunner {

    static final List<String> TOOLS = List.of("Read", "Grep", "Glob");
    static final List<String> GIT_TOOLS = List.of("mcp__quiff__git_log", "mcp__quiff__git_show",
            "mcp__quiff__git_blame", "mcp__quiff__git_diff");
    private static final int STDERR_TAIL = 2000;

    private final String command;
    private final Semaphore permits;
    private final Git git;
    private volatile Status status;

    @Inject
    public ClaudeRunner(@ConfigProperty(name = "quiff.claude.command", defaultValue = "claude") String command,
            @ConfigProperty(name = "quiff.claude.max-concurrent", defaultValue = "3") int maxConcurrent, Git git) {
        this.command = command;
        this.permits = new Semaphore(maxConcurrent);
        this.git = git;
    }

    /** The full command line for a question; a follow-up also resumes its session. */
    List<String> command(AskRequest req, String mcpUrl) {
        List<String> allowed = new ArrayList<>(TOOLS);
        allowed.addAll(GIT_TOOLS);
        List<String> cmd = new ArrayList<>(List.of(command, "-p",
                "--output-format", "stream-json", "--verbose", "--include-partial-messages",
                "--restricted", "--strict-mcp-config",
                "--tools", String.join(",", TOOLS),
                "--mcp-config", "{\"mcpServers\":{\"quiff\":{\"type\":\"http\",\"url\":\"" + mcpUrl + "\"}}}",
                "--allowedTools", String.join(",", allowed)));
        // The CLI builds the system prompt from each run's flags, so a resumed run needs it again.
        cmd.add("--append-system-prompt");
        cmd.add(AskPrompt.systemPrompt(req.context()));
        if (req.sessionId() != null) {
            cmd.add("--resume");
            cmd.add(req.sessionId());
        }
        return cmd;
    }

    /** Streams Claude's answer. Fails with 429 right away when too many runs are going on. */
    public Multi<AskEvent> run(AskRequest req) {
        if (!permits.tryAcquire()) {
            throw new WebApplicationException(Response.status(429).type(MediaType.TEXT_PLAIN)
                    .entity("Claude is already answering too many questions; try again in a moment.").build());
        }
        AtomicBoolean released = new AtomicBoolean();
        Runnable release = () -> {
            if (released.compareAndSet(false, true)) {
                permits.release();
            }
        };
        List<String> cmd = command(req, mcpUrl());
        String message = AskPrompt.message(req.question(), req.context(), req.sessionId() != null);
        return Multi.createFrom().<AskEvent> emitter(emitter -> {
            Process process;
            try {
                process = new ProcessBuilder(cmd).directory(git.repo().toFile()).start();
            } catch (IOException e) {
                release.run();
                emitter.emit(AskEvent.error("Could not start Claude Code (" + command + "): " + e.getMessage()));
                emitter.complete();
                return;
            }
            emitter.onTermination(() -> {
                // Closing the thread, Stop, or leaving the page: don't let Claude keep working (and spending).
                process.descendants().forEach(ProcessHandle::destroyForcibly);
                process.destroyForcibly();
                release.run();
            });
            Infrastructure.getDefaultWorkerPool().execute(() -> stream(process, message, emitter));
        });
    }

    private void stream(Process process, String message, MultiEmitter<? super AskEvent> emitter) {
        CompletableFuture<String> stderr = CompletableFuture.supplyAsync(() -> tail(process.getErrorStream()),
                Infrastructure.getDefaultWorkerPool());
        boolean finished = false;
        try {
            try (OutputStream stdin = process.getOutputStream()) {
                stdin.write(message.getBytes(StandardCharsets.UTF_8));
            } catch (IOException e) {
                // Claude exited before reading its stdin; its exit code and stderr say why.
            }
            try (BufferedReader out = new BufferedReader(
                    new InputStreamReader(process.getInputStream(), StandardCharsets.UTF_8))) {
                String line;
                while ((line = out.readLine()) != null && !emitter.isCancelled()) {
                    for (AskEvent event : ClaudeEvents.parse(line)) {
                        finished |= event.type().equals("done") || event.type().equals("error");
                        emitter.emit(event);
                    }
                }
            }
            if (!emitter.isCancelled() && !finished) {
                int code = process.waitFor();
                String err = stderr.get(5, TimeUnit.SECONDS).strip();
                emitter.emit(AskEvent.error("Claude exited with code " + code + (err.isEmpty() ? "" : ": " + err)));
            }
        } catch (Exception e) {
            if (!emitter.isCancelled()) {
                emitter.emit(AskEvent.error("Claude failed: " + e.getMessage()));
            }
        } finally {
            emitter.complete();
        }
    }

    private static String tail(InputStream in) {
        try (in) {
            String all = new String(in.readAllBytes(), StandardCharsets.UTF_8);
            return all.length() <= STDERR_TAIL ? all : all.substring(all.length() - STDERR_TAIL);
        } catch (IOException e) {
            return "";
        }
    }

    private static String mcpUrl() {
        String key = LaunchMode.current() == LaunchMode.TEST ? "quarkus.http.test-port" : "quarkus.http.port";
        int port = ConfigProvider.getConfig().getOptionalValue(key, Integer.class).orElse(8790);
        return "http://localhost:" + port + "/mcp";
    }

    /** Whether the CLI can be started; checked once, since installing it means restarting quiff anyway. */
    public Status status() {
        Status current = status;
        if (current == null) {
            current = status = check(command);
        }
        return current;
    }

    static Status check(String command) {
        try {
            Process process = new ProcessBuilder(command, "--version").redirectErrorStream(true).start();
            process.getOutputStream().close();
            CompletableFuture<String> output = CompletableFuture.supplyAsync(() -> tail(process.getInputStream()));
            if (!process.waitFor(5, TimeUnit.SECONDS)) {
                process.destroyForcibly();
                return new Status(false, "`" + command + " --version` did not answer within 5 seconds.");
            }
            if (process.exitValue() != 0) {
                return new Status(false, "`" + command + " --version` failed: " + output.get().strip());
            }
            return new Status(true, "Claude Code " + output.get().strip());
        } catch (IOException e) {
            return new Status(false, "Claude Code CLI not found (`" + command
                    + "`). Install it and log in to ask Claude about this change.");
        } catch (Exception e) {
            return new Status(false, "Could not check `" + command + "`: " + e.getMessage());
        }
    }

    @RegisterForReflection
    public record Status(boolean available, String message) {
    }
}
