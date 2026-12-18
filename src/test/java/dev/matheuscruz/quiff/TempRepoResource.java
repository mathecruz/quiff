package dev.matheuscruz.quiff;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import io.quarkus.test.common.QuarkusTestResourceLifecycleManager;

/**
 * Repo layout: main has one commit (a text file and a small binary image); "feature" adds a commit on top; the working tree (on feature) has a
 * staged edit, an unstaged edit and an untracked file.
 */
public class TempRepoResource implements QuarkusTestResourceLifecycleManager {

    /** PNG signature plus bytes that are not valid UTF-8, to check that /api/raw keeps them intact. */
    static final byte[] IMAGE = { (byte) 0x89, 'P', 'N', 'G', '\r', '\n', 0x1a, '\n', 0, (byte) 0xff, (byte) 0xfe };

    /**
     * Stands in for the Claude Code CLI: saves its arguments (NUL-separated) to {@code claude-args} and its stdin to
     * {@code claude-stdin} next to itself, then prints canned stream-json. A question containing FAIL makes it fail;
     * SLOW makes it hang after the first line.
     */
    static final String FAKE_CLAUDE = """
            #!/bin/bash
            if [ "$1" = "--version" ]; then echo "fake 1.0"; exit 0; fi
            dir="$(cd "$(dirname "$0")" && pwd)"
            printf '%s\\0' "$@" > "$dir/claude-args"
            cat > "$dir/claude-stdin"
            echo '{"type":"system","subtype":"init","session_id":"11111111-2222-3333-4444-555555555555"}'
            if grep -q FAIL "$dir/claude-stdin"; then echo oops >&2; exit 2; fi
            if grep -q SLOW "$dir/claude-stdin"; then sleep 30; exit 0; fi
            echo '{"type":"stream_event","event":{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Hel"}}}'
            echo '{"type":"stream_event","event":{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"lo"}}}'
            echo '{"type":"assistant","message":{"content":[{"type":"tool_use","id":"t1","name":"Read","input":{"file_path":"app.txt"}}]}}'
            echo '{"type":"result","subtype":"success","is_error":false,"result":"Hello","total_cost_usd":0.02,"usage":{"input_tokens":5,"cache_creation_input_tokens":100,"cache_read_input_tokens":2000,"output_tokens":30}}'
            """;

    private Path repo;
    private Path claudeDir;

    @Override
    public Map<String, String> start() {
        try {
            repo = Files.createTempDirectory("quiff-test");
            git("init", "-b", "main");
            Files.writeString(repo.resolve("app.txt"), "one\ntwo\n");
            Files.write(repo.resolve("logo.png"), IMAGE);
            git("add", ".");
            git("commit", "-m", "initial");

            git("switch", "-c", "feature");
            Files.writeString(repo.resolve("feature.txt"), "feature\n");
            git("add", ".");
            git("commit", "-m", "add feature");
            // Git allows '#' in branch names, as in "user/Fix_#123".
            git("branch", "fix/#12");

            Files.writeString(repo.resolve("app.txt"), "one\ntwo staged\n");
            git("add", "app.txt");
            Files.writeString(repo.resolve("feature.txt"), "feature unstaged\n");
            Files.writeString(repo.resolve("new.txt"), "untracked\n");
            Files.createDirectories(repo.resolve("sub"));
            Files.writeString(repo.resolve("sub/nested.txt"), "nested\n");

            claudeDir = Files.createTempDirectory("quiff-claude");
            Path fake = claudeDir.resolve("fake-claude");
            Files.writeString(fake, FAKE_CLAUDE);
            fake.toFile().setExecutable(true);
            return Map.of("quiff.repo", repo.toString(), "quiff.claude.command", fake.toString());
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    private void git(String... args) throws IOException, InterruptedException {
        List<String> command = new ArrayList<>(List.of("git", "-C", repo.toString(),
                "-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false"));
        command.addAll(List.of(args));
        Process process = new ProcessBuilder(command).redirectErrorStream(true).start();
        String output = new String(process.getInputStream().readAllBytes());
        if (process.waitFor() != 0) {
            throw new IllegalStateException(String.join(" ", command) + ": " + output);
        }
    }

    @Override
    public void stop() {
        delete(repo);
        delete(claudeDir);
    }

    private static void delete(Path dir) {
        if (dir != null) {
            try (var paths = Files.walk(dir)) {
                paths.sorted((a, b) -> b.compareTo(a)).forEach(p -> p.toFile().delete());
            } catch (IOException ignored) {
                // temp dir; best effort
            }
        }
    }
}
