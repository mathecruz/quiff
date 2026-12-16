import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { fileName, fileStatus } from './api.js';
import { Octicon, icons } from './Octicon.jsx';
import { currentFileIndex } from './DiffView.jsx';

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
  const { query, viewed, selected, onSelect, collapsed, onToggle } = props;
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
      <div key={index} class={'node file' + (viewed.has(index) ? ' viewed' : '') + (selected === index ? ' selected' : '')} style={indent} title={full} onClick={() => onSelect(index)}>
        <span class={'status s-' + fileStatus(file)}></span><Octicon icon={icons.file} /><span class="name">{name}</span>
        <span class="stat"><span class="add">+{file.addedLines}</span> <span class="del">−{file.deletedLines}</span></span>
      </div>
    );
  }
  return out;
}

export function FileTree({ files, filter, onFilter, viewed, onSelect, modKey }) {
  const tree = useMemo(() => buildTree(files), [files]);
  // Paths of collapsed folders; folders start expanded and stay collapsed across base/compare changes.
  const [collapsed, setCollapsed] = useState(new Set());
  const onToggle = dir => setCollapsed(previous => {
    const next = new Set(previous);
    if (!next.delete(dir)) next.add(dir);
    return next;
  });

  // The highlighted file: the last one clicked in the tree or located with the target button.
  const [selected, setSelected] = useState(null);
  useEffect(() => setSelected(null), [files]);
  const select = index => {
    setSelected(index);
    onSelect(index);
  };

  // Like IntelliJ's "Select Opened File": reveal the file being read, expanding its folders and clearing a filter
  // that hides it. Only the tree scrolls, once the row is rendered, keeping the row clear of the sticky header.
  const nav = useRef();
  const [reveals, setReveals] = useState(0);
  const locate = () => {
    const index = currentFileIndex(files.length);
    if (index < 0) return;
    const path = fileName(files[index]);
    if (!path.toLowerCase().includes(filter.toLowerCase())) onFilter('');
    const parts = path.split('/');
    setCollapsed(previous => {
      const next = new Set(previous);
      for (let i = 1; i < parts.length; i++) next.delete(parts.slice(0, i).join('/'));
      return next;
    });
    setSelected(index);
    setReveals(n => n + 1);
  };
  useEffect(() => {
    const row = nav.current.querySelector('.node.selected');
    if (!reveals || !row) return;
    const top = nav.current.querySelector('.tree-header').getBoundingClientRect().bottom;
    const bottom = nav.current.getBoundingClientRect().bottom, rect = row.getBoundingClientRect();
    if (rect.top < top || rect.bottom > bottom) nav.current.scrollTop += rect.top - top - (bottom - top - rect.height) / 2;
  }, [reveals]);

  return (
    <nav class="tree" ref={nav}>
      <div class="tree-header">
        <input class="tree-filter" placeholder="Filter files…" title={`Filter files (${modKey}O to go to a file, ${modKey}L to go to a line)`} value={filter} onInput={e => onFilter(e.currentTarget.value)} />
        <button class="tree-locate" title="Select current file in the tree" disabled={!files.length} onClick={locate}>
          <Octicon icon={icons.crosshairs} />
        </button>
      </div>
      <div>{rows(tree, 0, '', { query: filter.toLowerCase(), viewed, selected, onSelect: select, collapsed, onToggle })}</div>
    </nav>
  );
}
