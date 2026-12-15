// Conversations with Claude, kept in localStorage per repository and compare range (not split by "Hide whitespace").
// A line thread is anchored by its lines' text, so it follows the code when lines move; see anchorThreads.
import { useEffect, useRef, useState } from 'preact/hooks';
import { askClaude } from './ask.js';

export function threadsKey(repository, { base, head }) {
  return `quiff:threads:${repository}:${base}...${head}`;
}

// An answer still streaming when the page went away can't be resumed; it keeps what arrived.
export function loadThreads(key) {
  try {
    const threads = JSON.parse(localStorage.getItem(key)) ?? [];
    return threads.map(thread => ({
      ...thread,
      messages: thread.messages.map(m => (m.pending ? { ...m, pending: false, error: m.error || 'Interrupted.' } : m)),
    }));
  } catch {
    return [];
  }
}

// Threads nobody asked anything in yet are not worth keeping.
export function saveThreads(key, threads) {
  const kept = threads.filter(thread => thread.messages.length);
  try {
    if (kept.length) localStorage.setItem(key, JSON.stringify(kept));
    else localStorage.removeItem(key);
  } catch {}
}

// kind 'change' is about the whole comparison; kind 'line' has an anchor:
// { path, side: 'old'|'new', start, end, text: [line content], lines: [diff lines with +/-/space prefix] }.
export function newThread(kind, anchor = null) {
  return { id: crypto.randomUUID(), kind, anchor, sessionId: null, resolved: false, createdAt: Date.now(), messages: [] };
}

// The request context for a thread: the compared range, plus the selected lines for a line thread.
export function threadContext(thread, base) {
  const a = thread.anchor;
  return a ? { ...base, path: a.path, side: a.side, startLine: a.start, endLine: a.end, lines: a.lines } : base;
}

// Threads of the current compare and the answers streaming into them. Streams live here, not in <Thread>, so they
// keep going when diff2html redraws and a line thread is mounted again.
export function useThreads(key) {
  const [state, setState] = useState({ key: null, threads: [] });
  const [streaming, setStreaming] = useState(new Set());
  const controllers = useRef(new Map());

  // Text deltas arrive many times a second, so storage is written at most every half second: the first change
  // schedules a save of whatever the threads are by then. Leaving the page or the compare saves right away.
  const latest = useRef(state);
  latest.current = state;
  const pendingSave = useRef(null);
  const flush = () => {
    clearTimeout(pendingSave.current);
    pendingSave.current = null;
    if (latest.current.key) saveThreads(latest.current.key, latest.current.threads);
  };
  useEffect(() => {
    if (state.key && !pendingSave.current) pendingSave.current = setTimeout(flush, 500);
  }, [state]);
  useEffect(() => {
    addEventListener('pagehide', flush);
    return () => removeEventListener('pagehide', flush);
  }, []);

  useEffect(() => {
    flush();
    controllers.current.forEach(controller => controller.abort());
    if (key) setState({ key, threads: loadThreads(key) });
  }, [key]);

  const update = (id, change) => setState(s => ({ ...s, threads: s.threads.map(t => (t.id === id ? change(t) : t)) }));
  const updateLast = (id, change) => update(id, t => ({ ...t, messages: [...t.messages.slice(0, -1), change(t.messages.at(-1))] }));
  const setBusy = (id, busy) => setStreaming(previous => {
    const next = new Set(previous);
    if (busy) next.add(id);
    else next.delete(id);
    return next;
  });

  const add = thread => setState(s => ({ ...s, threads: [...s.threads, thread] }));
  const remove = id => {
    controllers.current.get(id)?.abort();
    setState(s => ({ ...s, threads: s.threads.filter(t => t.id !== id) }));
  };
  const stop = id => controllers.current.get(id)?.abort();

  async function send(thread, question, baseContext) {
    const controller = new AbortController();
    controllers.current.set(thread.id, controller);
    setBusy(thread.id, true);
    update(thread.id, t => ({
      ...t,
      resolved: false,
      messages: [...t.messages, { role: 'user', text: question },
        { role: 'assistant', text: '', tools: [], pending: true }],
    }));
    // Text after a tool call starts a new paragraph; the CLI streams it without a separator.
    let afterTool = false;
    const onEvent = event => {
      if (event.type === 'session') update(thread.id, t => ({ ...t, sessionId: event.sessionId }));
      else if (event.type === 'text') {
        const gap = afterTool ? '\n\n' : '';
        afterTool = false;
        updateLast(thread.id, m => ({ ...m, text: m.text + (m.text ? gap : '') + event.text }));
      } else if (event.type === 'tool') {
        afterTool = true;
        updateLast(thread.id, m => ({ ...m, tools: [...m.tools, { tool: event.tool, target: event.target }] }));
      } else if (event.type === 'done') updateLast(thread.id, m => ({ ...m, pending: false, costUsd: event.costUsd, usage: event.usage }));
      else if (event.type === 'error') updateLast(thread.id, m => ({ ...m, pending: false, error: event.text }));
    };
    try {
      await askClaude({ question, sessionId: thread.sessionId, context: threadContext(thread, baseContext) }, onEvent,
        controller.signal);
      updateLast(thread.id, m => (m.pending ? { ...m, pending: false, error: 'Claude stopped without finishing.' } : m));
    } catch (error) {
      const stopped = error.name === 'AbortError';
      updateLast(thread.id, m => ({ ...m, pending: false, ...(stopped ? { stopped: true } : { error: error.message }) }));
    } finally {
      if (controllers.current.get(thread.id) === controller) controllers.current.delete(thread.id);
      setBusy(thread.id, false);
    }
  }

  const threads = state.key === key ? state.threads : [];
  return { threads, streaming, add, remove, stop, send, update };
}

// One side of a file's diff as [{ number, text }], in order: the new side skips deleted lines, the old side added ones.
function sideLines(file, side) {
  const lines = [];
  for (const block of file.blocks) {
    for (const line of block.lines) {
      if (side === 'new' ? line.type === 'delete' : line.type === 'insert') continue;
      lines.push({ number: side === 'new' ? line.newNumber : line.oldNumber, text: line.content.slice(1) });
    }
  }
  return lines;
}

// Where each line thread goes now: after the last line of the run of consecutive lines whose text equals the
// thread's, nearest to where it was. Threads whose file or text is gone are outdated.
// Returns { placed: Map<fileIndex, [{ thread, afterLine, side }]>, outdated: [thread] }.
export function anchorThreads(threads, files) {
  const placed = new Map();
  const outdated = [];
  const sides = new Map();
  for (const thread of threads) {
    const { path, side, start, text } = thread.anchor;
    const index = files.findIndex(f => (f.isDeleted ? f.oldName : f.newName) === path);
    if (index < 0 || !text.length) {
      outdated.push(thread);
      continue;
    }
    const key = index + side;
    if (!sides.has(key)) sides.set(key, sideLines(files[index], side));
    const lines = sides.get(key);
    let best = null;
    for (let i = 0; i + text.length <= lines.length; i++) {
      const matches = text.every((t, j) => lines[i + j].text === t && (j === 0 || lines[i + j].number === lines[i + j - 1].number + 1));
      if (matches && (best === null || Math.abs(lines[i].number - start) < Math.abs(lines[best].number - start))) best = i;
    }
    if (best === null) {
      outdated.push(thread);
      continue;
    }
    if (!placed.has(index)) placed.set(index, []);
    placed.get(index).push({ thread, afterLine: lines[best + text.length - 1].number, side });
  }
  return { placed, outdated };
}
