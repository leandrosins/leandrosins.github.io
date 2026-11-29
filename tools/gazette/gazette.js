/* Gazette-moi : une page de journal fixe, une photo animée incrustée dedans.
   100 % local (aucune ressource externe). */
(function () {
  'use strict';

  var $ = function (s) { return document.querySelector(s); };

  var PAGE_LONG = 1080;              // grand côté de la page (le texte du journal doit rester lisible)
  var ANIM_LONG = 420;               // grand côté de l'animation gardée en mémoire
  var MAX_FRAMES = 80;
  var MAX_SEC = 8;                   // durée maximale de l'animation
  var VIDEO_FPS = 10;
  var MAX_BYTES = 5 * 1024 * 1024;   // X : 5 Mo depuis l'appli mobile (15 Mo sur le web) ; 1280 × 1080 px au plus
  var BOX_BUDGET = 30e6;             // pixels d'animation envoyés à l'encodeur (mémoire de l'iPhone)
  var HANDLE = 26;                   // px écran : zone du coin de redimensionnement

  var state = {
    page: null,                      // canvas de la page
    anim: null,                      // { w, h, raw: [RGBA], delay (cs), shown: [canvas] }
    effect: 'gris',
    box: null,                       // { x, y, w, h } en fractions de la page
    busy: false,
    exported: true,
    tab: 'anim'                      // 'anim' : placer l'animation · 'zone' : découper la fenêtre
  };
  var scene = $('#scene'), sctx = scene.getContext('2d'), stage = $('#stage');
  var bottomBars = $('#bottom-bars'), statusEl = $('#status'), toastEl = $('#toast');

  // ---------- La page ----------
  $('#page-input').addEventListener('change', function (e) {
    var file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file || state.busy) return;
    var url = URL.createObjectURL(file), img = new Image();
    img.onload = function () {
      var k = Math.min(1, PAGE_LONG / Math.max(img.naturalWidth, img.naturalHeight));
      var c = document.createElement('canvas');
      c.width = Math.max(8, Math.round(img.naturalWidth * k));
      c.height = Math.max(8, Math.round(img.naturalHeight * k));
      var x = c.getContext('2d');
      x.fillStyle = '#fff';
      x.fillRect(0, 0, c.width, c.height);
      x.imageSmoothingQuality = 'high';
      x.drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      state.page = c;
      resetZone();
      scene.width = c.width;
      scene.height = c.height;
      $('#empty').hidden = true;
      scene.hidden = false;
      bottomBars.hidden = false;
      if (state.anim) touched();
      syncUI();
      layout();
    };
    img.onerror = function () { URL.revokeObjectURL(url); toast('Image illisible'); };
    img.src = url;
  });

  // ---------- L'animation : GIF ou vidéo (lecture partagée : assets/js/anim-source.js) ----------
  $('#anim-input').addEventListener('change', function (e) {
    var file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file || state.busy) return;
    busy('Lecture…', 0.02);
    AnimSource.load(file, { long: ANIM_LONG, maxFrames: MAX_FRAMES, maxSec: MAX_SEC, fps: VIDEO_FPS, onProgress: function (p, t) { progress(p, t); } })
      .then(function (a) {
        if (a.still) toast('Image fixe : choisissez plutôt un GIF ou une vidéo pour l’animer');
        setAnim(a);
      })
      .catch(function (err) {
        done();
        toast(err && err.message === 'format' ? 'Choisissez un GIF ou une vidéo' : err && err.message === 'video' ? 'Vidéo illisible par ce navigateur' : 'Fichier illisible');
      });
  });

  function setAnim(a) {
    done();
    state.anim = a;
    applyEffect();
    // emplacement par défaut : centré, la moitié de la largeur de la page
    var P = state.page, ar = a.w / a.h, w = 0.5, h = w * P.width / ar / P.height;
    if (h > 0.6) { h = 0.6; w = h * P.height * ar / P.width; }
    if (zone.bbox) fitBoxToZone();
    else if (!state.box) state.box = { x: (1 - w) / 2, y: (1 - h) / 2, w: w, h: h };
    touched();
    syncUI();
    layout();
  }

  // ---------- Effet : gris, sépia ou couleur ----------
  // Gris et sépia : contraste un peu relevé et léger vignetage, l'air d'une vieille photo.
  function effectData(src, w, h, effect) {
    var d = new Uint8ClampedArray(src);
    if (effect === 'couleur') return d;
    for (var y = 0, o = 0; y < h; y++) {
      var vy = (y + 0.5) / h * 2 - 1;
      for (var x = 0; x < w; x++, o += 4) {
        var vx = (x + 0.5) / w * 2 - 1, v = 1 - 0.2 * Math.min(1, (vx * vx + vy * vy) * 0.6);
        var L = (0.2126 * d[o] + 0.7152 * d[o + 1] + 0.0722 * d[o + 2] - 128) * 1.12 + 128;
        L *= v;
        if (effect === 'sepia') { d[o] = L * 1.07 + 16; d[o + 1] = L * 0.95 + 6; d[o + 2] = L * 0.78; }
        else { d[o] = d[o + 1] = d[o + 2] = L; }
      }
    }
    return d;
  }
  function applyEffect() {
    var a = state.anim;
    if (!a) return;
    a.shown = a.raw.map(function (r) {
      var c = document.createElement('canvas');
      c.width = a.w; c.height = a.h;
      c.getContext('2d').putImageData(new ImageData(effectData(r, a.w, a.h, state.effect), a.w, a.h), 0, 0);
      return c;
    });
  }
  Array.prototype.forEach.call(document.querySelectorAll('[data-effect]'), function (b) {
    b.addEventListener('click', function () {
      if (state.busy || state.effect === b.dataset.effect) return;
      state.effect = b.dataset.effect;
      Array.prototype.forEach.call(document.querySelectorAll('[data-effect]'), function (o) {
        o.classList.toggle('is-active', o === b);
        o.setAttribute('aria-pressed', o === b ? 'true' : 'false');
      });
      applyEffect();
      touched();
    });
  });

  // ---------- Dessin ----------
  function boxPx(W, H) {
    var b = state.box;
    return { x: b.x * W, y: b.y * H, w: b.w * W, h: b.h * H };
  }
  // l'animation remplit le cadre choisi (recadrée au centre si les proportions diffèrent)
  function drawCover(c, img, aw, ah, r) {
    var s = Math.max(r.w / aw, r.h / ah), sw = r.w / s, sh = r.h / s;
    c.drawImage(img, (aw - sw) / 2, (ah - sh) / 2, sw, sh, r.x, r.y, r.w, r.h);
  }

  var frameIdx = 0, last = 0, acc = 0;
  function tick(now) {
    requestAnimationFrame(tick);
    if (!state.page) return;
    var a = state.anim;
    if (a && a.shown && a.shown.length > 1) {
      acc += Math.min(200, now - (last || now));
      while (acc >= a.delay * 10) { acc -= a.delay * 10; frameIdx = (frameIdx + 1) % a.shown.length; }
    }
    last = now;
    render();
  }
  requestAnimationFrame(tick);

  function px() { return scene.width / Math.max(1, scene.getBoundingClientRect().width); }

  // l'animation, puis la page percée par-dessus : elle n'apparaît que dans la zone
  function drawAnim(c, i) {
    var a = state.anim;
    if (!a || !a.shown) return;
    var r = boxPx(state.page.width, state.page.height);
    c.save();
    c.beginPath(); c.rect(r.x, r.y, r.w, r.h); c.clip();
    drawCover(c, a.shown[i % a.shown.length], a.w, a.h, r);
    c.restore();
  }

  function render() {
    var a = state.anim;
    sctx.drawImage(state.page, 0, 0);
    drawAnim(sctx, frameIdx);
    if (zone.bbox) sctx.drawImage(zone.holed, 0, 0);
    if (state.busy) return;
    var k = px();
    if (state.tab === 'zone') { renderZone(k); return; }
    if (!a || !a.shown) return;
    var r = boxPx(scene.width, scene.height);
    sctx.save();
    sctx.lineWidth = 2 * k;
    sctx.setLineDash([7 * k, 5 * k]);
    sctx.strokeStyle = 'rgba(255,255,255,0.95)';
    sctx.strokeRect(r.x, r.y, r.w, r.h);
    sctx.lineDashOffset = 6 * k;
    sctx.strokeStyle = 'rgba(0,0,0,0.6)';
    sctx.strokeRect(r.x, r.y, r.w, r.h);
    sctx.setLineDash([]);
    // poignée de redimensionnement (coin bas droit)
    sctx.fillStyle = '#ffffff';
    sctx.strokeStyle = 'rgba(0,0,0,0.5)';
    sctx.beginPath(); sctx.arc(r.x + r.w, r.y + r.h, 9 * k, 0, Math.PI * 2); sctx.fill(); sctx.stroke();
    sctx.restore();
  }

  // ---------- Vue ----------
  function layout() {
    var top = $('#topbar').offsetHeight, bottom = bottomBars.hidden ? 0 : bottomBars.offsetHeight;
    document.documentElement.style.setProperty('--top-h', top + 'px');
    document.documentElement.style.setProperty('--bottom-h', bottom + 'px');
    if (!state.page) return;
    var W = stage.clientWidth - 16, H = stage.clientHeight - top - bottom - 16;
    var k = Math.min(W / scene.width, H / scene.height);
    scene.style.width = scene.width * k + 'px';
    scene.style.height = scene.height * k + 'px';
    scene.style.left = (stage.clientWidth - scene.width * k) / 2 + 'px';
    scene.style.top = top + 8 + (H - scene.height * k) / 2 + 'px';
  }
  window.addEventListener('resize', layout);
  window.addEventListener('orientationchange', function () { setTimeout(layout, 250); });

  // ---------- Gestes : placer et dimensionner l'animation ----------
  function toPage(cx, cy) {
    var r = scene.getBoundingClientRect();
    return [(cx - r.left) / r.width, (cy - r.top) / r.height];
  }
  var pointers = new Map(), gesture = null, lastTap = 0;
  function pair() {
    var p = Array.from(pointers.values());
    return Math.max(10, Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y));
  }
  ['gesturestart', 'gesturechange', 'gestureend'].forEach(function (t) {
    document.addEventListener(t, function (e) { e.preventDefault(); }, { passive: false });
  });

  stage.addEventListener('pointerdown', function (e) {
    if (!state.page || state.busy) return;
    if (state.tab === 'zone') { zoneDown(e); return; }
    if (!state.box) return;
    try { stage.setPointerCapture(e.pointerId); } catch (err) { /* rien */ }
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    var b = state.box, q = toPage(e.clientX, e.clientY), r = scene.getBoundingClientRect();
    if (pointers.size === 1) {
      var hx = (b.x + b.w) * r.width + r.left, hy = (b.y + b.h) * r.height + r.top;
      if (Math.hypot(e.clientX - hx, e.clientY - hy) < HANDLE) gesture = { type: 'resize' };
      else if (q[0] >= b.x && q[0] <= b.x + b.w && q[1] >= b.y && q[1] <= b.y + b.h) {
        gesture = { type: 'move', q: q, x0: b.x, y0: b.y, sx: e.clientX, sy: e.clientY };
      } else gesture = null;
    } else if (pointers.size === 2) {
      gesture = { type: 'pinch', d0: pair(), b0: { x: b.x, y: b.y, w: b.w, h: b.h } };
    }
  });
  stage.addEventListener('pointermove', function (e) {
    if (zone.press) { zoneMove(e); return; }
    if (!pointers.has(e.pointerId) || !gesture) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    var b = state.box, g = gesture, q = toPage(e.clientX, e.clientY);
    if (g.type === 'move') {
      b.x = clamp(g.x0 + q[0] - g.q[0], -b.w + 0.05, 0.95);
      b.y = clamp(g.y0 + q[1] - g.q[1], -b.h + 0.05, 0.95);
      touched();
    } else if (g.type === 'resize') {
      b.w = clamp(q[0] - b.x, 0.05, 2);
      b.h = clamp(q[1] - b.y, 0.05, 2);
      touched();
    } else if (g.type === 'pinch' && pointers.size >= 2) {
      var k = pair() / g.d0, cx = g.b0.x + g.b0.w / 2, cy = g.b0.y + g.b0.h / 2;
      b.w = clamp(g.b0.w * k, 0.05, 2);
      b.h = b.w * g.b0.h / g.b0.w;
      b.x = cx - b.w / 2;
      b.y = cy - b.h / 2;
      touched();
    }
  });
  function endPointer(e) {
    if (zone.press) { zoneUp(e); return; }
    if (!pointers.delete(e.pointerId)) return;
    var g = gesture;
    gesture = pointers.size ? { type: 'settle' } : null;
    if (!g || g.type !== 'move' || e.type !== 'pointerup' || Math.hypot(e.clientX - g.sx, e.clientY - g.sy) > 8) return;
    // double-touche : retrouver les proportions de l'animation
    var now = Date.now();
    if (now - lastTap < 320) { fitAspect(); lastTap = 0; } else lastTap = now;
  }
  stage.addEventListener('pointerup', endPointer);
  stage.addEventListener('pointercancel', endPointer);
  stage.addEventListener('wheel', function (e) {
    if (!state.box || state.busy || state.tab !== 'anim') return;
    e.preventDefault();
    var b = state.box, k = Math.exp(-e.deltaY * 0.0015), cx = b.x + b.w / 2, cy = b.y + b.h / 2;
    b.w = clamp(b.w * k, 0.05, 2); b.h = clamp(b.h * k, 0.05, 2);
    b.x = cx - b.w / 2; b.y = cy - b.h / 2;
    touched();
  }, { passive: false });

  function fitAspect() {
    var a = state.anim, b = state.box, P = state.page;
    if (!a) return;
    var cy = b.y + b.h / 2;
    b.h = b.w * P.width * a.h / a.w / P.height;
    b.y = cy - b.h / 2;
    touched();
    toast('Proportions d’origine');
  }

  function clamp(v, a, b) { return Math.min(b, Math.max(a, v)); }

  // ---------- Zone : la fenêtre découpée dans la page ----------
  // Chaque sélection (baguette, rectangle, ovale) est gardée dans une liste :
  // on peut annuler la dernière, et la tolérance recalcule la dernière baguette.
  var zone = {
    tool: 'wand', ops: [], press: null, draft: null, pending: 0,
    data: null, mask: null, holed: null, tint: null, tmp: null, bbox: null
  };
  var tolInput = $('#tol');

  function canvasOf(w, h) { var c = document.createElement('canvas'); c.width = w; c.height = h; return c; }

  function resetZone() {
    var P = state.page;
    zone.ops = [];
    zone.draft = null;
    zone.data = P.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, P.width, P.height).data;
    zone.mask = canvasOf(P.width, P.height);
    zone.holed = canvasOf(P.width, P.height);
    zone.tint = canvasOf(P.width, P.height);
    zone.tmp = null;
    rebuildZone();
  }

  // Baguette magique : remplissage des pixels voisins de couleur proche
  function wandBits(op) {
    var W = state.page.width, H = state.page.height, d = zone.data;
    var s = (op.y * W + op.x) * 4, r0 = d[s], g0 = d[s + 1], b0 = d[s + 2];
    var t = op.tol * 1.6, bits = new Uint8Array(W * H), stack = new Int32Array(W * H), sp = 0;
    var x0 = op.x, x1 = op.x, y0 = op.y, y1 = op.y;
    function near(j) {
      var o = j * 4;
      return Math.abs(d[o] - r0) <= t && Math.abs(d[o + 1] - g0) <= t && Math.abs(d[o + 2] - b0) <= t;
    }
    function push(j) { if (!bits[j] && near(j)) { bits[j] = 1; stack[sp++] = j; } }
    bits[op.y * W + op.x] = 1;
    stack[sp++] = op.y * W + op.x;
    while (sp) {
      var i = stack[--sp], x = i % W, y = (i - x) / W;
      if (x < x0) x0 = x; else if (x > x1) x1 = x;
      if (y < y0) y0 = y; else if (y > y1) y1 = y;
      if (x > 0) push(i - 1);
      if (x < W - 1) push(i + 1);
      if (y > 0) push(i - W);
      if (y < H - 1) push(i + W);
    }
    // un pixel de plus tout autour : avale le liseré adouci des bords
    var out = bits.slice();
    for (var yy = y0; yy <= y1; yy++) {
      for (var xx = x0; xx <= x1; xx++) {
        var j = yy * W + xx;
        if (!bits[j]) continue;
        if (xx > 0) out[j - 1] = 1;
        if (xx < W - 1) out[j + 1] = 1;
        if (yy > 0) out[j - W] = 1;
        if (yy < H - 1) out[j + W] = 1;
      }
    }
    op.box = { x0: Math.max(0, x0 - 1), y0: Math.max(0, y0 - 1), x1: Math.min(W, x1 + 2), y1: Math.min(H, y1 + 2) };
    return out;
  }

  function shapeBox(op) {
    var W = state.page.width, H = state.page.height;
    return {
      x0: clamp(Math.floor(Math.min(op.x0, op.x1)), 0, W), y0: clamp(Math.floor(Math.min(op.y0, op.y1)), 0, H),
      x1: clamp(Math.ceil(Math.max(op.x0, op.x1)), 0, W), y1: clamp(Math.ceil(Math.max(op.y0, op.y1)), 0, H)
    };
  }
  function shapePath(c, op) {
    var x = Math.min(op.x0, op.x1), y = Math.min(op.y0, op.y1), w = Math.abs(op.x1 - op.x0), h = Math.abs(op.y1 - op.y0);
    c.beginPath();
    if (op.type === 'oval') c.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
    else c.rect(x, y, w, h);
  }

  function rebuildZone() {
    var P = state.page, W = P.width, H = P.height, m = zone.mask.getContext('2d');
    m.clearRect(0, 0, W, H);
    m.fillStyle = '#000';
    var bb = null;
    zone.ops.forEach(function (op) {
      if (op.type === 'wand') {
        if (!op.bits) op.bits = wandBits(op);
        var b = op.box, bw = b.x1 - b.x0, bh = b.y1 - b.y0;
        if (!zone.tmp || zone.tmp.width < bw || zone.tmp.height < bh) zone.tmp = canvasOf(Math.max(bw, zone.tmp ? zone.tmp.width : 0), Math.max(bh, zone.tmp ? zone.tmp.height : 0));
        var id = new ImageData(bw, bh), a = id.data;
        for (var y = 0; y < bh; y++) {
          for (var x = 0, j = (b.y0 + y) * W + b.x0, o = y * bw * 4 + 3; x < bw; x++, j++, o += 4) if (op.bits[j]) a[o] = 255;
        }
        var tx = zone.tmp.getContext('2d');
        tx.clearRect(0, 0, bw, bh);
        tx.putImageData(id, 0, 0);
        m.drawImage(zone.tmp, 0, 0, bw, bh, b.x0, b.y0, bw, bh);
      } else {
        op.box = shapeBox(op);
        shapePath(m, op);
        m.fill();
      }
      var q = op.box;
      if (q.x1 > q.x0 && q.y1 > q.y0) {
        bb = bb ? { x0: Math.min(bb.x0, q.x0), y0: Math.min(bb.y0, q.y0), x1: Math.max(bb.x1, q.x1), y1: Math.max(bb.y1, q.y1) } : { x0: q.x0, y0: q.y0, x1: q.x1, y1: q.y1 };
      }
    });
    zone.bbox = bb;
    // la page percée là où la zone est sélectionnée
    var h = zone.holed.getContext('2d');
    h.clearRect(0, 0, W, H);
    h.drawImage(P, 0, 0);
    h.globalCompositeOperation = 'destination-out';
    h.drawImage(zone.mask, 0, 0);
    h.globalCompositeOperation = 'source-over';
    // teinte pour voir la sélection dans l'onglet Zone
    var t = zone.tint.getContext('2d');
    t.clearRect(0, 0, W, H);
    t.drawImage(zone.mask, 0, 0);
    t.globalCompositeOperation = 'source-in';
    t.fillStyle = '#ff4f8b';
    t.fillRect(0, 0, W, H);
    t.globalCompositeOperation = 'source-over';
    syncZoneUI();
  }

  function addOp(op) {
    var first = !zone.bbox;
    zone.ops.push(op);
    rebuildZone();
    if (!zone.bbox) { zone.ops.pop(); rebuildZone(); return; }
    if (first && state.anim) fitBoxToZone();
    touched();
  }

  // place l'animation pour couvrir toute la zone, sans la déformer
  function fitBoxToZone() {
    var a = state.anim, b = zone.bbox, P = state.page;
    if (!a || !b) return;
    var bw = (b.x1 - b.x0) * 1.04, bh = (b.y1 - b.y0) * 1.04, ar = a.w / a.h;
    var w = Math.max(bw, bh * ar), h = w / ar, cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2;
    state.box = { x: (cx - w / 2) / P.width, y: (cy - h / 2) / P.height, w: w / P.width, h: h / P.height };
  }

  function pagePx(e) {
    var q = toPage(e.clientX, e.clientY);
    return { x: q[0] * state.page.width, y: q[1] * state.page.height };
  }
  function zoneDown(e) {
    if (zone.press) return;
    try { stage.setPointerCapture(e.pointerId); } catch (err) { /* rien */ }
    var p = pagePx(e);
    zone.press = { id: e.pointerId, sx: e.clientX, sy: e.clientY, x: p.x, y: p.y };
    if (zone.tool !== 'wand') zone.draft = { type: zone.tool, x0: p.x, y0: p.y, x1: p.x, y1: p.y };
  }
  function zoneMove(e) {
    if (e.pointerId !== zone.press.id || !zone.draft) return;
    var p = pagePx(e);
    zone.draft.x1 = p.x;
    zone.draft.y1 = p.y;
  }
  function zoneUp(e) {
    var pr = zone.press;
    if (e.pointerId !== pr.id) return;
    zone.press = null;
    var d = zone.draft;
    zone.draft = null;
    if (e.type !== 'pointerup') return;
    var moved = Math.hypot(e.clientX - pr.sx, e.clientY - pr.sy);
    if (zone.tool === 'wand') {
      var W = state.page.width, H = state.page.height;
      if (moved > 12 || pr.x < 0 || pr.y < 0 || pr.x >= W || pr.y >= H) return;
      addOp({ type: 'wand', x: Math.floor(pr.x), y: Math.floor(pr.y), tol: +tolInput.value });
    } else if (moved > 10) {
      var p = pagePx(e);
      d.x1 = p.x;
      d.y1 = p.y;
      addOp(d);
    }
  }

  function renderZone(k) {
    sctx.save();
    sctx.globalAlpha = 0.38;
    sctx.drawImage(zone.tint, 0, 0);
    sctx.restore();
    if (!zone.draft) return;
    sctx.save();
    shapePath(sctx, zone.draft);
    sctx.fillStyle = 'rgba(255,79,139,0.25)';
    sctx.fill();
    sctx.lineWidth = 2 * k;
    sctx.setLineDash([7 * k, 5 * k]);
    sctx.strokeStyle = '#ffffff';
    sctx.stroke();
    sctx.restore();
  }

  Array.prototype.forEach.call(document.querySelectorAll('[data-zone]'), function (b) {
    b.addEventListener('click', function () {
      zone.tool = b.dataset.zone;
      Array.prototype.forEach.call(document.querySelectorAll('[data-zone]'), function (o) {
        o.classList.toggle('is-active', o === b);
        o.setAttribute('aria-pressed', o === b ? 'true' : 'false');
      });
      syncZoneUI();
    });
  });
  // le curseur affine la dernière baguette
  tolInput.addEventListener('input', function () {
    $('#tol-out').textContent = tolInput.value;
    var last = zone.ops[zone.ops.length - 1];
    if (!last || last.type !== 'wand') return;
    last.tol = +tolInput.value;
    last.bits = null;
    if (zone.pending) return;
    zone.pending = requestAnimationFrame(function () { zone.pending = 0; rebuildZone(); touched(); });
  });
  $('#btn-zone-undo').addEventListener('click', function () {
    if (!zone.ops.length) return;
    zone.ops.pop();
    rebuildZone();
    touched();
  });
  $('#btn-zone-clear').addEventListener('click', function () {
    if (!zone.ops.length) return;
    zone.ops = [];
    rebuildZone();
    touched();
    toast('Zone effacée : l’animation repasse devant');
  });

  function syncZoneUI() {
    var n = zone.ops.length, last = zone.ops[n - 1];
    $('#btn-zone-undo').disabled = !n;
    $('#btn-zone-clear').disabled = !n;
    $('#tol-row').hidden = zone.tool !== 'wand';
    if (last && last.type === 'wand' && +tolInput.value !== last.tol) {
      tolInput.value = last.tol;
      $('#tol-out').textContent = last.tol;
    }
    $('#zone-hint').textContent = zone.tool === 'wand'
      ? (last && last.type === 'wand' ? 'Le curseur affine la dernière zone touchée.' : 'Touchez une zone de couleur unie : l’animation apparaîtra à travers.')
      : 'Tracez ' + (zone.tool === 'oval' ? 'un ovale' : 'un rectangle') + ' du doigt sur la page.';
    $('#anim-hint').textContent = zone.bbox
      ? 'L’animation passe derrière la page, visible dans la zone · glissez pour la placer · coin pour la taille'
      : 'Glissez l’animation pour la placer · coin pour la taille · 2 doigts pour agrandir';
  }

  Array.prototype.forEach.call(document.querySelectorAll('[data-tab]'), function (b) {
    b.addEventListener('click', function () {
      if (state.busy) return;
      state.tab = b.dataset.tab;
      Array.prototype.forEach.call(document.querySelectorAll('[data-tab]'), function (o) {
        o.classList.toggle('is-active', o === b);
        o.setAttribute('aria-pressed', o === b ? 'true' : 'false');
      });
      $('#panel-anim').hidden = state.tab !== 'anim';
      $('#panel-zone').hidden = state.tab !== 'zone';
      zone.press = zone.draft = null;
      pointers.clear();
      gesture = null;
      layout();
    });
  });

  // ---------- Création du GIF ----------
  var worker = null;
  $('#btn-save').addEventListener('click', function () {
    var a = state.anim, P = state.page;
    if (!a || state.busy) return;
    var n = a.shown.length, W = P.width, H = P.height, r = boxPx(W, H);
    // zone visible de l'animation (elle peut déborder de la page)
    var x0 = Math.max(0, Math.floor(r.x)), y0 = Math.max(0, Math.floor(r.y));
    var x1 = Math.min(W, Math.ceil(r.x + r.w)), y1 = Math.min(H, Math.ceil(r.y + r.h));
    if (x1 - x0 < 2 || y1 - y0 < 2) { toast('L’animation est hors de la page'); return; }
    // derrière la page : seule la partie sous la zone bouge
    var zb = zone.bbox;
    if (zb) {
      x0 = Math.max(x0, zb.x0); y0 = Math.max(y0, zb.y0);
      x1 = Math.min(x1, zb.x1); y1 = Math.min(y1, zb.y1);
      if (x1 - x0 < 2 || y1 - y0 < 2) { toast('L’animation n’est pas sous la zone'); return; }
    }
    // trop de pixels pour la mémoire du téléphone : tout est réduit d'autant
    var k = Math.min(1, Math.sqrt(BOX_BUDGET / ((x1 - x0) * (y1 - y0) * n)));
    var oW = Math.max(2, Math.round(W * k)), oH = Math.max(2, Math.round(H * k));
    var bx = Math.floor(x0 * k), by = Math.floor(y0 * k);
    var bw = Math.min(oW, Math.ceil(x1 * k)) - bx, bh = Math.min(oH, Math.ceil(y1 * k)) - by;

    busy('Préparation…', 0);
    var bgC = document.createElement('canvas');
    bgC.width = oW; bgC.height = oH;
    var bgx = bgC.getContext('2d', { willReadFrequently: true });
    bgx.imageSmoothingQuality = 'high';
    bgx.drawImage(P, 0, 0, oW, oH);
    var bg = bgx.getImageData(0, 0, oW, oH).data.buffer;
    var fc = document.createElement('canvas');
    fc.width = bw; fc.height = bh;
    var fx = fc.getContext('2d', { willReadFrequently: true });
    fx.imageSmoothingQuality = 'high';
    var frames = [];
    (function step(i) {
      if (i >= n) { encode(bg, oW, oH, { x: bx, y: by, w: bw, h: bh }, frames, a.delay); return; }
      // la page sous l'animation (pour les GIF transparents), puis l'image i
      fx.setTransform(1, 0, 0, 1, 0, 0);
      fx.drawImage(bgC, bx, by, bw, bh, 0, 0, bw, bh);
      fx.setTransform(k, 0, 0, k, -bx, -by);
      drawAnim(fx, i);
      if (zb) fx.drawImage(zone.holed, 0, 0);
      frames.push(fx.getImageData(0, 0, bw, bh).data.buffer);
      progress((i + 1) / n * 0.3, 'Images ' + (i + 1) + ' / ' + n);
      if (i % 8 === 7) setTimeout(function () { step(i + 1); }, 0); else step(i + 1);
    })(0);
  });

  function encode(bg, W, H, box, frames, delay) {
    progress(0.3, 'Encodage du GIF…');
    worker = new Worker('../../assets/js/gif-compose-worker.js');
    worker.onmessage = function (e) {
      var m = e.data;
      if (m.type === 'progress') { progress(0.3 + m.p * 0.7, m.attempt ? 'Encodage (version plus légère)…' : 'Encodage du GIF…'); return; }
      worker.terminate(); worker = null;
      done();
      if (m.type !== 'done') { toast('Création du GIF impossible'); return; }
      showResult(new Blob([m.buffer], { type: 'image/gif' }), m.bytes);
    };
    worker.onerror = function () {
      if (worker) { worker.terminate(); worker = null; }
      done();
      toast('Création du GIF impossible');
    };
    worker.postMessage({ bg: bg, W: W, H: H, box: box, frames: frames, delay: delay, maxBytes: MAX_BYTES }, [bg].concat(frames));
  }

  // ---------- Résultat ----------
  var sheet = $('#save-sheet'), shareBtn = $('#btn-share'), downloadBtn = $('#btn-download');
  var exportFile = null, exportUrl = null;
  function showResult(blob, bytes) {
    if (exportUrl) URL.revokeObjectURL(exportUrl);
    var name = 'gazette-' + timestamp() + '.gif';
    exportUrl = URL.createObjectURL(blob);
    try { exportFile = new File([blob], name, { type: 'image/gif' }); } catch (e) { exportFile = null; }
    $('#save-preview').src = exportUrl;
    downloadBtn.href = exportUrl;
    downloadBtn.download = name;
    var canShare = !!(exportFile && navigator.canShare && navigator.canShare({ files: [exportFile] }));
    shareBtn.hidden = !canShare;
    var mb = (bytes / 1048576).toFixed(1).replace('.', ',') + ' Mo';
    $('#save-hint').textContent = 'GIF de ' + mb + '. ' + (canShare
      ? 'Touchez « Enregistrer dans Photos » puis « Enregistrer l’image ».'
      : 'Téléchargez le fichier, ou faites un appui long sur l’aperçu pour l’enregistrer.');
    sheet.hidden = false;
  }
  shareBtn.addEventListener('click', function () {
    if (!exportFile) return;
    navigator.share({ files: [exportFile] }).then(function () {
      state.exported = true;
      closeSheet();
      toast('GIF enregistré');
    }).catch(function (err) {
      if (err && err.name === 'AbortError') return;
      downloadBtn.click();
    });
  });
  downloadBtn.addEventListener('click', function () { state.exported = true; });
  function closeSheet() { sheet.hidden = true; }
  $('#btn-close-sheet').addEventListener('click', closeSheet);
  sheet.addEventListener('click', function (e) { if (e.target === sheet) closeSheet(); });

  // ---------- Interface ----------
  function syncUI() {
    var has = !!state.anim;
    $('#anim-step').hidden = has;
    $('#anim-controls').hidden = !has;
    $('#btn-save').disabled = !has || state.busy;
    layout();
  }
  function busy(text, p) {
    state.busy = true;
    statusEl.hidden = false;
    progress(p, text);
    $('#btn-save').disabled = true;
  }
  function done() {
    state.busy = false;
    statusEl.hidden = true;
    syncUI();
  }
  function progress(p, text) {
    if (text) $('#status-text').textContent = text;
    $('#progress-bar').style.width = Math.round(p * 100) + '%';
  }
  function touched() { state.exported = false; }
  window.addEventListener('beforeunload', function (e) {
    if (state.anim && !state.exported) { e.preventDefault(); e.returnValue = ''; }
  });

  function timestamp() {
    var d = new Date();
    function p(n) { return (n < 10 ? '0' : '') + n; }
    return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds());
  }
  var toastTimer = 0;
  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.classList.remove('is-visible'); }, 2200);
  }

  layout();
})();
