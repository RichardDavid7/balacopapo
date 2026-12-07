# Roadmap — Balacopapo Desktop (App Nativo)

Este documento descreve a evolução técnica do aplicativo nativo **Balacopapo Desktop** (`packages/desktop`), focado em recursos que dependem de integração direta com o sistema operacional (Windows, Linux e macOS) e que não são possíveis ou ficam limitados no navegador/PWA.

---

## Já Implementado no Desktop
- [x] **Base Electron multiplataforma** (Windows, Linux e macOS) com bandeja do sistema, persistência de janela, tela de seleção de instância e modo de recuperação.
- [x] **Deep links `balacopapo://` (e `backspace://`)** registrados para abrir convites, canais e handoffs no app.
- [x] **Atalhos globais dentro de jogos (sem Alt+Tab)** via `uIOhook` (Windows/macOS/X11) e `GlobalShortcuts` Portal (Wayland): *Mute*, *Deafen*, *Push-to-Talk*, *Câmera*, *Compartilhar Tela*, *Silenciar Soundboard* e **atalhos individuais para qualquer som do Soundboard**.
- [x] **Áudio isolado por aplicativo no Linux (PipeWire)** via `packages/desktop/src/systemAudio.ts` (`buildIncludeNodes` com fallback automático para áudio do sistema).
- [x] **Sistema isolado de Sobreposição no SO (`packages/desktop/src/overlay/OverlayManager.ts`)**: janela transparente click-through dedicada com 3 camadas independentes (`#layer-pointers`, `#layer-speakers` e `#layer-toasts`), já alimentando o sistema de **Apontar na tela** diretamente sobre o monitor compartilhado e pronta para receber os indicadores de fala e avisos da Fase D2.

---

## Fase D1 — Áudio Separado por Janela / Processo (Windows & macOS)
> *Objetivo:* ao compartilhar uma janela específica (jogo, navegador, player), transmitir **apenas o áudio daquele aplicativo** sem vazar música de fundo, notificações do Windows ou a própria call do Balacopapo.

- [x] **Addon nativo Windows (WASAPI Process Loopback — Rust `napi-rs` em `packages/desktop/native/wasapi-loopback`):**
  - Usa `ActivateAudioInterfaceAsync` com `AUDIOCLIENT_PROCESS_LOOPBACK_PARAMS` (`PROCESS_LOOPBACK_MODE_INCLUDE_TARGET_PROCESS_TREE`) no Windows 10 build 20348+ / Windows 11, com fallback automático para `audio: 'loopback'`.
- [ ] **macOS 14.2+ (CoreAudio Process Tap / ScreenCaptureKit):**
  - Isolar o áudio do processo/bundle da janela selecionada usando `CATapDescription` / ScreenCaptureKit, excluindo o próprio Balacopapo.
- [ ] **Linux (PipeWire) — refinamento:**
  - Melhorar matching de nome de aplicativo / PID quando o título da janela muda dinamicamente (ex.: abas de navegador ou jogos via Wine/Proton).

---

## Fase D2 — Sobreposição (Overlay In-Game)
> *Objetivo:* ver quem está falando e quem entrou na call sem precisar dar Alt+Tab.

- [x] **Janela de Overlay transparente e click-through:**
  - `BrowserWindow` dedicada (`transparent: true`, `frame: false`, `alwaysOnTop`, `focusable: false`, `setIgnoreMouseEvents(true)`, `height - 1` para evitar Focus Assist no Windows 11) + binário nativo Rust para ponteiros (`balacopapo-pointer-overlay`).
  - [ ] Investigação de hook gráfico (DirectX 11/12 / Vulkan / OpenGL) para suporte futuro a *Fullscreen Exclusivo* no Windows.
- [x] **Indicador de voz ao vivo:**
  - Lista compacta flutuante com avatar e destaque visual de quem está falando no momento.
- [x] **Avisos discretos (Toasts no Overlay):**
  - Notificação rápida quando alguém entra ou sai da call atual, quando espectadores entram ou saem da sua transmissão de tela, ou quando você é movido para outra call (mostrando destino e participantes).
- [x] **Configurações do Overlay:**
  - Posição nos 4 cantos da tela, opacidade, filtros por categoria, **modo compacto** (pílula enxuta só com quem está falando) e **atalho global** (`Ctrl+Shift+Alt+O` / item na bandeja) para ocultar/mostrar o overlay.

---

## Fase D3 — Presença de Jogo e Atividade Nativa
- [x] **Detecção automática de jogos e apps em execução** (Windows/Linux/macOS via Steam, GOG, Flatpak, Wine, launchers e Discord Rich Presence IPC) com baixo custo de CPU/memória, integrada ao sistema de presença do servidor (alinhado ao PR upstream `TheZwiss/backspace#482`).
- [x] **Controles de privacidade:**
  - Ativar/desativar exibição global de atividade.
  - Lista de aplicativos ignorados e opção de definir/sobrescrever o jogo manualmente.

---

## Fase D4 — Controle Remoto Seguro (Controlar Outro PC)
> *Objetivo:* permitir ajudar um amigo ou controlar outro PC durante uma transmissão de tela, com segurança rígida.

- [x] **Protocolo de sessão sobre DataChannel (até 4 controladores simultâneos):**
  - Botão **Pedir controle** sempre visível na barra da transmissão (e no menu de contexto), permitindo solicitar dispositivos específicos; **consentimento explícito do dono da tela** com seleção granular de **Mouse**, **Teclado** e **Controle (Jogadores 1, 2, 3, 4)** antes de aprovar e edição ao vivo durante a sessão.
  - Mapeamento preciso de coordenadas normalizadas `[0..1]` para a janela (HWND) ou monitor compartilhado, além de modo mouse relativo 3D e captura de gamepad W3C (60 Hz + emulação opcional Teclado→Controle).
- [x] **Injeção nativa de entrada:**
  - Windows (`clients/remote-input-helper` via `SendInput` nativo + até 4 controles virtuais Xbox 360 mapeados nos slots XInput 1–4 via IOCTL `ViGEmBus`) e Linux (`xdotool` / `ydotool`); suporte macOS (`CGEvent`) previsto como evolução futura.
- [x] **Proteções obrigatórias:**
  - Indicador visual destacado no overlay indicando quem está no controle.
  - **Botão e atalho de pânico local** (`Ctrl + Alt + Esc`) que revoga o controle instantaneamente a qualquer momento, mesmo se o mouse remoto estiver se movendo.

---

## Fase D5 — Polimento Nativo, Instaladores e Performance
- [x] **Empacotamento e auto-update via GitHub Releases:**
  - Builds automatizados para Windows (`NSIS`), Linux (`AppImage`, `.deb`) e macOS (`.dmg`), com registro automático do protocolo `balacopapo://`, verificação silenciosa em segundo plano e seletor de **Canal de Atualização (Estável vs Alpha)**.
- [ ] **Menu rápido na bandeja (System Tray):**
  - Alternar *Mutar*, *Ensurdecer*, *Desconectar da call*, mudar *Status* e opção *Iniciar minimizado com o sistema* (mostrar/ocultar, alternar overlay/ponteiros, atualizações e iniciar minimizado já implementados).
- [x] **Economia de recursos (CPU e RAM):**
  - Modo **Economia de CPU e RAM** nas configurações de Aparência (desativa blur/glass, animações contínuas e ativa throttling de recursos em segundo plano).
- [x] **Controle UVC Nativo de Câmera (`clients/camera-uvc-helper`):**
  - Binário nativo Rust (DirectShow Kernel Streaming no Windows / V4L2 no Linux) para anti-flicker (50/60 Hz), trava de FPS constante no escuro (desativação da compensação automática de baixa luminosidade) e controle de autofoco sem travar o stream exclusivo da webcam.

---

## Ordem Sugerida

```mermaid
flowchart LR
    D1["Fase D1: Áudio por Janela (WASAPI / CoreAudio)"] --> D2["Fase D2: Overlay In-Game"]
    D2 --> D3["Fase D3: Presença de Jogos"]
    D3 --> D4["Fase D4: Controle Remoto Seguro"]
    D4 --> D5["Fase D5: Instaladores & Tray"]
```
