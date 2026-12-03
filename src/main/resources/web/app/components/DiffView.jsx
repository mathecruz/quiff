import { useEffect, useRef, useState } from 'preact/hooks';
import { createPortal } from 'preact/compat';
import { Diff2HtmlUI } from 'diff2html/lib-esm/ui/js/diff2html-ui';
import { addExpanders } from './expanders.js';
import { FileView, isMarkdown } from './FileView.jsx';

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

function ViewToggle({ mode, markdown, onChange }) {
  const modes = [['diff', 'Diff'], ['source', 'Source'], ...(markdown ? [['rendered', 'Rendered']] : [])];
  return modes.map(([value, label]) => (
    <button key={value} class={mode === value ? 'selected' : ''} aria-pressed={mode === value} onClick={() => onChange(value)}>
      {label}
    </button>
  ));
}

// diff2html draws into the container itself, so Preact never renders children there. The view toggle and the
// file view are portals into slots added to diff2html's header and file wrapper.
export function DiffView({ index, file, head, base, viewed, onViewed }) {
  const container = useRef();
  const [slots, setSlots] = useState(null);
  const [mode, setMode] = useState('diff');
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
    setSlots({ wrapper, toggle, view, hljs: ui.hljs, lang: wrapper.dataset.lang });
    setMode('diff');
  }, [file, head]);

  useEffect(() => slots?.wrapper.classList.toggle('showing-file', mode !== 'diff'), [slots, mode]);

  return (
    <div id={diffId(index)}>
      <div ref={container} />
      {slots && createPortal(<ViewToggle mode={mode} markdown={isMarkdown(file)} onChange={setMode} />, slots.toggle)}
      {slots && mode !== 'diff' && createPortal(
        <FileView file={file} head={head} base={base} mode={mode} hljs={slots.hljs} lang={slots.lang} />, slots.view)}
    </div>
  );
}
