<div align="center">

<img src="packages/web/public/icons/logo.png" alt="Balacopapo" width="120" />

# Balacopapo

**Plataforma self-hosted de voz em alta definição, vídeo 1080p60, transmissão de tela P2P com controle remoto opt-in, bot de música e chat em tempo real.**  
Código aberto (**AGPL-3.0**), feita para grupos e comunidades privadas com controle total dos seus dados.

[![Release](https://img.shields.io/github/v/release/RichardDavid7/balacopapo?include_prereleases&label=Release&color=7c5cff&style=for-the-badge)](https://github.com/RichardDavid7/balacopapo/releases)
[![CI](https://img.shields.io/github/actions/workflow/status/RichardDavid7/balacopapo/ci.yml?branch=main&label=CI&style=for-the-badge)](https://github.com/RichardDavid7/balacopapo/actions/workflows/ci.yml)
[![CodeQL](https://img.shields.io/github/actions/workflow/status/RichardDavid7/balacopapo/codeql.yml?branch=main&label=CodeQL&style=for-the-badge)](https://github.com/RichardDavid7/balacopapo/actions/workflows/codeql.yml)
[![Docker GHCR](https://img.shields.io/badge/Docker-GHCR-2496ED?style=for-the-badge&logo=docker&logoColor=white)](https://github.com/RichardDavid7/balacopapo/pkgs/container/balacopapo)
[![Licença AGPL-3.0](https://img.shields.io/badge/Licen%C3%A7a-AGPL--3.0-10b981?style=for-the-badge)](./LICENSE)

<br />

### Baixar Agora *(sempre na versão mais recente)*

**Desktop Oficial (Electron + Helpers Nativos Rust)** & **Android (Kotlin + Jetpack Compose)**:  
[![Desktop Windows & Linux](https://img.shields.io/github/v/release/RichardDavid7/balacopapo?include_prereleases&label=Desktop%20Win%20%2F%20Linux&color=0078D6&style=for-the-badge&logo=windows&logoColor=white)](https://github.com/RichardDavid7/balacopapo/releases)
[![Android APK](https://img.shields.io/github/v/release/RichardDavid7/balacopapo?include_prereleases&label=Android%20APK&color=3DDC84&style=for-the-badge&logo=android&logoColor=black)](https://github.com/RichardDavid7/balacopapo/releases)

**Balacopapo Utilidades** *(Bot de Música + Navidrome + DLNA + Ponte Discord DAVE · `utilities-edge`)*:  
[![Utilidades Windows Setup](https://img.shields.io/badge/Utilidades%20Windows-Instalador%20(.exe)-6366f1?style=flat-square&logo=windows&logoColor=white)](https://github.com/RichardDavid7/balacopapo/releases/download/utilities-edge/Balacopapo-Utilidades-Setup-windows-x64.exe)
[![Utilidades Windows Portátil](https://img.shields.io/badge/Utilidades%20Windows-Port%C3%A1til%20(.zip)-4f46e5?style=flat-square&logo=windows&logoColor=white)](https://github.com/RichardDavid7/balacopapo/releases/download/utilities-edge/balacopapo-utilidades-windows-x64.zip)
[![Utilidades Linux](https://img.shields.io/badge/Utilidades%20Linux-Pacote%20(.tar.gz)-4f46e5?style=flat-square&logo=linux&logoColor=white)](https://github.com/RichardDavid7/balacopapo/releases/download/utilities-edge/balacopapo-utilidades-linux-x64.tar.gz)

**App Nativo Leve de PC (Rust + Iced — Zero WebView · `desktop-edge`)**:  
[![Nativo Windows (.exe)](https://img.shields.io/badge/Nativo%20Windows-Instalador%20(.exe)-0ea5e9?style=flat-square&logo=windows&logoColor=white)](https://github.com/RichardDavid7/balacopapo/releases/download/desktop-edge/Balacopapo-Setup-windows-x64.exe)
[![Nativo Windows (.zip)](https://img.shields.io/badge/Nativo%20Windows-Port%C3%A1til%20(.zip)-0284c7?style=flat-square&logo=windows&logoColor=white)](https://github.com/RichardDavid7/balacopapo/releases/download/desktop-edge/Balacopapo-Desktop-windows-x64.zip)
[![Nativo Linux (.tar.gz)](https://img.shields.io/badge/Nativo%20Linux-Pacote%20(.tar.gz)-FCC624?style=flat-square&logo=linux&logoColor=black)](https://github.com/RichardDavid7/balacopapo/releases/download/desktop-edge/Balacopapo-Desktop-linux-x64.tar.gz)
[![Todas as Releases](https://img.shields.io/badge/Todas%20as%20Vers%C3%B5es-GitHub%20Releases-334155?style=flat-square&logo=github&logoColor=white)](https://github.com/RichardDavid7/balacopapo/releases)

</div>

> **Origem:** Evolução própria baseada no [Backspace](https://github.com/TheZwiss/backspace), mantendo compatibilidade para acompanhar correções de segurança do upstream.

---

## Downloads e Plataformas

Todos os links abaixo apontam para os canais publicados no [GitHub Releases](https://github.com/RichardDavid7/balacopapo/releases) e no [GHCR](https://github.com/RichardDavid7/balacopapo/pkgs/container/balacopapo):

| Plataforma | Canal / Versão | Download | Artefatos e Diferenciais | Código-fonte |
|---|---|---|---|---|
| **Desktop Oficial (Windows / Linux)** | ![Release](https://img.shields.io/github/v/release/RichardDavid7/balacopapo?include_prereleases&label=&color=7c5cff&style=flat-square) | [GitHub Releases (`.exe`, `.AppImage`, `.deb`)](https://github.com/RichardDavid7/balacopapo/releases) | Electron + 4 helpers nativos em Rust, instalador NSIS com Modo Manutenção (*Atualizar / Reparar / Desinstalar*) e auto-update Estável/Alpha | `packages/desktop`, `clients/*-helper` |
| **Android Nativo (APK + Obtainium)** | ![Release](https://img.shields.io/github/v/release/RichardDavid7/balacopapo?include_prereleases&label=&color=3DDC84&style=flat-square) | [Último APK](https://github.com/RichardDavid7/balacopapo/releases) · [Importar no Obtainium](./clients/android/obtainium.json) | `Balacopapo-<tag>-android.apk` (`com.balacopapo.android`), `SHA256SUMS-android.txt`, Kotlin + Compose, LiveKit nativo e Modo Leigo | `clients/android` |
| **Balacopapo Utilidades (Win / Linux)** | ![utilities-edge](https://img.shields.io/badge/canal-utilities--edge-6366f1?style=flat-square) | [Instalador `.exe`](https://github.com/RichardDavid7/balacopapo/releases/download/utilities-edge/Balacopapo-Utilidades-Setup-windows-x64.exe) · [Win `.zip`](https://github.com/RichardDavid7/balacopapo/releases/download/utilities-edge/balacopapo-utilidades-windows-x64.zip) · [Linux `.tar.gz`](https://github.com/RichardDavid7/balacopapo/releases/download/utilities-edge/balacopapo-utilidades-linux-x64.tar.gz) | App companheiro (Tauri v2 + Node embutido) para Bot de Música (YouTube, Navidrome, DLNA), Ponte Discord DAVE e auto-update SHA-256 | `packages/utilities` |
| **Desktop 100% Nativo (Win / Linux)** | ![desktop-edge](https://img.shields.io/badge/canal-desktop--edge-0ea5e9?style=flat-square) | [Win `.exe`](https://github.com/RichardDavid7/balacopapo/releases/download/desktop-edge/Balacopapo-Setup-windows-x64.exe) · [Win `.zip`](https://github.com/RichardDavid7/balacopapo/releases/download/desktop-edge/Balacopapo-Desktop-windows-x64.zip) · [Linux `.tar.gz`](https://github.com/RichardDavid7/balacopapo/releases/download/desktop-edge/Balacopapo-Desktop-linux-x64.tar.gz) | Cliente alternativo em Rust (`Iced` + `wgpu`, zero WebView), `balacopapo://`, voz LiveKit + RNNoise e `install.sh` no Linux | `clients/desktop` |
| **Servidor + Web / PWA (Docker)** | ![Docker](https://img.shields.io/github/actions/workflow/status/RichardDavid7/balacopapo/docker-publish.yml?branch=main&label=GHCR&style=flat-square) | [Pacote GHCR](https://github.com/RichardDavid7/balacopapo/pkgs/container/balacopapo) | `ghcr.io/richarddavid7/balacopapo:latest`, `:edge` e `:sha-<hash7>` (`linux/amd64` e `linux/arm64`) | `packages/server`, `packages/web` |

---

## Principais Recursos

### Voz, Vídeo 1080p60, Câmera UVC e Transmissão P2P + Controle Remoto
- **Transmissão P2P de Alta Nitidez + LiveKit:** enlace WebRTC P2P dedicado para screen share (`contentHint: 'detail'`, `maintain-resolution` sem quedas para 320p, fallback automático para LiveKit), orçamento dinâmico de upload na instância, tela cheia limpa, **Zoom & Pan (1x–6x)** e toggle para ocultar quem está sem vídeo.
- **Controle Remoto Opt-in estilo Parsec:** desativado por padrão e não persistido; aprovação explícita por sessão (expira em 45s, 1 controlador por vez), injeção nativa sub-ms via `SendInput` (`balacopapo-remote-input` com modo Mouse 3D e watchdog anti-tecla-presa) e atalho/botão global de pânico **`Ctrl+Alt+Esc`**.
- **Webcam 1080p60 + Controle UVC em Hardware:** prévia antes de entrar em call, espelho local (quem assiste vê a imagem normal) e helper nativo Rust (`balacopapo-camera-uvc`, DirectShow/V4L2) para anticintilação **50/60 Hz** e trava de FPS constante em baixa luminosidade.
- **Áudio Opus Hierárquico & Áudio por Janela:** política determinística *Instância → Grupo → Categoria → Canal → Usuário*, modo Voz vs. Música (até `320 kbps` estéreo), buffer anti-jitter configurável, loopback local de microfone (RNNoise/AEC), recuperação pós-sleep e captura isolada de áudio por aplicativo (**WASAPI Process Loopback** no Windows 11 / **PipeWire** no Linux).
- **Sobreposição In-Game (Overlay), Mira & Soundboard:** overlay personalizável exibindo quem está falando, entradas/saídas/movimentações de call, espectadores na transmissão e áudios do **Soundboard** enquanto tocam; editor WAV embutido com recorte e normalização Active-RMS; mira ao vivo na stream (`Shift+clique` no desktop / arrastar no mobile via `balacopapo-pointer-overlay`) e atalhos globais de teclado dentro de jogos.

### Bot de Música Completo & Ponte de Voz com Discord (`Balacopapo Utilidades`)
- **Sistema Completo de Filas & Votação:** mini-player acoplado à chamada com fila em tempo real, busca por nome (`ytsearch1:`) ou link, votação para **pular (Vote-Skip %)** e votação de ouvintes para **tocar como próxima (`play_next`)**, além de botões separados de bypass para gerenciadores (**Próxima `#1`**, **Tocar agora `▶`**, **Embaralhar** com CSPRNG e **Inserir como próxima**).
- **Múltiplas Fontes de Mídia:** YouTube via `yt-dlp` com cache local reutilizável, integração com **Navidrome / Subsonic** (`navidrome://`) e navegador **DLNA / UPnP** na rede local (`dlna://`).
- **Ponte de Voz Bidirecional com Discord (Ponto A ↔ Ponto B):** conecta canais de voz do Balacopapo e do Discord em áudio estéreo 48 kHz sem eco, com suporte à criptografia **DAVE (E2EE)** do Discord (`@snazzah/davey`) e controle de volume independente por direção.

### Malha P2P Híbrida com Failover Duplo
- **Voz P2P Inteligente & Modo Sobrevivência:** mede o RTT direto entre participantes contra a rota pelo servidor, prioriza P2P com histerese anti-oscilação e mantém a conversa viva em malha direta caso o servidor caia ou reinicie.
- **Transferência P2P de Arquivos na DM:** envio direto via WebRTC DataChannel com consentimento obrigatório do destinatário e **Mapa Visual da Malha P2P** exibindo latência e tipo de rota (`LAN` / `NAT` / `Relay`).

### Personalização, Acessibilidade, Administração e Segurança
- **Temas Personalizados (Claro & Escuro + Papel de Parede):** 12 temas Aether Drift nativos, criador de temas customizados com seleção independente para modo Claro e modo Escuro, imagem de fundo com ajuste de **blur**, **escurecimento por área** e **centralização**, além do modo **Economia de CPU e RAM**.
- **Perfil, Rich Presence & Modo Leigo:** integração nativa com **Last.fm** ("Ouvindo agora"), conexões sociais verificadas, detecção automática de jogos + status manual com timer de reversão, **Auto-Ausente** e **Modo Leigo / Acessível** no Android.
- **Administração Self-Hosted:** **OIDC / SSO** (Authentik, Keycloak, Pocket ID, Authelia), **Ban por IP** com detecção de evasão e feed nativo para **OPNsense / Nginx**, retenção de arquivos em 4 níveis (*Instância / Grupo / Canal / Mensagem*) e chaves de API por Grupo (`bp_...` armazenadas com `scrypt`).
- **Idiomas, Formatos Regionais & Auto-Update Confiável:** 5 idiomas (`pt`, `en`, `de`, `ru`, `zh`), troca de `@username`, deep links `balacopapo://`, formato de hora/data/número independente do idioma e seletor de canal **Estável vs. Alpha** com diagnóstico de falhas no Desktop, Utilidades e Android.

---

## Subindo o Servidor com Docker

```bash
cp .env.example .env
# Edite o .env (JWT_SECRET, DOMAIN, credenciais LiveKit, OIDC opcional, etc.)
docker compose up -d
```

Ou puxe a imagem diretamente do GitHub Container Registry:

```bash
docker pull ghcr.io/richarddavid7/balacopapo:latest
```

Para builds mais recentes da branch `main` (ideal para **TrueNAS SCALE** / testes), use `:edge` ou a tag imutável `:sha-<hash7>`.

### Conectando o Balacopapo Utilidades (Bot de Música e Ponte Discord)
1. No Balacopapo, abra **Configurações do Grupo → API e Apps** e clique em **Gerar Chave de API** (`bp_...`) com os escopos desejados (`music` e/ou `voice_bridge`).
2. Baixe o **Balacopapo Utilidades** ([Instalador Windows `.exe`](https://github.com/RichardDavid7/balacopapo/releases/download/utilities-edge/Balacopapo-Utilidades-Setup-windows-x64.exe), [Portátil Windows `.zip`](https://github.com/RichardDavid7/balacopapo/releases/download/utilities-edge/balacopapo-utilidades-windows-x64.zip) ou [Linux `.tar.gz`](https://github.com/RichardDavid7/balacopapo/releases/download/utilities-edge/balacopapo-utilidades-linux-x64.tar.gz)).
3. Cole a URL da instância e a chave `bp_...` — o app descobre o Grupo e os canais de voz automaticamente, liberando o **Player & Fila** (YouTube, Navidrome e DLNA) e a **Ponte Discord**.

---

## Roadmap

Acompanhe o detalhamento completo em [ROADMAP.md](./ROADMAP.md) e [packages/desktop/ROADMAP.md](./packages/desktop/ROADMAP.md):

| Fase | Status | Resumo |
|---|---|---|
| **Fase 0** | Concluída | Monorepo unificado, identidade visual e logo Balacopapo, Deep Links `balacopapo://`, terminologia (*Grupo* / *Grupo Direto*) e troca de `@username` |
| **Fase 1** | Concluída | Buffer anti-jitter/A-V, orçamento dinâmico de upload, fim das quedas 320p, Zoom & Pan, recuperação pós-sleep e teste de microfone (RNNoise/AEC) |
| **Fase 2** | Concluída | Malha P2P para arquivos na DM, Mapa de Latência e Voz P2P Híbrida com Modo Sobrevivência e failover duplo |
| **Fase 3** | Concluída | OIDC (SSO), Ban por IP + feed OPNsense/Nginx e retenção de arquivos controlada em 4 níveis |
| **Fase 4** | Concluída | Mira na stream, Last.fm, Conexões Sociais, Webcam 1080p60 + controle UVC nativo (`balacopapo-camera-uvc`), Rich Presence + Auto-Ausente e Modo Leigo no Android |
| **Fase 5** | Concluída | Overlay in-game completo (fala, eventos de call, espectadores e soundboard), áudio isolado por janela (WASAPI/PipeWire), atalhos globais, canal Estável/Alpha e instalador NSIS com Modo Manutenção |
| **Fase 6** | Concluída | App companheiro **Balacopapo Utilidades** (Tauri v2 + auto-update SHA-256) e Ponte de Voz bidirecional com Discord (DAVE E2EE + AudioWorklet 48 kHz) |
| **Fase 7** | Concluída | API por Grupo (`bp_...`), Bot de Música com fila completa (voto `play_next`, Vote-Skip %, bypasses `#1`/`▶`/Embaralhar CSPRNG), YouTube com cache, Navidrome e DLNA/UPnP |
| **Fase 8** | Em finalização | Screen Share P2P de alta nitidez, Controle Remoto opt-in (`balacopapo-remote-input` + `Ctrl+Alt+Esc`), Temas Personalizados Claro/Escuro com papel de parede/blur e Preferências Regionais *(feitos)* · Idioma Espanhol (`es`) e revisão final de traduções *(pendente)* |

---

## Estrutura do Monorepo

```text
balacopapo/
├── assets/brand/            # SVGs mestres da logo (Obsidiana + Onda Aether) e ícone 1024px
├── packages/
│   ├── shared/              # Tipos, permissões e contratos compartilhados
│   ├── server/              # Servidor Node.js / Fastify + SQLite (Drizzle)
│   ├── web/                 # Cliente Web / PWA (React 19 + Vite + Tailwind)
│   ├── desktop/             # Cliente Desktop Oficial (Electron + instalador NSIS)
│   └── utilities/           # Balacopapo Utilidades (Tauri v2 + Bot de Música + Ponte Discord)
├── clients/
│   ├── android/             # Cliente Android 100% nativo (Kotlin + Jetpack Compose + LiveKit)
│   ├── desktop/             # Cliente Desktop 100% nativo (Rust + Iced + wgpu, zero WebView)
│   ├── pointer-overlay/     # Helper Rust de mira/overlay transparente
│   ├── wasapi-audio-helper/ # Helper Rust de áudio por janela no Windows 11 (WASAPI)
│   ├── camera-uvc-helper/   # Helper Rust de controle UVC de webcam (DirectShow / V4L2)
│   └── remote-input-helper/ # Helper Rust de injeção de entrada Win32 SendInput
├── scripts/                 # Geradores de ícones/bitmaps, check-i18n, bump de versão e CI
├── .github/workflows/       # CI, CodeQL, Segurança, Docker (GHCR), Utilities, Android e Releases
├── Dockerfile
├── docker-compose.yml
└── ROADMAP.md
```

---

## Licença

Distribuído sob a licença **AGPL-3.0-only** — veja [LICENSE](./LICENSE) e [NOTICE](./NOTICE).  
Baseado originalmente em [TheZwiss/backspace](https://github.com/TheZwiss/backspace).
