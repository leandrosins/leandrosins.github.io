/* Tourne-moi la roue : on écrit les items, puis la roue tourne (1er appui) et s'arrête
 * (2e appui) sur un item tiré au sort. Tout est dessiné sur un canvas en fonction de l'angle :
 * le freinage est une courbe connue d'avance, ce qui permet de le rejouer image par image
 * pour le GIF (encodeur de GIF-moi encore). 100 % local. */
(function () {
  'use strict';

  var $ = function (s) { return document.querySelector(s); };

  var MAX_ITEMS = 30, MAX_LEN = 32;
  var S = 1000, CX = 500, CY = 452, R = 380;       // scène de 1000 × 1000 unités
  var SPEED = Math.PI * 2 * 1.5;                    // vitesse de croisière : 1,5 tour par seconde
  var ACC = 0.7;                                    // s pour atteindre la vitesse de croisière
  var BRAKE = 3.6;                                  // durée de freinage minimale (s)
  var GLOW = 0.5;                                   // mise en valeur du gagnant (s)
  // Une roue qui tourne change presque tous ses pixels à chaque image : le GIF est lourd.
  // 480 px à ~17 images/s tient sous 4,5 Mo du premier coup, même avec 30 items.
  var GIF_SIZE = 480, GIF_DELAY = 6, GIF_FPS = 100 / GIF_DELAY, GIF_HOLD = 2.5, MAX_BYTES = 4.5 * 1024 * 1024;
  var KEY = 'roue-items';
  var FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';

  // couleurs des parts (fond, texte)
  var PALETTE = [
    ['#e5484d', '#ffffff'], ['#f5a524', '#2b1a05'], ['#2fb3a0', '#ffffff'],
    ['#4a7bd8', '#ffffff'], ['#9b5de5', '#ffffff'], ['#f15bb5', '#ffffff']
  ];

  var state = {
    items: [], wheel: null,       // wheel : items mis en forme (couleurs, tailles de texte)
    phase: 'idle',                // idle → spin → stop → done
    angle: 0,                     // angle de la roue au repos
    spin: null,                   // { t0, a0 }
    stop: null,                   // { t0, a0, w, delta, dur, idx }
    busy: false
  };

  var table = $('#table'), tctx = table.getContext('2d'), toastEl = $('#toast');
  var listEl = $('#item-list'), spinBtn = $('#btn-spin'), gifBtn = $('#btn-gif');

  // ---------- Hasard ----------
  function randInt(n) {
    var lim = Math.floor(4294967296 / n) * n, buf = new Uint32Array(1);
    do { crypto.getRandomValues(buf); } while (buf[0] >= lim);
    return buf[0] % n;
  }
  function mod(x, m) { return ((x % m) + m) % m; }

  // ---------- Réglages : un champ par item ----------
  var PLACEHOLDERS = ['Fessée', 'Tu as perdu', 'Un bisou', 'Rejoue', 'Gage au choix'];
  function inputs() { return Array.prototype.slice.call(listEl.querySelectorAll('.item-input')); }
  function values() { return inputs().map(function (el) { return el.value; }); }

  // ajoute une ligne (après `after` si donné) et renvoie son champ
  function addRow(value, after) {
    var li = document.createElement('li'), num = document.createElement('span'), inp = document.createElement('input'), del = document.createElement('button');
    li.className = 'item-row';
    num.className = 'item-num';
    inp.type = 'text';
    inp.className = 'item-input';
    inp.maxLength = MAX_LEN;
    inp.autocomplete = 'off';
    inp.spellcheck = false;
    inp.enterKeyHint = 'next';
    inp.value = value || '';
    del.type = 'button';
    del.className = 'icon-btn item-del';
    del.setAttribute('aria-label', 'Supprimer cet item');
    del.innerHTML = '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>';
    inp.addEventListener('input', changed);
    // Entrée : passe à l'item suivant, ou en crée un nouveau
    inp.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      var all = inputs(), k = all.indexOf(inp);
      if (k < all.length - 1) all[k + 1].focus();
      else if (all.length < MAX_ITEMS) { addRow('', li).focus(); changed(); }
    });
    del.addEventListener('click', function () {
      var all = inputs(), k = all.indexOf(inp);
      if (all.length <= 2) { inp.value = ''; inp.focus(); }  // on garde toujours 2 champs
      else { li.remove(); var rest = inputs(); rest[Math.min(k, rest.length - 1)].focus(); }
      changed();
    });
    li.appendChild(num);
    li.appendChild(inp);
    li.appendChild(del);
    if (after && after.nextSibling) listEl.insertBefore(li, after.nextSibling);
    else listEl.appendChild(li);
    return inp;
  }
  $('#btn-add').addEventListener('click', function () {
    if (inputs().length >= MAX_ITEMS) return;
    addRow('').focus();
    changed();
  });

  function parse() {
    var list = values().map(function (v) { return v.trim(); }).filter(Boolean).slice(0, MAX_ITEMS);
    return { list: list };
  }
  function changed() { syncSetup(); save(); }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(values())); } catch (e) { /* rien */ } }
  function syncSetup() {
    // la pastille prend la couleur de la part sur la roue (les champs vides n'en ont pas)
    var p = parse(), rows = inputs(), k = 0;
    rows.forEach(function (el, i) {
      var num = el.previousSibling, filled = !!el.value.trim() && k < MAX_ITEMS;
      num.textContent = i + 1;
      num.style.background = filled ? PALETTE[colorAt(k++, p.list.length)][0] : 'var(--surface-2)';
      el.placeholder = 'Item ' + (i + 1) + (i < PLACEHOLDERS.length ? ' (ex. ' + PLACEHOLDERS[i] + ')' : '');
    });
    $('#counter').textContent = p.list.length + ' / ' + MAX_ITEMS + ' items';
    $('#btn-add').disabled = rows.length >= MAX_ITEMS;
    $('#setup-hint').textContent = p.list.length < 2 ? 'Il faut au moins 2 items pour jouer.'
      : 'Quelques mots par item suffisent. L’ordre de la liste est l’ordre sur la roue ; les champs vides sont ignorés.';
    $('#btn-play').disabled = p.list.length < 2;
  }

  // reprend la dernière liste (l'ancien format « une ligne par item » est encore lu)
  (function restore() {
    var saved = [];
    try {
      var raw = localStorage.getItem(KEY);
      if (raw && raw.charAt(0) === '[') saved = JSON.parse(raw);
      else if (raw) saved = raw.split('\n');
    } catch (e) { saved = []; }
    saved = saved.filter(function (v) { return typeof v === 'string'; }).slice(0, MAX_ITEMS);
    while (saved.length < 2) saved.push('');
    saved.forEach(function (v) { addRow(v.slice(0, MAX_LEN)); });
  })();

  // couleur de la part i sur n : la dernière ne touche pas la première de même couleur
  function colorAt(i, n) {
    var c = i % PALETTE.length;
    return i === n - 1 && n > 1 && c === 0 ? 2 : c;
  }

  // Prépare la roue : couleur de chaque part, taille du texte qui tient dans la part
  function buildWheel(list) {
    var n = list.length, a = Math.PI * 2 / n, m = document.createElement('canvas').getContext('2d');
    var room = R - 108;                                       // du moyeu au bord, moins les marges
    var hMax = Math.min(46, 2 * R * 0.6 * Math.sin(a / 2) * 0.8);
    return list.map(function (text, i) {
      var c = colorAt(i, n);
      var fs = hMax, shown = text;
      m.font = '700 ' + fs + 'px ' + FONT;
      var w = m.measureText(shown).width;
      if (w > room) { fs = Math.max(13, fs * room / w); m.font = '700 ' + fs + 'px ' + FONT; }
      while (m.measureText(shown).width > room && shown.length > 2) shown = shown.slice(0, -2).trim() + '…';
      // vers le centre, la part rétrécit : le texte doit tenir dans sa hauteur à son point le plus intérieur
      for (;;) {
        var inner = R - 26 - m.measureText(shown).width;
        if (fs <= 13 || fs <= 2 * inner * Math.sin(a / 2) * 0.86) break;
        fs -= 1;
        m.font = '700 ' + fs + 'px ' + FONT;
      }
      return { text: text, shown: shown, fs: fs, fill: PALETTE[c][0], ink: PALETTE[c][1] };
    });
  }

  // ---------- Mouvement ----------
  // Lancement : accélération douce puis vitesse constante.
  function spinAngle(t) {
    var s = state.spin;
    return t < ACC ? s.a0 + SPEED * t * t / (2 * ACC) : s.a0 + SPEED * ACC / 2 + SPEED * (t - ACC);
  }
  // Arrêt : freinage en « ease-out » cubique, dont la vitesse de départ est celle de la roue,
  // et qui finit pile dans la part tirée au sort (à 20–80 % de sa largeur).
  function planStop(a0, w) {
    var n = state.wheel.length, a = Math.PI * 2 / n, idx = randInt(n), u = 0.2 + 0.6 * Math.random();
    var target = -Math.PI / 2 - (idx + u) * a;               // le pointeur est en haut
    var d0 = w * BRAKE / 3, delta = d0 + mod(target - (a0 + d0), Math.PI * 2);
    return { a0: a0, w: w, delta: delta, dur: 3 * delta / w, idx: idx };
  }
  function stopAngle(st, t) {
    var k = Math.min(1, Math.max(0, t / st.dur));
    return st.a0 + st.delta * (1 - Math.pow(1 - k, 3));
  }

  // ---------- Dessin ----------
  // h : mise en valeur du gagnant (0 → 1) ; win : son numéro.
  function drawScene(c, px, angle, win, h) {
    var W = state.wheel, n = W.length, a = Math.PI * 2 / n;
    c.save();
    c.scale(px / S, px / S);
    var bg = c.createRadialGradient(CX, CY, 100, CX, CY, S * 0.75);
    bg.addColorStop(0, '#3a2160');
    bg.addColorStop(1, '#100a1e');
    c.fillStyle = bg;
    c.fillRect(0, 0, S, S);

    // jante dorée et ampoules
    var rim = c.createLinearGradient(CX - R, CY - R, CX + R, CY + R);
    rim.addColorStop(0, '#f8dc8c');
    rim.addColorStop(1, '#a8742a');
    c.fillStyle = rim;
    c.beginPath(); c.arc(CX, CY, R + 34, 0, Math.PI * 2); c.fill();
    for (var b = 0; b < 24; b++) {
      var ba = b * Math.PI / 12;
      c.fillStyle = b % 2 ? '#fff6d8' : '#ffd36b';
      c.beginPath(); c.arc(CX + Math.cos(ba) * (R + 17), CY + Math.sin(ba) * (R + 17), 6.5, 0, Math.PI * 2); c.fill();
    }

    // les parts
    c.save();
    c.translate(CX, CY);
    c.rotate(angle);
    for (var i = 0; i < n; i++) {
      c.fillStyle = W[i].fill;
      c.beginPath(); c.moveTo(0, 0); c.arc(0, 0, R, i * a, (i + 1) * a); c.closePath(); c.fill();
    }
    c.strokeStyle = 'rgba(255,255,255,0.55)';
    c.lineWidth = 3;
    c.beginPath();
    for (i = 0; i < n; i++) { c.moveTo(0, 0); c.lineTo(Math.cos(i * a) * R, Math.sin(i * a) * R); }
    c.stroke();
    c.textAlign = 'right';
    c.textBaseline = 'middle';
    for (i = 0; i < n; i++) {
      c.save();
      c.rotate((i + 0.5) * a);
      c.fillStyle = W[i].ink;
      c.font = '700 ' + W[i].fs + 'px ' + FONT;
      c.fillText(W[i].shown, R - 26, 1);
      c.restore();
    }
    // le gagnant ressort : les autres parts s'assombrissent
    if (h > 0) {
      c.fillStyle = 'rgba(10,6,20,' + 0.55 * h + ')';
      for (i = 0; i < n; i++) {
        if (i === win) continue;
        c.beginPath(); c.moveTo(0, 0); c.arc(0, 0, R, i * a, (i + 1) * a); c.closePath(); c.fill();
      }
      c.strokeStyle = 'rgba(255,255,255,' + h + ')';
      c.lineWidth = 8;
      c.lineJoin = 'round';
      c.beginPath(); c.moveTo(0, 0); c.arc(0, 0, R - 4, win * a, (win + 1) * a); c.closePath(); c.stroke();
    }
    c.restore();

    // moyeu
    var hub = c.createRadialGradient(CX - 15, CY - 15, 5, CX, CY, 60);
    hub.addColorStop(0, '#fff1c4');
    hub.addColorStop(1, '#a8742a');
    c.fillStyle = hub;
    c.beginPath(); c.arc(CX, CY, 56, 0, Math.PI * 2); c.fill();
    c.fillStyle = '#2a1840';
    c.beginPath(); c.arc(CX, CY, 20, 0, Math.PI * 2); c.fill();

    // pointeur : il bascule quand une séparation passe dessous
    var phi = mod(-Math.PI / 2 - angle, Math.PI * 2), f = phi / a - Math.floor(phi / a);
    var kick = Math.max(0, (f - 0.72) / 0.28);
    c.save();
    c.translate(CX, CY - R - 42);
    c.rotate(-0.42 * kick * kick);
    c.fillStyle = 'rgba(0,0,0,0.35)';
    c.beginPath(); c.moveTo(-22, 4); c.lineTo(26, 4); c.lineTo(4, 92); c.closePath(); c.fill();
    var pg = c.createLinearGradient(-24, 0, 24, 0);
    pg.addColorStop(0, '#ff6b6b');
    pg.addColorStop(1, '#b3121c');
    c.fillStyle = pg;
    c.beginPath(); c.moveTo(-24, 0); c.lineTo(24, 0); c.lineTo(0, 88); c.closePath(); c.fill();
    c.fillStyle = '#f8dc8c';
    c.beginPath(); c.arc(0, 0, 18, 0, Math.PI * 2); c.fill();
    c.restore();

    // le résultat en bandeau
    if (h > 0) {
      var text = W[win].text, fs = 46;
      c.font = '700 ' + fs + 'px ' + FONT;
      var tw = c.measureText(text).width;
      if (tw > 700) { fs *= 700 / tw; c.font = '700 ' + fs + 'px ' + FONT; tw = 700; }
      var bw = Math.max(300, tw + 90);
      c.globalAlpha = h;
      c.fillStyle = W[win].fill;
      roundRect(c, CX - bw / 2, 884, bw, 86, 43); c.fill();
      c.strokeStyle = 'rgba(255,255,255,0.8)';
      c.lineWidth = 3;
      c.stroke();
      c.fillStyle = W[win].ink;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText(text, CX, 928);
      c.globalAlpha = 1;
    }
    c.restore();
  }
  function roundRect(c, x, y, w, h, r) {
    c.beginPath();
    c.moveTo(x + r, y);
    c.arcTo(x + w, y, x + w, y + h, r);
    c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r);
    c.arcTo(x, y, x + w, y, r);
    c.closePath();
  }

  // ---------- Écrans ----------
  $('#btn-play').addEventListener('click', function () {
    var p = parse();
    if (p.list.length < 2) return;
    state.items = p.list;
    state.wheel = buildWheel(p.list);
    state.phase = 'idle';
    state.angle = -Math.PI / 2 - Math.PI / p.list.length;    // la 1re part sous le pointeur
    $('#setup').hidden = true;
    table.hidden = false;
    $('#bottom-bars').hidden = false;
    $('#btn-home').hidden = true;
    $('#btn-setup').hidden = false;
    syncPlay();
    layout();
  });
  $('#btn-setup').addEventListener('click', function () {
    if (state.busy) return;
    state.phase = 'idle';
    $('#setup').hidden = false;
    table.hidden = true;
    $('#bottom-bars').hidden = true;
    $('#btn-home').hidden = false;
    $('#btn-setup').hidden = true;
    layout();
  });

  // ---------- Partie ----------
  // 1er appui : la roue part ; 2e appui : elle freine et s'arrête.
  function press() {
    if (state.busy) return;
    var now = performance.now() / 1000;
    if (state.phase === 'idle' || state.phase === 'done') {
      state.spin = { t0: now, a0: state.angle };
      state.phase = 'spin';
      state.stop = null;
      syncPlay();
      setTimeout(syncPlay, ACC * 1000 + 20);                  // « Arrêter » devient disponible après l'élan
      requestAnimationFrame(tick);
    } else if (state.phase === 'spin') {
      var t = now - state.spin.t0;
      if (t < ACC) return;                                    // elle doit d'abord prendre son élan
      state.stop = planStop(spinAngle(t), SPEED);
      state.stop.t0 = now;
      state.phase = 'stop';
      syncPlay();
    }
  }
  spinBtn.addEventListener('click', press);
  table.addEventListener('click', press);

  function tick() {
    var now = performance.now() / 1000, more = true;
    if (state.phase === 'spin') {
      var t = now - state.spin.t0;
      paint(spinAngle(t), -1, 0);
    } else if (state.phase === 'stop') {
      var st = state.stop, ts = now - st.t0;
      var h = Math.max(0, Math.min(1, (ts - st.dur) / GLOW));
      paint(stopAngle(st, ts), st.idx, h);
      if (h >= 1) {
        state.angle = mod(st.a0 + st.delta, Math.PI * 2);
        state.phase = 'done';
        syncPlay();
        more = false;
      }
    } else more = false;
    if (more) requestAnimationFrame(tick);
  }
  function paint(angle, win, h) {
    if (table.hidden || !state.wheel) return;
    tctx.setTransform(1, 0, 0, 1, 0, 0);
    drawScene(tctx, table.width, angle, win, h);
  }
  function repaint() {
    if (state.phase === 'done') paint(state.angle, state.stop.idx, 1);
    else if (state.phase === 'idle') paint(state.angle, -1, 0);
  }
  function syncPlay() {
    var p = state.phase, spinning = p === 'spin' && performance.now() / 1000 - state.spin.t0 >= ACC;
    spinBtn.textContent = p === 'spin' ? 'Arrêter la roue' : p === 'stop' ? 'Elle ralentit…' : p === 'done' ? 'Relancer' : 'Tourner la roue';
    spinBtn.disabled = state.busy || p === 'stop' || (p === 'spin' && !spinning);
    gifBtn.disabled = state.busy || p !== 'done';
    repaint();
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
    repaint();
  }
  window.addEventListener('resize', layout);
  window.addEventListener('orientationchange', function () { setTimeout(layout, 250); });

  // ---------- GIF ----------
  // Uniquement l'arrêt : du 2e appui jusqu'au résultat mis en valeur, puis une pause.
  var worker = null, gifLabel = $('#gif-label');
  gifBtn.addEventListener('click', function () {
    if (state.busy || state.phase !== 'done') return;
    state.busy = true;
    syncPlay();
    gifLabel.textContent = 'GIF… 0 %';
    var st = state.stop, cv = document.createElement('canvas'), cc = cv.getContext('2d');
    cv.width = cv.height = GIF_SIZE;
    var frames = [], n = Math.ceil((st.dur + GLOW) * GIF_FPS), hold = Math.round(GIF_HOLD * GIF_FPS);
    // le dessin de ~100 images prend un moment : on laisse l'écran respirer entre deux paquets
    var i = 0;
    (function batch() {
      var end = Math.min(n + hold, i + 10);
      for (; i <= end; i++) {
        var ts = Math.min(i, n) / GIF_FPS;
        cc.setTransform(1, 0, 0, 1, 0, 0);
        drawScene(cc, GIF_SIZE, stopAngle(st, ts), st.idx, Math.max(0, Math.min(1, (ts - st.dur) / GLOW)));
        frames.push(cc.getImageData(0, 0, GIF_SIZE, GIF_SIZE).data.buffer);
      }
      if (i <= n + hold) { gifLabel.textContent = 'GIF… ' + Math.round(i / (n + hold) * 20) + ' %'; setTimeout(batch, 0); return; }
      encode(frames);
    })();
  });
  function encode(frames) {
    if (!worker) worker = new Worker('../gif/gif-worker.js');
    worker.onmessage = function (e) {
      var m = e.data;
      if (m.type === 'progress') { gifLabel.textContent = 'GIF… ' + Math.round(20 + m.p * 80) + ' %'; return; }
      finish();
      if (m.type === 'done') showResult(new Blob([m.buffer], { type: 'image/gif' }));
      else toast('Export impossible');
    };
    worker.onerror = function () { finish(); toast('Export impossible'); };
    worker.postMessage({ frames: frames, w: GIF_SIZE, h: GIF_SIZE, delay: GIF_DELAY, maxBytes: MAX_BYTES, gray: false }, frames);
  }
  function finish() {
    state.busy = false;
    gifLabel.textContent = 'Exporter en GIF';
    syncPlay();
  }

  var sheet = $('#save-sheet'), shareBtn = $('#btn-share'), downloadBtn = $('#btn-download');
  var exportFile = null, exportUrl = null;
  function showResult(blob) {
    if (exportUrl) URL.revokeObjectURL(exportUrl);
    var name = 'roue-' + timestamp() + '.gif';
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
