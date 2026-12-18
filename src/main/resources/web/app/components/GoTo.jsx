// IntelliJ-style "Go to File" (⌘O) and "Go to Line" (⌘L) dialogs.
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { fileName, fileStatus } from './api.js';
import { fuzzyMatch } from './fuzzy.js';

const MAX_RESULTS = 100;

export const isMac = /mac|iphone|ipad/i.test(navigator.userAgentData?.platform ?? navigator.platform);
export const modKey = isMac ? '⌘' : 'Ctrl+';

/** "123" or "123:7" (the column is ignored); null for anything else. */
export function parseLine(text) {
  const match = /^\s*(\d+)(?::\d*)?\s*$/.exec(text);
  const line = match && parseInt(match[1], 10);
  return line > 0 ? line : null;
}

// A dimmed backdrop with the dialog near the top. Focus moves into the dialog and returns where it was on close.
function Dialog({ label, class: className, onClose, children }) {
  const previous = useRef(document.activeElement);
  useEffect(() => () => previous.current?.focus?.({ preventScroll: true }), []);
  return (
    <div class="goto-backdrop" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <div class={'goto-dialog ' + className} role="dialog" aria-modal="true" aria-label={label}
        onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); } }}>
        {children}
      </div>
    </div>
  );
}

function Highlighted({ text, positions, offset }) {
  const marks = new Set(positions.map(p => p - offset).filter(p => p >= 0 && p < text.length));
  if (!marks.size) return text;
  return [...text].map((c, i) => (marks.has(i) ? <mark key={i}>{c}</mark> : c));
}

/** ⌘O: fuzzy search over the changed files. "Name:42" opens the file at line 42. */
export function GoToFile({ files, onOpen, onClose }) {
  const id = useId();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const input = useRef(null), list = useRef(null);
  useLayoutEffect(() => input.current?.focus(), []);

  // A trailing ":line" (or ":line:column") picks the line; the rest is the file query.
  const [, name, lineText] = /^(.*?)(?::(\d+)(?::\d*)?)?\s*$/.exec(query);
  const line = lineText ? parseInt(lineText, 10) || null : null;
  const results = useMemo(() => files
    .map((file, index) => ({ file, index, path: fileName(file), match: fuzzyMatch(name, fileName(file)) }))
    .filter(r => r.match)
    .sort((a, b) => b.match.score - a.match.score || a.path.localeCompare(b.path))
    .slice(0, MAX_RESULTS), [files, name]);

  useEffect(() => setActive(0), [name]);
  useEffect(() => list.current?.querySelector(`[id="${id}-${active}"]`)?.scrollIntoView({ block: 'nearest' }), [active, results]);

  const open = r => { onClose(); onOpen(r.index, line); };
  const onKeyDown = e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (results.length) setActive(i => (i + (e.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (results[active]) open(results[active]);
    }
  };

  return (
    <Dialog label="Go to file" class="goto-file" onClose={onClose}>
      <input ref={input} class="goto-input" placeholder="Go to file…  (name, or name:line)" value={query}
        role="combobox" aria-expanded="true" aria-controls={`${id}-list`} aria-autocomplete="list" aria-label="Go to file"
        aria-activedescendant={results.length ? `${id}-${active}` : undefined}
        onInput={e => setQuery(e.currentTarget.value)} onKeyDown={onKeyDown} />
      <div class="goto-results" id={`${id}-list`} role="listbox" aria-label="Changed files" ref={list}>
        {results.map((r, i) => {
          const slash = r.path.lastIndexOf('/');
          const base = r.path.slice(slash + 1), dir = slash >= 0 ? r.path.slice(0, slash) : '';
          return (
            <div key={r.index} id={`${id}-${i}`} role="option" aria-selected={i === active} title={r.path}
              class={'goto-result' + (i === active ? ' active' : '')}
              onMouseMove={() => i !== active && setActive(i)} onMouseDown={e => e.preventDefault()} onClick={() => open(r)}>
              <span class={'status s-' + fileStatus(r.file)}></span>
              <span class="goto-name"><Highlighted text={base} positions={r.match.positions} offset={slash + 1} /></span>
              <span class="goto-dir"><Highlighted text={dir} positions={r.match.positions} offset={0} /></span>
              <span class="stat"><span class="add">+{r.file.addedLines}</span> <span class="del">−{r.file.deletedLines}</span></span>
            </div>
          );
        })}
        {!results.length && <div class="goto-empty">{files.length ? 'No matching files' : 'No changed files'}</div>}
      </div>
      <div class="goto-hint">
        <span><kbd>↑</kbd><kbd>↓</kbd> to navigate</span>
        <span><kbd>↵</kbd> to open{line ? ` at line ${line}` : ''}</span>
        <span><kbd>esc</kbd> to close</span>
      </div>
    </Dialog>
  );
}

/** ⌘L: a line number in the file being read. */
export function GoToLine({ file, onGo, onClose }) {
  const [text, setText] = useState('');
  const [error, setError] = useState(null);
  const input = useRef(null);
  useLayoutEffect(() => input.current?.focus(), []);

  const submit = e => {
    e.preventDefault();
    if (file.isBinary) return;
    const line = parseLine(text);
    if (!line) {
      setError('Enter a line number, like 42 or 42:7');
      return;
    }
    onClose();
    onGo(line);
  };

  return (
    <Dialog label="Go to line" class="goto-line-dialog" onClose={onClose}>
      <form onSubmit={submit}>
        <label class="goto-title">Go to line in <code title={fileName(file)}><bdi>{fileName(file)}</bdi></code>
          <input ref={input} class="goto-input" inputMode="numeric" placeholder="Line[:column]" value={text}
            readOnly={file.isBinary} aria-invalid={!!error} aria-describedby={error ? 'goto-line-error' : undefined}
            onInput={e => { setText(e.currentTarget.value); setError(null); }} />
        </label>
        {file.isBinary && <div class="goto-message">Binary file: there are no lines to go to.</div>}
        {error && <div class="goto-message goto-error" id="goto-line-error" role="alert">{error}</div>}
      </form>
    </Dialog>
  );
}
