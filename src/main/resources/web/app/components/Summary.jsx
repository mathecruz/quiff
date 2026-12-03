const plural = (n, word) => `${word}${n === 1 ? '' : 's'}`;

export function Summary({ data, files }) {
  if (!data) return <div class="summary" />;
  const add = files.reduce((n, f) => n + f.addedLines, 0);
  const del = files.reduce((n, f) => n + f.deletedLines, 0);
  return (
    <div class="summary">
      <span><b>{data.commits.length}</b> {plural(data.commits.length, 'commit')}</span>
      <span><b>{files.length}</b> {plural(files.length, 'file')} changed</span>
      <span><b class="add">+{add}</b> <b class="del">−{del}</b></span>
      <span>merge base <span class="sha">{data.mergeBase.slice(0, 9)}</span></span>
    </div>
  );
}
