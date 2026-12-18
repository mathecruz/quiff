import { useEffect, useRef, useState } from 'preact/hooks';
import { createPortal } from 'preact/compat';
import { Diff2HtmlUI } from 'diff2html/lib-esm/ui/js/diff2html-ui';
import { addExpanders } from './expanders.js';
import { FileView } from './FileView.jsx';
import { renderLabel } from './render.js';
import { attachLineSelection } from './lineSelection.js';
import { Thread, threadProps } from './Thread.jsx';
import { Octicon, icons } from './Octicon.jsx';
import { fileName } from './api.js';

const CONFIG = {
  outputFormat: 'line-by-line',
  drawFileList: false,
  fileContentToggle: true,
  matching: 'lines',
  highlight: true,
  colorScheme: 'auto',
};

export function diffId(index) {
  return 'file-' + index;
}

// The file being read: the first diff that still reaches below the navbar, where its sticky header sits. -1 if none.
export function currentFileIndex(count) {
  const navbar = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--nav-h'));
  for (let index = 0; index < count; index++) {
    if (document.getElementById(diffId(index))?.getBoundingClientRect().bottom > navbar + 1) return index;
  }
  return -1;
}

function ViewToggle({ mode, rendered, onChange }) {
  const modes = [['diff', 'Diff'], ['source', 'Source'], ...(rendered ? [['rendered', rendered]] : [])];
  return modes.map(([value, label]) => (
    <button key={value} class={mode === value ? 'selected' : ''} aria-pressed={mode === value} onClick={() => onChange(value)}>
      {label}
    </button>
  ));
}

// A full-width row inserted into diff2html's table after `row`, holding a slot for a portal. The slot is as wide as
// the visible diff and sticks to its left edge, so a thread stays in view while long lines scroll sideways.
function insertRow(row, className) {
  const tr = document.createElement('tr');
  tr.className = className;
  tr.innerHTML = '<td colspan="2"><div class="row-slot"></div></td>';
  row.after(tr);
  return tr;
}

// The table row of a diff line on one side ('old' numbers are in .line-num1, 'new' in .line-num2).
function lineRow(tbody, side, number) {
  const selector = side === 'old' ? '.line-num1' : '.line-num2';
  return [...tbody.querySelectorAll('tr:not(.expanded-line) > td.d2h-code-linenumber')]
    .find(td => !td.classList.contains('d2h-info') && parseInt(td.querySelector(selector)?.textContent, 10) === number)
    ?.parentElement;
}

// diff2html draws into the container itself, so Preact never renders children there. The view toggle, the file view,
// the "Ask Claude" button and line threads are portals into slots added to diff2html's DOM.
// placed: this file's line threads, [{ thread, afterLine, side }] (see anchorThreads).
export function DiffView({ index, file, head, base, viewed, onViewed, placed, store, context, status, onNewThread }) {
  const container = useRef();
  const [slots, setSlots] = useState(null);
  const [mode, setMode] = useState('diff');
  const [selection, setSelection] = useState(null);
  const [threadSlots, setThreadSlots] = useState(new Map());
  useEffect(() => {
    const ui = new Diff2HtmlUI(container.current, [file], CONFIG);
    ui.draw();
    ui.highlightCode();
    const wrapper = container.current.querySelector('.d2h-file-wrapper');
    addExpanders(file, wrapper, head, ui.hljs);
    // Mirror diff2html's "Viewed" checkbox in the tree. A file restored as viewed is clicked like a user would,
    // so diff2html also collapses it.
    const checkbox = wrapper.querySelector('.d2h-file-collapse-input');
    checkbox?.addEventListener('change', e => onViewed(index, e.target.checked));
    if (viewed && checkbox && !checkbox.checked) checkbox.click();

    const toggle = document.createElement('div');
    toggle.className = 'view-toggle';
    wrapper.querySelector('.d2h-file-collapse').before(toggle);
    const view = document.createElement('div');
    view.className = 'file-view';
    wrapper.append(view);
    setSlots({ wrapper, toggle, view, hljs: ui.hljs, lang: wrapper.dataset.lang, tbody: wrapper.querySelector('.d2h-diff-tbody') });
    setMode('diff');
    setSelection(null);

    // Thread slots are sized to the visible part of the diff, which scrolls sideways for long lines.
    const diff = wrapper.querySelector('.d2h-file-diff');
    if (!diff) return;
    const resize = new ResizeObserver(() => wrapper.style.setProperty('--diff-width', diff.clientWidth + 'px'));
    resize.observe(diff);
    const detach = attachLineSelection(wrapper, setSelection);
    return () => { resize.disconnect(); detach(); };
  }, [file, head]);

  useEffect(() => slots?.wrapper.classList.toggle('showing-file', mode !== 'diff'), [slots, mode]);

  // Rows for line threads, recreated when diff2html redraws or threads move; not when an answer streams in.
  const placedKey = (placed ?? []).map(p => `${p.thread.id}:${p.side}:${p.afterLine}`).join(',');
  useEffect(() => {
    if (!slots?.tbody || !placed?.length) {
      setThreadSlots(new Map());
      return;
    }
    const rows = [];
    const next = new Map();
    // Inserted in reverse so threads after the same line keep their order.
    for (const { thread, side, afterLine } of [...placed].reverse()) {
      const row = lineRow(slots.tbody, side, afterLine);
      if (!row) continue;
      const tr = insertRow(row, 'thread-row');
      rows.push(tr);
      next.set(thread.id, tr.querySelector('.row-slot'));
    }
    setThreadSlots(next);
    return () => rows.forEach(tr => tr.remove());
  }, [slots, placedKey]);

  const [askSlot, setAskSlot] = useState(null);
  useEffect(() => {
    if (!selection) {
      setAskSlot(null);
      return;
    }
    const tr = insertRow(selection.rows.at(-1), 'ask-row');
    setAskSlot(tr.querySelector('.row-slot'));
    return () => tr.remove();
  }, [selection]);

  const ask = () => {
    const { side, start, end, text, lines } = selection;
    onNewThread({ path: fileName(file), side, start, end, text, lines });
    selection.rows.forEach(row => row.classList.remove('selected-line'));
    setSelection(null);
  };

  const byId = new Map((placed ?? []).map(p => [p.thread.id, p.thread]));
  return (
    <div id={diffId(index)}>
      <div ref={container} />
      {slots && createPortal(<ViewToggle mode={mode} rendered={renderLabel(file)} onChange={setMode} />, slots.toggle)}
      {slots && mode !== 'diff' && createPortal(
        <FileView file={file} head={head} base={base} mode={mode} hljs={slots.hljs} lang={slots.lang} />, slots.view)}
      {askSlot && selection && createPortal(
        <button class="ask-lines" onClick={ask} disabled={!status?.available} title={status?.available ? '' : status?.message}>
          <Octicon icon={icons.commentDiscussion} /> Ask Claude about {selection.lines.length === 1 ? 'this line' : `these ${selection.lines.length} lines`}
        </button>, askSlot)}
      {[...threadSlots].map(([id, slot]) => byId.has(id) && createPortal(
        <Thread key={id} {...threadProps(store, byId.get(id), context, status)} />, slot))}
    </div>
  );
}
