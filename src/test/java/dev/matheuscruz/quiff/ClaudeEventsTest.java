package dev.matheuscruz.quiff;

import static org.junit.jupiter.api.Assertions.assertEquals;

import java.util.List;

import org.junit.jupiter.api.Test;

import dev.matheuscruz.quiff.AskResource.AskEvent;

class ClaudeEventsTest {

    // Trimmed lines captured from `claude -p --output-format stream-json --verbose --include-partial-messages`.
    static final String INIT = """
            {"type":"system","subtype":"init","cwd":"/tmp","session_id":"abc","tools":["Read"],"mcp_servers":[]}""";
    static final String STATUS = """
            {"type":"system","subtype":"status","status":"requesting","session_id":"abc"}""";
    static final String DELTA = """
            {"type":"stream_event","event":{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Hel"}},"session_id":"abc"}""";
    static final String JSON_DELTA = """
            {"type":"stream_event","event":{"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"{"}},"session_id":"abc"}""";
    static final String ASSISTANT_TEXT = """
            {"type":"assistant","message":{"role":"assistant","content":[{"type":"text","text":"Hello"}]},"session_id":"abc"}""";
    static final String SUCCESS = """
            {"type":"result","subtype":"success","is_error":false,"result":"Hello","session_id":"abc","total_cost_usd":0.01}""";

    static String toolUse(String name, String input) {
        return """
                {"type":"assistant","message":{"role":"assistant","content":[{"type":"tool_use","id":"t1","name":"%s","input":%s}]},"session_id":"abc"}"""
                .formatted(name, input);
    }

    @Test
    void init_line_yields_session_event() {
        assertEquals(List.of(AskEvent.session("abc")), ClaudeEvents.parse(INIT));
        assertEquals(List.of(), ClaudeEvents.parse(STATUS));
    }

    @Test
    void text_delta_yields_text_event() {
        assertEquals(List.of(AskEvent.text("Hel")), ClaudeEvents.parse(DELTA));
        assertEquals(List.of(), ClaudeEvents.parse(JSON_DELTA));
    }

    @Test
    void assistant_tool_use_yields_tool_event_with_target() {
        assertEquals(List.of(AskEvent.tool("Read", "src/A.java")),
                ClaudeEvents.parse(toolUse("Read", "{\"file_path\":\"src/A.java\"}")));
        assertEquals(List.of(AskEvent.tool("Grep", "foo")),
                ClaudeEvents.parse(toolUse("Grep", "{\"pattern\":\"foo\",\"path\":\"src\"}")));
        assertEquals(List.of(AskEvent.tool("git_log", "a.txt")),
                ClaudeEvents.parse(toolUse("mcp__quiff__git_log", "{\"path\":\"a.txt\"}")));
        assertEquals(List.of(AskEvent.tool("git_diff", "")),
                ClaudeEvents.parse(toolUse("mcp__quiff__git_diff", "{\"base\":\"main\"}")));
    }

    @Test
    void assistant_text_blocks_are_ignored() {
        assertEquals(List.of(), ClaudeEvents.parse(ASSISTANT_TEXT));
    }

    @Test
    void success_result_yields_done_with_cost() {
        assertEquals(List.of(AskEvent.done(0.01)), ClaudeEvents.parse(SUCCESS));
    }

    @Test
    void success_result_carries_token_usage() {
        assertEquals(List.of(AskEvent.done(0.05, new AskResource.Usage(12, 640, 9800, 2500))), ClaudeEvents.parse("""
                {"type":"result","subtype":"success","is_error":false,"result":"Hi","total_cost_usd":0.05,\
                "usage":{"input_tokens":12,"cache_creation_input_tokens":2500,"cache_read_input_tokens":9800,\
                "output_tokens":640,"server_tool_use":{"web_search_requests":0}}}"""));
    }

    @Test
    void error_result_yields_error() {
        assertEquals(List.of(AskEvent.error("boom")), ClaudeEvents.parse("""
                {"type":"result","subtype":"error_during_execution","is_error":true,"result":"boom","session_id":"abc"}"""));
    }

    @Test
    void unknown_or_invalid_lines_are_ignored() {
        assertEquals(List.of(), ClaudeEvents.parse("""
                {"type":"user","message":{"role":"user","content":[]}}"""));
        assertEquals(List.of(), ClaudeEvents.parse("not json"));
        assertEquals(List.of(), ClaudeEvents.parse(""));
    }
}
