'use strict';
/* Accès aux données. Deux versions avec les mêmes fonctions :
   Cloud (Supabase, partagé entre l'entraîneur et le joueur) et Demo (exemple, dans ce navigateur). */

const TABLES = ['profiles', 'programs', 'exercises', 'entries', 'comments', 'goals', 'sessions', 'library', 'times'];
const MAX_FILE = 50 * 1024 * 1024;
const uuid = () => crypto.randomUUID ? crypto.randomUUID()
  : '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, c => (c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> c / 4).toString(16));

const store = {
  get(key) { try { return JSON.parse(localStorage.getItem(key)); } catch (e) { return null; } },
  set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch (e) { return false; } },
  drop(key) { try { localStorage.removeItem(key); } catch (e) { /* rien à faire */ } },
};

// réussis sur tentés : les paniers, et les autres catégories comptées ainsi (measure: 'count')
const isCount = ex => ex.type === 'panier' || ex.details.measure === 'count';
// dribble en aller-retour, compté à l'aller et au retour
// tir au panier : sans geste noté (exercices d'avant), tir ou lancer franc ; les finitions sont à part
const isShot = ex => ex.type === 'panier' && ['Tir', 'Lancer franc', undefined, null].includes(ex.details.move);
const isTrip = ex => ex.type === 'dribble' && (ex.details.mode || 'trajet') === 'trajet';
// Règle « exercice fait ». La même existe dans supabase.sql, qui a le dernier mot.
function isDone(ex, entry) {
  if (!entry) return false;
  const d = ex.details;
  const reached = isCount(ex) ? entry.attempts > 0 && (d.shots ? entry.attempts >= d.shots : entry.checked)
    : isTrip(ex) ? entry.reps_out >= (d.out || 0) && entry.reps_back >= (d.back || 0)
    : d.amount == null ? entry.checked : entry.amount >= d.amount;
  return Boolean(reached && (!ex.video_required || entry.video_at));
}

class ApiError extends Error {
  constructor(message, status = 0) { super(message); this.status = status; }
  // à retenter plus tard : pas de réseau, session à renouveler, serveur occupé
  get temporary() { return !this.status || [401, 408, 429].includes(this.status) || this.status >= 500; }
}

class Cloud {
  constructor({ url, key }) {
    this.base = url.replace(/\/+$/, '');
    this.key = key;
    this.session = store.get('bp-session');
    this.urls = new Map();
  }
  get signedIn() { return Boolean(this.session); }
  get userId() { return this.session.user; }

  async fetch(path, options = {}, token) {
    let res;
    try {
      res = await fetch(this.base + path, {
        ...options,
        headers: { apikey: this.key, ...(token && { Authorization: 'Bearer ' + token }), ...options.headers },
      });
    } catch (e) {
      throw new ApiError('Pas de connexion au serveur.');
    }
    const text = await res.text();
    let body = null;
    try { body = text ? JSON.parse(text) : null; } catch (e) { /* réponse non JSON */ }
    if (!res.ok) throw new ApiError(body?.message || body?.msg || body?.error_description || `Erreur ${res.status}`, res.status);
    return body;
  }
  json(method, body, headers = {}) {
    return { method, body: JSON.stringify(body), headers: { 'Content-Type': 'application/json', ...headers } };
  }
  keep(s) {
    this.session = { access: s.access_token, refresh: s.refresh_token, user: s.user.id, until: Date.now() + s.expires_in * 1000 };
    store.set('bp-session', this.session);
  }
  token() {
    if (!this.session) throw new ApiError('Connecte-toi.', 403);
    if (this.session.until - Date.now() > 60000) return this.session.access;
    this.renewing ||= this.renew().finally(() => { this.renewing = null; });
    return this.renewing;
  }
  async renew() {
    const saved = store.get('bp-session'); // un autre onglet a pu renouveler la session
    if (saved && saved.until - Date.now() > 60000) { this.session = saved; return saved.access; }
    try {
      this.keep(await this.fetch('/auth/v1/token?grant_type=refresh_token', this.json('POST', { refresh_token: this.session.refresh })));
    } catch (e) {
      if (!e.temporary) { this.forget(); this.onSignedOut?.(); }
      throw e;
    }
    return this.session.access;
  }
  async call(path, options) {
    try {
      return await this.fetch(path, options, await this.token());
    } catch (e) {
      if (e.status !== 401 || !this.session) throw e;
      this.session.until = 0; // session refusée : on la renouvelle une fois
      const saved = store.get('bp-session');
      if (saved) store.set('bp-session', { ...saved, until: 0 });
      return this.fetch(path, options, await this.token());
    }
  }

  async signIn(email, password) {
    this.keep(await this.fetch('/auth/v1/token?grant_type=password', this.json('POST', { email, password })));
  }
  forget() { this.session = null; store.drop('bp-session'); this.urls.clear(); }
  async signOut() {
    try { await this.call('/auth/v1/logout?scope=local', { method: 'POST' }); } catch (e) { /* on oublie la session quand même */ }
    this.forget();
  }
  changePassword(password) { return this.call('/auth/v1/user', this.json('PUT', { password })); }
  async signupsOpen() {
    try { return (await this.fetch('/auth/v1/settings')).disable_signup === false; } catch (e) { return false; }
  }
  claim(role, name) { return this.call('/rest/v1/profiles', this.json('POST', { role, name }, { Prefer: 'return=representation' })); }

  async rows(table, order, filter = '') {
    const out = [];
    for (;;) { // le serveur renvoie 1000 lignes au plus par demande
      const page = await this.call(`/rest/v1/${table}?select=*${filter}&order=${order}&limit=1000&offset=${out.length}`);
      out.push(...page);
      if (page.length < 1000) return out;
    }
  }
  // previous : données déjà connues, pour ne redemander que les résultats modifiés depuis
  async load(previous) {
    const last = previous?.entries.reduce((m, e) => e.updated_at > m ? e.updated_at : m, '');
    let outdated = false;
    // tables ajoutées plus tard : l'application reste utilisable tant que supabase.sql n'a pas été relancé
    const recent = (table, order) => this.rows(table, order).catch(e => { if (e.status !== 404) throw e; outdated = true; return []; });
    const [profiles, programs, exercises, changed, comments, goals, sessions, library, times] = await Promise.all([
      this.rows('profiles', 'role.asc'),
      this.rows('programs', 'created_at.asc,id.asc'),
      this.rows('exercises', 'position.asc,id.asc'),
      this.rows('entries', 'day.asc,exercise_id.asc', last ? '&updated_at=gte.' + encodeURIComponent(last) : ''),
      this.rows('comments', 'created_at.asc,id.asc'),
      this.rows('goals', 'created_at.asc,id.asc'),
      recent('sessions', 'day.asc,program_id.asc'),
      recent('library', 'created_at.asc,exercise_id.asc'),
      recent('times', 'program_id.asc,day.asc'),
    ]);
    this.outdated = outdated;
    const entries = new Map((last ? previous.entries : []).map(e => [e.exercise_id + e.day, e]));
    changed.forEach(e => entries.set(e.exercise_id + e.day, e));
    const known = new Set(exercises.map(e => e.id));
    return { profiles, programs, exercises, comments, goals, sessions, library, times, entries: [...entries.values()].filter(e => known.has(e.exercise_id)) };
  }
  async put(table, row) {
    const onConflict = table === 'entries' ? 'exercise_id,day' : 'id';
    const path = table === 'comments' ? '/rest/v1/comments' : `/rest/v1/${table}?on_conflict=${onConflict}`;
    const prefer = (table === 'comments' ? '' : 'resolution=merge-duplicates,') + 'return=representation';
    return (await this.call(path, this.json('POST', row, { Prefer: prefer })))[0];
  }
  async rename(name) {
    return this.call(`/rest/v1/profiles?user_id=eq.${this.userId}`, this.json('PATCH', { name }, { Prefer: 'return=representation' }));
  }
  async dropVideo(entry) { // côté entraîneur : le résultat du joueur reste compté
    await this.removeMedia([entry.video_path]);
    await this.call(`/rest/v1/entries?exercise_id=eq.${entry.exercise_id}&day=eq.${entry.day}`,
      this.json('PATCH', { video_path: null }, { Prefer: 'return=minimal' }));
  }
  rpc(name, args = {}) { return this.call('/rest/v1/rpc/' + name, this.json('POST', args)); }
  // planning du joueur
  place(program_id, day) {
    return this.call('/rest/v1/sessions?on_conflict=program_id,day', this.json('POST', { program_id, day }, { Prefer: 'resolution=ignore-duplicates,return=minimal' }));
  }
  unplace(program_id, day) { return this.call(`/rest/v1/sessions?program_id=eq.${program_id}&day=eq.${day}`, { method: 'DELETE' }); }
  // heure d'une séance ; usual : heure habituelle à partir de day. program_id vide : exercices ajoutés par le joueur.
  setTime(program_id, day, hour, minutes, usual = false) {
    return this.call('/rest/v1/times?on_conflict=program_id,day,usual', this.json('POST', { program_id, day, usual, hour, minutes }, { Prefer: 'resolution=merge-duplicates,return=minimal' }));
  }
  // retire les heures propres à chaque jour à partir de from : ces jours prennent l'heure habituelle
  clearTimes(program_id, from) {
    return this.call(`/rest/v1/times?program_id=${program_id ? 'eq.' + program_id : 'is.null'}&usual=eq.false&day=gte.${from}`, { method: 'DELETE' });
  }
  // lien secret de l'agenda, commun au joueur et à l'entraîneur
  async calendarLink(renew = false) {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Paris';
    return `${this.base}/functions/v1/calendar?link=${await this.rpc('calendar_link', { zone, renew })}`;
  }
  remove(table, id) { return this.call(`/rest/v1/${table}?id=eq.${id}`, { method: 'DELETE' }); }

  async upload(path, blob, onProgress) {
    const token = await this.token();
    return new Promise((resolve, reject) => {
      const x = new XMLHttpRequest(); // fetch ne donne pas la progression d'un envoi
      x.open('POST', `${this.base}/storage/v1/object/media/${path}`);
      x.setRequestHeader('apikey', this.key);
      x.setRequestHeader('Authorization', 'Bearer ' + token);
      x.setRequestHeader('Content-Type', blob.type.split(';')[0]);
      x.upload.onprogress = e => e.lengthComputable && onProgress?.(e.loaded / e.total);
      x.onload = () => x.status < 300 ? resolve()
        : reject(new ApiError(x.status === 413 ? 'Fichier trop lourd (50 Mo maximum).' : "Le serveur a refusé le fichier.", x.status));
      x.onerror = () => reject(new ApiError("L'envoi a été coupé. Vérifie ta connexion."));
      x.send(blob);
    });
  }
  async mediaUrl(path) {
    const known = this.urls.get(path);
    if (known && known.until > Date.now()) return known.url;
    const { signedURL } = await this.call('/storage/v1/object/sign/media/' + path, this.json('POST', { expiresIn: 21600 }));
    const url = this.base + '/storage/v1' + signedURL;
    this.urls.set(path, { url, until: Date.now() + 18000000 });
    return url;
  }
  async removeMedia(paths) { if (paths.length) await this.call('/storage/v1/object/media', this.json('DELETE', { prefixes: paths })); }
}

class Demo {
  constructor(role) {
    this.demo = true;
    this.role = role;
    this.signedIn = true;
    this.userId = role;
    this.urls = new Map();
    this.data = store.get('bp-demo') || sampleData();
    this.data.sessions ||= []; // exemples enregistrés par une ancienne version
    this.data.times ||= [];
    if (!this.data.library) { this.data.library = []; this.data.exercises.forEach(ex => this.keep(ex)); }
  }
  save() { if (!store.set('bp-demo', this.data)) throw new ApiError("Ce navigateur n'a plus de place.", 400); }
  async signOut() { store.drop('bp-demo-role'); }
  async load() { return structuredClone(this.data); }
  async put(table, row) {
    const list = this.data[table];
    const same = r => table === 'entries' ? r.exercise_id === row.exercise_id && r.day === row.day : r.id === row.id;
    let saved = list.find(same);
    if (!saved) list.push(saved = { ...EMPTY[table], created_at: new Date().toISOString(), ...(table === 'programs' && { owner: this.role }) });
    if (table === 'entries' && 'video_path' in row) saved.video_at = row.video_path ? new Date().toISOString() : null;
    const owner = saved.owner;
    Object.assign(saved, row);
    if (table === 'programs') saved.owner = owner; // comme program_owner dans supabase.sql
    if (table === 'entries') saved.done = isDone(this.data.exercises.find(e => e.id === row.exercise_id), saved);
    if (table === 'exercises') this.keep(saved);
    if (table === 'programs') this.data.library.forEach(l => { if (l.program_id === saved.id) l.program_name = saved.name; });
    this.save();
    return { ...saved };
  }
  // liste de tous les exercices donnés par l'entraîneur (keep_exercise dans supabase.sql)
  keep(ex) {
    if (!ex.program_id || this.data.programs.find(p => p.id === ex.program_id)?.owner === 'player') return;
    const { name, type, details, note, video_required, goal_text, goal_pct, demo_youtube = null, demo_start = 0 } = ex, list = this.data.library;
    let item = list.find(l => l.exercise_id === ex.id);
    if (!item) list.push(item = { exercise_id: ex.id, program_id: ex.program_id, program_name: this.data.programs.find(p => p.id === ex.program_id).name });
    item.exercise = { name, type, details, note, video_required, goal_text, goal_pct, demo_youtube, demo_start };
  }
  async rename(name) { this.data.profiles.find(p => p.role === this.role).name = name; this.save(); }
  async dropVideo(entry) {
    await this.removeMedia([entry.video_path]);
    Object.assign(this.data.entries.find(e => e.exercise_id === entry.exercise_id && e.day === entry.day), { video_path: null, video_size: 0 });
    this.save();
  }
  async unplace(program_id, day) {
    this.data.sessions = this.data.sessions.filter(s => s.program_id !== program_id || s.day !== day);
    this.save();
  }
  async place(program_id, day) { await this.unplace(program_id, day); this.data.sessions.push({ program_id, day }); this.save(); }
  async setTime(program_id, day, hour, minutes, usual = false) {
    const t = this.data.times.filter(x => x.program_id !== program_id || x.day !== day || x.usual !== usual);
    this.data.times = [...t, { program_id, day, usual, hour, minutes }];
    this.save();
  }
  async clearTimes(program_id, from) {
    this.data.times = this.data.times.filter(x => x.program_id !== program_id || x.usual || x.day < from);
    this.save();
  }
  async calendarLink() { throw new ApiError("Le lien d'agenda marche avec ton serveur Supabase, pas en démonstration.", 400); }
  async remove(table, id) {
    const d = this.data;
    d[table] = d[table].filter(r => r.id !== id);
    d.exercises = d.exercises.filter(e => !e.program_id || d.programs.some(p => p.id === e.program_id));
    d.sessions = d.sessions.filter(s => d.programs.some(p => p.id === s.program_id));
    d.times = d.times.filter(t => !t.program_id || d.programs.some(p => p.id === t.program_id));
    for (const t of ['entries', 'comments']) d[t] = d[t].filter(r => d.exercises.some(e => e.id === r.exercise_id));
    this.save();
  }
  // les vidéos de démonstration restent dans ce navigateur (IndexedDB)
  files(mode, action) {
    return new Promise((resolve, reject) => {
      const open = indexedDB.open('bp-demo', 1);
      open.onupgradeneeded = () => open.result.createObjectStore('files');
      open.onerror = () => reject(new ApiError('Ce navigateur bloque les fichiers.', 400));
      open.onsuccess = () => {
        const request = action(open.result.transaction('files', mode).objectStore('files'));
        request.onsuccess = () => { resolve(request.result); open.result.close(); };
        request.onerror = () => { reject(new ApiError("Le fichier n'a pas pu être enregistré.", 400)); open.result.close(); };
      };
    });
  }
  async upload(path, blob, onProgress) { await this.files('readwrite', s => s.put(blob, path)); onProgress?.(1); }
  async mediaUrl(path) {
    if (!this.urls.has(path)) {
      const blob = await this.files('readonly', s => s.get(path));
      if (!blob) throw new ApiError('Fichier introuvable.', 404);
      this.urls.set(path, URL.createObjectURL(blob));
    }
    return this.urls.get(path);
  }
  async removeMedia(paths) { for (const p of paths) await this.files('readwrite', s => s.delete(p)); }
}

const EMPTY = {
  profiles: {}, programs: { note: '', schedule: [], archived_on: null, owner: 'coach' }, exercises: {}, comments: { body: '', audio_path: null }, goals: { note: '', deadline: null, achieved_on: null },
  entries: { made: 0, attempts: 0, reps_out: 0, reps_back: 0, amount: 0, checked: false, video_path: null, video_size: 0, video_at: null, done: false },
};

function sampleData() {
  const day = n => { const d = new Date(); d.setDate(d.getDate() + n); return isoDay(d); };
  let seed = 7;
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const start = day(-62);
  const programs = [
    { id: 'p1', name: 'Adresse et maniement', note: 'Échauffe-toi 5 minutes avant de commencer.', schedule: [{ from: start, to: null, days: [0, 1, 2, 3, 4, 5, 6] }] },
    { id: 'p2', name: 'Physique', note: '', schedule: [{ from: start, to: null, days: [], per_week: 3 }] },
  ].map(p => ({ ...EMPTY.programs, ...p }));
  const base = { note: '', video_required: false, goal_text: '', goal_pct: null, goal_deadline: null, from_day: start, until_day: null };
  const exercises = [
    { id: 'e1', program_id: 'p1', name: 'Tirs à 3 points, aile droite', type: 'panier', details: { x: .83, y: .48, shots: 40 }, goal_pct: 45, goal_deadline: day(21), note: "Pieds face au panier avant de recevoir la balle." },
    { id: 'e2', program_id: 'p1', name: 'Lancers francs', type: 'panier', details: { x: .5, y: .414, shots: 20 }, goal_pct: 80 },
    { id: 'e3', program_id: 'p1', name: 'Tir en sortie de dribble', type: 'panier', details: { x: .28, y: .37, shots: 20 }, video_required: true, note: 'Filme-toi de profil.' },
    { id: 'e4', program_id: 'p1', name: 'Croisés rapides', type: 'dribble', details: { distance: 'Largeur du terrain', sequence: ['G', 'D', 'G'], out: 4, back: 4 }, goal_text: 'Garder la tête levée sur tout le trajet' },
    { id: 'e5', program_id: 'p2', name: 'Footing', type: 'autre', details: { label: 'Footing', amount: 20, unit: 'min' } },
    { id: 'e6', program_id: 'p1', name: 'Lay-up main gauche', type: 'panier', details: { x: .62, y: .2, shots: 20, move: 'Lay-up', hand: 'G' } },
    { id: 'e7', program_id: 'p2', name: 'Passes contre le mur', type: 'passe', details: { measure: 'count', shots: 30, move: 'Poitrine à deux mains', hand: null } },
  ].map((e, i) => ({ ...base, ...e, position: i }));
  const entries = [];
  for (let n = -62; n < 0; n++) {
    const d = day(n), week = (n + 62) / 62;
    if (random() < .22 - .12 * week) continue; // séance manquée
    for (const ex of exercises) {
      if (ex.program_id === 'p2' && ![1, 3, 5].includes(asDate(d).getDay())) continue;
      const e = { ...EMPTY.entries, exercise_id: ex.id, day: d };
      if (isCount(ex)) {
        const level = { e1: .28, e2: .62, e3: .38, e6: .55, e7: .8 }[ex.id] + .14 * week;
        e.attempts = random() < .1 ? Math.round(ex.details.shots * .6) : ex.details.shots;
        for (let i = 0; i < e.attempts; i++) if (random() < level) e.made++;
        if (ex.video_required) e.video_at = d + 'T18:00:00Z'; // vidéo d'exemple déjà effacée
      } else if (isTrip(ex)) { e.reps_out = 4; e.reps_back = random() < .15 ? 2 : 4; }
      else e.amount = random() < .15 ? 12 : 20 + Math.round(random() * 6);
      e.done = isDone(ex, e);
      entries.push(e);
    }
  }
  const last = entries.filter(e => e.exercise_id === 'e1').pop();
  return {
    profiles: [{ role: 'coach', user_id: 'coach', name: 'Coach' }, { role: 'player', user_id: 'player', name: 'Joueur' }],
    programs, exercises, entries,
    times: [{ program_id: 'p1', day: start, usual: true, hour: '17:30', minutes: 75 }, { program_id: 'p2', day: start, usual: true, hour: '07:30', minutes: 45 }],
    sessions: Array.from({ length: 62 }, (_, n) => day(n - 62)).filter(d => [1, 3, 5].includes(asDate(d).getDay())).map(d => ({ program_id: 'p2', day: d })),
    comments: [{ ...EMPTY.comments, id: 'c1', exercise_id: 'e1', day: last.day, body: 'Bonne séance. Termine ton geste, le poignet doit rester cassé après le lâcher.', created_at: last.day + 'T20:00:00Z' }],
    goals: [{ ...EMPTY.goals, id: 'g1', title: 'Passer à 45 % à 3 points', note: 'Le volume avant la vitesse.', deadline: day(21) }],
  };
}
