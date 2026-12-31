# Lista Completa de Recursos — Balacopapo

O **Balacopapo** reúne voz em alta fidelidade, vídeo 1080p60/4K, transmissão P2P com controle remoto, música integrada, quadro branco, jogos na call, chat completo e administração self-hosted.  
Clique em qualquer categoria abaixo para expandir todos os detalhes.

---

<details open>
<summary><strong>🎙️ 1. Voz, Áudio até 512 kbps Estéreo, Presets & Multiconexão</strong></summary>

- **Opus de 8 a 512 kbps Estéreo (Modo Música / Estúdio):** política hierárquica determinística (*Instância → Grupo → Categoria → Canal → Usuário*). No **Modo Música**, o áudio transmite em estéreo **sem interferência de compressão, AGC, AEC ou filtros de voz** — limpo e fiel como uma gravação nativa do sistema.
- **Presets de Voz e Áudio (troca em 1 clique):** crie, edite, sobrescreva e alterne perfis completos direto pelo painel lateral esquerdo (com opção de ocultar os presets padrão para manter limpo). Cada preset troca simultaneamente **microfone (entrada)**, **fone/caixa (saída)**, RNNoise, cancelamento de eco, ganho e gate de voz.
- **Microfone & Processamento:** supressão de ruído **RNNoise** na aba do microfone, gate de ativação ajustável, aviso automático quando o modo estéreo desativa filtros mono, **teste de microfone local** (loopback para ouvir sua própria voz já processada) e proteção contra troca involuntária de microfone ao plugar novos dispositivos.
- **Multiconexão Sofisticada na Mesma Conta:** entre na mesma chamada com a mesma conta em 2 ou mais aparelhos ao mesmo tempo, com **indicador visual de múltiplos dispositivos**, estado independente por aparelho (mutar em um dispositivo não bloqueia o outro), troca inteligente de microfone e suporte completo a ícone de transmissão.
- **Volume Individual & Moderação de Voz:** controle de volume independente por participante (incluindo ganho acima de 100%), mute/deafen de servidor e controle granular de quem pode falar.
- **Buffer Anti-Jitter & Recuperação Pós-Sleep:** buffer configurável (`Auto / 40 / 80 / 120 ms`), Opus RED/FEC, suspensão automática do dispositivo de áudio quando ocioso e recuperação transparente após hibernação/sono do computador.

</details>

<details>
<summary><strong>🎵 2. Controle Nativo de Músicas na Call & Bot de Música</strong></summary>

- **Controle Nativo Integrado na Call:** mini-player acoplado diretamente acima dos controles de voz com título, barra de progresso, play/pause, pular, volume, loop, reordenação da fila (`↑`/`↓`) e adição por busca de nome ou link sem precisar digitar comandos de texto.
- **Votações & Controles de Moderador:** **Vote-Skip %** configurável por canal (calculado sobre quem está ouvindo), votação de ouvintes para **tocar como próxima (`play_next`)** e botões dedicados para gerenciadores (**Próxima `#1`**, **Tocar agora `▶`**, **Embaralhar** com CSPRNG).
- **Múltiplas Fontes em Alta Fidelidade (até 510 kbps estéreo):** via app companheiro **Balacopapo Utilidades**, toca links e busca de áudio online com **cache local reutilizável**, servidores **Subsonic / OpenSubsonic** e bibliotecas de rede local via **DLNA / UPnP**.
- **Ponte de Voz Bidirecional & Segurança:** chaves de API isoladas por Grupo (`bp_...`), ponte de áudio 48 kHz estéreo sem eco (com criptografia de ponta a ponta e volume por direção) e **backup/restauração criptografada de configurações (`AES-256-GCM + scrypt`)**.

</details>

<details>
<summary><strong>🔊 3. Efeitos Sonoros (Soundboard)</strong></summary>

- **Organização & Acesso Rápido:** organize efeitos em **pastas**, **favorite seus sons preferidos** (com atalho no topo ao lado do botão de bloquear áudio) e encontre qualquer efeito por busca instantânea.
- **Controle Individual & de Grupo:** botão rápido para **bloquear/silenciar efeitos sonoros** localmente, controle de volume independente, permissão por cargo (`USE_SOUNDBOARD`), opção para **grupos bloquearem efeitos globais da instância** e **escolherem seus próprios limites** (quantidade, tamanho e duração).
- **Editor WAV Embutido no Navegador:** recorte visual de início e fim, normalização Active-RMS e soft limiter antes de salvar o efeito.
- **Múltiplos Efeitos & Atalhos Globais:** suporte a tocar vários efeitos simultaneamente com indicador visual sincronizado até o último som terminar, aviso discreto no Overlay in-game e atalhos globais de teclado por efeito dentro de jogos.

</details>

<details>
<summary><strong>📺 4. Vídeo 1080p60/4K, Transmissão P2P, Status de Call, Câmera UVC & Pop-out</strong></summary>

- **Transmissão P2P de Alta Nitidez + SFU:** enlace WebRTC P2P dedicado com fallback automático para o servidor, `maintain-resolution` (sem quedas bruscas para 320p), **negociação automática do melhor codec acelerado por hardware** entre todos os participantes e orçamento dinâmico de upload por instância.
- **Áudio Isolado Apenas da Janela:** captura somente o som do jogo ou aplicativo escolhido sem vazar notificações ou outras abas do sistema.
- **Troca de Janela ao Vivo:** mude a janela ou monitor transmitido sem encerrar a transmissão nem desconectar os espectadores.
- **Status das Calls & Contexto:** editor de **status customizado da chamada** (mostrando na lateral o que o pessoal está fazendo na call), **cronômetro de duração**, chat lateral integrado dentro da call e **painel de telemetria ao vivo** (latência/RTT, perda de pacotes, codec ativo, bitrate real, resolução e FPS).
- **Ferramentas para Quem Assiste:** botão **Assistir** ao passar o mouse em "Ao vivo", **Zoom & Pan (`1x–6x`)**, tela cheia limpa, ocultar participantes sem vídeo, ocultar própria prévia em menu organizado, reordenar tiles na grade (padrão ou personalizado), **Picture-in-Picture (PiP)** e **Pop-out** (destacar a chamada inteira ou fixar várias streams/câmeras em popups separados).
- **Webcam 1080p60 + Controle UVC em Hardware:** prévia antes de abrir a câmera, espelho local e helper nativo com anticintilação **50/60 Hz** e trava de FPS constante em ambientes escuros.
- **Mira ao Vivo na Stream:** clique com `Shift` no desktop (ou arraste a mira no celular) para apontar um ponto exato na tela transmitida — inclusive sobre jogos em tela cheia.

</details>

<details>
<summary><strong>🎮 5. Controle Remoto Opt-in & Gamepads Virtuais (Slots 1–4)</strong></summary>

- **Permissão Granular por Dispositivo:** aprove separadamente **Mouse**, **Teclado** e **Controles/Gamepads Virtuais (Slots 1 a 4)** para até 4 amigos jogarem juntos no mesmo PC.
- **Injeção Nativa Sub-ms:** helper nativo com suporte a **Mouse 3D (Pointer Lock)** para jogos em primeira pessoa e **controles virtuais padrão XInput**.
- **Modo Administrador:** botão dedicado no painel de controle remoto para reiniciar o aplicativo elevado quando precisar controlar jogos, instaladores ou programas abertos como Administrador.
- **Segurança Máxima:** desativado por padrão e nunca persistido entre sessões, watchdog anti-tecla-presa e botão/atalho global de pânico **`Ctrl+Alt+Esc`** que revoga tudo na hora.

</details>

<details>
<summary><strong>🖌️ 6. Quadro Branco Infinito & 14 Atividades/Jogos na Call</strong></summary>

- **Painel Embutido + Tela Cheia:** abre direto no lugar do painel central da call/mensagens (mantendo barras laterais e controles de voz visíveis) com botão para expandir em **Tela Cheia**, suporte a múltiplas salas, fila de espera, modo espectador e placar **Mensal / Geral / da Call** validado no servidor.
- **Quadro Branco Colaborativo:** quadro quase infinito (`±50.000 px`), zoom `10%–500%`, botão **Início** para centralizar na origem, grade adaptativa, temas Claro / Escuro / Quadriculado, **sensível à pressão da caneta**, marca-texto, borracha vetorial, formas (linha, seta, retângulo, círculo), post-its editáveis, cursores ao vivo, exportação PNG e **salvo automaticamente por 7 dias por canal**.
- **Jogos de Desenho & Festa:** **Desenha & Adivinha** (**10 categorias e 750+ palavras**, escolha entre 2 palavras, pressão de caneta e balde de tinta) e **Telefone Sem Fio**.
- **Cartas & Tabuleiro (troca automática de lado a cada rodada):** **21 (Cartas de Cassino)** (solo ou até 6 pessoas contra a Banca), **Cartas Coloridas (+2/+4/Inverter)**, **Dominó**, **Batalha Naval** (posicionamento tático com navios em SVG), **Xadrez**, **Damas** e **Jogo da Velha**.
- **Arcade & Co-op Online:** **Blocos Clássicos (1v1)**, **Cobrinha Neon (Arena)**, **1943: Combate Aéreo (Co-op)** e **Tanquinho 1990 (Co-op)**.

</details>

<details>
<summary><strong>💬 7. Chat, Spoilers, Enquetes, Favoritos & Alta Qualidade de Imagem</strong></summary>

- **Spoilers em Mensagens e Anexos:** suporte a `||texto spoiler||` com botão rápido no campo de digitação e **botão de 1 clique na prévia de anexos** para borrar fotos, vídeos, áudios e arquivos antes de enviar.
- **Alta Qualidade em Fotos e Imagens de Perfil:** avatares, ícones de grupo e banners preservados em alta nitidez (incluindo suporte a JPEG XL com fallback automático para WebP), correção automática de rotação EXIF em fotos enviadas pelo celular e visualização em tela cheia com alta qualidade.
- **Recursos de Mensagem:** Markdown completo com realce de sintaxe, respostas com pulo para a original, edição, reações, **mensagens fixadas**, **enquetes**, busca no histórico, divisor de não lidas e **Cutucão de Canal (Poke)**.
- **Cargos, Menções & Controle de Fluxo:** `@usuário`, cargos mencionáveis e separáveis na lista de membros, **cargos temporários com expiração automática**, `@everyone`, `@here` e **Modo Lento (Slowmode)** por canal.
- **Favoritos & Carregamento Inteligente:** favoritos para **GIFs e Figurinhas**, uploads resumíveis (TUS), carregamento por **fila de prioridade** e aviso **"Aguarde, carregando..."** com cooldown anti-429.

</details>

<details>
<summary><strong>🔔 8. Notificações Inteligentes & Prioridade entre Dispositivos</strong></summary>

- **Prioridade de Notificação (PC vs. Celular):** detecta automaticamente em qual dispositivo você está ativo (com histerese anti-oscilação) para priorizar alertas na tela em foco e evitar que o celular fique apitando enquanto você já está usando o computador.
- **Notificações Agrupadas no Celular:** mensagens da mesma conversa são agrupadas em uma única notificação organizada sem engolir mensagens anteriores.
- **Controle Granular:** configure separadamente por **Grupo**, **Categoria** e **Canal** (Todas as mensagens / Apenas menções / Silenciado).

</details>

<details>
<summary><strong>⚡ 9. "Modo PC Batata", Performance, Temas, Presença & Overlay</strong></summary>

- **Modo Economia ("Modo PC Batata"):** reduz animações, desfoques pesados e consumo de CPU/RAM para rodar liso em computadores mais modestos ou sem pesar durante jogos — com opção de **ativação automática quando em jogo** (liga sozinho ao abrir um jogo e volta ao normal ao fechar).
- **Renderização por Software (sem GPU):** opção no Desktop para tirar a interface da placa de vídeo e liberar VRAM para jogos pesados.
- **Temas & Aparência:** 12 temas nativos + criador de temas **Claro e Escuro independentes**, papel de parede com ajuste de **blur** e escurecimento por área, **Escala da Interface** e **Preferências Regionais** (formato de hora, data e números independentes do idioma — 5 idiomas: `pt`, `en`, `de`, `ru`, `zh`).
- **Presença, Modo Ausente & AFK:** seletor rápido de status (Online / Ausente / Não Perturbe / Invisível) com **timer de reversão automática**, **Modo AFK** (ícone `zZz` no painel lateral + troca automática para Ausente), detecção de jogos no Desktop, status manual, scrobbling musical ("Ouvindo Agora"), troca de `@username` e **Conexões Sociais**.
- **Sobreposição In-Game (Overlay):** janela transparente sobre jogos exibindo quem fala, entradas/saídas/movimentações de call, espectadores na transmissão e efeitos do Soundboard tocando.

</details>

<details>
<summary><strong>📱 10. App Mobile Nativo (Fila Offline + Modo Leigo) & Multiplataforma</strong></summary>

- **Fila de Mensagens Offline no Celular:** se a conexão cair ou oscilar, as mensagens ficam salvas na fila local com indicador de status e são enviadas automaticamente assim que a internet voltar.
- **Modo Leigo / Acessível:** interface simplificada com botões grandes e alto contraste pensada para chamadas diretas sem complicação.
- **Experiência Nativa Completa:** notificações agrupadas, fotos em alta resolução sem rotação torta, Quadro Branco, jogos da call, controle de rate-limit suave e seletor de canal Estável/Alpha.
- **Clientes Disponíveis:** Web / PWA, **Desktop Oficial** (4 helpers nativos + instalador com Modo Manutenção), **Mobile Nativo (APK)**, **Desktop 100% Nativo experimental** (sem WebView) e **Balacopapo Utilidades**.

</details>

<details>
<summary><strong>🌐 11. Malha P2P Híbrida & Modo Sobrevivência</strong></summary>

- **Voz P2P Direta:** mede a latência direta contra a rota pelo servidor e alterna com histerese para evitar áudio duplicado ou oscilação.
- **Modo Sobrevivência:** se o servidor reiniciar ou cair durante uma call, quem já tem rota P2P direta continua conversando normalmente.
- **Mapa Visual da Malha P2P & Arquivos Diretos na DM:** grafo visual com RTT/tipo de rota (`LAN`/`NAT`/`Relay`) e envio ponto a ponto de arquivos na DM sem ocupar espaço no servidor, sempre com consentimento obrigatório de quem recebe.

</details>

<details>
<summary><strong>🛡️ 12. Social, Administração Self-Hosted, Retenção & Segurança</strong></summary>

- **Social & Organização:** pedidos de amizade, amigos em comum (*mutuals*), bloqueios, **Grupos Diretos (DMs em grupo)**, **Pastas de Grupos** com layout sincronizado, **Explorar / Diretório de Grupos**, convites com limite de usos/expiração/prévia, **solicitações de entrada com aprovação** e **Deep Links `balacopapo://`**.
- **Retenção Granular de Arquivos:** limpeza automática por prazo configurado na instância, botão exclusivo para administradores preservarem arquivos individuais direto nas mensagens e painel dedicado de gestão de arquivos retidos.
- **Administração & Federação:** **OIDC / SSO**, **Ban por IP** (com expiração, detecção de evasão e feeds para firewalls/proxies reversos), **Federação** entre instâncias, **Denúncias em tempo real**, **Logs de Auditoria filtráveis**, **Backups automáticos agendados do SQLite** e indicador de novas versões da instância.
- **Privacidade & Segurança:** **zero telemetria**, CSP estrita, sanitização completa, rate-limit inteligente separado para mídia e API, validação de uploads, proteção SSRF e varreduras contínuas de segurança.

</details>
