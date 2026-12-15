package dev.matheuscruz.quiff;

import java.util.ArrayList;
import java.util.List;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

import dev.matheuscruz.quiff.AskResource.AskEvent;

/** Turns Claude Code's {@code stream-json} output, one line at a time, into the events quiff streams to the page. */
final class ClaudeEvents {

    private static final ObjectMapper JSON = new ObjectMapper();
    private static final String QUIFF_TOOL_PREFIX = "mcp__quiff__";
    private static final List<String> TARGET_FIELDS = List.of("file_path", "pattern", "path", "commit", "ref");

    private ClaudeEvents() {
    }

    static List<AskEvent> parse(String line) {
        JsonNode node;
        try {
            node = JSON.readTree(line);
        } catch (Exception e) {
            return List.of();
        }
        if (node == null || !node.isObject()) {
            return List.of();
        }
        switch (node.path("type").asText()) {
            case "system":
                if ("init".equals(node.path("subtype").asText()) && node.hasNonNull("session_id")) {
                    return List.of(AskEvent.session(node.get("session_id").asText()));
                }
                return List.of();
            case "stream_event":
                JsonNode delta = node.path("event").path("delta");
                if ("content_block_delta".equals(node.path("event").path("type").asText())
                        && "text_delta".equals(delta.path("type").asText())) {
                    return List.of(AskEvent.text(delta.path("text").asText()));
                }
                return List.of();
            case "assistant":
                // Text already arrived as deltas; only tool calls are new here.
                List<AskEvent> tools = new ArrayList<>();
                for (JsonNode block : node.path("message").path("content")) {
                    if ("tool_use".equals(block.path("type").asText())) {
                        String name = block.path("name").asText();
                        if (name.startsWith(QUIFF_TOOL_PREFIX)) {
                            name = name.substring(QUIFF_TOOL_PREFIX.length());
                        }
                        tools.add(AskEvent.tool(name, target(block.path("input"))));
                    }
                }
                return tools;
            case "result":
                if (node.path("is_error").asBoolean(false)) {
                    String message = node.path("result").asText("");
                    return List.of(AskEvent.error(message.isBlank() ? "Claude failed: " + node.path("subtype").asText()
                            : message));
                }
                JsonNode cost = node.get("total_cost_usd");
                return List.of(AskEvent.done(cost != null && cost.isNumber() ? cost.asDouble() : null,
                        usage(node.get("usage"))));
            default:
                return List.of();
        }
    }

    private static AskResource.Usage usage(JsonNode usage) {
        if (usage == null || !usage.isObject()) {
            return null;
        }
        return new AskResource.Usage(usage.path("input_tokens").asLong(0), usage.path("output_tokens").asLong(0),
                usage.path("cache_read_input_tokens").asLong(0), usage.path("cache_creation_input_tokens").asLong(0));
    }

    private static String target(JsonNode input) {
        for (String field : TARGET_FIELDS) {
            JsonNode value = input.get(field);
            if (value != null && value.isValueNode() && !value.asText().isEmpty()) {
                return value.asText();
            }
        }
        return "";
    }
}
