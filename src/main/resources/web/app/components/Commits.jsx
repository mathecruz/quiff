import { Fragment } from 'preact';

export function Commits({ commits }) {
  if (!commits.length) return <div class="empty">No commits between these refs.</div>;
  const byDay = new Map();
  for (const c of commits) {
    const day = new Date(c.date).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
    if (!byDay.has(day)) byDay.set(day, []);
    byDay.get(day).push(c);
  }
  return [...byDay].map(([day, list]) => (
    <Fragment key={day}>
      <div class="commit-day">Commits on {day}</div>
      <div class="commits">
        {list.map(c => (
          <div class="commit" key={c.sha}>
            <div>
              <div>{c.subject}</div>
              <div class="meta">{c.author} committed {new Date(c.date).toLocaleString()}</div>
            </div>
            <span class="sha" title={c.sha}>{c.shortSha}</span>
          </div>
        ))}
      </div>
    </Fragment>
  ));
}
