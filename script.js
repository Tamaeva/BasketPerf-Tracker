'use strict';

const KEY = 'basketperf-matchs';
const STATS = ['m2', 'a2', 'm3', 'a3', 'm1', 'a1', 'reb', 'ast', 'stl', 'blk', 'to', 'pf'];
const OPTIONAL = ['us', 'them', 'min']; // vides = non renseignés (et non zéro)
const SHOTS = [['m2', 'a2', '2 points'], ['m3', 'a3', '3 points'], ['m1', 'a1', 'Lancers francs']];

const $ = id => document.getElementById(id);
const form = $('form'), dialog = $('dialog');

/* ---------- calculs ---------- */
const points = m => 2 * m.m2 + 3 * m.m3 + m.m1;
const evaluation = m => points(m) + m.reb + m.ast + m.stl + m.blk
  - (m.a2 - m.m2) - (m.a3 - m.m3) - (m.a1 - m.m1) - m.to;
const ratio = (made, att) => att ? 100 * made / att : null;
const sum = (list, get) => list.reduce((t, m) => t + get(m), 0);
const mean = values => values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;

const METRICS = {
  pts: ['Points', points],
  reb: ['Rebonds', m => m.reb],
  ast: ['Passes décisives', m => m.ast],
  eval: ['Évaluation', evaluation],
  fg: ['Réussite aux tirs (%)', m => ratio(m.m2 + m.m3, m.a2 + m.a3), true],
  stl: ['Interceptions', m => m.stl],
  blk: ['Contres', m => m.blk],
  to: ['Balles perdues', m => m.to],
};

/* ---------- formats ---------- */
const nf1 = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });
const nf0 = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 });
const num = v => v == null ? '–' : nf1.format(v);
const pct = v => v == null ? '–' : nf0.format(v) + ' %';
const asDate = iso => new Date(iso + 'T12:00:00');
const longDate = iso => asDate(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });
const shortDate = iso => asDate(iso).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' });
const plural = (n, word) => `${n} ${word}${n > 1 ? 's' : ''}`;
const today = () => {
  const d = new Date();
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
};
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

/* ---------- données ---------- */
// Vérifie un match (saisi, stocké ou importé). Renvoie { match } ou { error, field }.
function check(raw) {
  if (!raw || typeof raw !== 'object') return { error: 'Match illisible.' };
  const m = { id: typeof raw.id === 'string' && raw.id ? raw.id : newId() };
  m.date = String(raw.date || '');
  const d = /^\d{4}-\d{2}-\d{2}$/.test(m.date) ? new Date(m.date + 'T00:00:00Z') : null;
  if (!d || isNaN(d) || d.toISOString().slice(0, 10) !== m.date) return { error: 'Indique la date du match.', field: 'date' };
  m.opponent = String(raw.opponent || '').trim().slice(0, 60);
  if (!m.opponent) return { error: "Indique le nom de l'adversaire.", field: 'opponent' };
  for (const k of [...OPTIONAL, ...STATS]) {
    const v = raw[k];
    if (v == null || v === '') { m[k] = OPTIONAL.includes(k) ? null : 0; continue; }
    const n = Number(v);
    if (!Number.isInteger(n) || n < 0 || n > 300) return { error: 'Entre un nombre entier entre 0 et 300.', field: k };
    m[k] = n;
  }
  if ((m.us == null) !== (m.them == null)) return { error: 'Indique les deux scores, ou aucun.', field: m.us == null ? 'us' : 'them' };
  for (const [made, att, label] of SHOTS) {
    if (m[made] > m[att]) return { error: `${label} : tu as noté plus de tirs réussis (${m[made]}) que de tirs tentés (${m[att]}).`, field: att };
  }
  return { match: m };
}

const readable = list => list.map(check).filter(r => r.match).map(r => r.match);
const sorted = list => [...list].sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : 0);

function load() {
  let text;
  try {
    text = localStorage.getItem(KEY);
  } catch (e) {
    notice("Ce navigateur bloque l'enregistrement : tes matchs seront perdus à la fermeture de la page.");
    return [];
  }
  if (!text) return [];
  let list;
  try { list = JSON.parse(text); } catch (e) { /* traité juste après */ }
  const ok = Array.isArray(list) ? readable(list) : [];
  if (!Array.isArray(list) || ok.length < list.length) {
    // on garde une copie des données abîmées au lieu de les écraser
    try { localStorage.setItem(KEY + '-illisible', text); } catch (e) { /* plus de place */ }
    notice('Certains matchs enregistrés sont illisibles. Importe ta dernière sauvegarde si tu en as une.');
  }
  return sorted(ok);
}

function save(list) {
  matches = sorted(list);
  try {
    localStorage.setItem(KEY, JSON.stringify(matches));
    notice('');
  } catch (e) {
    notice("L'enregistrement a échoué. Exporte tes matchs avant de fermer la page.");
  }
  render();
}

function notice(text) {
  $('notice').textContent = text;
  $('notice').hidden = !text;
}

/* ---------- affichage ---------- */
function el(tag, props = {}, ...children) {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...children);
  return n;
}
function svg(tag, attrs = {}, text) {
  const n = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const k in attrs) n.setAttribute(k, attrs[k]);
  if (text != null) n.textContent = text;
  return n;
}

function visible() {
  const n = Number($('period').value);
  return n ? matches.slice(-n) : matches;
}

function render() {
  $('empty').hidden = matches.length > 0;
  $('content').hidden = matches.length === 0;
  $('export').disabled = matches.length === 0;
  if (!matches.length) return;
  const list = visible();

  const scored = list.filter(m => m.us != null);
  const wins = scored.filter(m => m.us > m.them).length;
  const losses = scored.filter(m => m.us < m.them).length;
  $('record').textContent = plural(list.length, 'match')
    + (scored.length ? ` · ${plural(wins, 'victoire')}, ${plural(losses, 'défaite')}` : '');

  const avg = get => num(mean(list.map(get).filter(v => v != null)));
  $('avgPts').textContent = avg(points);
  $('avgs').replaceChildren(...[
    ['Rebonds', m => m.reb], ['Passes', m => m.ast], ['Évaluation', evaluation],
    ['Interceptions', m => m.stl], ['Contres', m => m.blk], ['Minutes', m => m.min],
  ].map(([label, get]) => el('div', {}, el('dt', { textContent: label }), el('dd', { textContent: avg(get) }))));

  $('shots').replaceChildren(...SHOTS.map(([made, att, label]) => {
    const m = sum(list, x => x[made]), a = sum(list, x => x[att]), r = ratio(m, a);
    const fill = el('i');
    fill.style.width = (r || 0) + '%';
    return el('div', { className: 'shot' },
      el('p', {}, el('span', { textContent: label }), el('b', { textContent: pct(r) })),
      el('div', { className: 'meter' }, fill),
      el('small', { textContent: a ? `${m} sur ${a}` : 'Aucun tir tenté' }));
  }));

  $('rows').replaceChildren(...[...list].reverse().map(m => {
    const open = el('button', { type: 'button', className: 'open', textContent: m.opponent, title: 'Modifier ce match' });
    open.onclick = () => openForm(m);
    const result = m.us == null ? '–' : `${m.us > m.them ? 'V' : m.us < m.them ? 'D' : 'N'} ${m.us}–${m.them}`;
    const cells = [longDate(m.date), open, result, m.min ?? '–', points(m), m.reb, m.ast,
      `${m.m2 + m.m3}/${m.a2 + m.a3}`, `${m.m3}/${m.a3}`, `${m.m1}/${m.a1}`, m.stl, m.blk, m.to, m.pf, evaluation(m)];
    return el('tr', {}, ...cells.map(c => el('td', {}, c instanceof Node ? c : String(c))));
  }));

  drawChart(list);
}

function ticks(min, max) {
  const raw = (max - min) / 4, p = 10 ** Math.floor(Math.log10(raw));
  const step = Math.max(1, [1, 2, 5, 10].find(k => k * p >= raw) * p);
  const out = [];
  for (let v = Math.floor(min / step) * step; ; v += step) { out.push(v); if (v >= max) return out; }
}

function drawChart(list) {
  const box = $('chart');
  const [label, get, isPct] = METRICS[$('metric').value];
  const fmt = isPct ? pct : num;
  const data = list.map(m => ({ m, v: get(m) })).filter(d => d.v != null);
  if (!data.length) return box.replaceChildren(el('p', { className: 'none', textContent: 'Aucun tir tenté sur cette période.' }));

  const W = Math.max(240, box.clientWidth), H = 240;
  const L = isPct ? 48 : 36, R = isPct ? 56 : 40, T = 28, B = 30;
  const values = data.map(d => d.v), average = mean(values);
  const ys = isPct ? [0, 25, 50, 75, 100] : ticks(Math.min(0, ...values), Math.max(4, ...values));
  const lo = ys[0], hi = ys[ys.length - 1];
  const x = i => data.length === 1 ? (L + W - R) / 2 : L + i * (W - L - R) / (data.length - 1);
  const y = v => T + (hi - v) * (H - T - B) / (hi - lo);

  const root = svg('svg', { viewBox: `0 0 ${W} ${H}`, height: H, tabindex: 0, role: 'img',
    'aria-label': `${label} par match, moyenne ${fmt(average)}. Flèches gauche et droite pour parcourir les matchs.` });
  for (const t of ys) root.append(
    svg('line', { class: 'grid', x1: L, x2: W - R, y1: y(t), y2: y(t) }),
    svg('text', { x: L - 8, y: y(t) + 4, 'text-anchor': 'end' }, isPct ? pct(t) : nf0.format(t)));

  // une date sur n, en partant du dernier match, pour éviter les chevauchements
  const every = Math.ceil(data.length / Math.max(2, Math.floor((W - L - R) / 64)));
  const last = data.length - 1;
  data.forEach((d, i) => {
    if ((last - i) % every === 0) root.append(svg('text', { x: x(i), y: H - 8, 'text-anchor': 'middle' }, shortDate(d.m.date)));
  });

  root.append(
    svg('line', { class: 'avg', x1: L, x2: L + 26, y1: 10, y2: 10 }),
    svg('text', { x: L + 34, y: 14 }, `Moyenne : ${fmt(average)}`),
    svg('line', { class: 'avg', x1: L, x2: W - R, y1: y(average), y2: y(average) }),
    svg('path', { class: 'series', d: data.map((d, i) => `${i ? 'L' : 'M'}${x(i)} ${y(d.v)}`).join('') }));
  data.forEach((d, i) => {
    if (data.length <= 20 || i === last) root.append(svg('circle', { class: 'dot', cx: x(i), cy: y(d.v), r: 5 }));
  });
  root.append(svg('text', { class: 'end', x: x(last) + 10, y: y(data[last].v) + 5 }, fmt(data[last].v)));

  const cross = svg('line', { class: 'cross', y1: T, y2: H - B, visibility: 'hidden' });
  const focus = svg('circle', { class: 'dot', r: 7, visibility: 'hidden' });
  root.append(cross, focus);
  const tip = el('div', { className: 'tip', hidden: true });
  box.replaceChildren(root, tip);

  let current = last;
  const show = i => {
    current = i;
    const { m, v } = data[i];
    cross.setAttribute('x1', x(i)); cross.setAttribute('x2', x(i));
    focus.setAttribute('cx', x(i)); focus.setAttribute('cy', y(v));
    cross.setAttribute('visibility', 'visible'); focus.setAttribute('visibility', 'visible');
    tip.replaceChildren(el('b', { textContent: fmt(v) }), `${m.opponent}, ${longDate(m.date)}`);
    tip.hidden = false;
    const w = tip.offsetWidth;
    tip.style.left = (x(i) + 14 + w > W ? Math.max(0, x(i) - w - 14) : x(i) + 14) + 'px';
  };
  const hide = () => {
    tip.hidden = true;
    cross.setAttribute('visibility', 'hidden'); focus.setAttribute('visibility', 'hidden');
  };
  const fromPointer = e => {
    const px = e.clientX - root.getBoundingClientRect().left;
    show(data.reduce((best, _, i) => Math.abs(x(i) - px) < Math.abs(x(best) - px) ? i : best, 0));
  };
  root.addEventListener('pointermove', fromPointer);
  root.addEventListener('pointerdown', fromPointer);
  root.addEventListener('pointerleave', hide);
  root.addEventListener('focus', () => show(current));
  root.addEventListener('blur', hide);
  root.addEventListener('keydown', e => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (!step) return;
    e.preventDefault();
    show(Math.min(last, Math.max(0, current + step)));
  });
}

/* ---------- formulaire ---------- */
let editing = null;

function openForm(match) {
  editing = match || null;
  form.reset();
  clearError();
  $('dialogTitle').textContent = match ? 'Modifier le match' : 'Ajouter un match';
  $('delete').hidden = !match;
  if (match) {
    for (const k of ['date', 'opponent', ...OPTIONAL, ...STATS]) form.elements[k].value = match[k] ?? '';
  } else {
    form.elements.date.value = today();
  }
  updateTotal();
  dialog.showModal();
  dialog.scrollTop = 0;
  if (!match) form.elements.opponent.focus();
}

function clearError() {
  $('error').hidden = true;
  form.querySelectorAll('[aria-invalid]').forEach(i => i.removeAttribute('aria-invalid'));
}

function updateTotal() {
  const v = k => Number(form.elements[k].value) || 0;
  $('total').textContent = plural(points({ m1: v('m1'), m2: v('m2'), m3: v('m3') }), 'point');
}

form.querySelectorAll('input[type=number]').forEach(i => {
  i.min = 0; i.max = 300; i.step = 1; i.inputMode = 'numeric';
  i.placeholder = OPTIONAL.includes(i.name) ? '' : '0';
});
form.addEventListener('input', () => { clearError(); updateTotal(); });
form.addEventListener('submit', e => {
  e.preventDefault();
  clearError();
  const bad = [...form.elements].find(i => i.validity && i.validity.badInput);
  const { match, error, field } = bad
    ? { error: bad.name === 'date' ? 'Indique la date complète du match.' : 'Entre un nombre entier entre 0 et 300.', field: bad.name }
    : check({ ...Object.fromEntries(new FormData(form)), id: editing ? editing.id : newId() });
  if (error) {
    $('error').textContent = error;
    $('error').hidden = false;
    form.elements[field].setAttribute('aria-invalid', 'true');
    form.elements[field].focus();
    return;
  }
  dialog.close();
  save([...matches.filter(m => m.id !== match.id), match]);
  toast(editing ? 'Match modifié.' : 'Match ajouté.');
});
$('cancel').onclick = () => dialog.close();
$('delete').onclick = () => {
  const gone = editing;
  dialog.close();
  save(matches.filter(m => m.id !== gone.id));
  toast('Match supprimé.', () => save([...matches.filter(m => m.id !== gone.id), gone]));
};
document.querySelectorAll('[data-add]').forEach(b => { b.onclick = () => openForm(); });

/* ---------- messages ---------- */
let toastTimer;
function toast(text, undo) {
  const t = $('toast'), button = t.querySelector('button');
  clearTimeout(toastTimer);
  t.hidden = false;
  t.querySelector('span').textContent = text;
  button.hidden = !undo;
  button.onclick = () => { t.hidden = true; undo(); };
  toastTimer = setTimeout(() => { t.hidden = true; }, undo ? 10000 : 5000);
}

/* ---------- sauvegarde ---------- */
const app = window.BasketPerfApp; // présent uniquement dans l'application Android
$('install').hidden = Boolean(app);
$('where').textContent = app ? 'cette application' : 'ce navigateur';

$('export').onclick = () => {
  const name = `basketperf-${today()}.json`, text = JSON.stringify(matches, null, 2);
  if (app) return app.save(name, text);
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = el('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
$('import').onclick = () => $('file').click();
$('file').onchange = async e => {
  const file = e.target.files[0];
  if (!file) return;
  let list;
  try { list = JSON.parse(await file.text()); } catch (err) { /* traité juste après */ }
  e.target.value = '';
  const ok = Array.isArray(list) ? readable(list) : [];
  if (!ok.length) return toast('Ce fichier ne contient aucun match. Choisis un fichier créé avec « Exporter ».');
  // un match déjà présent est remplacé, les autres sont ajoutés
  const merged = new Map(matches.map(m => [m.id, m]));
  ok.forEach(m => merged.set(m.id, m));
  save([...merged.values()]);
  const skipped = list.length - ok.length;
  toast(`Import terminé : ${plural(ok.length, 'match')}` + (skipped ? `, ${plural(skipped, 'ligne')} illisible${skipped > 1 ? 's' : ''}.` : '.'));
};

/* ---------- démarrage ---------- */
$('metric').append(...Object.entries(METRICS).map(([k, [label]]) => new Option(label, k)));
$('period').onchange = render;
$('metric').onchange = () => drawChart(visible());
let matches = load();
render();
let width = 0;
new ResizeObserver(() => {
  const w = $('chart').clientWidth;
  if (w && w !== width) { width = w; drawChart(visible()); }
}).observe($('content'));
// garde deux onglets ouverts synchronisés
window.addEventListener('storage', e => { if (e.key === KEY) { matches = load(); render(); } });
