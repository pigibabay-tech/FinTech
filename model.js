/* FinTech — чистая модель учёта личных финансов (без DOM, сети и хранилища).
 *
 * Подключается в index.html как классический скрипт (window.FinModel)
 * и импортируется тестами в Node (module.exports).
 *
 * Деньги хранятся целыми копейками (никаких плавающих рублей).
 * Даты — строками 'YYYY-MM-DD' по локальному календарю пользователя.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.FinModel = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const DATA_VERSION = 1;
  const APP_VERSION = '0.7.74'; // версия приложения для проверки обновлений (совпадает с manifest.json)
  const APP_ID = 'fintech';
  const STORAGE_KEY = 'fintech.data.v1';
  const LEGACY_STORAGE_KEY = 'finspa.transactions.v1';
  const PROFILES_KEY = 'fintech.profiles.v1';
  const PROFILE_KEY_PREFIX = 'fintech.data.p.';
  const MAX_PROFILES = 20;
  const MAX_PROFILE_NAME_LEN = 40;
  const LEGACY_PROFILE_NAME = 'Основной';

  const MAX_AMOUNT_KOPECKS = 1000000000000; // 10 млрд ₽
  const MAX_CATEGORY_LEN = 60;
  const MAX_CATEGORIES = 40; // категорий одного типа (доходы/расходы)
  const MAX_COMMENT_LEN = 200;
  const MAX_GOAL_TITLE_LEN = 60;
  const MAX_DEBTS = 50; // долгов и кредитов на профиль (0.7.12)
  const MAX_DEBT_TITLE_LEN = 60;
  const MAX_RATE_BP = 100000; // ставка по долгу: до 1000% годовых в сотых процента (0.7.12)
  const MAX_DEBT_SCHEDULE = 600; // платежей в графике долга не больше 600 (50 лет по месяцам, 0.7.18)
  const DEBT_DIRECTIONS = [
    { key: 'owe', label: 'Я должен' },
    { key: 'lend', label: 'Мне должны' }
  ];

  // Счета и переводы (0.5.0)
  const DEFAULT_ACCOUNT_ID = 'default';
  const DEFAULT_ACCOUNT_NAME = 'Основной';
  const MAX_ACCOUNTS = 20;
  const MAX_ACCOUNT_NAME_LEN = 40;
  const MAX_ACCOUNT_GROUP_LEN = 30; // группа счёта (0.7.11)
  const ACCOUNT_KINDS = [
    { key: 'cash', label: 'Наличные', icon: 'wallet' },
    { key: 'card', label: 'Карта', icon: 'card' },
    { key: 'credit', label: 'Кредитная карта', icon: 'percent' },
    { key: 'savings', label: 'Накопления', icon: 'target' },
    { key: 'other', label: 'Другое', icon: 'briefcase' }
  ];
  const MAX_PLANS = 50; // пунктов плана на профиль

  // Детализация трат (0.7.0)
  const MAX_TAGS = 8;
  const MAX_TAG_LEN = 30;
  const MAX_SUBCATEGORY_LEN = 40;
  const MAX_SUBCATEGORIES_PER_CAT = 30;
  const MAX_CATEGORY_STYLES = 100; // стилей на тип (доходы/расходы)
  const MAX_TEMPLATES = 30;
  const MAX_SPLITS = 10; // частей в разделённой операции расхода (0.7.2)
  // Только иконки, реально объявленные в index.html (symbol id="i-…").
  const CATEGORY_ICONS = [
    'tag', 'wallet', 'briefcase', 'gift', 'percent', 'rotate', 'circle',
    'bag', 'car', 'home', 'utensils', 'phone', 'heart', 'plane', 'party',
    'book', 'cart', 'dots', 'target', 'card', 'repeat', 'refresh', 'user',
    'file', 'trending'
  ];

  // Словари с ключами-категориями (стили, подкатегории): имена вроде «__proto__»
  // и «constructor» не должны менять прототип или теряться — читаем и пишем
  // только собственные свойства.
  function hasOwnProp(obj, key) {
    return !!obj && Object.prototype.hasOwnProperty.call(obj, key);
  }

  function setOwnProp(obj, key, value) {
    Object.defineProperty(obj, key, { value: value, enumerable: true, configurable: true, writable: true });
    return value;
  }

  const CATEGORY_SETS = {
    income: [
      { key: 'Зарплата', icon: 'wallet' },
      { key: 'Фриланс', icon: 'briefcase' },
      { key: 'Подарки', icon: 'gift' },
      { key: 'Проценты', icon: 'percent' },
      { key: 'Возврат', icon: 'rotate' },
      { key: 'Другое', icon: 'circle' }
    ],
    expense: [
      { key: 'Продукты', icon: 'bag' },
      { key: 'Транспорт', icon: 'car' },
      { key: 'Жильё', icon: 'home' },
      { key: 'Кафе и рестораны', icon: 'utensils' },
      { key: 'Связь', icon: 'phone' },
      { key: 'Здоровье', icon: 'heart' },
      { key: 'Путешествия', icon: 'plane' },
      { key: 'Развлечения', icon: 'party' },
      { key: 'Обучение', icon: 'book' },
      { key: 'Покупки', icon: 'cart' },
      { key: 'Подарки', icon: 'gift' },
      { key: 'Другое', icon: 'dots' }
    ]
  };

  // ============================ Валюты и курсы (0.7.1) ============================
  const BASE_CURRENCY = 'RUB';
  const RATES_KEY = 'fintech.rates.v1';
  const DISPLAY_CURRENCY_KEY = 'fintech.displayCurrency.v1'; // 0.7.14: валюта отображения (настройка устройства)
  const RATE_SCALE = 100000000; // курс × 1e8 (8 знаков после запятой)
  const MAX_RATE = 10000000 * RATE_SCALE; // 0.7.57: до 10 000 000 ₽ за 1 единицу (хватает и для BTC)

  // Валюты, по которым ЦБ РФ публикует курс (XML_daily): RUB — база;
  // XDR (СДР МВФ) — расчётная единица, а не валюта счёта, поэтому её нет.
  const CBR_CURRENCIES = [
    { code: 'RUB', name: 'Российский рубль' },
    { code: 'AUD', name: 'Австралийский доллар' },
    { code: 'AZN', name: 'Азербайджанский манат' },
    { code: 'AMD', name: 'Армянский драм' },
    { code: 'AED', name: 'Дирхам ОАЭ' },
    { code: 'BDT', name: 'Бангладешская така' },
    { code: 'BHD', name: 'Бахрейнский динар' },
    { code: 'BYN', name: 'Белорусский рубль' },
    { code: 'BOB', name: 'Боливиано' },
    { code: 'BRL', name: 'Бразильский реал' },
    { code: 'GBP', name: 'Фунт стерлингов' },
    { code: 'HUF', name: 'Венгерский форинт' },
    { code: 'VND', name: 'Вьетнамский донг' },
    { code: 'HKD', name: 'Гонконгский доллар' },
    { code: 'GEL', name: 'Грузинский лари' },
    { code: 'DKK', name: 'Датская крона' },
    { code: 'DZD', name: 'Алжирский динар' },
    { code: 'USD', name: 'Доллар США' },
    { code: 'EUR', name: 'Евро' },
    { code: 'EGP', name: 'Египетский фунт' },
    { code: 'INR', name: 'Индийская рупия' },
    { code: 'IDR', name: 'Индонезийская рупия' },
    { code: 'IRR', name: 'Иранский риал' },
    { code: 'KZT', name: 'Казахстанский тенге' },
    { code: 'CAD', name: 'Канадский доллар' },
    { code: 'QAR', name: 'Катарский риал' },
    { code: 'KGS', name: 'Киргизский сом' },
    { code: 'CNY', name: 'Китайский юань' },
    { code: 'CUP', name: 'Кубинское песо' },
    { code: 'MDL', name: 'Молдавский лей' },
    { code: 'MNT', name: 'Монгольский тугрик' },
    { code: 'NGN', name: 'Нигерийская найра' },
    { code: 'NZD', name: 'Новозеландский доллар' },
    { code: 'NOK', name: 'Норвежская крона' },
    { code: 'OMR', name: 'Оманский риал' },
    { code: 'PLN', name: 'Польский злотый' },
    { code: 'SAR', name: 'Саудовский риял' },
    { code: 'RON', name: 'Румынский лей' },
    { code: 'SGD', name: 'Сингапурский доллар' },
    { code: 'TJS', name: 'Таджикский сомони' },
    { code: 'THB', name: 'Таиландский бат' },
    { code: 'TRY', name: 'Турецкая лира' },
    { code: 'TMT', name: 'Туркменский манат' },
    { code: 'UZS', name: 'Узбекский сум' },
    { code: 'UAH', name: 'Украинская гривна' },
    { code: 'CZK', name: 'Чешская крона' },
    { code: 'SEK', name: 'Шведская крона' },
    { code: 'CHF', name: 'Швейцарский франк' },
    { code: 'ETB', name: 'Эфиопский быр' },
    { code: 'RSD', name: 'Сербский динар' },
    { code: 'ZAR', name: 'Южноафриканский рэнд' },
    { code: 'KRW', name: 'Южнокорейская вона' },
    { code: 'JPY', name: 'Японская иена' },
    { code: 'MMK', name: 'Мьянманский кьят' }
  ];

  // 0.7.57: криптовалюты — курсы к рублю с CoinGecko (simple/price), не из ЦБ РФ.
  const CRYPTO_CURRENCIES = [
    { code: 'BTC', name: 'Bitcoin', id: 'bitcoin' },
    { code: 'ETH', name: 'Ethereum', id: 'ethereum' },
    { code: 'USDT', name: 'Tether USD', id: 'tether' },
    { code: 'TON', name: 'Toncoin', id: 'the-open-network' },
    { code: 'SOL', name: 'Solana', id: 'solana' },
    { code: 'BNB', name: 'BNB', id: 'binancecoin' }
  ];
  const CRYPTO_RATES_URL = 'https://api.coingecko.com/api/v3/simple/price?ids=bitcoin,ethereum,tether,the-open-network,solana,binancecoin&vs_currencies=rub';

  function isCryptoCurrency(code) {
    return typeof code === 'string' && CRYPTO_CURRENCIES.some(function (c) { return c.code === code; });
  }

  function isKnownCurrency(code) {
    return typeof code === 'string' && (CBR_CURRENCIES.some(function (c) { return c.code === code; }) || isCryptoCurrency(code));
  }

  /** Код валюты из ввода: '' — базовая (RUB), null — неизвестная валюта или не строка. */
  function normalizeCurrencyCode(raw) {
    if (raw === undefined || raw === null) return '';
    if (typeof raw !== 'string') return null;
    const c = raw.trim().toUpperCase();
    if (!c || c === BASE_CURRENCY) return '';
    return isKnownCurrency(c) ? c : null;
  }

  function currencyName(code) {
    const c = typeof code === 'string' ? code.trim().toUpperCase() : '';
    const found = CBR_CURRENCIES.find(function (x) { return x.code === c; }) ||
      CRYPTO_CURRENCIES.find(function (x) { return x.code === c; });
    return found ? found.name : c;
  }

  /** Пересчёт копеек валюты в копейки базовой валюты (округление до копейки, BigInt). */
  function convertFx(amountKopecks, rate) {
    if (!Number.isSafeInteger(amountKopecks) || amountKopecks < 0) return null;
    if (!Number.isSafeInteger(rate) || rate <= 0 || rate > MAX_RATE) return null;
    const scale = BigInt(RATE_SCALE);
    const q = (BigInt(amountKopecks) * BigInt(rate) + scale / BigInt(2)) / scale;
    if (q > BigInt(MAX_AMOUNT_KOPECKS)) return null;
    return Number(q);
  }

  /** Курс из строки («81,9726») или числа (ед. базовой валюты за 1 единицу) → целое × RATE_SCALE. */
  function parseRateInput(input) {
    let s;
    if (typeof input === 'number') {
      if (!Number.isFinite(input) || input <= 0) return { ok: false, error: 'rate' };
      s = String(input);
      if (/e/i.test(s)) {
        const scaled = Math.round(input * RATE_SCALE);
        if (!Number.isSafeInteger(scaled) || scaled <= 0 || scaled > MAX_RATE) return { ok: false, error: 'rate' };
        return { ok: true, rate: scaled };
      }
    } else if (typeof input === 'string') {
      s = input.trim().replace(/[\u00A0\u202F\s]/g, '');
    } else {
      return { ok: false, error: 'rate' };
    }
    s = s.replace(',', '.');
    const m = /^(\d+)(?:\.(\d{1,8}))?$/.exec(s);
    if (!m) return { ok: false, error: 'rate' };
    const intPart = Number(m[1]);
    const frac = (m[2] || '').padEnd(8, '0');
    const rate = intPart * RATE_SCALE + Number(frac);
    if (!Number.isSafeInteger(rate) || rate <= 0 || rate > MAX_RATE) return { ok: false, error: 'rate' };
    return { ok: true, rate: rate };
  }

  /** Курс ×RATE_SCALE → строка «81,9726» (без лишних нулей, до 8 знаков). */
  function formatRate(rate) {
    if (!Number.isSafeInteger(rate) || rate <= 0 || rate > MAX_RATE) return '';
    const intPart = Math.floor(rate / RATE_SCALE);
    const frac = String(rate % RATE_SCALE).padStart(8, '0').replace(/0+$/, '');
    return frac ? String(intPart) + ',' + frac : String(intPart);
  }

  /**
   * Валюты для плитки курсов на главной (0.7.10): популярные (USD, EUR, CNY)
   * первыми, остальные по алфавиту; не больше max (по умолчанию 3).
   * Возвращает [{ code, rate }] — rate ×RATE_SCALE.
   */
  function ratesHighlights(current, max) {
    const norm = normalizeRates(current);
    if (!norm) return [];
    const limit = Number.isSafeInteger(max) && max > 0 ? max : 3;
    const priority = ['USD', 'EUR', 'CNY'];
    const codes = Object.keys(norm.rates);
    codes.sort(function (a, b) {
      const ia = priority.indexOf(a);
      const ib = priority.indexOf(b);
      if (ia !== -1 || ib !== -1) {
        if (ia === -1) return 1;
        if (ib === -1) return -1;
        return ia - ib;
      }
      return a < b ? -1 : a > b ? 1 : 0;
    });
    return codes.slice(0, limit).map(function (code) {
      return { code: code, rate: norm.rates[code] };
    });
  }

  /** Сумма в валюте: для базовой — как formatKopecks, иначе «100,00 USD». */
  function formatForeign(kopecks, code) {
    const c = typeof code === 'string' ? code.trim().toUpperCase() : '';
    if (!c || c === BASE_CURRENCY) return formatKopecks(kopecks);
    return formatKopecks(kopecks).replace(' ₽', ' ' + c);
  }

  /**
   * Разбор ответа ЦБ РФ `XML_daily.asp` (строка уже декодирована из windows-1251):
   * `{ok:true, date:'YYYY-MM-DD'|'', rates:{USD: 8197260000, …}, count}` | `{ok:false, error}`.
   * Курс — за 1 единицу валюты (Nominal учитывается), ×RATE_SCALE.
   */
  function parseCbrRates(xml) {
    if (typeof xml !== 'string' || !xml.trim()) return { ok: false, error: 'empty' };
    if (xml.indexOf('<ValCurs') === -1) return { ok: false, error: 'format' };
    const dm = /<ValCurs\b[^>]*\bDate="(\d{2})\.(\d{2})\.(\d{4})"/.exec(xml);
    const date = dm ? dm[3] + '-' + dm[2] + '-' + dm[1] : '';
    const rates = {};
    let count = 0;
    const re = /<Valute\b[^>]*>([\s\S]*?)<\/Valute>/g;
    let m;
    while ((m = re.exec(xml))) {
      const body = m[1];
      const cc = /<CharCode>\s*([A-Za-z]{3})\s*<\/CharCode>/.exec(body);
      const nom = /<Nominal>\s*(\d+)\s*<\/Nominal>/.exec(body);
      const val = /<Value>\s*([0-9\s\u00A0]+(?:[.,][0-9]+)?)\s*<\/Value>/.exec(body);
      if (!cc || !nom || !val) continue;
      const code = cc[1].toUpperCase();
      if (code === BASE_CURRENCY) continue;
      const nominal = Number(nom[1]);
      if (!Number.isSafeInteger(nominal) || nominal <= 0) continue;
      const raw = val[1].replace(/[\s\u00A0]/g, '').replace(',', '.');
      if (!/^\d+(\.\d+)?$/.test(raw)) continue;
      const perUnit = Number(raw) / nominal;
      if (!Number.isFinite(perUnit) || perUnit <= 0) continue;
      const rate = Math.round(perUnit * RATE_SCALE);
      if (!Number.isSafeInteger(rate) || rate <= 0 || rate > MAX_RATE) continue;
      if (hasOwnProp(rates, code)) continue;
      setOwnProp(rates, code, rate);
      count += 1;
    }
    if (!count) return { ok: false, error: 'format' };
    return { ok: true, date: isValidDateStr(date) ? date : '', rates: rates, count: count };
  }

  // 0.7.25: CORS-JSON с курсами ЦБ РФ (для браузера; Windows/Android берут XML с cbr.ru).
  const CBR_DAILY_JSON_URL = 'https://www.cbr-xml-daily.ru/daily_json.js';

  /** Число из JSON-курса (0.7.26): конечное number или строка по формату, иначе NaN. */
  function cbrStrictNumber(v, allowFraction) {
    if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
    if (typeof v === 'string') {
      const s = v.trim();
      if ((allowFraction ? /^\d+(\.\d+)?$/ : /^\d+$/).test(s)) return Number(s);
    }
    return NaN;
  }

  /**
   * Разбор JSON-курсов ЦБ РФ (cbr-xml-daily.ru, CORS): { Date: ISO, Valute: {
   * CODE: { CharCode, Nominal, Value } } }. Результат как у parseCbrRates:
   * { ok:true, date:'YYYY-MM-DD'|'', rates:{CODE: курс × RATE_SCALE}, count }
   * или { ok:false, error:'empty'|'format' }. Курс — за 1 единицу (Nominal
   * учитывается), RUB и битые записи пропускаются, дубль кода — первый.
   */
  function parseCbrDailyJson(text) {
    if (typeof text !== 'string' || !text.trim()) return { ok: false, error: 'empty' };
    let obj;
    try { obj = JSON.parse(text); } catch (e) { return { ok: false, error: 'format' }; }
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return { ok: false, error: 'format' };
    const val = obj.Valute;
    if (!val || typeof val !== 'object' || Array.isArray(val)) return { ok: false, error: 'format' };
    let date = '';
    if (typeof obj.Date === 'string') {
      const dm = /^(\d{4})-(\d{2})-(\d{2})/.exec(obj.Date);
      if (dm) {
        const ds = dm[1] + '-' + dm[2] + '-' + dm[3];
        if (isValidDateStr(ds)) date = ds;
      }
    }
    const rates = {};
    let count = 0;
    Object.keys(val).forEach(function (k) {
      const item = val[k];
      if (!item || typeof item !== 'object' || Array.isArray(item)) return;
      const code = (typeof item.CharCode === 'string' ? item.CharCode : k).trim().toUpperCase();
      if (!/^[A-Z]{3}$/.test(code) || code === BASE_CURRENCY) return;
      // 0.7.26: строгие типы — число или строка по формату; bool/массив/hex и т. п. отбрасываются.
      const nominal = item.Nominal === undefined ? 1 : cbrStrictNumber(item.Nominal, false);
      if (!Number.isSafeInteger(nominal) || nominal <= 0) return;
      const value = cbrStrictNumber(item.Value, true);
      if (!Number.isFinite(value) || value <= 0) return;
      const perUnit = value / nominal;
      if (!Number.isFinite(perUnit) || perUnit <= 0) return;
      const rate = Math.round(perUnit * RATE_SCALE);
      if (!Number.isSafeInteger(rate) || rate <= 0 || rate > MAX_RATE) return;
      if (hasOwnProp(rates, code)) return;
      setOwnProp(rates, code, rate);
      count += 1;
    });
    if (!count) return { ok: false, error: 'format' };
    return { ok: true, date: date, rates: rates, count: count };
  }

  /** Нормализует объект курсов (хранилище/импорт); пустой/битый → null. */
  function normalizeRates(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    if (raw.base !== undefined && raw.base !== BASE_CURRENCY) return null;
    const src = raw.rates;
    if (!src || typeof src !== 'object' || Array.isArray(src)) return null;
    const rates = {};
    let count = 0;
    Object.keys(src).forEach(function (k) {
      const c = typeof k === 'string' ? k.trim().toUpperCase() : '';
      if (!c || c === BASE_CURRENCY || !isKnownCurrency(c)) return;
      const v = src[k];
      if (!Number.isSafeInteger(v) || v <= 0 || v > MAX_RATE) return;
      if (hasOwnProp(rates, c)) return;
      setOwnProp(rates, c, v);
      count += 1;
    });
    if (!count) return null;
    const out = {
      version: 1,
      base: BASE_CURRENCY,
      source: raw.source === 'cbr' ? 'cbr' : 'manual',
      date: typeof raw.date === 'string' && isValidDateStr(raw.date) ? raw.date : '',
      fetchedAt: Number.isSafeInteger(raw.fetchedAt) && raw.fetchedAt > 0 ? raw.fetchedAt : 0,
      rates: rates
    };
    // 0.7.61: раздельные метки свежести ЦБ РФ и криптовалют (если есть — старое хранилище без них).
    // 0 — явная метка «не обновлялось» (чтобы обновление другого источника не делало набор свежим).
    if (Number.isSafeInteger(raw.cbrFetchedAt) && raw.cbrFetchedAt >= 0) out.cbrFetchedAt = raw.cbrFetchedAt;
    if (Number.isSafeInteger(raw.cryptoFetchedAt) && raw.cryptoFetchedAt >= 0) out.cryptoFetchedAt = raw.cryptoFetchedAt;
    // 0.7.61: коды криптовалют, курс которых задан вручную (их не трогает автообновление крипты).
    if (Array.isArray(raw.manualCrypto)) {
      const manual = [];
      raw.manualCrypto.forEach(function (c) {
        const code = typeof c === 'string' ? c.trim().toUpperCase() : '';
        if (!isCryptoCurrency(code) || !hasOwnProp(rates, code) || manual.indexOf(code) !== -1) return;
        manual.push(code);
      });
      if (manual.length) out.manualCrypto = manual;
    }
    return out;
  }

  /** Курсы из разобранного ответа ЦБ → нормализованный объект для сохранения. */
  function applyCbrRates(parsed, opts) {
    opts = opts || {};
    if (!parsed || parsed.ok !== true || !parsed.rates || typeof parsed.rates !== 'object') return { ok: false, error: 'format' };
    const now = opts.now !== undefined ? opts.now : Date.now();
    const date = typeof parsed.date === 'string' ? parsed.date : '';
    // Сначала проверяем сами курсы ЦБ: пустой/битый ответ не должен считаться успешным
    // (даже если в текущих курсах есть крипта, которую мы сохраняем).
    const cbr = normalizeRates({
      version: 1, base: BASE_CURRENCY, source: 'cbr',
      date: date, fetchedAt: now, cbrFetchedAt: now, rates: parsed.rates
    });
    // Хотя бы один настоящий курс ЦБ (не крипто-код): ответ «только крипта» — не курсы ЦБ.
    if (!cbr || !Object.keys(cbr.rates).some(function (k) { return !isCryptoCurrency(k); })) return { ok: false, error: 'empty' };
    const merged = {};
    // Крипто-коды из ответа ЦБ игнорируем: ЦБ их не публикует, а курс крипты — из CoinGecko/вручную.
    Object.keys(cbr.rates).forEach(function (k) { if (!isCryptoCurrency(k)) setOwnProp(merged, k, cbr.rates[k]); });
    // 0.7.61: курсы ЦБ не стирают курсы криптовалют (они приходят из CoinGecko/вручную).
    const keep = normalizeRates(opts.current);
    let keptCrypto = false;
    if (keep) {
      Object.keys(keep.rates).forEach(function (k) {
        if (isCryptoCurrency(k) && !hasOwnProp(merged, k)) { setOwnProp(merged, k, keep.rates[k]); keptCrypto = true; }
      });
    }
    const rawOut = {
      version: 1, base: BASE_CURRENCY, source: 'cbr',
      date: date, fetchedAt: now, cbrFetchedAt: now, rates: merged
    };
    if (keep && keptCrypto) {
      // Свежесть и ручная пометка крипты остаются от прежних курсов — мы их не обновляли.
      // Если прежней метки нет и общий fetchedAt неизвестен (0), явно пишем 0: крипта устарела.
      rawOut.cryptoFetchedAt = keep.cryptoFetchedAt !== undefined ? keep.cryptoFetchedAt : (keep.fetchedAt || 0);
      if (keep.manualCrypto) rawOut.manualCrypto = keep.manualCrypto;
    }
    const out = normalizeRates(rawOut);
    if (!out) return { ok: false, error: 'empty' };
    return { ok: true, rates: out };
  }

  /**
   * 0.7.61: что обновлять автоматически — курсы ЦБ РФ и/или криптовалют.
   * Курсы старше staleMs (по умолчанию 6 ч) считаются устаревшими; если какого-то
   * набора нет вовсе — его тоже нужно загрузить. У старых данных без раздельных
   * меток свежесть берётся из общего fetchedAt.
   */
  function ratesAutoPlan(current, now, staleMs) {
    const cur = normalizeRates(current);
    const t = Number.isFinite(now) ? now : Date.now();
    const limit = Number.isFinite(staleMs) && staleMs > 0 ? staleMs : 6 * 3600 * 1000;
    const hasCrypto = !!cur && CRYPTO_CURRENCIES.every(function (c) { return hasOwnProp(cur.rates, c.code); });
    const hasCbr = !!cur && Object.keys(cur.rates).some(function (k) { return !isCryptoCurrency(k); });
    // Явный 0 — «не обновлялось»: его нельзя подменять общим fetchedAt (он мог сдвинуться
    // от обновления другого источника). На общий fetchedAt смотрим, только если метки нет.
    const cbrAt = cur ? (cur.cbrFetchedAt !== undefined ? cur.cbrFetchedAt : (cur.fetchedAt || 0)) : 0;
    const cryptoAt = cur ? (cur.cryptoFetchedAt !== undefined ? cur.cryptoFetchedAt : (cur.fetchedAt || 0)) : 0;
    const staleCbr = !cur || !cbrAt || (t - cbrAt) > limit;
    const staleCrypto = !cur || !cryptoAt || (t - cryptoAt) > limit;
    return {
      hasCbr: hasCbr, hasCrypto: hasCrypto,
      staleCbr: staleCbr, staleCrypto: staleCrypto,
      needCbr: staleCbr || !hasCbr, needCrypto: staleCrypto || !hasCrypto
    };
  }

  /**
   * 0.7.63: метка последней авто-попытки крипты из хранилища → число (0 — нет/мусор/из будущего).
   * Метка из будущего (сбились часы, повреждено хранилище) не должна блокировать автообновление навсегда.
   */
  function parseCryptoAutoAttempt(raw, now) {
    const v = typeof raw === 'number' ? raw : (typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : NaN);
    const t = Number.isFinite(now) ? now : Date.now();
    if (!Number.isFinite(v) || v <= 0 || v > t) return 0;
    return Math.floor(v);
  }

  /** 0.7.65: строка хода/результата обновления курсов из состояний ЦБ и крипты (чистая, для тестов). */
  function ratesProgressText(state) {
    const s = state || {};
    const cbrPending = !!s.cbrPending;
    const cryptoPending = !!s.cryptoPending;
    const cbrMsg = typeof s.cbrMsg === 'string' ? s.cbrMsg : '';
    const cryptoMsg = typeof s.cryptoMsg === 'string' ? s.cryptoMsg : '';
    if (cbrPending && cryptoPending) return 'Запрашиваю курсы ЦБ РФ и криптовалют…';
    const parts = [];
    if (cbrPending) parts.push('Запрашиваю курсы ЦБ РФ…');
    else if (cbrMsg) parts.push(cbrMsg);
    if (cryptoPending) parts.push('Запрашиваю курсы криптовалют…');
    else if (cryptoMsg) parts.push(cryptoMsg);
    return parts.join(' · ');
  }

  /** 0.7.68: автообновление курсов: '1' — включено, '0' — выключено, иначе (нет/мусор) — по платформе. */
  function ratesAutoSetting(raw, isNative) {
    if (raw === '1') return true;
    if (raw === '0') return false;
    return !!isNative;
  }

  /**
   * 0.7.72: окно порционного списка операций: сколько показать сейчас (не меньше страницы),
   * сколько осталось и какой лимит при «Показать ещё». total/limit/pageSize → {shown, more, nextLimit}.
   */
  function listWindow(total, limit, pageSize) {
    const t = Number.isFinite(total) && total > 0 ? Math.floor(total) : 0;
    const ps = Number.isFinite(pageSize) && pageSize > 0 ? Math.floor(pageSize) : 200;
    let lim = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : ps;
    if (lim < ps) lim = ps;
    const shown = Math.min(t, lim);
    return { shown: shown, more: t - shown, nextLimit: lim + ps };
  }

  /** 0.7.65: текст ошибок курсов из раздельных источников (ЦБ, крипта, ручной ввод). */
  function ratesErrorText(cbrMsg, cryptoMsg, formMsg) {
    return [cbrMsg, cryptoMsg, formMsg]
      .filter(function (x) { return typeof x === 'string' && x.trim() !== ''; })
      .join(' ');
  }

  /** 0.7.65: итоговое сообщение обновления крипты (сколько применено, ручные сохранены). */
  function cryptoRatesDoneMessage(applied, preserved) {
    const n = Number.isFinite(applied) && applied > 0 ? Math.floor(applied) : 0;
    let msg = n > 0 ? 'Курсы криптовалют обновлены: ' + n : 'Курсы криптовалют не изменились';
    const list = Array.isArray(preserved)
      ? preserved.filter(function (c) { return typeof c === 'string' && c.trim() !== ''; })
      : [];
    if (list.length) msg += ' · ручные сохранены: ' + list.join(', ');
    return msg;
  }

  /** 0.7.63: была ли авто-попытка крипты менее часа назад (метка из будущего не считается недавней). */
  function cryptoAutoAttemptRecent(at, now, windowMs) {
    const t = Number.isFinite(now) ? now : Date.now();
    const w = Number.isFinite(windowMs) && windowMs > 0 ? windowMs : 3600 * 1000;
    const a = parseCryptoAutoAttempt(at, t);
    return a > 0 && (t - a) < w;
  }

  /**
   * 0.7.57: разбор ответа CoinGecko simple/price (рубли за монету) →
   * { ok:true, rates: { BTC: курс×RATE_SCALE, ... }, count } | { ok:false, error:'format' }.
   */
  function parseCryptoRates(input) {
    let raw = input;
    if (typeof input === 'string') {
      try { raw = JSON.parse(input); } catch (e) { return { ok: false, error: 'format' }; }
    }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: 'format' };
    const rates = {};
    let count = 0;
    CRYPTO_CURRENCIES.forEach(function (c) {
      const item = raw[c.id];
      if (!item || typeof item !== 'object') return;
      const price = item.rub;
      if (typeof price !== 'number' || !Number.isFinite(price) || price <= 0) return;
      const scaled = Math.round(price * RATE_SCALE);
      if (!Number.isSafeInteger(scaled) || scaled <= 0 || scaled > MAX_RATE) return;
      setOwnProp(rates, c.code, scaled);
      count += 1;
    });
    if (!count) return { ok: false, error: 'format' };
    return { ok: true, rates: rates, count: count };
  }

  /**
   * 0.7.57: влить курсы криптовалют в текущие курсы (остальные валюты и источник сохраняются).
   * 0.7.61: opts.preserveManual — не трогать курсы монет, заданные вручную (автообновление);
   * без него ручные монеты перезаписываются ответом и снимаются с ручной пометки.
   * Возвращает { ok, rates, preserved?: коды сохранённых ручных монет }.
   */
  function applyCryptoRates(parsed, current, opts) {
    opts = opts || {};
    if (!parsed || parsed.ok !== true || !parsed.rates || typeof parsed.rates !== 'object') return { ok: false, error: 'format' };
    const now = opts.now !== undefined ? opts.now : Date.now();
    const base = normalizeRates(current);
    const manual = base && base.manualCrypto ? base.manualCrypto : [];
    const preserve = opts.preserveManual === true;
    const rates = {};
    if (base) Object.keys(base.rates).forEach(function (k) { setOwnProp(rates, k, base.rates[k]); });
    const preserved = [];
    const parsedKeys = Object.keys(parsed.rates);
    let applied = 0;
    parsedKeys.forEach(function (k) {
      if (preserve && isCryptoCurrency(k) && manual.indexOf(k) !== -1 && hasOwnProp(rates, k)) {
        if (preserved.indexOf(k) === -1) preserved.push(k);
        return;
      }
      setOwnProp(rates, k, parsed.rates[k]);
      applied += 1;
    });
    const baseHasCrypto = !!base && Object.keys(base.rates).some(function (k) { return isCryptoCurrency(k); });
    const baseHasCbr = !!base && Object.keys(base.rates).some(function (k) { return !isCryptoCurrency(k); });
    const rawOut = {
      version: 1, base: BASE_CURRENCY,
      source: base ? base.source : 'manual',
      date: base ? base.date : todayStr(now),
      fetchedAt: now, rates: rates
    };
    // Свежесть курсов ЦБ РФ не меняется от обновления крипты.
    if (baseHasCbr) rawOut.cbrFetchedAt = base.cbrFetchedAt !== undefined ? base.cbrFetchedAt : (base.fetchedAt || 0);
    // Свежесть крипты двигаем, только если ответ реально применил хотя бы один курс
    // (ответ, где остались лишь сохранённые ручные монеты, ничего не обновил).
    if (applied > 0) rawOut.cryptoFetchedAt = now;
    else if (baseHasCrypto) rawOut.cryptoFetchedAt = base.cryptoFetchedAt !== undefined ? base.cryptoFetchedAt : (base.fetchedAt || 0);
    // Ручная пометка: сохранённая в авторежиме остаётся, перезаписанная ответом — снимается.
    const manualOut = manual.filter(function (c) {
      if (!hasOwnProp(rates, c)) return false;
      if (preserve && preserved.indexOf(c) !== -1) return true;
      return parsedKeys.indexOf(c) === -1;
    });
    if (manualOut.length) rawOut.manualCrypto = manualOut;
    const out = normalizeRates(rawOut);
    if (!out) return { ok: false, error: 'empty' };
    const res = { ok: true, rates: out, applied: applied };
    if (preserved.length) res.preserved = preserved;
    return res;
  }

  /** Ручной ввод курса валюты (добавляет/заменяет одну валюту, остальные сохраняет). */
  function setManualRate(current, code, value, opts) {
    opts = opts || {};
    const c = typeof code === 'string' ? code.trim().toUpperCase() : '';
    if (!c || c === BASE_CURRENCY || !isKnownCurrency(c)) return { ok: false, error: 'currency' };
    const pr = parseRateInput(value);
    if (!pr.ok) return { ok: false, error: 'rate' };
    const base = normalizeRates(current);
    const rates = {};
    if (base) Object.keys(base.rates).forEach(function (k) { setOwnProp(rates, k, base.rates[k]); });
    setOwnProp(rates, c, pr.rate);
    const now = opts.now !== undefined ? opts.now : Date.now();
    const rawOut = {
      version: 1, base: BASE_CURRENCY, source: 'manual', date: todayStr(now),
      fetchedAt: now, rates: rates
    };
    const baseHasCrypto = !!base && Object.keys(base.rates).some(function (k) { return isCryptoCurrency(k); });
    const baseHasCbr = !!base && Object.keys(base.rates).some(function (k) { return !isCryptoCurrency(k); });
    // 0.7.61: ручной курс крипты помечается, чтобы автообновление его не затирало.
    // Свежесть набора крипты ручной ввод одной монеты не обновляет: остальные монеты
    // остаются прежней свежести, а введённая вручную не перезаписывается (manualCrypto).
    if (isCryptoCurrency(c)) {
      const prev = base && base.manualCrypto ? base.manualCrypto : [];
      rawOut.manualCrypto = prev.indexOf(c) === -1 ? prev.concat([c]) : prev;
      if (baseHasCrypto) rawOut.cryptoFetchedAt = base.cryptoFetchedAt !== undefined ? base.cryptoFetchedAt : (base.fetchedAt || 0);
      if (baseHasCbr) rawOut.cbrFetchedAt = base.cbrFetchedAt !== undefined ? base.cbrFetchedAt : (base.fetchedAt || 0);
    } else {
      rawOut.cbrFetchedAt = now;
      if (base && base.manualCrypto) rawOut.manualCrypto = base.manualCrypto;
      if (baseHasCrypto) rawOut.cryptoFetchedAt = base.cryptoFetchedAt !== undefined ? base.cryptoFetchedAt : (base.fetchedAt || 0);
    }
    const out = normalizeRates(rawOut);
    if (!out) return { ok: false, error: 'rate' };
    return { ok: true, rates: out, code: c, rate: pr.rate };
  }

  function loadRates(storage) {
    if (!storage || typeof storage.getItem !== 'function') return null;
    let raw = null;
    try { raw = storage.getItem(RATES_KEY); } catch (e) { raw = null; }
    if (!raw) return null;
    try { return normalizeRates(JSON.parse(raw)); } catch (e) { return null; }
  }

  function saveRates(storage, raw) {
    if (!storage || typeof storage.setItem !== 'function') return false;
    const norm = normalizeRates(raw);
    if (!norm) return false;
    try { storage.setItem(RATES_KEY, JSON.stringify(norm)); return true; } catch (e) { return false; }
  }

  // ---------- 0.7.14: валюта отображения (данные и ввод остаются в рублях) ----------

  /** Код валюты отображения: известная валюта ЦБ или рубли (BASE_CURRENCY). */
  function normalizeDisplayCurrency(code) {
    if (typeof code !== 'string') return BASE_CURRENCY;
    const c = code.trim().toUpperCase();
    if (!c || c === BASE_CURRENCY) return BASE_CURRENCY;
    return isKnownCurrency(c) ? c : BASE_CURRENCY;
  }

  function loadDisplayCurrency(storage) {
    if (!storage || typeof storage.getItem !== 'function') return BASE_CURRENCY;
    let raw = null;
    try { raw = storage.getItem(DISPLAY_CURRENCY_KEY); } catch (e) { raw = null; }
    return normalizeDisplayCurrency(raw);
  }

  function saveDisplayCurrency(storage, code) {
    if (!storage || typeof storage.setItem !== 'function') return false;
    const c = normalizeDisplayCurrency(code);
    try { storage.setItem(DISPLAY_CURRENCY_KEY, c); return true; } catch (e) { return false; }
  }

  /** Пересчёт рублей в валюту (обратный convertFx): round(rub × RATE_SCALE / rate), BigInt. */
  function convertRubToCurrency(rubKopecks, rate) {
    if (!Number.isSafeInteger(rubKopecks) || rubKopecks < 0) return null;
    if (!Number.isSafeInteger(rate) || rate <= 0 || rate > MAX_RATE) return null;
    const scale = BigInt(RATE_SCALE);
    const q = (BigInt(rubKopecks) * scale + BigInt(rate) / BigInt(2)) / BigInt(rate);
    if (q > BigInt(MAX_AMOUNT_KOPECKS)) return null;
    return Number(q);
  }

  /**
   * Сумма в рублях (копейки) для отображения: в рублях — formatKopecks, в выбранной
   * валюте — пересчёт по курсу (rates: нормализованный объект или { CODE: rate }) и
   * формат «1 250,00 USD». Если курса нет — фолбэк на рубли (missingRate: true).
   * Возвращает { text, currency (фактическая валюта текста), converted, missingRate }.
   */
  function formatDisplayMoney(rubKopecks, currency, rates) {
    const v = (typeof rubKopecks === 'number' && Number.isFinite(rubKopecks)) ? Math.round(rubKopecks) : 0;
    const code = normalizeDisplayCurrency(currency);
    if (code === BASE_CURRENCY) {
      return { text: formatKopecks(v), currency: BASE_CURRENCY, converted: false, missingRate: false };
    }
    const rate = rateMapFrom(rates)[code] || 0;
    if (!rate) {
      return { text: formatKopecks(v), currency: BASE_CURRENCY, converted: false, missingRate: true };
    }
    const neg = v < 0;
    const conv = convertRubToCurrency(Math.abs(v), rate);
    if (conv === null) {
      return { text: formatKopecks(v), currency: BASE_CURRENCY, converted: false, missingRate: true };
    }
    return { text: formatForeign(neg ? -conv : conv, code), currency: code, converted: true, missingRate: false };
  }

  // ---------- 0.7.16: проверка обновлений (GitHub Releases) ----------

  const UPDATE_API_URL = 'https://api.github.com/repos/pigibabay-tech/FinTech/releases/latest';
  const UPDATE_RELEASES_URL = 'https://github.com/pigibabay-tech/FinTech/releases/latest';

  /** Сравнение версий «0.7.16» / «v0.7.16» по числовым частям: -1, 0 или 1. */
  function compareVersions(a, b) {
    const pa = String(a === undefined || a === null ? '' : a).trim().replace(/^v/i, '').split('.');
    const pb = String(b === undefined || b === null ? '' : b).trim().replace(/^v/i, '').split('.');
    const len = Math.max(pa.length, pb.length);
    for (let i = 0; i < len; i++) {
      const x = Number(String(pa[i] || '0').replace(/[^0-9].*$/, '')) || 0;
      const y = Number(String(pb[i] || '0').replace(/[^0-9].*$/, '')) || 0;
      if (x !== y) return x > y ? 1 : -1;
    }
    return 0;
  }

  /**
   * SHA-256 файла из release notes: строка с именем файла и 64 hex-символами.
   * 0.7.55: имя файла — отдельным токеном (не подстрока: «…apk.idsig» не
   * считается за «…apk»).
   */
  function sha256FromReleaseNotes(body, fileName) {
    if (typeof body !== 'string' || !fileName) return '';
    const esc = String(fileName).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp('(^|[^A-Za-z0-9_.\\-])' + esc + '(?![A-Za-z0-9_.\\-])[^\\n]*?([0-9a-fA-F]{64})');
    const lines = body.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const m = re.exec(lines[i]);
      if (m) return m[2].toUpperCase();
    }
    return '';
  }

  /**
   * Разбор ответа GitHub API releases/latest для проверки обновления:
   * raw: { tag_name, html_url, body, assets: [{ name, browser_download_url, size }] }.
   * Возвращает { ok, latest, tag, available, url, notes, publishedAt,
   *   assets: { win: {name,url,size,sha256}|null, apk: {…}|null } } или { ok:false, error:'format' }.
   */
  function parseReleaseInfo(raw, currentVersion) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: 'format' };
    const tag = typeof raw.tag_name === 'string' ? raw.tag_name.trim() : '';
    if (!tag) return { ok: false, error: 'format' };
    const latest = tag.replace(/^v/i, '');
    const cur = String(currentVersion === undefined || currentVersion === null ? '' : currentVersion).trim().replace(/^v/i, '');
    const body = typeof raw.body === 'string' ? raw.body : '';
    // 0.7.19: ссылки — только на наш репозиторий GitHub (как в нативных загрузчиках).
    const releaseUrlOk = function (u) {
      return typeof u === 'string' && /^https:\/\/github\.com\/pigibabay-tech\/FinTech\/releases(?:[/?#]|$)/.test(u);
    };
    const dlUrlOk = function (u) {
      return typeof u === 'string' && /^https:\/\/github\.com\/pigibabay-tech\/FinTech\/releases\/download\//.test(u);
    };
    const pick = function (re) {
      const list = Array.isArray(raw.assets) ? raw.assets : [];
      for (let i = 0; i < list.length; i++) {
        const a = list[i];
        if (!a || typeof a !== 'object') continue;
        if (typeof a.name !== 'string' || typeof a.browser_download_url !== 'string') continue;
        if (!re.test(a.name)) continue;
        if (!dlUrlOk(a.browser_download_url)) continue;
        return {
          name: a.name,
          url: a.browser_download_url,
          size: (Number.isFinite(a.size) && a.size > 0) ? Math.floor(a.size) : 0,
          sha256: sha256FromReleaseNotes(body, a.name)
        };
      }
      return null;
    };
    return {
      ok: true,
      latest: latest,
      tag: tag,
      available: !!cur && compareVersions(latest, cur) > 0,
      url: releaseUrlOk(raw.html_url) ? raw.html_url : UPDATE_RELEASES_URL,
      notes: body.slice(0, 4000),
      publishedAt: typeof raw.published_at === 'string' ? raw.published_at : '',
      assets: {
        win: pick(/^FinTech-.*-win64\.zip$/i),
        apk: pick(/\.apk$/i)
      }
    };
  }

  const MONTHS_NOM = [
    'январь', 'февраль', 'март', 'апрель', 'май', 'июнь',
    'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь'
  ];
  const MONTHS_GEN = [
    'января', 'февраля', 'марта', 'апреля', 'мая', 'июня',
    'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'
  ];
  const MONTHS_SHORT = [
    'янв', 'фев', 'мар', 'апр', 'май', 'июн',
    'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'
  ];
  const WEEKDAY_SHORT = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
  const PERIOD_MODES = ['day', 'week', 'month', 'year'];

  // ============================ Деньги ============================

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  /**
   * Разбирает сумму в рублях (строку или число) в целые копейки.
   * Возвращает null, если это не положительная сумма с точностью до копейки.
   * Примеры: '1 234,56' → 123456, '99.5' → 9950, 0 → null.
   */
  function parseAmountToKopecks(input) {
    if (typeof input === 'number') {
      if (!Number.isFinite(input)) return null;
      input = String(input);
    }
    if (typeof input !== 'string') return null;
    const s = input.trim().replace(/[\u00A0\u202F]/g, ' ');
    if (!s) return null;
    const m = /^(\d{1,3}(?: \d{3})+|\d+)(?:[.,](\d{1,2}))?$/.exec(s);
    if (!m) return null;
    const digits = m[1].replace(/ /g, '');
    const frac = (m[2] || '').padEnd(2, '0');
    const kopecks = Number(digits) * 100 + Number(frac);
    if (!Number.isSafeInteger(kopecks) || kopecks <= 0 || kopecks > MAX_AMOUNT_KOPECKS) return null;
    return kopecks;
  }

  /**
   * Форматирует целые копейки в строку вида «1 234,56 ₽» (или «-100,50 ₽»).
   */
  function formatKopecks(kopecks) {
    if (typeof kopecks !== 'number' || !Number.isFinite(kopecks)) kopecks = 0;
    const v = Math.round(kopecks);
    const neg = v < 0;
    const abs = Math.abs(v);
    const rub = Math.floor(abs / 100);
    const kop = pad2(abs % 100);
    const grouped = String(rub).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
    return (neg ? '-' : '') + grouped + ',' + kop + ' ₽';
  }

  // ============================ Даты и периоды ============================

  const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

  /** Разбирает 'YYYY-MM-DD' в локальный Date (полдень) или возвращает null. */
  function parseDateStr(s) {
    if (typeof s !== 'string') return null;
    const m = DATE_RE.exec(s);
    if (!m) return null;
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3]);
    if (mo < 1 || mo > 12 || d < 1) return null;
    const date = new Date(y, mo - 1, d, 12, 0, 0, 0);
    if (date.getFullYear() !== y || date.getMonth() !== mo - 1 || date.getDate() !== d) return null;
    return date;
  }

  function isValidDateStr(s) {
    return parseDateStr(s) !== null;
  }

  function toDateStr(date) {
    return date.getFullYear() + '-' + pad2(date.getMonth() + 1) + '-' + pad2(date.getDate());
  }

  /** Сегодняшняя локальная дата 'YYYY-MM-DD'. */
  function todayStr(now) {
    let d = now === undefined ? new Date() : (now instanceof Date ? now : new Date(now));
    if (isNaN(d.getTime())) d = new Date();
    return toDateStr(d);
  }

  /** Число дней в месяце (month: 1–12). */
  function daysInMonth(year, month) {
    return new Date(year, month, 0).getDate();
  }

  function addDaysStr(anchor, n) {
    const d = parseDateStr(anchor);
    if (!d) return anchor;
    d.setDate(d.getDate() + n);
    return toDateStr(d);
  }

  /**
   * Описание периода для вида { mode: 'day'|'week'|'month'|'year', anchor: 'YYYY-MM-DD' }.
   * monthStart (2..28) — «месяц начинается с N-го числа» (по умолчанию 1).
   * Возвращает { mode, anchor, start, end, days, label, hint } или null.
   * Неделя — с понедельника по воскресенье.
   */
  function getPeriod(view, monthStart) {
    if (!view || typeof view !== 'object') return null;
    const mode = view.mode;
    const anchor = view.anchor;
    const base = parseDateStr(anchor);
    if (!base || PERIOD_MODES.indexOf(mode) === -1) return null;
    const y = base.getFullYear();
    const m = base.getMonth() + 1;
    const d = base.getDate();
    const mstart = normalizeMonthStart(monthStart);
    let start, end, label, hint;

    if (mode === 'day') {
      start = anchor;
      end = anchor;
      label = 'Статистика за ' + d + ' ' + MONTHS_GEN[m - 1] + ' ' + y;
      hint = 'за день';
    } else if (mode === 'week') {
      const dow = (base.getDay() + 6) % 7; // Пн = 0 … Вс = 6
      const mon = new Date(y, m - 1, d - dow, 12, 0, 0, 0);
      const sun = new Date(y, m - 1, d - dow + 6, 12, 0, 0, 0);
      start = toDateStr(mon);
      end = toDateStr(sun);
      const sy = mon.getFullYear(), sm = mon.getMonth() + 1, sd = mon.getDate();
      const ey = sun.getFullYear(), em = sun.getMonth() + 1, ed = sun.getDate();
      if (sy === ey && sm === em) {
        label = 'Статистика за ' + sd + '–' + ed + ' ' + MONTHS_GEN[sm - 1] + ' ' + sy;
      } else if (sy === ey) {
        label = 'Статистика за ' + sd + ' ' + MONTHS_GEN[sm - 1] + ' — ' + ed + ' ' + MONTHS_GEN[em - 1] + ' ' + ey;
      } else {
        label = 'Статистика за ' + sd + ' ' + MONTHS_GEN[sm - 1] + ' ' + sy + ' — ' + ed + ' ' + MONTHS_GEN[em - 1] + ' ' + ey;
      }
      hint = 'за неделю (пн–вс)';
    } else if (mode === 'month') {
      if (mstart === 1) {
        const last = daysInMonth(y, m);
        start = y + '-' + pad2(m) + '-01';
        end = y + '-' + pad2(m) + '-' + pad2(last);
        label = 'Статистика за ' + MONTHS_NOM[m - 1] + ' ' + y;
        hint = 'за месяц';
      } else {
        let sy = y, sm = m;
        if (d < mstart) { sm -= 1; if (sm < 1) { sm = 12; sy -= 1; } }
        const startD = new Date(sy, sm - 1, mstart, 12, 0, 0, 0);
        const endD = new Date(sy, sm, mstart - 1, 12, 0, 0, 0);
        start = toDateStr(startD);
        end = toDateStr(endD);
        const ey = endD.getFullYear(), em = endD.getMonth() + 1, ed = endD.getDate();
        label = 'Статистика за ' + mstart + ' ' + MONTHS_GEN[sm - 1] + ' ' + sy + ' — ' + ed + ' ' + MONTHS_GEN[em - 1] + ' ' + ey;
        hint = 'месяц с ' + mstart + '-го числа';
      }
    } else {
      start = y + '-01-01';
      end = y + '-12-31';
      label = 'Статистика за ' + y + ' год';
      hint = 'за год';
    }

    const ms = parseDateStr(end).getTime() - parseDateStr(start).getTime();
    const days = Math.round(ms / 86400000) + 1;
    return { mode, anchor, start, end, days, label, hint };
  }

  /** Сдвигает якорь периода на шаг вперёд (dir > 0) или назад (dir < 0). */
  function shiftAnchor(view, dir, monthStart) {
    if (!view || typeof view !== 'object') return view && view.anchor;
    const base = parseDateStr(view.anchor);
    if (!base || PERIOD_MODES.indexOf(view.mode) === -1) return view.anchor;
    const step = dir < 0 ? -1 : 1;
    const y = base.getFullYear();
    const m = base.getMonth() + 1;
    const d = base.getDate();
    const ms = normalizeMonthStart(monthStart);

    if (view.mode === 'day') return addDaysStr(view.anchor, step);
    if (view.mode === 'week') return addDaysStr(view.anchor, step * 7);
    if (view.mode === 'month') {
      if (ms === 1) {
        let ny = y;
        let nm = m + step;
        if (nm > 12) { nm = 1; ny += 1; } else if (nm < 1) { nm = 12; ny -= 1; }
        const nd = Math.min(d, daysInMonth(ny, nm));
        return ny + '-' + pad2(nm) + '-' + pad2(nd);
      }
      const p = getPeriod(view, ms);
      const sd = parseDateStr(p.start);
      const target = new Date(sd.getFullYear(), sd.getMonth() + step, 1, 12, 0, 0, 0);
      return target.getFullYear() + '-' + pad2(target.getMonth() + 1) + '-' + pad2(ms);
    }
    const ny = y + step;
    const nd = Math.min(d, daysInMonth(ny, m));
    return ny + '-' + pad2(m) + '-' + pad2(nd);
  }

  /** Можно ли перейти вперёд: только если текущий период полностью в прошлом. */
  function canGoForward(view, today, monthStart) {
    const p = getPeriod(view, monthStart);
    if (!p) return false;
    const t = isValidDateStr(today) ? today : todayStr();
    return p.end < t;
  }

  // ============================ Транзакции ============================

  let idSeq = 0;

  function generateId(now) {
    idSeq += 1;
    const base = now === undefined ? Date.now() : now;
    return 'tx-' + Number(base).toString(36) + '-' + idSeq.toString(36) + '-' +
      Math.floor(Math.random() * 0x100000).toString(36);
  }

  function emptyData() {
    return { version: DATA_VERSION, transactions: [], recurring: [] };
  }

  /**
   * Собирает канонический объект данных, перенося необязательные разделы
   * (budgets, goals, categories, accounts, plans, settings, а с 0.7.0 —
   * subcategories, categoryStyles, templates через `more`). Пустые/стандартные
   * разделы не добавляются — форма данных без них остаётся прежней
   * (обратная совместимость).
   */
  function composeData(txs, recurring, budgets, goals, categories, accounts, plans, settings, more) {
    const out = { version: DATA_VERSION, transactions: txs, recurring: recurring };
    if (Array.isArray(budgets) && budgets.length) out.budgets = budgets;
    if (Array.isArray(goals) && goals.length) out.goals = goals;
    if (categories && typeof categories === 'object') {
      out.categories = {
        expense: Array.isArray(categories.expense) ? categories.expense.slice() : [],
        income: Array.isArray(categories.income) ? categories.income.slice() : []
      };
    }
    const acc = normalizeAccounts(accounts);
    if (acc) out.accounts = acc;
    const pl = normalizePlanList(plans);
    // 0.7.31: план привязывается только к существующему рублёвому счёту;
    // висячая/недопустимая привязка (удалённый или валютный счёт) снимается.
    const planAccOk = Object.create(null);
    planAccOk[DEFAULT_ACCOUNT_ID] = true;
    (acc || []).forEach(function (a) { planAccOk[a.id] = accountCurrencyOf(a) === BASE_CURRENCY; });
    pl.forEach(function (p) { if (p.accountId && planAccOk[p.accountId] !== true) delete p.accountId; });
    if (pl.length) out.plans = pl;
    const st = normalizeSettings(settings);
    if (st) out.settings = st;
    if (more && typeof more === 'object') {
      const sub = normalizeSubcategories(more.subcategories);
      if (sub) out.subcategories = sub;
      const styles = normalizeCategoryStyles(more.categoryStyles);
      if (styles) out.categoryStyles = styles;
      const tpls = normalizeTemplateList(more.templates, acc);
      if (tpls.length) out.templates = tpls;
      // 0.7.12: долги и кредиты.
      const debts = normalizeDebtList(more.debts);
      if (debts.length) out.debts = debts;
    }
    return out;
  }

  /** Необязательные разделы 0.7.0/0.7.12 из нормализованных данных (для мутаторов). */
  function extrasOf(base) {
    return {
      subcategories: base ? base.subcategories : null,
      categoryStyles: base ? base.categoryStyles : null,
      templates: base ? base.templates : null,
      debts: base ? base.debts : null
    };
  }

  /**
   * Пересобирает данные, сохраняя необязательные разделы 0.7.0; в `patch`
   * можно заменить любой из них (undefined — оставить как в base).
   */
  function withExtras(base, patch) {
    const more = extrasOf(base);
    if (patch && typeof patch === 'object') {
      if (patch.subcategories !== undefined) more.subcategories = patch.subcategories;
      if (patch.categoryStyles !== undefined) more.categoryStyles = patch.categoryStyles;
      if (patch.templates !== undefined) more.templates = patch.templates;
      if (patch.debts !== undefined) more.debts = patch.debts;
    }
    return composeData(base.transactions, base.recurring, base.budgets, base.goals,
      base.categories, base.accounts, base.plans, base.settings, more);
  }

  // ---------- 0.7.0: теги (общие помощники) ----------

  /** Строка тега: trim, без ведущих «#», внутренние пробелы схлопнуты. */
  function cleanTagText(raw) {
    if (typeof raw !== 'string') return '';
    return raw.trim().replace(/^#+/, '').trim().replace(/\s+/g, ' ');
  }

  /**
   * Строгий разбор тегов из формы: массив или строка через запятую.
   * Ошибка 'tags' — если тег длиннее MAX_TAG_LEN или тегов больше MAX_TAGS.
   */
  function parseTagsInput(input) {
    let parts;
    if (input === undefined || input === null) parts = [];
    else if (typeof input === 'string') parts = input.split(',');
    else if (Array.isArray(input)) parts = input;
    else return { ok: false, error: 'tags' };
    const out = [];
    const seen = Object.create(null);
    for (let i = 0; i < parts.length; i++) {
      const raw = parts[i];
      if (typeof raw !== 'string') continue;
      const tag = cleanTagText(raw);
      if (!tag) continue;
      if (tag.length > MAX_TAG_LEN) return { ok: false, error: 'tags' };
      const k = tag.toLowerCase();
      if (seen[k]) continue;
      seen[k] = true;
      out.push(tag);
      if (out.length > MAX_TAGS) return { ok: false, error: 'tags' };
    }
    return { ok: true, tags: out };
  }

  /** Терпимая чистка тегов из хранилища/импорта: лишнее отбрасывается молча. */
  function normalizeStoredTags(input) {
    let parts;
    if (typeof input === 'string') parts = input.split(',');
    else if (Array.isArray(input)) parts = input;
    else return [];
    const out = [];
    const seen = Object.create(null);
    for (let i = 0; i < parts.length && out.length < MAX_TAGS; i++) {
      const tag = cleanTagText(parts[i]).slice(0, MAX_TAG_LEN).trim();
      if (!tag) continue;
      const k = tag.toLowerCase();
      if (seen[k]) continue;
      seen[k] = true;
      out.push(tag);
    }
    return out;
  }

  // ---------- 0.7.2: split-операции (одна трата на несколько категорий) ----------

  /** Часть разделённой операции: { category, subcategory?, amount (копейки > 0) }. */
  function normalizeSplitPart(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const category = typeof raw.category === 'string' ? raw.category.trim() : '';
    if (!category || category.length > MAX_CATEGORY_LEN) return null;
    const subcategory = typeof raw.subcategory === 'string' ? raw.subcategory.trim().replace(/\s+/g, ' ') : '';
    if (subcategory.length > MAX_SUBCATEGORY_LEN) return null;
    let amount;
    if (raw.amountKopecks !== undefined) {
      if (!Number.isSafeInteger(raw.amountKopecks) || raw.amountKopecks <= 0 || raw.amountKopecks > MAX_AMOUNT_KOPECKS) return null;
      amount = raw.amountKopecks;
    } else {
      amount = parseAmountToKopecks(raw.amount);
      if (amount === null) return null;
    }
    const part = { category: category, amount: amount };
    if (subcategory) part.subcategory = subcategory;
    return part;
  }

  /** Строгий разбор частей разделения (buildTransaction/editTransaction): 2..MAX_SPLITS. */
  function parseSplitsInput(input) {
    if (!Array.isArray(input)) return { ok: false, error: 'splits' };
    if (input.length < 2 || input.length > MAX_SPLITS) return { ok: false, error: 'splits' };
    const out = [];
    let total = 0;
    for (let i = 0; i < input.length; i++) {
      const part = normalizeSplitPart(input[i]);
      if (!part) return { ok: false, error: 'splits' };
      total += part.amount;
      if (!Number.isSafeInteger(total) || total > MAX_AMOUNT_KOPECKS) return { ok: false, error: 'splitAmount' };
      out.push(part);
    }
    return { ok: true, splits: out, total: total };
  }

  /** Терпимый разбор сохранённых частей (amount уже в копейках, как в данных). */
  function parseStoredSplits(list) {
    if (!Array.isArray(list) || list.length < 2 || list.length > MAX_SPLITS) return null;
    const out = [];
    let total = 0;
    for (let i = 0; i < list.length; i++) {
      const raw = list[i];
      if (!raw || typeof raw !== 'object') return null;
      const category = typeof raw.category === 'string' ? raw.category.trim() : '';
      if (!category || category.length > MAX_CATEGORY_LEN) return null;
      const subcategory = typeof raw.subcategory === 'string' ? raw.subcategory.trim().replace(/\s+/g, ' ') : '';
      if (subcategory.length > MAX_SUBCATEGORY_LEN) return null;
      const amount = raw.amountKopecks !== undefined ? raw.amountKopecks : raw.amount;
      if (!Number.isSafeInteger(amount) || amount <= 0 || amount > MAX_AMOUNT_KOPECKS) return null;
      total += amount;
      if (!Number.isSafeInteger(total) || total > MAX_AMOUNT_KOPECKS) return null;
      const part = { category: category, amount: amount };
      if (subcategory) part.subcategory = subcategory;
      out.push(part);
    }
    return { splits: out, total: total };
  }

  /** Части из сохранённой операции → вход для buildTransaction (amountKopecks). */
  function storedSplitsToInput(list) {
    return list.map(function (p) {
      const o = { category: p.category, amountKopecks: p.amount };
      if (p.subcategory) o.subcategory = p.subcategory;
      return o;
    });
  }

  /** Части операции для разбивок по категориям: у split-операции — её части, иначе она сама. */
  function txCategoryParts(t) {
    if (t && Array.isArray(t.splits) && t.splits.length) return t.splits;
    return [t || { category: '', subcategory: '', amount: 0 }];
  }

  /**
   * Проверяет и собирает новую транзакцию.
   * input: { type ('income'|'expense'|'transfer'), amount (рубли строкой/числом) |
   *          amountKopecks, category (для дохода/расхода), date, comment?,
   *          accountId?, toAccountId? (для перевода) }
   * opts: { now, id, createdAt }
   * Возвращает { ok: true, tx } или { ok: false, error: 'type'|'amount'|'category'|'date'|'comment'|'account'|'toAccount' }.
   */
  function buildTransaction(input, opts) {
    opts = opts || {};
    if (!input || typeof input !== 'object') return { ok: false, error: 'type' };
    const type = input.type;
    if (type !== 'income' && type !== 'expense' && type !== 'transfer') return { ok: false, error: 'type' };

    // Валюта операции/списания перевода: '' — рубли (0.7.4: у перевода — валюта счёта-источника).
    let currency = '';
    let fxAmount = 0;
    let rate = 0;
    const cur = normalizeCurrencyCode(input.currency);
    if (cur === null) return { ok: false, error: 'currency' };
    currency = cur;

    // Split-операции (0.7.2): только расход в рублях; у перевода splits игнорируется.
    let splitsInput = null;
    if (type !== 'transfer') {
      const rawSplits = input.splits;
      const hasSplits = rawSplits !== undefined && rawSplits !== null && rawSplits !== '' &&
        !(Array.isArray(rawSplits) && rawSplits.length === 0);
      if (hasSplits) {
        if (type !== 'expense' || currency) return { ok: false, error: 'splits' };
        splitsInput = rawSplits;
      }
    }

    let amount;
    let splits = null;
    if (splitsInput !== null) {
      const ps = parseSplitsInput(splitsInput);
      if (!ps.ok) return { ok: false, error: ps.error };
      splits = ps.splits;
      const amountGiven = input.amountKopecks !== undefined ||
        (input.amount !== undefined && input.amount !== null && input.amount !== '');
      if (amountGiven) {
        let given;
        if (input.amountKopecks !== undefined) {
          if (!Number.isSafeInteger(input.amountKopecks) || input.amountKopecks <= 0 || input.amountKopecks > MAX_AMOUNT_KOPECKS) return { ok: false, error: 'amount' };
          given = input.amountKopecks;
        } else {
          given = parseAmountToKopecks(input.amount);
          if (given === null) return { ok: false, error: 'amount' };
        }
        if (given !== ps.total) return { ok: false, error: 'splitAmount' };
      }
      amount = ps.total;
    } else if (currency) {
      // Сумма в валюте (fxAmount) и курс к рублю; сумма в рублях считается из них.
      if (input.fxAmountKopecks !== undefined) {
        const k = input.fxAmountKopecks;
        if (!Number.isSafeInteger(k) || k <= 0 || k > MAX_AMOUNT_KOPECKS) return { ok: false, error: 'fxAmount' };
        fxAmount = k;
      } else {
        fxAmount = parseAmountToKopecks(input.fxAmount);
        if (fxAmount === null) return { ok: false, error: 'fxAmount' };
      }
      rate = input.rate;
      if (!Number.isSafeInteger(rate) || rate <= 0 || rate > MAX_RATE) return { ok: false, error: 'rate' };
      const conv = convertFx(fxAmount, rate);
      if (conv === null) return { ok: false, error: 'amount' };
      if (conv <= 0) return { ok: false, error: 'fxAmount' };
      amount = conv;
    } else if (input.amountKopecks !== undefined) {
      const k = input.amountKopecks;
      if (!Number.isSafeInteger(k) || k <= 0 || k > MAX_AMOUNT_KOPECKS) return { ok: false, error: 'amount' };
      amount = k;
    } else {
      amount = parseAmountToKopecks(input.amount);
      if (amount === null) return { ok: false, error: 'amount' };
    }

    const date = typeof input.date === 'string' ? input.date.trim() : '';
    if (!isValidDateStr(date)) return { ok: false, error: 'date' };

    let accountId = '';
    if (input.accountId !== undefined && input.accountId !== null) {
      const s = typeof input.accountId === 'string' ? input.accountId.trim() : '';
      if (s && !validAccountId(s)) return { ok: false, error: 'account' };
      if (s && s !== DEFAULT_ACCOUNT_ID) accountId = s;
    }

    const comment = typeof input.comment === 'string' ? input.comment.trim() : '';
    if (comment.length > MAX_COMMENT_LEN) return { ok: false, error: 'comment' };

    // У перевода теги не хранятся — невалидные теги у перевода просто игнорируются.
    let tags = [];
    if (type !== 'transfer') {
      const parsedTags = parseTagsInput(input.tags);
      if (!parsedTags.ok) return { ok: false, error: 'tags' };
      tags = parsedTags.tags;
    }

    const now = opts.now !== undefined ? opts.now : Date.now();
    const createdAt = opts.createdAt !== undefined ? opts.createdAt : now;
    const id = opts.id !== undefined && String(opts.id).trim() ? String(opts.id).trim() : generateId(now);

    if (type === 'transfer') {
      const to = typeof input.toAccountId === 'string' ? input.toAccountId.trim() : '';
      if (!validAccountId(to)) return { ok: false, error: 'toAccount' };
      const from = accountId || DEFAULT_ACCOUNT_ID;
      if (to === from) return { ok: false, error: 'toAccount' };

      // 0.7.4: зачисление на счёт получателя — своя валюта/сумма при кросс-валютном переводе.
      const toCur = normalizeCurrencyCode(input.toCurrency);
      if (toCur === null) return { ok: false, error: 'toCurrency' };
      let toAmount = 0;
      let hasToAmount = false;
      if (input.toAmountKopecks !== undefined) {
        const k = input.toAmountKopecks;
        if (!Number.isSafeInteger(k) || k <= 0 || k > MAX_AMOUNT_KOPECKS) return { ok: false, error: 'toAmount' };
        toAmount = k;
        hasToAmount = true;
      } else if (input.toAmount !== undefined && input.toAmount !== null && input.toAmount !== '') {
        const k = parseAmountToKopecks(input.toAmount);
        if (k === null) return { ok: false, error: 'toAmount' };
        toAmount = k;
        hasToAmount = true;
      }
      if (toCur && toCur !== currency && !hasToAmount) return { ok: false, error: 'toAmount' };

      const tx = { id, type: 'transfer', amount, category: '', date, comment, createdAt };
      if (accountId) tx.accountId = accountId;
      tx.toAccountId = to;
      if (currency) {
        tx.currency = currency;
        tx.fxAmount = fxAmount;
        tx.rate = rate;
      }
      if (toCur && toCur !== currency) {
        tx.toCurrency = toCur;
        tx.toAmount = toAmount;
      } else if (hasToAmount && currency && !toCur) {
        // Иностранный источник → рублёвый получатель (счёт получателя уточняет validateTxAccounts).
        tx.toAmount = toAmount;
      }
      return { ok: true, tx: tx };
    }

    let category;
    let subcategory;
    if (splits) {
      // У split-операции категория — первая часть, родительской подкатегории нет.
      category = splits[0].category;
      subcategory = '';
    } else {
      category = typeof input.category === 'string' ? input.category.trim() : '';
      if (!category || category.length > MAX_CATEGORY_LEN) return { ok: false, error: 'category' };
      subcategory = typeof input.subcategory === 'string' ? input.subcategory.trim().replace(/\s+/g, ' ') : '';
      if (subcategory.length > MAX_SUBCATEGORY_LEN) return { ok: false, error: 'subcategory' };
    }

    const tx = { id, type, amount, category, date, comment, createdAt };
    if (subcategory) tx.subcategory = subcategory;
    if (tags.length) tx.tags = tags;
    if (splits) tx.splits = splits;
    if (currency) {
      tx.currency = currency;
      tx.fxAmount = fxAmount;
      tx.rate = rate;
    }
    if (accountId) tx.accountId = accountId;
    return { ok: true, tx: tx };
  }

  /** Валидная валютная тройка из хранилища/импорта (не RUB); иначе null. */
  function parseStoredFx(raw) {
    if (!raw || typeof raw !== 'object') return null;
    if (raw.currency === undefined || raw.currency === null) return null;
    const c = normalizeCurrencyCode(raw.currency);
    if (!c) return null;
    const fx = raw.fxAmount;
    const rt = raw.rate;
    if (!Number.isSafeInteger(fx) || fx <= 0 || fx > MAX_AMOUNT_KOPECKS) return null;
    if (!Number.isSafeInteger(rt) || rt <= 0 || rt > MAX_RATE) return null;
    const conv = convertFx(fx, rt);
    if (conv === null || conv <= 0) return null;
    return { currency: c, fxAmount: fx, rate: rt, amount: conv };
  }

  function normalizeStoredTx(raw, legacy, idx, accounts) {
    if (!raw || typeof raw !== 'object') return null;
    const type = raw.type;
    if (type !== 'income' && type !== 'expense' && type !== 'transfer') return null;
    if (legacy && type === 'transfer') return null;

    let amount = 0;
    let amountValid = false;
    if (legacy) {
      const n = Number(raw.amount);
      if (!Number.isFinite(n)) return null;
      amount = Math.round(n * 100);
      if (!Number.isSafeInteger(amount) || amount <= 0 || amount > MAX_AMOUNT_KOPECKS) return null;
      amountValid = true;
    } else {
      amount = raw.amount;
      amountValid = Number.isSafeInteger(amount) && amount > 0 && amount <= MAX_AMOUNT_KOPECKS;
      // У расхода сумму можно восстановить из валидной валютной тройки или
      // валидных частей разделения (проверяются ниже); иначе — брак.
      if (!amountValid && type !== 'expense') return null;
    }

    let createdAt = Number.isFinite(raw.createdAt) ? raw.createdAt
      : (Number.isFinite(raw.ts) ? raw.ts : null);

    let date = typeof raw.date === 'string' ? raw.date.trim() : '';
    if (!isValidDateStr(date)) {
      // Дату из времени создания выводим только для старого формата (там был ts,
      // а поле date могло отсутствовать). В новом формате битая дата — брак.
      if (!legacy || createdAt === null) return null;
      const basis = new Date(createdAt);
      if (isNaN(basis.getTime())) return null;
      date = toDateStr(basis);
    }
    if (createdAt === null) createdAt = parseDateStr(date).getTime();

    let comment = typeof raw.comment === 'string' ? raw.comment.trim() : '';
    comment = comment.slice(0, MAX_COMMENT_LEN);

    let id = (typeof raw.id === 'string' || typeof raw.id === 'number') ? String(raw.id).trim() : '';
    if (!id) id = (legacy ? 'legacy-' : 'tx-') + idx;

    let accountId = (typeof raw.accountId === 'string') ? raw.accountId.trim() : '';
    if (accountId === DEFAULT_ACCOUNT_ID) accountId = '';
    if (accountId && (legacy || !accountExists(accounts, accountId))) accountId = '';

    if (type === 'transfer') {
      const to = (typeof raw.toAccountId === 'string') ? raw.toAccountId.trim() : '';
      if (!to || !accountExists(accounts, to)) return null;
      const from = accountId || DEFAULT_ACCOUNT_ID;
      if (to === from) return null;
      const fromCur = accountCurrencyFromList(accounts, from);
      const toCur = accountCurrencyFromList(accounts, to);
      // 0.7.4: валюта списания — валюта счёта-источника (у рублёвого тройка не хранится).
      let fx = null;
      if (fromCur !== BASE_CURRENCY) {
        fx = parseStoredFx(raw);
        if (!fx || fx.currency !== fromCur) return null;
      }
      const txAmount = fx ? fx.amount : raw.amount;
      let toAmount = 0;
      let toCurrency = '';
      if (fromCur !== toCur) {
        if (toCur === BASE_CURRENCY) {
          // Иностранный источник → рубли: зачисление в рублях (если не задано — равно рублёвому эквиваленту).
          const ta = raw.toAmount;
          toAmount = (Number.isSafeInteger(ta) && ta > 0 && ta <= MAX_AMOUNT_KOPECKS) ? ta : txAmount;
        } else {
          const tc = normalizeCurrencyCode(raw.toCurrency);
          const ta = raw.toAmount;
          if (tc !== toCur) return null;
          if (!Number.isSafeInteger(ta) || ta <= 0 || ta > MAX_AMOUNT_KOPECKS) return null;
          toCurrency = toCur;
          toAmount = ta;
        }
      }
      const tx = { id, type: 'transfer', amount: txAmount, category: '', date, comment, createdAt };
      if (accountId) tx.accountId = accountId;
      tx.toAccountId = to;
      if (fx) {
        tx.currency = fx.currency;
        tx.fxAmount = fx.fxAmount;
        tx.rate = fx.rate;
      }
      if (toAmount) {
        if (toCurrency) tx.toCurrency = toCurrency;
        tx.toAmount = toAmount;
      }
      return tx;
    }

    let category = typeof raw.category === 'string' ? raw.category.trim() : '';
    if (!category) category = 'Другое';
    category = category.slice(0, MAX_CATEGORY_LEN);

    let subcategory = typeof raw.subcategory === 'string' ? raw.subcategory.trim().replace(/\s+/g, ' ') : '';
    subcategory = subcategory.slice(0, MAX_SUBCATEGORY_LEN).trim();
    const tags = normalizeStoredTags(raw.tags);

    // Валюта операции: принимаем только полную валидную тройку currency/fxAmount/rate,
    // сумму в рублях пересчитываем из неё; битое молча отбрасываем (amount остаётся).
    let currency = '';
    let fxAmount = 0;
    let rate = 0;
    if (!legacy && raw.currency !== undefined && raw.currency !== null) {
      const c = normalizeCurrencyCode(raw.currency);
      const fx = raw.fxAmount;
      const rt = raw.rate;
      if (c && Number.isSafeInteger(fx) && fx > 0 && fx <= MAX_AMOUNT_KOPECKS &&
          Number.isSafeInteger(rt) && rt > 0 && rt <= MAX_RATE) {
        const conv = convertFx(fx, rt);
        if (conv !== null && conv > 0) {
          currency = c;
          fxAmount = fx;
          rate = rt;
          amount = conv;
          amountValid = true;
        }
      }
    }

    // 0.7.4: операция на валютном счёте должна быть в валюте этого счёта.
    const storedAccCur = accountCurrencyFromList(accounts, accountId || DEFAULT_ACCOUNT_ID);
    if (storedAccCur !== BASE_CURRENCY && (!currency || currency !== storedAccCur)) return null;

    // Split-операции (0.7.2): валидные части только у расхода в рублях;
    // сумма операции = сумма частей, категория — первая часть. Битое отбрасываем.
    let splits = null;
    if (!legacy && !currency && type === 'expense' && Array.isArray(raw.splits) && raw.splits.length) {
      const ps = parseStoredSplits(raw.splits);
      if (ps) {
        splits = ps.splits;
        amount = ps.total;
        amountValid = true;
        category = splits[0].category;
        subcategory = '';
      }
    }
    // Валидной валютной тройки или частей не нашлось — сумма из файла обязательна.
    if (!amountValid) return null;

    const tx = { id, type, amount, category, date, comment, createdAt };
    if (subcategory) tx.subcategory = subcategory;
    if (tags.length) tx.tags = tags;
    if (splits) tx.splits = splits;
    if (currency) {
      tx.currency = currency;
      tx.fxAmount = fxAmount;
      tx.rate = rate;
    }
    if (accountId) tx.accountId = accountId;
    return tx;
  }

  function normalizeList(list, legacy, accounts) {
    const out = [];
    const seen = Object.create(null);
    let skipped = 0;
    for (let i = 0; i < list.length; i++) {
      const tx = normalizeStoredTx(list[i], legacy, i, accounts);
      if (!tx || seen[tx.id]) {
        skipped += 1;
        continue;
      }
      seen[tx.id] = true;
      out.push(tx);
    }
    return { transactions: out, skipped };
  }

  // ============================ Регулярные платежи (шаблоны) ============================

  /** Булево «включён» из разных представлений (true/false, 1/0, "true"/"false"). */
  function toActive(v) {
    return !(v === false || v === 0 || v === '0' || v === 'false');
  }

  /**
   * Нормализует один шаблон регулярного платежа.
   * Шаблон: { id, type, amount (копейки), category, comment, day (1–31),
   *           active, startDate ('YYYY-MM-DD'), nextDate ('YYYY-MM-DD'), createdAt }.
   * nextDate — дата следующего срабатывания: сдвигается при создании операций,
   * поэтому удалённая пользователем операция не создаётся заново.
   */
  function normalizeRecurring(raw, idx, accounts) {
    if (!raw || typeof raw !== 'object') return null;
    const type = raw.type;
    if (type !== 'income' && type !== 'expense' && type !== 'transfer') return null;
    // 0.7.34: у валютного перевода/платежа сумма в рублях может считаться из тройки.
    const hasStoredAmount = Number.isSafeInteger(raw.amount) && raw.amount > 0 && raw.amount <= MAX_AMOUNT_KOPECKS;
    if (!hasStoredAmount && !(type !== 'transfer' || (raw.currency !== undefined && raw.currency !== null))) return null;
    const day = Number(raw.day);
    if (!Number.isInteger(day) || day < 1 || day > 31) return null;
    const comment = typeof raw.comment === 'string' ? raw.comment.trim().slice(0, MAX_COMMENT_LEN) : '';
    const active = toActive(raw.active);
    const createdAt = Number.isFinite(raw.createdAt) ? raw.createdAt : 0;
    let startDate = typeof raw.startDate === 'string' && isValidDateStr(raw.startDate) ? raw.startDate : '';
    if (!startDate) startDate = firstRecurringDate(day, todayStr());
    let nextDate = typeof raw.nextDate === 'string' && isValidDateStr(raw.nextDate) ? raw.nextDate : startDate;
    if (nextDate < startDate) nextDate = startDate;
    let id = (typeof raw.id === 'string' || typeof raw.id === 'number') ? String(raw.id).trim() : '';
    if (!id) id = 'rec-' + idx;
    const acc = (typeof raw.accountId === 'string') ? raw.accountId.trim() : '';
    const accId = (acc && acc !== DEFAULT_ACCOUNT_ID && accountExists(accounts, acc)) ? acc : '';
    // 0.7.12: явно указанный, но несуществующий счёт-источник — битый шаблон:
    // не подменяем его молча на «Основной» (для перевода это увело бы деньги с другого счёта).
    if (acc && acc !== DEFAULT_ACCOUNT_ID && !accId) return null;
    if (type === 'transfer') {
      // 0.7.11: регулярный перевод — нужен существующий счёт-получатель, отличный от источника.
      const to = (typeof raw.toAccountId === 'string') ? raw.toAccountId.trim() : '';
      if (!to || !accountExists(accounts, to)) return null;
      const from = accId || DEFAULT_ACCOUNT_ID;
      if (to === from) return null;
      if (to !== DEFAULT_ACCOUNT_ID && !validAccountId(to)) return null;
      // 0.7.34: валютный перевод — как у операции (0.7.15): валюта списания — валюта
      // счёта-источника (тройка currency/fxAmount/rate, если она не рублёвая);
      // при разных валютах — сумма зачисления toAmount (и toCurrency для валютного получателя).
      const fromCur = accountCurrencyFromList(accounts, from);
      const toCur = accountCurrencyFromList(accounts, to);
      let fx = null;
      if (fromCur !== BASE_CURRENCY) {
        fx = parseStoredFx(raw);
        if (!fx || fx.currency !== fromCur) return null;
      }
      const txAmount = fx ? fx.amount : raw.amount;
      if (!Number.isSafeInteger(txAmount) || txAmount <= 0 || txAmount > MAX_AMOUNT_KOPECKS) return null;
      let toAmount = 0;
      let toCurrency = '';
      if (fromCur !== toCur) {
        if (toCur === BASE_CURRENCY) {
          // Иностранный источник → рубли: зачисление в рублях (по умолчанию равно рублёвому эквиваленту).
          const ta = raw.toAmount;
          toAmount = (Number.isSafeInteger(ta) && ta > 0 && ta <= MAX_AMOUNT_KOPECKS) ? ta : txAmount;
        } else {
          const tc = normalizeCurrencyCode(raw.toCurrency);
          const ta = raw.toAmount;
          if (tc !== toCur) return null;
          if (!Number.isSafeInteger(ta) || ta <= 0 || ta > MAX_AMOUNT_KOPECKS) return null;
          toCurrency = toCur;
          toAmount = ta;
        }
      }
      const out = { id, type, amount: txAmount, comment, day, active, startDate, nextDate, createdAt };
      if (accId) out.accountId = accId;
      out.toAccountId = to;
      if (fx) {
        out.currency = fx.currency;
        out.fxAmount = fx.fxAmount;
        out.rate = fx.rate;
      }
      if (toAmount) {
        if (toCurrency) out.toCurrency = toCurrency;
        out.toAmount = toAmount;
      }
      return out;
    }
    let category = typeof raw.category === 'string' ? raw.category.trim() : '';
    if (!category) category = 'Другое';
    category = category.slice(0, MAX_CATEGORY_LEN);
    // 0.7.32: доход/расход на валютном счёте — в валюте счёта (как у операции):
    // нужна валидная тройка currency/fxAmount/rate, сумма в рублях — из неё.
    const accCur = accountCurrencyFromList(accounts, accId || DEFAULT_ACCOUNT_ID);
    let amount = raw.amount;
    let fx = null;
    if (accCur !== BASE_CURRENCY) {
      fx = parseStoredFx(raw);
      if (!fx || fx.currency !== accCur) return null;
      amount = fx.amount;
    } else if (!hasStoredAmount) {
      return null;
    }
    const out = { id, type, amount, category, comment, day, active, startDate, nextDate, createdAt };
    if (accId) out.accountId = accId;
    if (fx) {
      out.currency = fx.currency;
      out.fxAmount = fx.fxAmount;
      out.rate = fx.rate;
    }
    const tags = normalizeStoredTags(raw.tags);
    if (tags.length) out.tags = tags;
    return out;
  }

  function normalizeRecurringList(list, accounts) {
    const out = [];
    const seen = Object.create(null);
    if (!Array.isArray(list)) return out;
    for (let i = 0; i < list.length; i++) {
      const r = normalizeRecurring(list[i], i, accounts);
      if (!r || seen[r.id]) continue;
      seen[r.id] = true;
      out.push(r);
    }
    return out;
  }

  // ============================ Бюджеты и цели (0.3.0) ============================

  /**
   * Нормализует бюджет: { id, category, limit (копейки, > 0), createdAt }.
   * Бюджет — месячный лимит расходов по категории.
   */
  function normalizeBudget(raw, idx) {
    if (!raw || typeof raw !== 'object') return null;
    if (!Number.isSafeInteger(raw.limit) || raw.limit <= 0 || raw.limit > MAX_AMOUNT_KOPECKS) return null;
    let category = typeof raw.category === 'string' ? raw.category.trim() : '';
    if (!category) return null;
    category = category.slice(0, MAX_CATEGORY_LEN);
    const createdAt = Number.isFinite(raw.createdAt) ? raw.createdAt : 0;
    let id = (typeof raw.id === 'string' || typeof raw.id === 'number') ? String(raw.id).trim() : '';
    if (!id) id = 'budget-' + idx;
    return { id, category, limit: raw.limit, createdAt };
  }

  function normalizeBudgetList(list) {
    const out = [];
    const seenId = Object.create(null);
    const seenCat = Object.create(null);
    if (!Array.isArray(list)) return out;
    for (let i = 0; i < list.length; i++) {
      const b = normalizeBudget(list[i], i);
      if (!b) continue;
      const ck = b.category.toLowerCase();
      if (seenId[b.id] || seenCat[ck]) continue;
      seenId[b.id] = true;
      seenCat[ck] = true;
      out.push(b);
    }
    return out;
  }

  /** Нормализует цель накопления: { id, title, target, saved, deadline, createdAt }. */
  function normalizeGoal(raw, idx) {
    if (!raw || typeof raw !== 'object') return null;
    let title = typeof raw.title === 'string' ? raw.title.trim() : '';
    if (!title) return null;
    title = title.slice(0, MAX_GOAL_TITLE_LEN);
    if (!Number.isSafeInteger(raw.target) || raw.target <= 0 || raw.target > MAX_AMOUNT_KOPECKS) return null;
    const saved = (raw.saved === undefined || raw.saved === null) ? 0 : raw.saved;
    if (!Number.isSafeInteger(saved) || saved < 0 || saved > MAX_AMOUNT_KOPECKS) return null;
    let deadline = typeof raw.deadline === 'string' ? raw.deadline.trim() : '';
    if (deadline && !isValidDateStr(deadline)) return null;
    const createdAt = Number.isFinite(raw.createdAt) ? raw.createdAt : 0;
    let id = (typeof raw.id === 'string' || typeof raw.id === 'number') ? String(raw.id).trim() : '';
    if (!id) id = 'goal-' + idx;
    return { id, title, target: raw.target, saved, deadline, createdAt };
  }

  function normalizeGoalList(list) {
    const out = [];
    const seen = Object.create(null);
    if (!Array.isArray(list)) return out;
    for (let i = 0; i < list.length; i++) {
      const g = normalizeGoal(list[i], i);
      if (!g || seen[g.id]) continue;
      seen[g.id] = true;
      out.push(g);
    }
    return out;
  }

  /**
   * Нормализует долг (0.7.12): { id, title, direction, principal, paid, date,
   * dueDate?, rateBp?, monthlyPayment?, paymentDay?, note?, createdAt }.
   * Битые записи отбрасываются (в т.ч. если выплачено больше суммы долга).
   */
  function normalizeDebt(raw, idx) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    let title = typeof raw.title === 'string' ? raw.title.trim().replace(/\s+/g, ' ') : '';
    if (!title) return null;
    title = title.slice(0, MAX_DEBT_TITLE_LEN);
    const direction = raw.direction === 'owe' || raw.direction === 'lend' ? raw.direction : '';
    if (!direction) return null;
    if (!Number.isSafeInteger(raw.principal) || raw.principal <= 0 || raw.principal > MAX_AMOUNT_KOPECKS) return null;
    const paid = (raw.paid === undefined || raw.paid === null) ? 0 : raw.paid;
    if (!Number.isSafeInteger(paid) || paid < 0 || paid > raw.principal) return null;
    // 0.7.17: прощённая часть долга (списан остаток без платежа).
    const forgiven = (raw.forgiven === undefined || raw.forgiven === null) ? 0 : raw.forgiven;
    if (!Number.isSafeInteger(forgiven) || forgiven < 0 || paid + forgiven > raw.principal) return null;
    if (typeof raw.date !== 'string' || !isValidDateStr(raw.date)) return null;
    const date = raw.date;
    let dueDate = typeof raw.dueDate === 'string' ? raw.dueDate.trim() : '';
    if (dueDate && (!isValidDateStr(dueDate) || dueDate < date)) return null;
    let rateBp = 0;
    if (raw.rateBp !== undefined && raw.rateBp !== null) {
      if (!Number.isSafeInteger(raw.rateBp) || raw.rateBp < 0 || raw.rateBp > MAX_RATE_BP) return null;
      rateBp = raw.rateBp;
    }
    let monthlyPayment = 0;
    if (raw.monthlyPayment !== undefined && raw.monthlyPayment !== null) {
      if (!Number.isSafeInteger(raw.monthlyPayment) || raw.monthlyPayment < 0 || raw.monthlyPayment > MAX_AMOUNT_KOPECKS) return null;
      monthlyPayment = raw.monthlyPayment;
    }
    let paymentDay = 0;
    if (raw.paymentDay !== undefined && raw.paymentDay !== null) {
      const pd = Number(raw.paymentDay);
      if (!Number.isInteger(pd) || pd < 0 || pd > 31) return null;
      paymentDay = pd;
    }
    // Ежемесячный платёж и день платежа задаются только вместе.
    if ((monthlyPayment > 0) !== (paymentDay > 0)) return null;
    // 0.7.56: валютная тройка (currency/fxAmount/rate) — только целиком валидная, иначе опускается.
    let currency = '';
    let fxAmount = 0;
    let fxRate = 0;
    if (typeof raw.currency === 'string' && raw.currency.trim()) {
      const c = raw.currency.trim().toUpperCase();
      const fa = raw.fxAmount;
      const fr = raw.rate;
      if (c !== BASE_CURRENCY && isKnownCurrency(c) && Number.isSafeInteger(fa) && fa > 0 && fa <= MAX_AMOUNT_KOPECKS &&
        Number.isSafeInteger(fr) && fr > 0 && fr <= MAX_RATE) {
        currency = c;
        fxAmount = fa;
        fxRate = fr;
      }
    }
    // 0.7.58: своё расписание платежей — только валидные строки, не вместе с ежемесячным платежом.
    let schedule = [];
    if (Array.isArray(raw.schedule) && monthlyPayment === 0) {
      for (let i = 0; i < raw.schedule.length && schedule.length < MAX_DEBT_SCHEDULE_ENTRIES; i++) {
        const e = raw.schedule[i];
        if (!e || typeof e !== 'object' || !isValidDateStr(e.date)) continue;
        if (!Number.isSafeInteger(e.amount) || e.amount <= 0 || e.amount > MAX_AMOUNT_KOPECKS) continue;
        schedule.push({ date: e.date, amount: e.amount });
      }
      schedule.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
    }
    // 0.7.59: аннуитет (проценты на остаток) — только целиком валидный: нужны ставка, платёж и день.
    let annuity = raw.annuity === true;
    let interestPaid = 0;
    let paymentsMade = 0;
    if (annuity) {
      if (!(rateBp > 0 && monthlyPayment > 0 && paymentDay > 0)) {
        annuity = false;
      } else {
        if (Number.isSafeInteger(raw.interestPaid) && raw.interestPaid >= 0 && raw.interestPaid <= MAX_AMOUNT_KOPECKS) interestPaid = raw.interestPaid;
        if (Number.isInteger(raw.paymentsMade) && raw.paymentsMade >= 0 && raw.paymentsMade <= 100000) paymentsMade = raw.paymentsMade;
      }
    }
    const note = typeof raw.note === 'string' ? raw.note.trim().slice(0, MAX_COMMENT_LEN) : '';
    const createdAt = Number.isFinite(raw.createdAt) ? raw.createdAt : 0;
    let id = (typeof raw.id === 'string' || typeof raw.id === 'number') ? String(raw.id).trim() : '';
    if (!id) id = 'debt-' + idx;
    const out = { id, title, direction, principal: raw.principal, paid, date, createdAt };
    if (forgiven) out.forgiven = forgiven;
    if (dueDate) out.dueDate = dueDate;
    if (rateBp) out.rateBp = rateBp;
    if (monthlyPayment) { out.monthlyPayment = monthlyPayment; out.paymentDay = paymentDay; }
    if (schedule.length) out.schedule = schedule;
    if (annuity) {
      out.annuity = true;
      if (interestPaid) out.interestPaid = interestPaid;
      if (paymentsMade) out.paymentsMade = paymentsMade;
    }
    if (currency) { out.currency = currency; out.fxAmount = fxAmount; out.rate = fxRate; }
    if (note) out.note = note;
    return out;
  }

  function normalizeDebtList(list) {
    const out = [];
    const seen = Object.create(null);
    if (!Array.isArray(list)) return out;
    for (let i = 0; i < list.length && out.length < MAX_DEBTS; i++) {
      const d = normalizeDebt(list[i], i);
      if (!d || seen[d.id]) continue;
      seen[d.id] = true;
      out.push(d);
    }
    return out;
  }

  // ============================ Свои категории (0.3.0) ============================

  function defaultCategoryNames(type) {
    return (CATEGORY_SETS[type] || []).map(function (c) { return c.key; });
  }

  function sameStringList(a, b) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
  }

  /** Чистит список названий категорий одного типа: строки, trim, без дублей, ≤ MAX_CATEGORY_LEN. */
  function normalizeCategoryList(list) {
    if (!Array.isArray(list)) return null;
    const out = [];
    const seen = Object.create(null);
    for (let i = 0; i < list.length; i++) {
      const raw = list[i];
      if (typeof raw !== 'string') continue;
      const name = raw.trim();
      if (!name || name.length > MAX_CATEGORY_LEN) continue;
      const k = name.toLowerCase();
      if (seen[k]) continue;
      seen[k] = true;
      out.push(name);
    }
    return out;
  }

  /**
   * Нормализует необязательный раздел categories: { expense: [...], income: [...] }.
   * Пустой/битый список типа заменяется стандартным набором. Если оба набора
   * совпадают со стандартными — возвращает null (ключ в данных не хранится).
   */
  function normalizeCategories(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const defExpense = defaultCategoryNames('expense');
    const defIncome = defaultCategoryNames('income');
    const rawExpense = normalizeCategoryList(raw.expense);
    const rawIncome = normalizeCategoryList(raw.income);
    const expense = (rawExpense && rawExpense.length) ? rawExpense : defExpense.slice();
    const income = (rawIncome && rawIncome.length) ? rawIncome : defIncome.slice();
    if (sameStringList(expense, defExpense) && sameStringList(income, defIncome)) return null;
    return { expense, income };
  }

  function categoryIcon(type, key) {
    const set = CATEGORY_SETS[type] || [];
    const low = typeof key === 'string' ? key.toLowerCase() : '';
    const found = set.find(function (c) { return c.key.toLowerCase() === low; });
    return found ? found.icon : 'tag';
  }

  function isValidHexColor(c) {
    return typeof c === 'string' && /^#[0-9a-fA-F]{6}$/.test(c);
  }

  /** Стиль категории по нормализованным данным: { icon, color|null } (null — авто-цвет). */
  function styleOfBase(base, type, category) {
    const map = (base && base.categoryStyles && base.categoryStyles[type]) || null;
    let st = map && typeof map === 'object' && hasOwnProp(map, category) ? map[category] : null;
    if (!st && map && typeof map === 'object' && category) {
      const low = category.toLowerCase();
      const k = Object.keys(map).find(function (key) { return key.toLowerCase() === low; });
      if (k) st = map[k];
    }
    return {
      icon: (st && st.icon) ? st.icon : categoryIcon(type, category),
      color: (st && st.color) ? st.color : null
    };
  }

  /** Стиль категории: { icon, color } (color=null — цвет по умолчанию). */
  function categoryStyle(data, type, category) {
    if (type !== 'income' && type !== 'expense') return { icon: 'tag', color: null };
    const base = normalizeData(data);
    return styleOfBase(base, type, typeof category === 'string' ? category.trim() : '');
  }

  /** Нормализует необязательный раздел categoryStyles (пустой → null). */
  function normalizeCategoryStyles(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const out = {};
    for (const type of ['expense', 'income']) {
      const src = raw[type];
      if (!src || typeof src !== 'object' || Array.isArray(src)) continue;
      const dst = {};
      const canon = Object.create(null);
      let count = 0;
      const keys = Object.keys(src);
      for (let i = 0; i < keys.length; i++) {
        const key = keys[i].trim();
        if (!key || key.length > MAX_CATEGORY_LEN) continue;
        const v = src[keys[i]];
        if (!v || typeof v !== 'object' || Array.isArray(v)) continue;
        // Ключи категорий, отличающиеся только регистром, сводим к одному (первому) написанию.
        const low = key.toLowerCase();
        const name = hasOwnProp(canon, low) ? canon[low] : key;
        const prev = hasOwnProp(dst, name) ? dst[name] : {};
        const entry = {};
        if (prev.icon) entry.icon = prev.icon;
        if (prev.color) entry.color = prev.color;
        if (typeof v.icon === 'string' && CATEGORY_ICONS.indexOf(v.icon) !== -1) entry.icon = v.icon;
        if (isValidHexColor(v.color)) entry.color = v.color.toLowerCase();
        if (!entry.icon && !entry.color) continue;
        if (!hasOwnProp(dst, name)) {
          if (count >= MAX_CATEGORY_STYLES) continue;
          count += 1;
          canon[low] = name;
        }
        setOwnProp(dst, name, entry);
      }
      if (count) out[type] = dst;
    }
    return (out.expense || out.income) ? out : null;
  }

  function cloneCategoryStyles(raw) {
    const out = {};
    if (!raw || typeof raw !== 'object') return out;
    for (const type of ['expense', 'income']) {
      const map = raw[type];
      if (!map || typeof map !== 'object' || Array.isArray(map)) continue;
      const dst = {};
      Object.keys(map).forEach(function (key) {
        const v = map[key];
        if (!v || typeof v !== 'object') return;
        const entry = {};
        if (v.icon) entry.icon = v.icon;
        if (v.color) entry.color = v.color;
        if (entry.icon || entry.color) setOwnProp(dst, key, entry);
      });
      if (Object.keys(dst).length) out[type] = dst;
    }
    return out;
  }

  /**
   * Меняет иконку/цвет категории. patch: { icon?: string|null, color?: '#rrggbb'|null };
   * null/'' сбрасывает поле; когда оба пусты — запись стиля удаляется.
   */
  function setCategoryStyle(data, type, category, patch) {
    if (type !== 'income' && type !== 'expense') return { ok: false, error: 'type' };
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return { ok: false, error: 'icon' };
    const base = normalizeData(data);
    const cat = typeof category === 'string' ? category.trim() : '';
    const list = (base.categories && Array.isArray(base.categories[type]))
      ? base.categories[type]
      : defaultCategoryNames(type);
    const canon = cat ? list.find(function (k) { return k.toLowerCase() === cat.toLowerCase(); }) : '';
    if (!canon) return { ok: false, error: 'category' };
    const rawMap = (base.categoryStyles && base.categoryStyles[type]) || {};
    // Существующий стиль категории ищем без учёта регистра ключа (после импорта
    // ключ может быть записан иначе): иначе частичный патч терял бы второе поле.
    const rawKey = Object.keys(rawMap).find(function (k) { return k.toLowerCase() === canon.toLowerCase(); });
    const rawEntry = rawKey ? rawMap[rawKey] : {};
    const next = { icon: rawEntry.icon || undefined, color: rawEntry.color || undefined };
    if (patch.icon !== undefined) {
      if (patch.icon === null || patch.icon === '') next.icon = undefined;
      else if (typeof patch.icon !== 'string' || CATEGORY_ICONS.indexOf(patch.icon) === -1) return { ok: false, error: 'icon' };
      else next.icon = patch.icon;
    }
    if (patch.color !== undefined) {
      if (patch.color === null || patch.color === '') next.color = undefined;
      else if (!isValidHexColor(patch.color)) return { ok: false, error: 'color' };
      else next.color = patch.color.toLowerCase();
    }
    const styles = cloneCategoryStyles(base.categoryStyles);
    const lower = canon.toLowerCase();
    const sameKey = function (k) { return k.toLowerCase() === lower; };
    if (next.icon || next.color) {
      if (!styles[type]) styles[type] = {};
      Object.keys(styles[type]).forEach(function (k) { if (sameKey(k)) delete styles[type][k]; });
      const entry = {};
      if (next.icon) entry.icon = next.icon;
      if (next.color) entry.color = next.color;
      setOwnProp(styles[type], canon, entry);
    } else if (styles[type]) {
      Object.keys(styles[type]).forEach(function (k) { if (sameKey(k)) delete styles[type][k]; });
      if (!Object.keys(styles[type]).length) delete styles[type];
    }
    const dataNext = withExtras(base, { categoryStyles: styles });
    return { ok: true, data: dataNext, style: styleOfBase(dataNext, type, canon) };
  }

  /** Действующий список категорий типа: [{ key, icon, color }] (с учётом своих стилей). */
  function listCategories(data, type) {
    if (type !== 'income' && type !== 'expense') return [];
    const base = normalizeData(data);
    const names = (base.categories && Array.isArray(base.categories[type]))
      ? base.categories[type]
      : defaultCategoryNames(type);
    return names.map(function (key) {
      const st = styleOfBase(base, type, key);
      return { key: key, icon: st.icon, color: st.color };
    });
  }

  /** Пересобирает данные с новыми списками категорий (если вернулись к стандартным — без ключа). */
  function withCategories(base, expense, income, more) {
    const cats = normalizeCategories({ expense: expense, income: income });
    return composeData(base.transactions, base.recurring, base.budgets, base.goals, cats,
      base.accounts, base.plans, base.settings, more !== undefined ? more : extrasOf(base));
  }

  /** Добавляет свою категорию в список типа. */
  function addCategory(data, type, name) {
    if (type !== 'income' && type !== 'expense') return { ok: false, error: 'type' };
    const nm = typeof name === 'string' ? name.trim() : '';
    if (!nm || nm.length > MAX_CATEGORY_LEN) return { ok: false, error: 'name' };
    const base = normalizeData(data);
    const cur = listCategories(base, type).map(function (c) { return c.key; });
    const key = nm.toLowerCase();
    if (cur.some(function (k) { return k.toLowerCase() === key; })) return { ok: false, error: 'duplicate' };
    if (cur.length >= MAX_CATEGORIES) return { ok: false, error: 'limit' };
    const next = cur.concat([nm]);
    const dataNext = type === 'expense'
      ? withCategories(base, next, listCategories(base, 'income').map(function (c) { return c.key; }))
      : withCategories(base, listCategories(base, 'expense').map(function (c) { return c.key; }), next);
    const st = styleOfBase(dataNext, type, nm);
    return { ok: true, data: dataNext, category: { key: nm, icon: st.icon, color: st.color } };
  }

  /** Удаляет категорию из списка типа (транзакции/бюджеты с ней не меняются; стиль сохраняется). */
  function removeCategory(data, type, name) {
    if (type !== 'income' && type !== 'expense') return { ok: false, error: 'type' };
    const nm = typeof name === 'string' ? name.trim().toLowerCase() : '';
    const base = normalizeData(data);
    const cur = listCategories(base, type).map(function (c) { return c.key; });
    const idx = cur.findIndex(function (k) { return k.toLowerCase() === nm; });
    if (idx === -1) return { ok: false, error: 'not_found' };
    if (cur.length <= 1) return { ok: false, error: 'last' };
    const next = cur.filter(function (_, i) { return i !== idx; });
    const removed = cur[idx];
    // Подкатегории удалённой категории больше не нужны; стиль оставляем (старые операции).
    const subs = cloneSubcategories(base.subcategories);
    if (subs[type]) {
      Object.keys(subs[type]).forEach(function (key) {
        if (key.toLowerCase() === removed.toLowerCase()) delete subs[type][key];
      });
      if (!Object.keys(subs[type]).length) delete subs[type];
    }
    const more = { subcategories: subs, categoryStyles: base.categoryStyles, templates: base.templates, debts: base.debts };
    const dataNext = type === 'expense'
      ? withCategories(base, next, listCategories(base, 'income').map(function (c) { return c.key; }), more)
      : withCategories(base, listCategories(base, 'expense').map(function (c) { return c.key; }), next, more);
    return { ok: true, data: dataNext, removed: removed };
  }

  /** Возвращает стандартные категории (удаляет свои, подкатегории; стили категорий сохраняются). */
  function resetCategories(data) {
    const base = normalizeData(data);
    return {
      ok: true,
      data: composeData(base.transactions, base.recurring, base.budgets, base.goals, null,
        base.accounts, base.plans, base.settings, { subcategories: null, categoryStyles: base.categoryStyles, templates: base.templates, debts: base.debts })
    };
  }

  // ============================ Подкатегории (0.7.0) ============================

  function normalizeSubcategoryName(raw) {
    if (typeof raw !== 'string') return '';
    return raw.trim().replace(/\s+/g, ' ');
  }

  function findCanonicalCategory(base, type, category) {
    const cat = typeof category === 'string' ? category.trim() : '';
    if (!cat) return '';
    const list = (base.categories && Array.isArray(base.categories[type]))
      ? base.categories[type]
      : defaultCategoryNames(type);
    return list.find(function (k) { return k.toLowerCase() === cat.toLowerCase(); }) || '';
  }

  /** Нормализует необязательный раздел subcategories (пустой → null). */
  function normalizeSubcategories(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const out = {};
    for (const type of ['expense', 'income']) {
      const src = raw[type];
      if (!src || typeof src !== 'object' || Array.isArray(src)) continue;
      const dst = {};
      const canon = Object.create(null);
      const keys = Object.keys(src);
      for (let i = 0; i < keys.length; i++) {
        const cat = typeof keys[i] === 'string' ? keys[i].trim() : '';
        if (!cat || cat.length > MAX_CATEGORY_LEN) continue;
        // Ключи категорий, отличающиеся только регистром, сводим к одному (первому) написанию.
        const low = cat.toLowerCase();
        const name = hasOwnProp(canon, low) ? canon[low] : cat;
        canon[low] = name;
        if (!hasOwnProp(dst, name)) setOwnProp(dst, name, []);
        const clean = dst[name];
        const list = Array.isArray(src[keys[i]]) ? src[keys[i]] : [];
        const seen = Object.create(null);
        for (let j = 0; j < clean.length; j++) seen[clean[j].toLowerCase()] = true;
        for (let j = 0; j < list.length && clean.length < MAX_SUBCATEGORIES_PER_CAT; j++) {
          let nm = normalizeSubcategoryName(list[j]);
          if (nm.length > MAX_SUBCATEGORY_LEN) nm = nm.slice(0, MAX_SUBCATEGORY_LEN).trim();
          if (!nm) continue;
          const k = nm.toLowerCase();
          if (seen[k]) continue;
          seen[k] = true;
          clean.push(nm);
        }
      }
      Object.keys(dst).forEach(function (k) { if (!dst[k].length) delete dst[k]; });
      if (Object.keys(dst).length) out[type] = dst;
    }
    return (out.expense || out.income) ? out : null;
  }

  function cloneSubcategories(raw) {
    const out = {};
    if (!raw || typeof raw !== 'object') return out;
    for (const type of ['expense', 'income']) {
      const map = raw[type];
      if (!map || typeof map !== 'object' || Array.isArray(map)) continue;
      const dst = {};
      Object.keys(map).forEach(function (k) {
        if (Array.isArray(map[k]) && map[k].length) setOwnProp(dst, k, map[k].slice());
      });
      if (Object.keys(dst).length) out[type] = dst;
    }
    return out;
  }

  /** Подкатегории категории (доход/расход), в порядке добавления. */
  function listSubcategories(data, type, category) {
    if (type !== 'income' && type !== 'expense') return [];
    const base = normalizeData(data);
    const map = base.subcategories && base.subcategories[type];
    if (!map) return [];
    const cat = typeof category === 'string' ? category.trim().toLowerCase() : '';
    if (!cat) return [];
    const key = Object.keys(map).find(function (k) { return k.toLowerCase() === cat; });
    return key ? map[key].slice() : [];
  }

  /** Добавляет подкатегорию к существующей категории типа. */
  function addSubcategory(data, type, category, name) {
    if (type !== 'income' && type !== 'expense') return { ok: false, error: 'type' };
    const base = normalizeData(data);
    const canon = findCanonicalCategory(base, type, category);
    if (!canon) return { ok: false, error: 'category' };
    let nm = normalizeSubcategoryName(name);
    if (!nm || nm.length > MAX_SUBCATEGORY_LEN) return { ok: false, error: 'name' };
    const cur = listSubcategories(base, type, canon);
    if (cur.some(function (k) { return k.toLowerCase() === nm.toLowerCase(); })) return { ok: false, error: 'duplicate' };
    if (cur.length >= MAX_SUBCATEGORIES_PER_CAT) return { ok: false, error: 'limit' };
    const subs = cloneSubcategories(base.subcategories);
    if (!subs[type]) subs[type] = {};
    const low = canon.toLowerCase();
    Object.keys(subs[type]).forEach(function (k) { if (k.toLowerCase() === low) delete subs[type][k]; });
    setOwnProp(subs[type], canon, cur.concat([nm]));
    return { ok: true, data: withExtras(base, { subcategories: subs }), subcategory: nm };
  }

  /** Удаляет подкатегорию из списка категории (операции сохраняют своё значение). */
  function removeSubcategory(data, type, category, name) {
    if (type !== 'income' && type !== 'expense') return { ok: false, error: 'type' };
    const base = normalizeData(data);
    const canon = findCanonicalCategory(base, type, category);
    if (!canon) return { ok: false, error: 'category' };
    const nm = normalizeSubcategoryName(name).toLowerCase();
    const cur = listSubcategories(base, type, canon);
    const idx = cur.findIndex(function (k) { return k.toLowerCase() === nm; });
    if (idx === -1) return { ok: false, error: 'not_found' };
    const subs = cloneSubcategories(base.subcategories);
    const low = canon.toLowerCase();
    Object.keys(subs[type]).forEach(function (k) { if (k.toLowerCase() === low) delete subs[type][k]; });
    const next = cur.filter(function (_, i) { return i !== idx; });
    if (next.length) setOwnProp(subs[type], canon, next);
    else if (!Object.keys(subs[type]).length) delete subs[type];
    return { ok: true, data: withExtras(base, { subcategories: subs }), removed: cur[idx] };
  }

  // ============================ Шаблоны частых операций (0.7.0) ============================

  function generateTemplateId(now) {
    idSeq += 1;
    const base = now === undefined ? Date.now() : now;
    return 'tpl-' + Number(base).toString(36) + '-' + idSeq.toString(36) + '-' +
      Math.floor(Math.random() * 0x100000).toString(36);
  }

  function templateSignature(t) {
    return [
      t.type,
      // 0.7.35: у валютного шаблона рублёвый эквивалент производный (зависит от курса) —
      // в подписи его не учитываем, чтобы повтор после обновления курса был дублем.
      t.currency ? '' : t.amount, String(t.category || '').trim().toLowerCase(),
      String(t.subcategory || '').trim().toLowerCase(), String(t.comment || '').trim(),
      // Порядок тегов в шаблоне не важен: «еда, дом» и «дом, еда» — тот же набор.
      (Array.isArray(t.tags) ? t.tags : []).map(function (x) { return String(x).toLowerCase(); }).sort().join(','),
      t.accountId || '',
      // 0.7.33: валюта и сумма в валюте тоже различают шаблоны.
      t.currency || '', t.currency ? String(t.fxAmount || '') : ''
    ].join('|');
  }

  /**
   * Проверяет и собирает шаблон дохода/расхода (без даты и без переводов).
   * input: { type, amount|amountKopecks, category, subcategory?, comment?, tags?, accountId? }.
   */
  function buildTemplate(input, opts) {
    opts = opts || {};
    if (!input || typeof input !== 'object') return { ok: false, error: 'type' };
    const type = input.type;
    if (type !== 'income' && type !== 'expense') return { ok: false, error: 'type' };
    // 0.7.33: шаблон может хранить валюту операции (currency/fxAmount/rate),
    // сумма в рублях тогда считается из неё; без валюты — как раньше.
    let currency = '';
    if (input.currency !== undefined && input.currency !== null) {
      const c = normalizeCurrencyCode(input.currency);
      if (c === null) return { ok: false, error: 'currency' };
      currency = c;
    }
    let amount;
    let fxAmount = 0;
    let rate = 0;
    if (currency) {
      if (input.fxAmountKopecks !== undefined) {
        const k = input.fxAmountKopecks;
        if (!Number.isSafeInteger(k) || k <= 0 || k > MAX_AMOUNT_KOPECKS) return { ok: false, error: 'fxAmount' };
        fxAmount = k;
      } else {
        fxAmount = parseAmountToKopecks(input.fxAmount);
        if (fxAmount === null) return { ok: false, error: 'fxAmount' };
      }
      rate = input.rate;
      if (!Number.isSafeInteger(rate) || rate <= 0 || rate > MAX_RATE) return { ok: false, error: 'rate' };
      const conv = convertFx(fxAmount, rate);
      if (conv === null || conv <= 0) return { ok: false, error: 'amount' };
      amount = conv;
    } else if (input.amountKopecks !== undefined) {
      const k = input.amountKopecks;
      if (!Number.isSafeInteger(k) || k <= 0 || k > MAX_AMOUNT_KOPECKS) return { ok: false, error: 'amount' };
      amount = k;
    } else {
      amount = parseAmountToKopecks(input.amount);
      if (amount === null) return { ok: false, error: 'amount' };
    }
    const category = typeof input.category === 'string' ? input.category.trim() : '';
    if (!category || category.length > MAX_CATEGORY_LEN) return { ok: false, error: 'category' };
    const subcategory = typeof input.subcategory === 'string' ? input.subcategory.trim().replace(/\s+/g, ' ') : '';
    if (subcategory.length > MAX_SUBCATEGORY_LEN) return { ok: false, error: 'subcategory' };
    const comment = typeof input.comment === 'string' ? input.comment.trim() : '';
    if (comment.length > MAX_COMMENT_LEN) return { ok: false, error: 'comment' };
    const parsedTags = parseTagsInput(input.tags);
    if (!parsedTags.ok) return { ok: false, error: 'tags' };
    let accountId = '';
    if (input.accountId !== undefined && input.accountId !== null) {
      const s = typeof input.accountId === 'string' ? input.accountId.trim() : '';
      if (s && !validAccountId(s)) return { ok: false, error: 'account' };
      if (s && s !== DEFAULT_ACCOUNT_ID) accountId = s;
    }
    const now = opts.now !== undefined ? opts.now : Date.now();
    const createdAt = opts.createdAt !== undefined ? opts.createdAt : now;
    const id = opts.id !== undefined && String(opts.id).trim() ? String(opts.id).trim() : generateTemplateId(now);
    const tpl = { id: id, type: type, amount: amount, category: category, comment: comment, createdAt: createdAt };
    if (subcategory) tpl.subcategory = subcategory;
    if (parsedTags.tags.length) tpl.tags = parsedTags.tags;
    if (accountId) tpl.accountId = accountId;
    if (currency) {
      tpl.currency = currency;
      tpl.fxAmount = fxAmount;
      tpl.rate = rate;
    }
    return { ok: true, template: tpl };
  }

  function normalizeTemplate(raw, idx, accounts) {
    if (!raw || typeof raw !== 'object') return null;
    const type = raw.type;
    if (type !== 'income' && type !== 'expense') return null;
    let category = typeof raw.category === 'string' ? raw.category.trim() : '';
    if (!category) return null;
    category = category.slice(0, MAX_CATEGORY_LEN);
    let subcategory = typeof raw.subcategory === 'string' ? raw.subcategory.trim().replace(/\s+/g, ' ') : '';
    subcategory = subcategory.slice(0, MAX_SUBCATEGORY_LEN).trim();
    const comment = (typeof raw.comment === 'string' ? raw.comment.trim() : '').slice(0, MAX_COMMENT_LEN);
    const tags = normalizeStoredTags(raw.tags);
    let accountId = typeof raw.accountId === 'string' ? raw.accountId.trim() : '';
    if (accountId === DEFAULT_ACCOUNT_ID || (accountId && !validAccountId(accountId))) accountId = '';
    // 0.7.12: несуществующий счёт из битого/старого бэкапа не оставляем висячим — сбрасываем на «Основной».
    if (accountId && !accountExists(accounts, accountId)) accountId = '';
    // 0.7.33: валюта шаблона — как у операции (валидная тройка currency/fxAmount/rate,
    // сумма в рублях из неё). На валютном счёте валюта шаблона — валюта счёта.
    const accCur = accountCurrencyFromList(accounts, accountId || DEFAULT_ACCOUNT_ID);
    let amount = raw.amount;
    let fx = null;
    if (raw.currency !== undefined && raw.currency !== null && raw.currency !== '') {
      const parsedFx = parseStoredFx(raw);
      // 0.7.35: на рублёвом счёте битую валютную тройку отбрасываем, шаблон остаётся
      // рублёвым (как у операции); на валютном счёте без валидной тройки — брак.
      if (parsedFx) { fx = parsedFx; amount = parsedFx.amount; }
      else if (accCur !== BASE_CURRENCY) return null;
    }
    if (accCur !== BASE_CURRENCY) {
      if (!fx || fx.currency !== accCur) return null;
    } else if (!fx && (!Number.isSafeInteger(amount) || amount <= 0 || amount > MAX_AMOUNT_KOPECKS)) {
      return null;
    }
    let id = typeof raw.id === 'string' ? raw.id.trim() : '';
    if (!id) id = 'tpl-' + idx;
    const createdAt = Number.isFinite(raw.createdAt) ? raw.createdAt : 0;
    const tpl = { id: id, type: type, amount: amount, category: category, comment: comment, createdAt: createdAt };
    if (subcategory) tpl.subcategory = subcategory;
    if (tags.length) tpl.tags = tags;
    if (accountId) tpl.accountId = accountId;
    if (fx) {
      tpl.currency = fx.currency;
      tpl.fxAmount = fx.fxAmount;
      tpl.rate = fx.rate;
    }
    return tpl;
  }

  function normalizeTemplateList(list, accounts) {
    if (!Array.isArray(list)) return [];
    const out = [];
    const seen = Object.create(null);
    for (let i = 0; i < list.length && out.length < MAX_TEMPLATES; i++) {
      const tpl = normalizeTemplate(list[i], i, accounts);
      if (!tpl || seen[tpl.id]) continue;
      seen[tpl.id] = true;
      out.push(tpl);
    }
    return out;
  }

  function listTemplates(data) {
    return (normalizeData(data).templates || []).slice();
  }

  /** Сохраняет частую операцию как шаблон (тот же набор полей не дублируется). */
  function addTemplate(data, input, opts) {
    const built = buildTemplate(input, opts);
    if (!built.ok) return built;
    const base = normalizeData(data);
    // 0.7.33: валюта шаблона должна подходить к счёту: на валютном счёте —
    // только валюта счёта (и она обязательна), на рублёвом — любая/без валюты.
    const accId = built.template.accountId || DEFAULT_ACCOUNT_ID;
    const acc = listAccounts(base).find(function (a) { return a.id === accId; });
    // 0.7.40: явно указанный, но несуществующий счёт — ошибка (а не тихая потеря счёта).
    if (built.template.accountId && !acc) return { ok: false, error: 'account' };
    if (acc && accountCurrencyOf(acc) !== BASE_CURRENCY && built.template.currency !== accountCurrencyOf(acc)) {
      return { ok: false, error: 'accountCurrency' };
    }
    const list = base.templates || [];
    const sig = templateSignature(built.template);
    if (list.some(function (t) { return templateSignature(t) === sig; })) return { ok: false, error: 'duplicate' };
    if (list.some(function (t) { return t.id === built.template.id; })) return { ok: false, error: 'duplicate' };
    if (list.length >= MAX_TEMPLATES) return { ok: false, error: 'limit' };
    const next = list.concat([built.template]);
    return { ok: true, data: withExtras(base, { templates: next }), template: built.template };
  }

  function removeTemplate(data, id) {
    const base = normalizeData(data);
    const list = base.templates || [];
    const idx = list.findIndex(function (t) { return t.id === id; });
    if (idx === -1) return { ok: false, error: 'not_found' };
    const next = list.filter(function (_, i) { return i !== idx; });
    return { ok: true, data: withExtras(base, { templates: next }), template: list[idx] };
  }

  // ============================ Счета и переводы (0.5.0) ============================

  function validAccountId(id) {
    return typeof id === 'string' && /^[A-Za-z0-9_-]{1,48}$/.test(id);
  }

  function normalizeAccountName(name) {
    if (typeof name !== 'string') return null;
    const nm = name.trim().replace(/\s+/g, ' ');
    if (!nm || nm.length > MAX_ACCOUNT_NAME_LEN) return null;
    return nm;
  }

  function accountKindOf(kind) {
    for (let i = 0; i < ACCOUNT_KINDS.length; i++) {
      if (ACCOUNT_KINDS[i].key === kind) return kind;
    }
    return null;
  }

  function defaultAccount() {
    return {
      id: DEFAULT_ACCOUNT_ID, name: DEFAULT_ACCOUNT_NAME, kind: 'card',
      initial: 0, excluded: false, archived: false, createdAt: 0
    };
  }

  /** Валюта счёта: у рублёвого поля currency нет ('' → RUB). */
  function accountCurrencyOf(acc) {
    return acc && typeof acc.currency === 'string' && acc.currency ? acc.currency : BASE_CURRENCY;
  }

  /** Валюта счёта по id из нормализованного списка счетов (неявный «Основной» — рубли). */
  function accountCurrencyFromList(accounts, id) {
    const aid = id || DEFAULT_ACCOUNT_ID;
    if (!Array.isArray(accounts)) return BASE_CURRENCY;
    const a = accounts.find(function (x) { return x.id === aid; });
    return accountCurrencyOf(a);
  }

  function cloneAccount(a) {
    const out = {
      id: a.id, name: a.name, kind: a.kind, initial: a.initial,
      excluded: !!a.excluded, archived: !!a.archived, createdAt: a.createdAt
    };
    if (a.currency) out.currency = a.currency;
    if (a.group) out.group = a.group;
    if (a.creditLimit) out.creditLimit = a.creditLimit;
    return out;
  }

  function isDefaultAccount(a) {
    return !!a && a.id === DEFAULT_ACCOUNT_ID && a.name === DEFAULT_ACCOUNT_NAME &&
      a.kind === 'card' && a.initial === 0 && !a.excluded && !a.archived && !a.currency &&
      !a.group && !a.creditLimit;
  }

  /** Группа счёта (0.7.11): пустая/неизвестная → null, пробелы схлопываются. */
  function normalizeAccountGroup(group) {
    if (typeof group !== 'string') return null;
    const g = group.trim().replace(/\s+/g, ' ');
    if (!g) return null;
    return g.length > MAX_ACCOUNT_GROUP_LEN ? g.slice(0, MAX_ACCOUNT_GROUP_LEN) : g;
  }

  /** Нормализует один счёт; битые записи отбрасываются. */
  function normalizeAccount(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    if (!validAccountId(raw.id)) return null;
    const name = normalizeAccountName(raw.name);
    if (!name) return null;
    const kind = accountKindOf(raw.kind) || 'other';
    let initial = 0;
    if (raw.initial !== undefined && raw.initial !== null) {
      if (!Number.isSafeInteger(raw.initial) || raw.initial < 0 || raw.initial > MAX_AMOUNT_KOPECKS) return null;
      initial = raw.initial;
    }
    // 0.7.4: валюта счёта; неизвестная/рубли — счёт остаётся рублёвым (поле не хранится).
    const cur = normalizeCurrencyCode(raw.currency);
    const createdAt = (Number.isFinite(raw.createdAt) && raw.createdAt > 0) ? Math.floor(raw.createdAt) : 0;
    const out = {
      id: raw.id, name: name, kind: kind, initial: initial,
      excluded: !!raw.excluded, archived: !!raw.archived, createdAt: createdAt
    };
    if (cur) out.currency = cur;
    // 0.7.11: группа счёта и кредитный лимит (только у «Кредитной карты»).
    const group = normalizeAccountGroup(raw.group);
    if (group) out.group = group;
    if (kind === 'credit' && Number.isSafeInteger(raw.creditLimit) &&
        raw.creditLimit > 0 && raw.creditLimit <= MAX_AMOUNT_KOPECKS) {
      out.creditLimit = raw.creditLimit;
    }
    return out;
  }

  /**
   * Чистит список счетов: валидные, без дублей id/имени, не больше MAX_ACCOUNTS
   * вместе с «Основным» (неявным или явным). Имя неявного «Основного» занято,
   * пока он не переименован явной записью.
   */
  function normalizeAccountList(list) {
    const out = [];
    const seenId = Object.create(null);
    const seenName = Object.create(null);
    if (!Array.isArray(list)) return out;
    const items = [];
    for (let i = 0; i < list.length; i++) {
      const a = normalizeAccount(list[i]);
      if (a) items.push(a);
    }
    const defEntry = items.find(function (a) { return a.id === DEFAULT_ACCOUNT_ID; }) || null;
    const reservedName = (defEntry ? defEntry.name : DEFAULT_ACCOUNT_NAME).toLowerCase();
    let others = 0;
    for (let i = 0; i < items.length; i++) {
      const a = items[i];
      const nk = a.name.toLowerCase();
      if (a.id === DEFAULT_ACCOUNT_ID) {
        if (seenId[a.id]) continue;
        seenId[a.id] = true;
        seenName[nk] = true;
        out.push(a);
        continue;
      }
      if (others >= MAX_ACCOUNTS - 1) continue;
      if (seenId[a.id] || seenName[nk] || nk === reservedName) continue;
      seenId[a.id] = true;
      seenName[nk] = true;
      others += 1;
      out.push(a);
    }
    return out;
  }

  /** Необязательный раздел accounts; null, если пусто или только умолчание. */
  function normalizeAccounts(raw) {
    if (!Array.isArray(raw)) return null;
    const list = normalizeAccountList(raw);
    if (!list.length) return null;
    if (list.length === 1 && isDefaultAccount(list[0])) return null;
    return list;
  }

  function accountExists(accounts, id) {
    if (id === DEFAULT_ACCOUNT_ID) return true;
    if (!Array.isArray(accounts)) return false;
    for (let i = 0; i < accounts.length; i++) if (accounts[i].id === id) return true;
    return false;
  }

  /** Все счета (неявный «Основной» первым). */
  function listAccounts(data) {
    const base = normalizeData(data);
    const list = base.accounts ? base.accounts.map(cloneAccount) : [];
    const i = list.findIndex(function (a) { return a.id === DEFAULT_ACCOUNT_ID; });
    let def;
    if (i === -1) def = defaultAccount();
    else { def = list[i]; list.splice(i, 1); }
    return [def].concat(list);
  }

  /** Карта курсов из нормализованного объекта ({rates:{...}}) или сырой map {USD: rate}. */
  function rateMapFrom(rates) {
    const map = Object.create(null);
    if (!rates || typeof rates !== 'object' || Array.isArray(rates)) return map;
    let src = rates;
    if (rates.rates && typeof rates.rates === 'object' && !Array.isArray(rates.rates)) src = rates.rates;
    Object.keys(src).forEach(function (k) {
      if (k === 'version' || k === 'base' || k === 'source' || k === 'date' || k === 'fetchedAt') return;
      if (typeof k !== 'string') return;
      const c = k.trim().toUpperCase();
      if (!c || c === BASE_CURRENCY || !isKnownCurrency(c)) return;
      const v = src[k];
      if (Number.isSafeInteger(v) && v > 0 && v <= MAX_RATE) setOwnProp(map, c, v);
    });
    return map;
  }

  /** Пересчёт произвольной (в т.ч. отрицательной) суммы валюты в рубли по курсу ×RATE_SCALE. */
  function convertSignedFx(amountKopecks, rate) {
    if (!Number.isSafeInteger(amountKopecks)) return null;
    if (!Number.isSafeInteger(rate) || rate <= 0 || rate > MAX_RATE) return null;
    const neg = amountKopecks < 0;
    const abs = neg ? -amountKopecks : amountKopecks;
    const scale = BigInt(RATE_SCALE);
    const q = (BigInt(abs) * BigInt(rate) + scale / BigInt(2)) / scale;
    if (q > BigInt(Number.MAX_SAFE_INTEGER)) return null;
    const n = Number(q);
    return neg ? -n : n;
  }

  /**
   * Остатки по счетам и «Всего на счетах» (без excluded и архивных).
   * 0.7.4: balance — в валюте счёта, balanceRub — в рублях по курсу (null, если курса нет),
   * total — сумма balanceRub учитываемых счетов; complete/missingRates — полнота итога.
   */
  function accountBalances(data, rates) {
    const base = normalizeData(data);
    const accounts = listAccounts(base);
    const rateMap = rateMapFrom(rates);
    const accCur = function (id) {
      const a = accounts.find(function (x) { return x.id === id; });
      return accountCurrencyOf(a);
    };
    const stats = Object.create(null);
    accounts.forEach(function (a) {
      stats[a.id] = { income: 0, expense: 0, transferIn: 0, transferOut: 0 };
    });
    for (let i = 0; i < base.transactions.length; i++) {
      const t = base.transactions[i];
      const from = t.accountId || DEFAULT_ACCOUNT_ID;
      if (t.type === 'income') {
        if (stats[from]) {
          const fc = accCur(from);
          stats[from].income += (fc !== BASE_CURRENCY && t.currency === fc) ? t.fxAmount : t.amount;
        }
      } else if (t.type === 'expense') {
        if (stats[from]) {
          const fc = accCur(from);
          stats[from].expense += (fc !== BASE_CURRENCY && t.currency === fc) ? t.fxAmount : t.amount;
        }
      } else if (t.type === 'transfer') {
        const fromCur = accCur(from);
        const toId = t.toAccountId;
        const toCur = toId && stats[toId] ? accCur(toId) : '';
        if (stats[from]) {
          stats[from].transferOut += (fromCur !== BASE_CURRENCY && t.currency === fromCur) ? t.fxAmount : t.amount;
        }
        if (toId && stats[toId]) {
          let credit;
          if (toCur === fromCur) {
            credit = (fromCur !== BASE_CURRENCY && t.currency === fromCur) ? t.fxAmount : t.amount;
          } else {
            credit = Number.isSafeInteger(t.toAmount) ? t.toAmount : (toCur === BASE_CURRENCY ? t.amount : 0);
          }
          stats[toId].transferIn += credit;
        }
      }
    }
    let total = 0;
    const missingRates = [];
    const groupMap = Object.create(null);
    const groups = [];
    const items = accounts.map(function (a) {
      const st = stats[a.id];
      const cur = accountCurrencyOf(a);
      const balance = a.initial + st.income - st.expense + st.transferIn - st.transferOut;
      let balanceRub = balance;
      let rate = 0;
      if (cur !== BASE_CURRENCY) {
        rate = rateMap[cur] || 0;
        balanceRub = rate ? convertSignedFx(balance, rate) : null;
      }
      const countable = !a.excluded && !a.archived;
      if (countable) {
        if (balanceRub === null) {
          if (missingRates.indexOf(cur) === -1) missingRates.push(cur);
        } else {
          total += balanceRub;
        }
      }
      // 0.7.11: группы счетов с итогами (в порядке появления счетов).
      // 0.7.12: «Банки» и «банки» — одна группа; имя — первое встреченное написание.
      const gname = a.group || '';
      const gkey = gname.toLowerCase();
      let g = groupMap[gkey];
      if (!g) {
        g = { name: gname, total: 0, complete: true, missingRates: [], accountIds: [] };
        groupMap[gkey] = g;
        groups.push(g);
      }
      g.accountIds.push(a.id);
      if (countable) {
        if (balanceRub === null) {
          g.complete = false;
          if (g.missingRates.indexOf(cur) === -1) g.missingRates.push(cur);
        } else {
          g.total += balanceRub;
        }
      }
      // 0.7.11: кредитные лимиты — лимит, долг и доступная сумма в валюте счёта.
      const creditLimit = a.kind === 'credit' && a.creditLimit ? a.creditLimit : 0;
      const debt = a.kind === 'credit' && balance < 0 ? -balance : 0;
      let available = null;
      if (creditLimit > 0) available = creditLimit + balance;
      return {
        id: a.id, name: a.name, kind: a.kind, initial: a.initial,
        currency: cur, excluded: a.excluded, archived: a.archived,
        group: gname, creditLimit: creditLimit, debt: debt, available: available,
        balance: balance, balanceRub: balanceRub, rate: rate
      };
    });
    return {
      items: items, total: total, complete: missingRates.length === 0, missingRates: missingRates,
      groups: groups
    };
  }

  /** Знаковая сумма (фактический остаток при сверке): '-500', '1 200,50', число → копейки или null. */
  function parseSignedAmountToKopecks(input) {
    if (typeof input === 'number') {
      if (!Number.isFinite(input)) return null;
      input = String(input);
    }
    if (typeof input !== 'string') return null;
    let s = input.trim().replace(/[\u00A0\u202F]/g, ' ').replace(/[\u2212\u2013\u2014\u2010\u2011]/g, '-');
    if (!s) return null;
    let sign = 1;
    if (s[0] === '-') { sign = -1; s = s.slice(1).trim(); }
    else if (s[0] === '+') { s = s.slice(1).trim(); }
    if (/^0+(?:[.,]0{1,2})?$/.test(s)) return 0;
    const k = parseAmountToKopecks(s);
    if (k === null) return null;
    return sign * k;
  }

  function parseInitialKopecks(input) {
    if (input.initialKopecks !== undefined) {
      const k = input.initialKopecks;
      return (Number.isSafeInteger(k) && k >= 0 && k <= MAX_AMOUNT_KOPECKS) ? k : null;
    }
    if (input.initial === undefined || input.initial === null) return 0;
    if (typeof input.initial === 'number') {
      if (!Number.isFinite(input.initial) || input.initial < 0) return null;
      if (input.initial === 0) return 0;
      return parseAmountToKopecks(input.initial);
    }
    if (typeof input.initial === 'string') {
      const s = input.initial.trim().replace(/[\u00A0\u202F]/g, ' ');
      if (!s) return 0;
      if (/^0+(?:[.,]0{1,2})?$/.test(s)) return 0;
      return parseAmountToKopecks(s);
    }
    return null;
  }

  let accountSeq = 0;

  function generateAccountId(now) {
    accountSeq += 1;
    const base = now === undefined ? Date.now() : now;
    return 'acc-' + Number(base).toString(36) + '-' + accountSeq.toString(36) + '-' +
      Math.floor(Math.random() * 0x100000).toString(36);
  }

  /** Кредитный лимит из input: пусто/0 → 0, строка «100 000» → копейки, ошибка → null. */
  function parseCreditLimit(input) {
    if (input.creditLimitKopecks !== undefined) {
      const k = input.creditLimitKopecks;
      if (k === 0 || k === null || k === undefined || k === '') return 0;
      if (!Number.isSafeInteger(k) || k < 0 || k > MAX_AMOUNT_KOPECKS) return null;
      return k;
    }
    const raw = input.creditLimit;
    if (raw === undefined || raw === null || raw === '') return 0;
    if (typeof raw === 'number' && raw === 0) return 0;
    if (typeof raw === 'string' && /^0+(?:[.,]0{1,2})?$/.test(raw.trim())) return 0;
    return parseAmountToKopecks(raw);
  }

  /** Проверяет и собирает счёт. input: { name, kind?, initial? | initialKopecks?, currency?, excluded?, archived?, group?, creditLimit? }. */
  function buildAccount(input, opts) {
    opts = opts || {};
    if (!input || typeof input !== 'object') return { ok: false, error: 'type' };
    const name = normalizeAccountName(input.name);
    if (!name) return { ok: false, error: 'name' };
    let kind = (input.kind === undefined || input.kind === null || input.kind === '') ? 'card' : input.kind;
    if (!accountKindOf(kind)) return { ok: false, error: 'kind' };
    const initial = parseInitialKopecks(input);
    if (initial === null) return { ok: false, error: 'amount' };
    const cur = normalizeCurrencyCode(input.currency);
    if (cur === null) return { ok: false, error: 'currency' };
    let group = '';
    if (input.group !== undefined && input.group !== null && input.group !== '') {
      if (typeof input.group !== 'string') return { ok: false, error: 'group' };
      const g = input.group.trim().replace(/\s+/g, ' ');
      if (g.length > MAX_ACCOUNT_GROUP_LEN) return { ok: false, error: 'group' };
      group = g;
    }
    // 0.7.12: лимит проверяем только у «Кредитной карты»; у других типов поле не используется.
    let creditLimit = 0;
    if (kind === 'credit') {
      creditLimit = parseCreditLimit(input);
      if (creditLimit === null) return { ok: false, error: 'creditLimit' };
    }
    const now = opts.now !== undefined ? opts.now : Date.now();
    const createdAt = opts.createdAt !== undefined ? opts.createdAt : now;
    const id = (opts.id !== undefined && validAccountId(String(opts.id).trim()))
      ? String(opts.id).trim()
      : generateAccountId(now);
    const acc = {
      id: id, name: name, kind: kind, initial: initial,
      excluded: !!input.excluded, archived: !!input.archived, createdAt: createdAt
    };
    if (cur) acc.currency = cur;
    if (group) acc.group = group;
    if (kind === 'credit' && creditLimit > 0) acc.creditLimit = creditLimit;
    return { ok: true, account: acc };
  }

  function addAccount(data, input, opts) {
    const base = normalizeData(data);
    const list = listAccounts(base);
    if (list.length >= MAX_ACCOUNTS) return { ok: false, error: 'limit' };
    const built = buildAccount(input, opts);
    if (!built.ok) return built;
    const acc = built.account;
    if (acc.id === DEFAULT_ACCOUNT_ID) return { ok: false, error: 'duplicate' };
    const lower = acc.name.toLowerCase();
    if (list.some(function (a) { return a.name.toLowerCase() === lower || a.id === acc.id; })) {
      return { ok: false, error: 'duplicate' };
    }
    const accounts = base.accounts ? base.accounts.slice() : [];
    accounts.push(acc);
    return {
      ok: true,
      data: composeData(base.transactions, base.recurring, base.budgets, base.goals, base.categories, accounts, base.plans, base.settings, extrasOf(base)),
      account: acc
    };
  }

  /** Используется ли счёт в операциях, переводах, регулярных платежах или шаблонах. */
  function accountInUse(data, id) {
    const base = normalizeData(data);
    if (!id || !listAccounts(base).some(function (a) { return a.id === id; })) return false;
    const usedTx = base.transactions.some(function (t) {
      return (t.accountId || DEFAULT_ACCOUNT_ID) === id || (t.type === 'transfer' && t.toAccountId === id);
    });
    if (usedTx) return true;
    if (base.recurring.some(function (r) {
      return (r.accountId || DEFAULT_ACCOUNT_ID) === id || (r.type === 'transfer' && r.toAccountId === id);
    })) return true;
    // 0.7.31: счёт, к которому привязан план, тоже считается используемым.
    if ((base.plans || []).some(function (p) { return p.accountId === id; })) return true;
    return (base.templates || []).some(function (t) { return (t.accountId || DEFAULT_ACCOUNT_ID) === id; });
  }

  function editAccount(data, id, patch, opts) {
    const base = normalizeData(data);
    const list = listAccounts(base);
    const idx = list.findIndex(function (a) { return a.id === id; });
    if (idx === -1) return { ok: false, error: 'not_found' };
    if (!patch || typeof patch !== 'object') return { ok: false, error: 'type' };
    const prev = list[idx];
    const merged = {
      name: patch.name !== undefined ? patch.name : prev.name,
      kind: patch.kind !== undefined ? patch.kind : prev.kind,
      currency: patch.currency !== undefined ? patch.currency : accountCurrencyOf(prev),
      excluded: patch.excluded !== undefined ? !!patch.excluded : prev.excluded,
      archived: patch.archived !== undefined ? !!patch.archived : prev.archived,
      group: patch.group !== undefined ? patch.group : (prev.group || '')
    };
    if (patch.initial !== undefined) merged.initial = patch.initial;
    else if (patch.initialKopecks !== undefined) merged.initialKopecks = patch.initialKopecks;
    else merged.initialKopecks = prev.initial;
    if (patch.creditLimit !== undefined) merged.creditLimit = patch.creditLimit;
    else if (patch.creditLimitKopecks !== undefined) merged.creditLimitKopecks = patch.creditLimitKopecks;
    else if (prev.creditLimit) merged.creditLimitKopecks = prev.creditLimit;
    else merged.creditLimit = '';
    const built = buildAccount(merged, {
      now: opts && opts.now !== undefined ? opts.now : Date.now(),
      id: prev.id,
      createdAt: prev.createdAt
    });
    if (!built.ok) return built;
    const acc = built.account;
    acc.createdAt = prev.createdAt;
    // 0.7.4: валюту счёта с операциями/переводами/регулярными/шаблонами менять нельзя.
    if (accountCurrencyOf(prev) !== accountCurrencyOf(acc) && accountInUse(base, id)) {
      return { ok: false, error: 'currencyInUse' };
    }
    const lower = acc.name.toLowerCase();
    if (list.some(function (a, i) { return i !== idx && a.name.toLowerCase() === lower; })) {
      return { ok: false, error: 'duplicate' };
    }
    if (acc.archived && !prev.archived) {
      const othersActive = list.some(function (a, i) { return i !== idx && !a.archived; });
      if (!othersActive) return { ok: false, error: 'last' };
    }
    const accounts = base.accounts ? base.accounts.slice() : [];
    const ai = accounts.findIndex(function (a) { return a.id === acc.id; });
    if (ai === -1) accounts.push(acc);
    else accounts[ai] = acc;
    // 0.7.12: при архивации счёта его регулярные платежи/переводы выключаются,
    // чтобы операции не продолжали создаваться на архивном счёте.
    let disabledRecurring = 0;
    let recurringOut = base.recurring;
    if (acc.archived && !prev.archived) {
      const nextRec = base.recurring.map(function (r) {
        const hit = (r.accountId || DEFAULT_ACCOUNT_ID) === id || (r.type === 'transfer' && r.toAccountId === id);
        if (hit && r.active) { disabledRecurring += 1; return Object.assign({}, r, { active: false }); }
        return r;
      });
      if (disabledRecurring) recurringOut = nextRec;
    }
    return {
      ok: true,
      data: composeData(base.transactions, recurringOut, base.budgets, base.goals, base.categories, accounts, base.plans, base.settings, extrasOf(base)),
      account: acc,
      disabledRecurring: disabledRecurring
    };
  }

  /**
   * 0.7.60: что привязано к счёту — операции, переводы, регулярные, шаблоны, планы.
   * Возвращает { transactions, transfers, recurring, templates, plans, total, inUse }.
   */
  function accountUsage(data, id) {
    const base = normalizeData(data);
    let transactions = 0;
    let transfers = 0;
    base.transactions.forEach(function (t) {
      const from = (t.accountId || DEFAULT_ACCOUNT_ID) === id;
      const to = t.type === 'transfer' && t.toAccountId === id;
      if (t.type === 'transfer') {
        if (from || to) transfers += 1;
      } else if (from) {
        transactions += 1;
      }
    });
    const recurring = base.recurring.filter(function (r) {
      return (r.accountId || DEFAULT_ACCOUNT_ID) === id || (r.type === 'transfer' && r.toAccountId === id);
    }).length;
    const templates = (base.templates || []).filter(function (t) {
      return (t.accountId || DEFAULT_ACCOUNT_ID) === id;
    }).length;
    const plans = (base.plans || []).filter(function (p) { return p.accountId === id; }).length;
    const total = transactions + transfers + recurring + templates + plans;
    return { transactions: transactions, transfers: transfers, recurring: recurring, templates: templates, plans: plans, total: total, inUse: total > 0 };
  }

  /**
   * Удаляет счёт (0.7.60: opts.force — вместе с его операциями, переводами,
   * регулярными, шаблонами и пунктами плана). Без force счёт с привязками
   * не удаляется — ошибка 'in_use'.
   */
  function removeAccount(data, id, opts) {
    const base = normalizeData(data);
    const list = listAccounts(base);
    const acc = list.find(function (a) { return a.id === id; });
    if (!acc) return { ok: false, error: 'not_found' };
    if (id === DEFAULT_ACCOUNT_ID) return { ok: false, error: 'default' };
    const force = !!(opts && opts.force);
    // 0.7.12: счёт, на который ссылается шаблон, тоже «используется» (как в accountInUse).
    const usage = accountUsage(base, id);
    if (usage.inUse && !force) return { ok: false, error: 'in_use' };
    if (!acc.archived && !list.some(function (a) { return a.id !== id && !a.archived; })) {
      return { ok: false, error: 'last' };
    }
    const accounts = (base.accounts || []).filter(function (a) { return a.id !== id; });
    let transactions = base.transactions;
    let recurring = base.recurring;
    let plans = base.plans || [];
    let more = extrasOf(base);
    const removed = { transactions: 0, transfers: 0, recurring: 0, templates: 0, plans: 0, total: 0 };
    if (force && usage.inUse) {
      const hitTx = function (t) { return (t.accountId || DEFAULT_ACCOUNT_ID) === id || (t.type === 'transfer' && t.toAccountId === id); };
      transactions = base.transactions.filter(function (t) { return !hitTx(t); });
      const hitRec = function (r) { return (r.accountId || DEFAULT_ACCOUNT_ID) === id || (r.type === 'transfer' && r.toAccountId === id); };
      recurring = base.recurring.filter(function (r) { return !hitRec(r); });
      plans = (base.plans || []).filter(function (p) { return p.accountId !== id; });
      more.templates = (base.templates || []).filter(function (t) { return (t.accountId || DEFAULT_ACCOUNT_ID) !== id; });
      removed.transactions = usage.transactions;
      removed.transfers = usage.transfers;
      removed.recurring = usage.recurring;
      removed.templates = usage.templates;
      removed.plans = usage.plans;
      removed.total = usage.total;
    }
    return {
      ok: true,
      data: composeData(transactions, recurring, base.budgets, base.goals, base.categories, accounts, plans, base.settings, more),
      account: acc,
      removed: removed
    };
  }

  /**
   * Сверка баланса счёта (0.7.11): фактический остаток (в валюте счёта, можно
   * отрицательный) сравнивается с расчётным; разница добавляется одной
   * корректирующей операцией «Сверка баланса» (доход или расход).
   * opts: { now, today?, date?, comment?, rates?, actualKopecks? }.
   * Возвращает { ok, data, tx (null, если совпало), delta, balance, accountId }.
   */
  function reconcileAccount(data, id, actual, opts) {
    opts = opts || {};
    const base = normalizeData(data);
    const list = listAccounts(base);
    const acc = list.find(function (a) { return a.id === id; });
    if (!acc) return { ok: false, error: 'not_found' };
    // 0.7.60: сверка и обнуление доступны и у архивного счёта (корректирующая операция
    // добавляется служебно, с allowArchived).
    let actualKop;
    if (opts.actualKopecks !== undefined) {
      const k = opts.actualKopecks;
      if (!Number.isSafeInteger(k) || Math.abs(k) > MAX_AMOUNT_KOPECKS) return { ok: false, error: 'amount' };
      actualKop = k;
    } else {
      actualKop = parseSignedAmountToKopecks(actual);
      if (actualKop === null) return { ok: false, error: 'amount' };
    }
    const before = accountBalances(base, opts.rates || null).items.find(function (a) { return a.id === id; });
    const current = before ? before.balance : 0;
    const delta = actualKop - current;
    if (!Number.isSafeInteger(delta) || Math.abs(delta) > MAX_AMOUNT_KOPECKS) return { ok: false, error: 'amount' };
    if (delta === 0) {
      return { ok: true, data: base, tx: null, delta: 0, balance: actualKop, accountId: id };
    }
    const cur = accountCurrencyOf(acc);
    const input = {
      type: delta > 0 ? 'income' : 'expense',
      amountKopecks: Math.abs(delta),
      category: 'Другое',
      date: (typeof opts.date === 'string' && isValidDateStr(opts.date))
        ? opts.date
        : (typeof opts.today === 'string' && isValidDateStr(opts.today))
          ? opts.today
          : todayStr(opts.now),
      comment: (typeof opts.comment === 'string' && opts.comment.trim()) ? opts.comment.trim() : 'Сверка баланса'
    };
    if (acc.id !== DEFAULT_ACCOUNT_ID) input.accountId = acc.id;
    if (cur !== BASE_CURRENCY) {
      const rate = rateMapFrom(opts.rates || null)[cur] || 0;
      if (!rate) return { ok: false, error: 'rate' };
      input.currency = cur;
      input.fxAmountKopecks = Math.abs(delta);
      input.rate = rate;
    }
    const res = addTransaction(base, input, { now: opts.now, allowArchived: true });
    if (!res.ok) return res;
    return { ok: true, data: res.data, tx: res.tx, delta: delta, balance: actualKop, accountId: id };
  }

  // ============================ Планы и настройки (0.6.0) ============================

  function normalizeMonthStart(value) {
    return (Number.isInteger(value) && value >= 2 && value <= 28) ? value : 1;
  }

  function normalizeSettings(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const ms = raw.monthStart;
    if (!Number.isInteger(ms) || ms < 2 || ms > 28) return null;
    return { monthStart: ms };
  }

  /** Начало месячного периода из настроек данных (1 — обычный календарный месяц). */
  function monthStartOf(data) {
    const s = normalizeSettings(data && data.settings);
    return s ? s.monthStart : 1;
  }

  /** Сохраняет «месяц начинается с N-го числа» (1..28; 1 — не хранится). */
  function setMonthStart(data, value) {
    if (!Number.isInteger(value) || value < 1 || value > 28) return { ok: false, error: 'value' };
    const base = normalizeData(data);
    const settings = value === 1 ? null : { monthStart: value };
    return {
      ok: true,
      monthStart: value,
      data: composeData(base.transactions, base.recurring, base.budgets, base.goals, base.categories, base.accounts, base.plans, settings, extrasOf(base))
    };
  }

  function validPlanMonth(m) {
    return typeof m === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(m);
  }

  function normalizePlan(raw, idx) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const type = raw.type;
    if (type !== 'income' && type !== 'expense') return null;
    if (!Number.isSafeInteger(raw.amount) || raw.amount <= 0 || raw.amount > MAX_AMOUNT_KOPECKS) return null;
    let category = typeof raw.category === 'string' ? raw.category.trim() : '';
    if (!category) return null;
    category = category.slice(0, MAX_CATEGORY_LEN);
    const comment = typeof raw.comment === 'string' ? raw.comment.trim().slice(0, MAX_COMMENT_LEN) : '';
    const monthly = raw.monthly === undefined ? true : !!raw.monthly;
    let month = '';
    if (!monthly) {
      const m = typeof raw.month === 'string' ? raw.month.trim() : '';
      if (!validPlanMonth(m)) return null;
      month = m;
    }
    const createdAt = Number.isFinite(raw.createdAt) ? raw.createdAt : 0;
    let id = (typeof raw.id === 'string' || typeof raw.id === 'number') ? String(raw.id).trim() : '';
    if (!id) id = 'plan-' + idx;
    const out = { id, type, amount: raw.amount, category, comment, monthly, month, createdAt };
    // 0.7.28: необязательный счёт плана (без него — все счета).
    if (typeof raw.accountId === 'string' && raw.accountId.trim() && validAccountId(raw.accountId.trim())) {
      out.accountId = raw.accountId.trim();
    }
    // 0.7.36–0.7.38: необязательный день месяца (1–31, строго число или «5»),
    // ручная отметка «выполнено» (только true) и период отметки doneKey ('YYYY-MM').
    let dayNum = NaN;
    if (Number.isInteger(raw.day)) dayNum = raw.day;
    else if (typeof raw.day === 'string' && /^\d{1,2}$/.test(raw.day)) dayNum = Number(raw.day);
    if (Number.isInteger(dayNum) && dayNum >= 1 && dayNum <= 31) out.day = dayNum;
    // 0.7.39: если doneKey указан, но невалиден — пара done+doneKey отбрасывается
    // (а не превращается молча в бессрочную отметку); без doneKey — старая отметка.
    if (raw.done === true) {
      const hasKey = raw.doneKey !== undefined && raw.doneKey !== null && raw.doneKey !== '';
      if (!hasKey) {
        out.done = true;
      } else if (typeof raw.doneKey === 'string' && validPlanMonth(raw.doneKey)) {
        out.done = true;
        out.doneKey = raw.doneKey;
      }
    }
    return out;
  }

  function normalizePlanList(list) {
    const out = [];
    const seen = Object.create(null);
    if (!Array.isArray(list)) return out;
    for (let i = 0; i < list.length && out.length < MAX_PLANS; i++) {
      const pl = normalizePlan(list[i], i);
      if (!pl || seen[pl.id]) continue;
      seen[pl.id] = true;
      out.push(pl);
    }
    return out;
  }

  /** Проверяет и собирает пункт плана (доход/расход на месяц). */
  function buildPlan(input, opts) {
    opts = opts || {};
    if (!input || typeof input !== 'object') return { ok: false, error: 'type' };
    const type = input.type;
    if (type !== 'income' && type !== 'expense') return { ok: false, error: 'type' };
    let amount;
    if (input.amountKopecks !== undefined) {
      const k = input.amountKopecks;
      if (!Number.isSafeInteger(k) || k <= 0 || k > MAX_AMOUNT_KOPECKS) return { ok: false, error: 'amount' };
      amount = k;
    } else {
      amount = parseAmountToKopecks(input.amount);
      if (amount === null) return { ok: false, error: 'amount' };
    }
    const category = typeof input.category === 'string' ? input.category.trim() : '';
    if (!category || category.length > MAX_CATEGORY_LEN) return { ok: false, error: 'category' };
    const comment = typeof input.comment === 'string' ? input.comment.trim() : '';
    if (comment.length > MAX_COMMENT_LEN) return { ok: false, error: 'comment' };
    const monthly = input.monthly === undefined ? true : !!input.monthly;
    let month = '';
    if (!monthly) {
      const m = typeof input.month === 'string' ? input.month.trim() : '';
      if (!validPlanMonth(m)) return { ok: false, error: 'month' };
      month = m;
    }
    // 0.7.28: необязательная привязка к счёту ('' — все счета).
    let accountId = '';
    if (input.accountId !== undefined && input.accountId !== null) {
      if (typeof input.accountId !== 'string') return { ok: false, error: 'account' };
      const acc = input.accountId.trim();
      if (acc && !validAccountId(acc)) return { ok: false, error: 'account' };
      accountId = acc;
    }
    // 0.7.36–0.7.38: необязательный день месяца платежа (1–31; 0/''/пусто — без дня);
    // принимаем только целое число или строку из цифр («5»).
    let day = 0;
    if (input.day !== undefined && input.day !== null && input.day !== '' && input.day !== 0 && input.day !== '0') {
      let d = NaN;
      if (Number.isInteger(input.day)) d = input.day;
      else if (typeof input.day === 'string' && /^\d{1,2}$/.test(input.day)) d = Number(input.day);
      if (!Number.isInteger(d) || d < 1 || d > 31) return { ok: false, error: 'day' };
      day = d;
    }
    // 0.7.40: done — только boolean true (строка 'true' и прочие значения — не отметка).
    const done = input.done === true;
    // 0.7.39: непустой doneKey должен быть валидным 'YYYY-MM'; без doneKey —
    // старая (бессрочная) отметка, как у данных до 0.7.38.
    let doneKey = '';
    if (done && input.doneKey !== undefined && input.doneKey !== null && input.doneKey !== '') {
      const k = typeof input.doneKey === 'string' ? input.doneKey.trim() : '';
      if (!validPlanMonth(k)) return { ok: false, error: 'doneKey' };
      doneKey = k;
    }
    const now = opts.now !== undefined ? opts.now : Date.now();
    const createdAt = opts.createdAt !== undefined ? opts.createdAt : now;
    const id = (opts.id !== undefined && String(opts.id).trim()) ? String(opts.id).trim() : generateId(now);
    const plan = { id, type, amount, category, comment, monthly, month, createdAt };
    if (accountId) plan.accountId = accountId;
    if (day) plan.day = day;
    if (done) {
      plan.done = true;
      if (doneKey) plan.doneKey = doneKey;
    }
    return { ok: true, plan: plan };
  }

  function addPlan(data, input, opts) {
    const base = normalizeData(data);
    const list = base.plans || [];
    if (list.length >= MAX_PLANS) return { ok: false, error: 'limit' };
    const built = buildPlan(input, opts);
    if (!built.ok) return built;
    // 0.7.31: план привязывается только к существующему активному рублёвому счёту.
    if (built.plan.accountId && !planAccountAllowed(base, built.plan.accountId, false)) return { ok: false, error: 'account' };
    return {
      ok: true,
      data: composeData(base.transactions, base.recurring, base.budgets, base.goals, base.categories, base.accounts, list.concat([built.plan]), base.settings, extrasOf(base)),
      plan: built.plan
    };
  }

  /** Есть ли счёт с таким id в данных (включая «Основной»). */
  function planAccountExists(base, accountId) {
    return listAccounts(base).some(function (a) { return a.id === accountId; });
  }

  /** 0.7.31: можно ли привязать план к счёту — существует, рублёвый, не в архиве (или архив разрешён). */
  function planAccountAllowed(base, accountId, allowArchived) {
    const acc = listAccounts(base).find(function (a) { return a.id === accountId; });
    if (!acc) return false;
    if (accountCurrencyOf(acc) !== BASE_CURRENCY) return false;
    if (acc.archived && !allowArchived) return false;
    return true;
  }

  function editPlan(data, id, patch, opts) {
    const base = normalizeData(data);
    const list = base.plans || [];
    const idx = list.findIndex(function (p) { return p.id === id; });
    if (idx === -1) return { ok: false, error: 'not_found' };
    if (!patch || typeof patch !== 'object') return { ok: false, error: 'type' };
    const prev = list[idx];
    const merged = {
      type: patch.type !== undefined ? patch.type : prev.type,
      category: patch.category !== undefined ? patch.category : prev.category,
      comment: patch.comment !== undefined ? patch.comment : prev.comment,
      monthly: patch.monthly !== undefined ? !!patch.monthly : prev.monthly,
      month: patch.month !== undefined ? patch.month : prev.month,
      accountId: patch.accountId !== undefined ? patch.accountId : (prev.accountId || ''),
      // 0.7.36–0.7.38: день месяца и отметка «выполнено» (patch.done: false снимает
      // отметку; doneKey — период, в котором отметка ставится; '' снимает период).
      day: patch.day !== undefined ? patch.day : (prev.day || 0),
      // 0.7.40: только boolean true ставит отметку (иначе — снятие/без изменений).
      done: patch.done !== undefined ? (patch.done === true) : !!prev.done,
      doneKey: patch.doneKey !== undefined ? patch.doneKey : (prev.doneKey || '')
    };
    if (patch.amountKopecks !== undefined) merged.amountKopecks = patch.amountKopecks;
    else if (patch.amount !== undefined) merged.amount = patch.amount;
    else merged.amountKopecks = prev.amount;
    const built = buildPlan(merged, {
      now: opts && opts.now !== undefined ? opts.now : Date.now(),
      id: prev.id,
      createdAt: prev.createdAt
    });
    if (!built.ok) return built;
    // 0.7.31: новая привязка — только активный рублёвый счёт; прежняя архивная сохраняется.
    if (built.plan.accountId && !planAccountAllowed(base, built.plan.accountId, built.plan.accountId === (prev.accountId || ''))) {
      return { ok: false, error: 'account' };
    }
    built.plan.createdAt = prev.createdAt;
    const plans = list.slice();
    plans[idx] = built.plan;
    return {
      ok: true,
      data: composeData(base.transactions, base.recurring, base.budgets, base.goals, base.categories, base.accounts, plans, base.settings, extrasOf(base)),
      plan: built.plan
    };
  }

  /**
   * 0.7.41: какие done/doneKey передать в editPlan/addPlan при сохранении формы
   * плана. prevPlan — прежний пункт (null для нового), wasDone — была ли отметка
   * в просматриваемом периоде (как показывал чекбокс), checked — новое значение
   * чекбокса, viewKey — ключ просматриваемого периода. Если отметка не менялась
   * (checked === wasDone), сохраняется прежняя отметка пункта, в том числе
   * другого периода (правка суммы/комментария её не сбрасывает).
   */
  function planDonePatch(prevPlan, wasDone, checked, viewKey) {
    const key = typeof viewKey === 'string' ? viewKey : '';
    if (!prevPlan) return { done: !!checked, doneKey: checked ? key : '' };
    if (!!checked === !!wasDone) return { done: !!prevPlan.done, doneKey: prevPlan.doneKey || '' };
    if (checked) return { done: true, doneKey: key };
    return { done: false, doneKey: '' };
  }

  /**
   * 0.7.39: переключить ручную отметку «выполнено» у пункта плана для
   * просматриваемого периода view (по эффективному состоянию в этом периоде):
   * если пункт выполнен в этом периоде — снимает отметку, иначе ставит её
   * с doneKey = ключ периода. Возвращает { ok, data, plan } или { ok:false, error }.
   */
  function togglePlanDone(data, id, view, opts) {
    const base = normalizeData(data);
    const list = base.plans || [];
    if (!list.some(function (p) { return p.id === id; })) return { ok: false, error: 'not_found' };
    const st = planStatus(base, (view && typeof view === 'object') ? view : { mode: 'month', anchor: todayStr() });
    const key = st.key || '';
    const it = st.items.find(function (x) { return x.id === id; });
    const isDone = it ? !!it.done : planDoneInPeriod(list.find(function (p) { return p.id === id; }), key);
    return editPlan(base, id, isDone ? { done: false, doneKey: '' } : { done: true, doneKey: key }, opts || {});
  }

  function removePlan(data, id) {
    const base = normalizeData(data);
    const list = base.plans || [];
    if (!list.some(function (p) { return p.id === id; })) return { ok: false, error: 'not_found' };
    const plans = list.filter(function (p) { return p.id !== id; });
    return {
      ok: true,
      data: composeData(base.transactions, base.recurring, base.budgets, base.goals, base.categories, base.accounts, plans, base.settings, extrasOf(base))
    };
  }

  function detectList(raw) {
    if (Array.isArray(raw)) return { recognized: true, legacy: true, list: raw };
    if (raw && typeof raw === 'object' && Array.isArray(raw.transactions)) {
      return { recognized: true, legacy: false, list: raw.transactions };
    }
    return { recognized: false };
  }

  /**
   * Приводит данные к каноническому виду { version: 1, transactions: [...], recurring: [...] }
   * плюс необязательные непустые budgets и goals. Понимает новый формат и старый
   * массив (суммы в рублях → копейки). Битые записи и дубли id отбрасываются;
   * на непонятный вход — пустые данные.
   */
  function normalizeData(raw) {
    const det = detectList(raw);
    if (!det.recognized) return emptyData();
    const accounts = det.legacy ? null : normalizeAccounts(raw.accounts);
    const n = normalizeList(det.list, det.legacy, accounts);
    const recurring = det.legacy ? [] : normalizeRecurringList(raw.recurring, accounts);
    const budgets = det.legacy ? [] : normalizeBudgetList(raw.budgets);
    const goals = det.legacy ? [] : normalizeGoalList(raw.goals);
    const categories = det.legacy ? null : normalizeCategories(raw.categories);
    const plans = det.legacy ? [] : normalizePlanList(raw.plans);
    const settings = det.legacy ? null : normalizeSettings(raw.settings);
    const more = det.legacy ? null : {
      subcategories: raw.subcategories,
      categoryStyles: raw.categoryStyles,
      templates: raw.templates,
      debts: raw.debts
    };
    return composeData(n.transactions, recurring, budgets, goals, categories, accounts, plans, settings, more);
  }

  /**
   * Проверяет счёт(а) операции в контексте данных: существуют и не в архиве (кроме неизменённых).
   * 0.7.4: и совпадение валюты операции/перевода с валютой счёта (для кросс-валютного перевода —
   * валюта и сумма зачисления). opts.allowArchived — для импорта исторических данных.
   */
  function validateTxAccounts(base, tx, prev, opts) {
    opts = opts || {};
    const list = listAccounts(base);
    const find = function (id) { return list.find(function (a) { return a.id === id; }) || null; };
    const accId = tx.accountId || DEFAULT_ACCOUNT_ID;
    const acc = find(accId);
    if (!acc) return 'account';
    const prevFrom = prev ? (prev.accountId || DEFAULT_ACCOUNT_ID) : null;
    if (!opts.allowArchived && acc.archived && accId !== prevFrom) return 'account';
    const fromCur = accountCurrencyOf(acc);
    if (tx.type !== 'transfer') {
      if (fromCur !== BASE_CURRENCY && (tx.currency || BASE_CURRENCY) !== fromCur) return 'accountCurrency';
      return null;
    }
    const to = find(tx.toAccountId);
    if (!to) return 'toAccount';
    const prevTo = (prev && prev.type === 'transfer') ? prev.toAccountId : null;
    if (!opts.allowArchived && to.archived && tx.toAccountId !== prevTo) return 'toAccount';
    if (tx.toAccountId === accId) return 'toAccount';
    const toCur = accountCurrencyOf(to);
    if ((tx.currency || BASE_CURRENCY) !== fromCur) return 'accountCurrency';
    if (fromCur === toCur) {
      if (tx.toCurrency || tx.toAmount !== undefined) return 'accountCurrency';
      return null;
    }
    if ((tx.toCurrency || BASE_CURRENCY) !== toCur) return 'accountCurrency';
    if (!Number.isSafeInteger(tx.toAmount) || tx.toAmount <= 0 || tx.toAmount > MAX_AMOUNT_KOPECKS) return 'toAmount';
    return null;
  }

  function addTransaction(data, input, opts) {
    const built = buildTransaction(input, opts);
    if (!built.ok) return built;
    const base = normalizeData(data);
    // 0.7.60: opts.allowArchived — служебная операция (сверка) для архивного счёта.
    const accErr = validateTxAccounts(base, built.tx, null, { allowArchived: !!(opts && opts.allowArchived) });
    if (accErr) return { ok: false, error: accErr };
    const transactions = base.transactions.concat([built.tx]);
    return {
      ok: true,
      data: composeData(transactions, base.recurring, base.budgets, base.goals, base.categories, base.accounts, base.plans, base.settings, extrasOf(base)),
      tx: built.tx
    };
  }

  function editTransaction(data, id, patch, opts) {
    opts = opts || {};
    const base = normalizeData(data);
    const idx = base.transactions.findIndex(function (t) { return t.id === id; });
    if (idx === -1) return { ok: false, error: 'not_found' };
    const prev = base.transactions[idx];
    if (!patch || typeof patch !== 'object') return { ok: false, error: 'type' };

    const merged = {
      type: patch.type !== undefined ? patch.type : prev.type,
      category: patch.category !== undefined ? patch.category : prev.category,
      subcategory: patch.subcategory !== undefined ? patch.subcategory : (prev.subcategory || ''),
      tags: patch.tags !== undefined ? patch.tags : (prev.tags || []),
      date: patch.date !== undefined ? patch.date : prev.date,
      comment: patch.comment !== undefined ? patch.comment : prev.comment,
      accountId: patch.accountId !== undefined ? patch.accountId : (prev.accountId || ''),
      toAccountId: patch.toAccountId !== undefined ? patch.toAccountId : (prev.toAccountId || '')
    };
    const prevCurrency = prev.currency || '';
    const prevType = prev.type;
    const inherit = prevType === 'transfer';
    // 0.7.15: валюту наследуем только при том же типе; смена «перевод → расход/доход» или
    // наоборот валюту перевода/операции не тянет (явный patch.currency всегда главнее).
    const curPatch = patch.currency !== undefined
      ? patch.currency
      : (prevType === 'transfer'
        ? (merged.type === 'transfer' ? prevCurrency : '')
        : (merged.type === 'transfer' ? '' : prevCurrency));
    const nextCur = normalizeCurrencyCode(curPatch);
    if (merged.type === 'transfer') {
      // 0.7.4: перевод в валюте счёта-источника и кросс-валютное зачисление.
      if (nextCur === null) {
        merged.currency = curPatch; // buildTransaction вернёт ошибку currency
      } else if (nextCur) {
        merged.currency = curPatch;
        const hasFx = patch.fxAmount !== undefined || patch.fxAmountKopecks !== undefined;
        if (hasFx) {
          if (patch.fxAmountKopecks !== undefined) merged.fxAmountKopecks = patch.fxAmountKopecks;
          else merged.fxAmount = patch.fxAmount;
        } else if (nextCur === prevCurrency && inherit && prev.fxAmount !== undefined) {
          merged.fxAmountKopecks = prev.fxAmount;
        }
        merged.rate = patch.rate !== undefined ? patch.rate : (nextCur === prevCurrency && inherit ? prev.rate : undefined);
      } else {
        if (patch.amountKopecks !== undefined) merged.amountKopecks = patch.amountKopecks;
        else if (patch.amount !== undefined) merged.amount = patch.amount;
        else merged.amountKopecks = prev.amount;
      }
      const destCurOld = accountCurrencyFromList(base.accounts, prev.toAccountId || '');
      const destCurNew = accountCurrencyFromList(base.accounts, merged.toAccountId || '');
      const sameDest = inherit && nextCur === prevCurrency &&
        (merged.toAccountId === (prev.toAccountId || '') || destCurOld === destCurNew);
      if (patch.toCurrency !== undefined) merged.toCurrency = patch.toCurrency;
      else if (sameDest && prev.toCurrency) merged.toCurrency = prev.toCurrency;
      if (patch.toAmountKopecks !== undefined) {
        merged.toAmountKopecks = patch.toAmountKopecks;
      } else if (patch.toAmount !== undefined) {
        if (patch.toAmount !== null && patch.toAmount !== '') merged.toAmount = patch.toAmount;
      } else if (sameDest && prev.toAmount !== undefined) {
        merged.toAmountKopecks = prev.toAmount;
      }
    } else if (nextCur) {
      merged.currency = curPatch;
      const hasFx = patch.fxAmount !== undefined || patch.fxAmountKopecks !== undefined;
      if (hasFx) {
        if (patch.fxAmountKopecks !== undefined) merged.fxAmountKopecks = patch.fxAmountKopecks;
        else merged.fxAmount = patch.fxAmount;
      } else if (nextCur === prevCurrency && prevType !== 'transfer' && prev.fxAmount !== undefined) {
        merged.fxAmountKopecks = prev.fxAmount;
      }
      // При смене валюты курс прошлой валюты не подходит — нужен новый (иначе ошибка rate).
      // Из перевода (prevType === 'transfer') валюту/курс не наследуем.
      merged.rate = patch.rate !== undefined ? patch.rate : (nextCur === prevCurrency && prevType !== 'transfer' ? prev.rate : undefined);
      // Split-операция в валюте не поддерживается: прежние части переносим,
      // чтобы buildTransaction вернул ошибку splits (снять — patch.splits = []).
      if (patch.splits !== undefined) merged.splits = patch.splits;
      else if (Array.isArray(prev.splits) && prev.splits.length) merged.splits = storedSplitsToInput(prev.splits);
    } else if (nextCur === null) {
      // Неизвестная валюта — пусть buildTransaction вернёт ошибку currency.
      merged.currency = curPatch;
      merged.amountKopecks = prev.amount;
    } else {
      // Рубли (в т.ч. возврат валютной операции в рубли и split-операции).
      const prevSplits = Array.isArray(prev.splits) && prev.splits.length ? prev.splits : null;
      if (patch.splits !== undefined) {
        const clearing = patch.splits === null || patch.splits === '' ||
          (Array.isArray(patch.splits) && patch.splits.length === 0);
        if (!clearing) merged.splits = patch.splits;
        if (patch.amount !== undefined) merged.amount = patch.amount;
        else if (clearing) merged.amountKopecks = prev.amount;
      } else if (prevSplits) {
        // Правка split-операции без смены частей: сумма частей = сумма операции.
        merged.splits = storedSplitsToInput(prevSplits);
        if (patch.amount !== undefined) merged.amount = patch.amount;
      } else {
        if (patch.amount !== undefined) merged.amount = patch.amount;
        else merged.amountKopecks = prev.amount;
      }
    }

    const built = buildTransaction(merged, {
      now: opts.now !== undefined ? opts.now : Date.now(),
      id: prev.id,
      createdAt: prev.createdAt
    });
    if (!built.ok) return built;
    const accErr = validateTxAccounts(base, built.tx, prev);
    if (accErr) return { ok: false, error: accErr };

    const transactions = base.transactions.slice();
    transactions[idx] = built.tx;
    return {
      ok: true,
      data: composeData(transactions, base.recurring, base.budgets, base.goals, base.categories, base.accounts, base.plans, base.settings, extrasOf(base)),
      tx: built.tx
    };
  }

  function removeTransaction(data, id) {
    const base = normalizeData(data);
    const idx = base.transactions.findIndex(function (t) { return t.id === id; });
    if (idx === -1) return { ok: false, error: 'not_found' };
    const transactions = base.transactions.filter(function (t) { return t.id !== id; });
    return {
      ok: true,
      data: composeData(transactions, base.recurring, base.budgets, base.goals, base.categories, base.accounts, base.plans, base.settings, extrasOf(base))
    };
  }

  /**
   * Первая дата срабатывания ежемесячного шаблона с днём `day`:
   * ближайшая дата в этом или следующем месяце (день обрезается по числу дней месяца).
   */
  function firstRecurringDate(day, today) {
    const t = isValidDateStr(today) ? today : todayStr();
    const d = parseDateStr(t);
    const y = d.getFullYear();
    const m = d.getMonth() + 1;
    const td = d.getDate();
    const target = Math.min(day, daysInMonth(y, m));
    if (target >= td) return y + '-' + pad2(m) + '-' + pad2(target);
    let ny = y;
    let nm = m + 1;
    if (nm > 12) { nm = 1; ny += 1; }
    return ny + '-' + pad2(nm) + '-' + pad2(Math.min(day, daysInMonth(ny, nm)));
  }

  /**
   * Проверяет и собирает шаблон регулярного платежа.
   * input: { type, amount | amountKopecks, category, comment?, day (1–31), active? }
   * opts: { now, today, id }
   */
  function buildRecurring(input, opts) {
    opts = opts || {};
    if (!input || typeof input !== 'object') return { ok: false, error: 'type' };
    const type = input.type;
    if (type !== 'income' && type !== 'expense' && type !== 'transfer') return { ok: false, error: 'type' };

    // 0.7.32–0.7.34: валюта платежа/перевода (для перевода — валюта счёта-источника).
    let currency = '';
    if (input.currency !== undefined && input.currency !== null) {
      const c = normalizeCurrencyCode(input.currency);
      if (c === null) return { ok: false, error: 'currency' };
      currency = c;
    }

    let amount;
    let fxAmount = 0;
    let rate = 0;
    if (currency) {
      if (input.fxAmountKopecks !== undefined) {
        const k = input.fxAmountKopecks;
        if (!Number.isSafeInteger(k) || k <= 0 || k > MAX_AMOUNT_KOPECKS) return { ok: false, error: 'fxAmount' };
        fxAmount = k;
      } else {
        fxAmount = parseAmountToKopecks(input.fxAmount);
        if (fxAmount === null) return { ok: false, error: 'fxAmount' };
      }
      rate = input.rate;
      if (!Number.isSafeInteger(rate) || rate <= 0 || rate > MAX_RATE) return { ok: false, error: 'rate' };
      const conv = convertFx(fxAmount, rate);
      if (conv === null || conv <= 0) return { ok: false, error: 'amount' };
      amount = conv;
    } else if (input.amountKopecks !== undefined) {
      const k = input.amountKopecks;
      if (!Number.isSafeInteger(k) || k <= 0 || k > MAX_AMOUNT_KOPECKS) return { ok: false, error: 'amount' };
      amount = k;
    } else {
      amount = parseAmountToKopecks(input.amount);
      if (amount === null) return { ok: false, error: 'amount' };
    }

    const day = Number(input.day);
    if (!Number.isInteger(day) || day < 1 || day > 31) return { ok: false, error: 'day' };

    const comment = typeof input.comment === 'string' ? input.comment.trim() : '';
    if (comment.length > MAX_COMMENT_LEN) return { ok: false, error: 'comment' };

    let accountId = '';
    if (input.accountId !== undefined && input.accountId !== null) {
      const s = typeof input.accountId === 'string' ? input.accountId.trim() : '';
      if (s && !validAccountId(s)) return { ok: false, error: 'account' };
      if (s && s !== DEFAULT_ACCOUNT_ID) accountId = s;
    }

    let toAccountId = '';
    let toCurrency = '';
    let toAmount = 0;
    let category = '';
    let tags = [];
    if (type === 'transfer') {
      // 0.7.11: регулярный перевод — получатель обязателен и не совпадает с источником.
      const to = typeof input.toAccountId === 'string' ? input.toAccountId.trim() : '';
      if (!to || !validAccountId(to)) return { ok: false, error: 'toAccount' };
      if (to === (accountId || DEFAULT_ACCOUNT_ID) || to === accountId) return { ok: false, error: 'toAccount' };
      toAccountId = to;
      // 0.7.34: сумма зачисления (для кросс-валютного перевода) и её валюта.
      if (input.toCurrency !== undefined && input.toCurrency !== null) {
        const tc = normalizeCurrencyCode(input.toCurrency);
        if (tc === null) return { ok: false, error: 'toCurrency' };
        toCurrency = tc;
      }
      if (input.toAmountKopecks !== undefined && input.toAmountKopecks !== null) {
        const k = input.toAmountKopecks;
        if (k === 0) toAmount = 0;
        else if (!Number.isSafeInteger(k) || k <= 0 || k > MAX_AMOUNT_KOPECKS) return { ok: false, error: 'toAmount' };
        else toAmount = k;
      } else if (input.toAmount !== undefined && input.toAmount !== null && input.toAmount !== '') {
        // 0 — «без зачисления» (сброс при правке шаблона), иначе сумма строкой/числом.
        if (input.toAmount === 0) toAmount = 0;
        else {
          const k = parseAmountToKopecks(input.toAmount);
          if (k === null) return { ok: false, error: 'toAmount' };
          toAmount = k;
        }
      }
      if (toCurrency && !toAmount) return { ok: false, error: 'toAmount' };
    } else {
      category = typeof input.category === 'string' ? input.category.trim() : '';
      if (!category || category.length > MAX_CATEGORY_LEN) return { ok: false, error: 'category' };
      // Теги регулярного платежа (0.7.2): переносятся в создаваемые операции; у перевода не хранятся.
      const parsedTags = parseTagsInput(input.tags);
      if (!parsedTags.ok) return { ok: false, error: 'tags' };
      tags = parsedTags.tags;
    }

    const today = opts.today !== undefined ? opts.today : todayStr(opts.now);
    const startDate = (typeof input.startDate === 'string' && isValidDateStr(input.startDate))
      ? input.startDate
      : firstRecurringDate(day, today);
    let nextDate = (typeof input.nextDate === 'string' && isValidDateStr(input.nextDate))
      ? input.nextDate
      : startDate;
    if (nextDate < startDate) nextDate = startDate;
    const active = toActive(input.active);
    const now = opts.now !== undefined ? opts.now : Date.now();
    const id = opts.id !== undefined && String(opts.id).trim() ? String(opts.id).trim() : generateId(now);

    const rec = type === 'transfer'
      ? { id, type, amount, comment, day, active, startDate, nextDate, createdAt: now }
      : { id, type, amount, category, comment, day, active, startDate, nextDate, createdAt: now };
    if (accountId) rec.accountId = accountId;
    if (type === 'transfer') {
      rec.toAccountId = toAccountId;
      if (toCurrency) rec.toCurrency = toCurrency;
      if (toAmount) rec.toAmount = toAmount;
    }
    if (currency) {
      rec.currency = currency;
      rec.fxAmount = fxAmount;
      rec.rate = rate;
    }
    if (tags.length) rec.tags = tags;
    return { ok: true, recurring: rec };
  }

  function validateRecurringAccount(base, rec, prev) {
    const accId = rec.accountId || DEFAULT_ACCOUNT_ID;
    const list = listAccounts(base);
    const acc = list.find(function (a) { return a.id === accId; });
    if (!acc) return 'account';
    const prevAcc = prev ? (prev.accountId || DEFAULT_ACCOUNT_ID) : null;
    if (acc.archived && accId !== prevAcc) return 'account';
    // 0.7.32: доход/расход на валютном счёте — в валюте этого счёта
    // (с currency/fxAmount/rate), на рублёвом — без валютной тройки.
    if (rec.type !== 'transfer') {
      const accCur = accountCurrencyOf(acc);
      if (accCur === BASE_CURRENCY) {
        if (rec.currency) return 'accountCurrency';
      } else if (rec.currency !== accCur) {
        return 'accountCurrency';
      }
      return null;
    }
    // 0.7.34: перевод — валюта списания равна валюте счёта-источника,
    // зачисление — по валюте счёта-получателя (toAmount/toCurrency при разных валютах).
    const fromCur = accountCurrencyOf(acc);
    if (fromCur === BASE_CURRENCY) {
      if (rec.currency) return 'accountCurrency';
    } else if (rec.currency !== fromCur) {
      return 'accountCurrency';
    }
    const toId = rec.toAccountId || '';
    const to = list.find(function (a) { return a.id === toId; });
    if (!to || toId === accId) return 'toAccount';
    const prevTo = prev && prev.type === 'transfer' ? (prev.toAccountId || '') : null;
    if (to.archived && toId !== prevTo) return 'toAccount';
    const toCur = accountCurrencyOf(to);
    if (fromCur === toCur) {
      if (rec.toCurrency) return 'toCurrency';
      if (rec.toAmount) return 'toAmount';
    } else if (toCur === BASE_CURRENCY) {
      if (rec.toCurrency) return 'toCurrency';
    } else if (rec.toCurrency !== toCur) {
      return 'toCurrency';
    }
    return null;
  }

  function addRecurring(data, input, opts) {
    const built = buildRecurring(input, opts);
    if (!built.ok) return built;
    const base = normalizeData(data);
    const accErr = validateRecurringAccount(base, built.recurring, null);
    if (accErr) return { ok: false, error: accErr };
    return {
      ok: true,
      data: composeData(base.transactions, base.recurring.concat([built.recurring]), base.budgets, base.goals, base.categories, base.accounts, base.plans, base.settings, extrasOf(base)),
      recurring: built.recurring
    };
  }

  function editRecurring(data, id, patch, opts) {
    opts = opts || {};
    const base = normalizeData(data);
    const idx = base.recurring.findIndex(function (r) { return r.id === id; });
    if (idx === -1) return { ok: false, error: 'not_found' };
    const prev = base.recurring[idx];
    if (!patch || typeof patch !== 'object') return { ok: false, error: 'type' };

    const merged = {
      type: patch.type !== undefined ? patch.type : prev.type,
      category: patch.category !== undefined ? patch.category : prev.category,
      comment: patch.comment !== undefined ? patch.comment : prev.comment,
      day: patch.day !== undefined ? patch.day : prev.day,
      active: patch.active !== undefined ? patch.active : prev.active,
      accountId: patch.accountId !== undefined ? patch.accountId : (prev.accountId || ''),
      toAccountId: patch.toAccountId !== undefined ? patch.toAccountId : (prev.toAccountId || ''),
      toCurrency: patch.toCurrency !== undefined ? patch.toCurrency : (prev.toCurrency || ''),
      toAmount: patch.toAmount !== undefined ? patch.toAmount : prev.toAmount,
      toAmountKopecks: patch.toAmount !== undefined ? undefined : prev.toAmount,
      tags: patch.tags !== undefined ? patch.tags : (prev.tags || []),
      // 0.7.32: валюта платежа (для дохода/расхода; '' или 'RUB' — рубли).
      currency: patch.currency !== undefined ? patch.currency : (prev.currency || ''),
      fxAmount: patch.fxAmount !== undefined ? patch.fxAmount : prev.fxAmount,
      fxAmountKopecks: patch.fxAmount !== undefined ? undefined : prev.fxAmount,
      rate: patch.rate !== undefined ? patch.rate : prev.rate,
      startDate: prev.startDate,
      nextDate: prev.nextDate
    };
    if (merged.currency !== undefined && merged.currency !== null) {
      const c = normalizeCurrencyCode(merged.currency);
      merged.currency = c === null ? merged.currency : c;
    }
    if (merged.toCurrency !== undefined && merged.toCurrency !== null) {
      const tc = normalizeCurrencyCode(merged.toCurrency);
      merged.toCurrency = tc === null ? merged.toCurrency : tc;
    }
    if (patch.amount !== undefined) merged.amount = patch.amount;
    else if (!merged.currency) merged.amountKopecks = prev.amount;

    const built = buildRecurring(merged, {
      now: opts.now !== undefined ? opts.now : Date.now(),
      today: opts.today,
      id: prev.id,
      startDate: prev.startDate
    });
    if (!built.ok) return built;
    built.recurring.createdAt = prev.createdAt;
    const accErr = validateRecurringAccount(base, built.recurring, prev);
    if (accErr) return { ok: false, error: accErr };

    const recurring = base.recurring.slice();
    recurring[idx] = built.recurring;
    return {
      ok: true,
      data: composeData(base.transactions, recurring, base.budgets, base.goals, base.categories, base.accounts, base.plans, base.settings, extrasOf(base)),
      recurring: built.recurring
    };
  }

  function removeRecurring(data, id) {
    const base = normalizeData(data);
    const idx = base.recurring.findIndex(function (r) { return r.id === id; });
    if (idx === -1) return { ok: false, error: 'not_found' };
    const recurring = base.recurring.filter(function (r) { return r.id !== id; });
    return {
      ok: true,
      data: composeData(base.transactions, recurring, base.budgets, base.goals, base.categories, base.accounts, base.plans, base.settings, extrasOf(base))
    };
  }

  /**
   * Создаёт операции по активным шаблонам за даты с nextDate по today
   * включительно (даты раньше startDate не создаются). После создания операций
   * nextDate сдвигается на следующую дату — поэтому повторный вызов дублей не
   * делает, а удалённая пользователем операция не создаётся заново.
   * id операции = 'rec-<id шаблона>-<YYYY-MM-DD>'.
   */
  // 0.7.66: предел догона пропущенных месяцев регулярного шаблона за один запуск (было 240 = 20 лет;
  // 1200 = 100 лет — старый шаблон догоняется до сегодня за один запуск, итерации дешёвые).
  const MAX_RECURRING_CATCHUP_MONTHS = 1200;

  function applyRecurring(data, today, opts) {
    opts = opts || {};
    const base = normalizeData(data);
    const t = isValidDateStr(today) ? today : todayStr(opts.now);
    const now = opts.now !== undefined ? opts.now : Date.now();
    const existing = Object.create(null);
    for (let i = 0; i < base.transactions.length; i++) existing[base.transactions[i].id] = true;
    const transactions = base.transactions.slice();
    const recurring = [];
    const added = [];
    // 0.7.12: архивный счёт = пауза для его регулярных платежей (не создаём и не двигаем nextDate).
    const accList = listAccounts(base);
    const accById = Object.create(null);
    accList.forEach(function (a) { accById[a.id] = a; });
    const accArchived = function (id) {
      const a = accById[id || DEFAULT_ACCOUNT_ID];
      return !!(a && a.archived);
    };
    for (let r = 0; r < base.recurring.length; r++) {
      const tpl = base.recurring[r];
      const pausedByArchive = accArchived(tpl.accountId) || (tpl.type === 'transfer' && accArchived(tpl.toAccountId));
      const updated = {
        id: tpl.id, type: tpl.type, amount: tpl.amount, category: tpl.category, comment: tpl.comment,
        day: tpl.day, active: tpl.active, startDate: tpl.startDate, nextDate: tpl.nextDate, createdAt: tpl.createdAt
      };
      if (tpl.accountId) updated.accountId = tpl.accountId;
      if (tpl.type === 'transfer') {
        if (tpl.toAccountId) updated.toAccountId = tpl.toAccountId;
        // 0.7.34: сумма и валюта зачисления кросс-валютного перевода.
        if (tpl.toCurrency) updated.toCurrency = tpl.toCurrency;
        if (tpl.toAmount) updated.toAmount = tpl.toAmount;
      }
      // 0.7.32: валюта платежа переносится в шаблон и в создаваемые операции.
      if (tpl.currency) {
        updated.currency = tpl.currency;
        updated.fxAmount = tpl.fxAmount;
        updated.rate = tpl.rate;
      }
      if (tpl.tags && tpl.tags.length) updated.tags = tpl.tags.slice();
      if (tpl.active && !pausedByArchive) {
        const lower = (tpl.nextDate && tpl.nextDate > tpl.startDate) ? tpl.nextDate : tpl.startDate;
        const start = parseDateStr(tpl.nextDate || tpl.startDate);
        if (start) {
          let y = start.getFullYear();
          let m = start.getMonth() + 1;
          let advanced = false;
          for (let guard = 0; guard < MAX_RECURRING_CATCHUP_MONTHS; guard++) {
            const date = y + '-' + pad2(m) + '-' + pad2(Math.min(tpl.day, daysInMonth(y, m)));
            if (date > t) break;
            if (date >= lower) {
              const id = 'rec-' + tpl.id + '-' + date;
              if (!existing[id]) {
                existing[id] = true;
                const tx = { id, type: tpl.type, amount: tpl.amount, date, comment: tpl.comment, createdAt: now };
                if (tpl.type === 'transfer') {
                  if (tpl.toAccountId) tx.toAccountId = tpl.toAccountId;
                  // 0.7.34: зачисление кросс-валютного перевода.
                  if (tpl.toCurrency) tx.toCurrency = tpl.toCurrency;
                  if (tpl.toAmount) tx.toAmount = tpl.toAmount;
                } else {
                  tx.category = tpl.category || '';
                }
                if (tpl.accountId) tx.accountId = tpl.accountId;
                if (tpl.currency) {
                  tx.currency = tpl.currency;
                  tx.fxAmount = tpl.fxAmount;
                  tx.rate = tpl.rate;
                }
                if (tpl.type !== 'transfer' && tpl.tags && tpl.tags.length) tx.tags = tpl.tags.slice();
                transactions.push(tx);
                added.push(tx);
              }
            }
            advanced = true;
            m += 1;
            if (m > 12) { m = 1; y += 1; }
          }
          if (advanced) {
            updated.nextDate = y + '-' + pad2(m) + '-' + pad2(Math.min(tpl.day, daysInMonth(y, m)));
          }
        }
      }
      recurring.push(updated);
    }
    return {
      data: composeData(transactions, recurring, base.budgets, base.goals, base.categories, base.accounts, base.plans, base.settings, extrasOf(base)),
      added: added.length,
      transactions: added
    };
  }

  /**
   * Прогноз срабатываний активных регулярных шаблонов на окно [today; today+days].
   * Учитывает nextDate/startDate как нижнюю границу и обрезает день по числу дней
   * месяца (31 → 28/30). Возвращает { from, to, days, items, income, expense, net }.
   */
  function recurringForecast(data, today, opts) {
    opts = opts || {};
    const base = normalizeData(data);
    const from = isValidDateStr(today) ? today : todayStr(opts.now);
    let days = Number(opts.days);
    if (!Number.isFinite(days) || days < 0) days = 30;
    days = Math.floor(days);
    const to = addDaysStr(from, days);
    const items = [];
    // 0.7.12: прогноз согласован с applyRecurring — шаблоны с архивным счётом (источником или получателем) на паузе.
    const accMap = Object.create(null);
    listAccounts(base).forEach(function (a) { accMap[a.id] = a; });
    const accArchived = function (id) {
      const a = accMap[id || DEFAULT_ACCOUNT_ID];
      return !!(a && a.archived);
    };
    for (let r = 0; r < base.recurring.length; r++) {
      const tpl = base.recurring[r];
      if (!tpl.active) continue;
      if (accArchived(tpl.accountId) || (tpl.type === 'transfer' && accArchived(tpl.toAccountId))) continue;
      const lower = (tpl.nextDate && tpl.nextDate > tpl.startDate) ? tpl.nextDate : tpl.startDate;
      const d = parseDateStr(from);
      let y = d.getFullYear();
      let m = d.getMonth() + 1;
      for (let guard = 0; guard < 120; guard++) {
        const date = y + '-' + pad2(m) + '-' + pad2(Math.min(tpl.day, daysInMonth(y, m)));
        if (date > to) break;
        if (date >= from && date >= lower) {
          // 0.7.12: у пункта прогноза есть счёт-источник (нужен freeMoney),
          // у перевода нет категории (как у операции перевода).
          const item = {
            date, templateId: tpl.id, type: tpl.type, amount: tpl.amount,
            comment: tpl.comment, accountId: tpl.accountId || DEFAULT_ACCOUNT_ID
          };
          if (tpl.type === 'transfer') {
            item.toAccountId = tpl.toAccountId || '';
            if (tpl.toCurrency) item.toCurrency = tpl.toCurrency;
            if (tpl.toAmount) item.toAmount = tpl.toAmount;
          } else item.category = tpl.category || '';
          if (tpl.currency) {
            item.currency = tpl.currency;
            item.fxAmount = tpl.fxAmount;
          }
          items.push(item);
        }
        m += 1;
        if (m > 12) { m = 1; y += 1; }
      }
    }
    items.sort(function (a, b) {
      if (a.date !== b.date) return a.date < b.date ? -1 : 1;
      if (a.templateId !== b.templateId) return a.templateId < b.templateId ? -1 : 1;
      return 0;
    });
    let income = 0;
    let expense = 0;
    let transfers = 0;
    for (let i = 0; i < items.length; i++) {
      if (items[i].type === 'income') income += items[i].amount;
      else if (items[i].type === 'expense') expense += items[i].amount;
      else if (items[i].type === 'transfer') transfers += 1;
    }
    return { from, to, days, items, income, expense, transfers, net: income - expense };
  }

  // ============================ Бюджеты и цели: проверка и операции ============================

  /**
   * Проверяет и собирает бюджет. input: { category, limit | limitKopecks }.
   * opts: { now, id, createdAt }. Возвращает { ok: true, budget } или
   * { ok: false, error: 'type'|'category'|'amount' }.
   */
  function buildBudget(input, opts) {
    opts = opts || {};
    if (!input || typeof input !== 'object') return { ok: false, error: 'type' };
    let limit;
    if (input.limitKopecks !== undefined) {
      const k = input.limitKopecks;
      if (!Number.isSafeInteger(k) || k <= 0 || k > MAX_AMOUNT_KOPECKS) return { ok: false, error: 'amount' };
      limit = k;
    } else {
      limit = parseAmountToKopecks(input.limit);
      if (limit === null) return { ok: false, error: 'amount' };
    }
    const category = typeof input.category === 'string' ? input.category.trim() : '';
    if (!category || category.length > MAX_CATEGORY_LEN) return { ok: false, error: 'category' };
    const now = opts.now !== undefined ? opts.now : Date.now();
    const createdAt = opts.createdAt !== undefined ? opts.createdAt : now;
    const id = (opts.id !== undefined && String(opts.id).trim()) ? String(opts.id).trim() : generateId(now);
    return { ok: true, budget: { id, category, limit, createdAt } };
  }

  function addBudget(data, input, opts) {
    const built = buildBudget(input, opts);
    if (!built.ok) return built;
    const base = normalizeData(data);
    const list = base.budgets || [];
    const ck = built.budget.category.toLowerCase();
    if (list.some(function (b) { return b.category.toLowerCase() === ck; })) return { ok: false, error: 'duplicate' };
    const budgets = list.concat([built.budget]);
    return { ok: true, data: composeData(base.transactions, base.recurring, budgets, base.goals, base.categories, base.accounts, base.plans, base.settings, extrasOf(base)), budget: built.budget };
  }

  function editBudget(data, id, patch, opts) {
    opts = opts || {};
    const base = normalizeData(data);
    const list = base.budgets || [];
    const idx = list.findIndex(function (b) { return b.id === id; });
    if (idx === -1) return { ok: false, error: 'not_found' };
    if (!patch || typeof patch !== 'object') return { ok: false, error: 'type' };
    const prev = list[idx];
    const merged = {
      category: patch.category !== undefined ? patch.category : prev.category
    };
    if (patch.limit !== undefined) merged.limit = patch.limit;
    else if (patch.limitKopecks !== undefined) merged.limitKopecks = patch.limitKopecks;
    else merged.limitKopecks = prev.limit;
    const built = buildBudget(merged, {
      now: opts.now !== undefined ? opts.now : Date.now(),
      id: prev.id,
      createdAt: prev.createdAt
    });
    if (!built.ok) return built;
    const ck = built.budget.category.toLowerCase();
    if (list.some(function (b, i) { return i !== idx && b.category.toLowerCase() === ck; })) {
      return { ok: false, error: 'duplicate' };
    }
    const budgets = list.slice();
    budgets[idx] = built.budget;
    return { ok: true, data: composeData(base.transactions, base.recurring, budgets, base.goals, base.categories, base.accounts, base.plans, base.settings, extrasOf(base)), budget: built.budget };
  }

  function removeBudget(data, id) {
    const base = normalizeData(data);
    const list = base.budgets || [];
    if (!list.some(function (b) { return b.id === id; })) return { ok: false, error: 'not_found' };
    const budgets = list.filter(function (b) { return b.id !== id; });
    return { ok: true, data: composeData(base.transactions, base.recurring, budgets, base.goals, base.categories, base.accounts, base.plans, base.settings, extrasOf(base)) };
  }

  /** Накоплено в копейках: 0 допустим (в отличие от parseAmountToKopecks). */
  function parseSavedKopecks(input) {
    if (input.savedKopecks !== undefined) {
      const k = input.savedKopecks;
      return (Number.isSafeInteger(k) && k >= 0 && k <= MAX_AMOUNT_KOPECKS) ? k : null;
    }
    if (input.saved === undefined || input.saved === null) return 0;
    if (typeof input.saved === 'number') {
      if (!Number.isFinite(input.saved) || input.saved < 0) return null;
      if (input.saved === 0) return 0;
      return parseAmountToKopecks(input.saved);
    }
    if (typeof input.saved === 'string') {
      const s = input.saved.trim().replace(/[\u00A0\u202F]/g, ' ');
      if (!s) return null;
      if (/^0+(?:[.,]0{1,2})?$/.test(s)) return 0;
      return parseAmountToKopecks(s);
    }
    return null;
  }

  /**
   * Проверяет и собирает цель накопления.
   * input: { title, target | targetKopecks, saved? | savedKopecks?, deadline? }.
   * Возвращает { ok:true, goal } или { ok:false, error:'type'|'title'|'target'|'saved'|'deadline' }.
   */
  function buildGoal(input, opts) {
    opts = opts || {};
    if (!input || typeof input !== 'object') return { ok: false, error: 'type' };
    const title = typeof input.title === 'string' ? input.title.trim() : '';
    if (!title || title.length > MAX_GOAL_TITLE_LEN) return { ok: false, error: 'title' };
    let target;
    if (input.targetKopecks !== undefined) {
      const k = input.targetKopecks;
      if (!Number.isSafeInteger(k) || k <= 0 || k > MAX_AMOUNT_KOPECKS) return { ok: false, error: 'target' };
      target = k;
    } else {
      target = parseAmountToKopecks(input.target);
      if (target === null) return { ok: false, error: 'target' };
    }
    const saved = parseSavedKopecks(input);
    if (saved === null) return { ok: false, error: 'saved' };
    let deadline = '';
    if (input.deadline !== undefined && input.deadline !== null && input.deadline !== '') {
      if (typeof input.deadline !== 'string' || !isValidDateStr(input.deadline.trim())) return { ok: false, error: 'deadline' };
      deadline = input.deadline.trim();
    }
    const now = opts.now !== undefined ? opts.now : Date.now();
    const createdAt = opts.createdAt !== undefined ? opts.createdAt : now;
    const id = (opts.id !== undefined && String(opts.id).trim()) ? String(opts.id).trim() : generateId(now);
    return { ok: true, goal: { id, title, target, saved, deadline, createdAt } };
  }

  function addGoal(data, input, opts) {
    const built = buildGoal(input, opts);
    if (!built.ok) return built;
    const base = normalizeData(data);
    const goals = (base.goals || []).concat([built.goal]);
    return { ok: true, data: composeData(base.transactions, base.recurring, base.budgets, goals, base.categories, base.accounts, base.plans, base.settings, extrasOf(base)), goal: built.goal };
  }

  function editGoal(data, id, patch, opts) {
    opts = opts || {};
    const base = normalizeData(data);
    const list = base.goals || [];
    const idx = list.findIndex(function (g) { return g.id === id; });
    if (idx === -1) return { ok: false, error: 'not_found' };
    if (!patch || typeof patch !== 'object') return { ok: false, error: 'type' };
    const prev = list[idx];
    const merged = {
      title: patch.title !== undefined ? patch.title : prev.title,
      deadline: patch.deadline !== undefined ? patch.deadline : prev.deadline
    };
    if (patch.target !== undefined) merged.target = patch.target;
    else if (patch.targetKopecks !== undefined) merged.targetKopecks = patch.targetKopecks;
    else merged.targetKopecks = prev.target;
    if (patch.saved !== undefined) merged.saved = patch.saved;
    else if (patch.savedKopecks !== undefined) merged.savedKopecks = patch.savedKopecks;
    else merged.savedKopecks = prev.saved;
    const built = buildGoal(merged, {
      now: opts.now !== undefined ? opts.now : Date.now(),
      id: prev.id,
      createdAt: prev.createdAt
    });
    if (!built.ok) return built;
    const goals = list.slice();
    goals[idx] = built.goal;
    return { ok: true, data: composeData(base.transactions, base.recurring, base.budgets, goals, base.categories, base.accounts, base.plans, base.settings, extrasOf(base)), goal: built.goal };
  }

  function removeGoal(data, id) {
    const base = normalizeData(data);
    const list = base.goals || [];
    if (!list.some(function (g) { return g.id === id; })) return { ok: false, error: 'not_found' };
    const goals = list.filter(function (g) { return g.id !== id; });
    return { ok: true, data: composeData(base.transactions, base.recurring, base.budgets, goals, base.categories, base.accounts, base.plans, base.settings, extrasOf(base)) };
  }

  /** Пополняет цель на положительную сумму (рубли строкой/числом или amountKopecks в opts). */
  function contributeGoal(data, id, amount, opts) {
    opts = opts || {};
    const base = normalizeData(data);
    const list = base.goals || [];
    const idx = list.findIndex(function (g) { return g.id === id; });
    if (idx === -1) return { ok: false, error: 'not_found' };
    let add;
    if (opts.amountKopecks !== undefined) {
      const k = opts.amountKopecks;
      if (!Number.isSafeInteger(k) || k <= 0 || k > MAX_AMOUNT_KOPECKS) return { ok: false, error: 'amount' };
      add = k;
    } else {
      add = parseAmountToKopecks(amount);
      if (add === null) return { ok: false, error: 'amount' };
    }
    const prev = list[idx];
    if (prev.saved + add > MAX_AMOUNT_KOPECKS) return { ok: false, error: 'amount' };
    const goal = {
      id: prev.id, title: prev.title, target: prev.target,
      saved: prev.saved + add, deadline: prev.deadline, createdAt: prev.createdAt
    };
    const goals = list.slice();
    goals[idx] = goal;
    return { ok: true, data: composeData(base.transactions, base.recurring, base.budgets, goals, base.categories, base.accounts, base.plans, base.settings, extrasOf(base)), goal };
  }

  // ============================ Долги и кредиты (0.7.12) ============================

  /** Ставка в процентах годовых («12,5») → сотые процента (1250); пусто/0 → 0. */
  function parsePercentToBp(input) {
    if (input === undefined || input === null || input === '') return { ok: true, bp: 0 };
    if (typeof input === 'number') {
      if (!Number.isFinite(input) || input < 0 || input > 1000) return { ok: false, error: 'rate' };
      const bp = Math.round(input * 100);
      if (!Number.isSafeInteger(bp) || bp < 0 || bp > MAX_RATE_BP) return { ok: false, error: 'rate' };
      return { ok: true, bp: bp };
    }
    if (typeof input !== 'string') return { ok: false, error: 'rate' };
    const s = input.trim().replace(/[\u00A0\u202F\s]/g, '').replace(/%$/, '').replace(',', '.');
    if (!s) return { ok: true, bp: 0 };
    const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(s);
    if (!m) return { ok: false, error: 'rate' };
    const bp = Number(m[1]) * 100 + Number((m[2] || '').padEnd(2, '0'));
    if (!Number.isSafeInteger(bp) || bp < 0 || bp > MAX_RATE_BP) return { ok: false, error: 'rate' };
    return { ok: true, bp: bp };
  }

  /** Уже выплачено по долгу: 0 допустим (аналог parseSavedKopecks для поля paid). */
  function parsePaidKopecks(input) {
    if (input.paidKopecks !== undefined) {
      const k = input.paidKopecks;
      return (Number.isSafeInteger(k) && k >= 0 && k <= MAX_AMOUNT_KOPECKS) ? k : null;
    }
    const raw = input.paid;
    if (raw === undefined || raw === null || raw === '') return 0;
    if (typeof raw === 'number') {
      if (!Number.isFinite(raw) || raw < 0) return null;
      if (raw === 0) return 0;
      return parseAmountToKopecks(raw);
    }
    if (typeof raw === 'string') {
      const s = raw.trim().replace(/[\u00A0\u202F]/g, ' ');
      if (!s) return 0;
      if (/^0+(?:[.,]0{1,2})?$/.test(s)) return 0;
      return parseAmountToKopecks(s);
    }
    return null;
  }

  /**
   * Проверяет и собирает долг/кредит (0.7.12).
   * input: { title, direction: 'owe'|'lend', principal | principalKopecks, paid? | paidKopecks?,
   *          date?, dueDate?, rate? (строка/число) | rateBp?, monthlyPayment? | monthlyPaymentKopecks?,
   *          paymentDay?, note? }.
   * Возвращает { ok:true, debt } или { ok:false, error }.
   */
  const MAX_DEBT_SCHEDULE_ENTRIES = 120;

  /**
   * 0.7.58: разбор текста своего расписания платежей по долгу: строки
   * «дата сумма» (дата ДД.ММ.ГГГГ или ГГГГ-ММ-ДД, сумма как 1 234,56).
   * Пустой текст → { ok:true, schedule: [] }; ошибка 'schedule' — битая строка
   * или больше MAX_DEBT_SCHEDULE_ENTRIES.
   */
  function parseDebtScheduleText(text) {
    if (text === undefined || text === null) return { ok: true, schedule: [] };
    if (typeof text !== 'string') return { ok: false, error: 'schedule' };
    const lines = text.split(/\r?\n/).map(function (s) { return s.trim(); }).filter(function (s) { return !!s; });
    if (!lines.length) return { ok: true, schedule: [] };
    if (lines.length > MAX_DEBT_SCHEDULE_ENTRIES) return { ok: false, error: 'schedule' };
    const out = [];
    for (let i = 0; i < lines.length; i++) {
      let date = '';
      let amountRaw = '';
      const m = /^(\d{2})\.(\d{2})\.(\d{4})\s+(.+)$/.exec(lines[i]);
      if (m) {
        date = m[3] + '-' + m[2] + '-' + m[1];
        amountRaw = m[4].trim();
      } else {
        const m2 = /^(\d{4}-\d{2}-\d{2})\s+(.+)$/.exec(lines[i]);
        if (!m2) return { ok: false, error: 'schedule' };
        date = m2[1];
        amountRaw = m2[2].trim();
      }
      if (!isValidDateStr(date)) return { ok: false, error: 'schedule' };
      const k = parseAmountToKopecks(amountRaw);
      if (k === null) return { ok: false, error: 'schedule' };
      out.push({ date: date, amount: k });
    }
    out.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
    return { ok: true, schedule: out };
  }

  function buildDebt(input, opts) {
    opts = opts || {};
    if (!input || typeof input !== 'object') return { ok: false, error: 'type' };
    const title = typeof input.title === 'string' ? input.title.trim().replace(/\s+/g, ' ') : '';
    if (!title || title.length > MAX_DEBT_TITLE_LEN) return { ok: false, error: 'title' };
    const direction = input.direction;
    if (direction !== 'owe' && direction !== 'lend') return { ok: false, error: 'direction' };
    // 0.7.56: долг в валюте — валюта, сумма в валюте и курс к рублю; сумма долга в рублях считается по курсу.
    let curCode = '';
    const curRaw = (typeof input.currency === 'string') ? input.currency.trim().toUpperCase() : '';
    if (curRaw && curRaw !== BASE_CURRENCY) {
      if (!isKnownCurrency(curRaw)) return { ok: false, error: 'currency' };
      curCode = curRaw;
    }
    let fxAmount = 0;
    let fxRate = 0;
    let principal;
    if (curCode) {
      if (input.fxAmountKopecks !== undefined) {
        const k = input.fxAmountKopecks;
        if (!Number.isSafeInteger(k) || k <= 0 || k > MAX_AMOUNT_KOPECKS) return { ok: false, error: 'fxAmount' };
        fxAmount = k;
      } else {
        fxAmount = parseAmountToKopecks(input.fxAmount);
        if (fxAmount === null) return { ok: false, error: 'fxAmount' };
      }
      if (input.fxRateScaled !== undefined) {
        const sr = input.fxRateScaled;
        if (!Number.isSafeInteger(sr) || sr <= 0 || sr > MAX_RATE) return { ok: false, error: 'fxRate' };
        fxRate = sr;
      } else {
        const rt = parseRateInput(input.fxRate);
        if (!rt.ok) return { ok: false, error: 'fxRate' };
        fxRate = rt.rate;
      }
      principal = convertFx(fxAmount, fxRate);
      if (principal === null || principal <= 0) return { ok: false, error: 'fxAmount' };
    } else if (input.principalKopecks !== undefined) {
      const k = input.principalKopecks;
      if (!Number.isSafeInteger(k) || k <= 0 || k > MAX_AMOUNT_KOPECKS) return { ok: false, error: 'principal' };
      principal = k;
    } else {
      principal = parseAmountToKopecks(input.principal);
      if (principal === null) return { ok: false, error: 'principal' };
    }
    const paid = parsePaidKopecks(input);
    if (paid === null) return { ok: false, error: 'paid' };
    if (paid > principal) return { ok: false, error: 'paid' };
    // 0.7.17: прощённая часть (ставится только forgiveDebt, в форме не вводится).
    let forgiven = 0;
    if (input.forgivenKopecks !== undefined && input.forgivenKopecks !== null) {
      if (!Number.isSafeInteger(input.forgivenKopecks) || input.forgivenKopecks < 0) return { ok: false, error: 'forgiven' };
      forgiven = input.forgivenKopecks;
    }
    if (paid + forgiven > principal) return { ok: false, error: 'principal' };
    const now = opts.now !== undefined ? opts.now : Date.now();
    const today = opts.today !== undefined ? opts.today : todayStr(now);
    let date = today;
    if (input.date !== undefined && input.date !== null && input.date !== '') {
      if (typeof input.date !== 'string' || !isValidDateStr(input.date.trim())) return { ok: false, error: 'date' };
      date = input.date.trim();
    }
    let dueDate = '';
    if (input.dueDate !== undefined && input.dueDate !== null && input.dueDate !== '') {
      if (typeof input.dueDate !== 'string' || !isValidDateStr(input.dueDate.trim())) return { ok: false, error: 'dueDate' };
      dueDate = input.dueDate.trim();
      if (dueDate < date) return { ok: false, error: 'dueDate' };
    }
    let rateBp = 0;
    if (input.rateBp !== undefined) {
      const bp = input.rateBp;
      if (!Number.isSafeInteger(bp) || bp < 0 || bp > MAX_RATE_BP) return { ok: false, error: 'rate' };
      rateBp = bp;
    } else {
      const r = parsePercentToBp(input.rate);
      if (!r.ok) return { ok: false, error: 'rate' };
      rateBp = r.bp;
    }
    let monthlyPayment = 0;
    if (input.monthlyPaymentKopecks !== undefined) {
      const k = input.monthlyPaymentKopecks;
      if (k === 0 || k === null || k === undefined || k === '') monthlyPayment = 0;
      else if (!Number.isSafeInteger(k) || k < 0 || k > MAX_AMOUNT_KOPECKS) return { ok: false, error: 'monthlyPayment' };
      else monthlyPayment = k;
    } else {
      const raw = input.monthlyPayment;
      if (raw === undefined || raw === null || raw === '') monthlyPayment = 0;
      else if (typeof raw === 'number' && raw === 0) monthlyPayment = 0;
      else if (typeof raw === 'string' && /^0+(?:[.,]0{1,2})?$/.test(raw.trim())) monthlyPayment = 0;
      else {
        const k = parseAmountToKopecks(raw);
        if (k === null) return { ok: false, error: 'monthlyPayment' };
        monthlyPayment = k;
      }
    }
    let paymentDay = 0;
    const pdRaw = input.paymentDay;
    // 0.7.12: 0 / '0' — «дня платежа нет» (частичный editDebt подставляет prev.paymentDay || 0).
    if (pdRaw !== undefined && pdRaw !== null && pdRaw !== '' && pdRaw !== 0 && pdRaw !== '0') {
      const pd = Number(pdRaw);
      if (!Number.isInteger(pd) || pd < 1 || pd > 31) return { ok: false, error: 'paymentDay' };
      paymentDay = pd;
    }
    if (monthlyPayment > 0 && paymentDay === 0) return { ok: false, error: 'paymentDay' };
    if (monthlyPayment === 0 && paymentDay > 0) return { ok: false, error: 'monthlyPayment' };
    // 0.7.58: своё расписание платежей (строка с датами/суммами или массив { date, amount }).
    let schedule = [];
    if (input.schedule !== undefined && input.schedule !== null) {
      if (typeof input.schedule === 'string') {
        const ps = parseDebtScheduleText(input.schedule);
        if (!ps.ok) return ps;
        schedule = ps.schedule;
      } else if (Array.isArray(input.schedule)) {
        if (input.schedule.length > MAX_DEBT_SCHEDULE_ENTRIES) return { ok: false, error: 'schedule' };
        for (let i = 0; i < input.schedule.length; i++) {
          const e = input.schedule[i];
          if (!e || typeof e !== 'object' || !isValidDateStr(e.date)) return { ok: false, error: 'schedule' };
          const k = (e.amountKopecks !== undefined) ? e.amountKopecks : parseAmountToKopecks(e.amount);
          if (!Number.isSafeInteger(k) || k <= 0 || k > MAX_AMOUNT_KOPECKS) return { ok: false, error: 'schedule' };
          schedule.push({ date: e.date, amount: k });
        }
        schedule.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
      } else return { ok: false, error: 'schedule' };
    }
    if (schedule.length && (monthlyPayment > 0 || paymentDay > 0)) return { ok: false, error: 'schedule' };
    // 0.7.59: начисление процентов (аннуитет) — требует ставку, ежемесячный платёж и день платежа.
    let annuity = false;
    if (input.annuity !== undefined) {
      if (typeof input.annuity === 'boolean') annuity = input.annuity;
      else if (input.annuity === 1 || input.annuity === '1' || input.annuity === 'true' || input.annuity === 'on') annuity = true;
      else if (input.annuity === 0 || input.annuity === '0' || input.annuity === 'false' || input.annuity === '' || input.annuity === null) annuity = false;
      else return { ok: false, error: 'annuity' };
    }
    if (annuity && schedule.length) return { ok: false, error: 'schedule' };
    if (annuity && (!rateBp || !monthlyPayment || !paymentDay)) return { ok: false, error: 'annuity' };
    let interestPaid = 0;
    if (annuity && input.interestPaidKopecks !== undefined && input.interestPaidKopecks !== null) {
      if (!Number.isSafeInteger(input.interestPaidKopecks) || input.interestPaidKopecks < 0 || input.interestPaidKopecks > MAX_AMOUNT_KOPECKS) return { ok: false, error: 'type' };
      interestPaid = input.interestPaidKopecks;
    }
    let paymentsMade = 0;
    if (annuity && input.paymentsMade !== undefined && input.paymentsMade !== null) {
      if (!Number.isInteger(input.paymentsMade) || input.paymentsMade < 0 || input.paymentsMade > 100000) return { ok: false, error: 'type' };
      paymentsMade = input.paymentsMade;
    }
    const note = typeof input.note === 'string' ? input.note.trim() : '';
    if (note.length > MAX_COMMENT_LEN) return { ok: false, error: 'note' };
    const createdAt = opts.createdAt !== undefined ? opts.createdAt : now;
    const id = (opts.id !== undefined && String(opts.id).trim()) ? String(opts.id).trim() : generateId(now);
    const debt = { id, title, direction, principal, paid, date, createdAt };
    if (forgiven) debt.forgiven = forgiven;
    if (dueDate) debt.dueDate = dueDate;
    if (rateBp) debt.rateBp = rateBp;
    if (monthlyPayment) { debt.monthlyPayment = monthlyPayment; debt.paymentDay = paymentDay; }
    if (schedule.length) debt.schedule = schedule;
    if (annuity) {
      debt.annuity = true;
      if (interestPaid) debt.interestPaid = interestPaid;
      if (paymentsMade) debt.paymentsMade = paymentsMade;
    }
    if (curCode) { debt.currency = curCode; debt.fxAmount = fxAmount; debt.rate = fxRate; }
    if (note) debt.note = note;
    return { ok: true, debt };
  }

  /**
   * Добавляет долг (0.7.12). Если input.moneyFlow === 'now' («деньги переходят
   * сейчас», по умолчанию для «Мне должны»), сразу создаётся операция со счёта
   * (input.accountId, по умолчанию «Основной»): «Дал в долг: …» — расход,
   * «Занял: …» — доход, категория «Другое», дата — дата долга.
   * Возвращает { ok, data, debt, tx (null, если операция не создавалась) }.
   */
  function addDebt(data, input, opts) {
    opts = opts || {};
    const base = normalizeData(data);
    const list = base.debts || [];
    if (list.length >= MAX_DEBTS) return { ok: false, error: 'limit' };
    const built = buildDebt(input, opts);
    if (!built.ok) return built;
    let baseAfter = base;
    let tx = null;
    if (input.moneyFlow === 'now') {
      // 0.7.12: «деньги переходят сейчас» — долг новый, «уже выплачено» должно быть 0
      // (иначе счёт и долг расходятся: возвраты/платежи вносятся после создания).
      // 0.7.19: прощённая часть в новом долге тоже запрещена — иначе операция и остаток разойдутся.
      if (built.debt.paid > 0 || (built.debt.forgiven || 0) > 0) return { ok: false, error: 'paid' };
      const lend = built.debt.direction === 'lend';
      const txInput = {
        type: lend ? 'expense' : 'income',
        amountKopecks: built.debt.principal,
        category: 'Другое',
        date: built.debt.date,
        comment: (lend ? 'Дал в долг: ' : 'Занял: ') + built.debt.title
      };
      const accRaw = input.accountId;
      const accId = (accRaw === undefined || accRaw === null) ? '' : String(accRaw).trim();
      if (accId && !validAccountId(accId)) return { ok: false, error: 'account' };
      if (accId && accId !== DEFAULT_ACCOUNT_ID) txInput.accountId = accId;
      const addRes = addTransaction(base, txInput, { now: opts.now !== undefined ? opts.now : Date.now() });
      if (!addRes.ok) return addRes;
      baseAfter = addRes.data;
      tx = addRes.tx;
    }
    const debts = (baseAfter.debts || []).concat([built.debt]);
    return { ok: true, data: withExtras(baseAfter, { debts: debts }), debt: built.debt, tx: tx };
  }

  function editDebt(data, id, patch, opts) {
    opts = opts || {};
    const base = normalizeData(data);
    const list = base.debts || [];
    const idx = list.findIndex(function (d) { return d.id === id; });
    if (idx === -1) return { ok: false, error: 'not_found' };
    if (!patch || typeof patch !== 'object') return { ok: false, error: 'type' };
    const prev = list[idx];
    const merged = {
      title: patch.title !== undefined ? patch.title : prev.title,
      direction: patch.direction !== undefined ? patch.direction : prev.direction,
      // 0.7.12: пустая/пробельная/null дата в правке не подменяется сегодняшней — остаётся прежняя.
      date: (patch.date === undefined || patch.date === null ||
        (typeof patch.date === 'string' && patch.date.trim() === '')) ? prev.date : patch.date,
      dueDate: patch.dueDate !== undefined ? patch.dueDate : (prev.dueDate || ''),
      note: patch.note !== undefined ? patch.note : (prev.note || '')
    };
    if (patch.principal !== undefined) merged.principal = patch.principal;
    else if (patch.principalKopecks !== undefined) merged.principalKopecks = patch.principalKopecks;
    else merged.principalKopecks = prev.principal;
    if (patch.paid !== undefined) merged.paid = patch.paid;
    else if (patch.paidKopecks !== undefined) merged.paidKopecks = patch.paidKopecks;
    else merged.paidKopecks = prev.paid;
    // 0.7.17: прощённая часть сохраняется при правке (сумма долга не может стать меньше выплаченного и прощённого).
    if (patch.forgivenKopecks !== undefined) merged.forgivenKopecks = patch.forgivenKopecks;
    else merged.forgivenKopecks = prev.forgiven || 0;
    if (patch.rateBp !== undefined) merged.rateBp = patch.rateBp;
    else if (patch.rate !== undefined) merged.rate = patch.rate;
    else merged.rateBp = prev.rateBp || 0;
    if (patch.monthlyPayment !== undefined) merged.monthlyPayment = patch.monthlyPayment;
    else if (patch.monthlyPaymentKopecks !== undefined) merged.monthlyPaymentKopecks = patch.monthlyPaymentKopecks;
    else merged.monthlyPaymentKopecks = prev.monthlyPayment || 0;
    if (patch.paymentDay !== undefined) merged.paymentDay = patch.paymentDay;
    else merged.paymentDay = prev.paymentDay || 0;
    // 0.7.56: валюта долга — смена/снятие валюты; при той же валюте тройка наследуется.
    const prevCur = prev.currency || '';
    const nextCurRaw = patch.currency !== undefined
      ? (typeof patch.currency === 'string' ? patch.currency.trim().toUpperCase() : '')
      : prevCur;
    const nextCur = nextCurRaw === BASE_CURRENCY ? '' : nextCurRaw;
    merged.currency = nextCur;
    if (patch.fxAmount !== undefined) merged.fxAmount = patch.fxAmount;
    else if (patch.fxAmountKopecks !== undefined) merged.fxAmountKopecks = patch.fxAmountKopecks;
    else if (nextCur && nextCur === prevCur) merged.fxAmountKopecks = prev.fxAmount;
    if (patch.fxRate !== undefined) merged.fxRate = patch.fxRate;
    else if (nextCur && nextCur === prevCur) merged.fxRateScaled = prev.rate;
    // 0.7.58: своё расписание платежей — правка/снятие; иначе наследуется.
    if (patch.schedule !== undefined) merged.schedule = patch.schedule;
    else merged.schedule = prev.schedule || [];
    // 0.7.59: аннуитет — флаг и его счётчики наследуются при правке, если не заданы.
    if (patch.annuity !== undefined) merged.annuity = patch.annuity;
    else merged.annuity = prev.annuity || false;
    if (patch.interestPaidKopecks !== undefined) merged.interestPaidKopecks = patch.interestPaidKopecks;
    else merged.interestPaidKopecks = prev.interestPaid || 0;
    if (patch.paymentsMade !== undefined) merged.paymentsMade = patch.paymentsMade;
    else merged.paymentsMade = prev.paymentsMade || 0;
    const built = buildDebt(merged, {
      now: opts.now !== undefined ? opts.now : Date.now(),
      today: opts.today,
      id: prev.id,
      createdAt: prev.createdAt
    });
    if (!built.ok) return built;
    const debts = list.slice();
    debts[idx] = built.debt;
    return { ok: true, data: withExtras(base, { debts: debts }), debt: built.debt };
  }

  function removeDebt(data, id) {
    const base = normalizeData(data);
    const list = base.debts || [];
    if (!list.some(function (d) { return d.id === id; })) return { ok: false, error: 'not_found' };
    const debts = list.filter(function (d) { return d.id !== id; });
    return { ok: true, data: withExtras(base, { debts: debts }) };
  }

  /**
   * Платёж по долгу (0.7.12): частичное погашение. Создаёт обычную операцию
   * («Платёж по долгу: …» — расход «Другое»; «Возврат долга: …» — доход
   * «Возврат») и увеличивает выплаченное. Сумма больше остатка — ошибка 'overpay'.
   * input: { amount | amountKopecks, date?, accountId?, comment? }.
   */
  function addDebtPayment(data, id, input, opts) {
    input = input || {};
    opts = opts || {};
    const base = normalizeData(data);
    const list = base.debts || [];
    const idx = list.findIndex(function (d) { return d.id === id; });
    if (idx === -1) return { ok: false, error: 'not_found' };
    const prev = list[idx];
    let amount;
    if (input.amountKopecks !== undefined) {
      const k = input.amountKopecks;
      if (!Number.isSafeInteger(k) || k <= 0 || k > MAX_AMOUNT_KOPECKS) return { ok: false, error: 'amount' };
      amount = k;
    } else {
      amount = parseAmountToKopecks(input.amount);
      if (amount === null) return { ok: false, error: 'amount' };
    }
    // 0.7.17: остаток считается с учётом прощённой части; закрытый (в т.ч. прощённый) долг не платится.
    const left = prev.principal - prev.paid - (prev.forgiven || 0);
    if (left <= 0) return { ok: false, error: 'closed' };
    // 0.7.59: у аннуитета платёж сначала покрывает проценты за месяц, остальное — основной долг.
    const isAnnuity = !!(prev.annuity && prev.rateBp > 0 && prev.monthlyPayment > 0);
    let interest = 0;
    if (isAnnuity) {
      const monthInterest = Math.round(left * prev.rateBp / 120000);
      if (input.interestKopecks !== undefined && input.interestKopecks !== null) {
        const ik = input.interestKopecks;
        if (!Number.isSafeInteger(ik) || ik < 0 || ik > MAX_AMOUNT_KOPECKS) return { ok: false, error: 'interest' };
        interest = ik;
      } else {
        interest = monthInterest;
      }
      if (amount <= interest) return { ok: false, error: 'interest' };
      if (amount > left + interest) return { ok: false, error: 'overpay' };
    } else if (amount > left) return { ok: false, error: 'overpay' };
    const now = opts.now !== undefined ? opts.now : Date.now();
    const today = opts.today !== undefined ? opts.today : todayStr(now);
    let date = today;
    if (input.date !== undefined && input.date !== null && input.date !== '') {
      if (typeof input.date !== 'string' || !isValidDateStr(input.date.trim())) return { ok: false, error: 'date' };
      date = input.date.trim();
    }
    // 0.7.12: платёж не может быть раньше даты возникновения долга.
    if (date < prev.date) return { ok: false, error: 'date' };
    let comment = typeof input.comment === 'string' ? input.comment.trim() : '';
    if (comment.length > MAX_COMMENT_LEN) return { ok: false, error: 'comment' };
    if (!comment) comment = (prev.direction === 'owe' ? 'Платёж по долгу: ' : 'Возврат долга: ') + prev.title;
    const txInput = {
      type: prev.direction === 'owe' ? 'expense' : 'income',
      amountKopecks: amount,
      // Возврат долга — доход «Возврат» (стандартная категория), платёж — расход «Другое».
      category: prev.direction === 'owe' ? 'Другое' : 'Возврат',
      date: date, comment: comment
    };
    if (input.accountId !== undefined && input.accountId !== null && input.accountId !== '') {
      const s = String(input.accountId).trim();
      if (!validAccountId(s)) return { ok: false, error: 'account' };
      if (s !== DEFAULT_ACCOUNT_ID) txInput.accountId = s;
    }
    const addRes = addTransaction(base, txInput, { now: now });
    if (!addRes.ok) return addRes;
    let debt;
    if (isAnnuity) {
      const principalPart = Math.min(left, amount - interest);
      const next = { paid: prev.paid + principalPart, interestPaid: (prev.interestPaid || 0) + interest, paymentsMade: (prev.paymentsMade || 0) + 1 };
      debt = Object.assign({}, prev, next);
    } else {
      debt = Object.assign({}, prev, { paid: prev.paid + amount });
    }
    const debts = list.slice();
    debts[idx] = debt;
    return { ok: true, data: withExtras(addRes.data, { debts: debts }), debt: debt, tx: addRes.tx, interest: interest };
  }

  /**
   * Простить остаток долга (0.7.17, как Forgive в Wallet и «Простить» в Solvory):
   * непогашенный остаток списывается без операции и без изменения баланса счетов,
   * долг закрывается и остаётся в списке (внизу, как закрытый). Возвращает
   * { ok, data, debt, forgiven } — forgiven: списанная сумма в копейках.
   */
  function forgiveDebt(data, id) {
    const base = normalizeData(data);
    const list = base.debts || [];
    const idx = list.findIndex(function (d) { return d.id === id; });
    if (idx === -1) return { ok: false, error: 'not_found' };
    const prev = list[idx];
    const prevForgiven = prev.forgiven || 0;
    const left = prev.principal - prev.paid - prevForgiven;
    if (left <= 0) return { ok: false, error: 'closed' };
    const debt = Object.assign({}, prev, { forgiven: prevForgiven + left });
    const debts = list.slice();
    debts[idx] = debt;
    return { ok: true, data: withExtras(base, { debts: debts }), debt: debt, forgiven: left };
  }

  /**
   * Подстановка платежа по долгу (0.7.19): без preset — весь остаток и сегодня;
   * из строки графика — сумма (не больше остатка) и дата (не раньше даты долга,
   * корректная), иначе сегодня. Возвращает { amountKopecks, date }.
   */
  function debtPaymentPreset(st, debt, preset, today) {
    const left = (st && Number.isSafeInteger(st.left) && st.left > 0) ? st.left : 0;
    const isAnnuity = !!(st && st.annuity);
    // 0.7.59: у аннуитета платёж включает проценты за месяц от текущего остатка.
    const monthInterest = (isAnnuity && left > 0) ? Math.round(left * (st.rateBp || 0) / 120000) : 0;
    let interestKopecks = monthInterest;
    // 0.7.20: у закрытого долга (остаток 0) сумма всегда 0 — preset не может превысить остаток.
    let amountKopecks = 0;
    if (left > 0) {
      amountKopecks = left + (isAnnuity ? monthInterest : 0);
      if (preset && Number.isSafeInteger(preset.amountKopecks) && preset.amountKopecks > 0) {
        amountKopecks = Math.min(preset.amountKopecks, left + (isAnnuity ? monthInterest : 0));
      }
      if (isAnnuity && preset && Number.isSafeInteger(preset.interestKopecks) && preset.interestKopecks >= 0) {
        interestKopecks = Math.min(preset.interestKopecks, left + monthInterest);
      }
    }
    let date = (typeof today === 'string' && isValidDateStr(today)) ? today : todayStr();
    // 0.7.20: для долга с датой в будущем платёж не раньше даты долга.
    if (debt && typeof debt.date === 'string' && isValidDateStr(debt.date) && date < debt.date) date = debt.date;
    if (preset && typeof preset.date === 'string' && isValidDateStr(preset.date) && (!debt || !debt.date || preset.date >= debt.date)) {
      date = preset.date;
    }
    if (isAnnuity) return { amountKopecks: amountKopecks, interestKopecks: interestKopecks, date: date };
    return { amountKopecks: amountKopecks, date: date };
  }

  /**
   * Статусы долгов на дату today: [{ id, title, direction, principal, paid,
   * forgiven, left, share, done, date, dueDate, daysLeft, overdue, rateBp,
   * monthlyPayment, paymentDay, note, nextPayment: { date, days } | null,
   * schedule: [{ date, amount, days }] (0.7.18: график платежей до закрытия,
   * не больше 600 платежей; последний — остаток), payoffDate }].
   */
  function debtStatus(data, today) {
    const base = normalizeData(data);
    const debts = base.debts || [];
    if (!debts.length) return [];
    const t = isValidDateStr(today) ? today : todayStr();
    const td = parseDateStr(t);
    return debts.map(function (d) {
      const forgiven = d.forgiven || 0;
      const left = Math.max(0, d.principal - d.paid - forgiven);
      const share = d.principal > 0 ? Math.min(1, (d.paid + forgiven) / d.principal) : 0;
      const done = (d.paid + forgiven) >= d.principal;
      let daysLeft = null;
      let overdue = false;
      if (d.dueDate) {
        const dd = parseDateStr(d.dueDate);
        if (dd && td) {
          daysLeft = Math.max(0, Math.round((dd.getTime() - td.getTime()) / 86400000));
          overdue = !done && d.dueDate < t;
        }
      }
      // 0.7.18–0.7.19: якорный график платежей — день paymentDay каждый месяц от даты долга;
      // равные суммы monthlyPayment (последний — остаток). Уже покрытые платежи
      // (floor(paid / monthlyPayment)) сдвигают начало; просроченные строки остаются
      // в графике с days < 0; частичный платёж строку не стирает (0.7.19).
      const schedule = [];
      let payoffDate = '';
      // 0.7.59: аннуитет — проценты на остаток (ставка/12), платёж сначала покрывает
      // проценты, остаток идёт в основной долг; число сделанных платежей сдвигает график.
      let interestTotal = 0;
      let annuityInsufficient = false;
      if (!done && d.annuity && d.rateBp > 0 && d.monthlyPayment > 0 && d.paymentDay > 0 && td && left > 0) {
        const sd = parseDateStr(d.date);
        let y = sd ? sd.getFullYear() : td.getFullYear();
        let m = sd ? (sd.getMonth() + 1) : (td.getMonth() + 1);
        let firstY = y;
        let firstM = m;
        for (let guard = 0; guard < 4; guard++) {
          const ds0 = y + '-' + pad2(m) + '-' + pad2(Math.min(d.paymentDay, daysInMonth(y, m)));
          if (ds0 >= d.date) { firstY = y; firstM = m; break; }
          m += 1;
          if (m > 12) { m = 1; y += 1; }
        }
        const made = d.paymentsMade || 0;
        const totalM = (firstM - 1) + made;
        y = firstY + Math.floor(totalM / 12);
        m = (totalM % 12) + 1;
        const i = d.rateBp / 120000;
        let balance = left;
        for (let k = 0; k < MAX_DEBT_SCHEDULE && balance > 0; k++) {
          if (y > 9999) break;
          const ds = y + '-' + pad2(m) + '-' + pad2(Math.min(d.paymentDay, daysInMonth(y, m)));
          const interest = Math.round(balance * i);
          let principalPart = d.monthlyPayment - interest;
          if (principalPart <= 0) { annuityInsufficient = true; interestTotal = 0; schedule.length = 0; break; }
          if (principalPart > balance) principalPart = balance;
          const amount = principalPart + interest;
          const nd = parseDateStr(ds);
          schedule.push({ date: ds, amount: amount, interest: interest, principal: principalPart, days: nd ? Math.round((nd.getTime() - td.getTime()) / 86400000) : 0 });
          interestTotal += interest;
          balance -= principalPart;
          m += 1;
          if (m > 12) { m = 1; y += 1; }
        }
        if (!annuityInsufficient && balance === 0 && schedule.length) payoffDate = schedule[schedule.length - 1].date;
      } else if (!done && Array.isArray(d.schedule) && d.schedule.length && td && left > 0) {
        let rest = left;
        for (let i = 0; i < d.schedule.length && rest > 0; i++) {
          const e = d.schedule[i];
          const amount = Math.min(e.amount, rest);
          const nd = parseDateStr(e.date);
          schedule.push({ date: e.date, amount: amount, days: nd ? Math.round((nd.getTime() - td.getTime()) / 86400000) : 0 });
          rest -= amount;
        }
        if (rest === 0 && schedule.length) payoffDate = schedule[schedule.length - 1].date;
      } else if (!done && d.monthlyPayment > 0 && d.paymentDay > 0 && td && left > 0) {
        const sd = parseDateStr(d.date);
        let y = sd ? sd.getFullYear() : td.getFullYear();
        let m = sd ? (sd.getMonth() + 1) : (td.getMonth() + 1);
        let firstY = y;
        let firstM = m;
        for (let guard = 0; guard < 4; guard++) {
          const ds0 = y + '-' + pad2(m) + '-' + pad2(Math.min(d.paymentDay, daysInMonth(y, m)));
          if (ds0 >= d.date) { firstY = y; firstM = m; break; }
          m += 1;
          if (m > 12) { m = 1; y += 1; }
        }
        const covered = Math.floor(d.paid / d.monthlyPayment);
        const totalM = (firstM - 1) + covered;
        y = firstY + Math.floor(totalM / 12);
        m = (totalM % 12) + 1;
        let rest = left;
        for (let i = 0; i < MAX_DEBT_SCHEDULE && rest > 0; i++) {
          if (y > 9999) break; // даты за 9999 годом не строим
          const ds = y + '-' + pad2(m) + '-' + pad2(Math.min(d.paymentDay, daysInMonth(y, m)));
          const amount = Math.min(d.monthlyPayment, rest);
          const nd = parseDateStr(ds);
          schedule.push({ date: ds, amount: amount, days: nd ? Math.round((nd.getTime() - td.getTime()) / 86400000) : 0 });
          rest -= amount;
          m += 1;
          if (m > 12) { m = 1; y += 1; }
        }
        if (rest === 0 && schedule.length) payoffDate = schedule[schedule.length - 1].date;
      }
      const nextPayment = schedule.length ? { date: schedule[0].date, days: schedule[0].days } : null;
      // 0.7.56: валюта долга — сумма и остаток в валюте (пересчёт из рублей по курсу долга).
      const leftFx = (d.currency && d.rate) ? convertRubToCurrency(left, d.rate) : null;
      return {
        id: d.id, title: d.title, direction: d.direction, principal: d.principal, paid: d.paid,
        forgiven: forgiven, left: left, share: share, done: done, date: d.date, dueDate: d.dueDate || '',
        daysLeft: daysLeft, overdue: overdue, rateBp: d.rateBp || 0,
        monthlyPayment: d.monthlyPayment || 0, paymentDay: d.paymentDay || 0,
        currency: d.currency || '', fxAmount: d.fxAmount || 0, rate: d.rate || 0, leftFx: leftFx,
        annuity: !!d.annuity, interestPaid: d.interestPaid || 0, paymentsMade: d.paymentsMade || 0,
        interestTotal: interestTotal, annuityInsufficient: annuityInsufficient,
        note: d.note || '', nextPayment: nextPayment, schedule: schedule, payoffDate: payoffDate
      };
    });
  }

  /**
   * Сводка долгов на дату today: { items: debtStatus(), owe, lend, reminders }.
   * Итоги owe/lend — остатки по незакрытым долгам. Напоминания: просроченный
   * срок (kind 'overdue'), срок в ближайшие 7 дней ('due'), ежемесячный платёж
   * в ближайшие 7 дней ('payment'), сортировка по дням, затем по дате.
   */
  function debtSummary(data, today) {
    const items = debtStatus(data, today);
    let owe = 0;
    let lend = 0;
    const reminders = [];
    items.forEach(function (it) {
      if (it.done) return;
      if (it.direction === 'owe') owe += it.left;
      else lend += it.left;
      if (it.dueDate) {
        if (it.overdue) reminders.push({ id: it.id, title: it.title, kind: 'overdue', date: it.dueDate, days: it.daysLeft, amount: it.left });
        else if (it.daysLeft !== null && it.daysLeft <= 7) reminders.push({ id: it.id, title: it.title, kind: 'due', date: it.dueDate, days: it.daysLeft, amount: it.left });
      }
      if (it.nextPayment && it.nextPayment.days <= 7) {
        reminders.push({
          id: it.id, title: it.title, kind: 'payment', date: it.nextPayment.date,
          days: it.nextPayment.days, amount: it.schedule && it.schedule.length ? it.schedule[0].amount : Math.min(it.monthlyPayment, it.left)
        });
      }
    });
    reminders.sort(function (a, b) {
      if (a.days !== b.days) return a.days - b.days;
      if (a.date !== b.date) return a.date < b.date ? -1 : 1;
      return 0;
    });
    return { items: items, owe: owe, lend: lend, reminders: reminders };
  }

  /**
   * Итоги активных долгов (0.7.22): { owe, lend } — только незакрытые долги
   * (выплаченные и прощённые не входят).
   */
  function debtActiveTotals(data, today) {
    const s = debtSummary(data, today);
    return { owe: s.owe, lend: s.lend };
  }

  // ============================ План погашения долгов (0.7.23) ============================

  const DEBT_PAYOFF_MAX_MONTHS = 600; // горизонт плана — как максимум графика долга (50 лет)

  /** Дата через n месяцев от anchor (день ограничивается длиной месяца; за 9999 годом — ''). */
  function addMonthsStr(anchor, n) {
    const d = parseDateStr(anchor);
    if (!d) return anchor;
    const total = d.getFullYear() * 12 + d.getMonth() + n;
    const y = Math.floor(total / 12);
    const m = (total % 12) + 1;
    if (y > 9999) return '';
    return y + '-' + pad2(m) + '-' + pad2(Math.min(d.getDate(), daysInMonth(y, m)));
  }

  /**
   * План погашения долгов «Я должен» (0.7.23): лавина (сначала долги с самой
   * высокой ставкой) или снежный ком (сначала самые маленькие по остатку).
   * Вход: { budget | budgetKopecks — общий бюджет в месяц,
   * strategy: 'avalanche' | 'snowball' (по умолчанию 'avalanche') };
   * opts: { today }. Каждый активный долг получает свой ежемесячный платёж
   * (минимум), остаток бюджета идёт на первый долг в порядке; закрытый долг
   * освобождает свой платёж следующему (снежный ком/лавина с перебросом).
   * Проценты — по ставке долга (rateBp, 0 — без процентов), помесячно с
   * округлением до копейки. Возвращает { ok:true, strategy, budget, minimum,
   * extra, months, payoffDate, totalLeft, totalPaid, totalInterest,
   * order: [{ id, title, left, rateBp, monthlyPayment, payoffMonth, payoffDate,
   * interest, paid, priority }] (по месяцу закрытия; priority 1..n — куда идут
   * свободные деньги), schedule: [{ month, date, payment, interest, left }] }
   * или { ok:false, error: 'type' | 'budget' | 'minimum' | 'strategy' |
   * 'no_debts' | 'too_long', minimum? }. minimum — с учётом остатка и
   * процентов первого месяца (0.7.26).
   */
  function debtPayoffPlan(data, input, opts) {
    opts = opts || {};
    if (!input || typeof input !== 'object' || Array.isArray(input)) return { ok: false, error: 'type' };
    let budget;
    if (input.budgetKopecks !== undefined) {
      if (!Number.isSafeInteger(input.budgetKopecks) || input.budgetKopecks <= 0 || input.budgetKopecks > MAX_AMOUNT_KOPECKS) return { ok: false, error: 'budget' };
      budget = input.budgetKopecks;
    } else {
      budget = parseAmountToKopecks(input.budget);
      if (budget === null) return { ok: false, error: 'budget' };
    }
    let strategy = 'avalanche';
    if (input.strategy !== undefined && input.strategy !== null && input.strategy !== '') {
      if (input.strategy !== 'avalanche' && input.strategy !== 'snowball') return { ok: false, error: 'strategy' };
      strategy = input.strategy;
    }
    const t = isValidDateStr(opts.today) ? opts.today : todayStr();
    const items = debtStatus(data, t).filter(function (x) { return x.direction === 'owe' && !x.done && x.left > 0; });
    if (!items.length) return { ok: false, error: 'no_debts' };
    let minimum = 0;
    const debts = items.map(function (x) {
      // 0.7.26: минимум с учётом остатка (почти закрытый долг не завышает бюджет).
      const firstInterest = x.rateBp ? Math.round(x.left * x.rateBp / 120000) : 0;
      minimum += Math.min(x.monthlyPayment || 0, x.left + firstInterest);
      return {
        id: x.id, title: x.title, left: x.left, rateBp: x.rateBp || 0,
        monthlyPayment: x.monthlyPayment || 0, balance: x.left, interest: 0, paid: 0,
        payoffMonth: 0, payoffDate: ''
      };
    });
    if (budget < minimum) return { ok: false, error: 'minimum', minimum: minimum, budget: budget };
    debts.sort(function (a, b) {
      if (strategy === 'avalanche') {
        if (b.rateBp !== a.rateBp) return b.rateBp - a.rateBp;
        if (a.left !== b.left) return a.left - b.left;
      } else {
        if (a.left !== b.left) return a.left - b.left;
        if (b.rateBp !== a.rateBp) return b.rateBp - a.rateBp;
      }
      return a.id < b.id ? -1 : (a.id > b.id ? 1 : 0);
    });
    let totalLeft = 0;
    debts.forEach(function (it) { totalLeft += it.left; });
    const schedule = [];
    let totalPaid = 0;
    let totalInterest = 0;
    let month = 0;
    function anyOpen() {
      for (let i = 0; i < debts.length; i++) if (debts[i].balance > 0) return true;
      return false;
    }
    while (anyOpen() && month < DEBT_PAYOFF_MAX_MONTHS) {
      month += 1;
      let monthInterest = 0;
      for (let i = 0; i < debts.length; i++) {
        const it = debts[i];
        if (it.balance <= 0) continue;
        const intr = Math.round(it.balance * it.rateBp / 120000);
        if (intr > 0) { it.balance += intr; it.interest += intr; monthInterest += intr; }
      }
      let funds = budget;
      // Обязательные ежемесячные платежи по всем открытым долгам.
      for (let i = 0; i < debts.length; i++) {
        const it = debts[i];
        if (it.balance <= 0 || funds <= 0) continue;
        const pay = Math.min(it.monthlyPayment, it.balance, funds);
        if (pay > 0) { it.balance -= pay; it.paid += pay; totalPaid += pay; funds -= pay; }
      }
      // Свободные деньги (и платежи закрытых долгов) — на первый долг в порядке погашения.
      for (let i = 0; i < debts.length && funds > 0; i++) {
        const it = debts[i];
        if (it.balance <= 0) continue;
        const pay = Math.min(funds, it.balance);
        it.balance -= pay; it.paid += pay; totalPaid += pay; funds -= pay;
      }
      totalInterest += monthInterest;
      const dstr = addMonthsStr(t, month);
      for (let i = 0; i < debts.length; i++) {
        const it = debts[i];
        if (it.balance <= 0 && !it.payoffMonth) { it.payoffMonth = month; it.payoffDate = dstr; }
      }
      let left = 0;
      for (let i = 0; i < debts.length; i++) left += debts[i].balance;
      schedule.push({ month: month, date: dstr, payment: budget - funds, interest: monthInterest, left: left });
    }
    if (anyOpen()) return { ok: false, error: 'too_long' };
    // 0.7.26: порядок в отчёте — по месяцу закрытия; priority — куда идут свободные деньги.
    const order = debts.map(function (it, idx) {
      return {
        id: it.id, title: it.title, left: it.left, rateBp: it.rateBp,
        monthlyPayment: it.monthlyPayment, payoffMonth: it.payoffMonth,
        payoffDate: it.payoffDate, interest: it.interest, paid: it.paid,
        priority: idx + 1
      };
    }).sort(function (a, b) {
      if (a.payoffMonth !== b.payoffMonth) return a.payoffMonth - b.payoffMonth;
      return a.priority - b.priority;
    });
    return {
      ok: true, strategy: strategy, budget: budget, minimum: minimum, extra: budget - minimum,
      months: month, payoffDate: schedule.length ? schedule[schedule.length - 1].date : '',
      totalLeft: totalLeft, totalPaid: totalPaid, totalInterest: totalInterest,
      order: order, schedule: schedule
    };
  }

  // ============================ Напоминания для системы (0.7.24) ============================

  /**
   * События для системных напоминаний Android (0.7.24) на горизонт [today;
   * today + days] (days 1..365, по умолчанию 60; limit 1..100, по умолчанию 60):
   * все платежи из графика и срок dueDate активных долгов и все платежи
   * активных регулярных шаблонов в пределах горизонта (0.7.26), а также
   * пункты плана с днём месяца (0.7.37–0.7.38, с учётом monthStart; кроме
   * отмеченных выполненными в этом периоде). Возвращает отсортированный массив:
   * [{ key, kind: 'payment'|'due'|'recurring'|'plan', date, amount,
   * debtId? | templateId? | planId?, title? | direction?, rtype? (регулярные) /
   * ptype? (план: 'income'|'expense'), category? (для плана — категория пункта),
   * comment? }].
   */
  function reminderEvents(data, today, opts) {
    opts = opts || {};
    const base = normalizeData(data);
    const t = isValidDateStr(today) ? today : todayStr();
    let days = Number(opts.days);
    if (!Number.isFinite(days) || days < 1) days = 60;
    days = Math.min(365, Math.floor(days));
    let limit = Number(opts.limit);
    if (!Number.isFinite(limit) || limit < 1) limit = 60;
    limit = Math.min(100, Math.floor(limit));
    const to = addDaysStr(t, days);
    const events = [];
    debtStatus(base, t).forEach(function (d) {
      if (d.done) return;
      if (d.dueDate && d.dueDate >= t && d.dueDate <= to) {
        events.push({ key: 'due-' + d.id + '-' + d.dueDate, kind: 'due', date: d.dueDate, amount: d.left, debtId: d.id, title: d.title, direction: d.direction });
      }
      // 0.7.26: все платежи и регулярные платежи в пределах горизонта (а не 2/первый).
      (d.schedule || []).forEach(function (p) {
        if (p.date < t || p.date > to) return;
        events.push({ key: 'pay-' + d.id + '-' + p.date, kind: 'payment', date: p.date, amount: p.amount, debtId: d.id, title: d.title, direction: d.direction });
      });
    });
    const rec = recurringForecast(base, t, { days: days });
    rec.items.forEach(function (it) {
      events.push({ key: 'rec-' + it.templateId + '-' + it.date, kind: 'recurring', date: it.date, amount: it.amount, templateId: it.templateId, rtype: it.type, category: it.category || '', comment: it.comment || '' });
    });
    // 0.7.37–0.7.38: напоминания о пунктах плана с днём месяца (кроме отмеченных
    // выполненными в этом периоде): ежемесячные — каждый период горизонта, пункт
    // конкретного месяца — только в свой период; дата считается с учётом начала месяца.
    const planItems = base.plans || [];
    if (planItems.length) {
      const pms = monthStartOf(base);
      const keyOfDate = function (ds) {
        const per = getPeriod({ mode: 'month', anchor: ds }, pms);
        return per ? per.start.slice(0, 7) : ds.slice(0, 7);
      };
      const fromKey = keyOfDate(t);
      const toKey = keyOfDate(to);
      const keys = [];
      let py = Number(fromKey.slice(0, 4));
      let pm = Number(fromKey.slice(5, 7));
      for (let guard = 0; guard < 16; guard++) {
        const key = py + '-' + pad2(pm);
        if (key > toKey) break;
        keys.push(key);
        pm += 1;
        if (pm > 12) { pm = 1; py += 1; }
      }
      for (let i = 0; i < planItems.length; i++) {
        const pl = planItems[i];
        if (!pl.day) continue;
        for (let j = 0; j < keys.length; j++) {
          const key = keys[j];
          if (!pl.monthly && pl.month !== key) continue;
          if (planDoneInPeriod(pl, key)) continue;
          const date = planDateInMonth(key, pl.day, pms);
          if (!date || date < t || date > to) continue;
          events.push({
            key: 'plan-' + pl.id + '-' + date, kind: 'plan', date: date, amount: pl.amount,
            planId: pl.id, category: pl.category, ptype: pl.type
          });
        }
      }
    }
    events.sort(function (a, b) {
      if (a.date !== b.date) return a.date < b.date ? -1 : 1;
      if (a.kind !== b.kind) return a.kind < b.kind ? -1 : 1;
      if (a.key !== b.key) return a.key < b.key ? -1 : 1;
      return 0;
    });
    return events.slice(0, limit);
  }

  // ============================ Кредитный калькулятор (0.7.21) ============================

  const CREDIT_CALC_MAX_MONTHS = 600;

  /**
   * Кредитный калькулятор (0.7.21): аннуитет или дифференцированный платёж,
   * досрочное погашение (уменьшить срок или уменьшить платёж). Суммы — в копейках.
   * input: { amount | amountKopecks, rate | rateBp, months, type: 'annuity'|'differentiated',
   *   earlyAmount? | earlyAmountKopecks?, earlyMonth? (1..months, по умолчанию 1),
   *   earlyMode?: 'term'|'payment' (по умолчанию 'term') }.
   * Возвращает { ok:true, type, amount, rateBp, termMonths, paidMonths, payment, lastPayment,
   *   total, overpay, schedule: [{ month, payment, interest, principal, early, balance }],
   *   basePayment, baseTotal, baseOverpay, baseMonths, saved, monthsSaved } или { ok:false, error }.
   */
  function calcCredit(input, opts) {
    opts = opts || {};
    if (!input || typeof input !== 'object' || Array.isArray(input)) return { ok: false, error: 'type' };
    let amount;
    if (input.amountKopecks !== undefined) {
      if (!Number.isSafeInteger(input.amountKopecks) || input.amountKopecks <= 0 || input.amountKopecks > MAX_AMOUNT_KOPECKS) return { ok: false, error: 'amount' };
      amount = input.amountKopecks;
    } else {
      amount = parseAmountToKopecks(input.amount);
      if (amount === null) return { ok: false, error: 'amount' };
    }
    let rateBp = 0;
    if (input.rateBp !== undefined) {
      if (!Number.isSafeInteger(input.rateBp) || input.rateBp < 0 || input.rateBp > MAX_RATE_BP) return { ok: false, error: 'rate' };
      rateBp = input.rateBp;
    } else {
      const r = parsePercentToBp(input.rate);
      if (!r.ok) return { ok: false, error: 'rate' };
      rateBp = r.bp;
    }
    const rawMonths = typeof input.months === 'string' ? Number(input.months.trim()) : input.months;
    if (!Number.isInteger(rawMonths) || rawMonths < 1 || rawMonths > CREDIT_CALC_MAX_MONTHS) return { ok: false, error: 'months' };
    const termMonths = rawMonths;
    let type = 'annuity';
    if (input.type !== undefined && input.type !== null && input.type !== '') {
      if (input.type !== 'annuity' && input.type !== 'differentiated') return { ok: false, error: 'type' };
      type = input.type;
    }
    let early = 0;
    if (input.earlyAmountKopecks !== undefined) {
      const k = input.earlyAmountKopecks;
      if (!Number.isSafeInteger(k) || k < 0 || k > MAX_AMOUNT_KOPECKS) return { ok: false, error: 'earlyAmount' };
      early = k;
    } else if (input.earlyAmount !== undefined && input.earlyAmount !== null && input.earlyAmount !== '') {
      // 0.7.22: «0» / «0,00» в поле досрочного погашения = без досрочного погашения.
      const rawEarly = input.earlyAmount;
      if (typeof rawEarly === 'number' && rawEarly === 0) early = 0;
      else if (typeof rawEarly === 'string' && /^0+(?:[.,]0{1,2})?$/.test(rawEarly.trim())) early = 0;
      else {
        const k = parseAmountToKopecks(rawEarly);
        if (k === null) return { ok: false, error: 'earlyAmount' };
        early = k;
      }
    }
    let earlyMonth = 1;
    if (input.earlyMonth !== undefined && input.earlyMonth !== null && input.earlyMonth !== '') {
      const em = typeof input.earlyMonth === 'string' ? Number(input.earlyMonth.trim()) : input.earlyMonth;
      if (!Number.isInteger(em) || em < 1 || em > termMonths) return { ok: false, error: 'earlyMonth' };
      earlyMonth = em;
    }
    let earlyMode = 'term';
    if (input.earlyMode !== undefined && input.earlyMode !== null && input.earlyMode !== '') {
      if (input.earlyMode !== 'term' && input.earlyMode !== 'payment') return { ok: false, error: 'earlyMode' };
      earlyMode = input.earlyMode;
    }

    const i = rateBp / 120000; // месячная ставка долей (12,5% годовых = 1250 / 120000)
    function annuityPayment(principal, n, rate) {
      if (n <= 0) return principal;
      if (rate === 0) return Math.round(principal / n);
      const pow = Math.pow(1 + rate, n);
      return Math.round(principal * rate * pow / (pow - 1));
    }

    function build(earlySum, mode) {
      const schedule = [];
      let balance = amount;
      let total = 0;
      let paymentFixed = type === 'annuity' ? annuityPayment(amount, termMonths, i) : 0;
      let diffPart = type === 'differentiated' ? Math.round(amount / termMonths) : 0;
      for (let m = 1; m <= termMonths && balance > 0; m++) {
        const interest = Math.round(balance * i);
        let principalPart;
        if (type === 'differentiated') {
          principalPart = (m === termMonths || balance <= diffPart) ? balance : diffPart;
        } else if (m === termMonths || paymentFixed - interest >= balance) {
          principalPart = balance;
        } else {
          principalPart = paymentFixed - interest;
        }
        const regular = principalPart + interest;
        let earlyNow = 0;
        if (m === earlyMonth && earlySum > 0 && principalPart > 0 && principalPart < balance) {
          earlyNow = Math.min(earlySum, balance - principalPart);
        }
        balance = balance - principalPart - earlyNow;
        total += regular + earlyNow;
        schedule.push({ month: m, payment: regular, interest: interest, principal: principalPart, early: earlyNow, balance: balance });
        if (earlyNow > 0 && mode === 'payment' && balance > 0) {
          const leftMonths = termMonths - m;
          if (leftMonths > 0) {
            if (type === 'annuity') paymentFixed = annuityPayment(balance, leftMonths, i);
            else diffPart = Math.round(balance / leftMonths);
          }
        }
      }
      const last = schedule.length ? schedule[schedule.length - 1] : null;
      return {
        schedule: schedule, total: total, months: schedule.length,
        payment: schedule.length ? schedule[0].payment : 0,
        lastPayment: last ? last.payment : 0
      };
    }

    const base = build(0, earlyMode);
    const res = (early > 0) ? build(early, earlyMode) : base;
    return {
      ok: true, type: type, amount: amount, rateBp: rateBp, termMonths: termMonths,
      paidMonths: res.months, payment: res.payment, lastPayment: res.lastPayment,
      total: res.total, overpay: res.total - amount, schedule: res.schedule,
      basePayment: base.payment, baseTotal: base.total, baseOverpay: base.total - amount,
      baseMonths: base.months, saved: base.total - res.total, monthsSaved: base.months - res.months
    };
  }

  /**
   * Статус месячных бюджетов для месяца, в который попадает якорь периода view.
   * Возвращает [{ id, category, limit, spent, left, share, over }].
   */
  function budgetStatus(data, view) {
    const base = normalizeData(data);
    const budgets = base.budgets || [];
    if (!budgets.length) return [];
    const anchor = (view && isValidDateStr(view.anchor)) ? view.anchor : todayStr();
    const p = getPeriod({ mode: 'month', anchor: anchor }, monthStartOf(base));
    if (!p) return [];
    const spentBy = Object.create(null);
    for (let i = 0; i < base.transactions.length; i++) {
      const t = base.transactions[i];
      if (t.type !== 'expense') continue;
      if (t.date < p.start || t.date > p.end) continue;
      const parts = txCategoryParts(t);
      for (let j = 0; j < parts.length; j++) {
        const ck = String(parts[j].category || '').toLowerCase();
        spentBy[ck] = (spentBy[ck] || 0) + parts[j].amount;
      }
    }
    return budgets.map(function (b) {
      const spent = spentBy[b.category.toLowerCase()] || 0;
      return {
        id: b.id, category: b.category, limit: b.limit, spent: spent,
        left: b.limit - spent, share: spent / b.limit, over: spent > b.limit
      };
    });
  }

  /**
   * Статус целей накопления на дату today.
   * Возвращает [{ id, title, target, saved, left, share, done, deadline, daysLeft, overdue }].
   */
  function goalStatus(data, today) {
    const base = normalizeData(data);
    const goals = base.goals || [];
    if (!goals.length) return [];
    const t = isValidDateStr(today) ? today : todayStr();
    const td = parseDateStr(t);
    return goals.map(function (g) {
      const left = Math.max(0, g.target - g.saved);
      const share = g.target > 0 ? Math.min(1, g.saved / g.target) : 0;
      const done = g.saved >= g.target;
      let daysLeft = null;
      let overdue = false;
      if (g.deadline) {
        const dd = parseDateStr(g.deadline);
        if (dd && td) {
          daysLeft = Math.max(0, Math.round((dd.getTime() - td.getTime()) / 86400000));
          overdue = !done && g.deadline < t;
        }
      }
      return {
        id: g.id, title: g.title, target: g.target, saved: g.saved, left: left, share: share,
        done: done, deadline: g.deadline, daysLeft: daysLeft, overdue: overdue
      };
    });
  }

  // ============================ Запросы и расчёты ============================

  /**
   * Список транзакций за период (view), с фильтром по типу и поиском по
   * категории/комментарию. Сортировка: сначала новые (по дате, затем по
   * времени создания).
   */
  function listTransactions(data, opts) {
    opts = opts || {};
    const base = normalizeData(data);
    const period = opts.view ? getPeriod(opts.view, monthStartOf(base)) : null;
    const type = opts.type || 'all';
    const accFilter = typeof opts.accountId === 'string' && opts.accountId && opts.accountId !== 'all' ? opts.accountId : '';
    const query = typeof opts.query === 'string' ? opts.query.trim().toLowerCase() : '';
    const tagFilter = typeof opts.tag === 'string' ? opts.tag.trim().replace(/^#+/, '').trim().toLowerCase() : '';
    const all = base.transactions;
    const list = all.filter(function (t) {
      if (period && (t.date < period.start || t.date > period.end)) return false;
      if ((type === 'income' || type === 'expense' || type === 'transfer') && t.type !== type) return false;
      if (accFilter) {
        const from = t.accountId || DEFAULT_ACCOUNT_ID;
        const match = from === accFilter || (t.type === 'transfer' && t.toAccountId === accFilter);
        if (!match) return false;
      }
      if (tagFilter) {
        const hasTag = Array.isArray(t.tags) && t.tags.some(function (x) { return x.toLowerCase() === tagFilter; });
        if (!hasTag) return false;
      }
      if (query) {
        // Подстрока ищется в категории, подкатегории, комментарии или тегах
        // по отдельности: запрос «продукты магазин» не должен склеивать поля.
        // У split-операции — по категориям/подкатегориям её частей.
        const parts = txCategoryParts(t);
        let inCategory = false;
        let inSub = false;
        for (let j = 0; j < parts.length; j++) {
          if (!inCategory && String(parts[j].category || '').toLowerCase().indexOf(query) !== -1) inCategory = true;
          if (!inSub && String(parts[j].subcategory || '').toLowerCase().indexOf(query) !== -1) inSub = true;
        }
        const inComment = t.comment.toLowerCase().indexOf(query) !== -1;
        const inTags = Array.isArray(t.tags) && t.tags.some(function (x) { return x.toLowerCase().indexOf(query) !== -1; });
        if (!inCategory && !inSub && !inComment && !inTags) return false;
      }
      return true;
    });
    list.sort(function (a, b) {
      if (a.date !== b.date) return a.date < b.date ? 1 : -1;
      if (a.createdAt !== b.createdAt) return b.createdAt - a.createdAt;
      return a.id < b.id ? -1 : (a.id > b.id ? 1 : 0);
    });
    return list;
  }

  /** Доходы, расходы, баланс (копейки) и число операций. */
  function computeKpis(txs) {
    let income = 0;
    let expense = 0;
    let count = 0;
    const list = Array.isArray(txs) ? txs : [];
    for (let i = 0; i < list.length; i++) {
      const t = list[i];
      if (!t) continue;
      if (t.type === 'income') { income += t.amount; count += 1; }
      else if (t.type === 'expense') { expense += t.amount; count += 1; }
    }
    return { income, expense, balance: income - expense, count: count };
  }

  /**
   * Разбивка по категориям для выбранного типа ('expense' по умолчанию).
   * Возвращает массив { category, amount, share } по убыванию суммы.
   */
  function categoryBreakdown(txs, type) {
    const want = type === 'income' ? 'income' : 'expense';
    const sums = Object.create(null);
    let total = 0;
    const list = Array.isArray(txs) ? txs : [];
    for (let i = 0; i < list.length; i++) {
      const t = list[i];
      if (!t || t.type !== want) continue;
      const parts = txCategoryParts(t);
      for (let j = 0; j < parts.length; j++) {
        const cat = parts[j].category;
        sums[cat] = (sums[cat] || 0) + parts[j].amount;
      }
      total += t.amount;
    }
    return Object.keys(sums).map(function (category) {
      return { category, amount: sums[category], share: total > 0 ? sums[category] / total : 0 };
    }).sort(function (a, b) {
      if (b.amount !== a.amount) return b.amount - a.amount;
      return a.category.localeCompare(b.category, 'ru');
    });
  }

  /**
   * Разбивка по подкатегориям внутри одной категории (или по всем, если
   * category пустая). Возвращает [{ subcategory, amount, share }] по убыванию;
   * операции без подкатегории идут с subcategory: ''.
   */
  function subcategoryBreakdown(txs, type, category) {
    const want = type === 'income' ? 'income' : 'expense';
    const catFilter = typeof category === 'string' ? category.trim().toLowerCase() : '';
    const sums = Object.create(null);
    let total = 0;
    const list = Array.isArray(txs) ? txs : [];
    for (let i = 0; i < list.length; i++) {
      const t = list[i];
      if (!t || t.type !== want) continue;
      const parts = txCategoryParts(t);
      for (let j = 0; j < parts.length; j++) {
        const part = parts[j];
        if (catFilter && String(part.category || '').trim().toLowerCase() !== catFilter) continue;
        const sub = typeof part.subcategory === 'string' ? part.subcategory : '';
        sums[sub] = (sums[sub] || 0) + part.amount;
        total += part.amount;
      }
    }
    return Object.keys(sums).map(function (subcategory) {
      return { subcategory: subcategory, amount: sums[subcategory], share: total > 0 ? sums[subcategory] / total : 0 };
    }).sort(function (a, b) {
      if (b.amount !== a.amount) return b.amount - a.amount;
      return a.subcategory.localeCompare(b.subcategory, 'ru');
    });
  }

  /** Сколько дней периода уже прошло на дату today (0 — период ещё не начался). */
  function daysElapsed(view, today, monthStart) {
    const p = getPeriod(view, monthStart);
    if (!p) return 0;
    const t = isValidDateStr(today) ? today : todayStr();
    if (t < p.start) return 0;
    if (t > p.end) return p.days;
    const ms = parseDateStr(t).getTime() - parseDateStr(p.start).getTime();
    return Math.round(ms / 86400000) + 1;
  }

  /** Средний расход в день за прошедшие дни периода (копейки, округление). */
  function averageDailySpend(txs, view, today, monthStart) {
    const days = daysElapsed(view, today, monthStart);
    if (days <= 0) return 0;
    return Math.round(computeKpis(txs).expense / days);
  }

  /**
   * Совет «сколько можно тратить» для текущего периода:
   * свободно = доходы периода − расходы периода; на день = свободно / оставшиеся
   * дни (включая сегодня). Активен только для текущего периода и при наличии
   * доходов: если доходы не внесены, совет не показывается (reason: no_income).
   */
  function budgetAdvice(txs, view, today, monthStart) {
    const p = getPeriod(view, monthStart);
    if (!p) return { active: false, reason: 'period' };
    // В режиме «День» совет не нужен (там нет «остатка до конца периода»)
    if (p.mode === 'day') return { active: false, reason: 'day' };
    const t = isValidDateStr(today) ? today : todayStr();
    if (t < p.start || t > p.end) return { active: false, reason: 'not_current' };
    const k = computeKpis(txs);
    if (k.income <= 0) return { active: false, reason: 'no_income' };
    const elapsed = daysElapsed(view, t, monthStart);
    const daysLeft = Math.max(1, p.days - elapsed + 1);
    const free = k.income - k.expense;
    return {
      active: true,
      income: k.income,
      expense: k.expense,
      free,
      daysLeft,
      daysTotal: p.days,
      over: free < 0,
      perDay: free > 0 ? Math.round(free / daysLeft) : 0
    };
  }

  /**
   * Ряды для графика динамики: доходы и расходы по корзинам периода.
   *   неделя — 7 дней (Пн…Вс),
   *   месяц  — дни месяца (1…28/29/30/31),
   *   год    — 12 месяцев (янв…дек).
   * Для режима «день» возвращает null.
   */
  function seriesData(data, view) {
    const base = normalizeData(data);
    const p = getPeriod(view, monthStartOf(base));
    if (!p || p.mode === 'day') return null;
    const all = base.transactions;
    const mode = p.mode;
    let labels = [];
    let n = 0;
    let indexOf;

    if (mode === 'week') {
      labels = WEEKDAY_SHORT.slice();
      n = 7;
      const startMs = parseDateStr(p.start).getTime();
      indexOf = function (date) {
        if (date < p.start || date > p.end) return -1;
        return Math.round((parseDateStr(date).getTime() - startMs) / 86400000);
      };
    } else if (mode === 'month') {
      n = p.days;
      const sd = parseDateStr(p.start);
      const startMsM = sd.getTime();
      for (let d = 0; d < n; d++) {
        const dd = new Date(sd.getFullYear(), sd.getMonth(), sd.getDate() + d, 12, 0, 0, 0);
        labels.push(String(dd.getDate()));
      }
      indexOf = function (date) {
        if (date < p.start || date > p.end) return -1;
        return Math.round((parseDateStr(date).getTime() - startMsM) / 86400000);
      };
    } else {
      labels = MONTHS_SHORT.slice();
      n = 12;
      const yearPrefix = p.start.slice(0, 4) + '-';
      indexOf = function (date) {
        if (date.slice(0, 5) !== yearPrefix) return -1;
        return Number(date.slice(5, 7)) - 1;
      };
    }

    const income = new Array(n).fill(0);
    const expense = new Array(n).fill(0);
    for (let i = 0; i < all.length; i++) {
      const t = all[i];
      const idx = indexOf(t.date);
      if (idx < 0 || idx >= n) continue;
      if (t.type === 'income') income[idx] += t.amount;
      else if (t.type === 'expense') expense[idx] += t.amount;
    }
    return { labels, income, expense };
  }

  // ============================ Планирование и отчёты (0.6.0) ============================

  /**
   * 0.7.38–0.7.39: действует ли ручная отметка «выполнено» в периоде с ключом
   * key: да, если done и (doneKey совпадает с key или doneKey не задан —
   * старая отметка до 0.7.38 действует всегда).
   */
  function planDoneInPeriod(pl, key) {
    return !!pl && !!pl.done && (!pl.doneKey || pl.doneKey === key);
  }

  /**
   * 0.7.38: дата «день day периода с ключом monthKey» с учётом начала месяца
   * (monthStart 1–28): при monthStart > day день относится к следующему
   * календарному месяцу периода; день обрезается по числу дней месяца.
   * Возвращает 'YYYY-MM-DD' или '' при невалидном ключе.
   */
  function planDateInMonth(monthKey, day, monthStart) {
    if (typeof monthKey !== 'string' || !validPlanMonth(monthKey)) return '';
    const ms = (Number.isInteger(monthStart) && monthStart >= 1 && monthStart <= 28) ? monthStart : 1;
    // 0.7.39: день — только целое 1..31 (иначе ''); начало месяца — 1..28, иначе 1.
    if (!Number.isInteger(day) || day < 1 || day > 31) return '';
    const d = day;
    let y = Number(monthKey.slice(0, 4));
    let m = Number(monthKey.slice(5, 7));
    if (ms > 1 && d < ms) {
      m += 1;
      if (m > 12) { m = 1; y += 1; }
    }
    return y + '-' + pad2(m) + '-' + pad2(Math.min(d, daysInMonth(y, m)));
  }

  /**
   * План доходов/расходов на месяц выбранного периода (с учётом monthStart)
   * и факт по операциям за этот месяц. Возвращает { key, period, items,
   * plannedIncome, plannedExpense, plannedBalance, actualIncome, actualExpense,
   * actualBalance, incomeShare, expenseShare }. У пункта items может быть
   * accountId (0.7.28): тогда actual и share считаются только по его счёту,
   * без accountId — по всем операциям месяца. 0.7.31: actual — только
   * операции того же типа и категории пункта (с учётом частей разбивки,
   * регистр не важен), общие actualIncome/actualExpense — по всем операциям.
   */
  function planStatus(data, view) {
    const base = normalizeData(data);
    const ms = monthStartOf(base);
    const anchor = (view && isValidDateStr(view.anchor)) ? view.anchor : todayStr();
    const p = getPeriod({ mode: 'month', anchor: anchor }, ms);
    const key = p ? p.start.slice(0, 7) : '';
    const activeItems = (base.plans || []).filter(function (pl) { return pl.monthly || pl.month === key; });
    const monthTxs = listTransactions(base, { view: { mode: 'month', anchor: anchor } });
    const k = computeKpis(monthTxs);
    // 0.7.31: факт пункта — операции того же типа и категории (части
    // разбивки учитываются) и только по счёту плана, если он задан.
    const actualForPlan = function (pl, txList) {
      const cat = String(pl.category || '').toLowerCase();
      let sum = 0;
      for (let i = 0; i < txList.length; i++) {
        const t = txList[i];
        if (t.type !== pl.type) continue;
        if (pl.accountId && (t.accountId || DEFAULT_ACCOUNT_ID) !== pl.accountId) continue;
        const parts = txCategoryParts(t);
        for (let j = 0; j < parts.length; j++) {
          if (String(parts[j].category || '').toLowerCase() === cat) sum += parts[j].amount;
        }
      }
      return sum;
    };
    let plannedIncome = 0;
    let plannedExpense = 0;
    const items = activeItems.map(function (pl) {
      if (pl.type === 'income') plannedIncome += pl.amount;
      else plannedExpense += pl.amount;
      const actual = actualForPlan(pl, monthTxs);
      const out = Object.assign({}, pl, {
        actual: actual, share: pl.amount > 0 ? actual / pl.amount : 0,
        day: pl.day || 0, done: planDoneInPeriod(pl, key), doneKey: pl.doneKey || ''
      });
      return out;
    });
    // 0.7.36–0.7.39: порядок — по дате дня в этом периоде (с учётом начала месяца;
    // без дня — в конце), выполненные — внизу; внутри группы — порядок добавления.
    const orderIndex = Object.create(null);
    activeItems.forEach(function (pl, i) { orderIndex[pl.id] = i; });
    const posOf = function (pl) { return pl.day ? planDateInMonth(key, pl.day, ms) : ''; };
    items.sort(function (a, b) {
      if (a.done !== b.done) return a.done ? 1 : -1;
      const pa = posOf(a), pb = posOf(b);
      if (pa !== pb) {
        if (!pa) return 1;
        if (!pb) return -1;
        return pa < pb ? -1 : 1;
      }
      return orderIndex[a.id] - orderIndex[b.id];
    });
    return {
      key: key,
      period: p,
      items: items,
      plannedIncome: plannedIncome,
      plannedExpense: plannedExpense,
      plannedBalance: plannedIncome - plannedExpense,
      actualIncome: k.income,
      actualExpense: k.expense,
      actualBalance: k.income - k.expense,
      incomeShare: plannedIncome > 0 ? k.income / plannedIncome : 0,
      expenseShare: plannedExpense > 0 ? k.expense / plannedExpense : 0
    };
  }

  /**
   * «Свободные деньги» на текущий период: остаток на учитываемых счетах
   * («Всего на счетах») + ожидаемые регулярные платежи/доходы с завтра до
   * конца периода (сегодняшние уже в остатке) − оставшаяся часть плана
   * (0.7.29; 0.7.31: только в месячном виде, факт — по категории и счёту
   * плана и только по учитываемым счетам, ожидаемые регулярные платежи той же
   * категории/счёта уменьшают остаток плана, чтобы не считать дважды; план на
   * исключённом/архивном счёте не учитывается; поля plannedIncome,
   * plannedExpense, plannedNet — сколько осталось по плану). Возвращает
   * объект с active/reason; для прошедшего/будущего периода и «Дня»
   * active:false.
   */
  function freeMoney(data, today, view, rates) {
    const base = normalizeData(data);
    const ms = monthStartOf(base);
    const p = getPeriod(view, ms);
    if (!p) return { active: false, reason: 'period' };
    if (p.mode === 'day') return { active: false, reason: 'day' };
    const t = isValidDateStr(today) ? today : todayStr();
    if (t < p.start || t > p.end) return { active: false, reason: 'not_current' };
    const bal = accountBalances(base, rates);
    let upcomingIncome = 0;
    let upcomingExpense = 0;
    let upcomingItems = [];
    // 0.7.12: свободные деньги — только по учитываемым счетам (как в balance):
    // доход/расход на исключённом или архивном счёте пул не меняет; перевод
    // учитываемый → исключённый уменьшает пул, обратный — увеличивает.
    const accMap = Object.create(null);
    listAccounts(base).forEach(function (a) { accMap[a.id] = a; });
    const countableOf = function (id) {
      const a = accMap[id || DEFAULT_ACCOUNT_ID];
      return !!a && !a.excluded && !a.archived;
    };
    if (t < p.end) {
      const from = addDaysStr(t, 1);
      const days = Math.round((parseDateStr(p.end).getTime() - parseDateStr(from).getTime()) / 86400000);
      const f = recurringForecast(base, from, { days: days });
      upcomingItems = f.items;
      for (let i = 0; i < f.items.length; i++) {
        const it = f.items[i];
        if (it.type === 'income') {
          if (countableOf(it.accountId)) upcomingIncome += it.amount;
        } else if (it.type === 'expense') {
          if (countableOf(it.accountId)) upcomingExpense += it.amount;
        } else if (it.type === 'transfer') {
          const fromC = countableOf(it.accountId);
          const toC = countableOf(it.toAccountId);
          if (fromC && !toC) upcomingExpense += it.amount;
          else if (!fromC && toC) upcomingIncome += it.amount;
        }
      }
    }
    const daysLeft = Math.max(1, p.days - daysElapsed(view, t, ms) + 1);
    const upcomingNet = upcomingIncome - upcomingExpense;
    // 0.7.29: оставшаяся часть плана; 0.7.31: только для месячного вида
    // (неделя/год — план к другому горизонту не относится), факт — по
    // категории и счёту пункта по учитываемым счетам, ожидаемые регулярные
    // платежи того же типа/категории/счёта засчитываются в факт (без двойного
    // счёта план + регулярные).
    let plannedIncome = 0;
    let plannedExpense = 0;
    if (p.mode === 'month') {
      const key = p.start.slice(0, 7);
      const monthTxs = listTransactions(base, { view: { mode: 'month', anchor: t } });
      const countableTxs = monthTxs.filter(function (tx) {
        return countableOf(tx.accountId || DEFAULT_ACCOUNT_ID);
      });
      // 0.7.31: пункты одного типа, категории и счёта (включая «Все счета»)
      // считаются одной группой: план группы − факт группы, не меньше 0.
      const groups = Object.create(null);
      const plans = base.plans || [];
      for (let i = 0; i < plans.length; i++) {
        const pl = plans[i];
        if (!pl.monthly && pl.month !== key) continue;
        if (pl.accountId && !countableOf(pl.accountId)) continue;
        // 0.7.36–0.7.39: пункт, отмеченный выполненным вручную в этом периоде, деньги не резервирует.
        if (planDoneInPeriod(pl, key)) continue;
        const cat = String(pl.category || '').toLowerCase();
        const gk = pl.type + '|' + (pl.accountId || '') + '|' + cat;
        if (!groups[gk]) groups[gk] = { type: pl.type, accountId: pl.accountId || '', cat: cat, amount: 0 };
        groups[gk].amount += pl.amount;
      }
      const gkeys = Object.keys(groups);
      for (let i = 0; i < gkeys.length; i++) {
        const g = groups[gkeys[i]];
        let actual = 0;
        for (let j = 0; j < countableTxs.length; j++) {
          const tx = countableTxs[j];
          if (tx.type !== g.type) continue;
          if (g.accountId && (tx.accountId || DEFAULT_ACCOUNT_ID) !== g.accountId) continue;
          const parts = txCategoryParts(tx);
          for (let k2 = 0; k2 < parts.length; k2++) {
            if (String(parts[k2].category || '').toLowerCase() === g.cat) actual += parts[k2].amount;
          }
        }
        let covered = 0;
        for (let j = 0; j < upcomingItems.length; j++) {
          const it = upcomingItems[j];
          if (it.type !== g.type) continue;
          if (String(it.category || '').toLowerCase() !== g.cat) continue;
          const accId = it.accountId || DEFAULT_ACCOUNT_ID;
          if (g.accountId) { if (accId !== g.accountId) continue; }
          else if (!countableOf(accId)) continue;
          covered += it.amount;
        }
        const left = Math.max(0, g.amount - actual - covered);
        if (g.type === 'income') plannedIncome += left;
        else plannedExpense += left;
      }
    }
    const plannedNet = plannedIncome - plannedExpense;
    const free = bal.total + upcomingNet + plannedNet;
    return {
      active: true,
      balance: bal.total,
      upcomingIncome: upcomingIncome,
      upcomingExpense: upcomingExpense,
      upcomingNet: upcomingNet,
      plannedIncome: plannedIncome,
      plannedExpense: plannedExpense,
      plannedNet: plannedNet,
      free: free,
      daysLeft: daysLeft,
      perDay: free > 0 ? Math.round(free / daysLeft) : 0,
      over: free < 0,
      complete: bal.complete,
      missingRates: bal.missingRates
    };
  }

  /**
   * Отчёт за период view и сравнение с предыдущим таким же периодом
   * (с учётом monthStart): доходы/расходы/баланс/число операций, изменения,
   * разбивка расходов по категориям с прошлой суммой и изменением, доля
   * накоплений. Переводы не учитываются.
   */
  function periodReport(data, view) {
    const base = normalizeData(data);
    const ms = monthStartOf(base);
    const p = getPeriod(view, ms);
    if (!p) return null;
    const prevView = { mode: p.mode, anchor: shiftAnchor(view, -1, ms) };
    const prevP = getPeriod(prevView, ms);
    const curTxs = listTransactions(base, { view: view });
    const prevTxs = listTransactions(base, { view: prevView });
    const cur = computeKpis(curTxs);
    const prev = computeKpis(prevTxs);
    const curCats = categoryBreakdown(curTxs, 'expense');
    const prevCats = categoryBreakdown(prevTxs, 'expense');
    const prevMap = Object.create(null);
    prevCats.forEach(function (c) { prevMap[c.category] = c.amount; });
    const names = Object.create(null);
    curCats.forEach(function (c) { names[c.category] = true; });
    prevCats.forEach(function (c) { names[c.category] = true; });
    const categories = Object.keys(names).map(function (name) {
      const c = curCats.find(function (x) { return x.category === name; });
      const amount = c ? c.amount : 0;
      const prevAmount = prevMap[name] || 0;
      return {
        category: name, amount: amount, prevAmount: prevAmount, delta: amount - prevAmount,
        share: cur.expense > 0 ? amount / cur.expense : 0
      };
    }).sort(function (a, b) {
      if (b.amount !== a.amount) return b.amount - a.amount;
      if (b.prevAmount !== a.prevAmount) return b.prevAmount - a.prevAmount;
      return a.category.localeCompare(b.category, 'ru');
    });
    // Детализация расходов по подкатегориям — только для категорий, где они есть.
    const subMap = Object.create(null);
    for (let i = 0; i < curTxs.length; i++) {
      const t = curTxs[i];
      if (t.type !== 'expense') continue;
      const parts = txCategoryParts(t);
      for (let j = 0; j < parts.length; j++) {
        if (typeof parts[j].subcategory === 'string' && parts[j].subcategory) subMap[parts[j].category] = true;
      }
    }
    const subcategories = Object.create(null);
    Object.keys(subMap).forEach(function (cat) {
      subcategories[cat] = subcategoryBreakdown(curTxs, 'expense', cat);
    });
    return {
      period: { mode: p.mode, label: p.label, hint: p.hint, start: p.start, end: p.end },
      previousPeriod: { mode: prevP.mode, label: prevP.label, hint: prevP.hint, start: prevP.start, end: prevP.end },
      current: { income: cur.income, expense: cur.expense, balance: cur.balance, count: cur.count },
      previous: { income: prev.income, expense: prev.expense, balance: prev.balance, count: prev.count },
      delta: { income: cur.income - prev.income, expense: cur.expense - prev.expense, balance: cur.balance - prev.balance },
      categories: categories,
      subcategories: subcategories,
      savingsRate: cur.income > 0 ? cur.balance / cur.income : 0
    };
  }

  // ============================ CSV: экспорт и импорт выписок ============================

  function csvField(value) {
    const s = String(value === null || value === undefined ? '' : value);
    if (/[;"\r\n]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
    return s;
  }

  function rublesForCsv(kopecks) {
    const abs = Math.abs(kopecks);
    return (kopecks < 0 ? '-' : '') + Math.floor(abs / 100) + ',' + pad2(abs % 100);
  }

  /** CSV всех операций для Excel: разделитель «;», суммы в рублях через запятую. */
  function toCsv(data) {
    const base = normalizeData(data);
    const accounts = listAccounts(base);
    const nameOf = function (id) {
      const a = accounts.find(function (x) { return x.id === (id || DEFAULT_ACCOUNT_ID); });
      return a ? a.name : DEFAULT_ACCOUNT_NAME;
    };
    const list = base.transactions.slice().sort(function (a, b) {
      if (a.date !== b.date) return a.date < b.date ? -1 : 1;
      if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt;
      return a.id < b.id ? -1 : (a.id > b.id ? 1 : 0);
    });
    // 0.7.4: в конце шапки — валюта и сумма зачисления для кросс-валютных переводов.
    const lines = ['Дата;Тип;Категория;Подкатегория;Сумма;Комментарий;Счёт;Счёт получателя;Теги;Валюта;Сумма в валюте;Курс;Валюта получателя;Сумма получателю'];
    for (let i = 0; i < list.length; i++) {
      const t = list[i];
      if (t.type === 'transfer') {
        const fx = t.currency
          ? [t.currency, rublesForCsv(t.fxAmount), formatRate(t.rate)]
          : ['', '', ''];
        const to = t.toAmount !== undefined
          ? [t.toCurrency || '', rublesForCsv(t.toAmount)]
          : ['', ''];
        lines.push([
          t.date, 'Перевод', '', '', rublesForCsv(t.amount), csvField(t.comment),
          csvField(nameOf(t.accountId)), csvField(nameOf(t.toAccountId)), '',
          fxCsv(fx[0]), fxCsv(fx[1]), fxCsv(fx[2]), fxCsv(to[0]), fxCsv(to[1])
        ].join(';'));
      } else if (Array.isArray(t.splits) && t.splits.length) {
        // Split-операция в CSV — отдельная строка на каждую часть (сумма и категория части).
        const tagText = csvField((t.tags || []).join(', '));
        for (let j = 0; j < t.splits.length; j++) {
          const part = t.splits[j];
          lines.push([
            t.date,
            'Расход',
            csvField(part.category),
            csvField(part.subcategory || ''),
            rublesForCsv(-part.amount),
            csvField(t.comment),
            csvField(nameOf(t.accountId)),
            '',
            j === 0 ? tagText : '',
            '', '', '', '', ''
          ].join(';'));
        }
      } else {
        const fx = t.currency
          ? [t.currency, rublesForCsv(t.type === 'expense' ? -t.fxAmount : t.fxAmount), formatRate(t.rate)]
          : ['', '', ''];
        lines.push([
          t.date,
          t.type === 'income' ? 'Доход' : 'Расход',
          csvField(t.category),
          csvField(t.subcategory || ''),
          rublesForCsv(t.type === 'expense' ? -t.amount : t.amount),
          csvField(t.comment),
          csvField(nameOf(t.accountId)),
          '',
          csvField((t.tags || []).join(', ')),
          fxCsv(fx[0]), fxCsv(fx[1]), fxCsv(fx[2]), '', ''
        ].join(';'));
      }
    }
    return lines.join('\r\n') + '\r\n';
  }

  function splitCsvRows(text, delim) {
    const rows = [];
    let row = [];
    let field = '';
    let inQuotes = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (inQuotes) {
        if (ch === '"') {
          if (text[i + 1] === '"') { field += '"'; i += 1; } else inQuotes = false;
        } else field += ch;
        continue;
      }
      if (ch === '"') { inQuotes = true; continue; }
      if (ch === delim) { row.push(field); field = ''; continue; }
      if (ch === '\n') { row.push(field); rows.push(row); row = []; field = ''; continue; }
      field += ch;
    }
    if (field.length > 0 || row.length > 0) { row.push(field); rows.push(row); }
    return rows;
  }

  // ---------- 0.2.2: правила категоризации и прогноз регулярных платежей ----------

  const CATEGORY_RULES = {
    expense: [
      ['Продукты', ['супермаркет', 'продукт', 'пятерочк', 'магнит', 'лента', 'дикси', 'перекресток', 'ашан', 'вкусвилл', 'самокат', 'продовольств', 'гипермаркет', 'овощ', 'мясн', 'рыбн']],
      ['Кафе и рестораны', ['ресторан', 'кафе', 'фастфуд', 'кофейн', 'кофе', 'пицц', 'суши', 'столов', 'бургер', 'макдональдс', 'kfc', 'общепит', 'выпечк', 'кондитерск']],
      ['Транспорт', ['такси', 'метро', 'автобус', 'трамвай', 'троллейбус', 'электричк', 'азс', 'бензин', 'топлив', 'парковк', 'каршеринг', 'мойк', 'транспорт', 'ж/д']],
      ['Жильё', ['жкх', 'коммунал', 'квартир', 'аренд', 'ипотек', 'жилье', 'жэк', 'управляющ']],
      ['Связь', ['связь', 'мобильн', 'интернет', 'телевидени', 'тариф', 'телеком']],
      ['Здоровье', ['аптек', 'здоров', 'медиц', 'клиник', 'стоматолог', 'больниц', 'поликлиник', 'оптик', 'фитнес']],
      ['Путешествия', ['авиабилет', 'путешеств', 'отел', 'гостиниц', 'самолет', 'туризм', 'туроператор']],
      ['Развлечения', ['развлечен', 'кино', 'театр', 'концерт', 'музей', 'игр', 'боулинг', 'отдых', 'спорт']],
      ['Обучение', ['обучен', 'образовани', 'курс', 'школ', 'вуз', 'институт', 'книг', 'вебинар', 'репетитор']],
      ['Покупки', ['покупк', 'одежд', 'обувь', 'аксессуар', 'электроник', 'техник', 'маркетплейс', 'wildberries', 'вайлдберриз', 'ozon', 'озон', 'авито', 'товар', 'мебел', 'косметик']],
      ['Подарки', ['подар', 'цвет', 'сувенир']]
    ],
    income: [
      ['Зарплата', ['зарплат', 'аванс', 'оклад', 'преми']],
      ['Фриланс', ['фриланс', 'гонорар', 'заказ']],
      ['Подарки', ['подар']],
      ['Возврат', ['возврат']],
      ['Проценты', ['кэшбэк', 'кешбэк', 'кэшбек', 'процент', 'дивиденд', 'начислен']]
    ]
  };

  function normalizeCatText(s) {
    return String(s || '').toLowerCase().replace(/ё/g, 'е');
  }

  function matchCategoryRules(text, rules) {
    if (!text) return '';
    for (let i = 0; i < rules.length; i++) {
      const words = rules[i][1];
      for (let j = 0; j < words.length; j++) {
        if (text.indexOf(words[j]) !== -1) return rules[i][0];
      }
    }
    return '';
  }

  /**
   * Подбирает стандартную категорию FinTech по категории банка и комментарию.
   * Точная стандартная категория сохраняется; неизвестная категория банка
   * переносится как есть (например, «Переводы»); пустая → «Другое».
   */
  function suggestCategory(type, category, comment) {
    const t = type === 'income' ? 'income' : 'expense';
    const cat = typeof category === 'string' ? category.trim() : '';
    const com = typeof comment === 'string' ? comment.trim() : '';
    const std = CATEGORY_SETS[t].map(function (c) { return c.key; });
    if (cat && cat !== 'Другое' && std.indexOf(cat) !== -1) return cat;
    const rules = CATEGORY_RULES[t];
    const byCat = matchCategoryRules(normalizeCatText(cat), rules);
    if (byCat) return byCat;
    const byCom = matchCategoryRules(normalizeCatText(com), rules);
    if (byCom) return byCom;
    if (cat && std.indexOf(cat) === -1) return cat.slice(0, MAX_CATEGORY_LEN);
    return 'Другое';
  }

  function parseCsvAmount(value) {
    if (typeof value !== 'string' && typeof value !== 'number') return null;
    let t = String(value).replace(/[\u00A0\u202F]/g, ' ').trim();
    t = t.replace(/(₽|rub|руб\.?|rur)/gi, '').replace(/\s+/g, '');
    t = t.replace(/[\u2212\u2013\u2014]/g, '-');
    let neg = false;
    if (t.charAt(0) === '-') { neg = true; t = t.slice(1); }
    else if (t.charAt(0) === '+') t = t.slice(1);
    t = t.replace(',', '.');
    if (!/^\d+(?:\.\d{1,2})?$/.test(t)) return null;
    const parts = t.split('.');
    const kop = Number(parts[0]) * 100 + Number((parts[1] || '').padEnd(2, '0'));
    if (!Number.isSafeInteger(kop)) return null;
    return neg ? -kop : kop;
  }

  function parseCsvDate(value) {
    if (typeof value !== 'string') return null;
    const t = value.trim();
    let m;
    if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(t))) {
      const str = m[1] + '-' + pad2(Number(m[2])) + '-' + pad2(Number(m[3]));
      return isValidDateStr(str) ? str : null;
    }
    if ((m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})/.exec(t))) {
      const str = m[3] + '-' + pad2(Number(m[2])) + '-' + pad2(Number(m[1]));
      return isValidDateStr(str) ? str : null;
    }
    if ((m = /^(\d{1,2})\.(\d{1,2})\.(\d{2})/.exec(t))) {
      const str = (2000 + Number(m[3])) + '-' + pad2(Number(m[2])) + '-' + pad2(Number(m[1]));
      return isValidDateStr(str) ? str : null;
    }
    if ((m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(t))) {
      const str = m[3] + '-' + pad2(Number(m[2])) + '-' + pad2(Number(m[1]));
      return isValidDateStr(str) ? str : null;
    }
    return null;
  }

  function findCsvColumn(header, names) {
    for (let n = 0; n < names.length; n++) {
      for (let i = 0; i < header.length; i++) {
        if (header[i] === names[n]) return i;
      }
    }
    for (let n = 0; n < names.length; n++) {
      for (let i = 0; i < header.length; i++) {
        if (header[i].indexOf(names[n]) !== -1) return i;
      }
    }
    return -1;
  }

  /**
   * Разбирает CSV-выписку банка (или таблицу «дата;сумма;категория;комментарий»).
   * Разделитель определяется автоматически (; , таб), кавычки и "" поддержаны.
   * Возвращает { ok:true, transactions:[{type,amount(копейки),category,comment,date}], skipped }
   * или { ok:false, error:'empty'|'format', skipped? }.
   */
  const CSV_ACCOUNT_NAMES = ['счет', 'account'];
  const CSV_TO_ACCOUNT_NAMES = ['счет получателя', 'счет назначения', 'счет зачисления'];
  const CSV_DATE_NAMES = ['дата операции', 'дата транзакции', 'дата платежа', 'дата', 'transaction date', 'date'];
  const CSV_AMOUNT_NAMES = ['сумма операции', 'сумма платежа', 'сумма', 'amount', 'sum'];
  const CSV_DESC_NAMES = ['описание', 'комментарий', 'назначение платежа', 'назначение', 'description', 'comment', 'memo'];
  const CSV_CAT_NAMES = ['категория', 'category'];
  const CSV_SUBCATEGORY_NAMES = ['подкатегория', 'subcategory'];
  const CSV_TAGS_NAMES = ['теги', 'tags'];
  const CSV_TYPE_NAMES = ['тип операции', 'тип', 'type'];
  const CSV_CURRENCY_NAMES = ['валюта', 'currency'];
  const CSV_FX_AMOUNT_NAMES = ['сумма в валюте', 'сумма валюты', 'fx amount'];
  const CSV_RATE_NAMES = ['курс', 'курс к рублю', 'rate', 'exchange rate'];
  const CSV_TO_CURRENCY_NAMES = ['валюта получателя', 'валюта зачисления', 'to currency'];
  const CSV_TO_AMOUNT_NAMES = ['сумма получателю', 'сумма зачисления', 'to amount'];

  // В CSV новые колонки валюты пишутся как есть (без обёртки csvField:
  // код/число/курс не содержат разделителя, запятая в курсе — десятичный знак).
  function fxCsv(s) {
    return s === undefined || s === null ? '' : String(s);
  }

  function csvHeaderOf(cols) {
    return cols.map(function (s) { return String(s || '').trim().toLowerCase().replace(/ё/g, 'е'); });
  }

  /**
   * Ищет колонку в строке-заголовке: точное совпадение, затем название колонки
   * начинается с ожидаемого имени (без цифр, до 60 символов) — чтобы строки-значения
   * вида «Дата формирования: 27.12.2026, сумма: 100,00» и преамбула «Выписка: дата,
   * сумма» не принимались за заголовок, а длинные заголовки вроде «Дата совершения
   * операции по банковской карте» распознавались.
   */
  function findHeaderColumn(header, names) {
    for (let n = 0; n < names.length; n++) {
      for (let i = 0; i < header.length; i++) {
        if (header[i] === names[n]) return i;
      }
    }
    for (let n = 0; n < names.length; n++) {
      for (let i = 0; i < header.length; i++) {
        const s = header[i];
        if (s.indexOf(names[n]) === 0 && s.length <= 60 && !/\d/.test(s)) return i;
      }
    }
    return -1;
  }

  function parseCsvTransactions(text) {
    if (typeof text !== 'string') return { ok: false, error: 'empty' };
    const clean = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    if (!clean.trim()) return { ok: false, error: 'empty' };

    // Заголовок ищем в первых 25 строках; разделитель определяем по самой строке
    // заголовка (; , таб) — преамбула банка может быть любой длины и без разделителей.
    const lines = clean.split('\n');
    const lineLimit = Math.min(lines.length, 25);
    let headerIdx = -1;
    let delim = '';
    let header = null;
    for (let i = 0; i < lineLimit && headerIdx === -1; i++) {
      const low = lines[i].toLowerCase().replace(/ё/g, 'е');
      const hasDateWord = low.indexOf('дата') !== -1 || low.indexOf('date') !== -1;
      const hasAmountWord = low.indexOf('сумм') !== -1 || low.indexOf('amount') !== -1 || low.indexOf('sum') !== -1;
      if (!hasDateWord || !hasAmountWord) continue;
      for (const cand of [';', '\t', ',']) {
        if (lines[i].indexOf(cand) === -1) continue;
        const cols = splitCsvRows(lines[i] + '\n', cand)[0] || [];
        const h = csvHeaderOf(cols);
        if (findHeaderColumn(h, CSV_DATE_NAMES) !== -1 && findHeaderColumn(h, CSV_AMOUNT_NAMES) !== -1) {
          headerIdx = i;
          delim = cand;
          header = h;
          break;
        }
      }
    }
    if (headerIdx === -1 || !delim) return { ok: false, error: 'format' };

    const rows = splitCsvRows(clean, delim);
    // Если в преамбуле были кавычки с переносом строки, индекс заголовка в rows мог сдвинуться
    if (!rows[headerIdx] || rows[headerIdx].length !== header.length) {
      headerIdx = -1;
      for (let r = 0; r < Math.min(rows.length, 40); r++) {
        const h = csvHeaderOf(rows[r]);
        if (findHeaderColumn(h, CSV_DATE_NAMES) !== -1 && findHeaderColumn(h, CSV_AMOUNT_NAMES) !== -1) {
          headerIdx = r;
          header = h;
          break;
        }
      }
      if (headerIdx === -1) return { ok: false, error: 'format' };
    }

    const iDate = findCsvColumn(header, CSV_DATE_NAMES);
    const iAmount = findCsvColumn(header, CSV_AMOUNT_NAMES);
    const iDesc = findCsvColumn(header, CSV_DESC_NAMES);
    const iSub = findCsvColumn(header, CSV_SUBCATEGORY_NAMES);
    let iCat = findCsvColumn(header, CSV_CAT_NAMES);
    // «подкатегория» содержит «категория» — не путаем её с колонкой категории.
    if (iSub !== -1 && iCat === iSub) iCat = -1;
    const iTags = findCsvColumn(header, CSV_TAGS_NAMES);
    const iType = findCsvColumn(header, CSV_TYPE_NAMES);
    const iFxAmount = findCsvColumn(header, CSV_FX_AMOUNT_NAMES);
    const iRate = findCsvColumn(header, CSV_RATE_NAMES);
    const iToCurrency = findCsvColumn(header, CSV_TO_CURRENCY_NAMES);
    const iToAmount = findCsvColumn(header, CSV_TO_AMOUNT_NAMES);
    // «валюта» — точное совпадение, иначе подстрока, но не «сумма в валюте» и не валюта получателя.
    let iCurrency = -1;
    for (let n = 0; n < CSV_CURRENCY_NAMES.length && iCurrency === -1; n++) {
      iCurrency = header.indexOf(CSV_CURRENCY_NAMES[n]);
    }
    if (iCurrency === -1) {
      for (let n = 0; n < CSV_CURRENCY_NAMES.length && iCurrency === -1; n++) {
        const nm = CSV_CURRENCY_NAMES[n];
        const idx = header.findIndex(function (h, i) {
          return i !== iToCurrency && i !== iFxAmount && h.indexOf(nm) !== -1 &&
            h.indexOf('сумм') === -1 && h.indexOf('amount') === -1 &&
            h.indexOf('получател') === -1 && h.indexOf('зачислен') === -1;
        });
        if (idx !== -1) iCurrency = idx;
      }
    }
    if (iCurrency === iFxAmount || iCurrency === iToCurrency) iCurrency = -1;
    const iToAcc = findCsvColumn(header, CSV_TO_ACCOUNT_NAMES);
    let iAcc = -1;
    for (let n = 0; n < CSV_ACCOUNT_NAMES.length && iAcc === -1; n++) {
      for (let i = 0; i < header.length; i++) {
        if (i === iToAcc) continue;
        if (header[i] === CSV_ACCOUNT_NAMES[n]) { iAcc = i; break; }
      }
      if (iAcc === -1) {
        for (let i = 0; i < header.length; i++) {
          if (i === iToAcc) continue;
          if (header[i].indexOf(CSV_ACCOUNT_NAMES[n]) !== -1) { iAcc = i; break; }
        }
      }
    }
    if (iDate === -1 || iAmount === -1) return { ok: false, error: 'format' };

    const transactions = [];
    let skipped = 0;
    for (let r = headerIdx + 1; r < rows.length; r++) {
      const row = rows[r];
      if (!row || !row.some(function (s) { return String(s || '').trim(); })) continue;
      const date = parseCsvDate(String(row[iDate] || ''));
      const signed = parseCsvAmount(row[iAmount]);
      if (!date || signed === null || signed === 0) { skipped += 1; continue; }
      let type = signed < 0 ? 'expense' : 'income';
      if (iType !== -1) {
        const tv = String(row[iType] || '').toLowerCase();
        if (/перевод|transfer/.test(tv)) type = 'transfer';
        else if (/расход|списан|дебет|debit|expense/.test(tv)) type = 'expense';
        else if (/доход|поступ|кредит|income|credit/.test(tv)) type = 'income';
      }
      const amount = Math.abs(signed);
      if (amount > MAX_AMOUNT_KOPECKS) { skipped += 1; continue; }
      const accountName = iAcc !== -1 ? String(row[iAcc] || '').trim() : '';
      let comment = iDesc !== -1 ? String(row[iDesc] || '').trim() : '';
      comment = comment.slice(0, MAX_COMMENT_LEN);
      if (type === 'transfer') {
        const tr = { type: 'transfer', amount, category: '', comment, date };
        // 0.7.4: валюта списания (у рублёвого перевода тройки нет).
        if (iCurrency !== -1 && iFxAmount !== -1 && iRate !== -1) {
          const cur = normalizeCurrencyCode(String(row[iCurrency] || '').trim());
          if (cur) {
            const fxParsed = parseAmountToKopecks(String(row[iFxAmount] || '').trim().replace(/^[+\-\u2212\u2013]/, ''));
            const rateParsed = parseRateInput(String(row[iRate] || '').trim());
            if (fxParsed !== null && rateParsed.ok) {
              tr.currency = cur;
              tr.fxAmount = fxParsed;
              tr.rate = rateParsed.rate;
            }
          }
        }
        // валюта и сумма зачисления (для кросс-валютных переводов)
        if (iToAmount !== -1) {
          const rawToCur = iToCurrency !== -1 ? String(row[iToCurrency] || '').trim() : '';
          const rawToAmt = String(row[iToAmount] || '').trim();
          if (rawToCur || rawToAmt) {
            const tc = normalizeCurrencyCode(rawToCur);
            if (tc === null) { skipped += 1; continue; }
            // Сумма зачисления — только положительная: знак минус/тире — невалидная строка.
            if (/^[-\u2212\u2013]/.test(rawToAmt)) { skipped += 1; continue; }
            const ta = parseAmountToKopecks(rawToAmt.replace(/^\+/, ''));
            if (ta === null) { skipped += 1; continue; }
            tr.toAmount = ta;
            if (tc) tr.toCurrency = tc;
          }
        }
        if (iAcc !== -1) tr.accountName = accountName;
        if (iToAcc !== -1) tr.toAccountName = String(row[iToAcc] || '').trim();
        transactions.push(tr);
        continue;
      }
      const rawCategory = iCat !== -1 ? String(row[iCat] || '').trim() : '';
      const category = suggestCategory(type, rawCategory, comment);
      const rawSub = iSub !== -1 ? String(row[iSub] || '').trim().replace(/\s+/g, ' ') : '';
      const subcategory = rawSub.slice(0, MAX_SUBCATEGORY_LEN).trim();
      const tags = iTags !== -1 ? normalizeStoredTags(String(row[iTags] || '')) : [];
      // Валюта строки: нужны все три поля (код, сумма в валюте, курс), иначе строка — в рублях.
      let currency = '';
      let fxAmount = 0;
      let rate = 0;
      if (iCurrency !== -1 && iFxAmount !== -1 && iRate !== -1) {
        const cur = normalizeCurrencyCode(String(row[iCurrency] || '').trim());
        if (cur) {
          // Знак суммы в валюте (как и в «Сумме»): ASCII +/−, минус «−» и тире «–».
          const fxParsed = parseAmountToKopecks(String(row[iFxAmount] || '').trim().replace(/^[+\-\u2212\u2013]/, ''));
          const rateParsed = parseRateInput(String(row[iRate] || '').trim());
          if (fxParsed !== null && rateParsed.ok) {
            currency = cur;
            fxAmount = fxParsed;
            rate = rateParsed.rate;
          }
        }
      }
      const tx = { type, amount, category, comment, date };
      if (subcategory) tx.subcategory = subcategory;
      if (tags.length) tx.tags = tags;
      if (currency) {
        tx.currency = currency;
        tx.fxAmount = fxAmount;
        tx.rate = rate;
      }
      if (iAcc !== -1) tx.accountName = accountName;
      transactions.push(tx);
    }
    if (!transactions.length) return { ok: false, error: 'empty', skipped };
    return { ok: true, transactions, skipped };
  }

  function hashKey(s) {
    let h = 5381;
    for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
    return h.toString(36);
  }

  /**
   * Добавляет распарсенные CSV-операции к данным с дедупликацией:
   * id = 'csv-<хэш>'; одинаковые строки в одном файле получают суффикс -2, -3…
   * Повторный импорт того же файла дублей не создаёт.
   */
  function importCsvTransactions(data, list, opts) {
    opts = opts || {};
    const base = normalizeData(data);
    const accounts = listAccounts(base);
    const now = opts.now !== undefined ? opts.now : Date.now();
    const findById = function (id) {
      if (!validAccountId(id)) return null;
      return accounts.find(function (a) { return a.id === id; }) || null;
    };
    const findByName = function (name) {
      const nm = String(name || '').trim().toLowerCase();
      if (!nm) return null;
      return accounts.find(function (a) { return a.name.toLowerCase() === nm; }) || null;
    };
    const optAcc = findById(opts.accountId);
    const existing = Object.create(null);
    for (let i = 0; i < base.transactions.length; i++) existing[base.transactions[i].id] = true;
    const seen = Object.create(null);
    const transactions = base.transactions.slice();
    let added = 0;
    let duplicates = 0;
    let skipped = 0;
    const items = Array.isArray(list) ? list : [];
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (!item) { skipped += 1; continue; }
      if (item.type !== 'income' && item.type !== 'expense' && item.type !== 'transfer') { skipped += 1; continue; }
      let key;
      let input;
      if (item.type === 'transfer') {
        const from = findById(item.accountId) || findByName(item.accountName);
        const to = findById(item.toAccountId) || findByName(item.toAccountName);
        if (!from || !to || from.id === to.id) { skipped += 1; continue; }
        const keyParts = [item.date, 'transfer', item.amount, '', item.comment, from.id, to.id];
        const hasFx = !!(item.currency && Number.isSafeInteger(item.fxAmount) && item.fxAmount > 0 && Number.isSafeInteger(item.rate) && item.rate > 0);
        // Для старых рублёвых переводов ключ прежний; валютные поля дописываем только когда они есть.
        if (hasFx || item.toCurrency || item.toAmount !== undefined) {
          keyParts.push(item.currency || '', item.fxAmount || '', item.rate || '', item.toCurrency || '', item.toAmount || '');
        }
        key = keyParts.join('|');
        input = {
          type: 'transfer', date: item.date, comment: item.comment,
          accountId: from.id === DEFAULT_ACCOUNT_ID ? undefined : from.id,
          toAccountId: to.id
        };
        if (hasFx) {
          input.currency = item.currency;
          input.fxAmountKopecks = item.fxAmount;
          input.rate = item.rate;
        } else {
          input.amountKopecks = item.amount;
        }
        if (item.toAmount !== undefined) input.toAmountKopecks = item.toAmount;
        if (item.toCurrency) input.toCurrency = item.toCurrency;
      } else {
        const acc = findById(item.accountId) || findByName(item.accountName) || optAcc || accounts[0];
        const accId = acc ? acc.id : DEFAULT_ACCOUNT_ID;
        // Для «Основного» ключ прежний — id старых CSV-операций не меняются (дедупликация после обновления).
        key = accId === DEFAULT_ACCOUNT_ID
          ? [item.date, item.type, item.amount, item.category, item.comment].join('|')
          : [item.date, item.type, item.amount, item.category, item.comment, accId].join('|');
        input = {
          type: item.type, amountKopecks: item.amount, category: item.category, date: item.date,
          comment: item.comment, accountId: accId === DEFAULT_ACCOUNT_ID ? undefined : accId,
          subcategory: item.subcategory || '', tags: item.tags || []
        };
        if (item.currency && Number.isSafeInteger(item.fxAmount) && item.fxAmount > 0 && Number.isSafeInteger(item.rate) && item.rate > 0) {
          input.currency = item.currency;
          input.fxAmountKopecks = item.fxAmount;
          input.rate = item.rate;
        }
      }
      const h = hashKey(key);
      const k = (seen[h] || 0) + 1;
      seen[h] = k;
      const id = 'csv-' + h + (k > 1 ? '-' + k : '');
      if (existing[id]) { duplicates += 1; continue; }
      const built = buildTransaction(input, { now: now + added, id: id });
      if (!built.ok) { skipped += 1; continue; }
      // 0.7.4: валюта операции/перевода должна подходить счёту (архивные счета для импорта допустимы).
      if (validateTxAccounts(base, built.tx, null, { allowArchived: true })) { skipped += 1; continue; }
      existing[id] = true;
      transactions.push(built.tx);
      added += 1;
    }
    return {
      data: composeData(transactions, base.recurring, base.budgets, base.goals, base.categories, base.accounts, base.plans, base.settings, extrasOf(base)),
      added,
      duplicates,
      skipped
    };
  }

  // ============================ Импорт Excel .xlsx (0.7.13) ============================
  // Без внешних библиотек: zip читается вручную (central directory + local headers),
  // сжатие — DecompressionStream('deflate-raw'), XML листа — простыми шаблонами,
  // затем таблица превращается в CSV (разделитель «;») и разбирается parseCsvTransactions.

  function xmlDecodeText(s) {
    return String(s)
      .replace(/&#x([0-9a-f]+);/gi, function (m, h) { try { return String.fromCodePoint(parseInt(h, 16)); } catch (e) { return m; } })
      .replace(/&#(\d+);/g, function (m, d) { try { return String.fromCodePoint(Number(d)); } catch (e) { return m; } })
      .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  }

  async function inflateRawBytes(bytes) {
    if (typeof DecompressionStream === 'undefined') throw new Error('no-inflate');
    const ds = new DecompressionStream('deflate-raw');
    const writer = ds.writable.getWriter();
    writer.write(bytes);
    writer.close();
    const reader = ds.readable.getReader();
    const chunks = [];
    let total = 0;
    for (;;) {
      const step = await reader.read();
      if (step.done) break;
      chunks.push(step.value);
      total += step.value.length;
    }
    const out = new Uint8Array(total);
    let off = 0;
    for (let i = 0; i < chunks.length; i++) { out.set(chunks[i], off); off += chunks[i].length; }
    return out;
  }

  /** Central directory zip: { entries: { name: { method, compSize, size, localOff } } } или null. */
  function readZipDirectory(u8) {
    if (!u8 || u8.length < 22) return null;
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    let eocd = -1;
    const minPos = Math.max(0, u8.length - 22 - 65535);
    for (let i = u8.length - 22; i >= minPos; i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) return null;
    const count = dv.getUint16(eocd + 10, true);
    const cdOffset = dv.getUint32(eocd + 16, true);
    const dec = new TextDecoder('utf-8');
    const entries = Object.create(null);
    let p = cdOffset;
    for (let i = 0; i < count && p + 46 <= u8.length; i++) {
      if (dv.getUint32(p, true) !== 0x02014b50) break;
      const method = dv.getUint16(p + 10, true);
      const compSize = dv.getUint32(p + 20, true);
      const size = dv.getUint32(p + 24, true);
      const nameLen = dv.getUint16(p + 28, true);
      const extraLen = dv.getUint16(p + 30, true);
      const commentLen = dv.getUint16(p + 32, true);
      const localOff = dv.getUint32(p + 42, true);
      if (p + 46 + nameLen > u8.length) break;
      const name = dec.decode(u8.subarray(p + 46, p + 46 + nameLen));
      entries[name] = { method: method, compSize: compSize, size: size, localOff: localOff };
      p += 46 + nameLen + extraLen + commentLen;
    }
    return { entries: entries, dv: dv };
  }

  async function readZipText(u8, entry) {
    if (!entry) return null;
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    const off = entry.localOff;
    if (off + 30 > u8.length || dv.getUint32(off, true) !== 0x04034b50) return null;
    const nameLen = dv.getUint16(off + 26, true);
    const extraLen = dv.getUint16(off + 28, true);
    const start = off + 30 + nameLen + extraLen;
    if (start + entry.compSize > u8.length) return null;
    const data = u8.subarray(start, start + entry.compSize);
    let raw;
    if (entry.method === 0) raw = data;
    else if (entry.method === 8) raw = await inflateRawBytes(data);
    else return null;
    return new TextDecoder('utf-8').decode(raw);
  }

  /** Общие строки xl/sharedStrings.xml: массив строк (rich text склеивается). */
  function parseXlsxSharedStrings(xml) {
    const out = [];
    if (!xml) return out;
    const re = /<si\b[^>]*>([\s\S]*?)<\/si>/g;
    let m;
    while ((m = re.exec(xml)) !== null) {
      let txt = '';
      const tre = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
      let t;
      while ((t = tre.exec(m[1])) !== null) txt += xmlDecodeText(t[1]);
      out.push(txt);
    }
    return out;
  }

  /** Лист xlsx → строки (массив массивов строк); пустые строки пропускаются. */
  function parseXlsxSheetRows(xml, shared) {
    const rows = [];
    const rowRe = /<row\b[^>]*>([\s\S]*?)<\/row>/g;
    let rm;
    while ((rm = rowRe.exec(xml)) !== null) {
      const cells = [];
      const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
      let cm;
      let autoIdx = 0;
      while ((cm = cellRe.exec(rm[1])) !== null) {
        const attrs = cm[1] || '';
        const inner = cm[2] || '';
        const ref = /r="([A-Z]+)\d+"/.exec(attrs);
        let idx = autoIdx;
        if (ref) {
          idx = 0;
          for (let k = 0; k < ref[1].length; k++) idx = idx * 26 + (ref[1].charCodeAt(k) - 64);
          idx -= 1;
        }
        autoIdx = idx + 1;
        const t = /t="([^"]+)"/.exec(attrs);
        const vm = /<v>([\s\S]*?)<\/v>/.exec(inner);
        let val = '';
        if (t && t[1] === 's') {
          const si = vm ? Number(vm[1]) : NaN;
          val = Number.isInteger(si) && shared[si] !== undefined ? shared[si] : '';
        } else if (t && t[1] === 'inlineStr') {
          let txt = '';
          const tre = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
          let tt;
          while ((tt = tre.exec(inner)) !== null) txt += xmlDecodeText(tt[1]);
          val = txt;
        } else if (t && t[1] === 'str') {
          val = vm ? xmlDecodeText(vm[1]) : '';
        } else if (t && t[1] === 'b') {
          val = vm && vm[1] === '1' ? 'TRUE' : 'FALSE';
        } else if (t && t[1] === 'e') {
          val = '';
        } else {
          val = vm ? xmlDecodeText(vm[1]) : '';
        }
        cells[idx] = val;
      }
      const arr = [];
      for (let k = 0; k < cells.length; k++) arr.push(cells[k] === undefined ? '' : String(cells[k]));
      if (arr.some(function (s) { return s !== ''; })) rows.push(arr);
    }
    return rows;
  }

  /** Серийное число даты Excel (система 1900) → 'YYYY-MM-DD'. */
  function excelSerialToDateStr(n) {
    if (!Number.isFinite(n) || n < 1 || n > 2958465) return '';
    const ms = Math.round((n - 25569) * 86400000);
    const d = new Date(ms);
    return d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate());
  }

  function xlsxCsvCell(s) {
    const v = String(s === undefined || s === null ? '' : s);
    if (/[";\r\n]/.test(v)) return '"' + v.replace(/"/g, '""') + '"';
    return v;
  }

  /**
   * Импорт выписки Excel .xlsx (0.7.13): ArrayBuffer/Uint8Array → { ok, transactions, skipped }
   * или { ok:false, error:'format'|'empty' }. Колонки — как у CSV («Дата», «Сумма», …),
   * серийные даты Excel переводятся в YYYY-MM-DD. Только локально, без сети.
   */
  async function parseXlsxTransactions(buffer) {
    try {
      const u8 = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
      const zip = readZipDirectory(u8);
      if (!zip) return { ok: false, error: 'format' };
      let sheetPath = 'xl/worksheets/sheet1.xml';
      const wb = await readZipText(u8, zip.entries['xl/workbook.xml']);
      const rels = await readZipText(u8, zip.entries['xl/_rels/workbook.xml.rels']);
      if (wb && rels) {
        const sm = /<sheet\b[^>]*?r:id="([^"]+)"[^>]*>/.exec(wb);
        if (sm) {
          const rid = sm[1];
          const rm = new RegExp('<Relationship\\b[^>]*Id="' + rid + '"[^>]*Target="([^"]+)"').exec(rels)
            || new RegExp('<Relationship\\b[^>]*Target="([^"]+)"[^>]*Id="' + rid + '"').exec(rels);
          if (rm) {
            const target = rm[1];
            sheetPath = target.charAt(0) === '/' ? target.slice(1) : 'xl/' + target.replace(/^\.\//, '');
          }
        }
      }
      if (!zip.entries[sheetPath]) {
        const alt = Object.keys(zip.entries).find(function (k) { return /^xl\/worksheets\/sheet\d+\.xml$/.test(k); });
        if (!alt) return { ok: false, error: 'format' };
        sheetPath = alt;
      }
      const sheetXml = await readZipText(u8, zip.entries[sheetPath]);
      if (!sheetXml) return { ok: false, error: 'format' };
      const shared = parseXlsxSharedStrings(await readZipText(u8, zip.entries['xl/sharedStrings.xml']));
      const rows = parseXlsxSheetRows(sheetXml, shared);
      if (!rows.length) return { ok: false, error: 'empty' };
      // Заголовок ищем в первых 25 строках (как в CSV), серийные даты Excel переводим в дату.
      let header = null;
      let headerIdx = -1;
      for (let i = 0; i < Math.min(rows.length, 25) && headerIdx === -1; i++) {
        const h = csvHeaderOf(rows[i]);
        if (findHeaderColumn(h, CSV_DATE_NAMES) !== -1 && findHeaderColumn(h, CSV_AMOUNT_NAMES) !== -1) {
          header = h;
          headerIdx = i;
        }
      }
      if (headerIdx === -1) return parseCsvTransactions(rows.map(function (r) { return r.map(xlsxCsvCell).join(';'); }).join('\n'));
      const dateIdx = findHeaderColumn(header, CSV_DATE_NAMES);
      if (dateIdx >= 0) {
        for (let r = headerIdx + 1; r < rows.length; r++) {
          const v = String(rows[r][dateIdx] || '').trim();
          if (/^\d{5}(?:\.\d+)?$/.test(v)) {
            const ds = excelSerialToDateStr(Number(v));
            if (ds) rows[r][dateIdx] = ds;
          }
        }
      }
      const csv = rows.map(function (r) { return r.map(xlsxCsvCell).join(';'); }).join('\n');
      return parseCsvTransactions(csv);
    } catch (e) {
      return { ok: false, error: 'format' };
    }
  }

  // ===== 0.7.67: PDF-выписки — прототип извлечения текста и разбора строк (без внешних библиотек) =====
  // Умеет: PDF с текстовым слоем, потоки FlateDecode (zlib) через DecompressionStream, строки
  // Tj/TJ/'/" в BT…ET, hex-строки через ToUnicode CMap (bfchar/bfrange), per-font CMap
  // (/Font << /Имя N 0 R >> или /Font N 0 R, переключение по Tf). Не умеет: сканы,
  // DCTDecode/ASCII85 и прочие фильтры, сложные вёрстки; имена шрифтов считаются уникальными
  // в файле (одинаковый /F1 на разных страницах — берётся первый).
  // Разбор строк — эвристика (дата в начале строки, сумма с копейками/знаком/валютой).

  function pdfBytesToLatin1(bytes) {
    let s = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      s += String.fromCharCode.apply(null, bytes.subarray(i, Math.min(bytes.length, i + chunk)));
    }
    return s;
  }

  function pdfLatin1ToBytes(s) {
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 0xff;
    return out;
  }

  // 0.7.68: лимиты разбора PDF (недоверенный вход): вход 5 МБ, поток 2 МБ, всего текста 4 МБ.
  const PDF_MAX_INPUT_BYTES = 5 * 1024 * 1024;
  const PDF_MAX_STREAM_BYTES = 2 * 1024 * 1024;
  const PDF_MAX_TOTAL_BYTES = 4 * 1024 * 1024;

  /** zlib-распаковка (PDF FlateDecode) через DecompressionStream с ограничением размера. */
  async function pdfInflate(bytes, maxBytes) {
    if (typeof DecompressionStream !== 'function' || typeof Blob !== 'function' || typeof Response !== 'function') return { ok: false, error: 'unsupported' };
    const limit = Number.isFinite(maxBytes) && maxBytes > 0 ? maxBytes : PDF_MAX_STREAM_BYTES;
    try {
      const ds = new DecompressionStream('deflate');
      const reader = new Blob([bytes]).stream().pipeThrough(ds).getReader();
      const chunks = [];
      let total = 0;
      while (true) {
        const r = await reader.read();
        if (r.done) break;
        total += r.value.length;
        if (total > limit) {
          try { await reader.cancel(); } catch (e) { /* уже закрыт */ }
          return { ok: false, error: 'limit' };
        }
        chunks.push(r.value);
      }
      const out = new Uint8Array(total);
      let off = 0;
      for (let k = 0; k < chunks.length; k++) { out.set(chunks[k], off); off += chunks[k].length; }
      return { ok: true, bytes: out };
    } catch (e) { return { ok: false, error: 'inflate' }; }
  }

  /** Разбор CMap (ToUnicode): beginbfchar/beginbfrange → { map: Map код → строка, width: 1|2 }. */
  function pdfParseCMap(text) {
    const map = new Map();
    // Назначение может быть 2 hex (1 байт) или 4+ hex (UTF-16BE, в т.ч. суррогаты).
    const hexToStr = function (hex) {
      if (hex.length <= 4) return String.fromCharCode(parseInt(hex, 16));
      let s = '';
      for (let i = 0; i + 4 <= hex.length; i += 4) s += String.fromCharCode(parseInt(hex.substr(i, 4), 16));
      return s;
    };
    let m;
    const reChar = /beginbfchar([\s\S]*?)endbfchar/g;
    while ((m = reChar.exec(text))) {
      const re = /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g;
      let p;
      while ((p = re.exec(m[1]))) map.set(parseInt(p[1], 16), hexToStr(p[2]));
    }
    const reRange = /beginbfrange([\s\S]*?)endbfrange/g;
    while ((m = reRange.exec(text))) {
      const re = /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*(?:<([0-9A-Fa-f]+)>|\[([^\]]*)\])/g;
      let p;
      while ((p = re.exec(m[1]))) {
        const lo = parseInt(p[1], 16), hi = parseInt(p[2], 16);
        if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi < lo) continue;
        if (p[3]) {
          const base = p[3];
          const prefix = base.slice(0, Math.max(0, base.length - 4));
          const lastStart = parseInt(base.substr(base.length - 4), 16);
          for (let code = lo; code <= hi && code - lo < 65536; code++) {
            map.set(code, hexToStr(prefix + ('0000' + (lastStart + code - lo).toString(16)).slice(-4)));
          }
        } else if (p[4]) {
          const arr = p[4].match(/<([0-9A-Fa-f]+)>/g) || [];
          for (let k = 0; k < arr.length && lo + k <= hi; k++) map.set(lo + k, hexToStr(arr[k].slice(1, -1)));
        }
      }
    }
    // Ширина кода — из begincodespacerange (<0000> <FFFF> → 2 байта; по умолчанию 1).
    let width = 1;
    const cs = /begincodespacerange([\s\S]*?)endcodespacerange/.exec(text);
    if (cs) {
      const m = /<([0-9A-Fa-f]+)>/.exec(cs[1]);
      if (m) width = m[1].length > 2 ? 2 : 1;
    }
    return { map: map, width: width };
  }

  /** Декодирование hex-строки через CMap (или Latin-1 без CMap): width — 1 или 2 байта на код. */
  function pdfDecodeHex(bytes, cmap) {
    let s = '';
    const map = cmap && cmap.map;
    if (map && map.size) {
      const width = cmap.width === 2 ? 2 : 1;
      for (let i = 0; i + width <= bytes.length; i += width) {
        const code = width === 2 ? ((bytes[i] << 8) | bytes[i + 1]) : bytes[i];
        if (map.has(code)) s += map.get(code);
        else if (width === 1) s += String.fromCharCode(code);
      }
      return s;
    }
    for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return s;
  }

  /** Декодирование literal-строки: для 1-байтового CMap — по карте, иначе Latin-1. */
  function pdfDecodeLiteral(str, cmap) {
    const map = cmap && cmap.map;
    if (!map || !map.size || cmap.width !== 1) return str;
    let s = '';
    for (let i = 0; i < str.length; i++) {
      const code = str.charCodeAt(i) & 0xff;
      s += map.has(code) ? map.get(code) : String.fromCharCode(code);
    }
    return s;
  }

  /** Токенизатор контента PDF: строки (...), hex <...>, массивы [...], числа и операторы. */
  function pdfTokenizeContent(src) {
    let i = 0;
    const n = src.length;
    function readString() {
      let j = i + 1, depth = 1, out = '';
      while (j < n && depth > 0) {
        const c = src[j];
        if (c === '\\') {
          const e = src[j + 1];
          if (e === 'n') { out += '\n'; j += 2; }
          else if (e === 'r') { out += '\r'; j += 2; }
          else if (e === 't') { out += '\t'; j += 2; }
          else if (e === 'b') { out += '\b'; j += 2; }
          else if (e === 'f') { out += '\f'; j += 2; }
          else if (e === '\r') { j += (src[j + 2] === '\n') ? 3 : 2; }
          else if (e === '\n') { j += 2; }
          else if (e >= '0' && e <= '7') {
            let oct = e, k = j + 2, cnt = 1;
            while (cnt < 3 && src[k] >= '0' && src[k] <= '7') { oct += src[k]; k++; cnt++; }
            out += String.fromCharCode(parseInt(oct, 8) & 0xff); j = k;
          } else if (e === undefined) { j++; }
          else { out += e; j += 2; }
          continue;
        }
        if (c === '(') { depth++; out += c; j++; continue; }
        if (c === ')') { depth--; j++; if (depth === 0) break; out += c; continue; }
        out += c; j++;
      }
      i = j;
      return out;
    }
    function readHex() {
      let j = i + 1, hex = '';
      while (j < n && src[j] !== '>') { if (/[0-9A-Fa-f]/.test(src[j])) hex += src[j]; j++; }
      i = Math.min(n, j + 1);
      if (hex.length % 2) hex += '0';
      const bytes = [];
      for (let k = 0; k < hex.length; k += 2) bytes.push(parseInt(hex.substr(k, 2), 16));
      return bytes;
    }
    function wordToken(w) {
      if (w.charAt(0) === '/') return { t: 'name', v: w };
      return /^[+-]?(\d+\.?\d*|\.\d+)$/.test(w) ? { t: 'num', v: parseFloat(w) } : { t: 'op', v: w };
    }
    const tokens = [];
    while (i < n) {
      const ch = src[i];
      if (ch === ' ' || ch === '\n' || ch === '\r' || ch === '\t' || ch === '\f' || ch === '\0') { i++; continue; }
      if (ch === '%') { while (i < n && src[i] !== '\n' && src[i] !== '\r') i++; continue; }
      if (ch === '(') { tokens.push({ t: 'str', v: readString() }); continue; }
      if (ch === '<') {
        if (src[i + 1] === '<') { i += 2; continue; }
        tokens.push({ t: 'hex', v: readHex() }); continue;
      }
      if (ch === '>') { i += (src[i + 1] === '>') ? 2 : 1; continue; }
      if (ch === '[') {
        i++;
        const arr = [];
        while (i < n && src[i] !== ']') {
          const c = src[i];
          if (c === '(') { arr.push({ t: 'str', v: readString() }); continue; }
          if (c === '<' && src[i + 1] !== '<') { arr.push({ t: 'hex', v: readHex() }); continue; }
          if (c === ' ' || c === '\n' || c === '\r' || c === '\t' || c === '\f') { i++; continue; }
          if (c === '<') { i += 2; continue; }
          if (c === '>' || c === '[' || c === ']') { i++; continue; }
          let j = i;
          while (j < n && !/[\s\[\]()<>{}%]/.test(src[j])) j++;
          if (j === i) { i++; continue; }
          arr.push(wordToken(src.slice(i, j)));
          i = j;
        }
        i++;
        tokens.push({ t: 'arr', v: arr });
        continue;
      }
      if (ch === ']' || ch === '{' || ch === '}') { i++; continue; }
      let j = i;
      while (j < n && !/[\s\[\]()<>{}%]/.test(src[j])) j++;
      if (j === i) { i++; continue; }
      tokens.push(wordToken(src.slice(i, j)));
      i = j;
    }
    return tokens;
  }

  /**
   * Контент страницы (BT…ET) → текст. Новая строка — при смене Y (Td/TD с dy≠0, Tm с новым f,
   * T*, ET/BT, '); при сдвиге по X на том же Y (ячейки таблицы) — пробел. TJ: кернинг ≤ -120 — пробел.
   * 0.7.69: Tf /Имя выбирает CMap шрифта из fontMaps (per-font), иначе — общий cmap.
   */
  function pdfContentText(src, cmap, fontMaps) {
    const tokens = pdfTokenizeContent(src);
    const stack = [];
    let text = '';
    let line = '';
    let lastY = null;
    let cur = cmap;
    const newline = function () { if (line.trim()) text += line + '\n'; line = ''; };
    const space = function () { if (line && !/\s$/.test(line)) line += ' '; };
    const decode = function (tk) {
      if (tk.t === 'str') return pdfDecodeLiteral(tk.v, cur);
      if (tk.t === 'hex') return pdfDecodeHex(tk.v, cur);
      return '';
    };
    const lastNum = function (back) {
      for (let q = stack.length - 1 - (back || 0); q >= 0; q--) if (stack[q].t === 'num') return stack[q].v;
      return null;
    };
    for (let k = 0; k < tokens.length; k++) {
      const tk = tokens[k];
      if (tk.t !== 'op') { stack.push(tk); continue; }
      const op = tk.v;
      if (op === 'Tj' || op === "'" || op === '"') {
        if (op !== 'Tj') { newline(); lastY = null; }
        if (stack.length) line += decode(stack[stack.length - 1]);
      } else if (op === 'TJ') {
        const arr = stack.length && stack[stack.length - 1].t === 'arr' ? stack[stack.length - 1].v : [];
        for (let q = 0; q < arr.length; q++) {
          const el = arr[q];
          if (el.t === 'num') { if (el.v <= -120) space(); }
          else line += decode(el);
        }
      } else if (op === 'Td' || op === 'TD') {
        const ty = lastNum(0), tx = lastNum(1);
        if (ty !== null && ty !== 0) { newline(); lastY = null; }
        else if (tx !== null && tx !== 0) space();
      } else if (op === 'Tm') {
        const y = lastNum(0);
        if (y !== null && lastY !== null && Math.abs(y - lastY) < 0.5) space();
        else newline();
        if (y !== null) lastY = y;
      } else if (op === 'Tf') {
        let nm = '';
        for (let q = stack.length - 1; q >= 0; q--) { if (stack[q].t === 'name') { nm = stack[q].v; break; } }
        const key = nm.charAt(0) === '/' ? nm.slice(1) : nm;
        cur = (fontMaps && key && fontMaps[key]) || cmap;
      } else if (op === 'T*' || op === 'ET' || op === 'BT') {
        newline();
        lastY = null;
      }
      stack.length = 0;
    }
    newline();
    return text;
  }

  /**
   * 0.7.67: извлечь текст из PDF с текстовым слоем.
   * → { ok:true, lines, text, cmapSize } | { ok:false, error:'empty'|'format'|'unsupported'|'limit'|'notext' }
   */
  async function extractPdfText(input) {
    let bytes;
    try { bytes = input instanceof Uint8Array ? input : new Uint8Array(input || []); } catch (e) { return { ok: false, error: 'empty' }; }
    if (!bytes.length) return { ok: false, error: 'empty' };
    if (bytes.length > PDF_MAX_INPUT_BYTES) return { ok: false, error: 'limit' };
    if (pdfBytesToLatin1(bytes.subarray(0, 5)) !== '%PDF-') return { ok: false, error: 'format' };
    if (typeof DecompressionStream !== 'function' || typeof Blob !== 'function' || typeof Response !== 'function') return { ok: false, error: 'unsupported' };
    const raw = pdfBytesToLatin1(bytes);
    const contents = [];
    const cmapTexts = [];
    const streamTextByObj = Object.create(null);
    // Словари объектов (без потоков и до stream) — для /ToUnicode и /Font. Поиск терминатора
    // ограничен окном 8 КБ и линейным проходом: битый файл с тысячами «N 0 obj» без endobj не тормозит.
    const dicts = Object.create(null);
    try {
      const markRe = /(\d+)\s+0\s+obj\b/g;
      let dm;
      let guard = 0;
      while ((dm = markRe.exec(raw)) && guard < 5000) {
        guard++;
        const from = markRe.lastIndex;
        const win = raw.slice(from, from + 8000);
        const endObj = win.indexOf('endobj');
        const endSt = win.indexOf('stream');
        let cut = -1;
        if (endObj !== -1 && (endSt === -1 || endObj < endSt)) cut = endObj;
        else if (endSt !== -1) cut = endSt;
        if (cut !== -1) dicts[dm[1]] = win.slice(0, cut);
      }
    } catch (e) { /* словари не обязательны */ }
    let totalInflated = 0;
    let pos = 0;
    while (true) {
      const st = raw.indexOf('stream', pos);
      if (st === -1) break;
      if (st >= 3 && raw.substr(st - 3, 3) === 'end') { pos = st + 6; continue; }
      if (st > 0 && !/[\s\d>]/.test(raw[st - 1])) { pos = st + 6; continue; }
      let dataStart = st + 6;
      if (raw[dataStart] === '\r') dataStart++;
      if (raw[dataStart] === '\n') dataStart++;
      const en = raw.indexOf('endstream', dataStart);
      if (en === -1) break;
      // Номер объекта этого потока (последний «N 0 obj» перед stream) — для /ToUnicode N 0 R.
      let objNum = null;
      const tail = raw.slice(Math.max(0, st - 4000), st);
      const om = tail.match(/(\d+)\s+0\s+obj\b/g);
      if (om) {
        const numM = /(\d+)/.exec(om[om.length - 1]);
        if (numM) objNum = numM[1];
      }
      let dataEnd = en;
      if (dataEnd > dataStart && raw[dataEnd - 1] === '\n') dataEnd--;
      if (dataEnd > dataStart && raw[dataEnd - 1] === '\r') dataEnd--;
      // Словарь потока — от начала объекта (prev obj) до stream: вложенный DecodeParms после
      // /Filter не должен скрывать фильтр. Запасной вариант — от последнего <<.
      const objPos = raw.lastIndexOf('obj', st);
      const dictStart = raw.lastIndexOf('<<', st);
      let dict = '';
      if (objPos !== -1 && st - objPos < 8000) dict = raw.slice(objPos, st);
      else if (dictStart !== -1 && st - dictStart < 4000) dict = raw.slice(dictStart, st);
      const rawBytes = pdfLatin1ToBytes(raw.slice(dataStart, dataEnd));
      const filterM = /\/Filter\s*(\[[^\]]*\]|\/\w+)/.exec(dict);
      let dataBytes = rawBytes;
      if (filterM) {
        if (!/FlateDecode|\/Fl(?![A-Za-z])/i.test(filterM[1])) { pos = en + 9; continue; }
        // Суммарный лимит: если остаток исчерпан — сразу ошибка limit (не даём обнулить/подменить лимит).
        const remaining = PDF_MAX_TOTAL_BYTES - totalInflated;
        if (remaining <= 0) return { ok: false, error: 'limit' };
        const inf = await pdfInflate(rawBytes, Math.min(PDF_MAX_STREAM_BYTES, remaining));
        if (!inf.ok) {
          if (inf.error === 'limit') return { ok: false, error: 'limit' };
          pos = en + 9; continue;
        }
        totalInflated += inf.bytes.length;
        dataBytes = inf.bytes;
      }
      const text = pdfBytesToLatin1(dataBytes);
      if (/begincmap|beginbfchar|beginbfrange/.test(text)) {
        // 0.7.74: больше 32 CMap или 40 потоков контента — явная ошибка limit (без молчаливой потери страниц).
        if (cmapTexts.length >= 32) return { ok: false, error: 'limit' };
        cmapTexts.push(text);
        if (objNum !== null && !streamTextByObj[objNum]) streamTextByObj[objNum] = text;
      } else if (/\bBT\b/.test(text) && /\bET\b/.test(text)) {
        if (contents.length >= 40) return { ok: false, error: 'limit' };
        contents.push(text);
      }
      pos = en + 9;
    }
    if (!contents.length) return { ok: false, error: 'notext' };
    // 0.7.69: per-font CMap — /Font << /Имя N 0 R >> → N /ToUnicode M 0 R → поток CMap M.
    const fontToCmapObj = Object.create(null);
    Object.keys(dicts).forEach(function (k) {
      const tu = /\/ToUnicode\s+(\d+)\s+0\s+R/.exec(dicts[k]);
      if (tu) fontToCmapObj[k] = tu[1];
    });
    const fontMaps = Object.create(null);
    try {
      // /Font может быть прямым словарём << … >> или косвенной ссылкой N 0 R (словарь объекта N).
      const blockRe = /\/Font\s*(<<[\s\S]{0,6000}?>>|(\d+)\s+0\s+R)/g;
      let fm;
      let guard2 = 0;
      while ((fm = blockRe.exec(raw)) && guard2 < 500) {
        guard2++;
        const inner = fm[2] ? (dicts[fm[2]] || '') : fm[1];
        const refRe = /\/([A-Za-z0-9_.+-]+)\s+(\d+)\s+0\s+R/g;
        let rm;
        while ((rm = refRe.exec(inner))) {
          const cmapObj = fontToCmapObj[rm[2]];
          if (cmapObj && streamTextByObj[cmapObj] && !fontMaps[rm[1]]) fontMaps[rm[1]] = pdfParseCMap(streamTextByObj[cmapObj]);
        }
      }
    } catch (e) { /* без per-font остаётся общий CMap */ }
    // Общий (fallback) CMap: ширина 2 байта, если хоть один CMap 2-байтовый.
    const cmap = { map: new Map(), width: 1 };
    cmapTexts.forEach(function (t) {
      const parsed = pdfParseCMap(t);
      if (parsed.width === 2) cmap.width = 2;
      parsed.map.forEach(function (v, k) { if (!cmap.map.has(k)) cmap.map.set(k, v); });
    });
    let out = '';
    contents.forEach(function (c) { out += pdfContentText(c, cmap, fontMaps); });
    const lines = out.split(/\r?\n/)
      .map(function (l) { return l.replace(/[\u00a0\u202f]/g, ' ').replace(/\s+/g, ' ').trim(); })
      .filter(function (l) { return l.length > 0; });
    if (!lines.length) return { ok: false, error: 'notext' };
    let cmapSize = cmap.map.size;
    Object.keys(fontMaps).forEach(function (k) { cmapSize += fontMaps[k].map.size; });
    return { ok: true, lines: lines, text: lines.join('\n'), cmapSize: cmapSize };
  }

  /**
   * 0.7.67: эвристический разбор строк выписки: дата в начале строки + первая сумма; описание —
   * остальной текст. Сумма: копейки через , или .; «1.250,00»/«1 250,00» — тысячи разделителем,
   * копейки после запятой; целое число без копеек — рубли. Дата проверяется календарно
   * (isValidDateStr). Служебные строки (остаток/баланс/итого/…) пропускаются. Дубли не
   * отбрасываются: id — с порядковым номером (идентичность решает импорт/предпросмотр).
   * → массив { id, date:'YYYY-MM-DD', amount (копейки, минус — списание), comment }.
   */
  function parsePdfStatementLines(text) {
    const lines = String(text || '').split(/\r?\n/);
    const items = [];
    // \b в JS не работает с кириллицей — границу слова проверяем явно (пробел/конец/двоеточие).
    const skipRe = /^(остаток|баланс|итого|всего|доступно|лимит|задолженность|страница|стр\.|выписка|дата операции|период)(?:\s|$|:)/i;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].replace(/[\u00a0\u202f]/g, ' ').replace(/\s+/g, ' ').trim();
      if (!line) continue;
      const dm = /^(\d{1,2})[.\/](\d{1,2})[.\/](\d{4})(?:\s|$)/.exec(line);
      if (!dm) continue;
      const d = Number(dm[1]), mo = Number(dm[2]), y = Number(dm[3]);
      if (d < 1 || d > 31 || mo < 1 || mo > 12 || y < 1990 || y > 2100) continue;
      const date = String(y) + '-' + ('0' + mo).slice(-2) + '-' + ('0' + d).slice(-2);
      if (!isValidDateStr(date)) continue;
      // Время (12:30) из остатка убираем, чтобы не принять его за сумму.
      const rest = line.slice(dm[0].length).trim()
        .replace(/\b\d{1,2}:\d{2}(?::\d{2})?\b/g, ' ')
        // 0.7.74: «1,250.00» (запятая — тысячи, точка — копейки) → «1 250.00», чтобы не резать в «1,25».
        .replace(/(\d),(?=\d{3}\b)/g, '$1 ');
      // Знак суммы: обычный +/-, а также Unicode-минус/тире − – — (в PDF часто «−1 250,00»).
      const reAmt = /([+\-\u2212\u2013\u2014])?\s*(\d{1,3}(?:[ .]\d{3})+|\d+)(?:[.,](\d{2}))?(?:\s*(?:₽|руб\.?|RUB))?/g;
      const isMinus = function (sign) { return !!sign && sign !== '+'; };
      let best = null, m;
      while ((m = reAmt.exec(rest))) {
        const frac = m[3];
        const hasCurrency = /₽|руб|RUB/i.test(m[0]);
        // Целые числа без копеек/знака/валюты принимаем только как запасной вариант.
        if (!frac && !(m[1] || hasCurrency)) { if (!best) best = { pending: true, m: m }; continue; }
        const intPart = parseInt(m[2].replace(/[ .]/g, ''), 10);
        const total = intPart * 100 + parseInt(frac || '0', 10);
        if (!Number.isSafeInteger(total) || total <= 0) continue;
        best = { amount: isMinus(m[1]) ? -total : total, raw: m[0].trim(), index: m.index, length: m[0].length };
        break;
      }
      if (best && best.pending) {
        const m2 = best.m;
        const intPart = parseInt(m2[2].replace(/[ .]/g, ''), 10);
        const total = intPart * 100;
        best = Number.isSafeInteger(total) && total > 0 ? { amount: isMinus(m2[1]) ? -total : total, raw: m2[0].trim(), index: m2.index, length: m2[0].length } : null;
      }
      if (!best) continue;
      let comment = (rest.slice(0, best.index) + ' ' + rest.slice(best.index + best.length)).replace(/\s+/g, ' ').trim();
      if (!comment || comment.length > 200) continue;
      if (skipRe.test(comment)) continue;
      items.push({ id: 'pdf-' + date + '-' + best.amount + '-' + (items.length + 1), date: date, amount: best.amount, comment: comment });
    }
    return items;
  }

  /**
   * 0.7.70: строки PDF → кандидаты импорта в формате CSV-выписки (минус — расход, плюс — доход;
   * категория пустая — подберётся при импорте). Нулевые/битые строки пропускаются.
   */
  function pdfItemsToCsvTransactions(items) {
    const list = [];
    (Array.isArray(items) ? items : []).forEach(function (it) {
      // 0.7.74: битые/несуществующие даты (2026-02-30, 'abc') в кандидаты не попадают.
      if (!it || typeof it.date !== 'string' || !isValidDateStr(it.date) || !Number.isSafeInteger(it.amount) || it.amount === 0) return;
      const type = it.amount < 0 ? 'expense' : 'income';
      const comment = String(it.comment || '').slice(0, MAX_COMMENT_LEN);
      // Категория подбирается по описанию, как при импорте CSV (suggestCategory).
      list.push({ type: type, date: it.date, amount: Math.abs(it.amount), category: suggestCategory(type, '', comment), comment: comment });
    });
    return list;
  }

  /** 0.7.74: первые N операций для предпросмотра импорта и сколько ещё осталось. */
  function csvPreviewRows(list, max) {
    const arr = Array.isArray(list) ? list : [];
    const m = Number.isFinite(max) && max > 0 ? Math.floor(max) : 8;
    return { rows: arr.slice(0, m), more: Math.max(0, arr.length - m), total: arr.length };
  }

  /**
   * 0.7.67: PDF-выписка → текст → строки операций (прототип). 0.7.70: transactions — в формате
   * CSV-выписки (для importCsvTransactions / предпросмотра в UI).
   * → { ok:true, items, count, transactions, text, cmapSize } | { ok:false, error, text?, cmapSize? }.
   * Текст извлечён, но строк-операций нет → error:'norows' (чтобы не выглядело как «0 импортировано»).
   */
  async function parsePdfTransactions(input) {
    const res = await extractPdfText(input);
    if (!res.ok) return { ok: false, error: res.error };
    const items = parsePdfStatementLines(res.text);
    if (!items.length) return { ok: false, error: 'norows', text: res.text, cmapSize: res.cmapSize };
    return { ok: true, items: items, count: items.length, transactions: pdfItemsToCsvTransactions(items), text: res.text, cmapSize: res.cmapSize };
  }

  // ============================ Экспорт / импорт / хранилище ============================

  /** Готовит объект резервной копии для скачивания в JSON. */
  function exportData(data, now, profileName) {
    const base = normalizeData(data);
    const ts = now === undefined ? Date.now() : now;
    const out = {
      app: APP_ID,
      version: DATA_VERSION,
      exportedAt: new Date(ts).toISOString(),
      transactions: base.transactions.map(function (t) {
        const tx = { id: t.id, type: t.type, amount: t.amount, category: t.category, date: t.date, comment: t.comment, createdAt: t.createdAt };
        if (t.accountId) tx.accountId = t.accountId;
        if (t.type === 'transfer' && t.toAccountId) tx.toAccountId = t.toAccountId;
        if (t.subcategory) tx.subcategory = t.subcategory;
        if (t.tags && t.tags.length) tx.tags = t.tags.slice();
        if (t.splits && t.splits.length) {
          tx.splits = t.splits.map(function (p) {
            const o = { category: p.category, amount: p.amount };
            if (p.subcategory) o.subcategory = p.subcategory;
            return o;
          });
        }
        if (t.currency) {
          tx.currency = t.currency;
          tx.fxAmount = t.fxAmount;
          tx.rate = t.rate;
        }
        if (t.toAmount !== undefined) {
          tx.toAmount = t.toAmount;
          if (t.toCurrency) tx.toCurrency = t.toCurrency;
        }
        return tx;
      }),
      recurring: base.recurring.map(function (r) {
        const rec = { id: r.id, type: r.type, amount: r.amount, category: r.category, comment: r.comment, day: r.day, active: r.active, startDate: r.startDate, nextDate: r.nextDate, createdAt: r.createdAt };
        if (r.accountId) rec.accountId = r.accountId;
        if (r.type === 'transfer' && r.toAccountId) rec.toAccountId = r.toAccountId;
        if (r.type === 'transfer' && r.toCurrency) rec.toCurrency = r.toCurrency;
        if (r.type === 'transfer' && r.toAmount) rec.toAmount = r.toAmount;
        // 0.7.32: валюта регулярного платежа сохраняется в экспорте/бэкапе.
        if (r.currency) { rec.currency = r.currency; rec.fxAmount = r.fxAmount; rec.rate = r.rate; }
        if (r.type !== 'transfer' && r.tags && r.tags.length) rec.tags = r.tags.slice();
        return rec;
      })
    };
    const pn = normalizeProfileName(profileName);
    if (pn) out.profileName = pn;
    if (base.budgets && base.budgets.length) {
      out.budgets = base.budgets.map(function (b) {
        return { id: b.id, category: b.category, limit: b.limit, createdAt: b.createdAt };
      });
    }
    if (base.goals && base.goals.length) {
      out.goals = base.goals.map(function (g) {
        return { id: g.id, title: g.title, target: g.target, saved: g.saved, deadline: g.deadline, createdAt: g.createdAt };
      });
    }
    if (base.categories) {
      out.categories = { expense: base.categories.expense.slice(), income: base.categories.income.slice() };
    }
    if (base.accounts && base.accounts.length) {
      out.accounts = base.accounts.map(cloneAccount);
    }
    if (base.plans && base.plans.length) {
      out.plans = base.plans.map(function (p) {
        const pl = { id: p.id, type: p.type, amount: p.amount, category: p.category, comment: p.comment, monthly: p.monthly, month: p.month, createdAt: p.createdAt };
        // 0.7.31: привязка к счёту не должна теряться в бэкапе/экспорте.
        if (p.accountId) pl.accountId = p.accountId;
        // 0.7.36–0.7.38: день месяца, отметка «выполнено» и её период сохраняются в экспорте.
        if (p.day) pl.day = p.day;
        if (p.done) { pl.done = true; if (p.doneKey) pl.doneKey = p.doneKey; }
        return pl;
      });
    }
    if (base.settings) {
      out.settings = { monthStart: base.settings.monthStart };
    }
    if (base.subcategories) {
      const subs = cloneSubcategories(base.subcategories);
      if (Object.keys(subs).length) out.subcategories = subs;
    }
    if (base.categoryStyles) {
      const styles = cloneCategoryStyles(base.categoryStyles);
      if (Object.keys(styles).length) out.categoryStyles = styles;
    }
    if (base.templates && base.templates.length) {
      out.templates = base.templates.map(function (t) {
        const tpl = { id: t.id, type: t.type, amount: t.amount, category: t.category, comment: t.comment, createdAt: t.createdAt };
        if (t.subcategory) tpl.subcategory = t.subcategory;
        if (t.tags && t.tags.length) tpl.tags = t.tags.slice();
        if (t.accountId) tpl.accountId = t.accountId;
        // 0.7.33: валюта шаблона сохраняется в экспорте/бэкапе.
        if (t.currency) { tpl.currency = t.currency; tpl.fxAmount = t.fxAmount; tpl.rate = t.rate; }
        return tpl;
      });
    }
    if (base.debts && base.debts.length) {
      out.debts = base.debts.map(function (d) {
        const o = { id: d.id, title: d.title, direction: d.direction, principal: d.principal, paid: d.paid, date: d.date, createdAt: d.createdAt };
        if (d.forgiven) o.forgiven = d.forgiven; // 0.7.19: прощённая часть не должна теряться в бэкапе
        if (d.dueDate) o.dueDate = d.dueDate;
        if (d.rateBp) o.rateBp = d.rateBp;
        if (d.monthlyPayment) { o.monthlyPayment = d.monthlyPayment; o.paymentDay = d.paymentDay; }
        // 0.7.56: валюта долга (сумма в валюте и курс) сохраняется в экспорте/бэкапе.
        if (d.currency) { o.currency = d.currency; o.fxAmount = d.fxAmount; o.rate = d.rate; }
        // 0.7.58: своё расписание платежей — в бэкап/экспорт.
        if (d.schedule && d.schedule.length) o.schedule = d.schedule.map(function (e) { return { date: e.date, amount: e.amount }; });
        // 0.7.59: аннуитет и его счётчики — в бэкап/экспорт.
        if (d.annuity) {
          o.annuity = true;
          if (d.interestPaid) o.interestPaid = d.interestPaid;
          if (d.paymentsMade) o.paymentsMade = d.paymentsMade;
        }
        if (d.note) o.note = d.note;
        return o;
      });
    }
    return out;
  }

  /**
   * Разбирает резервную копию (строку JSON или объект): наш экспорт, новый
   * формат { version, transactions } или старый массив. Возвращает
   * { ok: true, data, imported, skipped } или { ok: false, error: 'json'|'format' }.
   */
  function importData(input) {
    let raw = input;
    if (typeof input === 'string') {
      try {
        raw = JSON.parse(input);
      } catch (e) {
        return { ok: false, error: 'json' };
      }
    }
    if (Array.isArray(raw)) {
      const n = normalizeList(raw, true);
      return {
        ok: true,
        data: { version: DATA_VERSION, transactions: n.transactions, recurring: [] },
        imported: n.transactions.length,
        skipped: n.skipped
      };
    }
    if (raw && typeof raw === 'object') {
      if (raw.app !== undefined && raw.app !== APP_ID) return { ok: false, error: 'format' };
      if (Array.isArray(raw.transactions)) {
        const rawAccounts = Array.isArray(raw.accounts) ? raw.accounts : [];
        const accList = normalizeAccountList(raw.accounts);
        const accounts = normalizeAccounts(raw.accounts);
        const n = normalizeList(raw.transactions, false, accounts);
        const rawRec = Array.isArray(raw.recurring) ? raw.recurring : [];
        const recurring = normalizeRecurringList(raw.recurring, accounts);
        const rawBudgets = Array.isArray(raw.budgets) ? raw.budgets : [];
        const budgets = normalizeBudgetList(raw.budgets);
        const rawGoals = Array.isArray(raw.goals) ? raw.goals : [];
        const goals = normalizeGoalList(raw.goals);
        const categories = normalizeCategories(raw.categories);
        const rawPlans = Array.isArray(raw.plans) ? raw.plans : [];
        const plans = normalizePlanList(raw.plans);
        const settings = normalizeSettings(raw.settings);
        const rawTemplates = Array.isArray(raw.templates) ? raw.templates : [];
        const templates = normalizeTemplateList(raw.templates, accounts);
        const rawDebts = Array.isArray(raw.debts) ? raw.debts : [];
        const debts = normalizeDebtList(raw.debts);
        const subcategories = normalizeSubcategories(raw.subcategories);
        const categoryStyles = normalizeCategoryStyles(raw.categoryStyles);
        let catSkipped = 0;
        if (raw.categories && typeof raw.categories === 'object' && !Array.isArray(raw.categories)) {
          for (const type of ['expense', 'income']) {
            if (!Array.isArray(raw.categories[type])) continue;
            const clean = normalizeCategoryList(raw.categories[type]);
            catSkipped += Math.max(0, raw.categories[type].length - (clean ? clean.length : 0));
          }
        }
        const out = {
          ok: true,
          data: composeData(n.transactions, recurring, budgets, goals, categories, accounts, plans, settings, {
            subcategories: subcategories,
            categoryStyles: categoryStyles,
            templates: templates,
            debts: debts
          }),
          imported: n.transactions.length,
          skipped: n.skipped + Math.max(0, rawRec.length - recurring.length) +
            Math.max(0, rawBudgets.length - budgets.length) + Math.max(0, rawGoals.length - goals.length) +
            catSkipped + Math.max(0, rawAccounts.length - accList.length) + Math.max(0, rawPlans.length - plans.length) +
            Math.max(0, rawTemplates.length - templates.length) + Math.max(0, rawDebts.length - debts.length)
        };
        const pn = normalizeProfileName(raw.profileName);
        if (pn) out.profileName = pn;
        return out;
      }
    }
    return { ok: false, error: 'format' };
  }

  /**
   * Читает данные из localStorage-подобного хранилища. Если новых данных нет,
   * но есть старый ключ FinTech (finspa.transactions.v1) — мигрирует его.
   * Возвращает { data, migrated }.
   */
  function loadData(storage) {
    if (!storage || typeof storage.getItem !== 'function') {
      return { data: emptyData(), migrated: false };
    }
    let rawNew = null;
    try { rawNew = storage.getItem(STORAGE_KEY); } catch (e) { rawNew = null; }
    if (rawNew) {
      try {
        const parsed = JSON.parse(rawNew);
        if (parsed && typeof parsed === 'object' && Array.isArray(parsed.transactions)) {
          return { data: normalizeData(parsed), migrated: false };
        }
      } catch (e) { /* пробуем старый ключ ниже */ }
    }
    let rawLegacy = null;
    try { rawLegacy = storage.getItem(LEGACY_STORAGE_KEY); } catch (e) { rawLegacy = null; }
    if (rawLegacy) {
      try {
        const parsed = JSON.parse(rawLegacy);
        if (Array.isArray(parsed)) {
          const data = normalizeData(parsed);
          return { data, migrated: true };
        }
      } catch (e) { /* пустые данные */ }
    }
    return { data: emptyData(), migrated: false };
  }

  /** Сохраняет данные; возвращает true при успехе, false если хранилище недоступно/переполнено. */
  function saveData(storage, data) {
    if (!storage || typeof storage.setItem !== 'function') return false;
    try {
      const base = normalizeData(data);
      storage.setItem(STORAGE_KEY, JSON.stringify(base));
      return true;
    } catch (e) {
      return false;
    }
  }

  /** Удаляет и новые, и старые ключи данных. */
  function clearData(storage) {
    if (!storage) return false;
    let ok = true;
    try { if (typeof storage.removeItem === 'function') storage.removeItem(STORAGE_KEY); } catch (e) { ok = false; }
    try { if (typeof storage.removeItem === 'function') storage.removeItem(LEGACY_STORAGE_KEY); } catch (e) { ok = false; }
    return ok;
  }

  // ============================ Профили (0.4.0) ============================

  function isPlainObject(v) {
    return !!v && typeof v === 'object' && !Array.isArray(v);
  }

  /** Название профиля: trim, схлопывание пробелов, 1..MAX_PROFILE_NAME_LEN; иначе null. */
  function normalizeProfileName(name) {
    if (typeof name !== 'string') return null;
    const nm = name.trim().replace(/\s+/g, ' ');
    if (!nm || nm.length > MAX_PROFILE_NAME_LEN) return null;
    return nm;
  }

  function validProfileId(id) {
    return typeof id === 'string' && /^[A-Za-z0-9_-]{1,48}$/.test(id);
  }

  let profileSeq = 0;

  function generateProfileId(now) {
    profileSeq += 1;
    const base = now === undefined ? Date.now() : now;
    return 'p-' + Number(base).toString(36) + '-' + profileSeq.toString(36) + '-' +
      Math.floor(Math.random() * 0x100000).toString(36);
  }

  function profileKey(id) {
    return PROFILE_KEY_PREFIX + id;
  }

  function profileHasContent(data) {
    return !!(data && (
      (Array.isArray(data.transactions) && data.transactions.length) ||
      (Array.isArray(data.recurring) && data.recurring.length) ||
      (Array.isArray(data.budgets) && data.budgets.length) ||
      (Array.isArray(data.goals) && data.goals.length) ||
      (Array.isArray(data.accounts) && data.accounts.length) ||
      (Array.isArray(data.plans) && data.plans.length) ||
      (Array.isArray(data.templates) && data.templates.length) ||
      (Array.isArray(data.debts) && data.debts.length) ||
      !!data.settings ||
      !!data.categories ||
      !!data.subcategories ||
      !!data.categoryStyles
    ));
  }

  /** Записывает индекс профилей; true при успехе. */
  function saveProfilesIndex(storage, idx) {
    if (!storage || typeof storage.setItem !== 'function') return false;
    try {
      storage.setItem(PROFILES_KEY, JSON.stringify({
        version: 1,
        activeId: idx.activeId || null,
        migratedLegacy: !!idx.migratedLegacy,
        list: idx.list.map(function (p) {
          return { id: p.id, name: p.name, createdAt: p.createdAt, updatedAt: p.updatedAt };
        })
      }));
      return true;
    } catch (e) {
      return false;
    }
  }

  /** Читает индекс профилей: { list: [{id,name,createdAt,updatedAt}], activeId, migratedLegacy }. */
  function loadProfiles(storage) {
    const empty = { list: [], activeId: null, migratedLegacy: false };
    if (!storage || typeof storage.getItem !== 'function') return empty;
    let raw = null;
    try { raw = storage.getItem(PROFILES_KEY); } catch (e) { raw = null; }
    if (!raw) return empty;
    let parsed;
    try { parsed = JSON.parse(raw); } catch (e) { return empty; }
    if (!isPlainObject(parsed) || !Array.isArray(parsed.list)) return empty;
    const list = [];
    const seen = Object.create(null);
    for (let i = 0; i < parsed.list.length && list.length < MAX_PROFILES; i++) {
      const p = parsed.list[i];
      if (!isPlainObject(p) || !validProfileId(p.id) || seen[p.id]) continue;
      const name = normalizeProfileName(p.name);
      if (!name) continue;
      seen[p.id] = true;
      const created = (Number.isFinite(p.createdAt) && p.createdAt > 0) ? Math.floor(p.createdAt) : 0;
      const updated = (Number.isFinite(p.updatedAt) && p.updatedAt > 0) ? Math.floor(p.updatedAt) : created;
      list.push({ id: p.id, name: name, createdAt: created, updatedAt: updated });
    }
    const activeId = (typeof parsed.activeId === 'string' && seen[parsed.activeId]) ? parsed.activeId : null;
    return { list: list, activeId: activeId, migratedLegacy: !!parsed.migratedLegacy };
  }

  /** Создаёт профиль (с данными или пустой) и делает его активным. */
  function createProfile(storage, name, data, opts) {
    if (!storage || typeof storage.getItem !== 'function' || typeof storage.setItem !== 'function') {
      return { ok: false, error: 'storage' };
    }
    opts = opts || {};
    const nm = normalizeProfileName(name);
    if (!nm) return { ok: false, error: 'name' };
    const idx = loadProfiles(storage);
    if (idx.list.length >= MAX_PROFILES) return { ok: false, error: 'limit' };
    const lower = nm.toLowerCase();
    if (idx.list.some(function (p) { return p.name.toLowerCase() === lower; })) return { ok: false, error: 'duplicate' };
    const ts = Number.isFinite(opts.now) ? Math.floor(opts.now) : Date.now();
    let id = validProfileId(opts.id) ? opts.id : generateProfileId(ts);
    if (validProfileId(opts.id) && idx.list.some(function (p) { return p.id === id; })) return { ok: false, error: 'storage' };
    if (!validProfileId(opts.id)) {
      while (idx.list.some(function (p) { return p.id === id; })) id = generateProfileId(ts);
    }
    const profile = { id: id, name: nm, createdAt: ts, updatedAt: ts };
    const normalized = normalizeData(data === undefined || data === null ? emptyData() : data);
    try {
      storage.setItem(profileKey(id), JSON.stringify(normalized));
    } catch (e) {
      return { ok: false, error: 'storage' };
    }
    const idxNext = { list: idx.list.concat([profile]), activeId: id, migratedLegacy: idx.migratedLegacy };
    if (!saveProfilesIndex(storage, idxNext)) {
      try { if (typeof storage.removeItem === 'function') storage.removeItem(profileKey(id)); } catch (e) { /* нечего чистить */ }
      return { ok: false, error: 'storage' };
    }
    return { ok: true, profile: profile, data: normalized };
  }

  /** Переименовывает профиль (уникальное имя без учёта регистра). */
  function renameProfile(storage, id, name, opts) {
    if (!storage || typeof storage.getItem !== 'function' || typeof storage.setItem !== 'function') {
      return { ok: false, error: 'storage' };
    }
    const nm = normalizeProfileName(name);
    if (!nm) return { ok: false, error: 'name' };
    const idx = loadProfiles(storage);
    const i = idx.list.findIndex(function (p) { return p.id === id; });
    if (i === -1) return { ok: false, error: 'not_found' };
    const lower = nm.toLowerCase();
    if (idx.list.some(function (p, j) { return j !== i && p.name.toLowerCase() === lower; })) {
      return { ok: false, error: 'duplicate' };
    }
    const ts = Number.isFinite(opts && opts.now) ? Math.floor(opts.now) : Date.now();
    const prev = idx.list[i];
    const profile = { id: prev.id, name: nm, createdAt: prev.createdAt, updatedAt: ts };
    idx.list[i] = profile;
    if (!saveProfilesIndex(storage, idx)) return { ok: false, error: 'storage' };
    return { ok: true, profile: profile };
  }

  /** Удаляет профиль и его данные; если он был активным — активным становится первый из оставшихся. */
  function deleteProfile(storage, id) {
    if (!storage || typeof storage.getItem !== 'function' || typeof storage.setItem !== 'function') {
      return { ok: false, error: 'storage' };
    }
    const idx = loadProfiles(storage);
    const i = idx.list.findIndex(function (p) { return p.id === id; });
    if (i === -1) return { ok: false, error: 'not_found' };
    const profile = idx.list[i];
    const list = idx.list.filter(function (_, j) { return j !== i; });
    let activeId = idx.activeId;
    if (activeId === id) activeId = list.length ? list[0].id : null;
    // Сначала индекс: если запись не удалась, профиль и его данные остаются целы.
    if (!saveProfilesIndex(storage, { list: list, activeId: activeId, migratedLegacy: idx.migratedLegacy })) {
      return { ok: false, error: 'storage' };
    }
    try {
      if (typeof storage.removeItem === 'function') storage.removeItem(profileKey(id));
    } catch (e) { /* ключ данных осиротел — профиль уже удалён из индекса */ }
    return { ok: true, activeId: activeId, profile: profile };
  }

  /** Запоминает активный (последний открытый) профиль; id=null — снять выбор. */
  function setActiveProfile(storage, id) {
    if (!storage || typeof storage.getItem !== 'function' || typeof storage.setItem !== 'function') {
      return { ok: false, error: 'storage' };
    }
    const idx = loadProfiles(storage);
    if (id === null || id === undefined) {
      idx.activeId = null;
    } else {
      if (!idx.list.some(function (p) { return p.id === id; })) return { ok: false, error: 'not_found' };
      idx.activeId = id;
    }
    if (!saveProfilesIndex(storage, idx)) return { ok: false, error: 'storage' };
    return { ok: true, activeId: idx.activeId };
  }

  /** Читает данные профиля; если ключа нет или он битый — пустые данные. */
  function readProfileData(storage, id) {
    if (!storage || typeof storage.getItem !== 'function' || !validProfileId(id)) return emptyData();
    let raw = null;
    try { raw = storage.getItem(profileKey(id)); } catch (e) { raw = null; }
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (isPlainObject(parsed) && Array.isArray(parsed.transactions)) return normalizeData(parsed);
      } catch (e) { /* пустые данные */ }
    }
    return emptyData();
  }

  /** Сохраняет данные профиля и обновляет updatedAt; false — профиля нет или запись не удалась. */
  function writeProfileData(storage, id, data, now) {
    if (!storage || typeof storage.getItem !== 'function' || typeof storage.setItem !== 'function') return false;
    const idx = loadProfiles(storage);
    const i = idx.list.findIndex(function (p) { return p.id === id; });
    if (i === -1) return false;
    try {
      storage.setItem(profileKey(id), JSON.stringify(normalizeData(data)));
    } catch (e) {
      return false;
    }
    const ts = Number.isFinite(now) ? Math.floor(now) : Date.now();
    const prev = idx.list[i];
    idx.list[i] = { id: prev.id, name: prev.name, createdAt: prev.createdAt, updatedAt: ts };
    return saveProfilesIndex(storage, idx);
  }

  /** Очищает данные профиля (сам профиль остаётся). */
  function clearProfileData(storage, id, now) {
    if (!storage || typeof storage.getItem !== 'function' || typeof storage.setItem !== 'function') return false;
    const idx = loadProfiles(storage);
    const i = idx.list.findIndex(function (p) { return p.id === id; });
    if (i === -1) return false;
    try {
      storage.setItem(profileKey(id), JSON.stringify(emptyData()));
    } catch (e) {
      return false;
    }
    const ts = Number.isFinite(now) ? Math.floor(now) : Date.now();
    const prev = idx.list[i];
    idx.list[i] = { id: prev.id, name: prev.name, createdAt: prev.createdAt, updatedAt: ts };
    return saveProfilesIndex(storage, idx);
  }

  /**
   * Миграция версии <= 0.3.0: если профилей ещё нет, а в старом ключе есть
   * данные — создаёт профиль «Основной» с ними, убирает старые ключи и ставит
   * флаг migratedLegacy (чтобы удаление профиля не воскресило старые данные).
   * Возвращает { migrated, created, profile }.
   */
  function migrateLegacyProfile(storage, now) {
    const none = { migrated: false, created: false, profile: null };
    if (!storage || typeof storage.getItem !== 'function' || typeof storage.setItem !== 'function') return none;
    const idx = loadProfiles(storage);
    if (idx.list.length > 0 || idx.migratedLegacy) return none;
    const res = loadData(storage);
    if (!profileHasContent(res.data)) return none;
    const ts = Number.isFinite(now) ? Math.floor(now) : Date.now();
    const created = createProfile(storage, LEGACY_PROFILE_NAME, res.data, { now: ts });
    if (!created.ok) return none;
    try { if (typeof storage.removeItem === 'function') storage.removeItem(STORAGE_KEY); } catch (e) { /* флаг ниже */ }
    try { if (typeof storage.removeItem === 'function') storage.removeItem(LEGACY_STORAGE_KEY); } catch (e) { /* флаг ниже */ }
    const idx2 = loadProfiles(storage);
    idx2.migratedLegacy = true;
    saveProfilesIndex(storage, idx2);
    return { migrated: !!res.migrated, created: true, profile: created.profile };
  }

  // ============================ Автополучение операций (0.7.3) ============================

  const MAX_BANK_PROCESSED = 300;
  const BANK_PROCESSED_KEY = 'fintech.banknotes.v1';

  const BANK_AMOUNT_RE = /([+-])?\s?(\d{1,3}(?: \d{3})+(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?)\s?(₽|руб(?:\.|лей|ля)?(?![а-яёa-z])|rub(?![a-z])|rur(?![a-z])|р\.|р(?![а-яёa-z.]))/gi;
  const BANK_SKIP_RE = /(?:баланс|доступн|остат|лимит|бонус|балл|накоплен|задолжен|минимальн|средств на)/gi;
  const BANK_EXPENSE_RE = /(?:покупк[а-яё]*|оплат[а-яё]*|оплач[а-яё]*|списан[а-яё]*|списал[а-яё]*|снят[а-яё]*|платеж[а-яё]*|платёж[а-яё]*|расход[а-яё]*|перевод[а-яё]*|перев[её]л[а-яё]*|перевели|перевед[а-яё]*|перечислил[а-яё]*|перечислили|перечислен[а-яё]*|отправил[а-яё]*|отправили|отправлен[а-яё]*|потрат[а-яё]*|потрач[а-яё]*|трат[а-яё]*)/gi;
  const BANK_INCOME_RE = /(?:поступ[а-яё]*|зачислен[а-яё]*|пополнен[а-яё]*|получен[а-яё]*|возврат[а-яё]*|кэшб[эе]к[а-яё]*|кешб[эе]к[а-яё]*|процент[а-яё]*|начислен[а-яё]*|доход[а-яё]*|пришл[а-яё]*|прислал[а-яё]*|прислали|перевод\s+от|перевод\s+поступил|перевод\s+получен|вам\s+перевели|вам\s+перечислили|вам\s+перечислено|вам\s+отправили|вам\s+отправлено|перев[её]л[а-яё]*\s+вам|перечислил[а-яё]*\s+вам|отправил[а-яё]*\s+вам|перечислено\s+вам)/gi;
  const BANK_TRANSFER_IN_RE = /^перевод\s+(?:от|поступил|получен)/i;
  // 0.7.44: входящий перевод по смыслу — «поступил перевод», «зачисление перевода»,
  // «вам перевели/перечислили/отправили», «X перевела вам». Проверка идёт до
  // общих ключевых слов: само слово «перевод» иначе тянет сумму в расход.
  const BANK_TRANSFER_INCOME_RE = /(?:поступ[а-яё]*[^.]{0,28}перевод|перевод\s+(?:поступил|получен|на\s+ваш)|зачисл[а-яё]*\s+перевод|вам\s+(?:перевели|перечислили|перечислено|отправили|отправлено|прислали|прислал[а-яё]*)|(?:перев[её]л[а-яё]*|перечислил[а-яё]*|отправил[а-яё]*|прислал[а-яё]*)\s+вам|перечислено\s+вам|переведено\s+на\s+ваш)/i;

  function bankNormalizeText(s) {
    return String(s || '')
      .replace(/[\u00A0\u202F\u2009]/g, ' ')
      .replace(/[\u2212\u2013\u2014]/g, '-')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /** Все суммы с валютой из текста уведомления: [{amountKopecks|null, sign, start, end, prefix}]. */
  function bankAmountMatches(text) {
    const out = [];
    const re = new RegExp(BANK_AMOUNT_RE.source, 'gi');
    let m;
    while ((m = re.exec(text)) !== null) {
      const kop = parseCsvAmount(m[2]);
      if (kop === 0) continue;
      out.push({
        amountKopecks: kop, // null — сумма не помещается в безопасное целое (переполнение)
        sign: m[1] || '',
        start: m.index,
        end: re.lastIndex,
        prefix: text.slice(Math.max(0, m.index - 28), m.index)
      });
    }
    return out;
  }

  /**
   * Пропускать ли сумму по префиксу (28 символов до суммы):
   * - слово-пропуск («Баланс/Доступно/Лимит…») без слова операции после него
   *   или позже слова операции — сумма пропускается («Баланс: 10 000 ₽»);
   * - если после слова-пропуска есть слово операции, но между ними нет
   *   отдельной валютной суммы — это оборот пропуска («Минимальный платёж
   *   500 ₽», «Доступно к оплате 500 ₽», «Бонус за покупку 500 ₽») —
   *   сумма пропускается;
   * - если между словом-пропуском и словом операции уже была своя сумма
   *   («Баланс: 10 000 ₽. Покупка 540 ₽») — слово операции относится к
   *   текущей сумме, она не пропускается.
   */
  function bankAmountSkipped(prefix) {
    let lastSkip = -1;
    const rs = new RegExp(BANK_SKIP_RE.source, 'gi');
    let m;
    while ((m = rs.exec(prefix)) !== null) {
      lastSkip = m.index;
      if (rs.lastIndex === m.index) rs.lastIndex += 1;
    }
    if (lastSkip < 0) return false;
    let lastOp = -1;
    const exp = bankKeywordMatches(BANK_EXPENSE_RE, prefix, 0, prefix.length);
    const inc = bankKeywordMatches(BANK_INCOME_RE, prefix, 0, prefix.length);
    if (exp.length) lastOp = Math.max(lastOp, exp[exp.length - 1].index);
    if (inc.length) lastOp = Math.max(lastOp, inc[inc.length - 1].index);
    if (lastSkip > lastOp) return true;
    const tail = prefix.slice(lastSkip, lastOp);
    return !new RegExp(BANK_AMOUNT_RE.source, 'i').test(tail);
  }

  function bankKeywordMatches(re, text, from, to) {
    const out = [];
    const rx = new RegExp(re.source, 'gi');
    let m;
    while ((m = rx.exec(text)) !== null) {
      const idx = m.index;
      if (idx < from || idx + m[0].length > to) continue;
      // «Перевод от/поступил» — это поступление, а не расход.
      if (re === BANK_EXPENSE_RE && BANK_TRANSFER_IN_RE.test(text.slice(idx))) continue;
      out.push({ index: idx, word: m[0] });
      if (rx.lastIndex === m.index) rx.lastIndex += 1;
    }
    return out;
  }

  /** Направление операции по ключевым словам рядом с суммой, затем по всему тексту. */
  function bankDirection(text, amountStart, amountEnd) {
    // 0.7.44: явный входящий перевод вокруг суммы — доход, даже если рядом
    // стоит слово «перевод» (расходное ключевое слово).
    const around = text.slice(Math.max(0, amountStart - 80), (typeof amountEnd === 'number' ? amountEnd : amountStart) + 48);
    if (BANK_TRANSFER_INCOME_RE.test(around)) return 'income';
    const before = text.slice(Math.max(0, amountStart - 64), amountStart);
    const expB = bankKeywordMatches(BANK_EXPENSE_RE, before, 0, before.length);
    const incB = bankKeywordMatches(BANK_INCOME_RE, before, 0, before.length);
    const lastExp = expB.length ? expB[expB.length - 1].index : -1;
    const lastInc = incB.length ? incB[incB.length - 1].index : -1;
    if (lastExp > lastInc) return 'expense';
    if (lastInc > lastExp) return 'income';
    const exp = bankKeywordMatches(BANK_EXPENSE_RE, text, 0, text.length);
    const inc = bankKeywordMatches(BANK_INCOME_RE, text, 0, text.length);
    const firstExp = exp.length ? exp[0].index : Infinity;
    const firstInc = inc.length ? inc[0].index : Infinity;
    if (firstExp === Infinity && firstInc === Infinity) return '';
    return firstExp <= firstInc ? 'expense' : 'income';
  }

  /**
   * Разбирает уведомление банка (или текст операции) в кандидата операции.
   * raw: строка или { id?, title?, text, pkg?, ts? }. Возвращает {ok:true, item}
   * или {ok:false, error:'empty'|'no_amount'|'not_operation'|'amount'}.
   * Сумма ищется только с валютой (₽, руб., RUB, RUR, р.); суммы после «Баланс»,
   * «Доступно», «Лимит», «Кэшбэк» и т. п. пропускаются. Всё локально, без сети.
   */
  function parseBankNotification(raw, opts) {
    opts = opts || {};
    const src = typeof raw === 'string' ? { text: raw } : (raw && typeof raw === 'object' ? raw : {});
    const title = bankNormalizeText(src.title || '');
    const body = bankNormalizeText(src.text || '');
    if (!title && !body) return { ok: false, error: 'empty' };
    let full = body;
    if (title && body && body.toLowerCase().indexOf(title.toLowerCase()) === -1) full = title + ': ' + body;
    else if (title && !body) full = title;
    const amounts = bankAmountMatches(full);
    let pick = null;
    let sawInvalid = false;
    for (let i = 0; i < amounts.length; i++) {
      const a = amounts[i];
      if (bankAmountSkipped(a.prefix)) continue;
      if (a.amountKopecks === null) { sawInvalid = true; continue; }
      pick = a;
      break;
    }
    if (!pick) {
      if (sawInvalid) return { ok: false, error: 'amount' };
      return { ok: false, error: amounts.length ? 'not_operation' : 'no_amount' };
    }
    let type = '';
    if (pick.sign === '+') type = 'income';
    else if (pick.sign === '-') type = 'expense';
    else type = bankDirection(full, pick.start, pick.end);
    if (!type) return { ok: false, error: 'not_operation' };
    if (pick.amountKopecks > MAX_AMOUNT_KOPECKS) return { ok: false, error: 'amount' };
    const now = opts.now !== undefined ? opts.now : Date.now();
    const hasTs = Number.isFinite(src.ts);
    const ts = hasTs ? src.ts : now;
    const dt = new Date(ts);
    const date = isNaN(dt.getTime()) ? todayStr(now) : toDateStr(dt);
    const comment = full.slice(0, MAX_COMMENT_LEN).trim();
    const category = suggestCategory(type, '', full);
    const pkg = typeof src.pkg === 'string' ? src.pkg.trim().slice(0, 120) : '';
    let id = (typeof src.id === 'string' || typeof src.id === 'number') ? String(src.id).trim().slice(0, 80) : '';
    // Авто-id не зависит от часов, если у уведомления нет своего ts: одинаковые
    // данные дают одинаковый id (дедупликация в пачке и между вызовами).
    if (!id) id = 'bn-' + hashKey([pkg, hasTs ? ts : '', title, body].join('|'));
    // 0.7.13: банк по шаблону (пакет / заголовок / текст) — для подписи в списке и подсказки.
    const bank = detectBank({ pkg: pkg, title: title, text: body });
    return {
      ok: true,
      item: {
        id: id, type: type, amountKopecks: pick.amountKopecks, category: category,
        date: date, comment: comment, ts: ts, pkg: pkg,
        bank: bank ? bank.key : '', bankName: bank ? bank.name : ''
      }
    };
  }

  // 0.7.13: шаблоны банков — определение банка по пакету приложения, заголовку или тексту.
  const BANK_TEMPLATES = [
    { key: 'sber', name: 'Сбербанк', pkgRe: /sber/i, titleRe: /сбербанк|сбер\b/i, textRe: /сбербанк/i },
    { key: 'tbank', name: 'Т-Банк', pkgRe: /tinkoff|tbank|idamob/i, titleRe: /тинькофф|т-банк|тбанк/i, textRe: /тинькофф|т-банк|тбанк/i },
    { key: 'alfa', name: 'Альфа-Банк', pkgRe: /alfa/i, titleRe: /альфа/i, textRe: /альфа-банк|альфа банк/i },
    { key: 'vtb', name: 'ВТБ', pkgRe: /vtb/i, titleRe: /втб/i, textRe: /втб/i },
    { key: 'gazprom', name: 'Газпромбанк', pkgRe: /gazprom/i, titleRe: /газпромбанк/i, textRe: /газпромбанк/i },
    { key: 'raiffeisen', name: 'Райффайзенбанк', pkgRe: /raiff/i, titleRe: /райффайзен|райфайзен/i, textRe: /райффайзен|райфайзен/i },
    { key: 'sovcom', name: 'Совкомбанк', pkgRe: /sovcom/i, titleRe: /совкомбанк/i, textRe: /совкомбанк/i },
    { key: 'halva', name: 'Халва', pkgRe: /halva/i, titleRe: /халва|halva/i, textRe: /халва/i },
    { key: 'ozon', name: 'Озон Банк', pkgRe: /ozon/i, titleRe: /озон ?банк|ozon ?bank/i, textRe: /озон ?банк/i },
    { key: 'pochta', name: 'Почта Банк', pkgRe: /pochta/i, titleRe: /почта ?банк/i, textRe: /почта ?банк/i },
    { key: 'otkritie', name: 'Открытие', pkgRe: /otkritie|openbank/i, titleRe: /открытие|openbank/i, textRe: /банк открытие|открытие/i },
    { key: 'rosbank', name: 'Росбанк', pkgRe: /rosbank/i, titleRe: /росбанк/i, textRe: /росбанк/i },
    { key: 'homecredit', name: 'Хоум Кредит', pkgRe: /homecredit|home_credit/i, titleRe: /хоум ?кредит|home ?credit/i, textRe: /хоум ?кредит/i },
    { key: 'uralsib', name: 'Уралсиб', pkgRe: /uralsib/i, titleRe: /уралсиб/i, textRe: /уралсиб/i },
    { key: 'akbars', name: 'Ак Барс', pkgRe: /akbars|ak_bars/i, titleRe: /ак ?барс/i, textRe: /ак ?барс/i },
    { key: 'mts', name: 'МТС Банк', pkgRe: /mtsbank/i, titleRe: /мтс ?банк/i, textRe: /мтс ?банк/i },
    { key: 'psb', name: 'ПСБ', pkgRe: /psbank/i, titleRe: /псб|промсвязь/i, textRe: /промсвязьбанк|псб/i },
    { key: 'rencredit', name: 'Ренессанс', pkgRe: /rencredit|renessans/i, titleRe: /ренессанс/i, textRe: /ренессанс/i },
    { key: 'russianstandard', name: 'Русский Стандарт', pkgRe: /russianstandard/i, titleRe: /русский стандарт/i, textRe: /русский стандарт/i },
    { key: 'unicredit', name: 'ЮниКредит', pkgRe: /unicredit/i, titleRe: /юникредит/i, textRe: /юникредит/i },
    { key: 'citibank', name: 'Ситибанк', pkgRe: /citi/i, titleRe: /ситибанк|citi/i, textRe: /ситибанк/i },
    { key: 'tochka', name: 'Точка', pkgRe: /tochka/i, titleRe: /точка/i, textRe: /точка ?банк/i },
    { key: 'zenit', name: 'Банк Зенит', pkgRe: /zenit/i, titleRe: /банк зенит|зенит/i, textRe: /банк зенит/i },
    { key: 'mkb', name: 'МКБ', pkgRe: /mkb/i, titleRe: /мкб/i, textRe: /мкб/i },
    { key: 'yandex', name: 'Яндекс Банк', pkgRe: /yandex/i, titleRe: /яндекс ?банк|yandex ?bank/i, textRe: /яндекс ?банк/i }
  ];

  /** Банк уведомления по шаблонам: пакет → заголовок → текст; { key, name } или null. */
  function detectBank(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const pkg = typeof raw.pkg === 'string' ? raw.pkg.trim() : '';
    const title = bankNormalizeText(raw.title || '');
    const body = bankNormalizeText(raw.text || '');
    if (pkg) {
      for (let i = 0; i < BANK_TEMPLATES.length; i++) {
        const t = BANK_TEMPLATES[i];
        if (t.pkgRe.test(pkg)) return { key: t.key, name: t.name };
      }
    }
    if (title) {
      for (let i = 0; i < BANK_TEMPLATES.length; i++) {
        const t = BANK_TEMPLATES[i];
        if (t.titleRe.test(title)) return { key: t.key, name: t.name };
      }
    }
    const full = title + ' ' + body;
    for (let i = 0; i < BANK_TEMPLATES.length; i++) {
      const t = BANK_TEMPLATES[i];
      if (t.textRe.test(full)) return { key: t.key, name: t.name };
    }
    return null;
  }

  const BANK_SRC_BAD_PKG_RE = /(telegram|whatsapp|viber|thoughtcrime|discord|slack|messaging|mms|sms|oneme|vkontakte|vk\.|instagram|facebook|tiktok|youtube|snapchat|wechat|android\.gm|outlook|yandex\.mail|mail\.ru|nspk|mirpay|sbpay)/i;
  const BANK_SRC_PKG_RE = /(bank|sber|tinkoff|tbank|idamob|alfa|vtb|gazprom|raiff|sovcom|halva|ozon|pochta|otkritie|openbank|rosbank|homecredit|home_credit|uralsib|akbars|ak_bars|tochka|mtsbank|psbank|promsvyaz|rencredit|renessans|russianstandard|yandex|citi|unicredit|mkb|zenit|fintech)/i;
  const BANK_SRC_TITLE_RE = /(банк|сбер|тинькофф|т-банк|тбанк|альфа|втб|газпром|райффайзен|райфайзен|совком|халва|halva|хоум ?кредит|открытие|росбанк|почта|озон|уралсиб|ак ?барс|точка|мтс|псб|промсвязь|ренессанс|русский стандарт|юникредит|ситибанк)/i;
  const BANK_SRC_TEXT_RE = /(сбербанк|сбер|тинькофф|т-банк|тбанк|альфа-банк|втб|газпромбанк|райффайзен|райфайзен|совкомбанк|хоум ?кредит|росбанк|открытие|почта ?банк|уралсиб|ак ?барс|мтс банк|псб|промсвязьбанк|озон банк|юникредит|ситибанк)/i;

  /**
   * Откуда уведомление: только банковское приложение (или банк в заголовке/
   * тексте). Мессенджеры, почта и платёжные приложения (Mir Pay, СБПэй) отбрасываются: сообщение с «+10 ₽» и словом
   * «доход» — не банковская операция. Уведомления без pkg (текст «Поделиться»,
   * строковая форма) не фильтруются.
   */
  function isBankNotificationSource(raw, extraPkgs) {
    if (!raw || typeof raw !== 'object') return true;
    const pkg = typeof raw.pkg === 'string' ? raw.pkg.trim() : '';
    if (!pkg) return true;
    // 0.7.54: свои банковские приложения (список из настроек) — раньше всех фильтров.
    const pkgLow = pkg.toLowerCase();
    if (Array.isArray(extraPkgs) && extraPkgs.some(function (x) { return String(x || '').trim().toLowerCase() === pkgLow; })) return true;
    if (BANK_SRC_BAD_PKG_RE.test(pkg)) return false;
    if (BANK_SRC_PKG_RE.test(pkg)) return true;
    if (detectBank(raw)) return true;
    const title = bankNormalizeText(raw.title || '');
    if (BANK_SRC_TITLE_RE.test(title)) return true;
    const combined = title + ' ' + bankNormalizeText(raw.text || '');
    return BANK_SRC_TEXT_RE.test(combined);
  }

  /** Кандидаты из уведомлений: разбор, отбрасывание битых и уже обработанных id. */
  function collectBankCandidates(notifications, processed, opts) {
    const seen = Object.create(null);
    (Array.isArray(processed) ? processed : []).forEach(function (id) {
      if (typeof id === 'string' && id) seen[id] = true;
    });
    const out = [];
    const list = Array.isArray(notifications) ? notifications : [];
    const baseOpts = opts || {};
    const now = baseOpts.now !== undefined ? baseOpts.now : Date.now();
    for (let i = 0; i < list.length; i++) {
      if (!isBankNotificationSource(list[i], baseOpts.extraPkgs)) continue;
      const parsed = parseBankNotification(list[i], Object.assign({}, baseOpts, { now: now }));
      if (!parsed.ok || seen[parsed.item.id]) continue;
      seen[parsed.item.id] = true;
      out.push(parsed.item);
    }
    return out;
  }

  /**
   * 0.7.54: имя пакета приложения для «своих банковских приложений»:
   * вид com.example.bank (латиница/цифры/_ через точку, минимум два сегмента).
   */
  const BANK_PKG_RE = /^[a-z][a-z0-9_]*(\.[a-z0-9_]+)+$/;

  function validBankPackage(pkg) {
    if (typeof pkg !== 'string') return false;
    const p = pkg.trim().toLowerCase();
    return p.length > 0 && p.length <= 100 && BANK_PKG_RE.test(p);
  }

  /** 0.7.54: список пакетов из настроек: только валидные, без дублей, ≤ 50. */
  function normalizeBankPackages(list) {
    const out = [];
    const seen = Object.create(null);
    (Array.isArray(list) ? list : []).forEach(function (p) {
      if (!validBankPackage(p)) return;
      const k = p.trim().toLowerCase();
      if (seen[k]) return;
      seen[k] = true;
      if (out.length < 50) out.push(k);
    });
    return out;
  }

  /** Добавляет обработанные id уведомлений к журналу (без дублей, не больше cap последних). */
  function mergeBankProcessed(processed, ids, cap) {
    const max = Number.isInteger(cap) && cap > 0 ? cap : MAX_BANK_PROCESSED;
    const out = [];
    const seen = Object.create(null);
    const push = function (id) {
      if (typeof id !== 'string') return;
      const s = id.trim();
      if (!s || seen[s]) return;
      seen[s] = true;
      out.push(s);
    };
    (Array.isArray(processed) ? processed : []).forEach(push);
    (Array.isArray(ids) ? ids : [ids]).forEach(push);
    return out.length > max ? out.slice(out.length - max) : out;
  }

  /**
   * Авто-добавление операций из уведомлений банка без подтверждения (0.7.13).
   * Каждый кандидат добавляется через addTransaction (счёт — opts.accountId или
   * «Основной»; должен быть активным рублёвым). Кандидаты, которые не удалось
   * добавить, возвращаются в failed (их можно показать на ручную проверку).
   * Возвращает { data, added: [{ item, tx }], failed: [item] }.
   */
  function autoAddBankCandidates(data, items, opts) {
    opts = opts || {};
    let cur = normalizeData(data);
    const added = [];
    const failed = [];
    const now = opts.now !== undefined ? opts.now : Date.now();
    const accRaw = (typeof opts.accountId === 'string') ? opts.accountId.trim() : '';
    const accId = accRaw && accRaw !== DEFAULT_ACCOUNT_ID && validAccountId(accRaw) ? accRaw : '';
    const list = Array.isArray(items) ? items : [];
    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      if (!item || typeof item !== 'object') { if (item) failed.push(item); continue; }
      const input = {
        type: item.type, amountKopecks: item.amountKopecks, category: item.category,
        date: item.date, comment: item.comment
      };
      if (accId) input.accountId = accId;
      const res = addTransaction(cur, input, { now: now + added.length });
      if (res.ok) { cur = res.data; added.push({ item: item, tx: res.tx }); }
      else failed.push(item);
    }
    return { data: cur, added: added, failed: failed };
  }

  // ============================ Чистые помощники 0.7.49 (закрытие ревью 0.7.46–0.7.48) ============================

  /**
   * 0.7.49: нормализация состояния свёрнутых/раскрытых групп меню «Данные»:
   * берутся только булевы значения известных ключей defaults, остальное — дефолт.
   */
  function normalizeDataGroups(saved, defaults) {
    const def = (defaults && typeof defaults === 'object' && !Array.isArray(defaults)) ? defaults : {};
    const out = {};
    Object.keys(def).forEach(function (k) { out[k] = !!def[k]; });
    if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
      Object.keys(def).forEach(function (k) {
        if (typeof saved[k] === 'boolean') out[k] = saved[k];
      });
    }
    return out;
  }

  /**
   * 0.7.49: виден ли раздел меню «Данные»: флаги скрытости кнопок (true —
   * скрыта); раздел виден, если внутри есть хотя бы одна видимая кнопка.
   */
  function dataGroupHasVisible(hiddenFlags) {
    if (!Array.isArray(hiddenFlags)) return false;
    for (let i = 0; i < hiddenFlags.length; i++) {
      if (!hiddenFlags[i]) return true;
    }
    return false;
  }

  /**
   * 0.7.49: раскладка календаря плана на период: пустые клетки до первого дня
   * недели (неделя с понедельника), дни периода [{ date, dayNum, weekday,
   * items }] и пункты без дня (или вне периода) — noDay. days без дня месяца
   * и дни вне периода попадают в noDay.
   */
  function planCalendarLayout(period, items, monthStart) {
    const out = { blanks: 0, days: [], noDay: [] };
    if (!period || !isValidDateStr(period.start) || !isValidDateStr(period.end)) return out;
    if (period.start > period.end) return out;
    const ms = (Number.isInteger(monthStart) && monthStart >= 1 && monthStart <= 28) ? monthStart : 1;
    const key = period.start.slice(0, 7);
    const byDate = Object.create(null);
    const list = Array.isArray(items) ? items : [];
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      if (!p || typeof p !== 'object') continue;
      const ds = p.day ? planDateInMonth(key, p.day, ms) : '';
      if (ds && ds >= period.start && ds <= period.end) {
        if (!byDate[ds]) byDate[ds] = [];
        byDate[ds].push(p);
      } else {
        out.noDay.push(p);
      }
    }
    const sd = parseDateStr(period.start);
    out.blanks = sd ? (sd.getDay() + 6) % 7 : 0;
    let cur = period.start;
    let guard = 0;
    while (cur <= period.end && guard < 400) {
      guard += 1;
      const d = parseDateStr(cur);
      out.days.push({
        date: cur,
        dayNum: d ? d.getDate() : 0,
        weekday: d ? (d.getDay() + 6) % 7 : 0,
        items: byDate[cur] || []
      });
      cur = addDaysStr(cur, 1);
    }
    return out;
  }

  /**
   * 0.7.49: выбранный день календаря плана: прежний выбор, если он в периоде;
   * иначе сегодня, если оно в периоде; иначе первый день.
   */
  function planCalendarSelected(layout, today, prev) {
    const days = (layout && Array.isArray(layout.days)) ? layout.days : [];
    if (!days.length) return '';
    const dates = days.map(function (d) { return d && d.date; });
    if (typeof prev === 'string' && dates.indexOf(prev) !== -1) return prev;
    if (typeof today === 'string' && dates.indexOf(today) !== -1) return today;
    return dates[0] || '';
  }

  /**
   * 0.7.49: доступность очистки сохранённых уведомлений банка: visible —
   * показывать кнопку (Android и есть что чистить: сохранённые, кандидаты
   * или журнал обработанных); able — есть нативный метод очистки.
   */
  function bankClearAvailability(opts) {
    opts = opts || {};
    const android = !!opts.android;
    const saved = Number(opts.saved) > 0;
    const hasCandidates = Number(opts.candidates) > 0;
    const hasProcessed = Number(opts.processed) > 0;
    return {
      visible: android && (saved || hasCandidates || hasProcessed),
      able: android && !!opts.native
    };
  }

  /** 0.7.49: текст подтверждения очистки уведомлений банка. */
  function bankClearConfirmText(saved, pending) {
    const s = Number(saved) > 0 ? Math.floor(Number(saved)) : 0;
    const p = Number(pending) > 0 ? Math.floor(Number(pending)) : 0;
    let msg = 'Очистить сохранённые уведомления банка? В памяти службы: ' + s;
    if (p > 0) msg += ', из них необработанных: ' + p + ' (они тоже будут убраны)';
    msg += '. Тексты уведомлений будут удалены с устройства.';
    return msg;
  }

  /**
   * 0.7.51: почему сохранённое уведомление не стало кандидатом: '' — пригодно;
   * 'not_bank' — источник не банковское приложение (isBankNotificationSource);
   * иначе код ошибки parseBankNotification ('empty'|'no_amount'|
   * 'not_operation'|'amount').
   */
  function bankNoteProblem(raw, opts) {
    if (!raw || typeof raw !== 'object') return 'empty';
    if (!isBankNotificationSource(raw, opts && opts.extraPkgs)) return 'not_bank';
    const parsed = parseBankNotification(raw, opts);
    return parsed.ok ? '' : (parsed.error || 'error');
  }

  /**
   * 0.7.52: предзаполнение формы плана из календаря: день месяца берётся из
   * выбранной даты 'YYYY-MM-DD', месяц — ключ периода 'YYYY-MM' (если валиден).
   * Возвращает { day, month } (day 0 — если дата невалидна).
   */
  function planPrefillFromDate(dateStr, monthKey) {
    const day = isValidDateStr(dateStr) ? Number(dateStr.slice(8, 10)) : 0;
    const key = (typeof monthKey === 'string' && validPlanMonth(monthKey)) ? monthKey : '';
    return {
      day: (Number.isInteger(day) && day >= 1 && day <= 31) ? day : 0,
      month: key
    };
  }

  /**
   * 0.7.52: решение очистки сохранённых уведомлений банка:
   * 'skip' — нет Android-моста; 'unavailable' — нет нативного метода;
   * 'cancelled' — пользователь отказался; 'failed' — метод вернул false или
   * бросил исключение; 'cleared' — можно сбрасывать кандидатов и журнал.
   */
  function bankClearDecision(opts) {
    opts = opts || {};
    if (!opts.android) return 'skip';
    if (!opts.native) return 'unavailable';
    if (!opts.confirmed) return 'cancelled';
    if (opts.threw || opts.result === false) return 'failed';
    return 'cleared';
  }

  /**
   * 0.7.52: сохранённые уведомления, не ставшие операцией: обработанные
   * пропускаются, берутся 'not_bank' и ошибки разбора. Возвращает
   * { total, items }, где items — последние limit (по умолчанию 10) в
   * обратном порядке: [{ id, label, reason }].
   */
  function bankUnparsedList(notes, processed, opts) {
    const o = opts || {};
    const limit = (Number.isInteger(o.limit) && o.limit > 0) ? o.limit : 10;
    const seen = Object.create(null);
    (Array.isArray(processed) ? processed : []).forEach(function (id) {
      if (typeof id === 'string' && id) seen[id] = true;
    });
    const all = [];
    const list = Array.isArray(notes) ? notes : [];
    for (let i = 0; i < list.length; i++) {
      const raw = list[i];
      if (!raw || typeof raw !== 'object') continue;
      if (raw.id && seen[String(raw.id)]) continue;
      const reason = bankNoteProblem(raw, { now: o.now, extraPkgs: o.extraPkgs });
      if (!reason) continue;
      const title = String(raw.title || '').trim();
      const text = String(raw.text || '').trim();
      all.push({
        id: raw.id ? String(raw.id) : '',
        label: (title ? title + ': ' : '') + text,
        reason: reason
      });
    }
    return { total: all.length, items: all.slice(-limit).reverse() };
  }

  return {
    DATA_VERSION, APP_VERSION, APP_ID, STORAGE_KEY, LEGACY_STORAGE_KEY,
    UPDATE_API_URL, UPDATE_RELEASES_URL, compareVersions, sha256FromReleaseNotes, parseReleaseInfo,
    PROFILES_KEY, PROFILE_KEY_PREFIX, MAX_PROFILES, MAX_PROFILE_NAME_LEN,
    profileKey, loadProfiles, createProfile, renameProfile, deleteProfile, setActiveProfile,
    readProfileData, writeProfileData, clearProfileData, migrateLegacyProfile,
    MAX_AMOUNT_KOPECKS, MAX_CATEGORY_LEN, MAX_CATEGORIES, MAX_COMMENT_LEN, MAX_GOAL_TITLE_LEN,
    MAX_DEBTS, MAX_DEBT_TITLE_LEN, MAX_RATE_BP, DEBT_DIRECTIONS, MAX_DEBT_SCHEDULE_ENTRIES, parseDebtScheduleText,
    MAX_TAGS, MAX_TAG_LEN, MAX_SUBCATEGORY_LEN, MAX_SUBCATEGORIES_PER_CAT, MAX_CATEGORY_STYLES, MAX_TEMPLATES, MAX_SPLITS, CATEGORY_ICONS,
    BASE_CURRENCY, RATES_KEY, RATE_SCALE, MAX_RATE, CBR_CURRENCIES, CRYPTO_CURRENCIES, CRYPTO_RATES_URL,
    isCryptoCurrency, parseCryptoRates, applyCryptoRates, currencyName, isKnownCurrency,
    convertFx, parseRateInput, formatRate, formatForeign, ratesHighlights, parseCbrRates, parseCbrDailyJson, CBR_DAILY_JSON_URL, normalizeRates, applyCbrRates, ratesAutoPlan, parseCryptoAutoAttempt, cryptoAutoAttemptRecent,
  ratesProgressText, ratesErrorText, cryptoRatesDoneMessage, ratesAutoSetting, listWindow,
  extractPdfText, parsePdfStatementLines, parsePdfTransactions, pdfItemsToCsvTransactions, csvPreviewRows,
    setManualRate, loadRates, saveRates,
    DISPLAY_CURRENCY_KEY, normalizeDisplayCurrency, loadDisplayCurrency, saveDisplayCurrency, convertRubToCurrency, formatDisplayMoney,
    DEFAULT_ACCOUNT_ID, DEFAULT_ACCOUNT_NAME, MAX_ACCOUNTS, MAX_ACCOUNT_NAME_LEN, MAX_ACCOUNT_GROUP_LEN, ACCOUNT_KINDS,
    validAccountId, listAccounts, accountBalances, accountInUse, accountUsage, buildAccount, addAccount, editAccount, removeAccount,
    parseSignedAmountToKopecks, reconcileAccount,
    MAX_PLANS, buildPlan, addPlan, editPlan, removePlan, togglePlanDone, planDonePatch, planStatus, planDateInMonth, planDoneInPeriod, freeMoney, periodReport,
    setMonthStart, monthStartOf,
    CATEGORY_SETS, MONTHS_NOM, MONTHS_GEN, MONTHS_SHORT, WEEKDAY_SHORT, PERIOD_MODES,
    listCategories, addCategory, removeCategory, resetCategories,
    categoryStyle, setCategoryStyle, listSubcategories, addSubcategory, removeSubcategory,
    listTemplates, buildTemplate, addTemplate, removeTemplate,
    parseAmountToKopecks, formatKopecks,
    parseDateStr, isValidDateStr, todayStr, daysInMonth, addDaysStr,
    getPeriod, shiftAnchor, canGoForward,
    buildTransaction, normalizeData, emptyData, generateId,
    BANK_TEMPLATES, detectBank,
    MAX_BANK_PROCESSED, BANK_PROCESSED_KEY, isBankNotificationSource, parseBankNotification, collectBankCandidates, mergeBankProcessed, autoAddBankCandidates,
    normalizeDataGroups, dataGroupHasVisible, planCalendarLayout, planCalendarSelected, bankClearAvailability, bankClearConfirmText, bankNoteProblem,
    planPrefillFromDate, bankClearDecision, bankUnparsedList, validBankPackage, normalizeBankPackages,
    addTransaction, editTransaction, removeTransaction,
    firstRecurringDate, buildRecurring, addRecurring, editRecurring, removeRecurring, MAX_RECURRING_CATCHUP_MONTHS, applyRecurring, recurringForecast,
    buildBudget, addBudget, editBudget, removeBudget, budgetStatus,
    buildGoal, addGoal, editGoal, removeGoal, contributeGoal, goalStatus,
    parsePercentToBp, buildDebt, addDebt, editDebt, removeDebt, addDebtPayment, forgiveDebt, debtPaymentPreset, debtStatus, debtSummary,
    debtActiveTotals, DEBT_PAYOFF_MAX_MONTHS, debtPayoffPlan, reminderEvents, CREDIT_CALC_MAX_MONTHS, calcCredit,
    budgetAdvice, suggestCategory, toCsv, parseCsvTransactions, importCsvTransactions, parseXlsxTransactions,
    listTransactions, computeKpis, categoryBreakdown, subcategoryBreakdown, daysElapsed, averageDailySpend, seriesData,
    exportData, importData, loadData, saveData, clearData
  };
});
