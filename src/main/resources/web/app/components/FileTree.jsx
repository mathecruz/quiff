import { useMemo, useState } from 'preact/hooks';
import { fileName, fileStatus } from './api.js';
import { Octicon, icons } from './Octicon.jsx';

// Folder tree like GitHub's: chains of single-child folders collapse into one row.
function buildTree(files) {
  const root = { dirs: new Map(), files: [] };
  files.forEach((f, index) => {
    const parts = fileName(f).split('/');
    let node = root;
    for (const dir of parts.slice(0, -1)) {
      if (!node.dirs.has(dir)) node.dirs.set(dir, { dirs: new Map(), files: [] });
      node = node.dirs.get(dir);
    }
    node.files.push({ name: parts[parts.length - 1], file: f, index });
  });
  return root;
}

// Rows stay flat and are indented with padding, like the original tree. Collapsed folders skip their descendants;
// while filtering, folders are hidden and every matching file shows regardless of collapsed state.
function rows(node, depth, path, props) {
  const { query, viewed, onSelect, collapsed, onToggle } = props;
  const indent = { paddingLeft: `${8 + depth * 14}px` };
  const out = [];
  for (let [name, child] of [...node.dirs].sort(([a], [b]) => a.localeCompare(b))) {
    while (child.files.length === 0 && child.dirs.size === 1) {
      const [[next, grandchild]] = child.dirs;
      name += '/' + next;
      child = grandchild;
    }
    const dir = path + name;
    const open = !collapsed.has(dir);
    if (!query) {
      out.push(
        <div key={'dir:' + dir} class="node dir" style={indent} title={dir} onClick={() => onToggle(dir)}>
          <Octicon icon={open ? icons.chevronDown : icons.chevronRight} class="chevron" />
          <Octicon icon={open ? icons.folderOpen : icons.folder} class="folder" />
          <span class="name">{name}</span>
        </div>
      );
      if (!open) continue;
    }
    out.push(...rows(child, depth + 1, dir + '/', props));
  }
  for (const { name, file, index } of [...node.files].sort((a, b) => a.name.localeCompare(b.name))) {
    const full = fileName(file);
    if (!full.toLowerCase().includes(query)) continue;
    out.push(
      <div key={index} class={'node file' + (viewed.has(index) ? ' viewed' : '')} style={indent} title={full} onClick={() => onSelect(index)}>
        <span class={'status s-' + fileStatus(file)}></span><Octicon icon={icons.file} /><span class="name">{name}</span>
        <span class="stat"><span class="add">+{file.addedLines}</span> <span class="del">−{file.deletedLines}</span></span>
      </div>
    );
  }
  return out;
}

export function FileTree({ files, filter, onFilter, viewed, onSelect }) {
  const tree = useMemo(() => buildTree(files), [files]);
  // Paths of collapsed folders; folders start expanded and stay collapsed across base/compare changes.
  const [collapsed, setCollapsed] = useState(new Set());
  const onToggle = dir => setCollapsed(previous => {
    const next = new Set(previous);
    if (!next.delete(dir)) next.add(dir);
    return next;
  });
  return (
    <nav class="tree">
      <input class="tree-filter" placeholder="Filter files…" value={filter} onInput={e => onFilter(e.currentTarget.value)} />
      <div>{rows(tree, 0, '', { query: filter.toLowerCase(), viewed, onSelect, collapsed, onToggle })}</div>
    </nav>
  );
}
