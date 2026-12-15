// One conversation with Claude: questions, streamed Markdown answers, what Claude looked at, and a follow-up box.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { marked } from 'marked';
import DOMPurify from 'dompurify';
import { Octicon, icons } from './Octicon.jsx';
import { ESTIMATE_NOTE, formatTotal, formatUsage, sumUsage } from './usage.js';

// Claude's answer is untrusted: content in the repository can steer it. Anything the browser would load by itself
// (images, media, styles with url()) is dropped, so an answer can't send what Claude read to another server.
// Links stay; following one takes a click.
const ANSWER_SANITIZE = {
  FORBID_TAGS: ['img', 'picture', 'source', 'video', 'audio', 'track', 'iframe', 'object', 'embed', 'style', 'link',
    'form', 'input', 'button', 'svg', 'math'],
  FORBID_ATTR: ['style', 'srcset', 'background', 'poster'],
};

function renderAnswer(text) {
  const body = document.createElement('div');
  body.innerHTML = DOMPurify.sanitize(marked.parse(text), ANSWER_SANITIZE);
  body.querySelectorAll('a[href]').forEach(a => {
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
  });
  return body.innerHTML;
}

function Answer({ message }) {
  const html = useMemo(() => renderAnswer(message.text), [message.text]);
  return (
    <div class="thread-answer">
      {message.tools.length > 0 && (
        <details class="thread-tools">
          <summary>Looked at {message.tools.length} {message.tools.length === 1 ? 'thing' : 'things'}</summary>
          <ul>{message.tools.map((t, i) => <li key={i}><b>{t.tool}</b> {t.target}</li>)}</ul>
        </details>
      )}
      {message.text && <div class="markdown-body" dangerouslySetInnerHTML={{ __html: html }} />}
      {message.pending && <div class="thread-note">{message.text ? '' : 'Claude is thinking…'}<span class="thread-cursor" /></div>}
      {message.stopped && <div class="thread-note">Stopped.</div>}
      {message.error && <div class="thread-note error-text">{message.error}</div>}
      {(message.costUsd != null || message.usage) && <div class="thread-note thread-usage" title={ESTIMATE_NOTE}>{formatUsage(message)}</div>}
    </div>
  );
}

export function anchorLabel(anchor) {
  const lines = anchor.start === anchor.end ? `line ${anchor.start}` : `lines ${anchor.start}–${anchor.end}`;
  return `${anchor.path}, ${lines}${anchor.side === 'old' ? ' (deleted)' : ''}`;
}

// status: { available, message } from /api/ask/status, or null while it loads.
export function Thread({ thread, streaming, status, onSend, onStop, onResolve, onDelete, title }) {
  const [draft, setDraft] = useState('');
  const input = useRef();
  const empty = !thread.messages.length;
  useEffect(() => { if (empty) input.current?.focus(); }, []);

  const firstQuestion = thread.messages[0]?.text;
  if (thread.resolved) {
    return (
      <div class="thread resolved">
        <button class="thread-reopen" onClick={() => onResolve(false)} title="Show this conversation">
          <Octicon icon={icons.commentDiscussion} /> <span class="thread-summary">{firstQuestion}</span> <span class="thread-note">Resolved</span>
        </button>
      </div>
    );
  }

  const disabled = !status?.available;
  const total = sumUsage(thread.messages);
  const send = () => {
    const question = draft.trim();
    if (!question || streaming || disabled) return;
    setDraft('');
    onSend(question);
  };
  return (
    <div class="thread">
      {title && <div class="thread-title">{title}</div>}
      {thread.messages.map((message, i) => message.role === 'user'
        ? <div key={i} class="thread-question">{message.text}</div>
        : <Answer key={i} message={message} />)}
      {total.answers > 1 && <div class="thread-note thread-usage thread-total" title={ESTIMATE_NOTE}>Thread total: {formatTotal(total)}</div>}
      <div class="thread-reply">
        <textarea ref={input} rows={empty ? 3 : 2} value={draft} disabled={disabled}
          placeholder={disabled ? (status?.message ?? 'Checking for Claude Code…') : empty ? 'Ask Claude about this…' : 'Ask a follow-up…'}
          onInput={e => setDraft(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); send(); } }} />
        <div class="thread-actions">
          {streaming
            ? <button onClick={onStop}>Stop</button>
            : <button class="primary" disabled={disabled || !draft.trim()} onClick={send} title="Ctrl/Cmd+Enter">{empty ? 'Ask Claude' : 'Send'}</button>}
          {!empty && <button onClick={() => onResolve(true)} disabled={streaming}>Resolve</button>}
          <button class="danger" onClick={onDelete}>{empty ? 'Cancel' : 'Delete'}</button>
        </div>
      </div>
    </div>
  );
}

// The props wiring a <Thread> to the thread store (useThreads).
export function threadProps(store, thread, context, status) {
  return {
    thread,
    status,
    streaming: store.streaming.has(thread.id),
    onSend: question => store.send(thread, question, context),
    onStop: () => store.stop(thread.id),
    onResolve: resolved => store.update(thread.id, t => ({ ...t, resolved })),
    onDelete: () => store.remove(thread.id),
  };
}
