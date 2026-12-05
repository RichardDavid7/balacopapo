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
.app{display:grid;grid-template-columns:220px 1fr;height:100vh}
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
.tab{display:none;max-width:780px}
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
button.icon{padding:8px 11px;min-width:38px;font-size:15px}
button:disabled{opacity:.45;cursor:not-allowed}
.pill{display:inline-flex;align-items:center;gap:5px;padding:2px 9px;border-radius:99px;font-size:11px;font-weight:600;background:var(--surface-2);color:var(--muted);border:1px solid var(--border)}
.pill.ok{background:rgba(34,160,107,.16);color:#6ef0b4;border-color:rgba(34,160,107,.35)}
.pill.accent{background:rgba(124,92,255,.18);color:#c7b8ff;border-color:rgba(124,92,255,.35)}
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
.grid-2{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.ch-check{display:flex;align-items:center;gap:8px;padding:7px 10px;border-radius:8px;background:var(--bg);border:1px solid var(--border);margin-top:6px;cursor:pointer}
.ch-check input{width:auto;margin:0}
.source-card{display:flex;justify-content:space-between;align-items:center;padding:12px 14px;border-radius:10px;background:var(--bg);border:1px solid var(--border);margin-top:8px}
.err-box{margin-top:10px;padding:9px 12px;border-radius:8px;background:rgba(217,72,95,.14);border:1px solid rgba(217,72,95,.35);color:#ff9ba9;font-size:12px;display:none}
.ok-box{margin-top:10px;padding:9px 12px;border-radius:8px;background:rgba(34,160,107,.14);border:1px solid rgba(34,160,107,.35);color:#7ef2bd;font-size:12px;display:none}
pre.logs{background:var(--bg);border:1px solid var(--border);border-radius:8px;padding:12px;height:420px;overflow:auto;font:12px/1.5 Consolas,monospace;color:#bfb8d6;margin:0;white-space:pre-wrap}
.muted{color:var(--muted);font-size:12px}
</style>
</head>
<body>
<div class="app">
  <aside class="sidebar">
    <div class="brand">
      <div class="brand-icon">🎵</div>
      <div><h1>Balacopapo</h1><span>Utilidades · Música</span></div>
    </div>
    <button class="nav-btn active" data-tab="player">🎧 Player &amp; Fila</button>
    <button class="nav-btn" data-tab="connect">🔌 Conexão &amp; Canais</button>
    <button class="nav-btn" data-tab="sources">📻 Fontes de Áudio</button>
    <button class="nav-btn" data-tab="logs">📋 Logs</button>

    <div class="sidebar-foot">
      <div class="status-row">
        <span id="dot" class="dot"></span>
        <b id="stateLabel">Parado</b>
      </div>
      <div id="spaceName" class="muted" style="margin-bottom:8px">Nenhum Espaço conectado</div>
      <button id="quickToggle" class="sec" style="width:100%;padding:6px 10px;font-size:12px">Conectar</button>
    </div>
  </aside>

  <main class="main">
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
        <b>Bot ainda não conectado a um Espaço.</b>
        <p class="muted" style="margin:6px 0 12px">Configure a URL do seu Balacopapo e a chave de API do Espaço (escopo <code>music</code>) na aba <b>Conexão &amp; Canais</b>.</p>
        <button onclick="switchTab('connect')">Ir para Conexão &amp; Canais</button>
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
              <div class="track-sub" id="trackArtist">Cole um link abaixo ou adicione pelo mini-player no Balacopapo</div>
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
          <label for="addUrl">Adicionar música (YouTube, Navidrome, URL direta ou arquivo local MP3 / FLAC / WAV / OGG)</label>
          <div class="row" style="margin-top:6px">
            <input type="text" id="addUrl" placeholder="https://www.youtube.com/watch?v=... ou C:\\Musicas\\faixa.flac" style="flex:1">
            <button id="btnAdd">Adicionar à fila</button>
            <button class="sec" id="btnPickFile" title="Selecionar arquivos MP3, FLAC, WAV, OGG, OPUS, M4A">📁 Arquivo</button>
            <input type="file" id="fileInput" accept=".mp3,.flac,.wav,.ogg,.opus,.m4a,.aac,audio/*" multiple style="display:none">
          </div>
        </div>

        <div class="card">
          <div class="row-between" style="margin-bottom:8px">
            <b>Fila (<span id="queueCount">0</span>)</b>
            <button class="sec" id="btnClearQueue" style="padding:5px 10px;font-size:12px">Limpar fila</button>
          </div>
          <div id="queueList" class="muted">A fila está vazia.</div>
        </div>
      </div>
    </section>

    <!-- TAB: CONEXÃO -->
    <section id="tab-connect" class="tab">
      <h2>Conexão &amp; Canais do Espaço</h2>
      <div class="card">
        <label for="baseUrl">URL da instância Balacopapo</label>
        <input type="text" id="baseUrl" placeholder="https://seu-balacopapo.com">

        <label for="apiKey">Chave de API do Espaço (Configurações do Espaço → API &amp; Apps, escopo "music") <span id="keySavedBadge" class="pill ok" style="display:none;margin-left:6px">✓ Chave salva</span></label>
        <input type="password" id="apiKey" placeholder="bp_...">

        <div class="grid-2" style="margin-top:4px">
          <div>
            <label for="botName">Nome do bot na call</label>
            <input type="text" id="botName" placeholder="Balacopapo Música">
          </div>
          <div>
            <label for="cacheMaxMb">Limite do cache (MB)</label>
            <input type="number" id="cacheMaxMb" min="100" max="50000" value="2048">
          </div>
        </div>

        <label for="botAvatarUrl">Foto do bot (URL de imagem PNG/JPG/WebP — opcional)</label>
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
        <b>Canais de voz monitorados</b>
        <div class="muted" style="margin-top:2px">Se nenhum for marcado, o bot monitora todos os canais de voz do Espaço.</div>
        <div id="channelChecks" class="muted" style="margin-top:8px">Clique em "Testar conexão" ou conecte para listar os canais.</div>
      </div>

      <div class="card">
        <div class="row-between">
          <div>
            <b>Ferramentas &amp; Cache local</b>
            <div id="toolsInfo" class="muted" style="margin-top:4px">Verificando cache...</div>
          </div>
          <button class="sec" id="btnClearCache">Limpar cache</button>
        </div>
      </div>
    </section>

    <!-- TAB: FONTES -->
    <section id="tab-sources" class="tab">
      <h2>Fontes de Áudio &amp; Módulos</h2>
      <div class="card">
        <div class="source-card" style="margin-top:0">
          <div><b>YouTube (yt-dlp + cache local)</b><div class="muted">Baixa, guarda em cache LRU e pré-carrega a próxima faixa automaticamente.</div></div>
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
          <div><b>DLNA / UPnP (Rede Local)</b><div class="muted">Descobrir e tocar bibliotecas de mídia da rede local.</div></div>
          <span class="pill">Em breve</span>
        </div>
        <div class="source-card">
          <div><b>Ponte de Voz Balacopapo ↔ Discord</b><div class="muted">Conecta um canal de voz do Balacopapo a um canal do Discord em tempo real.</div></div>
          <span class="pill">Em breve</span>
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
const api = async (p, o) => { const r = await fetch(p, o); const j = await r.json(); if (!r.ok) throw new Error(j.error || ('HTTP ' + r.status)); return j; };

let lastStatus = null;
let selectedChannelId = '';
let selectedChannelIdsConfig = [];
let availableChannels = [];
let volDebounce = null;
let draggingVol = false;
let navidromeConfigured = false;

// ─── WebVoiceEngine: publica áudio 48 kHz ESTÉREO real via livekit-client (forceStereo + TF_STEREO) ───
const engines = new Map();

class WebVoiceEngine {
  constructor(channelId) {
    this.channelId = channelId;
    this.room = null;
    this.connecting = false;
    this.ctx = null;
    this.gain = null;
    this.dest = null;
    this.audio = null;
    this.playingGen = -1;
    this.startSec = 0;
    this.posTimer = null;
  }

  ensureAudioGraph() {
    if (this.ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    this.ctx = new AC({ sampleRate: 48000 });
    this.gain = this.ctx.createGain();
    this.gain.gain.value = 0.8;
    this.dest = this.ctx.createMediaStreamDestination();
    this.dest.channelCount = 2;
    this.dest.channelCountMode = 'explicit';
    this.audio = document.createElement('audio');
    this.audio.preload = 'none';
    const src = this.ctx.createMediaElementSource(this.audio);
    src.connect(this.gain);
    this.gain.connect(this.dest);

    this.audio.onended = () => {
      const gen = this.playingGen;
      if (gen <= 0) return;
      this.playingGen = -1;
      void api('/api/channels/' + encodeURIComponent(this.channelId) + '/ended', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ gen, failed: false }),
      }).then(() => refresh()).catch(() => {});
    };
    this.audio.onerror = () => {
      const gen = this.playingGen;
      if (gen <= 0 || !this.audio.getAttribute('src')) return;
      this.playingGen = -1;
      void api('/api/channels/' + encodeURIComponent(this.channelId) + '/ended', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ gen, failed: true }),
      }).then(() => refresh()).catch(() => {});
    };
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

      const room = new LK.Room({ adaptiveStream: false, dynacast: false });
      await room.connect(creds.url, creds.token, { autoSubscribe: false });

      const maxBitrateBps = Math.max(64000, Math.min(510000, Math.round(creds.maxBitrateBps || 510000)));
      const stereo = creds.stereo !== false;
      const track = this.dest.stream.getAudioTracks()[0];
      await room.localParticipant.publishTrack(track, {
        name: 'music',
        source: LK.Track.Source.Microphone,
        audioPreset: { maxBitrate: maxBitrateBps },
        dtx: false,
        red: false,
        forceStereo: stereo,
      });

      this.room = room;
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
    const room = this.room;
    this.room = null;
    if (room) await room.disconnect().catch(() => {});
  }

  sync(p) {
    if (!p.wantConnected) {
      if (this.room) void this.disconnect();
      else this.stopAudio();
      return;
    }
    if (!this.room && !this.connecting) {
      void this.connect();
      return;
    }
    if (!this.room || !this.audio || !this.gain || !this.ctx) return;

    const targetGain = Math.max(0, Math.min(1, (p.volume ?? 80) / 100));
    this.gain.gain.setTargetAtTime(targetGain, this.ctx.currentTime, 0.02);

    if (!p.hasInput || p.status === 'idle') {
      if (this.playingGen !== -1) this.stopAudio();
      return;
    }

    if (this.playingGen !== p.generation) {
      this.playingGen = p.generation;
      this.startSec = p.startSec || 0;
      if (this.ctx.state === 'suspended') void this.ctx.resume().catch(() => {});
      this.audio.src = '/api/channels/' + encodeURIComponent(this.channelId) + '/stream?gen=' + p.generation;
      if (p.status === 'playing') void this.audio.play().catch(() => {});
      if (this.posTimer) clearInterval(this.posTimer);
      this.posTimer = setInterval(() => {
        if (!this.audio || this.audio.paused || this.playingGen !== p.generation) return;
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
    } else if (p.status === 'playing' && this.audio.paused) {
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
    (selectedChannelIdsConfig.includes(c.id) ? 'checked' : '') + '> 🔊 ' + esc(c.name) + '</label>'
  ).join('');
  $('channelChecks').querySelectorAll('input').forEach(inp => {
    inp.onchange = () => {
      selectedChannelIdsConfig = [...$('channelChecks').querySelectorAll('input:checked')].map(i => i.value);
    };
  });
}

async function loadSettings() {
  const s = await api('/api/settings');
  $('baseUrl').value = s.baseUrl || '';
  $('botName').value = s.botName || 'Balacopapo Música';
  $('botAvatarUrl').value = s.botAvatarUrl || '';
  updateAvatarPreview(s.botAvatarUrl || '');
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
  selectedChannelIdsConfig = s.channelIds || [];
  if (!s.baseUrl || !s.hasApiKey) switchTab('connect');
}

async function loadCache() {
  try {
    const c = await api('/api/cache');
    const mb = (c.bytes / (1024 * 1024)).toFixed(1);
    const t = lastStatus?.tools;
    const toolsTxt = t ? (' · yt-dlp e ffmpeg prontos') : '';
    $('toolsInfo').textContent = c.files + ' arquivo(s) em cache (' + mb + ' MB)' + toolsTxt;
  } catch {}
}

function activeChannelObj() {
  const chs = (lastStatus?.channels || []).filter(c => c.active);
  if (!chs.length) return null;
  return chs.find(c => c.id === selectedChannelId) || chs[0];
}

function renderStatus(s) {
  lastStatus = s;
  const labels = { stopped: 'Parado', starting: 'Iniciando…', running: 'Conectado', error: 'Erro' };
  $('dot').className = 'dot ' + s.state;
  $('stateLabel').textContent = labels[s.state] || s.state;
  $('spaceName').textContent = s.space ? ('Espaço: ' + s.space) : 'Nenhum Espaço conectado';
  $('quickToggle').textContent = s.state === 'running' ? 'Parar' : 'Conectar';
  if (s.error) showBox('connErr', s.error);

  if (s.channels?.length) {
    availableChannels = s.channels.map(c => ({ id: c.id, name: c.name }));
    renderChannelChecks();
  }

  const activeChs = (s.channels || []).filter(c => c.active);
  syncVoiceEngines(s.channels);
  $('notConnectedBanner').style.display = activeChs.length ? 'none' : 'block';
  $('playerArea').style.display = activeChs.length ? 'block' : 'none';

  const sel = $('channelSelect');
  const prevVal = selectedChannelId;
  sel.innerHTML = activeChs.map(c => '<option value="' + esc(c.id) + '">🔊 ' + esc(c.name) + '</option>').join('');
  if (activeChs.some(c => c.id === prevVal)) sel.value = prevVal;
  else if (activeChs[0]) { selectedChannelId = activeChs[0].id; sel.value = selectedChannelId; }

  const ch = activeChannelObj();
  $('navidromeTargetInfo').textContent = ch
    ? ('Canal ativo: ' + ch.name)
    : 'Conecte o bot a um Espaço para enfileirar';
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
    $('trackArtist').textContent = p.artist || (p.title ? (p.currentTrack?.requestedByName || '') : 'Cole um link abaixo ou adicione pelo mini-player no Balacopapo');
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
    $('queueList').innerHTML = q.length ? q.map((t, i) =>
      '<div class="queue-item">' +
        '<div class="queue-num">' + (i + 1) + '</div>' +
        '<div class="queue-meta"><div class="queue-title">' + esc(t.title) + '</div>' +
        '<div class="queue-sub">' + esc(t.artist || t.source.toUpperCase()) + (t.durationSec ? ' · ' + fmt(t.durationSec) : '') + '</div></div>' +
        '<button class="sec" style="padding:4px 9px;font-size:12px" data-remove="' + esc(t.id) + '">×</button>' +
      '</div>'
    ).join('') : '<span class="muted">A fila está vazia.</span>';
    $('queueList').querySelectorAll('[data-remove]').forEach(btn => {
      btn.onclick = () => sendControl('queue_remove', btn.getAttribute('data-remove'));
    });
  }

  const lb = $('logsBox');
  const atBottom = lb.scrollHeight - lb.scrollTop - lb.clientHeight < 30;
  lb.textContent = (s.logs || []).join('\\n');
  if (atBottom) lb.scrollTop = lb.scrollHeight;
}

async function refresh() {
  try { renderStatus(await api('/api/status')); } catch {}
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
$('btnClearQueue').onclick = () => sendControl('queue_clear');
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
        headers: { 'X-File-Name': encodeURIComponent(file.name) },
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

function updateAvatarPreview(url) {
  const img = $('botAvatarPreview');
  const clean = (url || '').trim();
  if (clean.startsWith('http://') || clean.startsWith('https://')) { img.src = clean; img.style.display = 'block'; }
  else { img.removeAttribute('src'); img.style.display = 'none'; }
}
$('botAvatarUrl').oninput = e => updateAvatarPreview(e.target.value);

function readForm() {
  return {
    baseUrl: $('baseUrl').value,
    apiKey: $('apiKey').value,
    botName: $('botName').value,
    botAvatarUrl: $('botAvatarUrl').value,
    cacheMaxMb: Number($('cacheMaxMb').value) || 2048,
    channelIds: selectedChannelIdsConfig,
  };
}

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
    showBox('connOk', 'Conexão OK e salva! Espaço "' + info.space.name + '" (' + availableChannels.length + ' canal(is) de voz).');
  } catch (e) { showBox('connErr', e.message); }
};

$('btnSaveStart').onclick = async () => {
  showBox('connErr', ''); showBox('connOk', '');
  try {
    await api('/api/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(readForm()) });
    $('apiKey').value = '';
    await api('/api/start', { method: 'POST' });
    await loadSettings();
    await refresh();
    showBox('connOk', 'Conectado! Você já pode usar o Player.');
  } catch (e) { showBox('connErr', e.message); }
};

$('btnStopBot').onclick = async () => { await api('/api/stop', { method: 'POST' }); refresh(); };
$('quickToggle').onclick = async () => {
  if (lastStatus?.state === 'running') await api('/api/stop', { method: 'POST' });
  else {
    try {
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
$('btnClearLogs').onclick = async () => { await api('/api/logs/clear', { method: 'POST' }); refresh(); };
$('btnCopyLogs').onclick = () => navigator.clipboard?.writeText($('logsBox').textContent || '');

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
      '<button class="sec" style="padding:4px 10px;font-size:12px" data-nav-song="' + i + '">+ Fila</button>' +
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
        '<button class="sec" style="padding:4px 10px;font-size:12px" data-nav-pl-open="' + i + '">Abrir</button>' +
        '<button style="padding:4px 10px;font-size:12px" data-nav-pl-enqueue="' + i + '">+ Fila</button>' +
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

loadSettings().then(() => { refresh(); loadCache(); });
setInterval(refresh, 1500);
setInterval(loadCache, 10000);
</script>
</body>
</html>`;
