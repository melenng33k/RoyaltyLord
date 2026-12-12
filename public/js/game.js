'use strict';

/*
 * Moteur client : rendu pixel art top-down, caméra, interactions de
 * construction, villageois et soldats cosmétiques, armées en marche,
 * batailles, minimap et synchronisation avec le serveur.
 */
(function () {

  const TILE = 16;
  const canvas = document.getElementById('game');
  const ctx = canvas.getContext('2d');
  const mini = document.getElementById('minimap');
  const miniCtx = mini.getContext('2d');

  const now = () => performance.now();

  // ------------------------------------------------------------ état

  const state = {
    connected: false,
    selfId: null,
    world: null,            // {w, h, tiles, objects}
    kingdoms: new Map(),    // id -> état public
    me: null,               // état privé du joueur
    defs: null,
    soldierCost: null,
    colors: [],
    events: [],
    camera: { x: 0, y: 0 },
    zoom: 2.5,
    selBuild: null,
    hover: { x: -1, y: -1 },
    time: 0,
    buildingsOcc: new Map(),   // "x,y" -> true
    objectsOcc: new Map(),     // "x,y" -> true
    keys: new Set(),
    armyLerp: new Map(),       // id du royaume -> {x, y}
    lastCastle: '',
    dead: false,
    endShown: false,
    miniTerrain: null,
    // effets « juice » : textes flottants, particules, secousse caméra
    fx: { floats: [], parts: [], shake: 0 },
    // instantané de l'état précédent : les sons/effets partent des écarts
    prev: { me: null, kingdoms: new Map(), questDone: false, over: false }
  };

  const SPR = () => window.RLSPR.sprites;

  // poignée de debug / tests automatisés (lecture seule côté tests)
  window.RLDEBUG = state;

  // ------------------------------------------------------------ utilitaires

  function resize() {
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
    ctx.imageSmoothingEnabled = false;
  }
  window.addEventListener('resize', resize);
  resize();

  function keyOf(x, y) { return x + ',' + y; }

  function rebuildOccupancy() {
    state.buildingsOcc.clear();
    for (const k of state.kingdoms.values()) {
      if (!k.alive) continue;
      for (const b of k.buildings) {
        const d = state.defs[b.type];
        if (!d) continue;
        for (let dy = 0; dy < d.h; dy++) {
          for (let dx = 0; dx < d.w; dx++) {
            state.buildingsOcc.set(keyOf(b.x + dx, b.y + dy), true);
          }
        }
      }
    }
  }

  function centerOnCastle() {
    if (state.me && state.world) {
      state.camera.x = (state.me.castle.x + 1) * TILE;
      state.camera.y = (state.me.castle.y + 1) * TILE;
    }
  }

  // ------------------------------------------------------------ juice
  // Textes flottants, particules et secousse de caméra : tout le
  // feedback passe par l'image et le son, pas par du texte à lire.

  /* Texte (ou icône + texte) flottant au-dessus d'un point du monde. */
  function spawnFloat(wx, wy, txt, color, iconKind) {
    state.fx.floats.push({
      x: wx, y: wy, t0: now(), life: 1500, txt, color,
      icon: iconKind ? (SPR().icons[iconKind] || null) : null,
    });
    if (state.fx.floats.length > 40) state.fx.floats.shift();
  }

  /* Gerbe de particules (confettis, étincelles d'or, poussière). */
  function spawnBurst(wx, wy, opts) {
    const o = opts || {};
    const n = o.n || 18;
    const colors = o.colors || ['#f2c14e', '#e2453c', '#3c9a4a', '#3c78e2', '#ffffff'];
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = (o.speed || 55) * (0.4 + Math.random() * 0.9);
      state.fx.parts.push({
        x: wx, y: wy,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp - (o.up || 40),
        life: 0, maxLife: (o.life || 900) * (0.7 + Math.random() * 0.6),
        size: o.size || 2.5,
        g: o.g !== undefined ? o.g : 120,
        color: colors[Math.floor(Math.random() * colors.length)],
      });
    }
    if (state.fx.parts.length > 240) state.fx.parts.splice(0, state.fx.parts.length - 240);
  }

  function confettiAt(k) {
    if (!k || !state.world) return;
    spawnBurst((k.castle.x + 1) * TILE, (k.castle.y + 1) * TILE - 12, { n: 26, speed: 70, up: 60 });
  }

  function addShake(mag) {
    state.fx.shake = Math.min(14, state.fx.shake + mag);
  }

  function castleTop(k) {
    const castleSpr = SPR().buildings.castle;
    return { x: (k.castle.x + 1) * TILE, y: (k.castle.y + 2) * TILE - (castleSpr ? castleSpr.h : 34) };
  }

  /* Joue un son avec anti-répétition (throttle par nom). */
  function sndPlay(name, opts) {
    if (window.RLSND) RLSND.play(name, Object.assign({ minGap: 300 }, opts || {}));
  }

  // ------------------------------------------------------------ protocole

  // ------------------------------------------------------------ sessions
  // Clé de session selon le mode : une partie solo (GitHub Pages) et une
  // partie multijoueur (serveur) ne se marchent pas dessus.

  function sessionKey() {
    // v2 : la session solo change avec le nouveau format de partie (20 min)
    return RLnet.mode === 'solo' ? 'royaltylord.session.solo2' : 'royaltylord.session';
  }

  function readSession() {
    try {
      return JSON.parse(localStorage.getItem(sessionKey()));
    } catch (e) {
      return null;
    }
  }

  function saveSession(you) {
    try {
      localStorage.setItem(sessionKey(), JSON.stringify({ kingdomId: you.id, secret: you.secret }));
    } catch (e) { /* ignore */ }
  }

  function handleWelcome(m) {
    // nouvelle session : on repart à zéro côté effets
    resetFx();
    state.world = {
      w: m.world.w,
      h: m.world.h,
      tiles: m.world.tiles,
      objects: m.world.objects
    };
    state.objectsOcc.clear();
    for (const o of state.world.objects) state.objectsOcc.set(keyOf(o.x, o.y), true);
    state.defs = m.defs;
    state.soldierCost = m.soldierCost;
    state.colors = m.colors;
    state.kingdoms.clear();
    for (const k of m.kingdoms) state.kingdoms.set(k.id, k);
    state.armyLerp.clear();
    state.me = m.you;
    state.selfId = m.you.id;
    rebuildOccupancy();
    buildMinimapTerrain();
    RLUI.defs = state.defs;
    RLUI.soldierCost = state.soldierCost;
    RLUI.buildToolbar(state.defs);
    RLUI.showTitle(false);
    RLUI.showHud(true);
    RLUI.showDeath(false);
    RLUI.showEnd(false);
    RLUI.showPause(false);
    state.dead = false;
    state.endShown = false;
    saveSession(state.me);
    centerOnCastle();
    state.lastCastle = keyOf(state.me.castle.x, state.me.castle.y);
    state.connected = true;
    RLUI.toast('Bienvenue au royaume ' + state.me.name + ' !', false);
    // application immédiate de l'état courant
    applyState({ you: m.you, kingdoms: m.kingdoms, events: m.events,
                timeLeft: m.timeLeft, season: m.season, quest: m.quest,
                gameOver: m.gameOver });
  }

  function applyState(m) {
    if (!state.connected) return;
    if (m.you) state.me = m.you;
    state.kingdoms.clear();
    for (const k of m.kingdoms) state.kingdoms.set(k.id, k);
    rebuildOccupancy();
    RLUI.updateTopbar(state.me);
    RLUI.updateWarPanel(Array.from(state.kingdoms.values()), state.selfId);
    if (m.timeLeft !== undefined) RLUI.updateClock(m.timeLeft, m.season);
    if (m.events) RLUI.renderEvents(m.events);
    // progression affichée en icônes et barres : mission, combo, niveau
    RLUI.updateQuest(m.quest !== undefined ? m.quest : null);
    RLUI.updateCombo(state.me);
    RLUI.updateLevel(state.me);
    // sons + effets déduits des écarts avec l'état précédent
    feedbackFromDiff(m);
    savePrev(m);

    // fin de partie : écran de bilan (classement final)
    if (m.gameOver) {
      if (!state.endShown) {
        state.endShown = true;
        RLUI.showDeath(false);
        RLUI.showEnd(m.gameOver, state.selfId);
      }
      return;
    }
    if (state.endShown) {
      state.endShown = false;
      RLUI.showEnd(false);
    }

    // élimination (multijoueur : la partie continue sans vous)
    if (state.me && !state.me.alive && !state.dead) {
      state.dead = true;
      RLUI.showDeath(true);
    } else if (state.me && state.me.alive && state.dead) {
      state.dead = false;
      RLUI.showDeath(false);
      centerOnCastle();
    }
    // recentrage après recolonisation (le château a bougé)
    if (state.me && state.me.alive) {
      const ck = keyOf(state.me.castle.x, state.me.castle.y);
      if (ck !== state.lastCastle) {
        state.lastCastle = ck;
        centerOnCastle();
      }
    }
  }

  // ------------------------------------------------------------ feedback
  // Tout se joue à l'image et au son : construction, recrue, mission
  // réussie, niveau gagné, bataille, butin, château qui tombe. Les
  // écarts entre deux états reçus déclenchent les effets — aucun
  // message de texte à lire en jeu.

  function feedbackFromDiff(m) {
    const prev = state.prev;
    const me = state.me;
    const isNew = !prev.me;                     // premier état (bienvenue)
    const firstOver = !prev.over && !!m.gameOver;

    if (me && state.world && !isNew) {
      const cx = (me.castle.x + 1) * TILE;
      const cy = (me.castle.y + 1) * TILE - 10;
      const pme = prev.me;
      // le compte de bâtiments vit dans l'état public du royaume
      const meK = state.kingdoms.get(me.id);
      const pk = prev.kingdoms.get(me.id);
      // construction réussie : son + bonus de combo en texte flottant
      if (meK && pk && meK.buildings.length > pk.buildings.length) {
        sndPlay('build', { vol: 0.45 });
        const combo = me.combo;
        if (combo && combo.n >= 2) {
          spawnFloat(cx, cy - 6, '+' + (combo.bonus || 2 * combo.n), '#ffd35c', 'gold');
          if (combo.n >= 3) {
            spawnBurst(cx, cy, { n: 12, speed: 45, up: 50, life: 700 });
          }
        }
      }
      // recrutement
      if (pme && me.soldiers > pme.soldiers) {
        sndPlay('recruit', { vol: 0.4 });
        spawnFloat(cx, cy - 4, '+1', '#ffb9a0', 'sword');
      }
      // nouvel habitant
      if (pme && me.pop > pme.pop) {
        spawnFloat(cx + 12, cy + 2, '+1', '#b6e3a0', 'pop');
      }
      // niveau supérieur : fanfare + confettis
      if (pme && me.level > pme.level) {
        sndPlay('level', { vol: 0.55 });
        confettiAt(me);
        spawnFloat(cx, cy - 18, 'N' + me.level, '#ffe08a', 'star');
        addShake(3);
      }
      // armée envoyée en campagne
      if (pme && !pme.army && me.army) {
        sndPlay('attack', { vol: 0.5 });
      }
      // mission accomplie : son + trophée + confettis
      const q = m.quest;
      if (q && q.done && !prev.questDone) {
        sndPlay('quest', { vol: 0.55 });
        confettiAt(me);
        const top = castleTop(me);
        spawnFloat(top.x, top.y - 8, '+' + q.gold, '#ffd35c', 'crown');
      }
    }

    // écarts sur les royaumes : batailles, butin, châteaux qui tombent
    for (const k of state.kingdoms.values()) {
      const pk = prev.kingdoms.get(k.id);
      // une bataille démarre
      if (k.army && k.army.phase === 'battle'
          && (!pk || !pk.army || pk.army.phase !== 'battle')) {
        if (me && k.army.targetId === me.id) {
          // mon château est attaqué : alarme + secousse + alerte visuelle
          sndPlay('alarm', { vol: 0.6 });
          addShake(5);
          if (me.alive) {
            const top = castleTop(me);
            spawnFloat(top.x, top.y - 6, '⚔', '#ff9a80', null);
          }
        } else {
          sndPlay('battle', { vol: 0.3, minGap: 900 });
          addShake(1.5);
        }
      }
      // le butin de mon armée rentre au château (cumul loot croissant)
      if (k.id === state.selfId && k.army && pk && pk.army
          && (k.army.loot || 0) > (pk.army.loot || 0)) {
        const got = (k.army.loot || 0) - (pk.army.loot || 0);
        sndPlay('coin', { vol: 0.5 });
        if (me && state.world) {
          spawnBurst((me.castle.x + 1) * TILE, (me.castle.y + 1) * TILE - 10,
            { n: 14, colors: ['#ffd35c', '#f2c14e', '#fff2b0'], speed: 40, up: 60, life: 800 });
          spawnFloat((me.castle.x + 1) * TILE, (me.castle.y + 1) * TILE - 14,
            '+' + got, '#ffd35c', 'gold');
        }
      }
      // un château est tombé : fracas + poussière + couronne
      if (pk && pk.alive && !k.alive) {
        sndPlay('destroy', { vol: 0.65 });
        addShake(9);
        const top = castleTop(k);
        spawnBurst(top.x, top.y + 10, {
          n: 34, colors: ['#8a5a33', '#5a3a22', '#e2a53c', '#e2453c'],
          speed: 80, up: 70, life: 1100, size: 3,
        });
        spawnFloat(top.x, top.y - 6, '', '#ffe08a', 'crown');
      }
    }

    // fin de partie : fanfare de victoire ou glas de défaite
    if (firstOver && !isNew) {
      const iWon = m.gameOver.reason !== 'defeat'
        && m.gameOver.winnerId != null
        && m.gameOver.winnerId === state.selfId;
      if (iWon) {
        if (window.RLSND) RLSND.playSeq(['level', 'quest', 'coin', 'coin'], { vol: 0.55, gapMs: 170 });
        if (me && state.world) confettiAt(me);
      } else {
        sndPlay('lose', { vol: 0.6 });
        addShake(8);
      }
    }
  }

  function savePrev(m) {
    const p = state.prev;
    p.me = state.me;
    p.kingdoms.clear();
    for (const k of state.kingdoms.values()) p.kingdoms.set(k.id, k);
    p.questDone = !!(m.quest && m.quest.done);
    p.over = !!m.gameOver;
  }

  function resetFx() {
    state.fx.floats.length = 0;
    state.fx.parts.length = 0;
    state.fx.shake = 0;
    state.prev.me = null;
    state.prev.kingdoms.clear();
    state.prev.questDone = false;
    state.prev.over = false;
  }

  function handleError(m) {
    if (!state.connected) {
      RLUI.showTitle(true);
      RLUI.titleError(m.msg);
    } else {
      RLUI.toast(m.msg, false);
    }
  }

  // ------------------------------------------------------------ messages réseau

  RLnet.onMessage = (m) => {
    switch (m.type) {
      case 'welcome': handleWelcome(m); break;
      case 'state': applyState(m); break;
      case 'error': handleError(m); break;
      default: break;
    }
  };

  RLnet.onOpen = () => {
    RLUI.titleError(null);
    if (RLnet.mode === 'multi') {
      // multijoueur : reprise automatique de la session du serveur
      const sess = readSession();
      if (sess && sess.kingdomId && sess.secret) {
        RLnet.send({ type: 'join', kingdomId: sess.kingdomId, secret: sess.secret });
        return;
      }
    }
    // sinon : menu principal (le joueur choisit de fonder ou de reprendre)
    RLUI.showTitle(true);
  };

  RLnet.onClose = () => {
    if (state.connected) {
      RLUI.showNetError();
    } else {
      RLUI.titleError('Serveur introuvable : vérifiez l\'adresse, ou lancez-le (node server/index.js).');
    }
  };

  // ------------------------------------------------------------ écrans

  // Menu pause ouvert en jeu (solo : la partie est réellement en pause).
  function openPause() {
    if (!state.connected) return;
    RLUI.showQuitConfirm(false);
    RLUI.setPauseNote(RLnet.mode === 'solo'
      ? 'La partie est en pause.'
      : 'La partie continue pendant que ce menu est ouvert.');
    RLUI.showPause(true);
    if (RLnet.mode === 'solo') RLnet.send({ type: 'pause', paused: true });
  }

  function closePause() {
    RLUI.showPause(false);
    RLUI.showQuitConfirm(false);
    if (RLnet.mode === 'solo' && state.connected) RLnet.send({ type: 'pause', paused: false });
  }

  function resetClientState() {
    state.connected = false;
    state.world = null;
    state.me = null;
    state.kingdoms.clear();
    state.dead = false;
    state.endShown = false;
    state.selBuild = null;
    state.armyLerp.clear();
    resetFx();
    RLUI.closeAttackBar();
    RLUI.updateQuest(null);
    RLUI.updateCombo(null);
  }

  // Retour au menu principal : la partie est laissée telle quelle
  // (sauvegardée en solo, toujours vivante côté serveur en multijoueur).
  function quitToMenu() {
    if (RLnet.mode === 'solo' && state.connected) {
      try { RLnet.send({ type: 'pause', paused: false }); } catch (e) { /* ignore */ }
    }
    RLnet.stopTransport();
    resetClientState();
    RLUI.showPause(false);
    RLUI.showQuitConfirm(false);
    RLUI.showEnd(false);
    RLUI.showDeath(false);
    RLUI.showHud(false);
    RLUI.showTitle(true);
    // relance le transport par défaut (solo sur un site statique)
    RLnet.connect();
  }

  // « Rejouer » depuis l'écran de fin : nouvelle ère en solo,
  // nouveau royaume en multijoueur.
  function replayGame() {
    const name = (state.me && state.me.name) || 'Royaume sans nom';
    if (RLnet.mode === 'solo') {
      RLnet.send({ type: 'restart', name });
    } else {
      RLnet.send({ type: 'join', name });
    }
    state.endShown = false;
    RLUI.showEnd(false);
  }

  function bindUi() {
    RLUI.paintIcons();
    RLUI.drawLogo();
    RLUI.bindWarButtons();
    RLUI.bindSoundToggle();
    // petit clic sonore sur tous les boutons de l'interface
    document.addEventListener('click', (e) => {
      const b = e.target && e.target.closest ? e.target.closest('.btn') : null;
      if (b && !b.disabled && window.RLSND) RLSND.play('click', { vol: 0.28, minGap: 60 });
    }, true);

    const input = document.getElementById('player-name');
    const found = document.getElementById('btn-found');
    const resume = document.getElementById('btn-resume');
    const soloNote = document.getElementById('solo-note');

    // « Fonder » : en solo on repart d'une nouvelle ère ; en multijoueur
    // on crée simplement un royaume sur le serveur.
    found.addEventListener('click', () => {
      const name = (input.value || '').trim() || 'Royaume sans nom';
      const msg = RLnet.mode === 'solo'
        ? { type: 'restart', name }
        : { type: 'join', name };
      if (!RLnet.send(msg)) {
        // transport pas encore prêt (détection du serveur en cours) : réessai
        RLUI.titleError('Connexion en cours, réessayez dans un instant...');
        setTimeout(() => {
          if (RLnet.send(msg)) RLUI.titleError(null);
        }, 1800);
      }
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') found.click();
    });

    // « Reprendre » : visible seulement si une partie existe pour ce mode
    function refreshResume() {
      const sess = readSession();
      resume.hidden = !(sess && sess.kingdomId && sess.secret);
      if (soloNote) soloNote.hidden = RLnet.mode !== 'solo';
    }
    refreshResume();
    resume.addEventListener('click', () => {
      const sess = readSession();
      if (sess && sess.kingdomId && sess.secret) {
        RLnet.send({ type: 'join', kingdomId: sess.kingdomId, secret: sess.secret });
      } else {
        RLUI.titleError('Aucune partie sauvegardée pour ce mode.');
      }
    });

    // navigation du menu principal (pages avec boutons Retour)
    const menuGo = (page) => { if (page === 'play') refreshResume(); RLUI.showMenuPage(page); };
    document.getElementById('btn-menu-play').addEventListener('click', () => menuGo('play'));
    document.getElementById('btn-menu-multi').addEventListener('click', () => menuGo('multi'));
    document.getElementById('btn-menu-help').addEventListener('click', () => menuGo('help'));
    document.querySelectorAll('#title-screen .back-btn').forEach((b) => {
      b.addEventListener('click', () => { RLUI.titleError(null); RLUI.showMenuPage('main'); });
    });

    // page multijoueur : rejoindre un serveur explicite
    const serverUrl = document.getElementById('server-url');
    const joinServer = document.getElementById('btn-join-server');
    if (serverUrl && joinServer) {
      joinServer.addEventListener('click', () => {
        const url = (serverUrl.value || '').trim();
        if (!/^wss?:\/\//i.test(url)) {
          RLUI.titleError('Adresse invalide : elle doit commencer par ws:// ou wss://');
          return;
        }
        RLUI.titleError('Connexion à ' + url + ' ...');
        RLnet.startMulti(url);
      });
      serverUrl.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') joinServer.click();
      });
    }

    // menu pause (en jeu)
    document.getElementById('btn-pause').addEventListener('click', openPause);
    document.getElementById('btn-resume-game').addEventListener('click', closePause);
    document.getElementById('btn-quit-game').addEventListener('click', () => RLUI.showQuitConfirm(true));
    document.getElementById('btn-quit-no').addEventListener('click', () => RLUI.showQuitConfirm(false));
    document.getElementById('btn-quit-yes').addEventListener('click', quitToMenu);
    document.getElementById('btn-pause-help').addEventListener('click', () => {
      const box = document.getElementById('pause-help-box');
      if (box) box.hidden = !box.hidden;
    });

    // écran de fin de partie
    document.getElementById('btn-end-replay').addEventListener('click', replayGame);
    document.getElementById('btn-end-menu').addEventListener('click', quitToMenu);

    // élimination en multijoueur : regarder la suite ou quitter
    document.getElementById('btn-spectate').addEventListener('click', () => RLUI.showDeath(false));
    document.getElementById('btn-death-menu').addEventListener('click', quitToMenu);

    RLUI.onBuildSelected = (type) => { state.selBuild = type; };
    RLUI.onAttack = (targetId, units) => RLnet.send({ type: 'attack', target: targetId, units });
    RLUI.onRecruit = () => RLnet.send({ type: 'recruit' });
    // clic sur une ligne du classement : caméra centrée sur ce royaume
    RLUI.onFocusKingdom = (k) => {
      if (!k || !k.alive) return;
      state.camera.x = (k.castle.x + 1) * TILE;
      state.camera.y = (k.castle.y + 1) * TILE;
    };

    window.addEventListener('keydown', (e) => {
      if (e.code === 'Escape') {
        const pauseOpen = !document.getElementById('pause-screen').hidden;
        if (pauseOpen) {
          closePause();
        } else if (RLUI.closeAttackBarIfOpen()) {
          // Échap ferme d'abord la barre d'attaque
        } else if (state.connected && state.me && state.me.alive
          && !state.endShown && !state.dead) {
          // Échap en jeu : annule d'abord le mode construction en cours,
          // sinon ouvre le menu pause (reprendre / aide / retour au menu).
          if (!RLUI.cancelBuild()) openPause();
        } else {
          RLUI.cancelBuild();
        }
      }
      state.keys.add(e.code);
      if (e.code === 'Space' && state.me) {
        e.preventDefault();
        centerOnCastle();
      }
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
    });
    window.addEventListener('keyup', (e) => state.keys.delete(e.code));

    canvas.addEventListener('mousemove', (e) => {
      state.mouse = { x: e.clientX, y: e.clientY };
      updateHover();
    });
    canvas.addEventListener('mouseleave', () => { state.hover = { x: -1, y: -1 }; });
    canvas.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      RLUI.cancelBuild();
      RLUI.closeAttackBar();
    });
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      zoomAt(e.clientX, e.clientY, e.deltaY > 0 ? 1 / 1.15 : 1.15);
    }, { passive: false });
    canvas.addEventListener('click', (e) => {
      if (!state.connected) return;
      if (state.selBuild && state.hover.x >= 0) {
        const bx = state.hover.x;
        const by = state.hover.y;
        if (canBuildAt(state.selBuild, bx, by)) {
          RLnet.send({ type: 'build', building: state.selBuild, x: bx, y: by });
        } else {
          RLUI.toast('Impossible de construire ici.', false);
        }
        return;
      }
      // guerre simple : clic sur un château ennemi = barre d'attaque,
      // clic ailleurs = fermeture de la barre.
      const k = enemyCastleAt(state.hover.x, state.hover.y);
      if (k && canAttackNow()) {
        RLUI.openAttackBar(k, state.me.soldiers);
      } else {
        RLUI.closeAttackBar();
      }
    });
  }

  function updateHover() {
    if (!state.world) { state.hover = { x: -1, y: -1 }; return; }
    const wx = state.camera.x + (state.mouse ? state.mouse.x - canvas.width / 2 : 0) / state.zoom;
    const wy = state.camera.y + (state.mouse ? state.mouse.y - canvas.height / 2 : 0) / state.zoom;
    state.hover = { x: Math.floor(wx / TILE), y: Math.floor(wy / TILE) };
    // curseur de visée sur un château ennemi attaquable
    const cur = !state.selBuild && canAttackNow() && enemyCastleAt(state.hover.x, state.hover.y)
      ? 'crosshair' : 'default';
    if (canvas.style.cursor !== cur) canvas.style.cursor = cur;
  }

  function zoomAt(mx, my, factor) {
    const viewW = canvas.width / state.zoom;
    const viewH = canvas.height / state.zoom;
    const wx = state.camera.x - viewW / 2 + mx / state.zoom;
    const wy = state.camera.y - viewH / 2 + my / state.zoom;
    const newZoom = Math.max(1.5, Math.min(4, state.zoom * factor));
    if (newZoom === state.zoom) return;
    state.zoom = newZoom;
    state.camera.x = wx - mx / newZoom + canvas.width / (2 * newZoom);
    state.camera.y = wy - my / newZoom + canvas.height / (2 * newZoom);
  }

  // ------------------------------------------------------------ placement

  function canBuildAt(type, tx, ty) {
    const d = state.defs[type];
    if (!d || type === 'castle') return false;
    if (!state.me || !state.me.alive) return false;
    if (!Number.isInteger(tx) || !Number.isInteger(ty)) return false;
    if (tx < 1 || ty < 1 || tx + d.w > state.world.w - 1 || ty + d.h > state.world.h - 1) return false;
    const cx = state.me.castle.x + 0.5;
    const cy = state.me.castle.y + 0.5;
    if (Math.hypot(tx + d.w / 2 - 0.5 - cx, ty + d.h / 2 - 0.5 - cy) > 6.5) return false;
    for (let dy2 = 0; dy2 < d.h; dy2++) {
      for (let dx2 = 0; dx2 < d.w; dx2++) {
        const x = tx + dx2;
        const y = ty + dy2;
        if (x < 0 || y < 0 || x >= state.world.w || y >= state.world.h) return false;
        const t = state.world.tiles[y * state.world.w + x];
        if (t < 3) return false;                    // océan / eau / plage
        if (state.objectsOcc.has(keyOf(x, y))) return false;
        if (state.buildingsOcc.has(keyOf(x, y))) return false;
      }
    }
    return true;
  }

  // ------------------------------------------------------------ caméra

  function updateCamera(dt) {
    const sp = 420 * dt / state.zoom;
    let dx = 0;
    let dy = 0;
    if (state.keys.has('KeyW') || state.keys.has('ArrowUp')) dy -= 1;
    if (state.keys.has('KeyS') || state.keys.has('ArrowDown')) dy += 1;
    if (state.keys.has('KeyA') || state.keys.has('ArrowLeft')) dx -= 1;
    if (state.keys.has('KeyD') || state.keys.has('ArrowRight')) dx += 1;
    if (dx || dy) {
      state.camera.x += dx * sp * state.zoom;
      state.camera.y += dy * sp * state.zoom;
    }
    if (!state.world) return;
    const viewW = canvas.width / state.zoom;
    const viewH = canvas.height / state.zoom;
    const mapW = state.world.w * TILE;
    const mapH = state.world.h * TILE;
    if (mapW > viewW) state.camera.x = Math.max(viewW / 2, Math.min(mapW - viewW / 2, state.camera.x));
    else state.camera.x = mapW / 2;
    if (mapH > viewH) state.camera.y = Math.max(viewH / 2, Math.min(mapH - viewH / 2, state.camera.y));
    else state.camera.y = mapH / 2;
  }

  // ------------------------------------------------------------ rendu

  function drawTerrain(t) {
    const viewW = canvas.width / state.zoom;
    const viewH = canvas.height / state.zoom;
    const camX = state.camera.x - viewW / 2;
    const camY = state.camera.y - viewH / 2;
    const x0 = Math.max(0, Math.floor(camX / TILE));
    const y0 = Math.max(0, Math.floor(camY / TILE));
    const x1 = Math.min(state.world.w - 1, Math.ceil((camX + viewW) / TILE));
    const y1 = Math.min(state.world.h - 1, Math.ceil((camY + viewH) / TILE));
    const waterFrame = Math.floor(t / 650) % 2;
    const S = SPR();

    for (let ty = y0; ty <= y1; ty++) {
      for (let tx = x0; tx <= x1; tx++) {
        const type = state.world.tiles[ty * state.world.w + tx];
        let img;
        if (type === 0) img = S.tiles[0][waterFrame];
        else if (type === 1) img = S.water[waterFrame];
        else {
          const arr = S.tiles[type];
          img = arr[(tx * 7 + ty * 13) % arr.length];
        }
        ctx.drawImage(img, tx * TILE, ty * TILE);
        // écume sur les bords de l'eau
        if (type === 1) {
          ctx.fillStyle = '#c8e4f5';
          if (ty > 0 && state.world.tiles[(ty - 1) * state.world.w + tx] >= 2) ctx.fillRect(tx * TILE, ty * TILE, TILE, 2);
          if (ty < state.world.h - 1 && state.world.tiles[(ty + 1) * state.world.w + tx] >= 2) ctx.fillRect(tx * TILE, (ty + 1) * TILE - 2, TILE, 2);
          if (tx > 0 && state.world.tiles[ty * state.world.w + tx - 1] >= 2) ctx.fillRect(tx * TILE, ty * TILE, 2, TILE);
          if (tx < state.world.w - 1 && state.world.tiles[ty * state.world.w + tx + 1] >= 2) ctx.fillRect((tx + 1) * TILE - 2, ty * TILE, 2, TILE);
        }
      }
    }
    return { x0, y0, x1, y1 };
  }

  function drawTerritories() {
    for (const k of state.kingdoms.values()) {
      if (!k.alive) continue;
      const cx = (k.castle.x + 1) * TILE;
      const cy = (k.castle.y + 1) * TILE;
      const r = 6.5 * TILE;
      const isMe = state.me && k.id === state.me.id;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fillStyle = k.color;
      ctx.globalAlpha = isMe ? 0.10 : 0.06;
      ctx.fill();
      ctx.globalAlpha = isMe ? 0.75 : 0.35;
      ctx.strokeStyle = k.color;
      ctx.lineWidth = 2 / state.zoom * 2;
      ctx.setLineDash([8, 6]);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
    }
  }

  function drawShadow(cx, cy, rx, ry) {
    ctx.fillStyle = 'rgba(20, 30, 16, 0.28)';
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  /* Les assets Twemoji sont en haute résolution : lissage activé le temps
   * de leur dessin, le sol pixel art reste net (smoothing désactivé). */
  function smoothDraw(img, x, y, w, h) {
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, x, y, w, h);
    ctx.imageSmoothingEnabled = false;
  }

  function drawSmooth(spr, x, y, w, h) {
    if (!spr || !spr.img || !spr.img.complete) return;
    smoothDraw(spr.img, x, y, w || spr.w, h || spr.h);
  }

  /* Château ennemi (2x2 tuiles) sous le curseur, s'il est attaquable. */
  function enemyCastleAt(x, y) {
    if (!state.me || !state.me.alive) return null;
    for (const k of state.kingdoms.values()) {
      if (!k.alive || k.id === state.selfId) continue;
      if (x >= k.castle.x && x <= k.castle.x + 1 && y >= k.castle.y && y <= k.castle.y + 1) return k;
    }
    return null;
  }

  function canAttackNow() {
    return !!(state.me && state.me.alive && state.me.soldiers > 0 && !state.me.army);
  }

  function drawPersonAt(spr, wx, wy, flip, color) {
    if (!spr || !spr.img || !spr.img.complete) return;
    drawShadow(wx, wy - 1, 4.5, 2);
    if (color) {
      // anneau aux couleurs du royaume sous le personnage
      ctx.globalAlpha = 0.6;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.ellipse(wx, wy - 0.5, spr.w * 0.42, spr.w * 0.2, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    if (flip) {
      ctx.save();
      ctx.translate(wx, 0);
      ctx.scale(-1, 1);
      smoothDraw(spr.img, -spr.w / 2, wy - spr.h, spr.w, spr.h);
      ctx.restore();
    } else {
      smoothDraw(spr.img, wx - spr.w / 2, wy - spr.h, spr.w, spr.h);
    }
  }

  function drawEntities(t, vis) {
    const list = [];
    const S = SPR();

    // objets naturels visibles
    for (const o of state.world.objects) {
      if (o.x < vis.x0 - 2 || o.x > vis.x1 + 2 || o.y < vis.y0 - 2 || o.y > vis.y1 + 2) continue;
      if (state.buildingsOcc.has(keyOf(o.x, o.y))) continue;  // masqué par un bâtiment
      list.push({
        y: (o.y + 1) * TILE,
        draw: () => {
          const spr = o.t === 1 ? S.objects.tree : o.t === 2 ? S.objects.pine : S.objects.rock;
          if (!spr) return;
          if (o.t !== 3) drawShadow(o.x * TILE + 8, (o.y + 1) * TILE - 2, 6, 2.4);
          drawSmooth(spr, o.x * TILE + (TILE - spr.w) / 2, (o.y + 1) * TILE - spr.h + 1);
        }
      });
    }

    // bâtiments et drapeaux
    for (const k of state.kingdoms.values()) {
      if (!k.alive) continue;
      for (const b of k.buildings) {
        const d = state.defs[b.type];
        if (!d) continue;
        if (b.x < vis.x0 - 3 || b.x > vis.x1 + 3 || b.y < vis.y0 - 3 || b.y > vis.y1 + 3) continue;
        list.push({
          y: (b.y + d.h) * TILE,
          draw: () => {
            const spr = SPR().buildings[b.type];
            if (!spr) return;
            if (b.type === 'castle') {
              drawShadow((b.x + 1) * TILE, (b.y + 2) * TILE - 2, 13, 3.4);
              drawSmooth(spr, b.x * TILE - 1, (b.y + 2) * TILE - spr.h);
              // drapeau aux couleurs du royaume, au sommet du donjon
              const flag = RLSPR.flag(k.color);
              ctx.drawImage(flag, b.x * TILE + 12, (b.y + 2) * TILE - spr.h - 6 + Math.round(Math.sin(t / 300) * 1));
            } else {
              drawShadow(b.x * TILE + 8, (b.y + 1) * TILE - 1, 7, 2.6);
              drawSmooth(spr, b.x * TILE + (TILE - spr.w) / 2, (b.y + 1) * TILE - spr.h + 1);
            }
          }
        });
      }
    }

    // villageois, soldats et roi cosmétiques
    for (const k of state.kingdoms.values()) {
      if (!k.alive) continue;
      const people = RLSPR.people();
      const cx = (k.castle.x + 1) * TILE;
      const cy = (k.castle.y + 1) * TILE;
      const rng = RLSPR.mulberry32(k.id * 7919);
      const nv = Math.min(k.pop, 8);
      for (let i = 0; i < nv; i++) {
        const ang = rng() * Math.PI * 2;
        const rad = 18 + rng() * 30;
        // vitesse angulaire en rad/s convertie en rad/ms (t est en ms)
        const speed = (0.25 + rng() * 0.3) / 1000;
        const phase = rng() * Math.PI * 2;
        const px2 = cx + Math.cos(t * speed + phase) * rad;
        const py2 = cy + Math.sin(t * speed + phase) * rad * 0.6;
        const frame = Math.floor(t / 250 + i) % 2;
        const flip = Math.cos(t * speed + phase) < 0;
        list.push({
          y: py2,
          draw: () => drawPersonAt(people.villager[frame], px2, py2, flip, k.color)
        });
      }
      const ns = Math.min(k.soldiers, 6);
      for (let i = 0; i < ns; i++) {
        const ang = rng() * Math.PI * 2;
        const rad = 12 + rng() * 16;
        // idem : rad/s -> rad/ms, patrouille calme autour du donjon
        const speed = (0.5 + rng() * 0.2) / 1000;
        const phase = rng() * Math.PI * 2;
        const px2 = cx + Math.cos(t * speed + phase) * rad;
        const py2 = cy + Math.sin(t * speed + phase) * rad * 0.5 + 6;
        const frame = Math.floor(t / 200 + i) % 2;
        const flip = Math.cos(t * speed + phase) < 0;
        list.push({
          y: py2,
          draw: () => drawPersonAt(people.soldier[frame], px2, py2, flip, k.color)
        });
      }
      // le roi devant son donjon
      const kx = cx + 2;
      const ky = cy + 22;
      list.push({
        y: ky,
        draw: () => drawPersonAt(people.king[Math.floor(t / 400) % 2], kx, ky, false, k.color)
      });
    }

    // armées en marche
    for (const k of state.kingdoms.values()) {
      if (!k.army || !k.alive) continue;
      const army = k.army;
      let lp = state.armyLerp.get(k.id);
      if (!lp) { lp = { x: army.x, y: army.y }; state.armyLerp.set(k.id, lp); }
      lp.x += (army.x - lp.x) * Math.min(1, 0.12);
      lp.y += (army.y - lp.y) * Math.min(1, 0.12);
      const ax = (lp.x + 0.5) * TILE;
      const ay = (lp.y + 0.5) * TILE;
      const target = state.kingdoms.get(army.targetId);
      const flip = target ? target.castle.x < k.castle.x : false;
      if (army.phase === 'battle') {
        const bx = target ? (target.castle.x + 1) * TILE : ax;
        const by = target ? (target.castle.y + 2) * TILE - 10 : ay;
        list.push({
          y: by,
          draw: () => {
            drawSmooth(SPR().battle, bx - 8, by - 8);
            ctx.fillStyle = '#ffe08a';
            for (let s = 0; s < 3; s++) {
              ctx.fillRect(bx - 10 + Math.random() * 20, by - 24 + Math.random() * 14, 2, 2);
            }
          }
        });
      } else {
        const people = RLSPR.people();
        const n = Math.min(army.units, 8);
        for (let i = 0; i < n; i++) {
          const ox = (i % 4) * 9 - 13;
          const oy = Math.floor(i / 4) * 8 - 6;
          const frame = Math.floor(t / 200 + i * 0.7) % 2;
          list.push({
            y: ay + oy,
            draw: () => drawPersonAt(people.soldier[frame], ax + ox, ay + oy, flip, k.color)
          });
        }
      }
    }

    list.sort((a, b) => a.y - b.y);
    for (const d of list) d.draw();
  }

  function drawOverlays(t) {
    const S = SPR();
    // noms des royaumes + barre de vie des châteaux
    ctx.font = '8px "Press Start 2P", monospace';
    ctx.textAlign = 'center';
    for (const k of state.kingdoms.values()) {
      if (!k.alive) continue;
      const castleSpr = SPR().buildings.castle;
      const bx = (k.castle.x + 1) * TILE;
      const topY = (k.castle.y + 2) * TILE - (castleSpr ? castleSpr.h : 34);
      // nom
      const label = k.name;
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(10,8,6,0.85)';
      ctx.strokeText(label, bx, topY - 14);
      ctx.fillStyle = state.me && k.id === state.me.id ? '#ffe08a' : '#ffffff';
      ctx.fillText(label, bx, topY - 14);
      // barre de vie si endommagé
      if (k.castleHp < k.castleMaxHp) {
        const wpx = 28;
        const bx0 = bx - wpx / 2;
        const by0 = topY - 10;
        ctx.fillStyle = 'rgba(20,16,12,0.8)';
        ctx.fillRect(bx0 - 1, by0 - 1, wpx + 2, 5);
        ctx.fillStyle = '#3c2a1e';
        ctx.fillRect(bx0, by0, wpx, 3);
        const pct = Math.max(0, k.castleHp / k.castleMaxHp);
        ctx.fillStyle = pct > 0.5 ? '#3cb54a' : pct > 0.25 ? '#e2a53c' : '#e2453c';
        ctx.fillRect(bx0, by0, wpx * pct, 3);
      }
    }
    // anneau de visée sur le château ennemi survolé
    if (canAttackNow() && !state.selBuild && state.hover.x >= 0) {
      const tgt = enemyCastleAt(state.hover.x, state.hover.y);
      if (tgt) {
        const cx = (tgt.castle.x + 1) * TILE;
        const cy = (tgt.castle.y + 1) * TILE;
        const pulse = 20 + Math.sin(t / 180) * 1.5;
        ctx.strokeStyle = '#e2453c';
        ctx.lineWidth = 2;
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        ctx.arc(cx, cy, pulse, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }
    // fantôme de construction
    if (state.selBuild && state.hover.x >= 0 && state.me && state.me.alive) {
      const d = state.defs[state.selBuild];
      const ok = canBuildAt(state.selBuild, state.hover.x, state.hover.y);
      for (let dy2 = 0; dy2 < d.h; dy2++) {
        for (let dx2 = 0; dx2 < d.w; dx2++) {
          ctx.fillStyle = ok ? 'rgba(80, 220, 80, 0.35)' : 'rgba(230, 60, 50, 0.4)';
          ctx.fillRect((state.hover.x + dx2) * TILE, (state.hover.y + dy2) * TILE, TILE, TILE);
        }
      }
      const spr = S.buildings[state.selBuild];
      if (spr) {
        ctx.globalAlpha = 0.75;
        drawSmooth(spr, state.hover.x * TILE + (TILE - spr.w) / 2, (state.hover.y + d.h) * TILE - spr.h + 1);
        ctx.globalAlpha = 1;
      }
    }
    ctx.textAlign = 'left';
  }

  // ------------------------------------------------------------ minimap

  const MINI_COLORS = ['#1e4f8f', '#3f78c8', '#dcc37f', '#58a14e', '#3e7d3a', '#c4a163'];

  function buildMinimapTerrain() {
    const c = document.createElement('canvas');
    c.width = state.world.w;
    c.height = state.world.h;
    const g = c.getContext('2d');
    for (let y = 0; y < state.world.h; y++) {
      for (let x = 0; x < state.world.w; x++) {
        g.fillStyle = MINI_COLORS[state.world.tiles[y * state.world.w + x]];
        g.fillRect(x, y, 1, 1);
      }
    }
    state.miniTerrain = c;
  }

  function drawMinimap() {
    if (!state.miniTerrain) return;
    miniCtx.imageSmoothingEnabled = false;
    miniCtx.drawImage(state.miniTerrain, 0, 0, mini.width, mini.height);
    const sx = mini.width / state.world.w;
    const sy = mini.height / state.world.h;
    for (const k of state.kingdoms.values()) {
      if (!k.alive) continue;
      miniCtx.fillStyle = k.color;
      miniCtx.fillRect(k.castle.x * sx - 2, k.castle.y * sy - 2, 5, 5);
      miniCtx.strokeStyle = '#241d16';
      miniCtx.lineWidth = 1;
      miniCtx.strokeRect(k.castle.x * sx - 2, k.castle.y * sy - 2, 5, 5);
      if (k.army) {
        miniCtx.fillStyle = '#ffffff';
        miniCtx.fillRect(k.army.x * sx - 1, k.army.y * sy - 1, 3, 3);
      }
    }
    // rectangle de vue
    const viewW = canvas.width / state.zoom;
    const viewH = canvas.height / state.zoom;
    miniCtx.strokeStyle = 'rgba(255,255,255,0.8)';
    miniCtx.lineWidth = 1;
    miniCtx.strokeRect(
      (state.camera.x - viewW / 2) / TILE * sx,
      (state.camera.y - viewH / 2) / TILE * sy,
      viewW / TILE * sx,
      viewH / TILE * sy
    );
  }

  // ------------------------------------------------------------ boucle

  let lastT = 0;

  function loop(ms) {
    const t = ms;
    const dt = Math.min(0.1, (t - lastT) / 1000 || 0.016);
    lastT = t;
    state.time = t;
    ctx.imageSmoothingEnabled = false;

    ctx.fillStyle = '#1a1c2c';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    if (state.connected && state.world) {
      updateCamera(dt);
      updateHover();
      // la secousse s'amortit avec le temps
      if (state.fx.shake > 0) state.fx.shake = Math.max(0, state.fx.shake - dt * 22);
      ctx.save();
      ctx.scale(state.zoom, state.zoom);
      const shx = state.fx.shake > 0 ? (Math.random() - 0.5) * state.fx.shake : 0;
      const shy = state.fx.shake > 0 ? (Math.random() - 0.5) * state.fx.shake : 0;
      ctx.translate(
        -(state.camera.x - canvas.width / (2 * state.zoom)) + shx,
        -(state.camera.y - canvas.height / (2 * state.zoom)) + shy
      );
      const vis = drawTerrain(t);
      drawTerritories();
      drawEntities(t, vis);
      drawOverlays(t);
      drawFx(t, dt);
      ctx.restore();
      drawMinimap();
    }
    requestAnimationFrame(loop);
  }

  // ------------------------------------------------------------ rendu juice

  /* Particules et textes flottants, en coordonnées monde. */
  function drawFx(t, dt) {
    // particules
    const parts = state.fx.parts;
    for (let i = parts.length - 1; i >= 0; i--) {
      const p = parts[i];
      p.life += dt * 1000;
      if (p.life >= p.maxLife) { parts.splice(i, 1); continue; }
      p.vy += p.g * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      ctx.globalAlpha = Math.max(0, 1 - p.life / p.maxLife);
      ctx.fillStyle = p.color;
      ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
    }
    ctx.globalAlpha = 1;

    // textes flottants (montent puis s'estompent)
    ctx.font = '8px "Press Start 2P", monospace';
    ctx.textAlign = 'center';
    const floats = state.fx.floats;
    for (let i = floats.length - 1; i >= 0; i--) {
      const f = floats[i];
      const age = t - f.t0;
      if (age >= f.life) { floats.splice(i, 1); continue; }
      const k = age / f.life;
      const y = f.y - 22 * k;
      ctx.globalAlpha = k < 0.7 ? 1 : Math.max(0, 1 - (k - 0.7) / 0.3);
      const hasTxt = f.txt && f.txt.length > 0;
      if (f.icon && f.icon.img && f.icon.img.complete) {
        ctx.drawImage(f.icon.img, hasTxt ? f.x - 16 : f.x - 6, y - 11, 12, 12);
      }
      if (hasTxt) {
        ctx.lineWidth = 3;
        ctx.strokeStyle = 'rgba(20,14,8,0.85)';
        ctx.strokeText(f.txt, f.x + 2, y);
        ctx.fillStyle = f.color;
        ctx.fillText(f.txt, f.x + 2, y);
      }
    }
    ctx.globalAlpha = 1;
    ctx.textAlign = 'left';
  }

  // ------------------------------------------------------------ démarrage

  // les assets Twemoji doivent être chargés avant le premier rendu
  function start() {
    bindUi();
    RLnet.connect();
    requestAnimationFrame(loop);
  }

  RLSPR.build().then(start).catch((e) => {
    console.error('Chargement des assets :', e);
    start();   // les tuiles procédurales restent jouables
  });

})();
