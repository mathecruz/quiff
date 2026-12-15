// Select diff lines by clicking line numbers (shift-click extends), like GitHub, to ask Claude about them.
// diff2html owns the table, so this works on its DOM directly.

const SIDE_TYPES = { 'd2h-del': '-', 'd2h-ins': '+', 'd2h-cntx': ' ' };

// A selectable row: a diff line from the parsed diff. Hunk headers, thread rows and lines revealed by "expand
// context" (not part of the diff, so a thread there could never be anchored again) are not.
function rowInfo(row) {
  const number = row.querySelector(':scope > td.d2h-code-linenumber');
  if (!number || number.classList.contains('d2h-info') || row.classList.contains('expanded-line')) return null;
  const code = number.nextElementSibling;
  const kind = Object.keys(SIDE_TYPES).find(c => code?.classList.contains(c));
  if (!kind) return null;
  const num = selector => parseInt(number.querySelector(selector)?.textContent, 10) || null;
  return {
    row,
    prefix: SIDE_TYPES[kind],
    oldNumber: num('.line-num1'),
    newNumber: num('.line-num2'),
    content: code.querySelector('.d2h-code-line-ctn')?.textContent ?? '',
  };
}

// The selected rows as a thread anchor (without path): the new side unless only deleted lines are selected.
function describe(infos) {
  const side = infos.every(i => i.prefix === '-') ? 'old' : 'new';
  const own = infos.filter(i => (side === 'old' ? i.prefix !== '+' : i.prefix !== '-'));
  const numbers = own.map(i => (side === 'old' ? i.oldNumber : i.newNumber));
  return {
    side,
    start: numbers[0],
    end: numbers.at(-1),
    rows: infos.map(i => i.row),
    text: own.map(i => i.content),
    lines: infos.map(i => i.prefix + i.content),
  };
}

// Calls onSelect(selection) or onSelect(null) when cleared. Returns a function that detaches the listeners.
export function attachLineSelection(wrapper, onSelect) {
  const tbody = wrapper.querySelector('.d2h-diff-tbody');
  if (!tbody) return () => {};
  let anchor = null;
  let selected = [];

  const paint = rows => {
    selected.forEach(row => row.classList.remove('selected-line'));
    selected = rows;
    selected.forEach(row => row.classList.add('selected-line'));
  };
  const clear = () => {
    if (!selected.length) return;
    anchor = null;
    paint([]);
    onSelect(null);
  };

  // Rows from one to the other, if every row in between is a selectable line (no hunk boundary in the way).
  const range = (from, to) => {
    const rows = [...tbody.children].filter(row => !row.classList.contains('thread-row') && !row.classList.contains('ask-row'));
    let [a, b] = [rows.indexOf(from), rows.indexOf(to)];
    if (a > b) [a, b] = [b, a];
    const infos = rows.slice(a, b + 1).map(rowInfo);
    return infos.every(Boolean) ? infos : null;
  };

  const onClick = e => {
    const cell = e.target.closest('td.d2h-code-linenumber');
    const info = cell && tbody.contains(cell) && rowInfo(cell.parentElement);
    if (!info) return;
    const infos = e.shiftKey && anchor ? range(anchor, info.row) : null;
    if (infos) {
      e.preventDefault();
      getSelection()?.removeAllRanges();
    } else {
      anchor = info.row;
    }
    const chosen = infos ?? [info];
    paint(chosen.map(i => i.row));
    onSelect(describe(chosen));
  };
  const onKey = e => { if (e.key === 'Escape') clear(); };
  const onOutside = e => { if (!wrapper.contains(e.target)) clear(); };

  tbody.addEventListener('click', onClick);
  document.addEventListener('keydown', onKey);
  document.addEventListener('click', onOutside);
  return () => {
    tbody.removeEventListener('click', onClick);
    document.removeEventListener('keydown', onKey);
    document.removeEventListener('click', onOutside);
    paint([]);
  };
}
