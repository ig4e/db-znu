
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const api = (url, body) => fetch(url, body !== undefined ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sql: body }) } : {}).then((r) => r.json());

// ── syntax highlighting (same token rules as the engine's lexer) ──
const KW = new Set(('SELECT FROM WHERE GROUP BY HAVING ORDER ASC DESC NULLS FIRST LAST FETCH NEXT ROWS ROW ONLY JOIN INNER LEFT RIGHT FULL OUTER CROSS ON AND OR NOT AS IN IS NULL ' +
  'LIKE BETWEEN DISTINCT CASE WHEN THEN ELSE END EXISTS UNION ALL INTERSECT MINUS INSERT INTO VALUES UPDATE SET DELETE CREATE TABLE SEQUENCE DROP TRUNCATE IF ' +
  'CASCADE CONSTRAINTS PRIMARY FOREIGN KEY REFERENCES UNIQUE CHECK DEFAULT CONSTRAINT GENERATED ALWAYS IDENTITY START WITH INCREMENT COMMIT ROLLBACK SAVEPOINT TO ' +
  'DESC DESCRIBE NUMBER VARCHAR2 CHAR DATE INTEGER SYSDATE ROWNUM DUAL NEXTVAL CURRVAL').split(' '));
function highlight(sql) {
  return sql.replace(/(--[^\n]*|\/\*[\s\S]*?\*\/)|('(?:[^']|'')*'?)|(\b\d+(?:\.\d+)?\b)|([A-Za-z_][A-Za-z0-9_]*)(\s*\()?|([\s\S])/g, (m, cmt, str, num, word, paren, other) => {
    if (cmt) return `<span class="t-cmt">${esc(cmt)}</span>`;
    if (str) return `<span class="t-str">${esc(str)}</span>`;
    if (num) return `<span class="t-num">${num}</span>`;
    if (word) {
      const u = word.toUpperCase();
      if (KW.has(u)) return `<span class="t-kw">${word}</span>${paren ?? ''}`;
      if (paren) return `<span class="t-fn">${word}</span>${paren}`;
      return word;
    }
    return esc(other);
  }) + '\n';
}
const ta = $('sql'), hl = $('hl');
const icons = {
  library:'M4 4v16M9 4v16M14 5l5 15',
  expand:'M4 9V4h5m6 0h5v5M4 15v5h5m6 0h5v-5',
  restore:'M9 4v5H4m16 0h-5V4M4 15h5v5m6 0v-5h5',
  database:'M4 6a8 3 0 1 0 16 0 8 3 0 1 0-16 0v12a8 3 0 0 0 16 0V6M4 12a8 3 0 0 0 16 0',
  panel:'M3 4h18v16H3zM9 4v16', code:'m7 7-5 5 5 5m10-10 5 5-5 5M14 4l-4 16',
  play:'M6 4v16l13-8z', trash:'M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7',
  search:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0m-2 5 6 6',
  table:'M3 4h18v16H3zM3 10h18M3 15h18M10 10v10',
  close:'M6 6l12 12M18 6L6 18',
  copy:'M9 9h12v12H9zM15 6V3H3v12h3',
  chevron:'m9 6 6 6-6 6',
  tokens:'M3 5h7v5H3zM14 5h7v5h-7zM3 14h4v5H3zM11 14h10v5H11z',
  tree:'M9 3h6v5H9zM12 8v5M5 16v-3h14v3M2 16h6v5H2zM16 16h6v5h-6z',
  steps:'M3 4h9v4H3zM7 10h10v4H7zM12 16h9v4h-9z',
  check:'M4 12l5 5L20 6'
};
function icon(name) {
  return `<svg aria-hidden="true" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" fill="none"><path d="${icons[name]}"/></svg>`;
}
document.querySelectorAll('[data-icon]').forEach(el => el.insertAdjacentHTML('afterbegin', icon(el.dataset.icon)));

// Wrap long lines in both layers. Measure the painted lines to align the gutter.
function sync() {
  hl.innerHTML = highlight(ta.value);
  const lines = ta.value.split('\n');
  const mirror = document.createElement('div');
  mirror.innerHTML = lines.map(line => `<div>${esc(line) || '<br>'}</div>`).join('');
  hl.append(mirror);
  $('lines').innerHTML = [...mirror.children].map((line,i) =>
    `<div style="height:${line.offsetHeight}px">${i+1}</div>`).join('');
  mirror.remove();
  syncScroll();
}
function syncScroll() {
  hl.scrollTop = $('lines').scrollTop = ta.scrollTop;
}
new ResizeObserver(sync).observe(ta);
ta.addEventListener('scroll', syncScroll);
ta.addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); run(); }
  if (e.key === 'Tab' && !e.shiftKey) {
    e.preventDefault();
    ta.setRangeText('  ', ta.selectionStart, ta.selectionEnd, 'end');
    edited();
  }
});
let tab = 'results', results = [], busy = false;
const empty = text => `<div class="empty">${esc(text)}</div>`;
const failure = text => `<div class="msg err" role="alert">${esc(text)}</div>`;
function edited() {
  sync();
  results = [];
  document.querySelector('.active')?.classList.remove('active');
  show(tab);
}
ta.oninput = edited;
$('clear').onclick = () => { ta.value = ''; edited(); ta.focus(); };

function cell(v) {
  if (v === null) return '<td class="null">NULL</td>';
  if (typeof v === 'boolean') return `<td>${v ? 'TRUE' : 'FALSE'}</td>`;
  return `<td class="${typeof v === 'number' ? 'n' : ''}">${esc(v)}</td>`;
}
function table(r) {
  if (!r.columns.length) return '';
  return `<div class="overflow-auto"><table><thead><tr><th class="index">#</th>
    ${r.columns.map(c => `<th>${esc(c)}</th>`).join('')}</tr></thead>
    <tbody>${r.rows.map((row,i) => `<tr><td class="index">${i+1}</td>${row.map(cell).join('')}</tr>`).join('')}</tbody></table></div>`;
}
function trace(r) {
  if (!r.trace) return empty('Parsing stopped before execution.');
  const peak = Math.max(1, ...r.trace.map(step => step.count ?? 0));
  return r.trace.map(({stage,detail,count},i) => {
    const unit = ['GROUP BY','AGGREGATE','HAVING'].includes(stage) ? 'group' : 'row';
    const label = count === undefined ? '' : `${count} ${unit}${count === 1 ? '' : 's'}`;
    const bar = count === undefined ? '' : `<i aria-hidden="true"><i style="width:${100 * count / peak}%"></i></i>`;
    return `<div class="step"><span class="badge">${i+1}</span><b>${esc(stage)}</b><span>${esc(detail)}</span><strong>${bar}${label}</strong></div>`;
  }).join('');
}
function render(r) {
  const sql = results.length > 1 ? `<pre class="sql">${highlight(r.sql)}</pre>` : '';
  const body = tab === 'executor' ? trace(r) : table(r);
  const detail = results.length > 1 && !r.error ? `<div class="msg">${esc(r.message)}<time>${r.timeMs.toFixed(2)} ms</time></div>` : '';
  return `<div class="card">${sql}${detail}${body}${r.error ? failure(r.error) : ''}</div>`;
}

function runStatus() {
  if (busy) return 'Running…';
  if (!results.length) return '';
  const errors = results.filter(r => r.error).length;
  const elapsed = results.reduce((total,r) => total + (r.timeMs ?? 0), 0);
  let message = results.length === 1 ? results[0].message : `${results.length} statements`;
  if (errors) message = results.length === 1 ? 'Failed' : `${errors} of ${results.length} failed`;
  return `${errors ? '' : icon('check')}<span>${esc(message)}</span><time>${elapsed.toFixed(2)} ms</time>`;
}

let explainTimer;
function show(view) {
  if (view !== 'parser') expandTree(false);
  tab = view;
  $('status').innerHTML = runStatus();
  document.querySelectorAll('[data-tab]').forEach(b => b.setAttribute('aria-pressed', b.dataset.tab === tab));
  const out = $('out');
  out.scrollTop = 0;
  clearTimeout(explainTimer);
  if (!ta.value.trim() && !results.length) { out.innerHTML = empty('Write SQL or choose a query from the library.'); return; }
  if (tab === 'lexer' || tab === 'parser') {
    out.innerHTML = empty(tab === 'lexer' ? 'Tokenizing…' : 'Parsing…');
    explainTimer = setTimeout(explain, 140);
  } else {
    out.innerHTML = results.map(render).join('') || empty(busy ? 'Running…' : 'Run the query to see this view.');
  }
}
document.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => show(b.dataset.tab));

// Each non-empty object or list becomes a keyboard-accessible branch.
function astNode(key, value, depth = 0) {
  const label = `<span>${esc(key)}</span>`;
  if (value === null || typeof value !== 'object') {
    const color = typeof value === 'string' ? 'str' : typeof value === 'number' ? 'num' : 'kw';
    return `<div class="leaf">${label}: <span class="t-${color}">${esc(JSON.stringify(value))}</span></div>`;
  }
  const items = Object.entries(value);
  const list = Array.isArray(value);
  if (!items.length) return `<div class="leaf">${label}: ${list ? '[]' : '{}'}</div>`;
  const hint = list ? `[${items.length}]` : value.kind || value.type || '{…}';
  return `<details ${depth < 2 ? 'open' : ''}>
    <summary>${label}<span class="badge">${esc(hint)}</span></summary>
    <div class="branches">${items.map(([k,v]) => astNode(list ? `[${k}]` : k,v,depth+1)).join('')}</div>
  </details>`;
}

function expandTree(on) {
  document.querySelector('.work').classList.toggle('tree-expanded',on);
  const button = $('resizeTree');
  if (!button) return;
  button.title = on ? 'Restore parser' : 'Expand parser';
  button.setAttribute('aria-label',button.title);
  button.setAttribute('aria-pressed',on);
  button.innerHTML = icon(on ? 'restore' : 'expand');
}
async function copyText(button,text) {
  const original = button.innerHTML;
  button.disabled = true;
  try {
    await navigator.clipboard.writeText(text);
    button.textContent = 'Copied';
  } catch {
    button.textContent = 'Copy failed';
  }
  setTimeout(() => { button.innerHTML = original; button.disabled = false; }, 1400);
}

// Keep the JSON valid for copying. Only decorate the values, leaving keys neutral.
function highlightJson(json) {
  return json.replace(/"(?:\\.|[^"\\])*":?|true|false|null|-?\d+(?:\.\d+)?(?:e[+-]?\d+)?/g, token => {
    if (token.endsWith(':')) return esc(token);
    const color = token.startsWith('"') ? 'str' : /^[-\d]/.test(token) ? 'num' : 'kw';
    return `<span class="t-${color}">${esc(token)}</span>`;
  });
}

let astView = 'tree';
function renderParser(ast) {
  if (!ast.length) { $('out').innerHTML = empty('No statements to parse.'); return; }
  const json = JSON.stringify(ast.length === 1 ? ast[0] : ast,null,2);
  $('out').innerHTML = `<div class="tree-tools">
    <b>Abstract syntax tree</b>
    <div class="flex rounded-lg bg-neutral-100 p-0.5 dark:bg-neutral-800" role="group" aria-label="AST format">
      <button data-format="tree">Tree</button><button data-format="json">JSON</button>
    </div>
    <button id="toggleTree">Expand all</button>
    <button id="copyJson">Copy JSON</button>
    <button id="resizeTree"></button>
  </div><div class="ast" id="astTree">${ast.map((stmt,i) => astNode('Statement ' + (i+1),stmt)).join('')}</div>
  <pre class="sql" id="astJson"></pre>`;
  const resize = $('resizeTree');
  const toggle = $('toggleTree');
  const formats = document.querySelectorAll('[data-format]');
  function setFormat(format) {
    astView = format;
    const isJson = format === 'json';
    if (isJson && !$('astJson').hasChildNodes()) $('astJson').innerHTML = highlightJson(json);
    $('astJson').hidden = $('copyJson').hidden = !isJson;
    $('astTree').hidden = toggle.hidden = isJson;
    formats.forEach(b => b.setAttribute('aria-pressed',b.dataset.format === format));
    $('out').scrollTop = 0;
  }
  formats.forEach(b => b.onclick = () => setFormat(b.dataset.format));
  setFormat(astView);
  $('copyJson').onclick = e => copyText(e.currentTarget,json);
  expandTree(document.querySelector('.work').classList.contains('tree-expanded'));
  resize.onclick = () => expandTree(resize.ariaPressed !== 'true');
  toggle.onclick = () => {
    const open = toggle.textContent === 'Expand all';
    document.querySelectorAll('.ast details').forEach(node => node.open = open);
    toggle.textContent = open ? 'Collapse all' : 'Expand all';
  };
}

async function explain() {
  const sql = ta.value;
  const view = tab;
  const r = await api('/api/explain', sql).catch(e => ({error:e.message}));
  if (tab !== view || sql !== ta.value) return;
  if (r.error && (view === 'parser' || !r.tokens)) { $('out').innerHTML = failure(r.error); return; }
  if (view === 'parser') return renderParser(r.ast);
  const colors = { number:'num', string:'str', symbol:'kw' };
  $('out').innerHTML = `<div class="msg"><b>${r.tokens.length} tokens</b></div>
    <div class="tokens">${r.tokens.map(t => `<span class="tok t-${colors[t.kind] || 'word'}">${esc(t.text)}<b>${esc(t.kind)}</b></span>`).join('')}</div>`;
}

async function run(command) {
  const sql = ta.value;
  if (busy || (!command && !sql.trim())) return;
  expand(false);
  busy = $('run').disabled = true;
  if (!command) results = [];
  show(tab === 'executor' ? tab : 'results');
  try {
    const r = await api('/api/query', command || sql);
    if (r.error) throw new Error(r.error);
    if (ta.value === sql) results = command ? [...r.results,...results] : r.results;
    $('pending').hidden = !r.pending;
    await loadSchema();
  } catch (e) {
    results.push({sql:command || sql, error:e.message, columns:[]});
  } finally {
    busy = $('run').disabled = false;
    show(tab);
  }
}
$('run').onclick = () => run();
document.querySelectorAll('[data-sql]').forEach(b => b.onclick = () => run(b.dataset.sql));

// Grow the editor until the user restores it or runs the query.
function expand(on) {
  document.querySelector('.work').classList.toggle('expanded',on);
  const button = $('expand');
  button.title = on ? 'Restore editor' : 'Expand editor';
  button.setAttribute('aria-label',button.title);
  button.setAttribute('aria-pressed',on);
  button.innerHTML = icon(on ? 'restore' : 'expand');
}
$('expand').onclick = () => { expand($('expand').ariaPressed !== 'true'); ta.focus(); };

// Sidebar
const sides = document.querySelectorAll('[data-side]');
sides.forEach(button => button.onclick = () => {
  for (const side of sides) {
    side.setAttribute('aria-pressed',side === button);
    $(side.dataset.side).hidden = side !== button;
  }
});
const narrow = matchMedia('(max-width:800px)');
function sidebar(open) {
  $('sidebar').hidden = !open;
  $('toggle').setAttribute('aria-expanded',open);
}
sidebar(!narrow.matches);
narrow.onchange = () => sidebar(!narrow.matches);
$('toggle').onclick = () => sidebar($('sidebar').hidden);
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape' || dialog.open) return;
  expand(false);
  expandTree(false);
  if (narrow.matches) sidebar(false);
});
function choose(sql,button) {
  if (busy) return;
  if (narrow.matches) sidebar(false);
  if (button.classList.contains('definition')) tab = 'results';
  ta.value = sql;
  ta.scrollTop = 0;
  edited();
  button.classList.add('active');
  ta.focus();
  run();
}
const dialog = $('tableDialog');
$('closeDialog').onclick = () => dialog.close();
dialog.onclick = e => { if (e.target === dialog) dialog.close(); };

function showDefinition(table,button) {
  $('tableTitle').textContent = table.name;
  $('tableSql').innerHTML = highlight(table.sql);
  $('copySql').onclick = () => copyText($('copySql'),table.sql);
  $('viewRows').onclick = () => {
    dialog.close();
    choose(table.selectSql,button);
  };
  dialog.showModal();
  $('tableSql').scrollTop = 0;
}

async function loadSchema() {
  const {tables,pending} = await api('/api/schema');
  $('pending').hidden = !pending;
  $('tableCount').textContent = tables.length;
  const open = new Set([...$('schema').querySelectorAll('[aria-expanded=true]')].map(b => b.dataset.name));
  $('schema').innerHTML = tables.map((t,i) => `
    <div class="schema-entry">
      <div class="flex items-center">
        <button class="disclosure" data-name="${esc(t.name)}" aria-label="Columns of ${esc(t.name)}"
          aria-controls="columns-${i}" aria-expanded="${open.has(t.name)}">${icon('chevron')}</button>
        <button class="definition" title="Show CREATE TABLE" aria-haspopup="dialog">
          ${icon('table')}<span>${esc(t.name)}</span><small>${t.rows} rows</small>
        </button>
      </div>
      <div class="cols" id="columns-${i}" ${open.has(t.name) ? '' : 'hidden'}>
        ${t.columns.map(c => `<div class="col">${esc(c.name)}
          ${c.pk ? '<span class="badge pk">PK</span>' : ''}
          ${c.fk ? `<span class="badge">FK → ${esc(c.fk)}</span>` : ''}
          <span class="type">${esc(c.type)}</span></div>`).join('')}
        <button class="rows">View rows</button>
      </div>
    </div>`).join('') || empty('No tables yet');
  $('schema').querySelectorAll('.schema-entry').forEach((entry,i) => {
    const arrow = entry.querySelector('.disclosure');
    const columns = entry.querySelector('.cols');
    const name = entry.querySelector('.definition');
    arrow.onclick = () => {
      columns.hidden = !columns.hidden;
      arrow.setAttribute('aria-expanded',!columns.hidden);
    };
    name.onclick = () => showDefinition(tables[i],name);
    entry.querySelector('.rows').onclick = () => choose(tables[i].selectSql,name);
  });
}
let examples = [];
function renderExamples() {
  const q = $('search').value.toLowerCase().trim();
  const sections = new Map();
  examples.forEach((ex,i) => {
    if (!(ex.title+' '+ex.sql).toLowerCase().includes(q)) return;
    const match = ex.title.match(/^([QB](\d+)):?\s*(.*)/);
    const id = match ? match[1] : 'Q1\u20132';
    const number = Number(match?.[2]);
    const title = match ? match[3] : 'Rebuild database';
    const bonus = id.startsWith('B');
    const group = bonus ? 'Oracle features' : !match ? 'Setup' :
      number < 21 ? 'Filtering & sorting' : number < 30 ? 'Functions' : 'Joins & grouping';
    if (!sections.has(group)) sections.set(group, []);
    sections.get(group).push(`<button class="example" data-i="${i}" title="${esc(title)}">
      <b class="${bonus ? 'bonus' : ''}">${id}</b><span>${esc(title)}</span></button>`);
  });
  const html = [...sections].map(([group,items]) => {
    const open = q || group === 'Filtering & sorting';
    return `<details ${open ? 'open' : ''}><summary>${group}<small>${items.length}</small></summary>${items.join('')}</details>`;
  }).join('');
  $('examples').innerHTML = html || empty('No matching queries');
  $('examples').querySelectorAll('button').forEach(b => b.onclick = () => choose(examples[b.dataset.i].sql,b));
}
$('search').oninput = renderExamples;
api('/api/examples').then(data => { examples = data; renderExamples(); }).catch(e => $('examples').innerHTML = failure(e.message));
sync();
run();
