console.log('[cpj-native] main.js loading');
const { app, BrowserWindow, Menu, ipcMain, session, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const config = require('./config');

const LIVE_URL = 'https://play.cpjourney.net/';

// Credentials live outside the app dir. Packaged builds look next to the exe
// (and in the portable's real dir); dev runs use the repo root.
// Never logged, never committed.
const CRED_CANDIDATES = [
  process.env.CPJ_CREDENTIALS,
  process.env.PORTABLE_EXECUTABLE_DIR && require('path').join(process.env.PORTABLE_EXECUTABLE_DIR, 'cpj-credentials.json'),
  app.isPackaged && require('path').join(require('path').dirname(app.getPath('exe')), 'cpj-credentials.json'),
  app.isPackaged && require('path').join(require('path').dirname(app.getPath('exe')), '..', 'cpj-credentials.json'),
  // Some users edit the bundled example file in place — accept it too.
  process.env.PORTABLE_EXECUTABLE_DIR && require('path').join(process.env.PORTABLE_EXECUTABLE_DIR, 'cpj-credentials.example.json'),
  app.isPackaged && require('path').join(require('path').dirname(app.getPath('exe')), 'cpj-credentials.example.json'),
  !app.isPackaged && require('path').join(__dirname, '..', '..', '..', 'cpj-credentials.json'),
].filter(Boolean);
const CREDENTIALS_PATH = CRED_CANDIDATES.find((p) => { try { fs.accessSync(p); return true; } catch (e) { return false; } })
  || CRED_CANDIDATES[0];

const GITHUB_URL = 'https://github.com/carloscardoso-prog';

let headerHidden = false;
function toggleHeader() {
  if (!mainWindow) return;
  headerHidden = !headerHidden;
  mainWindow.setAutoHideMenuBar(headerHidden);
  mainWindow.setMenuBarVisibility(!headerHidden);
}

function buildMenu() {
  const template = [{
    label: 'Help',
    submenu: [
      { label: 'Hide Header', accelerator: 'CmdOrCtrl+H', click: toggleHeader },
      { type: 'separator' },
      { label: 'About Us', click: () => shell.openExternal(GITHUB_URL) },
    ],
  }];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

let mainWindow = null;

// When launched with a filtered/closed stdout pipe (e.g. `| Select-String`),
// writes fail with EPIPE. Keep the app alive instead of crashing.
process.stdout.on('error', (err) => { if (err && err.code === 'EPIPE') { /* ignore */ } });
process.stderr.on('error', (err) => { if (err && err.code === 'EPIPE') { /* ignore */ } });
process.on('uncaughtException', (err) => {
  if (err && err.code === 'EPIPE') return;
  console.error('[cpj-native] uncaught:', err);
});

// Hide the website chrome (header/footer/banners) and let the game fill the window.
const SHELL_CSS = `
  html, body { margin: 0 !important; padding: 0 !important; background: #000 !important; overflow: hidden !important; }
  #section-header, #section-footer, #affiliate-header, .jj-wrapper, #jj-banner-wrapper,
  .github-corner, .page > nav { display: none !important; }
  #page { width: 100% !important; max-width: none !important; margin: 0 !important; padding: 0 !important; }
  #game-fullscreen-div { width: 100% !important; height: 100% !important; margin: 0 !important; }
  #game { width: 100% !important; height: 100% !important; }
  /* Full-bleed: estica o canvas pra eliminar as barras pretas de letterbox. */
  #game canvas { width: 100% !important; height: 100% !important; margin: 0 !important; }
  /* Mouse nativo escondido — o bridge desenha um cursor customizado. */
  * { cursor: none !important; }
  /* Inputs do client (login/chat): a caixa branca começa ~40px à direita da
     borda esquerda do input DOM, então o texto precisa desse recuo. */
  input { padding: 6px 10px 6px 46px !important; }
`;

const LOG_FILE = path.join(process.env.TEMP || '.', 'cpj-page.log');
function pageLog(line) {
  try { fs.appendFileSync(LOG_FILE, line + '\n'); } catch { /* ignore */ }
}

function readCredentials() {
  try {
    // Strip UTF-8 BOM — Notepad-saved JSON files start with one and
    // JSON.parse chokes on it, silently killing autologin.
    const raw = fs.readFileSync(CREDENTIALS_PATH, 'utf8').replace(/^\uFEFF/, '');
    const creds = JSON.parse(raw);
    try {
      fs.appendFileSync(require('path').join(require('os').tmpdir(), 'cpj-main.log'),
        new Date().toISOString() + ' credentials loaded from ' + CREDENTIALS_PATH + '\n');
    } catch { /* ignore */ }
    return creds;
  } catch (err) {
    const msg = '[cpj-native] credentials unavailable: ' + err.message + ' (looked in: ' + CREDENTIALS_PATH + ')';
    console.error(msg);
    try {
      fs.appendFileSync(require('path').join(require('os').tmpdir(), 'cpj-main.log'),
        new Date().toISOString() + ' ' + msg + '\n');
    } catch (e) { /* ignore */ }
    return null;
  }
}

function createWindow() {
  const cfg = config.get();

  mainWindow = new BrowserWindow({
    width: cfg.width,
    height: cfg.height,
    minWidth: 1024,
    minHeight: 640,
    backgroundColor: '#000000',
    show: false,
    title: 'CPJ Native',
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'preload.js'),
      contextIsolation: false,
      nodeIntegration: true,
      // Game needs hardware GL; keep defaults otherwise.
      spellcheck: false,
    },
  });

  mainWindow.once('ready-to-show', () => mainWindow.show());

  const applyShell = () => mainWindow.webContents.insertCSS(SHELL_CSS).catch(() => {});
  mainWindow.webContents.on('dom-ready', applyShell);
  mainWindow.webContents.on('did-finish-load', applyShell);

  mainWindow.webContents.on('console-message', (_e, level, message, line, sourceId) => {
    const tag = ['VERBOSE', 'INFO', 'WARN', 'ERROR'][level] || 'LOG';
    try {
      console.log(`[page:${tag}] ${message} (${sourceId}:${line})`);
    } catch { /* stdout pipe closed (e.g. filtered shell) — keep running */ }
    if (tag !== 'VERBOSE') pageLog(`[${tag}] ${message}`);
  });

  mainWindow.webContents.on('render-process-gone', (_e, details) => {
    console.error('[cpj-native] renderer gone:', details.reason);
  });

  mainWindow.webContents.on('did-fail-load', (_e, code, desc, url) => {
    console.error('[cpj-native] failed load:', code, desc, url);
  });

  mainWindow.webContents.on('before-input-event', (_e, input) => {
    if (input.type === 'keyDown' && input.key === 'F11') {
      mainWindow.setFullScreen(!mainWindow.isFullScreen());
    }
  });

  mainWindow.loadURL(LIVE_URL);

  mainWindow.on('closed', () => { mainWindow = null; });
}

ipcMain.handle('cpj:get-config', () => config.get());
ipcMain.handle('cpj:set-config', (_e, patch) => config.save(patch));
ipcMain.handle('cpj:get-credentials', () => readCredentials());
ipcMain.handle('cpj:fullscreen', (_e, value) => {
  if (mainWindow) mainWindow.setFullScreen(value);
  return mainWindow ? mainWindow.isFullScreen() : false;
});

const gotLock = app.requestSingleInstanceLock();
console.log('[cpj-native] single-instance lock:', gotLock);
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    buildMenu();
    // Headless-ish validation mode: electron . --screenshot <path> [delayMs]
    const args = process.argv.slice(2);
    const shotIdx = args.indexOf('--screenshot');
    if (shotIdx !== -1) {
      const outPath = args[shotIdx + 1];
      const delay = parseInt(args[shotIdx + 2], 10) || 25000;
      createWindow();
      setTimeout(async () => {
        try {
          const dbg = await mainWindow.webContents.executeJavaScript(
            `JSON.stringify({ inputs: Array.from(document.querySelectorAll('input, iframe')).map(i => { const r = i.getBoundingClientRect(); return { tag: i.tagName, id: i.id, x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), src: i.src || '' }; }).filter(i => i.w > 0), webfont: typeof window.WebFont, phaser: typeof window.Phaser, ls: Object.fromEntries(Object.entries(localStorage)), scripts: Array.from(document.scripts).map(s => s.src).filter(Boolean) })`
          );
          console.log('[cpj-native] debug:', dbg);
        } catch (err) {
          console.error('[cpj-native] debug failed:', err.message);
        }
        if (typeof mainWindow.webContents.executeJavaScript === 'function') {
          try {
            const st = await mainWindow.webContents.executeJavaScript('window.__cpjDbgSelfTest && window.__cpjDbgSelfTest()');
            console.log('[cpj-native] selftest:', st);
          } catch (err) {
            console.error('[cpj-native] selftest failed:', err.message);
          }
        }
        // With CPJ_NO_AUTOLOGIN the client sits on the Start scene; click the
        // "Login" button so the screenshot shows the login form.
        if (process.env.CPJ_NO_AUTOLOGIN) {
          try {
            await mainWindow.webContents.executeJavaScript(`(() => {
              const c = document.querySelector('canvas');
              const r = c.getBoundingClientRect();
              const x = r.x + (909 / 1504) * r.width, y = r.y + (784 / 895) * r.height;
              const opts = { clientX: x, clientY: y, bubbles: true };
              c.dispatchEvent(new MouseEvent('mousemove', opts));
              c.dispatchEvent(new MouseEvent('mousedown', opts));
              c.dispatchEvent(new MouseEvent('mouseup', opts));
              return 'clicked login';
            })()`);
            await new Promise(r => setTimeout(r, 5000));
            const focusRes = await mainWindow.webContents.executeJavaScript(`(() => {
              const el = Array.from(document.querySelectorAll('input')).find(i => i.getBoundingClientRect().width > 0 && i.type === 'text');
              if (!el) return 'no input';
              el.focus();
              return 'focused';
            })()`);
            console.log('[cpj-native] login input:', focusRes);
            mainWindow.webContents.insertText('SteamDeck');
            const valRes = await mainWindow.webContents.executeJavaScript(`(() => {
              const el = document.activeElement;
              return el ? el.tagName + ':' + JSON.stringify(el.value) : 'no active';
            })()`);
            console.log('[cpj-native] after insert:', valRes);
            const stRes = await mainWindow.webContents.executeJavaScript(`(() => {
              const el = document.activeElement;
              const r = el.getBoundingClientRect();
              const cs = getComputedStyle(el);
              return JSON.stringify({ rect: [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)], color: cs.color, fs: cs.fontSize, pad: cs.padding, transform: cs.transform, visible: cs.visibility, opacity: cs.opacity, display: cs.display });
            })()`);
            console.log('[cpj-native] input styles:', stRes);
            const htmlRes = await mainWindow.webContents.executeJavaScript(`(() => {
              let n = document.activeElement; const chain = [];
              while (n && n !== document.body) { const cs = getComputedStyle(n); chain.push({ tag: n.tagName, id: n.id, cls: (n.className||'').toString().slice(0,40), z: cs.zIndex, pos: cs.position, vis: cs.visibility, op: cs.opacity, tr: cs.transform.slice(0,60) }); n = n.parentElement; }
              return JSON.stringify(chain);
            })()`);
            console.log('[cpj-native] dom chain:', htmlRes);
            await new Promise(r => setTimeout(r, 800));
          } catch (err) {
            console.error('[cpj-native] login click failed:', err.message);
          }
        }
        try {
          const image = await mainWindow.webContents.capturePage();
          fs.writeFileSync(outPath, image.toPNG());
          console.log('[cpj-native] screenshot saved:', outPath);
        } catch (err) {
          console.error('[cpj-native] screenshot failed:', err);
        }
        app.quit();
      }, delay);
      return;
    }

    createWindow();
    console.log('[cpj-native] window created');

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('window-all-closed', () => app.quit());
}