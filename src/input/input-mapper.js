/**
 * InputMapper — layout de gamepad do CPJ Native (Xbox standard):
 *
 *   Y(3)  -> chat: abre o input (TAB) + teclado virtual
 *   X(2)  -> bola de neve: 1º press arma a mira (T), 2º press joga
 *   B(1)  -> sentar/levantar no chão (send_sit)
 *   A(0)  -> clique no cursor virtual (UI / andar até o cursor)
 *   Start(9) -> mapa (widget Map)
 *   Select(8) -> card de perfil do penguin
 *   LB(4)/RB(5) -> alterna modo mouse:
 *       lig: sticks/d-pad movem só o cursor (UI); A clica
 *       des: sticks/d-pad movem o cursor e ao soltar andam até ele
 *   RT(7)+LT(6) juntos -> som de peido (emote 19 "toot")
 *   Stick esquerdo(0,1) + D-pad(12-15) -> cursor/movimento
 *   Stick direito(2,3) -> cursor p/ UI/menus
 */
(() => {
  const gamepad = window.__cpjGamepad;

  const BTN = {
    A: 0, B: 1, X: 2, Y: 3,
    LB: 4, RB: 5, LT: 6, RT: 7,
    Select: 8, Start: 9,
    Up: 12, Down: 13, Left: 14, Right: 15,
  };

  const listeners = { action: [], move: [], stick: [] };

  function emit(type, payload) {
    for (const fn of listeners[type]) {
      try { fn(payload); } catch (err) { console.error('[input-mapper]', err); }
    }
  }

  // --- estado de sticks/d-pad como vetor de cursor -------------
  const dirs = { up: false, down: false, left: false, right: false };
  let lx = 0; // stick esquerdo
  let ly = 0;
  let rx = 0; // stick direito
  let ry = 0;

  function pushStick() {
    let dx = (dirs.right ? 1 : 0) - (dirs.left ? 1 : 0) + lx;
    let dy = (dirs.down ? 1 : 0) - (dirs.up ? 1 : 0) + ly;
    const len = Math.hypot(dx, dy);
    if (len > 1) { dx /= len; dy /= len; }
    emit('stick', { source: 'left', dx, dy });
  }

  function pushRightStick() {
    emit('stick', { source: 'right', dx: rx, dy: ry });
  }

  // --- modo mouse (LB desliga / RB liga e acelera) ---------------
  let mouseSpeed = 1; // 1x..5x

  // --- chord RT+LT: peido ---------------------------------------
  let rtHeld = false;
  let ltHeld = false;
  let fartFired = false;

  function updateChord() {
    if (rtHeld && ltHeld && !fartFired) {
      fartFired = true;
      emit('action', { action: 'fart' });
    }
    if (!rtHeld || !ltHeld) fartFired = false;
  }

  // --- sequências ----------------------------------------------
  gamepad.on('press', ({ button }) => {
    switch (button) {
      case BTN.A: emit('action', { action: 'click' }); break;
      case BTN.B: emit('action', { action: 'sit' }); break;
      case BTN.X: emit('action', { action: 'snowball' }); break;
      case BTN.Y: emit('action', { action: 'chat' }); break;
      case BTN.Start: emit('action', { action: 'map' }); break;
      case BTN.Select: emit('action', { action: 'profile' }); break;
      case BTN.LB: emit('action', { action: 'mouseOff' }); break;
      case BTN.RB: emit('action', { action: 'mouseToggle' }); break;
      case BTN.Up: dirs.up = true; pushStick(); break;
      case BTN.Down: dirs.down = true; pushStick(); break;
      case BTN.Left: dirs.left = true; pushStick(); break;
      case BTN.Right: dirs.right = true; pushStick(); break;
      case BTN.RT: rtHeld = true; updateChord(); break;
      case BTN.LT: ltHeld = true; updateChord(); break;
      default: break;
    }
  });

  gamepad.on('release', ({ button }) => {
    switch (button) {
      case BTN.Up: dirs.up = false; pushStick(); break;
      case BTN.Down: dirs.down = false; pushStick(); break;
      case BTN.Left: dirs.left = false; pushStick(); break;
      case BTN.Right: dirs.right = false; pushStick(); break;
      case BTN.RT: rtHeld = false; updateChord(); break;
      case BTN.LT: ltHeld = false; updateChord(); break;
      default: break;
    }
  });

  gamepad.on('axis', ({ axis, value }) => {
    if (axis === 0) { lx = value; pushStick(); }
    else if (axis === 1) { ly = value; pushStick(); }
    else if (axis === 2) { rx = value; pushRightStick(); }
    else if (axis === 3) { ry = value; pushRightStick(); }
  });

  window.__cpjInputMapper = {
    on(type, fn) { listeners[type].push(fn); },
    off(type, fn) {
      const arr = listeners[type];
      const i = arr.indexOf(fn);
      if (i >= 0) arr.splice(i, 1);
    },
  };
})();