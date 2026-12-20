/* Les gages : on choisit une famille (et pour qui), la roue tourne, un appui l'arrête sur un
 * gage ; la roue s'efface, le gage reste écrit en gros, puis on choisit un dé qui décide
 * combien de fois ou combien de secondes. Les gages sont dans gages-data.js.
 * Tout est dessiné sur un canvas en fonction du temps : l'animation se rejoue image par
 * image pour le GIF (encodeur de GIF-moi encore). 100 % local. */
(function () {
  'use strict';

  var $ = function (s) { return document.querySelector(s); };

  var MAX_ITEMS = 30;
  var S = 1000, CX = 500, CY = 480, R = 360;        // scène de 1000 × 1000 unités
  var SPEED = Math.PI * 2 * 1.5;                    // 1,5 tour par seconde
  var ACC = 0.7;                                    // élan au départ (s)
  var BRAKE = 3;                                    // freinage minimal (s)
  var GLOW = 0.5;                                   // mise en valeur du gage tiré (s)
  var FADE = 0.8;                                   // la roue s'efface, le gage s'affiche (s)
  var SHOW = 0.35;                                  // apparition du résultat après l'arrêt du dé (s)
  var DIE_X = 500, DIE_Y = 560, DIE_SIZE = 230;
  // 480 px à ~17 images/s ; les moments fixes ne font qu'une image (délai long)
  var GIF_SIZE = 480, GIF_DELAY = 6, GIF_FPS = 100 / GIF_DELAY, GIF_PAUSE = 0.7, GIF_HOLD = 3, MAX_BYTES = 4.5 * 1024 * 1024;
  var FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';

  // Couleurs de chaque famille : fond, accent, parts de la roue [fond, texte]
  var THEMES = {
    sensuel: {
      bg: ['#5e2446', '#160710'], accent: '#f472b6', icon: ['#f9a8d4', '#be185d'],
      pal: [['#ec4899', '#ffffff'], ['#fbcfe8', '#6b1239'], ['#c026d3', '#ffffff'], ['#fda4af', '#6b1239'], ['#9d174d', '#ffffff'], ['#f0abfc', '#5b1660']]
    },
    sadique: {
      bg: ['#4f0d14', '#0f0305'], accent: '#ef4444', icon: ['#f87171', '#450a0a'],
      pal: [['#b91c1c', '#ffffff'], ['#18181b', '#f87171'], ['#ef4444', '#ffffff'], ['#3f0a10', '#fecaca'], ['#7f1d1d', '#ffffff'], ['#27272a', '#ffffff']]
    },
    sexuel: {
      bg: ['#3b1764', '#0e0518'], accent: '#a855f7', icon: ['#c084fc', '#4c1d95'],
      pal: [['#7c3aed', '#ffffff'], ['#f472b6', '#ffffff'], ['#a855f7', '#ffffff'], ['#db2777', '#ffffff'], ['#5b21b6', '#ffffff'], ['#e879f9', '#3b0a45']]
    }
  };
  var FALLBACK = THEMES.sexuel;
  // couleurs des dés, dans l'ordre où ils sont proposés
  var DIE_COLORS = [
    { hi: '#6f97ea', lo: '#26428f', ink: '#ffffff', edge: 'rgba(255,255,255,0.35)' },
    { hi: '#4fd2bd', lo: '#11665a', ink: '#ffffff', edge: 'rgba(255,255,255,0.35)' },
    { hi: '#a982e6', lo: '#4a2a8a', ink: '#ffffff', edge: 'rgba(255,255,255,0.35)' },
    { hi: '#f7d699', lo: '#a8742a', ink: '#2b2010', edge: 'rgba(60,40,10,0.35)' },
    { hi: '#f0646a', lo: '#8a1820', ink: '#ffffff', edge: 'rgba(255,255,255,0.35)' }
  ];

  var FAMILIES = (window.GAGES || []).filter(function (f) { return f && f.id; });

  var state = {
    screen: 'family',             // family → who → game
    fam: null, who: null,         // famille choisie, 'lui' | 'elle' | 'tous'
    list: [], wheel: null, theme: FALLBACK,
    phase: 'spin',                // spin → stop → pick → roll → done
    angle: 0, spin: null, stop: null,
    die: null,                    // le dé lancé : makeDie() + { roll, t0 }
    gen: 0,                       // change à chaque partie : les minuteries d'une partie finie ne font rien
    busy: false
  };

  var table = $('#table'), tctx = table.getContext('2d'), toastEl = $('#toast');
  var mainBtn = $('#btn-main'), gifBtn = $('#btn-gif'), diceBar = $('#dice-bar'), playBar = $('#play-bar');

  // ---------- Hasard ----------
  function randInt(n) {
    var lim = Math.floor(4294967296 / n) * n, buf = new Uint32Array(1);
    do { crypto.getRandomValues(buf); } while (buf[0] >= lim);
    return buf[0] % n;
  }
  function rnd(a, b) { return a + Math.random() * (b - a); }
  function mod(x, m) { return ((x % m) + m) % m; }
  function clamp01(x) { return x < 0 ? 0 : x > 1 ? 1 : x; }
  function now() { return performance.now() / 1000; }

  // ---------- Les gages ----------
  function listsOf(f) {
    if (f.tous) return { tous: f.tous };
    return { lui: f.lui || [], elle: f.elle || [] };
  }
  function playable(list) { return (list || []).filter(function (g) { return g && g.nom; }).length >= 2; }
  function familyReady(f) {
    var L = listsOf(f);
    return Object.keys(L).some(function (k) { return playable(L[k]); });
  }
  // la phrase du résultat : « 12 fessées », « 45 secondes de massage du dos »
  function phrase(g, n) {
    if (g.sorte === 'duree') return longDuration(n) + ' ' + (g.suite || g.nom.toLowerCase());
    return n + ' ' + (n > 1 ? (g.plusieurs || g.nom.toLowerCase()) : (g.un || g.nom.toLowerCase()));
  }
  function unit(g) { return g.sorte === 'duree' ? 'secondes' : 'fois'; }
  // 45 → « 45 secondes », 60 → « 1 minute », 90 → « 1 minute 30 », 120 → « 2 minutes »
  function longDuration(n) {
    if (n < 60) return n + (n > 1 ? ' secondes' : ' seconde');
    var m = Math.floor(n / 60), r = n % 60;
    return m + (m > 1 ? ' minutes' : ' minute') + (r ? ' ' + r : '');
  }
  // sur la face du dé : « 45 s », « 1 min », « 1m30 »
  function shortDuration(n) {
    if (n < 60) return n + ' s';
    var m = Math.floor(n / 60), r = n % 60;
    return r ? m + 'm' + (r < 10 ? '0' : '') + r : m + ' min';
  }
  // Un dé de gages-data.js : un nombre N (faces de 1 à N) ou une liste de valeurs.
  function makeDie(spec, g, color) {
    var values = [], shape = 0;
    if (Array.isArray(spec)) values = spec.filter(function (v) { return v > 0; });
    else { shape = spec; for (var v = 1; v <= spec; v++) values.push(v); }
    return {
      values: values, shape: shape, color: color,
      text: g.sorte === 'duree' && !shape ? shortDuration : String
    };
  }

  // ---------- Écran 1 : la famille ----------
  var ICONS = {
    sensuel: '<svg viewBox="0 0 24 24"><path d="M12 20s-7.5-4.6-7.5-10A4.3 4.3 0 0112 7.4 4.3 4.3 0 0119.5 10c0 5.4-7.5 10-7.5 10z"/></svg>',
    sadique: '<svg viewBox="0 0 24 24"><path d="M13 3L5 14h6l-1 7 8-11h-6z"/></svg>',
    sexuel: '<svg viewBox="0 0 24 24"><path d="M12 3c2.5 3.5 6 5.6 6 10a6 6 0 01-12 0c0-2.7 1.6-4.5 3-6 .3 2 1.3 3 2.5 3.4C11 8 11.3 5.3 12 3z"/></svg>'
  };
  var famList = $('#family-list');
  FAMILIES.forEach(function (f) {
    var T = THEMES[f.id] || FALLBACK, ready = familyReady(f), b = document.createElement('button');
    b.type = 'button';
    b.className = 'pick-card';
    b.disabled = !ready;
    b.innerHTML = '<span class="pick-icon" style="--c1:' + T.icon[0] + ';--c2:' + T.icon[1] + '">' + (ICONS[f.id] || ICONS.sexuel) + '</span>' +
      '<span class="pick-text"><span class="pick-name"></span><span class="pick-desc"></span></span>' +
      (ready ? '' : '<span class="pick-badge">Bientôt</span>');
    b.querySelector('.pick-name').textContent = f.nom;
    b.querySelector('.pick-desc').textContent = f.desc || '';
    b.addEventListener('click', function () { chooseFamily(f); });
    famList.appendChild(b);
  });

  function chooseFamily(f) {
    state.fam = f;
    state.theme = THEMES[f.id] || FALLBACK;
    var L = listsOf(f);
    if (L.tous) { startGame('tous'); return; }          // famille commune : pas de choix lui / elle
    $('#who-title').textContent = f.nom;
    ['lui', 'elle'].forEach(function (w) {
      var ok = playable(L[w]), btn = document.querySelector('[data-who="' + w + '"]');
      btn.disabled = !ok;
      $('#who-' + w + '-desc').textContent = ok ? L[w].length + ' gages sur la roue' : 'Bientôt';
    });
    show('who');
  }
  Array.prototype.forEach.call(document.querySelectorAll('[data-who]'), function (b) {
    b.addEventListener('click', function () { startGame(b.getAttribute('data-who')); });
  });

  // ---------- Navigation ----------
  function show(screen) {
    state.screen = screen;
    $('#screen-family').hidden = screen !== 'family';
    $('#screen-who').hidden = screen !== 'who';
    table.hidden = screen !== 'game';
    $('#bottom-bars').hidden = screen !== 'game';
    $('#btn-back').setAttribute('aria-label', screen === 'family' ? 'Retour à l’accueil' : 'Retour');
    layout();
  }
  $('#btn-back').addEventListener('click', function () {
    if (state.busy) return;
    if (state.screen === 'game') {
      state.gen++;                                        // arrête la partie en cours
      if (state.who === 'tous') show('family'); else show('who');
    } else if (state.screen === 'who') show('family');
    else location.href = '../../index.html';
  });

  // ---------- La roue ----------
  function colorAt(i, n) {
    var c = i % 6;
    return i === n - 1 && n > 1 && c === 0 ? 2 : c;
  }
  // taille du texte de chaque part (il doit tenir en longueur et en hauteur)
  function buildWheel(list) {
    var n = list.length, a = Math.PI * 2 / n, m = document.createElement('canvas').getContext('2d');
    var room = R - 100, hMax = Math.min(44, 2 * R * 0.6 * Math.sin(a / 2) * 0.8);
    var W = list.map(function (g, i) {
      var c = colorAt(i, n), fs = hMax, shown = g.nom;
      m.font = '700 ' + fs + 'px ' + FONT;
      var w = m.measureText(shown).width;
      if (w > room) { fs = Math.max(13, fs * room / w); m.font = '700 ' + fs + 'px ' + FONT; }
      while (m.measureText(shown).width > room && shown.length > 2) shown = shown.slice(0, -2).trim() + '…';
      for (;;) {
        var inner = R - 24 - m.measureText(shown).width;
        if (fs <= 13 || fs <= 2 * inner * Math.sin(a / 2) * 0.86) break;
        fs -= 1;
        m.font = '700 ' + fs + 'px ' + FONT;
      }
      return { gage: g, shown: shown, fs: fs, fill: state.theme.pal[c][0], ink: state.theme.pal[c][1] };
    });
    // même taille de texte sur toutes les parts (celle de la plus serrée), pour une roue régulière
    var fsMin = Math.min.apply(null, W.map(function (w) { return w.fs; }));
    W.forEach(function (w) { w.fs = fsMin; });
    return W;
  }
  function spinAngle(t) {
    var s = state.spin;
    return t < ACC ? s.a0 + SPEED * t * t / (2 * ACC) : s.a0 + SPEED * ACC / 2 + SPEED * (t - ACC);
  }
  // freinage « ease-out » cubique qui finit dans la part tirée au sort (à 20–80 % de sa largeur)
  function planStop(a0, w) {
    var n = state.wheel.length, a = Math.PI * 2 / n, idx = randInt(n), u = 0.2 + 0.6 * Math.random();
    var target = -Math.PI / 2 - (idx + u) * a;
    var d0 = w * BRAKE / 3, delta = d0 + mod(target - (a0 + d0), Math.PI * 2);
    return { a0: a0, w: w, delta: delta, dur: 3 * delta / w, idx: idx };
  }
  function stopAngle(st, t) {
    var k = clamp01(t / st.dur);
    return st.a0 + st.delta * (1 - Math.pow(1 - k, 3));
  }

  // ---------- Le dé ----------
  function makeRoll(values) {
    var seq = [];
    for (var k = 0; k < 24; k++) seq.push(values[randInt(values.length)]);
    var d = {
      value: values[randInt(values.length)], seq: seq,
      x: DIE_X + rnd(-12, 12), y: DIE_Y + rnd(-8, 8), size: DIE_SIZE,
      sx: rnd(250, 750), sy: S + DIE_SIZE + rnd(40, 160),
      rot: rnd(-0.16, 0.16), spin: (Math.random() < 0.5 ? -1 : 1) * rnd(5, 9),
      dur: rnd(1.1, 1.35), hops: rnd(2.2, 3.2)
    };
    d.end = d.dur;
    return d;
  }

  // ---------- Dessin ----------
  // p : { angle, win, glow (0→1), fade (0 : roue, 1 : gage), hint (texte « choisis un dé »),
  //       die: { values, shape, color, text, roll } | null, rt (temps du lancer) }
  function drawScene(c, px, p) {
    var T = state.theme, W = state.wheel;
    c.save();
    c.scale(px / S, px / S);
    var bg = c.createRadialGradient(CX, 440, 80, CX, 500, S * 0.78);
    bg.addColorStop(0, T.bg[0]);
    bg.addColorStop(1, T.bg[1]);
    c.fillStyle = bg;
    c.fillRect(0, 0, S, S);

    // la roue, qui s'efface en reculant
    var wa = 1 - clamp01(p.fade);
    if (wa > 0) {
      c.save();
      c.globalAlpha = wa;
      var k = 1 - 0.25 * (1 - wa * wa);
      c.translate(CX, CY); c.scale(k, k); c.translate(-CX, -CY);
      drawWheel(c, p.angle, p.win, p.glow);
      c.restore();
    }
    // pour qui, en haut à gauche
    tag(c);

    if (p.fade < 1 && wa === 1 && p.win < 0) {
      c.fillStyle = 'rgba(255,255,255,0.55)';
      c.font = '600 30px ' + FONT;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText('Touche l’écran pour arrêter la roue', CX, 950);
    }

    // le gage tiré, en gros
    var fa = clamp01(p.fade);
    if (fa > 0 && p.win >= 0) {
      var g = W[p.win].gage, e = 1 - Math.pow(1 - fa, 3);
      c.save();
      c.globalAlpha = fa;
      c.translate(CX, 275 + (1 - e) * 60);
      c.scale(0.85 + 0.15 * e, 0.85 + 0.15 * e);
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillStyle = T.accent;
      c.font = '700 30px ' + FONT;
      c.fillText(g.sorte === 'duree' ? 'GAGE · DURÉE' : 'GAGE · NOMBRE DE FOIS', 0, -150);
      var t = fit(c, g.nom, 880, 110, 84, 1, 800);
      if (!t.ok) t = fit(c, g.nom, 880, 110, 54, 2, 800);
      c.fillStyle = '#ffffff';
      c.shadowColor = 'rgba(0,0,0,0.45)';
      c.shadowBlur = 24;
      c.font = '800 ' + t.fs + 'px ' + FONT;
      var lh = t.fs * 1.08, y0 = -(t.lines.length - 1) * lh / 2;
      t.lines.forEach(function (l, i) { c.fillText(l, 0, y0 + i * lh); });
      c.restore();

      // en attendant le choix du dé
      if (p.hint && !p.die) {
        c.globalAlpha = fa;
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillStyle = 'rgba(255,255,255,0.85)';
        c.font = '600 40px ' + FONT;
        c.fillText(p.hint, CX, 600);
        c.fillStyle = 'rgba(255,255,255,0.5)';
        c.font = '500 30px ' + FONT;
        c.fillText(g.sorte === 'duree' ? 'Le dé donne la durée' : 'Le dé donne le nombre de fois', CX, 655);
        // une flèche vers les dés
        c.strokeStyle = 'rgba(255,255,255,0.4)';
        c.lineWidth = 6;
        c.lineCap = 'round';
        c.lineJoin = 'round';
        c.beginPath(); c.moveTo(CX, 730); c.lineTo(CX, 880); c.moveTo(CX - 30, 850); c.lineTo(CX, 880); c.lineTo(CX + 30, 850); c.stroke();
        c.globalAlpha = 1;
      }
    }

    // le dé qui roule, puis le résultat
    if (p.die && p.die.roll) {
      var d = p.die.roll, u = clamp01(p.rt / d.dur), ee = 1 - Math.pow(1 - u, 3);
      var x = d.sx + (d.x - d.sx) * ee, y = d.sy + (d.y - d.sy) * ee;
      var lift = Math.abs(Math.sin(Math.PI * d.hops * u)) * Math.pow(1 - u, 1.6);
      var ang = d.rot + d.spin * Math.pow(1 - u, 2);
      var value = u >= 1 ? d.value : d.seq[Math.floor(ee * 22) % d.seq.length];
      c.save();
      c.translate(x + 10 + lift * 40, y + 16 + lift * 60);
      c.scale(1, 0.92);
      var sh = c.createRadialGradient(0, 0, d.size * 0.1, 0, 0, d.size * (0.62 + lift * 0.3));
      sh.addColorStop(0, 'rgba(0,0,0,' + (0.45 - lift * 0.25) + ')');
      sh.addColorStop(1, 'rgba(0,0,0,0)');
      c.fillStyle = sh;
      c.beginPath(); c.arc(0, 0, d.size * (0.62 + lift * 0.3), 0, Math.PI * 2); c.fill();
      c.restore();
      c.save();
      c.translate(x, y - lift * 70);
      c.rotate(ang);
      drawDie(c, p.die, value, d.size * (1 + lift * 0.18));
      c.restore();

      var ra = clamp01((p.rt - d.end) / SHOW);
      if (ra > 0) {
        var text = phrase(W[p.win].gage, d.value);
        c.save();
        c.globalAlpha = ra;
        var r = fit(c, text, 820, 66, 50, 1, 700);
        if (!r.ok) r = fit(c, text, 820, 66, 40, 2, 700);
        var bh = r.lines.length > 1 ? 170 : 110, by = 900 - bh / 2 + (1 - ra) * 30;
        c.font = '700 ' + r.fs + 'px ' + FONT;
        var bw = Math.max(420, Math.max.apply(null, r.lines.map(function (l) { return c.measureText(l).width; })) + 100);
        c.fillStyle = T.accent;
        c.shadowColor = 'rgba(0,0,0,0.4)';
        c.shadowBlur = 30;
        roundRect(c, CX - bw / 2, by, bw, bh, Math.min(bh / 2, 55)); c.fill();
        c.shadowBlur = 0;
        c.strokeStyle = 'rgba(255,255,255,0.85)';
        c.lineWidth = 4;
        c.stroke();
        c.fillStyle = '#ffffff';
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        var lh2 = r.fs * 1.12, y2 = by + bh / 2 - (r.lines.length - 1) * lh2 / 2;
        r.lines.forEach(function (l, i) { c.fillText(l, CX, y2 + i * lh2 + 2); });
        c.restore();
      }
    }
    c.restore();
  }

  // famille · pour qui (avec son symbole)
  function tag(c) {
    var label = state.fam ? state.fam.nom + (state.who === 'lui' ? ' · pour lui' : state.who === 'elle' ? ' · pour elle' : '') : '';
    c.save();
    c.font = '700 30px ' + FONT;
    var w = c.measureText(label).width + 104;
    c.fillStyle = 'rgba(0,0,0,0.35)';
    roundRect(c, 28, 26, w, 62, 31); c.fill();
    c.strokeStyle = c.fillStyle = '#ffffff';
    c.lineWidth = 4.5;
    c.lineCap = 'round';
    c.lineJoin = 'round';
    symbol(c, state.who, 72, 57);
    c.textAlign = 'left';
    c.textBaseline = 'middle';
    c.fillText(label, 108, 58);
    c.restore();
  }
  function symbol(c, who, x, y) {
    c.beginPath();
    if (who === 'lui') {
      c.arc(x - 4, y + 4, 11, 0, Math.PI * 2);
      c.moveTo(x + 4, y - 4); c.lineTo(x + 15, y - 15);
      c.moveTo(x + 5, y - 15); c.lineTo(x + 15, y - 15); c.lineTo(x + 15, y - 5);
      c.stroke();
    } else if (who === 'elle') {
      c.arc(x, y - 6, 11, 0, Math.PI * 2);
      c.moveTo(x, y + 5); c.lineTo(x, y + 20);
      c.moveTo(x - 7, y + 13); c.lineTo(x + 7, y + 13);
      c.stroke();
    } else {
      c.moveTo(x, y + 14);
      c.bezierCurveTo(x - 22, y, x - 14, y - 18, x, y - 8);
      c.bezierCurveTo(x + 14, y - 18, x + 22, y, x, y + 14);
      c.fill();
    }
  }

  function drawWheel(c, angle, win, h) {
    var W = state.wheel, n = W.length, a = Math.PI * 2 / n;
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
      c.fillText(W[i].shown, R - 24, 1);
      c.restore();
    }
    if (h > 0 && win >= 0) {
      c.fillStyle = 'rgba(10,6,12,' + 0.6 * h + ')';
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

    var hub = c.createRadialGradient(CX - 15, CY - 15, 5, CX, CY, 60);
    hub.addColorStop(0, '#fff1c4');
    hub.addColorStop(1, '#a8742a');
    c.fillStyle = hub;
    c.beginPath(); c.arc(CX, CY, 54, 0, Math.PI * 2); c.fill();
    c.fillStyle = state.theme.bg[1];
    c.beginPath(); c.arc(CX, CY, 19, 0, Math.PI * 2); c.fill();

    // pointeur : il bascule quand une séparation passe dessous
    var phi = mod(-Math.PI / 2 - angle, Math.PI * 2), f = phi / a - Math.floor(phi / a);
    var kick = Math.max(0, (f - 0.72) / 0.28);
    c.save();
    c.translate(CX, CY - R - 42);
    c.rotate(-0.42 * kick * kick);
    c.fillStyle = 'rgba(0,0,0,0.35)';
    c.beginPath(); c.moveTo(-22, 4); c.lineTo(26, 4); c.lineTo(4, 92); c.closePath(); c.fill();
    var pg = c.createLinearGradient(-24, 0, 24, 0);
    pg.addColorStop(0, '#ffffff');
    pg.addColorStop(1, '#d8d8e0');
    c.fillStyle = pg;
    c.beginPath(); c.moveTo(-24, 0); c.lineTo(24, 0); c.lineTo(0, 88); c.closePath(); c.fill();
    c.fillStyle = '#f8dc8c';
    c.beginPath(); c.arc(0, 0, 18, 0, Math.PI * 2); c.fill();
    c.restore();
  }

  // Coupe un texte en lignes (au plus maxLines) à la plus grande taille possible entre maxFs et minFs.
  function fit(c, text, maxW, maxFs, minFs, maxLines, weight) {
    var words = String(text).split(/\s+/), best = null;
    for (var fs = maxFs; fs >= minFs; fs -= 2) {
      c.font = weight + ' ' + fs + 'px ' + FONT;
      var lines = [], cur = '';
      for (var i = 0; i < words.length; i++) {
        var t = cur ? cur + ' ' + words[i] : words[i];
        if (cur && c.measureText(t).width > maxW) { lines.push(cur); cur = words[i]; } else cur = t;
      }
      lines.push(cur);
      var wide = lines.some(function (l) { return c.measureText(l).width > maxW; });
      best = { lines: lines, fs: fs };
      if (lines.length <= maxLines && !wide) { best.ok = true; return best; }
    }
    // trop long même au minimum : on réduit encore pour que ça tienne
    c.font = weight + ' ' + minFs + 'px ' + FONT;
    var mw = Math.max.apply(null, best.lines.map(function (l) { return c.measureText(l).width; }));
    best.fs = Math.max(16, minFs * Math.min(1, maxW / mw));
    return best;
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
  function path(c, pts) {
    c.beginPath();
    pts.forEach(function (q, i) { if (i) c.lineTo(q[0], q[1]); else c.moveTo(q[0], q[1]); });
    c.closePath();
  }
  function lines(c, pairs) {
    c.beginPath();
    pairs.forEach(function (q) { c.moveTo(q[0][0], q[0][1]); c.lineTo(q[1][0], q[1][1]); });
    c.stroke();
  }
  function poly(n, r, a0) {
    var pts = [];
    for (var i = 0; i < n; i++) { var a = a0 + i * Math.PI * 2 / n; pts.push([Math.cos(a) * r, Math.sin(a) * r]); }
    return pts;
  }
  // Un dé centré en (0, 0), de taille s : d10 en losange, d20 en hexagone, les autres en boule.
  function drawDie(c, die, value, s) {
    var faces = die.shape, C = die.color, h = s / 2, textY = 0, textR = h * 0.56;
    var g = c.createLinearGradient(-h, -h, h, h);
    g.addColorStop(0, C.hi);
    g.addColorStop(1, C.lo);
    c.fillStyle = g;
    c.strokeStyle = C.edge;
    c.lineWidth = Math.max(1.5, s * 0.012);
    c.lineJoin = 'round';
    if (faces === 10) {
      var out = [[0, -h * 1.08], [h * 0.98, -h * 0.18], [h * 0.98, h * 0.3], [0, h * 1.08], [-h * 0.98, h * 0.3], [-h * 0.98, -h * 0.18]];
      var face = [[0, -h * 1.08], [h * 0.62, h * 0.08], [0, h * 0.62], [-h * 0.62, h * 0.08]];
      path(c, out); c.fill(); c.stroke();
      path(c, face); c.stroke();
      lines(c, [[face[1], out[2]], [face[3], out[4]], [face[2], out[3]]]);
      textY = -h * 0.06; textR = h * 0.46;
    } else if (faces === 20) {
      var o20 = poly(6, h * 1.06, -Math.PI / 2), tri = poly(3, h * 0.74, -Math.PI / 2);
      path(c, o20); c.fill(); c.stroke();
      path(c, tri); c.stroke();
      lines(c, [[tri[0], o20[1]], [tri[0], o20[5]], [tri[1], o20[1]], [tri[1], o20[2]], [tri[1], o20[3]], [tri[2], o20[3]], [tri[2], o20[4]], [tri[2], o20[5]]]);
      textY = h * 0.14; textR = h * 0.42;
    } else {
      c.beginPath(); c.arc(0, 0, h * 1.02, 0, Math.PI * 2); c.fill(); c.stroke();
      c.beginPath(); c.arc(0, 0, h * 0.66, 0, Math.PI * 2); c.stroke();
      var gl = c.createRadialGradient(-h * 0.4, -h * 0.45, 0, -h * 0.4, -h * 0.45, h * 0.6);
      gl.addColorStop(0, 'rgba(255,255,255,0.55)');
      gl.addColorStop(1, 'rgba(255,255,255,0)');
      c.fillStyle = gl;
      c.beginPath(); c.arc(0, 0, h * 1.02, 0, Math.PI * 2); c.fill();
    }
    var txt = value ? die.text(value) : '?';
    c.fillStyle = C.ink;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    var fs = s * (txt.length > 2 ? 0.3 : txt.length > 1 ? 0.36 : 0.42);
    c.font = '700 ' + fs + 'px ' + FONT;
    var tw = c.measureText(txt).width;
    if (tw > textR * 1.7) { fs *= textR * 1.7 / tw; c.font = '700 ' + fs + 'px ' + FONT; tw = c.measureText(txt).width; }
    c.fillText(txt, 0, textY + fs * 0.04);
    if (faces && (value === 6 || value === 9)) c.fillRect(-tw * 0.4, textY + fs * 0.46, tw * 0.8, Math.max(2, fs * 0.07));
    if (faces && faces !== 10 && faces !== 20) {
      c.font = '600 ' + s * 0.09 + 'px ' + FONT;
      c.globalAlpha = 0.7;
      c.fillText('d' + faces, 0, h * 0.5);
      c.globalAlpha = 1;
    }
  }

  // ---------- La partie ----------
  function startGame(who) {
    var L = listsOf(state.fam), list = (L[who] || []).filter(function (g) { return g && g.nom; }).slice(0, MAX_ITEMS);
    if (list.length < 2) return;
    state.who = who;
    state.list = list;
    state.wheel = buildWheel(list);
    state.angle = -Math.PI / 2 - Math.PI / list.length;
    spin();                                               // la roue part avant le premier dessin
    show('game');
  }
  // la roue repart (à l'arrivée sur l'écran, et avec « Relancer »)
  function spin() {
    var gen = ++state.gen;
    state.spin = { t0: now(), a0: state.angle };
    state.stop = null;
    state.die = null;
    state.phase = 'spin';
    syncPlay();
    setTimeout(function () { if (gen === state.gen) syncPlay(); }, ACC * 1000 + 20);   // « Arrêter » après l'élan
    requestAnimationFrame(tick);
  }
  function stopWheel() {
    if (state.phase !== 'spin') return;
    var t = now() - state.spin.t0;
    if (t < ACC) return;
    var gen = state.gen;
    state.stop = planStop(spinAngle(t), SPEED);
    state.stop.t0 = now();
    state.phase = 'stop';
    syncPlay();
    setTimeout(function () {
      if (gen !== state.gen) return;
      state.angle = mod(state.stop.a0 + state.stop.delta, Math.PI * 2);
      state.phase = 'pick';
      buildDiceBar();
      syncPlay();
    }, (state.stop.dur + GLOW + FADE) * 1000 + 30);
  }
  function rollDie(die) {
    if (state.phase !== 'pick') return;
    var gen = state.gen;
    state.die = die;
    die.roll = makeRoll(die.values);
    die.t0 = now();
    state.phase = 'roll';
    syncPlay();
    requestAnimationFrame(tick);
    setTimeout(function () {
      if (gen !== state.gen) return;
      state.phase = 'done';
      syncPlay();
    }, (state.die.roll.end + SHOW) * 1000 + 30);
  }

  mainBtn.addEventListener('click', function () {
    if (state.busy) return;
    if (state.phase === 'spin') stopWheel();
    else if (state.phase === 'done') spin();
  });
  table.addEventListener('click', function () { if (!state.busy) stopWheel(); });

  function buildDiceBar() {
    var g = state.wheel[state.stop.idx].gage, specs = (g.des || []).slice(0, 5), solo = specs.length === 1;
    diceBar.innerHTML = '';
    specs.forEach(function (spec, i) {
      var die = makeDie(spec, g, DIE_COLORS[i % DIE_COLORS.length]);
      if (!die.values.length) return;
      var b = document.createElement('button'), cv = document.createElement('canvas'), lab = document.createElement('span');
      var dpr = Math.min(3, window.devicePixelRatio || 1);
      b.type = 'button';
      b.className = 'die-chip' + (solo ? ' die-chip--solo' : '');
      b.style.animationDelay = i * 0.06 + 's';
      b.setAttribute('aria-label', solo ? 'Lancer le dé' : 'Dé de ' + spec + ' (' + unit(g) + ')');
      cv.width = cv.height = Math.round(40 * dpr);
      var cc = cv.getContext('2d');
      cc.translate(cv.width / 2, cv.height / 2);
      drawDie(cc, die, die.shape || 0, cv.width * 0.8);    // dé à valeurs : « ? » sur l'icône
      lab.textContent = solo ? 'Lancer le dé' : unit(g);
      b.appendChild(cv);
      b.appendChild(lab);
      b.addEventListener('click', function () { rollDie(die); });
      diceBar.appendChild(b);
    });
  }

  // les paramètres de dessin à un instant donné de la partie
  function frameAt(t) {
    var st = state.stop;
    if (state.phase === 'spin') return { angle: spinAngle(t - state.spin.t0), win: -1, glow: 0, fade: 0 };
    var ts = t - st.t0, p = {
      angle: stopAngle(st, ts), win: st.idx,
      glow: clamp01((ts - st.dur) / GLOW), fade: clamp01((ts - st.dur - GLOW) / FADE),
      hint: (state.wheel[st.idx].gage.des || []).length > 1 ? 'Choisis un dé' : 'Lance le dé'
    };
    if (state.die) { p.die = state.die; p.rt = t - state.die.t0; }
    return p;
  }
  function tick() {
    if (state.screen !== 'game') return;
    paint();
    var ph = state.phase;
    if (ph === 'spin' || ph === 'stop' || ph === 'roll') requestAnimationFrame(tick);
  }
  function paint() {
    if (table.hidden || !state.wheel || !state.spin) return;
    tctx.setTransform(1, 0, 0, 1, 0, 0);
    drawScene(tctx, table.width, frameAt(now()));
  }
  function syncPlay() {
    var p = state.phase, ready = p === 'spin' && now() - state.spin.t0 >= ACC;
    playBar.hidden = p === 'pick';
    diceBar.hidden = p !== 'pick';
    mainBtn.textContent = p === 'spin' ? 'Arrêter la roue' : p === 'stop' ? 'Elle ralentit…' : p === 'roll' ? 'Le dé roule…' : 'Relancer';
    mainBtn.disabled = state.busy || p === 'stop' || p === 'roll' || (p === 'spin' && !ready);
    gifBtn.disabled = state.busy || p !== 'done';
    paint();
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
    paint();
  }
  window.addEventListener('resize', layout);
  window.addEventListener('orientationchange', function () { setTimeout(layout, 250); });

  // ---------- GIF ----------
  // Du 2e appui (l'arrêt de la roue) jusqu'au résultat : freinage, gage, lancer du dé, pause.
  // Le temps passé à choisir le dé est remplacé par une courte pause.
  var worker = null, gifLabel = $('#gif-label');
  gifBtn.addEventListener('click', function () {
    if (state.busy || state.phase !== 'done') return;
    state.busy = true;
    syncPlay();
    gifLabel.textContent = 'GIF… 0 %';
    var st = state.stop, die = state.die, cv = document.createElement('canvas'), cc = cv.getContext('2d');
    cv.width = cv.height = GIF_SIZE;
    var plan = [], i, n1 = Math.ceil((st.dur + GLOW + FADE) * GIF_FPS), n2 = Math.ceil((die.roll.end + SHOW) * GIF_FPS);
    function base(ts) {
      return { angle: stopAngle(st, ts), win: st.idx, glow: clamp01((ts - st.dur) / GLOW), fade: clamp01((ts - st.dur - GLOW) / FADE) };
    }
    for (i = 0; i <= n1; i++) plan.push({ p: base(Math.min(i / GIF_FPS, st.dur + GLOW + FADE)), d: GIF_DELAY });
    plan[plan.length - 1].d = Math.round(GIF_PAUSE * 100);                   // le gage seul, un instant
    for (i = 0; i <= n2; i++) {
      var p = base(st.dur + GLOW + FADE);
      p.die = die;
      p.rt = Math.min(i / GIF_FPS, die.roll.end + SHOW);
      plan.push({ p: p, d: GIF_DELAY });
    }
    plan[plan.length - 1].d = Math.round(GIF_HOLD * 100);                    // le résultat, puis on boucle
    var frames = [], delays = [], k = 0;
    (function batch() {
      var end = Math.min(plan.length, k + 10);
      for (; k < end; k++) {
        cc.setTransform(1, 0, 0, 1, 0, 0);
        drawScene(cc, GIF_SIZE, plan[k].p);
        frames.push(cc.getImageData(0, 0, GIF_SIZE, GIF_SIZE).data.buffer);
        delays.push(plan[k].d);
      }
      if (k < plan.length) { gifLabel.textContent = 'GIF… ' + Math.round(k / plan.length * 20) + ' %'; setTimeout(batch, 0); return; }
      encode(frames, delays);
    })();
  });
  function encode(frames, delays) {
    if (!worker) worker = new Worker('../gif/gif-worker.js');
    worker.onmessage = function (e) {
      var m = e.data;
      if (m.type === 'progress') { gifLabel.textContent = 'GIF… ' + Math.round(20 + m.p * 80) + ' %'; return; }
      finish();
      if (m.type === 'done') showResult(new Blob([m.buffer], { type: 'image/gif' }));
      else toast('Export impossible');
    };
    worker.onerror = function () { finish(); toast('Export impossible'); };
    worker.postMessage({ frames: frames, delays: delays, w: GIF_SIZE, h: GIF_SIZE, delay: GIF_DELAY, maxBytes: MAX_BYTES, gray: false }, frames);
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
    var name = 'gage-' + timestamp() + '.gif';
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

  show('family');
})();
