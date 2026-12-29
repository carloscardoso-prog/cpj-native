/**
 * GamepadAdapter — normaliza estado dos gamepads do Chromium.
 *
 * Usa os eventos nativos de gamepad (connectionchange/gamepadconnected/
 * gamepaddisconnected) para detecção e um loop de polling (~60Hz) para
 * estado contínuo (botões com edge-detection, eixos com deadzone).
 *
 * Emite callbacks de ação: 'press'/'release' por botão e 'axis' por eixo.
 */
(() => {
  const DEADZONE = 0.25;
  const listeners = { press: [], release: [], axis: [] };

  let prevButtons = [];
  let prevAxes = [];

  function emit(type, payload) {
    for (const fn of listeners[type]) {
      try { fn(payload); } catch (err) { console.error('[gamepad]', err); }
    }
  }

  function poll() {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    const pad = pads && Array.from(pads).find((p) => p && p.connected);
    if (!pad) return;

    const buttons = pad.buttons.map((b) => b.pressed || b.value > 0.5);
    const axes = pad.axes.map((v) => (Math.abs(v) > DEADZONE ? v : 0));

    for (let i = 0; i < buttons.length; i++) {
      if (buttons[i] && !prevButtons[i]) emit('press', { button: i });
      if (!buttons[i] && prevButtons[i]) emit('release', { button: i });
    }
    for (let i = 0; i < axes.length; i++) {
      if (axes[i] !== prevAxes[i]) emit('axis', { axis: i, value: axes[i] });
    }

    prevButtons = buttons;
    prevAxes = axes;
  }

  function onConnected(e) {
    console.log('[gamepad] connected:', e.gamepad.id);
  }
  function onDisconnected(e) {
    console.log('[gamepad] disconnected:', e.gamepad.id);
    prevButtons = [];
    prevAxes = [];
  }

  window.addEventListener('gamepadconnected', onConnected);
  window.addEventListener('gamepaddisconnected', onDisconnected);

  let timer = null;
  function start() {
    if (timer) return;
    timer = setInterval(poll, 16);
  }
  function stop() {
    clearInterval(timer);
    timer = null;
  }
  start();

  window.__cpjGamepad = {
    on(type, fn) { listeners[type].push(fn); },
    off(type, fn) {
      const arr = listeners[type];
      const i = arr.indexOf(fn);
      if (i >= 0) arr.splice(i, 1);
    },
  };
})();