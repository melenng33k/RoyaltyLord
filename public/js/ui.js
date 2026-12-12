'use strict';

/*
 * Interface utilisateur : barre de ressources, barre de construction,
 * panneau royaumes (classement compact), barre d'attaque, toasts,
 * écrans titre/mort/pause/fin.
 *
 * Guerre « vraiment simple » : clic sur un château ennemi -> barre
 * d'attaque (curseur + nombre de soldats) -> envoi. Zéro texte superflu :
 * tout passe par des icônes (assets Twemoji, licence CC-BY 4.0).
 *
 * Progression addictif : mission courante (bannière icônes + barre +
 * récompense), combo de construction (feu + multiplicateur), niveau
 * d'XP (étoile + barre) — tout en icônes, sans phrases à lire.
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
    onFocusKingdom: null,      // callback(kingdom) : centre la caméra
    attackTargetId: null,
    mySoldiers: 0,
    recruitBuilt: false
  };

  // ---------------------------------------------------------- icônes (assets embarqués)

  function iconSrc(kind) {
    const spr = window.RLSPR && window.RLSPR.sprites.icons[kind];
    return spr ? spr.src : '';
  }

  function paintIcons() {
    document.querySelectorAll('img[data-icon]').forEach((img) => {
      const src = iconSrc(img.getAttribute('data-icon'));
      if (src) img.src = src;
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
    // soldats : masqués tant qu'il n'y a pas de caserne — moins de bruit
    el('res-soldiers').hidden = !you.soldierCap;
    if (you.soldierCap) {
      el('res-soldiers').querySelector('b').textContent = you.soldiers + '/' + you.soldierCap;
    }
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

    buildRecruitButton();
    const btnRecruit = el('btn-recruit');
    btnRecruit.disabled = you.soldierCap === 0 || you.soldiers >= you.soldierCap;
    let affordable = true;
    for (const [res, cost] of Object.entries(UI.soldierCost || {})) {
      if (you.res[res] < cost) affordable = false;
    }
    btnRecruit.classList.toggle('unaffordable', !affordable && you.soldierCap > 0);

    // barre d'attaque : suit les soldats disponibles, se ferme si armée en campagne
    if (UI.attackTargetId) {
      if (you.army || you.soldiers < 1) {
        closeAttackBar();
      } else {
        syncAttackSlider();
      }
    }
  }

  function setRes(name, value, rate) {
    const span = el('res-' + name);
    span.querySelector('b').textContent = Math.floor(value);
    const i = span.querySelector('i');
    if (i) {
      // taux masqué quand nul, rouge quand négatif
      const n = parseFloat(rate);
      i.textContent = (rate && !isNaN(n) && Math.abs(n) >= 0.05) ? rate : '';
      i.classList.toggle('neg', !isNaN(n) && n < -0.049);
    }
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
      if (spr && spr.src) {
        const img = document.createElement('img');
        img.className = 'bimg';
        img.src = spr.src;
        img.alt = '';
        b.appendChild(img);
      }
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

  // ---------------------------------------------------------- barre d'attaque
  // Ouverte par le renderer au clic sur un château ennemi. Minimal :
  // couleur de la cible, nom, curseur de soldats, bouton ⚔ pour envoyer.

  function openAttackBar(k, freshSoldiers) {
    if (!k || !k.alive) return;
    if (typeof freshSoldiers === 'number') UI.mySoldiers = freshSoldiers;
    UI.attackTargetId = k.id;
    UI.attackK = k;
    el('attack-name').textContent = k.name;
    el('attack-dot').style.background = k.color;
    syncAttackSlider();
    el('attack-bar').hidden = false;
  }

  function syncAttackSlider() {
    const slider = el('attack-units');
    const n = Math.max(1, UI.mySoldiers);
    const prevMax = Number(slider.max) || 0;
    slider.max = n;
    // par défaut on part avec TOUTE l'armée ; la dernière valeur ne
    // survit qu'à une réouverture pour la même taille d'armée
    let v = Number(slider.value) || 0;
    if (!v || prevMax !== n) v = n;
    v = Math.min(n, Math.max(1, v));
    slider.value = v;
    el('attack-units-label').textContent = v;
    el('btn-send-attack').disabled = UI.mySoldiers < 1;
    syncAttackDef();
  }

  /* Défenseurs visibles avant l'envoi : nombre de soldats rivaux +
   * Points de vie du château — comparer avant d'attaquer. */
  function syncAttackDef() {
    if (!UI.attackTargetId) return;
    const k = UI.attackK;
    if (!k || !k.alive) return;
    el('attack-def-count').textContent = k.soldiers;
    const pct = Math.max(0, Math.min(1, (k.castleHp || 0) / Math.max(1, k.castleMaxHp || 1)));
    el('attack-hp-fill').style.width = (pct * 100).toFixed(0) + '%';
  }

  function closeAttackBar() {
    UI.attackTargetId = null;
    UI.attackK = null;
    const bar = el('attack-bar');
    if (bar) bar.hidden = true;
  }

  function closeAttackBarIfOpen() {
    if (!UI.attackTargetId) return false;
    closeAttackBar();
    return true;
  }

  function bindAttackBar() {
    el('attack-units').addEventListener('input', (e) => {
      el('attack-units-label').textContent = e.target.value;
    });
    el('btn-send-attack').addEventListener('click', () => {
      const targetId = UI.attackTargetId;
      if (targetId && UI.onAttack) {
        UI.onAttack(targetId, Number(el('attack-units').value));
      }
      closeAttackBar();
    });
  }

  // ---------------------------------------------------------- classement (panneau Royaumes)
  // Une ligne par royaume : pastille de couleur, nom, ⚔ soldats, 👑 score
  // (+ couronnes). Clic sur un rival : la caméra le survole. Rien d'autre.

  function smallIcon(kind) {
    const img = document.createElement('img');
    img.className = 'wico';
    img.src = iconSrc(kind);
    img.alt = '';
    return img;
  }

  function updateWarPanel(kingdoms, myId) {
    const wrap = el('war-targets');
    wrap.innerHTML = '';
    const sorted = kingdoms.slice().sort((a, b) => b.score - a.score);
    for (const k of sorted) {
      const isMe = k.id === myId;
      const row = document.createElement('div');
      row.className = 'war-target'
        + (isMe ? ' me' : '')
        + (k.alive ? '' : ' dead')
        + (k.army && k.alive ? ' warring' : '');
      if (!k.alive) row.appendChild(smallIcon('skull'));
      const dot = document.createElement('span');
      dot.className = 'dot';
      dot.style.background = k.color;
      row.appendChild(dot);
      const name = document.createElement('span');
      name.textContent = k.name;
      row.appendChild(name);
      const info = document.createElement('span');
      info.className = 'winfo';
      info.appendChild(smallIcon('sword'));
      const sol = document.createElement('b');
      sol.textContent = k.soldiers;
      info.appendChild(sol);
      info.appendChild(smallIcon('crown'));
      const pts = document.createElement('b');
      pts.textContent = k.score;
      info.appendChild(pts);
      if (k.crowns > 0) {
        const crowns = document.createElement('b');
        crowns.className = 'crown-count';
        crowns.textContent = '×' + k.crowns;
        info.appendChild(crowns);
      }
      row.appendChild(info);
      if (!isMe && k.alive) {
        row.addEventListener('click', () => {
          if (UI.onFocusKingdom) UI.onFocusKingdom(k);
        });
      }
      wrap.appendChild(row);
    }
  }

  // ---------------------------------------------------------- bouton recruter
  // Compacts : ⚔+1 puis le coût en icônes (nourriture / or).

  function buildRecruitButton() {
    if (UI.recruitBuilt || !UI.soldierCost) return;
    UI.recruitBuilt = true;
    const btn = el('btn-recruit');
    btn.innerHTML = '';
    btn.appendChild(smallIcon('sword'));
    const plus = document.createElement('b');
    plus.textContent = '+1';
    btn.appendChild(plus);
    const cost = document.createElement('span');
    cost.className = 'rcost';
    cost.appendChild(smallIcon('food'));
    const cf = document.createElement('b');
    cf.textContent = UI.soldierCost.food;
    cost.appendChild(cf);
    cost.appendChild(smallIcon('gold'));
    const cg = document.createElement('b');
    cg.textContent = UI.soldierCost.gold;
    cost.appendChild(cg);
    btn.appendChild(cost);
  }

  function bindWarButtons() {
    el('btn-recruit').addEventListener('click', () => {
      if (UI.onRecruit) UI.onRecruit();
    });
    bindAttackBar();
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

  // ---------------------------------------------------------- progression
  // Mission courante, combo de construction et niveau d'XP : tout est
  // affiché en icônes et barres de progression, sans phrases à lire.

  let questRendered = null;

  /* Retire la cible lumineuse du bouton précédent. */
  function clearQuestTarget() {
    document.querySelectorAll('.quest-target').forEach((b) => b.classList.remove('quest-target'));
  }

  /* Allume le bouton concerné par la mission : bouton de construction
   * du bâtiment, bouton de recrutement... rien pour les autres. */
  function applyQuestTarget(q) {
    clearQuestTarget();
    if (!q) return;
    let target = null;
    if (q.kind.indexOf('build:') === 0) {
      target = document.querySelector('.build-btn[data-type="' + q.kind.slice(6) + '"]');
    } else if (q.kind === 'recruit') {
      target = el('btn-recruit');
    }
    if (target) target.classList.add('quest-target');
  }

  /* Icône de la mission : sprite du bâtiment concerné, sinon icône. */
  function questIcon(q) {
    if (q.kind.indexOf('build:') === 0) {
      const spr = window.RLSPR && RLSPR.sprites.buildings[q.kind.slice(6)];
      return spr ? spr.src : '';
    }
    const key = q.kind === 'recruit' ? 'sword'
      : q.kind === 'gold' ? 'gold'
        : q.kind === 'pop' ? 'pop'
          : q.kind === 'tax' ? 'gold'
            : q.kind === 'crowns' ? 'crown' : 'scroll';
    const spr = window.RLSPR && RLSPR.sprites.icons[key];
    return spr ? spr.src : '';
  }

  function buildQuestDom(q) {
    const banner = el('quest-banner');
    banner.innerHTML = '';
    const icon = document.createElement('img');
    icon.className = 'qicon';
    icon.src = questIcon(q);
    icon.alt = '';
    banner.appendChild(icon);
    const mid = document.createElement('span');
    mid.className = 'qmid';
    const count = document.createElement('b');
    count.id = 'quest-count';
    mid.appendChild(count);
    const bar = document.createElement('span');
    bar.className = 'qbar';
    const fill = document.createElement('span');
    fill.id = 'quest-fill';
    bar.appendChild(fill);
    mid.appendChild(bar);
    banner.appendChild(mid);
    const reward = document.createElement('span');
    reward.className = 'qreward';
    reward.appendChild(smallIcon('gold'));
    const g = document.createElement('b');
    g.id = 'quest-gold';
    reward.appendChild(g);
    if (!q.gold) reward.classList.add('none');
    banner.appendChild(reward);
    // flèche dorée rebondissante sous la bannière
    const arrow = document.createElement('span');
    arrow.className = 'q-arrow';
    banner.appendChild(arrow);
    questRendered = { kind: q.kind, need: q.need };
    banner.classList.remove('done');
    applyQuestTarget(q);
  }

  function updateQuest(q) {
    const banner = el('quest-banner');
    if (!q) {
      banner.hidden = true;
      questRendered = null;
      clearQuestTarget();
      return;
    }
    banner.hidden = false;
    // reconstruction seulement si la mission a changé
    if (!questRendered || questRendered.kind !== q.kind || questRendered.need !== q.need) {
      buildQuestDom(q);
    }
    const pct = Math.max(0, Math.min(1, q.have / Math.max(1, q.need)));
    el('quest-fill').style.width = (pct * 100).toFixed(0) + '%';
    el('quest-count').textContent = Math.min(q.have, q.need) + '/' + q.need;
    el('quest-gold').textContent = '+' + q.gold;
    banner.classList.toggle('done', !!q.done);
  }

  function updateCombo(me) {
    const meter = el('combo-meter');
    const combo = me && me.combo;
    if (!combo || combo.n < 2) {
      meter.hidden = true;
      return;
    }
    meter.hidden = false;
    el('combo-n').textContent = '×' + combo.n;
    el('combo-fill').style.width =
      Math.round(Math.max(0, Math.min(1, combo.left / 12)) * 100) + '%';
  }

  function updateLevel(me) {
    if (!me || typeof me.level !== 'number') return;
    el('lv-val').textContent = me.level;
    const pct = Math.max(0, Math.min(1, (me.xp || 0) / Math.max(1, me.xpNeed || 1)));
    el('lv-fill').style.width = (pct * 100).toFixed(0) + '%';
  }

  // ---------------------------------------------------------- bouton son

  function bindSoundToggle() {
    const btn = el('btn-sound');
    if (!btn) return;
    const paint = () => {
      const key = (window.RLSND && RLSND.isMuted()) ? 'mute' : 'sound';
      const spr = window.RLSPR && RLSPR.sprites.icons[key];
      const img = btn.querySelector('img');
      if (spr && img) img.src = spr.src;
    };
    btn.addEventListener('click', () => {
      if (!window.RLSND) return;
      RLSND.setMuted(!RLSND.isMuted());
      paint();
    });
    paint();
  }

  // ---------------------------------------------------------- toasts
  // Les événements sont désormais rares et courts (château tombé,
  // château attaqué, famine) : chaque nouvel événement passe en toast.

  let lastEventTime = 0;

  function renderEvents(events) {
    for (const ev of events) {
      if (ev.t <= lastEventTime) continue;
      toast(ev.msg, !!ev.major);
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
    x.imageSmoothingEnabled = true;
    x.imageSmoothingQuality = 'high';
    x.clearRect(0, 0, cv.width, cv.height);
    const logo = window.RLSPR.sprites.crownLogo;
    if (logo && logo.complete) x.drawImage(logo, 0, 0, cv.width, cv.height);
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
  UI.openAttackBar = openAttackBar;
  UI.closeAttackBar = closeAttackBar;
  UI.closeAttackBarIfOpen = closeAttackBarIfOpen;
  UI.renderEvents = renderEvents;
  UI.toast = toast;
  UI.showNetError = showNetError;
  UI.drawLogo = drawLogo;
  UI.showPause = showPause;
  UI.showQuitConfirm = showQuitConfirm;
  UI.setPauseNote = setPauseNote;
  UI.showEnd = showEnd;
  UI.updateQuest = updateQuest;
  UI.updateCombo = updateCombo;
  UI.updateLevel = updateLevel;
  UI.bindSoundToggle = bindSoundToggle;

  window.RLUI = UI;
})();
