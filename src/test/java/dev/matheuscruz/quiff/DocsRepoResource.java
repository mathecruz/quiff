package dev.matheuscruz.quiff;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import io.quarkus.test.common.QuarkusTestResourceLifecycleManager;

/**
 * A repository of documentation files for saving tests: Markdown, AsciiDoc with CRLF, a Java file, a symlink to a
 * Markdown file outside the repository, and a file to empty.
 */
public class DocsRepoResource implements QuarkusTestResourceLifecycleManager {

    static Path repo;
    static Path outside;

    @Override
    public Map<String, String> start() {
        try {
            repo = Files.createTempDirectory("quiff-docs").toRealPath();
            outside = Files.createTempDirectory("quiff-outside").toRealPath();
            git("init", "-b", "main");
            Files.createDirectories(repo.resolve("docs"));
            Files.writeString(repo.resolve("docs/guide.md"), "# Guide\n\nHello\n");
            Files.writeString(repo.resolve("crlf.adoc"), "= T\r\n\r\nLine\r\n");
            Files.writeString(repo.resolve("Hello.java"), "class Hello {}\n");
            Files.writeString(repo.resolve("empty.md"), "x\n");
            Files.writeString(outside.resolve("secret.md"), "secret\n");
            Files.createSymbolicLink(repo.resolve("link.md"), outside.resolve("secret.md"));
            git("add", ".");
            git("commit", "-m", "docs");
            return Map.of("quiff.repo", repo.toString());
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
        for (Path dir : new Path[] { repo, outside }) {
            if (dir == null) {
                continue;
            }
            try (var paths = Files.walk(dir)) {
                paths.sorted((a, b) -> b.compareTo(a)).forEach(p -> p.toFile().delete());
            } catch (IOException e) {
                // Temp directories; nothing to do.
            }
        }
    }
}
