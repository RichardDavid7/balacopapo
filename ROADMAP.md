# Roadmap — Balacopapo

> **Origem:** Evolução própria baseada no [Backspace](https://github.com/TheZwiss/backspace), mantendo compatibilidade para acompanhar correções de segurança do upstream.  
> **Última atualização:** 31/12/2026

---

## Resumo de Fases

| Fase | Status | Destaques |
|---|---|---|
| **Fase 0** | ✅ Concluída | Monorepo próprio, identidade visual Balacopapo, Deep Links `balacopapo://`, terminologia (*Grupo* / *Grupo Direto*) e troca de `@username` |
| **Fase 1** | ✅ Concluída | Buffer anti-jitter/A-V, orçamento dinâmico de upload, fim das quedas 320p, Zoom & Pan, recuperação pós-sleep e teste de microfone (RNNoise/AEC) |
| **Fase 2** | ✅ Concluída | Malha P2P para arquivos na DM, Mapa de Latência e Voz P2P Híbrida com Modo Sobrevivência e failover duplo |
| **Fase 3** | ✅ Concluída | OIDC (SSO), Ban por IP + feed OPNsense/Nginx e retenção de arquivos em 4 níveis + retenção individual por anexo |
| **Fase 4** | ✅ Concluída | Mira na stream, Last.fm, Conexões Sociais, Webcam 1080p60 + controle UVC nativo (`balacopapo-camera-uvc`), Rich Presence + Auto-Ausente e Modo Leigo no Android |
| **Fase 5** | ✅ Concluída | Overlay in-game completo, áudio isolado por janela (WASAPI/PipeWire), atalhos globais, canal Estável/Alpha e instalador NSIS com Modo Manutenção |
| **Fase 6** | ✅ Concluída | App companheiro **Balacopapo Utilidades** (Tauri v2 + auto-update SHA-256) e Ponte de Voz bidirecional com Discord (DAVE E2EE + 48 kHz) |
| **Fase 7** | ✅ Concluída | API por Grupo (`bp_...`), Bot de Música com fila/votações (`play_next`, Vote-Skip %, embaralhar CSPRNG), YouTube com cache, Navidrome e DLNA/UPnP |
| **Fase 8** | ✅ Concluída | Screen Share P2P de alta nitidez, Controle Remoto estilo Parsec (Mouse, Teclado, Gamepads 1–4, Modo Admin UAC e `Ctrl+Alt+Esc`), Temas Personalizados Claro/Escuro e Preferências Regionais |
| **Fase 9** | ✅ Concluída | **14 Atividades na Call** (Quadro Branco infinito persistente 7 dias, Gartic com 750+ palavras, 21 Cassino, UNO, Dominó, Xadrez, Damas, Batalha Naval etc.), painel inline + tela cheia, **Spoilers** em mensagens e anexos, **Pop-out** de chamadas/streams, Presets de voz/áudio, Multiconexão sofisticada e Hardening completo de segurança |
| **Fase 10** | 🚧 Em andamento | Idioma Espanhol (`es`) + revisão final de traduções (`de`/`ru`/`zh`), paridade completa no cliente nativo Rust/Iced, E2EE opcional para DMs e novos jogos cooperativos |

---

## Fases Concluídas

### Fase 0 — Identidade, Terminologia e Personalização
- [x] **Repositório e imagem Docker próprios (`balacopapo`)** — monorepo unificado (`packages/` + `clients/`), imagem `ghcr.io/richarddavid7/balacopapo` (`amd64`/`arm64`) e releases multiplataforma.
- [x] **Identidade visual Balacopapo** — logo, ícones, títulos, metadados PWA/Desktop/Android e terminologia abrasileirada (*Grupo* / *Grupo Direto*).
- [x] **Deep Links `balacopapo://`** — abrir convites e callbacks OIDC direto no app (Desktop, PWA e Android).
- [x] **Troca de `@username`** — preservando histórico, menções e vínculo OIDC via `users.id` imutável.

### Fase 1 — Estabilidade de Voz, Vídeo e Rede
- [x] **Suspensão de áudio em inatividade** e **recuperação automática pós-sleep** (`AudioContext` + `setSinkId` + microfone).
- [x] **Buffer anti-jitter configurável** (`Auto / 40 / 80 / 120 ms`) + Opus RED/FEC.
- [x] **Áudio Opus hierárquico** (*Instância → Grupo → Categoria → Canal → Usuário*), modo Voz vs. Música (até `320 kbps` estéreo) e **Presets de Voz e Áudio** (trocando entrada, saída e processamento em 1 clique).
- [x] **Orçamento dinâmico de upload** e `maintain-resolution` para acabar com quedas bruscas para 320p + **negociação automática de codec por aceleração de hardware** entre os participantes da call.
- [x] **Teste de microfone local** (loopback passando por RNNoise, ganho e AEC) e proteção contra troca involuntária de microfone.

### Fase 2 — Malha P2P Híbrida e Failover
- [x] **Transferência P2P de arquivos na DM** via WebRTC DataChannel com consentimento obrigatório do destinatário.
- [x] **Mapa Visual da Malha P2P** exibindo RTT direto, tipo de rota (`LAN` / `NAT` / `Relay`) e latência até a instância.
- [x] **Voz P2P Híbrida com Modo Sobrevivência** — mede RTT direto vs. servidor com histerese e mantém a chamada viva em malha direta caso o servidor reinicie ou caia.

### Fase 3 — Administração, Armazenamento e Segurança
- [x] **OIDC / SSO** (Authentik, Keycloak, Pocket ID, Authelia) com sincronização de avatar e grupos de admins.
- [x] **Ban por IP** com expiração automática, detecção de evasão e feed nativo para **OPNsense** e **Nginx**.
- [x] **Retenção de arquivos** — limpeza automática por tempo, aprovação individual de arquivos por administradores da instância e painel de gestão de arquivos retidos.
- [x] **Hardening de segurança completo** — auditoria completa de 44 achados críticos/altos/médios remediados, zero telemetria oculta, `CodeQL` / `OSV-Scanner` / `Trivy` limpos e rate-limit separado por método e mídia (`/api/uploads` dedicado + fila de prioridade no cliente).

### Fase 4 — Interação em Call, Presença e Acessibilidade
- [x] **Mira ao vivo na stream** (`Shift+clique` no desktop / mira deslocada no mobile via `balacopapo-pointer-overlay`).
- [x] **Integração com Last.fm** ("Ouvindo agora"), **Conexões Sociais**, **Rich Presence** (detecção de jogos + status manual com timer de reversão) e **Modo AFK** com ícone `zZz` e troca automática para Ausente.
- [x] **Webcam 1080p60 + Controle UVC nativo** (`balacopapo-camera-uvc` no Windows/Linux) com prévia, espelho local, anticintilação 50/60 Hz e trava de FPS constante no escuro.
- [x] **Modo Leigo / Acessível no Android** — interface simplificada de alto contraste para chamadas diretas.

### Fase 5 — Desktop Nativo, Overlay e Áudio por Janela
- [x] **Overlay in-game completo** — mostra quem fala, entradas/saídas/movimentações de call, espectadores na stream e efeitos do Soundboard tocando.
- [x] **Áudio isolado apenas da janela** — WASAPI Process Loopback no Windows 11 (`balacopapo-wasapi-audio`) e isolamento PipeWire no Linux.
- [x] **Atalhos globais** dentro de jogos (Mute, Deafen, Push-to-Talk, Overlay, Soundboard) e **canal Estável vs. Alpha** no auto-updater.
- [x] **Instalador NSIS com Modo Manutenção** (*Atualizar / Reparar / Desinstalar*).

### Fase 6 & 7 — Balacopapo Utilidades (Ponte Discord + Bot de Música)
- [x] **App companheiro `Balacopapo Utilidades`** (Tauri v2 + Node embutido + auto-updater SHA-256).
- [x] **Ponte de Voz Bidirecional com Discord** (Ponto A ↔ Ponto B) em 48 kHz estéreo com criptografia **DAVE (E2EE)** e controle de volume por direção.
- [x] **Bot de Música completo** — mini-player na call, fila em tempo real, busca/link **YouTube** com cache (`yt-dlp`), **Navidrome / Subsonic** e **DLNA / UPnP**, votação para pular (**Vote-Skip %**) e para tocar como próxima (`play_next`), além de chaves de API isoladas por Grupo (`bp_...`).

### Fase 8 — Transmissão P2P, Controle Remoto Estilo Parsec e Personalização
- [x] **Screen Share P2P de alta nitidez** + troca de janela/tela sem encerrar a transmissão + Zoom & Pan (1x–6x) + ocultar própria prévia + reordenar tiles na grade.
- [x] **Controle Remoto opt-in estilo Parsec** — Mouse (incluindo Pointer Lock 3D), Teclado, **Gamepads virtuais (Slots 1–4)** via ViGEm/WinUHID, aprovação granular por dispositivo, atalho global de pânico **`Ctrl+Alt+Esc`** e opção **Executar como Administrador (Windows UAC)** para controlar jogos e programas elevados.
- [x] **Temas Personalizados Claro/Escuro** + papel de parede com ajuste de blur/escurecimento, modo **Economia de CPU e RAM** e **Preferências Regionais** independentes do idioma.

### Fase 9 — Atividades na Call, Quadro Branco, Spoilers e Qualidade de Vida
- [x] **14 Atividades e Minigames integrados na call** (painel embutido no lugar do chat/call + botão para **Tela Cheia**, sistema de salas, fila de espera, modo espectador e placar mensal/geral com anti-cheat no servidor):
  - **Quadro Branco colaborativo** (estilo Microsoft Whiteboard): quase infinito (`±50.000 px`), zoom 10%–500%, botão **Início**, pressão de caneta, formas, post-its, cursores ao vivo e **persistência de 7 dias por canal**.
  - **Desenha & Adivinha (Gartic)** com **10 categorias e 750+ palavras**, escolha entre 2 palavras, pressão de caneta e balde de tinta.
  - **Telefone Sem Fio (Gartic Phone)**, **21 (Blackjack de Cassino)**, **UNO da Galera**, **Dominó**, **Batalha Naval** (com posicionamento tático e navios em SVG), **Xadrez**, **Damas**, **Jogo da Velha**, **Tetris 1v1**, **Cobrinha Neon (Slither)**, **1943: Combate Aéreo (Co-op)** e **Tanquinho 1990 (Co-op)**, com alternância automática de lados nas rodadas.
- [x] **Spoilers completos no chat** — `||texto spoiler||` com botão rápido no compositor e **botão de 1 clique para marcar fotos, vídeos, áudios e arquivos como spoiler** antes de enviar.
- [x] **Janelas separadas (Pop-out)** — destacar a chamada inteira ou fixar transmissões/câmeras individuais em popups independentes.
- [x] **Multiconexão sofisticada** — entrar na mesma call em múltiplos dispositivos da mesma conta com estado por dispositivo e troca inteligente de microfone.
- [x] **Chat aprimorado** — mensagens fixadas, enquetes, cargos mencionáveis/separáveis, `@everyone`/`@here`, favoritos para GIFs/figurinhas/efeitos sonoros, pastas no Soundboard e aviso **"Aguarde, carregando..."** com cooldown anti-429 no Web e no Android.
- [x] **App Android nativo atualizado** — notificações agrupadas por conversa, visualização de imagens em alta resolução sem rotação torta, Quadro Branco, 21 (Blackjack), jogos da call, rate-limit suave no OkHttp e Modo Leigo.

---

## Próximos Passos (Fase 10)

- [ ] **Idioma Espanhol (`es`)** e revisão final completa de **Alemão (`de`)**, **Russo (`ru`)** e **Chinês (`zh`)**.
- [ ] **Paridade expandida no cliente 100% nativo (Rust + Iced)** — trazer Soundboard, Atividades/Quadro Branco e temas personalizados para o cliente leve sem WebView.
- [ ] **Criptografia de ponta a ponta (E2EE) opcional para DMs** — conversas diretas criptografadas com chaves por dispositivo.
- [ ] **Novos jogos cooperativos e party games** na call (ex.: Stop/Adedonha, Truco, Quiz em tempo real) + mais opções de exportação/templates no Quadro Branco.
- [ ] **Sincronização de spoilers e novas ferramentas de desenho no app Android** (spoilers nativos em mensagens/anexos e formas/post-its no Quadro Branco mobile).
- [ ] **Acompanhar correções de segurança do upstream (`TheZwiss/backspace`)** de forma contínua.
