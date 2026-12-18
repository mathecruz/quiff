// Edits not saved yet, by file path (see DocEditor.jsx), so anything that would drop them can ask first.
const paths = new Set();

export function setUnsaved(path, unsaved) {
  if (unsaved) paths.add(path);
  else paths.delete(path);
}

export function hasUnsaved(path) {
  return path === undefined ? paths.size > 0 : paths.has(path);
}

/** True when nothing unsaved would be lost (for `path`, or anywhere), or the user agrees to lose it. */
export function confirmDiscard(path) {
  return !hasUnsaved(path) || confirm('Discard unsaved changes?');
}

// Leaving or reloading the page with unsaved edits asks first.
window.addEventListener('beforeunload', e => {
  if (!paths.size) return;
  e.preventDefault();
  e.returnValue = '';
});
