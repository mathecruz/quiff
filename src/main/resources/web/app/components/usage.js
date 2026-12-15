// What answers cost: tokens and Claude Code's dollar estimate. With a Claude subscription nothing is billed per
// answer; the dollars are what the same tokens would cost on the API.

export const ESTIMATE_NOTE = 'Estimated API cost, as reported by Claude Code. With a Claude subscription this is not billed; it shows how much of your usage the answer took.';

// Totals over assistant messages: { answers, inputTokens, outputTokens, cacheReadTokens, cacheCreationTokens, costUsd }.
export function sumUsage(messages) {
  const total = { answers: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, costUsd: 0 };
  for (const m of messages) {
    if (m.role !== 'assistant' || (m.costUsd == null && !m.usage)) continue;
    total.answers++;
    total.costUsd += m.costUsd ?? 0;
    for (const key of ['inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheCreationTokens']) total[key] += m.usage?.[key] ?? 0;
  }
  return total;
}

export function threadsUsage(threads) {
  return sumUsage(threads.flatMap(t => t.messages));
}

function tokens(n) {
  if (n < 1000) return String(n);
  if (n < 1_000_000) return (n / 1000).toFixed(n < 10_000 ? 1 : 0) + 'k';
  return (n / 1_000_000).toFixed(1) + 'M';
}

function dollars(n) {
  return '~$' + n.toFixed(n < 1 ? 3 : 2);
}

// "12.4k in (9.8k cached) · 640 out · ~$0.049"; usage may be missing on answers saved before tokens were recorded.
export function formatUsage({ usage, costUsd }) {
  const parts = [];
  if (usage) {
    const input = usage.inputTokens + usage.cacheReadTokens + usage.cacheCreationTokens;
    parts.push(`${tokens(input)} in${usage.cacheReadTokens ? ` (${tokens(usage.cacheReadTokens)} cached)` : ''}`);
    parts.push(`${tokens(usage.outputTokens)} out`);
  }
  if (costUsd != null) parts.push(dollars(costUsd));
  return parts.join(' · ');
}

export function formatTotal(total) {
  return formatUsage({ usage: total, costUsd: total.costUsd });
}
