// "Viewed" marks survive page refreshes in localStorage, one entry per repository and compare range. Each file keeps
// a hash of its diff, so a file that changed since it was marked shows up unviewed again, like on GitHub.
import { fileName } from './api.js';

export function viewedKey(repository, { base, head, ws }) {
  return `quiff:viewed:${repository}:${base}...${head}${ws ? ':w' : ''}`;
}

// FNV-1a over the diff lines: cheap, and only has to tell whether a file's diff changed.
function diffHash(file) {
  let hash = 0x811c9dc5;
  for (const block of file.blocks) {
    for (const text of [block.header, ...block.lines.map(line => line.content)]) {
      for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193);
      hash = Math.imul(hash ^ 10, 0x01000193);
    }
  }
  return (hash >>> 0).toString(16);
}

// Indexes of the files marked as viewed whose diff is unchanged. Storage can be unavailable (private windows,
// blocked site data), in which case nothing is restored.
export function loadViewed(key, files) {
  let stored = {};
  try {
    stored = JSON.parse(localStorage.getItem(key)) ?? {};
  } catch {}
  const viewed = new Set();
  files.forEach((file, index) => {
    if (stored[fileName(file)] === diffHash(file)) viewed.add(index);
  });
  return viewed;
}

export function saveViewed(key, files, viewed) {
  const stored = {};
  for (const index of viewed) stored[fileName(files[index])] = diffHash(files[index]);
  try {
    if (viewed.size) localStorage.setItem(key, JSON.stringify(stored));
    else localStorage.removeItem(key);
  } catch {}
}
