/* Lance-moi les dés : on choisit le dé et le nombre de dés, puis on lance.
 * Tout est dessiné sur un canvas à partir d'un « tirage » (positions, rotations, valeurs) :
 * l'animation est une fonction du temps, ce qui permet de la rejouer image par image
 * pour fabriquer le GIF (encodeur de GIF-moi encore). 100 % local. */
(function () {
  'use strict';

  var $ = function (s) { return document.querySelector(s); };

  var FACES = [6, 10, 12, 20, 50, 100];
  var MAX_DICE = 12;
  var S = 1000;                 // la scène fait 1000 × 1000 unités
  var GIF_SIZE = 600, GIF_FPS = 25, GIF_HOLD = 2.4, MAX_BYTES = 4.5 * 1024 * 1024;
  var KEY = 'des-config';

  // fond, ombre, encre, et couleur des arêtes de chaque dé
  var COLORS = {
    6: { hi: '#fffdf7', lo: '#ddd3bf', ink: '#2b2620', edge: 'rgba(80,64,40,0.45)' },
    10: { hi: '#6f97ea', lo: '#26428f', ink: '#ffffff', edge: 'rgba(255,255,255,0.35)' },
    12: { hi: '#a982e6', lo: '#4a2a8a', ink: '#ffffff', edge: 'rgba(255,255,255,0.35)' },
    20: { hi: '#f0646a', lo: '#8a1820', ink: '#ffffff', edge: 'rgba(255,255,255,0.35)' },
    50: { hi: '#4fd2bd', lo: '#11665a', ink: '#ffffff', edge: 'rgba(255,255,255,0.35)' },
    100: { hi: '#f7d699', lo: '#a8742a', ink: '#2b2010', edge: 'rgba(60,40,10,0.35)' }
  };

  var state = { faces: 6, count: 2, roll: null, t0: 0, playing: false, busy: false };
  try {
    var saved = JSON.parse(localStorage.getItem(KEY));
    if (saved && FACES.indexOf(saved.faces) >= 0) state.faces = saved.faces;
    if (saved && saved.count >= 1 && saved.count <= MAX_DICE) state.count = saved.count;
  } catch (e) { /* stockage indisponible : réglages par défaut */ }
  function saveConfig() {
    try { localStorage.setItem(KEY, JSON.stringify({ faces: state.faces, count: state.count })); } catch (e) { /* rien */ }
  }

  var table = $('#table'), tctx = table.getContext('2d'), toastEl = $('#toast');

  // ---------- Hasard ----------
  // Les résultats viennent du générateur cryptographique (vraiment uniforme).
  function randInt(n) {
    var lim = Math.floor(4294967296 / n) * n, buf = new Uint32Array(1);
    do { crypto.getRandomValues(buf); } while (buf[0] >= lim);
    return buf[0] % n;
  }
  function rnd(a, b) { return a + Math.random() * (b - a); }

  // ---------- Tirage ----------
  // Chaque dé part du bas de la table, roule en rebondissant et s'arrête sur sa case.
  function layoutDice(n) {
    var cols = n <= 3 ? n : Math.ceil(Math.sqrt(n)), rows = Math.ceil(n / cols);
    var top = 110, bottom = n > 1 ? 830 : 900, left = 70, right = 930;
    var cell = Math.min((right - left) / cols, (bottom - top) / rows);
    var size = Math.min(300, cell * 0.64), out = [];
    for (var i = 0; i < n; i++) {
      var r = Math.floor(i / cols), inRow = r === rows - 1 ? n - r * cols : cols, c = i - r * cols;
      out.push({
        x: S / 2 + (c - (inRow - 1) / 2) * cell,
        y: (top + bottom) / 2 + (r - (rows - 1) / 2) * cell,
        cell: cell, size: size
      });
    }
    return out;
  }

  function makeRoll(faces, n, blank) {
    var spots = layoutDice(n), dice = [], end = 0;
    spots.forEach(function (p, i) {
      var j = p.cell * 0.07, seq = [];
      for (var k = 0; k < 24; k++) seq.push(1 + randInt(faces));
      var d = {
        value: blank ? 0 : 1 + randInt(faces), seq: seq,
        x: p.x + rnd(-j, j), y: p.y + rnd(-j, j), size: p.size,
        sx: rnd(150, 850), sy: S + p.size + rnd(40, 220),
        rot: rnd(-0.16, 0.16), spin: (Math.random() < 0.5 ? -1 : 1) * rnd(5, 9),
        delay: i * 0.07, dur: rnd(1.05, 1.4), hops: rnd(2.2, 3.2)
      };
      end = Math.max(end, d.delay + d.dur);
      dice.push(d);
    });
    return { faces: faces, dice: dice, end: blank ? 0 : end, blank: !!blank };
  }

  // ---------- Dessin de la scène ----------
  function drawScene(c, px, roll, t) {
    c.save();
    c.scale(px / S, px / S);
    // le tapis
    var g = c.createRadialGradient(S / 2, S * 0.42, 60, S / 2, S / 2, S * 0.78);
    g.addColorStop(0, '#2a6d4c');
    g.addColorStop(1, '#0c2b1d');
    c.fillStyle = g;
    c.fillRect(0, 0, S, S);
    c.strokeStyle = 'rgba(255,255,255,0.08)';
    c.lineWidth = 3;
    c.strokeRect(22, 22, S - 44, S - 44);

    var settled = true;
    roll.dice.forEach(function (d) {
      var u = Math.max(0, Math.min(1, (t - d.delay) / d.dur));
      if (roll.blank) u = 1;
      if (u < 1) settled = false;
      var e = 1 - Math.pow(1 - u, 3);
      var x = d.sx + (d.x - d.sx) * e, y = d.sy + (d.y - d.sy) * e;
      var lift = Math.abs(Math.sin(Math.PI * d.hops * u)) * Math.pow(1 - u, 1.6);   // rebonds qui s'amortissent
      var ang = d.rot + d.spin * Math.pow(1 - u, 2);
      var value = roll.blank ? 0 : u >= 1 ? d.value : d.seq[Math.floor(e * 22) % d.seq.length];
      // ombre portée
      c.save();
      c.translate(x + 10 + lift * 40, y + 16 + lift * 60);
      c.scale(1, 0.92);
      var sh = c.createRadialGradient(0, 0, d.size * 0.1, 0, 0, d.size * (0.62 + lift * 0.3));
      sh.addColorStop(0, 'rgba(0,0,0,' + (0.45 - lift * 0.25) + ')');
      sh.addColorStop(1, 'rgba(0,0,0,0)');
      c.fillStyle = sh;
      c.beginPath(); c.arc(0, 0, d.size * (0.62 + lift * 0.3), 0, Math.PI * 2); c.fill();
      c.restore();
      // le dé, un peu plus gros quand il saute
      c.save();
      c.translate(x, y - lift * 70);
      c.rotate(ang);
      drawDie(c, roll.faces, value, d.size * (1 + lift * 0.18));
      c.restore();
    });

    // le total, une fois les dés arrêtés
    if (roll.dice.length > 1 && !roll.blank) {
      var a = Math.max(0, Math.min(1, (t - roll.end) / 0.3));
      if (a > 0) {
        var total = roll.dice.reduce(function (s, d) { return s + d.value; }, 0);
        c.globalAlpha = a;
        c.fillStyle = 'rgba(0,0,0,0.35)';
        roundRect(c, S / 2 - 190, 880, 380, 84, 42); c.fill();
        c.fillStyle = '#ffffff';
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.font = '600 44px ' + FONT;
        c.fillText('Total : ' + total, S / 2, 923);
        c.globalAlpha = 1;
      }
    }
    c.restore();
    return settled;
  }
  var FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';

  function roundRect(c, x, y, w, h, r) {
    c.beginPath();
    c.moveTo(x + r, y);
    c.arcTo(x + w, y, x + w, y + h, r);
    c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r);
    c.arcTo(x, y, x + w, y, r);
    c.closePath();
  }
  function poly(n, r, a0) {
    var pts = [];
    for (var i = 0; i < n; i++) { var a = a0 + i * Math.PI * 2 / n; pts.push([Math.cos(a) * r, Math.sin(a) * r]); }
    return pts;
  }
  function path(c, pts) {
    c.beginPath();
    pts.forEach(function (p, i) { if (i) c.lineTo(p[0], p[1]); else c.moveTo(p[0], p[1]); });
    c.closePath();
  }
  function lines(c, pairs) {
    c.beginPath();
    pairs.forEach(function (q) { c.moveTo(q[0][0], q[0][1]); c.lineTo(q[1][0], q[1][1]); });
    c.stroke();
  }

  // Un dé centré en (0, 0), de taille s. value = 0 : face neutre (« ? »).
  // Silhouettes : d6 carré à points, d10 losange, d12 pentagone, d20 triangle dans un hexagone,
  // d50 et d100 en boule.
  function drawDie(c, faces, value, s) {
    var C = COLORS[faces], h = s / 2;
    var g = c.createLinearGradient(-h, -h, h, h);
    g.addColorStop(0, C.hi);
    g.addColorStop(1, C.lo);
    c.fillStyle = g;
    c.strokeStyle = C.edge;
    c.lineWidth = Math.max(1.5, s * 0.012);
    c.lineJoin = 'round';
    var face = null, textY = 0, textR = h * 0.62;
    if (faces === 6) {
      roundRect(c, -h, -h, s, s, s * 0.2); c.fill();
      c.strokeStyle = 'rgba(255,255,255,0.7)'; c.lineWidth = s * 0.02;
      roundRect(c, -h * 0.9, -h * 0.9, s * 0.9, s * 0.9, s * 0.16); c.stroke();
      if (value) { pips(c, value, s, C.ink); return; }
    } else if (faces === 10) {
      var out = [[0, -h * 1.08], [h * 0.98, -h * 0.18], [h * 0.98, h * 0.3], [0, h * 1.08], [-h * 0.98, h * 0.3], [-h * 0.98, -h * 0.18]];
      face = [[0, -h * 1.08], [h * 0.62, h * 0.08], [0, h * 0.62], [-h * 0.62, h * 0.08]];
      path(c, out); c.fill(); c.stroke();
      path(c, face); c.stroke();
      lines(c, [[face[1], out[2]], [face[3], out[4]], [face[2], out[3]]]);
      textY = -h * 0.06; textR = h * 0.46;
    } else if (faces === 12) {
      var o12 = poly(10, h * 1.04, -Math.PI / 2), in12 = poly(5, h * 0.62, -Math.PI / 2);
      path(c, o12); c.fill(); c.stroke();
      path(c, in12); c.stroke();
      lines(c, in12.map(function (p, i) { return [p, o12[i * 2]]; }));
      textY = h * 0.04; textR = h * 0.5;
    } else if (faces === 20) {
      var o20 = poly(6, h * 1.06, -Math.PI / 2), tri = poly(3, h * 0.74, -Math.PI / 2);
      path(c, o20); c.fill(); c.stroke();
      path(c, tri); c.stroke();
      lines(c, [[tri[0], o20[1]], [tri[0], o20[5]], [tri[1], o20[1]], [tri[1], o20[2]], [tri[1], o20[3]], [tri[2], o20[3]], [tri[2], o20[4]], [tri[2], o20[5]]]);
      textY = h * 0.14; textR = h * 0.42;
    } else {
      c.beginPath(); c.arc(0, 0, h * 1.02, 0, Math.PI * 2); c.fill(); c.stroke();
      // facettes suggérées + reflet
      c.beginPath(); c.arc(0, 0, h * 0.66, 0, Math.PI * 2); c.stroke();
      var gl = c.createRadialGradient(-h * 0.4, -h * 0.45, 0, -h * 0.4, -h * 0.45, h * 0.6);
      gl.addColorStop(0, 'rgba(255,255,255,0.55)');
      gl.addColorStop(1, 'rgba(255,255,255,0)');
      c.fillStyle = gl;
      c.beginPath(); c.arc(0, 0, h * 1.02, 0, Math.PI * 2); c.fill();
      textR = h * 0.56;
    }
    // le chiffre, réduit pour tenir dans la face
    var txt = value ? String(value) : '?';
    c.fillStyle = C.ink;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    var fs = s * (txt.length > 2 ? 0.3 : txt.length > 1 ? 0.36 : 0.42);
    c.font = '700 ' + fs + 'px ' + FONT;
    var tw = c.measureText(txt).width;
    if (tw > textR * 1.7) { fs *= textR * 1.7 / tw; c.font = '700 ' + fs + 'px ' + FONT; tw = c.measureText(txt).width; }
    c.fillText(txt, 0, textY + fs * 0.04);
    // 6 et 9 soulignés, comme sur les vrais dés
    if (faces !== 6 && (value === 6 || value === 9)) {
      c.fillRect(-tw * 0.4, textY + fs * 0.46, tw * 0.8, Math.max(2, fs * 0.07));
    }
    if (faces >= 50) {
      c.font = '600 ' + s * 0.09 + 'px ' + FONT;
      c.globalAlpha = 0.7;
      c.fillText('d' + faces, 0, h * 0.5);
      c.globalAlpha = 1;
    }
  }

  function pips(c, v, s, ink) {
    var q = s * 0.26, r = s * 0.085;
    var P = {
      1: [[0, 0]], 2: [[-1, -1], [1, 1]], 3: [[-1, -1], [0, 0], [1, 1]],
      4: [[-1, -1], [1, -1], [-1, 1], [1, 1]], 5: [[-1, -1], [1, -1], [0, 0], [-1, 1], [1, 1]],
      6: [[-1, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [1, 1]]
    }[v];
    P.forEach(function (p) {
      c.fillStyle = v === 1 ? '#c8202a' : ink;
      c.beginPath(); c.arc(p[0] * q, p[1] * q, v === 1 ? r * 1.35 : r, 0, Math.PI * 2); c.fill();
    });
  }

  // ---------- Réglages ----------
  var facesBox = $('#faces');
  FACES.forEach(function (f) {
    var b = document.createElement('button'), cv = document.createElement('canvas');
    b.type = 'button';
    b.className = 'face-chip';
    b.setAttribute('role', 'radio');
    b.dataset.faces = f;
    cv.width = cv.height = 108;
    var cc = cv.getContext('2d');
    cc.translate(54, 54);
    cc.rotate(-0.08);
    drawDie(cc, f, f === 6 ? 5 : f, 70);
    b.appendChild(cv);
    b.appendChild(document.createTextNode(f + ' faces'));
    b.addEventListener('click', function () { state.faces = f; syncSetup(); saveConfig(); });
    facesBox.appendChild(b);
  });
  $('#btn-less').addEventListener('click', function () { if (state.count > 1) { state.count--; syncSetup(); saveConfig(); } });
  $('#btn-more').addEventListener('click', function () { if (state.count < MAX_DICE) { state.count++; syncSetup(); saveConfig(); } });
  function syncSetup() {
    Array.prototype.forEach.call(facesBox.children, function (b) {
      b.setAttribute('aria-checked', +b.dataset.faces === state.faces ? 'true' : 'false');
    });
    $('#count').textContent = state.count;
    $('#btn-less').disabled = state.count <= 1;
    $('#btn-more').disabled = state.count >= MAX_DICE;
    $('#count-hint').textContent = state.count + ' dé' + (state.count > 1 ? 's' : '') + ' à ' + state.faces + ' faces · résultat de ' +
      state.count + ' à ' + state.count * state.faces;
  }

  // ---------- Écrans ----------
  $('#btn-play').addEventListener('click', function () {
    state.roll = makeRoll(state.faces, state.count, true);
    state.t0 = performance.now();
    $('#setup').hidden = true;
    table.hidden = false;
    $('#bottom-bars').hidden = false;
    $('#btn-home').hidden = true;
    $('#btn-setup').hidden = false;
    $('#btn-gif').disabled = true;
    layout();
    paint();
  });
  $('#btn-setup').addEventListener('click', function () {
    if (state.busy) return;
    state.playing = false;
    $('#setup').hidden = false;
    table.hidden = true;
    $('#bottom-bars').hidden = true;
    $('#btn-home').hidden = false;
    $('#btn-setup').hidden = true;
    layout();
  });

  // ---------- Partie ----------
  $('#btn-roll').addEventListener('click', function () {
    if (state.busy) return;
    state.roll = makeRoll(state.faces, state.count, false);
    state.t0 = performance.now();
    $('#btn-gif').disabled = true;
    $('#btn-roll').disabled = true;
    if (!state.playing) { state.playing = true; requestAnimationFrame(tick); }
  });
  function tick() {
    if (!state.playing) return;
    var t = (performance.now() - state.t0) / 1000;
    paint(t);
    if (t > state.roll.end + 0.35) {
      state.playing = false;
      $('#btn-roll').disabled = false;
      $('#btn-gif').disabled = false;
      return;
    }
    requestAnimationFrame(tick);
  }
  function paint(t) {
    if (!state.roll || table.hidden) return;
    tctx.setTransform(1, 0, 0, 1, 0, 0);
    drawScene(tctx, table.width, state.roll, t == null ? state.roll.end + 1 : t);
  }

  // Le tapis est carré, aussi grand que possible entre les deux barres
  function layout() {
    var top = $('#topbar').offsetHeight, bars = $('#bottom-bars'), bottom = bars.hidden ? 0 : bars.offsetHeight;
    document.documentElement.style.setProperty('--top-h', top + 'px');
    document.documentElement.style.setProperty('--bottom-h', bottom + 'px');
    if (table.hidden) return;
    var stage = $('#stage'), W = stage.clientWidth, H = stage.clientHeight - top - bottom;
    var side = Math.max(120, Math.min(W - 24, H - 24)), dpr = Math.min(3, window.devicePixelRatio || 1);
    table.style.width = table.style.height = side + 'px';
    table.style.left = (W - side) / 2 + 'px';
    table.style.top = top + (H - side) / 2 + 'px';
    table.width = table.height = Math.round(side * dpr);
    paint(state.playing ? (performance.now() - state.t0) / 1000 : null);
  }
  window.addEventListener('resize', layout);
  window.addEventListener('orientationchange', function () { setTimeout(layout, 250); });

  // ---------- GIF ----------
  // On rejoue le tirage image par image (25 i/s), puis on tient le résultat ;
  // les images identiques de la fin sont fusionnées par l'encodeur.
  var worker = null, gifLabel = $('#gif-label');
  $('#btn-gif').addEventListener('click', function () {
    if (state.busy || !state.roll || state.roll.blank || state.playing) return;
    state.busy = true;
    $('#btn-gif').disabled = true;
    $('#btn-roll').disabled = true;
    gifLabel.textContent = 'GIF… 0 %';
    var roll = state.roll, cv = document.createElement('canvas'), cc = cv.getContext('2d');
    cv.width = cv.height = GIF_SIZE;
    var frames = [], n = Math.ceil((roll.end + 0.35) * GIF_FPS), hold = Math.round(GIF_HOLD * GIF_FPS);
    for (var i = 0; i <= n + hold; i++) {
      cc.setTransform(1, 0, 0, 1, 0, 0);
      drawScene(cc, GIF_SIZE, roll, Math.min(i, n) / GIF_FPS);
      frames.push(cc.getImageData(0, 0, GIF_SIZE, GIF_SIZE).data.buffer);
    }
    if (!worker) worker = new Worker('../gif/gif-worker.js');
    worker.onmessage = function (e) {
      var m = e.data;
      if (m.type === 'progress') { gifLabel.textContent = 'GIF… ' + Math.round(m.p * 100) + ' %'; return; }
      finish();
      if (m.type === 'done') showResult(new Blob([m.buffer], { type: 'image/gif' }));
      else toast('Export impossible');
    };
    worker.onerror = function () { finish(); toast('Export impossible'); };
    worker.postMessage({ frames: frames, w: GIF_SIZE, h: GIF_SIZE, delay: Math.round(100 / GIF_FPS), maxBytes: MAX_BYTES, gray: false }, frames);
  });
  function finish() {
    state.busy = false;
    gifLabel.textContent = 'Exporter en GIF';
    $('#btn-gif').disabled = false;
    $('#btn-roll').disabled = false;
  }

  var sheet = $('#save-sheet'), shareBtn = $('#btn-share'), downloadBtn = $('#btn-download');
  var exportFile = null, exportUrl = null;
  function showResult(blob) {
    if (exportUrl) URL.revokeObjectURL(exportUrl);
    var name = 'des-' + timestamp() + '.gif';
    exportUrl = URL.createObjectURL(blob);
    try { exportFile = new File([blob], name, { type: 'image/gif' }); } catch (e) { exportFile = null; }
    $('#save-preview').src = exportUrl;
    downloadBtn.href = exportUrl;
    downloadBtn.download = name;
    var canShare = !!(exportFile && navigator.canShare && navigator.canShare({ files: [exportFile] }));
    shareBtn.hidden = !canShare;
    var kb = blob.size / 1024;
    $('#save-hint').textContent = (kb > 1000 ? (kb / 1024).toFixed(1).replace('.', ',') + ' Mo' : Math.round(kb) + ' Ko') + ' · ' + (canShare
      ? 'Touchez « Enregistrer dans Photos » puis « Enregistrer l’image ».'
      : 'Téléchargez le fichier, ou faites un appui long sur l’aperçu pour l’enregistrer.');
    sheet.hidden = false;
  }
  shareBtn.addEventListener('click', function () {
    if (!exportFile) return;
    navigator.share({ files: [exportFile] }).then(function () {
      closeSheet();
      toast('GIF enregistré');
    }).catch(function (err) {
      if (err && err.name === 'AbortError') return;
      downloadBtn.click();
    });
  });
  function closeSheet() { sheet.hidden = true; }
  $('#btn-close-sheet').addEventListener('click', closeSheet);
  sheet.addEventListener('click', function (e) { if (e.target === sheet) closeSheet(); });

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
    toastTimer = setTimeout(function () { toastEl.classList.remove('is-visible'); }, 1800);
  }

  syncSetup();
  layout();
})();
