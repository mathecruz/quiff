// The "Rendered" view of a file: Markdown and AsciiDoc as HTML like GitHub shows them, HTML pages as a live preview.
import { marked } from 'marked';
import Asciidoctor from '@asciidoctor/core';
import DOMPurify from 'dompurify';
import { highlight } from './expanders.js';
import { WORKTREE } from './api.js';
import { changedBlocks, tokenLines } from './changes.js';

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

const OPTIONS = { safe: 'secure', attributes: { showtitle: true } };

// Marks the line tags quiff adds, so tags written in the file itself (a data-ql span, a quiff-line role) are not
// mistaken for them.
const nonce = () => Math.random().toString(36).slice(2, 10);

// 'secure' leaves include:: directives as links and ignores attributes that would read files. With a `tag`, every
// block gets the role quiff-line-<tag>-<n>, n being the line it starts on (see tagAsciidocLines).
function asciidocToHtml(text, tag = null) {
  asciidoctor ??= Asciidoctor();
  if (!tag) return asciidoctor.convert(text, OPTIONS);
  const doc = asciidoctor.load(text, { ...OPTIONS, sourcemap: true });
  for (const block of doc.findBy()) {
    const line = block.getLineNumber?.();
    if (line) block.addRole(`quiff-line-${tag}-${line}`);
  }
  return doc.convert();
}

// Markdown as HTML with an empty <span data-ql="<tag>:<i>"> before each top-level block, i being its token's index.
// The document is still rendered in one piece, so raw HTML that spans blocks (<details>…</details>) stays intact.
// Raw HTML and link definitions get no sentinel; their start lines are returned as boundaries (see changedBlocks).
function markdownWithLines(text, tag) {
  const tokens = marked.lexer(text);
  tokenLines(tokens);
  const tagged = Object.assign([], { links: tokens.links });
  const boundaries = [];
  tokens.forEach((token, i) => {
    if (token.type === 'html' || token.type === 'def') boundaries.push(token.line);
    else if (token.type !== 'space') {
      const sentinel = `<span data-ql="${tag}:${i}"></span>`;
      tagged.push({ type: 'html', block: true, pre: false, raw: sentinel, text: sentinel });
    }
    tagged.push(token);
  });
  return { html: marked.parser(tagged), tokens, boundaries };
}

// Moves the line numbers left by markdownWithLines onto the blocks as data-line, list items and table rows included.
function tagMarkdownLines(body, tokens, tag) {
  body.querySelectorAll('span[data-ql]').forEach(sentinel => {
    const [sentinelTag, index] = sentinel.dataset.ql.split(':');
    if (sentinelTag !== tag) return;
    const block = sentinel.nextElementSibling;
    const token = tokens[Number(index)];
    sentinel.remove();
    if (!block || !token) return;
    block.dataset.line = token.line;
    if (token.type === 'list') {
      block.querySelectorAll(':scope > li').forEach((li, i) => { if (token.items[i]) li.dataset.line = token.items[i].line; });
    }
    if (token.type === 'table') {
      block.querySelectorAll('tr').forEach((tr, i) => { if (token.rowLines[i]) tr.dataset.line = token.rowLines[i]; });
    }
  });
}

// Turns the quiff-line roles into data-line. A section's role goes on its heading: the section's own lines are only
// the heading's, and a bar beside the whole section would say all of it changed.
function tagAsciidocLines(body, tag) {
  const prefix = `quiff-line-${tag}-`;
  body.querySelectorAll(`[class*="${prefix}"]`).forEach(element => {
    const role = [...element.classList].find(c => c.startsWith(prefix));
    element.classList.remove(role);
    if (!element.classList.length) element.removeAttribute('class');
    const isSection = [...element.classList].some(c => /^sect[0-6]$/.test(c));
    const target = isSection ? element.querySelector(':scope > :is(h1, h2, h3, h4, h5, h6)') ?? element : element;
    target.dataset.line ??= role.slice(prefix.length);
  });
}

// Only quiff's own line tags count: data-line attributes written in the file are dropped before tagging.
function dropDataLines(body) {
  body.querySelectorAll('[data-line]').forEach(element => element.removeAttribute('data-line'));
}

// A red mark where lines were deleted, its title the deleted text. It goes inside the block (a first cell for table
// rows, which may hold nothing else) so the HTML stays valid when it is parsed again.
function deletedMark(removed) {
  const mark = document.createElement('span');
  mark.className = 'change-deleted';
  mark.title = removed.join('\n').trim();
  return mark;
}

// Green bars on the blocks holding added or changed lines, red marks where lines were deleted (see changedBlocks).
function markChanges(body, changes, text, boundaries) {
  const blocks = [...body.querySelectorAll('[data-line]')];
  const lines = text.split('\n');
  const starts = blocks.map(b => Number(b.dataset.line));
  const { added, deletedBefore, deletedAtEnd } = changedBlocks(starts, lines.length, changes, lines, boundaries);
  blocks.forEach((element, i) => {
    if (!added[i] && !deletedBefore.has(i)) return;
    // A <pre> scrolls, which would clip marks drawn beside it, so they go on a wrapper.
    let block = element;
    if (element.tagName === 'PRE') {
      block = document.createElement('div');
      element.replaceWith(block);
      block.append(element);
    }
    if (added[i]) block.classList.add('change-added');
    if (deletedBefore.has(i)) {
      const host = block.tagName === 'TR' ? block.firstElementChild : block;
      host.classList.add('change-deleted-host');
      host.prepend(deletedMark(deletedBefore.get(i)));
    }
  });
  if (deletedAtEnd.length) {
    const end = document.createElement('div');
    end.className = 'change-deleted-host change-deleted-end';
    end.append(deletedMark(deletedAtEnd));
    body.append(end);
  }
}

// Markdown or AsciiDoc as HTML for a .markdown-body. The file comes from the repository and may contain raw HTML,
// so it is sanitized before anything else. With `changes` (see changes.js), changed blocks are marked.
export function renderDocument(kind, text, ref, path, hljs, changes = null) {
  const body = document.createElement('div');
  const tag = nonce();
  let boundaries = [];
  if (!changes) {
    body.innerHTML = DOMPurify.sanitize(kind === 'asciidoc' ? asciidocToHtml(text) : marked.parse(text));
  } else if (kind === 'asciidoc') {
    body.innerHTML = DOMPurify.sanitize(asciidocToHtml(text, tag));
    dropDataLines(body);
    tagAsciidocLines(body, tag);
  } else {
    const rendered = markdownWithLines(text, tag);
    boundaries = rendered.boundaries;
    body.innerHTML = DOMPurify.sanitize(rendered.html);
    dropDataLines(body);
    tagMarkdownLines(body, rendered.tokens, tag);
  }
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
  if (!changes) return body.innerHTML;
  markChanges(body, changes, text, boundaries);
  // The marks were added after sanitizing; sanitize again so nothing they touched can turn into markup.
  return DOMPurify.sanitize(body.innerHTML);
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
