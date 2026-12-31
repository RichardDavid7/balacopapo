# Balacopapo vs. Backspace (Upstream)

O **Balacopapo** nasceu como uma evolução própria em cima do [Backspace](https://github.com/TheZwiss/backspace), mantendo a base sólida de arquitetura (Fastify + SQLite + LiveKit + Federação) e incorporando correções de segurança do upstream, mas expandindo fortemente a experiência de voz, vídeo, jogos, desktop nativo, Android e administração.

---

## O que ambos compartilham (Base sólida)
- Arquitetura self-hosted com Docker, Fastify, SQLite (Drizzle) e LiveKit.
- Chat em tempo real com Markdown, respostas, reações, menções, mensagens fixadas, enquetes, figurinhas, busca e DMs.
- Federação entre instâncias independentes.
- Base de permissões por Grupo, Categoria e Canal.

---

## O que o Balacopapo adiciona e melhora sobre o Backspace

| Área | Balacopapo | Backspace (Upstream) |
|---|---|---|
| **Transmissão P2P + Controle Remoto (Parsec)** | ✅ Screen Share P2P de alta nitidez (`maintain-resolution`, sem quedas 320p), negociação de codec por hardware, troca de janela sem parar stream, **Controle Remoto opt-in** (Mouse 3D, Teclado, **Gamepads 1–4** e **Modo Admin UAC** + pânico `Ctrl+Alt+Esc`) | Transmissão apenas via SFU (LiveKit), sem controle remoto nem gamepads virtuais |
| **Áudio Isolado por Janela** | ✅ **WASAPI Process Loopback** nativo no Windows 11 (`balacopapo-wasapi-audio`) + isolamento **PipeWire** no Linux | Captura padrão do sistema/Electron |
| **Webcam 1080p60 + Controle UVC** | ✅ Prévia de câmera, espelho local e helper Rust `balacopapo-camera-uvc` (50/60 Hz e trava de FPS no escuro) | Captura WebRTC padrão sem controle UVC em hardware |
| **Áudio Opus Hierárquico & Presets** | ✅ Política *Instância → Grupo → Categoria → Canal → Usuário*, modo Música 320 kbps estéreo, **Presets de Voz/Áudio**, buffer anti-jitter, teste de microfone local e recuperação pós-sleep | Configuração básica de áudio |
| **Malha P2P Híbrida & Sobrevivência** | ✅ Voz P2P direta com medição de RTT, **Modo Sobrevivência** (call continua se o servidor cair), **Mapa Visual P2P** e transferência P2P de arquivos na DM | Sem malha P2P de voz nem envio P2P de arquivos |
| **Atividades, Minigames & Quadro Branco** | ✅ **14 atividades na call** embutidas no painel central (com opção Tela Cheia): **Quadro Branco infinito persistente (7 dias)** com pressão de caneta, **Gartic (750+ palavras)**, Gartic Phone, 21 Cassino, UNO, Dominó, Batalha Naval, Xadrez, Damas, Tetris, Slither, 1943 e Tank 1990 + placar mensal/geral anti-cheat | ❌ Não possui |
| **Balacopapo Utilidades (Música + Ponte Discord)** | ✅ App companheiro (Tauri v2): **Bot de Música** (YouTube com cache, Navidrome, DLNA, Vote-Skip %, `play_next`, chaves `bp_...`) + **Ponte de Voz Bidirecional com Discord (DAVE E2EE)** | ❌ Não possui |
| **Overlay In-Game & Mira na Stream** | ✅ Sobreposição sobre jogos (quem fala, eventos de call, espectadores e soundboard) + mira ao vivo (`balacopapo-pointer-overlay`) + atalhos globais por som | ❌ Não possui |
| **Soundboard Avançado** | ✅ Pastas, favoritos no topo, editor WAV no navegador (recorte + Active-RMS + soft limiter) e atalhos globais | Básico / sem editor WAV e pastas |
| **Pop-out & Multiconexão** | ✅ Destacar chamada inteira ou fixar múltiplas transmissões/câmeras em popups + entrar na mesma call em múltiplos dispositivos da mesma conta com estado por aparelho | Sem pop-out múltiplo nem multiconexão por dispositivo |
| **Spoilers Completos** | ✅ `||texto||` com botão rápido no compositor + botão de 1 clique para marcar fotos, vídeos, áudios e arquivos como spoiler | ❌ Não possui |
| **Temas, Papel de Parede & Economia** | ✅ 12 temas + criador Claro/Escuro customizado + papel de parede com blur/escurecimento + modo Economia de CPU/RAM + Preferências Regionais | Temas padrão |
| **Presença & Last.fm** | ✅ Integração nativa **Last.fm**, Conexões Sociais, Modo AFK (`zZz` + Ausente), seletor rápido com timer de reversão | Presença básica |
| **App Android Nativo + Modo Leigo** | ✅ Cliente **Kotlin + Jetpack Compose** completo com LiveKit nativo, notificações agrupadas, **Quadro Branco**, jogos da call, rate-limit inteligente e **Modo Leigo** | Foco principal em Web/PWA |
| **Desktop 100% Nativo (Rust + Iced)** | ✅ Cliente alternativo experimental sem WebView (`clients/desktop`) + instalador NSIS com Modo Manutenção no Electron | Apenas Electron |
| **Administração & Segurança** | ✅ **OIDC/SSO**, **Ban por IP** com feed OPNsense/Nginx, retenção individual de arquivos por anexo, **zero telemetria** (prompt de telemetria removido), rate-limit separado para mídia/leituras + fila de prioridade no cliente e 44 achados de auditoria remediados | Administração padrão com telemetria opt-in |
