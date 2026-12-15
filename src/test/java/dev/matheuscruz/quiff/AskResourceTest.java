package dev.matheuscruz.quiff;

import static io.restassured.RestAssured.given;
import static org.hamcrest.Matchers.is;
import static org.hamcrest.Matchers.not;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Map;

import org.eclipse.microprofile.config.inject.ConfigProperty;
import org.junit.jupiter.api.Test;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

import io.quarkus.test.common.WithTestResource;
import io.quarkus.test.junit.QuarkusTest;
import io.restassured.RestAssured;
import io.restassured.http.ContentType;

@QuarkusTest
@WithTestResource(TempRepoResource.class)
class AskResourceTest {

    static final ObjectMapper JSON = new ObjectMapper();
    static final String SESSION = "6f1c2d3e-4a5b-4c6d-8e9f-0a1b2c3d4e5f";

    @ConfigProperty(name = "quiff.claude.command")
    String command;

    @ConfigProperty(name = "quiff.claude.max-concurrent")
    int maxConcurrent;

    String mergeBase() {
        return given().queryParam("base", "main").get("/api/compare").then().extract().path("mergeBase");
    }

    String body(String question, String sessionId, Map<String, Object> extra) throws Exception {
        Map<String, Object> context = new java.util.HashMap<>(Map.of("base", "main", "head", "WORKTREE",
                "mergeBase", mergeBase()));
        context.putAll(extra);
        Map<String, Object> request = new java.util.HashMap<>(Map.of("question", question, "context", context));
        if (sessionId != null) {
            request.put("sessionId", sessionId);
        }
        return JSON.writeValueAsString(request);
    }

    List<JsonNode> ask(String body) throws Exception {
        String response = given().contentType(ContentType.JSON).body(body).post("/api/ask").then().statusCode(200)
                .extract().asString();
        List<JsonNode> events = new ArrayList<>();
        for (String line : response.split("\n")) {
            if (!line.isBlank()) {
                events.add(JSON.readTree(line));
            }
        }
        return events;
    }

    List<String> args() throws Exception {
        String raw = Files.readString(Path.of(command).resolveSibling("claude-args"));
        return Arrays.asList(raw.split("\0"));
    }

    String stdin() throws Exception {
        return Files.readString(Path.of(command).resolveSibling("claude-stdin"));
    }

    @Test
    void ask_streams_events_from_claude() throws Exception {
        List<JsonNode> events = ask(body("What changed?", null, Map.of()));
        assertEquals(List.of("session", "text", "text", "tool", "done"), events.stream().map(e -> e.get("type").asText()).toList());
        assertFalse(events.get(0).has("text"), "null fields are left out");
        assertEquals("Hel", events.get(1).get("text").asText());
        assertEquals("lo", events.get(2).get("text").asText());
        assertEquals("app.txt", events.get(3).get("target").asText());
        assertEquals(0.02, events.get(4).get("costUsd").asDouble());
        assertEquals(30, events.get(4).get("usage").get("outputTokens").asInt());
    }

    @Test
    void first_question_isolates_claude_and_sends_question_on_stdin() throws Exception {
        ask(body("What is unique-question-7?", null, Map.of()));
        List<String> args = args();
        for (String flag : List.of("-p", "--restricted", "--strict-mcp-config", "--append-system-prompt")) {
            assertTrue(args.contains(flag), flag + " in " + args);
        }
        assertEquals("Read,Grep,Glob", args.get(args.indexOf("--tools") + 1));
        assertTrue(args.get(args.indexOf("--allowedTools") + 1).contains("mcp__quiff__git_diff"));
        assertTrue(args.get(args.indexOf("--mcp-config") + 1).contains("/mcp"));
        assertEquals("stream-json", args.get(args.indexOf("--output-format") + 1));
        for (String forbidden : List.of("--bare", "--model", "--dangerously-skip-permissions", "--resume")) {
            assertFalse(args.contains(forbidden), forbidden);
        }
        assertTrue(args.stream().noneMatch(a -> a.contains("unique-question-7")));
        assertTrue(stdin().endsWith("What is unique-question-7?"));
    }

    @Test
    void follow_up_resumes_the_session_and_keeps_the_system_prompt() throws Exception {
        ask(body("And then?", SESSION, Map.of()));
        List<String> args = args();
        assertEquals(SESSION, args.get(args.indexOf("--resume") + 1));
        // The CLI builds the system prompt from each run's flags; a resumed run needs it again.
        assertTrue(args.contains("--append-system-prompt"));
        assertEquals("And then?", stdin());
    }

    @Test
    void line_question_sends_the_lines() throws Exception {
        ask(body("Why?", null, Map.of("path", "app.txt", "side", "new", "startLine", 2, "endLine", 2,
                "lines", List.of("+two staged"))));
        assertTrue(stdin().contains("+two staged"));
        assertTrue(stdin().contains("app.txt"));
    }

    @Test
    void question_starting_with_a_dash_is_not_a_flag() throws Exception {
        ask(body("--help me", null, Map.of()));
        assertFalse(args().contains("--help me"));
        assertTrue(stdin().endsWith("--help me"));
    }

    @Test
    void claude_failure_becomes_an_error_event() throws Exception {
        List<JsonNode> events = ask(body("FAIL please", null, Map.of()));
        JsonNode last = events.get(events.size() - 1);
        assertEquals("error", last.get("type").asText());
        assertTrue(last.get("text").asText().contains("oops"), last.toString());
    }

    @Test
    void invalid_requests_are_rejected() throws Exception {
        List<String> bodies = List.of(
                body(" ", null, Map.of()),
                body("x".repeat(10_001), null, Map.of()),
                body("q", "x", Map.of()),
                body("q", null, Map.of("base", "--output=/x")),
                body("q", null, Map.of("head", "HEAD~1")),
                body("q", null, Map.of("mergeBase", "abc")),
                body("q", null, Map.of("path", "../outside.txt", "side", "new", "startLine", 1, "endLine", 1,
                        "lines", List.of("+x"))),
                body("q", null, Map.of("path", "app.txt", "side", "both", "startLine", 1, "endLine", 1,
                        "lines", List.of("+x"))),
                body("q", null, Map.of("path", "app.txt", "side", "new", "startLine", 1, "endLine", 501,
                        "lines", Collections.nCopies(501, "+x"))),
                "{\"question\":\"q\"}");
        for (String body : bodies) {
            given().contentType(ContentType.JSON).body(body).post("/api/ask").then().statusCode(400);
        }
        given().contentType(ContentType.TEXT).body(body("q", null, Map.of())).post("/api/ask").then().statusCode(415);
    }

    @Test
    void foreign_origin_is_forbidden() throws Exception {
        given().header("Origin", "https://evil.example").contentType(ContentType.JSON).body(body("q", null, Map.of()))
                .post("/api/ask").then().statusCode(403);
        given().header("Origin", "https://evil.example").get("/api/ask/status").then().statusCode(403);
        given().header("Origin", "https://evil.example").contentType(ContentType.JSON).body("{}").post("/mcp").then()
                .statusCode(403);
        given().header("Origin", "http://localhost:" + RestAssured.port).get("/api/ask/status").then().statusCode(200);
        given().header("Origin", "http://127.0.0.1:" + RestAssured.port).get("/api/ask/status").then().statusCode(200);
        given().header("Origin", "https://evil.example").get("/api/refs").then().statusCode(200);
    }

    @Test
    void status_reports_available_with_the_fake_command() {
        given().get("/api/ask/status").then().statusCode(200).body("available", is(true));
    }

    @Test
    void status_reports_unavailable_when_command_missing() {
        ClaudeRunner.Status status = ClaudeRunner.check("/nonexistent/claude");
        assertFalse(status.available());
        assertTrue(status.message().contains("/nonexistent/claude"), status.message());
    }

    HttpURLConnection openSlow() throws Exception {
        HttpURLConnection connection = (HttpURLConnection) URI.create("http://localhost:" + RestAssured.port + "/api/ask")
                .toURL().openConnection();
        connection.setRequestMethod("POST");
        connection.setDoOutput(true);
        connection.setRequestProperty("Content-Type", "application/json");
        try (OutputStream out = connection.getOutputStream()) {
            out.write(body("SLOW", null, Map.of()).getBytes(StandardCharsets.UTF_8));
        }
        assertEquals(200, connection.getResponseCode());
        BufferedReader reader = new BufferedReader(new InputStreamReader(connection.getInputStream()));
        assertTrue(reader.readLine().contains("session"));
        return connection;
    }

    boolean fakeClaudeRunning() {
        return ProcessHandle.allProcesses()
                .anyMatch(p -> p.info().commandLine().map(c -> c.contains(command)).orElse(false));
    }

    void awaitNoFakeClaude() throws InterruptedException {
        for (int i = 0; i < 50 && fakeClaudeRunning(); i++) {
            Thread.sleep(100);
        }
        assertFalse(fakeClaudeRunning(), "fake claude still running");
    }

    @Test
    void cancelling_the_stream_kills_the_process() throws Exception {
        HttpURLConnection connection = openSlow();
        assertTrue(fakeClaudeRunning());
        connection.disconnect();
        awaitNoFakeClaude();
        for (int i = 0; i < maxConcurrent + 1; i++) {
            ask(body("fine", null, Map.of()));
        }
    }

    @Test
    void too_many_concurrent_runs_get_429() throws Exception {
        List<HttpURLConnection> open = new ArrayList<>();
        try {
            for (int i = 0; i < maxConcurrent; i++) {
                open.add(openSlow());
            }
            given().contentType(ContentType.JSON).body(body("one more", null, Map.of())).post("/api/ask").then()
                    .statusCode(429).body(not(""));
        } finally {
            open.forEach(HttpURLConnection::disconnect);
            awaitNoFakeClaude();
        }
    }
}
