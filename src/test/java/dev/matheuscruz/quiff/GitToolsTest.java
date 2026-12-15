package dev.matheuscruz.quiff;

import static io.restassured.RestAssured.given;
import static org.hamcrest.Matchers.hasItems;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.nio.file.Files;
import java.nio.file.Path;

import jakarta.inject.Inject;

import org.junit.jupiter.api.Test;

import io.quarkus.test.common.WithTestResource;
import io.quarkus.test.junit.QuarkusTest;
import io.restassured.http.ContentType;

@QuarkusTest
@WithTestResource(TempRepoResource.class)
class GitToolsTest {

    @Inject
    GitTools tools;

    @Test
    void log_lists_commits_for_a_path() {
        String log = tools.git_log("feature.txt", "feature", null);
        assertTrue(log.contains("add feature"), log);
        assertFalse(log.contains("initial"), log);
    }

    @Test
    void show_prints_a_commit_patch() {
        String show = tools.git_show("feature");
        assertTrue(show.contains("+feature"), show);
    }

    @Test
    void blame_works_on_the_working_tree_and_a_ref() {
        String worktree = tools.git_blame("app.txt", 2, 2, "WORKTREE");
        assertTrue(worktree.contains("two staged"), worktree);
        String main = tools.git_blame("app.txt", 2, 2, "main");
        assertTrue(main.contains("two"), main);
        assertFalse(main.contains("staged"), main);
    }

    @Test
    void diff_covers_the_compared_range() {
        String all = tools.git_diff("main", "WORKTREE", null);
        assertTrue(all.contains("+two staged"), all);
        assertTrue(all.contains("new.txt"), all);
        String untracked = tools.git_diff("main", "WORKTREE", "new.txt");
        assertTrue(untracked.contains("+untracked"), untracked);
        assertFalse(untracked.contains("app.txt"), untracked);
        String dir = tools.git_diff("main", "WORKTREE", "sub");
        assertTrue(dir.contains("+nested"), dir);
        assertFalse(dir.contains("new.txt"), dir);
        String app = tools.git_diff("main", "feature", "app.txt");
        assertFalse(app.contains("feature.txt"), app);
    }

    @Test
    void hostile_arguments_return_errors_and_write_nothing() {
        Path pwn = Path.of("/tmp/quiff-pwn");
        for (String result : new String[] {
                tools.git_log(null, "--output=/tmp/quiff-pwn", null),
                tools.git_log("../../etc/passwd", null, null),
                tools.git_show("-c"),
                tools.git_show("HEAD~1"),
                tools.git_blame("../../etc/passwd", null, null, null),
                tools.git_blame("app.txt", 3, 1, null),
                tools.git_blame("app.txt", null, null, "--output=/tmp/quiff-pwn"),
                tools.git_diff("main", "HEAD~1;rm", null),
                tools.git_diff("main", "WORKTREE", "/etc/hosts") }) {
            assertTrue(result.startsWith("Error:"), result);
        }
        assertFalse(Files.exists(pwn));
    }

    @Test
    void max_count_is_capped() {
        String log = tools.git_log(null, "feature", 10_000);
        assertFalse(log.startsWith("Error:"), log);
        assertTrue(log.contains("initial"), log);
    }

    @Test
    void long_output_is_truncated() {
        String capped = GitTools.cap("x".repeat(150_000));
        assertTrue(capped.endsWith("[output truncated]"));
        assertTrue(capped.length() <= 100_000 + "\n[output truncated]".length());
        assertEquals("short", GitTools.cap("short"));
    }

    @Test
    void mcp_endpoint_lists_the_tools() {
        String session = given().contentType(ContentType.JSON).accept("application/json, text/event-stream")
                .body("""
                        {"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18",\
                        "capabilities":{},"clientInfo":{"name":"test","version":"1"}}}""")
                .post("/mcp").then().statusCode(200).extract().header("Mcp-Session-Id");
        given().contentType(ContentType.JSON).accept("application/json, text/event-stream")
                .header("Mcp-Session-Id", session)
                .body("{\"jsonrpc\":\"2.0\",\"method\":\"notifications/initialized\"}")
                .post("/mcp").then().statusCode(202);
        given().contentType(ContentType.JSON).accept("application/json, text/event-stream")
                .header("Mcp-Session-Id", session)
                .body("{\"jsonrpc\":\"2.0\",\"id\":2,\"method\":\"tools/list\"}")
                .post("/mcp").then().statusCode(200)
                .body("result.tools.name", hasItems("git_log", "git_show", "git_blame", "git_diff"));
    }
}
