'use strict';

/*
 * Mini implémentation WebSocket (RFC 6455) - zéro dépendance.
 * Supporte : handshake, frames texte/binaires, masque client->serveur,
 * ping/pong, fermeture et fragmentation basique des messages.
 */

const crypto = require('crypto');
const EventEmitter = require('events');

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_MESSAGE = 512 * 1024; // 512 Ko max par message

class WsConnection extends EventEmitter {
  constructor(socket) {
    super();
    this.socket = socket;
    this.alive = true;
    this.buffer = Buffer.alloc(0);
    this._fragOpcode = null;
    this._fragBuf = null;
    socket.setNoDelay(true);
    socket.on('data', (d) => this._onData(d));
    socket.on('error', () => this._close());
    socket.on('close', () => this._close());
    socket.on('end', () => this._close());
  }

  _close() {
    if (!this.alive) return;
    this.alive = false;
    try { this.socket.destroy(); } catch (e) { /* ignore */ }
    this.emit('close');
  }

  _onData(data) {
    if (!this.alive) return;
    this.buffer = Buffer.concat([this.buffer, data]);
    // évite une mémoire infinie si un client envoie n'importe quoi
    if (this.buffer.length > 4 * 1024 * 1024) { this._close(); return; }
    let guard = 0;
    while (guard++ < 500) {
      const frame = this._readFrame();
      if (!frame) break;
      this._handleFrame(frame);
      if (!this.alive) break;
    }
  }

  _handleFrame(frame) {
    switch (frame.opcode) {
      case 0x0: { // continuation
        if (this._fragBuf) {
          this._fragBuf.push(frame.payload);
          if (frame.fin) {
            const full = Buffer.concat(this._fragBuf);
            const op = this._fragOpcode;
            this._fragOpcode = null;
            this._fragBuf = null;
            if (op === 0x1) this.emit('message', full.toString('utf8'));
          }
        }
        break;
      }
      case 0x1: // texte
      case 0x2: { // binaire
        if (!frame.fin) {
          this._fragOpcode = frame.opcode;
          this._fragBuf = [frame.payload];
          break;
        }
        if (frame.opcode === 0x1) this.emit('message', frame.payload.toString('utf8'));
        break;
      }
      case 0x8: // close
        this._close();
        break;
      case 0x9: // ping -> pong
        this._sendRaw(0xA, frame.payload);
        break;
      case 0xA: // pong
        break;
      default:
        break;
    }
  }

  _readFrame() {
    const buf = this.buffer;
    if (buf.length < 2) return null;
    const first = buf[0];
    const second = buf[1];
    const fin = (first & 0x80) !== 0;
    const opcode = first & 0x0f;
    const masked = (second & 0x80) !== 0;
    let len = second & 0x7f;
    let offset = 2;
    if (len === 126) {
      if (buf.length < 4) return null;
      len = buf.readUInt16BE(2);
      offset = 4;
    } else if (len === 127) {
      if (buf.length < 10) return null;
      const big = buf.readBigUInt64BE(2);
      if (big > BigInt(MAX_MESSAGE)) { this._close(); return null; }
      len = Number(big);
      offset = 10;
    }
    if (len > MAX_MESSAGE) { this._close(); return null; }
    let maskKey = null;
    if (masked) {
      if (buf.length < offset + 4) return null;
      maskKey = buf.subarray(offset, offset + 4);
      offset += 4;
    }
    if (buf.length < offset + len) return null;
    let payload = buf.subarray(offset, offset + len);
    if (masked) {
      payload = Buffer.from(payload); // copie avant de retirer le masque
      for (let i = 0; i < payload.length; i++) payload[i] ^= maskKey[i & 3];
    }
    this.buffer = buf.subarray(offset + len);
    return { fin, opcode, payload };
  }

  _sendRaw(opcode, payload) {
    if (!this.alive) return;
    const len = payload.length;
    let header;
    if (len < 126) {
      header = Buffer.alloc(2);
      header[1] = len;
    } else if (len < 65536) {
      header = Buffer.alloc(4);
      header[1] = 126;
      header.writeUInt16BE(len, 2);
    } else {
      header = Buffer.alloc(10);
      header[1] = 127;
      header.writeBigUInt64BE(BigInt(len), 2);
    }
    header[0] = 0x80 | opcode;
    try {
      this.socket.write(Buffer.concat([header, payload]));
    } catch (e) {
      this._close();
    }
  }

  send(str) {
    this._sendRaw(0x1, Buffer.from(String(str), 'utf8'));
  }

  sendJson(obj) {
    this.send(JSON.stringify(obj));
  }

  ping() {
    this._sendRaw(0x9, Buffer.alloc(0));
  }
}

/**
 * Passe une requête HTTP "upgrade" en connexion WebSocket.
 * Renvoie une WsConnection ou null si la demande est invalide.
 */
function acceptWebSocket(req, socket) {
  const key = req.headers['sec-websocket-key'];
  const upgrade = (req.headers.upgrade || '').toLowerCase();
  if (!key || upgrade !== 'websocket') {
    socket.write('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
    socket.destroy();
    return null;
  }
  const accept = crypto.createHash('sha1').update(key + GUID).digest('base64');
  const headers = [
    'HTTP/1.1 101 Switching Protocols',
    'Upgrade: websocket',
    'Connection: Upgrade',
    'Sec-WebSocket-Accept: ' + accept,
  ];
  socket.write(headers.join('\r\n') + '\r\n\r\n');
  return new WsConnection(socket);
}

module.exports = { acceptWebSocket, WsConnection };
