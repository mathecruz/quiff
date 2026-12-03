/** Pseudo-ref for uncommitted changes, see CompareResource.WORKTREE. */
export const WORKTREE = 'WORKTREE';

export async function api(path) {
  const res = await fetch(path);
  if (!res.ok) throw new Error(await res.text() || res.statusText);
  return res.json();
}

export function fileName(f) {
  return f.isDeleted ? f.oldName : f.newName;
}

export function fileStatus(f) {
  if (f.isNew) return 'added';
  if (f.isDeleted) return 'deleted';
  if (f.isRename) return 'renamed';
  return 'changed';
}
