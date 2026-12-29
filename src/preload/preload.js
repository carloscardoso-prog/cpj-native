const { ipcRenderer } = require('electron');
const fs = require('fs');
const path = require('path');

// Device secret: the server binds the account to the secret sent on the FIRST
// login and requires the same one afterwards. If no secret.txt exists next to
// the exe, we generate a random 32-char one (like the Rust PoC) and persist it
// — zero setup for the end user. An existing file (account already bound) is
// reused as-is.
// Renderer não tem `app` do electron; detecta o build empacotado pelo asar
// e resolve secret.txt ao lado do exe (portable do electron-builder).
const exeDir = process.env.PORTABLE_EXECUTABLE_DIR || path.dirname(process.execPath);
const SECRET_PATH = process.env.CPJ_SECRET
  || (__dirname.includes('app.asar')
    ? path.join(exeDir, 'secret.txt')
    : path.join(__dirname, '..', '..', '..', 'cpj-native', 'secret.txt'));

function genSecret(n = 32) {
  const CH = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const bytes = require('crypto').randomBytes(n);
  let out = '';
  for (let i = 0; i < n; i++) out += CH[bytes[i] % 62];
  return out;
}

try {
  let secret = '';
  try {
    secret = fs.readFileSync(SECRET_PATH, 'utf8').trim();
  } catch {
    // First run: create the secret next to the exe so it survives restarts.
    secret = genSecret();
    try { fs.writeFileSync(SECRET_PATH, secret); } catch { /* read-only dir */ }
  }
  if (secret && localStorage.getItem('secret') !== secret) {
    localStorage.setItem('secret', secret);
  }
} catch { /* secret best-effort */ }

// Cursor custom do usuário (arquivo .cur) como data URL, usável em CSS/DOM
// a partir de uma página https.
try {
  const cur = fs.readFileSync(path.join(__dirname, '..', '1 Normal.cur'));
  window.__cpjCursorDataUrl = 'data:image/x-win-cur;base64,' + cur.toString('base64');
} catch { /* cursor opcional */ }

// Controlled bridge between the Yukon client (page world) and the shell.
// contextIsolation is off, so this lands on the page's window directly.
window.cpjNative = {
  getConfig: () => ipcRenderer.invoke('cpj:get-config'),
  setConfig: (patch) => ipcRenderer.invoke('cpj:set-config', patch),
  getCredentials: () => ipcRenderer.invoke('cpj:get-credentials'),
  setFullscreen: (value) => ipcRenderer.invoke('cpj:fullscreen', value),
};

// Patches (auto-login etc.) run in the page world so they can reach Phaser.
// CPJ_NO_AUTOLOGIN=1 leaves the client parked on the Login scene.
require('../patches/ws-sniffer');
if (!process.env.CPJ_NO_AUTOLOGIN) {
  require('../patches/autologin');
  require('../patches/direct-launch');
}

// InputSystem: gamepad adapter -> mapper -> client bridge.
require('../input');

// Capture the Phaser Game instance the bundle creates. Phaser 4 no longer
// exposes a GAMES registry, so hook the global assignment before page scripts
// run and wrap Phaser.Game to record the instance.
{
  let _phaser;
  Object.defineProperty(window, 'Phaser', {
    configurable: true,
    get: () => _phaser,
    set: (v) => {
      _phaser = v;
      const NativeGame = v.Game;
      if (NativeGame) {
        v.Game = class extends NativeGame {
          constructor(...args) {
            super(...args);
            window.__cpjGame = this;
          }
        };
      }
    },
  });
}

// nodeIntegration exposes module/exports/require on the page global scope.
// UMD libs loaded by the page (webfont.js etc.) then take the CommonJS branch
// and never set their browser global. Drop them so page scripts behave like
// they do in a plain browser.
try {
  delete window.module;
  delete window.exports;
  delete window.require;
} catch { /* ignore */ }