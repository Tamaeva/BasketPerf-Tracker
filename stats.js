'use strict';
/* Dates, planning, calculs de suivi, terrain et graphiques. */

/* ---------- petits outils ---------- */
function el(tag, props = {}, ...children) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) n[k] = v;
    else if (k in n && k !== 'list') n[k] = v;
    else n.setAttribute(k, v === true ? '' : v);
  }
  n.append(...children.flat().filter(c => c != null && c !== false));
  return n;
}
function svg(tag, attrs = {}, ...children) {
  const n = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const k in attrs) if (attrs[k] != null) n.setAttribute(k, attrs[k]);
  n.append(...children);
  return n;
}
const nf1 = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });
const nf0 = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 });
const pct = v => v == null ? '–' : nf0.format(v) + ' %';
const plural = (n, word) => `${nf1.format(n)} ${word}${n >= 2 ? 's' : ''}`;

const isoDay = d => [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
const today = () => isoDay(new Date());
const asDate = iso => new Date(iso + 'T12:00:00');
const addDays = (iso, n) => { const d = asDate(iso); d.setDate(d.getDate() + n); return isoDay(d); };
const shortDate = iso => asDate(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
const dayName = iso => {
  const gap = Math.round((asDate(iso) - asDate(today())) / 864e5);
  const full = asDate(iso).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
  return { '-1': 'Hier', 0: "Aujourd'hui", 1: 'Demain' }[gap] || full[0].toUpperCase() + full.slice(1);
};

/* ---------- planning ---------- */
const weekStart = day => addDays(day, -((asDate(day).getDay() + 6) % 7)); // lundi
const weekDays = monday => [0, 1, 2, 3, 4, 5, 6].map(n => addDays(monday, n));
const inStep = (s, day) => day >= s.from && (!s.to || day <= s.to);
const covers = (schedule, day) => schedule.some(s => inStep(s, day) && s.days.includes(asDate(day).getDay()));
const isActive = (ex, day) => day >= ex.from_day && (!ex.until_day || day <= ex.until_day);
// programme dont le joueur choisit les jours : ce qui est demandé et placé dans la semaine
const freeStep = (p, day) => p.schedule.find(s => s.per_week && inStep(s, day));
function weekPlan(data, p, monday) {
  const days = weekDays(monday).filter(d => freeStep(p, d) && data.exercises.some(ex => ex.program_id === p.id && isActive(ex, d)));
  return { days, quota: days.length ? Math.min(days.length, freeStep(p, days[days.length - 1]).per_week) : 0,
    placed: days.filter(d => data.sessions.some(s => s.program_id === p.id && s.day === d)) };
}
// exercice ajouté par le joueur lui-même : un jour précis, sans programme
const isExtra = ex => !ex.program_id;
function isPlanned(data, ex, day) {
  if (isExtra(ex)) return isActive(ex, day);
  const p = data.programs.find(x => x.id === ex.program_id);
  return Boolean(p) && isActive(ex, day)
    && (covers(p.schedule, day) || (Boolean(freeStep(p, day)) && data.sessions.some(s => s.program_id === p.id && s.day === day)));
}
const entryOf = (data, ex, day) => data.entries.find(e => e.exercise_id === ex.id && e.day === day);
// ce qu'il y a à faire un jour donné, plus ce qui a déjà été enregistré ce jour-là
const dayList = (data, day) => data.exercises
  .map(ex => ({ ex, entry: entryOf(data, ex, day) }))
  .filter(({ ex, entry }) => entry || isPlanned(data, ex, day));
// séances de la semaine jamais placées par le joueur : manquées le dernier jour possible
function unplacedOn(data, p, day) {
  if (!freeStep(p, day)) return 0;
  const { days, quota, placed } = weekPlan(data, p, weekStart(day));
  return days[days.length - 1] === day ? Math.max(0, quota - placed.length) : 0;
}
// bilan d'une journée finie, pour prévenir l'entraîneur, sans les exercices ajoutés par le joueur. Même calcul que day_report dans supabase.sql.
function dayReport(data, day) {
  const list = dayList(data, day).filter(i => !isExtra(i.ex));
  return { planned: list.length, done: list.filter(i => i.entry?.done).length, unplaced: data.programs.reduce((n, p) => n + unplacedOn(data, p, day), 0) };
}

/* ---------- agenda ---------- */
// heure d'une séance : celle de ce jour, sinon l'heure habituelle du programme à cette date, sinon 18 h pendant 1 h
const DEFAULT_TIME = { hour: '18:00', minutes: 60 };
function timeOf(data, programId, day) {
  const mine = (data.times || []).filter(t => (t.program_id || null) === (programId || null));
  const t = mine.find(x => !x.usual && x.day === day) || mine.filter(x => x.usual && x.day <= day).sort((a, b) => a.day < b.day ? 1 : -1)[0];
  return t ? { hour: t.hour.slice(0, 5), minutes: t.minutes } : DEFAULT_TIME;
}
const minutesOf = hour => +hour.slice(0, 2) * 60 + +hour.slice(3, 5);
const hourOf = minutes => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
// séances d'un jour : une par programme, plus une pour les exercices ajoutés par le joueur. Même calcul que calendar_events dans supabase.sql.
function agendaDay(data, day) {
  const list = dayList(data, day);
  const groups = data.programs.map(p => ({ p, items: list.filter(i => i.ex.program_id === p.id) })).concat({ p: null, items: list.filter(i => isExtra(i.ex)) });
  return groups.filter(g => g.items.length).map(({ p, items }) => {
    const t = timeOf(data, p?.id, day), start = minutesOf(t.hour);
    return { p, day, items, ...t, start, end: start + t.minutes, title: p ? p.name : 'Exercices ajoutés', done: items.every(i => i.entry?.done) };
  }).sort((a, b) => a.start - b.start || a.title.localeCompare(b.title));
}

/* ---------- calculs ---------- */
const sum = (list, get) => list.reduce((t, x) => t + get(x), 0);
const ratio = (a, b) => b ? 100 * a / b : null;

function compute(data, from) {
  const now = today(), byId = new Map(data.exercises.map(e => [e.id, e]));
  const done = new Map(data.entries.map(e => [e.exercise_id + e.day, e]));
  const starts = data.programs.flatMap(p => p.schedule.map(s => s.from)).concat(data.entries.map(e => e.day));
  const first = starts.length ? starts.reduce((a, b) => a < b ? a : b) : now;
  const begin = !from || first > from ? first : from;
  const days = [];
  // la série en cours se lit sur tout l'historique, le reste sur la période choisie
  for (let d = first; d <= now; d = addDays(d, 1)) {
    const all = data.exercises.filter(ex => done.has(ex.id + d) || isPlanned(data, ex, d)).map(ex => ({ ex, entry: done.get(ex.id + d) }))
      .filter(i => !isExtra(i.ex) || i.entry?.done); // un ajout du joueur compte s'il est fait, jamais comme un manque
    if (d < now) for (const p of data.programs) {
      const exercises = data.exercises.filter(ex => ex.program_id === p.id && isActive(ex, d));
      for (let n = unplacedOn(data, p, d); n > 0; n--) all.push(...exercises.map(ex => ({ ex })));
    }
    const items = d < now ? all : all.filter(i => i.entry?.done); // la journée en cours ne compte pas contre le joueur
    days.push({ day: d, planned: items.length, done: items.filter(i => i.entry?.done).length, items, total: all.length });
  }
  let streak = 0;
  for (const d of [...days].reverse()) {
    if (!d.total || (d.day === now && d.done < d.total)) continue;
    if (d.done < d.total) break;
    streak++;
  }
  const period = days.filter(d => d.day >= begin);
  const entries = data.entries.filter(e => e.day >= begin && e.day <= now).map(e => ({ ...e, ex: byId.get(e.exercise_id) }));
  const shots = entries.filter(e => isShot(e.ex) && e.attempts);

  const span = period.length, size = span <= 14 ? 'day' : span <= 190 ? 'week' : 'month';
  const bucketOf = d => size === 'day' ? d : size === 'month' ? d.slice(0, 7) + '-01' : weekStart(d);
  const buckets = new Map();
  for (const d of period) {
    const k = bucketOf(d.day);
    if (!buckets.has(k)) buckets.set(k, { key: k, planned: 0, done: 0, made: 0, attempts: 0, reps: 0 });
    const b = buckets.get(k);
    b.planned += d.planned; b.done += d.done;
  }
  for (const e of entries) {
    const b = buckets.get(bucketOf(e.day));
    b.made += e.made; b.attempts += e.attempts; b.reps += e.reps_out + e.reps_back;
  }

  const spots = new Map();
  for (const e of shots) {
    const k = `${Math.round(e.ex.details.x * 20)},${Math.round(e.ex.details.y * 20)}`; // ~75 cm
    if (!spots.has(k)) spots.set(k, { x: e.ex.details.x, y: e.ex.details.y, made: 0, attempts: 0 });
    const s = spots.get(k);
    s.made += e.made; s.attempts += e.attempts;
  }

  // un exercice repris par le joueur compte avec l'original ; ses propres exercices se regroupent par nom
  const groupOf = ex => isExtra(ex) ? ex.source_id || ex.type + ex.name.trim().toLowerCase() : ex.id;
  const groups = new Map();
  for (const ex of data.exercises) groups.set(groupOf(ex), [...(groups.get(groupOf(ex)) || []), ex]);
  const perExercise = [...groups.values()].map(list => {
    const items = period.flatMap(d => d.items.filter(i => list.includes(i.ex)));
    const own = entries.filter(e => list.includes(e.ex));
    return { ex: list.find(x => !isExtra(x)) || list[list.length - 1], planned: items.length, done: items.filter(i => i.entry?.done).length, rate: ratio(sum(own, e => e.made), sum(own, e => e.attempts)) };
  }).filter(r => r.planned);

  // réussite par geste et par main, pour tout ce qui se compte en réussis sur essais
  const moves = new Map();
  for (const e of entries.filter(e => isCount(e.ex) && e.attempts)) {
    const k = typeName(e.ex.type === 'panier' && !e.ex.details.move ? { ...e.ex, details: { ...e.ex.details, move: 'Tir' } } : e.ex);
    if (!moves.has(k)) moves.set(k, { name: k, made: 0, attempts: 0 });
    moves.get(k).made += e.made; moves.get(k).attempts += e.attempts;
  }

  return {
    size, streak, perExercise, moves: [...moves.values()].sort((a, b) => b.attempts - a.attempts), buckets: [...buckets.values()], spots: [...spots.values()],
    planned: sum(period, d => d.planned), done: sum(period, d => d.done),
    made: sum(shots, e => e.made), attempts: sum(shots, e => e.attempts), reps: sum(entries, e => e.reps_out + e.reps_back),
  };
}

/* ---------- terrain : demi-terrain FIBA, 15 m sur 14 m, panier en haut ---------- */
const HOOP = { x: 7.5, y: 1.575 };
function zoneName(x, y) {
  const dx = x * 15 - HOOP.x, dy = y * 14 - HOOP.y, dist = Math.hypot(dx, dy);
  if (dist < 1.8) return 'Sous le panier';
  if (Math.abs(dx) < .7 && Math.abs(y * 14 - 5.8) < .5) return 'Lancer franc';
  const three = dy < 1.42 ? Math.abs(dx) >= 6.6 : dist >= 6.75;
  const angle = Math.atan2(dy, Math.abs(dx)) * 180 / Math.PI, side = dx < 0 ? 'gauche' : 'droite';
  const where = angle > 68 ? 'dans l’axe' : angle > 25 ? 'aile ' + side : (three ? 'corner ' : 'ligne de fond ') + (three && side === 'droite' ? 'droit' : side);
  return (three ? '3 points, ' : 'Mi-distance, ') + where;
}
const SPOTS = [['Sous le panier', .5, .17], ['Lancer franc', .5, .414], ['Mi-distance, aile gauche', .25, .36], ['Mi-distance, aile droite', .75, .36],
  ['3 points, dans l’axe', .5, .62], ['3 points, aile gauche', .15, .46], ['3 points, aile droite', .85, .46], ['3 points, corner gauche', .035, .12], ['3 points, corner droit', .965, .12]];

function court(label) {
  const r = 67.5, a = Math.sqrt(r * r - 66 * 66);
  return svg('svg', { class: 'court', viewBox: '-1 -1 152 142', role: 'img', 'aria-label': label },
    svg('g', { class: 'lines' },
      svg('rect', { class: 'floor', x: 0, y: 0, width: 150, height: 140 }),
      svg('rect', { x: 50.5, y: 0, width: 49, height: 58 }),
      svg('path', { d: 'M57 58a18 18 0 0 0 36 0' }),
      svg('path', { d: `M9 0V${15.75 + a}A${r} ${r} 0 0 0 141 ${15.75 + a}V0` }),
      svg('path', { d: 'M62.500 12V15.750a12.500 12.500 0 0 0 25 0V12' }),
      svg('path', { d: 'M57 140a18 18 0 0 1 36 0' }),
      svg('path', { class: 'hoop', d: 'M66 12H84' }),
      svg('circle', { class: 'hoop', cx: 75, cy: 15.75, r: 2.4 })));
}
function positionMap(details) {
  const name = zoneName(details.x, details.y), map = court(`Position de tir : ${name}`);
  map.append(svg('circle', { class: 'spot', cx: details.x * 150, cy: details.y * 140, r: 5 }));
  return map;
}

/* ---------- graphiques ---------- */
const bucketLabel = (key, size) => size === 'month' ? asDate(key).toLocaleDateString('fr-FR', { month: 'short', year: '2-digit' }) : shortDate(key);
const bucketFull = (key, size) => size === 'month' ? asDate(key).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' })
  : size === 'week' ? `Semaine du ${shortDate(key)}` : dayName(key);

function ticks(max) {
  const raw = Math.max(4, max) / 4, p = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].find(k => k * p >= raw) * p, out = [];
  for (let v = 0; ; v += step) { out.push(v); if (v >= max && out.length > 1) return out; }
}

function table(heads, rows) {
  return el('details', { className: 'numbers' }, el('summary', { textContent: 'Voir les chiffres' }),
    el('div', { className: 'scroll', tabIndex: 0, role: 'region', 'aria-label': 'Tableau des chiffres' }, el('table', {},
      el('thead', {}, el('tr', {}, heads.map(h => el('th', { scope: 'col', textContent: h })))),
      el('tbody', {}, rows.map(r => el('tr', {}, r.map(c => el('td', { textContent: c }))))))));
}

/* points : [{ key, value (ou null), detail }] ; kind : 'line' ou 'bar' */
function timeChart({ points, size, kind, percent, label, average }) {
  const box = el('div', { className: 'chart' });
  const fmt = percent ? pct : v => v == null ? '–' : nf0.format(v);
  const known = points.map((p, i) => ({ ...p, i })).filter(p => p.value != null);
  if (!known.length) { box.append(el('p', { className: 'none', textContent: 'Rien à afficher sur cette période.' })); return box; }
  let width = 0;

  const draw = () => {
    const W = Math.max(240, box.clientWidth), H = 220, L = percent ? 50 : 44, R = kind === 'line' ? 48 : 8, T = average == null ? 24 : 36, B = 28;
    const ys = percent ? [0, 25, 50, 75, 100] : ticks(Math.max(...known.map(p => p.value))), hi = ys[ys.length - 1];
    const slot = (W - L - R) / points.length;
    const x = i => L + slot * (i + .5), y = v => T + (hi - v) * (H - T - B) / hi;
    const root = svg('svg', { viewBox: `0 0 ${W} ${H}`, height: H, tabindex: 0, role: 'img', 'aria-label': `${label}. Flèches gauche et droite pour parcourir.` });
    for (const t of ys) root.append(svg('line', { class: 'grid', x1: L, x2: W - R, y1: y(t), y2: y(t) }),
      svg('text', { x: L - 8, y: y(t) + 4, 'text-anchor': 'end' }, percent ? pct(t) : nf0.format(t)));
    const every = Math.ceil(points.length / Math.max(2, Math.floor((W - L - R) / 66)));
    points.forEach((p, i) => { if ((points.length - 1 - i) % every === 0) root.append(svg('text', { x: x(i), y: H - 8, 'text-anchor': 'middle' }, bucketLabel(p.key, size))); });

    const marks = new Map();
    if (kind === 'bar') {
      const w = Math.min(24, slot - 2);
      for (const p of known) {
        const top = y(p.value), h = y(0) - top, r = Math.min(4, h, w / 2);
        const bar = svg('path', { class: 'bar', d: h > 0 ? `M${x(p.i) - w / 2} ${y(0)}v${-(h - r)}q0 ${-r} ${r} ${-r}h${w - 2 * r}q${r} 0 ${r} ${r}v${h - r}z` : '' });
        marks.set(p.i, bar);
        root.append(bar);
      }
    } else {
      root.append(svg('path', { class: 'series', d: known.map((p, n) => `${n ? 'L' : 'M'}${x(p.i)} ${y(p.value)}`).join('') }));
      for (const p of known) { const dot = svg('circle', { class: 'dot', cx: x(p.i), cy: y(p.value), r: 5 }); marks.set(p.i, dot); root.append(dot); }
    }
    if (average != null) root.append(
      svg('line', { class: 'avg', x1: L, x2: W - R, y1: y(average), y2: y(average) }),
      svg('line', { class: 'avg', x1: L, x2: L + 26, y1: 12, y2: 12 }), svg('text', { x: L + 34, y: 16 }, `Moyenne : ${fmt(average)}`));
    const end = known[known.length - 1];
    root.append(svg('text', { class: 'end', x: kind === 'line' ? x(end.i) + 10 : x(end.i), y: y(end.value) + (kind === 'line' ? 5 : -7), 'text-anchor': kind === 'line' ? 'start' : 'middle' }, fmt(end.value)));

    const cross = svg('line', { class: 'cross', y1: T, y2: H - B, visibility: 'hidden' });
    if (kind === 'line') root.append(cross);
    const tip = el('div', { className: 'tip', hidden: true });
    box.replaceChildren(root, tip);
    let current = end;
    const hide = () => { tip.hidden = true; cross.setAttribute('visibility', 'hidden'); marks.forEach(m => m.classList.remove('on')); };
    const show = p => {
      hide(); current = p;
      marks.get(p.i).classList.add('on');
      cross.setAttribute('x1', x(p.i)); cross.setAttribute('x2', x(p.i)); cross.setAttribute('visibility', 'visible');
      tip.replaceChildren(el('b', { textContent: fmt(p.value) }), p.detail, el('br'), bucketFull(p.key, size));
      tip.hidden = false;
      const w = tip.offsetWidth;
      tip.style.left = (x(p.i) + 14 + w > W ? Math.max(0, x(p.i) - w - 14) : x(p.i) + 14) + 'px';
    };
    const at = e => {
      const px = e.clientX - root.getBoundingClientRect().left;
      show(known.reduce((a, p) => Math.abs(x(p.i) - px) < Math.abs(x(a.i) - px) ? p : a));
    };
    root.addEventListener('pointermove', at);
    root.addEventListener('pointerdown', at);
    root.addEventListener('pointerleave', hide);
    root.addEventListener('focus', () => show(current));
    root.addEventListener('blur', hide);
    root.addEventListener('keydown', e => {
      const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
      if (!step) return;
      e.preventDefault();
      show(known[Math.min(known.length - 1, Math.max(0, known.indexOf(current) + step))]);
    });
  };
  // dessiné dès que la largeur est connue, puis à chaque changement de largeur
  new ResizeObserver(() => { const w = box.clientWidth; if (w && w !== width) { width = w; draw(); } }).observe(box);
  return box;
}

function shotMap(spots) {
  const box = el('div', { className: 'shotmap' }), map = court('Carte de tir : réussite par position');
  const most = Math.max(...spots.map(s => s.attempts));
  const tip = el('div', { className: 'tip', hidden: true });
  for (const s of [...spots].sort((a, b) => b.attempts - a.attempts)) {
    const r = 4 + 6 * Math.sqrt(s.attempts / most), cx = s.x * 150, cy = s.y * 140;
    const rate = pct(ratio(s.made, s.attempts)), text = `${zoneName(s.x, s.y)}, ${s.made} sur ${s.attempts}`;
    const right = cx < 118;
    const g = svg('g', { class: 'shot', tabindex: 0, role: 'img', 'aria-label': `${rate}, ${text}` },
      svg('circle', { class: 'dot', cx, cy, r }), svg('circle', { class: 'hit', cx, cy, r: Math.max(r, 9) }),
      svg('text', { x: cx + (right ? r + 2 : -r - 2), y: cy + 2.2, 'text-anchor': right ? 'start' : 'end' }, rate));
    const show = () => {
      tip.replaceChildren(el('b', { textContent: rate }), text);
      tip.hidden = false;
      tip.style.left = Math.max(0, Math.min(box.clientWidth - tip.offsetWidth, s.x * box.clientWidth - tip.offsetWidth / 2)) + 'px';
      tip.style.top = (cy + r) / 140 * map.clientHeight + 8 + 'px';
    };
    for (const e of ['pointerenter', 'pointerdown', 'focus']) g.addEventListener(e, show);
    for (const e of ['pointerleave', 'blur']) g.addEventListener(e, () => { tip.hidden = true; });
    map.append(g);
  }
  box.append(map, tip);
  return box;
}

const PERIODS = [['30', '30 derniers jours'], ['7', '7 derniers jours'], ['90', '3 derniers mois'], ['0', 'Depuis le début']];

function statsView(data, period, onPeriod) {
  const s = compute(data, Number(period) ? addDays(today(), 1 - period) : null), { size } = s;
  const every = { day: 'par jour', week: 'par semaine', month: 'par mois' }[size], col = { day: 'Jour', week: 'Semaine', month: 'Mois' }[size];
  const select = el('select', { id: 'period', onchange: e => onPeriod(e.target.value) }, PERIODS.map(([v, t]) => new Option(t, v, false, v === period)));
  const head = el('div', { className: 'filter' }, el('label', { htmlFor: 'period', textContent: 'Période' }), select);
  if (!s.planned && !s.attempts && !s.moves.length) return [head, el('section', { className: 'empty' }, el('h2', { textContent: 'Pas encore de résultats' }),
    el('p', { textContent: 'Les courbes apparaîtront après le premier exercice enregistré sur cette période.' }))];

  const tile = (value, label, note) => el('div', {}, el('dt', { textContent: label }), el('dd', { textContent: value }), el('small', { textContent: note }));
  const panel = (title, ...body) => el('section', { className: 'panel' }, el('h2', { textContent: title }), ...body);
  const series = (value, detail) => s.buckets.map(b => ({ key: b.key, value: value(b), detail: detail(b) }));
  const rows = cells => s.buckets.map(b => [bucketFull(b.key, size), ...cells(b)]);

  const out = [head, el('dl', { className: 'tiles' },
    tile(pct(ratio(s.done, s.planned)), 'Assiduité', `${s.done} sur ${plural(s.planned, 'exercice')}`),
    tile(pct(ratio(s.made, s.attempts)), 'Précision au tir', `${nf0.format(s.made)} sur ${nf0.format(s.attempts)} lancers`),
    tile(nf0.format(s.streak), 'Série en cours', s.streak >= 2 ? 'jours complets de suite' : 'jour complet'),
    tile(nf0.format(s.reps), 'Enchaînements de dribble', 'aller et retour'))];

  out.push(panel(`Assiduité ${every}`,
    timeChart({ kind: 'bar', percent: true, size, label: `Assiduité ${every}`, points: series(b => ratio(b.done, b.planned), b => `${b.done} sur ${plural(b.planned, 'exercice')}`) }),
    table([col, 'Faits', 'Prévus', 'Assiduité'], rows(b => [b.done, b.planned, pct(ratio(b.done, b.planned))]))));
  if (s.attempts) out.push(
    panel(`Précision ${every}`,
      timeChart({ kind: 'line', percent: true, size, label: `Précision ${every}`, average: ratio(s.made, s.attempts), points: series(b => ratio(b.made, b.attempts), b => `${b.made} sur ${b.attempts}`) }),
      table([col, 'Réussis', 'Lancers', 'Précision'], rows(b => [b.made, b.attempts, pct(ratio(b.made, b.attempts))]))),
    panel('Carte de tir', el('p', { className: 'hint', textContent: 'Plus le cercle est grand, plus il y a eu de lancers à cet endroit.' }), shotMap(s.spots),
      table(['Position', 'Réussis', 'Lancers', 'Précision'], s.spots.map(p => [zoneName(p.x, p.y), p.made, p.attempts, pct(ratio(p.made, p.attempts))]))),
    panel(`Lancers ${every}`,
      timeChart({ kind: 'bar', size, label: `Lancers ${every}`, points: series(b => b.attempts, b => 'lancers') }),
      table([col, 'Lancers'], rows(b => [b.attempts]))));
  if (s.moves.length) out.push(panel('Réussite par geste',
    el('p', { className: 'hint', textContent: 'Tirs, finitions, passes, rebonds… séparés par geste et par main. La précision au tir et la carte de tir ne comptent que les tirs et les lancers francs.' }),
    el('div', { className: 'scroll', tabIndex: 0, role: 'region', 'aria-label': 'Réussite par geste' }, el('table', {},
      el('thead', {}, el('tr', {}, ['Geste', 'Réussis', 'Essais', 'Réussite'].map(h => el('th', { scope: 'col', textContent: h })))),
      el('tbody', {}, s.moves.map(m => el('tr', {}, [m.name, nf0.format(m.made), nf0.format(m.attempts), pct(ratio(m.made, m.attempts))].map(c => el('td', { textContent: c })))))))));
  if (s.reps) out.push(panel(`Enchaînements de dribble ${every}`,
    timeChart({ kind: 'bar', size, label: `Enchaînements de dribble ${every}`, points: series(b => b.reps, b => 'enchaînements') }),
    table([col, 'Enchaînements'], rows(b => [b.reps]))));

  out.push(el('section', { className: 'panel wide' }, el('h2', { textContent: 'Par exercice' }),
    el('div', { className: 'scroll', tabIndex: 0, role: 'region', 'aria-label': 'Suivi par exercice' }, el('table', {},
      el('thead', {}, el('tr', {}, ['Exercice', 'Faits', 'Assiduité', 'Réussite', 'Objectif'].map(h => el('th', { scope: 'col', textContent: h })))),
      el('tbody', {}, s.perExercise.map(r => el('tr', {}, [r.ex.name, `${r.done} sur ${r.planned}`, pct(ratio(r.done, r.planned)), isCount(r.ex) ? pct(r.rate) : '–',
        !r.ex.goal_pct ? '–' : r.rate != null && r.rate >= r.ex.goal_pct ? `${pct(r.ex.goal_pct)} atteint` : `${pct(r.ex.goal_pct)} visé`].map(c => el('td', { textContent: c })))))))));
  return out;
}
