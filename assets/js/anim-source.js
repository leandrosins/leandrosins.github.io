/* Lecture d'une animation choisie par l'utilisateur : GIF, vidéo ou image fixe.
 * Partagé par Gazette-moi et le Story Maker. 100 % local ; a besoin de gif-decode.js.
 *
 * AnimSource.load(file, { long, maxFrames, maxSec, fps, onProgress(p, text) })
 *   → Promise<{ w, h, raw: [Uint8ClampedArray RGBA], delay (centièmes de s), still }>
 * Les images sont réduites à `long` px sur le grand côté ; le délai est régulier.
 */
(function (root) {
  'use strict';

  function small(w, h, long) {
    var k = Math.min(1, long / Math.max(w, h));
    return { w: Math.max(2, Math.round(w * k)), h: Math.max(2, Math.round(h * k)) };
  }

  function load(file, o) {
    o = o || {};
    var opts = {
      long: o.long || 420, maxFrames: o.maxFrames || 80, maxSec: o.maxSec || 8, fps: o.fps || 10,
      onProgress: o.onProgress || function () {}
    };
    if (/gif$/i.test(file.type) || /\.gif$/i.test(file.name)) return loadGif(file, opts);
    if (/^video\//.test(file.type)) return loadVideo(file, opts);
    if (/^image\//.test(file.type)) return loadStill(file, opts);
    return Promise.reject(new Error('format'));
  }

  function loadGif(file, o) {
    o.onProgress(0.1, 'Lecture du GIF…');
    return file.arrayBuffer().then(function (buf) {
      var g = root.GifDecode.decode(buf);
      if (g.frames.length === 1) return stillFrom(g.frames[0].data, g.w, g.h, o);
      // les délais d'un GIF varient : on rééchantillonne sur un pas régulier
      var delays = g.frames.map(function (f) { return f.delay; }).sort(function (a, b) { return a - b; });
      var dt = Math.min(20, Math.max(3, delays[delays.length >> 1]));
      var total = Math.min(o.maxSec * 100, g.frames.reduce(function (s, f) { return s + f.delay; }, 0));
      var n = Math.max(1, Math.min(o.maxFrames, Math.round(total / dt)));
      dt = total / n;
      var S = small(g.w, g.h, o.long), full = document.createElement('canvas'), sm = document.createElement('canvas');
      full.width = g.w; full.height = g.h; sm.width = S.w; sm.height = S.h;
      var fx = full.getContext('2d'), mx = sm.getContext('2d', { willReadFrequently: true });
      mx.imageSmoothingQuality = 'high';
      var raw = [], cache = {}, idx = 0, acc = g.frames[0].delay;
      for (var i = 0; i < n; i++) {
        var at = i * dt;
        while (at >= acc && idx < g.frames.length - 1) { idx++; acc += g.frames[idx].delay; }
        if (!cache[idx]) {
          fx.putImageData(new ImageData(g.frames[idx].data, g.w, g.h), 0, 0);
          mx.clearRect(0, 0, S.w, S.h);
          mx.drawImage(full, 0, 0, S.w, S.h);
          cache[idx] = mx.getImageData(0, 0, S.w, S.h).data;
        }
        raw.push(cache[idx]);
      }
      return { w: S.w, h: S.h, raw: raw, delay: Math.max(2, Math.round(dt)), still: false };
    });
  }

  function stillFrom(rgba, w, h, o) {
    var full = document.createElement('canvas');
    full.width = w; full.height = h;
    full.getContext('2d').putImageData(new ImageData(rgba, w, h), 0, 0);
    return fromImage(full, w, h, o);
  }
  function fromImage(img, w, h, o) {
    var S = small(w, h, o.long), c = document.createElement('canvas');
    c.width = S.w; c.height = S.h;
    var x = c.getContext('2d');
    x.imageSmoothingQuality = 'high';
    x.drawImage(img, 0, 0, S.w, S.h);
    return { w: S.w, h: S.h, raw: [x.getImageData(0, 0, S.w, S.h).data], delay: 10, still: true };
  }

  function loadStill(file, o) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file), img = new Image();
      img.onload = function () {
        URL.revokeObjectURL(url);
        resolve(fromImage(img, img.naturalWidth, img.naturalHeight, o));
      };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('image')); };
      img.src = url;
    });
  }

  var video = null;
  function videoEl() {
    if (video) return video;
    video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.setAttribute('muted', '');
    video.setAttribute('playsinline', '');
    video.preload = 'auto';
    video.style.cssText = 'position:fixed;width:1px;height:1px;opacity:0;pointer-events:none;left:-10px;top:-10px';
    document.body.appendChild(video);
    return video;
  }

  function loadVideo(file, o) {
    o.onProgress(0.02, 'Lecture de la vidéo…');
    var v = videoEl(), url = URL.createObjectURL(file);
    return new Promise(function (resolve, reject) {
      function fail() { v.onerror = null; v.onloadedmetadata = null; URL.revokeObjectURL(url); reject(new Error('video')); }
      v.onloadedmetadata = function () {
        v.onloadedmetadata = null;
        if (!v.videoWidth) { fail(); return; }
        var dur = isFinite(v.duration) && v.duration > 0 ? v.duration : o.maxSec;
        var n = Math.max(1, Math.min(o.maxFrames, Math.floor(Math.min(dur, o.maxSec) * o.fps)));
        var S = small(v.videoWidth, v.videoHeight, o.long), c = document.createElement('canvas');
        c.width = S.w; c.height = S.h;
        var x = c.getContext('2d', { willReadFrequently: true });
        x.imageSmoothingQuality = 'high';
        var raw = [];
        (function grab(i) {
          if (i >= n) {
            v.onerror = null;
            URL.revokeObjectURL(url);
            v.removeAttribute('src');
            v.load();
            resolve({ w: S.w, h: S.h, raw: raw, delay: Math.round(100 / o.fps), still: n === 1 });
            return;
          }
          seekTo(v, Math.min(dur - 0.001, i / o.fps)).then(function () {
            x.drawImage(v, 0, 0, S.w, S.h);
            raw.push(x.getImageData(0, 0, S.w, S.h).data);
            o.onProgress((i + 1) / n, 'Images ' + (i + 1) + ' / ' + n);
            grab(i + 1);
          });
        })(0);
      };
      v.onerror = fail;
      v.src = url;
      v.load();
    });
  }

  // Saut précis dans la vidéo : on attend l'événement « seeked » et, si possible, l'image affichée
  function seekTo(v, t) {
    return new Promise(function (resolve) {
      var finished = false, gotSeek = false, gotFrame = !v.requestVideoFrameCallback;
      function finish(force) {
        if (finished || (!force && !(gotSeek && gotFrame))) return;
        finished = true;
        clearTimeout(guard);
        v.removeEventListener('seeked', onSeeked);
        resolve();
      }
      function onSeeked() { gotSeek = true; finish(); setTimeout(function () { gotFrame = true; finish(); }, 90); }
      if (v.requestVideoFrameCallback) v.requestVideoFrameCallback(function () { gotFrame = true; finish(); });
      v.addEventListener('seeked', onSeeked);
      var guard = setTimeout(function () { finish(true); }, 3000);
      if (Math.abs(v.currentTime - t) < 1e-4) t += 1e-4;
      v.currentTime = Math.max(0, t);
    });
  }

  root.AnimSource = { load: load };
})(this);
