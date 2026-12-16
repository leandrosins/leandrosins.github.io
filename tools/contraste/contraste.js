/* Contraste-moi contre le mur : la photo passe en noir et blanc, sauf les zones choisies.
 * Chaque zone est une sélection « baguette magique » (même principe que dans Retouche-moi),
 * avec sa propre sensibilité. La propagation se calcule sur les couleurs d'origine.
 * 100 % local (aucune ressource externe). */
(function () {
  'use strict';

  var $ = function (s) { return document.querySelector(s); };

  var MAX_SIDE = 2048;        // grand côté de l'image traitée
  var MAX_ZOOM = 8;
  var HIST_MAX = 40;
  var JPEG_QUALITY = 0.95;
  var MAX_ZONES = 8;
  var DEFAULT_SENS = 30;      // curseur 0..100
  var LV = 1000;              // la distance de couleur 0..1 est discrétisée en 1000 niveaux
  // Curseur → niveau : 0..100 donne 0..0,5 de distance (au-delà, tout serait pris)
  function levelFor(sens) { return Math.round(sens * 5); }

  // ---------- État ----------
  // Une étape d'historique = { zones: [{ id, x, y, sens }] } (jamais modifiée après coup).
  // Les masques sont calculés à la demande et gardés en cache par zone.
  var state = {
    w: 0, h: 0,
    src: null,              // ImageData de la photo (couleurs d'origine)
    gray: null,             // ImageData en nuances de gris
    out: null,              // ImageData du résultat
    union: null,            // Uint8Array : 1 = garder la couleur
    hist: [], idx: -1,
    saved: null,
    active: -1,             // id de la zone réglée par le curseur
    preview: null,          // { id, sens } pendant le glissé du curseur
    nextId: 1,
    view: { z: 1, x: 0, y: 0 },
    fit: { x: 0, y: 0, w: 1, h: 1 }
  };
  var cache = {};           // id → { a: analyse | null, T, mask, bb: [x0, y0, x1, y1] }
  var loadJob = 0;

  var stage = $('#stage'), wrap = $('#canvas-wrap');
  var painting = $('#painting'), pctx = painting.getContext('2d');
  var original = $('#original'), overlay = $('#overlay'), octx2 = overlay.getContext('2d');
  var slider = $('#sens'), bottomBars = $('#bottom-bars');
  var fileInput = $('#file-input'), toastEl = $('#toast');

  function current() { return state.hist[state.idx]; }
  function zones() { var e = current(); return e ? e.zones : []; }
  function zoneById(id) { return zones().filter(function (z) { return z.id === id; })[0] || null; }

  // ---------- Chargement ----------
  fileInput.addEventListener('change', function () {
    var file = fileInput.files && fileInput.files[0];
    fileInput.value = '';
    if (!file) return;
    if (unsaved() && !window.confirm('Remplacer l’image en cours ? Elle n’a pas été exportée.')) return;
    loadFile(file);
  });

  function loadFile(file) {
    var id = ++loadJob, url = URL.createObjectURL(file), img = new Image();
    img.onload = function () {
      if (id !== loadJob) { URL.revokeObjectURL(url); return; }
      var k = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
      var w = Math.max(8, Math.round(img.naturalWidth * k)), h = Math.max(8, Math.round(img.naturalHeight * k));
      original.width = painting.width = overlay.width = w;
      original.height = painting.height = overlay.height = h;
      var octx = original.getContext('2d');
      octx.fillStyle = '#ffffff';
      octx.fillRect(0, 0, w, h);
      octx.imageSmoothingQuality = 'high';
      octx.drawImage(img, 0, 0, w, h);
      URL.revokeObjectURL(url);
      state.src = octx.getImageData(0, 0, w, h);
      state.w = w; state.h = h;
      state.gray = toGray(state.src);
      state.out = pctx.createImageData(w, h);
      state.union = new Uint8Array(w * h);
      cache = {};
      state.hist = [{ zones: [] }];
      state.idx = 0;
      state.saved = null;
      state.active = -1;
      state.preview = null;
      state.view = { z: 1, x: 0, y: 0 };
      $('#empty').hidden = true;
      wrap.hidden = false;
      bottomBars.hidden = false;
      $('#btn-new').hidden = false;
      layout();
      showState();
    };
    img.onerror = function () { URL.revokeObjectURL(url); toast('Photo illisible'); };
    img.src = url;
  }

  // Luminance perçue (Rec. 601)
  function toGray(img) {
    var s = img.data, g = new ImageData(img.width, img.height), o = g.data;
    for (var i = 0; i < s.length; i += 4) {
      var l = 0.299 * s[i] + 0.587 * s[i + 1] + 0.114 * s[i + 2] + 0.5 | 0;
      o[i] = o[i + 1] = o[i + 2] = l; o[i + 3] = 255;
    }
    return g;
  }

  // ---------- Baguette magique ----------
  // Depuis le pixel touché, on calcule pour CHAQUE pixel la tolérance minimale à partir
  // de laquelle il rejoint la zone (propagation « minimax » avec une file à seaux).
  // Le curseur devient alors un simple seuil. Le calcul est progressif : wandExtend(a, T)
  // ne traite que les niveaux nécessaires, et reprend où il s'était arrêté.
  function wandAnalyze(img, sx, sy) {
    var w = img.width, h = img.height, d = img.data, N = w * h;
    var s = sy * w + sx, si = s * 4;
    var a = {
      w: w, h: h, image: img,
      seed: [d[si], d[si + 1], d[si + 2]],
      level: new Uint16Array(N).fill(65535),
      next: new Int32Array(N),
      head: new Int32Array(LV + 1).fill(-1),
      x0: new Int32Array(LV + 1).fill(w), y0: new Int32Array(LV + 1).fill(h),
      x1: new Int32Array(LV + 1).fill(-1), y1: new Int32Array(LV + 1).fill(-1),
      done: -1
    };
    a.level[s] = 0; a.next[s] = -1; a.head[0] = s;
    return a;
  }

  function wandExtend(a, T) {
    if (T <= a.done) return;
    var w = a.w, h = a.h, d = a.image.data;
    var level = a.level, next = a.next, head = a.head;
    var bx0 = a.x0, by0 = a.y0, bx1 = a.x1, by1 = a.y1;
    var r0 = a.seed[0], g0 = a.seed[1], b0 = a.seed[2];
    var norm = LV / (Math.sqrt(3) * 255); // 0 = même couleur, 1 = noir ↔ blanc
    for (var L = a.done + 1; L <= T; L++) {
      if (L > 0) { bx0[L] = bx0[L - 1]; by0[L] = by0[L - 1]; bx1[L] = bx1[L - 1]; by1[L] = by1[L - 1]; }
      while (head[L] !== -1) {
        var p = head[L];
        head[L] = next[p];
        var x = p % w, y = (p - x) / w;
        if (x < bx0[L]) bx0[L] = x;
        if (x > bx1[L]) bx1[L] = x;
        if (y < by0[L]) by0[L] = y;
        if (y > by1[L]) by1[L] = y;
        for (var k = 0; k < 4; k++) {
          var n;
          if (k === 0) { if (x === 0) continue; n = p - 1; }
          else if (k === 1) { if (x === w - 1) continue; n = p + 1; }
          else if (k === 2) { if (y === 0) continue; n = p - w; }
          else { if (y === h - 1) continue; n = p + w; }
          if (level[n] !== 65535) continue;
          var ni = n * 4;
          var dr = d[ni] - r0, dg = d[ni + 1] - g0, db = d[ni + 2] - b0;
          var nl = Math.ceil(Math.sqrt(dr * dr + dg * dg + db * db) * norm);
          if (nl < L) nl = L;
          if (nl > LV) nl = LV;
          level[n] = nl;
          next[n] = head[nl];
          head[nl] = n;
        }
      }
    }
    a.done = T;
  }

  // Masque d'une zone pour une sensibilité donnée (mis en cache).
  // Une seule analyse complète est gardée en mémoire (celle de la zone qu'on règle) ;
  // les autres zones ne gardent que leur masque, et sont ré-analysées si besoin.
  function maskFor(zone, sens) {
    var c = cache[zone.id] || (cache[zone.id] = { a: null, T: -1, mask: null, bb: null });
    var T = levelFor(sens);
    if (c.T === T && c.mask) return c;
    if (!c.a) {
      Object.keys(cache).forEach(function (k) { if (+k !== zone.id) cache[k].a = null; });
      c.a = wandAnalyze(state.src, zone.x, zone.y);
    }
    var a = c.a, w = state.w;
    wandExtend(a, T);
    if (!c.mask) c.mask = new Uint8Array(w * state.h);
    else if (c.bb) clearBox(c.mask, c.bb, w);
    var bb = [a.x0[T], a.y0[T], a.x1[T], a.y1[T]], level = a.level, mask = c.mask;
    for (var y = bb[1]; y <= bb[3]; y++) {
      for (var i = y * w + bb[0], e = y * w + bb[2]; i <= e; i++) mask[i] = level[i] <= T ? 1 : 0;
    }
    c.T = T; c.bb = bb;
    return c;
  }
  function clearBox(m, bb, w) {
    for (var y = bb[1]; y <= bb[3]; y++) m.fill(0, y * w + bb[0], y * w + bb[2] + 1);
  }
  function sensOf(z) { return state.preview && state.preview.id === z.id ? state.preview.sens : z.sens; }

  // ---------- Rendu ----------
  // Noir et blanc partout, couleur d'origine dans les zones ; le bord est adouci sur
  // 1 px (moyenne 3 × 3 du masque) pour éviter l'effet d'escalier.
  function render() {
    var w = state.w, h = state.h, u = state.union, list = zones();
    var o = state.out.data, s = state.src.data, g = state.gray.data;
    o.set(g);
    u.fill(0);
    var ub = null;
    list.forEach(function (z) {
      var c = maskFor(z, sensOf(z)), m = c.mask, bb = c.bb;
      if (bb[2] < bb[0]) return;
      for (var y = bb[1]; y <= bb[3]; y++) {
        for (var i = y * w + bb[0], e = y * w + bb[2]; i <= e; i++) if (m[i]) u[i] = 1;
      }
      ub = ub ? [Math.min(ub[0], bb[0]), Math.min(ub[1], bb[1]), Math.max(ub[2], bb[2]), Math.max(ub[3], bb[3])] : bb.slice();
    });
    if (ub) {
      var x0 = Math.max(0, ub[0] - 1), y0 = Math.max(0, ub[1] - 1), x1 = Math.min(w - 1, ub[2] + 1), y1 = Math.min(h - 1, ub[3] + 1);
      for (var y = y0; y <= y1; y++) {
        var ya = y > 0 ? -w : 0, yb = y < h - 1 ? w : 0;
        for (var x = x0; x <= x1; x++) {
          var p = y * w + x, xa = x > 0 ? -1 : 0, xb = x < w - 1 ? 1 : 0;
          var n = u[p + ya + xa] + u[p + ya] + u[p + ya + xb] + u[p + xa] + u[p] + u[p + xb] + u[p + yb + xa] + u[p + yb] + u[p + yb + xb];
          if (!n) continue;
          var i4 = p * 4;
          if (n === 9) { o[i4] = s[i4]; o[i4 + 1] = s[i4 + 1]; o[i4 + 2] = s[i4 + 2]; continue; }
          var t = n / 9, l = g[i4];
          o[i4] = l + (s[i4] - l) * t;
          o[i4 + 1] = l + (s[i4 + 1] - l) * t;
          o[i4 + 2] = l + (s[i4 + 2] - l) * t;
        }
      }
    }
    pctx.putImageData(state.out, 0, 0);
    drawOverlay();
  }

  // Contour de la zone réglée (pas exporté) : un trait sombre puis un trait clair,
  // d'épaisseur constante à l'écran.
  function drawOverlay() {
    var w = state.w, h = state.h;
    octx2.clearRect(0, 0, w, h);
    var z = zoneById(state.active), c = z && cache[z.id];
    if (!c || !c.mask || !c.bb || c.bb[2] < c.bb[0]) return;
    var m = c.mask, bb = c.bb, k = w / Math.max(1, state.fit.w * state.view.z);
    var outer = Math.max(1, 3.2 * k), inner = Math.max(1, 1.4 * k), pts = [];
    for (var y = bb[1]; y <= bb[3]; y++) {
      for (var x = bb[0]; x <= bb[2]; x++) {
        var p = y * w + x;
        if (!m[p]) continue;
        if (x === 0 || x === w - 1 || y === 0 || y === h - 1 || !m[p - 1] || !m[p + 1] || !m[p - w] || !m[p + w]) pts.push(x, y);
      }
    }
    octx2.fillStyle = 'rgba(0,0,0,0.75)';
    for (var i = 0; i < pts.length; i += 2) octx2.fillRect(pts[i] + 0.5 - outer / 2, pts[i + 1] + 0.5 - outer / 2, outer, outer);
    octx2.fillStyle = '#ffffff';
    for (i = 0; i < pts.length; i += 2) octx2.fillRect(pts[i] + 0.5 - inner / 2, pts[i + 1] + 0.5 - inner / 2, inner, inner);
  }

  // Pendant le glissé du curseur, un seul rendu par image affichée
  var frameQueued = false;
  function queueRender() {
    if (frameQueued) return;
    frameQueued = true;
    requestAnimationFrame(function () { frameQueued = false; render(); });
  }

  function showState() {
    if (!zoneById(state.active)) {
      var list = zones();
      state.active = list.length ? list[list.length - 1].id : -1;
    }
    state.preview = null;
    render();
    updateUI();
  }

  function commit(list) {
    state.hist = state.hist.slice(0, state.idx + 1);
    state.hist.push({ zones: list });
    if (state.hist.length > HIST_MAX) state.hist.shift();
    state.idx = state.hist.length - 1;
    prune();
    showState();
  }
  // Oublie les masques des zones qui n'existent plus dans aucune étape
  function prune() {
    var keep = {};
    state.hist.forEach(function (e) { e.zones.forEach(function (z) { keep[z.id] = 1; }); });
    Object.keys(cache).forEach(function (k) { if (!keep[k]) delete cache[k]; });
  }

  function undo() { if (state.idx > 0) { state.idx--; showState(); } }
  function redo() { if (state.idx < state.hist.length - 1) { state.idx++; showState(); } }
  $('#btn-undo').addEventListener('click', undo);
  $('#btn-redo').addEventListener('click', redo);
  document.addEventListener('keydown', function (e) {
    var mod = e.metaKey || e.ctrlKey, key = e.key.toLowerCase();
    if (mod && key === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); }
    else if (mod && key === 'y') { e.preventDefault(); redo(); }
  });

  // ---------- Zones ----------
  // Toucher la photo : dans une zone existante, on la sélectionne ; sinon on en crée une.
  function tapAt(cx, cy) {
    var r = painting.getBoundingClientRect();
    var x = Math.floor((cx - r.left) / r.width * state.w), y = Math.floor((cy - r.top) / r.height * state.h);
    if (x < 0 || y < 0 || x >= state.w || y >= state.h) return;
    var p = y * state.w + x, list = zones();
    for (var i = list.length - 1; i >= 0; i--) {
      var c = cache[list[i].id];
      if (c && c.mask && c.mask[p]) {
        if (state.active !== list[i].id) { state.active = list[i].id; drawOverlay(); updateUI(); }
        return;
      }
    }
    if (list.length >= MAX_ZONES) { toast(MAX_ZONES + ' zones au maximum'); return; }
    var z = { id: state.nextId++, x: x, y: y, sens: state.active > 0 && zoneById(state.active) ? zoneById(state.active).sens : DEFAULT_SENS };
    state.active = z.id;
    commit(list.concat([z]));
  }

  function setSens(sens) {
    var list = zones().map(function (z) { return z.id === state.active ? { id: z.id, x: z.x, y: z.y, sens: sens } : z; });
    commit(list);
  }

  slider.addEventListener('input', function () {
    if (!zoneById(state.active)) return;
    state.preview = { id: state.active, sens: +slider.value };
    queueRender();
  });
  slider.addEventListener('change', function () {
    var z = zoneById(state.active);
    if (!z) return;
    if (z.sens !== +slider.value) setSens(+slider.value);
    else { state.preview = null; queueRender(); }
  });

  $('#btn-zone-del').addEventListener('click', function () {
    if (!zoneById(state.active)) return;
    var id = state.active;
    state.active = -1;
    commit(zones().filter(function (z) { return z.id !== id; }));
  });

  // Couleur d'une zone (pour sa pastille) : la couleur d'origine du point touché
  function seedColor(z) {
    var i = (z.y * state.w + z.x) * 4, d = state.src.data;
    return 'rgb(' + d[i] + ',' + d[i + 1] + ',' + d[i + 2] + ')';
  }

  // Original : visible tant qu'on appuie
  var originalBtn = $('#btn-original');
  originalBtn.addEventListener('pointerdown', function (e) {
    try { originalBtn.setPointerCapture(e.pointerId); } catch (err) { /* rien */ }
    wrap.classList.add('show-original');
  });
  ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(function (t) {
    originalBtn.addEventListener(t, function () { wrap.classList.remove('show-original'); });
  });
  originalBtn.addEventListener('contextmenu', function (e) { e.preventDefault(); });

  // ---------- Vue ----------
  function layout() {
    var top = $('#topbar').offsetHeight, bottom = bottomBars.hidden ? 0 : bottomBars.offsetHeight;
    document.documentElement.style.setProperty('--top-h', top + 'px');
    document.documentElement.style.setProperty('--bottom-h', bottom + 'px');
    if (!state.src) return;
    var W = stage.clientWidth, H = stage.clientHeight, ah = Math.max(1, H - top - bottom);
    var k = Math.min(W / state.w, ah / state.h), w = state.w * k, h = state.h * k;
    var old = state.fit.w;
    state.fit = { x: (W - w) / 2, y: top + (ah - h) / 2, w: w, h: h };
    state.view.x *= w / old; state.view.y *= w / old;
    wrap.style.left = state.fit.x + 'px';
    wrap.style.top = state.fit.y + 'px';
    wrap.style.width = w + 'px';
    wrap.style.height = h + 'px';
    applyView();
    drawOverlay();
  }
  window.addEventListener('resize', layout);
  window.addEventListener('orientationchange', function () { setTimeout(layout, 250); });

  function applyView() {
    var v = state.view, f = state.fit;
    if (v.z <= 1.02) { v.z = 1; v.x = 0; v.y = 0; }
    else {
      v.x = Math.min(f.w * 0.3, Math.max(f.w * 0.7 - f.w * v.z, v.x));
      v.y = Math.min(f.h * 0.3, Math.max(f.h * 0.7 - f.h * v.z, v.y));
    }
    wrap.style.transform = 'translate(' + v.x + 'px,' + v.y + 'px) scale(' + v.z + ')';
    $('#btn-zoom-reset').hidden = v.z === 1;
  }

  function zoomTo(z, start, fromX, fromY, toX, toY) {
    var next = Math.min(MAX_ZOOM, Math.max(1, z)), k = next / start.z, f = state.fit;
    state.view = {
      z: next,
      x: toX - f.x - (fromX - f.x - start.x) * k,
      y: toY - f.y - (fromY - f.y - start.y) * k
    };
    applyView();
  }
  // le contour garde la même épaisseur à l'écran : on le redessine après un zoom
  var overlayTimer = 0;
  function overlaySoon() { clearTimeout(overlayTimer); overlayTimer = setTimeout(drawOverlay, 120); }

  var resetBtn = $('#btn-zoom-reset');
  resetBtn.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
  resetBtn.addEventListener('click', function () { state.view = { z: 1, x: 0, y: 0 }; applyView(); overlaySoon(); });

  // ---------- Gestes ----------
  // 1 doigt : toucher = choisir une zone, glisser = déplacer la vue ; 2 doigts : zoom.
  var pointers = new Map(), gesture = null;
  ['gesturestart', 'gesturechange', 'gestureend'].forEach(function (t) {
    document.addEventListener(t, function (e) { e.preventDefault(); }, { passive: false });
  });

  function pair() {
    var p = Array.from(pointers.values());
    return { d: Math.max(10, Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y)), x: (p[0].x + p[1].x) / 2, y: (p[0].y + p[1].y) / 2 };
  }
  function copyView() { return { z: state.view.z, x: state.view.x, y: state.view.y }; }

  stage.addEventListener('pointerdown', function (e) {
    if (!state.src) return;
    try { stage.setPointerCapture(e.pointerId); } catch (err) { /* rien */ }
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1) gesture = { type: 'pan', x: e.clientX, y: e.clientY, t: Date.now(), moved: false, view: copyView() };
    else if (pointers.size === 2) gesture = { type: 'pinch', start: pair(), view: copyView() };
  });
  stage.addEventListener('pointermove', function (e) {
    if (!pointers.has(e.pointerId) || !gesture) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    var g = gesture;
    if (g.type === 'pinch' && pointers.size >= 2) {
      var p = pair();
      zoomTo(g.view.z * p.d / g.start.d, g.view, g.start.x, g.start.y, p.x, p.y);
    } else if (g.type === 'pan') {
      if (Math.hypot(e.clientX - g.x, e.clientY - g.y) > 8) g.moved = true;
      if (!g.moved) return;
      state.view = { z: g.view.z, x: g.view.x + e.clientX - g.x, y: g.view.y + e.clientY - g.y };
      applyView();
    }
  });
  function endPointer(e) {
    if (!pointers.delete(e.pointerId)) return;
    var g = gesture;
    if (e.type === 'pointerup' && g && g.type === 'pan' && !g.moved && Date.now() - g.t < 600) tapAt(e.clientX, e.clientY);
    if (g && g.type === 'pinch') overlaySoon();
    gesture = pointers.size ? { type: 'settle' } : null;
  }
  stage.addEventListener('pointerup', endPointer);
  stage.addEventListener('pointercancel', endPointer);
  stage.addEventListener('wheel', function (e) {
    if (!state.src) return;
    e.preventDefault();
    zoomTo(state.view.z * Math.exp(-e.deltaY * 0.0015), copyView(), e.clientX, e.clientY, e.clientX, e.clientY);
    overlaySoon();
  }, { passive: false });

  // ---------- Export ----------
  var sheet = $('#save-sheet'), shareBtn = $('#btn-share'), downloadBtn = $('#btn-download');
  var exportFile = null, exportUrl = null, exported = null;

  $('#btn-save').addEventListener('click', function () {
    var entry = current();
    if (!entry) return;
    state.preview = null;
    render(); // au cas où un aperçu du curseur serait encore affiché
    painting.toBlob(function (blob) {
      if (!blob) { toast('Export impossible'); return; }
      if (exportUrl) URL.revokeObjectURL(exportUrl);
      exported = entry;
      var name = 'contraste-' + timestamp() + '.jpg';
      exportUrl = URL.createObjectURL(blob);
      try { exportFile = new File([blob], name, { type: 'image/jpeg' }); } catch (e) { exportFile = null; }
      $('#save-preview').src = exportUrl;
      downloadBtn.href = exportUrl;
      downloadBtn.download = name;
      var canShare = !!(exportFile && navigator.canShare && navigator.canShare({ files: [exportFile] }));
      shareBtn.hidden = !canShare;
      $('#save-hint').textContent = canShare
        ? 'Touchez « Enregistrer dans Photos » puis « Enregistrer l’image ». Vous pouvez aussi faire un appui long sur l’aperçu.'
        : 'Téléchargez le fichier, ou faites un appui long sur l’aperçu pour l’enregistrer.';
      sheet.hidden = false;
    }, 'image/jpeg', JPEG_QUALITY);
  });
  shareBtn.addEventListener('click', function () {
    if (!exportFile) return;
    navigator.share({ files: [exportFile] }).then(function () {
      state.saved = exported;
      closeSheet();
      toast('Image enregistrée');
    }).catch(function (err) {
      if (err && err.name === 'AbortError') return;
      downloadBtn.click();
    });
  });
  downloadBtn.addEventListener('click', function () { state.saved = exported; });
  function closeSheet() { sheet.hidden = true; }
  $('#btn-close-sheet').addEventListener('click', closeSheet);
  sheet.addEventListener('click', function (e) { if (e.target === sheet) closeSheet(); });

  function timestamp() {
    var d = new Date();
    function p(n) { return (n < 10 ? '0' : '') + n; }
    return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds());
  }
  function unsaved() { return !!state.src && state.saved !== current(); }
  window.addEventListener('beforeunload', function (e) {
    if (unsaved()) { e.preventDefault(); e.returnValue = ''; }
  });

  // ---------- Interface ----------
  function updateUI() {
    var list = zones(), z = zoneById(state.active), box = $('#zone-list');
    $('#btn-undo').disabled = state.idx <= 0;
    $('#btn-redo').disabled = state.idx >= state.hist.length - 1;
    $('#btn-save').disabled = !current();
    $('#zones-hint').hidden = list.length > 0;
    $('#btn-zone-del').hidden = !z;
    box.innerHTML = '';
    list.forEach(function (zone, i) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'zone-chip';
      b.setAttribute('aria-pressed', zone.id === state.active ? 'true' : 'false');
      b.innerHTML = '<i></i>';
      b.querySelector('i').style.background = seedColor(zone);
      b.appendChild(document.createTextNode('Zone ' + (i + 1)));
      b.addEventListener('click', function () { state.active = zone.id; drawOverlay(); updateUI(); });
      box.appendChild(b);
    });
    slider.disabled = !z;
    $('#sens-slider').classList.toggle('is-disabled', !z);
    if (z) slider.value = z.sens;
    layout();
  }

  var toastTimer = 0;
  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.classList.remove('is-visible'); }, 1800);
  }

  updateUI();
  layout();
})();
