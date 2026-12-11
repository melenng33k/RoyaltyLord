'use strict';

/*
 * Client réseau : deux transports au choix.
 *  - Multi : WebSocket vers un serveur RoyaltyLord (node server/index.js),
 *    avec reconnexion automatique.
 *  - Solo  : moteur de jeu embarqué (js/engine.js) — permet de jouer
 *    sans serveur, notamment sur GitHub Pages.
 * Au chargement, on tente d'abord le serveur sur le même hôte ; s'il ne
 * répond pas (site statique type GitHub Pages), le jeu bascule tout seul
 * en mode solo. L'adresse d'un serveur distant peut être saisie depuis
 * la page « Multijoueur » du menu.
 */
(function () {

  const RLnet = {
    ws: null,
    connected: false,
    mode: null,            // 'multi' | 'solo'
    onMessage: null,
    onOpen: null,
    onClose: null,
    _retryDelay: 800,
    _manualClose: false,
    _probing: false,       // détection automatique serveur / site statique
    _probeTimer: null,
    _multiUrl: null,
    _everOpened: false
  };
  window.RLnet = RLnet;

  function emitOpen() {
    RLnet.connected = true;
    if (RLnet.onOpen) RLnet.onOpen();
  }

  function emitMessage(str) {
    let m;
    try { m = JSON.parse(str); } catch (err) { return; }
    if (RLnet.onMessage) RLnet.onMessage(m);
  }

  // ---------------------------------------------------------- multijoueur

  function defaultServerUrl() {
    if (location.protocol !== 'http:' && location.protocol !== 'https:') return null;
    // GitHub Pages et les hébergeurs statiques ne font tourner aucun
    // serveur de jeu : direction le mode solo, sans même essayer.
    if (location.hostname === 'github.io' || location.hostname.endsWith('.github.io')) return null;
    return (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host;
  }

  function connectMulti(url) {
    RLnet._manualClose = false;
    RLnet._multiUrl = url;
    let ws;
    try {
      ws = new WebSocket(url);
    } catch (e) {
      if (RLnet.onClose) RLnet.onClose();
      return;
    }
    RLnet.ws = ws;
    RLnet.mode = 'multi';
    ws.onopen = () => {
      RLnet.connected = true;
      RLnet._everOpened = true;
      RLnet._retryDelay = 800;
      RLnet._probing = false;
      clearTimeout(RLnet._probeTimer);
      if (RLnet.onOpen) RLnet.onOpen();
    };
    ws.onmessage = (e) => emitMessage(e.data);
    ws.onclose = () => {
      const wasConnected = RLnet.connected;
      RLnet.connected = false;
      if (RLnet._manualClose) return;
      // aucun serveur sur cet hôte (GitHub Pages...) -> mode solo
      if (RLnet._probing) {
        RLnet._probing = false;
        clearTimeout(RLnet._probeTimer);
        startSolo();
        return;
      }
      if (RLnet.onClose) RLnet.onClose();
      // reconnexion automatique (serveur tombé en pleine partie)
      if (RLnet._everOpened && wasConnected) {
        setTimeout(() => connectMulti(RLnet._multiUrl), RLnet._retryDelay);
        RLnet._retryDelay = Math.min(RLnet._retryDelay * 1.6, 6000);
      }
    };
    ws.onerror = () => {
      try { ws.close(); } catch (err) { /* ignore */ }
    };
  }

  function startMulti(url) {
    stopTransport();
    RLnet._everOpened = false;
    connectMulti(url);
  }

  // ---------------------------------------------------------- solo

  function startSolo() {
    if (RLnet.mode === 'solo' && RLnet.ws) return;
    stopTransport();
    RLnet.mode = 'solo';
    const sock = window.RLEngine.createLocalSocket({
      onopen: emitOpen,
      onmessage: emitMessage
    });
    RLnet.ws = sock;
    sock.open();
  }

  function stopTransport() {
    RLnet._manualClose = true;
    RLnet._probing = false;
    clearTimeout(RLnet._probeTimer);
    if (RLnet.ws) {
      try { RLnet.ws.close(); } catch (e) { /* ignore */ }
      RLnet.ws = null;
    }
    RLnet.connected = false;
  }

  // ---------------------------------------------------------- démarrage

  function connect() {
    RLnet._manualClose = false;
    RLnet.mode = null;
    const url = defaultServerUrl();
    if (!url) { startSolo(); return; }
    RLnet._probing = true;
    RLnet._everOpened = false;
    connectMulti(url);
    // si le serveur ne répond pas sous 1,5 s, on considère le site statique
    RLnet._probeTimer = setTimeout(() => {
      if (RLnet._probing && !RLnet.connected) {
        const ws = RLnet.ws;
        try { if (ws) ws.close(); } catch (e) { /* ignore */ }
      }
    }, 1500);
  }

  function send(obj) {
    if (RLnet.ws && RLnet.ws.readyState === 1) {
      RLnet.ws.send(JSON.stringify(obj));
      return true;
    }
    return false;
  }

  RLnet.connect = connect;
  RLnet.startMulti = startMulti;
  RLnet.startSolo = startSolo;
  RLnet.stopTransport = stopTransport;
  RLnet.send = send;
})();
