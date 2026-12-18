'use strict';
/* Écrans. Adresses : #jour, #jour/2026-01-31, #exo/<id>/<jour>, #programmes, #programme/<id>, #planning/<jour|semaine|mois>/<date>, #suivi, #compte */

const $ = id => document.getElementById(id);
const main = $('main'), dialog = $('dialog'), recordDialog = $('recordDialog'), inApp = Boolean(window.BasketPerfApp);
const configured = Boolean(window.BASKETPERF?.url && window.BASKETPERF?.key);
let api, data, role, period = '30', online = true;
let outbox = {};            // résultats pas encore envoyés, gardés sur l'appareil
let pendingRender = false;  // des données sont arrivées pendant une saisie ou une lecture
const uploads = new Map();  // envois de vidéos en cours : clé -> { progress, error, blob }
const drafts = new Map();   // commentaires commencés
const undoLog = new Map();  // derniers ajouts au compteur, pour « Annuler »

const keyOf = (ex, day) => ex.id + '|' + day;
const go = hash => { location.hash = hash; };
const validDay = day => /^\d{4}-\d{2}-\d{2}$/.test(day || '') && !isNaN(asDate(day));
const COUNTERS = ['made', 'attempts', 'reps_out', 'reps_back', 'amount', 'checked'];
const TYPES = { panier: 'Panier', dribble: 'Dribble', passe: 'Passe', pieds: 'Jeu de pieds', defense: 'Défense', rebond: 'Rebond', autre: 'Autre' };
// gestes proposés ; seul celui du panier est imposé (il sépare les tirs des finitions dans le suivi)
const MOVES = {
  panier: ['Tir', 'Lancer franc', 'Lay-up', 'Reverse', 'Euro step', 'Floater', 'Bras roulé', 'Dunk', 'Claquette'],
  dribble: ['Croisé', 'Entre les jambes', 'Dans le dos', 'Spin', 'Hésitation', 'Va-et-vient', 'Dribble bas', 'Combinaison'],
  passe: ['Poitrine à deux mains', 'À terre', 'Par-dessus la tête', 'Une main', 'Dans le dos', 'Contre le mur'],
  pieds: ['Pivot avant', 'Pivot arrière', 'Drop step', 'Up and under', 'Jab step', 'Arrêt en un temps', 'Arrêt en deux temps', 'Feinte de tir'],
  defense: ['Pas chassés', 'Glissés défensifs', 'Closeout', 'Repli défensif', 'Position défensive', 'Miroir'],
  rebond: ['Box-out', 'Rebond offensif', 'Rebond défensif', 'Tip drill', 'Rebond et relance'],
};
const HANDED = ['panier', 'dribble', 'passe', 'pieds'], MEASURED = ['passe', 'pieds', 'defense', 'rebond'];
const MODES = [['trajet', 'Aller-retour'], ['surplace', 'Sur place'], ['parcours', 'Parcours']];
const HANDS = [['', 'Peu importe'], ['D', 'Droite'], ['G', 'Gauche'], ['A', 'Les deux']];
const UNITS = ['min', 's', 'km', 'séries', 'répétitions', 'passages'];
const playerName = () => data.profiles.find(p => p.role === 'player')?.name || 'le joueur';
function handText(ex) {
  const h = ex.details.hand, foot = ex.type === 'pieds';
  return !h ? '' : h === 'A' ? (foot ? 'pivot sur les deux pieds' : 'en alternant les mains') : (foot ? 'pied de pivot ' : 'main ') + (h === 'D' ? (foot ? 'droit' : 'droite') : 'gauche');
}
// « Panier (lay-up, main gauche) », « Dribble (sur place, croisé, 2 ballons) »
function typeName(ex) {
  const d = ex.details, base = ex.type === 'autre' ? d.label || 'Autre' : TYPES[ex.type] || 'Exercice';
  const more = [!isTrip(ex) && ex.type === 'dribble' && MODES.find(m => m[0] === d.mode)?.[1].toLowerCase(), d.move && d.move[0].toLowerCase() + d.move.slice(1), handText(ex), d.balls >= 2 && '2 ballons'].filter(Boolean);
  return more.length ? `${base} (${more.join(', ')})` : base;
}
const shotWord = ex => ex.type === 'panier' ? 'lancer' : 'essai';

let toastTimer;
function toast(text) {
  clearTimeout(toastTimer);
  $('toast').textContent = text;
  $('toast').hidden = false;
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, 6000);
}
const button = (text, onclick, cls = '', more = {}) => el('button', { type: 'button', className: 'btn ' + cls, textContent: text, onclick, ...more });
const errorText = e => e instanceof ApiError ? (e.status ? `Le serveur a refusé : ${e.message}` : e.message) : "Quelque chose n'a pas marché. Réessaie.";
// lance une action longue : bouton bloqué pendant ce temps, message clair en cas d'échec
async function attempt(btn, action) {
  btn.disabled = true;
  try { await action(); return true; } catch (e) {
    console.error(e);
    toast(errorText(e));
    return false;
  } finally { btn.disabled = false; }
}
const refresh = async message => { await sync(); render(); if (message) toast(message); };

/* ---------- démarrage et synchronisation ---------- */
async function start() {
  const demoRole = store.get('bp-demo-role');
  api = demoRole ? new Demo(demoRole) : configured ? new Cloud(window.BASKETPERF) : null;
  if (!api?.signedIn) return showLogin();
  if (api.demo) outbox = {};
  else {
    outbox = store.get('bp-outbox') || {};
    api.onSignedOut = () => { toast('Ta session a expiré. Reconnecte-toi.'); showLogin(); };
    data = store.get('bp-cache'); // derniers résultats connus, pour ouvrir l'application sans réseau
    if (data && data.owner !== api.userId) data = null;
    if (data) { data.sessions ||= []; data.library ||= []; data.times ||= []; } // cache d'une ancienne version
    if (data) enter();
  }
  await sync(true);
}

async function sync(first) {
  const current = api;
  if (!current?.signedIn) return;
  try {
    await flush();
    const fresh = await current.load(current.demo ? null : data);
    if (api !== current) return;
    online = true;
    fresh.owner = current.userId;
    for (const row of Object.values(outbox)) {
      const ex = fresh.exercises.find(e => e.id === row.exercise_id);
      if (ex) mergeEntry(fresh, ex, row);
    }
    if (JSON.stringify(fresh) !== JSON.stringify(data)) pendingRender = true;
    data = fresh;
    if (!current.demo) store.set('bp-cache', data);
    if (first) enter();
    else if (pendingRender && !busy()) render();
    header();
    notifs.update();
  } catch (e) {
    if (api !== current || !current.signedIn) return;
    online = false;
    console.warn(e);
    if (data) return header();
    main.replaceChildren(el('section', { className: 'empty' }, el('h2', { textContent: 'Connexion impossible' }),
      el('p', { textContent: e.temporary ? 'Vérifie ta connexion internet puis réessaie.' : `Le serveur a répondu : ${e.message}` }),
      el('div', { className: 'row' }, button('Réessayer', () => sync(true), 'primary'), button('Se déconnecter', signOut))));
  }
}
// ne pas redessiner la page pendant une lecture, une saisie ou un enregistrement
const busy = () => dialog.open || recordDialog.open || Boolean(main.querySelector('.demo[open] iframe')) || [...main.querySelectorAll('video,audio')].some(m => !m.paused)
  || Boolean(document.activeElement?.matches('textarea,select,input:not([type=checkbox])'));

function mergeEntry(d, ex, row) {
  let entry = entryOf(d, ex, row.day);
  if (!entry) d.entries.push(entry = { ...EMPTY.entries, exercise_id: ex.id, day: row.day });
  Object.assign(entry, row);
  entry.done = isDone(ex, entry);
  return entry;
}

let flushTimer, flushing;
function saveCounters(ex, day, values) {
  const before = notifs.isFinished(ex.program_id, day), entry = mergeEntry(data, ex, { exercise_id: ex.id, day, ...values });
  outbox[keyOf(ex, day)] = { exercise_id: ex.id, day, ...Object.fromEntries(COUNTERS.map(k => [k, entry[k]])) };
  if (!api.demo && !store.set('bp-outbox', outbox)) toast("Ce téléphone n'a plus de place pour garder tes résultats hors connexion.");
  clearTimeout(flushTimer);
  flushTimer = setTimeout(() => flush().then(() => { online = true; header(); }, () => { online = false; header(); }), 800);
  header();
  notifs.finished(ex.program_id, day, before);
  notifs.update();
}
function flush() {
  flushing ||= sendOutbox().finally(() => { flushing = null; });
  return flushing;
}
async function sendOutbox() {
  for (const [key, row] of Object.entries(outbox)) {
    const sent = JSON.stringify(row);
    let saved;
    try { saved = await api.put('entries', row); } catch (e) {
      if (!(e instanceof ApiError) || e.temporary) throw e;
      console.error(e);
      toast(e.status === 409 ? "Un résultat n'a pas été gardé : l'entraîneur a supprimé l'exercice." : "Le serveur a refusé un résultat. Vérifie l'exercice.");
    }
    if (JSON.stringify(outbox[key]) !== sent) continue; // modifié pendant l'envoi : repartira au prochain tour
    delete outbox[key];
    if (!api.demo) store.set('bp-outbox', outbox);
    const entry = saved && data?.entries.find(e => e.exercise_id === row.exercise_id && e.day === row.day);
    if (entry) Object.assign(entry, saved);
  }
  if (data && !api.demo) store.set('bp-cache', data);
}

/* ---------- connexion ---------- */
function installPanel() {
  return !inApp && el('section', { className: 'panel stack' }, el('h2', { textContent: 'Application Android' }),
    el('p', { className: 'muted', textContent: "Ouvre le fichier téléchargé, puis autorise l'installation." }),
    el('div', { className: 'row' }, el('a', { className: 'btn', href: 'BasketPerf-Tracker.apk', download: '', textContent: 'Installer sur Android' })));
}

function showLogin() {
  data = null; role = null;
  $('tabs').hidden = true; $('who').textContent = ''; main.className = '';
  const tryDemo = r => { store.set('bp-demo-role', r); location.hash = ''; start(); };
  const cls = configured ? '' : 'primary';
  const demo = el('section', { className: 'panel stack' }, el('h2', { textContent: configured ? 'Essayer sans compte' : 'Essayer BasketPerf' }),
    el('p', { className: 'muted', textContent: 'Avec des données d’exemple, enregistrées sur cet appareil seulement. Tu peux passer d’un profil à l’autre dans « Compte ».' }),
    el('div', { className: 'row' }, button('Voir comme entraîneur', () => tryDemo('coach'), cls), button('Voir comme joueur', () => tryDemo('player'), cls)));

  const email = el('input', { type: 'email', name: 'email', autocomplete: 'username', required: true });
  const password = el('input', { type: 'password', name: 'password', autocomplete: 'current-password', required: true });
  const error = el('p', { className: 'error', role: 'alert', hidden: true }), submit = el('button', { className: 'btn primary', textContent: 'Se connecter' });
  const login = configured && el('form', { className: 'panel stack', onsubmit: async e => {
    e.preventDefault();
    submit.disabled = true; error.hidden = true;
    try {
      await new Cloud(window.BASKETPERF).signIn(email.value.trim(), password.value);
      await start();
    } catch (err) {
      error.textContent = err.status === 400 ? 'Adresse ou mot de passe incorrect.' : errorText(err);
      error.hidden = false; submit.disabled = false;
    }
  } }, el('h2', { textContent: 'Connexion' }), field('Adresse e-mail', email), field('Mot de passe', password), error, el('div', { className: 'row' }, submit));
  main.replaceChildren(...[login, demo, installPanel()].filter(Boolean));
}

async function showClaim() {
  const name = el('input', { name: 'name', maxLength: 60, required: true, autocomplete: 'given-name' });
  const submit = el('button', { className: 'btn primary', textContent: 'Continuer' }), warn = el('p', { className: 'notice', hidden: true });
  main.replaceChildren(el('form', { className: 'panel stack', onsubmit: async e => {
    e.preventDefault();
    const value = new FormData(e.target).get('role');
    if (!value) return toast('Choisis ton profil.');
    submit.disabled = true;
    try { await api.claim(value, name.value.trim()); await sync(true); } catch (err) {
      toast(err.status === 409 ? 'Ce profil est déjà pris par un autre compte.' : errorText(err));
    }
    submit.disabled = false;
  } }, el('h2', { textContent: 'Qui es-tu ?' }), el('p', { className: 'muted', textContent: 'Ce choix est définitif : il y a un seul entraîneur et un seul joueur.' }), warn,
  choice('role', [['coach', 'Entraîneur'], ['player', 'Joueur']], null), field('Ton prénom', name), el('div', { className: 'row' }, submit)));
  if (await api.signupsOpen()) {
    warn.textContent = 'Les inscriptions sont encore ouvertes sur ton serveur. Désactive « Allow new users to sign up » dans Supabase avant de continuer (voir INSTALLATION.md).';
    warn.hidden = false;
  }
}

async function signOut() {
  if (Object.keys(outbox).length && !confirm('Des résultats ne sont pas encore envoyés et seront perdus. Te déconnecter quand même ?')) return;
  const leaving = api;
  await notifs.stop();
  api = null; outbox = {};
  ['bp-outbox', 'bp-cache'].forEach(store.drop);
  await leaving.signOut();
  location.hash = '';
  start();
}

/* ---------- cadre ---------- */
function enter() {
  const me = data.profiles.find(p => p.user_id === api.userId);
  if (!me) return showClaim();
  role = me.role;
  render();
}
function header() {
  if (!role || !data) return;
  const waiting = Object.keys(outbox).length, me = data.profiles.find(p => p.role === role);
  $('who').textContent = api.demo ? `Démonstration, ${role === 'coach' ? 'entraîneur' : 'joueur'}`
    : !online ? (waiting ? 'Hors connexion, résultats gardés' : 'Hors connexion') : waiting ? 'Enregistrement…' : me.name;
}
const tabsFor = () => role === 'coach'
  ? [['jour', 'Séances'], ['programmes', 'Programmes'], ['planning', 'Agenda'], ['suivi', 'Suivi'], ['compte', 'Compte']]
  : [['jour', "Aujourd'hui"], ['programmes', 'Programmes'], ['planning', 'Agenda'], ['suivi', 'Suivi'], ['compte', 'Compte']];

let shown = null;
function render() {
  if (!role || !data) return;
  pendingRender = false;
  const [page = '', a, b] = location.hash.slice(1).split('/'), tab = { exo: 'jour', programme: 'programmes' }[page] || page || 'jour';
  $('tabs').hidden = false;
  $('tabs').replaceChildren(...tabsFor().map(([id, text]) => el('a', { href: '#' + id, textContent: text, 'aria-current': id === tab ? 'page' : null })));
  header();
  const views = {
    jour: () => dayView(validDay(a) ? a : today()),
    exo: () => exerciseView(a, b),
    suivi: () => statsView(data, period, v => { period = v; render(); $('period').focus(); }),
    compte: accountView,
    programme: () => programView(a),
    planning: () => { const [v, d] = VIEWS[a] ? [a, b] : ['semaine', a]; return agendaView(v, validDay(d) ? d : today()); },
    programmes: programsView,
  };
  main.className = page === 'suivi' ? 'stats' : page === 'planning' ? 'agenda' : '';
  main.replaceChildren(...(views[page] || views.jour)().flat().filter(Boolean));
  if (shown !== null && shown !== location.hash) { scrollTo(0, 0); main.focus({ preventScroll: true }); }
  shown = location.hash;
}
const back = (href, text) => el('a', { className: 'back', href, textContent: '‹ ' + text });
const missing = text => [el('section', { className: 'empty' }, el('h2', { textContent: text }), el('a', { className: 'btn', href: '#jour', textContent: 'Retour' }))];

/* ---------- liste du jour ---------- */
function target(ex) {
  const d = ex.details;
  if (isCount(ex)) return d.shots ? plural(d.shots, shotWord(ex)) : capital(shotWord(ex)) + 's libres';
  if (isTrip(ex)) return `${d.out} aller, ${d.back} retour`;
  return d.amount == null ? 'À cocher' : `${nf1.format(d.amount)} ${d.unit}`;
}
function progress(ex, entry) {
  const d = ex.details, e = entry || EMPTY.entries;
  const w = shotWord(ex);
  if (isCount(ex) && !d.shots) return { text: e.attempts ? `${plural(e.made, 'réussi')} sur ${e.attempts}, nombre libre` : w + 's libres', part: e.attempts && e.checked ? 1 : 0, started: e.attempts > 0, free: true };
  if (isCount(ex)) return { text: e.attempts ? `${plural(e.made, 'réussi')} sur ${e.attempts}, ${d.shots} demandé${d.shots >= 2 ? 's' : ''}` : plural(d.shots, w) + ' à faire', part: e.attempts / d.shots };
  if (isTrip(ex)) return { text: `${e.reps_out} sur ${d.out} aller, ${e.reps_back} sur ${d.back} retour`, part: (Math.min(e.reps_out, d.out) + Math.min(e.reps_back, d.back)) / (d.out + d.back) };
  if (d.amount == null) return { text: e.checked ? 'coché' : 'à cocher', part: e.checked ? 1 : 0 };
  return { text: `${nf1.format(e.amount)} sur ${nf1.format(d.amount)} ${d.unit}`, part: e.amount / d.amount };
}
function goalText(ex) {
  const parts = [ex.goal_pct && `${pct(ex.goal_pct)} de réussite` + (ex.details.shots ? `, soit ${plural(Math.ceil(ex.details.shots * ex.goal_pct / 100), ex.type === 'panier' ? 'panier' : 'réussite')}` : ''), ex.goal_text].filter(Boolean).join(' ; ');
  return parts && parts + (ex.goal_deadline ? `, avant le ${shortDate(ex.goal_deadline)}` : '');
}
function statusText(ex, entry) {
  if (entry?.done) return 'Fait';
  const { part, started } = progress(ex, entry);
  return part >= 1 && ex.video_required ? 'Vidéo à ajouter' : part > 0 || started || entry?.video_at ? 'En cours' : 'À faire';
}
const seen = () => store.get('bp-seen') || [];
const markSeen = key => { if (!seen().includes(key)) store.set('bp-seen', [...seen(), key].slice(-300)); };
// un exercice repris par le joueur montre la démonstration de l'original, tant qu'il existe
const demoOf = ex => ex.source_id && data.exercises.find(x => x.id === ex.source_id) || ex;
const hasDemo = ex => Boolean(demoOf(ex).demo_path || demoOf(ex).demo_youtube);

function exerciseCard(ex, entry, day) {
  const p = progress(ex, entry), bar = el('i');
  bar.style.width = Math.min(1, p.part) * 100 + '%';
  const news = data.comments.filter(c => c.exercise_id === ex.id && c.day === day).length;
  const unseen = role === 'player' && news > 0 && !seen().includes(keyOf(ex, day) + news);
  return el('li', {}, el('a', { className: 'card' + (entry?.done ? ' done' : ''), href: `#exo/${ex.id}/${day}` },
    el('span', { className: 'tick', 'aria-hidden': 'true', textContent: entry?.done ? '✓' : '' }),
    el('span', { className: 'body' }, el('b', { textContent: ex.name }), el('span', { className: 'muted', textContent: `${typeName(ex)} : ${p.text}` }),
      goalText(ex) && el('span', { className: 'muted', textContent: 'Objectif : ' + goalText(ex) }),
      !p.free && el('span', { className: 'meter' }, bar)),
    el('span', { className: 'state' }, statusText(ex, entry), hasDemo(ex) && el('small', { textContent: 'Démonstration' }), ex.video_required && !entry?.video_at && el('small', { textContent: 'Vidéo obligatoire' }),
      entry?.video_path && el('small', { textContent: 'Vidéo ajoutée' }),
      news > 0 && el('small', { className: unseen ? 'new' : '', textContent: unseen ? 'Nouveau commentaire' : plural(news, 'commentaire') }))));
}

function deadlineText(day) {
  const left = Math.round((asDate(day) - asDate(today())) / 864e5);
  return `Avant le ${shortDate(day)}, ` + (left > 0 ? `${plural(left, 'jour')} restant${left >= 2 ? 's' : ''}` : left === 0 ? "c'est aujourd'hui" : 'délai dépassé');
}
function goalsPanel() {
  // un objectif atteint reste visible une semaine pour le joueur
  const goals = data.goals.filter(g => !g.achieved_on || role === 'coach' || g.achieved_on >= addDays(today(), -7));
  if (!goals.length && role === 'player') return null;
  return el('section', { className: 'board' }, el('h2', { textContent: goals.length > 1 ? 'Objectifs principaux' : 'Objectif principal' }),
    goals.length ? el('ul', {}, goals.map(g => el('li', {}, el('div', {}, el('b', { textContent: g.title }), g.note && el('p', { textContent: g.note }),
      el('p', { textContent: g.achieved_on ? `Atteint le ${shortDate(g.achieved_on)}` : g.deadline ? deadlineText(g.deadline) : 'Sans délai' })),
    role === 'coach' && button('Modifier', () => goalForm(g), '', { 'aria-label': `Modifier l'objectif ${g.title}` }))))
      : el('p', { textContent: 'Fixe le cap : le joueur le verra en haut de sa journée.' }),
    role === 'coach' && el('div', { className: 'row' }, button('Ajouter un objectif', () => goalForm())));
}

function dayView(day) {
  const list = dayList(data, day), done = list.filter(i => i.entry?.done).length;
  const groups = data.programs.map(p => ({ p, items: list.filter(i => i.ex.program_id === p.id) })).filter(g => g.items.length);
  const extras = list.filter(i => isExtra(i.ex)), out = [];
  if (role === 'player' && day === today()) out.push(notifs.invite(), goalsPanel(), unreadPanel());
  if (role === 'coach') {
    if (day === today()) out.push(notifs.invite(), newExtrasPanel());
    const toSee = data.entries.filter(e => e.video_path && !data.comments.some(c => c.exercise_id === e.exercise_id && c.day === e.day)).sort((a, b) => a.day < b.day ? 1 : -1);
    if (toSee.length) out.push(el('section', { className: 'panel' }, el('h2', { textContent: `${plural(toSee.length, 'vidéo')} à commenter` }),
      el('ul', { className: 'links' }, toSee.slice(0, 5).map(e => el('li', {}, el('a', { href: `#exo/${e.exercise_id}/${e.day}`, textContent: `${data.exercises.find(x => x.id === e.exercise_id).name}, ${shortDate(e.day)}` }))))));
  }
  out.push(el('div', { className: 'daynav' },
    el('a', { className: 'btn', href: '#jour/' + addDays(day, -1), 'aria-label': 'Jour précédent', textContent: '‹' }),
    el('h2', { textContent: dayName(day) }),
    el('a', { className: 'btn', href: '#jour/' + addDays(day, 1), 'aria-label': 'Jour suivant', textContent: '›' })));
  if (!list.length) out.push(el('section', { className: 'empty' }, el('h2', { textContent: 'Rien de prévu ce jour-là' }),
    role === 'coach' ? [el('p', { textContent: 'Ajoute des exercices dans un programme pour remplir cette journée.' }), el('a', { className: 'btn primary', href: '#programmes', textContent: 'Voir les programmes' })]
      : [el('p', { textContent: 'Place tes séances dans ton planning, ou ajoute toi-même un exercice à cette journée.' }), el('a', { className: 'btn', href: '#planning/jour/' + day, textContent: 'Voir mon agenda' })]));
  else out.push(
    el('p', { className: 'count' }, el('b', { textContent: `${done} sur ${list.length}` }), list.length >= 2 ? ' exercices faits' : ' exercice fait'),
    ...groups.map(({ p, items }) => el('section', { className: 'group' },
      el('h3', {}, el('a', { href: '#programme/' + p.id, textContent: p.name + ' ›' })), p.note && el('p', { className: 'instruction', textContent: p.note }),
      el('ul', { className: 'cards' }, items.map(i => exerciseCard(i.ex, i.entry, day))))),
    extras.length > 0 && el('section', { className: 'group' }, el('h3', { textContent: role === 'coach' ? `Ajouté par ${playerName()}` : 'Ajouté par toi' }),
      el('ul', { className: 'cards' }, extras.map(i => exerciseCard(i.ex, i.entry, day)))));
  if (role === 'player' && !api.outdated) out.push(el('div', { className: 'row' }, button('Ajouter un exercice', () => extraDialog(day))));
  if (role === 'player' && day === today()) out.push(toPlacePanel(day));
  return out;
}

// entraîneur : ce que le joueur s'est ajouté depuis une semaine, jusqu'à ce que l'exercice soit ouvert
function newExtrasPanel() {
  const read = seen(), recent = x => Date.now() - Date.parse(x.created_at) < 7 * 864e5;
  const list = [...data.exercises.filter(x => isExtra(x) && recent(x) && !read.includes('ajout|' + x.id)).map(x => ({ at: x.created_at, href: `#exo/${x.id}/${x.from_day}`, text: `${x.name}, ${shortDate(x.from_day)}` })),
    ...data.programs.filter(p => p.owner === 'player' && recent(p) && !read.includes('prog|' + p.id)).map(p => ({ at: p.created_at, href: '#programme/' + p.id, text: `Programme : ${p.name}` }))]
    .sort((a, b) => a.at < b.at ? 1 : -1);
  if (!list.length) return null;
  return el('section', { className: 'panel' }, el('h2', { textContent: `Nouveau chez ${playerName()} (${list.length})` }),
    el('ul', { className: 'links' }, list.slice(0, 5).map(x => el('li', {}, el('a', { href: x.href, textContent: x.text })))));
}

/* ---------- le joueur s'ajoute un exercice ---------- */
function extraDialog(day) {
  // le même exercice donné dans plusieurs programmes n'apparaît qu'une fois : en cours d'abord, puis le plus récent
  const groups = new Map(), known = new Set(), current = l => data.exercises.some(x => x.id === l.exercise_id && (!x.until_day || x.until_day >= today())) && data.programs.some(p => p.id === l.program_id && !isOver(p));
  const recent = [...data.library].reverse();
  for (const l of [...recent.filter(current), ...recent.filter(l => !current(l))]) {
    const key = JSON.stringify([l.exercise.name.trim().toLowerCase(), l.exercise.type, target(l.exercise), l.exercise.type === 'panier' ? zoneName(l.exercise.details.x, l.exercise.details.y) : l.exercise.details.distance]);
    if (known.has(key)) continue;
    known.add(key);
    groups.set(l.program_id, { name: l.program_name, items: [l, ...(groups.get(l.program_id)?.items || [])] });
  }
  const there = new Set(dayList(data, day).flatMap(i => [i.ex.id, i.ex.source_id]));
  const add = async (e, l) => {
    if (!await attempt(e.currentTarget, () => api.put('exercises', { ...l.exercise, ...extraBase(day), source_id: l.exercise_id }))) return;
    closeDialog();
    refresh('Exercice ajouté. Ton entraîneur sera prévenu.');
  };
  const none = el('p', { className: 'muted', hidden: true, textContent: 'Aucun exercice ne correspond.' });
  const rows = [], lists = [...groups.values()].map(g => {
    const items = g.items.map(l => {
      const here = there.has(l.exercise_id), node = el('li', { className: 'place' }, el('p', {}, el('b', { textContent: l.exercise.name }), el('small', { className: 'muted', textContent: `${typeName(l.exercise)} : ${target(l.exercise)}${l.exercise.video_required ? ', vidéo obligatoire' : ''}` })),
        here ? el('small', { className: 'muted', textContent: 'Déjà dans ta journée' }) : button('Ajouter', e => add(e, l), 'small', { 'aria-label': `Ajouter ${l.exercise.name}` }));
      rows.push({ node, text: `${l.exercise.name} ${typeName(l.exercise)} ${g.name}`.toLowerCase() });
      return node;
    });
    return el('section', { className: 'group' }, el('h3', { textContent: g.name }), el('ul', { className: 'picks' }, items));
  });
  const search = rows.length > 8 && field('Chercher', el('input', { type: 'search', oninput: e => {
    const q = e.target.value.trim().toLowerCase();
    for (const r of rows) r.node.hidden = !r.text.includes(q);
    for (const s of lists) s.hidden = [...s.querySelectorAll('li')].every(n => n.hidden);
    none.hidden = lists.some(s => !s.hidden);
  } }));
  openDialog('Ajouter un exercice', el('div', { className: 'stack' }, el('p', { className: 'muted', textContent: `Pour ${dayName(day).toLowerCase()} seulement. Ton entraîneur sera prévenu.` }),
    el('div', { className: 'row' }, button('Créer mon exercice', () => { closeDialog(); exerciseForm(null, null, day); }, 'primary')),
    el('h3', { textContent: 'Exercices de ton entraîneur' }), search, none, lists.length ? lists : el('p', { className: 'muted', textContent: "Ton entraîneur ne t'a pas encore donné d'exercice." }),
    el('div', { className: 'actions' }, button('Fermer', closeDialog))));
}
const extraBase = day => ({ id: uuid(), program_id: null, source_id: null, from_day: day, until_day: day, position: data.exercises.filter(e => isExtra(e) && e.from_day === day).length });

// commentaires pas encore lus, où qu'ils soient dans le calendrier
function unreadPanel() {
  const count = new Map();
  for (const c of data.comments) count.set(c.exercise_id + '|' + c.day, (count.get(c.exercise_id + '|' + c.day) || 0) + 1);
  const read = seen(), list = [...count].filter(([key, n]) => !read.includes(key + n)).map(([key]) => key.split('|')).sort((a, b) => a[1] < b[1] ? 1 : -1);
  if (!list.length) return null;
  return el('section', { className: 'panel' }, el('h2', { textContent: list.length > 1 ? 'Commentaires à lire' : 'Commentaire à lire' }),
    el('ul', { className: 'links' }, list.slice(0, 5).map(([id, day]) => el('li', {}, el('a', { href: `#exo/${id}/${day}`, textContent: `${data.exercises.find(x => x.id === id)?.name}, ${shortDate(day)}` })))));
}

/* ---------- agenda : jour, semaine, mois ---------- */
const weekText = monday => monday === weekStart(today()) ? 'cette semaine' : `la semaine du ${shortDate(monday)}`;
const hasResult = (p, day) => data.entries.some(e => e.day === day && data.exercises.some(x => x.id === e.exercise_id && x.program_id === p.id));
// programmes de la semaine dont le joueur choisit les jours
const freePrograms = monday => data.programs.map(p => ({ p, ...weekPlan(data, p, monday) })).filter(w => w.quota);
// semaine où l'on peut encore placer des séances : la semaine en cours et les suivantes
const toPlace = monday => monday >= weekStart(today()) ? freePrograms(monday).filter(w => w.placed.length < w.quota) : [];
const isPlaced = (p, day) => Boolean(p) && data.sessions.some(s => s.program_id === p.id && s.day === day);

// ce qui reste à placer cette semaine, avec un raccourci pour aujourd'hui
function toPlacePanel(day) {
  const left = toPlace(weekStart(day));
  if (!left.length) return null;
  return el('section', { className: 'panel stack' }, el('h2', { textContent: 'À placer cette semaine' }),
    left.map(w => el('div', { className: 'place' }, el('p', {}, el('b', { textContent: w.p.name }), ` ${plural(w.quota - w.placed.length, 'séance')}`),
      w.days.includes(day) && !w.placed.includes(day) && button("Faire aujourd'hui", async e => { if (await attempt(e.currentTarget, () => api.place(w.p.id, day))) refresh(); }, '', { 'aria-label': `Faire ${w.p.name} aujourd'hui` }))),
    el('div', { className: 'row' }, el('a', { className: 'btn', href: '#planning/semaine/' + day, textContent: "Ouvrir l'agenda" })));
}

const VIEWS = { jour: 'Jour', semaine: 'Semaine', mois: 'Mois' };
// une couleur par programme, gris pour les exercices ajoutés par le joueur ; texte blanc lisible sur chacune
const COLORS = ['#1F5FBF', '#0B7A45', '#8E24AA', '#B5470B', '#00796B', '#AD1457', '#3949AB', '#6D4C41'];
const colorOf = p => p ? COLORS[Math.max(0, data.programs.indexOf(p)) % COLORS.length] : '#5F6673';
const HOUR = 48; // hauteur d'une heure dans la grille, en pixels
const DURATIONS = [15, 30, 45, 60, 75, 90, 120, 150, 180, 240, 300];
const durationText = m => m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ' ' + String(m % 60).padStart(2, '0') : ''}`;
const spoken = hour => `${+hour.slice(0, 2)} h${hour.slice(3, 5) === '00' ? '' : ' ' + hour.slice(3, 5)}`; // 08:30 -> 8 h 30
const rangeText = e => `${spoken(e.hour)} à ${spoken(hourOf(e.end))}`;
const capital = s => s[0].toUpperCase() + s.slice(1);
const monthStart = (day, n = 0) => { const d = asDate(day.slice(0, 8) + '01'); d.setMonth(d.getMonth() + n); return isoDay(d); };

function agendaView(view, day) {
  const monday = weekStart(day), link = (v, d) => `#planning/${v}/${d}`;
  const [prev, next] = view === 'mois' ? [monthStart(day, -1), monthStart(day, 1)] : [-1, 1].map(n => addDays(day, n * (view === 'jour' ? 1 : 7)));
  const sunday = addDays(monday, 6), long = { day: 'numeric', month: 'long', year: 'numeric' };
  const title = view === 'mois' ? capital(asDate(day).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' }))
    : view === 'jour' ? dayName(day)
    : `${monday.slice(0, 7) === sunday.slice(0, 7) ? asDate(monday).getDate() : shortDate(monday)} – ${asDate(sunday).toLocaleDateString('fr-FR', long)}`;
  const out = [el('div', { className: 'calbar' },
    el('div', { className: 'row' }, el('a', { className: 'btn', href: link(view, today()), textContent: "Aujourd'hui" }),
      el('a', { className: 'btn arrow', href: link(view, prev), 'aria-label': { jour: 'Jour précédent', semaine: 'Semaine précédente', mois: 'Mois précédent' }[view], textContent: '‹' }),
      el('a', { className: 'btn arrow', href: link(view, next), 'aria-label': { jour: 'Jour suivant', semaine: 'Semaine suivante', mois: 'Mois suivant' }[view], textContent: '›' })),
    el('h2', { textContent: title }),
    el('nav', { className: 'views', 'aria-label': 'Affichage' }, Object.entries(VIEWS).map(([v, text]) => el('a', { href: link(v, day), textContent: text, 'aria-current': v === view ? 'page' : null }))))];
  if (role === 'player' && view !== 'mois') out.push(placeBar(monday));
  out.push(view === 'mois' ? monthGrid(day) : timeGrid(view === 'jour' ? [day] : weekDays(monday)));
  if (role === 'player' && view !== 'mois') out.push(el('p', { className: 'muted', textContent: 'Touche un créneau libre pour placer une séance, ou une séance pour changer son heure.' }));
  return out;
}

function placeBar(monday) {
  const left = toPlace(monday);
  if (!left.length) return null;
  return el('section', { className: 'panel stack' }, el('h2', { textContent: `À placer ${weekText(monday)}` }),
    el('ul', { className: 'picks' }, left.map(w => el('li', { className: 'place' }, el('p', {}, el('b', { textContent: w.p.name }), el('small', { className: 'muted', textContent: `${plural(w.quota - w.placed.length, 'séance')} sur ${w.quota} à placer` })),
      button('Placer', () => placeDialog(monday, null, w.p), 'small', { 'aria-label': `Placer une séance ${w.p.name}` })))));
}

// séances qui se chevauchent : côte à côte, comme dans Google Agenda
function lanes(events) {
  const out = [];
  let group = [], end = -1;
  const close = () => { const n = Math.max(...group.map(g => g.lane)) + 1; group.forEach(g => { g.lanes = n; }); group = []; end = -1; };
  for (const e of events) {
    if (group.length && e.start >= end) close();
    const used = group.filter(g => g.e.end > e.start).map(g => g.lane);
    let lane = 0;
    while (used.includes(lane)) lane++;
    const g = { e, lane };
    group.push(g); out.push(g);
    end = Math.max(end, e.end);
  }
  if (group.length) close();
  return out;
}

function timeGrid(days) {
  const now = new Date(), all = days.map(d => agendaDay(data, d)), px = m => m * HOUR / 60 + 'px';
  const cols = days.map((d, i) => {
    const col = el('div', { className: 'col' + (d === today() ? ' today' : '') });
    if (role === 'player') col.onclick = e => { if (e.target === col) placeDialog(weekStart(d), d, null, hourOf(Math.min(23 * 60, Math.floor(e.offsetY / HOUR * 2) * 30))); };
    for (const { e, lane, lanes: n } of lanes(all[i])) {
      col.append(el('button', { type: 'button', className: 'event' + (e.done ? ' done' : e.day < today() ? ' past' : ''), onclick: () => eventDialog(e),
        style: `top:${px(e.start)};height:${px(Math.max(e.minutes, 20))};left:${100 * lane / n}%;width:${100 / n}%;--c:${colorOf(e.p)}`,
        'aria-label': `${e.title}, ${dayName(e.day)}, de ${rangeText(e)}${e.done ? ', fait' : ''}` },
      el('b', { textContent: (e.done ? '✓ ' : '') + e.title }), el('small', { textContent: `${e.hour} – ${hourOf(e.end)}` })));
    }
    if (d === today()) col.append(el('i', { className: 'now', style: `top:${px(now.getHours() * 60 + now.getMinutes())}` }));
    return col;
  });
  const hours = el('div', { className: 'hours', 'aria-hidden': 'true' }, Array.from({ length: 23 }, (_, h) => el('span', { style: `top:${px((h + 1) * 60)}`, textContent: `${h + 1} h` })));
  const head = el('div', { className: 'calhead' }, el('span'), days.map(d => el('a', { href: (days.length > 1 ? '#planning/jour/' : '#jour/') + d, 'aria-current': d === today() ? 'date' : null,
    'aria-label': days.length > 1 ? `Voir ${dayName(d).toLowerCase()}` : `Ouvrir la journée : ${dayName(d).toLowerCase()}` },
    el('small', { textContent: asDate(d).toLocaleDateString('fr-FR', { weekday: 'short' }).replace('.', '') }), el('b', { textContent: asDate(d).getDate() }))));
  const box = el('section', { className: 'cal' + (role === 'player' ? ' edit' : ''), style: `--cols:${days.length};--hour:${HOUR}px`, 'aria-label': 'Agenda' }, head, el('div', { className: 'calbody' }, hours, cols));
  // ouvre sur la matinée, ou plus tôt s'il y a une séance avant
  const first = Math.min(7 * 60, ...all.flat().map(e => e.start));
  setTimeout(() => { box.scrollTop = Math.max(0, first - 30) * HOUR / 60; });
  return box;
}

function monthGrid(day) {
  const month = day.slice(0, 7), cells = [];
  for (let d = weekStart(monthStart(day)); d.slice(0, 7) <= month || cells.length % 7; d = addDays(d, 1)) {
    const events = agendaDay(data, d), shown = events.slice(0, 3);
    cells.push(el('a', { className: 'mday' + (d.slice(0, 7) !== month ? ' other' : ''), href: '#planning/jour/' + d, 'aria-current': d === today() ? 'date' : null,
      'aria-label': `${dayName(d)} : ${events.length ? events.map(e => `${e.title} à ${spoken(e.hour)}`).join(', ') : 'rien de prévu'}` },
    el('b', { textContent: asDate(d).getDate() }),
    el('ul', {}, shown.map(e => el('li', { className: e.done ? 'done' : '', style: `--c:${colorOf(e.p)}` }, el('span', { textContent: e.hour }), ' ' + (e.done ? '✓ ' : '') + e.title))),
    events.length > shown.length && el('small', { textContent: `+${events.length - shown.length}` })));
  }
  return el('section', { className: 'month' }, el('div', { className: 'mhead', 'aria-hidden': 'true' }, DAYS.map(([, name]) => el('span', { textContent: name }))), el('div', { className: 'mgrid' }, cells));
}

function eventDialog(e) {
  const player = role === 'player' && !api.outdated, placed = isPlaced(e.p, e.day), fixed = !e.p || !placed;
  openDialog(e.title, el('div', { className: 'stack' },
    el('p', { className: 'time', textContent: `${dayName(e.day)}, de ${rangeText(e)}` }),
    el('p', { className: 'muted', textContent: `${e.items.filter(i => i.entry?.done).length} sur ${plural(e.items.length, 'exercice')} ${e.items.length >= 2 ? 'faits' : 'fait'}` }),
    el('ul', { className: 'links' }, e.items.map(i => el('li', {}, el('a', { href: `#exo/${i.ex.id}/${e.day}`, textContent: (i.entry?.done ? '✓ ' : '') + i.ex.name })))),
    player && !fixed && el('p', { className: 'muted', textContent: 'Séance placée par toi dans ta semaine.' }),
    el('div', { className: 'actions' },
      player && placed && !hasResult(e.p, e.day) && button("Retirer de l'agenda", async ev => {
        if (confirm(`Retirer la séance ${e.title} de ${dayName(e.day).toLowerCase()} ?`) && await attempt(ev.currentTarget, () => api.unplace(e.p.id, e.day))) { closeDialog(); refresh('Séance retirée.'); }
      }, 'danger'),
      el('a', { className: 'btn', href: '#jour/' + e.day, textContent: 'Ouvrir la journée' }),
      player && button("Changer l'heure", () => timeDialog(e), 'primary'),
      button('Fermer', closeDialog))));
}

// champs communs : début, durée, et « garder cette heure »
function timeFields(hour, minutes, p) {
  const list = DURATIONS.includes(minutes) ? DURATIONS : [...DURATIONS, minutes].sort((a, b) => a - b);
  return [el('div', { className: 'pair' },
    field('Début', el('input', { type: 'time', name: 'hour', value: hour, step: 300, required: true })),
    field('Durée', el('select', { name: 'minutes' }, list.map(m => el('option', { value: m, textContent: durationText(m), selected: m === minutes }))))),
  el('label', { className: 'check' }, el('input', { type: 'checkbox', name: 'always' }), p ? `Même heure pour les prochaines séances ${p.name}` : 'Même heure pour les prochains exercices que tu ajoutes')];
}
function readTime(f) {
  const hour = textOf(f, 'hour'), minutes = Number(f.get('minutes'));
  if (!/^\d\d:\d\d$/.test(hour)) refuse('Choisis une heure de début.');
  if (minutesOf(hour) + minutes > 1440) refuse('La séance doit finir avant minuit.');
  return { hour, minutes, always: Boolean(f.get('always')) };
}
// enregistre l'heure d'une séance ; « toujours » : devient l'heure habituelle à partir d'aujourd'hui, le passé ne bouge pas
async function keepTime(pid, day, { hour, minutes, always }) {
  if (!always || day < today()) await api.setTime(pid, day, hour, minutes);
  if (!always) return;
  await api.clearTimes(pid, today());
  await api.setTime(pid, today(), hour, minutes, true);
}

function timeDialog(e) {
  const pid = e.p?.id || null, w = e.p && isPlaced(e.p, e.day) && !hasResult(e.p, e.day) && e.day >= today() ? weekPlan(data, e.p, weekStart(e.day)) : null;
  const days = w ? w.days.filter(d => d === e.day || !w.placed.includes(d)) : [];
  formDialog(`${e.title} : changer l'heure`, [
    days.length > 1 && field('Jour', el('select', { name: 'day' }, days.map(d => el('option', { value: d, textContent: dayName(d), selected: d === e.day })))),
    ...timeFields(e.hour, e.minutes, e.p)], async f => {
    const t = readTime(f), day = textOf(f, 'day') || e.day;
    if (day !== e.day) { await api.place(pid, day); await api.unplace(pid, e.day); }
    await keepTime(pid, day, t);
  });
}

// placer une séance d'un programme « jours au choix ». day et hour : le créneau touché dans la grille.
function placeDialog(monday, day, only, hour) {
  let list = toPlace(monday).filter(w => (!only || w.p === only) && (!day || (w.days.includes(day) && !w.placed.includes(day))));
  const extra = day && !api.outdated && el('div', { className: 'row' }, button('Ajouter plutôt un exercice à cette journée', () => { closeDialog(); extraDialog(day); }));
  if (!list.length) {
    return openDialog(day ? dayName(day) : 'Placer une séance', el('div', { className: 'stack' },
      el('p', { textContent: day && agendaDay(data, day).length ? 'Ta séance est déjà prévue ce jour-là. Touche-la pour changer son heure.' : 'Aucune séance à placer ce jour-là.' }), extra,
      el('div', { className: 'actions' }, button('Fermer', closeDialog))));
  }
  const daySelect = el('select', { name: 'day' }), usual = timeOf(data, list[0].p.id, day || today()), times = timeFields(hour || usual.hour, usual.minutes, list[0].p);
  const fill = w => {
    daySelect.replaceChildren(...w.days.filter(d => !w.placed.includes(d)).map(d => el('option', { value: d, textContent: dayName(d), selected: d === day })));
    times[1].lastChild.nodeValue = `Même heure pour les prochaines séances ${w.p.name}`;
  };
  fill(list[0]);
  formDialog('Placer une séance', [
    list.length > 1 ? field('Programme', el('select', { name: 'program', onchange: e => fill(list.find(w => w.p.id === e.target.value)) }, list.map(w => el('option', { value: w.p.id, textContent: w.p.name }))))
      : el('p', { className: 'time', textContent: list[0].p.name }),
    field('Jour', daySelect), ...times, extra], async f => {
    const w = list.find(x => x.p.id === (f.get('program') || list[0].p.id)), d = textOf(f, 'day'), t = readTime(f);
    if (!w.days.includes(d)) refuse('Choisis un jour.');
    await api.place(w.p.id, d);
    await keepTime(w.p.id, d, t);
  });
}

/* ---------- un exercice, un jour ---------- */
const sequenceText = seq => seq.map(s => ({ G: 'gauche', D: 'droite' })[s]).join(', ');
function exerciseView(id, day) {
  const ex = data.exercises.find(e => e.id === id);
  if (!ex || !validDay(day)) return missing("Cet exercice n'existe plus");
  const entry = entryOf(data, ex, day), d = ex.details, extra = isExtra(ex);
  if (extra && role === 'coach') markSeen('ajout|' + ex.id);
  const status = el('p', { className: 'status', role: 'status' }), paint = () => {
    const now = entryOf(data, ex, day);
    status.textContent = statusText(ex, now);
    status.classList.toggle('done', Boolean(now?.done));
  };
  paint();
  const facts = [['À faire', target(ex)], d.move && ['Geste', d.move], d.hand && [ex.type === 'pieds' ? 'Pied de pivot' : 'Main', capital(handText(ex))],
    ex.type === 'dribble' && !isTrip(ex) && ['Ballons', String(d.balls || 1)], ex.type === 'panier' && ['Position', zoneName(d.x, d.y)], isTrip(ex) && ['Distance', d.distance],
    isTrip(ex) && ['Enchaînement', sequenceText(d.sequence)], goalText(ex) && ['Objectif', goalText(ex)], ['Vidéo', ex.video_required ? 'Obligatoire' : 'Facultative']].filter(Boolean);

  const out = [back('#jour/' + day, dayName(day)),
    el('div', { className: 'title' }, el('div', {}, el('h2', { textContent: ex.name }), el('p', { className: 'muted', textContent: typeName(ex) + (extra ? `, ajouté par ${role === 'coach' ? playerName() : 'toi'}` : '') })), status),
    demoPanel(ex), role === 'player' && day <= today() && counterPanel(ex, day, paint),
    el('section', { className: 'panel detail' }, el('div', { className: 'stack' }, ex.note && el('p', { className: 'instruction', textContent: ex.note }),
      el('dl', { className: 'facts' }, facts.map(([k, v]) => el('div', {}, el('dt', { textContent: k }), el('dd', { textContent: v }))))), ex.type === 'panier' && positionMap(d))];
  // possible tant que rien n'est noté : un résultat ne disparaît jamais
  const removal = extra && role === 'player' && !entry && !uploads.has(keyOf(ex, day)) && el('div', { className: 'row' }, button('Retirer de ma journée', async e => {
    const btn = e.currentTarget;
    if (entryOf(data, ex, day)) return toast('Tu as déjà noté un résultat : cet exercice reste dans ta journée.');
    if (!confirm('Retirer cet exercice de ta journée ?') || !await attempt(btn, () => api.remove('exercises', ex.id))) return;
    go('jour/' + day);
    refresh('Exercice retiré.');
  }, 'danger'));
  if (day > today()) {
    if (role === 'player') out.push(el('p', { className: 'notice info', textContent: 'Tu pourras noter tes résultats ce jour-là.' }), removal);
    return out;
  }
  if (role === 'coach') out.push(el('section', { className: 'panel' }, el('h2', { textContent: 'Résultat' }), resultText(ex, entry)));
  out.push(videoPanel(ex, entry, day), commentsPanel(ex, entry, day), removal);
  return out;
}
// la vidéo n'est chargée qu'à l'ouverture, et s'arrête à la fermeture
function demoPanel(shown) {
  if (!hasDemo(shown)) return null;
  const ex = demoOf(shown);
  const box = el('div'), panel = el('details', { className: 'panel demo' }, el('summary', { textContent: 'Voir la démonstration' }), box);
  panel.ontoggle = () => {
    if (!panel.open) return box.replaceChildren();
    if (box.firstChild) return;
    if (ex.demo_path) return box.append(mediaPlayer('video', ex.demo_path));
    box.append(el('iframe', { title: `Démonstration : ${ex.name}`, allow: 'fullscreen; encrypted-media; picture-in-picture', allowFullscreen: true, referrerPolicy: 'strict-origin-when-cross-origin',
      src: `https://www.youtube-nocookie.com/embed/${ex.demo_youtube}?playsinline=1&rel=0&start=${ex.demo_start || 0}` }),
    el('a', { className: 'btn', href: youtubeLink(ex), target: '_blank', rel: 'noopener', textContent: 'Ouvrir sur YouTube' }));
  };
  return panel;
}
function resultText(ex, entry) {
  if (!entry) return el('p', { className: 'muted', textContent: "Le joueur n'a encore rien noté." });
  const text = progress(ex, entry).text;
  return el('p', { className: 'result' }, isCount(ex) && entry.attempts > 0 && el('b', { textContent: pct(ratio(entry.made, entry.attempts)) }), text[0].toUpperCase() + text.slice(1));
}

function counterPanel(ex, day, onChange) {
  const d = ex.details, value = () => entryOf(data, ex, day) || EMPTY.entries;
  const panel = el('section', { className: 'panel counter stack' }, el('h2', { textContent: 'Mon compteur' }));
  const painters = [], set = changes => { saveCounters(ex, day, changes); painters.forEach(p => p()); onChange(); };
  const clamp = n => Math.min(10000, Math.max(0, n));

  const w = shotWord(ex), ws = w + 's';
  if (isCount(ex)) {
    const key = keyOf(ex, day), big = el('p', { className: 'big', 'aria-live': 'polite' }), small = el('p', { className: 'muted' }), bar = el('i');
    if (!undoLog.has(key)) undoLog.set(key, []);
    const hit = button('Réussi', () => add(1, 1), 'primary'), miss = button('Raté', () => add(0, 1));
    const finished = el('input', { type: 'checkbox', onchange: e => set({ checked: e.target.checked }) });
    const past = undoLog.get(key), undo = button('Annuler le dernier', () => set(past.pop()));
    const change = (made, attempts) => {
      if (made > attempts) return toast(`Il y a plus de réussis que de ${ws}.`);
      const now = value();
      // nombre fixé : jamais au-delà (un ancien résultat plus grand peut seulement baisser)
      if (d.shots && attempts > d.shots && attempts > now.attempts) return toast(now.attempts >= d.shots ? `C'est fini : le nombre est fixé à ${plural(d.shots, w)}.`
        : `Le nombre est fixé à ${plural(d.shots, w)} : il t'en reste ${d.shots - now.attempts}.`);
      past.push({ made: now.made, attempts: now.attempts });
      set({ made: clamp(made), attempts: clamp(attempts) });
      return true;
    };
    const add = (made, attempts) => change(value().made + made, value().attempts + attempts);
    painters.push(() => {
      const e = value();
      big.replaceChildren(el('b', { textContent: e.made }), ` réussi${e.made >= 2 ? 's' : ''} sur ${plural(e.attempts, w)}`);
      small.textContent = (e.attempts ? pct(ratio(e.made, e.attempts)) + ' de réussite. ' : '') + (!d.shots ? (w === 'lancer' ? 'Tire autant que tu veux.' : "Fais autant d'essais que tu veux.") : e.attempts >= d.shots ? `Tous les ${ws} demandés sont faits.` : `Encore ${plural(d.shots - e.attempts, w)} à faire.`);
      if (d.shots) bar.style.width = Math.min(1, e.attempts / d.shots) * 100 + '%';
      hit.disabled = miss.disabled = Boolean(d.shots) && e.attempts >= d.shots;
      undo.disabled = !past.length;
      finished.checked = e.checked; finished.disabled = !e.attempts;
    });
    const whole = input => Math.round(Number(input.value)) || 0;
    const made = numberInput('made'), attempts = numberInput('attempts'), fixMade = numberInput('fixMade'), fixAttempts = numberInput('fixAttempts');
    const fix = el('details', { className: 'numbers' }, el('summary', { textContent: 'Corriger le total' }),
      el('form', { className: 'serie', onsubmit: e => { e.preventDefault(); if (change(whole(fixMade), whole(fixAttempts))) fix.open = false; } },
        field('Réussis', fixMade), field(capital(ws), fixAttempts), el('button', { className: 'btn', textContent: 'Corriger' })));
    fix.ontoggle = () => { fixMade.value = value().made; fixAttempts.value = value().attempts; };
    panel.append(...[big, d.shots && el('div', { className: 'meter' }, bar), small,
      el('div', { className: 'taps' }, hit, miss), el('div', { className: 'row' }, undo),
      el('form', { className: 'serie', onsubmit: e => {
        e.preventDefault();
        if (!whole(attempts)) return toast(`Indique le nombre de ${ws} de la série.`);
        if (whole(made) > whole(attempts)) return toast(`Il y a plus de réussis que de ${ws}.`);
        if (add(whole(made), whole(attempts))) e.target.reset();
      } }, el('p', { textContent: 'Ou ajoute une série entière :' }), field('Réussis', made), field(capital(ws), attempts), el('button', { className: 'btn', textContent: 'Ajouter' })), fix,
      !d.shots && el('label', { className: 'check' }, finished, `J'ai fini mes ${ws}`)].filter(Boolean));
  } else if (isTrip(ex) || d.amount != null) {
    const steppers = isTrip(ex) ? [['reps_out', 'Aller', d.out, 1, ''], ['reps_back', 'Retour', d.back, 1, '']] : [['amount', d.label || d.move || TYPES[ex.type], d.amount, d.amount >= 10 ? 5 : 1, ' ' + d.unit]];
    for (const [k, label, goal, step, unit] of steppers) {
      const read = input => { const n = Number(input.value) || 0; return clamp(k === 'amount' ? n : Math.round(n)); };
      const input = el('input', { type: 'number', min: 0, max: 10000, step: k === 'amount' ? 'any' : 1, inputMode: 'decimal', 'aria-label': `${label}, fait`, onchange: e => set({ [k]: read(e.target) }) });
      painters.push(() => { input.value = value()[k]; });
      panel.append(el('div', { className: 'stepper' }, el('span', {}, el('b', { textContent: label }), el('small', { className: 'muted', textContent: `${nf1.format(goal)}${unit} à faire` })),
        button(`−${step}`, () => set({ [k]: clamp(value()[k] - step) }), '', { 'aria-label': `${label}, enlever ${step}` }), input,
        button(`+${step}`, () => set({ [k]: clamp(value()[k] + step) }), 'primary', { 'aria-label': `${label}, ajouter ${step}` })));
    }
  } else {
    const box = el('input', { type: 'checkbox', onchange: e => set({ checked: e.target.checked }) });
    painters.push(() => { box.checked = value().checked; });
    panel.append(el('label', { className: 'check' }, box, "J'ai fait cet exercice"));
  }
  painters.forEach(p => p());
  return panel;
}

/* ---------- vidéo ---------- */
function mediaPlayer(kind, path) {
  const holder = el('div', { className: 'media' }, el('p', { className: 'muted', textContent: 'Chargement…' }));
  api.mediaUrl(path).then(src => holder.replaceChildren(el(kind, { src, controls: true, preload: 'metadata', playsInline: kind === 'video' || null })),
    () => holder.replaceChildren(el('p', { className: 'muted', textContent: 'Fichier indisponible pour le moment. Vérifie ta connexion.' })));
  return holder;
}
const extension = blob => ({ 'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm', 'video/3gpp': '3gp', 'audio/mp4': 'm4a', 'audio/webm': 'webm', 'audio/ogg': 'ogg' })[blob.type.split(';')[0]] || 'bin';

const megabytes = size => `${nf1.format(size / 1048576)} Mo`;
const videoProblem = f => !f.type.startsWith('video/') ? "Ce fichier n'est pas une vidéo."
  : f.size > MAX_FILE ? `Cette vidéo pèse ${megabytes(f.size)}, le maximum est 50 Mo. Avec « Filmer », la vidéo sera plus légère.` : '';

function videoPanel(ex, entry, day) {
  const key = keyOf(ex, day), up = uploads.get(key), has = Boolean(entry?.video_path);
  const panel = el('section', { className: 'panel stack' }, el('h2', { textContent: 'Vidéo' }));
  if (has) panel.append(mediaPlayer('video', entry.video_path));
  else if (entry?.video_at) panel.append(el('p', { className: 'muted', textContent: "La vidéo a été supprimée pour faire de la place. L'exercice reste compté." }));
  else if (role === 'coach') panel.append(el('p', { className: 'muted', textContent: ex.video_required ? 'Le joueur doit encore envoyer sa vidéo.' : 'Pas de vidéo.' }));
  if (role === 'coach') {
    if (has) panel.append(el('div', { className: 'row' }, button('Supprimer la vidéo', async e => {
      const btn = e.currentTarget;
      if (confirm('Supprimer définitivement cette vidéo ? Le résultat du joueur reste compté.') && await attempt(btn, () => api.dropVideo(entry))) refresh('Vidéo supprimée.');
    }, 'danger')));
    return panel;
  }
  if (up?.error) {
    panel.append(el('p', { className: 'error', role: 'alert', textContent: up.error }), el('div', { className: 'row' },
      button('Renvoyer la vidéo', () => sendVideo(ex, day, up.blob), 'primary'), button('Abandonner', () => { uploads.delete(key); render(); })));
    return panel;
  }
  if (up) {
    panel.append(el('p', { textContent: 'Envoi de la vidéo. Garde l’application ouverte.' }), el('progress', { id: 'up-' + key, max: 1, value: up.progress, 'aria-label': 'Envoi de la vidéo' }));
    return panel;
  }
  if (!entry?.video_at) panel.append(el('p', { className: 'muted', textContent: (ex.video_required ? "Obligatoire pour valider l'exercice. " : 'Facultative. ') + 'Filme quelques répétitions pour que ton entraîneur vérifie ton geste.' }));
  const file = el('input', { type: 'file', accept: 'video/*', hidden: true, onchange: e => {
    const f = e.target.files[0];
    if (!f) return;
    if (videoProblem(f)) return toast(videoProblem(f));
    sendVideo(ex, day, f);
  } });
  panel.append(el('div', { className: 'row' },
    button(has ? 'Filmer à nouveau' : 'Filmer', async () => { const blob = await recorder('video'); if (blob) sendVideo(ex, day, blob); }, has ? '' : 'primary'),
    button(has ? 'Remplacer par un fichier' : 'Choisir une vidéo', () => { file.value = ''; file.click(); }), file));
  return panel;
}

async function sendVideo(ex, day, blob) {
  const key = keyOf(ex, day), up = { progress: 0, blob }, path = `videos/${ex.id}/${day}-${uuid()}.${extension(blob)}`;
  if (videoProblem(blob)) return toast(videoProblem(blob));
  uploads.set(key, up);
  render();
  try {
    await api.upload(path, blob, p => { up.progress = p; const bar = $('up-' + key); if (bar) bar.value = p; });
    const old = entryOf(data, ex, day)?.video_path;
    const saved = await api.put('entries', { exercise_id: ex.id, day, video_path: path, video_size: blob.size });
    const before = notifs.isFinished(ex.program_id, day), entry = mergeEntry(data, ex, { exercise_id: ex.id, day, video_path: path, video_size: blob.size, video_at: saved.video_at });
    if (!outbox[key]) Object.assign(entry, saved);
    uploads.delete(key);
    if (old) api.removeMedia([old]).catch(console.warn);
    toast(entry.done ? 'Vidéo envoyée, exercice terminé.' : 'Vidéo envoyée.');
    notifs.finished(ex.program_id, day, before);
    notifs.update();
  } catch (e) {
    console.error(e);
    up.error = errorText(e);
    toast("La vidéo n'est pas partie.");
  }
  if (!busy()) render(); else pendingRender = true;
}
window.addEventListener('beforeunload', e => { if ([...uploads.values()].some(u => !u.error)) e.preventDefault(); });

/* enregistre une vidéo ou un message audio ; renvoie le fichier, ou null si annulé */
async function recorder(kind) {
  const video = kind === 'video';
  if (!navigator.mediaDevices || !window.MediaRecorder) { toast(`Cet appareil ne permet pas d'enregistrer ici.${video ? ' Utilise « Choisir une vidéo ».' : ''}`); return null; }
  let stream;
  toast(video ? 'Ouverture de la caméra…' : 'Ouverture du micro…');
  try {
    stream = await navigator.mediaDevices.getUserMedia(video
      ? { video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } }, audio: true } : { audio: true });
  } catch (e) {
    toast(e.name === 'NotAllowedError' ? `Autorise ${video ? 'la caméra et le micro' : 'le micro'} pour enregistrer.` : `${video ? 'Caméra ou micro' : 'Micro'} introuvable ou déjà utilisé.`);
    return null;
  }
  $('toast').hidden = true;
  const limit = video ? 120 : 300;
  const type = (video ? ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/webm;codecs=vp8,opus', 'video/webm'] : ['audio/mp4', 'audio/webm;codecs=opus', 'audio/ogg']).find(t => MediaRecorder.isTypeSupported(t));
  return new Promise(resolve => {
    let result = null, rec = null, timer, url = null, confirmed = false;
    const preview = el(kind, { playsInline: video || null });
    const time = el('p', { className: 'time', role: 'timer' }), actions = el('div', { className: 'actions' });
    const close = () => { recordDialog.close(); finish(); }, cancel = () => { result = null; close(); };
    const live = () => {
      if (url) URL.revokeObjectURL(url);
      url = null; result = null;
      preview.removeAttribute('src');
      preview.controls = false; preview.muted = true; preview.hidden = !video;
      if (video) { preview.srcObject = stream; preview.play().catch(() => {}); }
      time.textContent = `Prêt. ${limit / 60} minutes au maximum.`;
      actions.replaceChildren(button('Annuler', cancel), button('Démarrer', record, 'primary'));
    };
    const record = () => {
      const chunks = [];
      rec = new MediaRecorder(stream, { ...(type && { mimeType: type }), videoBitsPerSecond: 2200000, audioBitsPerSecond: 64000 });
      rec.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
      rec.onstop = () => {
        clearInterval(timer);
        if (!preview.isConnected) return; // fenêtre fermée pendant l'enregistrement
        result = new Blob(chunks, { type: (rec.mimeType || kind + '/webm').split(';')[0] });
        url = URL.createObjectURL(result);
        preview.srcObject = null; preview.src = url; preview.muted = false; preview.controls = true; preview.hidden = false;
        time.textContent = 'Vérifie ton enregistrement, puis garde-le ou recommence.';
        actions.replaceChildren(button('Annuler', cancel), button('Recommencer', live), button('Garder', () => { confirmed = true; close(); }, 'primary'));
      };
      rec.start(1000);
      const t0 = Date.now(), tick = () => {
        const s = Math.floor((Date.now() - t0) / 1000);
        time.textContent = `Enregistrement ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
        if (s >= limit && rec.state === 'recording') rec.stop();
      };
      tick(); timer = setInterval(tick, 250);
      actions.replaceChildren(button('Arrêter', () => { if (rec.state === 'recording') rec.stop(); }, 'primary'));
    };
    recordDialog.replaceChildren(el('h2', { id: 'recordTitle', textContent: video ? 'Filmer' : 'Message audio' }), el('div', { className: 'stack record' }, preview, time, actions));
    recordDialog.showModal();
    recordDialog.addEventListener('close', finish);
    function finish() { // par un bouton, ou par l'évènement « close » (Échap, Retour)
      if (recordDialog.open || !preview.isConnected) return;
      recordDialog.removeEventListener('close', finish);
      clearInterval(timer);
      if (rec?.state === 'recording') rec.stop();
      stream.getTracks().forEach(t => t.stop());
      preview.srcObject = null;
      if (url) URL.revokeObjectURL(url);
      recordDialog.replaceChildren();
      resolve(confirmed ? result : null); // Échap ou Retour : rien n'est envoyé
    }
    live();
  });
}

/* ---------- commentaires ---------- */
function commentsPanel(ex, entry, day) {
  const key = keyOf(ex, day), list = data.comments.filter(c => c.exercise_id === ex.id && c.day === day);
  if (role === 'player' && list.length) markSeen(key + list.length);
  const coachName = data.profiles.find(p => p.role === 'coach')?.name || 'Entraîneur';
  const panel = el('section', { className: 'panel stack' }, el('h2', { textContent: role === 'coach' ? 'Commentaires' : "Commentaires de l'entraîneur" }));
  if (list.length) panel.append(el('ul', { className: 'comments' }, list.map(c => el('li', {},
    el('small', { className: 'muted', textContent: `${coachName}, ${new Date(c.created_at).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}` }),
    c.body && el('p', { textContent: c.body }), c.audio_path && mediaPlayer('audio', c.audio_path),
    role === 'coach' && button('Supprimer', async e => {
      const btn = e.currentTarget;
      if (confirm('Supprimer ce commentaire ?') && await attempt(btn, async () => {
        await api.remove('comments', c.id);
        if (c.audio_path) await api.removeMedia([c.audio_path]).catch(console.warn);
      })) refresh('Commentaire supprimé.');
    }, 'small')))));
  if (role === 'player') {
    if (!list.length) panel.append(el('p', { className: 'muted', textContent: 'Pas encore de commentaire.' }));
    return panel;
  }
  if (!entry) {
    panel.append(el('p', { className: 'muted', textContent: 'Tu pourras commenter dès que le joueur aura noté un résultat.' }));
    return panel;
  }
  const text = el('textarea', { rows: 3, maxLength: 2000, value: drafts.get(key) || '', oninput: e => drafts.set(key, e.target.value) });
  const post = row => api.put('comments', { id: uuid(), exercise_id: ex.id, day, ...row });
  panel.append(field('Ton commentaire', text), el('div', { className: 'row' },
    button('Envoyer le commentaire', async e => {
      const body = text.value.trim(), btn = e.currentTarget;
      if (!body) { text.focus(); return toast('Écris un commentaire ou enregistre un message audio.'); }
      if (await attempt(btn, () => post({ body }))) { drafts.delete(key); refresh('Commentaire envoyé.'); }
    }, 'primary'),
    button('Enregistrer un audio', async e => {
      const btn = e.currentTarget, blob = await recorder('audio');
      if (!blob) return;
      const path = `audios/${uuid()}.${extension(blob)}`;
      if (await attempt(btn, async () => { await api.upload(path, blob); await post({ audio_path: path }); })) refresh('Message audio envoyé.');
    })));
  return panel;
}

/* ---------- programmes ---------- */
const DAYS = [[1, 'Lun'], [2, 'Mar'], [3, 'Mer'], [4, 'Jeu'], [5, 'Ven'], [6, 'Sam'], [0, 'Dim']];
const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];
const currentPlan = p => p.schedule[p.schedule.length - 1];
function planText(p) {
  const s = currentPlan(p);
  if (!s) return 'Aucun jour prévu';
  if (s.from === s.to) return 'Le ' + shortDate(s.from);
  const days = s.per_week ? `${plural(s.per_week, 'jour')} par semaine, ${role === 'coach' ? 'au choix du joueur' : 'à toi de choisir'}` : s.days.length === 7 ? 'Tous les jours' : DAYS.filter(([n]) => s.days.includes(n)).map(([, t]) => t).join(', ');
  return days + (s.from > today() ? `, à partir du ${shortDate(s.from)}` : '') + (s.to ? `, jusqu'au ${shortDate(s.to)}` : '');
}
const isOver = p => Boolean(p.archived_on) || (currentPlan(p)?.to || '9') < today();
const activeExercises = p => data.exercises.filter(e => e.program_id === p.id && (!e.until_day || e.until_day >= today()));
// l'entraîneur modifie tous les programmes, le joueur seulement ceux qu'il a créés
const canEdit = p => role === 'coach' || p.owner === 'player';
const ownerText = p => p.owner === 'player' ? (role === 'coach' ? `Créé par ${playerName()}` : 'Créé par toi') : '';

function programsView() {
  const item = p => el('li', {}, el('a', { className: 'card', href: '#programme/' + p.id }, el('span', { className: 'body' }, el('b', { textContent: p.name }),
    el('span', { className: 'muted', textContent: planText(p) }), ownerText(p) && el('span', { className: 'muted', textContent: ownerText(p) })),
    el('span', { className: 'state', textContent: plural(activeExercises(p).length, 'exercice') })));
  const live = data.programs.filter(p => !isOver(p)), over = data.programs.filter(isOver);
  return [api.outdated && el('p', { className: 'notice', textContent: 'La base de données doit être mise à jour : relance supabase.sql dans Supabase (voir INSTALLATION.md).' }),
    goalsPanel(), el('div', { className: 'title' }, el('h2', { textContent: 'Programmes' }), button('Créer un programme', () => programForm(), 'primary')),
    live.length ? el('ul', { className: 'cards' }, live.map(item)) : el('section', { className: 'empty' }, el('h2', { textContent: 'Aucun programme en cours' }),
      el('p', { textContent: 'Un programme regroupe des exercices à faire un jour précis ou chaque semaine.' + (role === 'player' ? ' Ton entraîneur sera prévenu de ceux que tu crées.' : '') })),
    over.length > 0 && el('details', { className: 'numbers' }, el('summary', { textContent: `Programmes terminés (${over.length})` }), el('ul', { className: 'cards' }, over.map(item)))];
}

function programView(id) {
  const p = data.programs.find(x => x.id === id);
  if (!p) return missing("Ce programme n'existe plus");
  const list = activeExercises(p), coach = canEdit(p), week = weekPlan(data, p, weekStart(today()));
  if (role === 'coach' && p.owner === 'player') markSeen('prog|' + p.id);
  const moveUp = async (btn, i) => {
    const order = [...list];
    [order[i - 1], order[i]] = [order[i], order[i - 1]];
    if (await attempt(btn, async () => { for (const [n, ex] of order.entries()) if (ex.position !== n) await api.put('exercises', { ...ex, position: n }); })) refresh();
  };
  return [back('#programmes', 'Programmes'),
    el('div', { className: 'title' }, el('div', {}, el('h2', { textContent: p.name }), el('p', { className: 'muted', textContent: planText(p) }),
      ownerText(p) && el('p', { className: 'muted', textContent: ownerText(p) }),
      currentPlan(p)?.per_week && week.quota > 0 && el('p', { className: 'muted', textContent: 'Cette semaine : ' + (week.placed.map(d => DAYS[(asDate(d).getDay() + 6) % 7][1]).join(', ') || 'aucun jour choisi') })), coach && button('Modifier', () => programForm(p))),
    p.note && el('p', { className: 'instruction', textContent: p.note }), role === 'player' && notifs.programToggle(p),
    list.length ? el('ol', { className: 'cards' }, list.map((ex, i) => el('li', { className: 'card' },
      el('span', { className: 'body' }, el('b', { textContent: ex.name }), el('span', { className: 'muted', textContent: `${typeName(ex)} : ${target(ex)}${ex.video_required ? ', vidéo obligatoire' : ''}${ex.demo_path || ex.demo_youtube ? ', avec démonstration' : ''}` }),
        ex.type === 'panier' && el('span', { className: 'muted', textContent: zoneName(ex.details.x, ex.details.y) }), goalText(ex) && el('span', { className: 'muted', textContent: 'Objectif : ' + goalText(ex) })),
      coach && el('span', { className: 'row' }, i > 0 && button('↑', e => moveUp(e.currentTarget, i), 'small', { 'aria-label': `Monter ${ex.name}` }), button('Modifier', () => exerciseForm(p, ex), 'small', { 'aria-label': `Modifier ${ex.name}` })))))
      : el('section', { className: 'empty' }, el('h2', { textContent: 'Aucun exercice' }), coach && el('p', { textContent: 'Ajoute des paniers, des dribbles, un footing ou ce que tu veux.' })),
    coach && el('div', { className: 'row' }, button('Ajouter un exercice', () => exerciseForm(p), 'primary'))];
}

/* ---------- formulaires ---------- */
function field(label, input, hint) { return el('label', { className: 'field' }, el('span', { textContent: label }), input, hint && el('small', { className: 'muted', textContent: hint })); }
const numberInput = (name, more = {}) => el('input', { type: 'number', name, min: 0, max: 10000, step: 1, inputMode: 'numeric', ...more });
function choice(name, options, value, onchange) {
  return el('div', { className: 'choice', role: 'radiogroup' }, options.map(([v, text]) => el('label', {}, el('input', { type: 'radio', name, value: v, checked: v === value, onchange }), el('span', { textContent: text }))));
}
function openDialog(title, content) {
  dialog.replaceChildren(el('h2', { id: 'dialogTitle', textContent: title }), content);
  dialog.showModal();
  dialog.scrollTop = 0;
}
// vidée tout de suite : l'évènement « close » peut arriver en retard (il sert pour la touche Échap)
const closeDialog = () => { dialog.close(); dialog.replaceChildren(); };
dialog.addEventListener('close', () => { if (!dialog.open) dialog.replaceChildren(); });

// save et remove.action peuvent renvoyer l'adresse de la page à ouvrir ensuite
function formDialog(title, fields, save, remove) {
  const error = el('p', { className: 'error', role: 'alert', hidden: true }), submit = el('button', { className: 'btn primary', textContent: 'Enregistrer' });
  const run = async (btn, action, message) => {
    error.hidden = true; btn.disabled = true;
    try {
      const next = await action();
      if (!btn.isConnected) return refresh(); // fenêtre fermée entre-temps
      closeDialog();
      await sync();
      if (typeof next === 'string') go(next);
      render();
      toast(message);
    } catch (e) {
      if (!e.form) console.error(e);
      if (!btn.isConnected) return;
      error.textContent = e.form ? e.message : errorText(e);
      error.hidden = false; btn.disabled = false;
      error.scrollIntoView({ block: 'nearest' });
    }
  };
  openDialog(title, el('form', { className: 'stack', noValidate: true, onsubmit: e => { e.preventDefault(); run(submit, async () => save(new FormData(e.target)), 'Enregistré.'); } },
    fields, error, el('div', { className: 'actions' },
      remove && button(remove.text, e => { if (confirm(remove.confirm)) run(e.currentTarget, remove.action, remove.message); }, 'danger'),
      button('Annuler', closeDialog), submit)));
}
const refuse = text => { throw Object.assign(new Error(text), { form: true }); };
const textOf = (f, k) => String(f.get(k) || '').trim();
const wholeOf = (f, k, min, label, max = 10000) => {
  const n = Number(f.get(k));
  return textOf(f, k) !== '' && Number.isInteger(n) && n >= min && n <= max ? n : refuse(`${label} : entre un nombre entier entre ${min} et ${nf0.format(max)}.`);
};

function goalForm(g) {
  formDialog(g ? "Modifier l'objectif" : 'Nouvel objectif principal', [
    field('Objectif', el('input', { name: 'title', maxLength: 120, value: g?.title || '', placeholder: 'Passer à 40 % à 3 points' })),
    field('Précisions (facultatif)', el('textarea', { name: 'note', rows: 2, maxLength: 500, value: g?.note || '' })),
    field('Délai (facultatif)', el('input', { type: 'date', name: 'deadline', value: g?.deadline || '' })),
    g && el('label', { className: 'check' }, el('input', { type: 'checkbox', name: 'achieved', checked: Boolean(g.achieved_on) }), 'Objectif atteint'),
  ], async f => {
    if (!textOf(f, 'title')) refuse("Écris l'objectif.");
    await api.put('goals', { ...(g || { id: uuid() }), title: textOf(f, 'title'), note: textOf(f, 'note'), deadline: textOf(f, 'deadline') || null, achieved_on: f.get('achieved') ? g.achieved_on || today() : null });
  }, g && { text: 'Supprimer', confirm: 'Supprimer cet objectif ?', action: async () => { await api.remove('goals', g.id); }, message: 'Objectif supprimé.' });
}

function programForm(p) {
  const plan = p && currentPlan(p), once = Boolean(plan) && plan.from === plan.to, mode = once ? 'once' : plan?.per_week ? 'count' : 'week';
  const onceBox = field('Jour', el('input', { type: 'date', name: 'date', value: once ? plan.from : today() }));
  const weekBox = el('fieldset', {}, el('legend', { textContent: "Jours d'entraînement" }),
    el('div', { className: 'days' }, DAYS.map(([n, t]) => el('label', {}, el('input', { type: 'checkbox', name: 'days', value: n, checked: Boolean(plan && !once && plan.days.includes(n)) }), el('span', { textContent: t })))));
  const countBox = field('Jours par semaine', numberInput('per_week', { min: 1, max: 7, value: plan?.per_week ?? 3 }), role === 'coach' ? 'Le joueur choisit lui-même ces jours dans son agenda.' : 'Tu choisis toi-même ces jours dans ton agenda.');
  const rangeBox = el('div', { className: 'pair' }, field('Début', el('input', { type: 'date', name: 'from', value: plan && !once ? plan.from : today() })), field('Fin (facultatif)', el('input', { type: 'date', name: 'to', value: plan && !once && plan.to || '' })));
  const toggle = v => { onceBox.hidden = v !== 'once'; weekBox.hidden = v !== 'week'; countBox.hidden = v !== 'count'; rangeBox.hidden = v === 'once'; };
  toggle(mode);
  const used = Boolean(p) && data.entries.some(e => data.exercises.some(x => x.id === e.exercise_id && x.program_id === p.id));
  formDialog(p ? 'Modifier le programme' : 'Nouveau programme', [
    field('Nom', el('input', { name: 'name', maxLength: 80, value: p?.name || '', placeholder: 'Adresse' })),
    choice('mode', [['week', 'Jours fixes'], ['count', 'Nombre de jours'], ['once', 'Un seul jour']], mode, e => toggle(e.target.value)), weekBox, countBox, rangeBox, onceBox,
    field('Consigne générale (facultatif)', el('textarea', { name: 'note', rows: 2, maxLength: 1000, value: p?.note || '' })),
  ], async f => {
    if (!textOf(f, 'name')) refuse('Donne un nom au programme.');
    let next;
    if (f.get('mode') === 'once') {
      const d = textOf(f, 'date') || refuse('Choisis le jour.');
      next = { from: d, to: d, days: ALL_DAYS };
    } else {
      const count = f.get('mode') === 'count', days = count ? [] : f.getAll('days').map(Number).sort();
      if (!count && !days.length) refuse("Choisis au moins un jour d'entraînement.");
      next = { from: textOf(f, 'from') || refuse('Choisis la date de début.'), to: textOf(f, 'to') || null, days, ...(count && { per_week: wholeOf(f, 'per_week', 1, 'Jours par semaine', 7) }) };
      if (next.to && next.to <= next.from) refuse('La fin doit être après le début.');
    }
    const steps = s => JSON.stringify([s.from, s.to, s.days, s.per_week || null]), same = plan && steps(plan) === steps(next);
    const id = p?.id || uuid();
    await api.put('programs', { ...p, id, name: textOf(f, 'name'), note: textOf(f, 'note'), archived_on: same ? p.archived_on : null, schedule: same ? p.schedule : replan(p?.schedule || [], next) });
    return 'programme/' + id;
  }, p && {
    text: used ? 'Arrêter' : 'Supprimer', message: used ? 'Programme arrêté.' : 'Programme supprimé.',
    confirm: used ? 'Arrêter ce programme ? Les résultats déjà enregistrés restent dans le suivi.' : 'Supprimer ce programme et ses exercices ?',
    action: async () => {
      if (used) await api.put('programs', { ...p, archived_on: today(), schedule: cutBefore(p.schedule, today()) });
      else {
        await api.remove('programs', p.id);
        await dropDemos(data.exercises.filter(e => e.program_id === p.id));
      }
      return 'programmes';
    },
  });
}
// Le passé ne change jamais : l'ancien planning s'arrête la veille du nouveau.
const cutBefore = (schedule, day) => schedule.filter(s => s.from < day).map(s => !s.to || s.to >= day ? { ...s, to: addDays(day, -1) } : s);
function replan(schedule, next) {
  const now = today();
  if (!schedule.some(s => s.from < now)) return [next];
  if (next.from === next.to) return [...cutBefore(schedule, now), next];
  if (next.to && next.to < now) return cutBefore(schedule, addDays(next.to, 1));
  const from = next.from > now ? next.from : now;
  return [...cutBefore(schedule, from), { ...next, from }];
}

const DISTANCES = ['Longueur du terrain', 'Demi-longueur du terrain', 'Largeur du terrain', 'Moitié de la largeur', 'Quart de la largeur', 'Sur place'];
function positionPicker(d) {
  const point = {}, map = court('Demi-terrain : touche l’endroit du tir'), spot = svg('circle', { class: 'spot', r: 5 }), name = el('output');
  const select = el('select', { onchange: () => { const s = SPOTS[select.value]; if (s) set(s[1], s[2]); } }, new Option('Position libre', ''), SPOTS.map(([t], i) => new Option(t, i)));
  const set = (x, y) => {
    point.x = Math.round(x * 1000) / 1000; point.y = Math.round(y * 1000) / 1000;
    spot.setAttribute('cx', x * 150); spot.setAttribute('cy', y * 140);
    name.textContent = zoneName(x, y);
    const known = SPOTS.findIndex(s => s[1] === point.x && s[2] === point.y);
    select.value = known < 0 ? '' : known;
  };
  const place = e => {
    const r = map.getBoundingClientRect(), lim = v => Math.min(1, Math.max(0, v));
    set(lim(((e.clientX - r.left) / r.width * 152 - 1) / 150), lim(((e.clientY - r.top) / r.height * 142 - 1) / 140));
  };
  map.append(spot);
  map.classList.add('pick');
  map.addEventListener('click', place);
  set(d.x ?? .5, d.y ?? .414);
  return { point, node: el('div', { className: 'stack' }, el('p', {}, 'Position du joueur : ', name), map, field('Ou choisis une position', select)) };
}
function sequencePicker(start) {
  const seq = [...start], show = el('output', { className: 'seq' });
  const paint = () => { show.textContent = seq.length ? sequenceText(seq) : 'Aucun dribble'; };
  const add = s => () => { if (seq.length < 12) { seq.push(s); paint(); } };
  paint();
  return { seq, node: el('fieldset', {}, el('legend', { textContent: 'Enchaînement' }), show, el('div', { className: 'row' }, button('+ Gauche', add('G')), button('+ Droite', add('D')),
    button('Effacer', () => { seq.pop(); paint(); }, '', { 'aria-label': 'Effacer le dernier dribble' }))) };
}

// Identifiant et début d'une vidéo à partir d'un lien YouTube, ou null
function parseYoutube(link) {
  let u;
  try { u = new URL(/^https?:\/\//i.test(link) ? link : 'https://' + link); } catch (e) { return null; }
  const host = u.hostname.replace(/^(www|m|music)\./, ''), path = u.pathname.split('/').filter(Boolean);
  const id = host === 'youtu.be' ? path[0]
    : !['youtube.com', 'youtube-nocookie.com'].includes(host) ? null
    : ['shorts', 'embed', 'live'].includes(path[0]) ? path[1] : u.searchParams.get('v');
  if (!/^[\w-]{11}$/.test(id || '')) return null;
  const t = (u.searchParams.get('t') || u.searchParams.get('start') || '').match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/);
  return { id, start: t ? (Number(t[1]) || 0) * 3600 + (Number(t[2]) || 0) * 60 + (Number(t[3]) || 0) : 0 };
}
const youtubeLink = ex => `https://www.youtube.com/watch?v=${ex.demo_youtube}${ex.demo_start ? `&t=${ex.demo_start}s` : ''}`;

// upload faux (joueur) : lien YouTube seulement, la vidéo déjà mise par l'entraîneur reste
function demoPicker(ex, upload = true) {
  let blob = null;
  const start = ex?.demo_path ? 'video' : ex?.demo_youtube ? 'youtube' : 'none';
  const state = el('p', { className: 'muted', textContent: ex?.demo_path ? `Vidéo actuelle gardée (${megabytes(ex.demo_size)}).` : 'Aucune vidéo choisie. 50 Mo maximum.' });
  const bar = el('progress', { max: 1, value: 0, hidden: true, 'aria-label': 'Envoi de la démonstration' });
  const take = f => {
    if (videoProblem(f)) return toast(videoProblem(f));
    blob = f;
    state.textContent = `Nouvelle vidéo prête (${megabytes(f.size)}). Elle partira avec « Enregistrer ».`;
  };
  const file = el('input', { type: 'file', accept: 'video/*', hidden: true, onchange: e => { if (e.target.files[0]) take(e.target.files[0]); } });
  const boxes = {
    video: el('div', { className: 'stack' }, state, upload && el('div', { className: 'row' }, button('Filmer', async () => { const b = await recorder('video'); if (b) take(b); }),
      button('Choisir une vidéo', () => { file.value = ''; file.click(); }), file), bar),
    youtube: field('Lien YouTube', el('input', { name: 'youtube', inputMode: 'url', maxLength: 300, value: ex?.demo_youtube ? youtubeLink(ex) : '', placeholder: 'https://youtu.be/…' })),
  };
  const toggle = v => { for (const k in boxes) boxes[k].hidden = k !== v; };
  toggle(start);
  const node = el('fieldset', { className: 'stack' }, el('legend', { textContent: 'Vidéo de démonstration (facultatif)' }),
    choice('demo', [['none', 'Aucune'], (upload || ex?.demo_path) && ['video', upload ? 'Vidéo' : "Vidéo de l'entraîneur"], ['youtube', 'YouTube']].filter(Boolean), start, e => toggle(e.target.value)), boxes.video, boxes.youtube);

  // champs à enregistrer, sans rien envoyer : une erreur de saisie doit sortir avant l'envoi
  const read = f => {
    const none = { demo_path: null, demo_size: 0, demo_youtube: null, demo_start: 0 }, kind = f.get('demo');
    if (kind === 'youtube') {
      const video = parseYoutube(textOf(f, 'youtube')) || refuse('Colle un lien vers une vidéo YouTube.');
      return { ...none, demo_youtube: video.id, demo_start: video.start };
    }
    if (kind !== 'video') return none;
    if (!blob && !ex?.demo_path) refuse('Filme ou choisis la vidéo de démonstration.');
    return blob ? { ...none, demo_path: `demos/${uuid()}.${extension(blob)}`, demo_size: blob.size } : { ...none, demo_path: ex.demo_path, demo_size: ex.demo_size };
  };
  // envoie la nouvelle vidéo, enregistre l'exercice, puis efface l'ancienne
  const save = async (demo, put) => {
    const fresh = demo.demo_path && demo.demo_path !== ex?.demo_path;
    if (fresh) {
      bar.hidden = false; bar.scrollIntoView({ block: 'nearest' });
      try { await api.upload(demo.demo_path, blob, v => { bar.value = v; }); } finally { bar.hidden = true; }
    }
    try {
      if (fresh && !node.isConnected) refuse('Annulé.');
      await put();
    } catch (e) {
      if (fresh) api.removeMedia([demo.demo_path]).catch(console.warn);
      throw e;
    }
    if (ex?.demo_path && ex.demo_path !== demo.demo_path) api.removeMedia([ex.demo_path]).catch(console.warn);
  };
  return { node, read, save };
}
// efface les vidéos de démonstration d'exercices supprimés
const dropDemos = list => { const paths = list.map(e => e.demo_path).filter(Boolean); return api.removeMedia(paths).catch(console.warn); };

// sans programme (p) : le joueur crée son exercice pour un jour
function exerciseForm(p, ex, day) {
  const d = ex?.details || {}, type = ex?.type || 'panier';
  const pos = positionPicker(type === 'panier' ? d : {}), seq = sequencePicker(d.sequence || ['G', 'D', 'G']);
  const own = !p, mine = role === 'player', demo = demoPicker(ex, !mine);
  const other = Boolean(ex) && isTrip(ex) && !DISTANCES.includes(d.distance);
  const free = field('Distance précise', el('input', { name: 'freeDistance', maxLength: 60, value: other ? d.distance : '' }));
  free.hidden = !other;
  const labels = [...new Set(['Footing', 'Musculation', 'Gainage', 'Étirements', ...data.exercises.filter(e => e.type === 'autre').map(e => e.details.label)])];
  const used = Boolean(ex) && data.entries.some(e => e.exercise_id === ex.id);
  // chaque catégorie a ses champs (noms préfixés) ; on part des valeurs de l'exercice s'il est de cette catégorie
  const of = t => type === t ? d : {};
  const fixed = (legend, text) => el('p', { className: 'muted', textContent: `${legend} : ${text}` });
  const group = (legend, name, options, value, onchange) => el('fieldset', {}, el('legend', { textContent: legend }), choice(name, options, value, onchange));
  const moveField = t => [field('Geste (facultatif)', el('input', { name: t + '_move', maxLength: 40, list: 'moves-' + t, value: of(t).move || '', placeholder: MOVES[t][0] }), 'Choisis dans la liste ou écris le tien.'),
    el('datalist', { id: 'moves-' + t }, MOVES[t].map(v => el('option', { value: v })))];
  const handField = t => group(t === 'pieds' ? 'Pied de pivot' : 'Main', t + '_hand', HANDS, of(t).hand || '');
  const pctField = t => field('Réussite visée en % (facultatif)', numberInput(t + '_pct', { min: 1, max: 100, value: type === t ? ex?.goal_pct ?? '' : '' }));
  const amountFields = t => el('div', { className: 'stack' }, el('div', { className: 'pair' },
    field('Quantité (facultatif)', el('input', { type: 'number', name: t + '_amount', min: 0, step: 'any', inputMode: 'decimal', value: of(t).amount ?? '' })),
    field('Unité', el('input', { name: t + '_unit', maxLength: 20, list: 'units', value: of(t).unit || 'min' }))),
    el('small', { className: 'muted', textContent: mine ? 'Sans quantité, tu coches simplement une case.' : 'Sans quantité, le joueur coche simplement une case.' }));
  const measureBox = t => {
    const count = of(t).measure ? of(t).measure === 'count' : ['passe', 'rebond'].includes(t);
    const counted = el('div', { className: 'stack' }, el('div', { className: 'pair' }, field("Nombre d'essais (facultatif)", numberInput(t + '_shots', { min: 1, value: of(t).shots ?? '' })), pctField(t)),
      el('small', { className: 'muted', textContent: mine ? 'Tu notes chaque essai réussi ou raté, comme pour les tirs.' : 'Le joueur note chaque essai réussi ou raté, comme pour les tirs.' }));
    const amounts = amountFields(t), show = c => { counted.hidden = !c; amounts.hidden = c; };
    show(count);
    return [used ? fixed('Ce qui compte', count ? 'réussis sur essais' : 'quantité') : group('Ce qui compte', t + '_measure', [['count', 'Réussis sur essais'], ['amount', 'Quantité ou case']], count ? 'count' : 'amount', e => show(e.target.value === 'count')),
      counted, amounts];
  };
  const mode = of('dribble').mode || 'trajet';
  const trip = el('div', { className: 'stack' }, field('Distance', el('select', { name: 'distance', onchange: e => { free.hidden = e.target.value !== ''; } },
    DISTANCES.map(t => new Option(t, t, false, t === (d.distance || 'Largeur du terrain'))), new Option('Autre distance', '', false, other))), free, seq.node,
    el('div', { className: 'pair' }, field("Fois à l'aller", numberInput('out', { value: d.out ?? 4 })), field('Fois au retour', numberInput('back', { value: d.back ?? 4 }))));
  const still = el('div', { className: 'stack' }, ...moveField('dribble'), handField('dribble'), group('Ballons', 'dribble_balls', [['1', '1 ballon'], ['2', '2 ballons']], String(of('dribble').balls || 1)), amountFields('dribble'));
  const showMode = m => { trip.hidden = m !== 'trajet'; still.hidden = m === 'trajet'; };
  showMode(mode);
  const boxes = {
    panier: el('div', { className: 'stack' }, field('Geste', el('select', { name: 'panier_move' }, MOVES.panier.map(m => new Option(m, m, false, m === (of('panier').move || 'Tir'))))),
      handField('panier'), pos.node, el('div', { className: 'pair' }, field(mine ? 'Nombre de lancers (facultatif)' : 'Lancers obligatoires (facultatif)', numberInput('shots', { min: 1, value: d.shots ?? '' })), pctField('panier')),
      el('small', { className: 'muted', textContent: mine ? 'Le compteur s’arrête à ce nombre. Sans nombre, tu tires autant que tu veux.' : 'Le joueur ne peut pas dépasser ce nombre. Sans nombre, il tire autant qu’il veut.' })),
    dribble: el('div', { className: 'stack' }, used ? fixed('Forme', MODES.find(m => m[0] === mode)[1]) : group('Forme', 'dribble_mode', MODES, mode, e => showMode(e.target.value)), trip, still),
    ...Object.fromEntries(MEASURED.map(t => [t, el('div', { className: 'stack' }, ...moveField(t), HANDED.includes(t) && handField(t), ...measureBox(t))])),
    autre: el('div', { className: 'stack' }, field("Type d'entraînement", el('input', { name: 'label', maxLength: 40, list: 'labels', value: d.label || '', placeholder: 'Footing' }), 'Écris ce que tu veux.'),
      el('datalist', { id: 'labels' }, labels.map(v => el('option', { value: v }))), amountFields('autre')),
  };
  const toggle = v => { for (const k in boxes) boxes[k].hidden = k !== v; };
  toggle(type);
  formDialog(ex ? "Modifier l'exercice" : own ? 'Créer mon exercice' : 'Nouvel exercice', [
    field('Nom', el('input', { name: 'name', maxLength: 80, value: ex?.name || '', placeholder: 'Tirs à 3 points, aile droite' })),
    used ? fixed('Catégorie', TYPES[type]) : group('Catégorie', 'type', Object.entries(TYPES), type, e => toggle(e.target.value)),
    ...Object.values(boxes), el('datalist', { id: 'units' }, UNITS.map(v => el('option', { value: v }))),
    field(mine ? 'Remarque (facultatif)' : 'Consigne (facultatif)', el('textarea', { name: 'note', rows: 2, maxLength: 1000, value: ex?.note || '' })),
    ...(own ? [] : [demo.node,
    el('label', { className: 'check' }, el('input', { type: 'checkbox', name: 'video', checked: Boolean(ex?.video_required) }), mine ? "Vidéo obligatoire pour valider l'exercice" : "Vidéo du joueur obligatoire pour valider l'exercice"),
    field("Objectif de l'exercice (facultatif)", el('input', { name: 'goal', maxLength: 120, value: ex?.goal_text || '' })),
    field("Délai de l'objectif (facultatif)", el('input', { type: 'date', name: 'deadline', value: ex?.goal_deadline || '' }))]),
  ], async f => {
    const t = used ? type : f.get('type');
    if (!textOf(f, 'name')) refuse("Donne un nom à l'exercice.");
    const amountOf = k => {
      const raw = textOf(f, k + '_amount'), amount = raw === '' ? null : Number(raw);
      if (amount != null && !(amount > 0 && amount <= 10000)) refuse('La quantité doit être entre 0 et 10 000.');
      return { amount, unit: textOf(f, k + '_unit') };
    };
    const shotsOf = k => textOf(f, k) ? wholeOf(f, k, 1, k === 'shots' ? (mine ? 'Nombre de lancers' : 'Lancers obligatoires') : "Nombre d'essais") : null;
    const gesture = k => ({ move: textOf(f, k + '_move') || null, hand: HANDED.includes(k) && f.get(k + '_hand') || null });
    let details;
    if (t === 'panier') details = { ...pos.point, shots: shotsOf('shots'), ...gesture('panier') };
    else if (t === 'dribble' && (used ? mode : f.get('dribble_mode')) !== 'trajet') {
      details = { mode: used ? mode : f.get('dribble_mode'), ...gesture('dribble'), balls: f.get('dribble_balls') === '2' ? 2 : 1, ...amountOf('dribble') };
    } else if (t === 'dribble') {
      details = { distance: f.get('distance') || textOf(f, 'freeDistance') || refuse('Indique la distance.'), sequence: seq.seq, out: wholeOf(f, 'out', 0, "Fois à l'aller"), back: wholeOf(f, 'back', 0, 'Fois au retour') };
      if (!seq.seq.length) refuse("Compose l'enchaînement avec les boutons Gauche et Droite.");
      if (!details.out && !details.back) refuse("Indique au moins une fois à l'aller ou au retour.");
    } else if (MEASURED.includes(t)) {
      const measure = used ? d.measure : f.get(t + '_measure');
      details = { measure, ...gesture(t), ...(measure === 'count' ? { shots: shotsOf(t + '_shots') } : amountOf(t)) };
    } else details = { label: textOf(f, 'label') || refuse("Indique le type d'entraînement."), ...amountOf('autre') };
    const counted = t === 'panier' || details.measure === 'count';
    const siblings = own ? [] : data.exercises.filter(e => e.program_id === p.id);
    const shown = demo.read(f);
    const row = {
      ...(ex || own && extraBase(day) || { id: uuid(), program_id: p.id, position: siblings.length ? Math.max(...siblings.map(e => e.position)) + 1 : 0, from_day: today(), until_day: null }),
      name: textOf(f, 'name'), type: t, details, note: textOf(f, 'note'), video_required: Boolean(f.get('video')), goal_text: textOf(f, 'goal'),
      goal_deadline: textOf(f, 'deadline') || null, goal_pct: counted && textOf(f, t + '_pct') ? wholeOf(f, t + '_pct', 1, 'Réussite visée', 100) : null, ...shown,
    };
    await demo.save(shown, () => api.put('exercises', row));
  }, ex && {
    text: 'Retirer', confirm: used ? 'Retirer cet exercice ? Les résultats déjà enregistrés restent dans le suivi.' + (ex.demo_path ? ' La vidéo de démonstration sera supprimée.' : '') : 'Supprimer cet exercice ?', message: 'Exercice retiré.',
    action: async () => {
      if (used) await api.put('exercises', { ...ex, until_day: addDays(today(), -1), demo_path: null, demo_size: 0 });
      else await api.remove('exercises', ex.id);
      await dropDemos([ex]);
    },
  });
}

/* ---------- compte ---------- */
function accountView() {
  const me = data.profiles.find(p => p.role === role), mate = data.profiles.find(p => p.role !== role);
  const name = el('input', { value: me.name, maxLength: 60, required: true });
  const out = [el('section', { className: 'panel stack' }, el('h2', { textContent: 'Mon profil' }),
    el('p', { className: 'muted', textContent: (role === 'coach' ? 'Entraîneur' : 'Joueur') + (mate ? `, avec ${mate.name}.` : `. ${role === 'coach' ? 'Le joueur' : "L'entraîneur"} ne s'est pas encore connecté.`) }),
    el('form', { className: 'inline', onsubmit: async e => {
      e.preventDefault();
      if (name.value.trim() && await attempt(e.submitter, () => api.rename(name.value.trim()))) refresh('Prénom enregistré.');
    } }, field('Prénom', name), el('button', { className: 'btn', textContent: 'Enregistrer' })))];
  out.push(notifs.panel(), calendarPanel());
  if (api.demo) out.push(el('section', { className: 'panel stack' }, el('h2', { textContent: 'Démonstration' }), el('p', { className: 'muted', textContent: 'Ces données sont des exemples, sur cet appareil seulement.' }),
    el('div', { className: 'row' }, button(role === 'coach' ? 'Voir comme joueur' : 'Voir comme entraîneur', () => { store.set('bp-demo-role', role === 'coach' ? 'player' : 'coach'); go('jour'); start(); }, 'primary'),
      button('Remettre les exemples', () => { if (confirm('Effacer tes essais et remettre les exemples ?')) { store.drop('bp-demo'); start(); } }), button('Quitter la démonstration', signOut))));
  else {
    const pass = el('input', { type: 'password', autocomplete: 'new-password', minLength: 8, required: true });
    out.push(el('section', { className: 'panel stack' }, el('h2', { textContent: 'Mot de passe' }), el('form', { className: 'inline', onsubmit: async e => {
      e.preventDefault();
      if (await attempt(e.submitter, () => api.changePassword(pass.value))) { pass.value = ''; toast('Mot de passe changé.'); }
    } }, field('Nouveau mot de passe (8 caractères au minimum)', pass), el('button', { className: 'btn', textContent: 'Changer' }))));
  }
  if (role === 'coach') {
    const videos = data.entries.filter(e => e.video_path), demos = data.exercises.filter(e => e.demo_path), old = videos.filter(e => e.day < addDays(today(), -30));
    out.push(el('section', { className: 'panel stack' }, el('h2', { textContent: 'Place des vidéos' }),
      el('p', { className: 'muted', textContent: `${plural(videos.length, 'vidéo')} du joueur et ${plural(demos.length, 'démonstration')}, ${megabytes(sum(videos, e => e.video_size) + sum(demos, e => e.demo_size))}${api.demo ? '' : ' sur environ 1 000 Mo gratuits'}. Une vidéo du joueur supprimée reste comptée dans les résultats.` }),
      old.length > 0 && el('div', { className: 'row' }, button(`Supprimer les vidéos du joueur de plus de 30 jours (${old.length})`, async e => {
        const btn = e.currentTarget;
        if (confirm(`Supprimer définitivement ${plural(old.length, 'vidéo')} ?`) && await attempt(btn, async () => { for (const v of old) await api.dropVideo(v); })) refresh('Vidéos supprimées.');
      }, 'danger'))));
  }
  out.push(installPanel(), el('div', { className: 'row' }, el('a', { className: 'btn', href: 'matchs.html', textContent: 'Mes stats de match' }), !api.demo && button('Se déconnecter', signOut)));
  return out;
}

// lien iCal commun : chacun choisit de l'ajouter ou non à son Google Agenda
function calendarPanel() {
  const mate = role === 'coach' ? playerName() : "ton entraîneur", box = el('div', { className: 'stack' });
  const show = async (btn, renew) => {
    if (renew && !confirm(`Créer un nouveau lien ? L'ancien ne marchera plus, ni pour toi ni pour ${mate} : il faudra ajouter le nouveau dans Google Agenda.`)) return;
    let url;
    if (!await attempt(btn, async () => { url = await api.calendarLink(renew); })) return;
    const input = el('input', { readOnly: true, value: url, 'aria-label': "Lien de l'agenda", onfocus: e => e.target.select() });
    const state = el('p', { className: 'muted', role: 'status', textContent: 'Vérification du lien…' });
    const copy = async () => {
      try { await navigator.clipboard.writeText(url); toast('Lien copié.'); } catch (e) { input.focus(); input.select(); toast('Le lien est sélectionné : copie-le.'); }
    };
    box.replaceChildren(input, el('div', { className: 'row' }, button('Copier le lien', copy, 'primary'),
      el('a', { className: 'btn', href: 'https://calendar.google.com/calendar/r?cid=' + encodeURIComponent(url.replace(/^https:/, 'webcal:')), target: '_blank', rel: 'noopener', textContent: 'Ajouter à Google Agenda' })), state,
    el('details', {}, el('summary', { textContent: 'Ajouter le lien à la main' }), el('ol', { className: 'steps' },
      el('li', { textContent: 'Sur un ordinateur, ouvre Google Agenda (calendar.google.com).' }),
      el('li', { textContent: 'À gauche, à côté de « Autres agendas », touche « + », puis « À partir de l\'URL ».' }),
      el('li', { textContent: 'Colle le lien, puis « Ajouter l\'agenda ». Il apparaît aussi dans l\'application Google Agenda du téléphone.' }))),
    el('div', { className: 'row' }, button('Créer un nouveau lien', e => show(e.currentTarget, true), 'danger')));
    try {
      const res = await fetch(url);
      state.textContent = res.ok ? 'Le lien marche.' : "Le lien ne répond pas encore : la fonction « calendar » n'est pas installée sur Supabase (voir INSTALLATION.md).";
    } catch (e) { state.textContent = "Le lien ne répond pas encore : la fonction « calendar » n'est pas installée sur Supabase (voir INSTALLATION.md)."; }
  };
  box.append(api.demo ? el('p', { className: 'muted', textContent: 'Disponible avec ton serveur Supabase, pas en démonstration.' })
    : el('div', { className: 'row' }, button('Afficher le lien', e => show(e.currentTarget, false))));
  return el('section', { className: 'panel stack' }, el('h2', { textContent: 'Google Agenda' }),
    el('p', { className: 'muted', textContent: `${role === 'coach' ? `Les séances de ${playerName()}` : 'Tes séances'}, avec leurs heures, dans Google Agenda, à côté du reste. Le lien est le même pour toi et pour ${mate} : chacun l'ajoute s'il veut. Garde-le pour vous deux, il suffit pour voir les séances.` }),
    el('p', { className: 'muted', textContent: "Google relit l'agenda quelques fois par jour : un changement fait ici peut mettre plusieurs heures à y apparaître." }), box);
}

/* ---------- événements ---------- */
// bouton Retour d'Android : ferme la fenêtre ouverte, puis remonte d'une page
window.appBack = () => {
  if (recordDialog.open) { recordDialog.close(); return true; }
  if (dialog.open) { closeDialog(); return true; }
  const [page, a, b] = location.hash.slice(1).split('/');
  if (page === 'exo') go('jour/' + b);
  else if (page === 'programme') go('programmes');
  else if (role && page && (page !== 'jour' || a)) go('jour');
  else return false;
  return true;
};
window.addEventListener('hashchange', () => { if (recordDialog.open) recordDialog.close(); if (dialog.open) closeDialog(); render(); });
window.addEventListener('online', () => sync());
document.addEventListener('visibilitychange', () => { if (!document.hidden) sync(); });
setInterval(() => { if (!document.hidden && role) api?.demo ? notifs.update() : sync(); }, 30000);
navigator.serviceWorker?.addEventListener('message', e => { if (e.data?.open) go(e.data.open); });
start();
