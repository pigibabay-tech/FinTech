/* FinTech — интерфейс. Зависит только от model.js (window.FinModel);
 * никаких внешних библиотек, CDN, шрифтов и сети. */
(function () {
  'use strict';

  const M = window.FinModel;
  if (!M) return;

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const THEME_KEY = 'fintech.theme';
  const LEGACY_THEME_KEY = 'finspa.theme';
  const LAST_BACKUP_KEY = 'fintech.lastBackupAt';
  const BACKUP_REMIND_DAYS = 14;
  const CAT_COLORS = [
    '#38bdf8', '#10b981', '#f59e0b', '#f43f5e', '#a78bfa', '#22d3ee',
    '#fb7185', '#34d399', '#fbbf24', '#818cf8', '#2dd4bf', '#c084fc'
  ];

  const $ = function (id) { return document.getElementById(id); };

  const state = {
    data: M.emptyData(),
    view: { mode: 'month', anchor: M.todayStr() },
    filter: 'all',
    query: '',
    editingId: null,
    formType: 'expense',
    formCategory: '',
    formSubcategory: '',
    formCurrency: 'RUB',
    formSplit: false,
    formAccount: '',
    formToAccount: '',
    recType: 'expense',
    recCategory: '',
    recAccount: '',
    recToAccount: '',
    accountFilter: 'all',
    accountEditingId: null,
    accountDialogOrigin: null,
    accountKind: 'card',
    accountCurrency: 'RUB',
    reconcileAccountId: null,
    planEditingId: null,
    planType: 'expense',
    planCategory: '',
    planMonth: '',
    pendingNew: false,
    pendingCsv: null,
    budgetEditingId: null,
    formBudgetCategory: '',
    goalEditingId: null,
    debtEditingId: null,
    debtDirection: 'owe',
    debtFlow: 'past',
    debtFlowTouched: false,
    debtAccountId: '',
    debtPayId: null,
    debtPayAccount: '',
    debtSchedules: {},
    renderedDay: '',
    catDialogType: 'expense',
    catDialogFrom: null,
    catManage: null,
    tagFilter: 'all',
    listLimit: 200,
    listKey: '',
    profile: null,
    profiles: [],
    onStart: true,
    profileDialogMode: 'create',
    profileDialogTargetId: null
  };

  let backup = { handle: null, native: false, name: '', status: 'off', error: '', lastAt: 0 };
  let backupTimer = null;

  // Мосты настольных обёрток: Windows-exe (WebView2) и Android (WebView + FinTechAndroid).
  const DESKTOP_BRIDGE = !!(window.chrome && window.chrome.webview && typeof window.chrome.webview.postMessage === 'function');
  const ANDROID_BRIDGE = !!(window.FinTechAndroid && typeof window.FinTechAndroid.saveFile === 'function');

  // Авто-бэкап в файл: на ПК — File System Access API (Chrome/Edge, WebView2);
  // в Android-приложении — нативный мост (ACTION_CREATE_DOCUMENT + сохранённый URI
  // с persistable-разрешением). В мобильных браузерах и на ПК-браузерах без
  // showSaveFilePicker кнопки нет.
  const FSA_SUPPORTED = !ANDROID_BRIDGE && !/Android/i.test(navigator.userAgent || '')
    && typeof window.showSaveFilePicker === 'function';
  const ANDROID_BACKUP_SUPPORTED = ANDROID_BRIDGE
    && typeof window.FinTechAndroid.chooseAutoBackupFile === 'function'
    && typeof window.FinTechAndroid.writeAutoBackup === 'function'
    && typeof window.FinTechAndroid.autoBackupInfo === 'function';
  const AUTO_BACKUP_SUPPORTED = FSA_SUPPORTED || ANDROID_BACKUP_SUPPORTED;
  // 0.7.24: системные напоминания Android (платежи и сроки долгов, регулярные платежи).
  const REMINDERS_SUPPORTED = !!(window.FinTechAndroid && typeof window.FinTechAndroid.syncReminders === 'function'
    && typeof window.FinTechAndroid.remindersPermitted === 'function'
    && typeof window.FinTechAndroid.requestRemindersPermission === 'function');
  const DEBT_REMINDERS_KEY = 'fintech.debtReminders.v1';
  let desktopSaveSeq = 0;
  const desktopPending = Object.create(null);
  let androidSaveResolve = null;
  let androidBackupResolve = null;

  // ============================ Утилиты ============================

  function clear(el) {
    while (el.firstChild) el.removeChild(el.firstChild);
  }

  function getStorage() {
    try { return window.localStorage; } catch (e) { return null; }
  }

  function plural(n, forms) {
    const n10 = n % 10;
    const n100 = n % 100;
    if (n10 === 1 && n100 !== 11) return forms[0];
    if (n10 >= 2 && n10 <= 4 && (n100 < 12 || n100 > 14)) return forms[1];
    return forms[2];
  }

  function pad2(n) { return String(n).padStart(2, '0'); }

  function iconEl(name) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', 'icon');
    svg.setAttribute('aria-hidden', 'true');
    const use = document.createElementNS(SVG_NS, 'use');
    use.setAttribute('href', '#i-' + name);
    svg.appendChild(use);
    return svg;
  }

  /** Стиль категории с учётом своих настроек (0.7.0): { icon, color|null }. */
  function catStyle(type, category) {
    const styles = state.data && state.data.categoryStyles;
    const map = styles && styles[type];
    let st = null;
    if (map && category) {
      if (Object.prototype.hasOwnProperty.call(map, category)) st = map[category];
      else {
        const low = String(category).toLowerCase();
        const k = Object.keys(map).find(function (x) { return x.toLowerCase() === low; });
        if (k) st = map[k];
      }
    }
    const set = M.CATEGORY_SETS[type] || [];
    const found = set.find(function (c) { return c.key === category; });
    return {
      icon: (st && st.icon) || (found ? found.icon : 'tag'),
      color: (st && st.color) || null
    };
  }

  function categoryColor(type, name) {
    const st = catStyle(type, name);
    if (st.color) return st.color;
    let h = 0;
    const s = String(name || '');
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    return CAT_COLORS[h % CAT_COLORS.length];
  }

  function categoryIconName(type, category) {
    return catStyle(type, category).icon;
  }

  function monthStartValue() {
    return M.monthStartOf(state.data);
  }

  function accountsNow() {
    return M.listAccounts(state.data);
  }

  function accountName(id) {
    const a = accountsNow().find(function (x) { return x.id === (id || M.DEFAULT_ACCOUNT_ID); });
    return a ? a.name : M.DEFAULT_ACCOUNT_NAME;
  }

  function accountCurrencyById(id) {
    const a = accountsNow().find(function (x) { return x.id === (id || M.DEFAULT_ACCOUNT_ID); });
    return a && a.currency ? a.currency : M.BASE_CURRENCY;
  }

  /** Знак/код валюты для подписи поля ввода: «₽» для рублей, иначе код. */
  function currencyUnit(code) {
    return code === M.BASE_CURRENCY ? '₽' : code;
  }

  function activeAccounts() {
    return accountsNow().filter(function (a) { return !a.archived; });
  }

  function accountKindInfo(kind) {
    return M.ACCOUNT_KINDS.find(function (k) { return k.key === kind; }) || M.ACCOUNT_KINDS[M.ACCOUNT_KINDS.length - 1];
  }

  /** Счёт для новой операции: последний использованный активный или «Основной». */
  function lastUsedAccountId() {
    let best = '';
    let bestAt = -1;
    (state.data.transactions || []).forEach(function (t) {
      const at = t.createdAt || 0;
      if (at > bestAt) { bestAt = at; best = t.accountId || M.DEFAULT_ACCOUNT_ID; }
    });
    const active = activeAccounts();
    if (best && active.some(function (a) { return a.id === best; })) return best;
    const def = active.find(function (a) { return a.id === M.DEFAULT_ACCOUNT_ID; });
    return def ? def.id : (active[0] ? active[0].id : M.DEFAULT_ACCOUNT_ID);
  }

  /** Заполняет select активными счетами (и текущим архивным при редактировании). Возвращает выбранный id. */
  function fillAccountSelect(sel, selected, opts) {
    opts = opts || {};
    if (!sel) return selected || M.DEFAULT_ACCOUNT_ID;
    const accounts = accountsNow();
    let list = accounts.filter(function (a) { return !a.archived; });
    if (opts.rubOnly) {
      list = list.filter(function (a) { return (a.currency || M.BASE_CURRENCY) === M.BASE_CURRENCY; });
    }
    if (opts.includeArchived && selected) {
      const cur = accounts.find(function (a) { return a.id === selected; });
      if (cur && cur.archived && (!opts.rubOnly || (cur.currency || M.BASE_CURRENCY) === M.BASE_CURRENCY)) {
        list = list.concat([cur]);
      }
    }
    clear(sel);
    list.forEach(function (a) {
      const o = document.createElement('option');
      o.value = a.id;
      o.textContent = a.name + (a.currency ? ' (' + a.currency + ')' : '') +
        (a.archived ? ' (архив)' : (a.excluded ? ' (вне баланса)' : ''));
      sel.appendChild(o);
    });
    let val = selected || '';
    if (!list.some(function (a) { return a.id === val; })) val = list.length ? list[0].id : M.DEFAULT_ACCOUNT_ID;
    sel.value = val;
    return val;
  }

  function pct(share) {
    const v = Math.round(share * 100);
    return (v === 0 && share > 0) ? '<1%' : v + '%';
  }

  function formatAmountForInput(kopecks) {
    const rub = Math.floor(kopecks / 100);
    const kop = kopecks % 100;
    const grouped = String(rub).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
    return kop ? grouped + ',' + pad2(kop) : grouped;
  }

  // ============================ Фото чеков (IndexedDB, 0.7.2) ============================

  const RECEIPT_DB = 'fintech-receipts';
  const RECEIPT_STORE = 'receipts';
  const RECEIPT_MAX_SIDE = 1280;
  const receiptIds = new Set();
  let receiptsAvailable = !!window.indexedDB;
  let formReceipt = { dataUrl: null, removed: false, existing: false };

  function idbOpenReceipts() {
    return new Promise(function (resolve, reject) {
      if (!window.indexedDB) { reject(new Error('no-idb')); return; }
      let req;
      try { req = window.indexedDB.open(RECEIPT_DB, 1); } catch (e) { reject(e); return; }
      req.onupgradeneeded = function () {
        const db = req.result;
        if (!db.objectStoreNames.contains(RECEIPT_STORE)) db.createObjectStore(RECEIPT_STORE, { keyPath: 'id' });
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error || new Error('idb')); };
    });
  }

  function idbReceiptGet(id) {
    return idbOpenReceipts().then(function (db) {
      return new Promise(function (resolve, reject) {
        try {
          const tx = db.transaction(RECEIPT_STORE, 'readonly');
          const req = tx.objectStore(RECEIPT_STORE).get(id);
          req.onsuccess = function () { resolve(req.result || null); };
          req.onerror = function () { reject(req.error); };
          tx.oncomplete = function () { db.close(); };
          tx.onerror = function () { db.close(); reject(tx.error); };
        } catch (e) { try { db.close(); } catch (e2) { /* ок */ } reject(e); }
      });
    });
  }

  function idbReceiptPut(rec) {
    return idbOpenReceipts().then(function (db) {
      return new Promise(function (resolve, reject) {
        try {
          const tx = db.transaction(RECEIPT_STORE, 'readwrite');
          tx.objectStore(RECEIPT_STORE).put(rec);
          tx.oncomplete = function () { db.close(); resolve(true); };
          tx.onerror = function () { db.close(); reject(tx.error || new Error('idb')); };
          tx.onabort = function () { db.close(); reject(tx.error || new Error('idb')); };
        } catch (e) { try { db.close(); } catch (e2) { /* ок */ } reject(e); }
      });
    });
  }

  function idbReceiptDelete(id) {
    return idbOpenReceipts().then(function (db) {
      return new Promise(function (resolve, reject) {
        try {
          const tx = db.transaction(RECEIPT_STORE, 'readwrite');
          tx.objectStore(RECEIPT_STORE).delete(id);
          tx.oncomplete = function () { db.close(); resolve(true); };
          tx.onerror = function () { db.close(); reject(tx.error || new Error('idb')); };
        } catch (e) { try { db.close(); } catch (e2) { /* ок */ } reject(e); }
      });
    });
  }

  function idbReceiptKeys() {
    return idbOpenReceipts().then(function (db) {
      return new Promise(function (resolve, reject) {
        try {
          const tx = db.transaction(RECEIPT_STORE, 'readonly');
          const req = tx.objectStore(RECEIPT_STORE).getAllKeys();
          req.onsuccess = function () { resolve(req.result || []); };
          req.onerror = function () { reject(req.error); };
          tx.oncomplete = function () { db.close(); };
          tx.onerror = function () { db.close(); reject(tx.error); };
        } catch (e) { try { db.close(); } catch (e2) { /* ок */ } reject(e); }
      });
    });
  }

  function loadReceiptIds() {
    if (!window.indexedDB) { receiptsAvailable = false; return; }
    idbReceiptKeys().then(function (keys) {
      receiptIds.clear();
      (keys || []).forEach(function (k) { receiptIds.add(String(k)); });
      if (!state.onStart) renderList();
    }).catch(function () { receiptsAvailable = false; });
  }

  function compressReceiptFile(file) {
    return new Promise(function (resolve, reject) {
      const reader = new FileReader();
      reader.onerror = function () { reject(new Error('read')); };
      reader.onload = function () {
        const img = new Image();
        img.onerror = function () { reject(new Error('image')); };
        img.onload = function () {
          try {
            const w = img.naturalWidth || img.width;
            const h = img.naturalHeight || img.height;
            if (!w || !h) { reject(new Error('image')); return; }
            const k = Math.min(1, RECEIPT_MAX_SIDE / Math.max(w, h));
            const cw = Math.max(1, Math.round(w * k));
            const ch = Math.max(1, Math.round(h * k));
            const canvas = document.createElement('canvas');
            canvas.width = cw;
            canvas.height = ch;
            const ctx = canvas.getContext('2d');
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, cw, ch);
            ctx.drawImage(img, 0, 0, cw, ch);
            const dataUrl = canvas.toDataURL('image/jpeg', 0.72);
            if (!dataUrl || dataUrl.indexOf('data:image/jpeg') !== 0) reject(new Error('encode'));
            else resolve(dataUrl);
          } catch (e) { reject(e); }
        };
        img.src = String(reader.result || '');
      };
      reader.readAsDataURL(file);
    });
  }

  function renderReceiptForm() {
    const img = $('receiptPreview');
    const addBtn = $('receiptAddBtn');
    const rmBtn = $('receiptRemoveBtn');
    const note = $('receiptNote');
    if (!img || !addBtn) return;
    const has = !!formReceipt.dataUrl;
    img.hidden = !has;
    if (has) img.src = formReceipt.dataUrl;
    else img.removeAttribute('src');
    rmBtn.hidden = !has;
    addBtn.hidden = has;
    if (note) {
      if (!receiptsAvailable || !window.indexedDB) note.textContent = 'Хранилище фото в этом браузере недоступно — фото чека не сохранится.';
      else note.textContent = 'Фото сжимается и хранится только на этом устройстве (не входит в JSON-бэкап и не синхронизируется).';
    }
  }

  function resetFormReceipt() {
    formReceipt = { dataUrl: null, removed: false, existing: false };
    renderReceiptForm();
  }

  function loadReceiptForForm(id) {
    if (!id || !window.indexedDB) return;
    const want = id;
    idbReceiptGet(id).then(function (rec) {
      if (state.editingId !== want) return;
      if (rec && rec.dataUrl) {
        formReceipt = { dataUrl: rec.dataUrl, removed: false, existing: true };
        renderReceiptForm();
      }
    }).catch(function () { /* фото не загрузилось — не критично */ });
  }

  function persistReceiptForTx(id) {
    if (!id || !window.indexedDB) {
      if (formReceipt.dataUrl) toast('Хранилище фото недоступно — фото не сохранено', 'error');
      return;
    }
    if (formReceipt.dataUrl) {
      const rec = { id: id, dataUrl: formReceipt.dataUrl, addedAt: Date.now() };
      idbReceiptPut(rec).then(function () {
        receiptIds.add(id);
        receiptsAvailable = true;
        if (!state.onStart) renderList();
      }).catch(function () {
        receiptsAvailable = false;
        toast('Не удалось сохранить фото чека', 'error');
      });
    } else if (formReceipt.removed && formReceipt.existing) {
      idbReceiptDelete(id).then(function () {
        receiptIds.delete(id);
        if (!state.onStart) renderList();
      }).catch(function () { /* не критично */ });
    }
  }

  function removeReceiptForTx(id) {
    if (!id || !window.indexedDB) return;
    idbReceiptDelete(id).then(function () { receiptIds.delete(id); }).catch(function () { /* не критично */ });
  }

  function clearReceiptsForIds(ids) {
    if (!window.indexedDB || !ids || !ids.length) return;
    ids.forEach(function (id) {
      idbReceiptDelete(id).then(function () { receiptIds.delete(id); }).catch(function () { /* не критично */ });
    });
  }

  // ============================ Split-операции (0.7.2) ============================

  function splitActive() {
    return !!(state.formSplit && state.formType === 'expense' && state.formCurrency === 'RUB');
  }

  function splitCatOptions(sel, value) {
    const list = M.listCategories(state.data, 'expense');
    clear(sel);
    list.forEach(function (c) {
      const o = document.createElement('option');
      o.value = c.key;
      o.textContent = c.key;
      sel.appendChild(o);
    });
    if (value && !list.some(function (c) { return c.key === value; })) {
      const o = document.createElement('option');
      o.value = value;
      o.textContent = value;
      sel.appendChild(o);
    }
    sel.value = value && Array.from(sel.options).some(function (o) { return o.value === value; })
      ? value : (sel.options[0] ? sel.options[0].value : '');
  }

  function splitSubOptions(sel, category, value) {
    const list = M.listSubcategories(state.data, 'expense', category);
    clear(sel);
    const none = document.createElement('option');
    none.value = '';
    none.textContent = 'Без подкатегории';
    sel.appendChild(none);
    list.forEach(function (s) {
      const o = document.createElement('option');
      o.value = s;
      o.textContent = s;
      sel.appendChild(o);
    });
    if (value && list.indexOf(value) === -1) {
      const o = document.createElement('option');
      o.value = value;
      o.textContent = value;
      sel.appendChild(o);
    }
    sel.value = value && Array.from(sel.options).some(function (o) { return o.value === value; }) ? value : '';
  }

  function buildSplitRow(row, idx) {
    const wrap = document.createElement('div');
    wrap.className = 'split-row';
    const cat = document.createElement('select');
    cat.className = 'field split-cat';
    cat.id = 'splitCat' + idx;
    cat.name = 'splitCategory' + idx;
    cat.setAttribute('aria-label', 'Категория части ' + (idx + 1));
    splitCatOptions(cat, row.category);
    const sub = document.createElement('select');
    sub.className = 'field split-sub';
    sub.id = 'splitSub' + idx;
    sub.name = 'splitSubcategory' + idx;
    sub.setAttribute('aria-label', 'Подкатегория части ' + (idx + 1));
    splitSubOptions(sub, cat.value, row.subcategory || '');
    const amt = document.createElement('input');
    amt.type = 'text';
    amt.inputMode = 'decimal';
    amt.className = 'field split-amount';
    amt.id = 'splitAmount' + idx;
    amt.name = 'splitAmount' + idx;
    amt.placeholder = 'Сумма';
    amt.maxLength = 24;
    amt.autocomplete = 'off';
    amt.value = row.amount || '';
    amt.setAttribute('aria-label', 'Сумма части ' + (idx + 1));
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'icon-btn ghost split-del';
    del.title = 'Убрать часть';
    del.setAttribute('aria-label', 'Убрать часть ' + (idx + 1));
    del.appendChild(iconEl('x'));
    wrap.appendChild(cat);
    wrap.appendChild(sub);
    wrap.appendChild(amt);
    wrap.appendChild(del);
    return wrap;
  }

  function readSplitRows() {
    const rows = [];
    const box = $('splitRows');
    if (!box) return rows;
    const els = box.querySelectorAll('.split-row');
    for (let i = 0; i < els.length; i++) {
      rows.push({
        category: els[i].querySelector('.split-cat').value,
        subcategory: els[i].querySelector('.split-sub').value,
        amount: els[i].querySelector('.split-amount').value
      });
    }
    return rows;
  }

  function updateSplitTotal() {
    const el = $('splitTotal');
    if (!el) return;
    let total = 0;
    let bad = false;
    const inputs = document.querySelectorAll('#splitRows .split-amount');
    for (let i = 0; i < inputs.length; i++) {
      const v = inputs[i].value;
      if (!v.trim()) continue;
      const kop = M.parseAmountToKopecks(v);
      if (kop === null) bad = true;
      else total += kop;
    }
    el.textContent = 'Сумма частей: ' + fmt(total) + (bad ? ' — есть неверные суммы' : '');
  }

  function renderSplitRows(rows) {
    const box = $('splitRows');
    if (!box) return;
    clear(box);
    (rows || []).forEach(function (row, idx) {
      box.appendChild(buildSplitRow(row, idx));
    });
    updateSplitTotal();
  }

  function refreshSplitCategories() {
    if (!splitActive()) return;
    const rows = readSplitRows();
    const cats = M.listCategories(state.data, 'expense').map(function (c) { return c.key; });
    const fixed = rows.map(function (r) {
      return { category: cats.indexOf(r.category) !== -1 ? r.category : (cats[0] || ''), subcategory: r.subcategory, amount: r.amount };
    });
    renderSplitRows(fixed);
  }

  function resetFormSplit() {
    state.formSplit = false;
    const cb = $('splitToggle');
    if (cb) cb.checked = false;
    renderSplitRows([]);
  }

  function startFormSplit() {
    state.formSplit = true;
    state.formCurrency = 'RUB';
    $('rateInput').value = '';
    const cats = M.listCategories(state.data, 'expense');
    const first = cats.some(function (c) { return c.key === state.formCategory; })
      ? state.formCategory : (cats.length ? cats[0].key : '');
    const second = cats.find(function (c) { return c.key !== first; });
    const amt = $('amountInput').value.trim();
    renderSplitRows([
      { category: first, subcategory: '', amount: amt },
      { category: second ? second.key : first, subcategory: '', amount: '' }
    ]);
  }

  // ============================ Автополучение операций (0.7.3) ============================

  const IMPORT_FOLDER_KEY = 'fintech.importfolder.v1';
  const IMPORT_SEEN_KEY = 'fintech.importseen.v1';
  const BANK_AUTO_KEY = 'fintech.banknotes.auto.v1'; // 0.7.13: { enabled, accountId }
  const BANK_PKGS_KEY = 'fintech.banknotes.pkgs.v1'; // 0.7.54: свои банковские приложения (пакеты)

  let desktopCallSeq = 0;
  const desktopCalls = Object.create(null);
  let pendingSharePayload = null;
  let importFolder = '';
  let importSeen = Object.create(null);
  let bankProcessed = [];
  let bankCandidates = [];
  let bankAuto = { enabled: false, accountId: '' }; // 0.7.13: авто-добавление уведомлений банка
  let bankPackages = []; // 0.7.54: свои банковские приложения (пакеты)
  let displayCurrency = 'RUB'; // 0.7.14: валюта отображения (данные и ввод — в рублях)
  const PLAN_VIEW_KEY = 'fintech.planview.v1';
  let planView = 'list'; // 0.7.47: вид секции «План на месяц» — список или календарь
  let planCalSelected = ''; // 0.7.47: выбранный день в календаре плана
  let folderScanBusy = false;
  let folderScanAgain = false;
  let lastFolderFilesCount = null;
  let pendingFolderFiles = null; // файлы из папки, ждущие подтверждения в csvDialog

  function safeGetJson(key, fallback) {
    const st = getStorage();
    if (!st) return fallback;
    try {
      const raw = st.getItem(key);
      if (!raw) return fallback;
      return JSON.parse(raw);
    } catch (e) { return fallback; }
  }

  function safeSetJson(key, val) {
    const st = getStorage();
    if (!st) return false;
    try { st.setItem(key, JSON.stringify(val)); return true; } catch (e) { return false; }
  }

  function folderBase(path) {
    const parts = String(path || '').split(/[\\/]/).filter(Boolean);
    return parts.length ? parts[parts.length - 1] : String(path || '');
  }

  function loadAutomationSettings() {
    const st = getStorage();
    displayCurrency = M.loadDisplayCurrency(st);
    if (st) {
      try { importFolder = String(st.getItem(IMPORT_FOLDER_KEY) || ''); } catch (e) { importFolder = ''; }
      try { planView = st.getItem(PLAN_VIEW_KEY) === 'calendar' ? 'calendar' : 'list'; } catch (e2) { planView = 'list'; }
    }
    const seen = safeGetJson(IMPORT_SEEN_KEY, null);
    importSeen = (seen && typeof seen === 'object' && !Array.isArray(seen)) ? seen : Object.create(null);
    const bp = safeGetJson(M.BANK_PROCESSED_KEY, []);
    bankProcessed = M.mergeBankProcessed(Array.isArray(bp) ? bp : [], [], M.MAX_BANK_PROCESSED);
    const ba = safeGetJson(BANK_AUTO_KEY, null);
    bankAuto = {
      enabled: !!(ba && typeof ba === 'object' && ba.enabled === true),
      accountId: (ba && typeof ba === 'object' && typeof ba.accountId === 'string') ? ba.accountId : ''
    };
    if (bankAuto.enabled && bankAuto.accountId && !validAccountIdForAuto(bankAuto.accountId)) bankAuto.accountId = '';
    bankPackages = M.normalizeBankPackages(safeGetJson(BANK_PKGS_KEY, []));
    syncBankPackagesToNative();
  }

  /** 0.7.54: передать свои банковские приложения нативной службе (Android). */
  function syncBankPackagesToNative() {
    if (!ANDROID_BRIDGE || !window.FinTechAndroid || typeof window.FinTechAndroid.setBankPackages !== 'function') return;
    try { window.FinTechAndroid.setBankPackages(bankPackages.join(',')); } catch (e) { /* не критично */ }
  }

  function validAccountIdForAuto(id) {
    return typeof id === 'string' && /^[A-Za-z0-9_-]{1,48}$/.test(id);
  }

  function saveBankAuto() {
    safeSetJson(BANK_AUTO_KEY, { enabled: !!bankAuto.enabled, accountId: bankAuto.accountId || '' });
  }

  function saveImportSeen() {
    const keys = Object.keys(importSeen);
    if (keys.length > 400) {
      const keep = Object.create(null);
      keys.slice(-300).forEach(function (k) { keep[k] = importSeen[k]; });
      importSeen = keep;
    }
    safeSetJson(IMPORT_SEEN_KEY, importSeen);
  }

  function setImportFolder(path) {
    const next = path ? String(path) : '';
    if (next !== importFolder) lastFolderFilesCount = null;
    importFolder = next;
    const st = getStorage();
    if (st) {
      try {
        if (importFolder) st.setItem(IMPORT_FOLDER_KEY, importFolder);
        else st.removeItem(IMPORT_FOLDER_KEY);
      } catch (e) { /* не критично */ }
    }
    updateDataDialog();
  }

  function desktopCall(type, payload, timeoutMs) {
    return new Promise(function (resolve) {
      if (!DESKTOP_BRIDGE) { resolve({ ok: false, error: 'no_bridge' }); return; }
      const id = 'dc-' + (++desktopCallSeq);
      let done = false;
      const finish = function (d) {
        if (done) return;
        done = true;
        delete desktopCalls[id];
        resolve(d && typeof d === 'object' ? d : { ok: false, error: 'bad_reply' });
      };
      desktopCalls[id] = finish;
      try {
        window.chrome.webview.postMessage(Object.assign({ type: type, requestId: id }, payload || {}));
      } catch (e) { finish({ ok: false, error: 'post' }); return; }
      const ms = (typeof timeoutMs === 'number' && timeoutMs > 0) ? timeoutMs : 8000;
      setTimeout(function () { finish({ ok: false, error: 'timeout' }); }, ms);
    });
  }

  // --- Android: «Поделиться в FinTech» и уведомления банка ---

  function androidTakeSharedJson() {
    if (!ANDROID_BRIDGE || !window.FinTechAndroid || typeof window.FinTechAndroid.takeShared !== 'function') return null;
    try {
      const raw = window.FinTechAndroid.takeShared();
      if (!raw) return null;
      const d = JSON.parse(raw);
      return d && typeof d === 'object' ? d : null;
    } catch (e) { return null; }
  }

  function androidNotifyGranted() {
    if (!ANDROID_BRIDGE || !window.FinTechAndroid || typeof window.FinTechAndroid.notificationsGranted !== 'function') return false;
    try { return !!window.FinTechAndroid.notificationsGranted(); } catch (e) { return false; }
  }

  function androidBankNotes() {
    if (!ANDROID_BRIDGE || !window.FinTechAndroid || typeof window.FinTechAndroid.takeBankNotifications !== 'function') return [];
    try {
      const raw = window.FinTechAndroid.takeBankNotifications();
      const arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr : [];
    } catch (e) { return []; }
  }

  function androidBankInfo() {
    if (!ANDROID_BRIDGE || !window.FinTechAndroid || typeof window.FinTechAndroid.bankNotificationsInfo !== 'function') return null;
    try {
      const raw = window.FinTechAndroid.bankNotificationsInfo();
      const d = raw ? JSON.parse(raw) : null;
      return d && typeof d === 'object' ? d : null;
    } catch (e) { return null; }
  }

  function saveBankProcessed(ids) {
    bankProcessed = M.mergeBankProcessed(bankProcessed, ids || [], M.MAX_BANK_PROCESSED);
    safeSetJson(M.BANK_PROCESSED_KEY, bankProcessed);
  }

  function addBankCandidate(item) {
    if (!item || !item.id) return false;
    if (bankCandidates.some(function (c) { return c.id === item.id; })) return false;
    bankCandidates.push(item);
    return true;
  }

  function renderBankNotesBar() {
    const bar = $('bankNotesBar');
    if (!bar) return;
    const n = bankCandidates.length;
    const show = ANDROID_BRIDGE && !state.onStart && n > 0;
    bar.hidden = !show;
    if (show) {
      $('bankNotesBarText').textContent = 'Из уведомлений банка: ' + n + ' ' +
        plural(n, ['операция', 'операции', 'операций']) + ' — проверить';
    }
  }

  function pullBankNotifications(opts) {
    opts = opts || {};
    if (!ANDROID_BRIDGE || state.onStart) return 0;
    const notes = androidBankNotes();
    const found = M.collectBankCandidates(notes, bankProcessed, { now: Date.now(), extraPkgs: bankPackages });
    // 0.7.13: при включённом авто уже найденные (но ещё не подтверждённые) кандидаты тоже идут в авто-добавление.
    if (bankAuto.enabled && bankCandidates.length) {
      const ids = Object.create(null);
      found.forEach(function (f) { ids[f.id] = true; });
      bankCandidates.forEach(function (c) { if (c && c.id && !ids[c.id]) { ids[c.id] = true; found.push(c); } });
    }
    let added = 0;
    let autoAdded = 0;
    if (found.length && bankAuto.enabled) {
      // 0.7.13: авто-добавление без подтверждения — операции создаются сразу; что не удалось, идёт на ручную проверку.
      const res = M.autoAddBankCandidates(state.data, found, { now: Date.now(), accountId: bankAuto.accountId || undefined });
      if (res.added.length) {
        const done = Object.create(null);
        res.added.forEach(function (x) { done[x.item.id] = true; });
        state.data = res.data;
        persist();
        saveBankProcessed(res.added.map(function (x) { return x.item.id; }));
        bankCandidates = bankCandidates.filter(function (c) { return !done[c.id]; });
        autoAdded = res.added.length;
        resetView();
        renderAll();
      }
      res.failed.forEach(function (item) { if (addBankCandidate(item)) added += 1; });
    } else {
      found.forEach(function (item) { if (addBankCandidate(item)) added += 1; });
    }
    if (added > 0 || autoAdded > 0 || opts.refresh) {
      renderBankNotesBar();
      updateDataDialog();
      if ($('bankNotesDialog') && $('bankNotesDialog').open) renderBankNotesDialog();
    }
    if (autoAdded > 0 && opts.announce !== false) {
      toast('Из уведомлений банка добавлено автоматически: ' + autoAdded);
    }
    if (added > 0 && opts.announce !== false) {
      toast('Уведомления банка: найдено ' + added + ' ' + plural(added, ['операция', 'операции', 'операций']) +
        (autoAdded > 0 ? ' (не удалось добавить автоматически)' : ' — проверьте в «Данных»'));
    }
    return added + autoAdded;
  }

  /** 0.7.13: блок авто-добавления в диалоге «Уведомления банка». */
  function renderBankAutoSettings() {
    const block = $('bankAutoBlock');
    if (!block) return;
    block.hidden = !ANDROID_BRIDGE;
    const check = $('bankAutoCheck');
    if (check) check.checked = !!bankAuto.enabled;
    const wrap = $('bankAutoAccountWrap');
    if (wrap) wrap.hidden = !bankAuto.enabled;
    const sel = $('bankAutoAccountSelect');
    if (sel) {
      bankAuto.accountId = fillAccountSelect(sel, bankAuto.accountId || lastUsedAccountId(), { rubOnly: true });
    }
  }

  /** 0.7.54: свои банковские приложения (пакеты) — список, добавление, удаление. */
  function showBankPkgError(msg) {
    const el = $('bankPkgError');
    if (!el) return;
    el.textContent = msg || '';
    el.hidden = !msg;
  }

  function renderBankPackages() {
    const block = $('bankPkgsBlock');
    if (!block) return;
    block.hidden = !ANDROID_BRIDGE;
    if (!ANDROID_BRIDGE) return;
    const list = $('bankPkgList');
    if (!list) return;
    clear(list);
    bankPackages.forEach(function (pkg) {
      const chip = document.createElement('span');
      chip.className = 'bank-pkg-chip';
      const nm = document.createElement('span');
      nm.textContent = pkg;
      const rm = document.createElement('button');
      rm.type = 'button';
      rm.className = 'bank-pkg-remove';
      rm.dataset.pkg = pkg;
      rm.title = 'Убрать приложение';
      rm.setAttribute('aria-label', 'Убрать приложение ' + pkg);
      rm.textContent = '×';
      chip.appendChild(nm);
      chip.appendChild(rm);
      list.appendChild(chip);
    });
  }

  function saveBankPackages() {
    safeSetJson(BANK_PKGS_KEY, bankPackages);
    syncBankPackagesToNative();
  }

  function addBankPackage() {
    const inp = $('bankPkgInput');
    if (!inp) return;
    const raw = String(inp.value || '').trim().toLowerCase();
    if (!M.validBankPackage(raw)) {
      showBankPkgError('Имя пакета — как com.example.bank: латиница, цифры, «_» и точки, минимум два сегмента.');
      return;
    }
    if (bankPackages.indexOf(raw) !== -1) {
      showBankPkgError('Это приложение уже в списке.');
      return;
    }
    if (bankPackages.length >= 50) {
      showBankPkgError('Слишком много приложений (не больше 50).');
      return;
    }
    bankPackages.push(raw);
    bankPackages = M.normalizeBankPackages(bankPackages);
    saveBankPackages();
    inp.value = '';
    showBankPkgError('');
    renderBankPackages();
    pullBankNotifications({ announce: false, refresh: true });
    updateDataDialog();
  }

  function removeBankPackage(pkg) {
    const k = String(pkg || '').trim().toLowerCase();
    bankPackages = bankPackages.filter(function (x) { return x !== k; });
    // 0.7.55: кандидаты от убранного приложения больше не банковские — убираем из списка
    bankCandidates = bankCandidates.filter(function (c) {
      return c && M.isBankNotificationSource({ pkg: c.pkg || '' }, bankPackages);
    });
    saveBankPackages();
    showBankPkgError('');
    renderBankPackages();
    pullBankNotifications({ announce: false, refresh: true });
    updateDataDialog();
  }

  function showBankNotesError(msg) {
    const el = $('bankNotesError');
    if (!el) return;
    if (!msg) { el.hidden = true; el.textContent = ''; }
    else { el.textContent = msg; el.hidden = false; }
  }

  function renderBankNotesAccounts() {
    const sel = $('bankNotesAccountSelect');
    if (!sel) return;
    // Суммы из уведомлений банка — в рублях, поэтому счёт выбираем только рублёвый.
    fillAccountSelect(sel, lastUsedAccountId(), { rubOnly: true });
  }

  function updateBankNotesSubmit() {
    const checks = document.querySelectorAll('#bankNotesList .bank-note-check');
    let n = 0;
    for (let i = 0; i < checks.length; i++) if (checks[i].checked) n += 1;
    const btn = $('bankNotesAddBtn');
    if (btn) {
      btn.disabled = n === 0;
      btn.textContent = n ? 'Добавить выбранные (' + n + ')' : 'Добавить выбранные';
    }
    if (!$('bankNotesError').hidden) showBankNotesError('');
  }

  function renderBankNotesDialog() {
    const list = $('bankNotesList');
    if (!list) return;
    clear(list);
    const status = $('bankNotesStatus');
    const granted = ANDROID_BRIDGE && androidNotifyGranted();
    const appSettingsBtn = $('bankNotesAppSettingsBtn');
    if (!ANDROID_BRIDGE) {
      status.textContent = 'Уведомления банка доступны только в приложении FinTech для Android.';
      $('bankNotesSettingsBtn').hidden = true;
      if (appSettingsBtn) appSettingsBtn.hidden = true;
    } else {
      $('bankNotesSettingsBtn').hidden = false;
      if (appSettingsBtn) appSettingsBtn.hidden = false;
      status.textContent = granted
        ? 'Доступ к уведомлениям включён. FinTech сохраняет только уведомления с признаками операции и суммой в рублях (покупки, списания, зачисления, переводы).'
        : 'Доступ к уведомлениям не включён. Нажмите «Открыть настройки доступа» и включите FinTech в списке. Если переключатель серый и не включается (Android 13 и новее): откройте «Настройки приложения» → ⋮ → «Разрешить ограниченные настройки» (на Xiaomi — «Разрешить запрещённые настройки»), затем вернитесь и включите доступ.';
    }
    renderBankAutoSettings();
    renderBankPackages();
    // 0.7.48: кнопка очистки сохранённых уведомлений — когда есть что чистить
    const clearBtn = $('bankNotesClearBtn');
    if (clearBtn) {
      clearBtn.hidden = !bankClearState(ANDROID_BRIDGE ? bankNotesCounts() : { saved: 0 }).visible;
    }
    bankCandidates.forEach(function (c) {
      const row = document.createElement('label');
      row.className = 'bank-note-row';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = true;
      cb.className = 'bank-note-check';
      cb.dataset.id = c.id;
      cb.addEventListener('change', updateBankNotesSubmit);
      const ic = document.createElement('span');
      ic.className = 'tx-icon';
      ic.style.setProperty('--cat-color', categoryColor(c.type, c.category));
      ic.appendChild(iconEl(categoryIconName(c.type, c.category)));
      const main = document.createElement('span');
      main.className = 'bank-note-main';
      const title = document.createElement('span');
      title.className = 'bank-note-title';
      // 0.7.13: банк по шаблону (пакет/заголовок/текст) — первым в подписи.
      title.textContent = (c.bankName ? c.bankName + ' · ' : '') +
        (c.type === 'income' ? 'Доход' : 'Расход') + ' · ' + c.category + ' · ' + c.date;
      const sub = document.createElement('span');
      sub.className = 'bank-note-sub';
      sub.textContent = c.comment || '';
      main.appendChild(title);
      main.appendChild(sub);
      const amt = document.createElement('span');
      amt.className = 'bank-note-amount' + (c.type === 'income' ? ' is-income' : '');
      amt.textContent = (c.type === 'income' ? '+' : '-') + fmt(c.amountKopecks);
      row.appendChild(cb);
      row.appendChild(ic);
      row.appendChild(main);
      row.appendChild(amt);
      list.appendChild(row);
    });
    const has = bankCandidates.length > 0;
    const emptyEl = $('bankNotesEmpty');
    emptyEl.hidden = has;
    if (!has) emptyEl.textContent = bankNotesEmptyText();
    // 0.7.44–0.7.52: сохранённые, но не ставшие операцией уведомления — видно причину и сколько всего.
    const unparsedEl = $('bankNotesUnparsed');
    if (unparsedEl) {
      clear(unparsedEl);
      const bad = bankUnparsedNotes();
      unparsedEl.hidden = bad.total === 0;
      if (bad.total > 0) {
        const head = document.createElement('p');
        head.className = 'note note-sm';
        head.textContent = bad.total > bad.items.length
          ? 'Сохранено службой, но не стало операцией (всего ' + bad.total + ', показаны последние ' + bad.items.length + '):'
          : 'Сохранено службой, но не стало операцией (' + bad.total + '):';
        unparsedEl.appendChild(head);
        bad.items.forEach(function (b) {
          const row = document.createElement('div');
          row.className = 'bank-note-row';
          const main = document.createElement('span');
          main.className = 'bank-note-main';
          const sub = document.createElement('span');
          sub.className = 'bank-note-sub';
          sub.textContent = (b.label ? b.label + ' — ' : '') + b.reason;
          main.appendChild(sub);
          row.appendChild(main);
          unparsedEl.appendChild(row);
        });
      }
    }
    $('bankNotesFields').hidden = !has;
    $('bankNotesSkipBtn').hidden = !has;
    if (has) renderBankNotesAccounts();
    updateBankNotesSubmit();
  }

  /** 0.7.44–0.7.45: счётчики сохранённых службой уведомлений: обработано, ждут проверки, не распознано, отброшено. */
  function bankNotesCounts() {
    const notes = ANDROID_BRIDGE ? androidBankNotes() : [];
    let done = 0;
    let pending = 0;
    let unparsed = 0;
    let skipped = 0;
    notes.forEach(function (raw) {
      if (!raw || typeof raw !== 'object') return;
      if (raw.id && bankProcessed.indexOf(String(raw.id)) !== -1) { done += 1; return; }
      if (!M.isBankNotificationSource(raw, bankPackages)) { skipped += 1; return; }
      const parsed = M.parseBankNotification(raw, { now: Date.now() });
      if (parsed.ok) pending += 1;
      else unparsed += 1;
    });
    return { saved: notes.length, done: done, pending: pending, unparsed: unparsed, skipped: skipped };
  }

  /** 0.7.44–0.7.45: строка состояния службы уведомлений из bankNotificationsInfo (null, если моста нет). */
  function bankNotesDiagText(info) {
    if (!info || typeof info !== 'object') return '';
    const fmtTs = function (ms) {
      const n = Number(ms);
      if (!Number.isFinite(n) || n <= 0) return '—';
      try { return new Date(n).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }); } catch (e) { return '—'; }
    };
    const num = function (v) { const n = Number(v); return Number.isFinite(n) && n > 0 ? String(Math.floor(n)) : '0'; };
    const c = bankNotesCounts();
    const rest = Math.max(0, c.saved - c.done);
    return 'Служба уведомлений: подключена ' + fmtTs(info.connectedAt) + ', последнее уведомление ' + fmtTs(info.lastPostAt) + '. ' +
      'Принято уведомлений: ' + num(info.seen) + ' · банковских операций: ' + c.saved +
      ' · обработано: ' + c.done + ' · необработанных: ' + rest +
      ' (ждут проверки: ' + c.pending + ' · не распознано: ' + c.unparsed + ' · отброшено: ' + c.skipped + ').';
  }

  const BANK_NOTE_REASON_TEXT = {
    not_bank: 'источник не банковское приложение',
    no_amount: 'нет суммы с валютой',
    not_operation: 'нет признаков операции или не определено направление',
    amount: 'сумма слишком большая',
    empty: 'пустой текст'
  };

  /** 0.7.44–0.7.52: сохранённые службой уведомления, которые не стали операцией: { total, items }. */
  function bankUnparsedNotes() {
    if (!ANDROID_BRIDGE) return { total: 0, items: [] };
    const res = M.bankUnparsedList(androidBankNotes(), bankProcessed, { now: Date.now(), limit: 10, extraPkgs: bankPackages });
    return {
      total: res.total,
      items: res.items.map(function (x) {
        return { label: x.label, reason: BANK_NOTE_REASON_TEXT[x.reason] || x.reason || 'не распознано' };
      })
    };
  }

  /** Подсказка, почему список пуст: нет доступа, служба не подключилась или не было подходящих уведомлений. */
  function bankNotesEmptyText() {
    if (!ANDROID_BRIDGE) return 'Новых операций из уведомлений нет.';
    if (!androidNotifyGranted()) return 'Доступ к уведомлениям не включён. Если переключатель серый, сначала разрешите FinTech ограниченные настройки в «Настройках приложения» (⋮ → «Разрешить ограниченные настройки»), затем включите доступ к уведомлениям.';
    const info = androidBankInfo();
    if (info && !info.connectedAt) {
      return 'Служба уведомлений ещё не подключилась. Откройте настройки доступа и выключите, затем снова включите доступ для FinTech; на некоторых телефонах также нужно разрешить автозапуск и работу в фоне.';
    }
    if (info && !(info.saved > 0)) {
      return 'Служба подключена, но подходящих уведомлений банка пока не было. Сделайте новую покупку или перевод — уведомление появится здесь. На некоторых телефонах нужно разрешить FinTech автозапуск и работу в фоне. ' + bankNotesDiagText(info);
    }
    const c = bankNotesCounts();
    return (c.done > 0
      ? 'Новых операций из уведомлений нет — все распознанные уже обработаны (добавлены в «Операции» или пропущены). '
      : 'Новых операций из уведомлений нет. ') + bankNotesDiagText(info);
  }

  function openBankNotesDialog() {
    pullBankNotifications({ announce: false });
    showBankNotesError('');
    renderBankNotesDialog();
    openDialog($('bankNotesDialog'), bankCandidates.length ? $('bankNotesAddBtn') : $('bankNotesSettingsBtn'));
  }

  function submitBankNotes(e) {
    e.preventDefault();
    if (!bankCandidates.length) { closeDialog($('bankNotesDialog')); return; }
    const checks = document.querySelectorAll('#bankNotesList .bank-note-check');
    const ids = [];
    for (let i = 0; i < checks.length; i++) if (checks[i].checked) ids.push(checks[i].dataset.id);
    if (!ids.length) {
      showBankNotesError('Выберите хотя бы одну операцию или нажмите «Пропустить все».');
      return;
    }
    const accId = $('bankNotesAccountSelect').value || M.DEFAULT_ACCOUNT_ID;
    let data = state.data;
    let added = 0;
    const now = Date.now();
    ids.forEach(function (id, idx) {
      const c = bankCandidates.find(function (x) { return x.id === id; });
      if (!c) return;
      const res = M.addTransaction(data, {
        type: c.type,
        amountKopecks: c.amountKopecks,
        category: c.category,
        date: c.date,
        comment: c.comment,
        accountId: accId === M.DEFAULT_ACCOUNT_ID ? undefined : accId
      }, { now: now + idx });
      if (res.ok) { data = res.data; added += 1; }
    });
    if (!added) {
      showBankNotesError('Не удалось добавить операции. Проверьте счёт и попробуйте ещё раз.');
      return;
    }
    state.data = data;
    persist();
    saveBankProcessed(bankCandidates.map(function (c) { return c.id; }));
    bankCandidates = [];
    closeDialog($('bankNotesDialog'));
    resetView();
    renderAll();
    updateDataDialog();
    toast('Добавлено из уведомлений: ' + added);
  }

  function skipBankNotes() {
    if (bankCandidates.length) saveBankProcessed(bankCandidates.map(function (c) { return c.id; }));
    bankCandidates = [];
    closeDialog($('bankNotesDialog'));
    renderBankNotesBar();
    updateDataDialog();
    toast('Уведомления пропущены');
  }

  /** 0.7.49: доступность очистки уведомлений (Android + есть что чистить; able — есть нативный метод). */
  function bankClearState(counts) {
    return M.bankClearAvailability({
      android: !!ANDROID_BRIDGE,
      native: !!(ANDROID_BRIDGE && window.FinTechAndroid && typeof window.FinTechAndroid.clearBankNotifications === 'function'),
      saved: counts && counts.saved,
      candidates: bankCandidates.length,
      processed: bankProcessed.length
    });
  }

  /** 0.7.48–0.7.52: очистка сохранённых уведомлений; сброс только при успехе нативного метода. */
  function clearBankNotes() {
    if (!ANDROID_BRIDGE) return;
    const c = bankNotesCounts();
    const st = bankClearState(c);
    const first = M.bankClearDecision({ android: true, native: st.able });
    if (first === 'unavailable') { toast('Очистка недоступна: обновите приложение FinTech', 'error'); return; }
    if (!window.confirm(M.bankClearConfirmText(c.saved, bankCandidates.length))) return;
    let ok = false;
    let threw = false;
    try { ok = window.FinTechAndroid.clearBankNotifications() !== false; } catch (e) { threw = true; }
    const decision = M.bankClearDecision({ android: true, native: st.able, confirmed: true, result: ok, threw: threw });
    if (decision !== 'cleared') { toast('Не удалось очистить сохранённые уведомления', 'error'); return; }
    bankCandidates = [];
    bankProcessed = [];
    safeSetJson(M.BANK_PROCESSED_KEY, bankProcessed);
    renderBankNotesBar();
    updateDataDialog();
    renderBankNotesDialog();
    toast('Сохранённые уведомления очищены');
  }

  function processSharedPayload(p) {
    if (!p || typeof p !== 'object') return false;
    if (state.onStart) { pendingSharePayload = p; return false; }
    if (p.kind === 'error') {
      const code = p.error || p.text || '';
      toast(code === 'too_large'
        ? 'Файл слишком большой для импорта (до 2 МБ)'
        : 'Не удалось прочитать переданный файл', 'error');
      return true;
    }
    const text = typeof p.text === 'string' ? p.text : '';
    if (!text.trim()) return false;
    const parsed = M.parseCsvTransactions(text);
    if (parsed.ok && parsed.transactions.length) {
      const label = p.kind === 'file' && p.name ? 'Файл «' + p.name + '»' : '';
      const preview = openCsvFromParsed(parsed, label, null);
      if (preview && preview.added > 0) {
        if ($('dataDialog').open) closeDialog($('dataDialog'));
        openDialog($('csvDialog'), $('csvImportConfirmBtn'));
      } else {
        state.pendingCsv = null;
        pendingFolderFiles = null;
        toast('В переданной выписке нет новых операций', 'error');
      }
      return true;
    }
    const note = M.parseBankNotification({
      title: p.title || '',
      text: text,
      ts: Date.now(),
      id: 'share-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8)
    });
    if (note.ok) {
      addBankCandidate(note.item);
      renderBankNotesBar();
      updateDataDialog();
      closeDialog($('dataDialog'));
      openBankNotesDialog();
      return true;
    }
    toast('Не удалось распознать выписку или операцию в переданном тексте. Нужен CSV с колонками «Дата» и «Сумма» или текст операции с суммой.', 'error');
    return true;
  }

  function checkSharedPayload() {
    const p = androidTakeSharedJson();
    if (p) processSharedPayload(p);
  }

  function flushPendingShare() {
    if (pendingSharePayload) {
      const p = pendingSharePayload;
      pendingSharePayload = null;
      processSharedPayload(p);
    }
  }

  function onAutomationResume() {
    if (state.onStart) return;
    checkSharedPayload();
    if (ANDROID_BRIDGE) pullBankNotifications({ refresh: !!($('bankNotesDialog') && $('bankNotesDialog').open) });
    maybeAutoScanImportFolder(true);
    scheduleReminderSync();
  }

  // --- Windows exe: автоимпорт CSV из папки ---

  function showImportFolderError(msg) {
    const el = $('importFolderError');
    if (!el) return;
    if (!msg) { el.hidden = true; el.textContent = ''; }
    else { el.textContent = msg; el.hidden = false; }
  }

  function renderImportFolderDialog(filesCount) {
    const st = $('importFolderStatus');
    if (!st) return;
    if (!DESKTOP_BRIDGE) {
      st.textContent = 'Автоимпорт из папки доступен в приложении FinTech для Windows.';
      $('importFolderScanBtn').disabled = true;
      $('importFolderClearBtn').disabled = true;
      $('importFolderChooseBtn').disabled = true;
      return;
    }
    $('importFolderChooseBtn').disabled = false;
    if (!importFolder) {
      st.textContent = 'Папка не выбрана.';
      $('importFolderScanBtn').disabled = true;
      $('importFolderClearBtn').disabled = true;
    } else {
      const cnt = typeof filesCount === 'number' ? filesCount : lastFolderFilesCount;
      st.textContent = 'Папка: ' + importFolder +
        (typeof cnt === 'number' ? ' · CSV-файлов: ' + cnt : '') +
        '. Новые файлы проверяются при открытии и возврате в приложение.';
      $('importFolderScanBtn').disabled = false;
      $('importFolderClearBtn').disabled = false;
    }
  }

  function openImportFolderDialog() {
    showImportFolderError('');
    renderImportFolderDialog();
    closeDialog($('dataDialog'));
    openDialog($('importFolderDialog'), importFolder ? $('importFolderScanBtn') : $('importFolderChooseBtn'));
  }

  async function chooseImportFolder() {
    const d = await desktopCall('chooseImportFolder', {});
    if (!d || !d.ok) {
      if (d && d.error && d.error !== 'cancelled') showImportFolderError('Не удалось выбрать папку.');
      return;
    }
    showImportFolderError('');
    setImportFolder(d.path || '');
    if ($('importFolderDialog').open) closeDialog($('importFolderDialog'));
    if (importFolder) await scanImportFolder(false);
  }

  function maybeAutoScanImportFolder(silent) {
    if (!DESKTOP_BRIDGE || !importFolder || state.onStart) return;
    if (state.pendingCsv || $('csvDialog').open) return;
    scanImportFolder(silent !== false);
  }

  async function scanImportFolder(silent) {
    if (!DESKTOP_BRIDGE || !importFolder) return false;
    if (folderScanBusy) { folderScanAgain = true; return false; }
    folderScanBusy = true;
    try {
      const d = await desktopCall('scanImportFolder', { path: importFolder });
      if (!d || !d.ok) {
        if (!silent) {
          const msg = d && d.error === 'not_found'
            ? 'Папка не найдена — выберите другую.'
            : 'Не удалось прочитать папку.';
          showImportFolderError(msg);
          if (!$('importFolderDialog').open) toast(msg, 'error');
        }
        return false;
      }
      showImportFolderError('');
      const folder = importFolder;
      const files = Array.isArray(d.files) ? d.files : [];
      lastFolderFilesCount = files.length;
      if ($('importFolderDialog').open) renderImportFolderDialog(files.length);
      const fresh = [];
      files.forEach(function (f) {
        if (!f || typeof f.name !== 'string' || typeof f.text !== 'string') return;
        const sig = String(f.size) + ':' + String(f.mtime);
        if (importSeen[folder + '|' + f.name] !== sig) fresh.push({ f: f, sig: sig });
      });
      if (!fresh.length) {
        if (!silent) toast('Новых CSV-файлов в папке нет');
        return false;
      }
      let all = [];
      let skippedRows = 0;
      const goodFiles = [];
      const badFiles = [];
      fresh.forEach(function (x) {
        const parsed = M.parseCsvTransactions(x.f.text || '');
        if (parsed.ok && parsed.transactions.length) {
          all = all.concat(parsed.transactions);
          skippedRows += parsed.skipped || 0;
          goodFiles.push({ name: x.f.name, sig: x.sig });
        } else {
          badFiles.push(x);
        }
      });
      // файлы без распознанных операций помечаем, чтобы не проверять их каждый раз
      if (badFiles.length) {
        badFiles.forEach(function (x) { importSeen[folder + '|' + x.f.name] = x.sig; });
        saveImportSeen();
      }
      if (!all.length) {
        if (!silent) {
          toast(badFiles.length
            ? 'В новых CSV-файлах не найдено операций: ' + badFiles.map(function (x) { return x.f.name; }).join(', ')
            : 'В новых CSV-файлах нет операций');
        }
        return false;
      }
      const probeAcc = lastUsedAccountId();
      const probe = M.importCsvTransactions(state.data, all, {
        now: Date.now(),
        accountId: probeAcc === M.DEFAULT_ACCOUNT_ID ? undefined : probeAcc
      });
      if (probe.added === 0) {
        goodFiles.forEach(function (g) { importSeen[folder + '|' + g.name] = g.sig; });
        saveImportSeen();
        if (!silent) toast('Новые выписки из папки уже есть в операциях (дублей: ' + probe.duplicates + ')');
        return false;
      }
      if (silent && document.querySelector('dialog[open]') && !$('csvDialog').open) {
        toast('Новые выписки в папке — закройте окно и откройте «Данные» → «Импорт CSV-выписки»');
        return false;
      }
      const label = 'Папка «' + folderBase(folder) + '»: ' + goodFiles.map(function (g) { return g.name; }).join(', ');
      openCsvFromParsed({ ok: true, transactions: all, skipped: skippedRows }, label, goodFiles);
      openDialog($('csvDialog'), $('csvImportConfirmBtn'));
      return true;
    } finally {
      folderScanBusy = false;
      if (folderScanAgain) {
        folderScanAgain = false;
        setTimeout(function () { maybeAutoScanImportFolder(true); }, 150);
      }
    }
  }

  function openCsvHelpDialog() {
    if ($('dataDialog').open) closeDialog($('dataDialog'));
    openDialog($('csvHelpDialog'), $('csvHelpDoneBtn'));
  }

  /** Открывает диалог подтверждения CSV из уже разобранных операций (шаринг, папка). */
  function openCsvFromParsed(parsed, sourceLabel, folderFiles) {
    parsed.sourceLabel = sourceLabel || '';
    state.pendingCsv = parsed;
    pendingFolderFiles = folderFiles || null;
    renderCsvAccountSelect();
    return updateCsvSummary();
  }

  // ============================ Валюты и курсы (0.7.1) ============================

  const RATES_AUTO_KEY = 'fintech.rates.auto';
  // 0.7.61: метка последней авто-попытки крипты — в хранилище, чтобы часовой троттлинг пережил перезапуск.
  const CRYPTO_AUTO_ATTEMPT_KEY = 'fintech.rates.cryptoAttemptAt';

  let ratesCache = null;
  let ratesReqSeq = 0;
  let ratesPending = null;
  let cryptoPending = false;
  let ratesProgressCbr = '';
  let ratesProgressCrypto = '';
  let ratesErrorCbr = '';
  let ratesErrorCrypto = '';
  let ratesErrorForm = '';
  let cryptoAutoAttemptAt = loadCryptoAutoAttemptAt();

  function loadCryptoAutoAttemptAt() {
    try {
      const st = getStorage();
      const raw = st ? st.getItem(CRYPTO_AUTO_ATTEMPT_KEY) : '';
      return M.parseCryptoAutoAttempt(raw, Date.now());
    } catch (e) { return 0; }
  }

  function markCryptoAutoAttempt(ts) {
    cryptoAutoAttemptAt = ts;
    try {
      const st = getStorage();
      if (st) st.setItem(CRYPTO_AUTO_ATTEMPT_KEY, String(ts));
    } catch (e) { /* не критично: троттлинг останется в памяти */ }
  }

  function getRates() {
    if (ratesCache === null) ratesCache = M.loadRates(getStorage());
    return ratesCache;
  }

  function setRatesCache(r) { ratesCache = r || null; }

  // 0.7.14: валюта отображения — суммы в рублях пересчитываются для показа по курсу.

  /** Сумма (в рублях, копейки) для отображения в выбранной валюте (фолбэк — рубли, если курса нет). */
  function fmt(kopecks) {
    return M.formatDisplayMoney(kopecks, displayCurrency, getRates()).text;
  }

  /** Сумма счёта: рублёвый счёт — в валюте отображения (fmt), валютный — в своей валюте. */
  function fmtAcc(kopecks, currency) {
    const c = currency || M.BASE_CURRENCY;
    return c !== M.BASE_CURRENCY ? M.formatForeign(kopecks, c) : fmt(kopecks);
  }

  /** Кредитная карта: «доступно X из Y» и предупреждение при превышении лимита (0.7.15). */
  function creditAvailText(a) {
    const c = a.currency;
    const tail = a.available < 0 ? ' · превышение лимита на ' + fmtAcc(-a.available, c) : '';
    return 'доступно ' + fmtAcc(Math.max(0, a.available), c) + ' из ' + fmtAcc(a.creditLimit, c) + tail;
  }

  function displayCurrencyLabel(code) {
    const c = M.normalizeDisplayCurrency(code);
    if (c === M.BASE_CURRENCY) return 'Рубли (₽)';
    return M.currencyName(c) + ' (' + c + ')';
  }

  function renderDisplayCurrencyUi() {
    const sub = $('dataDisplayCurrencySub');
    if (!sub) return;
    const c = M.normalizeDisplayCurrency(displayCurrency);
    if (c === M.BASE_CURRENCY) {
      sub.textContent = 'Рубли (₽) — суммы на экране в рублях';
      return;
    }
    const probe = M.formatDisplayMoney(0, c, getRates());
    sub.textContent = displayCurrencyLabel(c) + ' — пересчёт по курсу' +
      (probe.missingRate ? ' · курса нет — показываются рубли (задайте в «Курсы валют»)' : '');
  }

  function renderDisplayCurrencyHint() {
    const sel = $('displayCurrencySelect');
    const hint = $('displayCurrencyHint');
    if (!sel || !hint) return;
    const c = M.normalizeDisplayCurrency(sel.value);
    if (c === M.BASE_CURRENCY) {
      hint.textContent = 'Суммы показываются в рублях как есть — данные и ввод в рублях.';
      return;
    }
    const probe = M.formatDisplayMoney(0, c, getRates());
    if (probe.missingRate) {
      hint.textContent = 'Курс для ' + c + ' не задан — пока суммы будут показаны в рублях. Задайте курс в «Курсы валют» (в приложении можно обновить из ЦБ РФ).';
      return;
    }
    const rates = getRates();
    const norm = rates && rates.rates ? rates.rates : rates;
    const rate = norm && norm[c];
    hint.textContent = 'Курс: 1 ' + c + ' = ' + (rate ? M.formatRate(rate) : '') + ' ₽ — суммы пересчитываются для показа, данные и ввод остаются в рублях.';
  }

  function openDisplayCurrencyDialog() {
    const sel = $('displayCurrencySelect');
    if (!sel) return;
    clear(sel);
    const rub = document.createElement('option');
    rub.value = M.BASE_CURRENCY;
    rub.textContent = 'Рубли (₽)';
    sel.appendChild(rub);
    allCurrencies().forEach(function (c) {
      if (c.code === M.BASE_CURRENCY) return;
      const o = document.createElement('option');
      o.value = c.code;
      o.textContent = c.name + ' (' + c.code + ')';
      sel.appendChild(o);
    });
    sel.value = M.normalizeDisplayCurrency(displayCurrency);
    renderDisplayCurrencyHint();
    openDialog($('displayCurrencyDialog'), sel);
  }

  function submitDisplayCurrency(e) {
    e.preventDefault();
    const next = M.normalizeDisplayCurrency($('displayCurrencySelect').value);
    displayCurrency = next;
    M.saveDisplayCurrency(getStorage(), next);
    closeDialog($('displayCurrencyDialog'));
    renderAll();
    updateDataDialog();
    toast(next === M.BASE_CURRENCY ? 'Суммы показываются в рублях' : 'Суммы показываются в ' + displayCurrencyLabel(next));
  }

  // ============================ Обновление приложения (0.7.16) ============================

  let updateUi = { checking: false, busy: false, info: null, error: '', status: '', progress: '', needInstall: false, installing: false };

  function formatBytes(n) {
    if (!Number.isFinite(n) || n <= 0) return '';
    if (n < 1024) return n + ' Б';
    if (n < 1024 * 1024) return Math.round(n / 1024) + ' КБ';
    return (Math.round(n / 1024 / 1024 * 10) / 10).toString().replace('.', ',') + ' МБ';
  }

  function updatePlatform() {
    if (DESKTOP_BRIDGE) return 'win';
    if (ANDROID_BRIDGE) return 'apk';
    return '';
  }

  function showUpdateError(msg) {
    const el = $('updateError');
    if (!el) return;
    el.textContent = msg || '';
    el.hidden = !msg;
  }

  function updateErrorText(code) {
    if (code === 'network') return 'Нет связи с GitHub — проверьте интернет и попробуйте ещё раз.';
    if (code === 'http-404') return 'Релизы не найдены на GitHub.';
    if (code === 'http-403' || code === 'http-429') return 'GitHub временно ограничил запросы — попробуйте позже.';
    if (code === 'format' || code === 'json') return 'Не удалось разобрать ответ GitHub.';
    if (code === 'sha256') return 'Контрольная сумма скачанного файла не совпала — обновление отменено.';
    if (code === 'no-write') return 'Нет прав на запись в папку программы — скачайте новую версию на странице релиза.';
    if (code === 'busy') return 'Обновление уже скачивается — дождитесь окончания.';
    if (code === 'timeout') return 'Превышено время ожидания загрузки — проверьте интернет и попробуйте ещё раз.';
    if (code === 'download') return 'Не удалось скачать или сохранить обновление — проверьте интернет и попробуйте ещё раз.';
    if (code === 'no-sha') return 'В релизе не указана контрольная сумма — скачайте новую версию вручную со страницы релиза.';
    if (code === 'no-asset') return 'В релизе нет файла для вашей платформы — скачайте вручную со страницы релиза.';
    return 'Не удалось выполнить действие — попробуйте ещё раз.';
  }

  function renderUpdateSub() {
    const sub = $('dataUpdateSub');
    if (sub) sub.textContent = 'Версия ' + M.APP_VERSION + ' · проверить обновления';
  }

  function renderUpdateDialog() {
    const u = updateUi;
    const cur = $('updateCurrent');
    if (cur) cur.textContent = 'Установлена версия ' + M.APP_VERSION + '.';
    const status = $('updateStatus');
    if (status) {
      status.textContent = u.checking ? 'Проверяем обновления…' : (u.status || '');
      status.hidden = !status.textContent;
    }
    const info = u.info;
    const showAv = !!(info && info.available && !u.checking);
    const av = $('updateAvailable');
    if (av) av.hidden = !showAv;
    const plat = updatePlatform();
    if (showAv) {
      const title = $('updateAvailableTitle');
      if (title) title.textContent = 'Доступна версия ' + info.latest;
      const notes = $('updateNotes');
      if (notes) { notes.textContent = info.notes || ''; notes.hidden = !info.notes; }
      const hint = $('updateAssetsHint');
      const asset = plat ? info.assets[plat] : null;
      if (hint) {
        let t = '';
        if (plat && asset) {
          t = 'Файл: ' + asset.name + (asset.size ? ' · ' + formatBytes(asset.size) : '') +
            (asset.sha256 ? ' · SHA-256 проверяется после скачивания' : ' · контрольная сумма не указана');
        } else if (!plat) {
          t = 'Автоматическое обновление — в приложении для Windows и Android; в браузере скачайте новую версию на странице релиза.';
        } else {
          t = 'В релизе нет файла для вашей платформы — скачайте новую версию на странице релиза.';
        }
        hint.textContent = t;
      }
      const link = $('updateReleaseLink');
      if (link) { link.href = info.url || M.UPDATE_RELEASES_URL; link.hidden = false; }
    } else {
      const link = $('updateReleaseLink');
      if (link) link.hidden = true;
    }
    const progress = $('updateProgress');
    if (progress) { progress.textContent = u.progress || ''; progress.hidden = !u.progress; }
    const asset = (plat && info && info.available) ? info.assets[plat] : null;
    const canAuto = !!(asset && asset.url && asset.sha256 && !u.busy && !u.checking);
    const dlBtn = $('updateDownloadBtn');
    if (dlBtn) {
      // 0.7.22: после открытия установщика Android повторное скачивание не предлагается.
      dlBtn.hidden = !(canAuto && !u.needInstall && !u.installing);
      dlBtn.disabled = u.busy;
    }
    const instBtn = $('updateInstallBtn');
    if (instBtn) {
      instBtn.hidden = !(u.needInstall && plat === 'apk' && !u.busy);
      instBtn.disabled = u.busy;
    }
    const retry = $('updateRetryBtn');
    if (retry) retry.hidden = u.checking || u.busy;
    showUpdateError(u.error || '');
  }

  function openUpdateDialog() {
    // 0.7.19: если загрузка уже идёт, повторное открытие не сбрасывает её состояние.
    const prev = updateUi;
    const keep = !!prev.busy;
    updateUi = {
      checking: !keep, busy: keep, info: keep ? prev.info : null, error: '',
      status: keep ? prev.status : '', progress: keep ? prev.progress : '',
      needInstall: keep ? prev.needInstall : false, installing: keep ? prev.installing : false
    };
    renderUpdateDialog();
    openDialog($('updateDialog'), $('updateCloseBtn'));
    if (!keep) checkForUpdates();
  }

  async function checkForUpdates() {
    updateUi.checking = true;
    updateUi.error = '';
    updateUi.status = '';
    updateUi.info = null;
    updateUi.busy = false;
    updateUi.progress = '';
    updateUi.needInstall = false;
    updateUi.installing = false;
    renderUpdateDialog();
    let raw = null;
    let err = '';
    let res = null;
    try {
      const opts = { headers: { Accept: 'application/vnd.github+json' }, cache: 'no-store' };
      if (typeof AbortController !== 'undefined') {
        const ctrl = new AbortController();
        opts.signal = ctrl.signal;
        setTimeout(function () { try { ctrl.abort(); } catch (e) { /* уже завершён */ } }, 15000);
      }
      res = await fetch(M.UPDATE_API_URL, opts);
    } catch (e) { err = 'network'; }
    if (!err && res) {
      if (!res.ok) err = 'http-' + res.status;
      else { try { raw = await res.json(); } catch (e) { err = 'json'; } }
    }
    updateUi.checking = false;
    if (err) { updateUi.error = updateErrorText(err); renderUpdateDialog(); return; }
    const info = M.parseReleaseInfo(raw, M.APP_VERSION);
    if (!info.ok) { updateUi.error = updateErrorText('format'); renderUpdateDialog(); return; }
    updateUi.info = info;
    updateUi.status = info.available
      ? 'Доступна версия ' + info.latest + ' (установлена ' + M.APP_VERSION + ').'
      : 'У вас последняя версия (' + M.APP_VERSION + ').';
    renderUpdateDialog();
  }

  async function startUpdateDownload() {
    const info = updateUi.info;
    if (!info || !info.available || updateUi.busy) return;
    const plat = updatePlatform();
    const asset = plat ? info.assets[plat] : null;
    if (!asset || !asset.url) { updateUi.error = updateErrorText('no-asset'); renderUpdateDialog(); return; }
    if (!asset.sha256) { updateUi.error = updateErrorText('no-sha'); renderUpdateDialog(); return; }
    updateUi.busy = true;
    updateUi.error = '';
    updateUi.needInstall = false;
    updateUi.installing = false;
    updateUi.progress = 'Скачиваем ' + asset.name + '…';
    renderUpdateDialog();
    if (plat === 'win') {
      // Windows: нативная часть скачивает архив, сверяет SHA-256, готовит замену и перезапуск.
      const res = await desktopCall('updateDownload', { url: asset.url, sha256: asset.sha256, name: asset.name, size: asset.size || 0 }, 180000);
      updateUi.busy = false;
      if (res && res.ok) {
        updateUi.needInstall = true;
        updateUi.progress = 'Обновление скачано и проверено. Приложение закроется и перезапустится с новой версией…';
      } else {
        updateUi.progress = '';
        updateUi.error = updateErrorText(res && res.error ? res.error : 'download');
      }
      renderUpdateDialog();
      return;
    }
    if (plat === 'apk' && window.FinTechAndroid && typeof window.FinTechAndroid.downloadUpdate === 'function') {
      // Android: Java-часть скачивает APK, сверяет SHA-256 и открывает установщик.
      try { window.FinTechAndroid.downloadUpdate(asset.url, asset.sha256, asset.size || 0); }
      catch (e) { updateUi.busy = false; updateUi.progress = ''; updateUi.error = updateErrorText('download'); renderUpdateDialog(); }
      return;
    }
    updateUi.busy = false;
    updateUi.progress = '';
    updateUi.error = updateErrorText('download');
    renderUpdateDialog();
  }

  function installAndroidUpdate() {
    if (!(ANDROID_BRIDGE && window.FinTechAndroid && typeof window.FinTechAndroid.installUpdate === 'function')) return;
    updateUi.needInstall = false;
    updateUi.busy = true;
    updateUi.progress = 'Открываем установщик…';
    updateUi.error = '';
    renderUpdateDialog();
    try { window.FinTechAndroid.installUpdate(); }
    catch (e) { updateUi.busy = false; updateUi.progress = ''; updateUi.error = updateErrorText('download'); renderUpdateDialog(); }
  }

  function onAndroidUpdateResult(ok, kind, message) {
    // 0.7.19: «занято» от Android-моста не сбрасывает состояние идущей загрузки.
    if (!ok && kind === 'error' && message === 'busy') return;
    updateUi.busy = false;
    if (ok && kind === 'installing') {
      // 0.7.22: установщик открыт — «Скачать и обновить» больше не показываем до новой проверки/ошибки.
      updateUi.needInstall = false;
      updateUi.installing = true;
      updateUi.error = '';
      updateUi.progress = 'Файл скачан и проверен, открыт установщик — подтвердите установку.';
      renderUpdateDialog();
      return;
    }
    if (ok && kind === 'permission') {
      updateUi.needInstall = true;
      updateUi.installing = false;
      updateUi.error = '';
      updateUi.progress = 'Разрешите FinTech установку приложений в открывшихся настройках, вернитесь и нажмите «Установить».';
      renderUpdateDialog();
      return;
    }
    updateUi.installing = false;
    updateUi.progress = '';
    updateUi.error = ok ? (message || '') : updateErrorText(message || kind || 'download');
    renderUpdateDialog();
  }

  /** Плитка «Курсы валют» на главной (0.7.10): популярные курсы и переход в диалог. */
  function renderRatesBar() {
    const btn = $('ratesBarBtn');
    const sub = $('ratesBarSub');
    const chips = $('ratesBarChips');
    if (!btn || !sub || !chips) return;
    const r = getRates();
    clear(chips);
    if (!r) {
      sub.textContent = ratesSourceKind()
        ? 'Не заданы — нажмите, чтобы обновить из ЦБ РФ или ввести вручную'
        : 'Не заданы — нажмите, чтобы ввести курс вручную';
      btn.setAttribute('aria-label', 'Курсы валют не заданы — открыть');
      return;
    }
    const src = r.source === 'cbr' ? 'ЦБ РФ' : 'Вручную';
    let line = src + (r.date ? ' на ' + dateLabelRu(r.date) : '');
    const freshAt = cbrRatesAt(r);
    if (freshAt) line += ' · обновлено ' + formatUpdatedAt(freshAt);
    sub.textContent = line;
    const items = M.ratesHighlights(r, 3);
    items.forEach(function (it) {
      const chip = document.createElement('span');
      chip.className = 'rate-chip';
      chip.textContent = it.code + ' ' + M.formatRate(it.rate) + ' ₽';
      chips.appendChild(chip);
    });
    const parts = items.map(function (it) { return it.code + ' ' + M.formatRate(it.rate) + ' ₽'; });
    btn.setAttribute('aria-label', 'Курсы валют: ' + parts.join(', ') + ' — открыть');
  }

  /** После изменения курсов пересчитывает валютные итоги и подсказки (0.7.4). */
  function refreshAfterRatesChange() {
    renderRatesBar();
    if ($('txDialog').open) renderFxBlock();
    if (state.onStart) return;
    renderAccounts();
    renderFreeLine();
    if ($('accountsDialog').open) renderAccountsList();
    // 0.7.14: при валюте отображения ≠ рубли смена курсов меняет все показанные суммы.
    if (displayCurrency !== M.BASE_CURRENCY) renderAll();
    renderDisplayCurrencyUi();
  }

  function rateOf(code) {
    const r = getRates();
    if (!r || !code) return null;
    return Object.prototype.hasOwnProperty.call(r.rates, code) ? r.rates[code] : null;
  }

  function ratesAutoEnabled() {
    const st = getStorage();
    let raw = null;
    try { raw = st ? st.getItem(RATES_AUTO_KEY) : null; } catch (e) { raw = null; }
    // 0.7.68: '1' — включено, '0' — выключено, иначе (нет/мусор) — по платформе (разбор — в модели).
    return M.ratesAutoSetting(raw, !!nativeRatesKind());
  }

  function setRatesAuto(v) {
    const st = getStorage();
    if (!st) return false;
    const val = v ? '1' : '0';
    try {
      st.setItem(RATES_AUTO_KEY, val);
      // 0.7.74: успех — только если значение действительно записалось (при сбое хранилища — false).
      return st.getItem(RATES_AUTO_KEY) === val;
    } catch (e) { return false; }
  }

  function dateLabelRu(iso) {
    const d = M.parseDateStr(iso);
    return d ? pad2(d.getDate()) + '.' + pad2(d.getMonth() + 1) + '.' + d.getFullYear() : '';
  }

  function formatUpdatedAt(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    return pad2(d.getDate()) + '.' + pad2(d.getMonth() + 1) + '.' + d.getFullYear() + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }

  /** 0.7.61: свежесть курсов ЦБ РФ и криптовалют — раздельно; у старых данных общий fetchedAt. */
  function cbrRatesAt(r) {
    return r.cbrFetchedAt !== undefined ? r.cbrFetchedAt : r.fetchedAt;
  }
  function cryptoRatesAt(r) {
    return r.cryptoFetchedAt !== undefined ? r.cryptoFetchedAt : r.fetchedAt;
  }
  function hasCbrRates(r) {
    return Object.keys(r.rates).some(function (k) { return !M.isCryptoCurrency(k); });
  }
  function hasCryptoRates(r) {
    return Object.keys(r.rates).some(function (k) { return M.isCryptoCurrency(k); });
  }

  function nativeRatesKind() {
    if (window.FinTechAndroid && typeof window.FinTechAndroid.fetchRates === 'function') return 'android';
    if (window.chrome && window.chrome.webview && typeof window.chrome.webview.postMessage === 'function') return 'windows';
    return '';
  }

  /** 0.7.25: откуда берём курсы ЦБ РФ — нативный мост (cbr.ru) или браузер (CORS-JSON cbr-xml-daily.ru). */
  function ratesSourceKind() {
    const native = nativeRatesKind();
    if (native) return native;
    return typeof window.fetch === 'function' ? 'browser' : '';
  }

  function syncRatesUpdateButton() {
    const btn = $('ratesUpdateBtn');
    if (btn) btn.disabled = !!ratesPending;
    const cbtn = $('ratesCryptoBtn');
    if (cbtn) cbtn.disabled = !!cryptoPending;
    renderRatesProgress();
  }

  /** 0.7.61: явная строка хода/результата обновления курсов под кнопками. */
  function renderRatesProgress() {
    const el = $('ratesProgress');
    if (!el) return;
    // Результаты ЦБ РФ и криптовалют показываем раздельно: ошибка одного источника
    // не стирает сообщение об успехе другого (сборка строки — в модели, 0.7.65).
    const msg = M.ratesProgressText({
      cbrPending: !!ratesPending, cryptoPending: cryptoPending,
      cbrMsg: ratesProgressCbr, cryptoMsg: ratesProgressCrypto
    });
    el.textContent = msg;
    el.hidden = !msg;
  }

  /** source: 'cbr' | 'crypto' | '' (очистить оба сообщения). */
  function setRatesProgress(source, msg) {
    if (source === 'cbr') ratesProgressCbr = msg || '';
    else if (source === 'crypto') ratesProgressCrypto = msg || '';
    else { ratesProgressCbr = ''; ratesProgressCrypto = ''; }
    renderRatesProgress();
  }

  function onRatesResult(id, ok, data) {
    if (!ratesPending || ratesPending.id !== id) return;
    const p = ratesPending;
    ratesPending = null;
    try { clearTimeout(p.timer); } catch (e) { /* не критично */ }
    syncRatesUpdateButton();
    p.cb(!!ok, data);
  }

  function requestCbrRates(cb) {
    const kind = ratesSourceKind();
    if (!kind) { cb(false, 'unavailable'); return; }
    // Один активный запрос: новый отменяет прежний, прежний callback получает
    // 'superseded' (кнопка «Обновить» разблокируется по завершении любого запроса).
    if (ratesPending) {
      const prev = ratesPending;
      ratesPending = null;
      try { clearTimeout(prev.timer); } catch (e) { /* не критично */ }
      if (prev.abort) { try { prev.abort(); } catch (e) { /* не критично */ } }
      try { prev.cb(false, 'superseded'); } catch (e) { /* не критично */ }
    }
    ratesReqSeq += 1;
    const id = 'r' + ratesReqSeq;
    const timer = setTimeout(function () {
      if (ratesPending && ratesPending.id === id) {
        const p = ratesPending;
        ratesPending = null;
        syncRatesUpdateButton();
        if (p.abort) { try { p.abort(); } catch (e) { /* не критично */ } }
        cb(false, 'timeout');
      }
    }, 20000);
    let ctrl = null;
    if (kind === 'browser' && typeof AbortController === 'function') {
      try { ctrl = new AbortController(); } catch (e) { ctrl = null; }
    }
    const abort = ctrl ? function () { ctrl.abort(); } : null;
    ratesPending = { id: id, timer: timer, cb: cb, abort: abort, ctrl: ctrl };
    syncRatesUpdateButton();
    if (kind === 'browser') {
      // 0.7.25: в браузере — CORS-JSON ЦБ РФ (cbr-xml-daily.ru); только по кнопке.
      const opts = { cache: 'no-store' };
      if (ctrl) opts.signal = ctrl.signal;
      fetch(M.CBR_DAILY_JSON_URL, opts).then(function (resp) {
        if (!resp || !resp.ok) throw new Error('http');
        return resp.text();
      }).then(function (text) {
        onRatesResult(id, true, text);
      }).catch(function () {
        onRatesResult(id, false, 'network');
      });
      return;
    }
    try {
      if (kind === 'android') window.FinTechAndroid.fetchRates(id);
      else window.chrome.webview.postMessage({ type: 'fetchRates', requestId: id });
    } catch (e) {
      if (ratesPending && ratesPending.id === id) ratesPending = null;
      syncRatesUpdateButton();
      cb(false, 'bridge');
    }
  }

  function applyCbrXml(xmlText, opts) {
    const parsed = M.parseCbrRates(xmlText);
    if (!parsed.ok) return { ok: false, error: 'format' };
    opts = opts || {};
    if (opts.current === undefined) opts.current = getRates();
    const res = M.applyCbrRates(parsed, opts);
    if (!res.ok) return res;
    if (!M.saveRates(getStorage(), res.rates)) return { ok: false, error: 'storage' };
    setRatesCache(res.rates);
    return { ok: true, rates: res.rates };
  }

  /** 0.7.25: применить JSON-курсы ЦБ РФ (cbr-xml-daily.ru) — тот же результат, что applyCbrXml. */
  function applyCbrJson(text, opts) {
    const parsed = M.parseCbrDailyJson(text);
    if (!parsed.ok) return { ok: false, error: 'format' };
    opts = opts || {};
    if (opts.current === undefined) opts.current = getRates();
    const res = M.applyCbrRates(parsed, opts);
    if (!res.ok) return res;
    if (!M.saveRates(getStorage(), res.rates)) return { ok: false, error: 'storage' };
    setRatesCache(res.rates);
    return { ok: true, rates: res.rates };
  }

  /** 0.7.61: ошибки ЦБ, крипты и ручного ввода показываются раздельно — успех одного источника не стирает ошибку другого. */
  function renderRatesError() {
    const el = $('ratesError');
    if (!el) return;
    const msg = M.ratesErrorText(ratesErrorCbr, ratesErrorCrypto, ratesErrorForm);
    el.textContent = msg;
    el.hidden = !msg;
  }

  /** source: 'cbr' | 'crypto' | 'form' | '' (очистить все). */
  function setRatesError(source, msg) {
    if (source === 'cbr') ratesErrorCbr = msg || '';
    else if (source === 'crypto') ratesErrorCrypto = msg || '';
    else if (source === 'form') ratesErrorForm = msg || '';
    else { ratesErrorCbr = ''; ratesErrorCrypto = ''; ratesErrorForm = ''; }
    renderRatesError();
  }

  function refreshRatesFromCbr(manual) {
    const kind = ratesSourceKind();
    if (!kind) {
      if (manual) {
        setRatesError('cbr', 'Не удалось загрузить курсы ЦБ РФ: браузер не поддерживает сетевой запрос. Введите курс вручную.');
      }
      return;
    }
    if (manual) {
      setRatesError('cbr', '');
      toast('Запрашиваю курсы ЦБ РФ…');
    }
    requestCbrRates(function (ok, data) {
      // Кнопку разблокирует общий syncRatesUpdateButton() (в onRatesResult/таймауте):
      // если запрос вытеснен автообновлением, старый callback получает 'superseded'.
      if (!ok) {
        if (data === 'superseded') return;
        setRatesProgress('cbr', '');
        if (manual) {
          const why = data === 'timeout' ? 'ЦБ РФ не ответил вовремя' : data === 'unavailable' ? 'нет доступа к сети' : 'ошибка сети';
          setRatesError('cbr', 'Не удалось получить курсы ЦБ РФ: ' + why + '. Введите курс вручную или повторите позже.');
        }
        return;
      }
      const res = kind === 'browser' ? applyCbrJson(data, { now: Date.now() }) : applyCbrXml(data, { now: Date.now() });
      if (!res.ok) {
        setRatesProgress('cbr', '');
        if (manual) setRatesError('cbr', 'Ответ ЦБ РФ не распознан. Попробуйте позже или введите курс вручную.');
        return;
      }
      setRatesError('cbr', '');
      const doneMsg = 'Курсы ЦБ РФ обновлены' + (res.rates.date ? ' на ' + dateLabelRu(res.rates.date) : '');
      setRatesProgress('cbr', doneMsg);
      renderRatesDialog();
      updateDataDialog();
      refreshAfterRatesChange();
      if (manual) toast(doneMsg);
    });
  }

  function maybeAutoUpdateRates(opts) {
    // 0.7.68: работает и в браузере — если галочка автообновления включена (по умолчанию в браузере выключено).
    if (!ratesAutoEnabled()) return;
    // opts.announceErrors — запуск по явному включению галочки: ошибки показываем, как у ручной кнопки.
    const announce = !!(opts && opts.announceErrors);
    const now = Date.now();
    const plan = M.ratesAutoPlan(getRates(), now);
    if (!plan.needCbr && !plan.needCrypto) return;
    // 0.7.61: автообновление не вытесняет уже идущий запрос ЦБ РФ (ручной или авто).
    if (plan.needCbr && !ratesPending) {
      requestCbrRates(function (ok, data) {
        if (!ok) {
          if (data !== 'superseded') setRatesProgress('cbr', '');
          if (announce && data !== 'superseded') {
            const why = data === 'timeout' ? 'ЦБ РФ не ответил вовремя' : data === 'unavailable' ? 'нет доступа к сети' : 'ошибка сети';
            setRatesError('cbr', 'Не удалось получить курсы ЦБ РФ: ' + why + '. Введите курс вручную или повторите позже.');
          }
          return;
        }
        const res = ratesSourceKind() === 'browser' ? applyCbrJson(data, { now: Date.now() }) : applyCbrXml(data, { now: Date.now() });
        if (!res.ok) {
          setRatesProgress('cbr', '');
          if (announce) setRatesError('cbr', 'Ответ ЦБ РФ не распознан. Попробуйте позже или введите курс вручную.');
          return;
        }
        setRatesError('cbr', '');
        const doneMsg = 'Курсы ЦБ РФ обновлены' + (res.rates.date ? ' на ' + dateLabelRu(res.rates.date) : '');
        setRatesProgress('cbr', doneMsg);
        renderRatesDialog();
        updateDataDialog();
        refreshAfterRatesChange();
        if (ratesAutoEnabled()) toast(doneMsg);
      });
    }
    // 0.7.61: курсы криптовалют обновляются автоматически вместе с ЦБ РФ; повторные
    // авто-попытки (например, при неполном ответе или сбое сети) — не чаще раза в час.
    const cryptoRecent = M.cryptoAutoAttemptRecent(cryptoAutoAttemptAt, now);
    if (plan.needCrypto && !cryptoPending && !cryptoRecent) refreshCryptoRates('auto', announce ? { announceErrors: true } : undefined);
  }

  /** 0.7.57: все валюты для списков выбора — валюты ЦБ и криптовалюты. */
  function allCurrencies() {
    return M.CBR_CURRENCIES.concat(M.CRYPTO_CURRENCIES);
  }

  /** 0.7.57: загрузка курсов криптовалют (CoinGecko, рубли) и вливание в сохранённые курсы. 0.7.61: авторежим ('auto') и строка хода. */
  function refreshCryptoRates(manual, runOpts) {
    if (cryptoPending) return;
    const auto = manual === 'auto';
    const announceErr = manual === true || !!(runOpts && runOpts.announceErrors);
    if (typeof fetch !== 'function') {
      if (announceErr) setRatesError('crypto', 'Не удалось загрузить курсы криптовалют: браузер не поддерживает сетевой запрос. Введите курс вручную.');
      return;
    }
    cryptoPending = true;
    // Троттлинг касается только авто-попыток: ручная кнопка не должна откладывать автообновление.
    if (auto) markCryptoAutoAttempt(Date.now());
    syncRatesUpdateButton();
    if (manual === true) {
      setRatesError('crypto', '');
      toast('Запрашиваю курсы криптовалют…');
    }
    const finish = function () {
      cryptoPending = false;
      syncRatesUpdateButton();
    };
    let ctrl = null;
    if (typeof AbortController === 'function') {
      try { ctrl = new AbortController(); } catch (e) { ctrl = null; }
    }
    let done = false;
    const fail = function (msg) {
      finish();
      setRatesProgress('crypto', '');
      if (announceErr) setRatesError('crypto', msg);
    };
    const timer = setTimeout(function () {
      if (done) return;
      done = true;
      if (ctrl) { try { ctrl.abort(); } catch (e) { /* уже завершён */ } }
      fail('Не удалось получить курсы криптовалют: ошибка сети. Введите курс вручную или повторите позже.');
    }, 20000);
    const opts = { cache: 'no-store' };
    if (ctrl) opts.signal = ctrl.signal;
    fetch(M.CRYPTO_RATES_URL, opts).then(function (resp) {
      if (done) return null;
      if (!resp || !resp.ok) throw new Error('http');
      return resp.text();
    }).then(function (text) {
      if (done || text === null) return;
      done = true;
      clearTimeout(timer);
      const parsed = M.parseCryptoRates(text);
      if (!parsed.ok) {
        fail('Ответ сервиса курсов криптовалют не распознан. Попробуйте позже.');
        return;
      }
      // Автообновление не затирает ручные курсы криптовалют; ручная кнопка обновляет все монеты.
      const res = M.applyCryptoRates(parsed, getRates(), { now: Date.now(), preserveManual: auto });
      if (!res.ok || !M.saveRates(getStorage(), res.rates)) {
        fail('Не удалось сохранить курсы криптовалют.');
        return;
      }
      finish();
      setRatesCache(res.rates);
      setRatesError('crypto', '');
      // В отчёте — сколько курсов реально применено (сохранённые ручные монеты не в счёт).
      const appliedCount = typeof res.applied === 'number' ? res.applied : parsed.count;
      const doneMsg = M.cryptoRatesDoneMessage(appliedCount, res.preserved);
      setRatesProgress('crypto', doneMsg);
      renderRatesDialog();
      updateDataDialog();
      refreshAfterRatesChange();
      // Авто-тост — только когда курсы реально применены (applied > 0), все монеты есть
      // и автообновление не выключили, пока шёл запрос.
      const allCrypto = M.CRYPTO_CURRENCIES.every(function (c) {
        return Object.prototype.hasOwnProperty.call(res.rates.rates, c.code);
      });
      if (manual === true || (auto && ratesAutoEnabled() && allCrypto && appliedCount > 0)) toast(doneMsg);
    }).catch(function () {
      if (done) return;
      done = true;
      clearTimeout(timer);
      fail('Не удалось получить курсы криптовалют: ошибка сети. Введите курс вручную или повторите позже.');
    });
  }

  function fillRatesCurrencySelect() {
    const sel = $('ratesCurrencySelect');
    if (!sel || sel.options.length) return;
    allCurrencies().forEach(function (c) {
      if (c.code === M.BASE_CURRENCY) return;
      const o = document.createElement('option');
      o.value = c.code;
      o.textContent = c.code + ' — ' + c.name;
      sel.appendChild(o);
    });
  }

  function fillRateInputFromSaved() {
    const sel = $('ratesCurrencySelect');
    const inp = $('ratesRateInput');
    if (!sel || !inp) return;
    const v = rateOf(sel.value);
    inp.value = v ? M.formatRate(v) : '';
  }

  function renderRatesDialog() {
    if (!$('ratesDialog')) return;
    fillRatesCurrencySelect();
    const r = getRates();
    const status = $('ratesStatus');
    if (status) {
      if (!r) status.textContent = 'Курсы не заданы.';
      else {
        let s = (r.source === 'cbr' ? 'Курсы ЦБ РФ' : 'Ручные курсы');
        if (r.date) s += ' на ' + dateLabelRu(r.date);
        const cbrAt = cbrRatesAt(r);
        const hasCbr = hasCbrRates(r);
        const hasCrypto = hasCryptoRates(r);
        if (hasCbr && cbrAt) s += ' · обновлено ' + formatUpdatedAt(cbrAt);
        if (hasCrypto) {
          const cryptoAt = cryptoRatesAt(r);
          s += cryptoAt ? ' · крипта: обновлено ' + formatUpdatedAt(cryptoAt) : ' · крипта: не обновлялась';
        }
        if (!hasCbr && !hasCrypto && cbrAt) s += ' · обновлено ' + formatUpdatedAt(cbrAt);
        s += ' · валют: ' + Object.keys(r.rates).length;
        status.textContent = s;
      }
    }
    const auto = $('ratesAutoCheck');
    if (auto) auto.checked = ratesAutoEnabled();
    const list = $('ratesList');
    if (list) {
      clear(list);
      const codes = r ? Object.keys(r.rates).sort() : [];
      codes.forEach(function (code) {
        const item = document.createElement('div');
        item.className = 'rate-item';
        const codeEl = document.createElement('span');
        codeEl.className = 'rate-code';
        codeEl.textContent = code;
        const nameEl = document.createElement('span');
        nameEl.className = 'rate-name';
        nameEl.textContent = M.currencyName(code);
        const valEl = document.createElement('span');
        valEl.className = 'rate-val';
        valEl.textContent = M.formatRate(r.rates[code]) + ' ₽';
        item.appendChild(codeEl);
        item.appendChild(nameEl);
        item.appendChild(valEl);
        list.appendChild(item);
      });
      const re = $('ratesEmpty');
      if (re) re.hidden = codes.length > 0;
    }
    const btn = $('ratesUpdateBtn');
    if (btn) {
      const kind = ratesSourceKind();
      btn.title = kind === 'browser' ? 'Загрузить курсы ЦБ РФ из интернета (cbr-xml-daily.ru)'
        : kind ? 'Запросить курсы с cbr.ru' : 'Нет доступа к загрузке курсов';
    }
    fillRateInputFromSaved();
  }

  function openRatesDialog() {
    fillRatesCurrencySelect();
    setRatesError('', '');
    setRatesProgress('', '');
    renderRatesDialog();
    openDialog($('ratesDialog'), $('ratesCloseBtn'));
  }

  function saveRatesSubText() {
    const r = getRates();
    if (!r) return ratesSourceKind() ? 'Ручной ввод или загрузка из ЦБ РФ' : 'Ручной ввод курсов';
    const freshAt = cbrRatesAt(r);
    return (r.source === 'cbr' ? 'ЦБ РФ' : 'вручную') + (r.date ? ' на ' + dateLabelRu(r.date) : '') +
      (freshAt ? ' · обновлено ' + formatUpdatedAt(freshAt) : '');
  }

  function normalizeFormCurrency(code) {
    const c = String(code || '').trim().toUpperCase();
    return c && c !== M.BASE_CURRENCY ? c : '';
  }

  let fxCurrencyShown = '';
  let recFxShown = ''; // 0.7.32: какая валюта показана в форме регулярного платежа
  let recToTouched = false; // 0.7.34: пользователь сам менял сумму зачисления регулярного перевода
  let transferToTouched = false;

  function fillCurrencySelect() {
    const sel = $('currencySelect');
    if (!sel || sel.options.length) return;
    allCurrencies().forEach(function (c) {
      const o = document.createElement('option');
      o.value = c.code;
      o.textContent = c.code === M.BASE_CURRENCY ? 'Рубли (RUB)' : c.code + ' — ' + c.name;
      sel.appendChild(o);
    });
  }

  function fillAccountCurrencySelect() {
    const sel = $('accountCurrencySelect');
    if (!sel || sel.options.length) return;
    allCurrencies().forEach(function (c) {
      const o = document.createElement('option');
      o.value = c.code;
      o.textContent = c.code === M.BASE_CURRENCY ? 'Рубли (RUB)' : c.code + ' — ' + c.name;
      sel.appendChild(o);
    });
  }

  /** Активная валюта формы операции: у валютного счёта — валюта счёта, у рублёвого — выбранная. */
  function activeFormCurrency() {
    const accCur = accountCurrencyById(state.formAccount);
    if (accCur !== M.BASE_CURRENCY) return accCur;
    if (state.formType === 'transfer') return accCur;
    return normalizeFormCurrency(state.formCurrency) || M.BASE_CURRENCY;
  }

  function renderFxBlock() {
    const sel = $('currencySelect');
    const block = $('txFxBlock');
    if (!sel || !block) return;
    fillCurrencySelect();
    const isTransfer = state.formType === 'transfer';
    const accCur = accountCurrencyById(state.formAccount);
    let code;
    if (isTransfer) {
      code = accCur;
      state.formCurrency = M.BASE_CURRENCY;
    } else if (accCur !== M.BASE_CURRENCY) {
      // 0.7.4: на валютном счёте операция только в валюте счёта.
      code = accCur;
      state.formCurrency = accCur;
    } else {
      code = state.formCurrency || M.BASE_CURRENCY;
    }
    try { sel.value = code; } catch (e) { /* нет такой опции — не критично */ }
    sel.disabled = isTransfer || accCur !== M.BASE_CURRENCY;
    const lock = $('currencyLockNote');
    if (lock) {
      const locked = !isTransfer && accCur !== M.BASE_CURRENCY;
      lock.hidden = !locked;
      lock.textContent = locked ? 'Валюта операции — валюта счёта (' + accCur + '). Для операций в другой валюте выберите рублёвый счёт.' : '';
    }
    const cur = normalizeFormCurrency(code);
    block.hidden = !cur;
    $('amountLabel').textContent = isTransfer
      ? 'Сумма списания, ' + currencyUnit(code)
      : (cur ? 'Сумма в ' + cur : 'Сумма');
    $('amountCur').textContent = currencyUnit(code);
    const rateInput = $('rateInput');
    if (cur) {
      $('rateUnit').textContent = cur;
      if (fxCurrencyShown !== cur) {
        const saved = rateOf(cur);
        rateInput.value = saved ? M.formatRate(saved) : '';
        fxCurrencyShown = cur;
      } else if (!rateInput.value.trim()) {
        // Курс появился позже (обновили в «Курсы валют»), а поле было пустым — подставляем.
        const saved = rateOf(cur);
        if (saved) rateInput.value = M.formatRate(saved);
      }
    } else if (fxCurrencyShown !== '') {
      rateInput.value = '';
      fxCurrencyShown = '';
    }
    renderTransferDest();
    updateFxPreview();
  }

  function updateFxPreview() {
    const prev = $('fxPreview');
    if (!prev) return;
    const cur = normalizeFormCurrency(activeFormCurrency());
    const hint = $('fxHint');
    if (!cur) {
      prev.textContent = '—';
      if (hint) hint.textContent = '';
      return;
    }
    const fx = M.parseAmountToKopecks($('amountInput').value);
    const pr = M.parseRateInput($('rateInput').value);
    if (fx === null || !pr.ok) prev.textContent = '—';
    else {
      const conv = M.convertFx(fx, pr.rate);
      prev.textContent = conv !== null && conv > 0 ? '≈ ' + fmt(conv) : '—';
    }
    if (!hint) return;
    const saved = getRates();
    const savedRate = saved && Object.prototype.hasOwnProperty.call(saved.rates, cur) ? saved.rates[cur] : null;
    if (saved && savedRate) {
      const src = saved.source === 'cbr' ? 'ЦБ РФ' : 'вручную';
      hint.textContent = 'Сохранённый курс (' + src + (saved.date ? ' на ' + dateLabelRu(saved.date) : '') + '): ' +
        M.formatRate(savedRate) + ' ₽ за 1 ' + cur + '. Курс можно изменить.';
    } else {
      hint.textContent = 'Курса для ' + cur + ' пока нет: нажмите «Курсы валют» и обновите из ЦБ РФ или введите вручную.';
    }
  }

  /** Рубли → копейки валюты по курсу ×RATE_SCALE (для подсказки суммы зачисления). */
  function convertRubToFx(rubKopecks, rate) {
    if (!Number.isSafeInteger(rubKopecks) || rubKopecks < 0) return null;
    if (!Number.isSafeInteger(rate) || rate <= 0 || rate > M.MAX_RATE) return null;
    const scale = BigInt(M.RATE_SCALE);
    const q = (BigInt(rubKopecks) * scale + BigInt(rate) / BigInt(2)) / BigInt(rate);
    if (q > BigInt(Number.MAX_SAFE_INTEGER)) return null;
    return Number(q);
  }

  /** Ориентир суммы зачисления для кросс-валютного перевода по сохранённым курсам. */
  function suggestTransferToAmount(fromCur, toCur) {
    const amt = M.parseAmountToKopecks($('amountInput').value);
    if (amt === null) return null;
    if (fromCur !== M.BASE_CURRENCY) {
      const pr = M.parseRateInput($('rateInput').value);
      if (!pr.ok) return null;
      const rub = M.convertFx(amt, pr.rate);
      if (rub === null || rub <= 0) return null;
      if (toCur === M.BASE_CURRENCY) return rub;
      const r = rateOf(toCur);
      return r ? convertRubToFx(rub, r) : null;
    }
    if (toCur === M.BASE_CURRENCY) return amt;
    const r = rateOf(toCur);
    return r ? convertRubToFx(amt, r) : null;
  }

  function renderTransferDest() {
    const block = $('toAmountBlock');
    if (!block) return;
    if (state.formType !== 'transfer') {
      block.hidden = true;
      return;
    }
    const fromCur = accountCurrencyById(state.formAccount);
    const toCur = accountCurrencyById(state.formToAccount);
    const cross = fromCur !== toCur;
    block.hidden = !cross;
    if (!cross) return;
    $('toAmountLabel').textContent = 'Сумма зачисления, ' + currencyUnit(toCur);
    $('toAmountCur').textContent = currencyUnit(toCur);
    const inp = $('toAmountInput');
    const hint = $('toAmountHint');
    let suggested = false;
    if (inp && !transferToTouched) {
      const s = suggestTransferToAmount(fromCur, toCur);
      if (s !== null && s > 0) {
        inp.value = formatAmountForInput(s);
        suggested = true;
      } else {
        inp.value = '';
      }
    }
    if (hint) {
      if (suggested) hint.textContent = 'Подставлено по сохранённому курсу — можно изменить.';
      else if (transferToTouched) hint.textContent = 'Сумма зачисления — в валюте счёта получателя.';
      else hint.textContent = 'Сколько зачислится на счёт получателя: укажите сумму или задайте курс в «Курсы валют».';
    }
  }

  function dayMeta(dateStr) {
    const today = M.todayStr();
    const d = M.parseDateStr(dateStr);
    if (!d) return { title: dateStr, sub: '' };
    const wd = M.WEEKDAY_SHORT[(d.getDay() + 6) % 7];
    const short = d.getDate() + ' ' + M.MONTHS_SHORT[d.getMonth()] + ', ' + wd;
    if (dateStr === today) return { title: 'Сегодня', sub: short };
    if (dateStr === M.addDaysStr(today, -1)) return { title: 'Вчера', sub: short };
    const y = d.getFullYear();
    return {
      title: d.getDate() + ' ' + M.MONTHS_GEN[d.getMonth()] + (y !== new Date().getFullYear() ? ' ' + y : ''),
      sub: wd
    };
  }

  // ============================ Тема ============================

  function applyTheme(theme) {
    const light = theme === 'light';
    document.documentElement.setAttribute('data-theme', light ? 'light' : 'dark');
    const use = $('themeIcon');
    if (use) use.setAttribute('href', light ? '#i-moon' : '#i-sun');
    const btn = $('themeBtn');
    if (btn) btn.setAttribute('aria-label', light ? 'Включить тёмную тему' : 'Включить светлую тему');
    const meta = $('metaTheme');
    if (meta) meta.setAttribute('content', light ? '#f4f6fb' : '#0b1020');
    try {
      const st = getStorage();
      if (st) st.setItem(THEME_KEY, light ? 'light' : 'dark');
    } catch (e) { /* тема не критична */ }
  }

  function initTheme() {
    let saved = null;
    try {
      const st = getStorage();
      if (st) {
        saved = st.getItem(THEME_KEY);
        if (!saved) saved = st.getItem(LEGACY_THEME_KEY);
      }
    } catch (e) { saved = null; }
    applyTheme(saved === 'light' ? 'light' : 'dark');
  }

  function toggleTheme() {
    const cur = document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
    applyTheme(cur === 'light' ? 'dark' : 'light');
  }

  // ============================ Тосты и предупреждения ============================

  function toast(msg, kind, ms) {
    const box = $('toasts');
    if (!box) return;
    const el = document.createElement('div');
    el.className = 'toast' + (kind === 'error' ? ' toast-error' : (kind === 'ok' ? ' toast-ok' : ''));
    el.textContent = msg;
    box.appendChild(el);
    const duration = (typeof ms === 'number' && ms > 0) ? ms : 2800;
    setTimeout(function () {
      el.classList.add('toast-out');
      setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 220);
    }, duration);
  }

  function showStorageWarning(text) {
    const banner = $('storageBanner');
    $('storageBannerText').textContent = text;
    banner.hidden = false;
  }

  function hideStorageWarning() {
    $('storageBanner').hidden = true;
  }

  // ============================ Загрузка и сохранение ============================

  const TEMP_PROFILE = { id: null, name: 'Личный', createdAt: 0, updatedAt: 0 };

  function findProfile(id) {
    return state.profiles.find(function (p) { return p.id === id; }) || null;
  }

  function refreshProfiles() {
    const idx = M.loadProfiles(getStorage());
    state.profiles = idx.list;
    return idx;
  }

  function loadInitialData() {
    const st = getStorage();
    if (!st) {
      state.onStart = false;
      state.profile = TEMP_PROFILE;
      state.profiles = [];
      state.data = M.emptyData();
      showStorageWarning('Хранилище браузера недоступно: изменения не сохранятся после закрытия страницы. Сделайте экспорт данных.');
      return;
    }
    let idx = M.loadProfiles(st);
    let migratedNow = false;
    if (idx.list.length === 0 && !idx.migratedLegacy) {
      const mig = M.migrateLegacyProfile(st, Date.now());
      if (mig.created) {
        migratedNow = true;
        idx = M.loadProfiles(st);
      }
    }
    state.profiles = idx.list;
    if (idx.list.length === 1) {
      // Умный старт: единственный профиль открываем сразу, без лишнего клика
      const only = idx.list[0];
      openProfile(only.id, { silent: true, skipRender: true });
      if (migratedNow) {
        setTimeout(function () {
          toast('Данные перенесены в профиль «' + only.name + '»');
        }, 350);
      }
      return;
    }
    // Профилей нет или их несколько — показываем стартовый экран
    state.onStart = true;
    state.profile = null;
    state.data = M.emptyData();
  }

  function reloadFromStorage() {
    const st = getStorage();
    if (state.onStart) {
      renderStartScreen();
      updateProfileUi();
      return;
    }
    refreshProfiles();
    if (!state.profile || !state.profile.id) {
      renderAll();
      updateDataDialog();
      return;
    }
    const prof = findProfile(state.profile.id);
    if (!prof) {
      goToStartScreen();
      return;
    }
    state.profile = { id: prof.id, name: prof.name, createdAt: prof.createdAt, updatedAt: prof.updatedAt };
    state.data = M.readProfileData(st, prof.id);
    applyDueRecurring(true);
    renderAll();
    updateDataDialog();
    updateProfileUi();
  }

  function persist() {
    const st = getStorage();
    if (!st) {
      showStorageWarning('Хранилище браузера недоступно: изменения не сохранятся после закрытия страницы. Сделайте экспорт данных.');
      return false;
    }
    if (!state.profile || !state.profile.id) return false;
    const now = Date.now();
    const ok = M.writeProfileData(st, state.profile.id, state.data, now);
    if (!ok) {
      showStorageWarning('Не удалось сохранить данные: хранилище переполнено или недоступно. Сделайте экспорт.');
      return false;
    }
    hideStorageWarning();
    state.profile.updatedAt = now;
    const p = findProfile(state.profile.id);
    if (p) p.updatedAt = now;
    scheduleAutoBackup();
    scheduleReminderSync();
    return true;
  }

  /** Открывает профиль: делает его активным, читает данные и показывает интерфейс. */
  function openProfile(id, opts) {
    opts = opts || {};
    const st = getStorage();
    refreshProfiles();
    const prof = findProfile(id);
    if (!prof) return false;
    if (st) M.setActiveProfile(st, id);
    state.profile = { id: prof.id, name: prof.name, createdAt: prof.createdAt, updatedAt: prof.updatedAt };
    state.data = st ? M.readProfileData(st, id) : M.emptyData();
    state.onStart = false;
    closeDialog($('profilesDialog'));
    closeDialog($('dataDialog'));
    resetView();
    if (!opts.skipRender) {
      applyDueRecurring(true);
      renderAll();
      updateDataDialog();
    }
    updateProfileUi();
    scheduleReminderSync();
    if (state.pendingNew) {
      const pendingType = state.pendingNew;
      state.pendingNew = false;
      setTimeout(function () { openAddDialog(pendingType); }, 60);
    }
    if (!opts.silent) {
      flushPendingShare();
      if (ANDROID_BRIDGE) pullBankNotifications();
      maybeAutoScanImportFolder(true);
    }
    return true;
  }

  // ============================ Системные напоминания Android (0.7.24) ============================

  let reminderSyncTimer = null;
  let remindersPermPending = false;

  function debtRemindersEnabled() {
    try {
      const st = getStorage();
      return !!(st && st.getItem(DEBT_REMINDERS_KEY) === '1');
    } catch (e) { return false; }
  }

  function setDebtRemindersEnabled(on) {
    try {
      const st = getStorage();
      if (!st) return;
      if (on) st.setItem(DEBT_REMINDERS_KEY, '1');
      else st.removeItem(DEBT_REMINDERS_KEY);
    } catch (e) { /* не критично */ }
  }

  function remindersPermitted() {
    if (!REMINDERS_SUPPORTED) return false;
    try { return !!window.FinTechAndroid.remindersPermitted(); } catch (e) { return false; }
  }

  /** Заголовок и текст системного напоминания для события из M.reminderEvents. */
  function reminderText(ev) {
    const rub = M.formatKopecks(ev.amount);
    if (ev.kind === 'payment') {
      if (ev.direction === 'owe') return { title: 'Платёж по долгу', text: 'Сегодня платёж по долгу «' + ev.title + '» — ' + rub + '.' };
      return { title: 'Возврат долга', text: 'Сегодня ожидается возврат долга «' + ev.title + '» — ' + rub + '.' };
    }
    if (ev.kind === 'due') {
      if (ev.direction === 'owe') return { title: 'Срок погашения долга', text: 'Сегодня срок погашения долга «' + ev.title + '» — осталось ' + rub + '.' };
      return { title: 'Срок возврата долга', text: 'Сегодня срок, когда вам должны вернуть долг «' + ev.title + '» — ' + rub + '.' };
    }
    // 0.7.37: напоминание о пункте плана с днём месяца.
    if (ev.kind === 'plan') {
      return {
        title: ev.ptype === 'income' ? 'План дохода' : 'План расхода',
        text: 'Сегодня по плану: ' + (ev.category || 'пункт плана') + ' — ' + rub + '.'
      };
    }
    const what = ev.comment || ev.category || (ev.rtype === 'income' ? 'доход' : ev.rtype === 'transfer' ? 'перевод' : 'платёж');
    const label = ev.rtype === 'income' ? 'Регулярный доход' : ev.rtype === 'transfer' ? 'Регулярный перевод' : 'Регулярный платёж';
    return { title: label, text: 'Сегодня: ' + what + ' — ' + rub + '.' };
  }

  function buildReminderPayload() {
    return M.reminderEvents(state.data, M.todayStr(), { days: 60, limit: 60 }).map(function (ev) {
      const tx = reminderText(ev);
      return { key: ev.key, date: ev.date, title: tx.title, text: tx.text };
    });
  }

  function syncRemindersNow() {
    if (!REMINDERS_SUPPORTED) return;
    let payload = [];
    if (debtRemindersEnabled()) payload = buildReminderPayload();
    try { window.FinTechAndroid.syncReminders(JSON.stringify(payload)); } catch (e) { /* не критично */ }
  }

  function scheduleReminderSync() {
    if (!REMINDERS_SUPPORTED || !debtRemindersEnabled()) return;
    if (reminderSyncTimer) clearTimeout(reminderSyncTimer);
    reminderSyncTimer = setTimeout(function () { reminderSyncTimer = null; syncRemindersNow(); }, 400);
  }

  function toggleDebtReminders() {
    if (!REMINDERS_SUPPORTED) return;
    // 0.7.26: выключаем, только если напоминания включены и разрешение есть;
    // если разрешение отозвано — подпись обещает его запросить, так и делаем.
    if (debtRemindersEnabled() && remindersPermitted()) {
      setDebtRemindersEnabled(false);
      syncRemindersNow();
      updateDataDialog();
      toast('Напоминания о долгах выключены');
      return;
    }
    if (!remindersPermitted()) {
      remindersPermPending = true;
      try { window.FinTechAndroid.requestRemindersPermission(); } catch (e) {
        remindersPermPending = false;
        toast('Не удалось запросить разрешение на уведомления', 'error');
      }
      return;
    }
    setDebtRemindersEnabled(true);
    syncRemindersNow();
    updateDataDialog();
    toast('Напоминания включены: в день платежа, плана или срока');
  }

  window.__finTechRemindersPermission = function (ok) {
    if (!remindersPermPending) return;
    remindersPermPending = false;
    if (ok) {
      setDebtRemindersEnabled(true);
      syncRemindersNow();
      toast('Напоминания включены: в день платежа, плана или срока');
    } else {
      toast('Нет разрешения на уведомления — включите их в настройках приложения', 'error');
    }
    updateDataDialog();
  };

  // ============================ Авто-бэкап в файл (ПК — FSA, Android — нативный мост) ============================

  function idbOpen() {
    return new Promise(function (resolve, reject) {
      if (!('indexedDB' in window)) { reject(new Error('Нет IndexedDB')); return; }
      const req = window.indexedDB.open('fintech-meta', 1);
      req.onupgradeneeded = function () {
        const db = req.result;
        if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error || new Error('IndexedDB')); };
    });
  }

  async function idbGet(key) {
    const db = await idbOpen();
    try {
      return await new Promise(function (resolve, reject) {
        const tx = db.transaction('kv', 'readonly');
        const req = tx.objectStore('kv').get(key);
        req.onsuccess = function () { resolve(req.result); };
        req.onerror = function () { reject(req.error); };
      });
    } finally { db.close(); }
  }

  async function idbSet(key, val) {
    const db = await idbOpen();
    try {
      return await new Promise(function (resolve, reject) {
        const tx = db.transaction('kv', 'readwrite');
        tx.objectStore('kv').put(val, key);
        tx.oncomplete = function () { resolve(true); };
        tx.onerror = function () { reject(tx.error); };
        tx.onabort = function () { reject(tx.error || new Error('abort')); };
      });
    } finally { db.close(); }
  }

  async function idbDel(key) {
    const db = await idbOpen();
    try {
      return await new Promise(function (resolve, reject) {
        const tx = db.transaction('kv', 'readwrite');
        tx.objectStore('kv').delete(key);
        tx.oncomplete = function () { resolve(true); };
        tx.onerror = function () { reject(tx.error); };
      });
    } finally { db.close(); }
  }

  function nativeBackupInfo() {
    if (!ANDROID_BACKUP_SUPPORTED) return null;
    try {
      const raw = window.FinTechAndroid.autoBackupInfo();
      const d = raw ? JSON.parse(raw) : null;
      return d && typeof d === 'object' ? d : null;
    } catch (e) { return null; }
  }

  async function initAutoBackup() {
    if (ANDROID_BACKUP_SUPPORTED) {
      const info = nativeBackupInfo();
      if (info && info.enabled) {
        backup = { handle: null, native: true, name: info.name || 'fintech-backup.json', status: 'on', error: '', lastAt: 0 };
      }
      return;
    }
    if (!FSA_SUPPORTED) return;
    try {
      const h = await idbGet('backupHandle');
      if (!h || typeof h.queryPermission !== 'function') return;
      backup.handle = h;
      const perm = await h.queryPermission({ mode: 'readwrite' });
      backup.status = perm === 'granted' ? 'on' : 'ask';
    } catch (e) {
      // IndexedDB недоступен — авто-бэкап не переживёт перезагрузку, работаем без него
    }
  }

  function scheduleAutoBackup() {
    if ((!backup.handle && !backup.native) || backup.status !== 'on') return;
    if (backupTimer) clearTimeout(backupTimer);
    backupTimer = setTimeout(function () { writeAutoBackup(); }, 200);
  }

  function autoBackupJson() {
    return JSON.stringify(M.exportData(state.data, Date.now(), state.profile ? state.profile.name : undefined), null, 2);
  }

  async function writeAutoBackup() {
    if (backup.native) {
      if (backup.status !== 'on') return;
      let res = '';
      try {
        res = window.FinTechAndroid.writeAutoBackup(autoBackupJson());
      } catch (e) {
        res = (e && e.message) ? String(e.message) : 'ошибка записи';
      }
      if (res === 'ok') {
        backup.error = '';
        backup.lastAt = Date.now();
        markBackupDone();
      } else {
        backup.error = res || 'ошибка записи';
        toast('Авто-бэкап не удался: ' + backup.error, 'error');
      }
      updateDataDialog();
      return;
    }
    const h = backup.handle;
    if (!h || backup.status !== 'on') return;
    try {
      const perm = await h.queryPermission({ mode: 'readwrite' });
      if (perm !== 'granted') {
        backup.status = 'ask';
        updateDataDialog();
        return;
      }
      const w = await h.createWritable();
      await w.write(autoBackupJson());
      await w.close();
      backup.error = '';
      backup.lastAt = Date.now();
      markBackupDone();
    } catch (e) {
      backup.error = (e && e.message) ? String(e.message) : 'ошибка записи';
      toast('Авто-бэкап не удался: ' + backup.error, 'error');
    }
    updateDataDialog();
  }

  function fmtTime(ts) {
    try { return new Date(ts).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }); }
    catch (e) { return ''; }
  }

  function renderAutoBackupRow() {
    const btn = $('autoBackupBtn');
    const off = $('autoBackupOffBtn');
    const row = $('autoBackupRow');
    if (!AUTO_BACKUP_SUPPORTED) { if (row) row.hidden = true; btn.hidden = true; off.hidden = true; return; }
    if (row) row.hidden = false;
    btn.hidden = false;
    const has = backup.native ? backup.status === 'on' : !!backup.handle;
    const bName = backup.native ? backup.name : (backup.handle ? backup.handle.name : '');
    off.hidden = !has;
    if (!has) {
      $('autoBackupTitle').textContent = 'Включить авто-бэкап в файл';
      $('autoBackupSub').textContent = 'Один раз выберите файл — каждое изменение будет само записываться в него';
    } else if (backup.status === 'on') {
      $('autoBackupTitle').textContent = 'Авто-бэкап включён: ' + bName;
      $('autoBackupSub').textContent = backup.error
        ? 'Ошибка записи: ' + backup.error + '. Нажмите, чтобы выбрать файл заново.'
        : (backup.lastAt ? 'Последняя запись: ' + fmtTime(backup.lastAt) + '. Нажмите, чтобы сменить файл.' : 'Нажмите, чтобы сменить файл.');
    } else {
      $('autoBackupTitle').textContent = 'Авто-бэкап: нужно разрешить запись';
      $('autoBackupSub').textContent = 'Файл: ' + bName + '. Нажмите, чтобы разрешить запись.';
    }
  }

  /** Android: выбор файла для авто-бэкапа через нативный «Сохранить как» (ACTION_CREATE_DOCUMENT). */
  function androidChooseAutoBackup() {
    return new Promise(function (resolve) {
      if (!ANDROID_BACKUP_SUPPORTED) { resolve(null); return; }
      androidBackupResolve = resolve;
      try { window.FinTechAndroid.chooseAutoBackupFile(); }
      catch (e) { androidBackupResolve = null; resolve(null); }
    });
  }

  async function chooseBackupFile() {
    if (ANDROID_BACKUP_SUPPORTED) {
      const r = await androidChooseAutoBackup();
      if (!r || !r.ok) return;
      backup = { handle: null, native: true, name: r.name || 'fintech-backup.json', status: 'on', error: '', lastAt: 0 };
      await writeAutoBackup();
      toast('Авто-бэкап включён: ' + backup.name);
      updateDataDialog();
      return;
    }
    try {
      const h = await window.showSaveFilePicker({
        suggestedName: 'fintech-backup.json',
        types: [{ description: 'Бэкап FinTech (JSON)', accept: { 'application/json': ['.json'] } }]
      });
      backup = { handle: h, native: false, name: h.name, status: 'on', error: '', lastAt: 0 };
      try { await idbSet('backupHandle', h); } catch (e) { /* без IDB работает до перезагрузки */ }
      await writeAutoBackup();
      toast('Авто-бэкап включён: ' + h.name);
      updateDataDialog();
    } catch (e) {
      if (e && e.name === 'AbortError') return;
      toast('Не удалось выбрать файл для авто-бэкапа', 'error');
    }
  }

  async function onAutoBackupClick() {
    if (!AUTO_BACKUP_SUPPORTED) return;
    if (!backup.native && backup.handle && backup.status === 'ask') {
      try {
        const perm = await backup.handle.requestPermission({ mode: 'readwrite' });
        if (perm === 'granted') {
          backup.status = 'on';
          backup.error = '';
          await writeAutoBackup();
          toast('Авто-бэкап включён');
        } else {
          toast('Нет разрешения на запись в файл', 'error');
        }
      } catch (e) {
        toast('Не удалось получить разрешение на запись', 'error');
      }
      updateDataDialog();
      return;
    }
    await chooseBackupFile();
  }

  async function turnOffAutoBackup() {
    backup = { handle: null, native: false, name: '', status: 'off', error: '', lastAt: 0 };
    if (ANDROID_BACKUP_SUPPORTED) {
      try { window.FinTechAndroid.clearAutoBackup(); } catch (e) { /* не критично */ }
    }
    try { await idbDel('backupHandle'); } catch (e) { /* нечего удалять */ }
    updateDataDialog();
    toast('Авто-бэкап выключен');
  }

  // ============================ Рендер: период и KPI ============================

  function renderPeriodBar() {
    const p = M.getPeriod(state.view, monthStartValue());
    if (!p) return;
    $('periodTitle').textContent = p.label;
    $('periodHint').textContent = p.hint + ' · ' + p.days + ' ' + plural(p.days, ['день', 'дня', 'дней']);
    const chips = document.querySelectorAll('#modeChips button');
    for (let i = 0; i < chips.length; i++) {
      const active = chips[i].dataset.mode === state.view.mode;
      chips[i].classList.toggle('active', active);
      chips[i].setAttribute('aria-pressed', active ? 'true' : 'false');
    }
    const today = M.todayStr();
    $('todayBtn').disabled = state.view.anchor === today;
    $('nextBtn').disabled = !M.canGoForward(state.view, today, monthStartValue());
  }

  function renderKpis() {
    const today = M.todayStr();
    const txs = M.listTransactions(state.data, { view: state.view });
    const k = M.computeKpis(txs);
    $('kpiIncome').textContent = fmt(k.income);
    $('kpiExpense').textContent = fmt(k.expense);
    const bal = $('kpiBalance');
    bal.textContent = fmt(k.balance);
    bal.classList.toggle('is-negative', k.balance < 0);
    bal.classList.toggle('is-positive', k.balance > 0);

    const avgEl = $('avgLine');
    const p = M.getPeriod(state.view, monthStartValue());
    const days = M.daysElapsed(state.view, today, monthStartValue());
    if (days > 0) {
      const avg = M.averageDailySpend(txs, state.view, today, monthStartValue());
      const span = days >= p.days
        ? 'за ' + p.days + ' ' + plural(p.days, ['день', 'дня', 'дней'])
        : 'прошло ' + days + ' из ' + p.days + ' ' + plural(p.days, ['дня', 'дней', 'дней']);
      avgEl.textContent = 'Средний расход в день: ' + fmt(avg) + ' · ' + span;
    } else {
      avgEl.textContent = '';
    }
  }

  /**
   * Строка «Свободно до конца периода / можно тратить в день» и мягкая подсказка,
   * если доходы за период ещё не добавлены. Для режима «день» не показывается.
   */
  function renderAdvice() {
    const el = $('adviceLine');
    el.hidden = true;
    el.textContent = '';
    el.classList.remove('is-good', 'is-over');
    if (state.view.mode === 'day') return;
    const today = M.todayStr();
    const txs = M.listTransactions(state.data, { view: state.view });
    const adv = M.budgetAdvice(txs, state.view, today, monthStartValue());
    if (adv.active) {
      // 0.7.73: без дубля — если строка «свободно / можно тратить в день» уже есть в freeLine,
      // второй раз её не показываем (остаётся только предупреждение о перерасходе).
      if (!adv.over && M.freeMoney(state.data, today, state.view, getRates()).active) return;
      el.hidden = false;
      el.classList.toggle('is-over', adv.over);
      el.classList.toggle('is-good', !adv.over);
      el.textContent = '';
      if (adv.over) {
        const b = document.createElement('b');
        b.textContent = fmt(-adv.free);
        el.appendChild(document.createTextNode('Перерасход за период: '));
        el.appendChild(b);
      } else {
        const free = document.createElement('b');
        free.textContent = fmt(adv.free);
        const perDay = document.createElement('b');
        perDay.textContent = fmt(adv.perDay);
        el.appendChild(document.createTextNode('Свободно до конца периода: '));
        el.appendChild(free);
        el.appendChild(document.createTextNode(' · можно тратить в день: '));
        el.appendChild(perDay);
        el.appendChild(document.createTextNode(' (осталось ' + adv.daysLeft + ' ' + plural(adv.daysLeft, ['день', 'дня', 'дней']) + ')'));
      }
    } else if (adv.reason === 'no_income' && M.daysElapsed(state.view, today, monthStartValue()) > 0 &&
      M.listTransactions(state.data, { view: state.view, type: 'expense' }).length > 0) {
      el.hidden = false;
      el.textContent = 'Добавьте доход за период — покажем, сколько можно тратить в день.';
    }
  }

  // ============================ Планирование, отчёт и настройки (0.6.0) ============================

  function renderFreeLine() {
    const el = $('freeLine');
    if (!el) return;
    el.hidden = true;
    el.textContent = '';
    el.classList.remove('is-good', 'is-over');
    const f = M.freeMoney(state.data, M.todayStr(), state.view, getRates());
    if (!f.active) return;
    el.hidden = false;
    el.classList.toggle('is-over', f.over);
    el.classList.toggle('is-good', !f.over);
    const signed = function (v) {
      if (v === 0) return fmt(0);
      return (v > 0 ? '+' : '−') + fmt(Math.abs(v));
    };
    let text = 'На счетах: ' + fmt(f.balance) +
      (f.complete === false && f.missingRates && f.missingRates.length
        ? ' (без курса: ' + f.missingRates.join(', ') + ')'
        : '');
    // 0.7.73: нулевые части не показываем — строка короче и без «регулярные: +0,00 ₽».
    if (f.upcomingNet) text += ' · регулярные до конца периода: ' + signed(f.upcomingNet);
    // 0.7.29: оставшаяся часть плана на месяц.
    if (f.plannedNet) text += ' · план: ' + signed(f.plannedNet);
    text += ' · свободно до конца периода: ' + fmt(f.free);
    if (f.over) text += ' (не хватает)';
    else text += ' · можно тратить в день: ' + fmt(f.perDay) +
      ' (осталось ' + f.daysLeft + ' ' + plural(f.daysLeft, ['день', 'дня', 'дней']) + ')';
    el.textContent = text;
  }

  function monthKeyLabel(key) {
    if (!/^\d{4}-\d{2}$/.test(key || '')) return '';
    return M.MONTHS_NOM[Number(key.slice(5, 7)) - 1] + ' ' + key.slice(0, 4);
  }

  function findPlan(id) {
    return (state.data.plans || []).find(function (p) { return p.id === id; }) || null;
  }

  /** 0.7.47: календарь плана на период — сетка по неделям, точки по дням, список выбранного дня. */
  function renderPlanCalendar(status) {
    const wrap = $('planCalendar');
    const listBox = $('planList');
    const seg = $('planViewSeg');
    if (!wrap || !listBox) return;
    const has = status.items.length > 0;
    // 0.7.52: календарь показывается и при пустом плане — можно выбрать день и добавить план
    const cal = planView === 'calendar';
    if (seg) {
      const btns = seg.querySelectorAll('button');
      for (let i = 0; i < btns.length; i++) {
        const on = btns[i].dataset.pv === planView;
        btns[i].classList.toggle('active', on);
        btns[i].setAttribute('aria-pressed', on ? 'true' : 'false');
      }
    }
    wrap.hidden = !cal;
    listBox.hidden = cal;
    $('planEmpty').hidden = cal ? true : has;
    if (!cal) return;
    const period = status.period;
    if (!period) { wrap.hidden = true; listBox.hidden = false; $('planEmpty').hidden = has; return; }
    const ms = monthStartValue();
    const layout = M.planCalendarLayout(period, status.items, ms);
    const days = layout.days;
    const noDay = layout.noDay;
    const head = $('planCalHead');
    clear(head);
    ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'].forEach(function (w) {
      const sp = document.createElement('span');
      sp.textContent = w;
      head.appendChild(sp);
    });
    const grid = $('planCalGrid');
    clear(grid);
    const today = M.todayStr();
    const sel = M.planCalendarSelected(layout, today, planCalSelected);
    planCalSelected = sel;
    for (let b = 0; b < layout.blanks; b++) {
      const blank = document.createElement('span');
      blank.className = 'plan-cal-cell is-blank';
      grid.appendChild(blank);
    }
    days.forEach(function (d) {
      const cell = document.createElement('button');
      cell.type = 'button';
      cell.className = 'plan-cal-cell';
      if (d.weekday >= 5) cell.classList.add('is-weekend');
      if (d.date === today) cell.classList.add('is-today');
      if (d.date === sel) cell.classList.add('is-selected');
      cell.dataset.date = d.date;
      cell.setAttribute('aria-label', d.dayNum + ' число' + (d.items.length ? ', планов: ' + d.items.length : ', планов нет'));
      const num = document.createElement('span');
      num.className = 'plan-cal-num';
      num.textContent = String(d.dayNum);
      cell.appendChild(num);
      const items = d.items;
      if (items.length) {
        const dots = document.createElement('span');
        dots.className = 'plan-cal-dots';
        items.slice(0, 3).forEach(function (p) {
          const dot = document.createElement('span');
          dot.className = 'plan-cal-dot' + (p.done ? ' is-done' : '');
          dot.style.background = categoryColor(p.type, p.category);
          dots.appendChild(dot);
        });
        if (items.length > 3) {
          const more = document.createElement('span');
          more.className = 'plan-cal-more';
          more.textContent = '+' + (items.length - 3);
          dots.appendChild(more);
        }
        cell.appendChild(dots);
      }
      grid.appendChild(cell);
    });
    const noDayEl = $('planCalNoDay');
    clear(noDayEl);
    noDayEl.hidden = noDay.length === 0;
    if (noDay.length) {
      noDayEl.textContent = 'Без дня месяца: ' + noDay.map(function (p) {
        return p.category + ' ' + (p.type === 'income' ? '+' : '−') + fmt(p.amount);
      }).join(' · ');
    }
    const dayEl = $('planCalDay');
    clear(dayEl);
    dayEl.dataset.date = '';
    const selDt = M.parseDateStr(sel);
    if (sel && selDt) {
      dayEl.dataset.date = sel;
      const dhead = document.createElement('div');
      dhead.className = 'plan-cal-day-head';
      const title = document.createElement('div');
      title.className = 'plan-cal-day-title';
      title.textContent = (sel === today ? 'Сегодня, ' : '') + selDt.getDate() + ' ' + M.MONTHS_GEN[selDt.getMonth()];
      // 0.7.50: добавить план на выбранный день (форма откроется с этим днём)
      const addBtn = document.createElement('button');
      addBtn.type = 'button';
      addBtn.className = 'link-btn plan-cal-day-add';
      addBtn.textContent = '+ Добавить';
      addBtn.title = 'Добавить план на этот день';
      addBtn.setAttribute('aria-label', 'Добавить план на этот день');
      dhead.appendChild(title);
      dhead.appendChild(addBtn);
      dayEl.appendChild(dhead);
      const selDay = days.find(function (d) { return d.date === sel; });
      const items = selDay ? selDay.items : [];
      if (!items.length) {
        const none = document.createElement('div');
        none.className = 'plan-cal-day-empty';
        none.textContent = 'На этот день планов нет.';
        dayEl.appendChild(none);
      } else {
        items.forEach(function (p) {
          const row = document.createElement('div');
          row.className = 'plan-cal-day-row' + (p.done ? ' is-done' : '');
          const dot = document.createElement('span');
          dot.className = 'plan-cal-dot';
          dot.style.background = categoryColor(p.type, p.category);
          const nm = document.createElement('span');
          nm.className = 'plan-cal-day-name';
          nm.textContent = p.category + (p.done ? ' · выполнен' : '');
          const amt = document.createElement('span');
          amt.className = 'plan-cal-day-amt ' + p.type;
          amt.textContent = (p.type === 'income' ? '+' : '−') + fmt(p.amount);
          row.appendChild(dot);
          row.appendChild(nm);
          row.appendChild(amt);
          dayEl.appendChild(row);
        });
      }
      dayEl.hidden = false;
    } else {
      dayEl.hidden = true;
    }
  }

  function renderPlans() {
    const box = $('planList');
    if (!box) return;
    const status = M.planStatus(state.data, state.view);
    const ms = monthStartValue();
    $('planMonthLabel').textContent = status.key ? monthKeyLabel(status.key) + (ms > 1 ? ' · с ' + ms + '-го' : '') : '';
    const summary = $('planSummary');
    if (status.plannedIncome || status.plannedExpense) {
      summary.hidden = false;
      summary.textContent = 'Доходы: план ' + fmt(status.plannedIncome) + ' · факт ' + fmt(status.actualIncome) +
        ' · Расходы: план ' + fmt(status.plannedExpense) + ' · факт ' + fmt(status.actualExpense) +
        ' · Остаток по плану: ' + fmt(status.plannedBalance);
    } else {
      summary.hidden = true;
      summary.textContent = '';
    }
    clear(box);
    $('planEmpty').hidden = status.items.length > 0;
    status.items.forEach(function (p) {
      const item = document.createElement('div');
      // 0.7.36: отмеченный выполненным пункт — приглушённый (в конце списка).
      item.className = 'plan-item plan-' + p.type + (p.done ? ' is-done' : '');
      const ic = document.createElement('span');
      ic.className = 'tx-icon';
      ic.style.setProperty('--cat-color', categoryColor(p.type, p.category));
      ic.appendChild(iconEl(categoryIconName(p.type, p.category)));
      const main = document.createElement('span');
      main.className = 'plan-main';
      const title = document.createElement('span');
      title.className = 'plan-title';
      title.textContent = p.category;
      const sub = document.createElement('span');
      sub.className = 'plan-sub';
      const periodText = p.monthly ? 'каждый месяц' : 'только ' + (monthKeyLabel(p.month) || p.month);
      // 0.7.28: факт по плану (по его счёту или по всем) и подпись счёта.
      const factText = p.actual > 0 ? 'факт ' + fmt(p.actual) + (p.amount > 0 ? ' (' + pct(p.share) + ')' : '') + ' · ' : '';
      const accText = p.accountId ? ' · ' + accountName(p.accountId) : '';
      // 0.7.36: день месяца платежа и отметка «выполнено».
      const dayText = p.day ? ' · ' + p.day + '-го числа' : '';
      const doneText = p.done ? ' · выполнен' : '';
      sub.textContent = factText + periodText + dayText + accText + doneText + (p.comment ? ' · ' + p.comment : '');
      sub.title = sub.textContent;
      main.appendChild(title);
      main.appendChild(sub);
      const amt = document.createElement('span');
      amt.className = 'plan-amount ' + p.type;
      amt.textContent = (p.type === 'income' ? '+' : '−') + fmt(p.amount);
      const actions = document.createElement('span');
      actions.className = 'budget-actions';
      // 0.7.36: отметить пункт выполненным (вручную, без операции).
      const toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'icon-btn ghost budget-act';
      toggle.dataset.action = 'toggle';
      toggle.dataset.id = p.id;
      toggle.title = p.done ? 'Снять отметку «выполнено»' : 'Отметить выполненным';
      toggle.setAttribute('aria-pressed', p.done ? 'true' : 'false');
      toggle.setAttribute('aria-label', (p.done ? 'Снять отметку «выполнено» с плана ' : 'Отметить выполненным план ') + p.category);
      toggle.appendChild(iconEl(p.done ? 'check' : 'circle'));
      actions.appendChild(toggle);
      // 0.7.30: создать операцию по плану (тип, сумма, категория, счёт).
      const post = document.createElement('button');
      post.type = 'button';
      post.className = 'icon-btn ghost budget-act';
      post.dataset.action = 'post';
      post.dataset.id = p.id;
      post.title = 'Создать операцию по плану';
      post.setAttribute('aria-label', 'Создать операцию по плану ' + p.category);
      post.appendChild(iconEl('plus'));
      actions.appendChild(post);
      const edit = document.createElement('button');
      edit.type = 'button';
      edit.className = 'icon-btn ghost budget-act';
      edit.dataset.action = 'edit';
      edit.dataset.id = p.id;
      edit.title = 'Изменить';
      edit.setAttribute('aria-label', 'Изменить план ' + p.category);
      edit.appendChild(iconEl('edit'));
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'icon-btn ghost budget-act';
      del.dataset.action = 'delete';
      del.dataset.id = p.id;
      del.title = 'Удалить';
      del.setAttribute('aria-label', 'Удалить план ' + p.category);
      del.appendChild(iconEl('trash'));
      actions.appendChild(edit);
      actions.appendChild(del);
      item.appendChild(ic);
      item.appendChild(main);
      item.appendChild(amt);
      item.appendChild(actions);
      box.appendChild(item);
    });
    // 0.7.47: календарный вид (переключатель «Список / Календарь»)
    renderPlanCalendar(status);
  }

  function showPlanError(msg) {
    const el = $('planError');
    el.textContent = msg || '';
    el.hidden = !msg;
  }

  function renderPlanCatChips() {
    const box = $('planCatChips');
    clear(box);
    const list = M.listCategories(state.data, state.planType);
    if (state.planCategory && !list.some(function (c) { return c.key === state.planCategory; })) {
      list.push({ key: state.planCategory, icon: categoryIconName(state.planType, state.planCategory) });
    }
    list.forEach(function (c) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'cat-chip';
      b.dataset.category = c.key;
      b.setAttribute('aria-pressed', state.planCategory === c.key ? 'true' : 'false');
      b.appendChild(iconEl(c.icon));
      const label = document.createElement('span');
      label.textContent = c.key;
      b.appendChild(label);
      box.appendChild(b);
    });
  }

  function renderPlanForm() {
    const segs = document.querySelectorAll('#planTypeSeg button');
    for (let i = 0; i < segs.length; i++) {
      segs[i].setAttribute('aria-pressed', segs[i].dataset.type === state.planType ? 'true' : 'false');
    }
    renderPlanCatChips();
    const monthly = $('planMonthlyCheck').checked;
    $('planMonthNote').textContent = monthly
      ? 'Пункт плана учитывается каждый месяц.'
      : 'Пункт плана только на ' + (monthKeyLabel(state.planMonth) || 'выбранный месяц') + '.';
  }

  function setPlanType(type) {
    if (type !== 'income' && type !== 'expense') return;
    state.planType = type;
    const list = M.listCategories(state.data, type);
    if (!list.some(function (c) { return c.key === state.planCategory; })) {
      state.planCategory = list.length ? list[0].key : '';
    }
    showPlanError('');
    renderPlanForm();
  }

  /** 0.7.36: варианты дня месяца для плана («Нет» + 1–31). */
  function fillPlanDays() {
    const sel = $('planDaySelect');
    if (!sel || sel.options.length) return;
    const none = document.createElement('option');
    none.value = '';
    none.textContent = 'Нет';
    sel.appendChild(none);
    for (let d = 1; d <= 31; d++) {
      const o = document.createElement('option');
      o.value = String(d);
      o.textContent = d + (d === 31 ? ' (в коротких месяцах — последний день)' : '-е число');
      sel.appendChild(o);
    }
  }

  function openPlanDialog(id, prefill) {
    const pl = id ? findPlan(id) : null;
    // 0.7.50: предзаполнение из календаря — день месяца и месяц периода.
    const pf = (!pl && prefill && typeof prefill === 'object') ? prefill : {};
    state.planEditingId = pl ? pl.id : null;
    state.planType = pl ? pl.type : 'expense';
    const cats = M.listCategories(state.data, state.planType);
    state.planCategory = pl ? pl.category : (cats.length ? cats[0].key : '');
    state.planMonth = (pl && !pl.monthly) ? pl.month : (pf.month || M.planStatus(state.data, state.view).key);
    $('planDialogTitle').textContent = pl ? 'Изменить план' : 'Новый план';
    $('planDeleteBtn').hidden = !pl;
    $('planAmountInput').value = pl ? formatAmountForInput(pl.amount) : '';
    $('planCommentInput').value = pl ? pl.comment : '';
    $('planMonthlyCheck').checked = pl ? pl.monthly : true;
    fillPlanDays();
    const pfDay = (Number.isInteger(pf.day) && pf.day >= 1 && pf.day <= 31) ? pf.day : 0;
    if ($('planDaySelect')) $('planDaySelect').value = (pl && pl.day) ? String(pl.day) : (pfDay ? String(pfDay) : '');
    // 0.7.38: отметка в форме — по просматриваемому периоду (doneKey): у ежемесячного
    // пункта, отмеченного в прошлом месяце, в новом периоде флажок снят.
    if ($('planDoneCheck')) {
      let doneShown = !!(pl && pl.done);
      if (pl) {
        const stView = M.planStatus(state.data, state.view);
        const it = stView.items.find(function (x) { return x.id === pl.id; });
        if (it) doneShown = !!it.done;
      }
      $('planDoneCheck').checked = doneShown;
    }
    // 0.7.28: счёт плана — «Все счета» или один из активных (архивный — при правке).
    const accSel = $('planAccountSelect');
    if (accSel) {
      fillAccountSelect(accSel, pl && pl.accountId ? pl.accountId : '', { includeArchived: !!(pl && pl.accountId), rubOnly: true });
      const allOpt = document.createElement('option');
      allOpt.value = '';
      allOpt.textContent = 'Все счета';
      accSel.insertBefore(allOpt, accSel.firstChild);
      accSel.value = (pl && pl.accountId) ? pl.accountId : '';
    }
    showPlanError('');
    renderPlanForm();
    openDialog($('planDialog'), $('planAmountInput'));
  }

  /** 0.7.30: открыть новую операцию с данными пункта плана (0.7.31: остаток и дата месяца плана). */
  function openPlanPostDialog(id) {
    const pl = findPlan(id);
    if (!pl) return;
    openAddDialog(pl.type);
    const cats = M.listCategories(state.data, pl.type);
    if (cats.some(function (c) { return c.key === pl.category; })) {
      state.formCategory = pl.category;
      state.formSubcategory = '';
    }
    // Счёт плана — только активный рублёвый (план в рублях; 0.7.31).
    const rub = function (v) { return (v || M.BASE_CURRENCY) === M.BASE_CURRENCY; };
    let accSet = false;
    if (pl.accountId) {
      const acc = activeAccounts().find(function (a) { return a.id === pl.accountId; });
      if (acc && rub(acc.currency)) { state.formAccount = pl.accountId; accSet = true; }
    }
    // Сумма — остаток плана по факту (если план уже выполнен — полная сумма).
    // 0.7.38–0.7.39: якорь — внутри периода пункта (с учётом начала месяца: день =
    // начало периода); ежемесячный пункт считается по просматриваемому периоду.
    const today = M.todayStr();
    const ms = monthStartValue();
    const curKey = (M.planStatus(state.data, { mode: 'month', anchor: today }) || {}).key || today.slice(0, 7);
    const viewKey = (M.planStatus(state.data, state.view) || {}).key || curKey;
    const todayDay = Number(today.slice(8, 10)) || 1;
    const anchor = pl.monthly
      ? ((viewKey === curKey) ? today : (M.planDateInMonth(viewKey, ms, ms) || today))
      : (M.planDateInMonth(pl.month, ms, ms) || today);
    let amount = pl.amount;
    try {
      const st = M.planStatus(state.data, { mode: 'month', anchor: anchor });
      const it = st.items.find(function (x) { return x.id === pl.id; });
      if (it) {
        const left = Math.max(0, pl.amount - (it.actual || 0));
        if (left > 0) amount = left;
      }
    } catch (e) { }
    // Валютному счёту рублёвую сумму не подставляем.
    if (!pl.accountId || accSet || accountCurrencyById(state.formAccount) === M.BASE_CURRENCY) {
      $('amountInput').value = formatAmountForInput(amount);
    }
    // Дата: 0.7.36–0.7.39 — день плана (если задан) в нужном периоде с учётом
    // начала месяца; иначе сегодня / день внутри периода (своего или просматриваемого).
    let date = today;
    if (pl.day) {
      const key = pl.monthly ? viewKey : pl.month;
      date = M.planDateInMonth(key, pl.day, ms) || today;
    } else if (!pl.monthly && pl.month && pl.month !== curKey) {
      date = M.planDateInMonth(pl.month, todayDay, ms) || today;
    } else if (pl.monthly && viewKey !== curKey) {
      date = M.planDateInMonth(viewKey, todayDay, ms) || today;
    }
    $('dateInput').value = date;
    renderForm();
  }

  function savePlan(e) {
    e.preventDefault();
    const monthly = $('planMonthlyCheck').checked;
    // 0.7.38–0.7.41: отметка «выполнено» ставится на период просмотра (doneKey), но
    // правка несвязанных полей в другом периоде не сбрасывает прежнюю отметку
    // (пункт плана и так не менялся — чекбокс сравнивается с показанным значением).
    const doneChecked = $('planDoneCheck') ? $('planDoneCheck').checked : false;
    const prevPlan = state.planEditingId ? findPlan(state.planEditingId) : null;
    const viewSt = M.planStatus(state.data, state.view);
    const viewIt = prevPlan ? viewSt.items.find(function (x) { return x.id === prevPlan.id; }) : null;
    const wasDone = prevPlan ? (viewIt ? !!viewIt.done : !!prevPlan.done) : false;
    const donePatch = M.planDonePatch(prevPlan, wasDone, doneChecked, viewSt.key || '');
    const input = {
      type: state.planType,
      amount: $('planAmountInput').value,
      category: state.planCategory,
      comment: $('planCommentInput').value,
      monthly: monthly,
      month: monthly ? '' : state.planMonth,
      accountId: $('planAccountSelect') ? $('planAccountSelect').value : '',
      day: $('planDaySelect') ? $('planDaySelect').value : '',
      done: donePatch.done,
      doneKey: donePatch.doneKey
    };
    const now = Date.now();
    const res = state.planEditingId
      ? M.editPlan(state.data, state.planEditingId, input, { now: now })
      : M.addPlan(state.data, input, { now: now });
    if (!res.ok) {
      showPlanError(errorText(res.error));
      if (res.error === 'amount') $('planAmountInput').focus();
      return;
    }
    const wasEdit = !!state.planEditingId;
    state.data = res.data;
    persist();
    closeDialog($('planDialog'));
    renderAll();
    updateDataDialog();
    toast(wasEdit ? 'План сохранён' : 'План добавлен');
  }

  /** 0.7.36–0.7.39: ручная отметка «выполнено» у пункта плана (не создаёт операций). */
  function togglePlanDone(id) {
    // 0.7.39: переключаем по эффективному состоянию в просматриваемом периоде
    // (state.view), а не по сырому done: иначе в другом месяце кнопка работала
    // наоборот и меняла отметку чужого периода.
    const res = M.togglePlanDone(state.data, id, state.view, { now: Date.now() });
    if (!res.ok) { toast('Не удалось изменить план', 'error'); return; }
    state.data = res.data;
    persist();
    renderAll();
    updateDataDialog();
    toast(res.plan.done ? 'План отмечен выполненным' : 'Отметка «выполнено» снята');
  }

  function deletePlanById(id) {
    const pl = findPlan(id);
    if (!pl) return;
    if (!window.confirm('Удалить пункт плана «' + pl.category + '» на ' + fmt(pl.amount) + '?')) return;
    const res = M.removePlan(state.data, id);
    if (!res.ok) { toast('Не удалось удалить план', 'error'); return; }
    state.data = res.data;
    persist();
    closeDialog($('planDialog'));
    renderAll();
    updateDataDialog();
    toast('План удалён');
  }

  function formatDeltaKopecks(delta, prev) {
    if (delta === 0) return 'без изменений';
    const word = delta > 0 ? 'больше' : 'меньше';
    // 0.7.74: «₽» не отрывается от суммы при переносе в узкой карточке отчёта.
    let s = word + ' на ' + fmt(Math.abs(delta)).replace(' ₽', '\u00a0₽');
    if (prev > 0) s += ' (' + (Math.abs(delta) / prev * 100).toFixed(1).replace('.', ',') + '%)';
    return s;
  }

  function renderReport(r) {
    const box = $('reportBody');
    clear(box);
    const title = document.createElement('h3');
    title.className = 'report-period';
    title.textContent = r.period.label.replace(/^Статистика за /, '');
    box.appendChild(title);
    const sub = document.createElement('p');
    sub.className = 'note';
    sub.textContent = 'Сравнение с предыдущим периодом: ' + r.previousPeriod.label.replace(/^Статистика за /, '') +
      ' · операций: ' + r.current.count + ' (было ' + r.previous.count + ')';
    box.appendChild(sub);

    const grid = document.createElement('div');
    grid.className = 'report-kpis';
    [
      ['Доходы', r.current.income, r.previous.income, r.delta.income, 'income'],
      ['Расходы', r.current.expense, r.previous.expense, r.delta.expense, 'expense'],
      ['Баланс', r.current.balance, r.previous.balance, r.delta.balance, 'balance']
    ].forEach(function (row) {
      const card = document.createElement('div');
      card.className = 'report-kpi';
      const label = document.createElement('span');
      label.className = 'report-kpi-label';
      label.textContent = row[0];
      const val = document.createElement('b');
      val.className = 'report-kpi-value ' + row[4];
      val.textContent = fmt(row[1]);
      const delta = document.createElement('span');
      delta.className = 'report-kpi-delta';
      delta.textContent = formatDeltaKopecks(row[3], row[2]);
      card.appendChild(label);
      card.appendChild(val);
      card.appendChild(delta);
      grid.appendChild(card);
    });
    box.appendChild(grid);

    const save = document.createElement('p');
    save.className = 'note';
    if (r.current.balance < 0) {
      save.textContent = 'Расходы превысили доходы на ' + fmt(-r.current.balance) + '.';
    } else if (r.current.income > 0) {
      save.textContent = 'Доля накоплений: ' + Math.round(r.savingsRate * 100) + '% от доходов (' + fmt(r.current.balance) + ').';
    } else {
      save.textContent = 'Доходов за период нет.';
    }
    box.appendChild(save);

    const head = document.createElement('h4');
    head.className = 'report-subtitle';
    head.textContent = 'Расходы по категориям';
    box.appendChild(head);
    if (!r.categories.length) {
      const empty = document.createElement('p');
      empty.className = 'note';
      empty.textContent = 'Расходов за период нет.';
      box.appendChild(empty);
      return;
    }
    const table = document.createElement('table');
    table.className = 'report-table';
    const thead = document.createElement('thead');
    const hr = document.createElement('tr');
    ['Категория', 'Сейчас', 'Прошлый', 'Изменение'].forEach(function (h) {
      const th = document.createElement('th');
      th.textContent = h;
      hr.appendChild(th);
    });
    thead.appendChild(hr);
    table.appendChild(thead);
    const tbody = document.createElement('tbody');
    r.categories.forEach(function (c) {
      const tr = document.createElement('tr');
      const td1 = document.createElement('td');
      td1.textContent = c.category;
      const td2 = document.createElement('td');
      td2.className = 'num';
      td2.textContent = fmt(c.amount);
      const td3 = document.createElement('td');
      td3.className = 'num';
      td3.textContent = fmt(c.prevAmount);
      const td4 = document.createElement('td');
      td4.className = 'num' + (c.delta > 0 ? ' up' : (c.delta < 0 ? ' down' : ''));
      td4.textContent = c.delta === 0 ? fmt(0) : ((c.delta > 0 ? '+' : '−') + fmt(Math.abs(c.delta)));
      tr.appendChild(td1);
      tr.appendChild(td2);
      tr.appendChild(td3);
      tr.appendChild(td4);
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    box.appendChild(table);

    // Детализация расходов по подкатегориям (0.7.0), если они есть.
    const subMap = r.subcategories || {};
    const subKeys = Object.keys(subMap).filter(function (k) { return Array.isArray(subMap[k]) && subMap[k].length; });
    if (subKeys.length) {
      const subHead = document.createElement('h4');
      subHead.className = 'report-subtitle';
      subHead.textContent = 'Подкатегории расходов';
      box.appendChild(subHead);
      const order = r.categories.map(function (c) { return c.category; }).filter(function (cat) { return subKeys.indexOf(cat) !== -1; });
      subKeys.forEach(function (cat) { if (order.indexOf(cat) === -1) order.push(cat); });
      order.forEach(function (cat) {
        const block = document.createElement('div');
        block.className = 'report-subcats';
        const title = document.createElement('div');
        title.className = 'report-subcat-cat';
        title.textContent = cat;
        block.appendChild(title);
        const ul = document.createElement('ul');
        ul.className = 'report-subcat-list';
        subMap[cat].forEach(function (s) {
          const li = document.createElement('li');
          const nm = document.createElement('span');
          nm.textContent = s.subcategory || 'Без подкатегории';
          const val = document.createElement('span');
          val.className = 'report-subcat-val';
          val.textContent = fmt(s.amount) + ' · ' + pct(s.share);
          li.appendChild(nm);
          li.appendChild(val);
          ul.appendChild(li);
        });
        block.appendChild(ul);
        box.appendChild(block);
      });
    }
  }

  function openReportDialog() {
    const r = M.periodReport(state.data, state.view);
    if (!r) return;
    renderReport(r);
    openDialog($('reportDialog'));
  }

  function showSettingsError(msg) {
    const el = $('settingsError');
    el.textContent = msg || '';
    el.hidden = !msg;
  }

  function fillMonthStartSelect() {
    const sel = $('monthStartSelect');
    if (!sel) return;
    if (!sel.options.length) {
      for (let d = 1; d <= 28; d++) {
        const o = document.createElement('option');
        o.value = String(d);
        o.textContent = d === 1 ? '1-е число (обычный календарный месяц)' : d + '-е число';
        sel.appendChild(o);
      }
    }
    sel.value = String(monthStartValue());
  }

  function openSettingsDialog() {
    fillMonthStartSelect();
    showSettingsError('');
    openDialog($('settingsDialog'));
  }

  function saveSettings(e) {
    e.preventDefault();
    const n = Number($('monthStartSelect').value);
    const res = M.setMonthStart(state.data, n);
    if (!res.ok) { showSettingsError('Выберите число от 1 до 28.'); return; }
    state.data = res.data;
    state.view = { mode: state.view.mode, anchor: M.todayStr() };
    persist();
    closeDialog($('settingsDialog'));
    renderAll();
    updateDataDialog();
    toast(n === 1 ? 'Месяц начинается с 1-го числа' : 'Месяц начинается с ' + n + '-го числа');
  }

  // ============================ Рендер: графики ============================

  function renderDonut(parts) {
    const wrap = $('donutWrap');
    const legend = $('donutLegend');
    const svg = $('donutSvg');
    clear(legend);
    clear(svg);
    const totalEl = $('donutTotal');
    if (!parts.length) {
      wrap.hidden = true;
      $('donutEmpty').hidden = false;
      totalEl.textContent = '';
      return;
    }
    wrap.hidden = false;
    $('donutEmpty').hidden = true;

    const total = parts.reduce(function (s, p) { return s + p.amount; }, 0);
    totalEl.textContent = fmt(total);
    $('donutCenter').textContent = fmt(total);

    const R = 46;
    const STROKE = 14;
    const C = 2 * Math.PI * R;
    const gap = parts.length > 1 ? Math.min(3, (C / parts.length) * 0.12) : 0;

    const bg = document.createElementNS(SVG_NS, 'circle');
    bg.setAttribute('cx', '60');
    bg.setAttribute('cy', '60');
    bg.setAttribute('r', String(R));
    bg.setAttribute('fill', 'none');
    bg.setAttribute('stroke', 'currentColor');
    bg.setAttribute('stroke-opacity', '0.08');
    bg.setAttribute('stroke-width', String(STROKE));
    svg.appendChild(bg);

    let offset = 0;
    parts.forEach(function (p) {
      const color = categoryColor('expense', p.category);
      const len = p.share * C;
      const draw = Math.max(0, len - gap);
      const c = document.createElementNS(SVG_NS, 'circle');
      c.setAttribute('cx', '60');
      c.setAttribute('cy', '60');
      c.setAttribute('r', String(R));
      c.setAttribute('fill', 'none');
      c.setAttribute('stroke', color);
      c.setAttribute('stroke-width', String(STROKE));
      c.setAttribute('stroke-dasharray', draw + ' ' + (C - draw));
      c.setAttribute('stroke-dashoffset', String(-offset));
      c.setAttribute('transform', 'rotate(-90 60 60)');
      const title = document.createElementNS(SVG_NS, 'title');
      title.textContent = p.category + ': ' + fmt(p.amount) + ' (' + pct(p.share) + ')';
      c.appendChild(title);
      svg.appendChild(c);
      offset += len;

      const li = document.createElement('li');
      const dot = document.createElement('span');
      dot.className = 'legend-dot';
      dot.style.background = color;
      dot.setAttribute('aria-hidden', 'true');
      const name = document.createElement('span');
      name.className = 'legend-name';
      name.textContent = p.category;
      const val = document.createElement('span');
      val.className = 'legend-val';
      val.textContent = fmt(p.amount) + ' · ' + pct(p.share);
      li.appendChild(dot);
      li.appendChild(name);
      li.appendChild(val);
      legend.appendChild(li);
    });
  }

  function shouldLabel(i, n, mode) {
    if (mode === 'week' || mode === 'year') return true;
    if (i === 0 || i === n - 1) return true;
    // Кратные 5, но не вплотную к последнему дню (иначе «30» и «31» слипаются)
    return (i + 1) % 5 === 0 && (n - (i + 1) > 2);
  }

  function renderSeries() {
    const card = $('seriesCard');
    const chart = $('seriesChart');
    const empty = $('seriesEmpty');
    const legend = $('barsLegend');
    clear(chart);

    if (state.view.mode === 'day') { card.hidden = true; return; }
    card.hidden = false;

    const series = M.seriesData(state.data, state.view);
    if (!series) { card.hidden = true; return; }

    $('seriesHint').textContent = series.labels.length === 12 ? 'по месяцам' : 'по дням';
    const total = series.income.reduce(function (a, b) { return a + b; }, 0) +
      series.expense.reduce(function (a, b) { return a + b; }, 0);
    if (total === 0) {
      chart.hidden = true;
      legend.hidden = true;
      empty.hidden = false;
      return;
    }
    chart.hidden = false;
    legend.hidden = false;
    empty.hidden = true;

    const max = Math.max(1, Math.max.apply(null, series.income), Math.max.apply(null, series.expense));
    const n = series.labels.length;

    const groups = document.createElement('div');
    groups.className = 'bar-groups';
    const labels = document.createElement('div');
    labels.className = 'bar-labels';

    for (let i = 0; i < n; i++) {
      const inc = series.income[i];
      const exp = series.expense[i];
      const g = document.createElement('div');
      g.className = 'bar-group';
      g.title = series.labels[i] + ': доходы ' + fmt(inc) + ', расходы ' + fmt(exp);

      const pair = document.createElement('div');
      pair.className = 'bar-pair';
      const bi = document.createElement('span');
      bi.className = 'bar bar-income';
      bi.style.height = inc > 0 ? Math.max(4, Math.round((inc / max) * 100)) + '%' : '0%';
      const be = document.createElement('span');
      be.className = 'bar bar-expense';
      be.style.height = exp > 0 ? Math.max(4, Math.round((exp / max) * 100)) + '%' : '0%';
      pair.appendChild(bi);
      pair.appendChild(be);
      g.appendChild(pair);
      groups.appendChild(g);

      const l = document.createElement('span');
      l.textContent = shouldLabel(i, n, state.view.mode) ? series.labels[i] : '';
      labels.appendChild(l);
    }
    chart.appendChild(groups);
    chart.appendChild(labels);
  }

  function renderCharts() {
    const txs = M.listTransactions(state.data, { view: state.view });
    renderDonut(M.categoryBreakdown(txs, 'expense'));
    renderSeries();
  }

  // ============================ Рендер: список ============================

  function renderTagFilter() {
    const sel = $('tagFilter');
    const wrap = $('tagFilterWrap');
    if (!sel || !wrap) return;
    const map = Object.create(null);
    (state.data.transactions || []).forEach(function (t) {
      (t.tags || []).forEach(function (x) { map[x.toLowerCase()] = x; });
    });
    const tags = Object.keys(map).map(function (k) { return map[k]; }).sort(function (a, b) { return a.localeCompare(b, 'ru'); });
    if (state.tagFilter !== 'all' && !tags.some(function (x) { return x.toLowerCase() === String(state.tagFilter).toLowerCase(); })) {
      state.tagFilter = 'all';
    }
    clear(sel);
    const all = document.createElement('option');
    all.value = 'all';
    all.textContent = 'Все теги';
    sel.appendChild(all);
    tags.forEach(function (x) {
      const o = document.createElement('option');
      o.value = x;
      o.textContent = '#' + x;
      sel.appendChild(o);
    });
    sel.value = state.tagFilter;
    wrap.hidden = tags.length === 0;
  }

  const LIST_PAGE_SIZE = 200; // 0.7.72: порция списка операций (не все операции периода в DOM)

  function renderList() {
    renderTagFilter();
    // При смене профиля/начала месяца/периода/фильтра/поиска/счёта/тега порция сбрасывается к первой странице.
    const filterKey = JSON.stringify([state.profile ? state.profile.id : '', monthStartValue(), state.view.mode, state.view.anchor, state.filter, state.query, state.accountFilter, state.tagFilter]);
    if (filterKey !== state.listKey) { state.listKey = filterKey; state.listLimit = LIST_PAGE_SIZE; }
    const page = M.listTransactions(state.data, {
      view: state.view,
      type: state.filter,
      query: state.query,
      accountId: state.accountFilter,
      tag: state.tagFilter === 'all' ? '' : state.tagFilter
    });
    const win = M.listWindow(page.length, state.listLimit, LIST_PAGE_SIZE);
    const accounts = accountsNow();
    const accName = function (id) {
      const a = accounts.find(function (x) { return x.id === (id || M.DEFAULT_ACCOUNT_ID); });
      return a ? a.name : M.DEFAULT_ACCOUNT_NAME;
    };
    const list = $('txList');
    const empty = $('listEmpty');
    clear(list);

    $('listCount').textContent = page.length
      ? page.length + ' ' + plural(page.length, ['операция', 'операции', 'операций'])
      : '';

    if (!page.length) {
      empty.hidden = false;
      const accLabel = state.accountFilter !== 'all' ? accountName(state.accountFilter) : '';
      if (state.query.trim()) empty.textContent = 'Ничего не найдено. Измените запрос или период.';
      else if (state.tagFilter !== 'all') empty.textContent = 'По тегу «#' + state.tagFilter + '» за этот период операций нет.';
      else if (state.filter === 'all') empty.textContent = accLabel ? 'По счёту «' + accLabel + '» за этот период операций нет.' : 'За этот период операций нет.';
      else if (state.filter === 'income') empty.textContent = accLabel ? 'По счёту «' + accLabel + '» за этот период нет доходов.' : 'За этот период нет доходов.';
      else empty.textContent = accLabel ? 'По счёту «' + accLabel + '» за этот период нет расходов.' : 'За этот период нет расходов.';
      return;
    }
    empty.hidden = true;

    let curDate = null;
    let ops = null;
    page.slice(0, win.shown).forEach(function (t) {
      if (t.date !== curDate) {
        curDate = t.date;
        const meta = dayMeta(t.date);
        const group = document.createElement('div');
        group.className = 'day-group';
        const head = document.createElement('div');
        head.className = 'day-head';
        const title = document.createElement('span');
        title.className = 'day-title';
        title.textContent = meta.title;
        const sub = document.createElement('span');
        sub.className = 'day-date';
        sub.textContent = meta.sub;
        head.appendChild(title);
        head.appendChild(sub);
        group.appendChild(head);
        ops = document.createElement('div');
        ops.className = 'day-ops';
        group.appendChild(ops);
        list.appendChild(group);
      }

      const isTransfer = t.type === 'transfer';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'tx' + (isTransfer ? ' tx-transfer' : '');
      btn.dataset.id = t.id;
      let titleText;
      let subText = '';
      if (isTransfer) {
        titleText = 'Перевод: ' + accName(t.accountId) + ' → ' + accName(t.toAccountId);
        const tp = [];
        if (t.toAmount !== undefined) {
          tp.push('зачислено ' + M.formatForeign(t.toAmount, t.toCurrency || 'RUB'));
        }
        if (t.comment) tp.push(t.comment);
        subText = tp.join(' · ');
      } else {
        const isSplitOp = Array.isArray(t.splits) && t.splits.length > 0;
        if (isSplitOp) {
          const names = t.splits.map(function (p) { return p.category; });
          titleText = names.length > 2 ? names[0] + ' + ещё ' + (names.length - 1) : names.join(' + ');
        } else {
          titleText = t.category + (t.subcategory ? ' · ' + t.subcategory : '');
        }
        const fromAcc = t.accountId || M.DEFAULT_ACCOUNT_ID;
        const parts = [];
        if (fromAcc !== M.DEFAULT_ACCOUNT_ID) parts.push(accName(fromAcc));
        if (isSplitOp) {
          parts.push(t.splits.map(function (p) {
            return p.category + ' ' + fmt(p.amount);
          }).join(' · '));
        }
        if (t.currency) parts.push(M.formatForeign(t.fxAmount, t.currency) + ' × ' + M.formatRate(t.rate));
        if (t.comment) parts.push(t.comment);
        const tagText = (t.tags || []).map(function (x) { return '#' + x; }).join(' ');
        if (tagText) parts.push(tagText);
        if (receiptIds.has(t.id)) parts.push('чек');
        subText = parts.join(' · ');
      }
      const ariaAmount = t.currency ? M.formatForeign(t.fxAmount, t.currency) : fmt(t.amount);
      btn.setAttribute('aria-label', (isTransfer ? 'Изменить перевод: ' : 'Изменить операцию: ') +
        (isTransfer ? titleText : (t.type === 'income' ? 'доход, ' : 'расход, ') + titleText) +
        ', ' + ariaAmount + ', ' + t.date);

      const ic = document.createElement('span');
      ic.className = 'tx-icon';
      ic.style.setProperty('--cat-color', isTransfer ? 'var(--accent)' : categoryColor(t.type, t.category));
      ic.appendChild(iconEl(isTransfer ? 'swap' : categoryIconName(t.type, t.category)));

      const main = document.createElement('span');
      main.className = 'tx-main';
      const cat = document.createElement('span');
      cat.className = 'tx-cat';
      cat.textContent = titleText;
      main.appendChild(cat);
      if (subText) {
        const cm = document.createElement('span');
        cm.className = 'tx-comment';
        cm.textContent = subText;
        main.appendChild(cm);
      }

      const amt = document.createElement('span');
      amt.className = 'tx-amount ' + t.type;
      if (isTransfer) {
        amt.textContent = t.currency ? M.formatForeign(t.fxAmount, t.currency) : fmt(t.amount);
      } else {
        amt.textContent = (t.type === 'income' ? '+' : '') + fmt(t.type === 'income' ? t.amount : -t.amount);
      }

      btn.appendChild(ic);
      btn.appendChild(main);
      btn.appendChild(amt);
      ops.appendChild(btn);
    });
    if (win.more > 0) {
      const wrap = document.createElement('div');
      wrap.className = 'list-more-wrap';
      const note = document.createElement('span');
      note.className = 'list-more-note';
      note.setAttribute('aria-live', 'polite');
      note.textContent = 'Показано ' + win.shown + ' из ' + page.length;
      const moreBtn = document.createElement('button');
      moreBtn.type = 'button';
      moreBtn.className = 'btn';
      moreBtn.id = 'listMoreBtn';
      const step = Math.min(LIST_PAGE_SIZE, win.more);
      moreBtn.textContent = 'Показать ещё ' + step + ' ' + plural(step, ['операцию', 'операции', 'операций']);
      wrap.appendChild(note);
      wrap.appendChild(moreBtn);
      list.appendChild(wrap);
    }
  }

  // ============================ Регулярные платежи ============================

  function findRecurring(id) {
    return (state.data.recurring || []).find(function (r) { return r.id === id; }) || null;
  }

  function applyDueRecurring(silent) {
    const before = JSON.stringify(state.data.recurring || []);
    const res = M.applyRecurring(state.data, M.todayStr(), { now: Date.now() });
    const changed = JSON.stringify(res.data.recurring) !== before;
    if (res.added > 0 || changed) {
      state.data = res.data;
      persist();
      if (res.added > 0 && !silent) {
        toast('Регулярные платежи: добавлено ' + res.added + ' ' + plural(res.added, ['операция', 'операции', 'операций']));
      }
      renderAll();
      updateDataDialog();
    }
    return res.added;
  }

  function renderRecurring() {
    const box = $('recurringList');
    clear(box);
    const list = state.data.recurring || [];
    $('recurringEmpty').hidden = list.length > 0;
    list.forEach(function (r) {
      const isTransfer = r.type === 'transfer';
      const item = document.createElement('div');
      item.className = 'rec-item' + (r.active ? '' : ' is-off');

      const ic = document.createElement('span');
      ic.className = 'tx-icon';
      ic.style.setProperty('--cat-color', isTransfer ? '#38bdf8' : categoryColor(r.type, r.category));
      ic.appendChild(iconEl(isTransfer ? 'refresh' : categoryIconName(r.type, r.category)));

      const main = document.createElement('span');
      main.className = 'rec-main';
      const title = document.createElement('span');
      title.className = 'rec-title';
      title.textContent = (isTransfer ? 'Перевод' : r.category) + (r.comment ? ' · ' + r.comment : '');
      const sub = document.createElement('span');
      sub.className = 'rec-sub';
      // 0.7.32–0.7.34: валютный платёж/перевод — сумма в валюте, в подписи — примерная в рублях.
      const fxRec = !!r.currency;
      // 0.7.35: зачисление — словом, без второй стрелки (первая — между счетами).
      const toText = isTransfer && (r.toCurrency || r.toAmount)
        ? ' · зачислено ' + (r.toCurrency ? M.formatForeign(r.toAmount, r.toCurrency) : fmt(r.toAmount || r.amount))
        : '';
      sub.textContent = (r.day === 31 ? 'каждый месяц, в последний день' : 'каждый месяц, ' + r.day + '-го числа') +
        (isTransfer
          ? ' · ' + accountName(r.accountId || M.DEFAULT_ACCOUNT_ID) + ' → ' + accountName(r.toAccountId) + toText
          : (r.accountId ? ' · ' + accountName(r.accountId) : '')) +
        (fxRec ? ' · ≈ ' + fmt(r.amount) : '') +
        (!isTransfer && r.tags && r.tags.length ? ' · ' + r.tags.map(function (x) { return '#' + x; }).join(' ') : '') +
        (r.active ? '' : ' · выключен');
      main.appendChild(title);
      main.appendChild(sub);

      const amt = document.createElement('span');
      amt.className = 'rec-amount ' + r.type;
      amt.textContent = isTransfer
        ? (fxRec ? M.formatForeign(r.fxAmount, r.currency) : fmt(r.amount))
        : (fxRec
          ? (r.type === 'income' ? '+' : '−') + M.formatForeign(r.fxAmount, r.currency)
          : (r.type === 'income' ? '+' : '') + fmt(r.type === 'income' ? r.amount : -r.amount));

      const actions = document.createElement('span');
      actions.className = 'rec-actions';
      const toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'icon-btn ghost rec-act rec-toggle';
      toggle.dataset.action = 'toggle';
      toggle.dataset.id = r.id;
      toggle.setAttribute('role', 'switch');
      toggle.setAttribute('aria-checked', r.active ? 'true' : 'false');
      const recLabel = isTransfer ? 'перевод' : ('платёж «' + r.category + '»');
      toggle.setAttribute('aria-label', (r.active ? 'Выключить' : 'Включить') + ' регулярный ' + recLabel);
      toggle.title = r.active ? 'Выключить' : 'Включить';
      toggle.appendChild(iconEl(r.active ? 'check' : 'x'));
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'icon-btn ghost rec-act rec-delete';
      del.dataset.action = 'delete';
      del.dataset.id = r.id;
      del.setAttribute('aria-label', 'Удалить регулярный ' + recLabel);
      del.title = 'Удалить';
      del.appendChild(iconEl('trash'));
      actions.appendChild(toggle);
      actions.appendChild(del);

      item.appendChild(ic);
      item.appendChild(main);
      item.appendChild(amt);
      item.appendChild(actions);
      box.appendChild(item);
    });
    renderRecurringForecast();
  }

  function renderRecurringForecast() {
    const el = $('recForecast');
    if (!el) return;
    const f = M.recurringForecast(state.data, M.todayStr(), { days: 30 });
    if (!f.items.length) {
      el.hidden = true;
      el.textContent = '';
      return;
    }
    const to = f.to.slice(8, 10) + '.' + f.to.slice(5, 7) + '.' + f.to.slice(0, 4);
    const n = f.items.length;
    const parts = [];
    if (f.expense > 0) parts.push('расходы ' + fmt(f.expense));
    if (f.income > 0) parts.push('доходы +' + fmt(f.income));
    if (f.transfers > 0) parts.push('переводы: ' + f.transfers);
    const net = (f.net >= 0 ? '+' : '') + fmt(f.net);
    el.textContent = 'Ближайшие 30 дней (до ' + to + '): ' + n + ' ' +
      plural(n, ['платёж', 'платежа', 'платежей']) + ' · ' + parts.join(', ') +
      ' · сальдо ' + net;
    el.hidden = false;
  }

  function showRecError(msg) {
    const el = $('recError');
    el.textContent = msg || '';
    el.hidden = !msg;
  }

  function renderRecCatChips() {
    const box = $('recCatChips');
    clear(box);
    const list = M.listCategories(state.data, state.recType);
    if (state.recCategory && !list.some(function (c) { return c.key === state.recCategory; })) {
      list.push({ key: state.recCategory, icon: categoryIconName(state.recType, state.recCategory) });
    }
    list.forEach(function (c) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'cat-chip';
      b.dataset.category = c.key;
      b.setAttribute('aria-pressed', state.recCategory === c.key ? 'true' : 'false');
      b.appendChild(iconEl(c.icon));
      const label = document.createElement('span');
      label.textContent = c.key;
      b.appendChild(label);
      box.appendChild(b);
    });
  }

  function renderRecForm() {
    const segs = document.querySelectorAll('#recTypeSeg button');
    for (let i = 0; i < segs.length; i++) {
      segs[i].setAttribute('aria-pressed', segs[i].dataset.type === state.recType ? 'true' : 'false');
    }
    const isTransfer = state.recType === 'transfer';
    $('recAccountLabel').textContent = isTransfer ? 'Со счёта' : 'Счёт';
    $('recToWrap').hidden = !isTransfer;
    $('recCatsWrap').hidden = isTransfer;
    $('recTagsWrap').hidden = isTransfer;
    $('recNote').textContent = isTransfer
      ? 'Перевод будет добавляться автоматически каждый месяц в этот день (в коротких месяцах — в последний день). Деньги переходят между выбранными счетами; уже созданные переводы можно менять и удалять.'
      : 'Операция будет добавляться автоматически каждый месяц в этот день (в коротких месяцах — в последний день). Уже созданные операции остаются обычными — их можно менять и удалять.';
    // 0.7.32–0.7.34: доход/расход и переводы — на любых счетах (в валюте счёта).
    state.recAccount = fillAccountSelect($('recAccountSelect'), state.recAccount, {});
    if (isTransfer) {
      state.recToAccount = fillAccountSelect($('recToSelect'), state.recToAccount, {});
      // Получатель не должен совпадать с источником: подставляем другой активный счёт.
      if (state.recToAccount === state.recAccount) {
        const opts = $('recToSelect').options;
        for (let i = 0; i < opts.length; i++) {
          if (opts[i].value !== state.recAccount) { state.recToAccount = opts[i].value; $('recToSelect').value = state.recToAccount; break; }
        }
      }
    }
    // Валютный блок: сумма в валюте счёта (источника) и курс к рублю.
    const accCur = accountCurrencyById(state.recAccount);
    const fx = accCur !== M.BASE_CURRENCY;
    $('recFxBlock').hidden = !fx;
    $('recAmountLabel').textContent = isTransfer ? 'Сумма списания, ' + currencyUnit(accCur) : (fx ? 'Сумма в ' + accCur : 'Сумма');
    $('recAmountCur').textContent = currencyUnit(accCur);
    if (fx) {
      $('recRateUnit').textContent = accCur;
      const rateInput = $('recRateInput');
      if (recFxShown !== accCur) {
        const saved = rateOf(accCur);
        rateInput.value = saved ? M.formatRate(saved) : '';
        recFxShown = accCur;
      } else if (!rateInput.value.trim()) {
        const saved = rateOf(accCur);
        if (saved) rateInput.value = M.formatRate(saved);
      }
    } else if (recFxShown !== '') {
      $('recRateInput').value = '';
      recFxShown = '';
    }
    renderRecFxHint();
    renderRecToAmount();
    renderRecCatChips();
  }

  /** 0.7.32: подсказка «в рублях» в форме регулярного платежа на валютном счёте. */
  function renderRecFxHint() {
    const hint = $('recFxHint');
    if (!hint) return;
    const accCur = accountCurrencyById(state.recAccount);
    if (accCur === M.BASE_CURRENCY) { hint.textContent = ''; return; }
    const fxAmt = M.parseAmountToKopecks($('recAmountInput').value);
    const pr = M.parseRateInput($('recRateInput').value);
    if (fxAmt === null || !pr.ok) { hint.textContent = 'Введите сумму и курс.'; return; }
    const conv = M.convertFx(fxAmt, pr.rate);
    hint.textContent = conv !== null && conv > 0 ? 'В рублях: ≈ ' + fmt(conv) : 'Проверьте сумму и курс.';
  }

  /** 0.7.34: сумма зачисления кросс-валютного регулярного перевода (как в форме операции). */
  function suggestRecToAmount(fromCur, toCur) {
    const amt = M.parseAmountToKopecks($('recAmountInput').value);
    if (amt === null || amt <= 0) return null;
    let rub = amt;
    if (fromCur !== M.BASE_CURRENCY) {
      const pr = M.parseRateInput($('recRateInput').value);
      if (!pr.ok) return null;
      rub = M.convertFx(amt, pr.rate);
      if (rub === null || rub <= 0) return null;
      if (toCur === M.BASE_CURRENCY) return rub;
      const r = rateOf(toCur);
      return r ? convertRubToFx(rub, r) : null;
    }
    if (toCur === M.BASE_CURRENCY) return amt;
    const r = rateOf(toCur);
    return r ? convertRubToFx(amt, r) : null;
  }

  function renderRecToAmount() {
    const block = $('recToAmountBlock');
    if (!block) return;
    const isTransfer = state.recType === 'transfer';
    if (!isTransfer) { block.hidden = true; return; }
    const fromCur = accountCurrencyById(state.recAccount);
    const toCur = accountCurrencyById(state.recToAccount);
    const cross = fromCur !== toCur;
    block.hidden = !cross;
    if (!cross) return;
    $('recToAmountLabel').textContent = 'Сумма зачисления, ' + currencyUnit(toCur);
    $('recToAmountCur').textContent = currencyUnit(toCur);
    const inp = $('recToAmountInput');
    const hint = $('recToAmountHint');
    let suggested = false;
    if (inp && !recToTouched) {
      const s = suggestRecToAmount(fromCur, toCur);
      if (s !== null && s > 0) { inp.value = formatAmountForInput(s); suggested = true; }
      else inp.value = '';
    }
    if (hint) {
      if (suggested) hint.textContent = 'Подставлено по сохранённому курсу — можно изменить.';
      else if (recToTouched) hint.textContent = 'Сумма зачисления — в валюте счёта получателя.';
      else hint.textContent = 'Сколько зачислится на счёт получателя: укажите сумму или задайте курс в «Курсы валют».';
    }
  }

  function setRecType(type) {
    if (type !== 'income' && type !== 'expense' && type !== 'transfer') return;
    state.recType = type;
    recToTouched = false;
    if (type !== 'transfer') {
      const list = M.listCategories(state.data, type);
      const has = list.some(function (c) { return c.key === state.recCategory; });
      if (!has) state.recCategory = list.length ? list[0].key : '';
    }
    renderRecForm();
  }

  function fillRecDays() {
    const sel = $('recDaySelect');
    clear(sel);
    for (let d = 1; d <= 31; d++) {
      const o = document.createElement('option');
      o.value = String(d);
      o.textContent = d + (d === 31 ? ' (в коротких месяцах — последний день)' : '');
      sel.appendChild(o);
    }
  }

  function openRecDialog() {
    if (!$('recDaySelect').options.length) fillRecDays();
    state.recType = 'expense';
    const cats = M.listCategories(state.data, 'expense');
    state.recCategory = cats.length ? cats[0].key : '';
    state.recAccount = lastUsedAccountId();
    state.recToAccount = '';
    $('recAmountInput').value = '';
    $('recRateInput').value = '';
    $('recToAmountInput').value = '';
    recFxShown = '';
    recToTouched = false;
    $('recCommentInput').value = '';
    $('recTagsInput').value = '';
    $('recDaySelect').value = String(new Date().getDate());
    showRecError('');
    renderRecForm();
    openDialog($('recDialog'), $('recAmountInput'));
  }

  function saveRec(e) {
    e.preventDefault();
    const isTransfer = state.recType === 'transfer';
    const input = {
      type: state.recType,
      category: state.recCategory,
      comment: $('recCommentInput').value,
      tags: $('recTagsInput').value,
      day: Number($('recDaySelect').value),
      accountId: state.recAccount,
      toAccountId: state.recToAccount
    };
    // 0.7.32–0.7.34: на валютном счёте сумма — в валюте счёта, плюс курс к рублю;
    // у кросс-валютного перевода — ещё сумма зачисления (и её валюта).
    const accCur = accountCurrencyById(state.recAccount);
    if (accCur !== M.BASE_CURRENCY) {
      input.currency = accCur;
      input.fxAmount = $('recAmountInput').value;
      const pr = M.parseRateInput($('recRateInput').value);
      if (!pr.ok) {
        showRecError(errorText('rate'));
        $('recRateInput').focus();
        return;
      }
      input.rate = pr.rate;
    } else {
      input.amount = $('recAmountInput').value;
    }
    if (isTransfer) {
      const toCur = accountCurrencyById(state.recToAccount);
      if (accCur !== toCur) {
        input.toAmount = $('recToAmountInput').value;
        if (toCur !== M.BASE_CURRENCY) input.toCurrency = toCur;
      }
    }
    const res = M.addRecurring(state.data, input, { now: Date.now(), today: M.todayStr() });
    if (!res.ok) {
      showRecError(errorText(res.error));
      if (res.error === 'amount' || res.error === 'fxAmount') $('recAmountInput').focus();
      else if (res.error === 'rate') $('recRateInput').focus();
      else if (res.error === 'toAmount' || res.error === 'toCurrency') $('recToAmountInput').focus();
      else if (res.error === 'tags') $('recTagsInput').focus();
      else if (res.error === 'toAccount' || res.error === 'accountCurrency') {
        (state.recType === 'transfer' ? $('recToSelect') : $('recAccountSelect')).focus();
      }
      return;
    }
    state.data = res.data;
    persist();
    closeDialog($('recDialog'));
    const added = applyDueRecurring(true);
    renderAll();
    updateDataDialog();
    toast('Регулярный платёж добавлен' + (added ? ' — операций добавлено: ' + added : ''));
  }

  function toggleRecurring(id) {
    const r = findRecurring(id);
    if (!r) return;
    const res = M.editRecurring(state.data, id, { active: !r.active }, { now: Date.now() });
    if (!res.ok) { toast('Не удалось изменить регулярный платёж', 'error'); return; }
    state.data = res.data;
    persist();
    const added = res.recurring.active ? applyDueRecurring(true) : 0;
    renderAll();
    updateDataDialog();
    toast(res.recurring.active
      ? ('Регулярный платёж включён' + (added ? ' — добавлено операций: ' + added : ''))
      : 'Регулярный платёж выключен');
  }

  function deleteRecurring(id) {
    const r = findRecurring(id);
    if (!r) return;
    const what = r.type === 'transfer'
      ? '«Перевод» ' + accountName(r.accountId || M.DEFAULT_ACCOUNT_ID) + ' → ' + accountName(r.toAccountId)
      : '«' + r.category + '»';
    const label = what + ' на ' + (r.currency ? M.formatForeign(r.fxAmount, r.currency) : fmt(r.amount)) + ' (' + r.day + '-го числа)';
    if (!window.confirm('Удалить регулярный платёж ' + label + '? Уже созданные операции останутся.')) return;
    const res = M.removeRecurring(state.data, id);
    if (!res.ok) { toast('Не удалось удалить регулярный платёж', 'error'); return; }
    state.data = res.data;
    persist();
    renderAll();
    updateDataDialog();
    toast('Регулярный платёж удалён');
  }

  // ============================ Бюджеты и цели (0.3.0) ============================

  function findBudget(id) {
    return (state.data.budgets || []).find(function (b) { return b.id === id; }) || null;
  }

  function findGoal(id) {
    return (state.data.goals || []).find(function (g) { return g.id === id; }) || null;
  }

  function findDebt(id) {
    return (state.data.debts || []).find(function (d) { return d.id === id; }) || null;
  }

  function renderBudgets() {
    const box = $('budgetList');
    clear(box);
    const list = state.data.budgets || [];
    $('budgetEmpty').hidden = list.length > 0;
    const statuses = M.budgetStatus(state.data, state.view);
    statuses.forEach(function (b) {
      const item = document.createElement('div');
      item.className = 'budget-item' + (b.over ? ' is-over' : '');

      const head = document.createElement('div');
      head.className = 'budget-head';
      const cat = document.createElement('span');
      cat.className = 'budget-cat';
      const ic = document.createElement('span');
      ic.className = 'tx-icon';
      ic.style.setProperty('--cat-color', categoryColor('expense', b.category));
      ic.appendChild(iconEl(categoryIconName('expense', b.category)));
      const catName = document.createElement('span');
      catName.textContent = b.category;
      cat.appendChild(ic);
      cat.appendChild(catName);
      const nums = document.createElement('span');
      nums.className = 'budget-nums';
      nums.textContent = fmt(b.spent) + ' из ' + fmt(b.limit);
      head.appendChild(cat);
      head.appendChild(nums);

      const bar = document.createElement('div');
      bar.className = 'bar';
      bar.setAttribute('role', 'progressbar');
      bar.setAttribute('aria-label', 'Бюджет: ' + b.category);
      bar.setAttribute('aria-valuemin', '0');
      bar.setAttribute('aria-valuemax', '100');
      bar.setAttribute('aria-valuenow', String(Math.min(100, Math.round(b.share * 100))));
      const fill = document.createElement('span');
      fill.className = 'bar-fill';
      fill.style.width = Math.min(100, Math.round(b.share * 100)) + '%';
      bar.appendChild(fill);

      const foot = document.createElement('div');
      foot.className = 'budget-foot';
      const left = document.createElement('span');
      left.className = 'budget-left';
      if (b.over) left.textContent = 'Превышен на ' + fmt(b.spent - b.limit);
      else left.textContent = 'Осталось ' + fmt(b.left) + ' · ' + Math.round(b.share * 100) + '%';
      const actions = document.createElement('span');
      actions.className = 'budget-actions';
      const edit = document.createElement('button');
      edit.type = 'button';
      edit.className = 'icon-btn ghost budget-act';
      edit.dataset.action = 'edit';
      edit.dataset.id = b.id;
      edit.setAttribute('aria-label', 'Изменить бюджет ' + b.category);
      edit.title = 'Изменить';
      edit.appendChild(iconEl('edit'));
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'icon-btn ghost budget-act';
      del.dataset.action = 'delete';
      del.dataset.id = b.id;
      del.setAttribute('aria-label', 'Удалить бюджет ' + b.category);
      del.title = 'Удалить';
      del.appendChild(iconEl('trash'));
      actions.appendChild(edit);
      actions.appendChild(del);
      foot.appendChild(left);
      foot.appendChild(actions);

      item.appendChild(head);
      item.appendChild(bar);
      item.appendChild(foot);
      box.appendChild(item);
    });
  }

  function formatRuDate(dateStr) {
    if (!dateStr) return '';
    return dateStr.slice(8, 10) + '.' + dateStr.slice(5, 7) + '.' + dateStr.slice(0, 4);
  }

  function renderGoals() {
    const box = $('goalList');
    clear(box);
    const list = state.data.goals || [];
    $('goalEmpty').hidden = list.length > 0;
    const statuses = M.goalStatus(state.data, M.todayStr());
    statuses.forEach(function (g) {
      const item = document.createElement('div');
      item.className = 'goal-item' + (g.done ? ' is-done' : (g.overdue ? ' is-overdue' : ''));

      const head = document.createElement('div');
      head.className = 'goal-head';
      const title = document.createElement('span');
      title.className = 'goal-title';
      title.textContent = g.title;
      const nums = document.createElement('span');
      nums.className = 'goal-nums';
      nums.textContent = fmt(g.saved) + ' из ' + fmt(g.target);
      head.appendChild(title);
      head.appendChild(nums);

      const bar = document.createElement('div');
      bar.className = 'bar';
      bar.setAttribute('role', 'progressbar');
      bar.setAttribute('aria-label', 'Цель: ' + g.title);
      bar.setAttribute('aria-valuemin', '0');
      bar.setAttribute('aria-valuemax', '100');
      bar.setAttribute('aria-valuenow', String(Math.min(100, Math.round(g.share * 100))));
      const fill = document.createElement('span');
      fill.className = 'bar-fill';
      fill.style.width = Math.min(100, Math.round(g.share * 100)) + '%';
      bar.appendChild(fill);

      const foot = document.createElement('div');
      foot.className = 'goal-foot';
      const left = document.createElement('span');
      left.className = 'goal-left';
      let text;
      if (g.done) text = 'Цель достигнута';
      else text = 'Осталось ' + fmt(g.left);
      if (!g.done && g.deadline) {
        text += ' · до ' + formatRuDate(g.deadline);
        if (g.overdue) text += ' (срок истёк)';
        else if (g.daysLeft === 0) text += ' (сегодня)';
        else if (g.daysLeft !== null) text += ' (' + g.daysLeft + ' ' + plural(g.daysLeft, ['день', 'дня', 'дней']) + ')';
      } else if (g.done && g.deadline) {
        text += ' · срок ' + formatRuDate(g.deadline);
      }
      left.textContent = text;

      const actions = document.createElement('span');
      actions.className = 'goal-actions';
      const edit = document.createElement('button');
      edit.type = 'button';
      edit.className = 'icon-btn ghost goal-act';
      edit.dataset.action = 'edit';
      edit.dataset.id = g.id;
      edit.setAttribute('aria-label', 'Изменить цель ' + g.title);
      edit.title = 'Изменить';
      edit.appendChild(iconEl('edit'));
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'icon-btn ghost goal-act';
      del.dataset.action = 'delete';
      del.dataset.id = g.id;
      del.setAttribute('aria-label', 'Удалить цель ' + g.title);
      del.title = 'Удалить';
      del.appendChild(iconEl('trash'));
      actions.appendChild(edit);
      actions.appendChild(del);
      foot.appendChild(left);
      foot.appendChild(actions);

      item.appendChild(head);
      item.appendChild(bar);
      item.appendChild(foot);
      box.appendChild(item);
    });
  }

  // ============================ Свои категории (0.3.0) ============================

  function showCatError(msg) {
    const el = $('catError');
    el.textContent = msg || '';
    el.hidden = !msg;
  }

  function hasCustomStyle(category) {
    const map = state.data.categoryStyles && state.data.categoryStyles[state.catDialogType];
    if (!map || !category) return false;
    const low = category.toLowerCase();
    const key = Object.keys(map).find(function (k) { return k.toLowerCase() === low; });
    return !!(key && map[key] && (map[key].icon || map[key].color));
  }

  /** Панель «Оформление» или «Подкатегории» под выбранной категорией. */
  function buildCatPanel(category) {
    const mode = state.catManage.mode;
    const panel = document.createElement('div');
    panel.className = 'cat-panel';
    const head = document.createElement('div');
    head.className = 'cat-panel-head';
    const title = document.createElement('span');
    title.className = 'cat-panel-title';
    title.textContent = (mode === 'style' ? 'Оформление: ' : 'Подкатегории: ') + category;
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'icon-btn ghost cat-panel-close';
    close.dataset.action = 'close-panel';
    close.setAttribute('aria-label', 'Закрыть панель');
    close.title = 'Закрыть';
    close.appendChild(iconEl('x'));
    head.appendChild(title);
    head.appendChild(close);
    panel.appendChild(head);

    if (mode === 'style') {
      const st = catStyle(state.catDialogType, category);
      const grid = document.createElement('div');
      grid.className = 'cat-icon-grid';
      grid.setAttribute('role', 'group');
      grid.setAttribute('aria-label', 'Иконка категории');
      M.CATEGORY_ICONS.forEach(function (iconName) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'cat-icon-btn';
        b.dataset.action = 'pick-icon';
        b.dataset.category = category;
        b.dataset.icon = iconName;
        b.setAttribute('aria-pressed', st.icon === iconName ? 'true' : 'false');
        b.setAttribute('aria-label', 'Иконка ' + iconName);
        b.title = iconName;
        b.appendChild(iconEl(iconName));
        grid.appendChild(b);
      });
      panel.appendChild(grid);

      const pal = document.createElement('div');
      pal.className = 'cat-palette';
      pal.setAttribute('role', 'group');
      pal.setAttribute('aria-label', 'Цвет категории');
      CAT_COLORS.forEach(function (color) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'cat-color-btn';
        b.dataset.action = 'pick-color';
        b.dataset.category = category;
        b.dataset.color = color;
        // backgroundColor, а не background: шорткат сбросил бы background-clip
        // из CSS (на мобильной ширине кружок цвета — content-box внутри 44×44).
        b.style.backgroundColor = color;
        b.setAttribute('aria-pressed', st.color === color ? 'true' : 'false');
        b.setAttribute('aria-label', 'Цвет ' + color);
        b.title = color;
        pal.appendChild(b);
      });
      const auto = document.createElement('button');
      auto.type = 'button';
      auto.className = 'cat-color-auto';
      auto.dataset.action = 'pick-color';
      auto.dataset.category = category;
      auto.dataset.color = 'auto';
      auto.textContent = 'Авто';
      auto.setAttribute('aria-pressed', st.color ? 'false' : 'true');
      auto.title = 'Цвет по умолчанию';
      pal.appendChild(auto);
      panel.appendChild(pal);

      const reset = document.createElement('button');
      reset.type = 'button';
      reset.className = 'btn cat-style-reset';
      reset.dataset.action = 'reset-style';
      reset.dataset.category = category;
      reset.textContent = 'Сброс';
      reset.title = 'Вернуть стандартные иконку и цвет';
      reset.disabled = !hasCustomStyle(category);
      panel.appendChild(reset);
    } else {
      const subs = M.listSubcategories(state.data, state.catDialogType, category);
      const chips = document.createElement('div');
      chips.className = 'cat-sub-chips';
      if (!subs.length) {
        const none = document.createElement('span');
        none.className = 'note note-sm';
        none.textContent = 'Подкатегорий пока нет.';
        chips.appendChild(none);
      } else {
        subs.forEach(function (sub) {
          const chip = document.createElement('span');
          chip.className = 'cat-sub-chip';
          const txt = document.createElement('span');
          txt.textContent = sub;
          const x = document.createElement('button');
          x.type = 'button';
          x.className = 'cat-sub-del';
          x.dataset.action = 'del-sub';
          x.dataset.category = category;
          x.dataset.sub = sub;
          x.setAttribute('aria-label', 'Удалить подкатегорию ' + sub);
          x.title = 'Удалить';
          x.appendChild(iconEl('x'));
          chip.appendChild(txt);
          chip.appendChild(x);
          chips.appendChild(chip);
        });
      }
      panel.appendChild(chips);

      const form = document.createElement('form');
      form.className = 'cat-add cat-sub-add';
      form.noValidate = true;
      const input = document.createElement('input');
      input.type = 'text';
      input.id = 'catSubInput';
      input.className = 'field';
      input.maxLength = M.MAX_SUBCATEGORY_LEN;
      input.placeholder = 'Новая подкатегория';
      input.autocomplete = 'off';
      input.setAttribute('aria-label', 'Название новой подкатегории');
      input.addEventListener('input', function () { if (!$('catError').hidden) showCatError(''); });
      const addBtn = document.createElement('button');
      addBtn.type = 'submit';
      addBtn.className = 'btn btn-primary';
      addBtn.textContent = 'Добавить';
      form.appendChild(input);
      form.appendChild(addBtn);
      form.addEventListener('submit', function (e) {
        e.preventDefault();
        const res = M.addSubcategory(state.data, state.catDialogType, category, input.value);
        if (!res.ok) {
          let msg = 'Введите название подкатегории (до ' + M.MAX_SUBCATEGORY_LEN + ' символов).';
          if (res.error === 'duplicate') msg = 'Такая подкатегория уже есть.';
          else if (res.error === 'limit') msg = 'Достигнут предел: не больше ' + M.MAX_SUBCATEGORIES_PER_CAT + ' подкатегорий у категории.';
          else if (res.error === 'category') msg = 'Категория не найдена.';
          showCatError(msg);
          try { input.focus(); } catch (err) { /* фокус не критичен */ }
          return;
        }
        state.data = res.data;
        persist();
        showCatError('');
        renderCatManager();
        updateDataDialog();
        const next = $('catSubInput');
        if (next) { try { next.focus(); } catch (err) { /* фокус не критичен */ } }
        toast('Подкатегория добавлена');
      });
      panel.appendChild(form);
    }
    return panel;
  }

  function renderCatManager() {
    const segs = document.querySelectorAll('#catTypeSeg button');
    for (let i = 0; i < segs.length; i++) {
      const active = segs[i].dataset.type === state.catDialogType;
      segs[i].setAttribute('aria-pressed', active ? 'true' : 'false');
    }
    const box = $('catList');
    clear(box);
    const list = M.listCategories(state.data, state.catDialogType);
    list.forEach(function (c) {
      const row = document.createElement('div');
      row.className = 'cat-manage-item';
      const ic = document.createElement('span');
      ic.className = 'tx-icon';
      ic.style.setProperty('--cat-color', categoryColor(state.catDialogType, c.key));
      ic.appendChild(iconEl(c.icon));
      const name = document.createElement('span');
      name.className = 'cat-manage-name';
      name.textContent = c.key;

      const styleBtn = document.createElement('button');
      styleBtn.type = 'button';
      styleBtn.className = 'icon-btn ghost cat-manage-act';
      styleBtn.dataset.action = 'style';
      styleBtn.dataset.category = c.key;
      styleBtn.setAttribute('aria-pressed', state.catManage && state.catManage.category === c.key && state.catManage.mode === 'style' ? 'true' : 'false');
      styleBtn.setAttribute('aria-label', 'Оформление категории ' + c.key);
      styleBtn.title = 'Оформление';
      styleBtn.appendChild(iconEl('edit'));

      const subsCount = M.listSubcategories(state.data, state.catDialogType, c.key).length;
      const subBtn = document.createElement('button');
      subBtn.type = 'button';
      subBtn.className = 'icon-btn ghost cat-manage-act';
      subBtn.dataset.action = 'subs';
      subBtn.dataset.category = c.key;
      subBtn.setAttribute('aria-pressed', state.catManage && state.catManage.category === c.key && state.catManage.mode === 'subs' ? 'true' : 'false');
      subBtn.setAttribute('aria-label', 'Подкатегории категории ' + c.key + (subsCount ? ' (' + subsCount + ')' : ''));
      subBtn.title = subsCount ? 'Подкатегории (' + subsCount + ')' : 'Подкатегории';
      subBtn.appendChild(iconEl('tag'));

      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'icon-btn ghost cat-manage-act cat-manage-del';
      del.dataset.action = 'delete';
      del.dataset.category = c.key;
      del.disabled = list.length <= 1;
      del.setAttribute('aria-label', 'Удалить категорию ' + c.key);
      del.title = list.length <= 1 ? 'Должна остаться хотя бы одна категория' : 'Удалить';
      del.appendChild(iconEl('trash'));

      row.appendChild(ic);
      row.appendChild(name);
      row.appendChild(styleBtn);
      row.appendChild(subBtn);
      row.appendChild(del);
      box.appendChild(row);
    });
    const panelBox = $('catPanel');
    if (panelBox) {
      clear(panelBox);
      const openKey = state.catManage && list.some(function (c) { return c.key === state.catManage.category; })
        ? state.catManage.category : null;
      if (openKey) {
        panelBox.hidden = false;
        panelBox.appendChild(buildCatPanel(openKey));
      } else {
        panelBox.hidden = true;
        state.catManage = null;
      }
    }
    $('catResetBtn').disabled = !state.data.categories && !state.data.subcategories;
  }

  /** Если категория удалена/переименована в списке, выбираем первую доступную. */
  function syncOpenCatForms() {
    if ($('txDialog').open) {
      const list = M.listCategories(state.data, state.formType);
      if (!list.some(function (c) { return c.key === state.formCategory; })) {
        // Категории больше нет — выбираем первую доступную, старая подкатегория не подходит.
        state.formCategory = list.length ? list[0].key : '';
        state.formSubcategory = '';
      }
      // Если категория осталась, подкатегорию не трогаем: у операции при правке
      // может храниться подкатегория, которой уже нет в списке (она показывается
      // выбранной, пока пользователь сам не поменяет категорию/значение).
      if (splitActive()) refreshSplitCategories();
      renderForm();
    }
    if ($('recDialog').open) {
      const list = M.listCategories(state.data, state.recType);
      if (!list.some(function (c) { return c.key === state.recCategory; })) {
        state.recCategory = list.length ? list[0].key : '';
      }
      renderRecForm();
    }
    if ($('budgetDialog').open) {
      const list = M.listCategories(state.data, 'expense');
      if (!list.some(function (c) { return c.key === state.formBudgetCategory; })) {
        state.formBudgetCategory = list.length ? list[0].key : '';
      }
      renderBudgetCats();
    }
    if ($('planDialog').open) {
      const list = M.listCategories(state.data, state.planType);
      if (!list.some(function (c) { return c.key === state.planCategory; })) {
        state.planCategory = list.length ? list[0].key : '';
      }
      renderPlanForm();
    }
  }

  function openCatDialog(type, from) {
    state.catDialogType = (type === 'income' || type === 'expense') ? type : 'expense';
    state.catDialogFrom = from || null;
    state.catManage = null;
    $('catNewInput').value = '';
    showCatError('');
    renderCatManager();
    openDialog($('catDialog'), $('catNewInput'));
  }

  function closeCatDialog() {
    state.catManage = null;
    closeDialog($('catDialog'));
    syncOpenCatForms();
    renderAll();
  }

  function toggleCatPanel(category, mode) {
    if (state.catManage && state.catManage.category === category && state.catManage.mode === mode) {
      state.catManage = null;
    } else {
      state.catManage = { category: category, mode: mode };
    }
    showCatError('');
    renderCatManager();
    const panel = document.querySelector('#catPanel .cat-panel');
    if (panel && panel.scrollIntoView) {
      try { panel.scrollIntoView({ block: 'nearest' }); } catch (e) { /* прокрутка не критична */ }
    }
    if (state.catManage && mode === 'subs') {
      const inp = $('catSubInput');
      if (inp) { try { inp.focus(); } catch (e) { /* фокус не критичен */ } }
    }
  }

  function applyCategoryStyle(category, patch) {
    const res = M.setCategoryStyle(state.data, state.catDialogType, category, patch);
    if (!res.ok) {
      let msg = 'Не удалось изменить оформление категории.';
      if (res.error === 'category') msg = 'Категория не найдена.';
      else if (res.error === 'icon') msg = 'Такая иконка недоступна.';
      else if (res.error === 'color') msg = 'Некорректный цвет.';
      showCatError(msg);
      return;
    }
    state.data = res.data;
    persist();
    showCatError('');
    renderCatManager();
    updateDataDialog();
  }

  function removeCatSub(category, name) {
    const res = M.removeSubcategory(state.data, state.catDialogType, category, name);
    if (!res.ok) {
      let msg = 'Не удалось удалить подкатегорию.';
      if (res.error === 'not_found') msg = 'Подкатегория не найдена.';
      else if (res.error === 'category') msg = 'Категория не найдена.';
      showCatError(msg);
      return;
    }
    state.data = res.data;
    persist();
    showCatError('');
    renderCatManager();
    updateDataDialog();
    toast('Подкатегория «' + res.removed + '» удалена');
  }

  function submitNewCategory(e) {
    e.preventDefault();
    const res = M.addCategory(state.data, state.catDialogType, $('catNewInput').value);
    if (!res.ok) {
      let msg = 'Введите название категории (до 60 символов).';
      if (res.error === 'duplicate') msg = 'Такая категория уже есть.';
      else if (res.error === 'limit') msg = 'Достигнут предел: не больше ' + M.MAX_CATEGORIES + ' категорий.';
      showCatError(msg);
      $('catNewInput').focus();
      return;
    }
    state.data = res.data;
    persist();
    $('catNewInput').value = '';
    showCatError('');
    // Новая категория сразу выбирается в той форме, из которой открыли список.
    if (state.catDialogFrom === 'tx' && state.formType === state.catDialogType) {
      state.formCategory = res.category.key;
      state.formSubcategory = '';
    } else if (state.catDialogFrom === 'rec' && state.recType === state.catDialogType) {
      state.recCategory = res.category.key;
    } else if (state.catDialogFrom === 'budget' && state.catDialogType === 'expense') {
      state.formBudgetCategory = res.category.key;
    } else if (state.catDialogFrom === 'plan' && state.planType === state.catDialogType) {
      state.planCategory = res.category.key;
    }
    syncOpenCatForms();
    renderCatManager();
    updateDataDialog();
    toast('Категория добавлена');
    $('catNewInput').focus();
  }

  function removeCategoryByName(name) {
    const res = M.removeCategory(state.data, state.catDialogType, name);
    if (!res.ok) {
      if (res.error === 'last') showCatError('Должна остаться хотя бы одна категория.');
      else if (res.error === 'not_found') showCatError('Категория не найдена.');
      else showCatError('Не удалось удалить категорию.');
      return;
    }
    if (state.catManage && state.catManage.category === name) state.catManage = null;
    state.data = res.data;
    persist();
    showCatError('');
    syncOpenCatForms();
    renderCatManager();
    updateDataDialog();
    toast('Категория «' + res.removed + '» удалена');
  }

  function resetCategories() {
    if (!state.data.categories && !state.data.subcategories) return;
    if (!window.confirm('Вернуть стандартный список категорий? Добавленные вами категории и подкатегории будут удалены (оформление категорий сохранится).')) return;
    const res = M.resetCategories(state.data);
    if (!res.ok) { showCatError('Не удалось вернуть стандартные категории.'); return; }
    state.catManage = null;
    state.data = res.data;
    persist();
    showCatError('');
    syncOpenCatForms();
    renderCatManager();
    updateDataDialog();
    toast('Возвращены стандартные категории');
  }

  function setCatDialogType(type) {
    if (type !== 'income' && type !== 'expense') return;
    state.catDialogType = type;
    state.catManage = null;
    $('catNewInput').value = '';
    showCatError('');
    renderCatManager();
  }

  function renderBudgetCats() {
    const box = $('budgetCatChips');
    clear(box);
    const list = M.listCategories(state.data, 'expense');
    if (state.formBudgetCategory && !list.some(function (c) { return c.key === state.formBudgetCategory; })) {
      list.push({ key: state.formBudgetCategory, icon: categoryIconName('expense', state.formBudgetCategory) });
    }
    list.forEach(function (c) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'cat-chip';
      b.dataset.category = c.key;
      b.setAttribute('aria-pressed', state.formBudgetCategory === c.key ? 'true' : 'false');
      b.appendChild(iconEl(c.icon));
      const label = document.createElement('span');
      label.textContent = c.key;
      b.appendChild(label);
      box.appendChild(b);
    });
  }

  function showBudgetError(msg) {
    const el = $('budgetError');
    el.textContent = msg || '';
    el.hidden = !msg;
  }

  function showGoalError(msg) {
    const el = $('goalError');
    el.textContent = msg || '';
    el.hidden = !msg;
  }

  function budgetErrorText(code) {
    if (code === 'amount') return 'Введите лимит больше 0. Формат: 5000 или 5000,50.';
    if (code === 'category') return 'Выберите категорию расходов.';
    if (code === 'duplicate') return 'Бюджет для этой категории уже есть — измените существующий.';
    return 'Не удалось сохранить бюджет.';
  }

  function goalErrorText(code) {
    if (code === 'title') return 'Введите название цели (до 60 символов).';
    if (code === 'target') return 'Введите сумму цели больше 0. Формат: 100000 или 100000,50.';
    if (code === 'saved') return 'Накоплено должно быть суммой от 0 (формат: 25000 или 25000,50).';
    if (code === 'deadline') return 'Укажите корректную дату срока или оставьте поле пустым.';
    return 'Не удалось сохранить цель.';
  }

  function openBudgetDialog(id) {
    const b = id ? findBudget(id) : null;
    if (id && !b) return;
    state.budgetEditingId = b ? b.id : null;
    const used = (state.data.budgets || []).map(function (x) { return x.category; });
    const cats = M.listCategories(state.data, 'expense');
    if (b) state.formBudgetCategory = b.category;
    else {
      const free = cats.find(function (c) { return used.indexOf(c.key) === -1; });
      state.formBudgetCategory = free ? free.key : (cats.length ? cats[0].key : '');
    }
    $('budgetDialogTitle').textContent = b ? 'Изменить бюджет' : 'Бюджет на месяц';
    $('budgetAmountInput').value = b ? formatAmountForInput(b.limit) : '';
    showBudgetError('');
    renderBudgetCats();
    openDialog($('budgetDialog'), $('budgetAmountInput'));
  }

  function saveBudget(e) {
    e.preventDefault();
    const input = { category: state.formBudgetCategory, limit: $('budgetAmountInput').value };
    const res = state.budgetEditingId
      ? M.editBudget(state.data, state.budgetEditingId, input, { now: Date.now() })
      : M.addBudget(state.data, input, { now: Date.now() });
    if (!res.ok) {
      showBudgetError(budgetErrorText(res.error));
      $('budgetAmountInput').focus();
      return;
    }
    state.data = res.data;
    persist();
    closeDialog($('budgetDialog'));
    renderAll();
    updateDataDialog();
    toast(state.budgetEditingId ? 'Бюджет изменён' : 'Бюджет добавлен');
  }

  function deleteBudget(id) {
    const b = findBudget(id);
    if (!b) return;
    if (!window.confirm('Удалить бюджет «' + b.category + '» на ' + fmt(b.limit) + '?')) return;
    const res = M.removeBudget(state.data, id);
    if (!res.ok) { toast('Не удалось удалить бюджет', 'error'); return; }
    state.data = res.data;
    persist();
    renderAll();
    updateDataDialog();
    toast('Бюджет удалён');
  }

  function openGoalDialog(id) {
    const g = id ? findGoal(id) : null;
    if (id && !g) return;
    state.goalEditingId = g ? g.id : null;
    $('goalDialogTitle').textContent = g ? 'Изменить цель' : 'Цель накопления';
    $('goalTitleInput').value = g ? g.title : '';
    $('goalTargetInput').value = g ? formatAmountForInput(g.target) : '';
    $('goalSavedInput').value = g ? formatAmountForInput(g.saved) : '';
    $('goalDeadlineInput').value = g ? (g.deadline || '') : '';
    showGoalError('');
    openDialog($('goalDialog'), $('goalTitleInput'));
  }

  function saveGoal(e) {
    e.preventDefault();
    const savedRaw = $('goalSavedInput').value.trim();
    const input = {
      title: $('goalTitleInput').value,
      target: $('goalTargetInput').value,
      saved: savedRaw === '' ? '0' : savedRaw,
      deadline: $('goalDeadlineInput').value
    };
    const res = state.goalEditingId
      ? M.editGoal(state.data, state.goalEditingId, input, { now: Date.now() })
      : M.addGoal(state.data, input, { now: Date.now() });
    if (!res.ok) {
      showGoalError(goalErrorText(res.error));
      if (res.error === 'title') $('goalTitleInput').focus();
      else if (res.error === 'target') $('goalTargetInput').focus();
      else if (res.error === 'saved') $('goalSavedInput').focus();
      else if (res.error === 'deadline') $('goalDeadlineInput').focus();
      else $('goalTitleInput').focus();
      return;
    }
    state.data = res.data;
    persist();
    closeDialog($('goalDialog'));
    renderAll();
    updateDataDialog();
    toast(state.goalEditingId ? 'Цель изменена' : 'Цель добавлена');
  }

  function deleteGoal(id) {
    const g = findGoal(id);
    if (!g) return;
    if (!window.confirm('Удалить цель «' + g.title + '»?')) return;
    const res = M.removeGoal(state.data, id);
    if (!res.ok) { toast('Не удалось удалить цель', 'error'); return; }
    state.data = res.data;
    persist();
    renderAll();
    updateDataDialog();
    toast('Цель удалена');
  }

  // ============================ Долги и кредиты (0.7.12) ============================

  function formatRateBp(bp) {
    const int = Math.floor(bp / 100);
    const frac = bp % 100;
    if (!frac) return String(int);
    return String(int) + ',' + pad2(frac).replace(/0+$/, '');
  }

  function debtErrorText(code) {
    if (code === 'title') return 'Введите название или контрагента (до ' + M.MAX_DEBT_TITLE_LEN + ' символов).';
    if (code === 'direction') return 'Выберите направление: «Я должен» или «Мне должны».';
    if (code === 'principal') return 'Введите сумму долга больше 0 и не меньше выплаченного и прощённого. Формат: 100000 или 100000,50.';
    if (code === 'paid') return 'Выплачено — сумма от 0 и не больше суммы долга. При «Деньги переходят сейчас» долг новый: «Уже выплачено» — 0, а возвраты вносите после создания кнопкой «Возврат»/«Платёж».';
    if (code === 'closed') return 'Долг уже закрыт.';
    if (code === 'forgiven') return 'Проверьте данные долга и попробуйте ещё раз.';
    if (code === 'date') return 'Укажите корректную дату.';
    if (code === 'account') return 'Выберите активный счёт, не в архиве.';
    if (code === 'accountCurrency') return 'Движение денег по долгу — только через активный рублёвый счёт.';
    if (code === 'type') return 'Проверьте данные долга и попробуйте ещё раз.';
    if (code === 'dueDate') return 'Укажите корректный срок (не раньше даты долга) или оставьте поле пустым.';
    if (code === 'rate') return 'Ставка — число от 0 до 1000 (до 2 знаков после запятой) или оставьте поле пустым.';
    if (code === 'currency') return 'Выберите валюту долга из списка.';
    if (code === 'fxAmount') return 'Введите сумму в валюте больше 0 (и такую, чтобы сумма в рублях была в допустимых пределах). Формат: 1000 или 1000,50.';
    if (code === 'fxRate') return 'Введите курс рубля за 1 единицу валюты больше 0 (например, 81,9726).';
    if (code === 'schedule') return 'Проверьте своё расписание: строки «ДД.ММ.ГГГГ сумма» (например, 15.01.2027 10 000), до ' + M.MAX_DEBT_SCHEDULE_ENTRIES + ' строк; его нельзя сочетать с ежемесячным платежом и днём платежа.';
    if (code === 'annuity') return 'Для начисления процентов (аннуитет) укажите ставку, ежемесячный платёж и день платежа.';
    if (code === 'monthlyPayment') return 'Введите сумму ежемесячного платежа больше 0 или оставьте и платёж, и день пустыми.';
    if (code === 'paymentDay') return 'Выберите день платежа (1–31), если указан ежемесячный платёж.';
    if (code === 'note') return 'Комментарий слишком длинный (до 200 символов).';
    if (code === 'limit') return 'Достигнут лимит долгов (' + M.MAX_DEBTS + ').';
    return 'Не удалось сохранить долг.';
  }

  function showDebtError(msg) {
    const el = $('debtError');
    if (!el) return;
    el.textContent = msg || '';
    el.hidden = !msg;
  }

  function showDebtPayError(msg) {
    const el = $('debtPayError');
    if (!el) return;
    el.textContent = msg || '';
    el.hidden = !msg;
  }

  function debtPayErrorText(code, debtId) {
    if (code === 'amount') return 'Введите сумму платежа больше 0. Формат: 15000 или 15000,50.';
    if (code === 'date') return 'Укажите корректную дату платежа.';
    if (code === 'comment') return 'Комментарий слишком длинный (до 200 символов).';
    if (code === 'account') return 'Выберите счёт не в архиве.';
    if (code === 'accountCurrency') return 'Платёж по долгу — только с рублёвого счёта.';
    if (code === 'not_found') return 'Долг не найден.';
    if (code === 'closed') return 'Долг уже закрыт.';
    if (code === 'overpay') {
      const d = debtId ? M.debtStatus(state.data, M.todayStr()).find(function (x) { return x.id === debtId; }) : null;
      // Поле платежа — в рублях, поэтому и остаток в подсказке об ошибке — в рублях (0.7.15).
      const left = d ? M.formatKopecks(d.left) : '';
      return left ? 'Сумма больше остатка — осталось ' + left + '.' : 'Сумма больше остатка долга.';
    }
    if (code === 'interest') return 'Платёж должен быть больше начисленных процентов — иначе долг не уменьшится.';
    return 'Не удалось внести платёж.';
  }

  /** Итоги долгов на главной (0.7.22): «Должны мне: … · Я должен: …» по активным долгам.
   *  Нажатие прокручивает к разделу «Долги и кредиты». */
  function renderDebtTotalsLine() {
    const el = $('debtTotalsLine');
    if (!el) return;
    const totals = M.debtActiveTotals(state.data, M.todayStr());
    const parts = [];
    if (totals.lend > 0) parts.push('Должны мне: ' + fmt(totals.lend));
    if (totals.owe > 0) parts.push('Я должен: ' + fmt(totals.owe));
    if (!parts.length) {
      el.hidden = true;
      $('debtTotalsLineText').textContent = '';
      return;
    }
    const text = parts.join(' · ');
    $('debtTotalsLineText').textContent = text;
    el.setAttribute('aria-label', text + ' — перейти к долгам');
    el.title = totals.lend > 0 ? 'Сумма, которую вам должны вернуть (активные долги)' : 'Сумма ваших долгов (активные долги)';
    el.hidden = false;
  }

  /** Напоминание о долгах на главной (0.7.12): ближайшие и просроченные. */
  function renderDebtBar() {
    const bar = $('debtBar');
    if (!bar) return;
    const summary = M.debtSummary(state.data, M.todayStr());
    const list = summary.reminders || [];
    bar.hidden = list.length === 0;
    if (!list.length) { $('debtBarText').textContent = ''; return; }
    const r = list[0];
    let text;
    if (r.kind === 'payment' && r.days < 0) {
      // 0.7.19: пропущенный платёж по графику — просрочен.
      text = 'Платёж просрочен: ' + r.title + ' — ' + fmt(r.amount) +
        ' (' + (-r.days) + ' ' + plural(-r.days, ['день', 'дня', 'дней']) + ')';
    } else if (r.kind === 'overdue') text = 'Срок истёк: ' + r.title + ' — ' + fmt(r.amount);
    else if (r.kind === 'due') {
      text = (r.days === 0 ? 'Сегодня срок: ' : 'Срок через ' + r.days + ' ' + plural(r.days, ['день', 'дня', 'дней']) + ': ') +
        r.title + ' — ' + fmt(r.amount);
    } else {
      text = (r.days === 0 ? 'Сегодня платёж: ' : 'Платёж через ' + r.days + ' ' + plural(r.days, ['день', 'дня', 'дней']) + ': ') +
        r.title + ' — ' + fmt(r.amount);
    }
    if (list.length > 1) text += ' · и ещё ' + (list.length - 1);
    $('debtBarText').textContent = text;
  }

  function renderDebts() {
    const box = $('debtList');
    if (!box) return;
    clear(box);
    const summary = M.debtSummary(state.data, M.todayStr());
    // Активные долги — сверху, закрытые — внизу (как в аналогах).
    const items = summary.items.slice().sort(function (a, b) {
      return (a.done ? 1 : 0) - (b.done ? 1 : 0);
    });
    $('debtEmpty').hidden = items.length > 0;
    const totals = $('debtTotals');
    if (totals) {
      const parts = [];
      if (summary.owe > 0) parts.push('должен: ' + fmt(summary.owe));
      if (summary.lend > 0) parts.push('должны мне: ' + fmt(summary.lend));
      totals.textContent = parts.join(' · ');
    }
    items.forEach(function (d) {
      const item = document.createElement('div');
      item.className = 'debt-item' + (d.done ? ' is-done' : (d.overdue ? ' is-overdue' : ''));

      const head = document.createElement('div');
      head.className = 'debt-head';
      const title = document.createElement('span');
      title.className = 'debt-title';
      title.textContent = d.title;
      const dir = document.createElement('span');
      dir.className = 'debt-dir' + (d.direction === 'lend' ? ' is-lend' : '');
      dir.textContent = d.direction === 'owe' ? 'я должен' : 'мне должны';
      const nums = document.createElement('span');
      nums.className = 'debt-nums';
      nums.textContent = 'выплачено ' + fmt(d.paid) +
        (d.forgiven ? ' · прощено ' + fmt(d.forgiven) : '') + ' из ' + fmt(d.principal) +
        (d.interestPaid ? ' · проценты ' + fmt(d.interestPaid) : '') +
        (d.currency ? ' (' + M.formatForeign(d.fxAmount, d.currency) + ')' : '');
      head.appendChild(title);
      head.appendChild(dir);
      head.appendChild(nums);

      const bar = document.createElement('div');
      bar.className = 'bar';
      bar.setAttribute('role', 'progressbar');
      bar.setAttribute('aria-label', 'Долг: ' + d.title);
      bar.setAttribute('aria-valuemin', '0');
      bar.setAttribute('aria-valuemax', '100');
      bar.setAttribute('aria-valuenow', String(Math.min(100, Math.round(d.share * 100))));
      const fill = document.createElement('span');
      fill.className = 'bar-fill';
      fill.style.width = Math.min(100, Math.round(d.share * 100)) + '%';
      bar.appendChild(fill);

      const foot = document.createElement('div');
      foot.className = 'debt-foot';
      const left = document.createElement('span');
      left.className = 'debt-left';
      if (d.done) {
        left.textContent = (d.forgiven ? 'Долг закрыт: прощено ' + fmt(d.forgiven) : 'Долг закрыт') + (d.note ? ' · ' + d.note : '');
      } else {
        let text = 'Осталось ' + fmt(d.left);
        if (d.currency && d.leftFx !== null && d.leftFx !== undefined) text += ' (' + M.formatForeign(d.leftFx, d.currency) + ')';
        if (d.dueDate) {
          text += ' · до ' + formatRuDate(d.dueDate);
          if (d.overdue) text += ' (срок истёк)';
          else if (d.daysLeft === 0) text += ' (сегодня)';
          else if (d.daysLeft !== null) text += ' (' + d.daysLeft + ' ' + plural(d.daysLeft, ['день', 'дня', 'дней']) + ')';
        }
        if (d.nextPayment) {
          text += ' · платёж ' + formatRuDate(d.nextPayment.date) + ' (' + fmt(d.schedule && d.schedule.length ? d.schedule[0].amount : Math.min(d.monthlyPayment, d.left)) + ')';
          if (d.nextPayment.days === 0) text += ' — сегодня';
          else if (d.nextPayment.days < 0) text += ' — просрочен';
          else if (d.nextPayment.days <= 7) text += ' — через ' + d.nextPayment.days + ' ' + plural(d.nextPayment.days, ['день', 'дня', 'дней']);
        }
        if (d.payoffDate && d.schedule && d.schedule.length > 1) text += ' · закроется ' + formatRuDate(d.payoffDate);
        if (d.rateBp) text += ' · ставка ' + formatRateBp(d.rateBp) + '%';
        if (d.annuity) {
          text += ' · аннуитет';
          if (d.interestTotal > 0) text += ', проценты по графику ' + fmt(d.interestTotal);
          if (d.annuityInsufficient) text += ' · платежа не хватает на проценты';
        }
        if (d.note) text += ' · ' + d.note;
        left.textContent = text;
      }

      const actions = document.createElement('span');
      actions.className = 'debt-actions';
      if (!d.done) {
        // 0.7.18: график платежей — кнопка «График» раскрывает список дат и сумм до закрытия.
        if (d.schedule && d.schedule.length) {
          const schedBtn = document.createElement('button');
          schedBtn.type = 'button';
          schedBtn.className = 'chip-btn debt-sched-btn';
          schedBtn.dataset.action = 'schedule';
          schedBtn.dataset.id = d.id;
          schedBtn.textContent = 'График';
          schedBtn.setAttribute('aria-expanded', state.debtSchedules[d.id] ? 'true' : 'false');
          schedBtn.setAttribute('aria-label', 'График платежей по долгу ' + d.title + ' (' + d.schedule.length + ')');
          schedBtn.title = 'График платежей: ' + d.schedule.length;
          actions.appendChild(schedBtn);
        }
        const pay = document.createElement('button');
        pay.type = 'button';
        pay.className = 'chip-btn debt-pay-btn';
        pay.dataset.action = 'pay';
        pay.dataset.id = d.id;
        pay.textContent = d.direction === 'owe' ? 'Платёж' : 'Возврат';
        pay.setAttribute('aria-label', (d.direction === 'owe' ? 'Внести платёж по долгу ' : 'Отметить возврат долга ') + d.title);
        actions.appendChild(pay);
      }
      const edit = document.createElement('button');
      edit.type = 'button';
      edit.className = 'icon-btn ghost debt-act';
      edit.dataset.action = 'edit';
      edit.dataset.id = d.id;
      edit.setAttribute('aria-label', 'Изменить долг ' + d.title);
      edit.title = 'Изменить';
      edit.appendChild(iconEl('edit'));
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'icon-btn ghost debt-act';
      del.dataset.action = 'delete';
      del.dataset.id = d.id;
      del.setAttribute('aria-label', 'Удалить долг ' + d.title);
      del.title = 'Удалить';
      del.appendChild(iconEl('trash'));
      actions.appendChild(edit);
      actions.appendChild(del);
      foot.appendChild(left);
      foot.appendChild(actions);

      item.appendChild(head);
      item.appendChild(bar);
      item.appendChild(foot);

      // 0.7.18–0.7.19: раскрытый график платежей (даты, суммы, «Оплатить» с подставленной датой и суммой).
      // Строки строятся только у раскрытых долгов (0.7.19) — иначе до 600 строк на карточку.
      if (!d.done && d.schedule && d.schedule.length && state.debtSchedules[d.id]) {
        const sched = document.createElement('div');
        sched.className = 'debt-schedule';
        d.schedule.forEach(function (p) {
          const row = document.createElement('div');
          row.className = 'debt-sched-row';
          const dt = document.createElement('span');
          dt.className = 'debt-sched-date';
          dt.textContent = formatRuDate(p.date);
          const amt = document.createElement('span');
          amt.className = 'debt-sched-amt';
          amt.textContent = fmt(p.amount) + (p.interest !== undefined ? ' (проценты ' + fmt(p.interest) + ')' : '');
          const pay = document.createElement('button');
          pay.type = 'button';
          pay.className = 'chip-btn debt-sched-pay';
          pay.dataset.action = 'pay';
          pay.dataset.id = d.id;
          pay.dataset.amount = String(p.amount);
          if (p.interest !== undefined) pay.dataset.interest = String(p.interest);
          pay.dataset.date = p.date;
          pay.textContent = d.direction === 'owe' ? 'Оплатить' : 'Получить';
          pay.setAttribute('aria-label', (d.direction === 'owe' ? 'Внести платёж по долгу ' : 'Отметить возврат долга ') + d.title + ' — ' + formatRuDate(p.date));
          row.appendChild(dt);
          row.appendChild(amt);
          row.appendChild(pay);
          sched.appendChild(row);
        });
        item.appendChild(sched);
      }
      box.appendChild(item);
    });
  }

  function renderDebtDir() {
    const segs = document.querySelectorAll('#debtDirSeg button');
    for (let i = 0; i < segs.length; i++) {
      segs[i].setAttribute('aria-pressed', segs[i].dataset.dir === state.debtDirection ? 'true' : 'false');
    }
  }

  /** Переключатель «Деньги переходят сейчас / Долг уже был» и счёт (0.7.12). */
  function renderDebtFlow() {
    const editing = !!state.debtEditingId;
    const block = $('debtFlowBlock');
    if (block) block.hidden = editing;
    const segs = document.querySelectorAll('#debtFlowSeg button');
    for (let i = 0; i < segs.length; i++) {
      segs[i].setAttribute('aria-pressed', segs[i].dataset.flow === state.debtFlow ? 'true' : 'false');
    }
    const showAcc = !editing && state.debtFlow === 'now';
    $('debtAccountWrap').hidden = !showAcc;
    if (showAcc) {
      state.debtAccountId = fillAccountSelect($('debtAccountSelect'), state.debtAccountId || lastUsedAccountId(), { rubOnly: true });
    }
    // 0.7.12: при «Деньги переходят сейчас» долг новый — «Уже выплачено» скрыто и равно 0.
    const paidWrap = $('debtPaidWrap');
    if (paidWrap) paidWrap.hidden = showAcc;
    if (showAcc && $('debtPaidInput')) $('debtPaidInput').value = '';
    const hint = $('debtFlowHint');
    if (!hint) return;
    if (editing) hint.textContent = '';
    else if (state.debtFlow === 'past') hint.textContent = 'Долг уже был — остатки счетов не меняются; платежи по долгу будут создавать операции.';
    else if (state.debtDirection === 'lend') hint.textContent = 'Сумма уйдёт со счёта — создастся расход «Дал в долг: …» (категория «Другое»).';
    else hint.textContent = 'Сумма придёт на счёт — создастся доход «Занял: …» (категория «Другое»).';
  }

  function fillDebtDays() {
    const sel = $('debtDaySelect');
    if (!sel) return;
    clear(sel);
    const none = document.createElement('option');
    none.value = '';
    none.textContent = '—';
    sel.appendChild(none);
    for (let d = 1; d <= 31; d++) {
      const o = document.createElement('option');
      o.value = String(d);
      o.textContent = d + (d === 31 ? ' (в коротких месяцах — последний день)' : '');
      sel.appendChild(o);
    }
  }

  /** 0.7.56: валюты для долга — рубли и валюты ЦБ. */
  function fillDebtCurrencies() {
    const sel = $('debtCurrencySelect');
    if (!sel || sel.options.length) return;
    const rub = document.createElement('option');
    rub.value = M.BASE_CURRENCY;
    rub.textContent = 'Рубли (₽)';
    sel.appendChild(rub);
    allCurrencies().forEach(function (c) {
      if (c.code === M.BASE_CURRENCY) return;
      const o = document.createElement('option');
      o.value = c.code;
      o.textContent = c.name + ' (' + c.code + ')';
      sel.appendChild(o);
    });
  }

  /** 0.7.56: поле суммы и курс — по выбранной валюте долга. 0.7.60: при смене валюты курс подставляется заново (или очищается). */
  function renderDebtCurrency(resetRate) {
    const sel = $('debtCurrencySelect');
    const cur = sel ? sel.value : M.BASE_CURRENCY;
    const fx = cur && cur !== M.BASE_CURRENCY;
    if ($('debtPrincipalWrap')) $('debtPrincipalWrap').hidden = fx;
    if ($('debtFxWrap')) $('debtFxWrap').hidden = !fx;
    if (fx) {
      if ($('debtFxAmountLabel')) $('debtFxAmountLabel').textContent = 'Сумма в ' + cur;
      const rateInput = $('debtFxRateInput');
      if (rateInput && (resetRate === true || !String(rateInput.value || '').trim())) {
        const r = M.loadRates(getStorage());
        const rate = r && r.rates && r.rates[cur] ? r.rates[cur] : 0;
        rateInput.value = rate ? M.formatRate(rate) : '';
      }
    }
  }

  function openDebtDialog(id) {
    const d = id ? findDebt(id) : null;
    if (id && !d) return;
    state.debtEditingId = d ? d.id : null;
    state.debtDirection = d ? d.direction : 'owe';
    state.debtFlowTouched = false;
    state.debtFlow = state.debtDirection === 'lend' ? 'now' : 'past';
    state.debtAccountId = '';
    if (!$('debtDaySelect').options.length) fillDebtDays();
    fillDebtCurrencies();
    if ($('debtCurrencySelect')) $('debtCurrencySelect').value = (d && d.currency) ? d.currency : M.BASE_CURRENCY;
    if ($('debtFxAmountInput')) $('debtFxAmountInput').value = (d && d.currency && d.fxAmount) ? formatAmountForInput(d.fxAmount) : '';
    if ($('debtFxRateInput')) $('debtFxRateInput').value = (d && d.currency && d.rate) ? M.formatRate(d.rate) : '';
    $('debtDialogTitle').textContent = d ? 'Изменить долг' : 'Новый долг';
    $('debtTitleInput').value = d ? d.title : '';
    $('debtPrincipalInput').value = d ? formatAmountForInput(d.principal) : '';
    $('debtPaidInput').value = d && d.paid ? formatAmountForInput(d.paid) : '';
    $('debtDateInput').value = d ? d.date : M.todayStr();
    $('debtDueDateInput').value = d ? (d.dueDate || '') : '';
    $('debtRateInput').value = d && d.rateBp ? formatRateBp(d.rateBp) : '';
    $('debtMonthlyInput').value = d && d.monthlyPayment ? formatAmountForInput(d.monthlyPayment) : '';
    $('debtDaySelect').value = d && d.paymentDay ? String(d.paymentDay) : '';
    $('debtNoteInput').value = d ? (d.note || '') : '';
    // 0.7.58: своё расписание платежей — по строке «ДД.ММ.ГГГГ сумма».
    if ($('debtScheduleInput')) {
      $('debtScheduleInput').value = (d && d.schedule && d.schedule.length)
        ? d.schedule.map(function (e) {
          const p = String(e.date).split('-');
          return p[2] + '.' + p[1] + '.' + p[0] + ' ' + formatAmountForInput(e.amount);
        }).join('\n')
        : '';
    }
    // 0.7.59: начисление процентов (аннуитет).
    if ($('debtAnnuityCheck')) $('debtAnnuityCheck').checked = !!(d && d.annuity);
    // 0.7.17: «Простить остаток» — только при правке незакрытого долга.
    const forgeBtn = $('debtForgiveBtn');
    if (forgeBtn) {
      const st = d ? M.debtStatus(state.data, M.todayStr()).find(function (x) { return x.id === d.id; }) : null;
      const canForge = !!(st && !st.done && st.left > 0);
      forgeBtn.hidden = !canForge;
      forgeBtn.textContent = canForge ? 'Простить остаток (' + M.formatKopecks(st.left) + ')' : 'Простить остаток';
    }
    renderDebtDir();
    renderDebtFlow();
    renderDebtCurrency();
    showDebtError('');
    openDialog($('debtDialog'), $('debtTitleInput'));
  }

  function saveDebt(e) {
    e.preventDefault();
    const paidRaw = $('debtPaidInput').value.trim();
    const dayRaw = $('debtDaySelect').value;
    const input = {
      title: $('debtTitleInput').value,
      direction: state.debtDirection,
      moneyFlow: state.debtFlow,
      accountId: state.debtAccountId || ($('debtAccountSelect') ? $('debtAccountSelect').value : ''),
      principal: $('debtPrincipalInput').value,
      currency: $('debtCurrencySelect') ? $('debtCurrencySelect').value : '',
      fxAmount: $('debtFxAmountInput') ? $('debtFxAmountInput').value : '',
      fxRate: $('debtFxRateInput') ? $('debtFxRateInput').value : '',
      paid: paidRaw === '' ? '0' : paidRaw,
      date: $('debtDateInput').value,
      dueDate: $('debtDueDateInput').value,
      rate: $('debtRateInput').value,
      monthlyPayment: $('debtMonthlyInput').value,
      paymentDay: dayRaw === '' ? '' : Number(dayRaw),
      schedule: $('debtScheduleInput') ? $('debtScheduleInput').value : '',
      annuity: $('debtAnnuityCheck') ? $('debtAnnuityCheck').checked : false,
      note: $('debtNoteInput').value
    };
    const now = Date.now();
    const res = state.debtEditingId
      ? M.editDebt(state.data, state.debtEditingId, input, { now: now, today: M.todayStr() })
      : M.addDebt(state.data, input, { now: now, today: M.todayStr() });
    if (!res.ok) {
      showDebtError(debtErrorText(res.error));
      if (res.error === 'title') $('debtTitleInput').focus();
      else if (res.error === 'principal') $('debtPrincipalInput').focus();
      else if (res.error === 'paid') $('debtPaidInput').focus();
      else if (res.error === 'date') $('debtDateInput').focus();
      else if (res.error === 'dueDate') $('debtDueDateInput').focus();
      else if (res.error === 'rate') $('debtRateInput').focus();
      else if (res.error === 'monthlyPayment') $('debtMonthlyInput').focus();
      else if (res.error === 'paymentDay') $('debtDaySelect').focus();
      else if (res.error === 'note') $('debtNoteInput').focus();
      else if (res.error === 'account' || res.error === 'accountCurrency') $('debtAccountSelect').focus();
      else if (res.error === 'currency') $('debtCurrencySelect').focus();
      else if (res.error === 'fxAmount') $('debtFxAmountInput').focus();
      else if (res.error === 'fxRate') $('debtFxRateInput').focus();
      else if (res.error === 'schedule') $('debtScheduleInput').focus();
      else if (res.error === 'annuity') {
        if (!$('debtRateInput').value.trim()) $('debtRateInput').focus();
        else if (!$('debtMonthlyInput').value.trim()) $('debtMonthlyInput').focus();
        else $('debtDaySelect').focus();
      }
      else $('debtTitleInput').focus();
      return;
    }
    state.data = res.data;
    persist();
    closeDialog($('debtDialog'));
    renderAll();
    updateDataDialog();
    let msg = state.debtEditingId ? 'Долг изменён' : 'Долг добавлен';
    if (!state.debtEditingId && res.tx) {
      msg += res.tx.type === 'expense'
        ? ' — расход −' + fmt(res.tx.amount)
        : ' — доход +' + fmt(res.tx.amount);
    }
    toast(msg);
  }

  function deleteDebt(id) {
    const d = findDebt(id);
    if (!d) return;
    if (!window.confirm('Удалить долг «' + d.title + '»? Уже созданные операции останутся.')) return;
    const res = M.removeDebt(state.data, id);
    if (!res.ok) { toast('Не удалось удалить долг', 'error'); return; }
    state.data = res.data;
    persist();
    renderAll();
    updateDataDialog();
    toast('Долг удалён');
  }

  // Прощение остатка долга (0.7.17): подтверждение в отдельном окне, без операции и без изменения счетов.
  let debtForgiveId = null;

  function openDebtForgiveDialog() {
    const id = state.debtEditingId;
    if (!id) return;
    const st = M.debtStatus(state.data, M.todayStr()).find(function (x) { return x.id === id; });
    if (!st) return;
    if (st.done) { toast('Долг уже закрыт', 'error'); return; }
    debtForgiveId = id;
    // Поля долга — в рублях, поэтому и остаток в подтверждении — в рублях (0.7.15).
    $('debtForgiveText').textContent = 'Долг «' + st.title + '»: остаток ' + M.formatKopecks(st.left) +
      ' будет списан, долг закроется и перейдёт в закрытые. Баланс счетов не изменится, операция не создаётся.';
    openDialog($('debtForgiveDialog'), $('debtForgiveCancelBtn'));
  }

  function cancelDebtForgive() {
    debtForgiveId = null;
    closeDialog($('debtForgiveDialog'));
  }

  function confirmDebtForgive() {
    const id = debtForgiveId;
    if (!id) return;
    const res = M.forgiveDebt(state.data, id);
    debtForgiveId = null;
    closeDialog($('debtForgiveDialog'));
    if (!res.ok) {
      toast(res.error === 'closed' ? 'Долг уже закрыт' : 'Не удалось простить долг', 'error');
      return;
    }
    state.data = res.data;
    persist();
    closeDialog($('debtDialog'));
    renderAll();
    updateDataDialog();
    toast('Долг прощён: списано ' + fmt(res.forgiven));
  }

  function openDebtPayDialog(id, preset) {
    const d = findDebt(id);
    if (!d) return;
    const st = M.debtStatus(state.data, M.todayStr()).find(function (x) { return x.id === id; });
    if (!st) return;
    if (st.done) { toast('Долг уже закрыт', 'error'); return; }
    state.debtPayId = id;
    $('debtPayTitle').textContent = d.direction === 'owe' ? 'Платёж по долгу' : 'Возврат долга';
    $('debtPayName').textContent = 'Долг: ' + st.title + (d.direction === 'owe' ? ' · я должен' : ' · мне должны');
    // Поле «Сумма платежа, ₽» — в рублях, поэтому и остаток показываем в рублях (0.7.15),
    // как и «Сейчас в приложении» в сверке.
    $('debtPayLeft').textContent = 'Осталось: ' + M.formatKopecks(st.left) + ' из ' + M.formatKopecks(st.principal);
    // 0.7.18–0.7.19: из графика платежей — дата и сумма выбранного платежа (расчёт в модели: не больше остатка, не раньше даты долга).
    const pr = M.debtPaymentPreset(st, d, preset, M.todayStr());
    $('debtPayAmountInput').value = formatAmountForInput(pr.amountKopecks);
    $('debtPayDateInput').value = pr.date;
    state.debtPayAccount = fillAccountSelect($('debtPayAccountSelect'), state.debtPayAccount || lastUsedAccountId(), { rubOnly: true });
    $('debtPayCommentInput').value = '';
    // 0.7.59: у аннуитета часть платежа — проценты, остальное уменьшает долг.
    state.debtPayInterest = st.annuity ? (pr.interestKopecks || 0) : 0;
    state.debtPayAnnuity = !!st.annuity;
    if (st.annuity) {
      $('debtPayNote').textContent = d.direction === 'owe'
        ? 'Платёж создаст обычную операцию-расход (категория «Другое»); долг уменьшится на часть платежа без процентов.'
        : 'Возврат создаст обычную операцию-доход (категория «Возврат»); долг уменьшится на часть платежа без процентов.';
    } else {
      $('debtPayNote').textContent = d.direction === 'owe'
        ? 'Платёж создаст обычную операцию-расход (категория «Другое»), долг уменьшится на сумму платежа.'
        : 'Возврат создаст обычную операцию-доход (категория «Возврат»), долг уменьшится на сумму платежа.';
    }
    updateDebtPayInterestNote();
    showDebtPayError('');
    openDialog($('debtPayDialog'), $('debtPayAmountInput'));
  }

  /** 0.7.59: пояснение в окне платежа по аннуитету — проценты и основной долг. */
  function updateDebtPayInterestNote() {
    const el = $('debtPayInterest');
    if (!el) return;
    if (!state.debtPayAnnuity) { el.hidden = true; el.textContent = ''; return; }
    const amount = M.parseAmountToKopecks($('debtPayAmountInput').value);
    const intr = state.debtPayInterest || 0;
    let text = 'Проценты за месяц: ' + fmt(intr) + '.';
    if (amount !== null && amount > intr) text += ' В счёт долга: ' + fmt(amount - intr) + '.';
    else if (amount !== null) text += ' Платёж должен быть больше процентов.';
    el.textContent = text;
    el.hidden = false;
  }

  function submitDebtPay(e) {
    e.preventDefault();
    const id = state.debtPayId;
    if (!id) return;
    const payInput = {
      amount: $('debtPayAmountInput').value,
      date: $('debtPayDateInput').value,
      accountId: $('debtPayAccountSelect').value,
      comment: $('debtPayCommentInput').value
    };
    if (state.debtPayAnnuity) payInput.interestKopecks = state.debtPayInterest || 0;
    const res = M.addDebtPayment(state.data, id, payInput, { now: Date.now(), today: M.todayStr() });
    if (!res.ok) {
      showDebtPayError(debtPayErrorText(res.error, id));
      if (res.error === 'amount' || res.error === 'overpay' || res.error === 'interest') $('debtPayAmountInput').focus();
      else if (res.error === 'date') $('debtPayDateInput').focus();
      else if (res.error === 'account' || res.error === 'accountCurrency') $('debtPayAccountSelect').focus();
      else if (res.error === 'comment') $('debtPayCommentInput').focus();
      return;
    }
    state.debtPayId = null;
    state.data = res.data;
    persist();
    closeDialog($('debtPayDialog'));
    renderAll();
    updateDataDialog();
    // 0.7.19: закрытие — с учётом прощённой части (paid + forgiven >= principal).
    const closed = (res.debt.paid + (res.debt.forgiven || 0)) >= res.debt.principal;
    toast((res.tx.type === 'income' ? 'Возврат внесён: доход +' : 'Платёж внесён: расход −') + fmt(res.tx.amount) + (closed ? ' · долг закрыт' : ''));
  }

  // ============================ Кредитный калькулятор (0.7.21) ============================

  let calcType = 'annuity';
  let calcEarlyMode = 'term';

  function calcRub(kopecks) {
    return M.formatKopecks(kopecks);
  }

  function calcErrorText(code) {
    if (code === 'amount') return 'Введите сумму кредита больше 0. Формат: 1 000 000 или 1000000.';
    if (code === 'rate') return 'Ставка — число от 0 до 1000 (например, 12,5).';
    if (code === 'months') return 'Срок — целое число месяцев от 1 до ' + M.CREDIT_CALC_MAX_MONTHS + '.';
    if (code === 'earlyAmount') return 'Досрочное погашение — сумма от 0 или пустое поле.';
    if (code === 'earlyMonth') return 'Месяц досрочного погашения — от 1 до срока кредита.';
    return 'Проверьте поля и попробуйте ещё раз.';
  }

  function showCalcError(msg) {
    const el = $('calcError');
    if (!el) return;
    el.textContent = msg || '';
    el.hidden = !msg;
  }

  function renderCalcSegs() {
    const ts = document.querySelectorAll('#calcTypeSeg button');
    for (let i = 0; i < ts.length; i++) ts[i].setAttribute('aria-pressed', ts[i].dataset.ctype === calcType ? 'true' : 'false');
    const es = document.querySelectorAll('#calcEarlyModeSeg button');
    for (let i = 0; i < es.length; i++) es[i].setAttribute('aria-pressed', es[i].dataset.emode === calcEarlyMode ? 'true' : 'false');
  }

  function openCreditCalcDialog() {
    renderCalcSegs();
    showCalcError('');
    openDialog($('creditCalcDialog'), $('calcAmountInput'));
  }

  function renderCreditCalcResult(res) {
    $('calcPaymentLabel').textContent = res.type === 'differentiated' ? 'Первый платёж' : 'Ежемесячный платёж';
    $('calcPaymentValue').textContent = calcRub(res.payment);
    $('calcLastValue').textContent = calcRub(res.lastPayment);
    $('calcTotalValue').textContent = calcRub(res.total);
    $('calcOverpayValue').textContent = calcRub(res.overpay);
    let mt = res.paidMonths + ' мес.';
    if (res.monthsSaved > 0) mt += ' (вместо ' + res.termMonths + ' мес., короче на ' + res.monthsSaved + ')';
    $('calcMonthsValue').textContent = mt;
    const hasEarly = res.schedule.some(function (x) { return x.early > 0; });
    $('calcSavedRow').hidden = !hasEarly;
    if (hasEarly) {
      let sv = 'экономия ' + calcRub(res.saved);
      if (res.monthsSaved > 0) sv += ', срок короче на ' + res.monthsSaved + ' мес.';
      else sv += ', платёж ниже';
      $('calcSavedValue').textContent = sv;
    }
    const box = $('calcSchedule');
    clear(box);
    const head = document.createElement('div');
    head.className = 'calc-sched-row calc-sched-head';
    ['Мес.', 'Платёж', 'Проценты', 'Долг', 'Остаток'].forEach(function (t) {
      const c = document.createElement('span');
      c.textContent = t;
      head.appendChild(c);
    });
    box.appendChild(head);
    res.schedule.forEach(function (p) {
      const row = document.createElement('div');
      row.className = 'calc-sched-row';
      const cells = [
        String(p.month),
        calcRub(p.payment + p.early) + (p.early > 0 ? ' (досрочно ' + calcRub(p.early) + ')' : ''),
        calcRub(p.interest),
        calcRub(p.principal),
        calcRub(p.balance)
      ];
      cells.forEach(function (t, idx) {
        const c = document.createElement('span');
        c.textContent = t;
        if (idx === 0) c.className = 'calc-sched-m';
        row.appendChild(c);
      });
      box.appendChild(row);
    });
    $('calcResult').hidden = false;
  }

  function submitCreditCalc(e) {
    e.preventDefault();
    const earlyRaw = $('calcEarlyInput').value.trim();
    const earlyMonthRaw = $('calcEarlyMonthInput').value.trim();
    const res = M.calcCredit({
      amount: $('calcAmountInput').value,
      rate: $('calcRateInput').value,
      months: $('calcTermInput').value,
      type: calcType,
      earlyAmount: earlyRaw,
      earlyMonth: earlyRaw === '' ? undefined : (earlyMonthRaw === '' ? 1 : earlyMonthRaw),
      earlyMode: calcEarlyMode
    });
    if (!res.ok) {
      $('calcResult').hidden = true;
      showCalcError(calcErrorText(res.error));
      const ids = { amount: 'calcAmountInput', rate: 'calcRateInput', months: 'calcTermInput', earlyAmount: 'calcEarlyInput', earlyMonth: 'calcEarlyMonthInput' };
      const f = $(ids[res.error] || 'calcAmountInput');
      if (f) f.focus();
      return;
    }
    showCalcError('');
    renderCreditCalcResult(res);
  }

  // ============================ План погашения долгов (0.7.23) ============================

  let planStrategy = 'avalanche';

  function planErrorText(res) {
    if (res.error === 'budget') return 'Введите бюджет больше 0. Формат: 50 000 или 50000.';
    if (res.error === 'minimum') return 'Бюджет меньше обязательных платежей (' + calcRub(res.minimum) + ' в месяц). Увеличьте бюджет или уменьшите платежи в долгах.';
    if (res.error === 'no_debts') return 'Нет активных долгов «Я должен» с остатком — добавьте их в разделе «Долги и кредиты».';
    if (res.error === 'too_long') return 'При таком бюджете долги не закрываются за ' + Math.round(M.DEBT_PAYOFF_MAX_MONTHS / 12) + ' лет — увеличьте бюджет.';
    return 'Не удалось построить план. Проверьте поля и попробуйте ещё раз.';
  }

  function showDebtPlanError(msg) {
    const el = $('debtPlanError');
    if (!el) return;
    el.textContent = msg || '';
    el.hidden = !msg;
  }

  function renderPlanSegs() {
    const segs = document.querySelectorAll('#debtPlanStrategySeg button');
    for (let i = 0; i < segs.length; i++) segs[i].setAttribute('aria-pressed', segs[i].dataset.pstrategy === planStrategy ? 'true' : 'false');
  }

  function openDebtPlanDialog() {
    renderPlanSegs();
    showDebtPlanError('');
    $('debtPlanResult').hidden = true;
    // Бюджет по умолчанию — сумма обязательных платежей по активным долгам «Я должен»
    // (как в debtPayoffPlan 0.7.26: не больше остатка с процентами первого месяца).
    let min = 0;
    M.debtStatus(state.data, M.todayStr()).forEach(function (d) {
      if (d.direction === 'owe' && !d.done && d.left > 0) {
        const intr = d.rateBp ? Math.round(d.left * d.rateBp / 120000) : 0;
        min += Math.min(d.monthlyPayment || 0, d.left + intr);
      }
    });
    $('debtPlanBudgetInput').value = min > 0 ? formatAmountForInput(min) : '';
    openDialog($('debtPlanDialog'), $('debtPlanBudgetInput'));
  }

  function renderDebtPlanResult(res, alt) {
    $('planMonthsValue').textContent = res.months + ' мес.';
    $('planPayoffValue').textContent = res.payoffDate ? '≈ ' + formatRuDate(res.payoffDate) : '';
    $('planTotalValue').textContent = calcRub(res.totalPaid);
    $('planInterestValue').textContent = calcRub(res.totalInterest);
    $('planExtraValue').textContent = res.extra > 0 ? calcRub(res.extra) : 'нет';
    const cmpEl = $('debtPlanCompare');
    const av = res.strategy === 'avalanche' ? res : alt;
    const sn = res.strategy === 'snowball' ? res : alt;
    // 0.7.26: если альтернативная стратегия не укладывается в 50 лет — пишем это,
    // а не прячем сравнение целиком.
    const horizonYears = Math.round(M.DEBT_PAYOFF_MAX_MONTHS / 12);
    const cmpPart = function (name, r) {
      if (r && r.ok) return name + ': ' + r.months + ' мес., проценты ' + calcRub(r.totalInterest);
      return name + ': при этом бюджете не закрывается за ' + horizonYears + ' лет';
    };
    if (av && sn) {
      let cmp = cmpPart('Лавина', av) + ' · ' + cmpPart('Снежный ком', sn);
      if (av.ok && sn.ok) {
        const diff = sn.totalInterest - av.totalInterest;
        if (diff > 0) cmp += ' — лавина выгоднее на ' + calcRub(diff) + '.';
        else if (diff < 0) cmp += ' — снежный ком выгоднее на ' + calcRub(-diff) + '.';
        else cmp += ' — по процентам одинаково.';
      }
      cmpEl.textContent = cmp;
      cmpEl.hidden = false;
    } else {
      cmpEl.textContent = '';
      cmpEl.hidden = true;
    }
    const box = $('debtPlanOrder');
    clear(box);
    res.order.forEach(function (o, idx) {
      const row = document.createElement('div');
      row.className = 'plan-order-row';
      const n = document.createElement('span');
      n.className = 'plan-order-idx';
      n.textContent = String(idx + 1);
      const name = document.createElement('span');
      name.className = 'plan-order-name';
      const b = document.createElement('b');
      b.textContent = o.title;
      name.appendChild(b);
      name.appendChild(document.createTextNode(' · остаток ' + calcRub(o.left) +
        (o.rateBp ? ' · ставка ' + formatRateBp(o.rateBp) + '%' : '') +
        (o.monthlyPayment ? ' · платёж ' + calcRub(o.monthlyPayment) : ' · без платежа')));
      const end = document.createElement('span');
      end.className = 'plan-order-end';
      end.textContent = 'мес. ' + o.payoffMonth + (o.payoffDate ? ' · ≈ ' + formatRuDate(o.payoffDate) : '');
      row.appendChild(n);
      row.appendChild(name);
      row.appendChild(end);
      box.appendChild(row);
    });
    $('debtPlanResult').hidden = false;
  }

  function submitDebtPlan(e) {
    e.preventDefault();
    const res = M.debtPayoffPlan(state.data, {
      budget: $('debtPlanBudgetInput').value.trim(),
      strategy: planStrategy
    }, { today: M.todayStr() });
    if (!res.ok) {
      $('debtPlanResult').hidden = true;
      showDebtPlanError(planErrorText(res));
      if (res.error === 'budget' || res.error === 'minimum') $('debtPlanBudgetInput').focus();
      return;
    }
    showDebtPlanError('');
    const altStrategy = planStrategy === 'avalanche' ? 'snowball' : 'avalanche';
    const alt = M.debtPayoffPlan(state.data, { budgetKopecks: res.budget, strategy: altStrategy }, { today: M.todayStr() });
    renderDebtPlanResult(res, alt);
  }

  function renderAll() {
    if (state.onStart) {
      $('welcome').hidden = true;
      $('dashboard').hidden = true;
      return;
    }
    state.renderedDay = M.todayStr();
    const hasAny = state.data.transactions.length > 0 || (state.data.recurring || []).length > 0 ||
      (state.data.budgets || []).length > 0 || (state.data.goals || []).length > 0 ||
      (state.data.accounts || []).length > 0 || (state.data.plans || []).length > 0 ||
      (state.data.templates || []).length > 0 || (state.data.debts || []).length > 0 ||
      !!state.data.categories ||
      !!state.data.subcategories || !!state.data.categoryStyles || monthStartValue() > 1;
    $('welcome').hidden = hasAny;
    $('dashboard').hidden = !hasAny;
    renderBackupHint();
    if (!hasAny) return;
    renderAccounts();
    renderRatesBar();
    renderDebtBar();
    renderDebtTotalsLine();
    renderPeriodBar();
    renderKpis();
    renderAdvice();
    renderFreeLine();
    renderBudgets();
    renderGoals();
    renderDebts();
    renderPlans();
    renderCharts();
    renderAccountFilter();
    renderList();
    renderBankNotesBar();
    renderRecurring();
  }

  // ============================ Модалка операции ============================

  function openDialog(dialog, focusEl) {
    if (dialog.open) return;
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
    if (focusEl) requestAnimationFrame(function () { try { focusEl.focus(); } catch (e) { /* нет фокуса */ } });
  }

  function closeDialog(dialog) {
    if (!dialog) return;
    if (dialog.open && typeof dialog.close === 'function') dialog.close();
    else dialog.removeAttribute('open');
  }

  function showFormError(msg) {
    const el = $('formError');
    el.textContent = msg || '';
    el.hidden = !msg;
  }

  function errorText(code) {
    if (code === 'type') return 'Выберите тип операции.';
    if (code === 'amount') return 'Введите сумму больше 0. Формат: 1234,56 (до копеек).';
    if (code === 'category') return 'Выберите категорию.';
    if (code === 'currency') return 'Выберите валюту из списка.';
    if (code === 'accountCurrency') return 'Валюта не подходит к счёту: на валютном счёте операция и перевод — в валюте счёта, а получатель перевода — в валюте своего счёта.';
    if (code === 'toCurrency') return 'Выберите валюту получателя из списка.';
    if (code === 'toAmount') return 'Укажите сумму зачисления на счёт получателя (больше 0, до копеек).';
    if (code === 'fxAmount') return 'Введите сумму в валюте больше 0. Формат: 1234,56 (до копеек).';
    if (code === 'rate') return 'Укажите курс: рублей за 1 единицу валюты (больше 0, до 8 знаков после запятой).';
    if (code === 'splits') return 'Проверьте разделение: нужно от 2 до ' + M.MAX_SPLITS + ' частей, у каждой — категория и сумма больше 0.';
    if (code === 'splitAmount') return 'Сумма частей должна быть равна сумме операции и не превышать лимит.';
    if (code === 'subcategory') return 'Подкатегория слишком длинная (до ' + M.MAX_SUBCATEGORY_LEN + ' символов).';
    if (code === 'tags') return 'Теги: не больше ' + M.MAX_TAGS + ' штук, каждый до ' + M.MAX_TAG_LEN + ' символов.';
    if (code === 'date') return 'Укажите корректную дату.';
    if (code === 'comment') return 'Комментарий слишком длинный (до 200 символов).';
    if (code === 'day') return 'Укажите день месяца от 1 до 31.';
    if (code === 'account') return 'Выберите существующий активный счёт (не в архиве).';
    if (code === 'toAccount') return 'Выберите другой счёт для перевода.';
    if (code === 'month') return 'Укажите месяц плана.';
    if (code === 'limit') return 'Достигнут лимит пунктов плана (' + M.MAX_PLANS + ').';
    return 'Не удалось сохранить операцию.';
  }

  function focusError(code) {
    if (code === 'date') { $('dateInput').focus(); return; }
    if (code === 'comment') { $('commentInput').focus(); return; }
    if (code === 'tags') { $('tagsInput').focus(); return; }
    if (code === 'subcategory') { $('subcatSelect').focus(); return; }
    if (code === 'rate') { $('rateInput').focus(); return; }
    if (code === 'currency') { $('currencySelect').focus(); return; }
    if (code === 'splits' || code === 'splitAmount') {
      const inp = document.querySelector('#splitRows .split-amount');
      if (inp) inp.focus();
      else { const cb = $('splitToggle'); if (cb) cb.focus(); }
      return;
    }
    if (code === 'account' || code === 'accountCurrency') {
      ($('txTransferBlock').hidden ? $('txAccountSelect') : $('txFromSelect')).focus();
      return;
    }
    if (code === 'toAccount' || code === 'toCurrency') { $('txToSelect').focus(); return; }
    if (code === 'toAmount') { $('toAmountInput').focus(); return; }
    if (code === 'category') {
      const active = document.querySelector('#catChips .cat-chip[aria-pressed="true"]') ||
        document.querySelector('#catChips .cat-chip');
      if (active) active.focus();
      return;
    }
    $('amountInput').focus();
  }

  function renderCatChips() {
    const box = $('catChips');
    clear(box);
    const list = M.listCategories(state.data, state.formType);
    // Категория из импорта или удалённая из списка может отсутствовать в наборе —
    // показываем её чипом, чтобы при редактировании было видно, что выбрано.
    if (state.formCategory && !list.some(function (c) { return c.key === state.formCategory; })) {
      list.push({ key: state.formCategory, icon: categoryIconName(state.formType, state.formCategory) });
    }
    list.forEach(function (c) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'cat-chip';
      b.dataset.category = c.key;
      b.setAttribute('aria-pressed', state.formCategory === c.key ? 'true' : 'false');
      b.appendChild(iconEl(c.icon));
      const label = document.createElement('span');
      label.textContent = c.key;
      b.appendChild(label);
      box.appendChild(b);
    });
  }

  function renderTplChips() {
    const block = $('tplBlock');
    const box = $('tplChips');
    if (!block || !box) return;
    clear(box);
    const isTransfer = state.formType === 'transfer';
    const list = isTransfer ? [] : M.listTemplates(state.data);
    block.hidden = list.length === 0;
    list.forEach(function (t) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'cat-chip tpl-chip';
      b.dataset.tplId = t.id;
      b.appendChild(iconEl(categoryIconName(t.type, t.category)));
      const label = document.createElement('span');
      // 0.7.33: валютный шаблон — сумма в валюте.
      label.textContent = t.category + ' · ' + (t.type === 'income' ? '+' : '−') +
        (t.currency ? M.formatForeign(t.fxAmount, t.currency) : fmt(t.amount));
      b.appendChild(label);
      const parts = [t.type === 'income' ? 'доход' : 'расход', t.category];
      if (t.subcategory) parts.push(t.subcategory);
      parts.push(t.currency ? M.formatForeign(t.fxAmount, t.currency) : fmt(t.amount));
      if (t.comment) parts.push(t.comment);
      if (t.tags && t.tags.length) parts.push(t.tags.map(function (x) { return '#' + x; }).join(' '));
      b.title = 'Шаблон: ' + parts.join(' · ');
      b.setAttribute('aria-label', 'Применить шаблон: ' + parts.join(', '));
      box.appendChild(b);
    });
  }

  function renderSubcatBlock() {
    const block = $('txSubcatBlock');
    const sel = $('subcatSelect');
    if (!block || !sel) return;
    const isTransfer = state.formType === 'transfer';
    const list = isTransfer ? [] : M.listSubcategories(state.data, state.formType, state.formCategory);
    const cur = isTransfer ? '' : (state.formSubcategory || '');
    let curVal = '';
    if (cur) {
      const match = list.find(function (s) { return s.toLowerCase() === cur.toLowerCase(); });
      curVal = match || cur;
    }
    clear(sel);
    const none = document.createElement('option');
    none.value = '';
    none.textContent = 'Без подкатегории';
    sel.appendChild(none);
    if (!isTransfer) {
      if (curVal && list.indexOf(curVal) === -1) {
        const o = document.createElement('option');
        o.value = curVal;
        o.textContent = curVal;
        sel.appendChild(o);
      }
      list.forEach(function (sub) {
        const o = document.createElement('option');
        o.value = sub;
        o.textContent = sub;
        sel.appendChild(o);
      });
    }
    sel.value = curVal;
    block.hidden = isTransfer || (!list.length && !curVal);
  }

  function applyTemplate(tpl) {
    if (!tpl || (tpl.type !== 'income' && tpl.type !== 'expense')) return;
    const active = activeAccounts();
    const curOf = function (a) { return (a && a.currency) || M.BASE_CURRENCY; };
    const tplCur = tpl.currency || M.BASE_CURRENCY;
    const rubActive = active.filter(function (a) { return curOf(a) === M.BASE_CURRENCY; });
    const inActive = tpl.accountId ? active.some(function (a) { return a.id === tpl.accountId; }) : false;
    const tplAcc = inActive ? active.find(function (a) { return a.id === tpl.accountId; }) : null;
    let targetAccount = '';
    const def = active.find(function (a) { return a.id === M.DEFAULT_ACCOUNT_ID; });
    const rubDef = def && curOf(def) === M.BASE_CURRENCY ? def : null;
    const rubFallback = rubDef ? rubDef.id : (rubActive.length ? rubActive[0].id : '');
    // 0.7.33: валютный шаблон — свой счёт в той же валюте, иначе любой счёт в
    // этой валюте, иначе рублёвый (валюта операции выставится отдельно).
    if (tplCur !== M.BASE_CURRENCY) {
      if (tplAcc && curOf(tplAcc) === tplCur) targetAccount = tplAcc.id;
      else {
        const same = active.find(function (a) { return curOf(a) === tplCur; });
        targetAccount = same ? same.id : rubFallback;
      }
    } else if (tplAcc && curOf(tplAcc) === M.BASE_CURRENCY) {
      targetAccount = tplAcc.id;
    } else {
      targetAccount = rubFallback;
    }
    if (!targetAccount) {
      // 0.7.35: текст по валюте шаблона — для валютного подсказываем счёт в его валюте.
      showFormError(tplCur !== M.BASE_CURRENCY
        ? 'Шаблон в валюте ' + tplCur + ' — нужен активный счёт в ' + tplCur + ' или рублёвый счёт. Создайте его или верните из архива.'
        : 'Шаблон хранит сумму в рублях — нужен активный рублёвый счёт. Создайте его или верните из архива.');
      return;
    }
    state.formType = tpl.type;
    state.formCategory = tpl.category || '';
    state.formSubcategory = tpl.subcategory || '';
    state.formAccount = targetAccount;
    // 0.7.33: валютный шаблон заполняет валюту, сумму в валюте и курс; рублёвый — рубли.
    if (tpl.currency) {
      state.formCurrency = tpl.currency;
      fxCurrencyShown = tpl.currency;
      $('rateInput').value = M.formatRate(tpl.rate);
      $('amountInput').value = formatAmountForInput(tpl.fxAmount);
    } else {
      state.formCurrency = 'RUB';
      fxCurrencyShown = '';
      $('rateInput').value = '';
      $('amountInput').value = formatAmountForInput(tpl.amount);
    }
    state.formSplit = false;
    $('splitToggle').checked = false;
    renderSplitRows([]);
    $('commentInput').value = tpl.comment || '';
    $('tagsInput').value = (tpl.tags || []).join(', ');
    showFormError('');
    renderForm();
    toast('Шаблон применён: ' + tpl.category);
  }

  function tplErrorText(code) {
    if (code === 'duplicate') return 'Такой шаблон уже есть.';
    if (code === 'limit') return 'Достигнут предел: не больше ' + M.MAX_TEMPLATES + ' шаблонов.';
    return errorText(code);
  }

  function saveTemplateFromForm() {
    if (state.formType === 'transfer') return;
    if (splitActive()) {
      showFormError('Шаблон для разделённой операции не сохраняется.');
      return;
    }
    // 0.7.33: шаблон может быть валютным — хранит валюту, сумму в валюте и курс.
    const accCur = accountCurrencyById(state.formAccount);
    const cur = accCur !== M.BASE_CURRENCY ? accCur : normalizeFormCurrency(state.formCurrency);
    let amountPart;
    if (cur) {
      const fx = M.parseAmountToKopecks($('amountInput').value);
      if (fx === null) { showFormError(errorText('fxAmount')); focusError('fxAmount'); return; }
      const pr = M.parseRateInput($('rateInput').value);
      if (!pr.ok) { showFormError(errorText('rate')); focusError('rate'); return; }
      amountPart = { currency: cur, fxAmount: $('amountInput').value, rate: pr.rate };
    } else {
      amountPart = { amount: $('amountInput').value };
    }
    const input = Object.assign({}, amountPart, {
      type: state.formType,
      category: state.formCategory,
      subcategory: state.formSubcategory,
      comment: $('commentInput').value,
      tags: $('tagsInput').value,
      accountId: state.formAccount || M.DEFAULT_ACCOUNT_ID
    });
    const res = M.addTemplate(state.data, input, { now: Date.now() });
    if (!res.ok) {
      showFormError(tplErrorText(res.error));
      if (res.error === 'tags') focusError('tags');
      else if (res.error === 'subcategory') focusError('subcategory');
      else if (res.error === 'category') focusError('category');
      else if (res.error === 'account') focusError('account');
      else focusError('amount');
      return;
    }
    state.data = res.data;
    persist();
    showFormError('');
    renderForm();
    updateDataDialog();
    toast('Шаблон сохранён');
  }

  function renderForm() {
    const isTransfer = state.formType === 'transfer';
    // На валютном счёте операция ведётся в валюте счёта (до проверок split/валюты).
    if (accountCurrencyById(state.formAccount) !== M.BASE_CURRENCY) {
      state.formCurrency = accountCurrencyById(state.formAccount);
    }
    if (state.formSplit && (state.formType !== 'expense' || state.formCurrency !== 'RUB')) {
      state.formSplit = false;
      const cb0 = $('splitToggle');
      if (cb0) cb0.checked = false;
      renderSplitRows([]);
    }
    const isSplit = splitActive();
    const segs = document.querySelectorAll('#typeSeg button');
    for (let i = 0; i < segs.length; i++) {
      segs[i].setAttribute('aria-pressed', segs[i].dataset.type === state.formType ? 'true' : 'false');
    }
    const transferBtn = $('txTypeTransferBtn');
    if (transferBtn) transferBtn.hidden = !(activeAccounts().length >= 2 || isTransfer);
    $('txAccountBlock').hidden = isTransfer;
    $('txTransferBlock').hidden = !isTransfer;
    $('txCategoryBlock').hidden = isTransfer || isSplit;
    $('txTagsBlock').hidden = isTransfer;
    // 0.7.33: шаблон можно сохранить и из валютной операции (и на валютном счёте).
    $('txSaveTplBtn').hidden = isTransfer || isSplit;
    $('txCurrencyBlock').hidden = isTransfer || isSplit;
    $('txSplitBlock').hidden = state.formType !== 'expense' || accountCurrencyById(state.formAccount) !== M.BASE_CURRENCY;
    const splitToggle = $('splitToggle');
    if (splitToggle) splitToggle.checked = isSplit;
    $('splitEditor').hidden = !isSplit;
    $('txAmountBlock').hidden = isSplit;
    $('receiptBlock').hidden = isTransfer;
    if ($('txSubcatBlock').hidden && isSplit) $('txSubcatBlock').hidden = true;
    if (isTransfer) {
      $('txSubcatBlock').hidden = true;
      state.formAccount = fillAccountSelect($('txFromSelect'), state.formAccount, { includeArchived: !!state.editingId });
      state.formToAccount = fillAccountSelect($('txToSelect'), state.formToAccount, { includeArchived: !!state.editingId });
      if (state.formToAccount === state.formAccount) {
        const opts = Array.from($('txToSelect').options).filter(function (o) { return o.value !== state.formAccount; });
        if (opts.length) {
          state.formToAccount = opts[0].value;
          $('txToSelect').value = state.formToAccount;
        }
      }
      renderTplChips();
      renderSubcatBlock();
    } else {
      state.formAccount = fillAccountSelect($('txAccountSelect'), state.formAccount, { includeArchived: !!state.editingId });
      if (!isSplit) {
        renderCatChips();
        renderSubcatBlock();
      } else {
        $('txSubcatBlock').hidden = true;
      }
      renderTplChips();
    }
    renderFxBlock();
  }

  function setFormType(type) {
    if (type !== 'income' && type !== 'expense' && type !== 'transfer') return;
    if (type === 'transfer' && activeAccounts().length < 2) return;
    if (type !== state.formType) state.formSubcategory = '';
    if (type !== 'expense' && state.formSplit) {
      state.formSplit = false;
      const cb = $('splitToggle');
      if (cb) cb.checked = false;
      renderSplitRows([]);
    }
    if (type === 'transfer' && state.formType !== 'transfer') {
      const accCur = accountCurrencyById(state.formAccount);
      const opCur = accCur !== M.BASE_CURRENCY ? accCur : normalizeFormCurrency(state.formCurrency);
      if (accCur === M.BASE_CURRENCY && opCur) {
        // Валютная операция на рублёвом счёте → перевод в рублях: пересчитываем сумму
        // по курсу, иначе число в валюте молча стало бы рублями.
        const fx = M.parseAmountToKopecks($('amountInput').value);
        const pr = M.parseRateInput($('rateInput').value);
        const conv = (fx !== null && pr.ok) ? M.convertFx(fx, pr.rate) : null;
        $('amountInput').value = (conv !== null && conv > 0) ? formatAmountForInput(conv) : '';
      }
      state.formCurrency = 'RUB';
      transferToTouched = false;
      $('toAmountInput').value = '';
    }
    state.formType = type;
    if (type === 'transfer') {
      if (!state.formToAccount || state.formToAccount === state.formAccount) {
        const other = activeAccounts().find(function (a) { return a.id !== state.formAccount; });
        state.formToAccount = other ? other.id : '';
      }
    } else {
      const list = M.listCategories(state.data, type);
      const has = list.some(function (c) { return c.key === state.formCategory; });
      if (!has) state.formCategory = list.length ? list[0].key : '';
    }
    showFormError('');
    renderForm();
  }

  function openAddDialog(presetType) {
    if (state.onStart) return;
    state.editingId = null;
    const initialType = presetType === 'income' ? 'income' : 'expense';
    state.formType = initialType;
    const cats = M.listCategories(state.data, initialType);
    state.formCategory = cats.length ? cats[0].key : '';
    state.formSubcategory = '';
    state.formCurrency = 'RUB';
    state.formSplit = false;
    $('splitToggle').checked = false;
    renderSplitRows([]);
    resetFormReceipt();
    state.formAccount = lastUsedAccountId();
    state.formToAccount = '';
    fxCurrencyShown = '';
    transferToTouched = false;
    $('toAmountInput').value = '';
    $('rateInput').value = '';
    $('txDialogTitle').textContent = 'Новая операция';
    $('txDeleteBtn').hidden = true;
    $('txRepeatBtn').hidden = true;
    $('amountInput').value = '';
    $('dateInput').value = M.todayStr();
    $('commentInput').value = '';
    $('commentInput').placeholder = 'Необязательно';
    $('tagsInput').value = '';
    showFormError('');
    renderForm();
    openDialog($('txDialog'), $('amountInput'));
  }

  /** Открывает новую операцию нужного типа: 'income' (доход) или 'expense' (расход). */
  function requestNewOperation(type) {
    const t = type === 'income' ? 'income' : 'expense';
    if (state.onStart) { state.pendingNew = t; return; }
    setTimeout(function () { openAddDialog(t); }, 60);
  }

  function openEditDialog(id) {
    const tx = state.data.transactions.find(function (t) { return t.id === id; });
    if (!tx) return;
    state.editingId = id;
    state.formType = tx.type;
    state.formCategory = tx.category || '';
    state.formSubcategory = tx.subcategory || '';
    state.formCurrency = tx.type === 'transfer' ? 'RUB' : (tx.currency || 'RUB');
    state.formSplit = Array.isArray(tx.splits) && tx.splits.length > 0;
    $('splitToggle').checked = state.formSplit;
    if (state.formSplit) {
      renderSplitRows(tx.splits.map(function (p) {
        return { category: p.category, subcategory: p.subcategory || '', amount: formatAmountForInput(p.amount) };
      }));
    } else {
      renderSplitRows([]);
    }
    state.formAccount = tx.accountId || M.DEFAULT_ACCOUNT_ID;
    state.formToAccount = tx.toAccountId || '';
    if (tx.type === 'transfer') {
      if (!state.formToAccount || state.formToAccount === state.formAccount) {
        const other = activeAccounts().find(function (a) { return a.id !== state.formAccount; });
        state.formToAccount = other ? other.id : '';
      }
      $('txDialogTitle').textContent = 'Редактировать перевод';
    } else {
      $('txDialogTitle').textContent = 'Редактировать операцию';
    }
    const srcCur = accountCurrencyById(state.formAccount);
    const editCurCode = srcCur !== M.BASE_CURRENCY ? srcCur : (tx.currency || 'RUB');
    state.formCurrency = tx.type === 'transfer' ? 'RUB' : editCurCode;
    fxCurrencyShown = normalizeFormCurrency(editCurCode);
    $('txDeleteBtn').hidden = false;
    $('txRepeatBtn').hidden = false;
    $('amountInput').value = tx.currency ? formatAmountForInput(tx.fxAmount)
      : (tx.splits ? '' : formatAmountForInput(tx.amount));
    $('rateInput').value = tx.currency ? M.formatRate(tx.rate) : '';
    if (tx.type === 'transfer' && tx.toAmount !== undefined) {
      $('toAmountInput').value = formatAmountForInput(tx.toAmount);
      transferToTouched = true;
    } else {
      $('toAmountInput').value = '';
      transferToTouched = false;
    }
    $('dateInput').value = tx.date;
    $('commentInput').value = tx.comment || '';
    $('tagsInput').value = (tx.tags || []).join(', ');
    resetFormReceipt();
    loadReceiptForForm(tx.id);
    showFormError('');
    renderForm();
    openDialog($('txDialog'), tx.splits ? $('splitRows').querySelector('.split-amount') || $('dateInput') : $('amountInput'));
  }

  function saveTx(e) {
    e.preventDefault();
    const isTransfer = state.formType === 'transfer';
    const isSplit = splitActive();
    const accCur = accountCurrencyById(state.formAccount);
    const cur = isTransfer || isSplit ? '' : (accCur !== M.BASE_CURRENCY ? accCur : normalizeFormCurrency(state.formCurrency));
    const input = {
      type: state.formType,
      date: $('dateInput').value,
      comment: $('commentInput').value,
      accountId: state.formAccount || M.DEFAULT_ACCOUNT_ID
    };
    if (isTransfer) {
      const toCur = accountCurrencyById(state.formToAccount);
      input.toAccountId = state.formToAccount;
      if (accCur !== M.BASE_CURRENCY) {
        input.currency = accCur;
        input.fxAmount = $('amountInput').value;
        const pr = M.parseRateInput($('rateInput').value);
        if (!pr.ok) {
          showFormError(errorText('rate'));
          focusError('rate');
          return;
        }
        input.rate = pr.rate;
      } else {
        // 0.7.15: явный сброс валюты — иначе при правке валютного перевода в рублёвый модель унаследует старую валюту.
        input.currency = '';
        input.amount = $('amountInput').value;
      }
      if (accCur !== toCur) {
        if (toCur !== M.BASE_CURRENCY) input.toCurrency = toCur;
        input.toAmount = $('toAmountInput').value;
      }
    } else {
      input.tags = $('tagsInput').value;
      if (isSplit) {
        input.splits = readSplitRows().map(function (r) {
          return { category: r.category, subcategory: r.subcategory, amount: r.amount };
        });
      } else {
        input.category = state.formCategory;
        input.subcategory = state.formSubcategory;
        // Обычная операция: если раньше была разделённой, снимаем разделение.
        input.splits = [];
        if (cur) {
          input.currency = cur;
          input.fxAmount = $('amountInput').value;
          const pr = M.parseRateInput($('rateInput').value);
          if (!pr.ok) {
            showFormError(errorText('rate'));
            focusError('rate');
            return;
          }
          input.rate = pr.rate;
        } else {
          // 0.7.15: явный сброс валюты — иначе при правке валютной операции в рубли модель унаследует старую валюту.
          input.currency = '';
          input.amount = $('amountInput').value;
        }
      }
    }
    const now = Date.now();
    const res = state.editingId
      ? M.editTransaction(state.data, state.editingId, input, { now: now })
      : M.addTransaction(state.data, input, { now: now });
    if (!res.ok) {
      showFormError(errorText(res.error));
      focusError(res.error);
      return;
    }
    const wasEdit = !!state.editingId;
    const savedId = res.tx ? res.tx.id : state.editingId;
    state.data = res.data;
    persist();
    persistReceiptForTx(savedId);
    closeDialog($('txDialog'));
    renderAll();
    updateDataDialog();
    if (isTransfer) toast(wasEdit ? 'Перевод обновлён' : 'Перевод добавлен');
    else toast(wasEdit ? 'Операция обновлена' : 'Операция добавлена');
  }

  /** «Повторить»: копия операции с датой сегодня (новая запись). */
  function repeatEditing() {
    const tx = state.data.transactions.find(function (t) { return t.id === state.editingId; });
    if (!tx) return;
    state.editingId = null;
    resetFormReceipt();
    $('txDialogTitle').textContent = tx.type === 'transfer' ? 'Новый перевод' : 'Новая операция';
    $('txDeleteBtn').hidden = true;
    $('txRepeatBtn').hidden = true;
    $('dateInput').value = M.todayStr();
    showFormError('');
    renderForm();
    try {
      if (splitActive()) {
        const inp = $('splitRows').querySelector('.split-amount');
        if (inp) inp.focus();
      } else {
        $('amountInput').focus();
        $('amountInput').select();
      }
    } catch (e) { /* фокус не критичен */ }
  }

  function deleteEditing() {
    const id = state.editingId;
    if (!id) return;
    const tx = state.data.transactions.find(function (t) { return t.id === id; });
    if (!tx) return;
    let label;
    if (tx.type === 'transfer') {
      const fromCur = accountCurrencyById(tx.accountId);
      const toCur = accountCurrencyById(tx.toAccountId);
      let sumText = tx.currency ? M.formatForeign(tx.fxAmount, tx.currency) : fmt(tx.amount);
      if (fromCur !== toCur && tx.toAmount !== undefined) sumText += ' → ' + M.formatForeign(tx.toAmount, toCur);
      label = 'перевод «' + accountName(tx.accountId) + ' → ' + accountName(tx.toAccountId) + '» на ' +
        sumText + ' (' + tx.date + ')';
    } else {
      const sumText = tx.currency ? M.formatForeign(tx.fxAmount, tx.currency) + ' (≈ ' + fmt(tx.amount) + ')' : fmt(tx.amount);
      label = (tx.type === 'income' ? 'доход' : 'расход') + ' «' + tx.category + '» на ' +
        sumText + ' (' + tx.date + ')';
    }
    if (!window.confirm('Удалить ' + label + '?')) return;
    const res = M.removeTransaction(state.data, id);
    if (!res.ok) {
      toast('Не удалось удалить операцию', 'error');
      return;
    }
    state.data = res.data;
    persist();
    removeReceiptForTx(id);
    closeDialog($('txDialog'));
    renderAll();
    updateDataDialog();
    toast(tx.type === 'transfer' ? 'Перевод удалён' : 'Операция удалена');
  }

  // ============================ Счета (0.5.0) ============================

  /** Группы счетов для отображения (0.7.11): именованные первыми, «Без группы» в конце. */
  function accountGroupsOf(items, bal) {
    // 0.7.12: группы без учёта регистра («Банки» и «банки» — одна группа, имя — первое встреченное).
    const byKey = Object.create(null);
    const order = [];
    items.forEach(function (a) {
      const name = a.group || '';
      const key = name.toLowerCase();
      if (!byKey[key]) { byKey[key] = { name: name, items: [] }; order.push(key); }
      byKey[key].items.push(a);
    });
    const named = order.filter(function (k) { return k !== ''; });
    const ordered = named.concat(order.indexOf('') !== -1 ? [''] : []);
    return ordered.map(function (key) {
      const g = byKey[key];
      const ginfo = (bal.groups || []).find(function (x) { return (x.name || '').toLowerCase() === key; }) || null;
      return {
        name: g.name, items: g.items,
        total: ginfo ? ginfo.total : 0,
        complete: ginfo ? ginfo.complete : true,
        missingRates: ginfo ? ginfo.missingRates : []
      };
    });
  }

  /** Выводит счета по группам с заголовком и итогом группы (если группы вообще есть). */
  function renderAccountGroups(box, items, bal, renderItem) {
    const groups = accountGroupsOf(items, bal);
    const hasNamed = groups.some(function (g) { return g.name !== ''; });
    groups.forEach(function (g) {
      if (hasNamed) {
        const head = document.createElement('div');
        head.className = 'account-group-head';
        const nm = document.createElement('span');
        nm.className = 'account-group-name';
        nm.textContent = g.name || 'Без группы';
        const total = document.createElement('span');
        total.className = 'account-group-total' + (g.complete ? '' : ' is-incomplete');
        total.textContent = fmt(g.total) + (g.complete ? '' : ' · нет курса: ' + g.missingRates.join(', '));
        head.appendChild(nm);
        head.appendChild(total);
        box.appendChild(head);
      }
      g.items.forEach(function (a) { renderItem(a); });
    });
  }

  function renderAccounts() {
    const box = $('accountsCards');
    const totalEl = $('accountsTotal');
    if (!box || !totalEl) return;
    clear(box);
    const bal = M.accountBalances(state.data, getRates());
    const items = bal.items.filter(function (a) { return !a.archived; });
    const missing = bal.complete ? '' : ' · нет курса: ' + bal.missingRates.join(', ');
    totalEl.textContent = 'Всего на счетах: ' + fmt(bal.total) + missing;
    totalEl.classList.toggle('is-incomplete', !bal.complete);
    renderAccountGroups(box, items, bal, function (a) {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'account-card' + (a.excluded ? ' is-excluded' : '') + (a.balance < 0 ? ' is-negative' : '');
      card.dataset.accountId = a.id;
      card.setAttribute('aria-label', 'Счета: ' + a.name + ', ' + fmtAcc(a.balance, a.currency));
      const ic = document.createElement('span');
      ic.className = 'account-card-icon';
      ic.appendChild(iconEl(accountKindInfo(a.kind).icon));
      const main = document.createElement('span');
      main.className = 'account-card-main';
      const nm = document.createElement('span');
      nm.className = 'account-card-name';
      nm.textContent = a.name + (a.currency !== M.BASE_CURRENCY ? ' · ' + a.currency : '');
      const balEl = document.createElement('span');
      balEl.className = 'account-card-balance';
      balEl.textContent = fmtAcc(a.balance, a.currency);
      main.appendChild(nm);
      main.appendChild(balEl);
      if (a.kind === 'credit' && a.creditLimit > 0) {
        const cr = document.createElement('span');
        cr.className = 'account-card-credit';
        cr.textContent = 'долг ' + fmtAcc(a.debt, a.currency) + ' · ' + creditAvailText(a);
        main.appendChild(cr);
      }
      card.appendChild(ic);
      card.appendChild(main);
      if (a.excluded) {
        const badge = document.createElement('span');
        badge.className = 'account-badge';
        badge.textContent = 'вне баланса';
        card.appendChild(badge);
      }
      box.appendChild(card);
    });
  }

  function renderAccountFilter() {
    const sel = $('accountFilter');
    if (!sel) return;
    const accounts = accountsNow();
    if (state.accountFilter !== 'all' && !accounts.some(function (a) { return a.id === state.accountFilter; })) {
      state.accountFilter = 'all';
    }
    clear(sel);
    const all = document.createElement('option');
    all.value = 'all';
    all.textContent = 'Все счета';
    sel.appendChild(all);
    accounts.forEach(function (a) {
      const o = document.createElement('option');
      o.value = a.id;
      o.textContent = a.name + (a.currency ? ' (' + a.currency + ')' : '') +
        (a.archived ? ' (архив)' : (a.excluded ? ' (вне баланса)' : ''));
      sel.appendChild(o);
    });
    sel.value = state.accountFilter;
  }

  function renderAccountsList() {
    const box = $('accountsList');
    if (!box) return;
    clear(box);
    const bal = M.accountBalances(state.data, getRates());
    renderAccountGroups(box, bal.items, bal, function (a) {
      const row = document.createElement('div');
      row.className = 'account-row' + (a.archived ? ' is-archived' : '');
      const ic = document.createElement('span');
      ic.className = 'account-row-icon';
      ic.appendChild(iconEl(accountKindInfo(a.kind).icon));
      const main = document.createElement('span');
      main.className = 'account-row-main';
      const nm = document.createElement('span');
      nm.className = 'account-row-name';
      nm.textContent = a.name;
      if (a.id === M.DEFAULT_ACCOUNT_ID) {
        const b = document.createElement('span');
        b.className = 'profile-badge';
        b.textContent = 'основной';
        nm.appendChild(b);
      }
      if (a.archived) {
        const b = document.createElement('span');
        b.className = 'profile-badge';
        b.textContent = 'архив';
        nm.appendChild(b);
      }
      if (a.excluded) {
        const b = document.createElement('span');
        b.className = 'profile-badge';
        b.textContent = 'вне баланса';
        nm.appendChild(b);
      }
      const meta = document.createElement('span');
      meta.className = 'account-row-meta';
      let metaText = accountKindInfo(a.kind).label + ' · ' + fmtAcc(a.balance, a.currency);
      if (a.kind === 'credit' && a.creditLimit > 0) {
        metaText += ' · долг ' + fmtAcc(a.debt, a.currency) + ' · ' + creditAvailText(a);
      }
      metaText += a.currency !== M.BASE_CURRENCY && a.balanceRub !== null
        ? ' (≈ ' + fmt(a.balanceRub) + ')'
        : (a.currency !== M.BASE_CURRENCY && !a.archived && !a.excluded ? ' (нет курса)' : '');
      meta.textContent = metaText;
      main.appendChild(nm);
      main.appendChild(meta);

      const reconcile = document.createElement('button');
      reconcile.type = 'button';
      reconcile.className = 'icon-btn ghost profile-row-act';
      reconcile.dataset.action = 'reconcile';
      reconcile.dataset.id = a.id;
      reconcile.title = 'Сверить баланс';
      reconcile.setAttribute('aria-label', 'Сверить баланс счёта ' + a.name);
      reconcile.appendChild(iconEl('check'));

      const edit = document.createElement('button');
      edit.type = 'button';
      edit.className = 'icon-btn ghost profile-row-act';
      edit.dataset.action = 'edit';
      edit.dataset.id = a.id;
      edit.title = 'Изменить';
      edit.setAttribute('aria-label', 'Изменить счёт ' + a.name);
      edit.appendChild(iconEl('edit'));

      const arch = document.createElement('button');
      arch.type = 'button';
      arch.className = 'icon-btn ghost profile-row-act';
      arch.dataset.action = 'archive';
      arch.dataset.id = a.id;
      arch.title = a.archived ? 'Вернуть из архива' : 'В архив';
      arch.setAttribute('aria-label', (a.archived ? 'Вернуть из архива счёт ' : 'Архивировать счёт ') + a.name);
      arch.appendChild(iconEl(a.archived ? 'rotate' : 'file'));

      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'icon-btn ghost profile-row-act profile-row-del';
      del.dataset.action = 'delete';
      del.dataset.id = a.id;
      del.title = 'Удалить';
      del.setAttribute('aria-label', 'Удалить счёт ' + a.name);
      del.appendChild(iconEl('trash'));
      if (a.id === M.DEFAULT_ACCOUNT_ID) del.hidden = true;

      row.appendChild(ic);
      row.appendChild(main);
      row.appendChild(reconcile);
      row.appendChild(edit);
      row.appendChild(arch);
      row.appendChild(del);
      box.appendChild(row);
    });
  }

  // ============================ Сверка баланса (0.7.11) ============================

  function signedForInput(kopecks) {
    return kopecks < 0 ? '-' + formatAmountForInput(-kopecks) : formatAmountForInput(kopecks);
  }

  function showReconcileError(msg) {
    const el = $('reconcileError');
    if (!el) return;
    el.textContent = msg || '';
    el.hidden = !msg;
  }

  function reconcileErrorText(code) {
    if (code === 'amount') return 'Введите фактический остаток числом (можно с минусом, до копеек).';
    if (code === 'not_found') return 'Счёт не найден.';
    if (code === 'archived') return 'Счёт в архиве — сначала верните его из архива.';
    if (code === 'rate') return 'Не задан курс для валюты счёта — откройте «Курсы валют» и задайте курс.';
    if (code === 'fxAmount') return 'Разница слишком мала: в рублях это меньше копейки. Для дешёвой валюты сверка недоступна — измените остаток или проверьте курс.';
    if (code === 'account' || code === 'accountCurrency') return 'Счёт недоступен для операции — выберите активный рублёвый счёт.';
    if (code === 'comment') return 'Комментарий слишком длинный (до 200 символов).';
    if (code === 'date') return 'Укажите корректную дату.';
    return 'Не удалось сверить баланс.';
  }

  function openReconcileDialog(id) {
    const acc = accountsNow().find(function (a) { return a.id === id; });
    if (!acc) return;
    const bal = M.accountBalances(state.data, getRates());
    const item = bal.items.find(function (a) { return a.id === id; });
    if (!item) return;
    state.reconcileAccountId = id;
    // 0.7.60: сверка доступна и у архивного счёта — например, чтобы обнулить остаток.
    $('reconcileAccountName').textContent = 'Счёт: ' + item.name +
      (item.currency !== M.BASE_CURRENCY ? ' · ' + item.currency : '') +
      (item.archived ? ' · в архиве' : '') +
      (item.kind === 'credit' && item.creditLimit > 0
        ? ' · лимит ' + M.formatForeign(item.creditLimit, item.currency)
        : '');
    $('reconcileNow').textContent = 'Сейчас в приложении: ' + M.formatForeign(item.balance, item.currency);
    $('reconcileAmountLabel').textContent = 'Фактический остаток, ' + currencyUnit(item.currency);
    $('reconcileAmountInput').value = signedForInput(item.balance);
    showReconcileError('');
    openDialog($('reconcileDialog'), $('reconcileAmountInput'));
  }

  function submitReconcileDialog(e) {
    e.preventDefault();
    const id = state.reconcileAccountId;
    if (!id) return;
    const res = M.reconcileAccount(state.data, id, $('reconcileAmountInput').value, {
      now: Date.now(),
      today: M.todayStr(),
      rates: getRates()
    });
    if (!res.ok) {
      showReconcileError(reconcileErrorText(res.error));
      return;
    }
    state.reconcileAccountId = null;
    closeDialog($('reconcileDialog'));
    if (!res.tx) {
      toast('Баланс уже совпадает — изменений нет');
      return;
    }
    state.data = res.data;
    persist();
    renderAll();
    updateDataDialog();
    if ($('accountsDialog').open) renderAccountsList();
    const amount = fmt(Math.abs(res.delta));
    toast('Баланс сверен: ' + (res.tx.type === 'income' ? 'доход +' : 'расход −') + amount);
  }

  function openAccountsDialog() {
    renderAccountsList();
    openDialog($('accountsDialog'));
  }

  function showAccountError(msg) {
    const el = $('accountError');
    el.textContent = msg || '';
    el.hidden = !msg;
  }

  function accountErrorText(code) {
    if (code === 'name') return 'Укажите название счёта (от 1 до ' + M.MAX_ACCOUNT_NAME_LEN + ' символов).';
    if (code === 'duplicate') return 'Счёт с таким названием уже есть.';
    if (code === 'limit') return 'Достигнут лимит счетов (' + M.MAX_ACCOUNTS + ').';
    if (code === 'amount') return 'Укажите корректный начальный остаток (0 или больше, до копеек).';
    if (code === 'kind') return 'Выберите тип счёта.';
    if (code === 'currency') return 'Выберите валюту счёта из списка.';
    if (code === 'currencyInUse') return 'У счёта уже есть операции, переводы, регулярные платежи или шаблоны — валюту менять нельзя. Архивируйте счёт и создайте новый.';
    if (code === 'last') return 'Нельзя оставить профиль без активных счетов — верните счёт из архива или создайте новый.';
    if (code === 'default') return 'Основной счёт нельзя удалить — его можно архивировать, если есть другой счёт.';
    if (code === 'in_use') return 'Счёт используется в операциях или шаблонах — архивируйте его.';
    if (code === 'group') return 'Группа счёта — до ' + M.MAX_ACCOUNT_GROUP_LEN + ' символов (или оставьте пусто).';
    if (code === 'creditLimit') return 'Укажите кредитный лимит больше 0 (до копеек) или оставьте поле пустым.';
    if (code === 'archived') return 'Счёт в архиве — сначала верните его из архива.';
    if (code === 'rate') return 'Не задан курс для валюты счёта — откройте «Курсы валют» и задайте курс.';
    if (code === 'not_found') return 'Счёт не найден.';
    return 'Не удалось сохранить: хранилище недоступно или переполнено.';
  }

  function updateAccountCurrencyUi(inUse) {
    const sel = $('accountCurrencySelect');
    const cur = state.accountCurrency || M.BASE_CURRENCY;
    if (sel) {
      sel.disabled = !!inUse;
      try { sel.value = cur; } catch (e) { /* нет опции — не критично */ }
    }
    const label = $('accountInitialLabel');
    if (label) label.textContent = 'Начальный остаток, ' + currencyUnit(cur);
    const inp = $('accountInitialInput');
    if (inp) inp.placeholder = cur === M.BASE_CURRENCY ? '0' : '0 (' + cur + ')';
    const creditLabel = $('accountCreditLimitLabel');
    if (creditLabel) creditLabel.textContent = 'Кредитный лимит, ' + currencyUnit(cur);
    const creditInp = $('accountCreditLimitInput');
    if (creditInp) creditInp.placeholder = cur === M.BASE_CURRENCY ? '0' : '0 (' + cur + ')';
    const hint = $('accountCurrencyHint');
    if (hint) {
      if (inUse) hint.textContent = 'У счёта уже есть операции, переводы, регулярные платежи или шаблоны — валюту менять нельзя. Чтобы сменить валюту, архивируйте счёт и создайте новый.';
      else if (state.accountEditingId) hint.textContent = 'У счёта пока нет записей — валюту можно изменить; остаток и операции будут в новой валюте.';
      else hint.textContent = 'Остаток и операции на счёте — в валюте счёта. Переводы между валютами считаются по курсу из «Курсы валют».';
    }
  }

  /** Показывает поле кредитного лимита только у «Кредитной карты» (0.7.11). */
  function updateAccountKindUi() {
    const wrap = $('accountCreditWrap');
    if (wrap) wrap.hidden = state.accountKind !== 'credit';
    // 0.7.12: лимит относится только к «Кредитной карте» — у другого типа очищаем,
    // чтобы скрытое поле не мешало сохранению.
    if (state.accountKind !== 'credit' && $('accountCreditLimitInput')) $('accountCreditLimitInput').value = '';
  }

  /** Подсказки существующих групп счетов в форме счёта (0.7.11). */
  function renderAccountGroupOptions() {
    const dl = $('accountGroupList');
    if (!dl) return;
    clear(dl);
    const seen = Object.create(null);
    accountsNow().forEach(function (a) {
      if (!a.group || seen[a.group]) return;
      seen[a.group] = true;
      const o = document.createElement('option');
      o.value = a.group;
      dl.appendChild(o);
    });
  }

  function renderAccountKindChips() {
    const box = $('accountKindChips');
    clear(box);
    M.ACCOUNT_KINDS.forEach(function (k) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'cat-chip';
      b.dataset.kind = k.key;
      b.setAttribute('aria-pressed', state.accountKind === k.key ? 'true' : 'false');
      b.appendChild(iconEl(k.icon));
      const label = document.createElement('span');
      label.textContent = k.label;
      b.appendChild(label);
      box.appendChild(b);
    });
  }

  function suggestAccountKind(name) {
    const n = String(name || '').toLowerCase();
    if (/кредит/.test(n)) return 'credit';
    if (/налич|кошел|^нал/.test(n)) return 'cash';
    if (/накоп|копил|вклад|депозит|сберсч|сберег/.test(n)) return 'savings';
    if (/сбер|т-банк|тбанк|тинькоф|озон|ozon|халва|карт|альфа|втб|райф|банк/.test(n)) return 'card';
    return '';
  }

  function openAccountDialog(id, origin) {
    const accounts = accountsNow();
    const acc = id ? accounts.find(function (a) { return a.id === id; }) : null;
    state.accountEditingId = acc ? acc.id : null;
    state.accountDialogOrigin = origin || null;
    state.accountKind = acc ? acc.kind : 'card';
    state.accountCurrency = acc ? (acc.currency || M.BASE_CURRENCY) : M.BASE_CURRENCY;
    fillAccountCurrencySelect();
    const inUse = acc ? M.accountInUse(state.data, acc.id) : false;
    $('accountDialogTitle').textContent = acc ? 'Изменить счёт' : 'Новый счёт';
    $('accountNameInput').value = acc ? acc.name : '';
    // 0.7.60: у существующего счёта показываем текущий остаток — поле «Начальный остаток» его не меняет.
    const balNote = $('accountBalanceNote');
    if (balNote) {
      const balItem = acc ? M.accountBalances(state.data, getRates()).items.find(function (x) { return x.id === acc.id; }) : null;
      if (balItem) {
        balNote.textContent = 'Сейчас на счёте: ' + M.formatForeign(balItem.balance, balItem.currency) +
          '. Чтобы изменить текущий остаток, закройте форму и нажмите галочку «Сверить баланс» в списке счетов (там есть «В ноль»).';
        balNote.hidden = false;
      } else {
        balNote.textContent = '';
        balNote.hidden = true;
      }
    }
    $('accountGroupInput').value = acc && acc.group ? acc.group : '';
    $('accountCreditLimitInput').value = acc && acc.creditLimit ? formatAmountForInput(acc.creditLimit) : '';
    $('accountInitialInput').value = acc && acc.initial ? formatAmountForInput(acc.initial) : '';
    $('accountIncludedCheck').checked = acc ? !acc.excluded : true;
    renderAccountGroupOptions();
    showAccountError('');
    renderAccountKindChips();
    updateAccountKindUi();
    updateAccountCurrencyUi(inUse);
    openDialog($('accountDialog'), $('accountNameInput'));
  }

  function submitAccountDialog(e) {
    e.preventDefault();
    const input = {
      name: $('accountNameInput').value,
      kind: state.accountKind,
      group: $('accountGroupInput').value,
      currency: $('accountCurrencySelect').value || state.accountCurrency || M.BASE_CURRENCY,
      creditLimit: $('accountCreditLimitInput').value,
      initial: $('accountInitialInput').value,
      excluded: !$('accountIncludedCheck').checked
    };
    const now = Date.now();
    const editingId = state.accountEditingId;
    const res = editingId
      ? M.editAccount(state.data, editingId, input, { now: now })
      : M.addAccount(state.data, input, { now: now });
    if (!res.ok) {
      showAccountError(accountErrorText(res.error));
      if (res.error === 'name') $('accountNameInput').focus();
      else if (res.error === 'group') $('accountGroupInput').focus();
      else if (res.error === 'creditLimit') $('accountCreditLimitInput').focus();
      return;
    }
    const accId = res.account.id;
    state.data = res.data;
    persist();
    closeDialog($('accountDialog'));
    if (state.accountDialogOrigin === 'tx' && $('txDialog').open) state.formAccount = accId;
    if (state.accountDialogOrigin === 'rec' && $('recDialog').open) state.recAccount = accId;
    state.accountDialogOrigin = null;
    state.accountEditingId = null;
    renderAll();
    updateDataDialog();
    if ($('accountsDialog').open) renderAccountsList();
    if ($('txDialog').open) renderForm();
    if ($('recDialog').open) renderRecForm();
    if ($('csvDialog').open) renderCsvAccountSelect();
    toast(editingId ? 'Счёт сохранён: ' + res.account.name : 'Счёт создан: ' + res.account.name);
  }

  function toggleArchiveAccount(id) {
    const acc = accountsNow().find(function (a) { return a.id === id; });
    if (!acc) return;
    const res = M.editAccount(state.data, id, { archived: !acc.archived }, { now: Date.now() });
    if (!res.ok) { toast(accountErrorText(res.error), 'error'); return; }
    state.data = res.data;
    persist();
    renderAll();
    updateDataDialog();
    renderAccountsList();
    if ($('txDialog').open) renderForm();
    if ($('recDialog').open) renderRecForm();
    const offRec = res.disabledRecurring || 0;
    toast(res.account.archived
      ? 'Счёт в архиве: ' + res.account.name + (offRec > 0 ? ' · регулярных платежей выключено: ' + offRec : '')
      : 'Счёт возвращён: ' + res.account.name);
  }

  function deleteAccountById(id) {
    const acc = accountsNow().find(function (a) { return a.id === id; });
    if (!acc) return;
    // 0.7.60: последний активный счёт не удаляется — проверяем до подтверждения.
    if (!acc.archived && !accountsNow().some(function (a) { return a.id !== id && !a.archived; })) {
      toast(accountErrorText('last'), 'error');
      return;
    }
    // 0.7.60: счёт с операциями удаляется вместе с ними — с явным подтверждением и списком.
    const usage = M.accountUsage(state.data, id);
    let force = false;
    let msg = 'Удалить счёт «' + acc.name + '»?';
    if (usage.inUse) {
      const parts = [];
      if (usage.transactions) parts.push('операции — ' + usage.transactions);
      if (usage.transfers) parts.push('переводы — ' + usage.transfers);
      if (usage.recurring) parts.push('регулярные платежи — ' + usage.recurring);
      if (usage.templates) parts.push('шаблоны — ' + usage.templates);
      if (usage.plans) parts.push('пункты плана — ' + usage.plans);
      msg += ' Вместе со счётом будут удалены: ' + parts.join(', ') + '. Это действие нельзя отменить.';
      force = true;
    }
    if (!window.confirm(msg)) return;
    const res = M.removeAccount(state.data, id, { force: force });
    if (!res.ok) {
      toast(accountErrorText(res.error), 'error');
      return;
    }
    state.data = res.data;
    if (state.accountFilter === id) state.accountFilter = 'all';
    persist();
    renderAll();
    updateDataDialog();
    renderAccountsList();
    if ($('txDialog').open) renderForm();
    if ($('recDialog').open) renderRecForm();
    toast('Счёт удалён: ' + acc.name + (force ? ' · удалено записей: ' + usage.total : ''));
  }

  function renderCsvAccountSelect() {
    const sel = $('csvAccountSelect');
    if (!sel) return;
    const accounts = accountsNow().filter(function (a) { return !a.archived; });
    clear(sel);
    accounts.forEach(function (a) {
      const o = document.createElement('option');
      o.value = a.id;
      o.textContent = a.name + (a.currency ? ' (' + a.currency + ')' : '');
      sel.appendChild(o);
    });
    sel.value = lastUsedAccountId();
  }

  /** Пересчитывает сводку CSV под выбранный в диалоге счёт (и блокирует «Добавить», если новых нет). */
  /** 0.7.71: предпросмотр распознанных операций (CSV/Excel/PDF) — первые 8 строк до добавления. */
  function renderCsvPreview(parsed) {
    const el = $('csvPreview');
    if (!el) return;
    clear(el);
    const list = parsed && Array.isArray(parsed.transactions) ? parsed.transactions : [];
    if (!list.length) { el.hidden = true; return; }
    // 0.7.74: окно предпросмотра (первые 8 + «и ещё N») считается в модели — csvPreviewRows.
    const pv = M.csvPreviewRows(list, 8);
    pv.rows.forEach(function (it) {
      if (!it) return;
      const row = document.createElement('div');
      row.className = 'csv-preview-row';
      const d = document.createElement('span');
      d.className = 'csv-preview-date';
      d.textContent = dateLabelRu(it.date);
      const desc = document.createElement('span');
      desc.className = 'csv-preview-desc';
      desc.textContent = (it.category ? it.category + ' · ' : '') + (it.comment || 'Без описания');
      const sum = document.createElement('span');
      sum.className = 'csv-preview-sum ' + (it.type === 'income' ? 'is-income' : (it.type === 'expense' ? 'is-expense' : ''));
      const sign = it.type === 'expense' ? '−' : (it.type === 'income' ? '+' : '↔ ');
      sum.textContent = sign + (typeof it.amount === 'number' ? fmt(it.amount) : '');
      row.appendChild(d);
      row.appendChild(desc);
      row.appendChild(sum);
      el.appendChild(row);
    });
    if (pv.more > 0) {
      const more = document.createElement('div');
      more.className = 'csv-preview-more';
      more.textContent = '… и ещё ' + pv.more + ' ' + plural(pv.more, ['операция', 'операции', 'операций']);
      el.appendChild(more);
    }
    el.hidden = false;
  }

  function updateCsvSummary() {
    const parsed = state.pendingCsv;
    renderCsvPreview(parsed);
    if (!parsed) return null;
    const accId = $('csvAccountSelect').value || M.DEFAULT_ACCOUNT_ID;
    const preview = M.importCsvTransactions(state.data, parsed.transactions, {
      now: Date.now(),
      accountId: accId === M.DEFAULT_ACCOUNT_ID ? undefined : accId
    });
    const skipped = (parsed.skipped || 0) + (preview.skipped || 0);
    const label = parsed.sourceLabel ? parsed.sourceLabel + ' · ' : '';
    const btn = $('csvImportConfirmBtn');
    if (preview.added === 0) {
      $('csvSummary').textContent = label + 'Новых операций нет' +
        (preview.duplicates ? ' — все ' + preview.duplicates + ' уже есть на этом счёте' : '') +
        (skipped ? ' · пропущено строк: ' + skipped : '') + '.';
      if (btn) btn.disabled = true;
    } else {
      $('csvSummary').textContent = label + 'Найдено операций: ' + parsed.transactions.length +
        ' · будет добавлено: ' + preview.added +
        (preview.duplicates ? ' · дублей: ' + preview.duplicates : '') +
        (skipped ? ' · пропущено строк: ' + skipped : '') + '.';
      if (btn) btn.disabled = false;
    }
    return preview;
  }

  function submitCsvImport(e) {
    e.preventDefault();
    const parsed = state.pendingCsv;
    if (!parsed) { closeDialog($('csvDialog')); return; }
    const accId = $('csvAccountSelect').value || M.DEFAULT_ACCOUNT_ID;
    const res = M.importCsvTransactions(state.data, parsed.transactions, {
      now: Date.now(),
      accountId: accId === M.DEFAULT_ACCOUNT_ID ? undefined : accId
    });
    const skipped = (parsed.skipped || 0) + (res.skipped || 0);
    const folderFiles = pendingFolderFiles;
    state.pendingCsv = null;
    pendingFolderFiles = null;
    closeDialog($('csvDialog'));
    if (res.added === 0) {
      toast('Новых операций нет' + (res.duplicates ? ' — все ' + res.duplicates + ' уже есть' : '') +
        (skipped ? '; пропущено строк: ' + skipped : ''), 'error');
      return;
    }
    state.data = res.data;
    if (folderFiles && folderFiles.length && importFolder) {
      folderFiles.forEach(function (g) { importSeen[importFolder + '|' + g.name] = g.sig; });
      saveImportSeen();
    }
    resetView();
    persist();
    renderAll();
    updateDataDialog();
    toast('Добавлено из выписки: ' + res.added + (res.duplicates ? ', дублей: ' + res.duplicates : '') +
      (skipped ? ', пропущено: ' + skipped : ''));
  }

  // ============================ Данные: экспорт / импорт / очистка ============================

  function resetView() {
    state.view = { mode: 'month', anchor: M.todayStr() };
    state.filter = 'all';
    state.query = '';
    state.accountFilter = 'all';
    state.tagFilter = 'all';
    $('searchInput').value = '';
    const chips = document.querySelectorAll('#typeFilter .chip');
    for (let i = 0; i < chips.length; i++) {
      const active = chips[i].dataset.filter === 'all';
      chips[i].classList.toggle('active', active);
      chips[i].setAttribute('aria-pressed', active ? 'true' : 'false');
    }
    renderAccountFilter();
  }

  function renderTplManager() {
    const box = $('tplList');
    if (!box) return;
    clear(box);
    const list = M.listTemplates(state.data);
    $('tplEmpty').hidden = list.length > 0;
    const cnt = $('tplCount');
    if (cnt) cnt.textContent = list.length ? 'Шаблонов: ' + list.length + ' из ' + M.MAX_TEMPLATES : '';
    list.forEach(function (t) {
      const item = document.createElement('div');
      item.className = 'tpl-item';
      const ic = document.createElement('span');
      ic.className = 'tx-icon';
      ic.style.setProperty('--cat-color', categoryColor(t.type, t.category));
      ic.appendChild(iconEl(categoryIconName(t.type, t.category)));
      const main = document.createElement('span');
      main.className = 'tpl-main';
      const title = document.createElement('span');
      title.className = 'tpl-title';
      title.textContent = (t.type === 'income' ? 'Доход' : 'Расход') + ' · ' + t.category +
        (t.subcategory ? ' · ' + t.subcategory : '');
      const sub = document.createElement('span');
      sub.className = 'tpl-sub';
      // 0.7.33: валютный шаблон — сумма в валюте и примерная в рублях.
      const parts = [t.currency ? M.formatForeign(t.fxAmount, t.currency) + ' (≈ ' + fmt(t.amount) + ')' : fmt(t.amount)];
      if (t.comment) parts.push(t.comment);
      if (t.tags && t.tags.length) parts.push(t.tags.map(function (x) { return '#' + x; }).join(' '));
      if (t.accountId) parts.push(accountName(t.accountId));
      sub.textContent = parts.join(' · ');
      main.appendChild(title);
      main.appendChild(sub);
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'icon-btn ghost tpl-del';
      del.dataset.id = t.id;
      del.title = 'Удалить шаблон';
      del.setAttribute('aria-label', 'Удалить шаблон ' + t.category);
      del.appendChild(iconEl('trash'));
      item.appendChild(ic);
      item.appendChild(main);
      item.appendChild(del);
      box.appendChild(item);
    });
  }

  function openTplDialog() {
    renderTplManager();
    openDialog($('tplDialog'), $('tplDoneBtn'));
  }

  function deleteTemplateById(id) {
    const res = M.removeTemplate(state.data, id);
    if (!res.ok) {
      toast('Не удалось удалить шаблон', 'error');
      return;
    }
    state.data = res.data;
    persist();
    renderTplManager();
    updateDataDialog();
    toast('Шаблон удалён');
  }

  // ============================ Данные: сворачиваемые группы (0.7.46) ============================

  const DATA_GROUPS_KEY = 'fintech.datagroups.v1';
  const DATA_GROUPS_DEFAULT = { backup: true, import: false, settings: false, reminders: false, app: false };
  let dataGroupState = null;

  function loadDataGroupState() {
    dataGroupState = M.normalizeDataGroups(safeGetJson(DATA_GROUPS_KEY, null), DATA_GROUPS_DEFAULT);
  }

  function saveDataGroupState() {
    if (dataGroupState) safeSetJson(DATA_GROUPS_KEY, dataGroupState);
  }

  function applyDataGroups() {
    if (!dataGroupState) loadDataGroupState();
    const groups = document.querySelectorAll('#dataDialog .data-group');
    for (let i = 0; i < groups.length; i++) {
      const group = groups[i];
      const key = group.dataset.group || '';
      const open = !!dataGroupState[key];
      group.classList.toggle('is-open', open);
      const head = group.querySelector('.data-group-head');
      if (head) head.setAttribute('aria-expanded', open ? 'true' : 'false');
      const body = group.querySelector('.data-group-body');
      if (body) body.hidden = !open;
      const flags = [];
      const btns = group.querySelectorAll('.data-btn');
      for (let j = 0; j < btns.length; j++) flags.push(btns[j].hidden);
      group.hidden = !M.dataGroupHasVisible(flags);
    }
    const importMeta = document.querySelector('#dataDialog [data-group-meta="import"]');
    if (importMeta) importMeta.textContent = (ANDROID_BRIDGE && bankCandidates.length > 0) ? 'новых: ' + bankCandidates.length : '';
    const remMeta = document.querySelector('#dataDialog [data-group-meta="reminders"]');
    if (remMeta) remMeta.textContent = REMINDERS_SUPPORTED ? (debtRemindersEnabled() ? 'вкл.' : 'выкл.') : '';
  }

  function updateDataDialog() {
    const n = state.data.transactions.length;
    const rn = (state.data.recurring || []).length;
    const bn = (state.data.budgets || []).length;
    const gn = (state.data.goals || []).length;
    const an = (state.data.accounts || []).length;
    const pn = (state.data.plans || []).length;
    const tn = (state.data.templates || []).length;
    const dn = (state.data.debts || []).length;
    const hasSubs = !!state.data.subcategories;
    const hasStyles = !!state.data.categoryStyles;
    const ms = monthStartValue();
    const hasSettings = ms > 1;
    const hasCats = !!state.data.categories;
    const catCount = hasCats ? state.data.categories.expense.length + state.data.categories.income.length : 0;
    const extras = [];
    if (an) extras.push('счетов: ' + an);
    if (pn) extras.push('планов: ' + pn);
    if (rn) extras.push('регулярных: ' + rn);
    if (tn) extras.push('шаблонов: ' + tn);
    if (bn) extras.push('бюджетов: ' + bn);
    if (gn) extras.push('целей: ' + gn);
    if (dn) extras.push('долгов: ' + dn);
    if (catCount) extras.push('категорий: ' + catCount);
    $('dataCount').textContent = extras.length ? (n + ' (' + extras.join(', ') + ')') : String(n);
    const settingsSub = $('dataSettingsSub');
    if (settingsSub) {
      settingsSub.textContent = hasSettings
        ? 'Месяц начинается с ' + ms + '-го числа'
        : 'Месяц начинается с 1-го числа (обычный календарный)';
    }
    const profSub = $('dataProfileSub');
    if (profSub) {
      profSub.textContent = state.profile && state.profile.name
        ? 'Текущий: ' + state.profile.name + ' · переключить, создать или загрузить'
        : 'Переключить, создать новый или загрузить из файла';
    }
    const tplSub = $('dataTemplatesSub');
    if (tplSub) {
      tplSub.textContent = tn
        ? 'Шаблонов: ' + tn + ' из ' + M.MAX_TEMPLATES + ' — список и удаление'
        : 'Частые операции в один клик: список и удаление';
    }
    const ratesSub = $('dataRatesSub');
    if (ratesSub) ratesSub.textContent = saveRatesSubText();
    const bankNotesBtn = $('dataBankNotesBtn');
    if (bankNotesBtn) {
      bankNotesBtn.hidden = !ANDROID_BRIDGE;
      const bankSub = $('dataBankNotesSub');
      if (bankSub && ANDROID_BRIDGE) {
        const nb = bankCandidates.length;
        const auto = bankAuto.enabled ? ' · авто-добавление вкл.' : '';
        if (nb > 0) bankSub.textContent = 'Найдено ' + nb + ' ' + plural(nb, ['операция', 'операции', 'операций']) + ' — проверить и добавить' + auto;
        else if (!androidNotifyGranted()) bankSub.textContent = 'Доступ не включён — нажмите, чтобы настроить' + auto;
        else {
          const doneBank = bankNotesCounts().done;
          bankSub.textContent = 'Доступ включён · новых нет' + (doneBank > 0 ? ' · обработано: ' + doneBank : '') + auto;
        }
      }
    }
    const folderBtn = $('dataImportFolderBtn');
    if (folderBtn) {
      folderBtn.hidden = !DESKTOP_BRIDGE;
      const folderSub = $('dataImportFolderSub');
      if (folderSub && DESKTOP_BRIDGE) {
        folderSub.textContent = importFolder
          ? 'Папка «' + folderBase(importFolder) + '» · проверить или сменить'
          : 'Не выбрана — выберите папку с CSV-выписками';
      }
    }
    // 0.7.24: системные напоминания Android — переключатель в «Данных».
    const remindersBtn = $('dataDebtRemindersBtn');
    if (remindersBtn) {
      remindersBtn.hidden = !REMINDERS_SUPPORTED;
      const remSub = $('dataDebtRemindersSub');
      if (remSub && REMINDERS_SUPPORTED) {
        if (!debtRemindersEnabled()) remSub.textContent = 'Выключены — включить системные уведомления о платежах, планах и сроках';
        else if (!remindersPermitted()) remSub.textContent = 'Нужно разрешение на уведомления — нажмите, чтобы выдать';
        else {
          let cnt = 0;
          try { cnt = M.reminderEvents(state.data, M.todayStr(), { days: 60, limit: 60 }).length; } catch (e) { cnt = 0; }
          remSub.textContent = cnt ? 'Включены · напоминаний на 60 дней: ' + cnt : 'Включены · ближайших напоминаний нет';
        }
      }
    }
    const empty = n === 0 && rn === 0 && bn === 0 && gn === 0 && dn === 0 && !hasCats && !hasSubs && !hasStyles &&
      tn === 0 && an === 0 && pn === 0 && !hasSettings;
    $('exportBtn').disabled = empty;
    $('exportCsvBtn').disabled = n === 0;
    $('clearBtn').disabled = empty;
    if (empty) {
      $('clearSub').textContent = 'Операций нет';
    } else {
      const parts = [];
      if (n) parts.push('операций: ' + n);
      if (an) parts.push('счетов: ' + an);
      if (pn) parts.push('планов: ' + pn);
      if (rn) parts.push('регулярных платежей: ' + rn);
      if (tn) parts.push('шаблонов: ' + tn);
      if (bn) parts.push('бюджетов: ' + bn);
      if (gn) parts.push('целей: ' + gn);
      if (dn) parts.push('долгов: ' + dn);
      if (hasCats || hasSubs || hasStyles) parts.push('настройки категорий');
      if (hasSettings) parts.push('настройки периода');
      $('clearSub').textContent = 'Будет удалено — ' + parts.join(', ');
    }
    renderLastBackup();
    renderAutoBackupRow();
    renderDisplayCurrencyUi();
    renderUpdateSub();
    applyDataGroups();
  }

  function getLastBackupAt() {
    try {
      const st = getStorage();
      const v = st ? Number(st.getItem(LAST_BACKUP_KEY)) : 0;
      return Number.isFinite(v) && v > 0 ? v : 0;
    } catch (e) { return 0; }
  }

  function formatRuDateTime(ts) {
    const d = new Date(ts);
    return pad2(d.getDate()) + '.' + pad2(d.getMonth() + 1) + '.' + d.getFullYear() + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }

  function markBackupDone() {
    try {
      const st = getStorage();
      if (st) st.setItem(LAST_BACKUP_KEY, String(Date.now()));
    } catch (e) { /* отметка о бэкапе не критична */ }
    renderBackupHint();
    renderLastBackup();
  }

  function renderLastBackup() {
    const el = $('lastBackupNote');
    if (!el) return;
    const ts = getLastBackupAt();
    el.textContent = ts ? ('Последний бэкап: ' + formatRuDateTime(ts) + '.') : 'Бэкап ещё не делали.';
  }

  function renderBackupHint() {
    const el = $('backupHint');
    if (!el) return;
    const n = state.data.transactions.length;
    const ts = getLastBackupAt();
    const old = !ts || (Date.now() - ts) > BACKUP_REMIND_DAYS * 86400000;
    if (n >= 5 && old) {
      el.hidden = false;
      el.textContent = 'Совет: сделайте бэкап — «Данные» → «Скачать бэкап».';
    } else {
      el.hidden = true;
      el.textContent = '';
    }
  }

  function downloadBlob(filename, text, mime) {
    const blob = new Blob([text], { type: mime || 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
  }

  /**
   * Сохраняет текст в файл и возвращает Promise<boolean>:
   * браузер — обычное скачивание; Windows-exe (WebView2) — нативный «Сохранить как»
   * через chrome.webview.postMessage; Android-обёртка — FinTechAndroid.saveFile
   * (ACTION_CREATE_DOCUMENT). false — пользователь отменил диалог.
   */
  function saveTextFile(filename, text, mime) {
    if (DESKTOP_BRIDGE) {
      return new Promise(function (resolve) {
        const id = 'sf-' + (++desktopSaveSeq);
        desktopPending[id] = resolve;
        window.chrome.webview.postMessage({ type: 'saveFile', requestId: id, name: filename, mime: mime || '', text: text });
      });
    }
    if (ANDROID_BRIDGE) {
      return new Promise(function (resolve) {
        androidSaveResolve = resolve;
        window.FinTechAndroid.saveFile(filename, mime || 'application/octet-stream', text);
      });
    }
    downloadBlob(filename, text, mime);
    return Promise.resolve(true);
  }

  async function exportBackup() {
    const name = 'fintech-backup-' + M.todayStr() + '.json';
    const profileName = state.profile && state.profile.name ? state.profile.name : undefined;
    const ok = await saveTextFile(name, JSON.stringify(M.exportData(state.data, Date.now(), profileName), null, 2), 'application/json');
    if (ok) {
      markBackupDone();
      toast('Бэкап сохранён: ' + name);
    }
  }

  async function exportCsv() {
    if (!state.data.transactions.length) return;
    const name = 'fintech-' + M.todayStr() + '.csv';
    const ok = await saveTextFile(name, '\uFEFF' + M.toCsv(state.data), 'text/csv;charset=utf-8');
    if (ok) {
      markBackupDone();
      const nativeSave = DESKTOP_BRIDGE || ANDROID_BRIDGE;
      toast(nativeSave
        ? 'CSV сохранён: ' + name
        : 'CSV сохранён в папку «Загрузки»: ' + name, 'ok', 5000);
    }
  }

  async function readTextSmart(file) {
    const buf = await file.arrayBuffer();
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(buf);
    } catch (e) {
      return new TextDecoder('windows-1251').decode(buf);
    }
  }

  async function handleImportCsvFile() {
    const input = $('importCsvInput');
    const file = input.files && input.files[0];
    input.value = '';
    if (!file) return;
    const lowerName = String(file.name || '').toLowerCase();
    const isPdf = /\.pdf$/.test(lowerName) || /application\/pdf/i.test(String(file.type || ''));
    const isXlsx = /\.xlsx$/.test(lowerName) || /spreadsheetml/i.test(String(file.type || ''));
    let parsed;
    if (isPdf) {
      // 0.7.70: PDF-выписка с текстовым слоем (прототип): текст → строки операций → тот же предпросмотр.
      if (file.size > 5 * 1024 * 1024) { toast('Файл PDF больше 5 МБ — уменьшите или сохраните выписку как CSV', 'error'); return; }
      let buf;
      try { buf = await file.arrayBuffer(); }
      catch (e) { toast('Не удалось прочитать файл', 'error'); return; }
      try { parsed = await M.parsePdfTransactions(buf); }
      catch (e) { toast('Не удалось прочитать PDF: сохраните выписку как CSV или Excel', 'error'); return; }
      if (!parsed.ok) {
        if (parsed.error === 'limit') toast('PDF слишком большой или сложный (больше лимита) — сохраните выписку как CSV или Excel', 'error');
        else if (parsed.error === 'unsupported') toast('PDF-выписки на этом устройстве не поддерживаются — сохраните выписку как CSV или Excel', 'error');
        else if (parsed.error === 'norows') toast('Текст в PDF прочитан, но строк операций не найдено — сохраните выписку как CSV или Excel', 'error');
        else if (parsed.error === 'notext') toast('В PDF не найден текст (возможно, это скан или картинка) — сохраните выписку как CSV или Excel', 'error');
        else toast('Не удалось прочитать PDF: сохраните выписку как CSV или Excel', 'error');
        return;
      }
    } else if (isXlsx) {
      // 0.7.13: таблица Excel .xlsx (zip + XML, без внешних библиотек).
      if (file.size > 5 * 1024 * 1024) { toast('Файл Excel больше 5 МБ — уменьшите лист или сохраните CSV', 'error'); return; }
      let buf;
      try { buf = await file.arrayBuffer(); }
      catch (e) { toast('Не удалось прочитать файл', 'error'); return; }
      parsed = await M.parseXlsxTransactions(buf);
      if (!parsed.ok) {
        if (parsed.error === 'empty') {
          toast('В файле Excel не найдено корректных операций' + (parsed.skipped ? ' (пропущено строк: ' + parsed.skipped + ')' : ''), 'error');
        } else {
          toast('Не похоже на таблицу Excel с выпиской: на первом листе нужны колонки «Дата» и «Сумма»', 'error');
        }
        return;
      }
    } else {
      let text;
      try { text = await readTextSmart(file); }
      catch (e) { toast('Не удалось прочитать файл', 'error'); return; }
      parsed = M.parseCsvTransactions(text);
      if (!parsed.ok) {
        if (parsed.error === 'empty') {
          toast('В файле не найдено корректных операций' + (parsed.skipped ? ' (пропущено строк: ' + parsed.skipped + ')' : ''), 'error');
        } else {
          toast('Не похоже на CSV-выписку: нужны колонки «Дата» и «Сумма»', 'error');
        }
        return;
      }
    }
    parsed.sourceLabel = 'Файл «' + file.name + '»';
    state.pendingCsv = parsed;
    pendingFolderFiles = null;
    renderCsvAccountSelect();
    const preview = updateCsvSummary();
    const skipped = (parsed.skipped || 0) + (preview.skipped || 0);
    if (preview.added === 0) {
      state.pendingCsv = null;
      if (preview.duplicates === 0) {
        toast('В файле не найдено новых операций' + (skipped ? ' (пропущено строк: ' + skipped + ')' : ''), 'error');
      } else {
        toast('Новых операций нет — все ' + preview.duplicates + ' уже есть' +
          (skipped ? '; пропущено строк: ' + skipped : ''), 'error');
      }
      return;
    }
    openDialog($('csvDialog'), $('csvImportConfirmBtn'));
  }

  async function handleImportFile() {
    const input = $('importInput');
    const file = input.files && input.files[0];
    input.value = '';
    if (!file) return;
    let text;
    try { text = await file.text(); }
    catch (e) { toast('Не удалось прочитать файл', 'error'); return; }

    const res = M.importData(text);
    if (!res.ok) {
      toast(res.error === 'json' ? 'Это не JSON-файл' : 'Файл не похож на бэкап FinTech', 'error');
      return;
    }
    const accCount = (res.data && res.data.accounts) ? res.data.accounts.length : 0;
    const planCount = (res.data && res.data.plans) ? res.data.plans.length : 0;
    const recCount = (res.data && res.data.recurring) ? res.data.recurring.length : 0;
    const budCount = (res.data && res.data.budgets) ? res.data.budgets.length : 0;
    const goalCount = (res.data && res.data.goals) ? res.data.goals.length : 0;
    const tplCount = (res.data && res.data.templates) ? res.data.templates.length : 0;
    const debtCount = (res.data && res.data.debts) ? res.data.debts.length : 0;
    const hasCats = !!(res.data && res.data.categories);
    const catCount = hasCats ? res.data.categories.expense.length + res.data.categories.income.length : 0;
    const hasCatExtras = !!(res.data && (res.data.subcategories || res.data.categoryStyles));
    const hasSettings = !!(res.data && res.data.settings);
    if (res.imported === 0 && recCount === 0 && budCount === 0 && goalCount === 0 && tplCount === 0 && debtCount === 0 && !hasCats && !hasCatExtras && accCount === 0 && planCount === 0 && !hasSettings) {
      toast('В файле не найдено ни одной корректной операции' + (res.skipped ? ' (битых записей: ' + res.skipped + ')' : ''), 'error');
      return;
    }
    const cur = state.data.transactions.length;
    const curAcc = (state.data.accounts || []).length;
    const curPlan = (state.data.plans || []).length;
    const curRec = (state.data.recurring || []).length;
    const curBud = (state.data.budgets || []).length;
    const curGoal = (state.data.goals || []).length;
    const curTpl = (state.data.templates || []).length;
    const curDebt = (state.data.debts || []).length;
    const curHasCats = !!state.data.categories;
    const curCatCount = curHasCats ? state.data.categories.expense.length + state.data.categories.income.length : 0;
    const curHasCatExtras = !!(state.data.subcategories || state.data.categoryStyles);
    const curHasSettings = monthStartValue() > 1;
    if (cur + curRec + curBud + curGoal + curTpl + curAcc + curPlan + curDebt > 0 || curHasCats || curHasCatExtras || curHasSettings) {
      const msg = 'Заменить текущие данные (операций: ' + cur + ', счетов: ' + curAcc + ', планов: ' + curPlan + ', регулярных: ' + curRec + ', шаблонов: ' + curTpl + ', бюджетов: ' + curBud + ', целей: ' + curGoal + ', долгов: ' + curDebt +
        (curHasCats ? ', категорий: ' + curCatCount : '') +
        (curHasCatExtras ? ', подкатегории и оформление' : '') +
        (curHasSettings ? ', настройки периода' : '') +
        ') данными из файла (операций: ' + res.imported + ', счетов: ' + accCount + ', планов: ' + planCount + ', регулярных: ' + recCount + ', шаблонов: ' + tplCount + ', бюджетов: ' + budCount + ', целей: ' + goalCount + ', долгов: ' + debtCount +
        (hasCats ? ', категорий: ' + catCount : '') +
        (hasCatExtras ? ', подкатегории и оформление' : '') +
        (hasSettings ? ', настройки периода' : '') + ')' +
        (res.skipped ? ', пропущено битых: ' + res.skipped : '') + '?';
      if (!window.confirm(msg)) return;
    }
    state.data = res.data;
    resetView();
    persist();
    renderAll();
    updateDataDialog();
    toast('Импортировано: ' + res.imported + (accCount ? ', счетов: ' + accCount : '') + (planCount ? ', планов: ' + planCount : '') +
      (recCount ? ', регулярных: ' + recCount : '') +
      (tplCount ? ', шаблонов: ' + tplCount : '') +
      (budCount ? ', бюджетов: ' + budCount : '') + (goalCount ? ', целей: ' + goalCount : '') +
      (debtCount ? ', долгов: ' + debtCount : '') +
      (hasCats ? ', категорий: ' + catCount : '') +
      (hasSettings ? ', настройки периода' : '') +
      (res.skipped ? ', пропущено битых: ' + res.skipped : ''));
  }

  function clearAllData() {
    const n = state.data.transactions.length;
    const an = (state.data.accounts || []).length;
    const pln = (state.data.plans || []).length;
    const rn = (state.data.recurring || []).length;
    const bn = (state.data.budgets || []).length;
    const gn = (state.data.goals || []).length;
    const tn = (state.data.templates || []).length;
    const dn = (state.data.debts || []).length;
    const hasCats = !!state.data.categories;
    const hasCatExtras = !!(state.data.subcategories || state.data.categoryStyles);
    const hasSettings = monthStartValue() > 1;
    if (!n && !rn && !bn && !gn && !tn && !dn && !hasCats && !hasCatExtras && !an && !pln && !hasSettings) return;
    const what = [];
    if (n) what.push('операции (' + n + ')');
    if (an) what.push('счета (' + an + ')');
    if (pln) what.push('планы на месяц (' + pln + ')');
    if (rn) what.push('регулярные платежи (' + rn + ')');
    if (tn) what.push('шаблоны операций (' + tn + ')');
    if (bn) what.push('бюджеты (' + bn + ')');
    if (gn) what.push('цели (' + gn + ')');
    if (dn) what.push('долги и кредиты (' + dn + ')');
    if (hasCats || hasCatExtras) what.push('настройки категорий');
    if (hasSettings) what.push('настройки периода');
    const where = state.profile && state.profile.name ? ' в профиле «' + state.profile.name + '»' : ' с этого устройства';
    if (!window.confirm('Удалить все ' + what.join(' и ') + where + '? Сначала можно скачать бэкап.')) return;
    const st = getStorage();
    const ok = st && state.profile && state.profile.id
      ? M.clearProfileData(st, state.profile.id, Date.now())
      : (st ? M.clearData(st) : false);
    if (!ok) {
      // Хранилище недоступно или не дало удалить: не показываем ложный успех
      // и оставляем данные как есть — после перезагрузки они бы вернулись.
      showStorageWarning('Не удалось очистить данные: хранилище браузера недоступно. Закройте лишние вкладки или очистите данные сайта в настройках браузера.');
      toast('Не удалось очистить данные', 'error');
      updateDataDialog();
      return;
    }
    hideStorageWarning();
    clearReceiptsForIds((state.data.transactions || []).map(function (t) { return t.id; }));
    state.data = M.emptyData();
    // 0.7.26: данные удалены — снимаем и системные напоминания Android.
    syncRemindersNow();
    closeDialog($('dataDialog'));
    renderAll();
    updateDataDialog();
    toast('Все данные удалены');
    // Если авто-бэкап включён — зеркалим пустое состояние, чтобы файл не врал
    if ((backup.handle || backup.native) && backup.status === 'on') writeAutoBackup();
  }

  function openDataDialog() {
    updateDataDialog();
    openDialog($('dataDialog'));
  }

  // ============================ Профили и стартовый экран ============================

  function formatProfileDate(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    return pad2(d.getDate()) + '.' + pad2(d.getMonth() + 1) + '.' + d.getFullYear();
  }

  function profileMetaText(st, p) {
    const data = st ? M.readProfileData(st, p.id) : M.emptyData();
    const n = data.transactions.length;
    const parts = ['операций: ' + n];
    if (p.updatedAt) parts.push('изменён ' + formatProfileDate(p.updatedAt));
    return parts.join(' · ');
  }

  function sortedProfiles(list) {
    const idx = M.loadProfiles(getStorage());
    const active = (state.profile && state.profile.id) || idx.activeId;
    return list.slice().sort(function (a, b) {
      if (a.id === active) return -1;
      if (b.id === active) return 1;
      return (b.updatedAt || 0) - (a.updatedAt || 0);
    });
  }

  function renderStartScreen() {
    const st = getStorage();
    const idx = refreshProfiles();
    const list = sortedProfiles(idx.list);
    const empty = list.length === 0;
    $('startTitle').textContent = empty ? 'Начните вести финансы' : 'Выберите профиль';
    $('startSub').textContent = empty
      ? 'Создайте профиль или загрузите бэкап FinTech. Данные останутся только на этом устройстве.'
      : 'Профили хранятся только на этом устройстве. Выберите один, создайте новый или загрузите из файла.';
    $('startProfilesWrap').hidden = empty;
    const box = $('startProfiles');
    clear(box);
    list.forEach(function (p) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'profile-card';
      btn.dataset.profileId = p.id;
      const main = document.createElement('span');
      main.className = 'profile-card-main';
      const nm = document.createElement('span');
      nm.className = 'profile-card-name';
      nm.textContent = p.name;
      const meta = document.createElement('span');
      meta.className = 'profile-card-meta';
      meta.textContent = profileMetaText(st, p);
      main.appendChild(nm);
      main.appendChild(meta);
      btn.appendChild(iconEl('user'));
      btn.appendChild(main);
      btn.appendChild(iconEl('chevron-right'));
      box.appendChild(btn);
    });
  }

  function updateProfileUi() {
    const onStart = !!state.onStart;
    $('startScreen').hidden = !onStart;
    $('profileBtn').hidden = onStart;
    $('dataBtn').hidden = onStart;
    $('addBtn').hidden = onStart;
    if (!onStart && state.profile) {
      $('profileName').textContent = state.profile.name;
      $('profileBtn').title = 'Профиль: ' + state.profile.name;
      $('profileBtn').setAttribute('aria-label', 'Профили: ' + state.profile.name);
    }
    if (onStart) {
      $('welcome').hidden = true;
      $('dashboard').hidden = true;
      renderStartScreen();
    }
  }

  function goToStartScreen() {
    closeDialog($('profilesDialog'));
    closeDialog($('profileDialog'));
    closeDialog($('dataDialog'));
    state.onStart = true;
    state.profile = null;
    state.data = M.emptyData();
    // 0.7.26: активного профиля нет — напоминания прежнего профиля отменяем.
    syncRemindersNow();
    renderAll();
    updateProfileUi();
  }

  function renderProfilesList() {
    const st = getStorage();
    const idx = refreshProfiles();
    const list = sortedProfiles(idx.list);
    const box = $('profilesList');
    clear(box);
    const curId = state.profile ? state.profile.id : null;
    list.forEach(function (p) {
      const row = document.createElement('div');
      row.className = 'profile-row' + (p.id === curId ? ' current' : '');
      const main = document.createElement('button');
      main.type = 'button';
      main.className = 'profile-row-main';
      main.dataset.action = 'open';
      main.dataset.id = p.id;
      const nm = document.createElement('span');
      nm.className = 'profile-row-name';
      nm.textContent = p.name;
      if (p.id === curId) {
        const badge = document.createElement('span');
        badge.className = 'profile-badge';
        badge.textContent = 'текущий';
        nm.appendChild(badge);
      }
      const meta = document.createElement('span');
      meta.className = 'profile-row-meta';
      meta.textContent = profileMetaText(st, p);
      main.appendChild(nm);
      main.appendChild(meta);
      const rename = document.createElement('button');
      rename.type = 'button';
      rename.className = 'icon-btn ghost profile-row-act';
      rename.dataset.action = 'rename';
      rename.dataset.id = p.id;
      rename.title = 'Переименовать';
      rename.setAttribute('aria-label', 'Переименовать профиль ' + p.name);
      rename.appendChild(iconEl('edit'));
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'icon-btn ghost profile-row-act profile-row-del';
      del.dataset.action = 'delete';
      del.dataset.id = p.id;
      del.title = 'Удалить';
      del.setAttribute('aria-label', 'Удалить профиль ' + p.name);
      del.appendChild(iconEl('trash'));
      row.appendChild(main);
      row.appendChild(rename);
      row.appendChild(del);
      box.appendChild(row);
    });
  }

  function openProfilesDialog() {
    renderProfilesList();
    openDialog($('profilesDialog'));
  }

  function suggestProfileName() {
    const names = state.profiles.map(function (p) { return p.name.toLowerCase(); });
    if (names.indexOf('личный') === -1) return 'Личный';
    for (let i = 2; i <= M.MAX_PROFILES + 1; i++) {
      const cand = 'Профиль ' + i;
      if (names.indexOf(cand.toLowerCase()) === -1) return cand;
    }
    return 'Профиль';
  }

  function showProfileError(msg) {
    const el = $('profileError');
    el.textContent = msg || '';
    el.hidden = !msg;
  }

  function profileErrorText(code) {
    if (code === 'name') return 'Укажите название профиля (от 1 до ' + M.MAX_PROFILE_NAME_LEN + ' символов).';
    if (code === 'duplicate') return 'Профиль с таким названием уже есть.';
    if (code === 'limit') return 'Достигнут лимит профилей (' + M.MAX_PROFILES + ').';
    if (code === 'not_found') return 'Профиль не найден.';
    return 'Не удалось сохранить: хранилище недоступно или переполнено.';
  }

  function openProfileDialog(mode, id) {
    state.profileDialogMode = mode === 'rename' ? 'rename' : 'create';
    state.profileDialogTargetId = id || null;
    const input = $('profileNameInput');
    const isRename = state.profileDialogMode === 'rename';
    $('profileDialogTitle').textContent = isRename ? 'Переименовать профиль' : 'Новый профиль';
    $('profileSaveBtn').textContent = isRename ? 'Сохранить' : 'Создать';
    let initial = '';
    if (isRename) {
      const p = state.profiles.find(function (x) { return x.id === id; });
      initial = p ? p.name : '';
    } else {
      refreshProfiles();
      initial = suggestProfileName();
    }
    input.value = initial;
    showProfileError('');
    openDialog($('profileDialog'), input);
    requestAnimationFrame(function () { try { input.select(); } catch (e) { /* без выделения */ } });
  }

  function submitProfileDialog(e) {
    if (e) e.preventDefault();
    const st = getStorage();
    const name = $('profileNameInput').value;
    if (!st) { showProfileError('Хранилище браузера недоступно.'); return; }
    if (state.profileDialogMode === 'rename') {
      const res = M.renameProfile(st, state.profileDialogTargetId, name, { now: Date.now() });
      if (!res.ok) { showProfileError(profileErrorText(res.error)); return; }
      refreshProfiles();
      if (state.profile && state.profile.id === res.profile.id) {
        state.profile.name = res.profile.name;
        state.profile.updatedAt = res.profile.updatedAt;
        updateProfileUi();
        updateDataDialog();
      }
      closeDialog($('profileDialog'));
      renderProfilesList();
      toast('Профиль переименован: ' + res.profile.name);
      return;
    }
    const res = M.createProfile(st, name, M.emptyData(), { now: Date.now() });
    if (!res.ok) { showProfileError(profileErrorText(res.error)); return; }
    refreshProfiles();
    closeDialog($('profileDialog'));
    closeDialog($('profilesDialog'));
    openProfile(res.profile.id);
    toast('Профиль создан: ' + res.profile.name);
  }

  function deleteProfileById(id) {
    const st = getStorage();
    if (!st) return;
    refreshProfiles();
    const p = findProfile(id);
    if (!p) return;
    const data = M.readProfileData(st, id);
    const n = data.transactions.length;
    const msg = 'Удалить профиль «' + p.name + '» и все его данные' +
      (n ? ' (операций: ' + n + ')' : '') +
      '? Это действие нельзя отменить — при необходимости сначала скачайте бэкап.';
    if (!window.confirm(msg)) return;
    const wasCurrent = !!(state.profile && state.profile.id === id);
    const res = M.deleteProfile(st, id);
    if (!res.ok) { toast('Не удалось удалить профиль', 'error'); return; }
    refreshProfiles();
    toast('Профиль удалён: ' + p.name);
    if (!wasCurrent) {
      renderProfilesList();
      return;
    }
    if (state.profiles.length === 1) {
      closeDialog($('profilesDialog'));
      openProfile(state.profiles[0].id);
      return;
    }
    goToStartScreen();
  }

  function uniqueProfileName(st, base) {
    const clean = String(base || '').trim().replace(/\s+/g, ' ') || 'Импорт';
    const names = M.loadProfiles(st).list.map(function (p) { return p.name.toLowerCase(); });
    if (clean.length <= M.MAX_PROFILE_NAME_LEN && names.indexOf(clean.toLowerCase()) === -1) return clean;
    for (let i = 2; i < 1000; i++) {
      const suffix = ' (' + i + ')';
      let root = clean;
      if (root.length + suffix.length > M.MAX_PROFILE_NAME_LEN) {
        root = root.slice(0, M.MAX_PROFILE_NAME_LEN - suffix.length).trim();
      }
      const cand = root + suffix;
      if (names.indexOf(cand.toLowerCase()) === -1) return cand;
    }
    return clean.slice(0, M.MAX_PROFILE_NAME_LEN);
  }

  async function handleProfileImportFile() {
    const input = $('profileImportInput');
    const file = input.files && input.files[0];
    input.value = '';
    if (!file) return;
    const st = getStorage();
    if (!st) { toast('Хранилище браузера недоступно', 'error'); return; }
    let text;
    try { text = await file.text(); }
    catch (e) { toast('Не удалось прочитать файл', 'error'); return; }
    const res = M.importData(text);
    if (!res.ok) {
      toast(res.error === 'json' ? 'Это не JSON-файл' : 'Файл не похож на бэкап FinTech', 'error');
      return;
    }
    const accCount = (res.data && res.data.accounts) ? res.data.accounts.length : 0;
    const planCount = (res.data && res.data.plans) ? res.data.plans.length : 0;
    const recCount = (res.data && res.data.recurring) ? res.data.recurring.length : 0;
    const budCount = (res.data && res.data.budgets) ? res.data.budgets.length : 0;
    const goalCount = (res.data && res.data.goals) ? res.data.goals.length : 0;
    const tplCount = (res.data && res.data.templates) ? res.data.templates.length : 0;
    const debtCount = (res.data && res.data.debts) ? res.data.debts.length : 0;
    const hasCats = !!(res.data && res.data.categories);
    const hasCatExtras = !!(res.data && (res.data.subcategories || res.data.categoryStyles));
    const hasSettings = !!(res.data && res.data.settings);
    if (res.imported === 0 && recCount === 0 && budCount === 0 && goalCount === 0 && tplCount === 0 && debtCount === 0 && !hasCats && !hasCatExtras && accCount === 0 && planCount === 0 && !hasSettings) {
      toast('В файле не найдено ни одной корректной операции' + (res.skipped ? ' (битых записей: ' + res.skipped + ')' : ''), 'error');
      return;
    }
    refreshProfiles();
    const baseName = res.profileName || ('Импорт ' + formatProfileDate(Date.now()));
    const name = uniqueProfileName(st, baseName);
    const created = M.createProfile(st, name, res.data, { now: Date.now() });
    if (!created.ok) {
      toast(profileErrorText(created.error), 'error');
      return;
    }
    refreshProfiles();
    closeDialog($('profilesDialog'));
    openProfile(created.profile.id);
    toast('Профиль «' + created.profile.name + '» загружен: операций — ' + res.imported +
      (accCount ? ', счетов — ' + accCount : '') +
      (planCount ? ', планов — ' + planCount : '') +
      (tplCount ? ', шаблонов — ' + tplCount : '') +
      (debtCount ? ', долгов — ' + debtCount : '') +
      (hasSettings ? ', настройки периода' : '') +
      (res.skipped ? ', пропущено битых: ' + res.skipped : ''));
  }

  // ============================ События ============================

  function shiftPeriod(dir) {
    const today = M.todayStr();
    if (dir > 0 && !M.canGoForward(state.view, today, monthStartValue())) return;
    state.view.anchor = M.shiftAnchor(state.view, dir, monthStartValue());
    renderAll();
  }

  /** 0.7.12: если с последнего рендера сменилась дата — перерисовать (дни, напоминания, «сегодня»). */
  function refreshIfDayChanged() {
    if (!state.onStart && !document.hidden && state.renderedDay !== M.todayStr()) renderAll();
  }

  function onModeClick(mode) {
    if (M.PERIOD_MODES.indexOf(mode) === -1) return;
    if (state.view.mode === mode) return;
    state.view.mode = mode;
    renderAll();
  }

  function bindEvents() {
    $('addBtn').addEventListener('click', openAddDialog);
    $('welcomeAdd').addEventListener('click', openAddDialog);
    $('themeBtn').addEventListener('click', toggleTheme);
    $('dataBtn').addEventListener('click', openDataDialog);
    $('addRecurringBtn').addEventListener('click', openRecDialog);
    $('recurringList').addEventListener('click', function (e) {
      const btn = e.target.closest('button[data-action]');
      if (!btn || !btn.dataset.id) return;
      if (btn.dataset.action === 'toggle') toggleRecurring(btn.dataset.id);
      else if (btn.dataset.action === 'delete') deleteRecurring(btn.dataset.id);
    });

    // Бюджеты и цели
    $('addBudgetBtn').addEventListener('click', function () { openBudgetDialog(); });
    $('budgetList').addEventListener('click', function (e) {
      const btn = e.target.closest('button[data-action]');
      if (!btn || !btn.dataset.id) return;
      if (btn.dataset.action === 'edit') openBudgetDialog(btn.dataset.id);
      else if (btn.dataset.action === 'delete') deleteBudget(btn.dataset.id);
    });
    $('budgetForm').addEventListener('submit', saveBudget);
    $('budgetCancelBtn').addEventListener('click', function () { closeDialog($('budgetDialog')); });
    $('budgetCloseBtn').addEventListener('click', function () { closeDialog($('budgetDialog')); });
    $('budgetCatChips').addEventListener('click', function (e) {
      const btn = e.target.closest('.cat-chip');
      if (!btn) return;
      state.formBudgetCategory = btn.dataset.category;
      const chips = $('budgetCatChips').querySelectorAll('.cat-chip');
      for (let i = 0; i < chips.length; i++) {
        chips[i].setAttribute('aria-pressed', chips[i] === btn ? 'true' : 'false');
      }
      showBudgetError('');
    });
    $('budgetAmountInput').addEventListener('input', function () {
      if (!$('budgetError').hidden) showBudgetError('');
    });

    $('addGoalBtn').addEventListener('click', function () { openGoalDialog(); });
    $('goalList').addEventListener('click', function (e) {
      const btn = e.target.closest('button[data-action]');
      if (!btn || !btn.dataset.id) return;
      if (btn.dataset.action === 'edit') openGoalDialog(btn.dataset.id);
      else if (btn.dataset.action === 'delete') deleteGoal(btn.dataset.id);
    });
    $('goalForm').addEventListener('submit', saveGoal);
    $('goalCancelBtn').addEventListener('click', function () { closeDialog($('goalDialog')); });
    $('goalCloseBtn').addEventListener('click', function () { closeDialog($('goalDialog')); });
    ['goalTitleInput', 'goalTargetInput', 'goalSavedInput', 'goalDeadlineInput'].forEach(function (id) {
      $(id).addEventListener('input', function () { if (!$('goalError').hidden) showGoalError(''); });
    });

    // Долги и кредиты (0.7.12)
    $('addDebtBtn').addEventListener('click', function () { openDebtDialog(); });
    $('debtList').addEventListener('click', function (e) {
      const btn = e.target.closest('button[data-action]');
      if (!btn || !btn.dataset.id) return;
      if (btn.dataset.action === 'edit') openDebtDialog(btn.dataset.id);
      else if (btn.dataset.action === 'delete') deleteDebt(btn.dataset.id);
      else if (btn.dataset.action === 'schedule') {
        // 0.7.19: строки графика строятся только у раскрытых долгов — перерисовываем список.
        // 0.7.20: после перерисовки возвращаем фокус на ту же кнопку «График».
        const sid = btn.dataset.id;
        state.debtSchedules[sid] = !state.debtSchedules[sid];
        renderDebts();
        const sbtns = document.querySelectorAll('.debt-sched-btn');
        for (let i = 0; i < sbtns.length; i++) {
          if (sbtns[i].dataset.id === sid) { try { sbtns[i].focus(); } catch (e) { /* нет фокуса */ } break; }
        }
      } else if (btn.dataset.action === 'pay') {
        // 0.7.18: из строки графика приходят сумма и дата платежа; 0.7.59 — ещё и проценты строки.
        const preset = btn.dataset.amount ? {
          amountKopecks: Number(btn.dataset.amount),
          date: btn.dataset.date || '',
          interestKopecks: btn.dataset.interest !== undefined && btn.dataset.interest !== '' ? Number(btn.dataset.interest) : undefined
        } : null;
        openDebtPayDialog(btn.dataset.id, preset);
      }
    });
    $('debtForm').addEventListener('submit', saveDebt);
    $('debtCurrencySelect').addEventListener('change', function () { renderDebtCurrency(true); });
    $('debtCancelBtn').addEventListener('click', function () { closeDialog($('debtDialog')); });
    $('debtCloseBtn').addEventListener('click', function () { closeDialog($('debtDialog')); });
    $('debtForgiveBtn').addEventListener('click', openDebtForgiveDialog);
    $('debtForgiveCancelBtn').addEventListener('click', cancelDebtForgive);
    $('debtForgiveCloseBtn').addEventListener('click', cancelDebtForgive);
    $('debtForgiveConfirmBtn').addEventListener('click', confirmDebtForgive);
    // Кредитный калькулятор (0.7.21)
    $('creditCalcBtn').addEventListener('click', openCreditCalcDialog);
    $('creditCalcForm').addEventListener('submit', submitCreditCalc);
    $('creditCalcCancelBtn').addEventListener('click', function () { closeDialog($('creditCalcDialog')); });
    $('creditCalcCloseBtn').addEventListener('click', function () { closeDialog($('creditCalcDialog')); });
    $('calcTypeSeg').addEventListener('click', function (e) {
      const btn = e.target.closest('button[data-ctype]');
      if (!btn) return;
      calcType = btn.dataset.ctype;
      renderCalcSegs();
      if (!$('calcResult').hidden) $('creditCalcForm').requestSubmit();
    });
    $('calcEarlyModeSeg').addEventListener('click', function (e) {
      const btn = e.target.closest('button[data-emode]');
      if (!btn) return;
      calcEarlyMode = btn.dataset.emode;
      renderCalcSegs();
      if (!$('calcResult').hidden) $('creditCalcForm').requestSubmit();
    });
    ['calcAmountInput', 'calcRateInput', 'calcTermInput', 'calcEarlyInput', 'calcEarlyMonthInput'].forEach(function (id) {
      $(id).addEventListener('input', function () { if (!$('calcError').hidden) showCalcError(''); });
    });
    // План погашения долгов (0.7.23)
    $('debtPlanBtn').addEventListener('click', openDebtPlanDialog);
    $('debtPlanForm').addEventListener('submit', submitDebtPlan);
    $('debtPlanCancelBtn').addEventListener('click', function () { closeDialog($('debtPlanDialog')); });
    $('debtPlanCloseBtn').addEventListener('click', function () { closeDialog($('debtPlanDialog')); });
    $('debtPlanStrategySeg').addEventListener('click', function (e) {
      const btn = e.target.closest('button[data-pstrategy]');
      if (!btn) return;
      planStrategy = btn.dataset.pstrategy;
      renderPlanSegs();
      if (!$('debtPlanResult').hidden) $('debtPlanForm').requestSubmit();
    });
    $('debtPlanBudgetInput').addEventListener('input', function () { if (!$('debtPlanError').hidden) showDebtPlanError(''); });
    $('debtDirSeg').addEventListener('click', function (e) {
      const btn = e.target.closest('button[data-dir]');
      if (!btn) return;
      state.debtDirection = btn.dataset.dir;
      if (!state.debtFlowTouched) state.debtFlow = state.debtDirection === 'lend' ? 'now' : 'past';
      renderDebtDir();
      renderDebtFlow();
      if (!$('debtError').hidden) showDebtError('');
    });
    $('debtFlowSeg').addEventListener('click', function (e) {
      const btn = e.target.closest('button[data-flow]');
      if (!btn) return;
      state.debtFlow = btn.dataset.flow;
      state.debtFlowTouched = true;
      renderDebtFlow();
      if (!$('debtError').hidden) showDebtError('');
    });
    $('debtAccountSelect').addEventListener('change', function (e) {
      state.debtAccountId = e.target.value;
      if (!$('debtError').hidden) showDebtError('');
    });
    ['debtTitleInput', 'debtPrincipalInput', 'debtPaidInput', 'debtDateInput', 'debtDueDateInput',
      'debtRateInput', 'debtMonthlyInput', 'debtDaySelect', 'debtNoteInput'].forEach(function (id) {
      $(id).addEventListener('input', function () { if (!$('debtError').hidden) showDebtError(''); });
      $(id).addEventListener('change', function () { if (!$('debtError').hidden) showDebtError(''); });
    });
    if ($('debtAnnuityCheck')) {
      $('debtAnnuityCheck').addEventListener('change', function () { if (!$('debtError').hidden) showDebtError(''); });
    }
    $('debtPayForm').addEventListener('submit', submitDebtPay);
    $('debtPayCancelBtn').addEventListener('click', function () { state.debtPayId = null; closeDialog($('debtPayDialog')); });
    $('debtPayCloseBtn').addEventListener('click', function () { state.debtPayId = null; closeDialog($('debtPayDialog')); });
    $('debtPayAccountSelect').addEventListener('change', function (e) {
      state.debtPayAccount = e.target.value;
      if (!$('debtPayError').hidden) showDebtPayError('');
    });
    ['debtPayAmountInput', 'debtPayDateInput', 'debtPayCommentInput'].forEach(function (id) {
      $(id).addEventListener('input', function () { if (!$('debtPayError').hidden) showDebtPayError(''); });
    });
    $('debtPayAmountInput').addEventListener('input', updateDebtPayInterestNote);
    $('debtBar').addEventListener('click', function () {
      const sec = $('debtsSection');
      if (sec && typeof sec.scrollIntoView === 'function') sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    $('debtTotalsLine').addEventListener('click', function () {
      const sec = $('debtsSection');
      if (sec && typeof sec.scrollIntoView === 'function') sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });

    $('prevBtn').addEventListener('click', function () { shiftPeriod(-1); });
    $('nextBtn').addEventListener('click', function () { shiftPeriod(1); });
    $('todayBtn').addEventListener('click', function () {
      state.view.anchor = M.todayStr();
      renderAll();
    });

    $('modeChips').addEventListener('click', function (e) {
      const btn = e.target.closest('button[data-mode]');
      if (btn) onModeClick(btn.dataset.mode);
    });

    $('typeFilter').addEventListener('click', function (e) {
      const btn = e.target.closest('.chip');
      if (!btn) return;
      state.filter = btn.dataset.filter || 'all';
      const chips = $('typeFilter').querySelectorAll('.chip');
      for (let i = 0; i < chips.length; i++) {
        const active = chips[i].dataset.filter === state.filter;
        chips[i].classList.toggle('active', active);
        chips[i].setAttribute('aria-pressed', active ? 'true' : 'false');
      }
      renderList();
    });

    let searchTimer = null;
    $('searchInput').addEventListener('input', function (e) {
      state.query = e.target.value || '';
      // 0.7.72: поиск с паузой 200 мс — при большом списке не перерисовываем на каждый символ.
      if (searchTimer) clearTimeout(searchTimer);
      searchTimer = setTimeout(function () { searchTimer = null; renderList(); }, 200);
    });
    $('tagFilter').addEventListener('change', function (e) {
      state.tagFilter = e.target.value || 'all';
      renderList();
    });

    $('txList').addEventListener('click', function (e) {
      if (e.target.closest && e.target.closest('#listMoreBtn')) {
        state.listLimit += LIST_PAGE_SIZE;
        renderList();
        // 0.7.74: после перерисовки возвращаем фокус на новую кнопку «Показать ещё» (клавиатура/AT).
        const nb = $('listMoreBtn');
        if (nb) { try { nb.focus(); } catch (e2) { /* фокус не критичен */ } }
        return;
      }
      const btn = e.target.closest('.tx');
      if (btn && btn.dataset.id) openEditDialog(btn.dataset.id);
    });

    // Форма операции
    $('txForm').addEventListener('submit', saveTx);
    $('txCancelBtn').addEventListener('click', function () { closeDialog($('txDialog')); });
    $('txCloseBtn').addEventListener('click', function () { closeDialog($('txDialog')); });
    $('txDeleteBtn').addEventListener('click', deleteEditing);
    $('txRepeatBtn').addEventListener('click', repeatEditing);
    $('txSaveTplBtn').addEventListener('click', saveTemplateFromForm);
    $('tplChips').addEventListener('click', function (e) {
      const btn = e.target.closest('button[data-tpl-id]');
      if (!btn) return;
      const tpl = M.listTemplates(state.data).find(function (t) { return t.id === btn.dataset.tplId; });
      if (tpl) applyTemplate(tpl);
      else { renderForm(); }
    });
    $('subcatSelect').addEventListener('change', function (e) {
      state.formSubcategory = e.target.value || '';
      if (!$('formError').hidden) showFormError('');
    });
    $('tagsInput').addEventListener('input', function () {
      if (!$('formError').hidden) showFormError('');
    });
    $('txAccountSelect').addEventListener('change', function (e) {
      const prevCur = accountCurrencyById(state.formAccount);
      state.formAccount = e.target.value;
      const nextCur = accountCurrencyById(state.formAccount);
      if (nextCur !== M.BASE_CURRENCY) state.formCurrency = nextCur;
      else if (prevCur !== M.BASE_CURRENCY && state.formCurrency === prevCur) state.formCurrency = M.BASE_CURRENCY;
      if (!$('formError').hidden) showFormError('');
      renderForm();
    });
    $('txFromSelect').addEventListener('change', function (e) {
      state.formAccount = e.target.value;
      state.formCurrency = accountCurrencyById(state.formAccount);
      transferToTouched = false;
      if (!$('formError').hidden) showFormError('');
      renderForm();
    });
    $('txToSelect').addEventListener('change', function (e) {
      state.formToAccount = e.target.value;
      transferToTouched = false;
      if (!$('formError').hidden) showFormError('');
      renderForm();
    });
    $('recAccountSelect').addEventListener('change', function (e) {
      state.recAccount = e.target.value;
      if (!$('recError').hidden) showRecError('');
      // 0.7.32–0.7.34: другой счёт — другая валюта/подписи, курс и сумма зачисления.
      recToTouched = false;
      renderRecForm();
    });
    $('recToSelect').addEventListener('change', function (e) {
      state.recToAccount = e.target.value;
      if (!$('recError').hidden) showRecError('');
      recToTouched = false;
      renderRecToAmount();
    });
    $('recAmountInput').addEventListener('input', function () {
      if (!$('recError').hidden) showRecError('');
      renderRecFxHint();
      renderRecToAmount();
    });
    $('recRateInput').addEventListener('input', function () {
      if (!$('recError').hidden) showRecError('');
      renderRecFxHint();
      renderRecToAmount();
    });
    $('recToAmountInput').addEventListener('input', function () {
      recToTouched = true;
      if (!$('recError').hidden) showRecError('');
    });
    $('recCommentInput').addEventListener('input', function () {
      if (!$('recError').hidden) showRecError('');
    });

    // Счета
    $('accountsManageBtn').addEventListener('click', openAccountsDialog);
    $('accountsCards').addEventListener('click', function (e) {
      const card = e.target.closest('.account-card');
      if (card) openAccountsDialog();
    });
    $('accountsCloseBtn').addEventListener('click', function () { closeDialog($('accountsDialog')); });
    $('accountsDoneBtn').addEventListener('click', function () { closeDialog($('accountsDialog')); });
    $('accountsAddBtn').addEventListener('click', function () { openAccountDialog(null, 'manage'); });
    $('accountsList').addEventListener('click', function (e) {
      const btn = e.target.closest('button[data-action]');
      if (!btn || !btn.dataset.id) return;
      if (btn.dataset.action === 'edit') openAccountDialog(btn.dataset.id, 'manage');
      else if (btn.dataset.action === 'reconcile') openReconcileDialog(btn.dataset.id);
      else if (btn.dataset.action === 'archive') toggleArchiveAccount(btn.dataset.id);
      else if (btn.dataset.action === 'delete') deleteAccountById(btn.dataset.id);
    });
    $('reconcileForm').addEventListener('submit', submitReconcileDialog);
    $('reconcileZeroBtn').addEventListener('click', function () {
      $('reconcileAmountInput').value = '0';
      if (!$('reconcileError').hidden) showReconcileError('');
      $('reconcileSaveBtn').focus();
      toast('В поле «Фактический остаток» подставлен 0 — нажмите «Сверить»');
    });
    $('reconcileCancelBtn').addEventListener('click', function () {
      state.reconcileAccountId = null;
      closeDialog($('reconcileDialog'));
    });
    $('reconcileCloseBtn').addEventListener('click', function () {
      state.reconcileAccountId = null;
      closeDialog($('reconcileDialog'));
    });
    $('reconcileAmountInput').addEventListener('input', function () {
      if (!$('reconcileError').hidden) showReconcileError('');
    });
    $('txAccountsBtn').addEventListener('click', function () { openAccountDialog(null, 'tx'); });
    $('accountForm').addEventListener('submit', submitAccountDialog);
    $('accountCancelBtn').addEventListener('click', function () { closeDialog($('accountDialog')); });
    $('accountCloseBtn').addEventListener('click', function () { closeDialog($('accountDialog')); });
    $('accountNameInput').addEventListener('input', function () { if (!$('accountError').hidden) showAccountError(''); });
    $('accountInitialInput').addEventListener('input', function () { if (!$('accountError').hidden) showAccountError(''); });
    $('accountCurrencySelect').addEventListener('change', function (e) {
      state.accountCurrency = e.target.value || M.BASE_CURRENCY;
      updateAccountCurrencyUi(false);
      updateAccountKindUi();
      if (!$('accountError').hidden) showAccountError('');
    });
    $('accountKindChips').addEventListener('click', function (e) {
      const btn = e.target.closest('button[data-kind]');
      if (!btn) return;
      state.accountKind = btn.dataset.kind;
      renderAccountKindChips();
      updateAccountKindUi();
      if (!$('accountError').hidden) showAccountError('');
    });
    $('accountGroupInput').addEventListener('input', function () { if (!$('accountError').hidden) showAccountError(''); });
    $('accountCreditLimitInput').addEventListener('input', function () { if (!$('accountError').hidden) showAccountError(''); });
    $('accountPresets').addEventListener('click', function (e) {
      const btn = e.target.closest('button[data-account-preset]');
      if (!btn) return;
      const name = btn.dataset.accountPreset || '';
      $('accountNameInput').value = name;
      const kind = suggestAccountKind(name);
      if (kind) { state.accountKind = kind; renderAccountKindChips(); }
      if (!$('accountError').hidden) showAccountError('');
      try { $('accountNameInput').focus(); } catch (err) { /* фокус не критичен */ }
    });
    $('accountFilter').addEventListener('change', function (e) {
      state.accountFilter = e.target.value || 'all';
      renderList();
    });

    // Импорт CSV: подтверждение и выбор счёта
    $('csvForm').addEventListener('submit', submitCsvImport);
    $('csvAccountSelect').addEventListener('change', function () { updateCsvSummary(); });
    // Закрытие окна любым способом (Esc, фон, крестик, Отмена) сбрасывает
    // незавершённый импорт, иначе автоимпорт папки перестал бы сканировать.
    $('csvDialog').addEventListener('close', function () {
      state.pendingCsv = null;
      pendingFolderFiles = null;
    });
    $('csvCancelBtn').addEventListener('click', function () { state.pendingCsv = null; pendingFolderFiles = null; closeDialog($('csvDialog')); });
    $('csvCloseBtn').addEventListener('click', function () { state.pendingCsv = null; pendingFolderFiles = null; closeDialog($('csvDialog')); });

    $('typeSeg').addEventListener('click', function (e) {
      const btn = e.target.closest('button[data-type]');
      if (btn) setFormType(btn.dataset.type);
    });

    $('catChips').addEventListener('click', function (e) {
      const btn = e.target.closest('.cat-chip');
      if (!btn) return;
      const changed = state.formCategory !== btn.dataset.category;
      state.formCategory = btn.dataset.category;
      if (changed) state.formSubcategory = '';
      const chips = $('catChips').querySelectorAll('.cat-chip');
      for (let i = 0; i < chips.length; i++) {
        chips[i].setAttribute('aria-pressed', chips[i] === btn ? 'true' : 'false');
      }
      if (changed) renderSubcatBlock();
      showFormError('');
    });

    document.querySelector('.quick-dates').addEventListener('click', function (e) {
      const btn = e.target.closest('.quick-date');
      if (!btn) return;
      const delta = Number(btn.dataset.quick) || 0;
      $('dateInput').value = M.addDaysStr(M.todayStr(), delta);
    });

    $('amountInput').addEventListener('input', function () {
      if (!$('formError').hidden) showFormError('');
    });
    $('dateInput').addEventListener('input', function () {
      if (!$('formError').hidden) showFormError('');
    });

    // Форма регулярного платежа
    $('recForm').addEventListener('submit', saveRec);
    $('recCancelBtn').addEventListener('click', function () { closeDialog($('recDialog')); });
    $('recCloseBtn').addEventListener('click', function () { closeDialog($('recDialog')); });
    $('recTypeSeg').addEventListener('click', function (e) {
      const btn = e.target.closest('button[data-type]');
      if (btn) setRecType(btn.dataset.type);
    });
    $('recCatChips').addEventListener('click', function (e) {
      const btn = e.target.closest('.cat-chip');
      if (!btn) return;
      state.recCategory = btn.dataset.category;
      const chips = $('recCatChips').querySelectorAll('.cat-chip');
      for (let i = 0; i < chips.length; i++) {
        chips[i].setAttribute('aria-pressed', chips[i] === btn ? 'true' : 'false');
      }
      showRecError('');
    });
    // Свои категории
    $('txCatsBtn').addEventListener('click', function () { openCatDialog(state.formType, 'tx'); });
    $('recCatsBtn').addEventListener('click', function () { openCatDialog(state.recType, 'rec'); });
    $('budgetCatsBtn').addEventListener('click', function () { openCatDialog('expense', 'budget'); });

    // План на месяц
    $('addPlanBtn').addEventListener('click', function () { openPlanDialog(); });
    $('reportBtn').addEventListener('click', openReportDialog);
    $('reportCloseBtn').addEventListener('click', function () { closeDialog($('reportDialog')); });
    $('reportDoneBtn').addEventListener('click', function () { closeDialog($('reportDialog')); });
    $('planList').addEventListener('click', function (e) {
      const btn = e.target.closest('button[data-action]');
      if (!btn || !btn.dataset.id) return;
      if (btn.dataset.action === 'edit') openPlanDialog(btn.dataset.id);
      else if (btn.dataset.action === 'toggle') togglePlanDone(btn.dataset.id);
      else if (btn.dataset.action === 'post') openPlanPostDialog(btn.dataset.id);
      else if (btn.dataset.action === 'delete') deletePlanById(btn.dataset.id);
    });
    // 0.7.47: переключатель вида плана и выбор дня в календаре
    $('planViewSeg').addEventListener('click', function (e) {
      const btn = e.target.closest('button[data-pv]');
      if (!btn) return;
      const next = btn.dataset.pv === 'calendar' ? 'calendar' : 'list';
      if (next === planView) return;
      planView = next;
      const st = getStorage();
      if (st) { try { st.setItem(PLAN_VIEW_KEY, planView); } catch (e2) { /* не критично */ } }
      renderPlans();
    });
    $('planCalGrid').addEventListener('click', function (e) {
      const cell = e.target.closest('.plan-cal-cell');
      if (!cell || !cell.dataset.date) return;
      planCalSelected = cell.dataset.date;
      renderPlans();
    });
    // 0.7.50: добавить план на выбранный в календаре день
    $('planCalDay').addEventListener('click', function (e) {
      const btn = e.target.closest('.plan-cal-day-add');
      if (!btn) return;
      const sel = $('planCalDay').dataset.date || '';
      const key = (M.planStatus(state.data, state.view) || {}).key || '';
      const pf = M.planPrefillFromDate(sel, key);
      openPlanDialog(null, { day: pf.day, month: pf.month });
    });
    $('planForm').addEventListener('submit', savePlan);
    $('planCancelBtn').addEventListener('click', function () { closeDialog($('planDialog')); });
    $('planCloseBtn').addEventListener('click', function () { closeDialog($('planDialog')); });
    $('planDeleteBtn').addEventListener('click', function () { if (state.planEditingId) deletePlanById(state.planEditingId); });
    $('planCatsBtn').addEventListener('click', function () { openCatDialog(state.planType, 'plan'); });
    $('planTypeSeg').addEventListener('click', function (e) {
      const btn = e.target.closest('button[data-type]');
      if (btn) setPlanType(btn.dataset.type);
    });
    $('planCatChips').addEventListener('click', function (e) {
      const btn = e.target.closest('.cat-chip');
      if (!btn) return;
      state.planCategory = btn.dataset.category;
      const chips = $('planCatChips').querySelectorAll('.cat-chip');
      for (let i = 0; i < chips.length; i++) {
        chips[i].setAttribute('aria-pressed', chips[i] === btn ? 'true' : 'false');
      }
      showPlanError('');
    });
    $('planMonthlyCheck').addEventListener('change', function () {
      if (!$('planError').hidden) showPlanError('');
      renderPlanForm();
    });
    $('planAmountInput').addEventListener('input', function () { if (!$('planError').hidden) showPlanError(''); });
    $('planCommentInput').addEventListener('input', function () { if (!$('planError').hidden) showPlanError(''); });

    // Настройки периода
    $('settingsBtn').addEventListener('click', function () {
      closeDialog($('dataDialog'));
      openSettingsDialog();
    });
    $('settingsForm').addEventListener('submit', saveSettings);
    $('settingsCancelBtn').addEventListener('click', function () { closeDialog($('settingsDialog')); });
    $('settingsCloseBtn').addEventListener('click', function () { closeDialog($('settingsDialog')); });
    $('monthStartSelect').addEventListener('change', function () { if (!$('settingsError').hidden) showSettingsError(''); });
    $('catAddForm').addEventListener('submit', submitNewCategory);
    $('catDoneBtn').addEventListener('click', closeCatDialog);
    $('catCloseBtn').addEventListener('click', closeCatDialog);
    $('catResetBtn').addEventListener('click', resetCategories);
    $('catNewInput').addEventListener('input', function () { if (!$('catError').hidden) showCatError(''); });
    $('catTypeSeg').addEventListener('click', function (e) {
      const btn = e.target.closest('button[data-type]');
      if (btn) setCatDialogType(btn.dataset.type);
    });
    // Делегирование на весь диалог: кнопки действий есть и в списке, и в панели под ним.
    $('catDialog').addEventListener('click', function (e) {
      const btn = e.target.closest('button[data-action]');
      if (!btn || btn.disabled) return;
      const action = btn.dataset.action;
      const cat = btn.dataset.category || '';
      if (action === 'delete') removeCategoryByName(cat);
      else if (action === 'style' || action === 'subs') toggleCatPanel(cat, action);
      else if (action === 'close-panel') {
        state.catManage = null; showCatError(''); renderCatManager();
        const listBox = $('catList');
        if (listBox && listBox.scrollIntoView) {
          try { listBox.scrollIntoView({ block: 'nearest' }); } catch (e) { /* прокрутка не критична */ }
        }
      }
      else if (action === 'pick-icon') applyCategoryStyle(cat, { icon: btn.dataset.icon });
      else if (action === 'pick-color') applyCategoryStyle(cat, { color: btn.dataset.color === 'auto' ? null : btn.dataset.color });
      else if (action === 'reset-style') applyCategoryStyle(cat, { icon: null, color: null });
      else if (action === 'del-sub') removeCatSub(cat, btn.dataset.sub || '');
    });
    // Закрытие по Esc тоже должно обновить чипы в открытой форме под списком.
    $('catDialog').addEventListener('close', function () { state.catManage = null; syncOpenCatForms(); renderAll(); });

    // Профили и стартовый экран
    $('profileBtn').addEventListener('click', openProfilesDialog);
    $('dataProfilesBtn').addEventListener('click', function () {
      closeDialog($('dataDialog'));
      openProfilesDialog();
    });
    $('profilesCloseBtn').addEventListener('click', function () { closeDialog($('profilesDialog')); });
    $('profilesDoneBtn').addEventListener('click', function () { closeDialog($('profilesDialog')); });
    $('profilesCreateBtn').addEventListener('click', function () { openProfileDialog('create'); });
    $('profilesImportBtn').addEventListener('click', function () { $('profileImportInput').click(); });
    $('profilesStartBtn').addEventListener('click', goToStartScreen);
    $('profilesList').addEventListener('click', function (e) {
      const btn = e.target.closest('button[data-action]');
      if (!btn || !btn.dataset.id) return;
      const action = btn.dataset.action;
      if (action === 'open') {
        if (state.profile && state.profile.id === btn.dataset.id) { closeDialog($('profilesDialog')); return; }
        if (openProfile(btn.dataset.id)) toast('Профиль: ' + state.profile.name);
      } else if (action === 'rename') {
        openProfileDialog('rename', btn.dataset.id);
      } else if (action === 'delete') {
        deleteProfileById(btn.dataset.id);
      }
    });
    $('startProfiles').addEventListener('click', function (e) {
      const btn = e.target.closest('button[data-profile-id]');
      if (btn) openProfile(btn.dataset.profileId);
    });
    $('startCreateBtn').addEventListener('click', function () { openProfileDialog('create'); });
    $('startImportBtn').addEventListener('click', function () { $('profileImportInput').click(); });
    $('profileImportInput').addEventListener('change', handleProfileImportFile);
    $('profileForm').addEventListener('submit', submitProfileDialog);
    $('profileCancelBtn').addEventListener('click', function () { closeDialog($('profileDialog')); });
    $('profileDialogCloseBtn').addEventListener('click', function () { closeDialog($('profileDialog')); });
    $('profileNameInput').addEventListener('input', function () { if (!$('profileError').hidden) showProfileError(''); });

    // Диалоги: клик по затемнению закрывает
    ['txDialog', 'dataDialog', 'recDialog', 'budgetDialog', 'goalDialog', 'profilesDialog', 'profileDialog', 'accountsDialog', 'accountDialog', 'reconcileDialog', 'debtDialog', 'debtForgiveDialog', 'debtPayDialog', 'debtPlanDialog', 'creditCalcDialog', 'csvDialog', 'planDialog', 'reportDialog', 'settingsDialog', 'tplDialog', 'ratesDialog', 'displayCurrencyDialog', 'updateDialog', 'bankNotesDialog', 'importFolderDialog', 'csvHelpDialog'].forEach(function (id) {
      const d = $(id);
      if (d) d.addEventListener('click', function (e) {
        if (e.target !== d) return;
        if (id === 'debtForgiveDialog') cancelDebtForgive();
        else closeDialog(d);
      });
    });
    $('catDialog').addEventListener('click', function (e) { if (e.target === $('catDialog')) closeCatDialog(); });

    // Шаблоны операций
    $('dataTemplatesBtn').addEventListener('click', function () {
      closeDialog($('dataDialog'));
      openTplDialog();
    });
    $('tplCloseBtn').addEventListener('click', function () { closeDialog($('tplDialog')); });
    $('tplDoneBtn').addEventListener('click', function () { closeDialog($('tplDialog')); });
    $('tplList').addEventListener('click', function (e) {
      const btn = e.target.closest('button[data-id]');
      if (btn && !btn.disabled) deleteTemplateById(btn.dataset.id);
    });

    // Автополучение операций (0.7.3): подсказка, уведомления банка, папка на Windows
    $('dataCsvHelpBtn').addEventListener('click', function () { closeDialog($('dataDialog')); openCsvHelpDialog(); });
    $('csvHelpBtn').addEventListener('click', openCsvHelpDialog);
    $('csvHelpCloseBtn').addEventListener('click', function () { closeDialog($('csvHelpDialog')); });
    $('csvHelpDoneBtn').addEventListener('click', function () { closeDialog($('csvHelpDialog')); });
    $('dataBankNotesBtn').addEventListener('click', function () { closeDialog($('dataDialog')); openBankNotesDialog(); });
    $('dataDebtRemindersBtn').addEventListener('click', toggleDebtReminders);
    $('bankNotesBar').addEventListener('click', openBankNotesDialog);
    $('bankNotesForm').addEventListener('submit', submitBankNotes);
    $('bankAutoCheck').addEventListener('change', function (e) {
      bankAuto.enabled = !!e.target.checked;
      if (bankAuto.enabled) {
        bankAuto.accountId = $('bankAutoAccountSelect').value || lastUsedAccountId();
      }
      saveBankAuto();
      renderBankAutoSettings();
      updateDataDialog();
      if (bankAuto.enabled) pullBankNotifications({ announce: true });
    });
    $('bankAutoAccountSelect').addEventListener('change', function (e) {
      bankAuto.accountId = e.target.value || '';
      saveBankAuto();
    });
    $('bankNotesCancelBtn').addEventListener('click', function () { closeDialog($('bankNotesDialog')); });
    $('bankNotesCloseBtn').addEventListener('click', function () { closeDialog($('bankNotesDialog')); });
    $('bankNotesSkipBtn').addEventListener('click', skipBankNotes);
    $('bankNotesClearBtn').addEventListener('click', clearBankNotes);
    // 0.7.54: свои банковские приложения вручную
    $('bankPkgAddBtn').addEventListener('click', addBankPackage);
    $('bankPkgInput').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); addBankPackage(); }
    });
    $('bankPkgList').addEventListener('click', function (e) {
      const b = e.target.closest('.bank-pkg-remove');
      if (b && b.dataset.pkg) removeBankPackage(b.dataset.pkg);
    });
    $('bankNotesSettingsBtn').addEventListener('click', function () {
      if (ANDROID_BRIDGE && window.FinTechAndroid && typeof window.FinTechAndroid.openNotificationSettings === 'function') {
        try { window.FinTechAndroid.openNotificationSettings(); } catch (e) { /* не критично */ }
      }
    });
    $('bankNotesAppSettingsBtn').addEventListener('click', function () {
      if (ANDROID_BRIDGE && window.FinTechAndroid && typeof window.FinTechAndroid.openAppSettings === 'function') {
        try { window.FinTechAndroid.openAppSettings(); } catch (e) { /* не критично */ }
      }
    });
    $('dataImportFolderBtn').addEventListener('click', openImportFolderDialog);
    $('importFolderChooseBtn').addEventListener('click', chooseImportFolder);
    $('importFolderScanBtn').addEventListener('click', function () { closeDialog($('importFolderDialog')); scanImportFolder(false); });
    $('importFolderClearBtn').addEventListener('click', function () {
      setImportFolder('');
      showImportFolderError('');
      renderImportFolderDialog();
      toast('Автоимпорт из папки отключён');
    });
    $('importFolderCloseBtn').addEventListener('click', function () { closeDialog($('importFolderDialog')); });
    $('importFolderDoneBtn').addEventListener('click', function () { closeDialog($('importFolderDialog')); });

    // Курсы валют
    $('ratesBarBtn').addEventListener('click', openRatesDialog);
    $('txFxRatesBtn').addEventListener('click', openRatesDialog);
    $('dataRatesBtn').addEventListener('click', function () {
      closeDialog($('dataDialog'));
      openRatesDialog();
    });
    $('dataDisplayCurrencyBtn').addEventListener('click', function () {
      closeDialog($('dataDialog'));
      openDisplayCurrencyDialog();
    });
    $('displayCurrencyForm').addEventListener('submit', submitDisplayCurrency);
    $('displayCurrencySelect').addEventListener('change', renderDisplayCurrencyHint);
    $('displayCurrencyCancelBtn').addEventListener('click', function () { closeDialog($('displayCurrencyDialog')); });
    $('displayCurrencyCloseBtn').addEventListener('click', function () { closeDialog($('displayCurrencyDialog')); });
    // Обновление приложения (0.7.16)
    $('dataUpdateBtn').addEventListener('click', function () {
      closeDialog($('dataDialog'));
      openUpdateDialog();
    });
    $('updateCloseBtn').addEventListener('click', function () { closeDialog($('updateDialog')); });
    $('updateDoneBtn').addEventListener('click', function () { closeDialog($('updateDialog')); });
    $('updateRetryBtn').addEventListener('click', function () { checkForUpdates(); });
    $('updateDownloadBtn').addEventListener('click', function () { startUpdateDownload(); });
    $('updateInstallBtn').addEventListener('click', function () { installAndroidUpdate(); });
    $('ratesCloseBtn').addEventListener('click', function () { closeDialog($('ratesDialog')); });
    $('ratesDoneBtn').addEventListener('click', function () { closeDialog($('ratesDialog')); });
    $('ratesUpdateBtn').addEventListener('click', function () { refreshRatesFromCbr(true); });
    // 0.7.57: курсы криптовалют с CoinGecko
    $('ratesCryptoBtn').addEventListener('click', function () { refreshCryptoRates(true); });
    $('ratesAutoCheck').addEventListener('change', function (e) {
      if (!setRatesAuto(!!e.target.checked)) {
        e.target.checked = ratesAutoEnabled();
        toast('Не удалось сохранить настройку: хранилище браузера недоступно', 'error');
        return;
      }
      // 0.7.68: автообновление работает и в браузере — при включении сразу проверяем курсы (ошибки видны).
      if (e.target.checked) maybeAutoUpdateRates({ announceErrors: true });
    });
    $('ratesCurrencySelect').addEventListener('change', fillRateInputFromSaved);
    $('ratesSaveBtn').addEventListener('click', function () {
      const code = $('ratesCurrencySelect').value;
      const res = M.setManualRate(getRates(), code, $('ratesRateInput').value, { now: Date.now() });
      if (!res.ok) {
        setRatesError('form', res.error === 'currency' ? 'Выберите валюту из списка.' : 'Укажите курс: рублей за 1 единицу валюты (больше 0, до 8 знаков после запятой).');
        try { $('ratesRateInput').focus(); } catch (e) { /* не критично */ }
        return;
      }
      if (!M.saveRates(getStorage(), res.rates)) {
        setRatesError('form', 'Не удалось сохранить курс: хранилище браузера недоступно или переполнено.');
        return;
      }
      setRatesCache(res.rates);
      setRatesError('form', '');
      renderRatesDialog();
      updateDataDialog();
      refreshAfterRatesChange();
      toast('Курс сохранён: ' + code + ' = ' + M.formatRate(res.rate) + ' ₽');
    });
    $('currencySelect').addEventListener('change', function (e) {
      state.formCurrency = e.target.value || 'RUB';
      // При смене валюты поле курса не должно хранить курс прошлой валюты:
      // подставляем сохранённый курс новой валюты или очищаем поле.
      const newCur = normalizeFormCurrency(state.formCurrency);
      if (newCur) {
        const saved = rateOf(newCur);
        $('rateInput').value = saved ? M.formatRate(saved) : '';
      } else {
        $('rateInput').value = '';
      }
      fxCurrencyShown = newCur;
      if (!$('formError').hidden) showFormError('');
      renderFxBlock();
    });
    $('rateInput').addEventListener('input', function () {
      if (!$('formError').hidden) showFormError('');
      if (state.formType === 'transfer') renderTransferDest();
      updateFxPreview();
    });
    $('amountInput').addEventListener('input', function () {
      if (state.formType === 'transfer') renderTransferDest();
      if (normalizeFormCurrency(activeFormCurrency())) updateFxPreview();
    });
    $('toAmountInput').addEventListener('input', function () {
      transferToTouched = true;
      if (!$('formError').hidden) showFormError('');
      if (state.formType === 'transfer') renderTransferDest();
    });

    // Split-операции (0.7.2)
    $('splitToggle').addEventListener('change', function (e) {
      if (e.target.checked) {
        startFormSplit();
      } else {
        // При снятии разделения подставляем сумму частей в поле суммы (если оно пустое).
        if (!$('amountInput').value.trim()) {
          let total = 0;
          let ok = true;
          readSplitRows().forEach(function (r) {
            const v = r.amount.trim() ? M.parseAmountToKopecks(r.amount) : null;
            if (v === null) ok = false;
            else total += v;
          });
          if (ok && total > 0) $('amountInput').value = formatAmountForInput(total);
        }
        resetFormSplit();
      }
      if (!$('formError').hidden) showFormError('');
      renderForm();
      if (e.target.checked) {
        const inp = $('splitRows').querySelector('.split-amount');
        if (inp) { try { inp.focus(); } catch (err) { /* фокус не критичен */ } }
      }
    });
    $('splitAddBtn').addEventListener('click', function () {
      const rows = readSplitRows();
      if (rows.length >= M.MAX_SPLITS) {
        showFormError('Не больше ' + M.MAX_SPLITS + ' частей в разделённой операции.');
        return;
      }
      const cats = M.listCategories(state.data, 'expense');
      rows.push({
        category: rows.length ? rows[rows.length - 1].category : (cats.length ? cats[0].key : ''),
        subcategory: '',
        amount: ''
      });
      renderSplitRows(rows);
      const inputs = document.querySelectorAll('#splitRows .split-amount');
      if (inputs.length) { try { inputs[inputs.length - 1].focus(); } catch (err) { /* фокус не критичен */ } }
      if (!$('formError').hidden) showFormError('');
    });
    $('splitRows').addEventListener('click', function (e) {
      const del = e.target.closest('.split-del');
      if (!del) return;
      const rows = readSplitRows();
      if (rows.length <= 2) {
        showFormError('Нужно минимум 2 части — снимите галочку «Разделить по категориям», чтобы вернуть обычную операцию.');
        return;
      }
      const row = del.closest('.split-row');
      const idx = Array.prototype.indexOf.call($('splitRows').children, row);
      if (idx >= 0) rows.splice(idx, 1);
      renderSplitRows(rows);
      if (!$('formError').hidden) showFormError('');
    });
    $('splitRows').addEventListener('change', function (e) {
      const row = e.target.closest('.split-row');
      if (!row) return;
      if (e.target.classList.contains('split-cat')) {
        const sub = row.querySelector('.split-sub');
        splitSubOptions(sub, e.target.value, sub.value);
      }
      if (!$('formError').hidden) showFormError('');
    });
    $('splitRows').addEventListener('input', function (e) {
      if (e.target.classList.contains('split-amount')) {
        updateSplitTotal();
        if (!$('formError').hidden) showFormError('');
      }
    });

    // Фото чека (IndexedDB, 0.7.2)
    $('receiptAddBtn').addEventListener('click', function () { $('receiptInput').click(); });
    $('receiptInput').addEventListener('change', function (e) {
      const file = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!file) return;
      compressReceiptFile(file).then(function (dataUrl) {
        formReceipt.dataUrl = dataUrl;
        formReceipt.removed = false;
        receiptsAvailable = true;
        renderReceiptForm();
      }).catch(function () {
        toast('Не удалось обработать фото: выберите картинку (JPEG/PNG)', 'error');
      });
    });
    $('receiptRemoveBtn').addEventListener('click', function () {
      if (formReceipt.existing) formReceipt.removed = true;
      formReceipt.dataUrl = null;
      renderReceiptForm();
    });

    // Данные
    $('dataCloseBtn').addEventListener('click', function () { closeDialog($('dataDialog')); });
    // 0.7.46: сворачиваемые группы меню «Данные»
    const dataGroupHeads = document.querySelectorAll('#dataDialog .data-group-head');
    for (let gi = 0; gi < dataGroupHeads.length; gi++) {
      dataGroupHeads[gi].addEventListener('click', function (e) {
        const group = e.currentTarget.parentElement;
        const key = group && group.dataset ? group.dataset.group : '';
        if (!key) return;
        if (!dataGroupState) loadDataGroupState();
        dataGroupState[key] = !dataGroupState[key];
        saveDataGroupState();
        applyDataGroups();
      });
    }
    $('exportBtn').addEventListener('click', exportBackup);
    $('exportCsvBtn').addEventListener('click', exportCsv);
    $('importBtn').addEventListener('click', function () { $('importInput').click(); });
    $('importInput').addEventListener('change', handleImportFile);
    $('importCsvBtn').addEventListener('click', function () { $('importCsvInput').click(); });
    $('importCsvInput').addEventListener('change', handleImportCsvFile);
    $('autoBackupBtn').addEventListener('click', onAutoBackupClick);
    $('autoBackupOffBtn').addEventListener('click', turnOffAutoBackup);
    $('clearBtn').addEventListener('click', clearAllData);

    // Синхронизация вкладок: другая вкладка изменила или очистила данные — перечитываем
    window.addEventListener('storage', function (e) {
      if (e.key === M.RATES_KEY || e.key === RATES_AUTO_KEY || e.key === null) {
        setRatesCache(null);
        if ($('ratesDialog').open) renderRatesDialog();
        updateDataDialog();
        refreshAfterRatesChange();
      }
      // 0.7.63: авто-попытка крипты в другой вкладке — перечитываем метку троттлинга.
      if (e.key === CRYPTO_AUTO_ATTEMPT_KEY || e.key === null) cryptoAutoAttemptAt = loadCryptoAutoAttemptAt();
      if (e.key === null || e.key === M.STORAGE_KEY || e.key === M.LEGACY_STORAGE_KEY ||
        e.key === M.PROFILES_KEY || (e.key && e.key.indexOf(M.PROFILE_KEY_PREFIX) === 0)) reloadFromStorage();
    });

    // Возврат на вкладку — досоздаём регулярные платежи за прошедшие даты
    // и (если включено автообновление) проверяем, не устарели ли курсы.
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) {
        applyDueRecurring(false);
        maybeAutoUpdateRates();
        onAutomationResume();
        // 0.7.12: приложение могло висеть в фоне через полночь — дни/напоминания
        // по долгам (и остальное «сегодня») перерисовываем, если дата сменилась.
        refreshIfDayChanged();
      }
    });
    // Тот же пересчёт по смене дня, если окно оставалось видимым и вернули фокус.
    window.addEventListener('focus', refreshIfDayChanged);

    // Горячая клавиша N (и Т в русской раскладке) — новая операция
    document.addEventListener('keydown', function (e) {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target;
      const tag = t && t.tagName ? t.tagName.toLowerCase() : '';
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || (t && t.isContentEditable)) return;
      if (document.querySelector('dialog[open]')) return;
      if (state.onStart) return;
      const k = (e.key || '').toLowerCase();
      if (k === 'n' || k === 'т') {
        e.preventDefault();
        openAddDialog();
      }
    });
  }

  // ============================ PWA ============================

  function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    const local = location.hostname === 'localhost' || location.hostname === '127.0.0.1';
    if (location.protocol !== 'https:' && !local) return;
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('./sw.js').catch(function () {
        // Без service worker приложение работает как обычный сайт
      });
    });
  }

  // ============================ Старт ============================

  function init() {
    initTheme();
    loadAutomationSettings();
    loadInitialData();
    state.view = { mode: 'month', anchor: M.todayStr() };
    if (DESKTOP_BRIDGE) {
      document.documentElement.setAttribute('data-platform', 'windows');
      window.chrome.webview.addEventListener('message', function (e) {
        const d = e.data;
        if (d && d.type === 'saveFileResult' && d.requestId && desktopPending[d.requestId]) {
          const r = desktopPending[d.requestId];
          delete desktopPending[d.requestId];
          r(!!d.ok);
        }
        if (d && d.type === 'ratesResult' && d.requestId) {
          onRatesResult(d.requestId, !!d.ok, d.ok ? d.data : (d.error || 'error'));
        }
        if (d && (d.type === 'importFolderResult' || d.type === 'importFolderScan' || d.type === 'updateResult') && d.requestId && desktopCalls[d.requestId]) {
          desktopCalls[d.requestId](d);
        }
      });
    }
    if (ANDROID_BRIDGE) {
      document.documentElement.setAttribute('data-platform', 'android');
      window.__finTechSaveResult = function (ok) {
        if (androidSaveResolve) {
          const r = androidSaveResolve;
          androidSaveResolve = null;
          r(!!ok);
        }
      };
      window.__finTechAutoBackupChosen = function (ok, name) {
        if (androidBackupResolve) {
          const r = androidBackupResolve;
          androidBackupResolve = null;
          r({ ok: !!ok, name: name || '' });
        }
      };
    }
    // Виджет Android («+» / «−»): открыть форму новой операции нужного типа.
    window.__finTechNew = function (type) { requestNewOperation(type); };
    // Результат запроса курсов из Android-обёртки (Java вызывает window.__finRatesCb).
    window.__finRatesCb = function (id, ok, data) {
      onRatesResult(id, !!ok, data);
    };
    // Результат обновления приложения из Android-обёртки (Java вызывает window.__finTechUpdateResult).
    window.__finTechUpdateResult = function (ok, kind, message) {
      onAndroidUpdateResult(!!ok, kind || '', message || '');
    };
    // Android (0.7.3): пришёл «Поделиться в FinTech» или приложение вернулось на экран.
    window.__finTechShared = function () { checkSharedPayload(); };
    window.__finTechResume = function () { onAutomationResume(); };
    // Android (0.7.63): новое уведомление банка пришло, пока приложение открыто, — забираем сразу.
    window.__finTechBankNotes = function () {
      if (state.onStart) return;
      pullBankNotifications();
    };
    const beforeRec = JSON.stringify(state.data.recurring || []);
    const applied = M.applyRecurring(state.data, M.todayStr(), { now: Date.now() });
    const recChanged = JSON.stringify(applied.data.recurring) !== beforeRec;
    if (applied.added > 0 || recChanged) {
      state.data = applied.data;
      persist();
    }
    bindEvents();
    renderAll();
    updateDataDialog();
    updateProfileUi();
    if (AUTO_BACKUP_SUPPORTED) {
      initAutoBackup().then(function () {
        renderAutoBackupRow();
        updateDataDialog();
      });
    }
    registerServiceWorker();
    maybeAutoUpdateRates();
    loadReceiptIds();
    checkSharedPayload();
    if (ANDROID_BRIDGE) pullBankNotifications();
    // 0.7.44: пока приложение на экране, периодически забираем уведомления банка —
    // на случай, если возвратный обработчик не сработал.
    if (ANDROID_BRIDGE) {
      setInterval(function () { if (!document.hidden) pullBankNotifications(); }, 45000);
    }
    flushPendingShare();
    maybeAutoScanImportFolder(true);
    if (applied.added > 0) {
      toast('Регулярные платежи: добавлено ' + applied.added + ' ' + plural(applied.added, ['операция', 'операции', 'операций']));
    }
    // Ярлык «Новая операция» из манифеста (?new=1): на стартовом экране
    // запоминаем и открываем форму после входа в профиль.
    try {
      const params = new URLSearchParams(location.search);
      if (params.get('new') === '1') requestNewOperation(params.get('type'));
    } catch (e) { /* старые браузеры — без ярлыка */ }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
