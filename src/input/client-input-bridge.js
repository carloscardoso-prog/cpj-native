/**
 * ClientInputBridge — liga as ações do gamepad ao client Yukon.
 *
 * Estratégia: chamar a API do client diretamente quando há um caminho limpo
 * (chatInput.setFocus, keyActions.send_frame, interface.loadWidget/showCard,
 * client.sendMove/sendEmote) e usar pointer events sintéticos no canvas só
 * onde o Phaser precisa do pipeline (botões de UI).
 *
 * Referências no client:
 *  - Andar: ClientController.sendMove(x, y) / onPointerUp -> sendMove
 *  - Chat: Main.onChatKeyDown -> chatInput.setFocus(); onChatSend envia
 *  - Bola de neve: client.showCrosshair() arma; onCrosshairClick joga
 *  - Animações: quick_keys -> keyActions.send_frame/send_wave/send_sit
 *  - Mapa: interface.loadWidget('Map'); perfil: interface.showCard(id, user)
 *  - Peido: client.sendEmote(19) ("toot")
 */
(() => {
  const mapper = window.__cpjInputMapper;
  const CANVAS_W = 1520;
  const CANVAS_H = 960;
  const CURSOR_SPEED = 850; // canvas px/s

  const cursor = { x: 760, y: 560 };
  let mouseMode = false; // RB liga / LB desliga
  let mouseSpeed = 1; // 1x..5x (RB incrementa)
  let chatOpen = false; // teclado virtual ativo
  let sysKbOpen = false; // teclado touch do sistema (TabTip)
  let leftStickActive = false;
  let stickVec = { dx: 0, dy: 0 };

  function getCanvas() {
    const game = window.__cpjGame;
    if (game && game.canvas) return game.canvas;
    return document.querySelector('#game canvas');
  }

  function clientPoint(cx, cy) {
    const canvas = getCanvas();
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    return {
      x: rect.left + (cx / CANVAS_W) * rect.width,
      y: rect.top + (cy / CANVAS_H) * rect.height,
    };
  }

  // Screen (client px) -> espaço do canvas (1520x960).
  function screenToCanvas(sx, sy) {
    const canvas = getCanvas();
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((sx - rect.left) / rect.width) * CANVAS_W,
      y: ((sy - rect.top) / rect.height) * CANVAS_H,
    };
  }

  // Phaser 4 só escuta mousemove/mousedown/mouseup (não existem handlers
  // de pointer* no MouseManager), então o clique sintético usa MouseEvent.
  function pointerEvent(type, cx, cy) {
    const canvas = getCanvas();
    if (!canvas) return;
    const p = clientPoint(cx, cy);
    const domType = type === 'pointermove' ? 'mousemove'
      : type === 'pointerdown' ? 'mousedown' : 'mouseup';
    canvas.dispatchEvent(new MouseEvent(domType, {
      bubbles: true, cancelable: true, clientX: p.x, clientY: p.y,
      button: 0, buttons: domType === 'mousedown' ? 1 : 0,
    }));
  }

  function sendKey(key, type, keyCode) {
    const init = {
      key, code: key, keyCode: keyCode || key.charCodeAt(0),
      which: keyCode || key.charCodeAt(0), bubbles: true, cancelable: true,
    };
    window.dispatchEvent(new KeyboardEvent(type, init));
  }

  // --- acesso ao client em runtime -----------------------------
  function getMain() {
    const game = window.__cpjGame;
    if (!game || !game.scene) return null;
    return game.scene.getScene('Main') || null;
  }

  function getClient() {
    const main = getMain();
    return main && main.world ? main.world.client : null;
  }

  let hoverKey = null;

  // --- loop de cursor -------------------------------------------
  const pending = { dx: 0, dy: 0 };
  let last = performance.now();

  setInterval(() => {
    const now = performance.now();
    const dt = Math.min((now - last) / 1000, 0.1);
    last = now;
    if (pending.dx || pending.dy) {
      const sp = CURSOR_SPEED * (mouseMode ? mouseSpeed : 1);
      cursor.x = Math.max(20, Math.min(CANVAS_W - 20, cursor.x + pending.dx * sp * dt));
      cursor.y = Math.max(20, Math.min(CANVAS_H - 20, cursor.y + pending.dy * sp * dt));
      pending.dx = 0;
      pending.dy = 0;
    }

    // Prende o seletor dentro do teclado enquanto o chat está aberto.
    if (chatOpen) {
      const kb = document.getElementById('cpj-vkbd');
      if (kb) {
        const r = kb.getBoundingClientRect();
        const tl = screenToCanvas(r.left + 8, r.top + 8);
        const br = screenToCanvas(r.right - 8, r.bottom - 8);
        cursor.x = Math.max(tl.x, Math.min(br.x, cursor.x));
        cursor.y = Math.max(tl.y, Math.min(br.y, cursor.y));
      }
    }

    // Sempre sincroniza o ponteiro do Phaser com o cursor unificado —
    // mira de neve, rotação e cliques seguem o mesmo cursor do controle.
    pointerEvent('pointermove', cursor.x, cursor.y);

    // A mira da neve segue o cursor unificado (a scene world não emite
    // pointermove pro ClientController, então posicionamos direto).
    const mainScene = getMain();
    if (mainScene && mainScene.crosshair && mainScene.crosshair.visible) {
      mainScene.crosshair.x = Math.round(cursor.x);
      mainScene.crosshair.y = Math.round(cursor.y);
    }

    // Highlight da tecla do teclado virtual sob o cursor (modo chat).
    if (chatOpen) {
      const p = clientPoint(cursor.x, cursor.y);
      const el = document.elementFromPoint(p.x, p.y);
      if (el !== hoverKey) {
        if (hoverKey && hoverKey !== document.body) hoverKey.style.outline = '';
        hoverKey = (el && el.tagName === 'BUTTON') ? el : null;
        if (hoverKey) hoverKey.style.outline = '3px solid #ffd76a';
      }
    }
  }, 16);

  setInterval(() => {
    if (leftStickActive) {
      // No teclado o seletor anda tecla a tecla; no mundo, suave.
      const k = chatOpen ? 0.5 : 0.25;
      pending.dx += stickVec.dx * k;
      pending.dy += stickVec.dy * k;
    }
  }, 16);

  // Andar contínuo (console-style): enquanto o stick/d-pad estiver segurado,
  // o penguin dá passinhos na direção do vetor sempre que termina o anterior.
  const WALK_STEP = 150; // canvas px por passinho
  setInterval(() => {
    if (mouseMode || chatOpen) return; // chat bloqueia 100% o movimento
    if (!leftStickActive) return;
    const client = getClient();
    if (!client || !client.visible || client.isTweening || client.activeSeat) return;
    const { dx, dy } = stickVec;
    client.sendMove(client.penguin.x + dx * WALK_STEP, client.penguin.y + dy * WALK_STEP);
  }, 50);

  mapper.on('stick', ({ source, dx, dy }) => {
    if (source === 'left') {
      stickVec = { dx, dy };
      leftStickActive = (Math.abs(dx) > 0.2 || Math.abs(dy) > 0.2);
    } else if (Math.abs(dx) > 0.2 || Math.abs(dy) > 0.2) {
      pending.dx += dx * (chatOpen ? 0.7 : 0.35);
      pending.dy += dy * (chatOpen ? 0.7 : 0.35);
    }
  });

  // --- clique: UI via pointer pipeline; chão via sendMove ------
  function clickAtCursor() {
    // Chat aberto: A clica na tecla do teclado virtual sob o cursor.
    if (chatOpen) {
      const p = clientPoint(cursor.x, cursor.y);
      const el = document.elementFromPoint(p.x, p.y);
      if (el && el.closest && el.closest('#cpj-vkbd')) {
        el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
        return;
      }
      return; // fora do teclado: ignora (A não clica no mundo com chat aberto)
    }

    pointerEvent('pointermove', cursor.x, cursor.y);
    pointerEvent('pointerdown', cursor.x, cursor.y);
    pointerEvent('pointerup', cursor.x, cursor.y);

    const main = getMain();
    const client = getClient();
    if (!client || !client.visible) return;

    // Se o clique não pegou num botão do Phaser, anda até o cursor.
    try {
      const hits = (main.input && main.input.currentOutput) ? main.input.currentOutput.gameObjects : null;
      const onButton = hits && hits.some((o) => o.isButton);
      if (!onButton) client.sendMove(cursor.x, cursor.y);
    } catch {
      client.sendMove(cursor.x, cursor.y);
    }
  }

  // --- ações -----------------------------------------------------
  mapper.on('action', ({ action, key, value }) => {
    console.log('[input-bridge] action:', action, key ?? '', value ?? '');

    // Chat aberto: digitar (click), enviar, fechar teclado (Y/B).
    if (chatOpen && action !== 'chat' && action !== 'click' && action !== 'sit') return;

    const main = getMain();
    const client = getClient();

    switch (action) {
      case 'mouseOff':
        mouseMode = false;
        mouseSpeed = 1;
        flashOverlay('MOUSE MODE OFF — sticks andam');
        break;

      case 'mouseToggle':
        if (!mouseMode) {
          mouseMode = true;
          mouseSpeed = 1;
        } else if (mouseSpeed < 5) {
          mouseSpeed++;
        } else {
          mouseSpeed = 1; // voltou do 5x
        }
        flashOverlay(`MOUSE MODE ON ${mouseSpeed}x`);
        break;

      case 'click':
        clickAtCursor();
        break;

      case 'chat': {
        // Ciclo: fechado -> teclado do sistema (TabTip) -> teclado virtual -> fechado.
        if (sysKbOpen) {
          // Fecha o TabTip tirando o foco do input (ele se esconde sozinho).
          const node = vkNode();
          if (node) node.blur();
          const m = getMain();
          if (m) m.events.emit('hideinput');
          sysKbOpen = false;
          openCustomKbd();
          break;
        }
        if (chatOpen) {
          closeCustomKbd();
          break;
        }
        // Teclado touch do sistema: foca o input DOM e sobe o TabTip.
        const main = getMain();
        if (main && main.chatInput) {
          main.events.emit('showinput');
          main.chatInput.setFocus();
        }
        sysKbOpen = openSystemKeyboard();
        if (!sysKbOpen) openCustomKbd(); // sem TabTip: cai no virtual
        break;
      }

      case 'snowball': {
        if (!client || !client.visible) break;
        if (main.crosshair && main.crosshair.visible) {
          // Mira armada: joga na posição do cursor.
          main.onCrosshairClick();
        } else {
          client.showCrosshair(); // arma na posição atual do ponteiro
        }
        break;
      }

      case 'sit': {
        // B com teclado aberto: fecha o teclado (sistema ou virtual).
        if (sysKbOpen) {
          const node = vkNode();
          if (node) node.blur();
          const m = getMain();
          if (m) m.events.emit('hideinput');
          sysKbOpen = false;
          break;
        }
        if (chatOpen) {
          closeCustomKbd();
          break;
        }
        // B: fecha a tela/aba aberta (widget, card, buddy, telefone...);
        // se nada estiver aberto, senta na direção em que olha.
        if (main && main.interface) {
          const widgets = main.interface.widgets;
          const open = widgets ? widgets.activeWidgetObjects : [];
          if (open.length) {
            const w = open[open.length - 1];
            widgets.removeWidget(w);
            w.close();
            break;
          }
          const closables = [main.playerCard, main.buddy, main.phone, main.settings, main.petCard]
            .filter((c) => c && c.visible);
          if (closables.length) {
            closables[closables.length - 1].close();
            break;
          }
        }
        if (!client || !client.visible) break;
        const p = client.penguin;
        const dir = p.direction || 1;
        const ang = ((dir - 1) * 45 + 90) * Math.PI / 180;
        const pos = p.pos || { x: p.x, y: p.y };
        client.lockRotation = true;
        p.sit(pos.x + Math.cos(ang) * 80, pos.y + Math.sin(ang) * 80 - 80);
        break;
      }

      case 'fart':
        if (client && client.visible) client.sendEmote(19); // "toot"
        break;

      case 'map': {
        if (!main || !main.interface) break;
        const w = main.interface.widgets.getWidget('Map');
        if (w) {
          main.interface.widgets.removeWidget(w);
          w.close();
        } else {
          main.interface.loadWidget('Map');
        }
        break;
      }

      case 'profile': {
        if (!main || !client || !client.penguin) break;
        const card = main.playerCard;
        if (card && card.visible) card.close();
        else main.interface.showCard(client.id, client.penguin.username);
        break;
      }

      default: break;
    }
  });

  // --- overlay de feedback (LB/RB etc.) --------------------------
  function flashOverlay(text) {
    let el = document.getElementById('cpj-overlay');
    if (!el) {
      el = document.createElement('div');
      el.id = 'cpj-overlay';
      el.style.cssText = 'position:fixed;top:14px;left:50%;transform:translateX(-50%);z-index:99999;display:none;'
        + 'background:rgba(10,12,24,.9);color:#ffd76a;border:2px solid #4a5578;border-radius:10px;'
        + 'padding:8px 18px;font:bold 15px sans-serif;letter-spacing:1px;pointer-events:none';
      document.body.appendChild(el);
    }
    el.textContent = text;
    el.style.display = 'block';
    clearTimeout(flashOverlay._t);
    flashOverlay._t = setTimeout(() => { el.style.display = 'none'; }, 1500);
  }

  // --- cursor customizado (segue mouse real e cursor virtual) ----
  function ensureCursorDiv() {
    let el = document.getElementById('cpj-vcursor');
    if (!el) {
      el = document.createElement('div');
      el.id = 'cpj-vcursor';
      const url = window.__cpjCursorDataUrl;
      el.style.cssText = 'position:fixed;top:0;left:0;width:32px;height:32px;z-index:99998;pointer-events:none;'
        + 'background-repeat:no-repeat;background-size:contain;display:none';
      if (url) el.style.backgroundImage = `url("${url}")`;
      document.body.appendChild(el);
    }
    return el;
  }

  // Cursor único: mouse real e analógico escrevem na mesma posição —
  // último a mover ganha (replace total, nos dois sentidos).
  window.addEventListener('mousemove', (e) => {
    const cv = screenToCanvas(e.clientX, e.clientY);
    cursor.x = Math.max(20, Math.min(CANVAS_W - 20, cv.x));
    cursor.y = Math.max(20, Math.min(CANVAS_H - 20, cv.y));
  });

  setInterval(() => {
    const el = ensureCursorDiv();
    if (!window.__cpjCursorDataUrl) return;
    // Cursor visível: mouse mode, teclado aberto, ou fora do jogo (menus —
    // lá não tem modo walk, e o cursor do sistema está escondido).
    const mainS = getMain();
    const inGame = !!(mainS && mainS.scene && mainS.scene.isActive());
    el.style.display = (mouseMode || chatOpen || sysKbOpen || !inGame) ? 'block' : 'none';
    if (el.style.display === 'none') return;
    const p = clientPoint(cursor.x, cursor.y);
    el.style.transform = `translate(${p.x - 2}px, ${p.y - 2}px)`;
  }, 16);

  // --- teclado virtual (abre com o chat) --------------------------
  function vkNode() {
    const main = getMain();
    return main && main.chatInput ? main.chatInput.node : null;
  }

  function vkType(ch) {
    const node = vkNode();
    if (!node) return;
    node.value += ch;
    node.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function vkBackspace() {
    const node = vkNode();
    if (!node) return;
    node.value = node.value.slice(0, -1);
    node.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function vkEnter() {
    const node = vkNode();
    if (!node) return;
    node.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    hideVkbd();
    node.blur();
    const main = getMain();
    if (main) main.events.emit('hideinput');
    chatOpen = false;
    if (hoverKey) { hoverKey.style.outline = ''; hoverKey = null; }
  }

  function showVkbd() {
    const kb = ensureVkbd();
    kb.style.display = 'block';
  }

  function hideVkbd() {
    const kb = document.getElementById('cpj-vkbd');
    if (kb) kb.style.display = 'none';
  }

  function openCustomKbd() {
    mouseMode = false; // teclado assume 100% o controle
    chatOpen = true;
    const main = getMain();
    if (main && main.chatInput) {
      main.events.emit('showinput');
      main.chatInput.setFocus();
    }
    showVkbd();
    // Seletor preso na tecla "1" (primeira tecla do teclado).
    const kb = document.getElementById('cpj-vkbd');
    const firstKey = kb && kb.querySelector('button');
    if (firstKey) {
      const r = firstKey.getBoundingClientRect();
      const cv = screenToCanvas(r.left + r.width / 2, r.top + r.height / 2);
      cursor.x = cv.x;
      cursor.y = cv.y;
    }
  }

  function closeCustomKbd() {
    const node = vkNode();
    if (node) node.blur();
    const main = getMain();
    if (main) main.events.emit('hideinput');
    hideVkbd();
    chatOpen = false;
    if (hoverKey) { hoverKey.style.outline = ''; hoverKey = null; }
  }

  // Teclado touch do Windows (TabTip): atraca no input focado e digita nele.
  // No Steam Deck/Android o sistema já fornece o dele; aqui é o TabTip.
  function openSystemKeyboard() {
    try {
      const { spawn } = require('child_process');
      const fs = require('fs');
      const candidates = [
        'C:\\Program Files\\Common Files\\microsoft shared\\ink\\TabTip.exe',
        'C:\\Program Files\\Common Files\\microsoft shared\\TabTip\\TabTip.exe',
        'C:\\Program Files (x86)\\Common Files\\microsoft shared\\ink\\TabTip.exe',
      ];
      const exe = candidates.find((p) => fs.existsSync(p));
      if (!exe) return false;
      const child = spawn(exe, [], { detached: true, stdio: 'ignore' });
      child.on('error', () => {});
      child.unref();
      return true;
    } catch {
      return false;
    }
  }

  function ensureVkbd() {
    let kb = document.getElementById('cpj-vkbd');
    if (kb) return kb;
    kb = document.createElement('div');
    kb.id = 'cpj-vkbd';
    kb.style.cssText = 'position:fixed;left:50%;bottom:10px;transform:translateX(-50%);z-index:99999;display:none;'
      + 'background:rgba(15,18,32,.96);border:2px solid #4a5578;border-radius:12px;padding:6px;'
      + 'font:14px sans-serif;user-select:none;box-shadow:0 4px 24px rgba(0,0,0,.6)';
    let shift = false;
    const mkBtn = (label, fn, wide) => {
      const b = document.createElement('button');
      b.textContent = label;
      b.style.cssText = `min-width:${wide ? 70 : 38}px;margin:3px;padding:8px 10px;font-size:15px;color:#fff;`
        + 'background:#2a3352;border:1px solid #556;border-radius:8px';
      b.addEventListener('mousedown', (e) => { e.preventDefault(); fn(b); });
      return b;
    };
    const rows = [
      ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'],
      ['q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p'],
      ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l'],
    ];
    rows.forEach((row) => {
      const div = document.createElement('div');
      div.style.textAlign = 'center';
      row.forEach((ch) => div.appendChild(mkBtn(ch, () => vkType(shift ? ch.toUpperCase() : ch))));
      kb.appendChild(div);
    });
    const row3 = document.createElement('div');
    row3.style.textAlign = 'center';
    row3.appendChild(mkBtn('⇧', (b) => { shift = !shift; b.style.background = shift ? '#5a6aa0' : '#2a3352'; }));
    ['z', 'x', 'c', 'v', 'b', 'n', 'm'].forEach((ch) => row3.appendChild(mkBtn(ch, () => vkType(shift ? ch.toUpperCase() : ch))));
    row3.appendChild(mkBtn('⌫', vkBackspace));
    kb.appendChild(row3);
    const row4 = document.createElement('div');
    row4.style.textAlign = 'center';
    row4.appendChild(mkBtn('espaço', () => vkType(' '), true));
    row4.appendChild(mkBtn('Enter', vkEnter));
    row4.appendChild(mkBtn('✕', () => closeCustomKbd()));
    kb.appendChild(row4);
    document.body.appendChild(kb);
    return kb;
  }

  window.__cpjInputBridge = {
    cursor,
    sendKey, pointerEvent, getMain, getClient, clickAtCursor,
  };

  // Self-test executável via executeJavaScript (modo --screenshot).
  window.__cpjDbgSelfTest = async () => {
    const out = {};
    const main = getMain();
    const client = getClient();
    out.hasMain = !!main;
    out.hasClient = !!client;
    out.hasInterface = !!(main && main.interface);
    out.hasChatInput = !!(main && main.chatInput);
    out.cursor = { ...cursor };
    out.mouseMode = mouseMode;

    if (main && client) {
      try { main.interface.loadWidget('Map'); out.map = 'ok'; }
      catch (err) { out.map = 'ERR ' + err.message; }

      try {
        main.interface.showCard(client.id, client.penguin.username);
        out.card = 'ok';
      } catch (err) { out.card = 'ERR ' + err.message; }

      try {
        main.events.emit('showinput');
        main.chatInput.setFocus();
        await new Promise((r) => setTimeout(r, 200));
        const ae = document.activeElement;
        const node = main.chatInput.node;
        out.chatFocus = ae ? ae.tagName : 'none';
        out.chatNode = node ? {
          attached: document.body.contains(node),
          visible: main.chatInput.visible,
          display: getComputedStyle(node).display,
          offsetParent: !!node.offsetParent,
        } : 'none';
        if (node) {
          node.focus();
          out.chatFocusDirect = document.activeElement === node ? 'ok' : document.activeElement.tagName;
        }
      } catch (err) { out.chat = 'ERR ' + err.message; }

      try {
        client.keyActions.send_frame(21);
        out.anim = 'ok';
      } catch (err) { out.anim = 'ERR ' + err.message; }

      // Pointer sintético: onde o Phaser acha que o ponteiro está?
      try {
        out.canvases = document.querySelectorAll('canvas').length;
        out.gameCanvas = !!window.__cpjGame?.canvas;
        out.sameCanvas = getCanvas() === window.__cpjGame?.canvas;
        const rect = getCanvas().getBoundingClientRect();
        out.rect = { w: Math.round(rect.width), h: Math.round(rect.height), l: Math.round(rect.left), t: Math.round(rect.top) };
        pointerEvent('pointermove', 400, 300);
        await new Promise((r) => setTimeout(r, 150));
        out.afterCanvasMove = {
          inputX: Math.round(main.input.x), inputY: Math.round(main.input.y),
          apX: Math.round(main.input.activePointer.x), apY: Math.round(main.input.activePointer.y),
        };
        window.dispatchEvent(new PointerEvent('pointermove', {
          bubbles: true, cancelable: true, clientX: 600, clientY: 400, pointerId: 3, isPrimary: true,
        }));
        await new Promise((r) => setTimeout(r, 150));
        out.afterWindowMove = {
          inputX: Math.round(main.input.x), inputY: Math.round(main.input.y),
          apX: Math.round(main.input.activePointer.x), apY: Math.round(main.input.activePointer.y),
        };
      } catch (err) { out.ptr = 'ERR ' + err.message; }

      try {
        const samples = [];
        const sample = () => samples.push([Math.round(client.penguin.x), Math.round(client.penguin.y)]);
        sample();
        client.sendMove(400, 300);
        await new Promise((r) => setTimeout(r, 300)); sample();
        await new Promise((r) => setTimeout(r, 1200)); sample();
        await new Promise((r) => setTimeout(r, 2000)); sample();
        out.move = JSON.stringify({
          isTweening: client.isTweening,
          visible: client.visible,
          activeSeat: !!client.activeSeat,
          samples,
        });
      } catch (err) { out.move = 'ERR ' + err.message; }
    }
    return JSON.stringify(out);
  };
})();