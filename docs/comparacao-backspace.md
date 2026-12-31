# Balacopapo vs. Backspace (Upstream)

O **Balacopapo** nasceu como uma evolução própria em cima do projeto open-source [Backspace](https://github.com/TheZwiss/backspace), mantendo a base sólida de arquitetura (servidor HTTP/WebSocket, SQLite, SFU de voz/vídeo e federação) e acompanhando correções de segurança do upstream, mas expandindo profundamente voz, vídeo, jogos, desktop nativo, mobile e administração.

---

## O que ambos compartilham (Base sólida)
- Arquitetura self-hosted em container com banco SQLite e servidor de mídia em tempo real.
- Chat em tempo real com Markdown, respostas, reações, menções, mensagens fixadas, enquetes, figurinhas, busca e DMs.
- Federação entre instâncias independentes.
- Sistema de permissões por Grupo, Categoria e Canal.

---

## O que o Balacopapo adiciona e melhora sobre o Upstream

| Área | Balacopapo | Upstream |
|---|---|---|
| **Transmissão P2P + Controle Remoto** | ✅ Screen Share P2P de alta nitidez (`maintain-resolution`, sem quedas 320p), negociação de codec por hardware, troca de janela sem parar stream, **Controle Remoto opt-in** (Mouse 3D, Teclado, **Gamepads 1–4**, **Modo Administrador** e pânico `Ctrl+Alt+Esc`) | Transmissão apenas via SFU, sem controle remoto nem gamepads virtuais |
| **Áudio Isolado por Janela** | ✅ Captura isolada por processo/aplicativo via helper nativo no desktop | Captura padrão do sistema |
| **Webcam 1080p60 + Controle UVC** | ✅ Prévia de câmera, espelho local e helper nativo UVC (anticintilação 50/60 Hz e trava de FPS no escuro) | Captura WebRTC padrão sem controle UVC em hardware |
| **Áudio Opus Hierárquico & Presets** | ✅ Política *Instância → Grupo → Categoria → Canal → Usuário*, modo Música até **512 kbps estéreo sem interferência de compressão** (como gravação nativa do sistema), **Presets de Voz/Áudio**, buffer anti-jitter, teste de microfone local e recuperação pós-sleep | Configuração básica de áudio |
| **Malha P2P Híbrida & Sobrevivência** | ✅ Voz P2P direta com medição de RTT, **Modo Sobrevivência** (call continua se o servidor cair), **Mapa Visual P2P** e transferência P2P de arquivos na DM | Sem malha P2P de voz nem envio P2P de arquivos |
| **Atividades, Minigames & Quadro Branco** | ✅ **14 atividades na call** embutidas no painel central (com opção Tela Cheia): **Quadro Branco infinito persistente (7 dias)** com pressão de caneta, **Desenha & Adivinha (750+ palavras)**, Telefone Sem Fio, 21, Cartas Coloridas, Dominó, Batalha Naval, Xadrez, Damas, Blocos Clássicos, Cobrinha Neon, 1943 e Tanquinho 1990 + placar mensal/geral anti-cheat | ❌ Não possui |
| **Balacopapo Utilidades (Música + Ponte de Voz)** | ✅ App companheiro dedicado: **Bot de Música** (links/busca com cache, Subsonic, DLNA, Vote-Skip %, `play_next`, chaves `bp_...`) + **Ponte de Voz Bidirecional** 48 kHz | ❌ Não possui |
| **Overlay In-Game & Mira na Stream** | ✅ Sobreposição sobre jogos (quem fala, eventos de call, espectadores e soundboard) + mira ao vivo + atalhos globais por som | ❌ Não possui |
| **Soundboard Avançado** | ✅ Pastas, favoritos no topo, editor WAV no navegador (recorte + Active-RMS + soft limiter) e atalhos globais | Básico / sem editor WAV e pastas |
| **Pop-out & Multiconexão** | ✅ Destacar chamada inteira ou fixar múltiplas transmissões/câmeras em popups + entrar na mesma call em múltiplos dispositivos da mesma conta com estado por aparelho | Sem pop-out múltiplo nem multiconexão por dispositivo |
| **Spoilers Completos** | ✅ `||texto||` com botão rápido no compositor + botão de 1 clique para marcar fotos, vídeos, áudios e arquivos como spoiler | ❌ Não possui |
| **Temas, Papel de Parede & Economia** | ✅ 12 temas + criador Claro/Escuro customizado + papel de parede com blur/escurecimento + modo Economia de CPU/RAM + Preferências Regionais | Temas padrão |
| **Presença & Música** | ✅ Scrobbling musical ("Ouvindo Agora"), Conexões Sociais, Modo AFK (`zZz` + Ausente), seletor rápido com timer de reversão | Presença básica |
| **App Mobile Nativo + Modo Leigo** | ✅ Cliente mobile 100% nativo completo com voz/vídeo, notificações agrupadas, **Quadro Branco**, jogos da call, rate-limit inteligente e **Modo Leigo** | Foco principal em Web/PWA |
| **Desktop 100% Nativo (Experimental)** | ✅ Cliente alternativo leve sem WebView + instalador com Modo Manutenção | Cliente desktop padrão |
| **Administração & Segurança** | ✅ **OIDC/SSO**, **Ban por IP** com feeds para firewall/proxy, retenção individual de arquivos por anexo, **zero telemetria** (prompt removido), rate-limit separado para mídia/leituras + fila de prioridade no cliente e 44 achados de auditoria remediados | Administração padrão com telemetria opt-in |
