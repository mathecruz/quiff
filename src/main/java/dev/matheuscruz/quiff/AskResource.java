package dev.matheuscruz.quiff;

import java.util.List;

import io.quarkus.runtime.annotations.RegisterForReflection;

public class AskResource {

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

    /** One streamed event; {@code type} is text, session, tool, done or error (whose message is in {@code text}). */
    @RegisterForReflection
    public record AskEvent(String type, String text, String sessionId, String tool, String target, Double costUsd) {

        public static AskEvent text(String text) {
            return new AskEvent("text", text, null, null, null, null);
        }

        public static AskEvent session(String sessionId) {
            return new AskEvent("session", null, sessionId, null, null, null);
        }

        public static AskEvent tool(String name, String target) {
            return new AskEvent("tool", null, null, name, target, null);
        }

        public static AskEvent done(Double costUsd) {
            return new AskEvent("done", null, null, null, null, costUsd);
        }

        public static AskEvent error(String message) {
            return new AskEvent("error", message, null, null, null, null);
        }
    }
}
