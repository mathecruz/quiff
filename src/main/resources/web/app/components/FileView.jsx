// GitHub's "View file": the whole file instead of its diff, as highlighted source or rendered (see render.js).
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { api } from './api.js';
import { highlight } from './expanders.js';
import { previewDocument, renderDocument, renderKind } from './render.js';
import { changesFromBlocks } from './changes.js';

// An HTML page shown like a browser would, in an iframe that runs no scripts and cannot navigate quiff. The page is
// same-origin so it can load fonts and images from /api/raw; without allow-scripts that gives it no access to quiff.
function HtmlPreview({ text, ref, path }) {
  const [doc, setDoc] = useState(null);
  useEffect(() => {
    let stale = false;
    setDoc(null);
    previewDocument(text, ref, path).then(d => !stale && setDoc(d));
    return () => { stale = true; };
  }, [text, ref, path]);
  if (doc === null) return <div class="file-view-message">Loading…</div>;
  return (
    <div class="html-preview">
      <iframe sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox" srcdoc={doc} title={'Preview of ' + path} />
    </div>
  );
}

// The Source view's fixed line height and top padding, in px (see .file-source in style.css).
const LINE_HEIGHT = 20, PADDING_TOP = 8;

/** Above the whole-file views of a new file, where marking every line as added would say nothing. */
export function ChangeNote({ file }) {
  return file.isNew ? <div class="change-note">New file</div> : null;
}

// Green bars on added and changed lines and red marks where lines were deleted, over the Source view's gutter.
function GutterMarks({ changes }) {
  const top = line => `${PADDING_TOP + (line - 1) * LINE_HEIGHT}px`;
  return changes.map(({ start, count, removed }) => count > 0
    ? <div key={start} class="gutter-added" style={{ top: top(start), height: `${count * LINE_HEIGHT}px` }} />
    : <div key={start} class="gutter-deleted" style={{ top: top(start) }} title={removed.join('\n').trim()} />);
}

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

  // What this file changes against the base; none for new files (all added) and deleted ones (all removed).
  const changes = useMemo(() => file.isNew || file.isDeleted ? null : changesFromBlocks(file.blocks), [file]);

  const { text, error } = content;
  const kind = renderKind(file);
  const preview = mode === 'rendered' && kind === 'html';
  const mark = useRef(null);
  const lineCount = text === undefined ? 0 : text.split('\n').length;
  const target = goToLine && lineCount ? Math.min(goToLine.line, lineCount) : null;
  useEffect(() => { if (target) mark.current?.scrollIntoView({ block: 'center' }); }, [goToLine?.seq, target]);

  const html = useMemo(() => {
    if (text === undefined || preview) return null;
    return mode === 'rendered' ? renderDocument(kind, text, ref, path, hljs, changes) : highlight(hljs, text, lang);
  }, [text, mode]);

  if (file.isBinary) return <div class="file-view-message">Binary file not shown.</div>;
  if (error) return <div class="file-view-message error">{error.message}</div>;
  if (text !== undefined && preview) return <HtmlPreview text={text} ref={ref} path={path} />;
  if (html === null) return <div class="file-view-message">Loading…</div>;
  if (mode === 'rendered') {
    return <><ChangeNote file={file} /><div class="markdown-body" dangerouslySetInnerHTML={{ __html: html }} /></>;
  }
  const numbers = text.split('\n').map((_, i) => i + 1).join('\n');
  return (
    <>
      <ChangeNote file={file} />
      <div class="file-source">
        {target && <div key={goToLine.seq} ref={mark} class="source-line-mark" style={{ top: `${PADDING_TOP + (target - 1) * LINE_HEIGHT}px` }} />}
        {changes && <GutterMarks changes={changes} />}
        <pre class="gutter">{numbers}</pre>
        <pre class="code"><code class="hljs" dangerouslySetInnerHTML={{ __html: html }} /></pre>
      </div>
    </>
  );
}
