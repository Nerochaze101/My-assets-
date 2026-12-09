/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { SceneCodeFormat, SceneMetadata, StoredAssetMeta } from '../types/preview.ts';

export interface SandboxBuildInput {
  sessionKey: string;
  title: string;
  code: string;
  codeFormat: SceneCodeFormat;
  assets: StoredAssetMeta[];
  metadata?: SceneMetadata;
  serverOrigin: string;
}

function escapeHtmlText(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildSandboxRuntimePreamble(input: SandboxBuildInput): string {
  const origin = input.serverOrigin.replace(/\/$/, '');
  const assetMap: Record<string, string> = {};
  for (const a of input.assets || []) {
    const absUrl = a.externalUrl
      ? a.externalUrl
      : a.url.startsWith('http://') || a.url.startsWith('https://')
        ? a.url
        : `${origin}${a.url.startsWith('/') ? '' : '/'}${a.url}`;
    assetMap[a.filename] = absUrl;
    const base = a.filename.split('/').pop();
    if (base && !assetMap[base]) {
      assetMap[base] = absUrl;
    }
  }

  const safeAssetMapJson = JSON.stringify(assetMap).replace(/</g, '\\u003c');
  const safeSessionKey = JSON.stringify(input.sessionKey);
  const safeDuration = Number(input.metadata?.duration) > 0 ? Number(input.metadata?.duration) : 10;

  // Notice: iframe runs under sandbox="allow-scripts" (opaque null origin),
  // so window.parent.postMessage is the sole strictly structured channel out.
  return `
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' blob: ${origin} https://unpkg.com https://cdn.jsdelivr.net https://esm.sh; style-src 'unsafe-inline' ${origin}; connect-src blob: data: ${origin} https://unpkg.com https://cdn.jsdelivr.net https://esm.sh https://www.gstatic.com; img-src blob: data: ${origin} https://*; media-src blob: data: ${origin} https://*; worker-src blob:;" />
<script>
(function() {
  var SESSION_KEY = ${safeSessionKey};
  var ASSET_MAP = ${safeAssetMapJson};
  var DURATION_SEC = ${safeDuration};
  var state = {
    isPlaying: true,
    speed: 1.0,
    muted: false,
    virtualTimeMs: 0,
    lastRealMs: performance.now(),
    readySent: false,
    hasFatalError: false,
    frameCount: 0,
    stepOnce: false,
    activeRecorder: null,
    audioContexts: [],
    masterGains: [],
    audioDest: null
  };

  function post(type, payload) {
    try {
      window.parent.postMessage(Object.assign({ source: 'threejs-sandbox', sessionKey: SESSION_KEY, type: type }, payload || {}), '*');
    } catch (e) {}
  }

  function resolveAssetUrl(raw) {
    if (typeof raw !== 'string') return raw;
    if (/^(?:data:|blob:|https?:\\/\\/)/i.test(raw)) return raw;
    if (raw.indexOf('/vendor/three/') === 0 || raw.indexOf('/api/') === 0) {
      return '${origin}' + raw;
    }
    var clean = raw.split('?')[0].split('#')[0].replace(/^\\.\\//, '').replace(/^assets\\//i, '').replace(/^\\//, '');
    if (ASSET_MAP[raw]) return ASSET_MAP[raw];
    if (ASSET_MAP[clean]) return ASSET_MAP[clean];
    var base = clean.split('/').pop();
    if (base && ASSET_MAP[base]) return ASSET_MAP[base];
    return raw;
  }

  window.__MCP_ASSETS__ = ASSET_MAP;
  window.__MCP_RESOLVE_ASSET__ = resolveAssetUrl;

  // Report errors clearly back to host without swallowing
  function reportFatal(errorType, message) {
    state.hasFatalError = true;
    post('PREVIEW_ERROR', { errorType: errorType, message: String(message || 'Unknown sandbox execution error') });
  }

  window.addEventListener('error', function(evt) {
    var msg = (evt && (evt.message || (evt.error && evt.error.message))) || 'Runtime script error';
    reportFatal('javascript_error', msg);
  });

  window.addEventListener('unhandledrejection', function(evt) {
    var reason = evt && evt.reason;
    var msg = (reason && reason.message) ? reason.message : String(reason || 'Unhandled Promise rejection');
    reportFatal('promise_rejection', msg);
  });

  // Fetch & XHR wrapper: maps uploaded supporting assets and catches missing asset 404s
  var origFetch = window.fetch;
  if (typeof origFetch === 'function') {
    window.fetch = function(input, init) {
      var rawUrl = typeof input === 'string' ? input : (input && input.url) || '';
      var mapped = resolveAssetUrl(rawUrl);
      var req = (typeof input === 'string') ? mapped : (mapped !== rawUrl ? new Request(mapped, input) : input);
      return origFetch.call(this, req, init).then(function(res) {
        if (!res.ok && !/favicon\\.ico/i.test(rawUrl)) {
          var isMissingLocal = !/^https?:\\/\\//i.test(rawUrl) && !ASSET_MAP[rawUrl];
          reportFatal(isMissingLocal ? 'missing_asset' : 'asset_load_failed', 'Failed loading asset "' + rawUrl + '" (HTTP ' + res.status + ')');
        }
        return res;
      }, function(err) {
        if (!/favicon\\.ico/i.test(rawUrl)) {
          reportFatal('asset_load_failed', 'Failed fetching "' + rawUrl + '": ' + (err && err.message ? err.message : String(err)));
        }
        throw err;
      });
    };
  }

  var origXhrOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function(method, url) {
    var args = Array.prototype.slice.call(arguments);
    var rawUrl = typeof url === 'string' ? url : '';
    if (rawUrl) args[1] = resolveAssetUrl(rawUrl);
    this.addEventListener('error', function() {
      if (rawUrl) reportFatal('asset_load_failed', 'XHR failed loading "' + rawUrl + '"');
    });
    this.addEventListener('load', function() {
      if (this.status >= 400 && rawUrl) {
        reportFatal('missing_asset', 'Asset "' + rawUrl + '" returned HTTP ' + this.status);
      }
    });
    return origXhrOpen.apply(this, args);
  };

  var imgDesc = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
  if (imgDesc && imgDesc.set) {
    Object.defineProperty(HTMLImageElement.prototype, 'src', {
      get: imgDesc.get,
      set: function(v) { imgDesc.set.call(this, resolveAssetUrl(v)); },
      configurable: true
    });
  }

  var mediaDesc = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'src');
  if (mediaDesc && mediaDesc.set) {
    Object.defineProperty(HTMLMediaElement.prototype, 'src', {
      get: mediaDesc.get,
      set: function(v) {
        this.muted = state.muted;
        mediaDesc.set.call(this, resolveAssetUrl(v));
      },
      configurable: true
    });
  }

  // Enforce preserveDrawingBuffer on WebGL contexts + catch WebGL creation/context loss
  var origGetContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function(type, attrs) {
    if (type === 'webgl' || type === 'webgl2' || type === 'experimental-webgl') {
      var opts = Object.assign({}, attrs || {}, { preserveDrawingBuffer: true });
      var ctx = origGetContext.call(this, type, opts);
      if (!ctx) {
        reportFatal('webgl_error', 'WebGL context initialization failed in this browser.');
        return null;
      }
      if (!this.__nchGlBound) {
        this.__nchGlBound = true;
        this.addEventListener('webglcontextlost', function(e) {
          e.preventDefault();
          reportFatal('webgl_error', 'WebGL context was lost during rendering.');
        });
      }
      return ctx;
    }
    return origGetContext.call(this, type, attrs);
  };

  // Master AudioContext mute interception
  var OrigAudioCtx = window.AudioContext || window.webkitAudioContext;
  if (OrigAudioCtx) {
    var WrappedAudioContext = function(options) {
      var ctx = new OrigAudioCtx(options);
      try {
        var gain = ctx.createGain();
        gain.gain.value = state.muted ? 0 : 1;
        var origDest = ctx.destination;
        gain.connect(origDest);
        try {
          var streamDest = ctx.createMediaStreamDestination();
          gain.connect(streamDest);
          state.audioDest = streamDest;
        } catch (e) {}
        state.audioContexts.push(ctx);
        state.masterGains.push(gain);
        Object.defineProperty(ctx, 'destination', { get: function() { return gain; }, configurable: true });
      } catch (e) {}
      return ctx;
    };
    WrappedAudioContext.prototype = OrigAudioCtx.prototype;
    if (window.AudioContext) window.AudioContext = WrappedAudioContext;
    if (window.webkitAudioContext) window.webkitAudioContext = WrappedAudioContext;
  }

  function applyAudioMute(muted) {
    state.muted = !!muted;
    for (var i = 0; i < state.masterGains.length; i++) {
      try { state.masterGains[i].gain.value = state.muted ? 0 : 1; } catch (e) {}
    }
    var mediaEls = document.querySelectorAll('audio,video');
    for (var j = 0; j < mediaEls.length; j++) {
      mediaEls[j].muted = state.muted;
    }
  }

  // Virtualized requestAnimationFrame loop supporting Play, Pause, Speed, Restart, Seek
  var nativeRaf = window.requestAnimationFrame.bind(window);
  var nativeCancelRaf = window.cancelAnimationFrame.bind(window);
  var origPerfNow = performance.now.bind(performance);
  var rafQueue = [];
  var nextRafHandle = 1;
  var lastTelemetryAt = 0;

  performance.now = function() {
    var realNow = origPerfNow();
    if (state.isPlaying) {
      var dt = Math.max(0, Math.min(100, realNow - state.lastRealMs));
      state.virtualTimeMs += dt * state.speed;
    }
    state.lastRealMs = realNow;
    return state.virtualTimeMs;
  };

  function captureCanvasThumbnail() {
    try {
      var canvas = document.querySelector('canvas');
      if (!canvas || canvas.width === 0 || canvas.height === 0) return null;
      return canvas.toDataURL('image/jpeg', 0.82);
    } catch (e) {
      return null;
    }
  }

  function pumpFrames() {
    var realNow = origPerfNow();
    if (state.isPlaying) {
      var dt = Math.max(0, Math.min(100, realNow - state.lastRealMs));
      state.virtualTimeMs += dt * state.speed;
    }
    state.lastRealMs = realNow;

    if (rafQueue.length > 0 && (state.isPlaying || state.stepOnce)) {
      state.stepOnce = false;
      var batch = rafQueue.splice(0, rafQueue.length);
      var ts = state.virtualTimeMs;
      for (var i = 0; i < batch.length; i++) {
        try {
          batch[i].cb(ts);
        } catch (err) {
          reportFatal('javascript_error', err && err.message ? err.message : String(err));
        }
      }
      state.frameCount++;
      if (!state.readySent && !state.hasFatalError && document.querySelector('canvas')) {
        state.readySent = true;
        post('PREVIEW_READY', {
          duration: (window.__THREE_SCENE_CONTROLS__ && Number(window.__THREE_SCENE_CONTROLS__.duration)) || DURATION_SEC
        });
        setTimeout(function() {
          var thumb = captureCanvasThumbnail();
          if (thumb) post('PREVIEW_THUMBNAIL', { dataUrl: thumb });
        }, 450);
      }
    }

    if (realNow - lastTelemetryAt > 200) {
      lastTelemetryAt = realNow;
      var dur = (window.__THREE_SCENE_CONTROLS__ && Number(window.__THREE_SCENE_CONTROLS__.duration)) || DURATION_SEC;
      post('PREVIEW_TICK', {
        currentTime: (state.virtualTimeMs / 1000) % Math.max(1, dur),
        totalElapsed: state.virtualTimeMs / 1000,
        duration: dur,
        isPlaying: state.isPlaying
      });
    }

    nativeRaf(pumpFrames);
  }
  nativeRaf(pumpFrames);

  window.requestAnimationFrame = function(cb) {
    var id = nextRafHandle++;
    rafQueue.push({ id: id, cb: cb });
    return id;
  };
  window.cancelAnimationFrame = function(id) {
    rafQueue = rafQueue.filter(function(item) { return item.id !== id; });
  };

  function startCanvasRecording(fps, durationMs) {
    try {
      var canvas = document.querySelector('canvas');
      if (!canvas || typeof canvas.captureStream !== 'function') {
        post('RECORDING_ERROR', { message: 'No active WebGL canvas or captureStream() is unsupported in this browser.' });
        return;
      }
      if (typeof MediaRecorder === 'undefined') {
        post('RECORDING_ERROR', { message: 'MediaRecorder API is unavailable in this browser.' });
        return;
      }
      var stream = canvas.captureStream(fps || 30);
      if (state.audioDest && state.audioDest.stream) {
        var audioTracks = state.audioDest.stream.getAudioTracks();
        for (var i = 0; i < audioTracks.length; i++) {
          stream.addTrack(audioTracks[i]);
        }
      }
      var mimeCandidates = [
        'video/webm;codecs=vp9,opus',
        'video/webm;codecs=vp8,opus',
        'video/webm;codecs=vp9',
        'video/webm;codecs=vp8',
        'video/webm',
        'video/mp4'
      ];
      var chosenMime = '';
      for (var m = 0; m < mimeCandidates.length; m++) {
        if (MediaRecorder.isTypeSupported(mimeCandidates[m])) {
          chosenMime = mimeCandidates[m];
          break;
        }
      }
      var chunks = [];
      var recorder = chosenMime ? new MediaRecorder(stream, { mimeType: chosenMime, videoBitsPerSecond: 4000000 }) : new MediaRecorder(stream);
      state.activeRecorder = recorder;
      recorder.ondataavailable = function(e) {
        if (e.data && e.data.size > 0) chunks.push(e.data);
      };
      recorder.onerror = function(e) {
        post('RECORDING_ERROR', { message: (e && e.error && e.error.message) || 'Video recording failed.' });
      };
      recorder.onstop = function() {
        state.activeRecorder = null;
        var blob = new Blob(chunks, { type: chosenMime || 'video/webm' });
        blob.arrayBuffer().then(function(buf) {
          try {
            window.parent.postMessage({
              source: 'threejs-sandbox',
              sessionKey: SESSION_KEY,
              type: 'RECORDING_COMPLETE',
              mimeType: blob.type || 'video/webm',
              buffer: buf
            }, '*', [buf]);
          } catch (err) {
            post('RECORDING_ERROR', { message: 'Failed transferring recorded video from sandbox.' });
          }
        });
      };
      recorder.start(250);
      if (durationMs && durationMs > 0) {
        setTimeout(function() {
          if (state.activeRecorder && state.activeRecorder.state === 'recording') {
            state.activeRecorder.stop();
          }
        }, durationMs);
      }
    } catch (err) {
      post('RECORDING_ERROR', { message: err && err.message ? err.message : String(err) });
    }
  }

  // Host Control Listener
  window.addEventListener('message', function(evt) {
    var msg = evt && evt.data;
    if (!msg || typeof msg !== 'object') return;
    var hooks = window.__THREE_SCENE_CONTROLS__ || null;

    switch (msg.type) {
      case 'PLAY':
        state.isPlaying = true;
        state.lastRealMs = origPerfNow();
        if (hooks && typeof hooks.play === 'function') try { hooks.play(); } catch (e) {}
        break;
      case 'PAUSE':
        state.isPlaying = false;
        if (hooks && typeof hooks.pause === 'function') try { hooks.pause(); } catch (e) {}
        break;
      case 'RESTART':
        state.virtualTimeMs = 0;
        state.lastRealMs = origPerfNow();
        state.isPlaying = true;
        state.stepOnce = true;
        if (hooks && typeof hooks.restart === 'function') try { hooks.restart(); } catch (e) {}
        else if (hooks && typeof hooks.seek === 'function') try { hooks.seek(0); } catch (e) {}
        break;
      case 'SEEK':
        if (typeof msg.time === 'number' && isFinite(msg.time)) {
          state.virtualTimeMs = Math.max(0, msg.time * 1000);
          state.lastRealMs = origPerfNow();
          state.stepOnce = true;
          if (hooks && typeof hooks.seek === 'function') try { hooks.seek(msg.time); } catch (e) {}
        }
        break;
      case 'SET_SPEED':
        if (typeof msg.speed === 'number' && msg.speed > 0) {
          state.speed = msg.speed;
          if (hooks && typeof hooks.setSpeed === 'function') try { hooks.setSpeed(msg.speed); } catch (e) {}
        }
        break;
      case 'SET_MUTED':
        applyAudioMute(msg.muted);
        if (hooks && typeof hooks.setMuted === 'function') try { hooks.setMuted(!!msg.muted); } catch (e) {}
        break;
      case 'CAPTURE_THUMBNAIL':
        var thumb = captureCanvasThumbnail();
        post('PREVIEW_THUMBNAIL', { dataUrl: thumb, requestId: msg.requestId });
        break;
      case 'START_RECORDING':
        startCanvasRecording(msg.fps || 30, msg.durationMs || 8000);
        break;
      case 'STOP_RECORDING':
        if (state.activeRecorder && state.activeRecorder.state === 'recording') {
          state.activeRecorder.stop();
        }
        break;
    }
  });

  // Fallback readiness check for static non-looping Three.js scenes
  window.addEventListener('DOMContentLoaded', function() {
    setTimeout(function() {
      if (state.hasFatalError || state.readySent) return;
      var canvas = document.querySelector('canvas');
      if (canvas) {
        state.readySent = true;
        post('PREVIEW_READY', {
          duration: (window.__THREE_SCENE_CONTROLS__ && Number(window.__THREE_SCENE_CONTROLS__.duration)) || DURATION_SEC
        });
        var thumb = captureCanvasThumbnail();
        if (thumb) post('PREVIEW_THUMBNAIL', { dataUrl: thumb });
      } else {
        setTimeout(function() {
          if (state.hasFatalError || state.readySent) return;
          if (!document.querySelector('canvas')) {
            reportFatal('initialization_failed', 'Supplied Three.js scene finished loading without creating a WebGL <canvas>.');
          }
        }, 2500);
      }
    }, 900);
  });
})();
</script>`;
}

function normalizeThreeImportsInHtml(html: string, serverOrigin: string): string {
  const origin = serverOrigin.replace(/\/$/, '');
  let out = html;

  // Rewrite existing CDN three imports/importmaps cleanly to local fast vendor endpoints so sandbox renders offline/reliably
  out = out.replace(
    /https?:\/\/(?:unpkg\.com|cdn\.jsdelivr\.net\/npm|esm\.sh)\/three(?:@[0-9.]+)?\/build\/three\.module(?:\.min)?\.js/gi,
    `${origin}/vendor/three/three.module.js`
  );
  out = out.replace(
    /https?:\/\/(?:unpkg\.com|cdn\.jsdelivr\.net\/npm|esm\.sh)\/three(?:@[0-9.]+)?\/examples\/jsm\//gi,
    `${origin}/vendor/three/addons/`
  );
  return out;
}

/**
 * Builds the complete HTML document rendered inside <iframe sandbox="allow-scripts">
 * Executes the exact Three.js HTML or JS supplied by ChatGPT with zero scene reconstruction.
 */
export function buildSandboxedPreviewHtml(input: SandboxBuildInput): string {
  const origin = input.serverOrigin.replace(/\/$/, '');
  const preamble = buildSandboxRuntimePreamble(input);
  const safeTitle = escapeHtmlText(input.title || 'Three.js Preview');

  if (input.codeFormat === 'html') {
    let html = normalizeThreeImportsInHtml(input.code, origin);
    const hasImportMap = /type\s*=\s*["']importmap["']/i.test(html);
    const defaultImportMap = hasImportMap
      ? ''
      : `<script type="importmap">
{
  "imports": {
    "three": "${origin}/vendor/three/three.module.js",
    "three/addons/": "${origin}/vendor/three/addons/",
    "three/examples/jsm/": "${origin}/vendor/three/addons/"
  }
}
</script>`;
    const injectBlock = `${preamble}\n${defaultImportMap}`;

    if (/<head[^>]*>/i.test(html)) {
      return html.replace(/<head([^>]*)>/i, `<head$1>\n${injectBlock}`);
    }
    if (/<html[^>]*>/i.test(html)) {
      return html.replace(/<html([^>]*)>/i, `<html$1>\n<head>\n${injectBlock}\n</head>`);
    }
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${safeTitle}</title>
  ${injectBlock}
</head>
<body>
${html}
</body>
</html>`;
  }

  // Raw JS mode: detect ES module vs classic script and execute exact ChatGPT code cleanly
  const normalizedJs = input.code
    .replace(
      /https?:\/\/(?:unpkg\.com|cdn\.jsdelivr\.net\/npm|esm\.sh)\/three(?:@[0-9.]+)?\/build\/three\.module(?:\.min)?\.js/gi,
      `${origin}/vendor/three/three.module.js`
    )
    .replace(
      /https?:\/\/(?:unpkg\.com|cdn\.jsdelivr\.net\/npm|esm\.sh)\/three(?:@[0-9.]+)?\/examples\/jsm\//gi,
      `${origin}/vendor/three/addons/`
    )
    .replace(/<\/script/gi, '<\\/script');

  const isEsm = /\bimport\s+[\s\S]*?\bfrom\s+['"]|\bexport\s+(?:default|function|const|let|class|async)\b/.test(normalizedJs);

  const importMapTag = `<script type="importmap">
{
  "imports": {
    "three": "${origin}/vendor/three/three.module.js",
    "three/addons/": "${origin}/vendor/three/addons/",
    "three/examples/jsm/": "${origin}/vendor/three/addons/"
  }
}
</script>`;

  if (isEsm) {
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${safeTitle}</title>
  ${preamble}
  ${importMapTag}
  <style>
    html, body, #canvas-container { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; background: #090b10; }
    canvas { display: block; width: 100%; height: 100%; }
  </style>
</head>
<body>
  <div id="canvas-container"></div>
  <script type="module">
${normalizedJs}
  </script>
</body>
</html>`;
  }

  // Classic JS fallback: preload THREE globally and expose container before executing ChatGPT script verbatim
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${safeTitle}</title>
  ${preamble}
  ${importMapTag}
  <style>
    html, body, #canvas-container { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; background: #090b10; }
    canvas { display: block; width: 100%; height: 100%; }
  </style>
</head>
<body>
  <div id="canvas-container"></div>
  <script type="module">
    import * as THREE from 'three';
    window.THREE = window.THREE || THREE;
    window.container = document.getElementById('canvas-container');
    const __code = ${JSON.stringify(input.code).replace(/</g, '\\u003c')};
    try {
      const fn = new Function('THREE', 'container', __code);
      fn(THREE, window.container);
    } catch (err) {
      window.dispatchEvent(new ErrorEvent('error', { error: err, message: err && err.message ? err.message : String(err) }));
    }
  </script>
</body>
</html>`;
}
