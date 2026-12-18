import { useEffect, useRef, useState } from 'preact/hooks';
import { createPortal } from 'preact/compat';
import { Diff2HtmlUI } from 'diff2html/lib-esm/ui/js/diff2html-ui';
import { addExpanders } from './expanders.js';
import { FileView } from './FileView.jsx';
import { DocEditor } from './DocEditor.jsx';
import { isEditable, renderLabel } from './render.js';
import { confirmDiscard } from './unsaved.js';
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

function ViewToggle({ mode, rendered, editable, onChange }) {
  const modes = [['diff', 'Diff'], ['source', 'Source'], ...(rendered ? [['rendered', rendered]] : []),
    ...(editable ? [['edit', 'Edit']] : [])];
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

// The table row of a diff line on one side ('old' numbers are in .line-num1, 'new' in .line-num2). Rows revealed by
// the expand arrows count only with `expanded`.
function lineRow(tbody, side, number, expanded = false) {
  const selector = side === 'old' ? '.line-num1' : '.line-num2';
  return [...tbody.querySelectorAll(`tr${expanded ? '' : ':not(.expanded-line)'} > td.d2h-code-linenumber`)]
    .find(td => !td.classList.contains('d2h-info') && parseInt(td.querySelector(selector)?.textContent, 10) === number)
    ?.parentElement;
}

// diff2html draws into the container itself, so Preact never renders children there. The view toggle, the file view,
// the "Ask Claude" button and line threads are portals into slots added to diff2html's DOM.
// placed: this file's line threads, [{ thread, afterLine, side }] (see anchorThreads).
// goTo: a "go to line" request for this file, { line, seq } (see GoToLine), or null.
export function DiffView({ index, file, head, base, viewed, onViewed, placed, store, context, status, onNewThread, goTo, onSaved }) {
  const container = useRef();
  const [slots, setSlots] = useState(null);
  const [mode, setMode] = useState('diff');
  const [selection, setSelection] = useState(null);
  const [threadSlots, setThreadSlots] = useState(new Map());
  // The line the Source view should scroll to and highlight, { line, seq }.
  const [sourceLine, setSourceLine] = useState(null);
  // The view toggle and the file view live in diff2html's DOM, which every draw replaces. They are created once and
  // moved into each new drawing, so the components portaled into them (an open editor) stay mounted.
  const toggleSlot = useRef(null);
  const viewSlot = useRef(null);
  // The last "go to line" request handled: a redraw must not repeat it.
  const handledGoTo = useRef(null);
  // The file drawn last: a redraw of the same file (the reload after a save) keeps the current view.
  const drawn = useRef(null);
  useEffect(() => {
    // Moving the file view out of the DOM blurs it: remember the focused field and its cursor to restore after.
    const focused = viewSlot.current?.contains(document.activeElement) ? document.activeElement : null;
    const cursor = focused && 'selectionStart' in focused ? [focused.selectionStart, focused.selectionEnd, focused.scrollTop] : null;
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

    if (!toggleSlot.current) {
      toggleSlot.current = Object.assign(document.createElement('div'), { className: 'view-toggle' });
      viewSlot.current = Object.assign(document.createElement('div'), { className: 'file-view' });
    }
    const toggle = toggleSlot.current, view = viewSlot.current;
    wrapper.querySelector('.d2h-file-collapse').before(toggle);
    wrapper.append(view);
    if (focused?.isConnected) {
      focused.focus({ preventScroll: true });
      if (cursor) { [focused.selectionStart, focused.selectionEnd, focused.scrollTop] = cursor; }
    }
    setSlots({ wrapper, toggle, view, hljs: ui.hljs, lang: wrapper.dataset.lang, tbody: wrapper.querySelector('.d2h-diff-tbody') });
    const same = drawn.current === fileName(file);
    drawn.current = fileName(file);
    if (!same) setMode('diff');
    setSelection(null);
    setSourceLine(null);

    // Thread slots are sized to the visible part of the diff, which scrolls sideways for long lines.
    const diff = wrapper.querySelector('.d2h-file-diff');
    if (!diff) return;
    const resize = new ResizeObserver(() => wrapper.style.setProperty('--diff-width', diff.clientWidth + 'px'));
    resize.observe(diff);
    const detach = attachLineSelection(wrapper, setSelection);
    return () => { resize.disconnect(); detach(); };
  }, [file, head]);

  useEffect(() => slots?.wrapper.classList.toggle('showing-file', mode !== 'diff'), [slots, mode]);

  // Go to a line of the compare side (base side for deleted files): its row in the diff when the diff shows it,
  // otherwise the Source view, which has every line.
  useEffect(() => {
    if (!goTo || !slots || file.isBinary || handledGoTo.current === goTo.seq) return;
    handledGoTo.current = goTo.seq;
    if (mode === 'edit' && !confirmDiscard(fileName(file))) return;
    const collapsed = slots.wrapper.querySelector('.d2h-file-diff')?.classList.contains('d2h-d-none');
    const row = mode === 'diff' && !collapsed && slots.tbody && lineRow(slots.tbody, file.isDeleted ? 'old' : 'new', goTo.line, true);
    if (!row) {
      setMode('source');
      setSourceLine({ line: goTo.line, seq: goTo.seq });
      return;
    }
    row.classList.remove('goto-line');
    void row.offsetWidth; // restart the highlight when going to the same line again
    row.classList.add('goto-line');
    row.scrollIntoView({ block: 'center' });
    const clear = setTimeout(() => row.classList.remove('goto-line'), 2000);
    return () => clearTimeout(clear);
  }, [goTo, slots]);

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

  const changeMode = next => {
    if (mode === 'edit' && next !== 'edit' && !confirmDiscard(fileName(file))) return;
    setMode(next);
  };

  const byId = new Map((placed ?? []).map(p => [p.thread.id, p.thread]));
  return (
    <div id={diffId(index)}>
      <div ref={container} />
      {slots && createPortal(<ViewToggle mode={mode} rendered={renderLabel(file)} editable={isEditable(file, head)} onChange={changeMode} />, slots.toggle)}
      {slots && mode === 'edit' && createPortal(
        <DocEditor file={file} base={base} hljs={slots.hljs} onSaved={onSaved} />, slots.view)}
      {slots && mode !== 'diff' && mode !== 'edit' && createPortal(
        <FileView file={file} head={head} base={base} mode={mode} hljs={slots.hljs} lang={slots.lang}
          goToLine={mode === 'source' ? sourceLine : null} />, slots.view)}
      {askSlot && selection && createPortal(
        <button class="ask-lines" onClick={ask} disabled={!status?.available} title={status?.available ? '' : status?.message}>
          <Octicon icon={icons.commentDiscussion} /> Ask Claude about {selection.lines.length === 1 ? 'this line' : `these ${selection.lines.length} lines`}
        </button>, askSlot)}
      {[...threadSlots].map(([id, slot]) => byId.has(id) && createPortal(
        <Thread key={id} {...threadProps(store, byId.get(id), context, status)} />, slot))}
    </div>
  );
}
