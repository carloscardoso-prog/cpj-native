# CPJ Native — Electron shell

Shell desktop em Electron em volta do client Yukon original da Club Penguin Journey.
Source do client: [carloscardoso-prog/cpj-yukon](https://github.com/carloscardoso-prog/cpj-yukon).
O client não é reconstruído: o app carrega a origem live `https://play.cpjourney.net/`
no Chromium do Electron, esconde o chrome do site via CSS injetado e dirige o
fluxo de login do próprio client via patches no renderer.

## Rodando em dev

```
npm install
npm start        # ou: node_modules\electron\dist\electron.exe .
```

## Empacotando (click and play)

```
npm run build    # electron-builder --win portable
```

Gera `dist\CPJ-Native-<versão>-portable.exe` — um único executável, sem instalar
Node/nada. Copia o exe pra qualquer pasta e roda.

## Credenciais e secret

- `cpj-credentials.json` (raiz do repo em dev, **ao lado do exe** no build):
  ```json
  { "username": "...", "password": "...", "server": "Zipline", "base": "https://play.cpjourney.net" }
  ```
  O campo `server` escolhe em qual servidor o auto-login entra (ex: `Zipline`);
  se não existir, cai no Zipline e depois na primeira row da lista.
  Use `cpj-credentials.example.json` como modelo.
- `secret.txt` (device secret vinculado pela conta no servidor). **Gerado
  automaticamente** na primeira execução e salvo ao lado do exe — não precisa
  fazer nada. Em dev, se `..\cpj-native\secret.txt` existir ele é reaproveitado
  (conta já vinculada a ele).
- Override via env: `CPJ_CREDENTIALS`, `CPJ_SECRET`.

## Menu

O cabeçalho tem só **Help**:
- **Hide Header** (Ctrl+H) — esconde/mostra o cabeçalho (Alt traz de volta).
- **About Us** — abre o GitHub do projeto.

## Gamepad (layout atual)

| Botão | Ação |
|---|---|
| A | clique no cursor (UI, teclado virtual, andar até o ponto) |
| B | fecha teclado/aba aberta; sem nada aberto, senta olhando pra frente |
| X | bola de neve (1º arma mira, 2º joga — mira segue o cursor) |
| Y | ciclo de teclado: TabTip do sistema → teclado virtual do shell → fecha |
| Start | mapa (toggle) |
| Select | card de perfil (toggle) |
| LB | desliga mouse mode (sticks andam) |
| RB | liga mouse mode; cada press acelera 1x→5x, no 6º volta pra 1x |
| RT+LT | peido (emote 19) |
| Stick esq./D-pad | andar contínuo (console-style, re-emitindo sendMove a cada 50ms) ou mover cursor no mouse mode |
| Stick dir. | cursor de UI |

Cursor unificado: mouse real e analógico escrevem na mesma posição (último a
mover ganha). Cursor nativo escondido; o shell desenha o cursor customizado
(`src/1 Normal.cur`). Phaser 4 só escuta `mousemove/mousedown/mouseup`, então o
bridge dispara MouseEvents sintéticos no canvas.

## Arquitetura

- `src/main/` — janela, CSS de shell, menu, log de página em `%TEMP%\cpj-page.log`.
- `src/preload/` — secret, cursor data-URL, hook do Phaser (`window.__cpjGame`).
- `src/patches/` — `autologin.js` (dirige cenas até o servidor Zipline e o mundo),
  `direct-launch.js`, `ws-sniffer.js`.
- `src/input/` — GamepadAdapter (polling 60Hz, deadzone) → InputMapper (índices
  Xbox) → ClientInputBridge (API do client + eventos DOM).

## Validação

```
.\node_modules\electron\dist\electron.exe . --screenshot out.png 70000
```
