// "Ask about this change": questions about the whole comparison, and line threads whose lines are gone.
import { Octicon, icons } from './Octicon.jsx';
import { Thread, anchorLabel } from './Thread.jsx';

// store: from useThreads; threads: whole-change threads; outdated: line threads that no longer match the diff.
export function AskPanel({ store, threads, outdated, context, status, onNew, onClose }) {
  const props = thread => ({
    thread,
    status,
    streaming: store.streaming.has(thread.id),
    onSend: question => store.send(thread, question, context),
    onStop: () => store.stop(thread.id),
    onResolve: resolved => store.update(thread.id, t => ({ ...t, resolved })),
    onDelete: () => store.remove(thread.id),
  });
  const newest = [...threads].sort((a, b) => b.createdAt - a.createdAt);
  return (
    <aside class="ask-panel">
      <div class="ask-panel-header">
        <b>Ask about this change</b>
        <button class="icon-button" onClick={onClose} aria-label="Close"><Octicon icon={icons.x} /></button>
      </div>
      {status && !status.available && <div class="thread-note error-text ask-panel-status">{status.message}</div>}
      <button class="ask-new" onClick={onNew} disabled={!status?.available}>New question</button>
      {newest.map(thread => <Thread key={thread.id} {...props(thread)} />)}
      {!threads.length && <p class="thread-note">Ask Claude to summarize the change, explain a decision or look for risks. Select lines in a diff to ask about them.</p>}
      {outdated.length > 0 && <>
        <h3 class="ask-outdated">Outdated</h3>
        {outdated.map(thread => (
          <Thread key={thread.id} {...props(thread)} title={<>
            <div>{anchorLabel(thread.anchor)}</div>
            <pre class="thread-quote">{thread.anchor.lines.join('\n')}</pre>
          </>} />
        ))}
      </>}
    </aside>
  );
}
