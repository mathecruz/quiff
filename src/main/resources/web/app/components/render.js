// The "Rendered" view of a file: Markdown and AsciiDoc as HTML like GitHub shows them, HTML pages as a live preview.
import { marked } from 'marked';
import Asciidoctor from '@asciidoctor/core';
import DOMPurify from 'dompurify';
import { highlight } from './expanders.js';
import { WORKTREE } from './api.js';

const KINDS = [
  [/\.(md|markdown)$/i, 'markdown'],
  [/\.(adoc|asciidoc|asc)$/i, 'asciidoc'],
  [/\.html?$/i, 'html'],
];

/** 'markdown', 'asciidoc', 'html', or null for a file that is only shown as source. */
export function renderKind(file) {
  const name = file.isDeleted ? file.oldName : file.newName;
  return KINDS.find(([pattern]) => pattern.test(name))?.[1] ?? null;
}

/** The view toggle's label for the rendered view, or null when the file has none. */
export function renderLabel(file) {
  const kind = renderKind(file);
  return kind === 'html' ? 'Preview' : kind ? 'Rendered' : null;
}

/** Markdown and AsciiDoc files of the working tree can be edited and saved (see DocEditor.jsx). */
export function isEditable(file, head) {
  const kind = renderKind(file);
  return head === WORKTREE && !file.isDeleted && (kind === 'markdown' || kind === 'asciidoc');
}

export function rawUrl(ref, path) {
  return '/api/raw?' + new URLSearchParams({ ref, path });
}

function folder(path) {
  return path.slice(0, path.lastIndexOf('/') + 1);
}

// A relative link or image in a file, resolved against the file's folder like GitHub does ("/" is the repository
// root). Null for absolute URLs, data: URIs and in-page anchors.
function repoPath(dir, href) {
  if (!href || /^([a-z][a-z0-9+.-]*:|\/\/|#)/i.test(href)) return null;
  return decodeURIComponent(new URL(href, 'file:///' + dir).pathname.slice(1));
}

let asciidoctor;

// 'secure' leaves include:: directives as links and ignores attributes that would read files.
function asciidocToHtml(text) {
  asciidoctor ??= Asciidoctor();
  return asciidoctor.convert(text, { safe: 'secure', attributes: { showtitle: true } });
}

// Markdown or AsciiDoc as HTML for a .markdown-body. The file comes from the repository and may contain raw HTML,
// so it is sanitized before anything else.
export function renderDocument(kind, text, ref, path, hljs) {
  const body = document.createElement('div');
  body.innerHTML = DOMPurify.sanitize(kind === 'asciidoc' ? asciidocToHtml(text) : marked.parse(text));
  const dir = folder(path);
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

async function fetchText(ref, path) {
  const response = await fetch(rawUrl(ref, path));
  return response.ok ? response.text() : '';
}

const CSS_URL = /url\(\s*(['"]?)([^'")]*)\1\s*\)/g;
const CSS_IMPORT = /@import\s+(?:url\(\s*(['"]?)([^'")]*)\1\s*\)|(['"])([^'"]*)\3)([^;]*);/g;

// url(...) in CSS that sits in `dir`, pointed at the repository file.
function rewriteCssUrls(css, dir, ref) {
  return css.replace(CSS_URL, (match, quote, href) => {
    const file = repoPath(dir, href);
    return file ? `url("${rawUrl(ref, file)}")` : match;
  });
}

// A stylesheet from the repository with its relative @imports inlined and its url()s resolved. /api/raw serves CSS
// as plain text, which browsers refuse as a stylesheet, so the preview gets the CSS inline instead of a link.
async function inlineCss(ref, path, seen = new Set()) {
  if (seen.has(path) || seen.size > 50) return '';
  seen.add(path);
  const css = await fetchText(ref, path);
  const dir = folder(path);
  const imports = await Promise.all([...css.matchAll(CSS_IMPORT)].map(async ([match, , urlHref, , stringHref, media]) => {
    const file = repoPath(dir, urlHref ?? stringHref);
    if (!file) return [match, match];
    const imported = await inlineCss(ref, file, seen);
    return [match, media.trim() ? `@media ${media.trim()} {\n${imported}\n}` : imported];
  }));
  let result = css;
  for (const [match, replacement] of imports) result = result.replace(match, () => replacement);
  return rewriteCssUrls(result, dir, ref);
}

const MEDIA_ATTRIBUTES = [['img', 'src'], ['source', 'src'], ['video', 'src'], ['video', 'poster'], ['audio', 'src'],
  ['track', 'src'], ['input[type="image" i]', 'src'], ['object', 'data'], ['embed', 'src']];

/**
 * An HTML page from the repository as a self-contained document for a sandboxed iframe's srcdoc. Scripts and event
 * handlers are removed (the sandbox would not run them anyway), the repository's stylesheets are inlined and relative images,
 * media and links point at the repository files. Its Content-Security-Policy only lets it load from quiff and https.
 */
export async function previewDocument(text, ref, path) {
  const doc = new DOMParser().parseFromString(text, 'text/html');
  const dir = folder(path);
  doc.querySelectorAll('script, base, meta[http-equiv]').forEach(element => element.remove());
  doc.querySelectorAll('*').forEach(element => {
    for (const { name } of [...element.attributes]) if (name.startsWith('on')) element.removeAttribute(name);
  });

  doc.querySelectorAll('style').forEach(style => { style.textContent = rewriteCssUrls(style.textContent, dir, ref); });
  doc.querySelectorAll('[style]').forEach(element => {
    element.setAttribute('style', rewriteCssUrls(element.getAttribute('style'), dir, ref));
  });
  await Promise.all([...doc.querySelectorAll('link[rel~="stylesheet" i][href]')].map(async link => {
    const file = repoPath(dir, link.getAttribute('href'));
    if (!file) return;
    const style = doc.createElement('style');
    if (link.media) style.media = link.media;
    style.textContent = await inlineCss(ref, file);
    link.replaceWith(style);
  }));

  for (const [selector, attribute] of MEDIA_ATTRIBUTES) {
    doc.querySelectorAll(`${selector}[${attribute}]`).forEach(element => {
      const file = repoPath(dir, element.getAttribute(attribute));
      if (file) element.setAttribute(attribute, rawUrl(ref, file));
    });
  }
  doc.querySelectorAll('img[srcset], source[srcset]').forEach(element => {
    element.setAttribute('srcset', element.getAttribute('srcset').split(',').map(candidate => {
      const [href, ...descriptor] = candidate.trim().split(/\s+/);
      const file = repoPath(dir, href);
      return [file ? rawUrl(ref, file) : href, ...descriptor].join(' ');
    }).join(', '));
  });
  doc.querySelectorAll('a[href], area[href]').forEach(a => {
    const href = a.getAttribute('href');
    if (href.startsWith('#')) return;
    const file = repoPath(dir, href);
    if (file) a.href = location.origin + rawUrl(ref, file);
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
  });

  const origin = location.origin;
  const csp = doc.createElement('meta');
  csp.httpEquiv = 'Content-Security-Policy';
  csp.content = `default-src 'none'; style-src 'unsafe-inline' ${origin} https:; img-src ${origin} https: data:; ` +
    `font-src ${origin} https: data:; media-src ${origin} https:`;
  doc.head.prepend(csp);
  return '<!doctype html>\n' + doc.documentElement.outerHTML;
}
