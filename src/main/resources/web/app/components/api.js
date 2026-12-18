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

// The file tree's order, which the diffs follow too: at each level folders come before files, each sorted by name.
export function sortFiles(files) {
  const paths = new Map(files.map(f => [f, fileName(f).split('/')]));
  return [...files].sort((fa, fb) => {
    const a = paths.get(fa), b = paths.get(fb);
    for (let i = 0; ; i++) {
      if (i === a.length) return 0;
      if (a[i] === b[i]) continue;
      const aDir = i < a.length - 1, bDir = i < b.length - 1;
      if (aDir !== bDir) return aDir ? -1 : 1;
      return a[i].localeCompare(b[i]);
    }
  });
}

export function fileStatus(f) {
  if (f.isNew) return 'added';
  if (f.isDeleted) return 'deleted';
  if (f.isRename) return 'renamed';
  return 'changed';
}
