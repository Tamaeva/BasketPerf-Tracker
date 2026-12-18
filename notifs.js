'use strict';
/* Notifications. Joueur : programme terminé, rappel d'entraînement, commentaire de l'entraîneur.
   Entraîneur : entraînement de la veille manqué ou incomplet, exercice ajouté ou programme créé par le joueur.
   Application Android : Android s'en charge, même application fermée (voir android/src).
   Site : seulement quand la page est ouverte. Les réglages restent sur l'appareil. */

const androidApp = window.BasketPerfApp?.notify ? window.BasketPerfApp : null;

const COACH_INVITE = "Un message le matin si l'entraînement de la veille n'a pas été fait en entier, et quand le joueur s'ajoute un exercice ou un programme.";

const notifs = {
  supported: Boolean(androidApp) || ('Notification' in window && 'serviceWorker' in navigator),
  get prefs() { return { on: false, later: false, today: true, hour: '08:00', comments: true, missed: true, extras: true, muted: [], ...store.get('bp-notify') }; },
  set(changes) { store.set('bp-notify', { ...this.prefs, ...changes }); this.update(); },
  get allowed() { return this.supported && (androidApp ? androidApp.allowed() : Notification.permission === 'granted'); },
  get active() { return Boolean(role) && this.prefs.on && this.allowed; },

  // à appeler depuis un bouton : le téléphone demande son accord
  async enable() {
    let ok;
    if (androidApp) ok = androidApp.allowed() || await new Promise(resolve => { window.onNotifyAnswer = resolve; androidApp.ask(); });
    else {
      ok = await Notification.requestPermission() === 'granted';
      if (ok) await navigator.serviceWorker.register('sw.js');
    }
    if (ok) this.set({ on: true });
    else if (androidApp) androidApp.openSettings();
    toast(ok ? 'Notifications activées.' : androidApp ? "Autorise les notifications de BasketPerf, puis reviens dans l'application." : 'Ton navigateur bloque les notifications de ce site. Autorise-les dans ses réglages.');
    render();
  },
  show(tag, title, text, hash) {
    if (androidApp) return androidApp.notify(tag, title, text, hash);
    navigator.serviceWorker.getRegistration().then(r => r?.showNotification(title, { tag, body: text, icon: 'icon.svg', data: hash })).catch(console.warn);
  },

  /* ---- programme terminé : une fois par jour et par programme ---- */
  isFinished(programId, day) {
    const items = dayList(data, day).filter(i => i.ex.program_id === programId);
    return items.length > 0 && items.every(i => i.entry?.done);
  },
  finished(programId, day, before) {
    if (!programId || before || day !== today() || !this.isFinished(programId, day)) return;
    const log = store.get('bp-finished'), ids = log?.day === day ? log.ids : [];
    if (ids.includes(programId) || this.prefs.muted.includes(programId)) return;
    store.set('bp-finished', { day, ids: [...ids, programId] });
    const { name } = data.programs.find(p => p.id === programId);
    if (this.active) this.show('fini-' + programId, 'Programme terminé', `${name} : tous les exercices du jour sont faits.`, 'jour');
    else toast(`Programme terminé : ${name}.`);
  },

  // ce qui est arrivé depuis le dernier passage ; kind : 'comment' ou 'extra'
  fresh(kind, rows) {
    const key = (api.demo ? 'bp-demo-last-' : 'bp-last-') + kind, at = r => Math.floor(Date.parse(r.created_at));
    const newest = rows.reduce((m, r) => Math.max(m, at(r)), 0), known = store.get(key);
    // Android a pu prévenir pendant que l'application était fermée
    const last = Math.max(known || 0, androidApp && !api.demo ? Number(androidApp.last(kind)) : 0);
    if (newest > last || known === null) store.set(key, Math.max(newest, last));
    if (androidApp && !api.demo) androidApp.setLast(kind, String(Math.max(newest, last)));
    return known === null ? [] : rows.filter(r => at(r) > last);
  },

  /* ---- commentaires ---- */
  comments() {
    const fresh = this.fresh('comment', data.comments);
    if (!fresh.length || !this.active || !this.prefs.comments) return;
    const c = fresh[fresh.length - 1], ex = data.exercises.find(e => e.id === c.exercise_id), coach = data.profiles.find(p => p.role === 'coach')?.name || 'Ton entraîneur';
    if (fresh.length === 1 && ex) this.show('commentaire', `${coach} a commenté : ${ex.name}`, c.body || 'Message audio', `exo/${c.exercise_id}/${c.day}`);
    else this.show('commentaire', `${fresh.length} nouveaux commentaires`, `${coach} a commenté tes exercices.`, 'jour');
  },

  /* ---- entraîneur : le joueur s'est ajouté un exercice ou créé un programme ---- */
  extras() {
    const fresh = this.fresh('extra', [...data.exercises.filter(isExtra), ...data.programs.filter(p => p.owner === 'player')]);
    if (!fresh.length || !this.active || !this.prefs.extras) return;
    const name = playerName(), x = fresh[0], program = !('type' in x);
    if (fresh.length === 1 && program) this.show('ajout', `${name} s'est créé un programme`, `${x.name} : ${planText(x).toLowerCase()}.`, 'programme/' + x.id);
    else if (fresh.length === 1) this.show('ajout', `${name} s'est ajouté un exercice`, `${x.name}, ${dayName(x.from_day).toLowerCase()}.`, `exo/${x.id}/${x.from_day}`);
    else this.show('ajout', `${name} s'est ajouté ${plural(fresh.length, 'élément')}`, fresh.map(e => e.name).join(', ') + '.', 'jour');
  },

  /* ---- entraîneur : journée d'hier, une seule fois, à partir de l'heure choisie ---- */
  missed() {
    const day = addDays(today(), -1), key = api.demo ? 'bp-demo-last-report' : 'bp-last-report';
    if (!this.active || !this.prefs.missed || Date.now() < new Date(`${today()}T${this.prefs.hour}`).getTime()) return;
    if (store.get(key) === day || (androidApp && !api.demo && androidApp.last('report') === day)) return;
    store.set(key, day);
    if (androidApp && !api.demo) androidApp.setLast('report', day);
    const { planned, done, unplaced } = dayReport(data, day), player = data.profiles.find(p => p.role === 'player')?.name || 'Ton joueur';
    if (done >= planned && !unplaced) return;
    const parts = [done < planned && `${done} sur ${plural(planned, 'exercice')} prévu${planned >= 2 ? 's' : ''} hier.`,
      unplaced > 0 && `${plural(unplaced, 'séance')} de la semaine jamais placée${unplaced >= 2 ? 's' : ''}.`].filter(Boolean);
    this.show('manque', done && done < planned ? `${player} : entraînement incomplet` : `${player} : entraînement manqué`, parts.join(' '), 'jour/' + day);
  },

  /* ---- rappels des jours d'entraînement ---- */
  reminders() {
    const { hour } = this.prefs, out = [];
    for (let n = 0; n < 60; n++) {
      const day = addDays(today(), n), todo = dayList(data, day).filter(i => !i.entry?.done);
      if (!todo.length) continue;
      const names = data.programs.filter(p => todo.some(i => i.ex.program_id === p.id)).map(p => p.name).concat(todo.some(i => isExtra(i.ex)) ? 'Tes ajouts' : []).join(', ');
      out.push({ day, at: new Date(`${day}T${hour}`).getTime(), text: `${names} : ${plural(todo.length, 'exercice')} à faire.` });
    }
    return out;
  },

  /* appelé après chaque changement de données ou de réglage */
  update() {
    if (!role || !data) return;
    try { this.apply(); } catch (e) { console.error(e); } // une notification ratée ne doit rien bloquer d'autre
  },
  apply() {
    const { prefs, active } = this, now = Date.now();
    if (role === 'player') this.comments(); else { this.extras(); this.missed(); }
    const list = active && role === 'player' && prefs.today ? this.reminders() : [];
    if (androidApp) {
      const plan = JSON.stringify(list.filter(r => r.at > now));
      if (plan !== this.sent) androidApp.plan(this.sent = plan);
      this.watch(active && (role === 'player' ? prefs.comments : prefs.missed || prefs.extras) && !api.demo).catch(console.warn);
    } else {
      const due = list.find(r => r.day === today() && r.at <= now);
      if (due && store.get('bp-reminded') !== due.day) { store.set('bp-reminded', due.day); this.show('rappel', "Entraînement aujourd'hui", due.text, 'jour'); }
    }
  },

  // Android interroge le serveur avec un jeton qui donne seulement une date ou le bilan chiffré d'une journée
  async watch(on) {
    const cloud = api, saved = store.get('bp-watch');
    if (!androidApp || this.watching) return;
    if (!on) {
      androidApp.unwatch();
      if (!saved || cloud.demo) return;
      store.drop('bp-watch');
      return cloud.rpc('stop_watch', { watcher: saved });
    }
    this.watching = true;
    try {
      const token = saved || await cloud.rpc('start_watch');
      if (api !== cloud || !this.active) return;
      store.set('bp-watch', token);
      const { extras, missed, hour } = this.prefs, coach = role === 'coach';
      if (!androidApp.watch(cloud.base, cloud.key, token, !coach, coach && extras, coach && missed ? hour : '')) store.drop('bp-watch'); // jeton expiré : un nouveau au prochain passage
    } finally { this.watching = false; }
  },
  // déconnexion : plus aucune notification sur cet appareil
  async stop() {
    if (androidApp) { androidApp.plan(this.sent = '[]'); ['comment', 'extra', 'report'].forEach(k => androidApp.setLast(k, '')); }
    ['bp-last-comment', 'bp-last-extra', 'bp-last-report', 'bp-finished', 'bp-reminded'].forEach(store.drop);
    await this.watch(false).catch(console.warn);
  },

  /* ---- réglages ---- */
  invite() { // proposé une fois, en haut de la journée
    if (!this.supported || this.prefs.on || this.prefs.later) return null;
    return el('section', { className: 'panel stack' }, el('h2', { textContent: 'Être prévenu ?' }),
      el('p', { className: 'muted', textContent: role === 'coach' ? COACH_INVITE : "Un rappel les jours d'entraînement, et un message quand ton entraîneur commente." }),
      el('div', { className: 'row' }, button('Activer les notifications', () => this.enable(), 'primary'), button('Plus tard', () => { this.set({ later: true }); render(); })));
  },
  panel() {
    const { prefs } = this, box = el('section', { className: 'panel stack' }, el('h2', { textContent: 'Notifications' }));
    if (!this.supported) box.append(el('p', { className: 'muted', textContent: "Ce navigateur ne permet pas les notifications. L'application Android les permet." }));
    else if (!this.active) box.append(
      el('p', { className: 'muted', textContent: prefs.on ? 'Les notifications sont bloquées dans les réglages de cet appareil.' : role === 'coach' ? COACH_INVITE : "Rappel les jours d'entraînement, programme terminé et commentaires de ton entraîneur." }),
      el('div', { className: 'row' }, button('Activer les notifications', () => this.enable(), 'primary')));
    else {
      const coach = role === 'coach', key = coach ? 'missed' : 'today'; // le réglage lié à l'heure
      const hour = field(coach ? 'Heure du message' : 'Heure du rappel', el('input', { type: 'time', value: prefs.hour, required: true, onchange: e => { if (e.target.value) this.set({ hour: e.target.value }); } }));
      hour.hidden = !prefs[key];
      box.append(...[
        el('label', { className: 'check' }, el('input', { type: 'checkbox', checked: prefs[key], onchange: e => { hour.hidden = !e.target.checked; this.set({ [key]: e.target.checked }); } }), coach ? 'Entraînement manqué ou incomplet' : "Rappel les jours d'entraînement"), hour,
        !coach && el('label', { className: 'check' }, el('input', { type: 'checkbox', checked: prefs.comments, onchange: e => this.set({ comments: e.target.checked }) }), 'Commentaires de ton entraîneur'),
        coach && el('label', { className: 'check' }, el('input', { type: 'checkbox', checked: prefs.extras, onchange: e => this.set({ extras: e.target.checked }) }), "Exercice ou programme ajouté par le joueur"),
        el('p', { className: 'muted', textContent: (coach ? "Un entraînement manqué est signalé le lendemain, quand la journée est finie. " : 'Le message « programme terminé » se règle dans chaque programme. ') + (androidApp ? `Application fermée, ${coach ? 'un message' : 'un commentaire'} peut mettre 15 minutes ou plus à s'afficher.`
          : "Sur le site, tu n'es prévenu que si la page est ouverte. L'application Android te prévient aussi quand elle est fermée.") }),
        el('div', { className: 'row' }, button('Tout désactiver', () => { this.set({ on: false, later: true }); render(); }))].filter(Boolean));
    }
    return box;
  },
  programToggle(p) {
    return el('section', { className: 'panel' }, el('label', { className: 'check' }, el('input', { type: 'checkbox', checked: !this.prefs.muted.includes(p.id),
      onchange: e => { const rest = this.prefs.muted.filter(id => id !== p.id); this.set({ muted: e.target.checked ? rest : [...rest, p.id] }); } }), "Me prévenir quand j'ai fini ce programme dans la journée"));
  },
};
