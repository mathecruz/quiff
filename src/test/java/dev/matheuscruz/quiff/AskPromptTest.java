package dev.matheuscruz.quiff;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.List;

import org.junit.jupiter.api.Test;

import dev.matheuscruz.quiff.AskResource.AskContext;

class AskPromptTest {

    static final String MERGE_BASE = "0123456789abcdef0123456789abcdef01234567";
    static final AskContext CHANGE = new AskContext("main", "WORKTREE", MERGE_BASE, null, null, null, null, null);
    static final AskContext LINES = new AskContext("main", "WORKTREE", MERGE_BASE, "app.txt", "new", 2, 3,
            List.of("+two staged", " three"));

    @Test
    void system_prompt_names_refs_and_rules() {
        String prompt = AskPrompt.systemPrompt(CHANGE);
        for (String expected : List.of("main", "WORKTREE", MERGE_BASE, "git_diff", "Do not modify", "path:line")) {
            assertTrue(prompt.contains(expected), expected);
        }
    }

    @Test
    void line_message_includes_path_range_and_lines() {
        String message = AskPrompt.message("Why?", LINES, false);
        for (String expected : List.of("app.txt", "lines 2-3", "(new side)", "+two staged")) {
            assertTrue(message.contains(expected), expected);
        }
        assertTrue(message.endsWith("Why?"));
        assertTrue(message.indexOf("+two staged") < message.indexOf("Why?"));
    }

    @Test
    void single_line_message_says_line() {
        AskContext one = new AskContext("main", "WORKTREE", MERGE_BASE, "app.txt", "old", 4, 4, List.of("-gone"));
        assertTrue(AskPrompt.message("Why?", one, false).contains("line 4 (old side)"));
    }

    @Test
    void whole_change_message_is_just_the_question_with_a_heading() {
        String message = AskPrompt.message("Summarize", CHANGE, false);
        assertTrue(message.startsWith("Question about the whole change"));
        assertTrue(message.endsWith("Summarize"));
    }

    @Test
    void follow_up_message_is_only_the_question() {
        assertEquals("Which file?", AskPrompt.message("Which file?", LINES, true));
    }
}
