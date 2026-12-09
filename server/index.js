'use strict';

/*
 * Point d'entree : serveur HTTP (fichiers statiques) + WebSocket pour
 * la synchronisation du jeu. Aucune dependance externe, demarrage :
 *   node server/index.js   (ou : npm start)
 */

const http = require('http');
const fs = require('fs');
const path = require('path');

const { acceptWebSocket } = require('./ws');
const { generateWorld } = require('./world');
const { createGame } = require('./game');

const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, '..', 'public');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2'
};

const world = generateWorld((Math.random() * 0xffffffff) >>> 0);
const game = createGame(world);

// boucle economie + guerre : 1 tick par seconde
setInterval(() => {
  try { game.tick(); } catch (e) { console.error('tick error', e); }
}, 1000);

// diffusion de l'etat : 2 fois par seconde
setInterval(() => {
  try { game.broadcast(); } catch (e) { console.error('broadcast error', e); }
}, 500);

const server = http.createServer((req, res) => {
  let urlPath;
  try {
    urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
  } catch (e) {
    urlPath = '/';
  }
  if (urlPath === '/' || urlPath === '') urlPath = '/index.html';
  const filePath = path.normalize(path.join(PUBLIC_DIR, urlPath));
  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('404 - page introuvable');
      return;
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-cache'
    });
    res.end(data);
  });
});

server.on('upgrade', (req, socket) => {
  const conn = acceptWebSocket(req, socket);
  if (conn) game.handleConnection(conn);
});

server.listen(PORT, () => {
  console.log('==========================================================');
  console.log('  RoyaltyLord - royaume medieval multijoueur en pixel art');
  console.log('  Partie lancee : http://localhost:' + PORT);
  console.log('==========================================================');
});
