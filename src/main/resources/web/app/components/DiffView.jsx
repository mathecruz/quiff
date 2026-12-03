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

// diff2html draws into the container itself, so Preact never renders children here.
export function DiffView({ index, file, head, onViewed }) {
  const container = useRef();
  useEffect(() => {
    const ui = new Diff2HtmlUI(container.current, [file], CONFIG);
    ui.draw();
    ui.highlightCode();
    const wrapper = container.current.querySelector('.d2h-file-wrapper');
    addExpanders(file, wrapper, head, ui.hljs);
    // Mirror diff2html's "Viewed" checkbox in the tree.
    wrapper.querySelector('.d2h-file-collapse-input')?.addEventListener('change', e => onViewed(index, e.target.checked));
  }, [file, head]);
  return <div id={diffId(index)} ref={container} />;
}
