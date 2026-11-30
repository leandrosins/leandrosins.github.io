/* Story Maker : le cadre « Journal intime », une double page de carnet ouverte.
 * Le texte s'écrit sur des lignes ; une photo (ou un GIF) est scotchée en polaroïd.
 * Réutilise les thèmes, polices et outils de letter.js. 100 % local.
 */
(function (root) {
  'use strict';

  var L = root.Letter, U = L.util;

  // Format paysage fixe : les proportions d'un carnet A5 ouvert (largeur / hauteur = √2).
  // Plus le texte est long, plus la double page est grande, et plus les lignes sont longues.
  var RATIO = Math.SQRT2;
  var MIN_CW = 600;                     // largeur minimale de la colonne de texte
  // longueur de ligne visée (~70 signes). Elle n'est dépassée que si le texte, trop long,
  // ne tiendrait plus dans le format paysage.
  var LINE_SAMPLE = 'Il faisait encore chaud quand nous sommes arrivés au ponton, le soleil';
  var MAX_CW = 6000;
  var MAX_SPREADS = 4;                  // X accepte jusqu'à 4 images par post
  var MAX_AREA = 16e6;                  // au-delà, l'image est réduite (limite des canvas sur iPhone)
  var B = 44;                           // bord de la couverture autour des pages
  var MARGIN = 92;                      // marge rouge, depuis le bord gauche de la page
  var TEXT_IN = 106, TEXT_OUT = 60;     // début et fin du texte, depuis le bord gauche / droit de la page
  var TOP = B + 66;                     // première ligne du carnet

  var CW, PW, DW;                       // colonne de texte, page, double page (selon le texte)
  function setColumn(cw) { CW = cw; PW = cw + TEXT_IN + TEXT_OUT; DW = 2 * PW + 2 * B; }

  var LAYOUTS = {
    left: { label: 'Texte à gauche' },
    right: { label: 'Texte à droite' },
    flow: { label: 'Texte suivi' }
  };

  function pageX(p) { return p ? DW / 2 : B; }
  function colX(p) { return pageX(p) + TEXT_IN; }

  // ---------- Polaroïd ----------
  var POL_MIN = 0.6;                    // texte suivi : le polaroïd peut rétrécir jusque-là pour rester sur la page du texte
  function polaroidSize(scale) {
    var cw = Math.round(Math.max(470, PW * 0.6) * (scale || 1)), b = Math.round(cw * 0.06), ww = cw - 2 * b, wh = Math.round(ww * 1.06), bottom = Math.round(cw * 0.22);
    return { cw: cw, ch: b + wh + bottom, b: b, ww: ww, wh: wh, bottom: bottom };
  }

  // partie de l'image visible dans la fenêtre, selon le zoom et le centre choisis
  function cropSrc(mw, mh, ww, wh, crop) {
    var z = Math.max(1, crop && crop.z || 1);
    var s = Math.max(ww / mw, wh / mh) * z, sw = ww / s, sh = wh / s;
    var cx = crop && crop.cx != null ? crop.cx : 0.5, cy = crop && crop.cy != null ? crop.cy : 0.5;
    return {
      sx: Math.min(mw - sw, Math.max(0, cx * mw - sw / 2)),
      sy: Math.min(mh - sh, Math.max(0, cy * mh - sh / 2)),
      sw: sw, sh: sh, scale: s
    };
  }

  // ---------- Mise en page ----------
  // data : { theme, font, title, text, name, photo (tampon), layout, caption,
  //          media: { w, h, frames: [canvas] } | null, crop: { z, cx, cy }, preview }
  // opts.skipTop : ne dessine ni la photo ni le scotch (le fond fixe d'un GIF)
  // opts.spread : la double page à dessiner (0, 1, …) ; info.spreads dit combien il y en a
  function render(canvas, data, opts) {
    opts = opts || {};
    var T = L.THEMES[data.theme] || L.THEMES.rose, F = L.FONTS[data.font] || L.FONTS.garamond;
    var mode = LAYOUTS[data.layout] ? data.layout : 'left';
    var name = (data.name || '').trim(), title = U.typo((data.title || '').trim()), text = U.typo(data.text || '');
    var m = canvas.getContext('2d');

    var hasStamp = !!(data.photo || name);

    // tailles du texte et du tampon (en bas à droite de la fin du texte)
    var body, LH, titleSize, R, nameSize, stampU;
    function setSize() {
      body = 34 * F.size;
      LH = Math.round(body * 1.62);
      titleSize = Math.min(48 * F.size, LH * 1.45);
      R = 62;
      nameSize = 26 * F.size;
      stampU = 0;
      if (hasStamp) {
        m.font = U.font(F, nameSize, F.weight, true);
        while (name && m.measureText(name).width > 2 * R + 160 && nameSize > 10) { nameSize -= 1; m.font = U.font(F, nameSize, F.weight, true); }
        stampU = 1 + Math.ceil((2 * R + 30 + (name ? 24 + nameSize * 1.1 : 0)) / LH);
      }
    }
    // la colonne est mesurée à 31 px : à 34 px, le texte est plus gros et la ligne contient ~10 % de signes en moins
    function maxColumn() { m.font = U.font(F, 31 * F.size); return Math.ceil(m.measureText(LINE_SAMPLE).width); }
    var media = data.media;
    var showPol = !!media || (!!data.preview && mode !== 'flow');
    var rot = mode === 'right' ? 0.04 : -0.04;
    var textPage = mode === 'right' ? 1 : 0;
    // « Texte suivi » : la largeur de colonne (donc la taille du texte) est calculée comme pour
    // « texte à gauche », pour que les trois agencements aient la même typographie.
    var sizing = false, showPolL = !!media || !!data.preview;

    // mise en page pour une largeur de colonne donnée
    function build(cw) {
      setColumn(cw);
      // le contenu, en lignes du carnet (un titre occupe deux lignes)
      var items = [];
      if (title) {
        m.font = U.font(F, titleSize, F.title);
        U.wrap(m, U.words(title.replace(/\n+/g, ' ')), function () { return CW; }).forEach(function (line) {
          items.push({ kind: 'title', line: line, u: 2 });
        });
        items.push({ kind: 'swash', u: 1 });
      }
      m.font = U.font(F, body);
      var indent = Math.round(body * 1.5), firstPara = true, blank = false;
      if (!text.trim()) items.push({ kind: 'placeholder', u: 1 });
      text.split('\n').forEach(function (par) {
        par = par.trim();
        if (!par) { blank = true; return; }
        if (blank && !firstPara) items.push({ kind: 'gap', u: 1 });
        blank = false;
        var ind = firstPara ? 0 : indent; // alinéa, comme à la main
        U.wrap(m, U.words(par), function (i) { return i === 0 ? CW - ind : CW; }).forEach(function (ln, i) {
          items.push({ kind: 'line', line: ln, dx: i === 0 ? ind : 0, u: 1 });
        });
        firstPara = false;
      });

      var P = polaroidSize();
      function unitsOf(Q) { return Math.ceil((Q.ch * Math.cos(rot) + Q.cw * Math.abs(Math.sin(rot)) + 70) / LH) + 1; }
      var polU = (showPol || (sizing && showPolL)) ? unitsOf(P) : 0;
      var minP = polaroidSize(POL_MIN), minU = polU ? unitsOf(minP) : 0;
      // le plus grand polaroïd (entre POL_MIN et 1) qui tient dans k lignes
      function shrinkTo(k) {
        var s = Math.min(1, ((k - 1) * LH - 70) / (P.ch * Math.cos(rot) + P.cw * Math.abs(Math.sin(rot))));
        var Q = polaroidSize(s);
        while (unitsOf(Q) > k && s > POL_MIN) { s -= 0.01; Q = polaroidSize(s); }
        return { P: Q, u: unitsOf(Q) };
      }

      // Répartition sur les pages : page globale gp = 2 × double page + côté (0 gauche, 1 droite).
      // « Texte à gauche / à droite » : sur la 1re double page, l'autre côté est réservé à la photo ;
      // les doubles pages suivantes sont entièrement écrites. « Texte suivi » : la photo vient après le texte.
      // La photo est centrée verticalement dans la place qui reste.
      function place(N, S) {
        var reserve = mode !== 'flow' ? showPol : sizing && showPolL;
        var photoPage = reserve ? 1 - textPage : -1, pages = [];
        for (var gp = 0; gp < 2 * S; gp++) if (gp !== photoPage) pages.push(gp);
        var out = [], ti = 0, u = 0, last = 0;
        function next() { ti++; u = 0; return ti < pages.length; }
        for (var i = 0; i < items.length; i++) {
          var it = items[i];
          if (it.u > N) return null;
          if (u + it.u > N) {
            if (!next()) return null;
            if (it.kind === 'gap') continue;
          }
          out.push({ it: it, gp: pages[ti], u: u });
          u += it.u;
        }
        var r = { list: out, stamp: null, pol: null };
        last = pages[ti];
        // le tampon reste sous la dernière ligne de texte, même s'il dépasse le bas de la page :
        // il n'ouvre jamais une page (ni une double page) à lui seul ; la page s'allonge (r.extra lignes)
        r.extra = 0;
        var stU = hasStamp ? stampU : 0;
        function putStamp(at) {
          if (!hasStamp) return;
          r.stamp = { gp: pages[ti], u: at };
          r.extra = Math.max(0, at + stampU - N);
        }
        if (polU > N) return null;
        if (!showPol || photoPage >= 0) {
          putStamp(u);
          if (photoPage >= 0) r.pol = { gp: photoPage, u: Math.floor((N - polU) / 2) };
        } else if (u + stU + polU <= N) {
          // texte suivi : tampon puis photo, centrée dans la place qui reste
          putStamp(u);
          r.pol = { gp: pages[ti], u: u + stU + Math.floor((N - u - stU - polU) / 2) };
        } else if (N - u - stU >= minU) {
          // texte suivi : le polaroïd rétrécit un peu pour rester sous le texte et le tampon
          putStamp(u);
          var q = shrinkTo(N - u - stU);
          r.P = q.P; r.polU = q.u;
          r.pol = { gp: pages[ti], u: u + stU + Math.floor((N - u - stU - q.u) / 2) };
        } else if (N - u >= minU) {
          // pas la place pour les deux : le polaroïd (réduit si besoin) d'abord, le tampon dessous
          var q2 = shrinkTo(N - u);
          r.P = q2.P; r.polU = q2.u;
          r.pol = { gp: pages[ti], u: u };
          putStamp(u + q2.u);
        } else {
          // la photo passe à la page suivante ; le tampon reste sous le texte
          putStamp(u);
          if (!next()) return null;
          r.pol = { gp: pages[ti], u: Math.floor((N - polU) / 2) };
        }
        if (r.stamp) last = Math.max(last, r.stamp.gp);
        if (r.pol) last = Math.max(last, r.pol.gp);
        r.spreads = Math.floor(last / 2) + 1;
        return r;
      }
      return { P: P, polU: polU, place: place };
    }

    // Lignes par page pour une colonne donnée : la double page garde le format paysage du carnet.
    function linesFor() { return Math.floor((Math.round(DW / RATIO) - TOP - 62 - B) / LH); }
    function tryFit(w, S) { var g = build(w), r = g.place(linesFor(), S); return r ? { g: g, r: r } : null; }

    // Colonne fixe à ~70 signes par ligne, quel que soit le texte et l'agencement (même typographie
    // partout) ; un texte court laisse simplement des lignes vides. Plusieurs doubles pages si besoin
    // (MAX_SPREADS au plus) ; au-delà, les lignes s'allongent sur MAX_SPREADS doubles pages.
    setSize();
    sizing = mode === 'flow';
    var cwMax = Math.max(MIN_CW, maxColumn()), cw = cwMax, S = 1;
    function search(lo, hi, n) {
      while (hi - lo > 8) { var mid = Math.round((lo + hi) / 2); if (tryFit(mid, n)) hi = mid; else lo = mid; }
      return hi;
    }
    for (S = 1; S < MAX_SPREADS && !tryFit(cwMax, S); S++) { /* une double page de plus */ }
    if (!tryFit(cwMax, S)) cw = tryFit(MAX_CW, S) ? search(cwMax, MAX_CW, S) : MAX_CW;
    if (sizing) {
      // même colonne que « texte à gauche » ; le texte suivi peut demander moins de doubles pages
      sizing = false;
      for (S = 1; S < MAX_SPREADS && !tryFit(cw, S); S++) { /* une double page de plus */ }
    }
    var fit = tryFit(cw, S), N = linesFor();
    while (!fit) { N++; fit = (function () { var g = build(cw), r = g.place(N, S); return r ? { g: g, r: r } : null; })(); }
    // le tampon déborde : on allonge les pages de ce qu'il faut (le format devient un peu moins large)
    for (var guard = 0; fit.r.extra > 0 && guard < 5; guard++) {
      N += fit.r.extra;
      fit.r = fit.g.place(N, S) || fit.r;
    }
    var H = Math.max(Math.round(DW / RATIO), Math.ceil(TOP + N * LH + 62 + B));
    var plan = fit.r, P = plan.P || fit.g.P, polU = plan.polU || fit.g.polU;
    var spread = Math.min(plan.spreads - 1, Math.max(0, opts.spread || 0));
    function onSpread(e) { return e && Math.floor(e.gp / 2) === spread; }
    function baseline(u) { return TOP + (u + 1) * LH - LH * 0.11; }

    // --- dessin
    // opts.maxW / opts.maxH : taille maximale de l'image (un GIF pour X : 1280 × 1080 au plus)
    var k = Math.min(1, Math.sqrt(MAX_AREA / (DW * H)), opts.maxW ? opts.maxW / DW : 1, opts.maxH ? opts.maxH / H : 1);
    canvas.width = Math.round(DW * k);
    canvas.height = Math.round(H * k);
    var c = canvas.getContext('2d');
    c.setTransform(k, 0, 0, k, 0, 0);
    c.textBaseline = 'alphabetic';
    book(c, T, H, N, LH, plan.spreads > 1 ? spread : -1);

    plan.list.forEach(function (e) {
      if (!onSpread(e)) return;
      var it = e.it, x = colX(e.gp % 2);
      c.save();
      if (it.kind === 'title') {
        c.font = U.font(F, titleSize, F.title);
        c.fillStyle = T.ink;
        U.drawLine(c, it.line, x, TOP + (e.u + 2) * LH - LH * 0.12, false);
      } else if (it.kind === 'swash') {
        swash(c, T, x, TOP + e.u * LH + LH * 0.3);
      } else if (it.kind === 'line') {
        c.font = U.font(F, body);
        c.fillStyle = T.ink;
        U.drawLine(c, it.line, x + it.dx, baseline(e.u), true);
      } else if (it.kind === 'placeholder') {
        c.font = U.font(F, body, F.weight, true);
        c.fillStyle = U.alpha(T.ink, 0.35);
        c.fillText('Votre texte apparaîtra ici…', x, baseline(e.u));
      }
      c.restore();
    });

    if (onSpread(plan.stamp)) {
      var scx = colX(plan.stamp.gp % 2) + CW - R - 16, scy = TOP + (plan.stamp.u + 1) * LH + R + 14;
      c.save();
      U.stamp(c, T, F, data.photo, name, scx, scy, R, nameSize);
      c.restore();
    }

    var pol = null;
    if (onSpread(plan.pol)) {
      var px = colX(plan.pol.gp % 2) + CW / 2;
      var py = TOP + plan.pol.u * LH + polU * LH / 2;
      pol = { cx: px, cy: py, rot: rot, P: P, caption: (data.caption || '').trim() };
      // boîte qui contient le polaroïd penché, son ombre et le scotch (pour l'animation)
      var hw = (P.cw * Math.cos(Math.abs(rot)) + P.ch * Math.sin(Math.abs(rot))) / 2 + 70;
      var hh = (P.ch * Math.cos(Math.abs(rot)) + P.cw * Math.sin(Math.abs(rot))) / 2 + 70;
      pol.bbox = { x: Math.max(0, px - hw), y: Math.max(0, py - hh), x1: Math.min(DW, px + hw), y1: Math.min(H, py + hh) };
      card(c, T, F, pol);
    }

    // spreads : nombre de doubles pages ; photoSpread : celle qui porte le polaroïd (-1 : aucune)
    var info = { W: DW, H: H, k: k, pol: pol, spread: spread, spreads: plan.spreads, photoSpread: plan.pol ? Math.floor(plan.pol.gp / 2) : -1 };
    if (!opts.skipTop) drawTop(c, info, data, 0);
    return info;
  }

  // ---------- Le carnet ----------
  function book(c, T, H, N, LH, spread) {
    // couverture
    var g = c.createLinearGradient(0, 0, DW, H);
    g.addColorStop(0, T.cover ? T.cover[0] : U.mix(T.frame, T.orn, 0.42));
    g.addColorStop(1, T.cover ? T.cover[1] : U.mix(T.frame, T.orn, 0.72));
    c.fillStyle = g;
    roundRect(c, 0, 0, DW, H, 30);
    c.fill();
    c.save();
    c.strokeStyle = U.alpha(T.paper, 0.5);
    c.lineWidth = 2;
    c.setLineDash([10, 8]);
    roundRect(c, 14, 14, DW - 28, H - 28, 20);
    c.stroke();
    c.restore();

    // tranche des pages, sur les côtés et en bas
    for (var i = 3; i >= 1; i--) {
      c.fillStyle = U.mix(T.paper, T.orn, 0.08 + 0.05 * i);
      c.fillRect(B - i * 4, B + i * 2, PW, H - 2 * B);
      c.fillRect(DW / 2 + i * 4, B + i * 2, PW, H - 2 * B);
    }

    // les deux pages, plus sombres près de la reliure
    [0, 1].forEach(function (p) {
      var x = pageX(p);
      c.save();
      c.shadowColor = 'rgba(0,0,0,0.18)';
      c.shadowBlur = 18;
      c.shadowOffsetY = 4;
      c.fillStyle = T.paper;
      c.fillRect(x, B, PW, H - 2 * B);
      c.restore();
      var gp = c.createLinearGradient(x, 0, x + PW, 0);
      var light = U.mix(T.paper, '#ffffff', T.glow != null ? T.glow * 0.9 : 0.4), dark = U.mix(T.paper, T.frame, T.spine != null ? T.spine : 0.55);
      if (p === 0) { gp.addColorStop(0, T.paper); gp.addColorStop(0.55, light); gp.addColorStop(0.92, T.paper); gp.addColorStop(1, dark); }
      else { gp.addColorStop(0, dark); gp.addColorStop(0.08, T.paper); gp.addColorStop(0.45, light); gp.addColorStop(1, T.paper); }
      c.fillStyle = gp;
      c.fillRect(x, B, PW, H - 2 * B);

      // lignes du carnet
      c.strokeStyle = U.alpha(T.orn, 0.24);
      c.lineWidth = 1.2;
      c.beginPath();
      for (var u = 1; u <= N; u++) {
        var y = TOP + u * LH + 0.5;
        c.moveTo(x + 18, y);
        c.lineTo(x + PW - 18, y);
      }
      c.stroke();
      // marge rouge pâle
      c.strokeStyle = 'rgba(214, 104, 112, 0.42)';
      c.lineWidth = 1.4;
      c.beginPath();
      c.moveTo(x + MARGIN, B);
      c.lineTo(x + MARGIN, H - B);
      c.moveTo(x + MARGIN + 5, B);
      c.lineTo(x + MARGIN + 5, H - B);
      c.stroke();
    });

    // reliure : un creux d'ombre au milieu
    var sg = c.createLinearGradient(DW / 2 - 46, 0, DW / 2 + 46, 0);
    sg.addColorStop(0, 'rgba(0,0,0,0)');
    sg.addColorStop(0.45, 'rgba(0,0,0,0.13)');
    sg.addColorStop(0.5, 'rgba(0,0,0,0.2)');
    sg.addColorStop(0.55, 'rgba(0,0,0,0.13)');
    sg.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = sg;
    c.fillRect(DW / 2 - 46, B, 92, H - 2 * B);

    // coins enluminés, discrets, en haut des pages
    c.save();
    c.strokeStyle = U.alpha(T.orn, 0.55);
    c.fillStyle = U.alpha(T.orn, 0.55);
    c.lineWidth = 1.3;
    c.lineCap = 'round';
    [[B + 16, B + 16, 1], [DW - B - 16, B + 16, -1]].forEach(function (q) {
      c.save(); c.translate(q[0], q[1]); c.scale(q[2], 1); U.corner(c, 70); c.restore();
    });
    c.restore();

    // numéros de page, quand le récit tient sur plusieurs doubles pages
    if (spread >= 0) {
      c.save();
      c.font = 'italic 500 26px "SM EB Garamond", Georgia, serif';
      c.fillStyle = U.alpha(T.orn, 0.8);
      c.textAlign = 'center';
      c.fillText(String(2 * spread + 1), B + PW / 2, H - B - 22);
      c.fillText(String(2 * spread + 2), DW / 2 + PW / 2, H - B - 22);
      c.restore();
    }

    // marque-page en ruban, qui dépasse en bas
    ribbon(c, T, DW / 2 + 52, B - 6, H - 8);
  }

  function ribbon(c, T, x, top, bottom) {
    var w = 26;
    var g = c.createLinearGradient(x - w / 2, 0, x + w / 2, 0);
    g.addColorStop(0, U.mix(T.orn, '#000000', 0.18));
    g.addColorStop(0.5, T.orn);
    g.addColorStop(1, U.mix(T.orn, '#000000', 0.25));
    c.save();
    c.shadowColor = 'rgba(0,0,0,0.25)';
    c.shadowBlur = 6;
    c.shadowOffsetX = 2;
    c.fillStyle = g;
    c.beginPath();
    c.moveTo(x - w / 2, top);
    c.lineTo(x + w / 2, top);
    c.lineTo(x + w / 2, bottom);
    c.lineTo(x, bottom - 16);
    c.lineTo(x - w / 2, bottom);
    c.closePath();
    c.fill();
    c.restore();
  }

  // petit trait de plume sous le titre
  function swash(c, T, x, y) {
    c.save();
    c.strokeStyle = U.alpha(T.orn, 0.85);
    c.fillStyle = U.alpha(T.orn, 0.85);
    c.lineWidth = 2;
    c.lineCap = 'round';
    c.beginPath();
    c.moveTo(x + 2, y);
    c.bezierCurveTo(x + 50, y - 12, x + 90, y + 12, x + 140, y);
    c.bezierCurveTo(x + 165, y - 6, x + 185, y - 4, x + 200, y);
    c.stroke();
    U.diamond(c, x + 214, y, 5);
    c.restore();
  }

  // ---------- Polaroïd scotché ----------
  function card(c, T, F, pol) {
    var P = pol.P;
    c.save();
    c.translate(pol.cx, pol.cy);
    c.rotate(pol.rot);
    c.shadowColor = 'rgba(0,0,0,0.3)';
    c.shadowBlur = 22;
    c.shadowOffsetY = 8;
    c.fillStyle = '#fbfaf5';
    c.fillRect(-P.cw / 2, -P.ch / 2, P.cw, P.ch);
    c.shadowColor = 'transparent';
    c.fillStyle = '#2b2b2b';
    c.fillRect(-P.cw / 2 + P.b, -P.ch / 2 + P.b, P.ww, P.wh);
    if (pol.caption) {
      var plume = L.FONTS.plume, size = P.bottom * 0.5;
      c.font = U.font(plume, size, plume.weight);
      while (c.measureText(pol.caption).width > P.ww && size > 14) { size -= 1; c.font = U.font(plume, size, plume.weight); }
      c.fillStyle = '#3a2f2a';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText(pol.caption, 0, P.ch / 2 - P.bottom * 0.48);
    }
    c.restore();
  }

  // la photo (image n° frame de l'animation), puis le scotch par-dessus
  function drawTop(c, info, data, frame) {
    var pol = info.pol;
    if (!pol) return;
    var P = pol.P, T = L.THEMES[data.theme] || L.THEMES.rose, media = data.media;
    var x0 = -P.cw / 2 + P.b, y0 = -P.ch / 2 + P.b;
    c.save();
    c.translate(pol.cx, pol.cy);
    c.rotate(pol.rot);
    c.save();
    c.beginPath();
    c.rect(x0, y0, P.ww, P.wh);
    c.clip();
    if (media) {
      var img = media.frames[frame % media.frames.length], s = cropSrc(media.w, media.h, P.ww, P.wh, data.crop);
      c.imageSmoothingQuality = 'high';
      c.drawImage(img, s.sx, s.sy, s.sw, s.sh, x0, y0, P.ww, P.wh);
      // léger voile, comme un vrai tirage
      var gl = c.createLinearGradient(x0, y0, x0 + P.ww, y0 + P.wh);
      gl.addColorStop(0, 'rgba(255,255,255,0.10)');
      gl.addColorStop(0.5, 'rgba(255,255,255,0)');
      gl.addColorStop(1, 'rgba(0,0,0,0.08)');
      c.fillStyle = gl;
      c.fillRect(x0, y0, P.ww, P.wh);
    } else {
      // aperçu sans photo : invitation à en choisir une
      c.fillStyle = U.mix(T.frame, '#ffffff', 0.45);
      c.fillRect(x0, y0, P.ww, P.wh);
      c.strokeStyle = T.orn;
      c.fillStyle = T.orn;
      c.lineWidth = 5;
      c.lineJoin = 'round';
      var cy = 0;
      c.translate(0, y0 + P.wh * 0.42);
      c.scale(P.cw / 470, P.cw / 470);
      roundRect(c, -60, cy - 40, 120, 86, 14); c.stroke();
      c.beginPath(); c.arc(0, cy + 3, 24, 0, Math.PI * 2); c.stroke();
      c.fillRect(-24, cy - 54, 48, 16);
      c.font = '600 30px -apple-system, "Segoe UI", Roboto, sans-serif';
      c.textAlign = 'center';
      c.fillText('Touchez ici pour choisir', 0, cy + 110);
      c.fillText('une photo ou un GIF', 0, cy + 148);
    }
    c.restore();
    c.strokeStyle = 'rgba(0,0,0,0.14)';
    c.lineWidth = 1;
    c.strokeRect(x0, y0, P.ww, P.wh);
    // deux morceaux de scotch, en haut à gauche et en bas à droite
    tape(c, T, -P.cw / 2 + 6, -P.ch / 2 + 6, -Math.PI / 4, P.cw);
    tape(c, T, P.cw / 2 - 6, P.ch / 2 - 6, -Math.PI / 4, P.cw);
    c.restore();
  }

  function tape(c, T, x, y, a, cw) {
    var len = cw * 0.34, w = cw * 0.085, teeth = 7;
    c.save();
    c.translate(x, y);
    c.rotate(a);
    c.beginPath();
    c.moveTo(-len / 2, -w / 2);
    c.lineTo(len / 2, -w / 2);
    for (var i = 1; i <= teeth; i++) c.lineTo(len / 2 + (i % 2 ? 5 : 0), -w / 2 + w * i / teeth);   // bord déchiré
    c.lineTo(-len / 2, w / 2);
    for (var j = teeth - 1; j >= 0; j--) c.lineTo(-len / 2 - (j % 2 ? 5 : 0), -w / 2 + w * j / teeth);
    c.closePath();
    c.globalAlpha = 0.78;               // scotch translucide : la photo se devine dessous
    c.fillStyle = U.mix(T.frame, '#ffffff', 0.3);
    c.fill();
    c.globalAlpha = 1;
    c.strokeStyle = 'rgba(255,255,255,0.35)';
    c.lineWidth = 1.2;
    c.beginPath();
    c.moveTo(-len / 2 + 4, -w / 2 + 3);
    c.lineTo(len / 2 - 4, -w / 2 + 3);
    c.stroke();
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

  // fenêtre du polaroïd en coordonnées de la page (pour placer la zone tactile)
  function windowRect(info) {
    var pol = info.pol;
    if (!pol) return null;
    var P = pol.P, ox = 0, oy = (P.b - (P.ch - P.wh - P.b)) / 2; // centre de la fenêtre dans le repère du polaroïd
    var cs = Math.cos(pol.rot), sn = Math.sin(pol.rot);
    return { cx: pol.cx + ox * cs - oy * sn, cy: pol.cy + ox * sn + oy * cs, w: P.ww, h: P.wh, rot: pol.rot };
  }

  root.Diary = { render: render, drawTop: drawTop, cropSrc: cropSrc, windowRect: windowRect, LAYOUTS: LAYOUTS };
})(this);
