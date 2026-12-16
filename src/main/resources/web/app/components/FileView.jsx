// GitHub's "View file": the whole file instead of its diff, as highlighted source or, for Markdown, rendered.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { marked } from 'marked';
import DOMPurify from 'dompurify';
import { api } from './api.js';
import { highlight } from './expanders.js';

export function isMarkdown(file) {
  return /\.(md|markdown)$/i.test(file.isDeleted ? file.oldName : file.newName);
}

function rawUrl(ref, path) {
  return '/api/raw?' + new URLSearchParams({ ref, path });
}

// A relative link or image in a Markdown file, resolved against the file's folder like GitHub does
// ("/" is the repository root). Null for absolute URLs and in-page anchors.
function repoPath(dir, href) {
  if (!href || /^([a-z][a-z0-9+.-]*:|\/\/|#)/i.test(href)) return null;
  return decodeURIComponent(new URL(href, 'file:///' + dir).pathname.slice(1));
}

// The Markdown comes from the repository and may contain raw HTML, so it is sanitized before anything else.
function renderMarkdown(text, ref, path, hljs) {
  const body = document.createElement('div');
  body.innerHTML = DOMPurify.sanitize(marked.parse(text));
  const dir = path.slice(0, path.lastIndexOf('/') + 1);
  body.querySelectorAll('img[src]').forEach(img => {
    const file = repoPath(dir, img.getAttribute('src'));
    if (file) img.src = rawUrl(ref, file);
  });
  body.querySelectorAll('a[href]').forEach(a => {
    const href = a.getAttribute('href');
    if (href.startsWith('#')) return;
    const file = repoPath(dir, href);
    if (file) a.href = rawUrl(ref, file);
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
  });
  body.querySelectorAll('pre > code').forEach(code => {
    const lang = [...code.classList].find(c => c.startsWith('language-'))?.slice('language-'.length);
    code.innerHTML = highlight(hljs, code.textContent, lang);
    code.classList.add('hljs');
  });
  return body.innerHTML;
}

// The Source view's fixed line height and top padding, in px (see .file-source in style.css).
const LINE_HEIGHT = 20, PADDING_TOP = 8;

// goToLine: { line, seq } to scroll to and highlight in the Source view; lines past the end go to the last line.
export function FileView({ file, head, base, mode, hljs, lang, goToLine }) {
  // A deleted file only exists on the base side.
  const [ref, path] = file.isDeleted ? [base, file.oldName] : [head, file.newName];
  const [content, setContent] = useState({});
  useEffect(() => {
    if (file.isBinary) return;
    let stale = false;
    setContent({});
    api('/api/file?' + new URLSearchParams({ ref, path }))
      .then(r => !stale && setContent({ text: r.lines.join('\n') }))
      .catch(error => !stale && setContent({ error }));
    return () => { stale = true; };
  }, [ref, path]);

  const { text, error } = content;
  const mark = useRef(null);
  const lineCount = text === undefined ? 0 : text.split('\n').length;
  const target = goToLine && lineCount ? Math.min(goToLine.line, lineCount) : null;
  useEffect(() => { if (target) mark.current?.scrollIntoView({ block: 'center' }); }, [goToLine?.seq, target]);

  const html = useMemo(() => {
    if (text === undefined) return null;
    return mode === 'rendered' ? renderMarkdown(text, ref, path, hljs) : highlight(hljs, text, lang);
  }, [text, mode]);

  if (file.isBinary) return <div class="file-view-message">Binary file not shown.</div>;
  if (error) return <div class="file-view-message error">{error.message}</div>;
  if (html === null) return <div class="file-view-message">Loading…</div>;
  if (mode === 'rendered') return <div class="markdown-body" dangerouslySetInnerHTML={{ __html: html }} />;
  const numbers = text.split('\n').map((_, i) => i + 1).join('\n');
  return (
    <div class="file-source">
      {target && <div key={goToLine.seq} ref={mark} class="source-line-mark" style={{ top: `${PADDING_TOP + (target - 1) * LINE_HEIGHT}px` }} />}
      <pre class="gutter">{numbers}</pre>
      <pre class="code"><code class="hljs" dangerouslySetInnerHTML={{ __html: html }} /></pre>
    </div>
  );
}
