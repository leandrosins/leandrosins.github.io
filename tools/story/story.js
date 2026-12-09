/* Story Maker : interface. 100 % local (aucune ressource externe).
   Deux cadres : « Normal » (la lettre, letter.js) et « Journal intime » (diary.js).
   Le brouillon est gardé le temps de la session (sessionStorage) :
   il survit à un rechargement, pas à la fermeture de l'onglet. La photo / le GIF
   du polaroïd n'y est pas gardé (trop lourd). */
(function () {
  'use strict';

  var $ = function (s) { return document.querySelector(s); };
  var L = window.Letter, D = window.Diary;
  var KEY = 'story-draft';
  var JPEG_QUALITY = 0.93;
  var AVATAR = 330;           // côté de la photo du tampon (2 × rayon dans la lettre, avec marge)
  var MEDIA_LONG = 640;       // grand côté de la photo / du GIF gardé en mémoire (on peut zoomer un peu)
  var MEDIA_FRAMES = 60;
  var MEDIA_SEC = 6;
  // limites de X pour un GIF : 1280 × 1080 px, et 5 Mo depuis l'appli mobile (15 Mo sur le web)
  var GIF_MAX_BYTES = 5 * 1024 * 1024, GIF_MAX_W = 1280, GIF_MAX_H = 1080;

  var state = {
    style: 'normal', layout: 'left', theme: 'rose', font: 'garamond', photo: null, mode: 'edit',
    media: null,                // { w, h, frames: [canvas], delay, still }
    crop: { z: 1, cx: 0.5, cy: 0.5 },
    busy: false
  };
  var titleInput = $('#title-input'), nameInput = $('#name'), textInput = $('#text'), captionInput = $('#caption');
  var canvas = $('#letter'), toastEl = $('#toast'), touch = $('#photo-touch');

  // ---------- Cadre, agencement, thèmes et polices ----------
  Array.prototype.forEach.call(document.querySelectorAll('[data-style]'), function (b) {
    b.addEventListener('click', function () { state.style = b.dataset.style; syncChoices(); changed(); });
  });
  Array.prototype.forEach.call(document.querySelectorAll('[data-layout]'), function (b) {
    b.addEventListener('click', function () { state.layout = b.dataset.layout; syncChoices(); changed(); });
  });

  var themesEl = $('#themes');
  Object.keys(L.THEMES).forEach(function (k) {
    var t = L.THEMES[k], b = document.createElement('button');
    b.type = 'button';
    b.className = 'swatch';
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-label', t.label);
    b.dataset.key = k;
    b.style.setProperty('--paper', t.paper);
    b.style.setProperty('--frame', t.frame);
    b.addEventListener('click', function () { state.theme = k; syncChoices(); changed(); });
    themesEl.appendChild(b);
  });

  var fontsEl = $('#fonts');
  Object.keys(L.FONTS).forEach(function (k) {
    var f = L.FONTS[k], b = document.createElement('button');
    b.type = 'button';
    b.className = 'font-chip';
    b.setAttribute('role', 'radio');
    b.dataset.key = k;
    b.innerHTML = '<b></b><span></span>';
    b.querySelector('b').textContent = 'Aa';
    b.querySelector('b').style.fontFamily = '"' + f.family + '", Georgia, serif';
    b.querySelector('span').textContent = f.label;
    b.addEventListener('click', function () { state.font = k; syncChoices(); changed(); });
    fontsEl.appendChild(b);
  });

  function checkAll(sel, attr, value) {
    Array.prototype.forEach.call(document.querySelectorAll(sel), function (b) {
      b.setAttribute('aria-checked', b.dataset[attr] === value ? 'true' : 'false');
    });
  }
  function syncChoices() {
    checkAll('[data-style]', 'style', state.style);
    checkAll('[data-layout]', 'layout', state.layout);
    checkAll('#themes .swatch', 'key', state.theme);
    checkAll('#fonts .font-chip', 'key', state.font);
    var journal = state.style === 'journal';
    Array.prototype.forEach.call(document.querySelectorAll('[data-journal]'), function (el) { el.hidden = !journal; });
    $('#preview').classList.toggle('is-journal', journal);
    // le texte s'écrit dans la police choisie : on voit déjà le style
    textInput.style.fontFamily = '"' + L.FONTS[state.font].family + '", Georgia, serif';
    titleInput.style.fontFamily = textInput.style.fontFamily;
    grow(); // une autre police, une autre hauteur de texte
  }

  // ---------- Tampon ----------
  var photoInput = $('#photo-input'), avatarImg = $('#avatar-img');
  photoInput.addEventListener('change', function () {
    var file = photoInput.files && photoInput.files[0];
    photoInput.value = '';
    if (!file) return;
    var url = URL.createObjectURL(file), img = new Image();
    img.onload = function () {
      // recadrage carré au centre, comme une photo de profil
      var s = Math.min(img.naturalWidth, img.naturalHeight), c = document.createElement('canvas');
      c.width = c.height = AVATAR;
      var ctx = c.getContext('2d');
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, (img.naturalWidth - s) / 2, (img.naturalHeight - s) / 2, s, s, 0, 0, AVATAR, AVATAR);
      URL.revokeObjectURL(url);
      setPhoto(c);
      changed();
    };
    img.onerror = function () { URL.revokeObjectURL(url); toast('Photo illisible'); };
    img.src = url;
  });
  $('#btn-photo-clear').addEventListener('click', function () { setPhoto(null); changed(); });

  function setPhoto(c) {
    state.photo = c;
    $('#avatar').classList.toggle('has-photo', !!c);
    avatarImg.hidden = !c;
    if (c) avatarImg.src = c.toDataURL('image/jpeg', 0.85);
    $('#btn-photo-clear').hidden = !c;
  }

  // ---------- Photo ou GIF du polaroïd ----------
  var mediaInput = $('#media-input');
  mediaInput.addEventListener('change', function () {
    var file = mediaInput.files && mediaInput.files[0];
    mediaInput.value = '';
    if (!file || state.busy) return;
    busy('Lecture…', 0.02);
    AnimSource.load(file, { long: MEDIA_LONG, maxFrames: MEDIA_FRAMES, maxSec: MEDIA_SEC, fps: 10, onProgress: progress })
      .then(function (a) {
        var frames = a.raw.map(function (r) {
          var c = document.createElement('canvas');
          c.width = a.w; c.height = a.h;
          c.getContext('2d').putImageData(new ImageData(r, a.w, a.h), 0, 0);
          return c;
        });
        done();
        setMedia({ w: a.w, h: a.h, frames: frames, delay: a.delay, still: frames.length < 2 });
        state.crop = { z: 1, cx: 0.5, cy: 0.5 };
        changed();
        if (!state.media.still) toast('GIF chargé : l’export sera animé');
      })
      .catch(function (err) {
        done();
        toast(err && err.message === 'video' ? 'Vidéo illisible par ce navigateur' : 'Fichier illisible');
      });
  });
  $('#btn-media-clear').addEventListener('click', function () { setMedia(null); changed(); });

  function setMedia(m) {
    state.media = m;
    var thumb = $('#media-thumb');
    $('#media-pick').classList.toggle('has-photo', !!m);
    thumb.hidden = !m;
    if (m) thumb.src = m.frames[0].toDataURL('image/jpeg', 0.8);
    $('#btn-media-clear').hidden = !m;
    $('#media-label').textContent = m ? 'Changer' : 'Choisir une photo, un GIF ou une vidéo';
  }

  // ---------- Texte ----------
  function grow() {
    // le champ suit la hauteur du texte ; on garde la position de défilement
    var sc = $('#edit'), top = sc.scrollTop;
    textInput.style.height = 'auto';
    textInput.style.height = Math.max(260, textInput.scrollHeight + 2) + 'px';
    sc.scrollTop = top;
  }
  function count() {
    var n = textInput.value.trim().length;
    $('#counter').textContent = n ? n.toLocaleString('fr-FR') + ' caractère' + (n > 1 ? 's' : '') : '';
  }
  [titleInput, nameInput, textInput, captionInput].forEach(function (el) { el.addEventListener('input', changed); });
  textInput.addEventListener('input', function () { grow(); count(); });

  $('#btn-paste').addEventListener('click', function () {
    if (!navigator.clipboard || !navigator.clipboard.readText) { toast('Faites un appui long dans le champ puis « Coller »'); return; }
    navigator.clipboard.readText().then(function (txt) {
      if (!txt) { toast('Presse-papiers vide'); return; }
      var a = textInput.selectionStart, b = textInput.selectionEnd, v = textInput.value;
      if (document.activeElement !== textInput) { a = b = v.length; if (v && !/\n$/.test(v)) txt = '\n' + txt; }
      textInput.value = v.slice(0, a) + txt + v.slice(b);
      textInput.dispatchEvent(new Event('input'));
      toast('Texte collé');
    }).catch(function () { toast('Faites un appui long dans le champ puis « Coller »'); });
  });

  // ---------- Brouillon (session) ----------
  var saveTimer = 0;
  function changed() {
    scheduleSave();
    if (state.mode === 'preview') draw();
  }
  function scheduleSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveDraft, 400);
  }
  function saveDraft() {
    try {
      sessionStorage.setItem(KEY, JSON.stringify({
        style: state.style, layout: state.layout, theme: state.theme, font: state.font,
        title: titleInput.value, name: nameInput.value, text: textInput.value, caption: captionInput.value,
        photo: state.photo ? state.photo.toDataURL('image/jpeg', 0.85) : null
      }));
    } catch (e) { /* stockage plein ou interdit : tant pis, rien n'est perdu à l'écran */ }
  }
  function loadDraft() {
    var d = null;
    try { d = JSON.parse(sessionStorage.getItem(KEY)); } catch (e) { d = null; }
    if (!d) return;
    if (d.style === 'journal' || d.style === 'brut') state.style = d.style;
    if (D.LAYOUTS[d.layout]) state.layout = d.layout;
    if (L.THEMES[d.theme]) state.theme = d.theme;
    if (L.FONTS[d.font]) state.font = d.font;
    titleInput.value = d.title || '';
    nameInput.value = d.name || '';
    textInput.value = d.text || '';
    captionInput.value = d.caption || '';
    if (d.photo) {
      var img = new Image();
      img.onload = function () {
        var c = document.createElement('canvas');
        c.width = c.height = AVATAR;
        c.getContext('2d').drawImage(img, 0, 0, AVATAR, AVATAR);
        setPhoto(c);
        if (state.mode === 'preview') draw();
      };
      img.src = d.photo;
    }
  }

  // ---------- Écrire / Aperçu ----------
  function data(preview) {
    return {
      theme: state.theme, font: state.font, title: titleInput.value, name: nameInput.value, text: textInput.value,
      photo: state.photo, layout: state.layout, caption: captionInput.value, raw: state.style === 'brut',
      media: state.media, crop: state.crop, preview: !!preview
    };
  }
  function fontsReady(d) {
    var list = [d.font];
    if (state.style === 'journal' && d.caption.trim()) list.push('plume');
    return Promise.all(list.map(function (k) { return L.loadFont(k).catch(function () { /* Georgia en secours */ }); }));
  }

  // Journal : la page fixe est gardée à part (« under ») ; seule la photo est redessinée
  var under = document.createElement('canvas'), info = null, shown = null, frame = 0;
  var spreadsEl = $('#spreads'), photoCanvas = null;   // photoCanvas : la double page du polaroïd
  var drawJob = 0;
  function draw() {
    var id = ++drawJob, d = data(true);
    return fontsReady(d).then(function () {
      if (id !== drawJob) return;
      var journal = state.style === 'journal';
      canvas.hidden = journal;
      spreadsEl.hidden = !journal;
      info = shown = photoCanvas = null;
      if (!journal) { L.render(canvas, d); placeTouch(); return; }
      // une toile par double page ; celle du polaroïd garde sa page fixe à part (« under »)
      var S = D.render(under, d, { skipTop: true, spread: 0 }).spreads;
      while (spreadsEl.children.length < S) spreadsEl.appendChild(document.createElement('canvas'));
      while (spreadsEl.children.length > S) spreadsEl.removeChild(spreadsEl.lastChild);
      for (var s = 0; s < S; s++) {
        var cv = spreadsEl.children[s];
        cv.setAttribute('aria-label', 'Double page ' + (s + 1) + ' sur ' + S);
        var inf = D.render(under, d, { skipTop: true, spread: s });
        if (inf.photoSpread !== s) { D.render(cv, d, { spread: s }); continue; }
        info = inf;
        shown = d;
        photoCanvas = cv;
        cv.width = under.width;
        cv.height = under.height;
        var c = cv.getContext('2d');
        c.drawImage(under, 0, 0);
        c.setTransform(inf.k, 0, 0, inf.k, 0, 0);
        D.drawTop(c, inf, d, frame);
        c.setTransform(1, 0, 0, 1, 0, 0);
      }
      // « under » doit rester la page fixe de la double page au polaroïd
      if (info) D.render(under, d, { skipTop: true, spread: info.spread });
      placeTouch();
    });
  }

  function paintPhoto() {
    if (!info || !info.pol) return;
    var b = info.pol.bbox, k = info.k, c = photoCanvas.getContext('2d');
    var x = Math.floor(b.x * k), y = Math.floor(b.y * k), w = Math.ceil(b.x1 * k) - x, h = Math.ceil(b.y1 * k) - y;
    c.save();
    c.drawImage(under, x, y, w, h, x, y, w, h);
    c.beginPath(); c.rect(x, y, w, h); c.clip();
    c.setTransform(k, 0, 0, k, 0, 0);
    shown.crop = state.crop;
    D.drawTop(c, info, shown, frame);
    c.restore();
  }

  // animation du GIF dans l'aperçu, et redessin quand on cadre
  var dirty = false, acc = 0, last = 0;
  function tick(now) {
    requestAnimationFrame(tick);
    var m = state.media;
    if (state.mode === 'preview' && info && info.pol && m && m.frames.length > 1) {
      acc += Math.min(200, now - (last || now));
      while (acc >= m.delay * 10) { acc -= m.delay * 10; frame = (frame + 1) % m.frames.length; dirty = true; }
    }
    last = now;
    if (dirty) { dirty = false; paintPhoto(); }
  }
  requestAnimationFrame(tick);

  function setMode(mode) {
    state.mode = mode;
    $('#edit').hidden = mode !== 'edit';
    $('#preview').hidden = mode !== 'preview';
    ['edit', 'preview'].forEach(function (m) {
      var b = $('#btn-' + m);
      b.classList.toggle('is-active', m === mode);
      b.setAttribute('aria-pressed', m === mode ? 'true' : 'false');
    });
    if (mode === 'preview') {
      if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
      $('#preview').scrollTop = 0;
      draw();
    } else grow();
  }
  $('#btn-edit').addEventListener('click', function () { setMode('edit'); });
  $('#btn-preview').addEventListener('click', function () { setMode('preview'); });

  // ---------- Cadrer la photo dans le polaroïd ----------
  // Une zone tactile est posée sur la fenêtre du polaroïd : glisser déplace, pincer zoome.
  function placeTouch() {
    var wr = info && info.pol ? D.windowRect(info) : null;
    touch.hidden = !wr || state.mode !== 'preview';
    $('#preview-hint').hidden = !wr || !state.media;
    if (!wr) return;
    var sc = photoCanvas.clientWidth / info.W;
    touch.style.width = wr.w * sc + 'px';
    touch.style.height = wr.h * sc + 'px';
    touch.style.left = photoCanvas.offsetLeft + wr.cx * sc - wr.w * sc / 2 + 'px';
    touch.style.top = photoCanvas.offsetTop + wr.cy * sc - wr.h * sc / 2 + 'px';
    touch.style.transform = 'rotate(' + wr.rot + 'rad)';
    touch.classList.toggle('is-empty', !state.media);
    touch.setAttribute('aria-label', state.media ? 'Cadrer la photo' : 'Choisir une photo ou un GIF');
  }
  window.addEventListener('resize', placeTouch);

  var pointers = new Map(), gesture = null, lastTap = 0;
  function spread() {
    var p = Array.from(pointers.values());
    return Math.max(10, Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y));
  }
  touch.addEventListener('pointerdown', function (e) {
    if (!state.media) return;
    try { touch.setPointerCapture(e.pointerId); } catch (err) { /* rien */ }
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    var cr = state.crop;
    if (pointers.size === 1) gesture = { type: 'pan', x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY };
    else if (pointers.size === 2) gesture = { type: 'pinch', d0: spread(), z0: cr.z };
  });
  touch.addEventListener('pointermove', function (e) {
    if (!pointers.has(e.pointerId) || !gesture) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    var m = state.media, wr = D.windowRect(info), cr = state.crop;
    if (gesture.type === 'pan' && pointers.size === 1) {
      // le geste est tourné comme le polaroïd ; puis converti en pixels de l'image
      var dx = e.clientX - gesture.x, dy = e.clientY - gesture.y, cs = Math.cos(-wr.rot), sn = Math.sin(-wr.rot);
      var lx = dx * cs - dy * sn, ly = dx * sn + dy * cs;
      gesture.x = e.clientX; gesture.y = e.clientY;
      var s = D.cropSrc(m.w, m.h, wr.w, wr.h, cr), perCss = s.sw / (wr.w * photoCanvas.clientWidth / info.W);
      cr.cx -= lx * perCss / m.w;
      cr.cy -= ly * perCss / m.h;
    } else if (gesture.type === 'pinch' && pointers.size >= 2) {
      cr.z = Math.min(5, Math.max(1, gesture.z0 * spread() / gesture.d0));
    }
    clampCrop();
  });
  function endPointer(e) {
    if (!pointers.delete(e.pointerId)) return;
    var g = gesture;
    gesture = pointers.size ? { type: 'settle' } : null;
    if (!g || g.type !== 'pan' || e.type !== 'pointerup' || Math.hypot(e.clientX - g.sx, e.clientY - g.sy) > 8) return;
    var now = Date.now();
    if (now - lastTap < 320) {
      state.crop = { z: 1, cx: 0.5, cy: 0.5 };
      clampCrop();
      lastTap = 0;
    } else lastTap = now;
  }
  touch.addEventListener('pointerup', endPointer);
  touch.addEventListener('pointercancel', endPointer);
  touch.addEventListener('click', function () { if (!state.media && !state.busy) mediaInput.click(); });
  touch.addEventListener('wheel', function (e) {
    if (!state.media) return;
    e.preventDefault();
    state.crop.z = Math.min(5, Math.max(1, state.crop.z * Math.exp(-e.deltaY * 0.0015)));
    clampCrop();
  }, { passive: false });

  // le centre reste là où l'image couvre encore toute la fenêtre
  function clampCrop() {
    var m = state.media, wr = info && D.windowRect(info);
    if (!m || !wr) return;
    var s = D.cropSrc(m.w, m.h, wr.w, wr.h, state.crop);
    state.crop.cx = (s.sx + s.sw / 2) / m.w;
    state.crop.cy = (s.sy + s.sh / 2) / m.h;
    dirty = true;
  }

  // ---------- Export ----------
  // Une image par double page : JPEG, sauf la double page du polaroïd si la photo est animée (GIF).
  var sheet = $('#save-sheet'), shareBtn = $('#btn-share'), downloadBtn = $('#btn-download');
  var exported = [], worker = null;   // exported : [{ file, url, name, ext, bytes }]

  $('#btn-save').addEventListener('click', function () {
    if (state.busy) return;
    if (!textInput.value.trim() && !titleInput.value.trim()) { toast('Écrivez d’abord votre texte'); return; }
    if (state.style === 'journal') { exportJournal(); return; }
    draw().then(function () {
      canvas.toBlob(function (blob) {
        if (!blob) { toast('Export impossible'); return; }
        showResults([{ blob: blob, ext: 'jpg' }]);
      }, 'image/jpeg', JPEG_QUALITY);
    });
  });

  function exportJournal() {
    var d = data(false), results = [];
    busy('Préparation…', 0);
    fontsReady(d).then(function () {
      var first = D.render(document.createElement('canvas'), d, { skipTop: true, spread: 0 }), S = first.spreads;
      var gifSpread = d.media && d.media.frames.length > 1 ? first.photoSpread : -1;
      (function next(s) {
        if (s >= S) { done(); showResults(results); return; }
        var label = S > 1 ? 'Double page ' + (s + 1) + ' / ' + S : '';
        exportSpread(d, s, s === gifSpread, function (p, text) { progress((s + p) / S, label ? label + ' · ' + text : text); })
          .then(function (r) { results.push(r); next(s + 1); })
          .catch(function (err) { done(); toast(err && err.message === 'gif' ? 'Création du GIF impossible' : 'Export impossible'); });
      })(0);
    }).catch(function () { done(); toast('Export impossible'); });
  }

  // → Promise<{ blob, ext, bytes }>
  function exportSpread(d, s, asGif, onProgress) {
    var und = document.createElement('canvas');
    var inf = D.render(und, d, asGif ? { skipTop: true, spread: s, maxW: GIF_MAX_W, maxH: GIF_MAX_H } : { skipTop: true, spread: s });
    var W = und.width, H = und.height, k = inf.k;
    var out = document.createElement('canvas');
    out.width = W; out.height = H;
    var oc = out.getContext('2d', { willReadFrequently: true });
    oc.drawImage(und, 0, 0);
    oc.setTransform(k, 0, 0, k, 0, 0);
    D.drawTop(oc, inf, d, 0);
    oc.setTransform(1, 0, 0, 1, 0, 0);
    var m = d.media;
    if (!asGif || !inf.pol) {
      onProgress(0.5, 'Image…');
      return new Promise(function (resolve, reject) {
        out.toBlob(function (blob) {
          if (blob) resolve({ blob: blob, ext: 'jpg' }); else reject(new Error('jpg'));
        }, 'image/jpeg', JPEG_QUALITY);
      });
    }
    // GIF : la page est fixe, seul le polaroïd change d'une image à l'autre
    var b = inf.pol.bbox, bx = Math.floor(b.x * k), by = Math.floor(b.y * k);
    var bw = Math.min(W, Math.ceil(b.x1 * k)) - bx, bh = Math.min(H, Math.ceil(b.y1 * k)) - by;
    var bg = oc.getImageData(0, 0, W, H).data.buffer;
    var fc = document.createElement('canvas');
    fc.width = bw; fc.height = bh;
    var fx = fc.getContext('2d', { willReadFrequently: true });
    var frames = [], n = m.frames.length;
    return new Promise(function (resolve) {
      (function step(i) {
        if (i >= n) { resolve(); return; }
        fx.setTransform(1, 0, 0, 1, 0, 0);
        fx.drawImage(und, bx, by, bw, bh, 0, 0, bw, bh);
        fx.setTransform(k, 0, 0, k, -bx, -by);
        D.drawTop(fx, inf, d, i);
        frames.push(fx.getImageData(0, 0, bw, bh).data.buffer);
        onProgress((i + 1) / n * 0.3, 'Images ' + (i + 1) + ' / ' + n);
        if (i % 8 === 7) setTimeout(function () { step(i + 1); }, 0); else step(i + 1);
      })(0);
    }).then(function () {
      return encode(bg, W, H, { x: bx, y: by, w: bw, h: bh }, frames, m.delay, onProgress);
    });
  }

  function encode(bg, W, H, box, frames, delay, onProgress) {
    onProgress(0.3, 'Encodage du GIF…');
    return new Promise(function (resolve, reject) {
      worker = new Worker('../../assets/js/gif-compose-worker.js');
      worker.onmessage = function (e) {
        var msg = e.data;
        if (msg.type === 'progress') { onProgress(0.3 + msg.p * 0.7, msg.attempt ? 'Encodage (plus léger)…' : 'Encodage du GIF…'); return; }
        worker.terminate(); worker = null;
        if (msg.type !== 'done') { reject(new Error('gif')); return; }
        resolve({ blob: new Blob([msg.buffer], { type: 'image/gif' }), ext: 'gif', bytes: msg.bytes });
      };
      worker.onerror = function () {
        if (worker) { worker.terminate(); worker = null; }
        reject(new Error('gif'));
      };
      worker.postMessage({ bg: bg, W: W, H: H, box: box, frames: frames, delay: delay, maxBytes: GIF_MAX_BYTES }, [bg].concat(frames));
    });
  }

  function showResults(list) {
    exported.forEach(function (x) { URL.revokeObjectURL(x.url); });
    var ts = timestamp(), many = list.length > 1, box = $('#save-previews');
    exported = list.map(function (r, i) {
      var name = 'story-' + ts + (many ? '-' + (i + 1) : '') + '.' + r.ext, file = null;
      try { file = new File([r.blob], name, { type: r.ext === 'gif' ? 'image/gif' : 'image/jpeg' }); } catch (e) { file = null; }
      return { file: file, url: URL.createObjectURL(r.blob), name: name, ext: r.ext, bytes: r.bytes };
    });
    box.innerHTML = '';
    box.classList.toggle('is-multi', many);
    exported.forEach(function (x, i) {
      var img = document.createElement('img');
      img.src = x.url;
      img.alt = many ? 'Double page ' + (i + 1) : 'Aperçu';
      box.appendChild(img);
    });
    downloadBtn.href = exported[0].url;
    downloadBtn.download = exported[0].name;
    downloadBtn.textContent = many ? 'Télécharger les ' + exported.length + ' fichiers' : 'Télécharger le fichier';
    var files = exported.map(function (x) { return x.file; });
    var canShare = files.every(Boolean) && !!(navigator.canShare && navigator.canShare({ files: files }));
    shareBtn.hidden = !canShare;
    $('#save-title').textContent = many ? 'Vos ' + exported.length + ' doubles pages sont prêtes' : 'Votre image est prête';
    var gifs = exported.filter(function (x) { return x.ext === 'gif'; });
    var size = gifs.length ? (many ? 'La double page ' + (exported.indexOf(gifs[0]) + 1) + ' est un GIF animé' : 'GIF animé') +
      ' de ' + (gifs[0].bytes / 1048576).toFixed(1).replace('.', ',') + ' Mo. ' : '';
    $('#save-hint').textContent = (many ? exported.length + ' images, à publier ensemble dans le même post. ' : '') + size + (canShare
      ? 'Touchez « Enregistrer dans Photos » puis « Enregistrer ». Vous pouvez aussi faire un appui long sur un aperçu.'
      : 'Téléchargez les fichiers, ou faites un appui long sur un aperçu pour l’enregistrer.');
    sheet.hidden = false;
  }
  // plusieurs fichiers : un téléchargement par fichier, l'un après l'autre
  downloadBtn.addEventListener('click', function (e) {
    if (exported.length < 2) return;
    e.preventDefault();
    exported.forEach(function (x, i) {
      setTimeout(function () {
        var a = document.createElement('a');
        a.href = x.url;
        a.download = x.name;
        document.body.appendChild(a);
        a.click();
        a.remove();
      }, i * 400);
    });
  });
  shareBtn.addEventListener('click', function () {
    var files = exported.map(function (x) { return x.file; });
    if (!files.length) return;
    navigator.share({ files: files }).then(function () {
      closeSheet();
      toast(files.length > 1 ? 'Images enregistrées' : 'Image enregistrée');
    }).catch(function (err) {
      if (err && err.name === 'AbortError') return;
      downloadBtn.click();
    });
  });
  function closeSheet() { sheet.hidden = true; }
  $('#btn-close-sheet').addEventListener('click', closeSheet);
  sheet.addEventListener('click', function (e) { if (e.target === sheet) closeSheet(); });

  // ---------- Petits outils ----------
  function busy(text, p) {
    state.busy = true;
    $('#status').hidden = false;
    progress(p, text);
  }
  function done() {
    state.busy = false;
    $('#status').hidden = true;
  }
  function progress(p, text) {
    if (text) $('#status-text').textContent = text;
    $('#progress-bar').style.width = Math.round(p * 100) + '%';
  }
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

  loadDraft();
  syncChoices();
  count();
  setMode('edit');
  // l'aperçu se redessine quand une police finit d'arriver
  if (document.fonts && document.fonts.addEventListener) {
    document.fonts.addEventListener('loadingdone', function () { if (state.mode === 'preview') draw(); else grow(); });
  }
})();
