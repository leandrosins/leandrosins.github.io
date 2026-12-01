/* Liste Maker : la frise codée. 100 % local.
 *
 * Le contenu de la liste (titre, items, thème…) est écrit dans le cadre de l'image, sous forme
 * d'une mosaïque de petits carreaux de 4 teintes du thème (2 bits par carreau). Les métadonnées
 * d'une image ne survivent pas à X ni aux captures d'écran ; des carreaux visibles, si.
 *
 * Grille : l'image (1080 px de large) est découpée en cases de CELL px.
 *   - anneau extérieur (1 case) : clair, il isole la frise de ce qui l'entoure (capture d'écran) ;
 *   - frise : les BAND cases suivantes, sur les 4 côtés ;
 *   - aux 4 coins de la frise : un repère 7 × 7 (carré sombre / clair / centre sombre, comme un QR
 *     code) bordé d'une case claire. Le lecteur les cherche pour retrouver la grille, à n'importe
 *     quelle échelle.
 * Données : en-tête + contenu compressé + CRC32, « blanchis » (XOR pseudo-aléatoire : la mosaïque
 * paraît uniforme), découpés en blocs Reed-Solomon (25 % de redondance) entrelacés.
 * Teintes : 4 niveaux de luminance (codage de Gray : une teinte voisine ne fausse qu'un bit).
 */
(function (root) {
  'use strict';

  var CELL = 8, BAND = 8, FINDER = 7, BLOCK = BAND;   // BLOCK : le coin (repère + séparation)
  // largeurs possibles : portrait (listes, semaine) et paysage (calendrier du mois)
  var W = 1080, WIDTHS = [1080, 1920];
  var LEVELS = [38, 106, 172, 236];                    // luminance (Y) visée des 4 teintes
  var GRAY = [0, 1, 3, 2];                             // niveau → 2 bits (Gray)
  var PARITY = 0.25;
  var MAGIC = [0x4c, 0x4d], VERSION = 1;               // « LM »

  // ---------- Grille ----------
  function dist(i, n) { return Math.min(i, n - 1 - i); }
  // type de case : 'q' anneau clair, 'f' repère sombre, 'l' repère clair / séparation, 'd' donnée, '' intérieur
  function kind(i, j, cols, rows) {
    var dx = dist(i, cols), dy = dist(j, rows);
    if (dx === 0 || dy === 0) return 'q';
    if (dx > BAND && dy > BAND) return '';
    if (dx <= BLOCK && dy <= BLOCK) {
      if (dx > FINDER || dy > FINDER) return 'l';
      var a = Math.abs(dx - 4), b = Math.abs(dy - 4), m = Math.max(a, b);
      return m === 3 || m <= 1 ? 'f' : 'l';
    }
    return 'd';
  }
  var cellCache = {};
  function dataCells(cols, rows) {
    var key = cols + 'x' + rows;
    if (cellCache[key]) return cellCache[key];
    var out = [];
    for (var j = 0; j < rows; j++) for (var i = 0; i < cols; i++) if (kind(i, j, cols, rows) === 'd') out.push(i, j);
    return (cellCache[key] = out);
  }
  // découpage en blocs Reed-Solomon pour une grille donnée
  function layout(cols, rows) {
    var cells = dataCells(cols, rows).length / 2, total = Math.floor(cells * 2 / 8);
    var nb = Math.max(1, Math.ceil(total / 255)), blocks = [], data = 0;
    for (var b = 0; b < nb; b++) {
      var n = Math.floor(total / nb) + (b < total % nb ? 1 : 0), p = 2 * Math.max(2, Math.round(n * PARITY / 2));
      blocks.push({ n: n, p: p });
      data += n - p;
    }
    return { cells: cells, total: total, blocks: blocks, data: data };
  }
  // plus petite hauteur (multiple de CELL, au moins minH) dont la frise contient `bytes` octets
  function heightFor(bytes, minH, w) {
    var cols = (w || W) / CELL, rows = Math.max(2 * BAND + 4, Math.ceil(minH / CELL));
    while (layout(cols, rows).data < bytes + 10) rows++;
    return rows * CELL;
  }

  // ---------- Couleurs ----------
  function luma(r, g, b) { return 0.299 * r + 0.587 * g + 0.114 * b; }
  function hsl(h, s, l) {
    function f(n) { var k = (n + h * 12) % 12, a = s * Math.min(l, 1 - l); return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))); }
    return [f(0), f(8), f(4)];
  }
  function toHsl(hex) {
    var n = parseInt(hex.slice(1), 16), r = (n >> 16) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
    var mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, h = 0, s = 0, d = mx - mn;
    if (d) {
      s = d / (1 - Math.abs(2 * l - 1));
      h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
      h = (h / 6 + 1) % 1;
    }
    return [h, s, l];
  }
  // les 4 teintes : la couleur du thème (ou une couleur par teinte : [sombre, …, claire]),
  // éclaircie / assombrie jusqu'à la luminance voulue. Seule la luminance compte à la lecture.
  function palette(hex) {
    var out = [];
    LEVELS.forEach(function (Y, k) {
      var c = toHsl(Array.isArray(hex) ? hex[k] : hex);
      var s = Math.min(c[1], k === 0 ? 0.45 : k === 3 ? 0.55 : 0.6), lo = 0, hi = 1, rgb;
      for (var it = 0; it < 24; it++) {
        var mid = (lo + hi) / 2;
        rgb = hsl(c[0], s, mid);
        if (luma(rgb[0], rgb[1], rgb[2]) < Y) lo = mid; else hi = mid;
      }
      out.push('rgb(' + rgb.join(',') + ')');
    });
    return out;
  }

  // ---------- Octets ----------
  var CRC = (function () {
    var t = [];
    for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t.push(c >>> 0); }
    return t;
  })();
  function crc32(a) { var c = 0xffffffff; for (var i = 0; i < a.length; i++) c = CRC[(c ^ a[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
  function whiten(a) {
    var s = 0x9e3779b9;
    for (var i = 0; i < a.length; i++) { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; a[i] ^= s & 255; }
    return a;
  }

  // ---------- Reed-Solomon, GF(256), polynôme 0x11d ----------
  var EXP = new Uint8Array(512), LOG = new Uint8Array(256);
  (function () { var x = 1; for (var i = 0; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 256) x ^= 0x11d; } for (i = 255; i < 512; i++) EXP[i] = EXP[i - 255]; })();
  function mul(a, b) { return a && b ? EXP[LOG[a] + LOG[b]] : 0; }
  function div(a, b) { return a ? EXP[(LOG[a] + 255 - LOG[b]) % 255] : 0; }
  var genCache = {};
  function generator(p) {
    if (genCache[p]) return genCache[p];
    var g = [1];
    for (var i = 0; i < p; i++) {
      var ng = new Array(g.length + 1).fill(0);
      for (var j = 0; j < g.length; j++) { ng[j] ^= g[j]; ng[j + 1] ^= mul(g[j], EXP[i]); }
      g = ng;
    }
    return (genCache[p] = g);
  }
  function rsEncode(msg, p) {
    var g = generator(p), out = new Uint8Array(msg.length + p);
    out.set(msg);
    for (var i = 0; i < msg.length; i++) {
      var c = out[i];
      if (c) for (var j = 1; j < g.length; j++) out[i + j] ^= mul(g[j], c);
    }
    out.set(msg);
    return out;
  }
  function polyEval(poly, x) { var y = 0; for (var i = 0; i < poly.length; i++) y = mul(y, x) ^ poly[i]; return y; }
  // corrige cw (n octets dont p de parité) sur place ; false si irréparable
  function rsDecode(cw, p) {
    var n = cw.length, synd = [], bad = false;
    for (var i = 0; i < p; i++) { synd.push(polyEval(cw, EXP[i])); if (synd[i]) bad = true; }
    if (!bad) return true;
    // Berlekamp-Massey : polynôme localisateur (coefficients du degré 0 vers le haut)
    var C = [1], B = [1], L = 0, m = 1, b = 1;
    for (var r = 0; r < p; r++) {
      var d = synd[r];
      for (i = 1; i <= L; i++) d ^= mul(C[i] || 0, synd[r - i]);
      if (!d) { m++; continue; }
      var T = C.slice(), coef = div(d, b);
      for (i = 0; i < B.length; i++) C[i + m] = (C[i + m] || 0) ^ mul(coef, B[i]);
      if (2 * L <= r) { L = r + 1 - L; B = T; b = d; m = 1; } else m++;
    }
    if (2 * L > p) return false;
    // Chien : positions des erreurs
    var pos = [];
    for (i = 0; i < n; i++) {
      var xinv = EXP[(255 - (n - 1 - i)) % 255], v = 0;
      for (var k = C.length - 1; k >= 0; k--) v = mul(v, xinv) ^ (C[k] || 0);
      if (!v) pos.push(i);
    }
    if (pos.length !== L) return false;
    // Forney : valeurs des erreurs. Omega = S(x) · C(x) mod x^p
    var omega = [];
    for (i = 0; i < p; i++) { var s = 0; for (k = 0; k <= i; k++) s ^= mul(synd[i - k], C[k] || 0); omega.push(s); }
    for (var e = 0; e < pos.length; e++) {
      var X = EXP[(n - 1 - pos[e]) % 255], Xi = div(1, X), num = 0, den = 0;
      for (i = omega.length - 1; i >= 0; i--) num = mul(num, Xi) ^ omega[i];
      for (i = 1; i < C.length; i += 2) den ^= mul(C[i] || 0, i > 1 ? EXP[(LOG[Xi] * (i - 1)) % 255] : 1);
      if (!den) return false;
      cw[pos[e]] ^= mul(X, div(num, den));
    }
    for (i = 0; i < p; i++) if (polyEval(cw, EXP[i])) return false;
    return true;
  }

  // ---------- Encodage ----------
  // payload (Uint8Array) → niveaux (0..3) de chaque case de donnée, dans l'ordre de dataCells(cols, rows)
  function encode(payload, flags, rows, cols) {
    cols = cols || W / CELL;
    var lay = layout(cols, rows), msg = new Uint8Array(lay.data);
    var head = [MAGIC[0], MAGIC[1], VERSION, flags, payload.length >> 8, payload.length & 255];
    if (head.length + payload.length + 4 > lay.data) throw new Error('trop long');
    msg.set(head, 0);
    msg.set(payload, head.length);
    var crc = crc32(msg.subarray(0, head.length + payload.length)), o = head.length + payload.length;
    msg[o] = crc >>> 24; msg[o + 1] = (crc >>> 16) & 255; msg[o + 2] = (crc >>> 8) & 255; msg[o + 3] = crc & 255;
    whiten(msg);
    // blocs, puis entrelacement (un octet de chaque bloc tour à tour)
    var words = [], at = 0;
    lay.blocks.forEach(function (bl) { words.push(rsEncode(msg.subarray(at, at + bl.n - bl.p), bl.p)); at += bl.n - bl.p; });
    var stream = new Uint8Array(lay.total), s = 0, maxN = Math.max.apply(null, lay.blocks.map(function (b) { return b.n; }));
    for (var i = 0; i < maxN; i++) for (var b = 0; b < words.length; b++) if (i < words[b].length) stream[s++] = words[b][i];
    var levels = new Uint8Array(lay.cells), INV = [0, 1, 3, 2];
    var fill = whiten(new Uint8Array(lay.cells));        // cases en trop : au hasard
    for (var c = 0; c < lay.cells; c++) {
      if (c < lay.total * 4) {
        var bits = (stream[c >> 2] >> (6 - 2 * (c & 3))) & 3;
        levels[c] = INV[bits];
      } else levels[c] = fill[c] & 3;
    }
    return levels;
  }

  // dessine l'anneau, la frise et les repères. style : 'mosaic' | 'pearl'
  function draw(c, rows, levels, hex, paper, style, cols) {
    cols = cols || W / CELL;
    var pal = palette(hex), cells = dataCells(cols, rows), H = rows * CELL, W = cols * CELL;
    // fond de la frise : la teinte la plus claire (anneau, séparations, joints)
    c.fillStyle = pal[3];
    c.fillRect(0, 0, W, H);
    c.fillStyle = paper;
    c.fillRect((BAND + 1) * CELL, (BAND + 1) * CELL, W - 2 * (BAND + 1) * CELL, H - 2 * (BAND + 1) * CELL);
    for (var k = 0; k < cells.length; k += 2) {
      var lv = levels[k / 2];
      if (lv === 3 && style === 'pearl') continue;
      c.fillStyle = pal[lv];
      var x = cells[k] * CELL, y = cells[k + 1] * CELL;
      if (style === 'pearl') { c.beginPath(); c.arc(x + CELL / 2, y + CELL / 2, CELL * 0.47, 0, Math.PI * 2); c.fill(); }
      else c.fillRect(x + 0.5, y + 0.5, CELL - 1, CELL - 1);
    }
    // repères : pleins (sans joints), pour être bien nets
    c.fillStyle = pal[0];
    [[1, 1], [cols - 1 - FINDER, 1], [1, rows - 1 - FINDER], [cols - 1 - FINDER, rows - 1 - FINDER]].forEach(function (p) {
      var x = p[0] * CELL, y = p[1] * CELL, s = FINDER * CELL;
      c.fillRect(x, y, s, s);
      c.fillStyle = pal[3]; c.fillRect(x + CELL, y + CELL, s - 2 * CELL, s - 2 * CELL);
      c.fillStyle = pal[0]; c.fillRect(x + 2 * CELL, y + 2 * CELL, s - 4 * CELL, s - 4 * CELL);
    });
    // fin liseré entre la frise et la page
    c.strokeStyle = pal[1];
    c.lineWidth = 1.5;
    var m = (BAND + 1) * CELL + 0.75;
    c.strokeRect(m, m, W - 2 * m, H - 2 * m);
  }

  // ---------- Lecture ----------
  // ImageData → { payload, flags } ou null
  function read(img) {
    var w = img.width, h = img.height, d = img.data, Y = new Float32Array(w * h);
    for (var i = 0, p = 0; i < w * h; i++, p += 4) Y[i] = luma(d[p], d[p + 1], d[p + 2]);
    var tries = [143, 120, 165];
    for (var t = 0; t < tries.length; t++) {
      var fs = finders(Y, w, h, tries[t]);
      var quads = corners(fs);
      for (var q = 0; q < quads.length; q++) {
        var res = decodeAt(Y, w, h, quads[q]);
        if (res) return res;
      }
    }
    return null;
  }

  // repères : rapports 1:1:3:1:1 sur une ligne, vérifiés sur la colonne
  function finders(Y, w, h, th) {
    var found = [];
    function dark(x, y) { return Y[y * w + x] < th; }
    function check(r) {
      var tot = r[0] + r[1] + r[2] + r[3] + r[4];
      if (tot < 7 * 2.2) return 0;
      var u = tot / 7, tol = u * 0.62;
      return Math.abs(r[0] - u) < tol && Math.abs(r[1] - u) < tol && Math.abs(r[2] - 3 * u) < 1.6 * tol &&
        Math.abs(r[3] - u) < tol && Math.abs(r[4] - u) < tol ? u : 0;
    }
    // vérification verticale autour de (x, y) : renvoie { y, u } ou null
    function vertical(x, y, maxRun) {
      if (!dark(x, y)) return null;
      var r = [0, 0, 0, 0, 0], yy = y;
      while (yy >= 0 && dark(x, yy)) { r[2]++; yy--; }
      while (yy >= 0 && !dark(x, yy) && r[1] <= maxRun) { r[1]++; yy--; }
      while (yy >= 0 && dark(x, yy) && r[0] <= maxRun) { r[0]++; yy--; }
      yy = y + 1;
      while (yy < h && dark(x, yy)) { r[2]++; yy++; }
      while (yy < h && !dark(x, yy) && r[3] <= maxRun) { r[3]++; yy++; }
      while (yy < h && dark(x, yy) && r[4] <= maxRun) { r[4]++; yy++; }
      var u = check(r);
      if (!u) return null;
      return { y: yy - r[4] - r[3] - r[2] / 2, u: u };
    }
    var step = h > 1600 ? 2 : 1;
    for (var y = 0; y < h; y += step) {
      var runs = [], starts = [], x = 0, row = y * w;
      while (x < w) {
        var s = x, v = Y[row + x] < th;
        while (x < w && (Y[row + x] < th) === v) x++;
        runs.push(v ? 1 : 0, x - s);
        starts.push(s);
      }
      for (var k = 0; k + 4 < starts.length; k++) {
        if (!runs[2 * k]) continue;           // la 1re course doit être sombre
        var r = [runs[2 * k + 1], runs[2 * k + 3], runs[2 * k + 5], runs[2 * k + 7], runs[2 * k + 9]];
        var u = check(r);
        if (!u) continue;
        var cx = starts[k + 2] + r[2] / 2, vy = vertical(Math.round(cx), y, Math.ceil(u * 2));
        if (!vy || Math.abs(vy.u - u) > u * 0.5) continue;
        found.push({ x: cx, y: vy.y, u: (u + vy.u) / 2 });
      }
    }
    // regroupement des détections proches
    var groups = [];
    found.forEach(function (f) {
      for (var g = 0; g < groups.length; g++) {
        var G = groups[g];
        if (Math.abs(G.x - f.x) < G.u * 2 && Math.abs(G.y - f.y) < G.u * 2) {
          G.n++; G.sx += f.x; G.sy += f.y; G.su += f.u;
          G.x = G.sx / G.n; G.y = G.sy / G.n; G.u = G.su / G.n;
          return;
        }
      }
      groups.push({ x: f.x, y: f.y, u: f.u, n: 1, sx: f.x, sy: f.y, su: f.u });
    });
    return groups.filter(function (g) { return g.n >= 2; }).sort(function (a, b) { return b.n - a.n; }).slice(0, 40);
  }

  // 4 repères formant un rectangle aux bonnes proportions (largeur = cols - 9 cases, cols selon WIDTHS)
  function corners(fs) {
    var out = [];
    WIDTHS.forEach(function (w) { cornersFor(fs, w / CELL, out); });
    return out.sort(function (p, q) { return q.score - p.score; }).slice(0, 6);
  }
  function cornersFor(fs, cols, out) {
    // distance entre centres de repères, en cases : centres en 1 + 3,5 et cols - 1 - 3,5
    var span = cols - 2 - FINDER;
    for (var a = 0; a < fs.length; a++) for (var b = 0; b < fs.length; b++) {
      var A = fs[a], B = fs[b];
      if (B.x <= A.x || Math.abs(A.y - B.y) > 2 * A.u) continue;
      var cell = (B.x - A.x) / span;
      if (Math.abs(cell - A.u) > A.u * 0.35 || Math.abs(cell - B.u) > B.u * 0.35) continue;
      for (var c = 0; c < fs.length; c++) {
        var C = fs[c];
        if (C.y <= A.y + 10 * cell || Math.abs(C.x - A.x) > 2 * cell) continue;
        for (var e = 0; e < fs.length; e++) {
          var E = fs[e];
          if (Math.abs(E.x - B.x) > 2 * cell || Math.abs(E.y - C.y) > 2 * cell) continue;
          out.push({ tl: A, tr: B, bl: C, br: E, cell: cell, cols: cols, score: A.n + B.n + C.n + E.n });
        }
      }
    }
  }

  function decodeAt(Y, w, h, Q) {
    var span = Q.cols - 2 - FINDER, c0 = 1 + FINDER / 2;   // centre des repères, en cases
    var cellY = ((Q.bl.y - Q.tl.y) + (Q.br.y - Q.tr.y)) / 2;
    var est = cellY / Q.cell;
    var base = Math.round(est);
    var cand = [base, base - 1, base + 1];
    for (var k = 0; k < cand.length; k++) {
      var rows = cand[k] + 2 + FINDER;
      if (rows < 2 * BAND + 4) continue;
      var res = sampleAndDecode(Y, w, h, Q, rows, span, c0);
      if (res) return res;
    }
    return null;
  }

  function sampleAndDecode(Y, w, h, Q, rows, span, c0) {
    var cols = Q.cols, vspan = rows - 2 - FINDER, cells = dataCells(cols, rows), n = cells.length / 2;
    function pos(i, j) { // centre de la case (i, j) → pixel (bilinéaire entre les 4 repères)
      var u = (i + 0.5 - c0) / span, v = (j + 0.5 - c0) / vspan;
      return [
        (1 - u) * (1 - v) * Q.tl.x + u * (1 - v) * Q.tr.x + (1 - u) * v * Q.bl.x + u * v * Q.br.x,
        (1 - u) * (1 - v) * Q.tl.y + u * (1 - v) * Q.tr.y + (1 - u) * v * Q.bl.y + u * v * Q.br.y
      ];
    }
    var cellPx = Q.cell, rad = Math.max(0, Math.floor(cellPx * 0.18));
    function sample(i, j) {
      var p = pos(i, j), x = Math.round(p[0] - 0.5), y = Math.round(p[1] - 0.5), s = 0, m = 0;
      for (var dy = -rad; dy <= rad; dy++) for (var dx = -rad; dx <= rad; dx++) {
        var X = x + dx, YY = y + dy;
        if (X < 0 || YY < 0 || X >= w || YY >= h) continue;
        s += Y[YY * w + X]; m++;
      }
      return m ? s / m : 0;
    }
    var vals = new Float32Array(n);
    for (var c = 0; c < n; c++) vals[c] = sample(cells[2 * c], cells[2 * c + 1]);
    // étalonnage : sombre (centre des repères) et clair (anneau intérieur des repères)
    var dk = (sample(4, 4) + sample(cols - 5, 4) + sample(4, rows - 5) + sample(cols - 5, rows - 5)) / 4;
    var lt = (sample(2, 4) + sample(cols - 3, 4) + sample(2, rows - 5) + sample(cols - 3, rows - 5)) / 4;
    if (lt - dk < 60) return null;
    var ctr = [0, 1, 2, 3].map(function (k) { return dk + (lt - dk) * k / 3; });
    var lv = new Uint8Array(n);
    for (var it = 0; it < 6; it++) {                      // k-moyennes à 4 groupes
      var sum = [0, 0, 0, 0], cnt = [0, 0, 0, 0];
      for (c = 0; c < n; c++) {
        var v = vals[c], best = 0, bd = 1e9;
        for (var q = 0; q < 4; q++) { var dd = Math.abs(v - ctr[q]); if (dd < bd) { bd = dd; best = q; } }
        lv[c] = best; sum[best] += v; cnt[best]++;
      }
      for (q = 0; q < 4; q++) if (cnt[q]) ctr[q] = sum[q] / cnt[q];
    }
    var lay = layout(cols, rows), stream = new Uint8Array(lay.total);
    for (c = 0; c < lay.total * 4; c++) stream[c >> 2] |= GRAY[lv[c]] << (6 - 2 * (c & 3));
    // désentrelacement + correction
    var words = lay.blocks.map(function (b) { return new Uint8Array(b.n); }), s = 0;
    var maxN = Math.max.apply(null, lay.blocks.map(function (b) { return b.n; }));
    for (var i = 0; i < maxN; i++) for (var b = 0; b < words.length; b++) if (i < words[b].length) words[b][i] = stream[s++];
    var msg = new Uint8Array(lay.data), at = 0;
    for (b = 0; b < words.length; b++) {
      if (!rsDecode(words[b], lay.blocks[b].p)) return null;
      msg.set(words[b].subarray(0, lay.blocks[b].n - lay.blocks[b].p), at);
      at += lay.blocks[b].n - lay.blocks[b].p;
    }
    whiten(msg);
    if (msg[0] !== MAGIC[0] || msg[1] !== MAGIC[1] || msg[2] !== VERSION) return null;
    var len = (msg[4] << 8) | msg[5];
    if (6 + len + 4 > msg.length) return null;
    var crc = crc32(msg.subarray(0, 6 + len)), o = 6 + len;
    if (((msg[o] << 24) | (msg[o + 1] << 16) | (msg[o + 2] << 8) | msg[o + 3]) >>> 0 !== crc) return null;
    return { flags: msg[3], payload: msg.slice(6, 6 + len) };
  }

  root.ListeCode = {
    CELL: CELL, BAND: BAND, W: W, MARGIN: (BAND + 1) * CELL,
    heightFor: heightFor, layout: layout, encode: encode, draw: draw, read: read, palette: palette,
    _rs: { encode: rsEncode, decode: rsDecode }
  };
})(this);
