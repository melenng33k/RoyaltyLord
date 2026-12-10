'use strict';

/*
 * Client reseau : connexion WebSocket + reconnexion automatique.
 * Les messages sont des objets JSON ; le protocole est defini par
 * server/game.js (welcome, state, error).
 */
(function () {

  const RLnet = {
    ws: null,
    connected: false,
    onMessage: null,
    onOpen: null,
    onClose: null,
    _retryDelay: 800,
    _manualClose: false
  };
  window.RLnet = RLnet;

  function connect() {
    RLnet._manualClose = false;
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    let ws;
    try {
      ws = new WebSocket(proto + '//' + location.host);
    } catch (e) {
      if (RLnet.onClose) RLnet.onClose('Adresse invalide');
      return;
    }
    RLnet.ws = ws;
    ws.onopen = () => {
      RLnet.connected = true;
      RLnet._retryDelay = 800;
      if (RLnet.onOpen) RLnet.onOpen();
    };
    ws.onmessage = (e) => {
      let m;
      try { m = JSON.parse(e.data); } catch (err) { return; }
      if (RLnet.onMessage) RLnet.onMessage(m);
    };
    ws.onclose = () => {
      RLnet.connected = false;
      if (!RLnet._manualClose && RLnet.onClose) RLnet.onClose();
      // reconnexion automatique
      if (!RLnet._manualClose) {
        setTimeout(connect, RLnet._retryDelay);
        RLnet._retryDelay = Math.min(RLnet._retryDelay * 1.6, 6000);
      }
    };
    ws.onerror = () => {
      try { ws.close(); } catch (err) { /* ignore */ }
    };
  }

  function send(obj) {
    if (RLnet.ws && RLnet.ws.readyState === 1) {
      RLnet.ws.send(JSON.stringify(obj));
      return true;
    }
    return false;
  }

  RLnet.connect = connect;
  RLnet.send = send;
})();
