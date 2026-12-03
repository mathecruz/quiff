import { useMemo } from 'preact/hooks';
import { fileName, fileStatus } from './api.js';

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

// Rows stay flat and are indented with padding, like the original tree. While filtering, only matching files show.
function rows(node, depth, path, props) {
  const { query, viewed, onSelect } = props;
  const indent = { paddingLeft: `${8 + depth * 14}px` };
  const out = [];
  for (let [name, child] of [...node.dirs].sort(([a], [b]) => a.localeCompare(b))) {
    while (child.files.length === 0 && child.dirs.size === 1) {
      const [[next, grandchild]] = child.dirs;
      name += '/' + next;
      child = grandchild;
    }
    if (!query) out.push(<div key={'dir:' + path + name} class="node dir" style={indent}>📁 <span class="name">{name}</span></div>);
    out.push(...rows(child, depth + 1, path + name + '/', props));
  }
  for (const { name, file, index } of [...node.files].sort((a, b) => a.name.localeCompare(b.name))) {
    const full = fileName(file);
    if (!full.toLowerCase().includes(query)) continue;
    out.push(
      <div key={index} class={'node file' + (viewed.has(index) ? ' viewed' : '')} style={indent} title={full} onClick={() => onSelect(index)}>
        <span class={'status s-' + fileStatus(file)}></span><span class="name">{name}</span>
        <span class="stat"><span class="add">+{file.addedLines}</span> <span class="del">−{file.deletedLines}</span></span>
      </div>
    );
  }
  return out;
}

export function FileTree({ files, filter, onFilter, viewed, onSelect }) {
  const tree = useMemo(() => buildTree(files), [files]);
  return (
    <nav class="tree">
      <input class="tree-filter" placeholder="Filter files…" value={filter} onInput={e => onFilter(e.currentTarget.value)} />
      <div>{rows(tree, 0, '', { query: filter.toLowerCase(), viewed, onSelect })}</div>
    </nav>
  );
}
