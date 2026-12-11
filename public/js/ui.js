'use strict';

/*
 * Interface utilisateur : barre de ressources, barre de construction,
 * panneau de guerre, journal des événements, toasts, écrans titre/mort.
 */
(function () {

  const el = (id) => document.getElementById(id);

  const UI = {
    defs: null,
    soldierCost: null,
    selectedBuilding: null,
    onBuildSelected: null,     // callback(type | null)
    onAttack: null,            // callback(targetId, units)
    onRecruit: null,
    warTarget: null,
    mySoldiers: 0
  };

  // ---------------------------------------------------------- icônes ressources

  function paintIcons() {
    document.querySelectorAll('canvas.res-icon').forEach((cv) => {
      const kind = cv.getAttribute('data-icon');
      const spr = window.RLSPR.sprites.icons[kind];
      if (spr) cv.getContext('2d').drawImage(spr, 0, 0);
    });
  }

  // ---------------------------------------------------------- état général

  function showHud(show) {
    el('hud').hidden = !show;
  }

  function showTitle(show) {
    el('title-screen').hidden = !show;
    if (show) showMenuPage('main');
  }

  // Pages du menu principal : accueil, jouer, multijoueur, aide.
  // Chaque sous-page possède un bouton « Retour » vers l'accueil.
  const MENU_PAGES = ['menu-main', 'menu-play', 'menu-multi', 'menu-help'];

  function showMenuPage(name) {
    const id = 'menu-' + name;
    for (const p of MENU_PAGES) el(p).hidden = (p !== id);
  }

  function showDeath(show) {
    el('death-screen').hidden = !show;
  }

  function titleError(msg) {
    for (const id of ['title-error', 'multi-error']) {
      const e = el(id);
      if (!e) continue;
      if (msg) {
        e.textContent = msg;
        e.hidden = false;
      } else {
        e.hidden = true;
      }
    }
  }

  // ---------------------------------------------------------- topbar

  function fmtRate(r) {
    if (r === null || r === undefined) return '';
    return (r >= 0 ? '+' : '') + r.toFixed(1) + '/s';
  }

  function updateTopbar(you) {
    if (!you) return;
    el('kb-name').textContent = you.name + (window.RLnet && window.RLnet.mode === 'solo' ? ' · solo' : '');
    el('kb-color').style.background = you.color;
    setRes('food', you.res.food, fmtRate(you.rates ? you.rates.food : null));
    setRes('wood', you.res.wood, fmtRate(you.rates ? you.rates.wood : null));
    setRes('stone', you.res.stone, fmtRate(you.rates ? you.rates.stone : null));
    setRes('gold', you.res.gold, fmtRate(you.rates ? you.rates.gold : null));
    el('res-pop').querySelector('b').textContent = you.pop + '/' + you.popCap;
    el('res-soldiers').querySelector('b').textContent = you.soldiers + '/' + you.soldierCap;
    el('score-val').textContent = you.score;
    UI.mySoldiers = you.soldiers;

    // boutons de construction : grises si trop cher
    document.querySelectorAll('.build-btn').forEach((b) => {
      const type = b.getAttribute('data-type');
      const def = UI.defs[type];
      let ok = true;
      for (const [res, cost] of Object.entries(def.cost)) {
        if (you.res[res] < cost) ok = false;
      }
      b.classList.toggle('unaffordable', !ok);
    });
    // slider de guerre
    if (UI.warTarget) {
      const slider = el('war-units');
      slider.max = Math.max(1, you.soldiers);
      if (Number(slider.value) > you.soldiers) slider.value = you.soldiers;
      el('war-units-label').textContent = slider.value;
      el('btn-attack').disabled = you.soldiers < 1 || !!you.army;
      el('btn-attack').textContent = you.army ? 'Armée en campagne...' : 'Attaquer !';
    }
    el('btn-recruit').disabled = you.soldierCap === 0 || you.soldiers >= you.soldierCap;
    el('btn-recruit').textContent = you.soldierCap === 0
      ? 'Construisez une caserne'
      : 'Recruter un soldat (' + UI.soldierCost.food + ' nour., ' + UI.soldierCost.gold + ' or)';
  }

  function setRes(name, value, rate) {
    const span = el('res-' + name);
    span.querySelector('b').textContent = Math.floor(value);
    const i = span.querySelector('i');
    if (i) i.textContent = rate || '';
  }

  // ---------------------------------------------------------- construction

  function buildToolbar(defs) {
    UI.defs = defs;
    const wrap = el('build-buttons');
    wrap.innerHTML = '';
    const order = ['farm', 'lumber', 'quarry', 'house', 'barracks'];
    const costStr = (cost) => Object.entries(cost).map(([r, v]) => v + resShort(r)).join(' ');
    for (const type of order) {
      const def = defs[type];
      const b = document.createElement('button');
      b.className = 'build-btn';
      b.setAttribute('data-type', type);
      const spr = window.RLSPR.sprites.buildings[type];
      const cv = document.createElement('canvas');
      cv.width = spr.width;
      cv.height = spr.height;
      cv.style.width = (spr.width * 2) + 'px';
      cv.style.height = (spr.height * 2) + 'px';
      cv.getContext('2d').drawImage(spr, 0, 0);
      b.appendChild(cv);
      const name = document.createElement('span');
      name.className = 'bname';
      name.textContent = def.name;
      b.appendChild(name);
      const cost = document.createElement('span');
      cost.className = 'bcost';
      cost.textContent = costStr(def.cost);
      b.appendChild(cost);
      const desc = document.createElement('span');
      desc.className = 'bdesc';
      desc.textContent = def.desc;
      b.appendChild(desc);
      b.addEventListener('click', () => selectBuild(type));
      wrap.appendChild(b);
    }
  }

  function resShort(res) {
    return { food: 'nour.', wood: 'bois', stone: 'pierre', gold: 'or' }[res] || res;
  }

  function selectBuild(type) {
    if (UI.selectedBuilding === type) type = null;
    UI.selectedBuilding = type;
    document.querySelectorAll('.build-btn').forEach((b) => {
      b.classList.toggle('selected', b.getAttribute('data-type') === type);
    });
    el('build-hint').hidden = !type;
    if (UI.onBuildSelected) UI.onBuildSelected(type);
  }

  // Annule le mode construction ; renvoie true si un mode était actif
  // (Échap : on annule d'abord la construction, sinon on ouvre le menu).
  function cancelBuild() {
    const wasActive = !!UI.selectedBuilding;
    UI.selectedBuilding = null;
    document.querySelectorAll('.build-btn').forEach((b) => b.classList.remove('selected'));
    el('build-hint').hidden = true;
    if (UI.onBuildSelected) UI.onBuildSelected(null);
    return wasActive;
  }

  // ---------------------------------------------------------- guerre

  function updateWarPanel(kingdoms, myId) {
    const wrap = el('war-targets');
    const me = kingdoms.find((k) => k.id === myId);
    const others = kingdoms.filter((k) => k.id !== myId && k.alive);
    // conserve la sélection si toujours valide
    if (UI.warTarget && (!me || me.army)) UI.warTarget = null;
    if (UI.warTarget && !others.some((k) => k.id === UI.warTarget)) UI.warTarget = null;

    wrap.innerHTML = '';
    // classement : tous les royaumes, triés par score décroissant
    const sorted = kingdoms.slice().sort((a, b) => b.score - a.score);
    for (const k of sorted) {
      const isMe = k.id === myId;
      const clickable = !isMe && k.alive;
      const row = document.createElement('div');
      row.className = 'war-target'
        + (isMe ? ' me' : '')
        + (k.id === UI.warTarget ? ' selected' : '')
        + (k.alive ? '' : ' dead');
      const dot = document.createElement('span');
      dot.className = 'dot';
      dot.style.background = k.color;
      row.appendChild(dot);
      const name = document.createElement('span');
      name.textContent = k.name + (isMe ? ' (vous)' : '');
      row.appendChild(name);
      const info = document.createElement('small');
      info.textContent = k.alive ? (k.score + ' pts') : 'déchu';
      row.appendChild(info);
      if (k.crowns > 0) {
        const crowns = document.createElement('small');
        crowns.className = 'crown-count';
        crowns.textContent = 'x' + k.crowns;
        row.appendChild(crowns);
      }
      if (clickable) {
        row.addEventListener('click', () => {
          UI.warTarget = k.id;
          updateWarControls(k);
          updateWarPanel(kingdoms, myId);
        });
      }
      wrap.appendChild(row);
    }

    const controls = el('war-controls');
    if (UI.warTarget && me && !me.army) {
      controls.hidden = false;
      const target = others.find((k) => k.id === UI.warTarget);
      updateWarControls(target);
    } else {
      controls.hidden = true;
    }
  }

  function updateWarControls(target) {
    if (!target) return;
    el('war-target-name').textContent = 'Cible : ' + target.name;
    const slider = el('war-units');
    slider.max = Math.max(1, UI.mySoldiers);
    if (Number(slider.value) > UI.mySoldiers) slider.value = Math.max(1, UI.mySoldiers);
    el('war-units-label').textContent = slider.value;
  }

  function bindWarButtons() {
    el('war-units').addEventListener('input', (e) => {
      el('war-units-label').textContent = e.target.value;
    });
    el('btn-attack').addEventListener('click', () => {
      if (UI.warTarget && UI.onAttack) {
        UI.onAttack(UI.warTarget, Number(el('war-units').value));
        UI.warTarget = null;
      }
    });
    el('btn-recruit').addEventListener('click', () => {
      if (UI.onRecruit) UI.onRecruit();
    });
  }

  // ---------------------------------------------------------- horloge de l'ère

  const SEASON_COLORS = {
    'Printemps': '#3c9a4a',
    'Été': '#c2842a',
    'Automne': '#b85c20',
    'Hiver': '#3a6ea5',
  };

  function updateClock(timeLeft, season) {
    const clock = el('clock');
    if (timeLeft === null || timeLeft === undefined) {
      clock.hidden = true;
      return;
    }
    clock.hidden = false;
    const s = Math.max(0, Math.round(timeLeft));
    el('clock-time').textContent = pad(Math.floor(s / 60)) + ':' + pad(s % 60);
    const sn = el('clock-season');
    sn.textContent = season || '';
    sn.style.color = SEASON_COLORS[season] || '#6b4a2a';
    clock.classList.toggle('urgent', s <= 120);
  }

  // ---------------------------------------------------------- menu pause

  function showPause(show) {
    el('pause-screen').hidden = !show;
    if (!show) showQuitConfirm(false);
  }

  function showQuitConfirm(show) {
    el('quit-confirm').hidden = !show;
    if (show) {
      const box = el('pause-help-box');
      if (box) box.hidden = true;
    }
  }

  function setPauseNote(txt) {
    el('pause-note').textContent = txt;
  }

  // ---------------------------------------------------------- écran de fin

  /* Affiche le bilan de fin de partie. `info` est fourni par le moteur :
   * { reason: 'domination' | 'time' | 'defeat', winnerId, winnerName,
   *   standings: [{ id, name, color, score, alive }] } */
  function showEnd(info, selfId) {
    const screen = el('end-screen');
    if (!info) {
      screen.hidden = true;
      return;
    }
    const iWon = info.reason !== 'defeat' && info.winnerId != null && info.winnerId === selfId;
    const title = el('end-title');
    title.textContent = iWon ? 'VICTOIRE !' : 'DÉFAITE';
    title.className = iWon ? 'victory' : 'defeat';

    let sub;
    if (iWon) {
      sub = info.reason === 'domination'
        ? 'Vous régnez sans partage sur l\'île !'
        : 'Fin de l\'ère : vous terminez avec le score le plus élevé !';
    } else if (info.reason === 'defeat') {
      sub = 'Votre château est tombé... ' + info.winnerName + ' l\'emporte sur l\'île.';
    } else if (info.reason === 'time') {
      sub = 'Fin de l\'ère : ' + info.winnerName + ' termine en tête du classement.';
    } else {
      sub = info.winnerName + ' a conquis toute l\'île.';
    }
    el('end-sub').textContent = sub;

    const ol = el('end-standings');
    ol.innerHTML = '';
    const standings = info.standings || [];
    standings.forEach((s, i) => {
      const li = document.createElement('li');
      li.className = 'stand-row r' + (i + 1) + (s.id === selfId ? ' me' : '') + (s.alive ? '' : ' dead');
      const rank = document.createElement('span');
      rank.className = 'rank';
      rank.textContent = (i + 1) + '.';
      li.appendChild(rank);
      const dot = document.createElement('span');
      dot.className = 'dot';
      dot.style.background = s.color;
      li.appendChild(dot);
      const name = document.createElement('span');
      name.textContent = s.name;
      li.appendChild(name);
      const pts = document.createElement('span');
      pts.className = 'pts';
      pts.textContent = s.score + ' pts' + (s.alive ? '' : ' (déchu)');
      li.appendChild(pts);
      ol.appendChild(li);
    });

    // « Rejouer » ne concerne que le mode solo (partie locale)
    const solo = !!(window.RLnet && window.RLnet.mode === 'solo');
    el('btn-end-replay').hidden = !solo;
    screen.hidden = false;
  }

  // ---------------------------------------------------------- journal + toasts

  let lastEventTime = 0;

  function renderEvents(events) {
    const list = el('event-list');
    list.innerHTML = '';
    for (const ev of events.slice(0, 9)) {
      const li = document.createElement('li');
      if (ev.major) li.className = 'major';
      const d = new Date(ev.t);
      li.textContent = pad(d.getHours()) + ':' + pad(d.getMinutes()) + ' ' + ev.msg;
      list.appendChild(li);
    }
    // toasts pour les événements majeurs nouveaux
    for (const ev of events) {
      if (ev.t <= lastEventTime) continue;
      if (ev.major) toast(ev.msg, true);
    }
    if (events.length) lastEventTime = events[0].t;
  }

  function pad(n) { return n < 10 ? '0' + n : '' + n; }

  function toast(msg, major) {
    const wrap = el('toast-wrap');
    const t = document.createElement('div');
    t.className = 'toast' + (major ? ' major' : '');
    t.textContent = msg;
    wrap.appendChild(t);
    setTimeout(() => {
      t.style.transition = 'opacity .4s';
      t.style.opacity = '0';
      setTimeout(() => t.remove(), 420);
    }, major ? 4200 : 2600);
    while (wrap.children.length > 3) wrap.firstChild.remove();
  }

  function showNetError() {
    toast('Connexion perdue, reconnexion...', false);
  }

  // ---------------------------------------------------------- logo

  function drawLogo() {
    const cv = el('logo-canvas');
    const x = cv.getContext('2d');
    x.imageSmoothingEnabled = false;
    x.clearRect(0, 0, cv.width, cv.height);
    x.drawImage(window.RLSPR.sprites.crownLogo, 0, 0);
  }

  // ---------------------------------------------------------- bindings

  UI.paintIcons = paintIcons;
  UI.showHud = showHud;
  UI.showTitle = showTitle;
  UI.showMenuPage = showMenuPage;
  UI.showDeath = showDeath;
  UI.titleError = titleError;
  UI.updateTopbar = updateTopbar;
  UI.updateClock = updateClock;
  UI.buildToolbar = buildToolbar;
  UI.selectBuild = selectBuild;
  UI.cancelBuild = cancelBuild;
  UI.updateWarPanel = updateWarPanel;
  UI.bindWarButtons = bindWarButtons;
  UI.renderEvents = renderEvents;
  UI.toast = toast;
  UI.showNetError = showNetError;
  UI.drawLogo = drawLogo;
  UI.showPause = showPause;
  UI.showQuitConfirm = showQuitConfirm;
  UI.setPauseNote = setPauseNote;
  UI.showEnd = showEnd;

  window.RLUI = UI;
})();
