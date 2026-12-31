<div align="center">

<img src="packages/web/public/icons/logo.png" alt="Balacopapo" width="120" />

# Balacopapo

**Seu espaço próprio de voz em alta definição, vídeo 1080p60, transmissão P2P com controle remoto, quadro branco, jogos na call, música e chat em tempo real.**  
100% gratuito, código aberto (**AGPL-3.0**), self-hosted e **zero telemetria** — sem assinatura, sem limite artificial de qualidade e com controle total dos seus dados.

[![Release](https://img.shields.io/github/v/release/RichardDavid7/balacopapo?include_prereleases&label=Release&color=7c5cff&style=for-the-badge)](https://github.com/RichardDavid7/balacopapo/releases)
[![CI](https://img.shields.io/github/actions/workflow/status/RichardDavid7/balacopapo/ci.yml?branch=main&label=CI&style=for-the-badge)](https://github.com/RichardDavid7/balacopapo/actions/workflows/ci.yml)
[![CodeQL](https://img.shields.io/github/actions/workflow/status/RichardDavid7/balacopapo/codeql.yml?branch=main&label=CodeQL&style=for-the-badge)](https://github.com/RichardDavid7/balacopapo/actions/workflows/codeql.yml)
[![Docker GHCR](https://img.shields.io/badge/Docker-GHCR-2496ED?style=for-the-badge&logo=docker&logoColor=white)](https://github.com/RichardDavid7/balacopapo/pkgs/container/balacopapo)
[![Licença AGPL-3.0](https://img.shields.io/badge/Licen%C3%A7a-AGPL--3.0-10b981?style=for-the-badge)](./LICENSE)

<br />

### Baixe e comece a usar

[![Desktop Windows & Linux](https://img.shields.io/github/v/release/RichardDavid7/balacopapo?include_prereleases&label=Desktop%20Win%20%2F%20Linux&color=0078D6&style=for-the-badge&logo=windows&logoColor=white)](https://github.com/RichardDavid7/balacopapo/releases)
[![Android APK](https://img.shields.io/github/v/release/RichardDavid7/balacopapo?include_prereleases&label=Android%20APK&color=3DDC84&style=for-the-badge&logo=android&logoColor=black)](https://github.com/RichardDavid7/balacopapo/releases)
[![Utilidades (Música + Ponte Discord)](https://img.shields.io/badge/Balacopapo%20Utilidades-Win%20%2F%20Linux-6366f1?style=for-the-badge&logo=musicbrainz&logoColor=white)](https://github.com/RichardDavid7/balacopapo/releases/tag/utilities-edge)

<br />

📚 **[Lista Completa de Recursos](./docs/recursos.md)** · ⚔️ **[Balacopapo vs. Discord](./docs/comparacao-discord.md)** · 🔀 **[Balacopapo vs. Backspace](./docs/comparacao-backspace.md)** · 🗺️ **[Roadmap](./ROADMAP.md)**

</div>

---

## Por que escolher o Balacopapo?

### 🎙️ Voz e Vídeo sem limites de assinatura
- **Transmissão 1080p60 / 4K P2P de alta nitidez** (sem cair para 320p), negociação automática de codec por aceleração de hardware, troca de janela ao vivo, **Zoom & Pan (1x–6x)** e **Pop-out** para fixar várias telas/câmeras.
- **Áudio isolado apenas da janela** (Windows 11 WASAPI Process Loopback / Linux PipeWire), áudio Opus até **320 kbps estéreo**, **Presets de Voz e Áudio**, RNNoise, buffer anti-jitter e **Webcam 1080p60 com controle UVC em hardware** (anticintilação 50/60 Hz e FPS constante no escuro).
- **Malha P2P Híbrida com Modo Sobrevivência:** prioriza a menor latência direta entre os participantes e mantém a call viva mesmo se o servidor reiniciar.

### 🎮 Controle Remoto estilo Parsec + Gamepads (1–4)
- **Compartilhe o controle do seu PC com segurança:** aprovação granular por dispositivo (**Mouse 3D**, **Teclado** e **Controles Virtuais Slots 1–4**), botão para **Executar como Administrador (Windows UAC)** quando o jogo/app exigir privilégios elevados e atalho global de pânico **`Ctrl+Alt+Esc`**.
- **Mira ao vivo na stream** (`Shift+clique` no desktop ou arrastar no celular) e **Overlay in-game** mostrando quem fala, eventos da call, espectadores e efeitos sonoros.

### 🖌️ Quadro Branco Infinito & 14 Jogos Integrados na Call
- **Quadro Branco colaborativo (estilo Microsoft Whiteboard):** quadro quase infinito, zoom 10%–500%, botão para voltar ao início, **pressão de caneta**, formas, post-its, cursores ao vivo e **salvo automaticamente por 7 dias no canal**.
- **14 atividades rodando direto no painel central (ou em Tela Cheia):** **Gartic (750+ palavras em 10 categorias)**, **Gartic Phone**, **21 (Blackjack)**, **UNO**, **Dominó**, **Batalha Naval**, **Xadrez**, **Damas**, **Jogo da Velha**, **Tetris 1v1**, **Cobrinha Neon (Slither)**, **1943 Co-op** e **Tanquinho 1990 Co-op**, com placar mensal/geral.

### 🎵 Bot de Música Próprio & Ponte de Voz com o Discord
- Com o app companheiro **Balacopapo Utilidades**, toque músicas do **YouTube (com cache local)**, **Navidrome** e **DLNA / UPnP** direto no mini-player da call com fila ao vivo, **Vote-Skip %** e votação para tocar como próxima.
- **Migre no seu ritmo:** a **Ponte de Voz Bidirecional com Discord (DAVE E2EE)** conecta uma call do Balacopapo a uma call do Discord em 48 kHz estéreo sem eco.

### 💬 Chat Completo, Spoilers & Personalização Total
- **Spoilers em tudo:** `||texto spoiler||` com botão rápido no campo de texto e **botão de 1 clique na prévia de fotos, vídeos, áudios e arquivos**.
- **Soundboard** com pastas, favoritos, editor WAV no navegador e atalhos globais; enquetes, mensagens fixadas, cargos mencionáveis/separáveis, **Last.fm**, Modo AFK e envio **P2P de arquivos na DM**.
- **Do seu jeito:** 12 temas nativos + criador de temas **Claro/Escuro** + papel de parede com blur, modo **Economia de CPU/RAM**, 5 idiomas (`pt`, `en`, `de`, `ru`, `zh`) e **Modo Leigo** no Android.

### 🔒 Privacidade Real & Self-Hosted
- **Zero telemetria**, **OIDC / SSO** (Authentik, Keycloak, Pocket ID, Authelia), **Ban por IP** com feed nativo para **OPNsense / Nginx**, federação entre instâncias e retenção granular de arquivos.

---

## Plataformas e Downloads

| Plataforma | Onde baixar | Destaques |
|---|---|---|
| **Desktop Oficial (Windows / Linux)** | [GitHub Releases (`.exe`, `.AppImage`, `.deb`)](https://github.com/RichardDavid7/balacopapo/releases) | Electron + 4 helpers nativos Rust (áudio por janela, UVC, overlay/mira e controle remoto), instalador com Modo Manutenção e auto-update Estável/Alpha |
| **Android Nativo** | [Último APK](https://github.com/RichardDavid7/balacopapo/releases) · [Obtainium](./clients/android/obtainium.json) | Kotlin + Jetpack Compose, LiveKit nativo, notificações agrupadas, Quadro Branco, jogos da call e Modo Leigo |
| **Balacopapo Utilidades (Win / Linux)** | [Setup `.exe`](https://github.com/RichardDavid7/balacopapo/releases/download/utilities-edge/Balacopapo-Utilidades-Setup-windows-x64.exe) · [Win `.zip`](https://github.com/RichardDavid7/balacopapo/releases/download/utilities-edge/balacopapo-utilidades-windows-x64.zip) · [Linux `.tar.gz`](https://github.com/RichardDavid7/balacopapo/releases/download/utilities-edge/balacopapo-utilidades-linux-x64.tar.gz) | Bot de Música (YouTube, Navidrome, DLNA) + Ponte de Voz com Discord (DAVE) |
| **Desktop 100% Nativo (Experimental)** | [Setup `.exe`](https://github.com/RichardDavid7/balacopapo/releases/download/desktop-edge/Balacopapo-Setup-windows-x64.exe) · [Win `.zip`](https://github.com/RichardDavid7/balacopapo/releases/download/desktop-edge/Balacopapo-Desktop-windows-x64.zip) · [Linux `.tar.gz`](https://github.com/RichardDavid7/balacopapo/releases/download/desktop-edge/Balacopapo-Desktop-linux-x64.tar.gz) | Cliente ultra-leve em Rust (`Iced` + `wgpu`), zero WebView |
| **Servidor + Web / PWA (Docker)** | [GHCR (`linux/amd64` & `linux/arm64`)](https://github.com/RichardDavid7/balacopapo/pkgs/container/balacopapo) | Tags `:latest`, `:edge` e `:sha-<hash7>` prontas para Docker Compose ou TrueNAS SCALE |

---

## Suba sua própria instância em 1 minuto

```bash
cp .env.example .env
# Configure JWT_SECRET, DOMAIN e credenciais do LiveKit no .env
docker compose up -d
```

Ou puxe a imagem pronta do GHCR:

```bash
docker pull ghcr.io/richarddavid7/balacopapo:latest
```

> **Quer conectar o Bot de Música ou a Ponte Discord?**  
> Em **Configurações do Grupo → API e Apps**, gere uma chave `bp_...`, abra o **Balacopapo Utilidades** e cole a URL do servidor + chave — pronto!

---

## Saiba Mais

- 📖 **[Lista Completa de Recursos](./docs/recursos.md)** — catálogo detalhado de tudo que o Balacopapo faz
- ⚔️ **[Balacopapo vs. Discord](./docs/comparacao-discord.md)** — comparação honesta recurso por recurso
- 🔀 **[Balacopapo vs. Backspace](./docs/comparacao-backspace.md)** — tudo o que foi criado e evoluído sobre o upstream
- 🗺️ **[Roadmap](./ROADMAP.md)** — histórico de entregas e próximos passos
- 🛡️ **[Segurança](./SECURITY.md)** — política de divulgação e auditoria

---

## Licença

Distribuído sob a licença **AGPL-3.0-only** — veja [LICENSE](./LICENSE) e [NOTICE](./NOTICE).  
Baseado originalmente em [TheZwiss/backspace](https://github.com/TheZwiss/backspace).
