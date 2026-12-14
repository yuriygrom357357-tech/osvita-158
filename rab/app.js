/* РАБ — робить автоматично бланки. Документи за зразком, офлайн + Gemini. */
(function () {
  'use strict';
  const F = window.Formats;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = F.esc;
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const now = () => Date.now();
  const fmtDate = (t) => new Date(t).toLocaleDateString('uk-UA') + ' ' + new Date(t).toLocaleTimeString('uk-UA', { hour: '2-digit', minute: '2-digit' });
  const fmtSize = (b) => (b > 1048576 ? (b / 1048576).toFixed(1) + ' МБ' : b > 1024 ? Math.round(b / 1024) + ' КБ' : (b || 0) + ' Б');
  const todayStr = () => { const d = new Date(); return String(d.getDate()).padStart(2, '0') + '.' + String(d.getMonth() + 1).padStart(2, '0') + '.' + d.getFullYear(); };
  const plural = (n, a, b, c) => { const m10 = n % 10, m100 = n % 100; return m10 === 1 && m100 !== 11 ? a : m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? b : c; };
  const safeName = (s) => (String(s || 'Документ').replace(/[^\p{L}\p{N} ._-]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 90) || 'Документ');

  /* ================= Сховище (IndexedDB) ================= */
  const DB = {
    db: null,
    open() {
      return new Promise((res, rej) => {
        const r = indexedDB.open('rab-docs', 1);
        r.onupgradeneeded = () => {
          const d = r.result;
          d.createObjectStore('folders', { keyPath: 'id' });
          d.createObjectStore('items', { keyPath: 'id' });
          d.createObjectStore('kv');
        };
        r.onsuccess = () => { this.db = r.result; res(); };
        r.onerror = () => rej(r.error);
      });
    },
    tx(store, mode, fn) {
      return new Promise((res, rej) => {
        const t = this.db.transaction(store, mode);
        const s = t.objectStore(store);
        const out = fn(s);
        t.oncomplete = () => res(out instanceof IDBRequest ? out.result : out);
        t.onerror = () => rej(t.error);
      });
    },
    all(store) { return this.tx(store, 'readonly', (s) => s.getAll()); },
    put(store, v, k) { return this.tx(store, 'readwrite', (s) => (k !== undefined ? s.put(v, k) : s.put(v))); },
    del(store, k) { return this.tx(store, 'readwrite', (s) => s.delete(k)); },
    get(store, k) { return this.tx(store, 'readonly', (s) => s.get(k)); },
  };

  /* ================= Стан ================= */
  const S = {
    folders: [], items: [], settings: {},
    folderId: null, itemSel: null, view: 'sources', open: new Set(),
    sampleId: null, sampleDirty: false,
    doc: { id: null, title: '', sampleId: null, folderId: null }, docDirty: false,
    style: null, genValues: {}, picked: new Set(),
  };
  const PRESETS = [
    { id: 'dstu', name: 'Стандарт ДСТУ 4163', desc: 'Times New Roman 14, поля 20·10·20·30 мм, відступ 1,25 см', font: 'Times New Roman', size: 14, line: 1, indent: 1.25, after: 0, align: 'justify', mt: 20, mr: 10, mb: 20, ml: 30 },
    { id: 'raport', name: 'Рапорт', desc: '14 пт, інтервал 1,15, по ширині', font: 'Times New Roman', size: 14, line: 1.15, indent: 1.25, after: 0, align: 'justify', mt: 20, mr: 10, mb: 20, ml: 30 },
    { id: 'nakaz', name: 'Наказ / розпорядження', desc: '14 пт, 6 пт після абзацу', font: 'Times New Roman', size: 14, line: 1, indent: 1.25, after: 6, align: 'justify', mt: 20, mr: 10, mb: 20, ml: 30 },
    { id: 'compact', name: 'Компактний', desc: '12 пт, вузькі поля — щоб вмістилось на аркуш', font: 'Times New Roman', size: 12, line: 1, indent: 1, after: 0, align: 'justify', mt: 15, mr: 10, mb: 15, ml: 25 },
    { id: 'modern', name: 'Сучасний діловий', desc: 'Arial 12, інтервал 1,15, ліворуч', font: 'Arial', size: 12, line: 1.15, indent: 0, after: 6, align: 'left', mt: 20, mr: 15, mb: 20, ml: 25 },
    { id: 'big', name: 'Великий шрифт', desc: '16 пт, інтервал 1,5 — для читання вголос', font: 'Times New Roman', size: 16, line: 1.5, indent: 1.25, after: 0, align: 'justify', mt: 20, mr: 15, mb: 20, ml: 25 },
  ];
  const allPresets = () => PRESETS.concat(S.settings.customStyles || []);
  const getPreset = (id) => allPresets().find((p) => p.id === id) || PRESETS[0];
  const styleOnly = (p) => ({ font: p.font, size: +p.size, line: +p.line, indent: +p.indent, after: +p.after, align: p.align, mt: +p.mt, mr: +p.mr, mb: +p.mb, ml: +p.ml, presetId: p.id || p.presetId || 'own' });

  async function saveSettings() { await DB.put('kv', S.settings, 'settings'); }
  const folderById = (id) => S.folders.find((f) => f.id === id);
  const itemById = (id) => S.items.find((i) => i.id === id);
  async function putItem(it) { it.updated = now(); const i = S.items.findIndex((x) => x.id === it.id); if (i < 0) S.items.push(it); else S.items[i] = it; await DB.put('items', it); }
  async function putFolder(f) { const i = S.folders.findIndex((x) => x.id === f.id); if (i < 0) S.folders.push(f); else S.folders[i] = f; await DB.put('folders', f); }

  /* ================= Повідомлення, вікна ================= */
  function toast(msg, kind = 'ok', ms = 3200) {
    const t = document.createElement('div');
    t.className = 'toast ' + kind; t.textContent = msg;
    $('#toasts').appendChild(t);
    setTimeout(() => t.remove(), ms);
  }
  let modalResolve = null;
  function modal({ title, body, buttons = [], wide = false, onOpen }) {
    return new Promise((resolve) => {
      if (modalResolve) modalResolve(null);
      modalResolve = resolve;
      $('#modal').classList.toggle('wide', wide);
      $('#modal-title').textContent = title;
      const b = $('#modal-body');
      b.innerHTML = '';
      if (typeof body === 'string') b.innerHTML = body; else if (body) b.appendChild(body);
      const f = $('#modal-foot');
      f.innerHTML = '';
      f.style.display = buttons.length ? 'flex' : 'none';
      buttons.forEach((btn) => {
        const e = document.createElement('button');
        e.className = 'btn ' + (btn.cls || '');
        e.textContent = btn.label;
        if (btn.id) e.id = btn.id;
        e.addEventListener('click', async () => {
          if (btn.onClick) { const r = await btn.onClick(); if (r === false) return; closeModal(r === undefined ? btn.value ?? true : r); }
          else closeModal(btn.value ?? null);
        });
        f.appendChild(e);
      });
      $('#modal-back').classList.add('show');
      if (onOpen) onOpen(b);
      const first = b.querySelector('input,textarea,select');
      if (first) setTimeout(() => first.focus(), 30);
    });
  }
  function closeModal(v) { $('#modal-back').classList.remove('show'); const r = modalResolve; modalResolve = null; if (r) r(v); }
  const confirmBox = (title, text, okLabel = 'Так', danger = false) => modal({ title, body: '<p>' + text + '</p>', buttons: [{ label: 'Скасувати', cls: 'ghost', value: false }, { label: okLabel, cls: danger ? 'danger' : 'primary', value: true, id: 'modal-ok' }] });
  function promptBox(title, label, value = '', hint = '') {
    return modal({
      title,
      body: '<label class="lbl">' + esc(label) + '</label><input class="input" id="pb-in" value="' + esc(value) + '">' + (hint ? '<p class="note" style="margin-top:8px">' + hint + '</p>' : ''),
      buttons: [{ label: 'Скасувати', cls: 'ghost', value: null }, { label: 'Готово', cls: 'primary', id: 'modal-ok', onClick: () => { const v = $('#pb-in').value.trim(); if (!v) { toast('Поле не може бути порожнім', 'err'); return false; } return v; } }],
      onOpen: (b) => { const i = $('#pb-in', b); i.addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#modal-ok').click(); }); setTimeout(() => i.select(), 40); },
    });
  }

  /* ================= Веселий писар ================= */
  const HERO_PHRASES = ['Я все зробив!', 'Готово, командире!', 'Документ на столі!', 'Виконано без зауважень!', 'Зроблено! Можна на перекур ☕', 'Є! Писар працює!'];
  let heroT = null;
  function hero(text) {
    const h = $('#hero');
    $('#hero-bubble').textContent = text || HERO_PHRASES[Math.floor(Math.random() * HERO_PHRASES.length)];
    h.classList.remove('show'); void h.offsetWidth; h.classList.add('show');
    const p = $('#papers'); p.innerHTML = '';
    for (let i = 0; i < 9; i++) {
      const e = document.createElement('i');
      e.style.setProperty('--dx', (Math.random() * 260 - 40) + 'px');
      e.style.setProperty('--dy', (-120 - Math.random() * 180) + 'px');
      e.style.setProperty('--rot', (Math.random() * 720 - 360) + 'deg');
      e.style.animationDelay = (0.35 + i * 0.06) + 's';
      p.appendChild(e);
    }
    clearTimeout(heroT);
    heroT = setTimeout(() => h.classList.remove('show'), 3200);
  }


  /* ---- аркуш завжди вміщується по ширині ---- */
  function fitPages() {
    requestAnimationFrame(() => $$('.page-wrap').forEach((w) => {
      const p = w.querySelector('.page'); if (!p || !w.clientWidth) return;
      p.style.zoom = 1;
      const need = p.offsetWidth + 32;
      p.style.zoom = w.clientWidth < need ? Math.max(0.45, (w.clientWidth - 24) / p.offsetWidth).toFixed(3) : 1;
    }));
  }
  window.addEventListener('resize', fitPages);

  /* ================= Писар-підказувач ================= */
  function coachHint() {
    const docPage = $('#doc-page');
    const hasSamples = samples().length > 0;
    if (S.view === 'sources') {
      const its = S.items.filter((i) => i.folderId === S.folderId);
      const cur = itemById(S.itemSel);
      if (cur && cur.kind === 'file' && cur.html) return { t: 'Це файл «' + cur.name + '». Якщо це готовий документ, який треба повторювати, — зробіть з нього зразок.', b: 'Зробити зразком', sel: '#pv-to-sample', act: () => $('#pv-to-sample').click() };
      if (cur && cur.kind !== 'file') return { t: 'Двічі клацніть або натисніть «' + (cur.kind === 'sample' ? 'Відкрити зразок' : 'Відкрити документ') + '», щоб працювати з ним.', b: 'Відкрити', sel: '#pv-open', act: () => openItem(cur.id) };
      if (!its.length) return { t: 'Ця папка порожня. Додайте сюди файли: старі документи, списки, таблиці. Можна просто перетягнути їх мишкою у вікно.', b: 'Додати файли', sel: '#btn-add-files', act: () => $('#file-input').click() };
      if (!hasSamples) return { t: 'Клацніть на файл з готовим документом і натисніть «Зробити зразком». Або перейдіть на крок 2 і вставте текст.', b: 'Перейти до кроку 2', sel: '#tab-sample', act: () => setView('sample') };
      return { t: 'Зразки вже є. Переходьте до кроку 3 і створіть новий документ.', b: 'Створити документ', sel: '#tab-doc', act: () => setView('doc') };
    }
    if (S.view === 'sample') {
      if (!S.sampleId) return { t: 'Зразка ще немає. Натисніть «+ Новий зразок» — вставте текст готового документа або візьміть файл.', b: 'Новий зразок', sel: '#btn-new-sample', act: newSample };
      if (!getFields().length) return { t: 'Позначте, що змінюється в кожному документі: виділіть мишкою прізвище або дату → «Зробити полем». Або я знайду поля сам.', b: 'Знайти поля автоматично', sel: '#btn-auto-fields', act: autoFields };
      return { t: 'Зразок готовий: полів — ' + getFields().length + '. Перевірте жовті поля і переходьте до створення документа.', b: 'Далі: створити документ', sel: '#btn-go-doc', act: () => $('#btn-go-doc').click() };
    }
    if (!hasSamples) return { t: 'Спочатку потрібен зразок. Перейдіть на крок 2.', b: 'До кроку 2', sel: '#tab-sample', act: () => setView('sample') };
    if (!docPage.innerText.trim()) return { t: 'Впишіть ліворуч нові значення полів (прізвище, дати…) і натисніть «Сформувати документ». ' + (aiReady() ? 'Або напишіть тему — і Gemini напише сам.' : ''), b: 'Сформувати документ', sel: '#btn-generate', act: generate };
    if (S.docDirty && !S.doc.id) return { t: 'Документ готовий! Перевірте текст на аркуші (можна правити прямо тут). Потім збережіть або завантажте у Word / PDF.', b: 'Зберегти', sel: '#btn-save-doc', act: () => saveDoc() };
    return { t: 'Документ збережено. Завантажте у Word або PDF. Для наступного — змініть поля ліворуч і знову «Сформувати документ».', b: 'Завантажити Word', sel: '#btn-docx', act: () => exportDoc('docx') };
  }
  let coachCur = null;
  function updateCoach() {
    const c = $('#coach'); if (!c) return;
    c.classList.toggle('min', !!S.settings.coachMin);
    $$('.coach-target').forEach((e) => e.classList.remove('coach-target'));
    const h = coachHint(); coachCur = h;
    $('#coach-text').textContent = h.t; $('#coach-do').textContent = h.b;
    if (!S.settings.coachMin && h.sel) { const t = $(h.sel); if (t && t.offsetParent) t.classList.add('coach-target'); }
  }
  setInterval(() => { if (document.visibilityState === 'visible') updateCoach(); }, 1200);

  /* ================= Мережа / Gemini ================= */
  const aiReady = () => navigator.onLine && !!S.settings.apiKey;
  function updateNet() {
    const pill = $('#net-pill');
    pill.classList.remove('on', 'warn');
    let t, note;
    if (!navigator.onLine) { t = 'Офлайн'; note = 'Gemini працює тільки з інтернетом. Без нього — «Сформувати документ».'; }
    else if (!S.settings.apiKey) { t = 'Онлайн · Gemini не підключено'; pill.classList.add('warn'); note = 'Щоб підключити Gemini — «Налаштування» → вставте ключ.'; }
    else { t = 'Онлайн · Gemini готовий'; pill.classList.add('on'); note = 'Gemini напише документ за темою і файлами.'; }
    $('#net-text').textContent = t;
    $('#ai-note').textContent = note;
    $('#ai-bar').classList.toggle('off', !aiReady());
  }
  const MODELS = ['gemini-3.8-flash', 'gemini-3.7-flash', 'gemini-3.6-flash', 'gemini-2.5-flash', 'gemini-2.5-pro'];
  async function callGemini(parts) {
    if (!navigator.onLine) throw new Error('Немає інтернету.');
    if (!S.settings.apiKey) throw new Error('Не задано ключ Gemini (Налаштування).');
    const tried = [];
    const list = [S.settings.model || MODELS[0], ...MODELS.filter((m) => m !== S.settings.model)];
    for (const model of list) {
      tried.push(model);
      const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': S.settings.apiKey },
        body: JSON.stringify({ contents: [{ role: 'user', parts }], generationConfig: { temperature: 0.35 } }),
      });
      const j = await r.json().catch(() => ({}));
      if (r.status === 404 || (r.status === 400 && /not found|not supported/i.test(j.error?.message || ''))) continue;
      if (!r.ok) {
        const m = j.error?.message || ('Помилка ' + r.status);
        if (r.status === 400 && /API key/i.test(m)) throw new Error('Ключ Gemini недійсний. Перевірте його в Налаштуваннях.');
        if (r.status === 429) throw new Error('Gemini: вичерпано безкоштовний ліміт на зараз. Спробуйте за хвилину.');
        throw new Error('Gemini: ' + m);
      }
      if (model !== S.settings.model) { S.settings.model = model; saveSettings(); }
      const txt = (j.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('');
      if (!txt.trim()) throw new Error('Gemini повернув порожню відповідь. Спробуйте переформулювати.');
      return txt;
    }
    throw new Error('Жодна з моделей не доступна: ' + tried.join(', '));
  }
  function cleanAiHtml(t) {
    t = t.replace(/^[\s\S]*?```(?:html)?\s*/i, (m) => (/```/.test(m) ? '' : m)).replace(/```[\s\S]*$/, '');
    if (!/<(div|p|table|h\d|b|br)/i.test(t)) return F.textToHtml(t.trim());
    return F.sanitizeHtml(t.trim());
  }
  const b64 = (buf) => { const u = new Uint8Array(buf); let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode.apply(null, u.subarray(i, i + 32768)); return btoa(s); };
  async function sourceParts(ids) {
    const parts = []; let total = 0;
    for (const id of ids) {
      const it = itemById(id); if (!it) continue;
      if ((it.ext === 'pdf' || it.kind2 === 'image') && it.blob) {
        if (total + it.blob.size > 15e6) continue;
        total += it.blob.size;
        const mime = it.ext === 'pdf' ? 'application/pdf' : it.blob.type || 'image/jpeg';
        parts.push({ text: '=== Файл-джерело: ' + it.name + ' ===' }, { inline_data: { mime_type: mime, data: b64(await it.blob.arrayBuffer()) } });
      } else if (it.text) parts.push({ text: '=== Файл-джерело: ' + it.name + ' ===\n' + it.text.slice(0, 40000) });
    }
    return parts;
  }

  /* ================= Дерево ================= */
  const ICON = { file: '📄', sample: '★', doc: '✎' };
  function renderTree() {
    const q = $('#search').value.trim().toLowerCase();
    const tree = $('#tree'); tree.innerHTML = '';
    const folders = [...S.folders].sort((a, b) => a.order - b.order || a.name.localeCompare(b.name, 'uk'));
    for (const f of folders) {
      let its = S.items.filter((i) => i.folderId === f.id);
      if (q) its = its.filter((i) => i.name.toLowerCase().includes(q) || (i.text || '').toLowerCase().includes(q));
      if (q && !its.length && !f.name.toLowerCase().includes(q)) continue;
      its.sort((a, b) => ({ sample: 0, doc: 1, file: 2 }[a.kind] - { sample: 0, doc: 1, file: 2 }[b.kind]) || a.name.localeCompare(b.name, 'uk'));
      const open = q || S.open.has(f.id);
      const box = document.createElement('div'); box.className = 'folder';
      box.innerHTML = '<div class="f-row' + (f.id === S.folderId ? ' sel' : '') + '" data-fid="' + f.id + '"><span class="tw">' + (open ? '▼' : '▶') + '</span>📁 <span class="n">' + esc(f.name) + '</span><span class="cnt">' + S.items.filter((i) => i.folderId === f.id).length + '</span></div>';
      if (open) {
        const ul = document.createElement('div'); ul.className = 'items';
        its.forEach((i) => { const d = document.createElement('div'); d.className = 'it' + (S.itemSel === i.id ? ' sel' : ''); d.dataset.iid = i.id; d.draggable = true; d.title = i.name; d.innerHTML = '<span class="ic">' + ICON[i.kind] + '</span><span class="n">' + esc(i.name) + '</span>'; ul.appendChild(d); });
        if (!its.length) ul.innerHTML = '<div class="it" style="cursor:default;color:#9aa39c">порожньо</div>';
        box.appendChild(ul);
      }
      tree.appendChild(box);
    }
  }
  function selectFolder(id, toggle) {
    if (toggle && S.folderId === id) { if (S.open.has(id)) S.open.delete(id); else S.open.add(id); }
    else S.open.add(id);
    S.folderId = id; S.itemSel = null;
    renderTree();
    if (S.view !== 'sources') setView('sources'); else renderSources();
  }
  function openItem(id) {
    const it = itemById(id); if (!it) return;
    S.itemSel = id; S.folderId = it.folderId; S.open.add(it.folderId);
    if (it.kind === 'sample') { loadSample(id); setView('sample'); }
    else if (it.kind === 'doc') { loadDoc(it); setView('doc'); }
    else { setView('sources'); }
    renderTree();
  }

  /* ================= Перемикання кроків ================= */
  async function setView(v) {
    if (S.view === 'sample' && v !== 'sample' && S.sampleDirty) await saveSample(true);
    S.view = v;
    $$('.step').forEach((b) => b.classList.toggle('active', b.dataset.view === v));
    $$('.view').forEach((s) => s.classList.toggle('active', s.id === 'view-' + v));
    if (v === 'sources') renderSources();
    if (v === 'sample') renderSampleView();
    if (v === 'doc') renderDocView();
    if (v === 'doc' && innerWidth < 1700 && !S.sideManual) document.body.classList.add('side-off');
    if (v !== 'doc' && !S.sideManual) document.body.classList.remove('side-off');
    fitPages();
    updateCoach();
  }

  /* ================= 1. Файли і папки ================= */
  function renderSources() {
    const f = folderById(S.folderId);
    $('#src-title').textContent = f ? '📁 ' + f.name : 'Файли і папки';
    const its = S.items.filter((i) => i.folderId === S.folderId).sort((a, b) => b.updated - a.updated);
    const cards = $('#cards'); cards.innerHTML = '';
    its.forEach((i) => {
      const c = document.createElement('div');
      c.className = 'card' + (S.itemSel === i.id ? ' sel' : '');
      c.dataset.card = i.id; c.draggable = true;
      const tag = i.kind === 'sample' ? '<span class="ext sample">ЗРАЗОК</span>' : i.kind === 'doc' ? '<span class="ext doc">ДОКУМЕНТ</span>' : '<span class="ext ' + esc(i.ext) + '">' + esc((i.ext || 'файл').toUpperCase()) + '</span>';
      c.innerHTML = tag + '<div class="nm">' + esc(i.name) + '</div><div class="meta">' + fmtDate(i.updated) + (i.size ? ' · ' + fmtSize(i.size) : '') + '</div>';
      cards.appendChild(c);
    });
    $('#drop-hint').classList.toggle('show', !its.length);
    renderPreview();
  }
  function renderPreview() {
    const p = $('#preview');
    const it = itemById(S.itemSel);
    if (!it || it.folderId !== S.folderId) { p.innerHTML = '<div class="empty-note">Виберіть файл, щоб переглянути його вміст.<br><br>Подвійний клік — відкрити.</div>'; return; }
    const kindName = it.kind === 'sample' ? 'Зразок' : it.kind === 'doc' ? 'Готовий документ' : 'Файл-джерело (' + (it.ext || '').toUpperCase() + ')';
    let acts = '';
    if (it.kind === 'file') {
      if (it.html) acts += '<button class="btn small primary" data-action="file-to-sample" id="pv-to-sample">Зробити зразком</button><button class="btn small" data-action="file-to-doc" id="pv-to-doc">Відкрити як документ</button>';
      if (it.blob) acts += '<button class="btn small" data-action="file-download" id="pv-download">Завантажити оригінал</button>';
    } else acts += '<button class="btn small primary" data-action="item-open" id="pv-open">' + (it.kind === 'sample' ? 'Відкрити зразок' : 'Відкрити документ') + '</button>';
    acts += '<button class="btn small" data-action="item-rename" id="pv-rename">Перейменувати</button><button class="btn small" data-action="item-move" id="pv-move">Перемістити</button><button class="btn small danger-ghost" data-action="item-delete" id="pv-delete">Видалити</button>';
    let body = it.html || '';
    let note = '';
    if (it.kind === 'file' && !it.html) {
      if (it.ext === 'pdf' || it.kind2 === 'image') note = '<div class="note">Текст з ' + (it.ext === 'pdf' ? 'PDF' : 'фото') + ' без інтернету не читається. Поставте на нього галочку в кроці 3 — і Gemini прочитає його, коли буде інтернет.</div>';
      else if (it.kind2 === 'old') note = '<div class="note">Це старий формат (.doc/.xls). Відкрийте файл у Word/Excel → «Зберегти як» → .docx/.xlsx і додайте ще раз.</div>';
      else note = '<div class="note">Цей тип файлу збережено, але переглянути його вміст тут не можна.</div>';
    }
    p.innerHTML = '<h3>' + esc(it.name) + '</h3><div class="pv-meta">' + kindName + ' · ' + fmtDate(it.updated) + (it.size ? ' · ' + fmtSize(it.size) : '') + '</div><div class="pv-actions">' + acts + '</div>' + note + (body ? '<div class="pv-body">' + body + '</div>' : '');
  }
  async function addFiles(files, folderId) {
    folderId = folderId || S.folderId || S.folders[0].id;
    let ok = 0;
    for (const file of files) {
      try {
        const r = await F.importFile(file);
        const ext = file.name.split('.').pop().toLowerCase();
        const keepBlob = ['pdf', 'png', 'jpg', 'jpeg', 'webp', 'doc', 'xls', 'docx', 'xlsx', 'odt'].includes(ext) || r.kind === 'other';
        const it = { id: uid(), folderId, kind: 'file', kind2: r.kind, ext, name: file.name.replace(/\.[^.]+$/, ''), size: file.size, html: r.html, text: r.text, rows: r.rows, blob: keepBlob ? new Blob([r.buf], { type: file.type }) : null, created: now() };
        await putItem(it);
        S.itemSel = it.id; ok++;
      } catch (e) { toast('Не вдалося прочитати «' + file.name + '»: ' + e.message, 'err', 5000); }
    }
    S.folderId = folderId; S.open.add(folderId);
    renderTree(); if (S.view === 'sources') renderSources(); else if (S.view === 'doc') renderSrcPick();
    if (ok) toast('Додано файлів: ' + ok);
  }

  /* ================= Редактор (спільне) ================= */
  const hist = new Map();
  function histInit(page) { hist.set(page.id, { stack: [page.innerHTML], i: 0, t: null }); }
  function histPush(page) { const h = hist.get(page.id); if (!h) return histInit(page); if (h.stack[h.i] === page.innerHTML) return; h.stack = h.stack.slice(0, h.i + 1); h.stack.push(page.innerHTML); if (h.stack.length > 80) h.stack.shift(); h.i = h.stack.length - 1; }
  function histStep(page, d) { histPush(page); const h = hist.get(page.id); const n = h.i + d; if (n < 0 || n >= h.stack.length) { toast(d < 0 ? 'Нічого скасовувати' : 'Нічого повертати', 'ok', 1500); return; } h.i = n; page.innerHTML = h.stack[n]; onPageChanged(page, false); }
  function setPage(page, html) { histPush(page); page.innerHTML = html; histPush(page); }
  const TB = [
    ['undo', '↶', 'Скасувати (Ctrl+Z)'], ['redo', '↷', 'Повернути (Ctrl+Y)'], '|',
    ['bold', '<b>Ж</b>', 'Жирний (Ctrl+B)'], ['italic', '<i>К</i>', 'Курсив (Ctrl+I)'], ['underline', '<u>П</u>', 'Підкреслений (Ctrl+U)'], '|',
    ['justifyLeft', '⯇≡', 'Вирівняти ліворуч'], ['justifyCenter', '≡', 'По центру'], ['justifyRight', '≡⯈', 'Праворуч'], ['justifyFull', '☰', 'По ширині'], '|',
    ['insertUnorderedList', '• ≡', 'Маркований список'], ['insertOrderedList', '1. ≡', 'Нумерований список'], '|',
    ['table', '▦ Таблиця', 'Вставити таблицю'], ['find', '🔍 Знайти і замінити', 'Знайти і замінити текст'], ['removeFormat', '⌫ Очистити формат', 'Прибрати жирний/курсив з виділеного'],
  ];
  function buildToolbar(tb, page) {
    TB.forEach((t) => {
      if (t === '|') { const s = document.createElement('span'); s.className = 'tb-sep'; tb.appendChild(s); return; }
      const b = document.createElement('button');
      b.className = 'tb'; b.innerHTML = t[1]; b.title = t[2]; b.dataset.cmd = t[0]; b.id = tb.id + '-' + t[0];
      b.addEventListener('mousedown', (e) => e.preventDefault());
      b.addEventListener('click', () => runCmd(page, t[0]));
      tb.appendChild(b);
    });
  }
  function ensureSelIn(page) {
    const s = getSelection();
    if (!s.rangeCount || !page.contains(s.getRangeAt(0).commonAncestorContainer)) {
      page.focus(); const r = document.createRange(); r.selectNodeContents(page); r.collapse(false); s.removeAllRanges(); s.addRange(r);
    }
  }
  async function runCmd(page, cmd) {
    if (cmd === 'undo') return histStep(page, -1);
    if (cmd === 'redo') return histStep(page, 1);
    if (cmd === 'find') return findReplace(page);
    if (cmd === 'table') return insertTable(page);
    histPush(page);
    ensureSelIn(page);
    document.execCommand('styleWithCSS', false, false);
    document.execCommand(cmd, false, null);
    histPush(page);
    onPageChanged(page, true);
  }
  async function insertTable(page) {
    const sel = getSelection(); const range = sel.rangeCount && page.contains(sel.getRangeAt(0).commonAncestorContainer) ? sel.getRangeAt(0).cloneRange() : null;
    const v = await modal({ title: 'Вставити таблицю', body: '<div class="grid2"><div><label class="lbl">Рядків</label><input class="input" type="number" id="t-r" value="3" min="1" max="60"></div><div><label class="lbl">Стовпців</label><input class="input" type="number" id="t-c" value="3" min="1" max="12"></div></div><p class="note">Таблиця з\'явиться там, де стоїть курсор. Перший рядок — заголовки.</p>', buttons: [{ label: 'Скасувати', cls: 'ghost', value: null }, { label: 'Вставити', cls: 'primary', id: 'modal-ok', onClick: () => ({ r: +$('#t-r').value || 3, c: +$('#t-c').value || 3 }) }] });
    if (!v) return;
    let html = '<table><tbody>';
    for (let r = 0; r < Math.min(v.r, 60); r++) html += '<tr>' + ('<' + (r ? 'td' : 'th') + '><br></' + (r ? 'td' : 'th') + '>').repeat(Math.min(v.c, 12)) + '</tr>';
    html += '</tbody></table><div><br></div>';
    histPush(page); page.focus();
    if (range) { sel.removeAllRanges(); sel.addRange(range); } else ensureSelIn(page);
    document.execCommand('insertHTML', false, html);
    histPush(page); onPageChanged(page, true);
  }
  async function findReplace(page) {
    const v = await modal({ title: 'Знайти і замінити', body: '<label class="lbl">Знайти</label><input class="input" id="fr-a" placeholder="Що шукати"><label class="lbl">Замінити на</label><input class="input" id="fr-b" placeholder="Новий текст (можна залишити порожнім)"><label style="display:flex;gap:6px;margin-top:10px;align-items:center"><input type="checkbox" id="fr-case"> Враховувати великі/малі літери</label>', buttons: [{ label: 'Скасувати', cls: 'ghost', value: null }, { label: 'Замінити все', cls: 'primary', id: 'modal-ok', onClick: () => { const a = $('#fr-a').value; if (!a) { toast('Впишіть, що шукати', 'err'); return false; } return { a, b: $('#fr-b').value, cs: $('#fr-case').checked }; } }] });
    if (!v) return;
    histPush(page);
    const re = new RegExp(v.a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), v.cs ? 'g' : 'gi');
    let n = 0;
    const w = document.createTreeWalker(page, NodeFilter.SHOW_TEXT);
    const nodes = []; while (w.nextNode()) nodes.push(w.currentNode);
    nodes.forEach((t) => { const m = t.textContent.match(re); if (m) { n += m.length; t.textContent = t.textContent.replace(re, () => v.b); } });
    histPush(page); onPageChanged(page, true);
    toast(n ? 'Замінено: ' + n : 'Нічого не знайдено', n ? 'ok' : 'err');
  }
  function applyStyle(page, st) {
    page.style.setProperty('--mt', st.mt + 'mm'); page.style.setProperty('--mr', st.mr + 'mm'); page.style.setProperty('--mb', st.mb + 'mm'); page.style.setProperty('--ml', st.ml + 'mm');
    page.style.setProperty('--indent', st.indent + 'cm'); page.style.setProperty('--after', st.after + 'pt');
    page.style.fontFamily = '"' + st.font + '", serif'; page.style.fontSize = st.size + 'pt'; page.style.lineHeight = st.line; page.style.textAlign = st.align;
  }
  function onPageChanged(page, fromUser) {
    if (page.id === 'sample-page') { S.sampleDirty = true; renderFieldList(); }
    else { markDocDirty(); }
  }
  function wirePage(page) {
    histInit(page);
    let t = null;
    page.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => histPush(page), 500); onPageChanged(page, true); });
    page.addEventListener('keydown', (e) => {
      const k = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && (k === 'z' || k === 'я') && !e.shiftKey) { e.preventDefault(); histStep(page, -1); }
      else if ((e.ctrlKey || e.metaKey) && (k === 'y' || k === 'н' || ((k === 'z' || k === 'я') && e.shiftKey))) { e.preventDefault(); histStep(page, 1); }
    });
    page.addEventListener('paste', (e) => {
      const html = e.clipboardData.getData('text/html');
      const txt = e.clipboardData.getData('text/plain');
      e.preventDefault(); histPush(page);
      if (html) document.execCommand('insertHTML', false, F.sanitizeHtml(html.replace(/<!--[\s\S]*?-->/g, '')));
      else document.execCommand('insertHTML', false, F.textToHtml(txt));
      histPush(page); onPageChanged(page, true);
    });
  }

  /* ================= 2. Зразок ================= */
  const samples = () => S.items.filter((i) => i.kind === 'sample').sort((a, b) => a.name.localeCompare(b.name, 'uk'));
  function fillFolderSelect(sel, val) { sel.innerHTML = S.folders.map((f) => '<option value="' + f.id + '">' + esc(f.name) + '</option>').join(''); sel.value = val && folderById(val) ? val : S.folderId || S.folders[0]?.id; }
  function renderSampleView() {
    const sel = $('#sample-select');
    const list = samples();
    sel.innerHTML = list.length ? list.map((s) => '<option value="' + s.id + '">★ ' + esc(s.name) + '</option>').join('') : '<option value="">— зразків ще немає —</option>';
    if (!S.sampleId && list.length) loadSample(list[0].id);
    sel.value = S.sampleId || '';
    const it = itemById(S.sampleId);
    fillFolderSelect($('#sample-folder'), it ? it.folderId : S.folderId);
    if (!it) { $('#sample-page').innerHTML = ''; $('#sample-name').value = ''; }
    renderFieldList();
  }
  function loadSample(id) {
    const it = itemById(id); if (!it) return;
    S.sampleId = id; S.sampleDirty = false;
    const page = $('#sample-page');
    page.innerHTML = it.html || '';
    $$('.fld', page).forEach((f) => f.setAttribute('contenteditable', 'false'));
    histInit(page);
    $('#sample-name').value = it.name;
    applyStyle(page, it.style || styleOnly(getPreset(S.settings.styleId)));
    fillFolderSelect($('#sample-folder'), it.folderId);
    renderFieldList();
  }
  function getFields(page = $('#sample-page')) {
    const m = new Map();
    $$('.fld', page).forEach((f) => { const n = f.dataset.f || 'Поле'; if (!m.has(n)) m.set(n, f.textContent); });
    return [...m].map(([name, value]) => ({ name, value }));
  }
  function renderFieldList() {
    const ul = $('#field-list');
    const fs = getFields();
    ul.innerHTML = fs.length ? fs.map((f) => '<li><span class="fn" data-action="rename-field" data-name="' + esc(f.name) + '" title="Клацніть, щоб перейменувати">' + esc(f.name) + '</span><span class="fv">' + esc(f.value) + '</span><button class="del" data-action="del-field" data-name="' + esc(f.name) + '" title="Прибрати поле (текст залишиться)">×</button></li>').join('') : '<li class="empty">Полів ще немає. Виділіть текст і натисніть «Зробити полем».</li>';
  }
  async function newSample() {
    const files = S.items.filter((i) => i.kind !== 'sample' && i.html);
    const how = await modal({ title: 'Новий зразок', body: '<div class="choice"><button id="ns-paste" data-v="paste"><b>📋 Вставити текст готового документа</b><small>Скопіюйте документ з Word чи листа і вставте — оформлення збережеться.</small></button><button id="ns-file" data-v="file"' + (files.length ? '' : ' disabled') + '><b>📄 Взяти файл зі сховища</b><small>' + (files.length ? 'Виберіть документ, який уже додано в папки.' : 'У сховищі ще немає документів з текстом.') + '</small></button><button id="ns-blank" data-v="blank"><b>⬜ Порожній аркуш</b><small>Набрати зразок з нуля.</small></button></div>', onOpen: (b) => $$('.choice button', b).forEach((x) => x.addEventListener('click', () => closeModal(x.dataset.v))) });
    if (!how) return;
    let html = '', name = 'Новий зразок';
    if (how === 'paste') {
      const v = await modal({ title: 'Вставте текст документа', wide: true, body: '<p class="note">Клацніть у білу область і натисніть <span class="kbd">Ctrl+V</span> (на Mac — <span class="kbd">⌘+V</span>).</p><div id="ns-area" class="page" contenteditable="true" style="width:auto;min-height:260px;max-height:50vh;overflow:auto;padding:16px;font-size:12pt;box-shadow:none;border:1px solid #ccc"></div>', buttons: [{ label: 'Скасувати', cls: 'ghost', value: null }, { label: 'Готово', cls: 'primary', id: 'modal-ok', onClick: () => { const h = $('#ns-area').innerHTML; if (!$('#ns-area').innerText.trim()) { toast('Спочатку вставте текст', 'err'); return false; } return h; } }], onOpen: (b) => { const a = $('#ns-area', b); a.addEventListener('paste', (e) => { e.preventDefault(); const h = e.clipboardData.getData('text/html'); document.execCommand('insertHTML', false, h ? F.sanitizeHtml(h) : F.textToHtml(e.clipboardData.getData('text/plain'))); }); setTimeout(() => a.focus(), 50); } });
      if (!v) return; html = F.sanitizeHtml(v);
    } else if (how === 'file') {
      const v = await pickItem('Виберіть документ для зразка', files);
      if (!v) return; html = v.html; name = v.name;
    }
    const nm = await promptBox('Назва зразка', 'Як назвати зразок?', name, 'Наприклад: «Рапорт на відпустку», «Наказ про відрядження».');
    if (!nm) return;
    const it = { id: uid(), folderId: S.folderId || S.folders[0].id, kind: 'sample', name: nm, html, style: styleOnly(getPreset(S.settings.styleId)), created: now() };
    await putItem(it);
    S.itemSel = it.id; S.open.add(it.folderId);
    loadSample(it.id); renderTree(); renderSampleView();
    toast('Зразок створено. Тепер позначте поля.');
    if (html) setTimeout(() => autoFields(), 300);
  }
  function pickItem(title, list) {
    return modal({ title, body: '<input class="input" id="pi-q" placeholder="Пошук…"><div class="src-pick" id="pi-list" style="max-height:45vh;margin-top:8px"></div>', buttons: [{ label: 'Скасувати', cls: 'ghost', value: null }], onOpen: (b) => {
      const draw = () => { const q = $('#pi-q', b).value.toLowerCase(); $('#pi-list', b).innerHTML = list.filter((i) => i.name.toLowerCase().includes(q)).map((i) => '<label data-pid="' + i.id + '">' + ICON[i.kind] + ' ' + esc(i.name) + ' <small style="color:#999;margin-left:auto">' + esc(folderById(i.folderId)?.name || '') + '</small></label>').join('') || '<div class="muted">Нічого не знайдено</div>'; };
      draw(); $('#pi-q', b).addEventListener('input', draw);
      $('#pi-list', b).addEventListener('click', (e) => { const l = e.target.closest('[data-pid]'); if (l) closeModal(itemById(l.dataset.pid)); });
    } });
  }
  async function saveSample(silent) {
    const it = itemById(S.sampleId);
    if (!it) { if (!silent) toast('Спочатку створіть зразок: «+ Новий зразок»', 'err'); return; }
    it.html = $('#sample-page').innerHTML;
    it.name = $('#sample-name').value.trim() || it.name;
    it.folderId = $('#sample-folder').value || it.folderId;
    it.fields = getFields();
    it.text = $('#sample-page').innerText;
    await putItem(it); S.sampleDirty = false;
    renderTree();
    if (!silent) { toast('Зразок збережено'); const o = $('#sample-select'); if (o) renderSampleView(); }
  }
  function selectionInSample() {
    const page = $('#sample-page'); const s = getSelection();
    if (!s.rangeCount || s.isCollapsed) return null;
    const r = s.getRangeAt(0);
    if (!page.contains(r.commonAncestorContainer)) return null;
    return r;
  }
  function guessFieldName(t) {
    if (/^\d{1,2}\.\d{1,2}\.\d{2,4}$/.test(t.trim())) return 'Дата';
    if (/№/.test(t)) return 'Номер';
    if (/^[АA]\d{4}$/.test(t.trim())) return 'Військова частина';
    if (/\d+/.test(t) && t.trim().length < 5) return 'Кількість';
    return 'ПІБ';
  }
  async function markField() {
    if (!S.sampleId) { toast('Спочатку створіть зразок: «+ Новий зразок»', 'err'); return; }
    const r = selectionInSample();
    if (!r) { toast('Виділіть мишкою текст у зразку, який змінюється, і натисніть ще раз', 'err', 4200); return; }
    const saved = r.cloneRange();
    const txt = r.toString();
    if (txt.length > 400) { toast('Занадто довге виділення для поля', 'err'); return; }
    const names = getFields().map((f) => f.name);
    const nm = await promptBox('Назва поля', 'Як назвати це поле?', guessFieldName(txt), 'Виділено: «' + esc(txt.slice(0, 80)) + '»' + (names.length ? '<br>Вже є поля: ' + names.map(esc).join(', ') + '. Якщо вписати існуючу назву — значення буде спільним.' : ''));
    if (!nm) return;
    const page = $('#sample-page'); histPush(page);
    const span = document.createElement('span');
    span.className = 'fld'; span.dataset.f = nm; span.setAttribute('contenteditable', 'false');
    span.textContent = txt;
    saved.deleteContents(); saved.insertNode(span);
    histPush(page); S.sampleDirty = true; renderFieldList();
    toast('Поле «' + nm + '» створено');
  }
  function unmarkField(name) {
    const page = $('#sample-page'); histPush(page);
    const targets = name ? $$('.fld', page).filter((f) => f.dataset.f === name) : $$('.fld.cur', page);
    if (!targets.length) { toast('Клацніть на жовте поле в тексті, потім «Прибрати поле»', 'err', 4000); return; }
    targets.forEach((f) => f.replaceWith(document.createTextNode(f.textContent)));
    page.normalize(); histPush(page); S.sampleDirty = true; renderFieldList();
  }
  async function renameField(name) {
    const nm = await promptBox('Перейменувати поле', 'Нова назва поля', name);
    if (!nm || nm === name) return;
    $$('#sample-page .fld').filter((f) => f.dataset.f === name).forEach((f) => (f.dataset.f = nm));
    S.sampleDirty = true; renderFieldList();
  }
  const RANKS = ['старший майстер-сержант', 'головний майстер-сержант', 'майстер-сержант', 'штаб-сержант', 'головний сержант', 'старший сержант', 'молодший сержант', 'сержант', 'старший солдат', 'солдат', 'старший матрос', 'матрос', 'молодший лейтенант', 'старший лейтенант', 'лейтенант', 'капітан', 'майор', 'підполковник', 'полковник', 'бригадний генерал', 'генерал-майор', 'генерал-лейтенант', 'генерал'];
  function rankForms(r) { return r.split(' ').map((w) => w.replace(/-/g, '\\-') + '(?:а|у|ові|ом|ем|ий|ого|ому|им|ої|ій|я|ю|ем)?').join('\\s+'); }
  async function autoFields() {
    if (!S.sampleId) { toast('Спочатку створіть зразок', 'err'); return; }
    const page = $('#sample-page');
    const U = "[А-ЯІЇЄҐ][А-ЯІЇЄҐа-яіїєґ'’ʼ-]+";
    const pats = [
      { name: 'Звання та ПІБ', re: new RegExp('(?:' + RANKS.map(rankForms).join('|') + ')\\s+' + U + '(?:\\s+' + U + '){0,2}(?:\\s+[А-ЯІЇЄҐ]\\.\\s?[А-ЯІЇЄҐ]\\.)?', 'gi') },
      { name: 'Дата', re: /«?\d{1,2}»?\s+(?:січня|лютого|березня|квітня|травня|червня|липня|серпня|вересня|жовтня|листопада|грудня)\s+\d{4}(?:\s*р(?:оку|\.))?|\b\d{1,2}\.\d{1,2}\.\d{2,4}\b/gi },
      { name: 'Номер', re: /№\s*[\dА-ЯІЇЄҐA-Z][\wА-ЯІЇЄҐа-яіїєґ/-]*/g },
      { name: 'Військова частина', re: /\b[АA]\d{4}\b/g },
    ];
    const cands = [];
    const w = document.createTreeWalker(page, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (n.parentElement.closest('.fld') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT) });
    const nodes = []; while (w.nextNode()) nodes.push(w.currentNode);
    nodes.forEach((node, ni) => {
      const taken = [];
      pats.forEach((p) => { p.re.lastIndex = 0; let m; while ((m = p.re.exec(node.textContent))) { const s = m.index, e = s + m[0].length; if (taken.some(([a, b]) => s < b && e > a)) continue; if (p.name === 'Звання та ПІБ' && m[0].split(/\s+/).length < 2) continue; taken.push([s, e]); cands.push({ ni, s, e, text: m[0], base: p.name }); } });
    });
    if (!cands.length) { toast('Автоматично нічого не знайдено. Виділіть текст і натисніть «Зробити полем».', 'err', 5000); return; }
    const cnt = {};
    cands.forEach((c) => { cnt[c.base] = (cnt[c.base] || 0) + 1; c.name = c.base + (cands.filter((x) => x.base === c.base).length > 1 ? ' ' + cnt[c.base] : ''); });
    const body = '<p class="note">Знайдено ' + cands.length + ' можливих полів. Залиште галочки на тих, що змінюються в кожному документі, і за потреби змініть назву.</p>' + cands.map((c, i) => '<div class="cand"><input type="checkbox" id="cd' + i + '" checked><label for="cd' + i + '"><span class="val">' + esc(c.text) + '</span></label><input class="input" id="cn' + i + '" value="' + esc(c.name) + '"></div>').join('');
    const ok = await modal({ title: 'Знайдені поля', wide: true, body, buttons: [{ label: 'Скасувати', cls: 'ghost', value: false }, { label: 'Зробити полями', cls: 'primary', id: 'modal-ok', onClick: () => { cands.forEach((c, i) => { c.on = $('#cd' + i).checked; c.name = $('#cn' + i).value.trim() || c.name; }); return true; } }] });
    if (!ok) return;
    histPush(page);
    const byNode = {};
    cands.filter((c) => c.on).forEach((c) => (byNode[c.ni] = byNode[c.ni] || []).push(c));
    let made = 0;
    Object.entries(byNode).forEach(([ni, list]) => {
      const node = nodes[ni]; const t = node.textContent; list.sort((a, b) => a.s - b.s);
      const frag = document.createDocumentFragment(); let p = 0;
      list.forEach((c) => { frag.appendChild(document.createTextNode(t.slice(p, c.s))); const sp = document.createElement('span'); sp.className = 'fld'; sp.dataset.f = c.name; sp.setAttribute('contenteditable', 'false'); sp.textContent = t.slice(c.s, c.e); frag.appendChild(sp); p = c.e; made++; });
      frag.appendChild(document.createTextNode(t.slice(p)));
      node.replaceWith(frag);
    });
    histPush(page); S.sampleDirty = true; renderFieldList();
    toast('Створено полів: ' + made);
  }

  /* ================= 3. Новий документ ================= */
  function renderDocView() {
    const sel = $('#gen-sample');
    const list = samples();
    sel.innerHTML = list.length ? list.map((s) => '<option value="' + s.id + '">★ ' + esc(s.name) + '</option>').join('') : '<option value="">— спочатку створіть зразок —</option>';
    const want = S.doc.sampleId || S.sampleId || list[0]?.id || '';
    sel.value = itemById(want) ? want : list[0]?.id || '';
    renderGenFields(); renderSrcPick(); renderPresets(); syncStyleInputs(); updateNet(); updateSaveState();
    $('#doc-title').value = S.doc.title || '';
    const page = $('#doc-page');
    page.dataset.ph = list.length ? 'Тут з\'явиться документ. Заповніть поля ліворуч і натисніть «Сформувати документ».' : 'Спочатку зробіть зразок на кроці 2.';
  }
  function renderGenFields() {
    const sid = $('#gen-sample').value; const it = itemById(sid);
    const box = $('#gen-fields');
    if (!it) { box.innerHTML = '<div class="note">Немає зразка. Перейдіть на крок 2 і натисніть «+ Новий зразок».</div>'; return; }
    const tmp = document.createElement('div'); tmp.innerHTML = it.html || '';
    const fs = getFields(tmp);
    const vals = S.genValues[sid] || {};
    if (!fs.length) { box.innerHTML = '<div class="note">У зразку немає полів. Без полів буде створено копію зразка. Позначте поля на кроці 2 — або скористайтесь Gemini.</div>'; return; }
    box.innerHTML = fs.map((f, i) => '<label class="lbl" for="gf' + i + '">' + esc(f.name) + '</label><div class="row"><input class="input" id="gf' + i + '" data-field="' + esc(f.name) + '" placeholder="' + esc(f.value) + '" value="' + esc(vals[f.name] || '') + '">' + (/дат/i.test(f.name) ? '<button class="btn small today" data-action="today" data-target="gf' + i + '" title="Вставити сьогоднішню дату">сьогодні</button>' : '') + '</div>').join('') + '<button class="btn small ghost" data-action="clear-fields" id="btn-clear-fields" style="align-self:flex-start;margin-top:4px">Очистити поля</button>';
  }
  function genValues() { const v = {}; $$('#gen-fields [data-field]').forEach((i) => (v[i.dataset.field] = i.value.trim())); S.genValues[$('#gen-sample').value] = v; return v; }
  function renderSrcPick() {
    const box = $('#src-pick');
    const list = S.items.filter((i) => i.kind !== 'sample').sort((a, b) => b.updated - a.updated);
    box.innerHTML = list.length ? list.map((i) => '<label><input type="checkbox" data-pick="' + i.id + '"' + (S.picked.has(i.id) ? ' checked' : '') + '>' + ICON[i.kind] + ' ' + esc(i.name) + (i.ext && i.kind === 'file' ? ' <small style="color:#999">.' + esc(i.ext) + '</small>' : '') + '</label>').join('') : '<div class="muted">Файлів ще немає. Додайте їх на кроці 1.</div>';
  }
  function buildFromSample(sample, vals) {
    const tmp = document.createElement('div'); tmp.innerHTML = sample.html || '';
    const topic = $('#gen-topic').value.trim();
    $$('.fld', tmp).forEach((f) => {
      let v = vals[f.dataset.f];
      if (!v && /^тема$/i.test(f.dataset.f) && topic) v = topic;
      f.replaceWith(document.createTextNode(v || f.textContent));
    });
    tmp.normalize();
    return tmp.innerHTML;
  }
  async function guardDocDirty() {
    if (!S.docDirty || !$('#doc-page').innerText.trim()) return true;
    const r = await modal({ title: 'Документ не збережено', body: '<p>Поточний документ має незбережені зміни. Що зробити?</p>', buttons: [{ label: 'Скасувати', cls: 'ghost', value: 'cancel' }, { label: 'Не зберігати', cls: 'danger-ghost', value: 'drop', id: 'modal-drop' }, { label: 'Зберегти', cls: 'primary', value: 'save', id: 'modal-ok' }] });
    if (r === 'save') { await saveDoc(); return !S.docDirty; }
    return r === 'drop';
  }
  async function generate() {
    const sample = itemById($('#gen-sample').value);
    if (!sample) { toast('Спочатку створіть зразок на кроці 2', 'err'); setView('sample'); return; }
    if (!(await guardDocDirty())) return;
    const vals = genValues();
    const html = buildFromSample(sample, vals);
    newDocFromHtml(html, sample, vals);
    hero();
    const left = Object.entries(vals).filter(([, v]) => !v).map(([k]) => k);
    if (left.length) toast('Увага: залишено як у зразку — ' + left.join(', ') + '. Перевірте, чи це правильно.', 'err', 7000);
  }
  function docTitleFrom(sample, vals) { const first = Object.values(vals || {}).find((v) => v); return sample.name + (first ? ' — ' + first : ''); }
  function newDocFromHtml(html, sample, vals) {
    const page = $('#doc-page');
    S.doc = { id: null, title: sample ? docTitleFrom(sample, vals) : 'Новий документ', sampleId: sample?.id || null, folderId: null };
    setPage(page, html);
    if (sample?.style) { S.style = { ...sample.style }; applyStyle(page, S.style); renderPresets(); syncStyleInputs(); }
    $('#doc-title').value = S.doc.title;
    S.docDirty = true; updateSaveState();
  }
  async function fillFromFile() {
    const ids = [...S.picked].filter((id) => itemById(id));
    if (!ids.length) { toast('Поставте галочку на файлі в списку «Показати файли-джерела»', 'err', 4000); return; }
    const inputs = $$('#gen-fields [data-field]');
    if (!inputs.length) { toast('У зразку немає полів для заповнення', 'err'); return; }
    const norm = (s) => s.toLowerCase().replace(/[^a-zа-яіїєґ0-9]/gi, '');
    const found = {};
    for (const id of ids) {
      const it = itemById(id);
      if (it.rows && it.rows.length >= 2) { const h = it.rows[0]; h.forEach((c, j) => { if (c) found[norm(c)] = found[norm(c)] ?? it.rows[1][j]; }); }
      (it.text || '').split('\n').forEach((l) => { const m = /^\s*([^:—–\t]{2,40})\s*[:—–\t]\s*(.+)$/.exec(l); if (m) found[norm(m[1])] = found[norm(m[1])] ?? m[2].trim(); });
    }
    let n = 0;
    inputs.forEach((inp) => { const k = norm(inp.dataset.field); const key = Object.keys(found).find((x) => x === k) || Object.keys(found).find((x) => x && (x.includes(k) || k.includes(x))); if (key && found[key]) { inp.value = found[key]; n++; } });
    genValues();
    toast(n ? 'Заповнено полів: ' + n + ' з ' + inputs.length : 'Не знайшов у файлі даних з назвами, як у полях. Потрібні рядки «Назва поля: значення» або таблиця з такими заголовками.', n ? 'ok' : 'err', 6000);
  }
  async function needAi() {
    if (aiReady()) return true;
    const offline = !navigator.onLine;
    const r = await modal({ title: 'Gemini недоступний', body: offline ? '<p>Зараз немає інтернету. Gemini працює тільки онлайн.</p><p>Без інтернету користуйтесь кнопкою <b>«Сформувати документ»</b> — вона підставляє значення полів у зразок.</p>' : '<p>Gemini ще не підключено. Потрібен безкоштовний ключ — це займає 2 хвилини.</p>', buttons: offline ? [{ label: 'Зрозуміло', cls: 'primary', value: false }] : [{ label: 'Пізніше', cls: 'ghost', value: false }, { label: 'Підключити Gemini', cls: 'primary', value: true, id: 'modal-ok' }] });
    if (r) openSettings();
    return false;
  }
  async function busy(btn, fn) {
    const old = btn.innerHTML; btn.disabled = true; btn.innerHTML = '<span class="spin"></span>Gemini думає…';
    try { return await fn(); } catch (e) { toast(e.message || String(e), 'err', 7000); } finally { btn.disabled = false; btn.innerHTML = old; }
  }
  async function generateAi() {
    if (!(await needAi())) return;
    const sample = itemById($('#gen-sample').value);
    const topic = $('#gen-topic').value.trim();
    if (!sample && !topic) { toast('Напишіть тему або виберіть зразок', 'err'); return; }
    if (!(await guardDocDirty())) return;
    const vals = genValues();
    await busy($('#btn-generate-ai'), async () => {
      const parts = [];
      let prompt = 'Ти — досвідчений військовий діловод Збройних Сил України. Склади НОВИЙ службовий документ українською мовою.\n' +
        'Правила:\n1. ' + (sample ? 'Суворо дотримуйся ЗРАЗКА: та сама структура, порядок реквізитів, офіційний стиль, вирівнювання, жирний шрифт, таблиці.' : 'Оформи за правилами діловодства ЗСУ (ДСТУ 4163).') +
        '\n2. Зміст — відповідно до ТЕМИ та значень полів. Значення полів підстав точно, у правильному відмінку.' +
        '\n3. Дані бери з доданих файлів-джерел, якщо вони стосуються теми. Нічого не вигадуй: якщо даних бракує — постав [________].' +
        '\n4. Поверни ТІЛЬКИ HTML-фрагмент тіла документа: теги div, b, i, u, br, table, tr, td, th, ul, ol, li; вирівнювання — style="text-align:center|right|justify". Без пояснень, без markdown, без ```.\n';
      if (sample) { const tmp = document.createElement('div'); tmp.innerHTML = sample.html; const fs = getFields(tmp); $$('.fld', tmp).forEach((f) => f.replaceWith(document.createTextNode(f.textContent))); prompt += '\nЗРАЗОК (HTML):\n' + tmp.innerHTML + '\n'; if (fs.length) prompt += '\nЗмінні місця зразка та нові значення:\n' + fs.map((f) => '- ' + f.name + ' (у зразку: «' + f.value + '») → ' + (vals[f.name] || 'визнач з теми/джерел')).join('\n') + '\n'; }
      prompt += '\nТЕМА / ЩО МАЄ БУТИ В НОВОМУ ДОКУМЕНТІ:\n' + (topic || '(тема не вказана — візьми з полів і джерел)') + '\n';
      parts.push({ text: prompt });
      parts.push(...(await sourceParts([...S.picked])));
      const html = cleanAiHtml(await callGemini(parts));
      newDocFromHtml(html, sample, vals);
      if (topic && sample) { S.doc.title = sample.name + ' — ' + topic.slice(0, 50); $('#doc-title').value = S.doc.title; }
      hero('Я все зробив! (з Gemini)');
    });
  }
  async function aiEdit(p) {
    const prompt = p || $('#ai-prompt').value.trim();
    if (!prompt) { toast('Напишіть, що змінити, у рядку Gemini', 'err'); $('#ai-prompt').focus(); return; }
    const page = $('#doc-page');
    if (!page.innerText.trim()) { toast('Документ порожній — спочатку сформуйте його', 'err'); return; }
    if (!(await needAi())) return;
    await busy($('#btn-ai-edit'), async () => {
      const txt = await callGemini([{ text: 'Ти — військовий діловод ЗСУ. Ось службовий документ у HTML. Виконай інструкцію користувача і поверни ПОВНИЙ змінений документ тільки як HTML-фрагмент (теги div, b, i, u, br, table, tr, td, th, ul, ol, li; вирівнювання через style text-align). Збережи оформлення і все, чого інструкція не стосується. Без пояснень і без ```.\n\nІНСТРУКЦІЯ: ' + prompt + '\n\nДОКУМЕНТ:\n' + page.innerHTML }, ...(await sourceParts([...S.picked]))]);
      setPage(page, cleanAiHtml(txt)); markDocDirty();
      $('#ai-prompt').value = '';
      hero('Зробив, як просили!');
      toast('Готово. Не сподобалось — натисніть ↶ (Скасувати).');
    });
  }
  async function batch() {
    const sample = itemById($('#gen-sample').value);
    if (!sample) { toast('Спочатку виберіть зразок', 'err'); return; }
    const tmp = document.createElement('div'); tmp.innerHTML = sample.html; const fs = getFields(tmp);
    if (!fs.length) { toast('У зразку немає полів — пакетне створення неможливе', 'err'); return; }
    const tables = S.items.filter((i) => i.rows && i.rows.length >= 2);
    if (!tables.length) { await modal({ title: 'Немає таблиць', body: '<p>Для пакетного створення потрібна таблиця (Excel .xlsx або .csv) у сховищі: перший рядок — назви стовпців, далі — по рядку на документ.</p><p>Назвіть стовпці так само, як поля зразка (' + fs.map((f) => '«' + esc(f.name) + '»').join(', ') + ') — тоді все зіставиться автоматично.</p>', buttons: [{ label: 'Зрозуміло', cls: 'primary' }] }); return; }
    const norm = (s) => String(s).toLowerCase().replace(/[^a-zа-яіїєґ0-9]/gi, '');
    const ok = await modal({ title: 'Пакетом з таблиці', wide: true, body: '<label class="lbl">Таблиця з даними</label><select class="select" id="bt-tab">' + tables.map((t) => '<option value="' + t.id + '">' + esc(t.name) + ' (' + (t.rows.length - 1) + ' рядків)</option>').join('') + '</select><div id="bt-map" style="margin-top:10px"></div><label style="display:flex;gap:6px;margin-top:12px;align-items:center"><input type="checkbox" id="bt-word" checked> Також завантажити всі документи одним файлом Word (кожен з нової сторінки) — зручно друкувати</label>', buttons: [{ label: 'Скасувати', cls: 'ghost', value: false }, { label: 'Створити документи', cls: 'primary', id: 'modal-ok', onClick: () => { const t = itemById($('#bt-tab').value); const map = {}; fs.forEach((f, i) => (map[f.name] = $('#bm' + i).value)); return { t, map, word: $('#bt-word').checked }; } }], onOpen: (b) => {
      const draw = () => { const t = itemById($('#bt-tab', b).value); const h = t.rows[0]; $('#bt-map', b).innerHTML = '<p class="note">Для кожного поля виберіть стовпець таблиці. «— залишити як у зразку —» не змінює поле.</p>' + fs.map((f, i) => { const auto = h.findIndex((c) => norm(c) === norm(f.name)); return '<div class="cand" style="grid-template-columns:1fr 1fr"><b>' + esc(f.name) + '</b><select class="select" id="bm' + i + '"><option value="">— залишити як у зразку —</option>' + h.map((c, j) => '<option value="' + j + '"' + (j === auto ? ' selected' : '') + '>' + esc(c || 'Стовпець ' + (j + 1)) + '</option>').join('') + '</select></div>'; }).join(''); };
      draw(); $('#bt-tab', b).addEventListener('change', draw);
    } });
    if (!ok) return;
    const folder = { id: uid(), name: 'Пакет: ' + sample.name + ' ' + todayStr(), order: S.folders.length };
    await putFolder(folder);
    const allBlocks = []; let n = 0;
    for (const row of ok.t.rows.slice(1)) {
      const vals = {}; Object.entries(ok.map).forEach(([k, j]) => { if (j !== '') vals[k] = String(row[+j] ?? '').trim(); });
      const html = buildFromSample(sample, vals);
      const doc = { id: uid(), folderId: folder.id, kind: 'doc', name: docTitleFrom(sample, vals), html, style: sample.style || styleOnly(getPreset(S.settings.styleId)), sampleId: sample.id, created: now() };
      const d = document.createElement('div'); d.innerHTML = html; doc.text = d.innerText;
      await putItem(doc); n++;
      if (ok.word) { if (allBlocks.length) allBlocks.push({ type: 'pagebreak' }); allBlocks.push(...F.htmlToBlocks(d)); }
    }
    S.folderId = folder.id; S.open.add(folder.id); renderTree();
    if (ok.word && n) download(F.exportDocx(allBlocks, sample.style || styleOnly(getPreset(S.settings.styleId))), safeName(folder.name) + '.docx');
    hero('Я зробив ' + n + ' ' + plural(n, 'документ', 'документи', 'документів') + '!');
    toast('Створено документів: ' + n + ' у папці «' + folder.name + '»', 'ok', 5000);
  }

  /* ---- збереження документа ---- */
  function markDocDirty() { S.docDirty = true; updateSaveState(); clearTimeout(markDocDirty.t); if (S.doc.id) markDocDirty.t = setTimeout(() => saveDoc(true), 1500); }
  function updateSaveState() {
    const e = $('#save-state');
    if (!$('#doc-page').innerText.trim() && !S.doc.id) { e.textContent = ''; e.className = 'save-state'; return; }
    if (S.docDirty) { e.textContent = S.doc.id ? '● зберігаю…' : '● не збережено'; e.className = 'save-state dirty'; }
    else { e.textContent = '✓ збережено в «' + (folderById(S.doc.folderId)?.name || '') + '»'; e.className = 'save-state'; }
  }
  async function saveDoc(auto) {
    const page = $('#doc-page');
    if (!page.innerText.trim()) { if (!auto) toast('Документ порожній', 'err'); return; }
    const title = $('#doc-title').value.trim() || S.doc.title || 'Документ';
    if (!S.doc.id) {
      if (auto) return;
      const sample = itemById(S.doc.sampleId);
      let def = sample ? sample.folderId : S.folderId;
      const ready = S.folders.find((f) => f.name === 'Готові документи'); if (ready) def = ready.id;
      const v = await modal({ title: 'Зберегти документ', body: '<label class="lbl">Назва</label><input class="input" id="sd-name" value="' + esc(title) + '"><label class="lbl">Папка</label><select class="select" id="sd-folder"></select>', buttons: [{ label: 'Скасувати', cls: 'ghost', value: null }, { label: 'Зберегти', cls: 'primary', id: 'modal-ok', onClick: () => ({ name: $('#sd-name').value.trim() || title, folderId: $('#sd-folder').value }) }], onOpen: (b) => fillFolderSelect($('#sd-folder', b), def) });
      if (!v) return;
      S.doc.id = uid(); S.doc.folderId = v.folderId; S.doc.title = v.name; $('#doc-title').value = v.name;
    }
    const it = itemById(S.doc.id) || { id: S.doc.id, kind: 'doc', created: now(), folderId: S.doc.folderId };
    Object.assign(it, { name: $('#doc-title').value.trim() || S.doc.title, html: page.innerHTML, text: page.innerText, style: { ...S.style }, sampleId: S.doc.sampleId });
    S.doc.folderId = it.folderId; S.doc.title = it.name;
    await putItem(it);
    S.docDirty = false; updateSaveState(); renderTree();
    if (!auto) toast('Документ збережено в «' + (folderById(it.folderId)?.name || '') + '»');
  }
  function loadDoc(it) {
    S.doc = { id: it.id, title: it.name, sampleId: it.sampleId, folderId: it.folderId };
    const page = $('#doc-page'); page.innerHTML = it.html || ''; histInit(page);
    S.style = { ...(it.style || styleOnly(getPreset(S.settings.styleId))) }; applyStyle(page, S.style);
    $('#doc-title').value = it.name; S.docDirty = false;
  }

  /* ---- оформлення ---- */
  function renderPresets() {
    $('#presets').innerHTML = allPresets().map((p) => '<button class="preset' + (S.style?.presetId === p.id ? ' on' : '') + '" data-action="preset" data-pid="' + p.id + '" id="preset-' + p.id + '"><b>' + esc(p.name) + '</b><small>' + esc(p.desc || '') + '</small></button>').join('');
  }
  const ST_KEYS = ['font', 'size', 'line', 'indent', 'after', 'align', 'mt', 'mr', 'mb', 'ml'];
  function syncStyleInputs() { if (!S.style) S.style = styleOnly(getPreset(S.settings.styleId)); ST_KEYS.forEach((k) => { const e = $('#st-' + k); if (e) e.value = S.style[k]; }); applyStyle($('#doc-page'), S.style); }
  function readStyleInputs() {
    ST_KEYS.forEach((k) => { const e = $('#st-' + k); S.style[k] = ['font', 'align'].includes(k) ? e.value : Math.max(+e.min || 0, Math.min(+e.max || 99, +e.value || 0)); });
    S.style.presetId = 'own'; applyStyle($('#doc-page'), S.style); renderPresets(); markDocDirty();
  }
  async function saveStyle() {
    const nm = await promptBox('Мій стиль', 'Назва вашого оформлення', 'Мій стиль');
    if (!nm) return;
    const p = { ...S.style, id: 'c' + uid(), name: nm, desc: S.style.font + ' ' + S.style.size + ' пт, інтервал ' + S.style.line };
    S.settings.customStyles = (S.settings.customStyles || []).concat(p);
    S.style.presetId = p.id; await saveSettings(); renderPresets();
    toast('Стиль «' + nm + '» додано до готових варіантів');
  }

  /* ---- експорт ---- */
  function cleanDocNode() { const c = $('#doc-page').cloneNode(true); $$('.fld', c).forEach((f) => f.replaceWith(document.createTextNode(f.textContent))); return c; }
  const NATIVE = window.RABNative || null;
  async function download(blob, name) {
    if (NATIVE) {
      const r = await NATIVE.saveFile(name, new Uint8Array(await blob.arrayBuffer()));
      if (r.ok) toast('Збережено: ' + r.path, 'ok', 6000);
      return r.ok;
    }
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    toast('Файл «' + name + '» завантажено (папка «Завантаження»)');
    return true;
  }
  async function printDoc(asPdf) {
    const node = cleanDocNode();
    if (asPdf && NATIVE) {
      const html = '<!DOCTYPE html><html lang="uk"><head><meta charset="utf-8"><style>' + F.pageCss(S.style) + '</style></head><body>' + node.innerHTML + '</body></html>';
      const r = await NATIVE.savePdf(html, safeName($('#doc-title').value));
      if (r.ok) { hero('PDF готовий!'); toast('PDF збережено: ' + r.path, 'ok', 6000); }
      return;
    }
    const fr = $('#print-frame'); const d = fr.contentDocument;
    d.open(); d.write('<!DOCTYPE html><html lang="uk"><head><meta charset="utf-8"><title>' + esc(safeName($('#doc-title').value)) + '</title><style>' + F.pageCss(S.style) + '</style></head><body>' + node.innerHTML + '</body></html>'); d.close();
    if (asPdf) toast('У вікні друку виберіть «Зберегти як PDF» (Save as PDF) і натисніть «Зберегти»', 'ok', 7000);
    setTimeout(() => { fr.contentWindow.focus(); fr.contentWindow.print(); }, 250);
  }
  async function exportDoc(fmt) {
    $('#more-menu').classList.remove('show');
    const page = $('#doc-page');
    if (!page.innerText.trim()) { toast('Документ порожній — спочатку сформуйте його', 'err'); return; }
    const title = $('#doc-title').value.trim() || 'Документ';
    const name = safeName(title);
    if (fmt === 'pdf') return printDoc(true);
    if (fmt === 'print') return printDoc(false);
    const node = cleanDocNode();
    const blocks = F.htmlToBlocks(node);
    const st = S.style;
    const map = {
      docx: () => F.exportDocx(blocks, st), xlsx: () => F.exportXlsx(blocks, title), odt: () => F.exportOdt(blocks, st), rtf: () => F.exportRtf(blocks, st),
      txt: () => F.exportTxt(blocks), md: () => F.exportMd(blocks), html: () => F.exportHtml(node.innerHTML, st, title),
    };
    if (await download(map[fmt](), name + '.' + fmt)) hero('Файл .' + fmt + ' готовий!');
  }
  async function copyDoc() {
    const node = cleanDocNode();
    if (!node.innerText.trim()) { toast('Документ порожній', 'err'); return; }
    const html = '<div style="font-family:\'' + S.style.font + '\';font-size:' + S.style.size + 'pt">' + node.innerHTML + '</div>';
    const text = F.htmlToText(node);
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob([text], { type: 'text/plain' }) })]);
    } catch (e) {
      const page = $('#doc-page'); const r = document.createRange(); r.selectNodeContents(page); const s = getSelection(); s.removeAllRanges(); s.addRange(r); document.execCommand('copy'); s.removeAllRanges();
    }
    toast('Скопійовано. Вставте куди треба: Ctrl+V');
  }

  /* ================= Налаштування, довідка, копії ================= */
  async function openSettings() {
    const models = S.settings.modelList || MODELS;
    const r = await modal({ title: 'Налаштування', wide: true, body:
      '<div class="sec-title">Gemini (помічник з інтернетом)</div>' +
      '<div class="help-box show"><b>Як отримати безкоштовний ключ (2 хвилини):</b><ol><li>Відкрийте в браузері сайт <b>aistudio.google.com</b> і увійдіть своїм Google-акаунтом.</li><li>Ліворуч натисніть <b>«Get API key»</b> (Отримати ключ API).</li><li>Натисніть <b>«Create API key»</b> (Створити ключ) і скопіюйте довгий рядок, що починається з <span class="kbd">AIza</span>.</li><li>Вставте його в поле нижче й натисніть «Перевірити ключ».</li></ol>Ключ зберігається тільки на цьому комп\'ютері. Без інтернету додаток працює як звичайно — Gemini просто вимикається.</div>' +
      '<label class="lbl">Ключ Gemini API</label><div style="display:flex;gap:6px"><input class="input" id="set-key" type="password" placeholder="AIza…" value="' + esc(S.settings.apiKey || '') + '"><button class="btn small" id="set-show" type="button">Показати</button><button class="btn small" id="set-check" type="button">Перевірити ключ</button></div><div id="set-status" class="note" style="margin-top:6px;display:none"></div>' +
      '<label class="lbl">Модель</label><select class="select" id="set-model">' + models.map((m) => '<option' + (m === S.settings.model ? ' selected' : '') + '>' + esc(m) + '</option>').join('') + '</select>' +
      '<div class="panel-sec"><div class="sec-title">Оформлення за замовчуванням</div><select class="select" id="set-style">' + allPresets().map((p) => '<option value="' + p.id + '"' + (p.id === S.settings.styleId ? ' selected' : '') + '>' + esc(p.name) + '</option>').join('') + '</select></div>' +
      '<div class="panel-sec"><div class="sec-title">Дані</div><p class="note">Усі папки, зразки й документи зберігаються в браузері цього комп\'ютера. Щоб перенести на інший комп\'ютер (флешкою): «Резервна копія» внизу ліворуч → файл .rab → на іншому комп\'ютері «Відновити».</p><button class="btn small danger-ghost" id="set-wipe" type="button">Видалити всі дані додатка…</button></div>',
      buttons: [{ label: 'Скасувати', cls: 'ghost', value: null }, { label: 'Зберегти', cls: 'primary', id: 'modal-ok', onClick: () => ({ key: $('#set-key').value.trim(), model: $('#set-model').value, style: $('#set-style').value }) }],
      onOpen: (b) => {
        $('#set-show', b).addEventListener('click', () => { const i = $('#set-key'); i.type = i.type === 'password' ? 'text' : 'password'; $('#set-show').textContent = i.type === 'password' ? 'Показати' : 'Сховати'; });
        $('#set-check', b).addEventListener('click', async () => {
          const st = $('#set-status'); st.style.display = 'block';
          const key = $('#set-key').value.trim();
          if (!key) { st.textContent = 'Вставте ключ.'; return; }
          if (!navigator.onLine) { st.textContent = 'Немає інтернету — перевірити зараз не можна. Ключ збережеться і запрацює, коли з\'явиться інтернет.'; return; }
          st.textContent = 'Перевіряю…';
          try {
            const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', { headers: { 'x-goog-api-key': key } });
            const j = await r.json();
            if (!r.ok) throw new Error(j.error?.message || r.status);
            const list = (j.models || []).filter((m) => (m.supportedGenerationMethods || []).includes('generateContent')).map((m) => m.name.replace('models/', '')).filter((n) => /gemini/.test(n) && !/tts|image|live|audio|embedding/.test(n));
            list.sort((a, b) => b.localeCompare(a, 'en', { numeric: true }));
            S.settings.modelList = list.length ? list : MODELS;
            const sel = $('#set-model'); const cur = sel.value;
            sel.innerHTML = S.settings.modelList.map((m) => '<option>' + esc(m) + '</option>').join('');
            const best = S.settings.modelList.find((m) => /flash$/.test(m) && !/lite/.test(m)) || S.settings.modelList[0];
            sel.value = S.settings.modelList.includes(cur) ? cur : best;
            st.textContent = '✓ Ключ працює. Доступно моделей: ' + list.length + '.';
          } catch (e) { st.textContent = '✗ Ключ не підійшов: ' + e.message; }
        });
        $('#set-wipe', b).addEventListener('click', async () => {
          closeModal(null);
          const ok = await confirmBox('Видалити все?', 'Буде видалено <b>всі папки, файли, зразки й документи</b> в цьому додатку. Повернути їх можна тільки з резервної копії. Продовжити?', 'Видалити все', true);
          if (!ok) return;
          for (const i of S.items) await DB.del('items', i.id);
          for (const f of S.folders) await DB.del('folders', f.id);
          S.items = []; S.folders = []; S.sampleId = null; S.doc = { id: null }; $('#doc-page').innerHTML = '';
          await seed(); toast('Дані видалено');
        });
      } });
    if (!r) return;
    S.settings.apiKey = r.key; S.settings.model = r.model; S.settings.styleId = r.style;
    await saveSettings(); updateNet();
    toast('Налаштування збережено');
  }
  const ONB = [
    ['Р', 'Вітаю! Я — РАБ: Робить Автоматично Бланки', 'Я роблю документи за вашим зразком: рапорти, накази, службові записки. Працюю без інтернету. Нагорі три кроки — ідіть по них зліва направо.'],
    ['1', 'Файли і папки', 'Зліва — сховище. Створіть папки («+ Папка») і додайте файли («Додати файли» або перетягніть мишкою): старі документи, списки, таблиці Excel.'],
    ['2', 'Зразок', 'Візьміть готовий документ як зразок. Виділіть те, що змінюється (прізвище, дату, кількість днів) → «Зробити полем». Або «Знайти поля автоматично».'],
    ['3', 'Новий документ', 'Впишіть нові значення полів → «Сформувати документ». Є інтернет і ключ Gemini? Напишіть тему своїми словами → «Сформувати з Gemini». Для цілого списку — «Пакетом з таблиці».'],
    ['✓', 'Готово — що далі', 'Редагуйте прямо на аркуші. Праворуч — оформлення. Нагорі — Зберегти, Копіювати, PDF, Word, Excel та інші формати. Біля кожної функції є кнопка «?» з покроковою інструкцією, а писар у правому нижньому куті завжди підказує, що робити далі.'],
  ];
  async function onboarding() {
    let i = 0;
    const draw = (b) => { const s = ONB[i]; b.innerHTML = '<div class="onb"><div class="onb-num">' + s[0] + '</div><div><h3 style="margin:4px 0 8px">' + s[1] + '</h3><p style="margin:0">' + s[2] + '</p></div></div>'; const f = $('#modal-foot'); f.innerHTML = ''; const dots = document.createElement('div'); dots.className = 'onb-dots'; dots.innerHTML = ONB.map((_, k) => '<i class="' + (k === i ? 'on' : '') + '"></i>').join(''); f.appendChild(dots); const mk = (l, c, id, fn) => { const x = document.createElement('button'); x.className = 'btn ' + c; x.textContent = l; x.id = id; x.addEventListener('click', fn); f.appendChild(x); }; if (i > 0) mk('Назад', 'ghost', 'onb-back', () => { i--; draw(b); }); mk(i < ONB.length - 1 ? 'Далі' : 'Почати роботу', 'primary', 'onb-next', () => { if (i < ONB.length - 1) { i++; draw(b); } else closeModal(true); }); };
    await modal({ title: 'Знайомство з РАБ — Робить Автоматично Бланки', body: '', buttons: [{ label: 'x' }], onOpen: draw });
    S.settings.onboarded = true; saveSettings();
  }
  function openHelp() {
    modal({ title: 'Довідка і посібник для нового члена команди', wide: true, body:
      '<button class="btn small primary" id="help-onb">Показати знайомство ще раз</button>' +
      '<h3>Що це за програма</h3><p><b>РАБ — Робить Автоматично Бланки</b> — створює службові документи за зразком. Працює як програма для Windows, як розширення Chrome/Edge або просто за посиланням у Chrome — <b>без інтернету</b> (після першого відкриття). У Chrome за посиланням можна натиснути значок «Встановити» в адресному рядку — з\'явиться ярлик на робочому столі. Всі дані зберігаються тільки на цьому комп\'ютері.</p>' +
      '<h3>Перший день: що зробити</h3><ol><li>Створіть папки під свої документи: «Рапорти», «Накази», «Списки».</li><li>Додайте в них старі документи (Word, Excel, PDF) — це «джерела».</li><li>Для кожного типу документа зробіть <b>зразок</b>: крок 2 → «+ Новий зразок» → позначте поля.</li><li>Створюйте нові документи на кроці 3.</li></ol>' +
      '<h3>Як створити документ без інтернету</h3><ol><li>Крок 3 → виберіть зразок.</li><li>Заповніть поля (порожнє поле лишає текст зі зразка; для дат є кнопка «сьогодні»).</li><li>Натисніть «Сформувати документ». Перевірте текст на аркуші й виправте, якщо треба.</li><li>«Зберегти» → вибрати папку. Далі зміни зберігаються самі.</li></ol>' +
      '<h3>Як працювати з Gemini (коли є інтернет)</h3><ol><li>Один раз: «Налаштування» → вставте ключ (інструкція там же).</li><li>Крок 3: напишіть тему своїми словами, поставте галочки на потрібних файлах-джерелах.</li><li>«✦ Сформувати з Gemini» — він напише новий текст за зразком.</li><li>Рядок «✦ Gemini» над аркушем — попросіть змінити готовий документ: «додай пункт про…», «зроби офіційніше». Не сподобалось — ↶.</li></ol>' +
      '<h3>Багато однакових документів (пакетом)</h3><ol><li>Підготуйте таблицю Excel: перший рядок — назви стовпців як назви полів зразка, далі по рядку на людину.</li><li>Додайте таблицю в сховище.</li><li>Крок 3 → «Пакетом з таблиці…» → перевірте відповідність стовпців → «Створити документи».</li><li>Документи з\'являться в новій папці, а для друку завантажиться один файл Word.</li></ol>' +
      '<h3>Збереження і формати</h3><ul><li><b>PDF</b> — у програмі для Windows: одразу вікно «Зберегти як». У браузері — через вікно друку: «Зберегти як PDF».</li><li><b>Word</b> (.docx), <b>Excel</b> (.xlsx), <b>Інші</b>: ODT, RTF, TXT, HTML, Markdown, друк.</li><li><b>Копіювати</b> — з оформленням, у будь-яку програму.</li></ul>' +
      '<h3>Перенесення на інший комп\'ютер</h3><p>«Резервна копія» (внизу ліворуч) → збережіть файл .rab на флешку → на іншому комп\'ютері «Відновити». Ключ Gemini в копію не потрапляє.</p>' +
      '<h3>Гарячі клавіші</h3><p><span class="kbd">Ctrl+S</span> зберегти · <span class="kbd">Ctrl+Z</span> скасувати · <span class="kbd">Ctrl+Y</span> повернути · <span class="kbd">Ctrl+B/I/U</span> жирний/курсив/підкреслення · на Mac замість Ctrl — ⌘.</p>' +
      '<p class="note">Автор ідеї та розробка: Юрій Мельничук, позивний «Композитор».</p>',
      buttons: [{ label: 'Закрити', cls: 'primary' }], onOpen: (b) => $('#help-onb', b).addEventListener('click', () => { closeModal(); setTimeout(onboarding, 50); }) });
  }
  async function backup() {
    const items = [];
    for (const i of S.items) { const c = { ...i }; if (i.blob) { c.blob = { type: i.blob.type, b64: b64(await i.blob.arrayBuffer()) }; } items.push(c); }
    const st = { ...S.settings }; delete st.apiKey;
    const data = { app: 'RAB', v: 1, date: now(), folders: S.folders, items, settings: st };
    if (!(await download(new Blob([JSON.stringify(data)], { type: 'application/json' }), 'RAB копія ' + todayStr() + '.rab'))) return;
    S.settings.lastBackup = now(); saveSettings();
    hero('Копію зроблено!');
    toast('Резервну копію збережено. Перенесіть файл .rab на флешку.', 'ok', 5000);
  }
  async function restore(file) {
    try {
      const data = JSON.parse(await file.text());
      if (data.app !== 'RAB') throw new Error('Це не файл копії РАБ');
      const ok = await confirmBox('Відновити з копії?', 'У копії: папок — ' + data.folders.length + ', матеріалів — ' + data.items.length + ' (від ' + fmtDate(data.date) + '). Наявні дані залишаться, однакові — оновляться.', 'Відновити');
      if (!ok) return;
      for (const f of data.folders) await putFolder(f);
      for (const i of data.items) { if (i.blob && i.blob.b64) { const bin = atob(i.blob.b64); const u = new Uint8Array(bin.length); for (let k = 0; k < bin.length; k++) u[k] = bin.charCodeAt(k); i.blob = new Blob([u], { type: i.blob.type }); } await putItem(i); }
      if (data.settings?.customStyles) { S.settings.customStyles = data.settings.customStyles; await saveSettings(); }
      renderTree(); setView(S.view);
      toast('Відновлено!');
    } catch (e) { toast('Не вдалося відновити: ' + e.message, 'err', 6000); }
  }

  /* ================= Перший запуск: приклади ================= */
  async function seed() {
    const mk = (name, order) => ({ id: uid(), name, order });
    const fR = mk('Рапорти', 0), fN = mk('Накази', 1), fS = mk('Списки і дані', 2), fG = mk('Готові документи', 3);
    for (const f of [fR, fN, fS, fG]) await putFolder(f);
    const fld = (n, v) => '<span class="fld" data-f="' + n + '" contenteditable="false">' + v + '</span>';
    const html =
      '<div style="text-align:right">Командиру військової частини ' + fld('Військова частина', 'А0000') + '</div>' +
      '<div style="text-align:right">' + fld('Командир', 'полковнику ПЕТРЕНКУ П.П.') + '</div>' +
      '<div style="text-align:right">' + fld('Від кого', 'солдата ІВАНЕНКА Івана Івановича') + '</div><div><br></div>' +
      '<div style="text-align:center"><b>РАПОРТ</b></div><div><br></div>' +
      '<div>Прошу Вашого клопотання про надання мені частини щорічної основної відпустки тривалістю ' + fld('Кількість днів', '15') + ' календарних днів з ' + fld('Дата початку', '20.01.2027') + ' з виїздом до ' + fld('Місце', 'м. Київ') + '.</div>' +
      '<div>Причина: ' + fld('Причина', 'сімейні обставини') + '.</div><div><br></div>' +
      '<div style="text-align:left">' + fld('Посада і звання', 'Стрілець 1 відділення, солдат') + '</div>' +
      '<div style="text-align:right">' + fld('Підпис ПІБ', 'Іван ІВАНЕНКО') + '</div>' +
      '<div style="text-align:left">' + fld('Дата', '15.01.2027') + '</div>';
    const st = styleOnly(PRESETS[1]);
    await putItem({ id: uid(), folderId: fR.id, kind: 'sample', name: 'Рапорт на відпустку (приклад)', html, style: st, created: now() });
    const rows = [['Від кого', 'Кількість днів', 'Дата початку', 'Місце', 'Причина', 'Посада і звання', 'Підпис ПІБ'],
      ['солдата КОВАЛЯ Петра Андрійовича', '10', '01.02.2027', 'м. Черкаси', 'сімейні обставини', 'Стрілець 2 відділення, солдат', 'Петро КОВАЛЬ'],
      ['старшого солдата МЕЛЬНИКА Олега Ігоровича', '15', '05.02.2027', 'м. Львів', 'лікування', 'Кулеметник, старший солдат', 'Олег МЕЛЬНИК'],
      ['сержанта БОНДАРЕНКА Сергія Миколайовича', '14', '10.02.2027', 'м. Одеса', 'сімейні обставини', 'Командир відділення, сержант', 'Сергій БОНДАРЕНКО']];
    await putItem({ id: uid(), folderId: fS.id, kind: 'file', kind2: 'csv', ext: 'csv', name: 'Список на відпустку (приклад)', size: 0, html: F.rowsToHtml(rows), text: rows.map((r) => r.join('\t')).join('\n'), rows, created: now() });
    S.folderId = fR.id; S.open = new Set([fR.id, fS.id]);
    renderTree(); setView('sources');
  }

  /* ================= Події ================= */
  function bind() {
    document.addEventListener('click', async (e) => {
      const hq = e.target.closest('[data-help]');
      if (hq) { const box = document.getElementById(hq.dataset.help); box.classList.toggle('show'); hq.classList.toggle('on', box.classList.contains('show')); return; }
      const st = e.target.closest('.step'); if (st) { setView(st.dataset.view); return; }
      const fr = e.target.closest('.f-row'); if (fr) { selectFolder(fr.dataset.fid, true); return; }
      const it = e.target.closest('.it[data-iid]'); if (it) { openItem(it.dataset.iid); return; }
      const card = e.target.closest('[data-card]'); if (card && !e.target.closest('button')) { S.itemSel = card.dataset.card; renderSources(); renderTree(); return; }
      const fl = e.target.closest('#sample-page .fld'); if (fl) { $$('#sample-page .fld.cur').forEach((x) => x.classList.remove('cur')); fl.classList.add('cur'); }
      if (!e.target.closest('.menu-wrap')) $('#more-menu').classList.remove('show');
      if (e.target === $('#modal-back')) { closeModal(null); return; }
      const a = e.target.closest('[data-action]'); if (!a) return;
      const act = a.dataset.action;
      const cur = itemById(S.itemSel);
      switch (act) {
        case 'open-settings': return openSettings();
        case 'open-help': return openHelp();
        case 'modal-close': return closeModal(null);
        case 'new-folder': { const n = await promptBox('Нова папка', 'Назва папки', 'Нова папка'); if (!n) return; const f = { id: uid(), name: n, order: S.folders.length }; await putFolder(f); selectFolder(f.id); toast('Папку «' + n + '» створено'); return; }
        case 'add-files': $('#file-input').click(); return;
        case 'rename-folder': { const f = folderById(S.folderId); if (!f) return; const n = await promptBox('Перейменувати папку', 'Нова назва', f.name); if (!n) return; f.name = n; await putFolder(f); renderTree(); renderSources(); return; }
        case 'delete-folder': {
          const f = folderById(S.folderId); if (!f) return;
          const cnt = S.items.filter((i) => i.folderId === f.id).length;
          if (!(await confirmBox('Видалити папку?', 'Папку «' + esc(f.name) + '»' + (cnt ? ' і все, що в ній (' + cnt + ' шт.),' : '') + ' буде видалено назавжди.', 'Видалити', true))) return;
          for (const i of S.items.filter((x) => x.folderId === f.id)) { await DB.del('items', i.id); if (i.id === S.sampleId) S.sampleId = null; }
          S.items = S.items.filter((x) => x.folderId !== f.id);
          await DB.del('folders', f.id); S.folders = S.folders.filter((x) => x.id !== f.id);
          if (!S.folders.length) await putFolder({ id: uid(), name: 'Загальна', order: 0 });
          S.folderId = S.folders[0].id; renderTree(); renderSources(); toast('Папку видалено'); return;
        }
        case 'item-open': return openItem(S.itemSel);
        case 'item-rename': { if (!cur) return; const n = await promptBox('Перейменувати', 'Нова назва', cur.name); if (!n) return; cur.name = n; await putItem(cur); renderTree(); renderSources(); return; }
        case 'item-move': { if (!cur) return; const v = await modal({ title: 'Перемістити в папку', body: '<select class="select" id="mv-f"></select>', buttons: [{ label: 'Скасувати', cls: 'ghost', value: null }, { label: 'Перемістити', cls: 'primary', id: 'modal-ok', onClick: () => $('#mv-f').value }], onOpen: (b) => fillFolderSelect($('#mv-f', b), cur.folderId) }); if (!v) return; cur.folderId = v; await putItem(cur); S.folderId = v; S.open.add(v); renderTree(); renderSources(); toast('Переміщено'); return; }
        case 'item-delete': { if (!cur) return; if (!(await confirmBox('Видалити?', '«' + esc(cur.name) + '» буде видалено назавжди.', 'Видалити', true))) return; await DB.del('items', cur.id); S.items = S.items.filter((x) => x.id !== cur.id); if (S.sampleId === cur.id) S.sampleId = null; if (S.doc.id === cur.id) S.doc.id = null; S.picked.delete(cur.id); S.itemSel = null; renderTree(); renderSources(); return; }
        case 'file-download': if (cur?.blob) download(cur.blob, safeName(cur.name) + '.' + cur.ext); return;
        case 'file-to-sample': { if (!cur) return; const s = { id: uid(), folderId: cur.folderId, kind: 'sample', name: cur.name, html: cur.html, style: styleOnly(getPreset(S.settings.styleId)), created: now() }; await putItem(s); S.itemSel = s.id; loadSample(s.id); renderTree(); await setView('sample'); toast('Зразок створено. Позначте поля.'); setTimeout(autoFields, 300); return; }
        case 'file-to-doc': { if (!cur) return; await setView('doc'); if (!(await guardDocDirty())) return; S.doc = { id: null, title: cur.name, sampleId: null, folderId: null }; setPage($('#doc-page'), cur.html); $('#doc-title').value = cur.name; S.docDirty = true; updateSaveState(); return; }
        case 'backup': return backup();
        case 'restore': $('#restore-input').click(); return;
        case 'new-sample': return newSample();
        case 'save-sample': return saveSample();
        case 'delete-sample': { const s = itemById(S.sampleId); if (!s) return; if (!(await confirmBox('Видалити зразок?', 'Зразок «' + esc(s.name) + '» буде видалено. Створені за ним документи залишаться.', 'Видалити', true))) return; await DB.del('items', s.id); S.items = S.items.filter((x) => x.id !== s.id); S.sampleId = null; S.sampleDirty = false; renderTree(); renderSampleView(); return; }
        case 'go-doc': if (S.sampleId) { await saveSample(true); S.doc.sampleId = S.sampleId; } return setView('doc');
        case 'mark-field': return markField();
        case 'auto-fields': return autoFields();
        case 'unmark-field': return unmarkField();
        case 'rename-field': return renameField(a.dataset.name);
        case 'del-field': return unmarkField(a.dataset.name);
        case 'today': $('#' + a.dataset.target).value = todayStr(); genValues(); return;
        case 'clear-fields': $$('#gen-fields [data-field]').forEach((i) => (i.value = '')); genValues(); return;
        case 'fill-from-file': return fillFromFile();
        case 'generate': return generate();
        case 'generate-ai': return generateAi();
        case 'batch': return batch();
        case 'save-doc': return saveDoc();
        case 'copy-doc': return copyDoc();
        case 'export': return exportDoc(a.dataset.fmt);
        case 'toggle-more': $('#more-menu').classList.toggle('show'); return;
        case 'ai-edit': return aiEdit();
        case 'ai-chip': return aiEdit(a.dataset.p);
        case 'preset': S.style = styleOnly(getPreset(a.dataset.pid)); syncStyleInputs(); renderPresets(); markDocDirty(); return;
        case 'save-style': return saveStyle();
        case 'toggle-side': S.sideManual = true; document.body.classList.toggle('side-off'); fitPages(); return;
        case 'coach-toggle': S.settings.coachMin = !S.settings.coachMin; saveSettings(); updateCoach(); return;
        case 'coach-do': if (coachCur) { $$('.coach-target').forEach((x) => x.classList.remove('coach-target')); await coachCur.act(); updateCoach(); } return;
      }
    });
    document.addEventListener('dblclick', (e) => { const c = e.target.closest('[data-card]'); if (c) openItem(c.dataset.card); });
    $('#file-input').addEventListener('change', (e) => { addFiles([...e.target.files]); e.target.value = ''; });
    $('#restore-input').addEventListener('change', (e) => { if (e.target.files[0]) restore(e.target.files[0]); e.target.value = ''; });
    $('#search').addEventListener('input', renderTree);
    $('#sample-select').addEventListener('change', async (e) => { if (S.sampleDirty) await saveSample(true); loadSample(e.target.value); });
    $('#sample-name').addEventListener('input', () => (S.sampleDirty = true));
    $('#sample-folder').addEventListener('change', () => (S.sampleDirty = true));
    $('#gen-sample').addEventListener('change', () => { S.doc.sampleId = $('#gen-sample').value; renderGenFields(); });
    $('#gen-fields').addEventListener('input', genValues);
    $('#src-pick').addEventListener('change', (e) => { const id = e.target.dataset.pick; if (!id) return; if (e.target.checked) S.picked.add(id); else S.picked.delete(id); });
    $('#doc-title').addEventListener('input', () => markDocDirty());
    $('#ai-prompt').addEventListener('keydown', (e) => { if (e.key === 'Enter') aiEdit(); });
    ST_KEYS.forEach((k) => $('#st-' + k).addEventListener('change', readStyleInputs));
    window.addEventListener('online', updateNet); window.addEventListener('offline', updateNet);
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && $('#modal-back').classList.contains('show')) closeModal(null);
      if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 's' || e.key.toLowerCase() === 'і')) { e.preventDefault(); if (S.view === 'doc') saveDoc(); else if (S.view === 'sample') saveSample(); }
    });
    window.addEventListener('beforeunload', (e) => { if ((S.docDirty && !S.doc.id && $('#doc-page').innerText.trim()) || S.sampleDirty) { if (S.sampleDirty) saveSample(true); e.preventDefault(); e.returnValue = ''; } });
    // перетягування файлів
    const drop = $('#drop');
    ['dragenter', 'dragover'].forEach((ev) => document.addEventListener(ev, (e) => { if ([...(e.dataTransfer?.types || [])].includes('Files')) { e.preventDefault(); if (S.view === 'sources') drop.classList.add('over'); } }));
    ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, () => drop.classList.remove('over')));
    document.addEventListener('drop', (e) => {
      const row = e.target.closest('.f-row');
      const iid = e.dataTransfer.getData('text/rab-item');
      if (iid && row) { e.preventDefault(); const it = itemById(iid); if (it) { it.folderId = row.dataset.fid; putItem(it).then(() => { renderTree(); renderSources(); toast('Переміщено в «' + folderById(row.dataset.fid).name + '»'); }); } return; }
      if (e.dataTransfer.files?.length) { e.preventDefault(); drop.classList.remove('over'); addFiles([...e.dataTransfer.files], row ? row.dataset.fid : S.folderId); }
    });
    document.addEventListener('dragstart', (e) => { const el = e.target.closest?.('[data-iid],[data-card]'); if (el) e.dataTransfer.setData('text/rab-item', el.dataset.iid || el.dataset.card); });
    document.addEventListener('dragover', (e) => { const row = e.target.closest?.('.f-row'); $$('.f-row.drop-on').forEach((r) => r !== row && r.classList.remove('drop-on')); if (row) { e.preventDefault(); row.classList.add('drop-on'); } });
    document.addEventListener('dragend', () => $$('.f-row.drop-on').forEach((r) => r.classList.remove('drop-on')));
  }

  /* ================= Старт ================= */
  async function start() {
    buildToolbar($('#tb-sample'), $('#sample-page'));
    buildToolbar($('#tb-doc'), $('#doc-page'));
    wirePage($('#sample-page')); wirePage($('#doc-page'));
    $('#sample-page').dataset.ph = 'Натисніть «+ Новий зразок» угорі праворуч.';
    bind();
    await DB.open();
    S.settings = (await DB.get('kv', 'settings')) || { styleId: 'dstu', customStyles: [] };
    S.folders = await DB.all('folders');
    S.items = await DB.all('items');
    S.style = styleOnly(getPreset(S.settings.styleId));
    updateNet();
    if (!S.folders.length) await seed();
    else { S.folderId = S.folders.sort((a, b) => a.order - b.order)[0].id; S.open.add(S.folderId); renderTree(); renderSources(); }
    if (NATIVE) {
      document.body.classList.add('native');
      const li = $$('#h-doc li').find((l) => /PDF/.test(l.textContent)); if (li) li.innerHTML = '<b>PDF</b> — відкриється вікно «Зберегти як»: виберіть папку і натисніть «Зберегти». Готовий PDF-файл.';
      const li2 = $$('#h-doc li').find((l) => /Завантаження/.test(l.textContent)); if (li2) li2.innerHTML = '<b>Word / Excel / Інші</b> — відкриється вікно «Зберегти як»: виберіть папку (наприклад, Документи або флешку) і натисніть «Зберегти».';
    }
    if (location.protocol === 'https:' && 'serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
    if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});
    if (!S.settings.onboarded) setTimeout(onboarding, 300);
    else if (S.items.length > 5 && now() - (S.settings.lastBackup || 0) > 7 * 864e5) setTimeout(() => toast('Порада: давно не робили резервну копію. Кнопка «Резервна копія» внизу ліворуч — збережіть файл на флешку.', 'ok', 9000), 1500);
  }
  window.RAB = { S, hero, F };
  start().catch((e) => { console.error(e); toast('Помилка запуску: ' + e.message, 'err', 10000); });
})();
