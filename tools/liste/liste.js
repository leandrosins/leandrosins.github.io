/* Liste Maker : interface. 100 % local (aucune ressource externe).
   Deux modes : « Créer une liste » (image vierge, avec la liste codée dans sa frise) et
   « Répondre » (on importe une image vierge, on retrouve la liste, on répond, on exporte).
   Le brouillon est gardé le temps de la session (sessionStorage). */
(function () {
  'use strict';

  var $ = function (s) { return document.querySelector(s); };
  var L = window.Letter, A = window.ListeArt, C = window.ListeCode;
  var KEY = 'liste-draft';
  var JPEG_QUALITY = 0.93;
  var MAX_SIDE = 4096;            // image importée : au-delà, on la réduit (les cases restent lisibles)
  var UI_T = { paper: '#141821', ink: '#eef1f7' };   // icônes dessinées dans l'interface (fond sombre)

  var state = {
    mode: 'home',                 // 'home' (les deux gros boutons) | 'create' | 'reply'
    view: 'edit', kind: 'q', icon: 'flame', frame: 'mosaic', theme: 'rose', font: 'garamond',
    month: '',                    // le mois : 'AAAA-MM'
    monthItems: [],               // le mois : un item par jour (texte)
    reply: null,                  // { data, answers }
    busy: false
  };
  var importInput = $('#import-input');
  var titleInput = $('#title-input'), itemsInput = $('#items'), canvas = $('#sheet-canvas'), toastEl = $('#toast');

  // ---------- Choix ----------
  function bindRadio(attr, key) {
    Array.prototype.forEach.call(document.querySelectorAll('[data-' + attr + ']'), function (b) {
      b.addEventListener('click', function () {
        state[key] = b.dataset[attr];
        syncChoices();
        if (key === 'mode') {
          syncMode();
          // « Répondre à une liste » : on propose tout de suite de choisir l'image
          if (state.mode === 'reply' && !state.reply) importInput.click();
          return;
        }
        changed();
      });
    });
  }
  bindRadio('mode', 'mode');
  bindRadio('kind', 'kind');
  bindRadio('frame', 'frame');

  var themesEl = $('#themes');
  Object.keys(L.THEMES).forEach(function (k) {
    var t = L.THEMES[k], b = document.createElement('button');
    b.type = 'button';
    b.className = 'swatch';
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-label', t.label);
    b.dataset.key = k;
    b.style.setProperty('--paper', t.paper);
    b.style.setProperty('--frame', [].concat(A.mosaic(k, t))[0]);   // la teinte la plus sombre de la frise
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

  var iconsEl = $('#icons');
  Object.keys(A.ICONS).forEach(function (k) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'icon-chip';
    b.setAttribute('role', 'radio');
    b.dataset.key = k;
    b.appendChild(iconCanvas(k, 2, 34));
    var s = document.createElement('span');
    s.textContent = A.ICONS[k].label;
    b.appendChild(s);
    b.addEventListener('click', function () { state.icon = k; syncChoices(); changed(); });
    iconsEl.appendChild(b);
  });

  function iconCanvas(key, st, css) {
    var cv = document.createElement('canvas'), dpr = Math.min(3, window.devicePixelRatio || 1), s = Math.round(css * dpr);
    cv.width = cv.height = s;
    paintIcon(cv, key, st);
    return cv;
  }
  function paintIcon(cv, key, st) {
    var c = cv.getContext('2d'), s = cv.width;
    c.clearRect(0, 0, s, s);
    A.icon(c, key, A.ICONS[key], s / 2, s / 2, s * 0.86, st, UI_T);
  }

  function checkAll(sel, attr, value) {
    Array.prototype.forEach.call(document.querySelectorAll(sel), function (b) {
      b.setAttribute('aria-checked', b.dataset[attr] === value ? 'true' : 'false');
    });
  }
  function syncChoices() {
    checkAll('[data-mode]', 'mode', state.mode);
    checkAll('[data-kind]', 'kind', state.kind);
    checkAll('[data-frame]', 'frame', state.frame);
    checkAll('.swatch', 'key', state.theme);
    checkAll('.font-chip', 'key', state.font);
    checkAll('.icon-chip', 'key', state.icon);
    $('#icon-field').hidden = state.kind !== 'n';
    $('#week-field').hidden = state.kind !== 'w';
    $('#month-field').hidden = state.kind !== 'm';
    $('#items-field').hidden = state.kind === 'w' || state.kind === 'm';
    if (state.kind === 'w') Array.prototype.forEach.call(weekInputs, grow);
    if (state.kind === 'm') buildMonth();
  }
  function syncMode() {
    var home = state.mode === 'home', reply = state.mode === 'reply';
    $('#landing').hidden = !home;
    $('#toolbar').hidden = home;
    $('#app-title').textContent = home ? 'Liste Maker' : reply ? 'Répondre à une liste' : 'Créer une liste';
    $('#btn-back').setAttribute('aria-label', home ? 'Retour à l’accueil' : 'Retour au choix');
    $('#create').hidden = reply;
    $('#reply').hidden = !reply;
    $('#btn-edit-label').textContent = reply ? 'Répondre' : 'Écrire';
    syncReply();
    if (home) { $('#edit').hidden = true; $('#preview').hidden = true; state.view = 'edit'; }
    else setView('edit');
  }
  // la flèche ramène d'abord aux deux choix, puis à l'accueil du site
  $('#btn-back').addEventListener('click', function (e) {
    if (state.mode === 'home') return;
    e.preventDefault();
    state.mode = 'home';
    syncMode();
  });

  // ---------- Items ----------
  function items() {
    return itemsInput.value.split('\n').map(function (s) { return s.trim(); }).filter(Boolean).slice(0, A.MAX_ITEMS);
  }
  function count() {
    var n = itemsInput.value.split('\n').filter(function (s) { return s.trim(); }).length;
    $('#counter').textContent = !n ? '' : n > A.MAX_ITEMS ? n + ' items : seuls les ' + A.MAX_ITEMS + ' premiers seront gardés'
      : n + ' item' + (n > 1 ? 's' : '');
  }
  function grow(el) {
    var sc = $('#edit'), top = sc.scrollTop;
    el.style.height = 'auto';
    el.style.height = el.scrollHeight + 2 + 'px';
    sc.scrollTop = top;
  }
  [titleInput, itemsInput].forEach(function (el) { el.addEventListener('input', changed); });
  itemsInput.addEventListener('input', function () { grow(itemsInput); count(); });

  $('#btn-paste').addEventListener('click', function () {
    if (!navigator.clipboard || !navigator.clipboard.readText) { toast('Faites un appui long dans le champ puis « Coller »'); return; }
    navigator.clipboard.readText().then(function (txt) {
      if (!txt) { toast('Presse-papiers vide'); return; }
      var a = itemsInput.selectionStart, b = itemsInput.selectionEnd, v = itemsInput.value;
      if (document.activeElement !== itemsInput) { a = b = v.length; if (v && !/\n$/.test(v)) txt = '\n' + txt; }
      itemsInput.value = v.slice(0, a) + txt + v.slice(b);
      itemsInput.dispatchEvent(new Event('input'));
      toast('Texte collé');
    }).catch(function () { toast('Faites un appui long dans le champ puis « Coller »'); });
  });

  // ---------- La semaine : un champ par jour ----------
  var weekInputs = [];
  A.DAYS.forEach(function (name, k) {
    var box = document.createElement('div'), lab = document.createElement('label'), ta = document.createElement('textarea');
    box.className = 'day';
    lab.className = 'day-name';
    lab.textContent = name;
    lab.htmlFor = ta.id = 'week-' + k;
    ta.className = 'input';
    ta.rows = 1;
    ta.placeholder = 'Un item par ligne (' + A.MAX_DAY_ITEMS + ' au plus)';
    ta.addEventListener('input', function () { grow(ta); changed(); });
    box.appendChild(lab);
    box.appendChild(ta);
    $('#week-days').appendChild(box);
    weekInputs.push(ta);
  });
  function weekDays() {
    return weekInputs.map(function (ta) {
      return ta.value.split('\n').map(function (t) { return t.trim(); }).filter(Boolean).slice(0, A.MAX_DAY_ITEMS);
    });
  }

  // ---------- Le mois : le calendrier se construit selon le mois choisi ----------
  var monthInput = $('#month-input'), builtMonth = '';
  monthInput.addEventListener('change', function () {
    if (!monthInput.value) return;
    state.month = A.parseMonth(monthInput.value).key;
    buildMonth();
    changed();
  });
  function buildMonth() {
    var pm = A.parseMonth(state.month);
    state.month = pm.key;
    if (monthInput.value !== pm.key) monthInput.value = pm.key;
    if (builtMonth === pm.key) return;
    builtMonth = pm.key;
    var box = $('#month-days'), short = ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'];
    box.innerHTML = '';
    for (var i = 0; i < pm.days; i++) {
      (function (i) {
        var wd = (pm.first + i) % 7, row = document.createElement('div'), lab = document.createElement('label'), inp = document.createElement('input');
        row.className = 'day day--month' + (wd > 4 ? ' is-weekend' : '');
        lab.className = 'day-name';
        lab.textContent = short[wd] + ' ' + (i + 1);
        lab.htmlFor = inp.id = 'month-' + i;
        inp.type = 'text';
        inp.className = 'input';
        inp.maxLength = A.MAX_MONTH_LEN;
        inp.autocomplete = 'off';
        inp.value = state.monthItems[i] || '';
        inp.addEventListener('input', function () { state.monthItems[i] = inp.value; changed(); });
        row.appendChild(lab);
        row.appendChild(inp);
        box.appendChild(row);
      })(i);
    }
  }
  function monthDays() {
    var pm = A.parseMonth(state.month), out = [];
    for (var i = 0; i < pm.days; i++) out.push((state.monthItems[i] || '').trim());
    return out;
  }

  // ---------- Répondre : importer une liste vierge ----------
  $('#btn-import').addEventListener('click', function () { if (!state.busy) importInput.click(); });
  $('#btn-reimport').addEventListener('click', function () { if (!state.busy) importInput.click(); });
  importInput.addEventListener('change', function () {
    var file = importInput.files && importInput.files[0];
    importInput.value = '';
    if (file) importFile(file);
  });

  function importFile(file) {
    busy('Lecture de l’image…', 0.2);
    loadImage(file).then(function (img) {
      var w = img.width, h = img.height, k = Math.min(1, MAX_SIDE / Math.max(w, h));
      var cv = document.createElement('canvas');
      cv.width = Math.round(w * k);
      cv.height = Math.round(h * k);
      var c = cv.getContext('2d', { willReadFrequently: true });
      c.drawImage(img, 0, 0, cv.width, cv.height);
      if (img.close) img.close();
      progress(0.5, 'Recherche de la liste…');
      return new Promise(function (resolve) {
        setTimeout(function () { resolve(C.read(c.getImageData(0, 0, cv.width, cv.height))); }, 30);
      });
    }).then(function (res) {
      if (!res) throw new Error('invalide');
      return A.unpack(res);
    }).then(function (d) {
      done();
      var answers, n;
      if (d.kind === 'w') {
        answers = d.days.map(function (l) { return l.map(function () { return false; }); });
        n = d.days.reduce(function (t, l) { return t + l.length; }, 0);
      } else if (d.kind === 'm') {
        answers = d.days.map(function () { return false; });
        n = d.days.filter(Boolean).length;
      } else {
        answers = d.items.map(function () { return d.kind === 'q' ? '' : d.kind === 'c' ? false : -1; });
        n = d.items.length;
      }
      state.reply = { data: d, answers: answers };
      syncReply();
      scheduleSave();
      $('#edit').scrollTop = 0;
      toast(n + ' item' + (n > 1 ? 's' : '') + ' retrouvé' + (n > 1 ? 's' : ''));
    }).catch(function (err) {
      done();
      showImportError(err && err.message === 'image'
        ? 'Image illisible.'
        : 'Image non valide : elle n’a pas été créée avec Liste Maker, ou elle est coupée ou trop petite. Ouvrez l’image en grand avant de l’enregistrer ou de la capturer.');
    });
  }
  function loadImage(file) {
    if (window.createImageBitmap) {
      return createImageBitmap(file).catch(function () { return loadTag(file); });
    }
    return loadTag(file);
  }
  function loadTag(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file), img = new Image();
      img.onload = function () { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('image')); };
      img.src = url;
    });
  }
  function showImportError(msg) {
    var p = $('#import-error');
    if (!p) {
      p = document.createElement('p');
      p.id = 'import-error';
      p.className = 'import-error';
      $('#reply').insertBefore(p, $('#reply').firstChild);
    }
    p.textContent = msg;
    p.hidden = false;
  }

  // le formulaire de réponse, item par item
  function syncReply() {
    var r = state.reply, err = $('#import-error');
    if (err) err.hidden = true;
    $('#reply-empty').hidden = !!r;
    $('#reply-form').hidden = !r;
    if (!r) return;
    var d = r.data, list = $('#answers');
    $('#reply-title').textContent = d.title || '';
    $('#reply-title').hidden = !d.title;
    $('#reply-kind').textContent = d.kind === 'q' ? 'Vos réponses' : d.kind === 'n' ? 'Vos notes, de 0 à 5'
      : d.kind === 'm' ? 'Cochez · ' + A.parseMonth(d.month).label : 'Cochez';
    list.innerHTML = '';
    // une case à cocher ; get / set : lire et écrire la réponse
    function checkRow(text, get, set) {
      var li = document.createElement('li');
      li.className = 'answer answer--check';
      li.setAttribute('role', 'checkbox');
      li.tabIndex = 0;
      li.innerHTML = '<span class="box"><svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7"/></svg></span><span class="answer-text"></span>';
      li.querySelector('.answer-text').textContent = text;
      li.setAttribute('aria-checked', get() ? 'true' : 'false');
      li.addEventListener('click', function () {
        set(!get());
        li.setAttribute('aria-checked', get() ? 'true' : 'false');
        changed();
      });
      list.appendChild(li);
    }
    function dayHead(text) {
      var h = document.createElement('li');
      h.className = 'reply-day';
      h.textContent = text;
      list.appendChild(h);
    }
    if (d.kind === 'w') {
      d.days.forEach(function (items, k) {
        if (!items.length) return;
        dayHead(A.DAYS[k]);
        items.forEach(function (text, i) {
          checkRow(text, function () { return r.answers[k][i]; }, function (v) { r.answers[k][i] = v; });
        });
      });
      return;
    }
    if (d.kind === 'm') {
      var pm = A.parseMonth(d.month), short = ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'];
      d.days.forEach(function (text, i) {
        if (!text) return;
        checkRow(short[(pm.first + i) % 7] + ' ' + (i + 1) + ' · ' + text, function () { return r.answers[i]; }, function (v) { r.answers[i] = v; });
      });
      return;
    }
    d.items.forEach(function (text, i) {
      var li = document.createElement('li');
      li.className = 'answer';
      if (d.kind === 'c') {
        li.className += ' answer--check';
        li.setAttribute('role', 'checkbox');
        li.tabIndex = 0;
        li.innerHTML = '<span class="box"><svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7"/></svg></span><span class="answer-text"></span>';
        li.querySelector('.answer-text').textContent = text;
        li.setAttribute('aria-checked', r.answers[i] ? 'true' : 'false');
        li.addEventListener('click', function () {
          r.answers[i] = !r.answers[i];
          li.setAttribute('aria-checked', r.answers[i] ? 'true' : 'false');
          changed();
        });
        list.appendChild(li);
        return;
      }
      var q = document.createElement('div');
      q.className = 'answer-q';
      q.innerHTML = '<b></b><span></span>';
      q.querySelector('b').textContent = (i + 1) + '.';
      q.querySelector('span').textContent = text;
      li.appendChild(q);
      if (d.kind === 'q') {
        var ta = document.createElement('textarea');
        ta.className = 'input';
        ta.rows = 1;
        ta.maxLength = 400;
        ta.placeholder = 'Votre réponse';
        ta.value = r.answers[i] || '';
        ta.addEventListener('input', function () { r.answers[i] = ta.value; grow(ta); changed(); });
        li.appendChild(ta);
        list.appendChild(li);
        grow(ta);
        return;
      }
      var rate = document.createElement('div');
      rate.className = 'rate';
      rate.setAttribute('role', 'radiogroup');
      var buttons = [];
      for (var k = 0; k <= 5; k++) {
        (function (k) {
          var b = document.createElement('button');
          b.type = 'button';
          b.setAttribute('role', 'radio');
          b.setAttribute('aria-label', 'Note ' + k);
          b.appendChild(iconCanvas(d.icon, 0, 36));
          var n = document.createElement('span');
          n.textContent = k;
          b.appendChild(n);
          b.addEventListener('click', function () {
            r.answers[i] = r.answers[i] === k ? -1 : k;   // toucher la note choisie l'enlève
            paintRate();
            changed();
          });
          buttons.push(b);
          rate.appendChild(b);
        })(k);
      }
      function paintRate() {
        var v = r.answers[i];
        buttons.forEach(function (b, k) {
          b.setAttribute('aria-checked', k === v ? 'true' : 'false');
          paintIcon(b.querySelector('canvas'), d.icon, v < 0 || k > v ? 0 : k === v ? 2 : 1);
        });
      }
      paintRate();
      li.appendChild(rate);
      list.appendChild(li);
    });
  }

  // ---------- Brouillon (session) ----------
  var saveTimer = 0;
  function changed() {
    scheduleSave();
    if (state.view === 'preview') draw();
  }
  function scheduleSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveDraft, 400);
  }
  function saveDraft() {
    try {
      sessionStorage.setItem(KEY, JSON.stringify({
        mode: state.mode, kind: state.kind, icon: state.icon, frame: state.frame, theme: state.theme, font: state.font,
        title: titleInput.value, items: itemsInput.value, reply: state.reply,
        week: weekInputs.map(function (ta) { return ta.value; }), month: state.month, monthItems: state.monthItems
      }));
    } catch (e) { /* stockage plein ou interdit : tant pis */ }
  }
  function loadDraft() {
    var d = null;
    try { d = JSON.parse(sessionStorage.getItem(KEY)); } catch (e) { d = null; }
    if (!d) return;
    if (A.KINDS[d.kind]) state.kind = d.kind;
    if (A.ICONS[d.icon]) state.icon = d.icon;
    if (A.FRAMES[d.frame]) state.frame = d.frame;
    if (L.THEMES[d.theme]) state.theme = d.theme;
    if (L.FONTS[d.font]) state.font = d.font;
    titleInput.value = d.title || '';
    itemsInput.value = d.items || '';
    if (Array.isArray(d.week)) weekInputs.forEach(function (ta, k) { ta.value = d.week[k] || ''; });
    if (d.month) state.month = d.month;
    if (Array.isArray(d.monthItems)) state.monthItems = d.monthItems;
    if (d.reply && d.reply.data && Array.isArray(d.reply.answers)) state.reply = d.reply;
  }

  // ---------- Aperçu ----------
  function data() {
    if (state.mode === 'reply') {
      if (!state.reply) return null;
      var r = state.reply;
      return Object.assign({}, r.data, { answers: r.answers });
    }
    return {
      kind: state.kind, icon: state.icon, frame: state.frame, theme: state.theme, font: state.font,
      title: titleInput.value, items: items(), answers: null,
      days: state.kind === 'w' ? weekDays() : state.kind === 'm' ? monthDays() : null, month: state.month
    };
  }
  function fontsReady(d) {
    var list = [d.font];
    if (d.answers && d.kind === 'q') list.push('plume');
    return Promise.all(list.map(function (k) { return L.loadFont(k).catch(function () { /* Georgia en secours */ }); }));
  }
  var drawJob = 0;
  function draw() {
    var id = ++drawJob, d = data(), hint = $('#preview-hint');
    canvas.hidden = !d;
    hint.hidden = !!d;
    if (!d) { hint.textContent = 'Importez d’abord une liste vierge, dans « Répondre ».'; return Promise.resolve(false); }
    return Promise.all([fontsReady(d), A.pack(d)]).then(function (res) {
      if (id !== drawJob) return false;
      A.render(canvas, d, res[1]);
      return true;
    });
  }

  function setView(view) {
    state.view = view;
    $('#edit').hidden = view !== 'edit';
    $('#preview').hidden = view !== 'preview';
    ['edit', 'preview'].forEach(function (m) {
      var b = $('#btn-' + m);
      b.classList.toggle('is-active', m === view);
      b.setAttribute('aria-pressed', m === view ? 'true' : 'false');
    });
    if (view === 'preview') {
      if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
      $('#preview').scrollTop = 0;
      draw();
    } else {
      grow(itemsInput);
      Array.prototype.forEach.call(document.querySelectorAll('.answer textarea'), grow);
    }
  }
  $('#btn-edit').addEventListener('click', function () { setView('edit'); });
  $('#btn-preview').addEventListener('click', function () { setView('preview'); });

  // ---------- Export ----------
  var sheet = $('#save-sheet'), shareBtn = $('#btn-share'), downloadBtn = $('#btn-download');
  var exported = null;

  $('#btn-save').addEventListener('click', function () {
    if (state.busy) return;
    var d = data();
    if (!d) { toast('Importez d’abord une liste vierge'); return; }
    if (!A.hasItems(d)) { toast('Ajoutez au moins un item'); return; }
    busy('Création de l’image…', 0.4);
    var out = document.createElement('canvas');
    Promise.all([fontsReady(d), A.pack(d)]).then(function (res) {
      A.render(out, d, res[1]);
      return new Promise(function (resolve, reject) {
        out.toBlob(function (blob) { if (blob) resolve(blob); else reject(new Error('jpg')); }, 'image/jpeg', JPEG_QUALITY);
      });
    }).then(function (blob) {
      done();
      showResult(blob, state.mode === 'reply');
    }).catch(function () { done(); toast('Export impossible'); });
  });

  function showResult(blob, answered) {
    if (exported) URL.revokeObjectURL(exported.url);
    var name = (answered ? 'reponses-' : 'liste-') + timestamp() + '.jpg', file = null;
    try { file = new File([blob], name, { type: 'image/jpeg' }); } catch (e) { file = null; }
    exported = { file: file, url: URL.createObjectURL(blob), name: name };
    var box = $('#save-previews'), img = document.createElement('img');
    box.innerHTML = '';
    img.src = exported.url;
    img.alt = 'Aperçu';
    box.appendChild(img);
    downloadBtn.href = exported.url;
    downloadBtn.download = name;
    var canShare = !!(file && navigator.canShare && navigator.canShare({ files: [file] }));
    shareBtn.hidden = !canShare;
    $('#save-title').textContent = answered ? 'Vos réponses sont prêtes' : 'Votre liste est prête';
    $('#save-hint').textContent = (answered ? '' : 'Le cadre contient la liste : on pourra y répondre avec Liste Maker. ') + (canShare
      ? 'Touchez « Enregistrer dans Photos » puis « Enregistrer ».'
      : 'Téléchargez le fichier, ou faites un appui long sur l’aperçu pour l’enregistrer.');
    sheet.hidden = false;
  }
  shareBtn.addEventListener('click', function () {
    if (!exported || !exported.file) return;
    navigator.share({ files: [exported.file] }).then(function () {
      closeSheet();
      toast('Image enregistrée');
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
  syncMode();
  if (document.fonts && document.fonts.addEventListener) {
    document.fonts.addEventListener('loadingdone', function () { if (state.view === 'preview') draw(); });
  }
})();
