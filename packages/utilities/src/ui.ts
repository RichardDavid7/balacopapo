export const UI_HTML = /* html */ `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<title>Balacopapo Utilidades</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
:root{
  color-scheme:dark;
  --bg:#0e0c15;
  --surface:#161322;
  --surface-2:#1f1b30;
  --border:#2c2742;
  --text:#eeeaf8;
  --muted:#9e96ba;
  --accent:#7c5cff;
  --accent-hover:#9175ff;
  --ok:#22a06b;
  --warn:#c48a1a;
  --err:#d9485f;
}
*{box-sizing:border-box}
html,body{height:100%;margin:0;background:var(--bg);color:var(--text);font:14px/1.45 "Segoe UI",system-ui,-apple-system,sans-serif;overflow:hidden}
.app{display:grid;grid-template-columns:236px 1fr;height:100vh}
.sidebar{background:var(--surface);border-right:1px solid var(--border);display:flex;flex-direction:column;padding:16px 12px;gap:6px}
.brand{display:flex;align-items:center;gap:10px;padding:4px 8px 14px;border-bottom:1px solid var(--border);margin-bottom:6px}
.brand-icon{width:34px;height:34px;border-radius:10px;background:linear-gradient(135deg,#7c5cff,#b06cff);display:grid;place-items:center;font-size:18px;flex-shrink:0}
.brand h1{font-size:14px;margin:0;line-height:1.2}
.brand span{font-size:11px;color:var(--muted)}
.nav-btn{display:flex;align-items:center;gap:10px;width:100%;padding:9px 11px;border:0;border-radius:8px;background:transparent;color:var(--muted);cursor:pointer;text-align:left;font-size:13px;font-weight:500;transition:.15s}
.nav-btn:hover{background:var(--surface-2);color:var(--text)}
.nav-btn.active{background:rgba(124,92,255,.18);color:#fff}
.sidebar-foot{margin-top:auto;padding:10px;border-radius:10px;background:var(--surface-2);border:1px solid var(--border);font-size:12px}
.status-row{display:flex;align-items:center;gap:8px;margin-bottom:6px}
.dot{width:8px;height:8px;border-radius:50%;background:var(--muted);flex-shrink:0}
.dot.running{background:var(--ok);box-shadow:0 0 8px var(--ok)}
.dot.starting{background:var(--warn)}
.dot.error{background:var(--err)}
.main{overflow-y:auto;padding:22px 26px}
.tab{display:none;max-width:820px}
.tab.active{display:block}
h2{margin:0 0 14px;font-size:18px;font-weight:600}
.card{background:var(--surface);border:1px solid var(--border);border-radius:12px;padding:16px;margin-bottom:14px}
.row{display:flex;gap:10px;align-items:center;flex-wrap:wrap}
.row-between{display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap}
label{display:block;font-size:12px;color:var(--muted);margin:10px 0 4px}
label:first-child{margin-top:0}
input[type=text],input[type=password],input[type=number],select{
  width:100%;padding:9px 11px;border-radius:8px;border:1px solid var(--border);
  background:var(--bg);color:var(--text);font-size:13px;outline:none
}
input:focus,select:focus{border-color:var(--accent)}
button{padding:8px 14px;border-radius:8px;border:0;background:var(--accent);color:#fff;font-size:13px;font-weight:500;cursor:pointer;transition:.15s}
button:hover{background:var(--accent-hover)}
button.sec{background:var(--surface-2);border:1px solid var(--border);color:var(--text)}
button.sec:hover{background:#292440}
button.danger{background:rgba(217,72,95,.18);color:#ff8fa0;border:1px solid rgba(217,72,95,.35)}
button.danger:hover{background:rgba(217,72,95,.3)}
button.ok-btn{background:rgba(34,160,107,.2);color:#7ef2bd;border:1px solid rgba(34,160,107,.45)}
button.ok-btn:hover{background:rgba(34,160,107,.32)}
button.icon{padding:8px 11px;min-width:38px;font-size:15px}
button.sm{padding:4px 8px;font-size:12px}
button:disabled{opacity:.45;cursor:not-allowed}
.pill{display:inline-flex;align-items:center;gap:5px;padding:2px 9px;border-radius:99px;font-size:11px;font-weight:600;background:var(--surface-2);color:var(--muted);border:1px solid var(--border)}
.pill.ok{background:rgba(34,160,107,.16);color:#6ef0b4;border-color:rgba(34,160,107,.35)}
.pill.accent{background:rgba(124,92,255,.18);color:#c7b8ff;border-color:rgba(124,92,255,.35)}
.pill.err{background:rgba(217,72,95,.16);color:#ff9ba9;border-color:rgba(217,72,95,.35)}
.now-playing{display:grid;grid-template-columns:84px 1fr;gap:16px;align-items:center}
.cover{width:84px;height:84px;border-radius:10px;background:var(--surface-2);border:1px solid var(--border);overflow:hidden;display:grid;place-items:center;font-size:32px}
.cover img{width:100%;height:100%;object-fit:cover}
.track-title{font-size:16px;font-weight:600;margin:0 0 2px;word-break:break-word}
.track-sub{font-size:12px;color:var(--muted)}
.progress-wrap{margin-top:14px}
.progress-bar{height:7px;border-radius:99px;background:var(--surface-2);overflow:hidden;cursor:pointer}
.progress-fill{height:100%;background:linear-gradient(90deg,#7c5cff,#b48aff);width:0%;transition:width .3s linear}
.time-row{display:flex;justify-content:space-between;font-size:11px;color:var(--muted);margin-top:5px}
.controls{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-top:14px;flex-wrap:wrap}
.vol-wrap{display:flex;align-items:center;gap:8px;min-width:170px}
input[type=range]{-webkit-appearance:none;appearance:none;height:6px;border-radius:99px;background:var(--surface-2);outline:none;flex:1}
input[type=range]::-webkit-slider-thumb{-webkit-appearance:none;width:15px;height:15px;border-radius:50%;background:var(--accent);cursor:pointer;border:2px solid #fff}
.queue-item{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:9px 10px;border-radius:8px;border:1px solid transparent}
.queue-item:hover{background:var(--surface-2);border-color:var(--border)}
.queue-num{width:22px;color:var(--muted);font-size:12px;text-align:center;flex-shrink:0}
.queue-meta{flex:1;min-width:0}
.queue-title{font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.queue-sub{font-size:11px;color:var(--muted)}
.queue-actions{display:flex;align-items:center;gap:4px;flex-shrink:0}
.grid-2{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.ch-check{display:flex;align-items:center;gap:8px;padding:7px 10px;border-radius:8px;background:var(--bg);border:1px solid var(--border);margin-top:6px;cursor:pointer}
.ch-check input{width:auto;margin:0}
.source-card{display:flex;justify-content:space-between;align-items:center;padding:12px 14px;border-radius:10px;background:var(--bg);border:1px solid var(--border);margin-top:8px}
.err-box{margin-top:10px;padding:9px 12px;border-radius:8px;background:rgba(217,72,95,.14);border:1px solid rgba(217,72,95,.35);color:#ff9ba9;font-size:12px;display:none}
.ok-box{margin-top:10px;padding:9px 12px;border-radius:8px;background:rgba(34,160,107,.14);border:1px solid rgba(34,160,107,.35);color:#7ef2bd;font-size:12px;display:none}
pre.logs{background:var(--bg);border:1px solid var(--border);border-radius:8px;padding:12px;height:420px;overflow:auto;font:12px/1.5 Consolas,monospace;color:#bfb8d6;margin:0;white-space:pre-wrap}
.muted{color:var(--muted);font-size:12px}
.crumbs{display:flex;align-items:center;flex-wrap:wrap;gap:6px;margin-top:10px;font-size:12px;color:var(--muted)}
.crumb-btn{background:transparent;border:0;color:var(--accent-hover);padding:2px 4px;font-size:12px;cursor:pointer}
.crumb-btn:hover{text-decoration:underline;background:transparent}
.speaker-list{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}
.update-foot-btn{width:100%;margin-top:8px;padding:6px 8px;font-size:11px;text-align:center;display:none}
.update-toast{display:none;max-width:820px;margin-bottom:14px;padding:12px 14px;border-radius:12px;background:rgba(34,160,107,.12);border:1px solid rgba(34,160,107,.38);align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
.update-toast.manual{background:rgba(124,92,255,.14);border-color:rgba(124,92,255,.4)}
.link-inline{color:var(--accent-hover);text-decoration:underline}
@media (max-width:760px){.grid-2{grid-template-columns:1fr}}
</style>
</head>
<body>
<div class="app">
  <aside class="sidebar">
    <div class="brand">
      <div class="brand-icon">🎵</div>
      <div><h1>Balacopapo</h1><span>Utilidades · Voz &amp; Música</span></div>
    </div>
    <button class="nav-btn active" data-tab="player">🎧 Player &amp; Fila</button>
    <button class="nav-btn" data-tab="bridge">🌉 Ponte Discord</button>
    <button class="nav-btn" data-tab="sources">📻 Fontes (Navidrome &amp; DLNA)</button>
    <button class="nav-btn" data-tab="connect">🔌 Conexão &amp; Atualizações</button>
    <button class="nav-btn" data-tab="logs">📋 Logs</button>

    <div class="sidebar-foot">
      <label for="quickProfileSelect" class="muted" style="margin:0 0 4px;font-size:11px">Perfil ativo</label>
      <select id="quickProfileSelect" style="margin-bottom:8px;padding:5px 8px;font-size:12px"></select>
      <div class="status-row">
        <span id="dot" class="dot"></span>
        <b id="stateLabel">Parado</b>
      </div>
      <div id="spaceName" class="muted" style="margin-bottom:8px">Nenhum Espaço conectado</div>
      <button id="quickToggle" class="sec" style="width:100%;padding:6px 10px;font-size:12px">Conectar</button>
      <button id="btnUpdateReady" class="ok-btn update-foot-btn">↑ Atualizar — Reiniciar</button>
    </div>
  </aside>

  <main class="main">
    <div id="updateToast" class="update-toast">
      <div>
        <b id="updToastTitle">Atualização pronta</b>
        <div id="updToastSub" class="muted" style="margin-top:2px">Reinicie para concluir a atualização.</div>
      </div>
      <div class="row">
        <button class="ok-btn sm" id="btnToastApply" style="display:none">Reiniciar e atualizar</button>
        <a id="updToastManualLink" class="link-inline" href="#" target="_blank" rel="noopener noreferrer" style="display:none;font-size:12px">Baixar release</a>
        <button class="sec sm" id="btnToastLater">Depois</button>
      </div>
    </div>

    <!-- TAB: PLAYER -->
    <section id="tab-player" class="tab active">
      <div class="row-between" style="margin-bottom:14px">
        <h2 style="margin:0">Player &amp; Fila</h2>
        <div class="row">
          <select id="channelSelect" style="width:220px"></select>
          <button id="btnVoiceJoin" class="sec" style="white-space:nowrap">Entrar na call</button>
        </div>
      </div>

      <div id="notConnectedBanner" class="card" style="display:none">
        <b id="notConnectedTitle">Bot ainda não conectado a um Espaço.</b>
        <p id="notConnectedText" class="muted" style="margin:6px 0 12px">Configure a URL do seu Balacopapo e a chave de API do Espaço (escopo <code>music</code>) na aba <b>Conexão &amp; Atualizações</b>.</p>
        <button onclick="switchTab('connect')">Ir para Conexão &amp; Atualizações</button>
      </div>

      <div id="playerArea">
        <div class="card">
          <div class="now-playing">
            <div class="cover" id="cover">🎵</div>
            <div>
              <div class="row" style="margin-bottom:6px">
                <span id="voiceBadge" class="pill">Ocioso</span>
                <span id="sourceBadge" class="pill accent" style="display:none"></span>
              </div>
              <div class="track-title" id="trackTitle">Nenhuma faixa tocando</div>
              <div class="track-sub" id="trackArtist">Busque pelo nome, cole um link ou adicione pelo mini-player no Balacopapo</div>
            </div>
          </div>

          <div class="progress-wrap">
            <div class="progress-bar" id="progressBar" title="Clique para avançar/voltar">
              <div class="progress-fill" id="progressFill"></div>
            </div>
            <div class="time-row">
              <span id="timeElapsed">0:00</span>
              <span id="timeTotal">0:00</span>
            </div>
          </div>

          <div class="controls">
            <div class="row">
              <button class="icon" id="btnPlayPause" title="Pausar / Retomar">▶</button>
              <button class="sec icon" id="btnSkip" title="Pular faixa">⏭</button>
              <button class="sec icon" id="btnStop" title="Parar e limpar">⏹</button>
              <button class="sec" id="btnLoop" title="Modo de repetição">🔁 Off</button>
            </div>
            <div class="vol-wrap">
              <span>🔊</span>
              <input type="range" id="volSlider" min="0" max="100" value="80">
              <span id="volText" class="muted" style="width:34px;text-align:right">80%</span>
            </div>
          </div>
          <div id="playerErr" class="err-box"></div>
        </div>

        <div class="card">
          <label for="addUrl">Adicionar música (busca no YouTube, link, Navidrome, DLNA ou arquivo local MP3 / FLAC / WAV / OGG)</label>
          <div class="row" style="margin-top:6px">
            <input type="text" id="addUrl" placeholder="Nome da música, link YouTube, navidrome://, dlna:// ou arquivo local" style="flex:1">
            <button id="btnAdd">Adicionar à fila</button>
            <button class="sec" id="btnPickFile" title="Selecionar arquivos MP3, FLAC, WAV, OGG, OPUS, M4A">📁 Arquivo</button>
            <input type="file" id="fileInput" accept=".mp3,.flac,.wav,.ogg,.opus,.m4a,.aac,audio/*" multiple style="display:none">
          </div>
        </div>

        <div class="card">
          <div class="row-between" style="margin-bottom:8px">
            <b>Fila (<span id="queueCount">0</span>)</b>
            <div class="row">
              <button class="sec" id="btnShuffleQueue" style="padding:5px 10px;font-size:12px" title="Embaralhar fila">🔀 Embaralhar</button>
              <button class="sec" id="btnClearQueue" style="padding:5px 10px;font-size:12px">Limpar fila</button>
            </div>
          </div>
          <div id="queueList" class="muted">A fila está vazia.</div>
        </div>

        <div class="card">
          <div class="row-between" style="margin-bottom:8px">
            <b>Histórico recente (<span id="historyCount">0</span>)</b>
            <button class="sec" id="btnClearHistory" style="padding:5px 10px;font-size:12px">Limpar histórico</button>
          </div>
          <div id="historyList" class="muted">Nenhuma faixa tocada recentemente.</div>
        </div>
      </div>
    </section>

    <!-- TAB: PONTE DISCORD -->
    <section id="tab-bridge" class="tab">
      <div class="row-between" style="margin-bottom:14px">
        <h2 style="margin:0">Ponte de Voz Balacopapo ↔ Discord</h2>
        <span id="bridgeStatePill" class="pill">Parada</span>
      </div>

      <div id="bridgeScopeBanner" class="card" style="display:none">
        <b>Escopo <code>voice_bridge</code> necessário.</b>
        <p class="muted" style="margin:6px 0 12px">Conecte o aplicativo com uma chave de API do Espaço que inclua o escopo <code>voice_bridge</code> na aba <b>Conexão &amp; Atualizações</b>.</p>
        <button onclick="switchTab('connect')">Ir para Conexão &amp; Atualizações</button>
      </div>

      <div class="card">
        <div class="row-between" style="margin-bottom:8px">
          <b>Bot do Discord &amp; Identidade na Call</b>
          <span class="muted">Criptografia de voz AEAD AES-256-GCM + DAVE E2EE</span>
        </div>

        <label for="discordBotToken">Token do Bot do Discord <span id="discordTokenSavedBadge" class="pill ok" style="display:none;margin-left:6px">✓ Token salvo</span></label>
        <input type="password" id="discordBotToken" placeholder="Cole o token do seu bot do Discord" autocomplete="new-password">

        <div class="grid-2" style="margin-top:4px">
          <div>
            <label for="bridgeBotName">Nome do participante da ponte na call</label>
            <input type="text" id="bridgeBotName" placeholder="Ponte Discord">
          </div>
          <div>
            <label for="bridgeBotAvatarUrl">Foto da ponte (URL http(s) — opcional)</label>
            <div class="row" style="margin-top:0">
              <img id="bridgeBotAvatarPreview" alt="" style="width:36px;height:36px;border-radius:50%;object-fit:cover;background:var(--surface-2);border:1px solid var(--border);display:none">
              <input type="text" id="bridgeBotAvatarUrl" placeholder="https://exemplo.com/avatar-ponte.png" style="flex:1">
            </div>
          </div>
        </div>

        <div class="row" style="margin-top:14px">
          <button id="btnTestSaveDiscord">Testar e Salvar Bot Discord</button>
        </div>

        <div id="discordErr" class="err-box"></div>
        <div id="discordOk" class="ok-box"></div>
      </div>

      <div class="card">
        <div class="row-between" style="margin-bottom:8px">
          <b>Roteamento de Canais (Ponto A ↔ Ponto B)</b>
          <button class="sec sm" id="btnLoadDiscordGuilds">Carregar comunidades</button>
        </div>

        <div class="grid-2">
          <div>
            <label for="bridgeBalacopapoChannel">Ponto A — Canal de voz no Balacopapo</label>
            <select id="bridgeBalacopapoChannel">
              <option value="">Conecte a um Espaço para listar canais</option>
            </select>
          </div>
          <div>
            <label for="discordGuildSelect">Ponto B — Comunidade Discord</label>
            <select id="discordGuildSelect">
              <option value="">Clique em "Carregar comunidades"</option>
            </select>
            <label for="discordChannelSelect">Canal de voz Discord</label>
            <select id="discordChannelSelect">
              <option value="">Selecione uma Comunidade Discord</option>
            </select>
          </div>
        </div>

        <div class="row" style="margin-top:14px">
          <button id="btnStartBridge">Iniciar Ponte</button>
          <button class="danger" id="btnStopBridge">Parar Ponte</button>
          <span id="bridgeDiscordPill" class="pill">Discord Voz + DAVE</span>
          <span id="bridgeBalacopapoPill" class="pill">Balacopapo LiveKit</span>
        </div>

        <div style="margin-top:14px">
          <div class="muted">Falando agora no Discord:</div>
          <div id="bridgeSpeakers" class="speaker-list"><span class="muted">Ninguém falando no Discord no momento.</span></div>
        </div>

        <div class="grid-2" style="margin-top:14px">
          <div>
            <label for="volD2B">Volume Discord → Balacopapo (<span id="volD2BText">100%</span>)</label>
            <input type="range" id="volD2B" min="0" max="200" value="100" style="width:100%">
          </div>
          <div>
            <label for="volB2D">Volume Balacopapo → Discord (<span id="volB2DText">100%</span>)</label>
            <input type="range" id="volB2D" min="0" max="200" value="100" style="width:100%">
          </div>
        </div>

        <div id="bridgeErr" class="err-box"></div>
        <div id="bridgeOk" class="ok-box"></div>
      </div>
    </section>

    <!-- TAB: FONTES -->
    <section id="tab-sources" class="tab">
      <h2>Fontes (Navidrome &amp; DLNA)</h2>
      <div class="card">
        <div class="source-card" style="margin-top:0">
          <div><b>YouTube (yt-dlp + busca por nome + cache local)</b><div class="muted">Aceita links ou busca direta pelo nome da música, com cache LRU automático.</div></div>
          <span class="pill ok">Ativo</span>
        </div>
        <div class="source-card">
          <div><b>Arquivos Locais (MP3, FLAC, WAV, OGG, OPUS, M4A)</b><div class="muted">Escolha arquivos do PC pelo botão 📁 Arquivo ou cole o caminho local.</div></div>
          <span class="pill ok">Ativo</span>
        </div>
        <div class="source-card">
          <div><b>URL Direta / Rádio Online</b><div class="muted">Streams HTTP/HTTPS (.mp3, .ogg, .flac, Icecast/Shoutcast) via ffmpeg.</div></div>
          <span class="pill ok">Ativo</span>
        </div>
        <div class="source-card">
          <div><b>Navidrome (Subsonic / OpenSubsonic)</b><div class="muted">Navegue e toque músicas e playlists direto da sua biblioteca Navidrome.</div></div>
          <span id="navidromeSourceBadge" class="pill">Não configurado</span>
        </div>
        <div class="source-card">
          <div><b>DLNA / UPnP (Rede Local)</b><div class="muted">Descubra e navegue por bibliotecas de áudio em dispositivos DLNA da sua rede local.</div></div>
          <span id="dlnaSourceBadge" class="pill accent">Pronto</span>
        </div>
        <div class="source-card">
          <div><b>Ponte de Voz Balacopapo ↔ Discord</b><div class="muted">Conecta um canal de voz do Espaço a um canal de voz do Discord em tempo real.</div></div>
          <span id="bridgeSourceBadge" class="pill">Pronta</span>
        </div>
      </div>

      <div class="card">
        <div class="row-between" style="margin-bottom:8px">
          <b>Configuração do Navidrome</b>
          <span class="muted">API Subsonic / OpenSubsonic</span>
        </div>
        <label for="navidromeUrl">URL do Navidrome (LAN ou HTTPS)</label>
        <input type="text" id="navidromeUrl" placeholder="http://192.168.1.50:4533 ou https://musica.exemplo.com">

        <div class="grid-2" style="margin-top:4px">
          <div>
            <label for="navidromeUser">Usuário</label>
            <input type="text" id="navidromeUser" placeholder="seu-usuario" autocomplete="off">
          </div>
          <div>
            <label for="navidromePassword">Senha <span id="navidromePassBadge" class="pill ok" style="display:none;margin-left:6px">✓ Senha salva</span></label>
            <input type="password" id="navidromePassword" placeholder="Digite a senha" autocomplete="new-password">
          </div>
        </div>

        <div class="row" style="margin-top:14px">
          <button class="sec" id="btnTestNavidrome">Testar Navidrome</button>
          <button id="btnSaveNavidrome">Salvar Navidrome</button>
        </div>

        <div id="navidromeErr" class="err-box"></div>
        <div id="navidromeOk" class="ok-box"></div>
      </div>

      <div class="card" id="navidromeBrowserCard" style="display:none">
        <div class="row-between" style="margin-bottom:8px">
          <b>Biblioteca Navidrome</b>
          <span id="navidromeTargetInfo" class="muted"></span>
        </div>
        <div class="row">
          <input type="text" id="navidromeQuery" placeholder="Buscar músicas por título, artista ou álbum..." style="flex:1">
          <button id="btnNavidromeSearch">Buscar</button>
          <button class="sec" id="btnNavidromePlaylists">Playlists</button>
        </div>
        <div id="navidromeBrowseErr" class="err-box"></div>
        <div id="navidromeBrowseOk" class="ok-box"></div>
        <div id="navidromeResults" class="muted" style="margin-top:10px">Busque uma música ou carregue suas playlists.</div>
      </div>

      <div class="card">
        <div class="row-between" style="margin-bottom:8px">
          <b>DLNA / UPnP (Rede Local)</b>
          <span id="dlnaTargetInfo" class="muted"></span>
        </div>

        <div class="row">
          <button id="btnDlnaDiscover">Descobrir na Rede (SSDP)</button>
          <input type="text" id="dlnaManualUrl" placeholder="http://192.168.1.50:8200/rootDesc.xml" style="flex:1">
          <button class="sec" id="btnDlnaAddManual">Adicionar</button>
        </div>

        <label for="dlnaServerSelect">Dispositivo DLNA</label>
        <div class="row">
          <select id="dlnaServerSelect" style="flex:1">
            <option value="">Nenhum dispositivo DLNA carregado</option>
          </select>
          <button class="sec" id="btnDlnaEnqueueFolder">+ Enfileirar pasta</button>
        </div>

        <div id="dlnaBreadcrumbs" class="crumbs"></div>

        <div class="row" style="margin-top:10px">
          <input type="text" id="dlnaSearchQuery" placeholder="Buscar faixas no dispositivo DLNA selecionado..." style="flex:1">
          <button class="sec" id="btnDlnaSearch">Buscar</button>
        </div>

        <div id="dlnaErr" class="err-box"></div>
        <div id="dlnaOk" class="ok-box"></div>
        <div id="dlnaResults" class="muted" style="margin-top:10px">Clique em "Descobrir na Rede (SSDP)" ou informe a URL XML de um dispositivo DLNA da rede local.</div>
      </div>
    </section>

    <!-- TAB: CONEXÃO & ATUALIZAÇÕES -->
    <section id="tab-connect" class="tab">
      <h2>Conexão &amp; Atualizações</h2>

      <div class="card">
        <div class="row-between" style="margin-bottom:8px">
          <div>
            <b>Perfis de Conexão (Espaços / API Keys)</b>
            <div class="muted" style="margin-top:2px">Salve múltiplos Espaços e alterne rapidamente entre chaves e configurações da Ponte Discord.</div>
          </div>
          <button class="sec sm" id="btnToggleNewProfile">+ Novo perfil</button>
        </div>
        <div id="profilesList" class="muted">Carregando perfis…</div>

        <div id="newProfileBox" style="display:none;margin-top:12px;padding-top:12px;border-top:1px solid var(--border)">
          <div class="grid-2">
            <div>
              <label for="newProfileName">Nome do perfil</label>
              <input type="text" id="newProfileName" placeholder="Ex.: Espaço da Galera">
            </div>
            <div>
              <label for="newProfileBotName">Nome do bot (opcional)</label>
              <input type="text" id="newProfileBotName" placeholder="Balacopapo Música">
            </div>
          </div>
          <label for="newProfileUrl">URL da instância Balacopapo</label>
          <input type="text" id="newProfileUrl" placeholder="https://seu-balacopapo.com">
          <label for="newProfileKey">Chave de API do Espaço</label>
          <input type="password" id="newProfileKey" placeholder="bp_..." autocomplete="new-password">
          <label class="ch-check" style="margin-top:10px">
            <input type="checkbox" id="newProfileActivate" checked> Ativar este perfil imediatamente
          </label>
          <div class="row" style="margin-top:12px">
            <button id="btnCreateProfile">Criar perfil</button>
            <button class="sec" id="btnCancelNewProfile">Cancelar</button>
          </div>
        </div>
        <div id="profilesErr" class="err-box"></div>
        <div id="profilesOk" class="ok-box"></div>
      </div>

      <div class="card">
        <label for="profileName">Nome do perfil atual</label>
        <input type="text" id="profileName" placeholder="Perfil Padrão">

        <label for="baseUrl">URL da instância Balacopapo</label>
        <input type="text" id="baseUrl" placeholder="https://seu-balacopapo.com">

        <label for="apiKey">Chave de API do Espaço (Configurações do Espaço → API &amp; Apps, escopos "music" e/ou "voice_bridge") <span id="keySavedBadge" class="pill ok" style="display:none;margin-left:6px">✓ Chave salva</span></label>
        <input type="password" id="apiKey" placeholder="bp_...">

        <div id="scopesRow" class="row" style="margin-top:8px;display:none">
          <span class="muted">Escopos ativos:</span>
          <div id="scopesBadges" class="row"></div>
        </div>

        <div class="grid-2" style="margin-top:4px">
          <div>
            <label for="botName">Nome do bot de música na call</label>
            <input type="text" id="botName" placeholder="Balacopapo Música">
          </div>
          <div>
            <label for="cacheMaxMb">Limite do cache (MB)</label>
            <input type="number" id="cacheMaxMb" min="100" max="50000" value="2048">
          </div>
        </div>

        <label for="botAvatarUrl">Foto do bot de música (URL de imagem PNG/JPG/WebP — opcional)</label>
        <div class="row" style="margin-top:4px">
          <img id="botAvatarPreview" alt="" style="width:36px;height:36px;border-radius:50%;object-fit:cover;background:var(--surface-2);border:1px solid var(--border);display:none">
          <input type="text" id="botAvatarUrl" placeholder="https://exemplo.com/avatar-bot.png" style="flex:1">
        </div>

        <div class="row" style="margin-top:14px">
          <button class="sec" id="btnTest">Testar conexão</button>
          <button id="btnSaveStart">Salvar e conectar</button>
          <button class="danger" id="btnStopBot">Parar bot</button>
        </div>

        <div id="connErr" class="err-box"></div>
        <div id="connOk" class="ok-box"></div>
      </div>

      <div class="card">
        <b>Canais de voz monitorados (Player de Música)</b>
        <div class="muted" style="margin-top:2px">Se nenhum for marcado, o bot monitora todos os canais de voz do Espaço.</div>
        <div id="channelChecks" class="muted" style="margin-top:8px">Clique em "Testar conexão" ou conecte para listar os canais.</div>
      </div>

      <div class="card">
        <div class="row-between" style="margin-bottom:8px">
          <div>
            <b>Atualizações Automáticas</b>
            <div class="muted" style="margin-top:2px">
              Versão atual: <code id="updCurrentVersion">—</code> <span id="updCurrentCommit" class="muted"></span> · <span id="updCapabilityText" class="muted">Modo: verificando…</span>
            </div>
          </div>
          <span id="updPhasePill" class="pill">Aguardando</span>
        </div>

        <div class="grid-2" style="align-items:end">
          <div>
            <label for="updChannel">Canal de atualização</label>
            <select id="updChannel">
              <option value="stable">Estável (recomendado)</option>
              <option value="alpha">Alpha / Edge (novidades antecipadas)</option>
            </select>
          </div>
          <div class="row" style="justify-content:flex-end">
            <button class="sec" id="btnCheckUpdate">Verificar agora</button>
            <button class="ok-btn" id="btnApplyUpdate" style="display:none">Reiniciar e aplicar</button>
          </div>
        </div>

        <div id="updStatusText" class="muted" style="margin-top:10px">Verificação automática ativa em segundo plano.</div>
        <div id="updManualWrap" style="margin-top:6px;display:none">
          <a id="updManualLink" class="link-inline" href="#" target="_blank" rel="noopener noreferrer">Abrir página de download da release</a>
        </div>
        <div id="updErr" class="err-box"></div>
        <div id="updOk" class="ok-box"></div>
      </div>

      <div class="card">
        <div class="row-between" style="margin-bottom:8px">
          <div>
            <b>Backup de Configurações (Exportar / Importar)</b>
            <div class="muted" style="margin-top:2px">Exporta ou restaura todos os perfis, chaves de API, tokens da Ponte Discord, Navidrome, DLNA e preferências protegidos por senha (AES-256-GCM + scrypt).</div>
          </div>
          <span class="pill ok">🔒 AES-256-GCM</span>
        </div>

        <label for="backupPassword">Senha do backup (mínimo 4 caracteres — usada para criptografar ao exportar e descriptografar ao importar)</label>
        <input type="password" id="backupPassword" placeholder="Digite a senha do backup" autocomplete="new-password">

        <div class="row" style="margin-top:12px">
          <button id="btnExportConfig">🔒 Exportar backup criptografado (.json)</button>
          <button class="sec" id="btnImportConfig">⬆ Importar backup (.json)</button>
          <input type="file" id="importConfigInput" accept=".json,application/json" style="display:none">
        </div>
        <div id="backupErr" class="err-box"></div>
        <div id="backupOk" class="ok-box"></div>
      </div>

      <div class="card">
        <div class="row-between">
          <div>
            <b>Ferramentas &amp; Cache local</b>
            <div id="toolsInfo" class="muted" style="margin-top:4px">Verificando cache...</div>
          </div>
          <div class="row">
            <button class="sec" id="btnUpdateYtdlp">Atualizar yt-dlp</button>
            <button class="sec" id="btnClearCache">Limpar cache</button>
          </div>
        </div>
        <div id="toolsErr" class="err-box"></div>
        <div id="toolsOk" class="ok-box"></div>
      </div>
    </section>

    <!-- TAB: LOGS -->
    <section id="tab-logs" class="tab">
      <div class="row-between" style="margin-bottom:14px">
        <h2 style="margin:0">Logs do Serviço</h2>
        <div class="row">
          <button class="sec" id="btnCopyLogs">Copiar</button>
          <button class="sec" id="btnClearLogs">Limpar</button>
        </div>
      </div>
      <pre id="logsBox" class="logs"></pre>
    </section>
  </main>
</div>

<script src="/livekit-client.js"></script>
<script>
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const fmt = s => { s = Math.max(0, Math.floor(s || 0)); const m = Math.floor(s / 60), r = s % 60; return m + ':' + String(r).padStart(2, '0'); };
const authHeaders = (extra = {}) => {
  const h = Object.assign({}, extra);
  if (window.__BP_UI_TOKEN__) h['X-BP-Auth'] = window.__BP_UI_TOKEN__;
  return h;
};
const api = async (p, o = {}) => {
  const opts = Object.assign({}, o, { headers: authHeaders(o && o.headers ? o.headers : {}) });
  const r = await fetch(p, opts);
  const j = await r.json();
  if (!r.ok) {
    const err = new Error(j.error || ('HTTP ' + r.status));
    err.status = r.status;
    err.code = j.code;
    err.botName = j.botName;
    throw err;
  }
  return j;
};

let lastStatus = null;
let selectedChannelId = '';
let selectedChannelIdsConfig = [];
let availableChannels = [];
let savedProfiles = [];
let activeProfileId = '';
let refreshSeq = 0;
let refreshAbort = null;
let volDebounce = null;
let draggingVol = false;
let navidromeConfigured = false;

// Estado da Ponte Discord
let savedBridgeBalacopapoChannelId = '';
let savedDiscordGuildId = '';
let savedDiscordChannelId = '';
let discordGuilds = [];
let discordChannels = [];
let draggingBridgeVol = false;
let bridgeVolDebounce = null;

// Estado do DLNA
let dlnaServers = [];
let selectedDlnaServerId = '';
let dlnaBreadcrumbs = [{ id: '0', title: 'Raiz' }];
let currentDlnaObjectId = '0';

// ─── Helpers WebRTC Estéreo (escopo estrito por Room, multi m=audio BUNDLE) ───
function buildOpusFmtpParams(rawConfig, maxBitrateBps, stereo) {
  const order = [];
  const map = new Map();
  const parts = String(rawConfig || '').split(';');
  for (const raw of parts) {
    const token = raw.trim();
    if (!token) continue;
    const eq = token.indexOf('=');
    const key = (eq >= 0 ? token.slice(0, eq) : token).trim();
    const lower = key.toLowerCase();
    if (lower === 'stereo' || lower === 'sprop-stereo' || lower === 'usedtx' || lower === 'maxaveragebitrate') {
      continue;
    }
    if (!map.has(lower)) order.push(lower);
    map.set(lower, eq >= 0 ? (key + '=' + token.slice(eq + 1).trim()) : key);
  }
  const setParam = (k, v) => {
    const lower = k.toLowerCase();
    if (!map.has(lower)) order.push(lower);
    map.set(lower, k + '=' + v);
  };
  setParam('usedtx', '0');
  if (maxBitrateBps > 0) setParam('maxaveragebitrate', String(Math.round(maxBitrateBps)));
  if (stereo) {
    setParam('stereo', '1');
    setParam('sprop-stereo', '1');
  } else {
    setParam('stereo', '0');
  }
  return order.map(k => map.get(k)).join(';');
}

function mungeStereoOpusSdp(sdp, maxBitrateBps, stereo) {
  if (!sdp || typeof sdp !== 'string') return sdp;
  const eol = sdp.indexOf('\\r\\n') >= 0 ? '\\r\\n' : '\\n';
  const lines = sdp.split(/\\r?\\n/);
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!/^m=audio\\b/i.test(line)) {
      out.push(line);
      i++;
      continue;
    }
    const secStart = i;
    i++;
    while (i < lines.length && !/^m=/i.test(lines[i])) i++;
    const secLines = lines.slice(secStart, i);
    const opusPts = [];
    for (const sl of secLines) {
      const m = sl.match(/^a=rtpmap:(\\d+)\\s+opus\\/48000\\/2\\b/i);
      if (m && !opusPts.includes(m[1])) opusPts.push(m[1]);
    }
    if (!opusPts.length) {
      for (const sl of secLines) out.push(sl);
      continue;
    }
    const seenPts = new Set();
    const updatedSec = [];
    for (const sl of secLines) {
      const fm = sl.match(/^a=fmtp:(\\d+)\\s*(.*)$/i);
      if (fm && opusPts.includes(fm[1])) {
        const pt = fm[1];
        seenPts.add(pt);
        updatedSec.push('a=fmtp:' + pt + ' ' + buildOpusFmtpParams(fm[2], maxBitrateBps, stereo));
      } else {
        updatedSec.push(sl);
      }
    }
    for (const pt of opusPts) {
      if (seenPts.has(pt)) continue;
      const fmtpLine = 'a=fmtp:' + pt + ' ' + buildOpusFmtpParams('', maxBitrateBps, stereo);
      const rtpmapRe = new RegExp('^a=rtpmap:' + pt + '\\\\b', 'i');
      const rtpmapIdx = updatedSec.findIndex(sl => rtpmapRe.test(sl));
      if (rtpmapIdx >= 0) updatedSec.splice(rtpmapIdx + 1, 0, fmtpLine);
      else updatedSec.push(fmtpLine);
    }
    for (const sl of updatedSec) out.push(sl);
  }
  return out.join(eol);
}

function patchPeerConnection(pc, maxBitrateBps, stereo) {
  if (!pc || pc.__bpStereoPatched) return;
  pc.__bpStereoPatched = true;
  if (typeof pc.createOffer === 'function') {
    const origCreateOffer = pc.createOffer.bind(pc);
    pc.createOffer = async (opts) => {
      const desc = await origCreateOffer(opts);
      if (desc && desc.sdp) {
        return { type: desc.type, sdp: mungeStereoOpusSdp(desc.sdp, maxBitrateBps, stereo) };
      }
      return desc;
    };
  }
  if (typeof pc.setLocalDescription === 'function') {
    const origSetLocal = pc.setLocalDescription.bind(pc);
    pc.setLocalDescription = async (desc) => {
      if (desc && desc.sdp) {
        desc = { type: desc.type, sdp: mungeStereoOpusSdp(desc.sdp, maxBitrateBps, stereo) };
      }
      return origSetLocal(desc);
    };
  }
  if (typeof pc.setRemoteDescription === 'function') {
    const origSetRemote = pc.setRemoteDescription.bind(pc);
    pc.setRemoteDescription = async (desc) => {
      if (desc && desc.sdp) {
        desc = { type: desc.type, sdp: mungeStereoOpusSdp(desc.sdp, maxBitrateBps, stereo) };
      }
      return origSetRemote(desc);
    };
  }
}

function installRoomStereoSdpMunging(room, maxBitrateBps, stereo) {
  const engine = room && room.engine;
  if (!engine || typeof engine.configure !== 'function') return;
  const patchTransport = (pub) => {
    if (!pub || pub.__bpTransportPatched) return;
    pub.__bpTransportPatched = true;
    if (pub._pc) patchPeerConnection(pub._pc, maxBitrateBps, stereo);
    if (typeof pub.createPC === 'function') {
      const origCreatePC = pub.createPC.bind(pub);
      pub.createPC = function () {
        const pc = origCreatePC();
        patchPeerConnection(pc, maxBitrateBps, stereo);
        return pc;
      };
    }
  };
  const origConfigure = engine.configure.bind(engine);
  engine.configure = async function (...args) {
    const res = await origConfigure(...args);
    patchTransport(engine.pcManager && engine.pcManager.publisher);
    return res;
  };
  if (engine.pcManager && engine.pcManager.publisher) {
    patchTransport(engine.pcManager.publisher);
  }
}

async function preparePublishAudioTrack(track, stereo) {
  if (!track) return;
  const constraints = {
    echoCancellation: false,
    noiseSuppression: false,
    autoGainControl: false,
  };
  if (stereo) constraints.channelCount = 2;
  if (typeof track.applyConstraints === 'function') {
    try { await track.applyConstraints(constraints); } catch {}
  }
  if (!stereo) return;
  const origGetSettings = typeof track.getSettings === 'function' ? track.getSettings.bind(track) : null;
  if (origGetSettings) {
    track.getSettings = () => {
      const base = origGetSettings() || {};
      return base.channelCount === 2 ? base : Object.assign({}, base, { channelCount: 2 });
    };
  }
  const origGetConstraints = typeof track.getConstraints === 'function' ? track.getConstraints.bind(track) : null;
  if (origGetConstraints) {
    track.getConstraints = () => {
      const base = origGetConstraints() || {};
      return base.channelCount === 2 ? base : Object.assign({}, base, { channelCount: 2 });
    };
  }
}

async function applySenderMaxBitrate(pub, maxBitrateBps) {
  const sender = pub && pub.track && pub.track.sender;
  if (!sender || typeof sender.getParameters !== 'function' || typeof sender.setParameters !== 'function') return;
  try {
    const params = sender.getParameters() || {};
    if (!Array.isArray(params.encodings) || !params.encodings.length) params.encodings = [{}];
    params.encodings[0].maxBitrate = maxBitrateBps;
    await sender.setParameters(params);
  } catch {}
}

// ─── WebVoiceEngine: publica áudio 48 kHz ESTÉREO real via livekit-client (forceStereo + TF_STEREO) ───
const engines = new Map();

class WebVoiceEngine {
  constructor(channelId) {
    this.channelId = channelId;
    this.sessionId = null;
    this.room = null;
    this.connecting = false;
    this.ctx = null;
    this.gain = null;
    this.dest = null;
    this.audio = null;
    this.playingGen = -1;
    this.endingGen = -1;
    this.completedGen = -1;
    this.occupiedUntil = 0;
    this.startSec = 0;
    this.posTimer = null;
  }

  ensureAudioGraph() {
    if (this.ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    this.ctx = new AC({ sampleRate: 48000, latencyHint: 'interactive' });
    this.ctx.onstatechange = () => {
      if (this.ctx && this.ctx.state === 'suspended' && this.room) {
        void this.ctx.resume().catch(() => {});
      }
    };
    this.gain = this.ctx.createGain();
    this.gain.gain.value = 0.8;
    this.gain.channelCount = 2;
    this.gain.channelCountMode = 'explicit';
    this.gain.channelInterpretation = 'speakers';
    this.dest = this.ctx.createMediaStreamDestination();
    this.dest.channelCount = 2;
    this.dest.channelCountMode = 'explicit';
    this.dest.channelInterpretation = 'speakers';
    this.audio = document.createElement('audio');
    this.audio.preload = 'none';
    const src = this.ctx.createMediaElementSource(this.audio);
    src.connect(this.gain);
    this.gain.connect(this.dest);

    this.audio.addEventListener('ended', () => {
      const gen = this.playingGen;
      if (gen > 0) void this.notifyEnded(gen, false);
    });
    this.audio.addEventListener('error', () => {
      const gen = this.playingGen;
      if (gen > 0 && this.audio.getAttribute('src')) void this.notifyEnded(gen, true);
    });
  }

  async notifyEnded(gen, failed) {
    if (gen <= 0 || this.completedGen === gen || this.endingGen === gen) return;
    this.endingGen = gen;
    try {
      const r = await fetch('/api/channels/' + encodeURIComponent(this.channelId) + '/ended', {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ gen, failed: Boolean(failed) }),
      });
      if (r.ok) {
        this.completedGen = gen;
        this.endingGen = -1;
        await refresh();
        return;
      }
    } catch {}
    if (this.endingGen === gen) this.endingGen = -1;
  }

  async connect() {
    if (this.room || this.connecting) return;
    this.connecting = true;
    try {
      this.ensureAudioGraph();
      if (this.ctx.state === 'suspended') await this.ctx.resume().catch(() => {});
      const creds = await api('/api/channels/' + encodeURIComponent(this.channelId) + '/lk-token', { method: 'POST' });
      const LK = window.LivekitClient;
      if (!LK) throw new Error('livekit-client não carregado');

      const maxBitrateBps = Math.max(64000, Math.min(510000, Math.round(creds.maxBitrateBps || 510000)));
      const stereo = creds.stereo !== false;

      const room = new LK.Room({ adaptiveStream: false, dynacast: false });
      installRoomStereoSdpMunging(room, maxBitrateBps, stereo);
      await room.connect(creds.url, creds.token, { autoSubscribe: false });

      const track = this.dest.stream.getAudioTracks()[0];
      await preparePublishAudioTrack(track, stereo);
      const pub = await room.localParticipant.publishTrack(track, {
        name: 'music',
        source: LK.Track.Source.Microphone,
        audioPreset: { maxBitrate: maxBitrateBps },
        dtx: false,
        red: false,
        forceStereo: stereo,
      });
      await applySenderMaxBitrate(pub, maxBitrateBps);

      this.room = room;
      this.occupiedUntil = 0;
      const kbps = Math.round(maxBitrateBps / 1000);
      room.on(LK.RoomEvent.Disconnected, () => {
        if (this.room === room) {
          this.room = null;
          this.stopAudio();
          void api('/api/channels/' + encodeURIComponent(this.channelId) + '/voice-state', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ connected: false, info: 'desconectado da sala LiveKit' }),
          }).catch(() => {});
        }
      });

      await api('/api/channels/' + encodeURIComponent(this.channelId) + '/voice-state', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          connected: true,
          info: 'entrou na sala ' + creds.room + ' (' + kbps + ' kbps ' + (stereo ? 'ESTÉREO real' : 'mono') + ')',
        }),
      });
    } catch (err) {
      if (err.status === 409 || err.code === 'bot_channel_occupied') {
        this.occupiedUntil = Date.now() + 15000;
      }
      showBox('playerErr', 'LiveKit: ' + err.message);
      void api('/api/channels/' + encodeURIComponent(this.channelId) + '/voice-state', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ connected: false, info: 'falha LiveKit: ' + err.message }),
      }).catch(() => {});
    } finally {
      this.connecting = false;
    }
  }

  stopAudio() {
    this.playingGen = -1;
    if (this.posTimer) { clearInterval(this.posTimer); this.posTimer = null; }
    if (this.audio) {
      this.audio.pause();
      this.audio.removeAttribute('src');
      this.audio.load();
    }
  }

  async disconnect() {
    this.stopAudio();
    this.sessionId = null;
    this.completedGen = -1;
    this.endingGen = -1;
    this.occupiedUntil = 0;
    const room = this.room;
    this.room = null;
    if (room) await room.disconnect().catch(() => {});
  }

  sync(p) {
    if (p.sessionId) {
      if (this.sessionId && this.sessionId !== p.sessionId) {
        this.stopAudio();
        this.completedGen = -1;
        this.endingGen = -1;
      }
      this.sessionId = p.sessionId;
    }
    if (!p.wantConnected || p.occupiedBy) {
      if (this.room) void this.disconnect();
      else this.stopAudio();
      return;
    }
    if (!this.room && !this.connecting) {
      if (Date.now() >= this.occupiedUntil) void this.connect();
      return;
    }
    if (!this.room || !this.audio || !this.gain || !this.ctx) return;

    const targetGain = Math.max(0, Math.min(1, (p.volume ?? 80) / 100));
    this.gain.gain.setTargetAtTime(targetGain, this.ctx.currentTime, 0.02);

    if (!p.hasInput || p.status === 'idle') {
      if (this.playingGen !== -1) this.stopAudio();
      return;
    }

    if (p.generation <= this.completedGen) {
      return;
    }

    if (this.audio.ended && this.playingGen === p.generation && p.status === 'playing') {
      void this.notifyEnded(p.generation, false);
      return;
    }

    if (this.playingGen !== p.generation) {
      this.completedGen = -1;
      this.endingGen = -1;
      this.playingGen = p.generation;
      this.startSec = p.startSec || 0;
      if (this.ctx.state === 'suspended') void this.ctx.resume().catch(() => {});
      this.audio.src = '/api/channels/' + encodeURIComponent(this.channelId) + '/stream?gen=' + p.generation + (window.__BP_UI_TOKEN__ ? '&token=' + encodeURIComponent(window.__BP_UI_TOKEN__) : '');
      this.audio.load();
      if (p.status === 'playing') void this.audio.play().catch(() => {});
      if (this.posTimer) clearInterval(this.posTimer);
      this.posTimer = setInterval(() => {
        if (!this.audio || this.audio.paused || this.audio.ended || this.playingGen !== p.generation) return;
        const sec = Math.floor(this.startSec + (this.audio.currentTime || 0));
        void api('/api/channels/' + encodeURIComponent(this.channelId) + '/position', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ gen: p.generation, positionSec: sec }),
        }).catch(() => {});
      }, 2000);
      return;
    }

    if (p.status === 'paused' && !this.audio.paused) {
      this.audio.pause();
    } else if (p.status === 'playing' && this.audio.paused && !this.audio.ended) {
      if (this.ctx.state === 'suspended') void this.ctx.resume().catch(() => {});
      void this.audio.play().catch(() => {});
    }
  }
}

function syncVoiceEngines(channels) {
  const activeIds = new Set();
  for (const c of channels || []) {
    if (!c.active || !c.player) continue;
    activeIds.add(c.id);
    let eng = engines.get(c.id);
    if (eng && c.player.sessionId && eng.sessionId && eng.sessionId !== c.player.sessionId) {
      void eng.disconnect();
      engines.delete(c.id);
      eng = null;
    }
    if (!eng) {
      eng = new WebVoiceEngine(c.id);
      engines.set(c.id, eng);
    }
    eng.sync(c.player);
  }
  for (const [id, eng] of engines.entries()) {
    if (!activeIds.has(id)) {
      void eng.disconnect();
      engines.delete(id);
    }
  }
}

// ─── BridgeVoiceEngine: áudio PCM bidirecional 48kHz estéreo (WebSocket ↔ AudioWorklet ↔ LiveKit) ───
const BRIDGE_WORKLET_SOURCE = [
  'class BridgePlaybackProcessor extends AudioWorkletProcessor {',
  '  constructor() {',
  '    super();',
  '    this.cap = 48000;',
  '    this.startFrames = 4800;',
  '    this.targetBuffered = 5760;',
  '    this.maxBuffered = 24000;',
  '    this.fadeLen = 128;',
  '    this.stallFlushQuanta = 28;',
  '    this.left = new Float32Array(this.cap);',
  '    this.right = new Float32Array(this.cap);',
  '    this.r = 0;',
  '    this.w = 0;',
  '    this.count = 0;',
  '    this.playing = false;',
  '    this.fadeInPos = 0;',
  '    this.stalledQuanta = 0;',
  '    this.lastL = 0;',
  '    this.lastR = 0;',
  '    this.port.onmessage = (ev) => {',
  '      if (!(ev.data instanceof ArrayBuffer)) return;',
  '      const sampleShorts = ev.data.byteLength >> 1;',
  '      const frames = sampleShorts >> 1;',
  '      if (frames <= 0) return;',
  '      const pcm = new Int16Array(ev.data, 0, frames * 2);',
  '      this.stalledQuanta = 0;',
  '      for (let i = 0; i < frames; i++) {',
  '        this.left[this.w] = pcm[i * 2] * 0.000030517578125;',
  '        this.right[this.w] = pcm[i * 2 + 1] * 0.000030517578125;',
  '        this.w = (this.w + 1) % this.cap;',
  '        if (this.count < this.cap) { this.count++; } else { this.r = (this.r + 1) % this.cap; }',
  '      }',
  '      if (this.count > this.maxBuffered) {',
  '        const drop = this.count - this.targetBuffered;',
  '        const oldR = this.r;',
  '        const newR = (this.r + drop) % this.cap;',
  '        const blend = Math.min(this.fadeLen, this.targetBuffered);',
  '        for (let k = 0; k < blend; k++) {',
  '          const a = k / blend;',
  '          const fromIdx = (oldR + k) % this.cap;',
  '          const toIdx = (newR + k) % this.cap;',
  '          this.left[toIdx] = this.left[fromIdx] * (1 - a) + this.left[toIdx] * a;',
  '          this.right[toIdx] = this.right[fromIdx] * (1 - a) + this.right[toIdx] * a;',
  '        }',
  '        this.r = newR;',
  '        this.count -= drop;',
  '      }',
  '    };',
  '  }',
  '  process(_inputs, outputs) {',
  '    const out = outputs[0];',
  '    if (!out || !out[0]) return true;',
  '    const outL = out[0];',
  '    const hasR = Boolean(out[1]);',
  '    const outR = out[1] || outL;',
  '    if (!this.playing) {',
  '      if (this.count >= this.startFrames) {',
  '        this.playing = true;',
  '        this.fadeInPos = 0;',
  '        this.stalledQuanta = 0;',
  '      } else if (this.count > 0) {',
  '        this.stalledQuanta++;',
  '        if (this.stalledQuanta >= this.stallFlushQuanta) {',
  '          this.playing = true;',
  '          this.fadeInPos = 0;',
  '          this.stalledQuanta = 0;',
  '        }',
  '      }',
  '    }',
  '    for (let i = 0; i < outL.length; i++) {',
  '      if (this.playing && this.count > 0) {',
  '        let sL = this.left[this.r];',
  '        let sR = this.right[this.r];',
  '        this.r = (this.r + 1) % this.cap;',
  '        this.count--;',
  '        if (this.fadeInPos < this.fadeLen) {',
  '          const a = this.fadeInPos / this.fadeLen;',
  '          sL = this.lastL * (1 - a) + sL * a;',
  '          sR = this.lastR * (1 - a) + sR * a;',
  '          this.fadeInPos++;',
  '        }',
  '        outL[i] = sL;',
  '        if (hasR) outR[i] = sR;',
  '        this.lastL = sL;',
  '        this.lastR = sR;',
  '        if (this.count === 0) {',
  '          this.playing = false;',
  '          this.stalledQuanta = 0;',
  '        }',
  '      } else {',
  '        this.lastL = Math.abs(this.lastL) > 1e-5 ? this.lastL * 0.94 : 0;',
  '        this.lastR = Math.abs(this.lastR) > 1e-5 ? this.lastR * 0.94 : 0;',
  '        outL[i] = this.lastL;',
  '        if (hasR) outR[i] = this.lastR;',
  '      }',
  '    }',
  '    return true;',
  '  }',
  '}',
  'class BridgeCaptureProcessor extends AudioWorkletProcessor {',
  '  constructor() {',
  '    super();',
  '    this.buf = new Int16Array(1920);',
  '    this.pos = 0;',
  '    this.hasSignal = false;',
  '    this.silentTail = 0;',
  '  }',
  '  process(inputs) {',
  '    const inp = inputs[0];',
  '    if (!inp || !inp[0] || !inp[0].length) return true;',
  '    const ch0 = inp[0];',
  '    const ch1 = inp[1] || ch0;',
  '    for (let i = 0; i < ch0.length; i++) {',
  '      const l = ch0[i] || 0;',
  '      const r = ch1[i] || 0;',
  '      if (l > 0.0001 || l < -0.0001 || r > 0.0001 || r < -0.0001) this.hasSignal = true;',
  '      this.buf[this.pos++] = l >= 1 ? 32767 : l <= -1 ? -32768 : (l * 32767) | 0;',
  '      this.buf[this.pos++] = r >= 1 ? 32767 : r <= -1 ? -32768 : (r * 32767) | 0;',
  '      if (this.pos >= 1920) {',
  '        if (this.hasSignal) this.silentTail = 10;',
  '        if (this.hasSignal || this.silentTail > 0) {',
  '          if (!this.hasSignal) this.silentTail--;',
  '          const outBuf = this.buf.buffer;',
  '          this.port.postMessage(outBuf, [outBuf]);',
  '          this.buf = new Int16Array(1920);',
  '        }',
  '        this.pos = 0;',
  '        this.hasSignal = false;',
  '      }',
  '    }',
  '    return true;',
  '  }',
  '}',
  'registerProcessor("bridge-playback", BridgePlaybackProcessor);',
  'registerProcessor("bridge-capture", BridgeCaptureProcessor);',
].join('\\n');

class BridgeVoiceEngine {
  constructor() {
    this.channelId = null;
    this.room = null;
    this.ws = null;
    this.ctx = null;
    this.dest = null;
    this.playbackNode = null;
    this.captureNode = null;
    this.zeroGain = null;
    this.workletUrl = null;
    this.remoteNodes = new Map();
    this.connecting = false;
    this.epoch = 0;
    this.retryAfter = 0;
    this.occupiedChannelId = null;
  }

  attachRemoteTrack(track, publication, participant) {
    const LK = window.LivekitClient;
    if (!LK || !this.room || !this.ctx || !this.captureNode) return;
    if (!track || track.kind !== LK.Track.Kind.Audio) return;
    if (!participant || participant.isLocal || participant === this.room.localParticipant) return;
    const sid = publication?.trackSid || track.sid;
    if (!sid || this.remoteNodes.has(sid)) return;
    const mst = track.mediaStreamTrack;
    if (!mst) return;

    const stream = new MediaStream([mst]);
    const el = document.createElement('audio');
    el.muted = true;
    el.autoplay = true;
    el.srcObject = stream;
    void el.play().catch(() => {});

    const src = this.ctx.createMediaStreamSource(new MediaStream([mst]));
    src.connect(this.captureNode);
    this.remoteNodes.set(sid, { src, el });
  }

  detachRemoteTrack(publication, track) {
    const sid = publication?.trackSid || track?.sid;
    if (!sid) return;
    const entry = this.remoteNodes.get(sid);
    if (!entry) return;
    this.remoteNodes.delete(sid);
    try { entry.src.disconnect(); } catch {}
    try { entry.el.pause(); entry.el.srcObject = null; } catch {}
  }

  async connect(channelId) {
    if (this.connecting) return;
    if (this.room && this.channelId === channelId) return;
    await this.disconnect();

    this.connecting = true;
    const epoch = ++this.epoch;
    this.channelId = channelId;

    try {
      const LK = window.LivekitClient;
      if (!LK) throw new Error('livekit-client não carregado');

      const AC = window.AudioContext || window.webkitAudioContext;
      const ctx = new AC({ sampleRate: 48000, latencyHint: 'interactive' });
      this.ctx = ctx;
      ctx.onstatechange = () => {
        if (this.epoch === epoch && this.ctx === ctx && ctx.state === 'suspended') {
          void ctx.resume().catch(() => {});
        }
      };
      if (ctx.state === 'suspended') await ctx.resume().catch(() => {});
      if (!ctx.audioWorklet) throw new Error('AudioWorklet indisponível neste navegador');

      const blob = new Blob([BRIDGE_WORKLET_SOURCE], { type: 'application/javascript' });
      this.workletUrl = URL.createObjectURL(blob);
      await ctx.audioWorklet.addModule(this.workletUrl);
      if (this.epoch !== epoch) return;

      const playbackNode = new AudioWorkletNode(ctx, 'bridge-playback', {
        numberOfInputs: 0,
        numberOfOutputs: 1,
        outputChannelCount: [2],
        channelCount: 2,
        channelCountMode: 'explicit',
        channelInterpretation: 'speakers',
      });
      const dest = ctx.createMediaStreamDestination();
      dest.channelCount = 2;
      dest.channelCountMode = 'explicit';
      dest.channelInterpretation = 'speakers';
      playbackNode.connect(dest);
      this.playbackNode = playbackNode;
      this.dest = dest;

      const captureNode = new AudioWorkletNode(ctx, 'bridge-capture', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        channelCount: 2,
        channelCountMode: 'explicit',
        channelInterpretation: 'speakers',
      });
      const zeroGain = ctx.createGain();
      zeroGain.gain.value = 0;
      playbackNode.connect(zeroGain);
      captureNode.connect(zeroGain);
      zeroGain.connect(ctx.destination);
      this.captureNode = captureNode;
      this.zeroGain = zeroGain;

      const wsProto = location.protocol === 'https:' ? 'wss://' : 'ws://';
      const ws = new WebSocket(wsProto + location.host + '/ws/bridge' + (window.__BP_UI_TOKEN__ ? '?token=' + encodeURIComponent(window.__BP_UI_TOKEN__) : ''));
      ws.binaryType = 'arraybuffer';
      this.ws = ws;

      ws.onmessage = (ev) => {
        if (this.epoch !== epoch || !this.playbackNode) return;
        if (ev.data instanceof ArrayBuffer) {
          this.playbackNode.port.postMessage(ev.data, [ev.data]);
        }
      };

      captureNode.port.onmessage = (ev) => {
        if (this.epoch !== epoch || !this.ws || this.ws.readyState !== 1) return;
        if (ev.data instanceof ArrayBuffer) {
          this.ws.send(ev.data);
        }
      };

      const creds = await api('/api/bridge/lk-token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ channelId }),
      });
      if (this.epoch !== epoch) return;

      const maxBitrateBps = Math.max(64000, Math.min(510000, Math.round(creds.maxBitrateBps || 510000)));
      const stereo = creds.stereo !== false;

      const room = new LK.Room({ adaptiveStream: false, dynacast: false });
      installRoomStereoSdpMunging(room, maxBitrateBps, stereo);
      this.room = room;

      room.on(LK.RoomEvent.TrackSubscribed, (track, publication, participant) => {
        if (this.epoch !== epoch) return;
        this.attachRemoteTrack(track, publication, participant);
      });
      room.on(LK.RoomEvent.TrackUnsubscribed, (track, publication) => {
        this.detachRemoteTrack(publication, track);
      });
      room.on(LK.RoomEvent.Disconnected, () => {
        if (this.room === room) {
          void api('/api/bridge/lk-state', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ connected: false, info: 'desconectado da sala LiveKit' }),
          }).catch(() => {});
          void this.disconnect();
        }
      });

      await room.connect(creds.url, creds.token, { autoSubscribe: true });
      if (this.epoch !== epoch) {
        await room.disconnect().catch(() => {});
        return;
      }

      if (room.remoteParticipants) {
        for (const p of room.remoteParticipants.values()) {
          const pubs = p.audioTrackPublications ? p.audioTrackPublications.values() : [];
          for (const pub of pubs) {
            if (pub.track) this.attachRemoteTrack(pub.track, pub, p);
          }
        }
      }

      const outTrack = dest.stream.getAudioTracks()[0];
      await preparePublishAudioTrack(outTrack, stereo);
      const pub = await room.localParticipant.publishTrack(outTrack, {
        name: 'discord-bridge',
        source: LK.Track.Source.Microphone,
        audioPreset: { maxBitrate: maxBitrateBps },
        dtx: false,
        red: false,
        forceStereo: stereo,
      });
      await applySenderMaxBitrate(pub, maxBitrateBps);
      this.occupiedChannelId = null;

      const kbps = Math.round(maxBitrateBps / 1000);
      await api('/api/bridge/lk-state', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          connected: true,
          info: 'conectado à sala ' + creds.room + ' (' + kbps + ' kbps ' + (stereo ? 'ESTÉREO' : 'mono') + ')',
        }),
      });
    } catch (err) {
      if (this.epoch === epoch) {
        if (err.status === 409 || err.code === 'bot_channel_occupied') {
          this.occupiedChannelId = channelId;
          this.retryAfter = Date.now() + 60000;
          showBox('bridgeErr', 'Canal ocupado: ' + err.message);
        } else {
          this.retryAfter = Date.now() + 5000;
          showBox('bridgeErr', 'Ponte LiveKit: ' + err.message);
        }
        void api('/api/bridge/lk-state', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ connected: false, info: 'falha LiveKit: ' + err.message }),
        }).catch(() => {});
        await this.disconnect();
      }
    } finally {
      if (this.epoch === epoch) this.connecting = false;
    }
  }

  async disconnect() {
    this.epoch++;
    this.connecting = false;
    this.channelId = null;

    for (const entry of this.remoteNodes.values()) {
      try { entry.src.disconnect(); } catch {}
      try { entry.el.pause(); entry.el.srcObject = null; } catch {}
    }
    this.remoteNodes.clear();

    const room = this.room;
    this.room = null;
    if (room) await room.disconnect().catch(() => {});

    const ws = this.ws;
    this.ws = null;
    if (ws) {
      try { ws.onmessage = null; ws.close(); } catch {}
    }

    if (this.captureNode) {
      try { this.captureNode.port.onmessage = null; this.captureNode.disconnect(); } catch {}
      this.captureNode = null;
    }
    if (this.playbackNode) {
      try { this.playbackNode.disconnect(); } catch {}
      this.playbackNode = null;
    }
    if (this.zeroGain) {
      try { this.zeroGain.disconnect(); } catch {}
      this.zeroGain = null;
    }
    this.dest = null;

    if (this.workletUrl) {
      try { URL.revokeObjectURL(this.workletUrl); } catch {}
      this.workletUrl = null;
    }

    const ctx = this.ctx;
    this.ctx = null;
    if (ctx) await ctx.close().catch(() => {});
  }

  sync(bridge) {
    if (bridge && bridge.state === 'running' && bridge.balacopapoChannelId) {
      if (this.occupiedChannelId && this.occupiedChannelId === bridge.balacopapoChannelId) {
        return;
      }
      if (this.occupiedChannelId && this.occupiedChannelId !== bridge.balacopapoChannelId) {
        this.occupiedChannelId = null;
      }
      if (this.room && this.channelId !== bridge.balacopapoChannelId) {
        this.retryAfter = 0;
        void this.connect(bridge.balacopapoChannelId);
        return;
      }
      if (!this.room && !this.connecting && Date.now() >= this.retryAfter) {
        void this.connect(bridge.balacopapoChannelId);
      }
      return;
    }
    this.retryAfter = 0;
    this.occupiedChannelId = null;
    if (this.room || this.ws || this.ctx || this.connecting) {
      void this.disconnect();
    }
  }
}

const bridgeEngine = new BridgeVoiceEngine();

// ─── Navegação e Helpers de UI ────────────────────────────────────────────────
function switchTab(name) {
  document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
  document.querySelectorAll('.nav-btn').forEach(b => b.classList.toggle('active', b.dataset.tab === name));
  $('tab-' + name).classList.add('active');
}
document.querySelectorAll('.nav-btn').forEach(b => b.onclick = () => switchTab(b.dataset.tab));

function showBox(id, msg) { const el = $(id); el.textContent = msg || ''; el.style.display = msg ? 'block' : 'none'; }

function renderChannelChecks() {
  if (!availableChannels.length) {
    $('channelChecks').textContent = 'Clique em "Testar conexão" ou conecte para listar os canais.';
    return;
  }
  $('channelChecks').innerHTML = availableChannels.map(c =>
    '<label class="ch-check"><input type="checkbox" value="' + esc(c.id) + '" ' +
    (selectedChannelIdsConfig.includes(c.id) ? 'checked' : '') + '> 🔊 ' + esc(c.name) +
    (c.activeBot ? ' <span class="pill accent">Em uso: ' + esc(c.activeBot.botName) + '</span>' : '') +
    '</label>'
  ).join('');
  $('channelChecks').querySelectorAll('input').forEach(inp => {
    inp.onchange = () => {
      selectedChannelIdsConfig = [...$('channelChecks').querySelectorAll('input:checked')].map(i => i.value);
    };
  });
}

function renderBridgeBalacopapoSelect() {
  const sel = $('bridgeBalacopapoChannel');
  const prev = sel.value || savedBridgeBalacopapoChannelId;
  if (!availableChannels.length) {
    sel.innerHTML = '<option value="">Conecte a um Espaço para listar canais</option>';
    return;
  }
  sel.innerHTML = availableChannels.map(c =>
    '<option value="' + esc(c.id) + '">🔊 ' + esc(c.name) + (c.activeBot ? ' (em uso: ' + esc(c.activeBot.botName) + ')' : '') + '</option>'
  ).join('');
  if (availableChannels.some(c => c.id === prev)) sel.value = prev;
  else sel.value = availableChannels[0].id;
}

function renderProfiles(profiles, activeId) {
  savedProfiles = Array.isArray(profiles) ? profiles : [];
  activeProfileId = activeId || '';
  const quick = $('quickProfileSelect');
  if (quick) {
    quick.innerHTML = savedProfiles.length
      ? savedProfiles.map(p => '<option value="' + esc(p.id) + '"' + (p.id === activeProfileId ? ' selected' : '') + '>' + esc(p.name) + '</option>').join('')
      : '<option value="">Perfil Padrão</option>';
    if (activeProfileId) quick.value = activeProfileId;
  }
  const list = $('profilesList');
  if (!list) return;
  if (!savedProfiles.length) {
    list.innerHTML = '<span class="muted">Nenhum perfil cadastrado.</span>';
    return;
  }
  list.innerHTML = savedProfiles.map(p =>
    '<div class="source-card">' +
      '<div>' +
        '<b>' + esc(p.name) + '</b> ' +
        (p.isActive ? '<span class="pill ok">Ativo</span> ' : '') +
        (p.discordTokenSet ? '<span class="pill accent">Ponte configurada</span>' : '') +
        '<div class="muted">' + esc(p.baseUrl || 'URL do Espaço não configurada') + (p.hasApiKey ? ' · Chave salva' : ' · Sem chave') + '</div>' +
      '</div>' +
      '<div class="row">' +
        (!p.isActive ? '<button class="sm" data-prof-use="' + esc(p.id) + '">Usar</button>' : '') +
        '<button class="sec sm" data-prof-rename="' + esc(p.id) + '">Renomear</button>' +
        '<button class="danger sm" data-prof-del="' + esc(p.id) + '"' + (savedProfiles.length <= 1 ? ' disabled' : '') + '>Remover</button>' +
      '</div>' +
    '</div>'
  ).join('');

  list.querySelectorAll('[data-prof-use]').forEach(btn => {
    btn.onclick = () => void activateProfile(btn.getAttribute('data-prof-use'));
  });
  list.querySelectorAll('[data-prof-rename]').forEach(btn => {
    btn.onclick = () => {
      const id = btn.getAttribute('data-prof-rename');
      const cur = savedProfiles.find(x => x.id === id);
      if (!cur) return;
      const nextName = window.prompt('Novo nome para o perfil:', cur.name);
      if (!nextName || !nextName.trim()) return;
      void renameProfile(id, nextName.trim());
    };
  });
  list.querySelectorAll('[data-prof-del]').forEach(btn => {
    btn.onclick = () => void deleteProfile(btn.getAttribute('data-prof-del'));
  });
}

function disconnectLocalEngines() {
  for (const eng of engines.values()) void eng.disconnect();
  engines.clear();
  void bridgeEngine.disconnect();
}

function resetLocalProfileState() {
  disconnectLocalEngines();
  availableChannels = [];
  discordGuilds = [];
  discordChannels = [];
  selectedChannelId = '';
  selectedChannelIdsConfig = [];
  savedBridgeBalacopapoChannelId = '';
  savedDiscordGuildId = '';
  savedDiscordChannelId = '';
  $('apiKey').value = '';
  $('discordBotToken').value = '';
  $('channelSelect').innerHTML = '';
  $('discordGuildSelect').innerHTML = '<option value="">Clique em "Carregar comunidades"</option>';
  $('discordChannelSelect').innerHTML = '<option value="">Selecione uma Comunidade Discord</option>';
  renderChannelChecks();
  renderBridgeBalacopapoSelect();
  showBox('connErr', ''); showBox('connOk', '');
  showBox('bridgeErr', ''); showBox('bridgeOk', '');
  showBox('playerErr', '');
}

async function activateProfile(id) {
  if (!id || id === activeProfileId) return;
  showBox('profilesErr', ''); showBox('profilesOk', '');
  try {
    resetLocalProfileState();
    await api('/api/profiles/' + encodeURIComponent(id) + '/activate', { method: 'POST' });
    await loadSettings();
    await refresh();
    showBox('profilesOk', 'Perfil alterado!');
  } catch (e) {
    showBox('profilesErr', e.message);
    await loadSettings().catch(() => {});
  }
}

async function renameProfile(id, name) {
  showBox('profilesErr', ''); showBox('profilesOk', '');
  try {
    await api('/api/profiles/' + encodeURIComponent(id), {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    });
    await loadSettings();
    showBox('profilesOk', 'Perfil renomeado.');
  } catch (e) { showBox('profilesErr', e.message); }
}

async function deleteProfile(id) {
  showBox('profilesErr', ''); showBox('profilesOk', '');
  try {
    const wasActive = id === activeProfileId;
    if (wasActive) resetLocalProfileState();
    await api('/api/profiles/' + encodeURIComponent(id), { method: 'DELETE' });
    await loadSettings();
    await refresh();
    showBox('profilesOk', 'Perfil removido.');
  } catch (e) { showBox('profilesErr', e.message); }
}

function updateAvatarPreview(imgId, url) {
  const img = $(imgId);
  const clean = (url || '').trim();
  if (clean.startsWith('http://') || clean.startsWith('https://')) { img.src = clean; img.style.display = 'block'; }
  else { img.removeAttribute('src'); img.style.display = 'none'; }
}

async function loadSettings() {
  const s = await api('/api/settings');
  renderProfiles(s.profiles || [], s.activeProfileId || '');
  $('profileName').value = s.activeProfileName || '';
  $('baseUrl').value = s.baseUrl || '';
  $('botName').value = s.botName || 'Balacopapo Música';
  $('botAvatarUrl').value = s.botAvatarUrl || '';
  updateAvatarPreview('botAvatarPreview', s.botAvatarUrl || '');
  $('cacheMaxMb').value = s.cacheMaxMb || 2048;
  $('apiKey').placeholder = s.hasApiKey ? '•••••••••••••••• (salva — digite só se quiser trocar)' : 'bp_...';
  $('keySavedBadge').style.display = s.hasApiKey ? 'inline-flex' : 'none';

  $('navidromeUrl').value = s.navidromeUrl || '';
  $('navidromeUser').value = s.navidromeUser || '';
  $('navidromePassword').value = '';
  $('navidromePassword').placeholder = s.navidromePasswordSet
    ? '•••••••••••••••• (salva — digite só se quiser trocar)'
    : 'Digite a senha';
  $('navidromePassBadge').style.display = s.navidromePasswordSet ? 'inline-flex' : 'none';
  navidromeConfigured = Boolean(s.navidromeUrl && s.navidromeUser && s.navidromePasswordSet);
  $('navidromeSourceBadge').textContent = navidromeConfigured ? 'Ativo' : 'Não configurado';
  $('navidromeSourceBadge').className = 'pill ' + (navidromeConfigured ? 'ok' : '');
  $('navidromeBrowserCard').style.display = navidromeConfigured ? 'block' : 'none';

  $('updChannel').value = s.updateChannel === 'alpha' ? 'alpha' : 'stable';

  $('discordBotToken').value = '';
  $('discordBotToken').placeholder = s.discordTokenSet
    ? '•••••••••••••••• (salvo — digite só se quiser trocar)'
    : 'Cole o token do seu bot do Discord';
  $('discordTokenSavedBadge').style.display = s.discordTokenSet ? 'inline-flex' : 'none';
  $('bridgeBotName').value = s.bridgeBotName || 'Ponte Discord';
  $('bridgeBotAvatarUrl').value = s.bridgeBotAvatarUrl || '';
  updateAvatarPreview('bridgeBotAvatarPreview', s.bridgeBotAvatarUrl || '');
  savedBridgeBalacopapoChannelId = s.bridgeBalacopapoChannelId || '';
  savedDiscordGuildId = s.discordGuildId || '';
  savedDiscordChannelId = s.discordChannelId || '';
  if (!draggingBridgeVol) {
    $('volD2B').value = s.discordToBalacopapoVolume ?? 100;
    $('volD2BText').textContent = (s.discordToBalacopapoVolume ?? 100) + '%';
    $('volB2D').value = s.balacopapoToDiscordVolume ?? 100;
    $('volB2DText').textContent = (s.balacopapoToDiscordVolume ?? 100) + '%';
  }

  selectedChannelIdsConfig = s.channelIds || [];
  if (!s.baseUrl || !s.hasApiKey) switchTab('connect');
  if (s.discordTokenSet && !discordGuilds.length) {
    void loadDiscordGuilds(true);
  }
}

async function loadCache() {
  try {
    const c = await api('/api/cache');
    const mb = (c.bytes / (1024 * 1024)).toFixed(1);
    const t = lastStatus?.tools;
    const ytVer = t?.ytdlpVersion ? ('yt-dlp ' + t.ytdlpVersion) : 'yt-dlp';
    const toolsTxt = t ? (' · ' + ytVer + ' e ffmpeg prontos') : '';
    $('toolsInfo').textContent = c.files + ' arquivo(s) em cache (' + mb + ' MB)' + toolsTxt;
  } catch {}
}

function activeChannelObj() {
  const chs = (lastStatus?.channels || []).filter(c => c.active);
  if (!chs.length) return null;
  return chs.find(c => c.id === selectedChannelId) || chs[0];
}

let dismissedUpdateVersion = '';
let lastUpdateVersion = '';

function renderUpdateStatus(u) {
  if (!u) return;
  $('updCurrentVersion').textContent = 'v' + (u.currentVersion || '1.3.0');
  $('updCurrentCommit').textContent = u.currentCommit ? ('(' + String(u.currentCommit).slice(0, 7) + ')') : '';
  const capLabels = {
    auto: 'Atualização automática no lugar',
    installer: 'Atualização via instalador Windows',
    manual: 'Download manual',
  };
  $('updCapabilityText').textContent = capLabels[u.capability] || (u.canAutoApply ? capLabels.auto : capLabels.manual);
  if (document.activeElement !== $('updChannel')) {
    $('updChannel').value = u.channel === 'alpha' ? 'alpha' : 'stable';
  }

  const phasePill = $('updPhasePill');
  const statusText = $('updStatusText');
  const applyBtn = $('btnApplyUpdate');
  const footBtn = $('btnUpdateReady');
  const manualWrap = $('updManualWrap');
  const manualLink = $('updManualLink');
  const toast = $('updateToast');
  const toastTitle = $('updToastTitle');
  const toastSub = $('updToastSub');
  const toastApply = $('btnToastApply');
  const toastManual = $('updToastManualLink');

  manualWrap.style.display = 'none';
  applyBtn.style.display = 'none';
  footBtn.style.display = 'none';
  toast.style.display = 'none';
  toast.classList.remove('manual');
  toastApply.style.display = 'none';
  toastManual.style.display = 'none';

  lastUpdateVersion = u.version || '';

  if (u.phase === 'checking') {
    phasePill.textContent = 'Verificando…';
    phasePill.className = 'pill accent';
    statusText.textContent = 'Consultando releases no GitHub…';
  } else if (u.phase === 'downloading') {
    const pct = typeof u.percent === 'number' ? (u.percent + '%') : '';
    phasePill.textContent = 'Baixando ' + pct;
    phasePill.className = 'pill accent';
    statusText.textContent = 'Baixando atualização ' + (u.version || '') + (pct ? (' (' + pct + ')') : '') + '…';
  } else if (u.phase === 'ready') {
    phasePill.textContent = 'Pronta para aplicar';
    phasePill.className = 'pill ok';
    const isInstaller = u.capability === 'installer';
    statusText.textContent = isInstaller
      ? ('Instalador ' + (u.version || '') + ' baixado e verificado por SHA-256. Clique para atualizar.')
      : ('Atualização ' + (u.version || '') + ' baixada e verificada por SHA-256. Reinicie para aplicar (ou será aplicada ao reabrir).');
    applyBtn.textContent = isInstaller ? 'Atualizar com instalador' : 'Reiniciar e aplicar';
    applyBtn.style.display = 'inline-flex';
    footBtn.style.display = 'block';
    footBtn.textContent = '↑ Atualizar ' + (u.version || '') + (isInstaller ? '' : ' — Reiniciar');
    if (lastUpdateVersion !== dismissedUpdateVersion) {
      toastTitle.textContent = 'Nova atualização pronta (' + (u.version || 'nova versão') + ')';
      toastSub.textContent = isInstaller
        ? 'Verificada por SHA-256. O instalador atualizará mantendo seus perfis e chaves.'
        : 'Baixada e verificada por SHA-256. Reinicie agora ou ao fechar o aplicativo.';
      toastApply.textContent = isInstaller ? 'Atualizar agora' : 'Reiniciar e atualizar';
      toastApply.style.display = 'inline-flex';
      toast.style.display = 'flex';
    }
  } else if (u.phase === 'up-to-date') {
    phasePill.textContent = 'Atualizado';
    phasePill.className = 'pill ok';
    statusText.textContent = 'Você está na versão mais recente do canal ' + (u.channel === 'alpha' ? 'Alpha / Edge' : 'Estável') + '.';
  } else if (u.phase === 'manual') {
    phasePill.textContent = 'Download manual';
    phasePill.className = 'pill accent';
    statusText.textContent = (u.version ? ('Nova versão ' + u.version + ': ') : '') + (u.message || 'Baixe manualmente pela página de releases.');
    if (u.releaseUrl && /^https?:\\/\\//i.test(u.releaseUrl)) {
      manualLink.href = u.releaseUrl;
      manualWrap.style.display = 'block';
      if (lastUpdateVersion && lastUpdateVersion !== dismissedUpdateVersion) {
        toast.classList.add('manual');
        toastTitle.textContent = 'Nova versão disponível (' + u.version + ')';
        toastSub.textContent = u.message || 'Baixe pela página de releases do GitHub.';
        toastManual.href = u.releaseUrl;
        toastManual.style.display = 'inline';
        toast.style.display = 'flex';
      }
    }
  } else if (u.phase === 'failed') {
    phasePill.textContent = 'Falhou';
    phasePill.className = 'pill err';
    statusText.textContent = u.message || 'Falha ao verificar atualizações.';
  } else {
    phasePill.textContent = 'Aguardando';
    phasePill.className = 'pill';
    statusText.textContent = 'Verificação automática ativa em segundo plano.';
  }
}

function renderBridgeStatus(b, scopes) {
  const hasVoiceBridge = Array.isArray(scopes) && scopes.includes('voice_bridge');
  $('bridgeScopeBanner').style.display = (lastStatus?.state === 'running' && hasVoiceBridge) ? 'none' : 'block';

  const stateLabels = { stopped: 'Parada', connecting: 'Conectando…', running: 'Ativa', error: 'Erro' };
  const stateClasses = { stopped: '', connecting: 'accent', running: 'ok', error: 'err' };
  const st = b?.state || 'stopped';
  $('bridgeStatePill').textContent = stateLabels[st] || st;
  $('bridgeStatePill').className = 'pill ' + (stateClasses[st] || '');

  $('bridgeDiscordPill').className = 'pill ' + (b?.discordConnected ? 'ok' : '');
  $('bridgeDiscordPill').textContent = b?.discordConnected ? '✓ Discord Voz + DAVE' : 'Discord Voz + DAVE';
  $('bridgeBalacopapoPill').className = 'pill ' + (b?.balacopapoConnected ? 'ok' : '');
  $('bridgeBalacopapoPill').textContent = b?.balacopapoConnected ? '✓ Balacopapo LiveKit' : 'Balacopapo LiveKit';

  $('bridgeSourceBadge').textContent = st === 'running' ? 'Ativa' : st === 'connecting' ? 'Conectando…' : 'Pronta';
  $('bridgeSourceBadge').className = 'pill ' + (st === 'running' ? 'ok' : st === 'connecting' ? 'accent' : '');

  $('btnStartBridge').disabled = st === 'connecting' || !hasVoiceBridge || lastStatus?.state !== 'running';
  $('btnStopBridge').disabled = st === 'stopped';

  if (b?.error) showBox('bridgeErr', b.error);

  const speakers = b?.activeDiscordSpeakers || [];
  $('bridgeSpeakers').innerHTML = speakers.length
    ? speakers.map(name => '<span class="pill ok">🎙 ' + esc(name) + '</span>').join('')
    : '<span class="muted">Ninguém falando no Discord no momento.</span>';

  if (!draggingBridgeVol && b) {
    $('volD2B').value = b.discordToBalacopapoVolume ?? 100;
    $('volD2BText').textContent = (b.discordToBalacopapoVolume ?? 100) + '%';
    $('volB2D').value = b.balacopapoToDiscordVolume ?? 100;
    $('volB2DText').textContent = (b.balacopapoToDiscordVolume ?? 100) + '%';
  }
}

function renderStatus(s) {
  lastStatus = s;
  const labels = { stopped: 'Parado', starting: 'Iniciando…', running: 'Conectado', error: 'Erro' };
  $('dot').className = 'dot ' + s.state;
  $('stateLabel').textContent = labels[s.state] || s.state;
  $('spaceName').textContent = s.space ? ('Espaço: ' + s.space) : 'Nenhum Espaço conectado';
  $('quickToggle').textContent = s.state === 'running' ? 'Parar' : 'Conectar';
  if (s.error) showBox('connErr', s.error);

  const scopes = s.scopes || [];
  if (scopes.length) {
    $('scopesRow').style.display = 'flex';
    $('scopesBadges').innerHTML = scopes.map(sc => '<span class="pill accent">' + esc(sc) + '</span>').join('');
  } else {
    $('scopesRow').style.display = 'none';
  }

  if (s.channels?.length) {
    availableChannels = s.channels.map(c => ({ id: c.id, name: c.name, activeBot: c.activeBot || null }));
    renderChannelChecks();
    renderBridgeBalacopapoSelect();
  } else if (s.state === 'stopped') {
    availableChannels = [];
    renderChannelChecks();
    renderBridgeBalacopapoSelect();
  }

  const dlnaCount = typeof s.dlnaCount === 'number' ? s.dlnaCount : 0;
  $('dlnaSourceBadge').textContent = dlnaCount > 0 ? (dlnaCount + ' dispositivo(s)') : 'Pronto';
  $('dlnaSourceBadge').className = 'pill ' + (dlnaCount > 0 ? 'ok' : 'accent');

  renderUpdateStatus(s.update);
  renderBridgeStatus(s.bridge, scopes);
  bridgeEngine.sync(s.bridge);

  const activeChs = (s.channels || []).filter(c => c.active);
  syncVoiceEngines(s.channels);

  const hasMusic = scopes.includes('music');
  $('notConnectedBanner').style.display = activeChs.length ? 'none' : 'block';
  $('playerArea').style.display = activeChs.length ? 'block' : 'none';
  if (!activeChs.length) {
    if (s.state === 'running' && !hasMusic) {
      $('notConnectedTitle').textContent = 'Conectado sem escopo de música.';
      $('notConnectedText').innerHTML = 'A chave de API atual possui apenas <code>voice_bridge</code>. Use a aba <b>Ponte Discord</b> ou adicione o escopo <code>music</code> na chave do Espaço.';
    } else {
      $('notConnectedTitle').textContent = 'Bot ainda não conectado a um Espaço.';
      $('notConnectedText').innerHTML = 'Configure a URL do seu Balacopapo e a chave de API do Espaço (escopo <code>music</code>) na aba <b>Conexão &amp; Atualizações</b>.';
    }
  }

  const sel = $('channelSelect');
  const prevVal = selectedChannelId;
  sel.innerHTML = activeChs.map(c => '<option value="' + esc(c.id) + '">🔊 ' + esc(c.name) + '</option>').join('');
  if (activeChs.some(c => c.id === prevVal)) sel.value = prevVal;
  else if (activeChs[0]) { selectedChannelId = activeChs[0].id; sel.value = selectedChannelId; }

  const ch = activeChannelObj();
  const targetTxt = ch ? ('Canal ativo: ' + ch.name) : 'Conecte o bot a um Espaço para enfileirar';
  $('navidromeTargetInfo').textContent = targetTxt;
  $('dlnaTargetInfo').textContent = targetTxt;

  const p = ch?.player;
  if (p) {
    $('voiceBadge').textContent = p.connected ? (p.status === 'paused' ? 'Pausado na call' : 'Conectado na call') : 'Ocioso';
    $('voiceBadge').className = 'pill ' + (p.connected ? 'ok' : '');
    $('btnVoiceJoin').textContent = p.connected ? 'Sair da call' : 'Entrar na call';
    $('btnVoiceJoin').className = p.connected ? 'danger' : 'sec';
    const src = p.currentTrack?.source;
    $('sourceBadge').style.display = src ? 'inline-flex' : 'none';
    $('sourceBadge').textContent = src ? src.toUpperCase() : '';

    $('trackTitle').textContent = p.title || 'Nenhuma faixa tocando';
    $('trackArtist').textContent = p.artist || (p.title ? (p.currentTrack?.requestedByName || '') : 'Busque pelo nome, cole um link ou adicione pelo mini-player no Balacopapo');
    const coverEl = $('cover');
    coverEl.textContent = '';
    if (p.thumbnailUrl && /^https?:\\/\\//i.test(String(p.thumbnailUrl).trim())) {
      const coverImg = document.createElement('img');
      coverImg.src = String(p.thumbnailUrl).trim();
      coverImg.alt = '';
      coverImg.referrerPolicy = 'no-referrer';
      coverEl.appendChild(coverImg);
    } else {
      coverEl.textContent = '🎵';
    }

    const pct = p.durationSec ? Math.min(100, (p.positionSec / p.durationSec) * 100) : 0;
    $('progressFill').style.width = pct + '%';
    $('timeElapsed').textContent = fmt(p.positionSec);
    $('timeTotal').textContent = p.durationSec ? fmt(p.durationSec) : '--:--';

    $('btnPlayPause').textContent = p.status === 'playing' ? '⏸' : '▶';
    const loopMap = { off: '🔁 Off', track: '🔂 Faixa', queue: '🔁 Fila' };
    $('btnLoop').textContent = loopMap[p.loopMode] || '🔁 Off';
    if (!draggingVol) {
      $('volSlider').value = p.volume;
      $('volText').textContent = p.volume + '%';
    }
    showBox('playerErr', p.lastError || '');

    const q = p.queue || [];
    $('queueCount').textContent = String(q.length);
    $('btnShuffleQueue').disabled = q.length < 2;
    $('queueList').innerHTML = q.length ? q.map((t, i) =>
      '<div class="queue-item">' +
        '<div class="queue-num">' + (i + 1) + '</div>' +
        '<div class="queue-meta"><div class="queue-title">' + esc(t.title) + '</div>' +
        '<div class="queue-sub">' + esc(t.artist || t.source.toUpperCase()) + (t.durationSec ? ' · ' + fmt(t.durationSec) : '') + '</div></div>' +
        '<div class="queue-actions">' +
          '<button class="sec sm" title="Tocar agora" data-jump="' + esc(t.id) + '">▶</button>' +
          (i > 0 ? '<button class="sec sm" title="Tocar como próxima" data-play-next="' + esc(t.id) + '">⏭</button>' : '') +
          '<button class="sec sm" title="Mover para cima" data-move-up="' + esc(t.id) + '" data-idx="' + i + '"' + (i === 0 ? ' disabled' : '') + '>↑</button>' +
          '<button class="sec sm" title="Mover para baixo" data-move-down="' + esc(t.id) + '" data-idx="' + i + '"' + (i === q.length - 1 ? ' disabled' : '') + '>↓</button>' +
          '<button class="sec sm" title="Remover da fila" data-remove="' + esc(t.id) + '">×</button>' +
        '</div>' +
      '</div>'
    ).join('') : '<span class="muted">A fila está vazia.</span>';

    $('queueList').querySelectorAll('[data-jump]').forEach(btn => {
      btn.onclick = () => sendControl('queue_jump', btn.getAttribute('data-jump'));
    });
    $('queueList').querySelectorAll('[data-play-next]').forEach(btn => {
      btn.onclick = () => sendControl('queue_play_next', btn.getAttribute('data-play-next'));
    });
    $('queueList').querySelectorAll('[data-move-up]').forEach(btn => {
      btn.onclick = () => {
        const id = btn.getAttribute('data-move-up');
        const idx = Number(btn.getAttribute('data-idx'));
        if (id && idx > 0) sendControl('queue_move', id + ':' + (idx - 1));
      };
    });
    $('queueList').querySelectorAll('[data-move-down]').forEach(btn => {
      btn.onclick = () => {
        const id = btn.getAttribute('data-move-down');
        const idx = Number(btn.getAttribute('data-idx'));
        if (id && idx < q.length - 1) sendControl('queue_move', id + ':' + (idx + 1));
      };
    });
    $('queueList').querySelectorAll('[data-remove]').forEach(btn => {
      btn.onclick = () => sendControl('queue_remove', btn.getAttribute('data-remove'));
    });

    const hist = p.history || [];
    $('historyCount').textContent = String(hist.length);
    $('btnClearHistory').disabled = hist.length === 0;
    $('historyList').innerHTML = hist.length ? hist.map((t, i) =>
      '<div class="queue-item">' +
        '<div class="queue-num">' + (i + 1) + '</div>' +
        '<div class="queue-meta"><div class="queue-title">' + esc(t.title) + '</div>' +
        '<div class="queue-sub">' + esc(t.artist || t.requestedByName || (t.source ? t.source.toUpperCase() : '')) + (t.durationSec ? ' · ' + fmt(t.durationSec) : '') + '</div></div>' +
        '<div class="queue-actions">' +
          '<button class="sec sm" title="Adicionar novamente à fila" data-requeue-idx="' + i + '">+ Fila</button>' +
        '</div>' +
      '</div>'
    ).join('') : '<span class="muted">Nenhuma faixa tocada recentemente.</span>';

    $('historyList').querySelectorAll('[data-requeue-idx]').forEach(btn => {
      btn.onclick = async () => {
        const idx = Number(btn.getAttribute('data-requeue-idx'));
        const t = hist[idx];
        const activeCh = activeChannelObj();
        if (!t || !activeCh) return;
        const rawUrl = String(t.url || '').trim();
        const target = /^https?:\\/\\//i.test(rawUrl) || /^(navidrome|dlna):\\/\\//i.test(rawUrl)
          ? rawUrl
          : rawUrl.startsWith('ytsearch1:')
            ? rawUrl.slice('ytsearch1:'.length).trim()
            : (t.artist ? (t.artist + ' - ' + t.title) : t.title);
        if (!target) return;
        showBox('playerErr', '');
        try {
          await api('/api/channels/' + encodeURIComponent(activeCh.id) + '/enqueue', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              url: target,
              title: t.title,
              artist: t.artist || undefined,
              durationSec: t.durationSec || undefined,
              thumbnailUrl: t.thumbnailUrl || undefined,
            }),
          });
          refresh();
        } catch (e) { showBox('playerErr', e.message); }
      };
    });
  }

  const lb = $('logsBox');
  const atBottom = lb.scrollHeight - lb.scrollTop - lb.clientHeight < 30;
  lb.textContent = (s.logs || []).join('\\n');
  if (atBottom) lb.scrollTop = lb.scrollHeight;
}

async function refresh() {
  const seq = ++refreshSeq;
  if (refreshAbort) {
    try { refreshAbort.abort(); } catch {}
  }
  const ac = typeof AbortController !== 'undefined' ? new AbortController() : null;
  refreshAbort = ac;
  try {
    const status = await api('/api/status', ac ? { signal: ac.signal } : undefined);
    if (seq !== refreshSeq) return;
    renderStatus(status);
  } catch {}
}

async function sendControl(action, value) {
  const ch = activeChannelObj();
  if (!ch) return;
  try {
    await api('/api/channels/' + encodeURIComponent(ch.id) + '/control', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, value })
    });
    refresh();
  } catch (e) { showBox('playerErr', e.message); }
}
window.removeTrack = id => sendControl('queue_remove', id);

// ─── Player Handlers ──────────────────────────────────────────────────────────
$('channelSelect').onchange = e => { selectedChannelId = e.target.value; refresh(); };
$('btnVoiceJoin').onclick = async () => {
  const ch = activeChannelObj();
  if (!ch) return;
  showBox('playerErr', '');
  try {
    const endpoint = ch.player?.connected ? 'leave' : 'join';
    await api('/api/channels/' + encodeURIComponent(ch.id) + '/' + endpoint, { method: 'POST' });
    refresh();
  } catch (e) { showBox('playerErr', e.message); }
};
$('btnPlayPause').onclick = () => {
  const p = activeChannelObj()?.player;
  if (!p) return;
  sendControl(p.status === 'playing' ? 'pause' : 'resume');
};
$('btnSkip').onclick = () => sendControl('skip');
$('btnStop').onclick = () => sendControl('stop');
$('btnShuffleQueue').onclick = () => sendControl('queue_shuffle');
$('btnClearQueue').onclick = () => sendControl('queue_clear');
$('btnClearHistory').onclick = () => sendControl('history_clear');
$('btnLoop').onclick = () => {
  const cur = activeChannelObj()?.player?.loopMode || 'off';
  const next = cur === 'off' ? 'track' : cur === 'track' ? 'queue' : 'off';
  sendControl('loop', next);
};
$('progressBar').onclick = e => {
  const p = activeChannelObj()?.player;
  if (!p?.durationSec) return;
  const r = e.currentTarget.getBoundingClientRect();
  const sec = Math.floor(((e.clientX - r.left) / r.width) * p.durationSec);
  sendControl('seek', sec);
};
$('volSlider').oninput = e => {
  draggingVol = true;
  const v = Number(e.target.value);
  $('volText').textContent = v + '%';
  clearTimeout(volDebounce);
  volDebounce = setTimeout(() => { draggingVol = false; sendControl('volume', v); }, 120);
};

async function addTrack() {
  const ch = activeChannelObj();
  const url = $('addUrl').value.trim();
  if (!ch || !url) return;
  showBox('playerErr', '');
  try {
    await api('/api/channels/' + encodeURIComponent(ch.id) + '/enqueue', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url })
    });
    $('addUrl').value = '';
    refresh();
  } catch (e) { showBox('playerErr', e.message); }
}
$('btnAdd').onclick = addTrack;
$('addUrl').onkeydown = e => { if (e.key === 'Enter') addTrack(); };
$('btnPickFile').onclick = () => $('fileInput').click();
$('fileInput').onchange = async e => {
  const ch = activeChannelObj();
  const files = [...(e.target.files || [])];
  e.target.value = '';
  if (!ch || !files.length) return;
  showBox('playerErr', '');
  $('btnPickFile').disabled = true;
  try {
    for (const file of files) {
      const r = await fetch('/api/channels/' + encodeURIComponent(ch.id) + '/upload', {
        method: 'POST',
        headers: authHeaders({ 'X-File-Name': encodeURIComponent(file.name) }),
        body: file,
      });
      if (!r.ok) {
        const j = await r.json().catch(() => ({}));
        throw new Error(j.error || ('HTTP ' + r.status));
      }
    }
    refresh();
  } catch (err) {
    showBox('playerErr', err.message);
  } finally {
    $('btnPickFile').disabled = false;
  }
};

// ─── Conexão & Atualizações Handlers ──────────────────────────────────────────
$('botAvatarUrl').oninput = e => updateAvatarPreview('botAvatarPreview', e.target.value);
$('bridgeBotAvatarUrl').oninput = e => updateAvatarPreview('bridgeBotAvatarPreview', e.target.value);

function readForm() {
  return {
    profileName: $('profileName').value,
    baseUrl: $('baseUrl').value,
    apiKey: $('apiKey').value,
    botName: $('botName').value,
    botAvatarUrl: $('botAvatarUrl').value,
    cacheMaxMb: Number($('cacheMaxMb').value) || 2048,
    channelIds: selectedChannelIdsConfig,
  };
}

$('quickProfileSelect').onchange = e => {
  void activateProfile(e.target.value);
};
$('btnToggleNewProfile').onclick = () => {
  const box = $('newProfileBox');
  box.style.display = box.style.display === 'none' ? 'block' : 'none';
};
$('btnCancelNewProfile').onclick = () => {
  $('newProfileBox').style.display = 'none';
};
$('btnCreateProfile').onclick = async () => {
  showBox('profilesErr', ''); showBox('profilesOk', '');
  const activate = $('newProfileActivate').checked;
  try {
    if (activate) resetLocalProfileState();
    await api('/api/profiles', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: $('newProfileName').value,
        botName: $('newProfileBotName').value || undefined,
        baseUrl: $('newProfileUrl').value,
        apiKey: $('newProfileKey').value,
        activate,
      }),
    });
    $('newProfileName').value = '';
    $('newProfileBotName').value = '';
    $('newProfileUrl').value = '';
    $('newProfileKey').value = '';
    $('newProfileBox').style.display = 'none';
    await loadSettings();
    await refresh();
    showBox('profilesOk', 'Perfil criado com sucesso!');
  } catch (e) { showBox('profilesErr', e.message); }
};

$('btnTest').onclick = async () => {
  showBox('connErr', ''); showBox('connOk', '');
  try {
    const form = readForm();
    const info = await api('/api/test', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(form) });
    await api('/api/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(form) });
    $('apiKey').value = '';
    await loadSettings();
    availableChannels = info.voiceChannels || [];
    renderChannelChecks();
    renderBridgeBalacopapoSelect();
    showBox('connOk', 'Conexão OK e salva! Espaço "' + info.space.name + '" (' + availableChannels.length + ' canal(is) de voz, escopos: ' + (info.key?.scopes || []).join(', ') + ').');
  } catch (e) { showBox('connErr', e.message); }
};

$('btnSaveStart').onclick = async () => {
  showBox('connErr', ''); showBox('connOk', '');
  try {
    disconnectLocalEngines();
    await api('/api/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(readForm()) });
    $('apiKey').value = '';
    await api('/api/start', { method: 'POST' });
    await loadSettings();
    await refresh();
    showBox('connOk', 'Conectado ao Espaço!');
  } catch (e) { showBox('connErr', e.message); }
};

$('btnStopBot').onclick = async () => {
  disconnectLocalEngines();
  await api('/api/stop', { method: 'POST' });
  refresh();
};
$('quickToggle').onclick = async () => {
  if (lastStatus?.state === 'running') {
    disconnectLocalEngines();
    await api('/api/stop', { method: 'POST' });
  } else {
    try {
      disconnectLocalEngines();
      const form = readForm();
      if (form.baseUrl || form.apiKey) {
        await api('/api/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(form) });
        $('apiKey').value = '';
      }
      await api('/api/start', { method: 'POST' });
      await loadSettings();
    } catch { switchTab('connect'); }
  }
  refresh();
};
$('btnClearCache').onclick = async () => { await api('/api/cache/clear', { method: 'POST' }); loadCache(); };
$('btnExportConfig').onclick = async () => {
  showBox('backupErr', ''); showBox('backupOk', '');
  const password = $('backupPassword').value;
  if (!password || password.length < 4) {
    showBox('backupErr', 'Informe uma senha com pelo menos 4 caracteres para criptografar o backup.');
    return;
  }
  $('btnExportConfig').disabled = true;
  try {
    const backup = await api('/api/settings/export', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password }),
    });
    const blob = new Blob([JSON.stringify(backup, null, 2) + '\\n'], { type: 'application/json' });
    const dlUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const stamp = new Date().toISOString().slice(0, 10);
    a.href = dlUrl;
    a.download = 'balacopapo-utilidades-backup-' + stamp + '.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(dlUrl), 5000);
    $('backupPassword').value = '';
    showBox('backupOk', 'Backup criptografado (AES-256-GCM) exportado com sucesso!');
  } catch (e) {
    showBox('backupErr', e.message);
  } finally {
    $('btnExportConfig').disabled = false;
  }
};
$('btnImportConfig').onclick = () => $('importConfigInput').click();
$('importConfigInput').onchange = async e => {
  showBox('backupErr', ''); showBox('backupOk', '');
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return;
  try {
    const rawText = await file.text();
    let parsed;
    try { parsed = JSON.parse(rawText); } catch { throw new Error('Arquivo JSON inválido.'); }
    let password = $('backupPassword').value || '';
    if (parsed && parsed.format === 'balacopapo-utilidades-config-encrypted' && !password) {
      password = window.prompt('Digite a senha para descriptografar este backup:') || '';
      if (!password) return;
    }
    const confirmed = window.confirm(
      'Importar este backup substituirá todos os perfis, chaves de API, tokens da Ponte Discord e preferências atuais. Continuar?'
    );
    if (!confirmed) return;
    resetLocalProfileState();
    const res = await api('/api/settings/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ backup: parsed, password }),
    });
    $('backupPassword').value = '';
    await loadSettings();
    await refresh();
    showBox('backupOk', 'Backup importado com sucesso (' + (res.profileCount || 1) + ' perfil(is) restaurado(s)).');
  } catch (err) {
    showBox('backupErr', err.message);
    await loadSettings().catch(() => {});
  }
};
$('btnUpdateYtdlp').onclick = async () => {
  showBox('toolsErr', ''); showBox('toolsOk', '');
  $('btnUpdateYtdlp').disabled = true;
  try {
    const r = await api('/api/tools/update-ytdlp', { method: 'POST' });
    if (r.updated) {
      showBox('toolsOk', 'yt-dlp atualizado: ' + (r.previousVersion || 'novo') + ' → ' + (r.currentVersion || 'mais recente') + '.');
    } else if (r.currentVersion) {
      showBox('toolsOk', 'yt-dlp já está na versão mais recente (' + r.currentVersion + ').');
    } else {
      showBox('toolsErr', 'Não foi possível verificar ou baixar o yt-dlp.');
    }
    await refresh();
    await loadCache();
  } catch (e) {
    showBox('toolsErr', e.message);
  } finally {
    $('btnUpdateYtdlp').disabled = false;
  }
};
$('btnClearLogs').onclick = async () => { await api('/api/logs/clear', { method: 'POST' }); refresh(); };
$('btnCopyLogs').onclick = () => navigator.clipboard?.writeText($('logsBox').textContent || '');

$('updChannel').onchange = async () => {
  showBox('updErr', ''); showBox('updOk', '');
  try {
    const snap = await api('/api/update/channel', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ channel: $('updChannel').value }),
    });
    renderUpdateStatus(snap);
    showBox('updOk', 'Canal alterado para ' + ($('updChannel').value === 'alpha' ? 'Alpha / Edge' : 'Estável') + '.');
  } catch (e) { showBox('updErr', e.message); }
};

$('btnCheckUpdate').onclick = async () => {
  showBox('updErr', ''); showBox('updOk', '');
  $('btnCheckUpdate').disabled = true;
  try {
    const snap = await api('/api/update/check', { method: 'POST' });
    renderUpdateStatus(snap);
  } catch (e) {
    showBox('updErr', e.message);
  } finally {
    $('btnCheckUpdate').disabled = false;
  }
};

async function applyPendingUpdate() {
  showBox('updErr', ''); showBox('updOk', '');
  try {
    const res = await api('/api/update/apply', { method: 'POST' });
    if (res.restarting) {
      showBox('updOk', 'Reiniciando o Balacopapo Utilidades para aplicar a atualização…');
    } else {
      showBox('updOk', 'Atualização preparada. Feche e abra o aplicativo novamente para concluir.');
    }
  } catch (e) { showBox('updErr', e.message); }
}
$('btnApplyUpdate').onclick = applyPendingUpdate;
$('btnUpdateReady').onclick = applyPendingUpdate;
$('btnToastApply').onclick = applyPendingUpdate;
$('btnToastLater').onclick = () => {
  dismissedUpdateVersion = lastUpdateVersion || '__dismissed__';
  $('updateToast').style.display = 'none';
};

// ─── Ponte Discord Handlers ───────────────────────────────────────────────────
async function loadDiscordChannels(guildId, silent) {
  const chSel = $('discordChannelSelect');
  if (!guildId) {
    discordChannels = [];
    chSel.innerHTML = '<option value="">Selecione uma Comunidade Discord</option>';
    return;
  }
  try {
    const data = await api('/api/discord/guilds/' + encodeURIComponent(guildId) + '/channels');
    discordChannels = data.channels || [];
    if (!discordChannels.length) {
      chSel.innerHTML = '<option value="">Nenhum canal de voz encontrado</option>';
      return;
    }
    chSel.innerHTML = discordChannels.map(c =>
      '<option value="' + esc(c.id) + '">' + (c.type === 'stage' ? '🎙 ' : '🔊 ') + esc(c.name) + '</option>'
    ).join('');
    if (discordChannels.some(c => c.id === savedDiscordChannelId)) chSel.value = savedDiscordChannelId;
  } catch (e) {
    if (!silent) showBox('bridgeErr', e.message);
  }
}

async function loadDiscordGuilds(silent) {
  if (!silent) { showBox('bridgeErr', ''); showBox('bridgeOk', ''); }
  try {
    const data = await api('/api/discord/guilds');
    discordGuilds = data.guilds || [];
    const gSel = $('discordGuildSelect');
    if (!discordGuilds.length) {
      gSel.innerHTML = '<option value="">Bot não está em nenhuma Comunidade Discord</option>';
      $('discordChannelSelect').innerHTML = '<option value="">Sem canais disponíveis</option>';
      return;
    }
    gSel.innerHTML = discordGuilds.map(g =>
      '<option value="' + esc(g.id) + '">' + esc(g.name) + '</option>'
    ).join('');
    if (discordGuilds.some(g => g.id === savedDiscordGuildId)) gSel.value = savedDiscordGuildId;
    await loadDiscordChannels(gSel.value, silent);
  } catch (e) {
    if (!silent) showBox('bridgeErr', e.message);
  }
}

$('btnLoadDiscordGuilds').onclick = () => void loadDiscordGuilds(false);
$('discordGuildSelect').onchange = e => {
  savedDiscordGuildId = e.target.value;
  void loadDiscordChannels(e.target.value, false);
};

$('btnTestSaveDiscord').onclick = async () => {
  showBox('discordErr', ''); showBox('discordOk', '');
  $('btnTestSaveDiscord').disabled = true;
  try {
    const token = $('discordBotToken').value;
    const testRes = await api('/api/discord/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token }),
    });
    await api('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        discordBotToken: token,
        bridgeBotName: $('bridgeBotName').value,
        bridgeBotAvatarUrl: $('bridgeBotAvatarUrl').value,
      }),
    });
    $('discordBotToken').value = '';
    await loadSettings();
    await loadDiscordGuilds(true);
    showBox('discordOk', 'Bot Discord conectado e salvo: ' + (testRes.username || 'OK') + '.');
  } catch (e) {
    showBox('discordErr', e.message);
  } finally {
    $('btnTestSaveDiscord').disabled = false;
  }
};

$('btnStartBridge').onclick = async () => {
  showBox('bridgeErr', ''); showBox('bridgeOk', '');
  bridgeEngine.occupiedChannelId = null;
  bridgeEngine.retryAfter = 0;
  const balCh = $('bridgeBalacopapoChannel').value;
  const guildId = $('discordGuildSelect').value;
  const discCh = $('discordChannelSelect').value;
  if (!balCh) { showBox('bridgeErr', 'Selecione o canal de voz no Balacopapo.'); return; }
  if (!guildId || !discCh) { showBox('bridgeErr', 'Selecione a Comunidade Discord e o canal de voz do Discord.'); return; }

  const guildObj = discordGuilds.find(g => g.id === guildId);
  const chObj = discordChannels.find(c => c.id === discCh);
  $('btnStartBridge').disabled = true;
  try {
    await api('/api/bridge/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        balacopapoChannelId: balCh,
        guildId,
        guildName: guildObj?.name,
        discordChannelId: discCh,
        discordChannelName: chObj?.name,
        discordToBalacopapoVolume: Number($('volD2B').value),
        balacopapoToDiscordVolume: Number($('volB2D').value),
        bridgeBotName: $('bridgeBotName').value,
        bridgeBotAvatarUrl: $('bridgeBotAvatarUrl').value,
      }),
    });
    savedBridgeBalacopapoChannelId = balCh;
    savedDiscordGuildId = guildId;
    savedDiscordChannelId = discCh;
    showBox('bridgeOk', 'Ponte de voz iniciada!');
    await refresh();
  } catch (e) {
    showBox('bridgeErr', e.message);
  } finally {
    $('btnStartBridge').disabled = false;
  }
};

$('btnStopBridge').onclick = async () => {
  showBox('bridgeErr', ''); showBox('bridgeOk', '');
  try {
    await api('/api/bridge/stop', { method: 'POST' });
    await bridgeEngine.disconnect();
    showBox('bridgeOk', 'Ponte de voz encerrada.');
    await refresh();
  } catch (e) { showBox('bridgeErr', e.message); }
};

function scheduleBridgeVolumeSave() {
  draggingBridgeVol = true;
  const d2b = Number($('volD2B').value);
  const b2d = Number($('volB2D').value);
  $('volD2BText').textContent = d2b + '%';
  $('volB2DText').textContent = b2d + '%';
  clearTimeout(bridgeVolDebounce);
  bridgeVolDebounce = setTimeout(async () => {
    draggingBridgeVol = false;
    try {
      await api('/api/bridge/volumes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ discordToBalacopapoVolume: d2b, balacopapoToDiscordVolume: b2d }),
      });
    } catch {}
  }, 150);
}
$('volD2B').oninput = scheduleBridgeVolumeSave;
$('volB2D').oninput = scheduleBridgeVolumeSave;

// ─── Navidrome Handlers ───────────────────────────────────────────────────────
function readNavidromeForm() {
  return {
    navidromeUrl: $('navidromeUrl').value,
    navidromeUser: $('navidromeUser').value,
    navidromePassword: $('navidromePassword').value,
  };
}

$('btnTestNavidrome').onclick = async () => {
  showBox('navidromeErr', ''); showBox('navidromeOk', '');
  try {
    const info = await api('/api/navidrome/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(readNavidromeForm()),
    });
    const extra = info.serverVersion ? (' · ' + (info.type || 'Navidrome') + ' ' + info.serverVersion) : '';
    showBox('navidromeOk', 'Conexão Navidrome OK (Subsonic v' + (info.version || '1.16.1') + extra + ').');
  } catch (e) { showBox('navidromeErr', e.message); }
};

$('btnSaveNavidrome').onclick = async () => {
  showBox('navidromeErr', ''); showBox('navidromeOk', '');
  try {
    await api('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(readNavidromeForm()),
    });
    $('navidromePassword').value = '';
    await loadSettings();
    showBox('navidromeOk', 'Configurações do Navidrome salvas.');
  } catch (e) { showBox('navidromeErr', e.message); }
};

function renderNavidromeSongs(songs) {
  const box = $('navidromeResults');
  if (!songs.length) {
    box.innerHTML = '<span class="muted">Nenhuma música encontrada.</span>';
    return;
  }
  box.innerHTML = songs.map((song, i) =>
    '<div class="queue-item">' +
      '<div class="queue-num">' + (i + 1) + '</div>' +
      '<div class="queue-meta"><div class="queue-title">' + esc(song.title) + '</div>' +
      '<div class="queue-sub">' + esc(song.artist || 'Desconhecido') + (song.album ? ' · ' + esc(song.album) : '') + (song.durationSec ? ' · ' + fmt(song.durationSec) : '') + '</div></div>' +
      '<button class="sec sm" data-nav-song="' + i + '">+ Fila</button>' +
    '</div>'
  ).join('');
  box.querySelectorAll('[data-nav-song]').forEach(btn => {
    btn.onclick = async () => {
      showBox('navidromeBrowseErr', ''); showBox('navidromeBrowseOk', '');
      const ch = activeChannelObj();
      if (!ch) { showBox('navidromeBrowseErr', 'Conecte o bot a um Espaço antes de adicionar à fila.'); return; }
      const song = songs[Number(btn.getAttribute('data-nav-song'))];
      if (!song) return;
      try {
        await api('/api/channels/' + encodeURIComponent(ch.id) + '/enqueue', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            url: song.uri,
            title: song.title,
            artist: song.artist || undefined,
            durationSec: song.durationSec || undefined,
          }),
        });
        showBox('navidromeBrowseOk', 'Adicionada à fila: ' + song.title);
        refresh();
      } catch (e) { showBox('navidromeBrowseErr', e.message); }
    };
  });
}

function renderNavidromePlaylists(playlists) {
  const box = $('navidromeResults');
  if (!playlists.length) {
    box.innerHTML = '<span class="muted">Nenhuma playlist encontrada.</span>';
    return;
  }
  box.innerHTML = playlists.map((pl, i) =>
    '<div class="queue-item">' +
      '<div class="queue-num">' + (i + 1) + '</div>' +
      '<div class="queue-meta"><div class="queue-title">' + esc(pl.name) + '</div>' +
      '<div class="queue-sub">' + pl.songCount + ' faixa(s)' + (pl.durationSec ? ' · ' + fmt(pl.durationSec) : '') + '</div></div>' +
      '<div class="row">' +
        '<button class="sec sm" data-nav-pl-open="' + i + '">Abrir</button>' +
        '<button class="sm" data-nav-pl-enqueue="' + i + '">+ Fila</button>' +
      '</div>' +
    '</div>'
  ).join('');
  box.querySelectorAll('[data-nav-pl-open]').forEach(btn => {
    btn.onclick = async () => {
      showBox('navidromeBrowseErr', ''); showBox('navidromeBrowseOk', '');
      const pl = playlists[Number(btn.getAttribute('data-nav-pl-open'))];
      if (!pl) return;
      try {
        const data = await api('/api/navidrome/playlists/' + encodeURIComponent(pl.id) + '/songs');
        renderNavidromeSongs(data.songs || []);
      } catch (e) { showBox('navidromeBrowseErr', e.message); }
    };
  });
  box.querySelectorAll('[data-nav-pl-enqueue]').forEach(btn => {
    btn.onclick = async () => {
      showBox('navidromeBrowseErr', ''); showBox('navidromeBrowseOk', '');
      const ch = activeChannelObj();
      if (!ch) { showBox('navidromeBrowseErr', 'Conecte o bot a um Espaço antes de adicionar à fila.'); return; }
      const pl = playlists[Number(btn.getAttribute('data-nav-pl-enqueue'))];
      if (!pl) return;
      try {
        const res = await api('/api/navidrome/playlists/' + encodeURIComponent(pl.id) + '/enqueue', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ channelId: ch.id }),
        });
        showBox('navidromeBrowseOk', 'Playlist "' + pl.name + '" adicionada (' + (res.queued || 0) + ' faixa(s)).');
        refresh();
      } catch (e) { showBox('navidromeBrowseErr', e.message); }
    };
  });
}

async function runNavidromeSearch() {
  showBox('navidromeBrowseErr', ''); showBox('navidromeBrowseOk', '');
  try {
    const q = $('navidromeQuery').value.trim();
    const data = await api('/api/navidrome/search?q=' + encodeURIComponent(q));
    renderNavidromeSongs(data.songs || []);
  } catch (e) { showBox('navidromeBrowseErr', e.message); }
}

$('btnNavidromeSearch').onclick = runNavidromeSearch;
$('navidromeQuery').onkeydown = e => { if (e.key === 'Enter') runNavidromeSearch(); };
$('btnNavidromePlaylists').onclick = async () => {
  showBox('navidromeBrowseErr', ''); showBox('navidromeBrowseOk', '');
  try {
    const data = await api('/api/navidrome/playlists');
    renderNavidromePlaylists(data.playlists || []);
  } catch (e) { showBox('navidromeBrowseErr', e.message); }
};

// ─── DLNA / UPnP Handlers ─────────────────────────────────────────────────────
function renderDlnaServerSelect() {
  const sel = $('dlnaServerSelect');
  if (!dlnaServers.length) {
    sel.innerHTML = '<option value="">Nenhum dispositivo DLNA carregado</option>';
    selectedDlnaServerId = '';
    $('dlnaBreadcrumbs').innerHTML = '';
    return;
  }
  sel.innerHTML = dlnaServers.map(s =>
    '<option value="' + esc(s.id) + '">' + esc(s.name) + ' (' + esc(s.origin) + ')</option>'
  ).join('');
  if (dlnaServers.some(s => s.id === selectedDlnaServerId)) {
    sel.value = selectedDlnaServerId;
  } else {
    selectedDlnaServerId = dlnaServers[0].id;
    sel.value = selectedDlnaServerId;
  }
}

function renderDlnaBreadcrumbs() {
  const box = $('dlnaBreadcrumbs');
  if (!selectedDlnaServerId) { box.innerHTML = ''; return; }
  box.innerHTML = dlnaBreadcrumbs.map((c, idx) =>
    (idx > 0 ? '<span>›</span>' : '') +
    '<button class="crumb-btn" data-crumb-idx="' + idx + '">' + esc(c.title) + '</button>'
  ).join('');
  box.querySelectorAll('[data-crumb-idx]').forEach(btn => {
    btn.onclick = () => {
      const idx = Number(btn.getAttribute('data-crumb-idx'));
      if (idx >= 0 && idx < dlnaBreadcrumbs.length) {
        dlnaBreadcrumbs = dlnaBreadcrumbs.slice(0, idx + 1);
        void browseDlnaObject(dlnaBreadcrumbs[idx].id);
      }
    };
  });
}

function renderDlnaListing(containers, tracks) {
  const box = $('dlnaResults');
  if (!containers.length && !tracks.length) {
    box.innerHTML = '<span class="muted">Pasta vazia ou nenhuma faixa de áudio encontrada.</span>';
    return;
  }
  const containerHtml = containers.map((c, i) =>
    '<div class="queue-item">' +
      '<div class="queue-num">📁</div>' +
      '<div class="queue-meta"><div class="queue-title">' + esc(c.title) + '</div>' +
      '<div class="queue-sub">' + (typeof c.childCount === 'number' ? (c.childCount + ' item(ns)') : 'Pasta') + '</div></div>' +
      '<button class="sec sm" data-dlna-dir="' + i + '">Abrir</button>' +
    '</div>'
  ).join('');
  const trackHtml = tracks.map((t, i) =>
    '<div class="queue-item">' +
      '<div class="queue-num">🎵</div>' +
      '<div class="queue-meta"><div class="queue-title">' + esc(t.title) + '</div>' +
      '<div class="queue-sub">' + esc(t.artist || 'Desconhecido') + (t.album ? ' · ' + esc(t.album) : '') + (t.durationSec ? ' · ' + fmt(t.durationSec) : '') + '</div></div>' +
      '<button class="sec sm" data-dlna-track="' + i + '">+ Fila</button>' +
    '</div>'
  ).join('');

  box.innerHTML = containerHtml + trackHtml;

  box.querySelectorAll('[data-dlna-dir]').forEach(btn => {
    btn.onclick = () => {
      const dir = containers[Number(btn.getAttribute('data-dlna-dir'))];
      if (!dir) return;
      dlnaBreadcrumbs.push({ id: dir.id, title: dir.title });
      void browseDlnaObject(dir.id);
    };
  });

  box.querySelectorAll('[data-dlna-track]').forEach(btn => {
    btn.onclick = async () => {
      showBox('dlnaErr', ''); showBox('dlnaOk', '');
      const ch = activeChannelObj();
      if (!ch) { showBox('dlnaErr', 'Conecte o bot a um Espaço antes de adicionar à fila.'); return; }
      const track = tracks[Number(btn.getAttribute('data-dlna-track'))];
      if (!track) return;
      try {
        await api('/api/channels/' + encodeURIComponent(ch.id) + '/enqueue', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            url: track.uri,
            title: track.title,
            artist: track.artist || undefined,
            durationSec: track.durationSec || undefined,
            thumbnailUrl: track.thumbnailUrl || undefined,
          }),
        });
        showBox('dlnaOk', 'Adicionada à fila: ' + track.title);
        refresh();
      } catch (e) { showBox('dlnaErr', e.message); }
    };
  });
}

async function browseDlnaObject(objectId) {
  if (!selectedDlnaServerId) return;
  showBox('dlnaErr', ''); showBox('dlnaOk', '');
  currentDlnaObjectId = objectId || '0';
  renderDlnaBreadcrumbs();
  try {
    const res = await api('/api/dlna/servers/' + encodeURIComponent(selectedDlnaServerId) + '/browse?objectId=' + encodeURIComponent(currentDlnaObjectId));
    renderDlnaListing(res.containers || [], res.tracks || []);
  } catch (e) { showBox('dlnaErr', e.message); }
}

async function loadDlnaServers() {
  try {
    const data = await api('/api/dlna/servers');
    dlnaServers = data.servers || [];
    renderDlnaServerSelect();
    if (selectedDlnaServerId) {
      dlnaBreadcrumbs = [{ id: '0', title: 'Raiz' }];
      void browseDlnaObject('0');
    }
  } catch {}
}

$('btnDlnaDiscover').onclick = async () => {
  showBox('dlnaErr', ''); showBox('dlnaOk', '');
  $('btnDlnaDiscover').disabled = true;
  try {
    const data = await api('/api/dlna/discover', { method: 'POST' });
    dlnaServers = data.servers || [];
    renderDlnaServerSelect();
    if (dlnaServers.length) {
      dlnaBreadcrumbs = [{ id: '0', title: 'Raiz' }];
      showBox('dlnaOk', dlnaServers.length + ' dispositivo(s) DLNA encontrado(s).');
      await browseDlnaObject('0');
    } else {
      showBox('dlnaOk', 'Nenhum dispositivo DLNA respondeu na rede local. Você pode adicionar a URL XML manualmente.');
    }
    refresh();
  } catch (e) {
    showBox('dlnaErr', e.message);
  } finally {
    $('btnDlnaDiscover').disabled = false;
  }
};

$('btnDlnaAddManual').onclick = async () => {
  showBox('dlnaErr', ''); showBox('dlnaOk', '');
  const url = $('dlnaManualUrl').value.trim();
  if (!url) return;
  $('btnDlnaAddManual').disabled = true;
  try {
    const data = await api('/api/dlna/servers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
    });
    dlnaServers = data.servers || [];
    selectedDlnaServerId = data.server?.id || selectedDlnaServerId;
    $('dlnaManualUrl').value = '';
    renderDlnaServerSelect();
    dlnaBreadcrumbs = [{ id: '0', title: 'Raiz' }];
    showBox('dlnaOk', 'Dispositivo DLNA adicionado: ' + (data.server?.name || 'OK'));
    await browseDlnaObject('0');
    refresh();
  } catch (e) {
    showBox('dlnaErr', e.message);
  } finally {
    $('btnDlnaAddManual').disabled = false;
  }
};

$('dlnaServerSelect').onchange = e => {
  selectedDlnaServerId = e.target.value;
  dlnaBreadcrumbs = [{ id: '0', title: 'Raiz' }];
  if (selectedDlnaServerId) void browseDlnaObject('0');
};

async function runDlnaSearch() {
  showBox('dlnaErr', ''); showBox('dlnaOk', '');
  if (!selectedDlnaServerId) { showBox('dlnaErr', 'Selecione um dispositivo DLNA primeiro.'); return; }
  const q = $('dlnaSearchQuery').value.trim();
  if (!q) { void browseDlnaObject(currentDlnaObjectId); return; }
  try {
    const data = await api('/api/dlna/servers/' + encodeURIComponent(selectedDlnaServerId) + '/search?q=' + encodeURIComponent(q));
    renderDlnaListing([], data.tracks || []);
  } catch (e) { showBox('dlnaErr', e.message); }
}
$('btnDlnaSearch').onclick = runDlnaSearch;
$('dlnaSearchQuery').onkeydown = e => { if (e.key === 'Enter') runDlnaSearch(); };

$('btnDlnaEnqueueFolder').onclick = async () => {
  showBox('dlnaErr', ''); showBox('dlnaOk', '');
  if (!selectedDlnaServerId) { showBox('dlnaErr', 'Selecione um dispositivo DLNA primeiro.'); return; }
  const ch = activeChannelObj();
  if (!ch) { showBox('dlnaErr', 'Conecte o bot a um Espaço antes de enfileirar.'); return; }
  try {
    const res = await api('/api/dlna/servers/' + encodeURIComponent(selectedDlnaServerId) + '/enqueue-folder', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ objectId: currentDlnaObjectId, channelId: ch.id }),
    });
    const extra = res.truncated ? ' (limitado às primeiras 100)' : '';
    showBox('dlnaOk', (res.queued || 0) + ' faixa(s) da pasta adicionada(s) à fila' + extra + '.');
    refresh();
  } catch (e) { showBox('dlnaErr', e.message); }
};

loadSettings().then(() => { refresh(); loadCache(); loadDlnaServers(); });
setInterval(refresh, 1500);
setInterval(loadCache, 10000);
</script>
</body>
</html>`;
