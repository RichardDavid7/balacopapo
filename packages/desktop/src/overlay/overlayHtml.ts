/**
 * Self-contained HTML/CSS/JS shell for the isolated OS click-through overlay.
 *
 * Hosts three independent DOM layers inside a single transparent BrowserWindow:
 *  - `#layer-pointers` — temporary stream pointer pings (x, y, senderName, color)
 *  - `#layer-speakers` — persistent speaking-participant badges (Phase D2)
 *  - `#layer-toasts`   — transient join/leave notifications (Phase D2)
 */
export const OVERLAY_SHELL_HTML = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  html, body {
    margin: 0;
    padding: 0;
    width: 100%;
    height: 100%;
    overflow: hidden;
    background: transparent;
    pointer-events: none;
    user-select: none;
    font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  }
  #overlay-root {
    position: fixed;
    inset: 0;
    pointer-events: none;
  }

  /* ── Layer 1: Stream Pointer Pings ── */
  .ping {
    position: fixed;
    transform: translate(-50%, -50%);
    pointer-events: none;
    animation: fadeout 3.2s ease-out forwards;
  }
  .ring {
    position: absolute;
    left: 50%;
    top: 50%;
    width: 28px;
    height: 28px;
    border-radius: 999px;
    border: 1.5px solid var(--c);
    transform: translate(-50%, -50%) scale(0.5);
    animation: ripple 1.3s ease-out infinite;
    box-shadow: 0 0 8px rgba(0, 0, 0, 0.45);
  }
  .dot {
    position: absolute;
    left: 50%;
    top: 50%;
    width: 8px;
    height: 8px;
    border-radius: 999px;
    background: var(--c);
    border: 1.5px solid rgba(0, 0, 0, 0.8);
    transform: translate(-50%, -50%);
    box-shadow: 0 1px 5px rgba(0, 0, 0, 0.6);
  }
  .label {
    position: absolute;
    left: 50%;
    top: 14px;
    transform: translateX(-50%);
    background: rgba(15, 17, 23, 0.86);
    color: #fff;
    border: 1px solid var(--c);
    border-radius: 999px;
    padding: 2px 7px;
    font-size: 11px;
    font-weight: 600;
    white-space: nowrap;
    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.55);
  }

  /* ── Layer 2 & 3 Unified Corner Stack: Speakers + Transient Toasts ── */
  #overlay-corner-stack {
    position: fixed;
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 16px;
    max-width: 280px;
  }
  #overlay-corner-stack[data-corner="top-left"] { top: 0; left: 0; align-items: flex-start; }
  #overlay-corner-stack[data-corner="top-right"] { top: 0; right: 0; align-items: flex-end; }
  #overlay-corner-stack[data-corner="bottom-left"] { bottom: 0; left: 0; align-items: flex-start; flex-direction: column-reverse; }
  #overlay-corner-stack[data-corner="bottom-right"] { bottom: 0; right: 0; align-items: flex-end; flex-direction: column-reverse; }
  #overlay-corner-stack[data-compact="true"] {
    padding: 10px;
    gap: 4px;
    max-width: 240px;
  }
  #overlay-corner-stack[data-compact="true"] #layer-speakers {
    gap: 4px;
  }
  #overlay-corner-stack[data-compact="true"] .speaker-pill {
    gap: 5px;
    padding: 2px 8px 2px 6px;
    font-size: 11px;
    line-height: 1.3;
    background: rgba(15, 17, 23, 0.78);
    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.45);
  }
  #overlay-corner-stack[data-compact="true"] .speaker-dot {
    width: 7px;
    height: 7px;
  }
  #overlay-corner-stack[data-compact="true"] .speaker-pill.fading-out {
    transition: opacity 220ms ease-out;
  }
  #overlay-corner-stack[data-compact="true"] #layer-toasts {
    display: none;
  }

  #layer-speakers {
    display: flex;
    flex-direction: column;
    gap: 6px;
    align-items: inherit;
    width: 100%;
  }
  .speaker-pill {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    background: rgba(15, 17, 23, 0.84);
    border: 1px solid rgba(52, 211, 153, 0.6);
    color: #f3f4f6;
    border-radius: 999px;
    padding: 5px 12px 5px 7px;
    font-size: 12px;
    font-weight: 600;
    box-shadow: 0 4px 14px rgba(0, 0, 0, 0.5);
    opacity: 0;
    transform: translateY(-3px);
    transition: opacity 130ms ease-out, transform 130ms ease-out, border-color 260ms ease-out;
    will-change: opacity, transform;
  }
  .speaker-pill.visible {
    opacity: 1;
    transform: translateY(0);
  }
  .speaker-pill.lingering {
    opacity: 0.88;
    transform: translateY(0);
    border-color: rgba(255, 255, 255, 0.16);
    transition: opacity 320ms ease-out, border-color 320ms ease-out;
  }
  .speaker-pill.lingering .speaker-dot {
    opacity: 0.45;
    box-shadow: none;
  }
  .speaker-pill.fading-out {
    opacity: 0;
    transform: translateY(0);
    transition: opacity 750ms ease-out;
  }
  .speaker-dot {
    width: 10px;
    height: 10px;
    border-radius: 999px;
    background: var(--c, #34d399);
    box-shadow: 0 0 8px var(--c, #34d399);
    flex-shrink: 0;
    transition: opacity 280ms ease-out, box-shadow 280ms ease-out;
  }

  .rc-pill {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    background: rgba(190, 18, 60, 0.92);
    border: 1px solid rgba(255, 255, 255, 0.35);
    color: #ffffff;
    border-radius: 999px;
    padding: 5px 12px;
    font-size: 11.5px;
    font-weight: 700;
    box-shadow: 0 4px 16px rgba(0, 0, 0, 0.6);
  }
  .rc-dot {
    width: 8px;
    height: 8px;
    border-radius: 999px;
    background: #ffffff;
    box-shadow: 0 0 6px #ffffff;
    flex-shrink: 0;
  }

  /* ── Layer 3: Transient Toasts (coupled with speakers corner stack) ── */
  #layer-toasts {
    display: flex;
    flex-direction: column;
    align-items: inherit;
    gap: 5px;
    width: 100%;
  }
  .toast-item {
    background: rgba(15, 17, 23, 0.88);
    border: 1px solid rgba(255, 255, 255, 0.14);
    color: #f3f4f6;
    border-radius: 999px;
    padding: 5px 12px;
    font-size: 12px;
    font-weight: 600;
    box-shadow: 0 4px 14px rgba(0, 0, 0, 0.5);
    animation: fadeout 3.2s ease-out forwards;
  }

  @keyframes ripple {
    0% { transform: translate(-50%, -50%) scale(0.35); opacity: 0.95; }
    100% { transform: translate(-50%, -50%) scale(1.6); opacity: 0; }
  }
  @keyframes fadeout {
    0%, 75% { opacity: 1; }
    100% { opacity: 0; }
  }
</style>
</head>
<body>
  <div id="overlay-root">
    <div id="layer-pointers"></div>
    <div id="overlay-corner-stack" data-corner="top-left" data-compact="false">
      <div id="layer-remote-control"></div>
      <div id="layer-speakers"></div>
      <div id="layer-toasts"></div>
    </div>
  </div>
<script>
  var speakerEntries = {};
  var compactMode = false;

  window.__overlaySetConfig = function(cfg) {
    if (!cfg || typeof cfg !== 'object') return;
    var root = document.getElementById('overlay-root');
    if (root && typeof cfg.opacity === 'number') {
      root.style.opacity = String(Math.max(0.2, Math.min(1, cfg.opacity)));
    }
    var stack = document.getElementById('overlay-corner-stack');
    if (stack && cfg.corner) {
      stack.setAttribute('data-corner', String(cfg.corner));
    }
    if (stack && typeof cfg.compactMode === 'boolean') {
      compactMode = cfg.compactMode;
      stack.setAttribute('data-compact', compactMode ? 'true' : 'false');
      if (compactMode) {
        var existingKeys = Object.keys(speakerEntries);
        for (var j = 0; j < existingKeys.length; j++) {
          var existingKey = existingKeys[j];
          var existingEntry = speakerEntries[existingKey];
          if (existingEntry && existingEntry.holdTimer) {
            clearTimeout(existingEntry.holdTimer);
            existingEntry.holdTimer = null;
            existingEntry.el.classList.remove('lingering', 'visible');
            existingEntry.el.classList.add('fading-out');
            (function(targetKey, targetEntry) {
              targetEntry.removeTimer = setTimeout(function() {
                targetEntry.removeTimer = null;
                targetEntry.el.remove();
                delete speakerEntries[targetKey];
              }, 240);
            })(existingKey, existingEntry);
          }
        }
      }
    }
    var speakers = document.getElementById('layer-speakers');
    if (speakers && cfg.corner) {
      speakers.setAttribute('data-corner', String(cfg.corner));
    }
  };

  window.__overlayDispatch = function(ev) {
    if (!ev || typeof ev !== 'object') return;
    if (ev.kind === 'pointer_ping') {
      var container = document.getElementById('layer-pointers');
      if (!container) return;
      var el = document.createElement('div');
      el.className = 'ping';
      el.style.left = (Math.max(0, Math.min(1, Number(ev.x) || 0)) * 100) + '%';
      el.style.top = (Math.max(0, Math.min(1, Number(ev.y) || 0)) * 100) + '%';
      el.style.setProperty('--c', ev.color || '#7c3aed');

      var ring = document.createElement('div');
      ring.className = 'ring';
      var dot = document.createElement('div');
      dot.className = 'dot';
      var label = document.createElement('div');
      label.className = 'label';
      label.textContent = String(ev.senderName || '');

      el.appendChild(ring);
      el.appendChild(dot);
      if (label.textContent) el.appendChild(label);
      container.appendChild(el);
      setTimeout(function() { el.remove(); }, 3300);
      return;
    }

    if (ev.kind === 'remote_control_status') {
      var rcLayer = document.getElementById('layer-remote-control');
      if (!rcLayer) return;
      rcLayer.textContent = '';
      if (ev.label) {
        var rcPill = document.createElement('div');
        rcPill.className = 'rc-pill';
        var rcDot = document.createElement('span');
        rcDot.className = 'rc-dot';
        var rcText = document.createElement('span');
        rcText.textContent = String(ev.label);
        rcPill.appendChild(rcDot);
        rcPill.appendChild(rcText);
        rcLayer.appendChild(rcPill);
      }
      return;
    }

    if (ev.kind === 'speaking_update') {
      var layer = document.getElementById('layer-speakers');
      if (!layer) return;
      var list = Array.isArray(ev.speakers) ? ev.speakers : [];
      var activeIds = {};

      for (var i = 0; i < list.length; i++) {
        var s = list[i];
        var sid = String(s.id || ('s-' + i));
        activeIds[sid] = true;
        var existing = speakerEntries[sid];

        if (existing) {
          if (existing.holdTimer) { clearTimeout(existing.holdTimer); existing.holdTimer = null; }
          if (existing.removeTimer) { clearTimeout(existing.removeTimer); existing.removeTimer = null; }
          existing.nameEl.textContent = String(s.name || '');
          existing.dotEl.style.setProperty('--c', s.avatarColor || '#34d399');
          existing.el.classList.remove('lingering', 'fading-out');
          existing.el.classList.add('visible');
        } else {
          var pill = document.createElement('div');
          pill.className = 'speaker-pill';
          var sdot = document.createElement('span');
          sdot.className = 'speaker-dot';
          sdot.style.setProperty('--c', s.avatarColor || '#34d399');
          var name = document.createElement('span');
          name.textContent = String(s.name || '');
          pill.appendChild(sdot);
          pill.appendChild(name);
          layer.appendChild(pill);
          speakerEntries[sid] = { el: pill, nameEl: name, dotEl: sdot, holdTimer: null, removeTimer: null };
          (function(targetEl) {
            requestAnimationFrame(function() {
              targetEl.classList.add('visible');
            });
          })(pill);
        }
      }

      var keys = Object.keys(speakerEntries);
      for (var k = 0; k < keys.length; k++) {
        var key = keys[k];
        if (!activeIds[key]) {
          var entry = speakerEntries[key];
          if (entry && !entry.holdTimer && !entry.removeTimer) {
            if (compactMode) {
              entry.el.classList.remove('visible', 'lingering');
              entry.el.classList.add('fading-out');
              (function(targetKey, targetEntry) {
                targetEntry.removeTimer = setTimeout(function() {
                  targetEntry.removeTimer = null;
                  targetEntry.el.remove();
                  delete speakerEntries[targetKey];
                }, 240);
              })(key, entry);
            } else {
              entry.el.classList.remove('visible');
              entry.el.classList.add('lingering');
              (function(targetKey, targetEntry) {
                targetEntry.holdTimer = setTimeout(function() {
                  targetEntry.holdTimer = null;
                  targetEntry.el.classList.remove('lingering');
                  targetEntry.el.classList.add('fading-out');
                  targetEntry.removeTimer = setTimeout(function() {
                    targetEntry.removeTimer = null;
                    targetEntry.el.remove();
                    delete speakerEntries[targetKey];
                  }, 780);
                }, 1100);
              })(key, entry);
            }
          }
        }
      }
      return;
    }

    if (ev.kind === 'toast') {
      var toasts = document.getElementById('layer-toasts');
      if (!toasts) return;
      var item = document.createElement('div');
      item.className = 'toast-item';
      item.style.display = 'inline-flex';
      item.style.alignItems = 'center';
      item.style.gap = '7px';

      var badge = document.createElement('span');
      badge.style.display = 'inline-flex';
      badge.style.alignItems = 'center';
      badge.style.justifyContent = 'center';
      badge.style.fontSize = '13px';
      badge.style.lineHeight = '1';
      badge.style.flexShrink = '0';

      if (ev.icon) {
        badge.textContent = String(ev.icon);
      } else if (ev.tone === 'join') {
        badge.style.color = '#34d399';
        badge.textContent = '➜';
      } else if (ev.tone === 'leave') {
        badge.style.color = '#f43f5e';
        badge.textContent = '↩';
      } else {
        badge.style.color = '#818cf8';
        badge.textContent = '●';
      }

      var text = document.createElement('span');
      text.textContent = ev.subtitle ? (String(ev.title || '') + ' · ' + String(ev.subtitle)) : String(ev.title || '');

      item.appendChild(badge);
      item.appendChild(text);
      toasts.appendChild(item);
      setTimeout(function() { item.remove(); }, 3300);
    }
  };
</script>
</body>
</html>`;
