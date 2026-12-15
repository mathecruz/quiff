// "Ask about this change": questions about the whole comparison, and line threads whose lines are gone.
import { Octicon, icons } from './Octicon.jsx';
import { Thread, anchorLabel, threadProps } from './Thread.jsx';
import { ESTIMATE_NOTE, formatTotal, threadsUsage } from './usage.js';

// store: from useThreads; threads: whole-change threads; outdated: line threads that no longer match the diff.
export function AskPanel({ store, threads, outdated, context, status, onNew, onClose }) {
  const props = thread => threadProps(store, thread, context, status);
  const newest = [...threads].sort((a, b) => b.createdAt - a.createdAt);
  // Every thread of this compare, line threads included.
  const review = threadsUsage(store.threads);
  return (
    <aside class="ask-panel">
      <div class="ask-panel-header">
        <b>Ask about this change</b>
        <button class="icon-button" onClick={onClose} aria-label="Close"><Octicon icon={icons.x} /></button>
      </div>
      {review.answers > 0 && (
        <div class="ask-review-usage" title={ESTIMATE_NOTE}>
          <span>This review: {review.answers} {review.answers === 1 ? 'answer' : 'answers'}</span>
          <b>{formatTotal(review)}</b>
          <span class="thread-note">Estimated API cost; not billed with a Claude subscription.</span>
        </div>
      )}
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
