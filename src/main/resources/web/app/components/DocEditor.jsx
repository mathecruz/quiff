// The Edit view of a Markdown or AsciiDoc file in the working tree: its text beside a live preview, saved to disk with
// ⌘S. The file is loaded and saved byte for byte (BOM and CRLF line endings kept), and a save is refused by the
// server if the file changed on disk since it was loaded (PUT /api/file in CompareResource).
import { useEffect, useMemo, useState } from 'preact/hooks';
import { fileName, WORKTREE } from './api.js';
import { rawUrl, renderDocument, renderKind } from './render.js';
import { setUnsaved } from './unsaved.js';

const isMac = /Mac|iPhone|iPad/.test(navigator.platform);

async function sha256(bytes) {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}

// The file as the textarea shows it, and what is needed to write it back exactly.
async function load(path) {
  const response = await fetch(rawUrl(WORKTREE, path));
  if (!response.ok) throw new Error(await response.text() || response.statusText);
  const bytes = await response.arrayBuffer();
  let text;
  try {
    // fatal: a file in another encoding would be rewritten with replacement characters on save.
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new Error('This file is not UTF-8, so it can\'t be edited here.');
  }
  return { text: text.replaceAll('\r\n', '\n'), crlf: text.includes('\r\n'), sha: await sha256(bytes) };
}

// onSaved(): the file was written. Unsaved text is registered in unsaved.js, which asks before it is dropped.
export function DocEditor({ file, hljs, onSaved }) {
  const path = fileName(file);
  const kind = renderKind(file);
  const [loaded, setLoaded] = useState(null);
  const [text, setText] = useState('');
  const [preview, setPreview] = useState('');
  const [status, setStatus] = useState({});

  const reload = () => {
    setStatus({});
    load(path).then(l => { setLoaded(l); setText(l.text); }).catch(error => setStatus({ error: error.message }));
  };
  useEffect(reload, [path]);

  const dirty = loaded !== null && text !== loaded.text;
  useEffect(() => setUnsaved(path, dirty), [dirty, path]);
  useEffect(() => () => setUnsaved(path, false), [path]);

  // Re-render the preview shortly after the last keystroke.
  useEffect(() => {
    const timer = setTimeout(() => setPreview(renderDocument(kind, text, WORKTREE, path, hljs)), 200);
    return () => clearTimeout(timer);
  }, [text]);

  const save = async () => {
    if (!dirty || status.saving) return;
    setStatus({ saving: true });
    const body = new TextEncoder().encode(loaded.crlf ? text.replaceAll('\n', '\r\n') : text);
    try {
      const response = await fetch('/api/file?' + new URLSearchParams({ path }), {
        method: 'PUT',
        headers: { 'Content-Type': 'text/plain; charset=utf-8', 'X-Quiff-Expected-SHA256': loaded.sha },
        body,
      });
      if (response.status === 409) {
        setStatus({ conflict: true });
        return;
      }
      if (!response.ok) throw new Error(await response.text() || response.statusText);
      setLoaded({ ...loaded, text, sha: await sha256(body) });
      setStatus({});
      onSaved?.();
    } catch (error) {
      setStatus({ error: error.message });
    }
  };

  const onKeyDown = e => {
    const mod = isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
    if (mod && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 's') {
      e.preventDefault();
      save();
    }
  };

  const html = useMemo(() => ({ __html: preview }), [preview]);
  if (loaded === null) {
    return <div class={'file-view-message' + (status.error ? ' error' : '')}>{status.error ?? 'Loading…'}</div>;
  }
  return (
    <div class="doc-editor-wrap">
      <div class="doc-editor">
        <textarea class="doc-editor-text" spellcheck value={text} onInput={e => setText(e.currentTarget.value)}
          onKeyDown={onKeyDown} aria-label={'Text of ' + path} />
        <div class="markdown-body" dangerouslySetInnerHTML={html} />
      </div>
      <div class="doc-editor-bar">
        {status.conflict ? (
          <span class="doc-editor-status error">This file changed on disk. <button onClick={reload}>Reload</button></span>
        ) : status.error ? (
          <span class="doc-editor-status error">{status.error}</span>
        ) : (
          <span class="doc-editor-status">{status.saving ? 'Saving…' : dirty ? 'Unsaved changes' : ''}</span>
        )}
        <button onClick={() => setText(loaded.text)} disabled={!dirty}>Discard</button>
        <button class="primary" onClick={save} disabled={!dirty || status.saving}>Save {isMac ? '⌘S' : 'Ctrl+S'}</button>
      </div>
    </div>
  );
}
