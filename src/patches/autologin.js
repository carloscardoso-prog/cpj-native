/**
 * Auto-login patch.
 *
 * Drives the Yukon client's own scene flow without touching the bundle:
 *   Start scene  -> trigger onStartClick() (or coordinate-click the start button)
 *   Login scene  -> fill the real DOM <input> elements and submit via Enter
 *
 * Uses window.Phaser (global build) when reachable; falls back to pure DOM
 * polling + canvas coordinate clicks so it works even if Phaser.GAMES is gone.
 */
(() => {
  const log = (...args) => console.log('[cpj-native:autologin]', ...args);
  const CANVAS_W = 1520;
  const CANVAS_H = 960;
  // Start scene "start" button position (canvas space)
  const START_BUTTON = { x: 760, y: 826 };

  let submitted = false;
  let submittedAt = 0;
  let submitCount = 0;
  let startClicked = false;
  let startClickedAt = 0;
  let loginDone = false;
  let penguinSubmittedAt = 0;
  let serverClickedAt = 0;
  let serverDbg = false;
  let unknownLogged = false;
  let attempts = 0;
  const MAX_ATTEMPTS = 240; // ~2 min at 500ms

  function getGame() {
    if (window.__cpjGame) return window.__cpjGame;
    const P = window.Phaser;
    if (P && Array.isArray(P.GAMES) && P.GAMES.length) return P.GAMES[P.GAMES.length - 1];
    return null;
  }

  function setNativeValue(input, value) {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function pressEnter(input) {
    const ev = new KeyboardEvent('keydown', {
      key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true,
    });
    input.dispatchEvent(ev);
    // Also hit window in case the scene-level keyboard handler is the one listening.
    window.dispatchEvent(new KeyboardEvent('keydown', {
      key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true,
    }));
  }

  function findInputs() {
    const root = document.querySelector('#game') || document;
    // Stale scene instances leave hidden inputs behind; only visible ones count.
    const visible = (el) => el && el.offsetParent !== null;
    const user = Array.from(root.querySelectorAll('input[type="text"]')).find(visible);
    const pass = Array.from(root.querySelectorAll('input[type="password"]')).find(visible);
    return { user, pass };
  }

  function dumpInputs(tag) {
    const root = document.querySelector('#game') || document;
    const all = Array.from(root.querySelectorAll('input'));
    log(tag, JSON.stringify(all.map((i) => ({
      type: i.type,
      value: i.value,
      x: Math.round(i.getBoundingClientRect().x),
      y: Math.round(i.getBoundingClientRect().y),
      visible: i.offsetParent !== null,
    }))));
  }

  function fillLoginForm(creds) {
    const { user, pass } = findInputs();
    if (!user || !pass) return false;
    dumpInputs('before-fill');
    setNativeValue(user, creds.username);
    setNativeValue(pass, creds.password);
    dumpInputs('after-fill');
    pressEnter(pass);
    log('submitted with user=', JSON.stringify(user.value), 'pass len=', pass.value.length);
    return true;
  }

  function clickCanvasPoint(x, y) {
    const canvas = document.querySelector('#game canvas');
    if (!canvas) return false;
    const rect = canvas.getBoundingClientRect();
    const clientX = rect.left + (x / CANVAS_W) * rect.width;
    const clientY = rect.top + (y / CANVAS_H) * rect.height;
    const opts = { bubbles: true, cancelable: true, clientX, clientY, button: 0, pointerId: 1, isPrimary: true };
    for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
      const Ctor = type.startsWith('pointer') ? PointerEvent : MouseEvent;
      canvas.dispatchEvent(new Ctor(type, opts));
    }
    log('coordinate-clicked canvas at', x, y);
    return true;
  }

  async function tick() {
    attempts++;
    if (attempts > MAX_ATTEMPTS) {
      log('giving up after', MAX_ATTEMPTS, 'attempts');
      return;
    }

    const creds = attempts === 1 ? await window.cpjNative.getCredentials() : cachedCreds;
    if (attempts === 1) cachedCreds = creds;
    if (!creds) return;

    const game = getGame();

    if (game && game.scene) {
      const mgr = game.scene;
      try {
        if (mgr.isActive('Main')) {
          if (!loginDone) {
            loginDone = true;
            log('in-game, auto-login done');
          }
          return;
        }
        if (mgr.isActive('PenguinSelect')) {
          // Saved penguins: pick the first one.
          try {
            const saved = JSON.parse(localStorage.getItem('saved_penguins') || '[]');
            const scene = mgr.getScene('PenguinSelect');
            if (scene && saved.length) scene.onPenguinClick(saved[0]);
          } catch (err) {
            log('penguin select error:', err.message);
          }
          return;
        }
        if (mgr.isActive('Servers')) {
          // Click the Zipline server row (callback closes over world/key).
          // Server rows live inside nested containers, so walk the tree.
          const scene = mgr.getScene('Servers');
          const rows = [];
          (function collect(list) {
            for (const o of list || []) {
              if (o.button && typeof o.button.callback === 'function') rows.push(o);
              if (o.list && o.list.length) collect(o.list);
            }
          })(scene ? scene.children.list : []);
          if (!serverDbg) {
            serverDbg = true;
            log('servers scene: rows=', rows.length,
              'names=', JSON.stringify(rows.map((r) => r.name && r.name.text)),
              'activeScenes=', JSON.stringify(mgr.getScenes(true).filter((s) => s.scene.isActive()).map((s) => s.scene.key)));
          }
          // Prefer the server named in cpj-credentials.json ("server" field);
          // fall back to Zipline, then the first row.
          const want = (creds.server || 'Zipline').toLowerCase();
          const row = rows.find((r) => r.name && r.name.text.toLowerCase() === want)
            || rows.find((r) => r.name && r.name.text === 'Zipline')
            || rows[0];
          if (row && !serverClickedAt) {
            serverClickedAt = Date.now();
            log('server row clicked:', row.name && row.name.text);
            row.button.callback();
          }
          return;
        }
        if (mgr.isActive('PenguinLogin')) {
          // Only a password field here; fill and submit.
          const { pass } = findInputs();
          if (pass && (!penguinSubmittedAt || Date.now() - penguinSubmittedAt > 8000)) {
            penguinSubmittedAt = Date.now();
            setNativeValue(pass, creds.password);
            pressEnter(pass);
            log('penguin login submitted');
          }
          return;
        }
        if (mgr.isActive('Login')) {
          // Retry a few times: server errors kick us back here.
          if (!submitted || (Date.now() - submittedAt > 8000 && submitCount < 3)) {
            submitCount++;
            submittedAt = Date.now();
            submitted = fillLoginForm(creds);
          }
          return;
        }
        if (mgr.isActive('Start') && (!startClicked || Date.now() - startClickedAt > 10000)) {
          startClicked = true;
          startClickedAt = Date.now();
          const scene = mgr.getScene('Start');
          if (scene && typeof scene.onStartClick === 'function') {
            scene.onStartClick();
            log('Start scene: onStartClick() invoked');
          } else {
            clickCanvasPoint(START_BUTTON.x, START_BUTTON.y);
          }
          return;
        }
        // No branch matched: log active scenes once.
        if (!unknownLogged) {
          unknownLogged = true;
          const act = mgr.getScenes(true).filter((s) => s.scene.isActive()).map((s) => s.scene.key);
          log('unmatched active scenes:', JSON.stringify(act));
        }
      } catch (err) {
        log('scene tick error:', err.message);
      }
      return;
    }

    // Fallback: no Phaser global reachable. Pure DOM.
    const { user, pass } = findInputs();
    if (user && pass) {
      loginDone = true;
      if (!submitted || (Date.now() - submittedAt > 8000 && submitCount < 3)) {
        submitCount++;
        submittedAt = Date.now();
        submitted = fillLoginForm(creds);
      }
      return;
    }
    const canvas = document.querySelector('#game canvas');
    if (canvas && !loginDone && attempts > 16 && (!startClicked || Date.now() - startClickedAt > 10000)) {
      startClicked = true;
      startClickedAt = Date.now();
      clickCanvasPoint(START_BUTTON.x, START_BUTTON.y);
    }
  }

  let cachedCreds = null;

  // Preload runs before page scripts; wait for DOM then poll.
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => setInterval(tick, 500));
  } else {
    setInterval(tick, 500);
  }
})();