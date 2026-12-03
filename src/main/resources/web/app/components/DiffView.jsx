import { useEffect, useRef } from 'preact/hooks';
import { Diff2HtmlUI } from 'diff2html/lib-esm/ui/js/diff2html-ui';
import { addExpanders } from './expanders.js';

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

// diff2html draws into the container itself, so Preact never renders children here.
export function DiffView({ index, file, head, viewed, onViewed }) {
  const container = useRef();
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
  }, [file, head]);
  return <div id={diffId(index)} ref={container} />;
}
