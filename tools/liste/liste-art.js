/* Liste Maker : dessin de la liste dans sa frise codée. 100 % local.
 * 1080 px de large (listes, semaine) ou 1920 px (calendrier du mois, en paysage).
 * Réutilise les thèmes, les polices et la mise en ligne du Story Maker (../story/letter.js).
 *
 * data : {
 *   kind: 'q' (questions, réponse libre) | 'c' (cases à cocher) | 'n' (notes de 0 à 5)
 *       | 'w' (la semaine : des cases à cocher par jour) | 'm' (le mois : une case par jour),
 *   icon: 'flame' | 'heart' | 'red' | 'green' (notes), frame: 'mosaic' | 'pearl',
 *   theme, font, title,
 *   items: [texte] (q, c, n) ; days: [[texte] × 7] (w) ou [texte × jours du mois] (m) ; month: 'AAAA-MM' (m)
 *   answers: null (liste vierge) | [texte | booléen | note (-1 : pas de note)] (q, c, n)
 *            | [[booléen] × 7] (w) | [booléen × jours] (m)
 * }
 */
(function (root) {
  'use strict';

  var L = root.Letter, U = L.util, C = root.ListeCode;
  var W = C.W, M = C.MARGIN;
  var PX = M + 58, PCW = W - 2 * PX, TOP = M + 70, BOTTOM = 76;
  // X réduit les images à 4096 px de côté : une liste longue est écrite plus petit pour tenir dans MAX_H
  var MAX_H = 4000, MIN_SCALE = 0.6;
  var MAX_ITEMS = 30, MAX_LEN = 220, MAX_TITLE = 120;

  var KINDS = { q: 'Questions', c: 'Cases à cocher', n: 'Notes de 0 à 5', w: 'La semaine', m: 'Le mois' };
  var DAYS = ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche'];
  var MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
  var MAX_DAY_ITEMS = 8, MAX_DAY_LEN = 90, MAX_MONTH_LEN = 40, WIDE = 1920;
  function parseMonth(s) {
    var m = /^(\d{4})-(\d{2})$/.exec(s || ''), now = new Date();
    var y = m ? +m[1] : now.getFullYear(), mo = m ? +m[2] : now.getMonth() + 1;
    if (mo < 1 || mo > 12 || y < 1900 || y > 2200) { y = now.getFullYear(); mo = now.getMonth() + 1; }
    return {
      y: y, m: mo, days: new Date(y, mo, 0).getDate(), first: (new Date(y, mo - 1, 1).getDay() + 6) % 7,
      key: y + '-' + (mo < 10 ? '0' : '') + mo,
      label: MONTHS[mo - 1].charAt(0).toUpperCase() + MONTHS[mo - 1].slice(1) + ' ' + y
    };
  }
  // la liste a-t-elle au moins un item ?
  function hasItems(d) {
    if (d.kind === 'w') return d.days.some(function (l) { return l.length; });
    if (d.kind === 'm') return d.days.some(Boolean);
    return d.items.length > 0;
  }
  var ICONS = {
    flame: { label: 'Flammes', color: '#ff7a1a', light: '#ffc46b', deep: '#c2410c' },
    heart: { label: 'Cœurs', color: '#e8436b', light: '#f7a3b8', deep: '#a3123b' },
    red: { label: 'Red flags', color: '#e5484d', light: '#f3a3a5', deep: '#9b1c20' },
    green: { label: 'Green flags', color: '#2fa66a', light: '#9ed9b8', deep: '#17643c' }
  };
  var FRAMES = { mosaic: 'Mosaïque', pearl: 'Perles' };
  // teintes de la frise, de la plus sombre à la plus claire ; par défaut, la couleur des ornements.
  // Thèmes sombres : la teinte sombre vient de la couverture (noir et or, bleu marine, cuir).
  var MOSAIC = {
    noir: ['frame', 'orn', 'orn', 'paper'],
    marine: ['frame', 'frame', 'orn', 'paper'],
    cuir: ['frame', 'frame', 'orn', 'paper']
  };
  function mosaic(key, T) {
    var m = MOSAIC[key];
    return m ? m.map(function (k) { return T[k]; }) : T.orn;
  }
  var SITE = 'ducleandre.fr/#answer';   // en bas des listes vierges : mène à Liste Maker

  // ---------- Contenu ↔ octets (ce que porte la frise) ----------
  var KEYS = ['kind', 'theme', 'font', 'icon', 'frame'];
  function clean(s, n) { return String(s || '').replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n); }
  function pack(d) {
    var lines = KEYS.map(function (k) { return d[k] || ''; });
    lines.push(clean(d.title, MAX_TITLE));
    if (d.kind === 'w') {        // une ligne par jour, items séparés par U+001F
      for (var k = 0; k < 7; k++) lines.push((d.days[k] || []).map(function (t) { return clean(t, MAX_DAY_LEN); }).filter(Boolean).join('\u001f'));
    } else if (d.kind === 'm') { // le mois, puis une ligne par jour (vide : pas d'item)
      var pm = parseMonth(d.month);
      lines.push(pm.key);
      for (var j = 0; j < pm.days; j++) lines.push(clean(d.days[j], MAX_MONTH_LEN));
    } else d.items.forEach(function (t) { lines.push(clean(t, MAX_LEN)); });
    var raw = new TextEncoder().encode(lines.join('\n'));
    if (typeof CompressionStream === 'undefined') return Promise.resolve({ bytes: raw, flags: 0 });
    return streamBytes(raw, new CompressionStream('deflate-raw')).then(function (z) {
      return z.length < raw.length ? { bytes: z, flags: 1 } : { bytes: raw, flags: 0 };
    }).catch(function () { return { bytes: raw, flags: 0 }; });
  }
  function unpack(res) {
    var p = res.flags & 1 ? streamBytes(res.payload, new DecompressionStream('deflate-raw')) : Promise.resolve(res.payload);
    return p.then(function (raw) {
      var lines = new TextDecoder().decode(raw).split('\n'), d = {};
      KEYS.forEach(function (k, i) { d[k] = lines[i] || ''; });
      if (!KINDS[d.kind]) throw new Error('liste');
      if (!L.THEMES[d.theme]) d.theme = 'rose';
      if (!L.FONTS[d.font]) d.font = 'garamond';
      if (!ICONS[d.icon]) d.icon = 'flame';
      if (!FRAMES[d.frame]) d.frame = 'mosaic';
      d.title = lines[5] || '';
      d.items = lines.slice(6);
      if (d.kind === 'w') {
        d.days = [];
        for (var k = 0; k < 7; k++) d.days.push((d.items[k] || '').split('\u001f').filter(Boolean));
        d.items = [];
      } else if (d.kind === 'm') {
        var pm = parseMonth(d.items[0]);
        d.month = pm.key;
        d.days = [];
        for (var j = 0; j < pm.days; j++) d.days.push(d.items[j + 1] || '');
        d.items = [];
      }
      return d;
    });
  }
  function streamBytes(bytes, tr) {
    var w = tr.writable.getWriter();
    w.write(bytes); w.close();
    return new Response(tr.readable).arrayBuffer().then(function (b) { return new Uint8Array(b); });
  }

  // ---------- Mise en page ----------
  // code : { bytes, flags } (pack) ; renvoie { width, height }
  function render(canvas, d, code) {
    var T = L.THEMES[d.theme] || L.THEMES.rose, F = L.FONTS[d.font] || L.FONTS.garamond, P = L.FONTS.plume;
    var I = ICONS[d.icon] || ICONS.flame, kind = d.kind, ans = d.answers;
    var body = 36 * F.size, LH = Math.round(body * 1.42), titleSize = 60 * F.size, titleLH = Math.round(titleSize * 1.15);
    var hand = 38 * P.size, handLH = Math.round(hand * 1.25);
    var m = canvas.getContext('2d');

    // mise en page à l'échelle s : coordonnées locales (0, 0 = haut gauche du contenu), colonne de PCW / s
    function layout(s) {
    var X0 = 0, CW = PCW / s, ops = [], y = 0;

    // titre centré + filet
    var title = U.typo(clean(d.title, MAX_TITLE));
    if (title) {
      m.font = U.font(F, titleSize, F.title);
      U.wrap(m, U.words(title), function () { return CW; }).forEach(function (line) {
        var ly = y + titleSize * 0.92, lx = X0 + (CW - line.width) / 2;
        ops.push(function (c) { c.font = U.font(F, titleSize, F.title); c.fillStyle = T.ink; U.drawLine(c, line, lx, ly, false); });
        y += titleLH;
      });
      var ry = y + 26;
      ops.push(function (c) { rule(c, T, CW / 2, ry); });
      y = ry + 50;
    } else y += 10;

    var items = d.items.length ? d.items : [''];
    var numW = 0;
    if (kind !== 'c') { m.font = U.font(F, body, F.title); numW = Math.ceil(m.measureText(items.length + '.').width) + 18; }
    var box = Math.round(body * 0.92), iconS = 62, iconGap = 28;

    items.forEach(function (raw, idx) {
      var text = U.typo(clean(raw, MAX_LEN)), a = ans ? ans[idx] : null;
      var tx = X0 + (kind === 'c' ? box + 24 : numW), tw = X0 + CW - tx, y0 = y;
      m.font = U.font(F, body);
      var lines = text ? U.wrap(m, U.words(text), function () { return tw; }) : [];
      if (!text) {
        var py = y + body;
        ops.push(function (c) { c.font = U.font(F, body, F.weight, true); c.fillStyle = U.alpha(T.ink, 0.35); c.fillText('Vos items apparaîtront ici…', tx, py); });
        lines = [null];
      }
      // repère : numéro ou case
      if (kind === 'c') {
        var bx = X0, by = y + body - box * 0.86, checked = !!a;
        ops.push(function (c) { checkbox(c, T, bx, by, box, checked); });
      } else {
        var num = (idx + 1) + '.', ny = y + body;
        ops.push(function (c) { c.font = U.font(F, body, F.title); c.fillStyle = T.orn; c.fillText(num, X0, ny); });
      }
      lines.forEach(function (ln, i) {
        if (!ln) return;
        var ly = y + i * LH + body;
        ops.push(function (c) { c.font = U.font(F, body); c.fillStyle = T.ink; U.drawLine(c, ln, tx, ly, false); });
      });
      y += lines.length * LH;

      if (kind === 'q') {
        // réponse manuscrite sur des lignes, ou une ligne vide à remplir
        m.font = U.font(P, hand, P.weight);
        var answer = typeof a === 'string' ? U.typo(clean(a, 400)) : '';
        var al = answer ? U.wrap(m, U.words(answer), function () { return tw; }) : [null];
        al.forEach(function (ln) {
          var base = y + handLH * 0.82, lineY = y + handLH + 2;
          ops.push(function (c) {
            c.strokeStyle = U.alpha(T.orn, 0.45);
            c.lineWidth = 1.6;
            c.setLineDash([2, 7]);
            c.beginPath(); c.moveTo(tx, lineY); c.lineTo(X0 + CW, lineY); c.stroke();
            c.setLineDash([]);
            if (ln) { c.font = U.font(P, hand, P.weight); c.fillStyle = U.mix(T.orn, T.ink, 0.25); U.drawLine(c, ln, tx + 6, base, false); }
          });
          y += handLH + 8;
        });
      } else if (kind === 'n') {
        var iy = y + 12, val = typeof a === 'number' ? a : -1;
        for (var k = 0; k <= 5; k++) {
          (function (k, cx) {
            ops.push(function (c) { icon(c, d.icon, I, cx, iy + iconS / 2, iconS, val < 0 ? 0 : k > val ? 0 : k === val ? 2 : 1, T); });
            ops.push(function (c) {
              c.font = U.font(F, 22, k === val ? F.title : F.weight);
              c.fillStyle = k === val ? T.ink : U.alpha(T.ink, 0.5);
              c.textAlign = 'center';
              c.fillText(String(k), cx, iy + iconS + 26);
            });
          })(k, tx + iconS / 2 + k * (iconS + iconGap));
        }
        y = iy + iconS + 36;
      }
      y = Math.max(y, y0 + LH) + (kind === 'c' ? 16 : 30);
    });

    return { ops: ops, h: y - (kind === 'c' ? 16 : 30) };
    }

    // titre centré (+ sous-titre) + filet ; renvoie le y sous le filet
    var subSize = 34 * F.size;
    function addTitle(ops, y, CW, text, sub) {
      if (!text) return y + 10;
      m.font = U.font(F, titleSize, F.title);
      U.wrap(m, U.words(text), function () { return CW; }).forEach(function (line) {
        var ly = y + titleSize * 0.92, lx = (CW - line.width) / 2;
        ops.push(function (c) { c.font = U.font(F, titleSize, F.title); c.fillStyle = T.ink; U.drawLine(c, line, lx, ly, false); });
        y += titleLH;
      });
      if (sub) {
        var sy = y + subSize * 0.9;
        ops.push(function (c) {
          c.font = U.font(F, subSize, F.weight, true); c.fillStyle = U.mix(T.orn, T.ink, 0.3); c.textAlign = 'center';
          c.fillText(sub, CW / 2, sy);
        });
        y += Math.round(subSize * 1.4);
      }
      var ry = y + 26;
      ops.push(function (c) { rule(c, T, CW / 2, ry); });
      return ry + 50;
    }

    // ---- la semaine : 7 cadres, un par jour, avec leurs cases à cocher
    function layoutWeek(s) {
      var CW = PCW / s, ops = [];
      var y = addTitle(ops, 0, CW, U.typo(clean(d.title, MAX_TITLE)));
      var dayS = 30 * F.size, dayH = Math.round(dayS * 1.75), pad = 24;
      var bs = 32 * F.size, bLH = Math.round(bs * 1.38), bx = Math.round(bs * 0.88), tx = pad + bx + 18, tw = CW - tx - pad;
      [0, 1, 2, 3, 4, 5, 6].forEach(function (k) {
        var list = ((d.days || [])[k] || []).map(function (t) { return U.typo(clean(t, MAX_DAY_LEN)); }).filter(Boolean);
        var a = (ans && ans[k]) || [], y0 = y, box = { h: 0 };
        ops.push(function (c) { dayBox(c, T, F, CW, y0, box.h, dayH, DAYS[k], dayS, pad); });
        var yy = y0 + dayH + 12;
        m.font = U.font(F, bs);
        list.forEach(function (t, i) {
          var lines = U.wrap(m, U.words(t), function () { return tw; }), top = yy, checked = !!a[i];
          ops.push(function (c) { checkbox(c, T, pad, top + bs - bx * 0.86, bx, checked); });
          lines.forEach(function (ln, j) {
            var ly = top + j * bLH + bs;
            ops.push(function (c) { c.font = U.font(F, bs); c.fillStyle = T.ink; U.drawLine(c, ln, tx, ly, false); });
          });
          yy += lines.length * bLH + 10;
        });
        if (!list.length) yy += Math.round(bLH * 0.7);
        box.h = yy - y0 + 10;
        y = y0 + box.h + 20;
      });
      return { ops: ops, h: y - 20 };
    }

    // ---- le mois : un calendrier, du lundi au dimanche, une case à cocher par jour
    function layoutMonth() {
      var CW = WIDE - 2 * PX, ops = [], pm = parseMonth(d.month), title = U.typo(clean(d.title, MAX_TITLE));
      var y = title ? addTitle(ops, 0, CW, title, pm.label) : addTitle(ops, 0, CW, pm.label);
      var colW = CW / 7, headS = 26 * F.size, headH = Math.round(headS * 2);
      DAYS.forEach(function (name, k) {
        var hx = k * colW + colW / 2, hy = y + headS;
        ops.push(function (c) {
          c.font = U.font(F, headS, F.title); c.fillStyle = k > 4 ? U.mix(T.orn, T.ink, 0.1) : T.orn; c.textAlign = 'center';
          c.fillText(name, hx, hy);
        });
      });
      y += headH;
      var numS = 28 * F.size, ts = 23 * F.size, tLH = Math.round(ts * 1.28), bx = Math.round(ts * 0.95), pad = 14;
      var tw = colW - 2 * pad - bx - 10, cells = [], need = 1;
      m.font = U.font(F, ts);
      for (var i = 0; i < pm.days; i++) {
        var t = U.typo(clean((d.days || [])[i], MAX_MONTH_LEN));
        var lines = t ? U.wrap(m, U.words(t), function () { return tw; }) : [];
        cells.push(lines);
        need = Math.max(need, lines.length);
      }
      var cellH = Math.max(132, Math.round(pad + numS * 1.25 + 10 + need * tLH + pad));
      var nRows = Math.ceil((pm.first + pm.days) / 7);
      for (var q = 0; q < nRows * 7; q++) {
        (function (q) {
          var col = q % 7, row = Math.floor(q / 7), day = q - pm.first, x = col * colW, cy = y + row * cellH;
          var inMonth = day >= 0 && day < pm.days, lines = inMonth ? cells[day] : [], checked = !!(ans && ans[day]);
          ops.push(function (c) {
            c.fillStyle = inMonth ? (col > 4 ? U.alpha(T.orn, 0.16) : U.alpha('#ffffff', 0.4)) : U.alpha(T.orn, 0.07);
            c.fillRect(x, cy, colW, cellH);
            c.strokeStyle = U.alpha(T.orn, inMonth ? 0.4 : 0.15);
            c.lineWidth = 1.5;
            c.strokeRect(x, cy, colW, cellH);
            if (!inMonth) return;
            c.font = U.font(F, numS, F.title); c.fillStyle = U.mix(T.orn, T.ink, 0.2);
            c.fillText(String(day + 1), x + pad, cy + pad + numS * 0.85);
            if (!lines.length) return;
            var top = cy + pad + numS * 1.25 + 10;
            checkbox(c, T, x + pad, top + ts - bx * 0.86, bx, checked);
            c.font = U.font(F, ts); c.fillStyle = T.ink;
            lines.forEach(function (ln, j) { U.drawLine(c, ln, x + pad + bx + 10, top + j * tLH + ts, false); });
          });
        })(q);
      }
      return { ops: ops, h: y + nRows * cellH };
    }

    var Wd = kind === 'm' ? WIDE : W, cols = Wd / C.CELL;
    var build = kind === 'w' ? layoutWeek : kind === 'm' ? layoutMonth : layout;
    var s = 1, lay = build(1);
    while (kind !== 'm' && TOP + lay.h * s + BOTTOM + M > MAX_H && s > MIN_SCALE) { s = Math.max(MIN_SCALE, s - 0.04); lay = build(s); }
    var contentH = TOP + lay.h * s + BOTTOM + M;
    var H = C.heightFor(code.bytes.length, Math.max(1080, Math.ceil(contentH)), Wd);
    var rows = H / C.CELL, levels = C.encode(code.bytes, code.flags, rows, cols);

    canvas.width = Wd;
    canvas.height = H;
    var c = canvas.getContext('2d');
    c.textBaseline = 'alphabetic';
    C.draw(c, rows, levels, mosaic(d.theme, T), T.paper, d.frame, cols);
    page(c, T, H, Wd);
    // liste plus courte que l'image (format carré minimum) : le contenu est centré en hauteur
    var dy = Math.max(0, Math.round((H - contentH) / 2));
    lay.ops.forEach(function (op) { c.save(); c.translate(PX, TOP + dy); c.scale(s, s); op(c); c.restore(); });
    if (!ans) {
      c.font = U.font(F, 24 * F.size, F.weight, true);
      c.fillStyle = U.alpha(T.orn, 0.8);
      c.textAlign = 'center';
      c.fillText(SITE, Wd / 2, H - M - 34);
    }
    return { width: Wd, height: H };
  }

  // la page : plus claire au centre, coins enluminés
  function page(c, T, H, W) {
    var x = M + 1, w = W - 2 * x, h = H - 2 * x;
    var r = c.createRadialGradient(W / 2, H * 0.4, 40, W / 2, H / 2, Math.max(W, H) * 0.7);
    r.addColorStop(0, U.mix(T.paper, '#ffffff', T.glow != null ? T.glow : 0.45));
    r.addColorStop(0.65, T.paper);
    r.addColorStop(1, U.mix(T.paper, T.frame, 0.16));
    c.fillStyle = r;
    c.fillRect(x, x, w, h);
    var i = M + 16;
    c.strokeStyle = U.alpha(T.orn, 0.5);
    c.lineWidth = 1.1;
    c.strokeRect(i, i, W - 2 * i, H - 2 * i);
    c.strokeStyle = U.alpha(T.orn, 0.75);
    c.fillStyle = U.alpha(T.orn, 0.75);
    c.lineWidth = 1.4;
    c.lineCap = 'round';
    [[i, i, 1, 1], [W - i, i, -1, 1], [i, H - i, 1, -1], [W - i, H - i, -1, -1]].forEach(function (q) {
      c.save(); c.translate(q[0] + 5 * q[2], q[1] + 5 * q[3]); c.scale(q[2], q[3]); U.corner(c, 70); c.restore();
    });
  }

  // un jour de la semaine : cadre arrondi, bandeau avec le nom du jour
  function dayBox(c, T, F, w, y, h, headH, name, size, pad) {
    c.save();
    roundRect(c, 0, y, w, h, 18);
    c.fillStyle = U.alpha('#ffffff', 0.45);
    c.fill();
    c.clip();
    c.fillStyle = U.alpha(T.frame, 0.4);
    c.fillRect(0, y, w, headH);
    c.restore();
    c.strokeStyle = U.alpha(T.orn, 0.5);
    c.lineWidth = 2;
    roundRect(c, 0, y, w, h, 18);
    c.stroke();
    c.font = U.font(F, size, F.title);
    c.fillStyle = U.mix(T.orn, T.ink, 0.25);
    c.fillText(name, pad, y + headH * 0.5 + size * 0.34);
  }

  function rule(c, T, cx, y) {
    c.strokeStyle = T.orn; c.fillStyle = T.orn; c.lineWidth = 1.6;
    c.beginPath(); c.moveTo(cx - 90, y); c.lineTo(cx - 14, y); c.moveTo(cx + 14, y); c.lineTo(cx + 90, y); c.stroke();
    U.diamond(c, cx, y, 7); U.dot(c, cx - 97, y, 2.6); U.dot(c, cx + 97, y, 2.6);
  }

  function checkbox(c, T, x, y, s, checked) {
    c.fillStyle = U.mix(T.paper, '#ffffff', 0.6);
    roundRect(c, x, y, s, s, s * 0.18); c.fill();
    c.strokeStyle = U.mix(T.orn, T.ink, 0.2);
    c.lineWidth = 2.4;
    roundRect(c, x, y, s, s, s * 0.18); c.stroke();
    if (!checked) return;
    // coche tracée à la main, qui déborde un peu de la case
    c.strokeStyle = U.mix(T.orn, T.ink, 0.15);
    c.lineWidth = s * 0.15;
    c.lineCap = 'round';
    c.lineJoin = 'round';
    c.beginPath();
    c.moveTo(x + s * 0.18, y + s * 0.52);
    c.quadraticCurveTo(x + s * 0.32, y + s * 0.62, x + s * 0.42, y + s * 0.84);
    c.quadraticCurveTo(x + s * 0.7, y + s * 0.3, x + s * 1.12, y - s * 0.12);
    c.stroke();
  }

  function roundRect(c, x, y, w, h, r) {
    c.beginPath();
    c.moveTo(x + r, y); c.lineTo(x + w - r, y); c.quadraticCurveTo(x + w, y, x + w, y + r);
    c.lineTo(x + w, y + h - r); c.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    c.lineTo(x + r, y + h); c.quadraticCurveTo(x, y + h, x, y + h - r);
    c.lineTo(x, y + r); c.quadraticCurveTo(x, y, x + r, y);
    c.closePath();
  }

  // ---------- Icônes de note ----------
  // state : 0 contour (vierge), 1 rempli en clair (en dessous de la note), 2 rempli (la note)
  function icon(c, key, I, cx, cy, s, state, T) {
    c.save();
    c.translate(cx, cy);
    c.scale(s / 100, s / 100);
    shape(c, key);
    if (state) {
      c.fillStyle = state === 2 ? I.color : I.light;
      c.fill();
      c.strokeStyle = state === 2 ? I.deep : I.color;
      c.lineWidth = 4;
      c.stroke();
      if (key === 'flame') { // cœur de la flamme
        c.beginPath();
        c.moveTo(0, 40); c.bezierCurveTo(-20, 40, -24, 18, -12, 4); c.bezierCurveTo(-8, 16, 0, 16, 2, 2);
        c.bezierCurveTo(14, 14, 22, 26, 16, 34); c.bezierCurveTo(12, 39, 6, 40, 0, 40); c.closePath();
        c.fillStyle = state === 2 ? '#ffd23f' : '#ffe8a8';
        c.fill();
      }
    } else {
      c.fillStyle = U.alpha(T.paper, 0.6);
      c.fill();
      c.strokeStyle = U.alpha(T.ink, 0.42);
      c.lineWidth = 4.5;
      c.stroke();
    }
    if (key === 'red' || key === 'green') { // le mât
      c.beginPath(); c.moveTo(-30, -46); c.lineTo(-30, 48);
      c.strokeStyle = state ? U.mix(T.ink, '#000000', 0.1) : U.alpha(T.ink, 0.42);
      c.lineWidth = 7; c.lineCap = 'round'; c.stroke();
    }
    c.restore();
  }
  function shape(c, key) {
    c.beginPath();
    if (key === 'heart') {
      c.moveTo(0, 44);
      c.bezierCurveTo(-30, 22, -48, 4, -46, -18);
      c.bezierCurveTo(-44, -40, -16, -46, 0, -24);
      c.bezierCurveTo(16, -46, 44, -40, 46, -18);
      c.bezierCurveTo(48, 4, 30, 22, 0, 44);
    } else if (key === 'flame') {
      c.moveTo(0, 48);
      c.bezierCurveTo(-30, 48, -40, 22, -32, 2);
      c.bezierCurveTo(-26, -14, -14, -18, -12, -34);
      c.bezierCurveTo(-2, -26, 0, -16, -2, -6);
      c.bezierCurveTo(6, -18, 10, -34, 4, -48);
      c.bezierCurveTo(26, -34, 40, -8, 36, 16);
      c.bezierCurveTo(32, 38, 18, 48, 0, 48);
    } else { // drapeau qui ondule
      c.moveTo(-30, -44);
      c.bezierCurveTo(-12, -52, 4, -34, 22, -40);
      c.bezierCurveTo(30, -42, 36, -46, 40, -48);
      c.lineTo(40, 2);
      c.bezierCurveTo(30, 6, 22, 8, 12, 6);
      c.bezierCurveTo(-4, 2, -16, -4, -30, 4);
    }
    c.closePath();
  }

  root.ListeArt = {
    render: render, pack: pack, unpack: unpack, icon: icon, mosaic: mosaic, parseMonth: parseMonth, hasItems: hasItems,
    DAYS: DAYS, MONTHS: MONTHS, MAX_DAY_ITEMS: MAX_DAY_ITEMS, MAX_DAY_LEN: MAX_DAY_LEN, MAX_MONTH_LEN: MAX_MONTH_LEN,
    KINDS: KINDS, ICONS: ICONS, FRAMES: FRAMES, MAX_ITEMS: MAX_ITEMS, MAX_LEN: MAX_LEN, MAX_TITLE: MAX_TITLE
  };
})(this);
