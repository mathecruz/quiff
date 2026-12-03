import { WORKTREE } from './api.js';
import { Octicon, icons } from './Octicon.jsx';

function refOptions(refs, withWorktree) {
  return [...(withWorktree ? [WORKTREE] : []), ...refs.branches, ...refs.remotes, ...refs.tags];
}

/** Like a plain <select>, a ref that is not in the list (a stale URL, a detached HEAD) falls back to the first option. */
export function pickRef(refs, ref, withWorktree) {
  const options = refOptions(refs, withWorktree);
  return options.includes(ref) ? ref : options[0];
}

function RefSelect({ refs, value, withWorktree, onChange }) {
  const group = (label, items) => items.length > 0 &&
    <optgroup label={label}>{items.map(r => <option key={r} value={r}>{r}</option>)}</optgroup>;
  return (
    <select value={value} onChange={e => onChange(e.currentTarget.value)}>
      {withWorktree && <option value={WORKTREE}>Working tree ({refs.current} + uncommitted)</option>}
      {group('Branches', refs.branches)}
      {group('Remote branches', refs.remotes)}
      {group('Tags', refs.tags)}
    </select>
  );
}

export function RefPicker({ refs, range, onChange, onRefresh }) {
  return (
    <div class="range">
      <label>base: <RefSelect refs={refs} value={range.base} onChange={base => onChange(r => ({ ...r, base }))} /></label>
      <span class="arrow">←</span>
      <label>compare: <RefSelect refs={refs} value={range.head} withWorktree onChange={head => onChange(r => ({ ...r, head }))} /></label>
      <div class="opts">
        <label><input type="checkbox" checked={range.ws} onChange={e => { const ws = e.currentTarget.checked; onChange(r => ({ ...r, ws })); }} /> Hide whitespace</label>
        <button title="Reload from git" onClick={onRefresh}><Octicon icon={icons.sync} /> Refresh</button>
      </div>
    </div>
  );
}
