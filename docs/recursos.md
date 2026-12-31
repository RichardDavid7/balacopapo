# Lista Completa de Recursos — Balacopapo

Tudo o que o **Balacopapo** oferece hoje em voz, vídeo, transmissão, controle remoto, jogos na call, música, chat, personalização, administração e aplicativos nativos.

---

## 1. Voz & Áudio Profissional

- **Qualidade Opus Hierárquica:** configuração em cascata (*Instância → Grupo → Categoria → Canal → Usuário*), com modo **Voz** e modo **Música** (até **320 kbps estéreo**).
- **Presets de Voz e Áudio:** salve, sobrescreva e alterne rapidamente entre perfis completos (microfone, saída de áudio, RNNoise, cancelamento de eco, ganho e gate).
- **Supressão de Ruído RNNoise + Gate de Voz:** RNNoise integrado na aba do microfone, limiar ajustável de ativação por voz, aviso automático quando o modo estéreo desativa processamentos mono e **teste de microfone local** (loopback).
- **Buffer Anti-Jitter & Recuperação Pós-Sleep:** ajuste de buffer (`Auto / 40 / 80 / 120 ms`), Opus RED/FEC, suspensão automática do DAC quando ocioso e recuperação transparente após hibernação/sono do PC.
- **Multiconexão Sofisticada:** entre na mesma chamada com a mesma conta em 2 ou mais dispositivos simultaneamente, mantendo estado independente de mute/transmissão e troca inteligente de microfone.
- **Soundboard Completo:** organização em pastas, favoritos no topo, busca, permissão `USE_SOUNDBOARD`, editor WAV no navegador (recorte + normalização Active-RMS + soft limiter), controle de volume independente e atalhos globais de teclado por som.

---

## 2. Vídeo 1080p60, Câmera UVC & Transmissão P2P

- **Transmissão de Tela P2P + LiveKit:** enlace direto WebRTC P2P com fallback automático para o servidor, `maintain-resolution` (sem quedas bruscas para 320p), negociação automática do melhor codec acelerado por hardware entre os participantes e orçamento dinâmico de upload por instância.
- **Áudio Isolado Apenas da Janela:** captura apenas o som do jogo ou aplicativo escolhido — **WASAPI Process Loopback** nativo no Windows 11 (`balacopapo-wasapi-audio`) e isolamento **PipeWire** no Linux.
- **Trocar Janela sem Derrubar a Stream:** mude a janela ou monitor transmitido ao vivo sem desconectar quem está assistindo.
- **Ferramentas para Quem Assiste:** Zoom & Pan (`1x–6x`), tela cheia limpa, ocultar participantes sem vídeo, ocultar sua própria prévia, reordenar tiles na grade e **Pop-out** (destacar a call inteira ou fixar transmissões/câmeras em janelas flutuantes separadas).
- **Mira ao Vivo na Stream:** clique com `Shift` no desktop (ou arraste a mira no celular) para apontar um ponto exato na tela de quem está transmitindo — inclusive sobre jogos via `balacopapo-pointer-overlay`.
- **Webcam 1080p60 + Controle UVC em Hardware:** prévia antes de abrir a câmera, espelho local e helper nativo Rust (`balacopapo-camera-uvc`) com anticintilação **50/60 Hz** e trava de FPS constante em ambientes escuros.

---

## 3. Controle Remoto Opt-in (Estilo Parsec)

- **Permissão Granular por Dispositivo:** aprove separadamente **Mouse**, **Teclado** e **Controles/Gamepads Virtuais (Slots 1 a 4)** para até 4 amigos ao mesmo tempo.
- **Injeção Nativa Sub-ms:** helper Rust `balacopapo-remote-input` com Win32 `SendInput`, suporte a **Mouse 3D (Pointer Lock)** para jogos em primeira pessoa e **ViGEmBus / WinUHID** para controles virtuais Xbox.
- **Modo Administrador (Windows UAC):** botão integrado para reiniciar o app elevado quando precisar controlar jogos, instaladores ou utilitários abertos como Administrador.
- **Segurança Máxima:** desativado por padrão e nunca persistido entre sessões, watchdog anti-tecla-presa e botão/atalho global de pânico **`Ctrl+Alt+Esc`** que revoga tudo instantaneamente.

---

## 4. Atividades, Minigames & Quadro Branco na Call

Todos rodam **embutidos no painel central** (mantendo barras laterais e controles de voz visíveis) com opção de **Tela Cheia**, sistema de salas, fila de espera, modo espectador e placar **Mensal / Geral / da Call** validado no servidor:

- **Quadro Branco Colaborativo (estilo Microsoft Whiteboard):**
  - Quadro quase infinito (`±50.000 px`), zoom `10%–500%`, botão **Início** para centralizar na origem, grade adaptativa e temas Claro / Escuro / Quadriculado.
  - **Sensível à pressão da caneta** (mesas digitalizadoras e stylus), marca-texto, borracha vetorial, formas (linha, seta, retângulo, círculo), post-its editáveis, cursores coloridos ao vivo, exportação PNG e **persistência automática de 7 dias por canal**.
- **Jogos de Desenho & Festa:**
  - **Desenha & Adivinha (Gartic):** **10 categorias e 750+ palavras**, escolha entre 2 palavras por rodada, pressão de caneta e balde de tinta.
  - **Telefone Sem Fio (Gartic Phone):** frases, desenhos e álbum final compartilhado.
- **Cartas & Tabuleiro (com troca automática de lado a cada rodada):**
  - **21 (Blackjack de Cassino)** (solo ou até 6 pessoas contra a Banca), **UNO da Galera**, **Dominó**, **Batalha Naval** (posicionamento tático com navios em SVG), **Xadrez**, **Damas** e **Jogo da Velha**.
- **Arcade & Co-op Online:**
  - **Tetris Clássico (1v1)**, **Cobrinha Neon (Slither Arena)**, **1943: Combate Aéreo (Co-op)** e **Tanquinho 1990 (Co-op)**.

---

## 5. Chat, Spoilers, Enquetes & Mídia

- **Spoilers em Mensagens e Anexos:** suporte a `||texto spoiler||` com botão rápido no campo de digitação e **botão de 1 clique na prévia de anexos** para borrar fotos, vídeos, áudios e arquivos antes de enviar.
- **Mensagens Completas:** Markdown completo com realce de sintaxe, respostas com pulo para a original, edição, reações, **mensagens fixadas**, **enquetes**, busca no histórico e divisor de mensagens não lidas.
- **Menções & Cargos:** `@usuário`, cargos mencionáveis e separáveis na lista de membros, `@everyone` e `@here`.
- **Favoritos & Mídia Moderna:** favoritos para GIFs, figurinhas e sons do Soundboard; suporte a imagens modernas (incluindo JPEG XL com fallback automático para WebP), uploads resumíveis via TUS e aviso **"Aguarde, carregando..."** com cooldown inteligente anti-429.

---

## 6. Bot de Música & Ponte com Discord (`Balacopapo Utilidades`)

- **Bot de Música Multi-Fonte:** mini-player acoplado à chamada com fila ao vivo, **YouTube** (`yt-dlp` com cache local reutilizável e busca por nome), **Navidrome / Subsonic** e **DLNA / UPnP** na rede local.
- **Votações & Controles:** **Vote-Skip %** configurável por canal, votação de ouvintes para **tocar como próxima (`play_next`)**, bypasses para moderadores (**Próxima `#1`**, **Tocar agora `▶`**, **Embaralhar CSPRNG**) e chaves de API isoladas por Grupo (`bp_...`).
- **Ponte de Voz Bidirecional com Discord:** interliga canais de voz do Balacopapo e do Discord em 48 kHz estéreo sem eco, com suporte à criptografia **DAVE (E2EE)** do Discord e volume independente por direção.

---

## 7. Malha P2P Híbrida & Modo Sobrevivência

- **Voz P2P Direta:** compara latência direta contra a rota pelo servidor e alterna com histerese para evitar áudio duplicado ou oscilação.
- **Modo Sobrevivência:** se o servidor reiniciar ou cair durante uma call, os participantes com rota P2P ativa continuam conversando normalmente.
- **Envio Direto de Arquivos P2P na DM:** transferência ponto a ponto sem passar pelo armazenamento do servidor, com aprovação explícita de quem recebe.

---

## 8. Personalização, Presença & Acessibilidade

- **Temas & Papel de Parede:** 12 temas Aether Drift + criador de temas customizados (Claro e Escuro independentes) + papel de parede com ajuste de **blur**, escurecimento por área e modo **Economia de CPU e RAM**.
- **Sobreposição In-Game (Overlay):** janela transparente sobre jogos exibindo quem está falando, entradas/saídas/movimentações de call, espectadores na stream e efeitos sonoros tocando.
- **Presença & Status:** seletor rápido de status com timer de reversão, **Modo AFK** (`zZz` + Ausente automático), detecção de jogos no Desktop, status manual, **Last.fm** e **Conexões Sociais**.
- **Idiomas & Preferências Regionais:** 5 idiomas (`pt`, `en`, `de`, `ru`, `zh`) + formato de hora (24h/12h), data e separador numérico independentes do idioma.
- **Modo Leigo (Android):** interface simplificada com botões grandes e alto contraste para chamadas diretas.

---

## 9. Multiplataforma, Administração & Segurança

- **Clientes Disponíveis:** Web / PWA, **Desktop Oficial** (Windows/Linux com Electron + 4 helpers Rust + instalador NSIS com Modo Manutenção), **Android Nativo** (Kotlin + Jetpack Compose + LiveKit + notificações agrupadas + Quadro Branco e jogos), **Desktop 100% Nativo Leve** (Rust + Iced, zero WebView) e **Balacopapo Utilidades** (Tauri v2).
- **Administração Self-Hosted:** **OIDC / SSO**, **Ban por IP** com feed nativo para **OPNsense / Nginx**, **Federação** entre instâncias, **Retenção de arquivos** por instância/grupo/canal/anexo individual, Logs de Auditoria e Denúncias em tempo real.
- **Privacidade & Segurança:** **zero telemetria**, CSP estrita, sanitização completa, rate-limit inteligente separado para mídia e API, validação de uploads, proteção SSRF e varreduras contínuas (`CodeQL`, `OSV-Scanner`, `Trivy`).
