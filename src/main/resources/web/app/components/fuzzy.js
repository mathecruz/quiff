// Fuzzy matching for "Go to file": the query's characters must appear in order in the path, not necessarily together.

const SEPARATORS = '/._- ';

function isWordStart(text, i) {
  if (i === 0) return true;
  const prev = text[i - 1], c = text[i];
  return SEPARATORS.includes(prev) || (prev === prev.toLowerCase() && c !== c.toLowerCase());
}

// The best-scoring way to find `query` (lowercase) in text[from..], trying each start of its first character.
// Consecutive characters and characters at word starts (after a separator, or a camelCase hump) score higher.
function bestMatch(text, lower, query, from) {
  let best = null;
  for (let start = lower.indexOf(query[0], from); start >= 0; start = lower.indexOf(query[0], start + 1)) {
    const positions = [];
    let score = 0, at = start;
    for (const c of query) {
      at = lower.indexOf(c, at);
      if (at < 0) break;
      score += 1 + (isWordStart(text, at) ? 8 : 0) + (positions.length && positions.at(-1) === at - 1 ? 5 : 0);
      positions.push(at++);
    }
    if (positions.length === query.length && (!best || score > best.score)) best = { score, positions };
  }
  return best;
}

/**
 * Scores `path` against `query`, or null if it does not match. Matches inside the file name rank above matches that
 * need the folders; shorter paths win ties. `positions` are the matched indexes in `path`, for highlighting.
 */
export function fuzzyMatch(query, path) {
  const q = query.toLowerCase().replace(/\s+/g, '');
  if (!q) return { score: 0, positions: [] };
  const lower = path.toLowerCase();
  const nameStart = path.lastIndexOf('/') + 1;
  const inName = bestMatch(path, lower, q, nameStart);
  if (inName) return { score: 1000 + inName.score - path.length / 1000, positions: inName.positions };
  const inPath = bestMatch(path, lower, q, 0);
  return inPath && { score: inPath.score - path.length / 1000, positions: inPath.positions };
}
