import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { confirmDiscard } from './unsaved.js';
import { parse } from 'diff2html';
import { WORKTREE, api, sortFiles } from './api.js';
import { RefPicker, pickRef } from './RefPicker.jsx';
import { Summary } from './Summary.jsx';
import { Commits } from './Commits.jsx';
import { FileTree } from './FileTree.jsx';
import { DiffView, currentFileIndex, diffId } from './DiffView.jsx';
import { GoToFile, GoToLine, isMac, modKey } from './GoTo.jsx';
import { loadViewed, saveViewed, viewedKey } from './viewed.js';
import { claudeStatus } from './ask.js';
import { anchorThreads, newThread, threadsKey, useThreads } from './threads.js';
import { AskPanel } from './AskPanel.jsx';
import { Octicon, icons } from './Octicon.jsx';

const NO_FILES = [];
const NO_THREADS = [];

// The file last opened from the tree or ⌘O. ⌘L prefers it while it is on screen: after going to a line near its top,
// the file above can still reach below the navbar, which would make it the "current" one.
let lastOpened = -1;

function scrollToFile(index) {
  lastOpened = index;
  document.getElementById(diffId(index))?.querySelector('.d2h-file-wrapper')?.scrollIntoView({ behavior: 'smooth' });
}

function lineTargetIndex(count) {
  const rect = lastOpened >= 0 && lastOpened < count && document.getElementById(diffId(lastOpened))?.getBoundingClientRect();
  const navbar = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--nav-h'));
  if (rect && rect.height && rect.bottom > navbar && rect.top < innerHeight) return lastOpened;
  return currentFileIndex(count);
}

export function App() {
  const [refs, setRefs] = useState(null);
  // The selected base, compare and "Hide whitespace"; any change reloads the compare.
  const [range, setRange] = useState(null);
  const [reloads, setReloads] = useState(0);
  // After a save the compare reloads quietly: the diffs stay mounted (no "Loading…"), so the Edit view and the scroll
  // position survive.
  const quietReload = useRef(false);
  const reload = () => { quietReload.current = true; setReloads(n => n + 1); };
  // { data, files } once loaded; the previous result stays visible while the next one loads.
  const [result, setResult] = useState({});
  const [tab, setTab] = useState('files');
  const [filter, setFilter] = useState('');
  const [viewed, setViewed] = useState(new Set());
  const [status, setStatus] = useState(null);
  const [panelOpen, setPanelOpen] = useState(false);
  // The open ⌘O / ⌘L dialog: { kind: 'file' } or { kind: 'line', index }.
  const [dialog, setDialog] = useState(null);
  // The last "go to line" request, { index, line, seq }; seq makes a repeated request run again.
  const [goTo, setGoTo] = useState(null);
  // Threads belong to the compared refs, not to one load of them: keyed without "Hide whitespace".
  const store = useThreads(refs && range ? threadsKey(refs.repository, range) : null);

  useEffect(() => { claudeStatus().then(setStatus); }, []);

  useEffect(() => {
    api('/api/refs').then(refs => {
      const params = new URLSearchParams(location.search);
      document.title = 'quiff · ' + refs.repository;
      setRefs(refs);
      setRange({
        base: pickRef(refs, params.get('base') || refs.defaultBase, false),
        head: pickRef(refs, params.get('head') || WORKTREE, true),
        ws: params.get('w') === 'true',
      });
    }).catch(error => setResult({ error }));
  }, []);

  useEffect(() => {
    if (!range) return;
    let stale = false;
    const params = new URLSearchParams({ base: range.base, head: range.head });
    if (range.ws) params.set('w', 'true');
    history.replaceState(null, '', '?' + params);
    if (!quietReload.current) setResult(r => ({ ...r, loading: true }));
    quietReload.current = false;
    api('/api/compare?' + params).then(data => {
      if (stale) return;
      const files = sortFiles(parse(data.diff, { matching: 'lines' }));
      lastOpened = -1;
      const key = viewedKey(refs.repository, range);
      setResult({ data, files, key });
      setViewed(loadViewed(key, files));
    }).catch(error => !stale && setResult({ error }));
    return () => { stale = true; };
  }, [range, reloads]);

  useEffect(() => {
    if (result.key && !result.loading) saveViewed(result.key, result.files, viewed);
  }, [result, viewed]);

  // ⌘O / Ctrl+O and ⌘L / Ctrl+L, also while typing in a field; the browser's own actions are suppressed.
  const filesRef = useRef(NO_FILES);
  filesRef.current = result.files ?? NO_FILES;
  useEffect(() => {
    const onKey = e => {
      const mod = isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
      const key = e.key.toLowerCase();
      if (!mod || e.altKey || e.shiftKey || (key !== 'o' && key !== 'l')) return;
      e.preventDefault();
      if (key === 'o') {
        setTab('files');
        setDialog({ kind: 'file' });
      } else {
        const index = lineTargetIndex(filesRef.current.length);
        if (index >= 0) setDialog({ kind: 'line', index });
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  const goToFile = (index, line) => {
    setTab('files');
    lastOpened = index;
    if (line) setGoTo(previous => ({ index, line, seq: (previous?.seq ?? 0) + 1 }));
    else requestAnimationFrame(() => scrollToFile(index));
  };

  const onViewed = (index, checked) => setViewed(previous => {
    const next = new Set(previous);
    if (checked) next.add(index);
    else next.delete(index);
    return next;
  });

  const { data, files, error, loading } = result;
  const askContext = data && { base: range.base, head: range.head, mergeBase: data.mergeBase };
  const changeThreads = store.threads.filter(t => t.kind === 'change');
  // Line threads follow their lines' text through edits; the ones whose text is gone are listed in the panel.
  const { placed, outdated } = useMemo(
    () => anchorThreads(store.threads.filter(t => t.kind === 'line'), files ?? NO_FILES), [store.threads, files]);
  const onNewThread = anchor => store.add(newThread('line', anchor));
  const askedCount = changeThreads.filter(t => t.messages.length).length + outdated.length;
  const openPanelWith = () => {
    setPanelOpen(true);
    if (!changeThreads.some(t => !t.messages.length)) store.add(newThread('change'));
  };
  let diff;
  if (error) diff = <div class="error">{error.message}</div>;
  else if (loading) diff = <div class="empty">Loading…</div>;
  else if (files && !files.length) diff = <div class="empty">No changes between these refs.</div>;
  else if (files) diff = files.map((file, index) => <DiffView key={index} index={index} file={file} head={data.head} base={data.mergeBase} viewed={viewed.has(index)} onViewed={onViewed}
    placed={placed.get(index) ?? NO_THREADS} store={store} context={askContext} status={status} onNewThread={onNewThread}
    goTo={goTo?.index === index ? goTo : null} onSaved={reload} />);

  // Both panels stay mounted so switching tabs keeps expanded context and "Viewed" checkboxes.
  const tabButton = (name, label, count) => (
    <button class={'tab' + (tab === name ? ' active' : '')} onClick={() => setTab(name)}>
      {label} <span class="counter">{count}</span>
    </button>
  );
  return (
    <div class="page">
      <h1>Comparing changes {refs && <span class="lead">— {refs.repository}</span>}</h1>
      <p class="lead">Choose two refs to see what changed. "Working tree" includes staged, unstaged and untracked files.</p>

      {range && <RefPicker refs={refs} range={range} onChange={change => confirmDiscard() && setRange(change)}
        onRefresh={() => confirmDiscard() && setReloads(n => n + 1)} />}

      <Summary data={data} files={files} />

      <div class="tabs">
        {tabButton('commits', 'Commits', data?.commits.length ?? 0)}
        {tabButton('files', 'Files changed', files?.length ?? 0)}
        <button class={'ask-toggle' + (panelOpen ? ' selected' : '')} aria-pressed={panelOpen} disabled={!data}
          title={status && !status.available ? status.message : 'Ask Claude about the whole change'}
          onClick={() => (panelOpen ? setPanelOpen(false) : changeThreads.length ? setPanelOpen(true) : openPanelWith())}>
          <Octicon icon={icons.commentDiscussion} /> Ask about this change
          {askedCount > 0 && <span class="counter">{askedCount}</span>}
        </button>
      </div>

      <section class={tab === 'commits' ? '' : 'hidden'}>{data && <Commits commits={data.commits} />}</section>
      <section class={'layout' + (panelOpen && askContext ? ' with-panel' : '') + (tab === 'files' ? '' : ' hidden')}>
        <FileTree files={files ?? NO_FILES} filter={filter} onFilter={setFilter} viewed={viewed} onSelect={scrollToFile} modKey={modKey} />
        <div>{diff}</div>
        {panelOpen && askContext && (
          <AskPanel store={store} threads={changeThreads} outdated={outdated} context={askContext} status={status}
            onNew={openPanelWith} onClose={() => setPanelOpen(false)} />
        )}
      </section>

      {dialog?.kind === 'file' && <GoToFile files={files ?? NO_FILES} onOpen={goToFile} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'line' && files?.[dialog.index] && (
        <GoToLine file={files[dialog.index]} onGo={line => goToFile(dialog.index, line)} onClose={() => setDialog(null)} />
      )}
    </div>
  );
}
