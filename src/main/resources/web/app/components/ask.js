// Talks to /api/ask: the answer streams back as newline-delimited JSON events (see AskResource.AskEvent).
import { api } from './api.js';

export function claudeStatus() {
  return api('/api/ask/status').catch(error => ({ available: false, message: error.message }));
}

// Calls onEvent for each event until Claude is done, the request fails (throws) or signal aborts it.
export async function askClaude({ question, sessionId, context }, onEvent, signal) {
  const res = await fetch('/api/ask', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ question, sessionId, context }),
    signal,
  });
  if (!res.ok) throw new Error(await res.text() || res.statusText);
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += value;
    const lines = buffer.split('\n');
    buffer = lines.pop();
    for (const line of lines) if (line.trim()) onEvent(JSON.parse(line));
  }
  if (buffer.trim()) onEvent(JSON.parse(buffer));
}
