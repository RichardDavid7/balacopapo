<div align="center">

<img src="packages/web/public/icons/logo.png" alt="Balacopapo" width="120" />

# Balacopapo

**Seu espaço próprio de voz em alta definição, vídeo 1080p60, transmissão P2P com controle remoto, quadro branco, jogos na call, música e chat em tempo real.**  
100% gratuito, código aberto (**AGPL-3.0**), self-hosted e **zero telemetria** — sem assinatura paga, sem limite artificial de qualidade e com controle total dos seus dados.

[![Release](https://img.shields.io/github/v/release/RichardDavid7/balacopapo?include_prereleases&label=Release&color=7c5cff&style=for-the-badge)](https://github.com/RichardDavid7/balacopapo/releases)
[![CI](https://img.shields.io/github/actions/workflow/status/RichardDavid7/balacopapo/ci.yml?branch=main&label=CI&style=for-the-badge)](https://github.com/RichardDavid7/balacopapo/actions/workflows/ci.yml)
[![CodeQL](https://img.shields.io/github/actions/workflow/status/RichardDavid7/balacopapo/codeql.yml?branch=main&label=CodeQL&style=for-the-badge)](https://github.com/RichardDavid7/balacopapo/actions/workflows/codeql.yml)
[![Container](https://img.shields.io/badge/Container-GHCR-2496ED?style=for-the-badge)](https://github.com/RichardDavid7/balacopapo/pkgs/container/balacopapo)
[![Licença AGPL-3.0](https://img.shields.io/badge/Licen%C3%A7a-AGPL--3.0-10b981?style=for-the-badge)](./LICENSE)

<br />

### Baixe e comece a usar

[![Desktop](https://img.shields.io/github/v/release/RichardDavid7/balacopapo?include_prereleases&label=Desktop&color=0078D6&style=for-the-badge)](https://github.com/RichardDavid7/balacopapo/releases)
[![Mobile APK](https://img.shields.io/github/v/release/RichardDavid7/balacopapo?include_prereleases&label=Mobile%20APK&color=3DDC84&style=for-the-badge)](https://github.com/RichardDavid7/balacopapo/releases)
[![Utilidades](https://img.shields.io/badge/Balacopapo%20Utilidades-Desktop-6366f1?style=for-the-badge)](https://github.com/RichardDavid7/balacopapo/releases/tag/utilities-edge)

<br />

📚 **[Lista Completa de Recursos](./docs/recursos.md)** · ⚔️ **[Comparativo com Plataformas Tradicionais](./docs/comparacao-discord.md)** · 🔀 **[Diferenças para o Upstream](./docs/comparacao-backspace.md)** · 🗺️ **[Roadmap](./ROADMAP.md)**

</div>

---

## Por que escolher o Balacopapo?

### 🎙️ Voz e Vídeo sem limites artificiais
- **Transmissão 1080p60 / 4K P2P de alta nitidez** (sem quedas bruscas de resolução), negociação automática de codec por aceleração de hardware, troca de janela ao vivo, **Zoom & Pan (1x–6x)** e **Pop-out** para destacar a chamada ou fixar várias telas/câmeras.
- **Áudio isolado apenas da janela**, áudio Opus até **512 kbps estéreo em modo Música** (sem interferência de compressão/filtros — som limpo como gravação nativa do sistema), **Presets de Voz e Áudio**, supressão de ruído RNNoise, buffer anti-jitter e **Webcam 1080p60 com controle UVC em hardware** (anticintilação 50/60 Hz e FPS constante no escuro).
- **Malha P2P Híbrida com Modo Sobrevivência:** prioriza a menor latência direta entre os participantes e mantém a call viva mesmo se o servidor reiniciar.

### 🎮 Controle Remoto de Baixa Latência + Gamepads (1–4)
- **Compartilhe o controle do computador com segurança:** aprovação granular por dispositivo (**Mouse 3D**, **Teclado** e **Controles Virtuais Slots 1–4**), opção de **Executar como Administrador** quando o programa exigir privilégios elevados e atalho global de pânico **`Ctrl+Alt+Esc`**.
- **Mira ao vivo na stream** (`Shift+clique` no desktop ou arrastar no celular) e **Overlay in-game** mostrando quem fala, eventos da call, espectadores e efeitos sonoros.

### 🖌️ Quadro Branco Infinito & 14 Atividades Integradas na Call
- **Quadro Branco colaborativo:** área quase infinita, zoom 10%–500%, botão para centralizar no início, **pressão de caneta**, formas, post-its, cursores ao vivo e **salvo automaticamente por 7 dias no canal**.
- **14 atividades rodando direto no painel central (ou em Tela Cheia):** **Desenha & Adivinha (750+ palavras em 10 categorias)**, **Telefone Sem Fio**, **21 (Cartas de Cassino)**, **Cartas Coloridas**, **Dominó**, **Batalha Naval**, **Xadrez**, **Damas**, **Jogo da Velha**, **Blocos Clássicos 1v1**, **Cobrinha Neon**, **1943 Co-op** e **Tanquinho 1990 Co-op**, com placar mensal e geral.

### 🎵 Bot de Música Próprio & Ponte de Voz
- Com o app companheiro **Balacopapo Utilidades**, toque músicas por **links/busca online (com cache local)**, servidores **Subsonic / OpenSubsonic** e mídia na rede local (**DLNA / UPnP**) direto no mini-player da call com fila ao vivo, **Vote-Skip %** e votação para próxima faixa.
- **Migre no seu ritmo:** a **Ponte de Voz Bidirecional** interliga canais de voz em 48 kHz estéreo sem eco para que grupos possam migrar gradualmente.

### 💬 Chat Completo, Spoilers & Personalização Total
- **Spoilers em tudo:** `||texto spoiler||` com botão rápido no campo de texto e **botão de 1 clique na prévia de fotos, vídeos, áudios e arquivos**.
- **Soundboard** com pastas, favoritos, editor WAV no navegador e atalhos globais; enquetes, mensagens fixadas, cargos mencionáveis/separáveis, scrobbling musical ("Ouvindo Agora"), Modo AFK e envio **P2P de arquivos na DM**.
- **Do seu jeito:** 12 temas nativos + criador de temas **Claro/Escuro** + papel de parede com blur, **Escala da Interface**, modo **Economia de CPU/RAM**, **Renderização por Software** (para liberar VRAM em jogos), 5 idiomas (`pt`, `en`, `de`, `ru`, `zh`) e **Modo Leigo** no celular.

### 🔒 Privacidade Real & Self-Hosted
- **Zero telemetria**, autenticação **OIDC / SSO**, **Ban por IP** com feeds para firewalls e proxies reversos, **cargos temporários**, **modo lento**, **backups automáticos do banco**, federação entre instâncias e retenção granular de arquivos.

---

## Plataformas e Downloads

| Plataforma | Onde baixar | Destaques |
|---|---|---|
| **Desktop Oficial** | [Releases (`.exe`, `.AppImage`, `.deb`)](https://github.com/RichardDavid7/balacopapo/releases) | Cliente desktop com 4 helpers nativos (áudio por janela, UVC, overlay/mira e controle remoto), instalador com Modo Manutenção e auto-update Estável/Alpha |
| **Mobile Nativo (APK)** | [Último APK](https://github.com/RichardDavid7/balacopapo/releases) | Cliente mobile 100% nativo, notificações agrupadas, Quadro Branco, jogos da call e Modo Leigo |
| **Balacopapo Utilidades** | [Setup `.exe`](https://github.com/RichardDavid7/balacopapo/releases/download/utilities-edge/Balacopapo-Utilidades-Setup-windows-x64.exe) · [Portátil `.zip`](https://github.com/RichardDavid7/balacopapo/releases/download/utilities-edge/balacopapo-utilidades-windows-x64.zip) · [Linux `.tar.gz`](https://github.com/RichardDavid7/balacopapo/releases/download/utilities-edge/balacopapo-utilidades-linux-x64.tar.gz) | Bot de Música (busca/links com cache, Subsonic e DLNA) + Ponte de Voz |
| **Desktop 100% Nativo (Experimental)** | [Setup `.exe`](https://github.com/RichardDavid7/balacopapo/releases/download/desktop-edge/Balacopapo-Setup-windows-x64.exe) · [Portátil `.zip`](https://github.com/RichardDavid7/balacopapo/releases/download/desktop-edge/Balacopapo-Desktop-windows-x64.zip) · [Linux `.tar.gz`](https://github.com/RichardDavid7/balacopapo/releases/download/desktop-edge/Balacopapo-Desktop-linux-x64.tar.gz) | Cliente alternativo ultra-leve sem WebView |
| **Servidor + Web / PWA** | [Imagem de Container (`amd64` & `arm64`)](https://github.com/RichardDavid7/balacopapo/pkgs/container/balacopapo) | Tags `:latest`, `:edge` e `:sha-<hash7>` prontas para servidores domésticos, NAS ou VPS |

---

## Suba sua própria instância em 1 minuto

```bash
cp .env.example .env
# Configure JWT_SECRET, DOMAIN e credenciais do servidor de mídia no .env
docker compose up -d
```

Ou puxe a imagem pronta:

```bash
docker pull ghcr.io/richarddavid7/balacopapo:latest
```

> **Quer conectar o Bot de Música ou a Ponte de Voz?**  
> Em **Configurações do Grupo → API e Apps**, gere uma chave `bp_...`, abra o **Balacopapo Utilidades** e cole a URL do servidor + chave — pronto!

---

## Saiba Mais

- 📖 **[Lista Completa de Recursos](./docs/recursos.md)** — catálogo detalhado de tudo que o Balacopapo faz
- ⚔️ **[Comparativo com Plataformas Tradicionais](./docs/comparacao-discord.md)** — comparação honesta recurso por recurso
- 🔀 **[Diferenças para o Upstream](./docs/comparacao-backspace.md)** — tudo o que foi criado e evoluído sobre o projeto base
- 🗺️ **[Roadmap](./ROADMAP.md)** — histórico de entregas e próximos passos
- 🛡️ **[Segurança](./SECURITY.md)** — política de divulgação e auditoria

---

## Licença

Distribuído sob a licença **AGPL-3.0-only** — veja [LICENSE](./LICENSE) e [NOTICE](./NOTICE).  
Baseado originalmente em [TheZwiss/backspace](https://github.com/TheZwiss/backspace).
