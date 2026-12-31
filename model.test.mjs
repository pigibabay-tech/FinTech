import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import zlib from 'node:zlib';
import F from './model.js';

// ---------- вспомогательные ----------

function tx(id, type, amount, date, category, comment = '', createdAt = 1000) {
  return { id, type, amount, category, date, comment, createdAt };
}

const SAMPLE = {
  version: 1,
  transactions: [
    tx('a', 'income', 12000000, '2026-12-01', 'Зарплата', 'Оклад', 5),
    tx('b', 'expense', 220000, '2026-12-05', 'Продукты', 'Магазин', 4),
    tx('c', 'expense', 45000, '2026-12-06', 'Транспорт', 'Метро', 3),
    tx('d', 'expense', 180000, '2026-11-30', 'Кафе и рестораны', 'Ужин', 2),
    tx('e', 'income', 1400000, '2026-12-24', 'Фриланс', 'Проект', 1),
    tx('f', 'expense', 320000, '2026-12-24', 'Связь', 'Тариф', 6),
    tx('g', 'expense', 50000, '2027-01-02', 'Продукты', 'Новый год', 7),
    tx('h', 'income', 999, '2025-12-31', 'Проценты', '', 8)
  ]
};

function makeStorage(initial = {}) {
  const map = { ...initial };
  return {
    _map: map,
    getItem(k) {
      return Object.prototype.hasOwnProperty.call(map, k) ? map[k] : null;
    },
    setItem(k, v) {
      map[k] = String(v);
    },
    removeItem(k) {
      delete map[k];
    }
  };
}

// ---------- деньги ----------

test('parseAmountToKopecks: корректные строки и числа', () => {
  assert.equal(F.parseAmountToKopecks('100'), 10000);
  assert.equal(F.parseAmountToKopecks('100,5'), 10050);
  assert.equal(F.parseAmountToKopecks('100.50'), 10050);
  assert.equal(F.parseAmountToKopecks('1 234,56'), 123456);
  assert.equal(F.parseAmountToKopecks('1\u00A0234,05'), 123405);
  assert.equal(F.parseAmountToKopecks('1\u202F234,05'), 123405);
  assert.equal(F.parseAmountToKopecks(' 0,01 '), 1);
  assert.equal(F.parseAmountToKopecks('0012,3'), 1230);
  assert.equal(F.parseAmountToKopecks('1 000'), 100000);
  assert.equal(F.parseAmountToKopecks('10000000000'), 1000000000000);
  assert.equal(F.parseAmountToKopecks(12.5), 1250);
  assert.equal(F.parseAmountToKopecks(0.01), 1);
  assert.equal(F.parseAmountToKopecks(1e3), 100000);
});

test('parseAmountToKopecks: невалидные значения → null', () => {
  for (const bad of ['', ' ', '0', '0,00', '-5', '+100', 'abc', '12,345', '1,2,3', '12 34',
    '1234 567', '12.', '12,', '.5', '1e3', '10000000000,01']) {
    assert.equal(F.parseAmountToKopecks(bad), null, `строка ${JSON.stringify(bad)}`);
  }
  for (const bad of [0, -1, NaN, Infinity, -Infinity, null, undefined, {}, []]) {
    assert.equal(F.parseAmountToKopecks(bad), null, `значение ${String(bad)}`);
  }
});

test('formatKopecks: целые копейки → рубли', () => {
  assert.equal(F.formatKopecks(0), '0,00 ₽');
  assert.equal(F.formatKopecks(5), '0,05 ₽');
  assert.equal(F.formatKopecks(100), '1,00 ₽');
  assert.equal(F.formatKopecks(10050), '100,50 ₽');
  assert.equal(F.formatKopecks(123456), '1 234,56 ₽');
  assert.equal(F.formatKopecks(123456789), '1 234 567,89 ₽');
  assert.equal(F.formatKopecks(-10050), '-100,50 ₽');
  assert.equal(F.formatKopecks(NaN), '0,00 ₽');
});

// ---------- даты и периоды ----------

test('isValidDateStr: реальные даты и отсев мусора', () => {
  assert.equal(F.isValidDateStr('2024-02-29'), true);
  assert.equal(F.isValidDateStr('2026-12-27'), true);
  assert.equal(F.isValidDateStr('2025-02-29'), false);
  assert.equal(F.isValidDateStr('2026-02-30'), false);
  assert.equal(F.isValidDateStr('2026-13-01'), false);
  assert.equal(F.isValidDateStr('2026-00-10'), false);
  assert.equal(F.isValidDateStr('2026-1-01'), false);
  assert.equal(F.isValidDateStr('2026-01-01T00:00:00'), false);
  assert.equal(F.isValidDateStr(''), false);
  assert.equal(F.isValidDateStr(null), false);
});

test('todayStr: локальная дата без уезда в UTC', () => {
  assert.equal(F.todayStr(new Date(2026, 11, 27, 23, 59)), '2026-12-27');
  assert.equal(F.todayStr(new Date(2026, 11, 31, 0, 0)), '2026-12-31');
  assert.equal(F.todayStr(new Date(2027, 0, 1, 0, 30)), '2027-01-01');
});

test('getPeriod: день, неделя, месяц, год', () => {
  const day = F.getPeriod({ mode: 'day', anchor: '2026-12-27' });
  assert.deepEqual(day, {
    mode: 'day', anchor: '2026-12-27', start: '2026-12-27', end: '2026-12-27',
    days: 1, label: 'Статистика за 27 декабря 2026', hint: 'за день'
  });

  const week = F.getPeriod({ mode: 'week', anchor: '2026-12-27' }); // воскресенье
  assert.equal(week.start, '2026-12-21');
  assert.equal(week.end, '2026-12-27');
  assert.equal(week.days, 7);
  assert.equal(week.label, 'Статистика за 21–27 декабря 2026');

  const weekCrossYear = F.getPeriod({ mode: 'week', anchor: '2026-12-30' });
  assert.equal(weekCrossYear.start, '2026-12-28');
  assert.equal(weekCrossYear.end, '2027-01-03');
  assert.equal(weekCrossYear.label, 'Статистика за 28 декабря 2026 — 3 января 2027');

  const weekCrossMonth = F.getPeriod({ mode: 'week', anchor: '2026-11-30' });
  assert.equal(weekCrossMonth.start, '2026-11-30');
  assert.equal(weekCrossMonth.end, '2026-12-06');
  assert.equal(weekCrossMonth.label, 'Статистика за 30 ноября — 6 декабря 2026');

  const febLeap = F.getPeriod({ mode: 'month', anchor: '2024-02-10' });
  assert.equal(febLeap.start, '2024-02-01');
  assert.equal(febLeap.end, '2024-02-29');
  assert.equal(febLeap.days, 29);
  assert.equal(febLeap.label, 'Статистика за февраль 2024');
  assert.equal(febLeap.hint, 'за месяц');

  const dec = F.getPeriod({ mode: 'month', anchor: '2026-12-15' });
  assert.equal(dec.days, 31);
  assert.equal(dec.end, '2026-12-31');

  const year = F.getPeriod({ mode: 'year', anchor: '2026-07-04' });
  assert.equal(year.start, '2026-01-01');
  assert.equal(year.end, '2026-12-31');
  assert.equal(year.days, 365);
  assert.equal(year.label, 'Статистика за 2026 год');
  assert.equal(year.hint, 'за год');

  assert.equal(F.getPeriod(null), null);
  assert.equal(F.getPeriod({ mode: 'day', anchor: '2026-02-30' }), null);
  assert.equal(F.getPeriod({ mode: 'decade', anchor: '2026-12-27' }), null);
});

test('shiftAnchor: шаги и переходы через границы', () => {
  const v = (mode, anchor) => ({ mode, anchor });
  assert.equal(F.shiftAnchor(v('day', '2026-12-31'), 1), '2027-01-01');
  assert.equal(F.shiftAnchor(v('day', '2026-12-31'), -1), '2026-12-30');

  assert.equal(F.shiftAnchor(v('week', '2026-12-27'), 1), '2027-01-03');
  assert.equal(F.shiftAnchor(v('week', '2026-12-27'), -1), '2026-12-20');

  assert.equal(F.shiftAnchor(v('month', '2026-01-31'), 1), '2026-02-28');
  assert.equal(F.shiftAnchor(v('month', '2024-01-31'), 1), '2024-02-29');
  assert.equal(F.shiftAnchor(v('month', '2026-03-31'), -1), '2026-02-28');
  assert.equal(F.shiftAnchor(v('month', '2026-12-15'), 1), '2027-01-15');
  assert.equal(F.shiftAnchor(v('month', '2026-01-15'), -1), '2025-12-15');

  assert.equal(F.shiftAnchor(v('year', '2024-02-29'), 1), '2025-02-28');
  assert.equal(F.shiftAnchor(v('year', '2026-12-31'), -1), '2025-12-31');
});

test('canGoForward: вперёд только из полностью прошедших периодов', () => {
  const today = '2026-12-27';
  const v = (mode, anchor) => ({ mode, anchor });
  assert.equal(F.canGoForward(v('day', '2026-12-26'), today), true);
  assert.equal(F.canGoForward(v('day', '2026-12-27'), today), false);
  assert.equal(F.canGoForward(v('day', '2026-12-28'), today), false);

  assert.equal(F.canGoForward(v('week', '2026-12-20'), today), true); // 14–20 дек
  assert.equal(F.canGoForward(v('week', '2026-12-27'), today), false); // 21–27 дек
  assert.equal(F.canGoForward(v('week', '2026-12-21'), today), false);

  assert.equal(F.canGoForward(v('month', '2026-11-15'), today), true);
  assert.equal(F.canGoForward(v('month', '2026-12-15'), today), false);
  assert.equal(F.canGoForward(v('month', '2027-01-15'), today), false);

  assert.equal(F.canGoForward(v('year', '2025-06-01'), today), true);
  assert.equal(F.canGoForward(v('year', '2026-06-01'), today), false);
});

// ---------- создание / изменение ----------

test('buildTransaction: собирает и чистит поля', () => {
  const r = F.buildTransaction(
    { type: 'expense', amount: '250,50', category: '  Продукты ', date: '2026-12-27', comment: '  Магазин ' },
    { now: 1700000000000, id: 't1' }
  );
  assert.equal(r.ok, true);
  assert.deepEqual(r.tx, {
    id: 't1', type: 'expense', amount: 25050, category: 'Продукты',
    date: '2026-12-27', comment: 'Магазин', createdAt: 1700000000000
  });
});

test('buildTransaction: валидация полей и коды ошибок', () => {
  const base = { type: 'expense', amount: '100', category: 'Продукты', date: '2026-12-27' };
  const err = (patch) => {
    const r = F.buildTransaction({ ...base, ...patch }, { now: 1, id: 'x' });
    assert.equal(r.ok, false);
    return r.error;
  };
  assert.equal(err({ type: 'gift' }), 'type');
  assert.equal(F.buildTransaction(null).error, 'type');
  assert.equal(err({ amount: '0' }), 'amount');
  assert.equal(err({ amount: 'abc' }), 'amount');
  assert.equal(err({ amount: '12,345' }), 'amount');
  assert.equal(err({ amount: undefined }), 'amount');
  assert.equal(err({ date: '2026-02-30' }), 'date');
  assert.equal(err({ date: '' }), 'date');
  assert.equal(err({ category: '   ' }), 'category');
  assert.equal(err({ category: 'x'.repeat(61) }), 'category');
  assert.equal(err({ comment: 'x'.repeat(201) }), 'comment');

  const longOk = F.buildTransaction({ ...base, comment: 'x'.repeat(200) }, { now: 1, id: 'x' });
  assert.equal(longOk.ok, true);
  assert.equal(longOk.tx.comment.length, 200);

  const noComment = F.buildTransaction(base, { now: 5, id: 'x' });
  assert.equal(noComment.tx.comment, '');
  assert.equal(noComment.tx.createdAt, 5);
});

test('buildTransaction: amountKopecks и генерация id', () => {
  const base = { type: 'income', category: 'Зарплата', date: '2026-12-01' };
  const k = F.buildTransaction({ ...base, amountKopecks: 12345 }, { now: 7 });
  assert.equal(k.ok, true);
  assert.equal(k.tx.amount, 12345);
  assert.equal(k.tx.createdAt, 7);
  assert.equal(typeof k.tx.id, 'string');
  assert.ok(k.tx.id.length > 0);

  const k2 = F.buildTransaction({ ...base, amountKopecks: 12345 }, { now: 7 });
  assert.notEqual(k2.tx.id, k.tx.id);

  for (const bad of [12.5, 0, -5, F.MAX_AMOUNT_KOPECKS + 1, NaN]) {
    assert.equal(F.buildTransaction({ ...base, amountKopecks: bad }, { now: 1 }).error, 'amount');
  }
});

test('addTransaction / editTransaction / removeTransaction: иммутабельность и ошибки', () => {
  const empty = F.emptyData();
  let r = F.addTransaction(empty, { type: 'expense', amount: '250', category: 'Продукты', date: '2026-12-27' }, { now: 10, id: 't1' });
  assert.equal(r.ok, true);
  assert.equal(r.data.transactions.length, 1);
  assert.equal(empty.transactions.length, 0); // исходный объект не изменён

  const added = r.data;

  r = F.editTransaction(added, 't1', { amount: '100', category: 'Транспорт', comment: 'Метро' }, { now: 20 });
  assert.equal(r.ok, true);
  assert.equal(r.tx.id, 't1');
  assert.equal(r.tx.createdAt, 10); // время создания сохранено
  assert.equal(r.tx.amount, 10000);
  assert.equal(r.tx.category, 'Транспорт');
  assert.equal(r.tx.comment, 'Метро');
  assert.equal(r.tx.date, '2026-12-27');
  assert.equal(added.transactions[0].amount, 25000); // старые данные не тронуты

  r = F.editTransaction(r.data, 't1', { type: 'income' });
  assert.equal(r.ok, true);
  assert.equal(r.tx.type, 'income');
  assert.equal(r.tx.amount, 10000); // сумма сохранилась без patch.amount

  const used = r.data;
  assert.equal(F.editTransaction(used, 'nope', { comment: 'x' }).error, 'not_found');
  assert.equal(F.editTransaction(used, 't1', { amount: '0' }).error, 'amount');
  assert.equal(F.editTransaction(used, 't1', { date: 'bad' }).error, 'date');

  const removed = F.removeTransaction(used, 't1');
  assert.equal(removed.ok, true);
  assert.equal(removed.data.transactions.length, 0);
  assert.equal(used.transactions.length, 1);
  assert.equal(F.removeTransaction(used, 'nope').error, 'not_found');
  assert.equal(F.addTransaction(empty, { type: 'expense', amount: '0', category: 'Продукты', date: '2026-12-27' }).error, 'amount');
});

// ---------- нормализация и миграция старого формата ----------

test('normalizeData: новый формат, отсев битых и дублей', () => {
  const raw = {
    version: 1,
    transactions: [
      tx('a', 'income', 100, '2026-01-02', 'Зарплата', 'x', 5),
      { id: 'b', type: 'bad', amount: 100, category: 'Зарплата', date: '2026-01-02', createdAt: 5 },
      tx('a', 'expense', 500, '2026-01-03', 'Продукты', 'дубль', 6),
      { id: 'c', type: 'expense', amount: 10.5, category: 'Продукты', date: '2026-01-02', createdAt: 5 },
      { id: 'd', type: 'expense', amount: 0, category: 'Продукты', date: '2026-01-02', createdAt: 5 },
      { id: 'e', type: 'expense', amount: 200, category: '', date: '2026-01-02', createdAt: 5 },
      { id: 'f', type: 'expense', amount: 300, category: 'Продукты', date: 'плохая', createdAt: 5 }
    ]
  };
  const data = F.normalizeData(raw);
  assert.equal(data.version, 1);
  assert.deepEqual(data.transactions.map((t) => t.id), ['a', 'e']);
  assert.equal(data.transactions[0].amount, 100); // копейки как есть
  assert.equal(data.transactions[1].category, 'Другое'); // пустая категория
  assert.equal(data.transactions[1].createdAt, 5);
});

test('normalizeData: старый массив (рубли → копейки), дата из ts, категория по умолчанию', () => {
  const ts = new Date(2026, 0, 15, 12, 0, 0, 0).getTime();
  const legacy = [
    { id: 'old1', ts, type: 'expense', amount: 1234.56, category: 'Продукты', comment: 'x' },
    { id: 'old2', type: 'income', amount: 100, date: '2026-01-01', category: '' },
    { id: 'old2', type: 'income', amount: 100, date: '2026-01-01', category: 'Зарплата' }, // дубль id
    { id: 'bad', type: 'transfer', amount: 10, date: '2026-01-01', category: 'X' },
    { id: 'neg', type: 'expense', amount: -5, date: '2026-01-01', category: 'X' }
  ];
  const data = F.normalizeData(legacy);
  assert.equal(data.transactions.length, 2);

  const [a, b] = data.transactions;
  assert.deepEqual(a, {
    id: 'old1', type: 'expense', amount: 123456, category: 'Продукты',
    date: '2026-01-15', comment: 'x', createdAt: ts
  });
  assert.deepEqual(b, {
    id: 'old2', type: 'income', amount: 10000, category: 'Другое',
    date: '2026-01-01', comment: '', createdAt: F.parseDateStr('2026-01-01').getTime()
  });
  assert.equal(b.createdAt, new Date(2026, 0, 1, 12, 0, 0, 0).getTime());
});

test('normalizeData: непонятный вход → пустые данные', () => {
  for (const junk of [null, undefined, 'строка', 42, {}, { foo: [] }]) {
    assert.deepEqual(F.normalizeData(junk), { version: 1, transactions: [], recurring: [] });
  }
});

// ---------- запросы и расчёты ----------

test('listTransactions: период, тип, поиск, сортировка', () => {
  const view = { mode: 'month', anchor: '2026-12-15' };
  const dec = F.listTransactions(SAMPLE, { view });
  assert.deepEqual(dec.map((t) => t.id), ['f', 'e', 'c', 'b', 'a']); // новые сначала; f/e за 24-е, f позже создана

  assert.deepEqual(F.listTransactions(SAMPLE, { view, type: 'expense' }).map((t) => t.id), ['f', 'c', 'b']);
  assert.deepEqual(F.listTransactions(SAMPLE, { view, type: 'income' }).map((t) => t.id), ['e', 'a']);
  assert.deepEqual(F.listTransactions(SAMPLE, { view, query: 'магаз' }).map((t) => t.id), ['b']);
  assert.deepEqual(F.listTransactions(SAMPLE, { view, query: 'ПРОЕКТ' }).map((t) => t.id), ['e']);
  assert.deepEqual(F.listTransactions(SAMPLE, { view, query: 'связь' }).map((t) => t.id), ['f']);
  assert.deepEqual(F.listTransactions(SAMPLE, { view, type: 'income', query: 'магаз' }), []);
  // Поиск — подстрока в категории ИЛИ в комментарии, поля не склеиваются
  assert.deepEqual(F.listTransactions(SAMPLE, { view, query: 'продукты' }).map((t) => t.id), ['b']);
  assert.deepEqual(F.listTransactions(SAMPLE, { view, query: 'продукты магаз' }), []);
  assert.deepEqual(F.listTransactions(SAMPLE, { view, query: 'продукты м' }), []);

  const weekCross = F.listTransactions(SAMPLE, { view: { mode: 'week', anchor: '2026-12-31' } });
  assert.deepEqual(weekCross.map((t) => t.id), ['g']);
  const year25 = F.listTransactions(SAMPLE, { view: { mode: 'year', anchor: '2025-05-05' } });
  assert.deepEqual(year25.map((t) => t.id), ['h']);
  const all = F.listTransactions(SAMPLE, {});
  assert.equal(all.length, 8);
  assert.equal(all[0].id, 'g'); // 2027-01-02 — самая новая
});

test('computeKpis: целые копейки без плавающих ошибок', () => {
  const dec = F.listTransactions(SAMPLE, { view: { mode: 'month', anchor: '2026-12-15' } });
  assert.deepEqual(F.computeKpis(dec), {
    income: 13400000, expense: 585000, balance: 12815000, count: 5
  });
  assert.deepEqual(F.computeKpis([]), { income: 0, expense: 0, balance: 0, count: 0 });
  assert.deepEqual(
    F.computeKpis([tx('x', 'income', 1, '2026-01-01', 'A'), tx('y', 'expense', 2, '2026-01-01', 'B')]),
    { income: 1, expense: 2, balance: -1, count: 2 }
  );
});

test('categoryBreakdown: доли по категориям, по убыванию', () => {
  const dec = F.listTransactions(SAMPLE, { view: { mode: 'month', anchor: '2026-12-15' } });
  const parts = F.categoryBreakdown(dec, 'expense');
  assert.deepEqual(parts.map((p) => [p.category, p.amount]), [
    ['Связь', 320000], ['Продукты', 220000], ['Транспорт', 45000]
  ]);
  assert.ok(Math.abs(parts[0].share - 320000 / 585000) < 1e-12);
  assert.ok(Math.abs(parts.reduce((s, p) => s + p.share, 0) - 1) < 1e-12);
  assert.deepEqual(F.categoryBreakdown([], 'expense'), []);

  const inc = F.categoryBreakdown(dec, 'income');
  assert.deepEqual(inc.map((p) => [p.category, p.amount]), [['Зарплата', 12000000], ['Фриланс', 1400000]]);
});

test('daysElapsed и averageDailySpend', () => {
  const month = { mode: 'month', anchor: '2026-12-15' };
  assert.equal(F.daysElapsed(month, '2026-11-01'), 0);
  assert.equal(F.daysElapsed(month, '2026-12-01'), 1);
  assert.equal(F.daysElapsed(month, '2026-12-10'), 10);
  assert.equal(F.daysElapsed(month, '2026-12-31'), 31);
  assert.equal(F.daysElapsed(month, '2027-02-01'), 31);

  const week = { mode: 'week', anchor: '2026-12-27' }; // 21–27 дек
  assert.equal(F.daysElapsed(week, '2026-12-20'), 0);
  assert.equal(F.daysElapsed(week, '2026-12-21'), 1);
  assert.equal(F.daysElapsed(week, '2026-12-24'), 4);
  assert.equal(F.daysElapsed(week, '2026-12-27'), 7);
  assert.equal(F.daysElapsed(week, '2026-12-28'), 7);

  const dec = F.listTransactions(SAMPLE, { view: month });
  assert.equal(F.averageDailySpend(dec, month, '2026-12-10'), 58500); // 585000 / 10
  assert.equal(F.averageDailySpend(dec, month, '2027-02-01'), Math.round(585000 / 31));

  const nov = { mode: 'month', anchor: '2026-11-15' };
  const novTx = F.listTransactions(SAMPLE, { view: nov });
  assert.equal(F.averageDailySpend(novTx, nov, '2026-12-27'), 6000); // 180000 / 30
  assert.equal(F.averageDailySpend(novTx, nov, '2026-10-01'), 0); // период ещё не начался
});

test('seriesData: неделя, месяц, год, день', () => {
  assert.equal(F.seriesData(SAMPLE, { mode: 'day', anchor: '2026-12-24' }), null);

  const week = F.seriesData(SAMPLE, { mode: 'week', anchor: '2026-12-27' });
  assert.deepEqual(week.labels, ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс']);
  assert.equal(week.income.length, 7);
  assert.equal(week.expense.length, 7);
  assert.equal(week.income[3], 1400000); // четверг 24-е — фриланс
  assert.equal(week.expense[3], 320000); // четверг 24-е — связь
  assert.equal(week.expense.reduce((a, b) => a + b, 0), 320000);

  const weekCross = F.seriesData(SAMPLE, { mode: 'week', anchor: '2026-12-31' }); // 28 дек – 3 янв
  assert.equal(weekCross.expense[5], 50000); // суббота 2 января

  const feb = F.seriesData(SAMPLE, { mode: 'month', anchor: '2024-02-10' });
  assert.equal(feb.labels.length, 29);
  assert.equal(feb.labels[0], '1');
  assert.equal(feb.labels[28], '29');

  const dec = F.seriesData(SAMPLE, { mode: 'month', anchor: '2026-12-15' });
  assert.equal(dec.labels.length, 31);
  assert.equal(dec.income[0], 12000000); // 1 декабря
  assert.equal(dec.expense[4], 220000); // 5 декабря
  assert.equal(dec.income[23], 1400000); // 24 декабря
  assert.equal(dec.expense[23], 320000);
  assert.equal(dec.expense[5], 45000); // 6 декабря

  const y26 = F.seriesData(SAMPLE, { mode: 'year', anchor: '2026-06-01' });
  assert.deepEqual(y26.labels, ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек']);
  assert.equal(y26.income[11], 13400000); // декабрь 2026: зарплата + фриланс
  assert.equal(y26.expense[10], 180000); // ноябрь
  assert.equal(y26.expense[11], 585000); // декабрь
  assert.equal(y26.income.reduce((a, b) => a + b, 0), 13400000); // 2025 и 2027 не попали

  const y25 = F.seriesData(SAMPLE, { mode: 'year', anchor: '2025-06-01' });
  assert.equal(y25.income[11], 999);
});

// ---------- экспорт / импорт / хранилище ----------

test('exportData / importData: круговая совместимость', () => {
  const now = 1700000000000;
  const exp = F.exportData(SAMPLE, now);
  assert.equal(exp.app, 'fintech');
  assert.equal(exp.version, 1);
  assert.equal(exp.exportedAt, '2023-11-14T22:13:20.000Z');
  assert.equal(exp.transactions.length, 8);

  const back = F.importData(JSON.stringify(exp));
  assert.equal(back.ok, true);
  assert.equal(back.imported, 8);
  assert.equal(back.skipped, 0);
  assert.deepEqual(back.data, F.normalizeData(SAMPLE));
});

test('importData: старый массив, частично битый файл, ошибки', () => {
  const legacy = F.importData('[{"id":"o1","type":"income","amount":100.5,"date":"2026-01-01","category":"Зарплата"}]');
  assert.equal(legacy.ok, true);
  assert.equal(legacy.imported, 1);
  assert.equal(legacy.data.transactions[0].amount, 10050);
  assert.equal(legacy.data.transactions[0].comment, '');

  const mixed = F.importData({
    app: 'fintech', version: 1,
    transactions: [tx('ok', 'expense', 100, '2026-01-01', 'Продукты'), { id: 'bad' }]
  });
  assert.equal(mixed.ok, true);
  assert.equal(mixed.imported, 1);
  assert.equal(mixed.skipped, 1);

  assert.deepEqual(F.importData('не json'), { ok: false, error: 'json' });
  assert.deepEqual(F.importData('{}'), { ok: false, error: 'format' });
  assert.deepEqual(F.importData({ foo: 1 }), { ok: false, error: 'format' });
  assert.deepEqual(F.importData({ app: 'other', transactions: [] }), { ok: false, error: 'format' });
  assert.deepEqual(F.importData(null), { ok: false, error: 'format' });
});

test('loadData / saveData / clearData: новое хранилище, миграция, сбои', () => {
  // пусто
  let st = makeStorage();
  let loaded = F.loadData(st);
  assert.deepEqual(loaded.data, { version: 1, transactions: [], recurring: [] });
  assert.equal(loaded.migrated, false);

  // сохранение и чтение
  const data = F.normalizeData(SAMPLE);
  assert.equal(F.saveData(st, data), true);
  assert.ok(st._map[F.STORAGE_KEY]);
  loaded = F.loadData(st);
  assert.deepEqual(loaded.data, data);
  assert.equal(loaded.migrated, false);

  // миграция старого ключа
  const ts = new Date(2026, 0, 15, 12).getTime();
  st = makeStorage({
    [F.LEGACY_STORAGE_KEY]: JSON.stringify([
      { id: 'old', ts, type: 'expense', amount: 25.5, category: 'Продукты', date: '2026-01-15' }
    ])
  });
  loaded = F.loadData(st);
  assert.equal(loaded.migrated, true);
  assert.equal(loaded.data.transactions.length, 1);
  assert.equal(loaded.data.transactions[0].amount, 2550);

  // битый новый ключ + живой старый → спасаем старое
  st = makeStorage({
    [F.STORAGE_KEY]: '{битый json',
    [F.LEGACY_STORAGE_KEY]: JSON.stringify([{ id: 'o', type: 'income', amount: 10, date: '2026-01-01', category: 'Зарплата' }])
  });
  loaded = F.loadData(st);
  assert.equal(loaded.migrated, true);
  assert.equal(loaded.data.transactions.length, 1);

  // битый новый ключ без старого → пусто, без падения
  st = makeStorage({ [F.STORAGE_KEY]: 'не json' });
  loaded = F.loadData(st);
  assert.deepEqual(loaded.data, { version: 1, transactions: [], recurring: [] });
  assert.equal(loaded.migrated, false);

  // очистка обоих ключей
  st = makeStorage({ [F.STORAGE_KEY]: '[]', [F.LEGACY_STORAGE_KEY]: '[]' });
  assert.equal(F.clearData(st), true);
  assert.equal(F.loadData(st).data.transactions.length, 0);
  assert.equal(st._map[F.STORAGE_KEY], undefined);
  assert.equal(st._map[F.LEGACY_STORAGE_KEY], undefined);

  // переполнение/недоступное хранилище — false, без исключения
  const broken = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('quota'); }, removeItem() { throw new Error('denied'); } };
  assert.equal(F.saveData(broken, data), false);
  assert.equal(F.saveData(null, data), false);
  assert.equal(F.clearData(broken), false);
  assert.equal(F.clearData(null), false);
  assert.deepEqual(F.loadData(broken).data, { version: 1, transactions: [], recurring: [] });
});

test('clearData: частичный сбой удаления — возвращает false, второй ключ всё равно чистится', () => {
  const map = { [F.STORAGE_KEY]: '[]', [F.LEGACY_STORAGE_KEY]: '[]' };
  const storage = {
    getItem(k) { return Object.prototype.hasOwnProperty.call(map, k) ? map[k] : null; },
    setItem(k, v) { map[k] = v; },
    removeItem(k) {
      if (k === F.STORAGE_KEY) throw new Error('SecurityError');
      delete map[k];
    }
  };
  assert.equal(F.clearData(storage), false);
  assert.equal(map[F.STORAGE_KEY], '[]'); // новый ключ не удалился
  assert.equal(map[F.LEGACY_STORAGE_KEY], undefined); // старый удалился, но это не «успех»
});

test('normalizeData: длинные категория и комментарий обрезаются до лимитов', () => {
  const raw = {
    version: 1,
    transactions: [
      { id: 'long', type: 'expense', amount: 100, category: 'К'.repeat(80), date: '2026-01-02', comment: 'М'.repeat(260), createdAt: 5 }
    ]
  };
  const data = F.normalizeData(raw);
  assert.equal(data.transactions.length, 1);
  assert.equal(data.transactions[0].category, 'К'.repeat(60));
  assert.equal(data.transactions[0].category.length, F.MAX_CATEGORY_LEN);
  assert.equal(data.transactions[0].comment, 'М'.repeat(200));
  assert.equal(data.transactions[0].comment.length, F.MAX_COMMENT_LEN);
  // После обрезки запись снова проходит строгую валидацию buildTransaction
  const fixed = F.editTransaction(data, 'long', { comment: 'Ок' });
  assert.equal(fixed.ok, true);
});

test('normalizeData: старый формат округляет рубли до копеек, а не отбрасывает дробь', () => {
  // floor(n * 100) из-за двоичной арифметики дал бы 28/56/114 вместо 29/57/115
  const legacy = [
    { id: 'r1', type: 'expense', amount: 0.29, date: '2026-01-01', category: 'Продукты' },
    { id: 'r2', type: 'expense', amount: 0.57, date: '2026-01-01', category: 'Продукты' },
    { id: 'r3', type: 'expense', amount: 1.15, date: '2026-01-01', category: 'Продукты' },
    { id: 'r4', type: 'expense', amount: 0.004, date: '2026-01-01', category: 'Продукты' } // < 1 копейки → брак
  ];
  assert.deepEqual(F.normalizeData(legacy).transactions.map((t) => t.amount), [29, 57, 115]);
});

test('saveData: сырые данные нормализуются перед записью в хранилище', () => {
  const st = makeStorage();
  const good = tx('ok', 'income', 100, '2026-01-02', 'Зарплата', 'x', 5);
  assert.equal(F.saveData(st, { version: 1, transactions: [good, { id: 'bad' }] }), true);
  const saved = JSON.parse(st._map[F.STORAGE_KEY]);
  assert.deepEqual(saved, { version: 1, transactions: [good], recurring: [] });
});

// ---------- дни, границы и контракт экспорта ----------

test('addDaysStr: переходы через месяцы, годы и високосный февраль', () => {
  assert.equal(F.addDaysStr('2026-12-31', 1), '2027-01-01');
  assert.equal(F.addDaysStr('2027-01-01', -1), '2026-12-31');
  assert.equal(F.addDaysStr('2024-03-01', -1), '2024-02-29');
  assert.equal(F.addDaysStr('2025-03-01', -1), '2025-02-28');
  assert.equal(F.addDaysStr('2026-12-27', 0), '2026-12-27');
  assert.equal(F.addDaysStr('2026-12-27', 7), '2027-01-03');
  assert.equal(F.addDaysStr('2026-12-27', -7), '2026-12-20');
  assert.equal(F.addDaysStr('битая', 1), 'битая'); // не падает
});

test('контракт app.js: каждый M.<имя> существует в экспорте модели', () => {
  // Страховка от бага «в app.js вызвали функцию, забытую в экспорте».
  const src = readFileSync(new URL('./app.js', import.meta.url), 'utf8');
  const used = new Set();
  for (const m of src.matchAll(/\bM\.([A-Za-z_$][\w$]*)/g)) used.add(m[1]);
  assert.ok(used.size > 10);
  const missing = [...used].filter((name) => !(name in F));
  assert.deepEqual(missing, [], 'нет в экспорте model.js: ' + missing.join(', '));
});

// ---------- статические инварианты оболочки (PWA, HTML, безопасность) ----------

test('статика: manifest, service worker, иконки и index.html согласованы', () => {
  const base = new URL('./', import.meta.url);
  const read = (rel) => readFileSync(new URL(rel, base), 'utf8');

  const manifest = JSON.parse(read('manifest.json'));
  assert.equal(manifest.start_url, './');
  assert.equal(manifest.scope, './');
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.version, '0.7.74');
  assert.ok(Array.isArray(manifest.icons) && manifest.icons.length >= 2);
  for (const icon of manifest.icons) {
    const buf = readFileSync(new URL(icon.src, base));
    assert.equal(buf.slice(0, 8).toString('hex'), '89504e470d0a1a0a', 'PNG-сигнатура: ' + icon.src);
    const w = buf.readUInt32BE(16);
    const h = buf.readUInt32BE(20);
    assert.equal(w + 'x' + h, icon.sizes, 'размер PNG: ' + icon.src);
  }

  const sw = read('sw.js');
  assert.match(sw, /const CACHE_NAME = 'fintech-v0\.7\.74';/);
  const shellBlock = /const APP_SHELL = \[([\s\S]*?)\];/.exec(sw);
  assert.ok(shellBlock, 'в sw.js нет APP_SHELL');
  const shell = [...shellBlock[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  assert.ok(shell.length >= 9, 'в APP_SHELL мало файлов');
  for (const rel of shell) {
    const file = rel === './' ? 'index.html' : rel.replace(/^\.\//, '');
    assert.ok(existsSync(new URL(file, base)), 'APP_SHELL: нет файла ' + rel);
  }

  const html = read('index.html');
  assert.ok(!/(?:src|href)\s*=\s*["'](?:https?:)?\/\//i.test(html), 'внешние ресурсы в index.html');
  for (const m of html.matchAll(/(?:src|href)\s*=\s*"([^"#]+)"/g)) {
    const ref = m[1];
    assert.ok(existsSync(new URL(ref, base)), 'index.html ссылается на несуществующий файл: ' + ref);
  }
  assert.ok(html.includes('FinTech 0.7.74'), 'версия в футере');
  assert.ok(read('README.md').includes('Версия: 0.7.74'), 'версия в README');

  // Никаких небезопасных вставок HTML и eval в интерфейсе
  const app = read('app.js');
  assert.ok(!/\binnerHTML\b/.test(app), 'innerHTML в app.js');
  assert.ok(!/\beval\s*\(/.test(app), 'eval в app.js');
  assert.ok(!/document\.write\s*\(/.test(app), 'document.write в app.js');
  assert.ok(!/(?:src|href)\s*=\s*["']https?:/.test(app), 'внешние URL в app.js');
});

// ---------- v1.1: совет «сколько можно тратить», регулярные платежи, CSV ----------

test('budgetAdvice: свободно до конца периода и сколько можно тратить в день', () => {
  const view = { mode: 'month', anchor: '2026-12-15' };
  const data = { version: 1, transactions: [
    tx('i1', 'income', 10000000, '2026-12-01', 'Зарплата', '', 1),
    tx('e1', 'expense', 4000000, '2026-12-10', 'Продукты', '', 2)
  ] };
  const txs = F.listTransactions(data, { view });
  const r = F.budgetAdvice(txs, view, '2026-12-27');
  assert.equal(r.active, true);
  assert.equal(r.free, 6000000);
  assert.equal(r.daysLeft, 5); // 27..31 включительно
  assert.equal(r.daysTotal, 31);
  assert.equal(r.perDay, 1200000);
  assert.equal(r.over, false);

  const last = F.budgetAdvice(txs, view, '2026-12-31');
  assert.equal(last.daysLeft, 1);
  assert.equal(last.perDay, 6000000);
  // в режиме «День» совет не активен (UI его тоже скрывает)
  assert.deepEqual(F.budgetAdvice(txs, { mode: 'day', anchor: '2026-12-27' }, '2026-12-27'), { active: false, reason: 'day' });

  const overData = { version: 1, transactions: [
    tx('i', 'income', 100000, '2026-12-01', 'Зарплата'),
    tx('e', 'expense', 150000, '2026-12-02', 'Продукты')
  ] };
  const over = F.budgetAdvice(F.listTransactions(overData, { view }), view, '2026-12-27');
  assert.equal(over.active, true);
  assert.equal(over.over, true);
  assert.equal(over.free, -50000);
  assert.equal(over.perDay, 0);

  const noInc = F.budgetAdvice(F.listTransactions({ version: 1, transactions: [tx('e', 'expense', 100, '2026-12-02', 'Продукты')] }, { view }), view, '2026-12-27');
  assert.deepEqual(noInc, { active: false, reason: 'no_income' });

  // прошедший и будущий периоды — совет не активен
  assert.equal(F.budgetAdvice(txs, { mode: 'month', anchor: '2026-11-15' }, '2026-12-27').active, false);
  assert.equal(F.budgetAdvice(txs, view, '2027-01-05').active, false);

  // неделя: сегодня чт 24.12.2026 → осталось 4 дня (24–27)
  const wv = { mode: 'week', anchor: '2026-12-27' };
  const wData = { version: 1, transactions: [
    tx('wi', 'income', 700000, '2026-12-21', 'Зарплата'),
    tx('we', 'expense', 100000, '2026-12-22', 'Продукты')
  ] };
  const w = F.budgetAdvice(F.listTransactions(wData, { view: wv }), wv, '2026-12-24');
  assert.equal(w.daysLeft, 4);
  assert.equal(w.free, 600000);
  assert.equal(w.perDay, 150000);

  // ровно ноль свободных — не перерасход, но и не «в день»
  const zero = F.budgetAdvice(F.listTransactions({ version: 1, transactions: [
    tx('i', 'income', 1000, '2026-12-01', 'Зарплата'),
    tx('e', 'expense', 1000, '2026-12-02', 'Продукты')
  ] }, { view }), view, '2026-12-27');
  assert.equal(zero.over, false);
  assert.equal(zero.perDay, 0);

  // округление perDay вверх/вниз (m19): free 101 копейка, осталось 3 дня (пятница 25.12) → 34, не 33
  const wv2 = { mode: 'week', anchor: '2026-12-27' };
  const odd = F.budgetAdvice(F.listTransactions({ version: 1, transactions: [
    tx('oi', 'income', 202, '2026-12-21', 'Зарплата'),
    tx('oe', 'expense', 101, '2026-12-22', 'Продукты')
  ] }, { view: wv2 }), wv2, '2026-12-25');
  assert.equal(odd.daysLeft, 3);
  assert.equal(odd.free, 101);
  assert.equal(odd.perDay, 34);
});

test('firstRecurringDate: ближайшая дата с днём месяца, переходы и короткий февраль', () => {
  assert.equal(F.firstRecurringDate(5, '2026-12-27'), '2027-01-05'); // 5-е уже прошло → январь
  assert.equal(F.firstRecurringDate(30, '2026-12-27'), '2026-12-30'); // ещё не наступило → этот месяц
  assert.equal(F.firstRecurringDate(27, '2026-12-27'), '2026-12-27'); // сегодня
  assert.equal(F.firstRecurringDate(31, '2026-01-31'), '2026-01-31');
  assert.equal(F.firstRecurringDate(31, '2026-02-10'), '2026-02-28'); // clamp февраля
  assert.equal(F.firstRecurringDate(31, '2024-02-10'), '2024-02-29');
  assert.equal(F.firstRecurringDate(31, '2026-04-29'), '2026-04-30');
  assert.equal(F.firstRecurringDate(30, '2026-04-30'), '2026-04-30');
  // следующий месяц тоже с clamp (m24): 30-е при сегодня 31.01 → 28.02, 29-е → 28.02 (невисокосный)
  assert.equal(F.firstRecurringDate(30, '2027-01-31'), '2027-02-28');
  assert.equal(F.firstRecurringDate(29, '2027-01-31'), '2027-02-28');
  assert.equal(F.firstRecurringDate(31, '2027-01-31'), '2027-01-31');
});

test('addRecurring/editRecurring/removeRecurring: валидация, включение, удаление', () => {
  const empty = F.emptyData();
  assert.deepEqual(empty, { version: 1, transactions: [], recurring: [] });

  let r = F.addRecurring(empty, { type: 'expense', amount: '1 200', category: 'Жильё', comment: 'Аренда', day: 5 }, { now: 100, today: '2026-12-27', id: 'r1' });
  assert.equal(r.ok, true);
  assert.equal(r.data.transactions.length, 0);
  assert.equal(r.data.recurring.length, 1);
  assert.deepEqual(r.recurring, { id: 'r1', type: 'expense', amount: 120000, category: 'Жильё', comment: 'Аренда', day: 5, active: true, startDate: '2027-01-05', nextDate: '2027-01-05', createdAt: 100 });
  assert.equal(empty.recurring.length, 0); // исходный объект не изменён

  const bad = (patch) => F.addRecurring(r.data, { type: 'expense', amount: '100', category: 'Жильё', day: 5, ...patch }, { now: 200, today: '2026-12-27' });
  assert.equal(bad({ type: 'x' }).error, 'type');
  assert.equal(bad({ amount: '0' }).error, 'amount');
  assert.equal(bad({ category: ' ' }).error, 'category');
  assert.equal(bad({ comment: 'x'.repeat(201) }).error, 'comment');
  assert.equal(bad({ day: 0 }).error, 'day');
  assert.equal(bad({ day: 32 }).error, 'day');
  assert.equal(bad({ day: 5.5 }).error, 'day');

  r = F.editRecurring(r.data, 'r1', { active: false }, { now: 300 });
  assert.equal(r.ok, true);
  assert.equal(r.recurring.active, false);
  assert.equal(r.recurring.createdAt, 100);
  assert.equal(r.data.recurring[0].active, false);
  r = F.editRecurring(r.data, 'r1', { active: true, amount: '1 300' }, { now: 400 });
  assert.equal(r.recurring.amount, 130000);
  assert.equal(r.recurring.startDate, '2027-01-05');
  assert.equal(r.recurring.createdAt, 100);
  assert.equal(F.editRecurring(r.data, 'nope', { active: false }).error, 'not_found');
  assert.equal(F.editRecurring(r.data, 'r1', { day: 99 }).error, 'day');

  const withTx = F.addTransaction(r.data, { type: 'expense', amount: '100', category: 'Продукты', date: '2026-12-27' }, { now: 500, id: 't1' }).data;
  const removed = F.removeRecurring(withTx, 'r1');
  assert.equal(removed.ok, true);
  assert.equal(removed.data.recurring.length, 0);
  assert.equal(removed.data.transactions.length, 1); // операции остаются
  assert.equal(F.removeRecurring(removed.data, 'r1').error, 'not_found');
});

test('normalizeData/export/import: recurring сохраняется, чистится и переносится', () => {
  const raw = {
    version: 1,
    transactions: [tx('t1', 'expense', 100, '2026-12-27', 'Продукты')],
    recurring: [
      { id: 'r1', type: 'expense', amount: 120000, category: 'Жильё', comment: 'Аренда', day: 5, active: true, startDate: '2027-01-05', createdAt: 1 },
      { id: 'r2', type: 'income', amount: 5000000, category: 'Зарплата', comment: '', day: 10, active: false, startDate: '2026-12-10', createdAt: 2 },
      { id: 'bad1', type: 'expense', amount: 0, category: 'X', day: 1 },
      { id: 'bad2', type: 'expense', amount: 100, category: 'X', day: 32 },
      { id: 'r1', type: 'income', amount: 100, category: 'X', day: 1 }
    ]
  };
  const d = F.normalizeData(raw);
  assert.deepEqual(d.recurring.map((r) => r.id), ['r1', 'r2']);
  assert.equal(d.recurring[1].active, false);

  const auto = F.normalizeData({ version: 1, transactions: [], recurring: [{ id: 'a', type: 'expense', amount: 100, category: '', comment: 'x', day: 1 }] });
  assert.equal(auto.recurring.length, 1);
  assert.equal(auto.recurring[0].category, 'Другое');
  assert.equal(auto.recurring[0].startDate, F.firstRecurringDate(1, F.todayStr()));

  const exp = F.exportData(d, 1700000000000);
  assert.equal(exp.recurring.length, 2);
  assert.equal(exp.recurring[0].startDate, '2027-01-05');
  const back = F.importData(JSON.stringify(exp));
  assert.equal(back.ok, true);
  assert.deepEqual(back.data.recurring, d.recurring);

  assert.deepEqual(F.importData('[{"id":"o","type":"expense","amount":10,"date":"2026-01-01","category":"X"}]').data.recurring, []);
  assert.deepEqual(F.importData({ transactions: [] }).data.recurring, []);

  // нормализация при сохранении не теряет шаблоны
  const st = makeStorage();
  assert.equal(F.saveData(st, d), true);
  const loaded = F.loadData(st);
  assert.deepEqual(loaded.data.recurring, d.recurring);
});

test('applyRecurring: даты, идемпотентность, active, clamp, сохранение', () => {
  const data0 = F.addRecurring(F.emptyData(), { type: 'expense', amount: '1 200', category: 'Жильё', comment: 'Аренда', day: 5 }, { now: 10, today: '2026-11-20', id: 'rent' }).data;
  assert.equal(data0.recurring[0].startDate, '2026-12-05');

  let r = F.applyRecurring(data0, '2026-12-04', { now: 20 });
  assert.equal(r.added, 0);
  assert.equal(r.data.transactions.length, 0);

  r = F.applyRecurring(data0, '2026-12-05', { now: 20 });
  assert.equal(r.added, 1);
  assert.deepEqual(r.data.transactions.map((t) => [t.id, t.date, t.amount, t.category, t.comment]), [
    ['rec-rent-2026-12-05', '2026-12-05', 120000, 'Жильё', 'Аренда']
  ]);

  r = F.applyRecurring(r.data, '2026-12-05', { now: 30 });
  assert.equal(r.added, 0); // идемпотентно

  const withPhone = F.addRecurring(r.data, { type: 'expense', amount: '500', category: 'Связь', comment: '', day: 31 }, { now: 40, today: '2026-12-01', id: 'phone' }).data;
  assert.equal(withPhone.recurring[1].startDate, '2026-12-31');
  r = F.applyRecurring(withPhone, '2027-02-28', { now: 50 });
  const phoneDates = r.data.transactions.filter((t) => t.id.indexOf('rec-phone-') === 0).map((t) => t.date);
  assert.deepEqual(phoneDates, ['2026-12-31', '2027-01-31', '2027-02-28']); // clamp февраля
  const rentDates = r.data.transactions.filter((t) => t.id.indexOf('rec-rent-') === 0).map((t) => t.date);
  assert.deepEqual(rentDates, ['2026-12-05', '2027-01-05', '2027-02-05']);

  const again = F.applyRecurring(r.data, '2027-02-28', { now: 60 });
  assert.equal(again.added, 0);
  assert.equal(again.data.transactions.length, r.data.transactions.length);

  // выключенный шаблон не срабатывает, включённый — догоняет пропущенное
  const paused = F.editRecurring(r.data, 'phone', { active: false }, { now: 70 }).data;
  const p = F.applyRecurring(paused, '2027-03-31', { now: 80 });
  assert.equal(p.data.transactions.filter((t) => t.id.indexOf('rec-phone-') === 0).length, 3);
  const resumed = F.editRecurring(paused, 'phone', { active: true }, { now: 90 }).data;
  const res = F.applyRecurring(resumed, '2027-03-31', { now: 100 });
  assert.deepEqual(res.data.transactions.filter((t) => t.id.indexOf('rec-phone-') === 0).map((t) => t.date), ['2026-12-31', '2027-01-31', '2027-02-28', '2027-03-31']);

  // операции из шаблонов не дублируются при нормализации/сохранении
  const st = makeStorage();
  assert.equal(F.saveData(st, res.data), true);
  const loaded = F.loadData(st);
  assert.equal(loaded.data.recurring.length, 2);
  assert.equal(loaded.data.transactions.length, res.data.transactions.length);
});

test('parseCsvTransactions: выписка с ;, кавычками, DD.MM.YYYY, пробелами и битыми строками', () => {
  const csv = '\uFEFF' + [
    'Выписка по счёту',
    'Дата операции;Дата платежа;Сумма операции;Валюта;Категория;Описание',
    '27.12.2026;27.12.2026;-1 234,56;RUB;Продукты;"Магазин ""Пятёрочка"""',
    '26.12.2026;26.12.2026;50 000,00;RUB;Зарплата;"Аванс; бонус"',
    '"25.12.2026";"25.12.2026";"-99,00";RUB;Транспорт;"Метро; поездка"',
    'битая дата;x;-10;RUB;X;Y',
    '24.12.2026;24.12.2026;0;RUB;X;ноль',
    '23.12.2026;23.12.2026;-100,999;RUB;X;три знака'
  ].join('\r\n');
  const r = F.parseCsvTransactions(csv);
  assert.equal(r.ok, true);
  assert.equal(r.skipped, 3);
  assert.equal(r.transactions.length, 3);
  assert.deepEqual(r.transactions[0], { type: 'expense', amount: 123456, category: 'Продукты', comment: 'Магазин "Пятёрочка"', date: '2026-12-27' });
  assert.deepEqual(r.transactions[1], { type: 'income', amount: 5000000, category: 'Зарплата', comment: 'Аванс; бонус', date: '2026-12-26' });
  assert.deepEqual(r.transactions[2], { type: 'expense', amount: 9900, category: 'Транспорт', comment: 'Метро; поездка', date: '2026-12-25' });
});

test('parseCsvTransactions: запятая, английские заголовки, колонка типа, ошибки', () => {
  const csv = 'date,amount,category,comment,type\n2026-12-27,-100.50,Кафе,Обед,Расход\n2026-12-26,5000,,Бонус,Доход\n';
  const r = F.parseCsvTransactions(csv);
  assert.equal(r.ok, true);
  assert.deepEqual(r.transactions, [
    { type: 'expense', amount: 10050, category: 'Кафе и рестораны', comment: 'Обед', date: '2026-12-27' },
    { type: 'income', amount: 500000, category: 'Другое', comment: 'Бонус', date: '2026-12-26' }
  ]);

  const typed = F.parseCsvTransactions('Дата;Сумма;Тип операции;Категория\n27.12.2026;250;Расход;Продукты\n');
  assert.deepEqual(typed.transactions[0], { type: 'expense', amount: 25000, category: 'Продукты', comment: '', date: '2026-12-27' });

  const rub = F.parseCsvTransactions('Дата;Сумма\n27.12.2026;-1 000,5 ₽\n');
  assert.equal(rub.ok, true);
  assert.deepEqual(rub.transactions[0], { type: 'expense', amount: 100050, category: 'Другое', comment: '', date: '2026-12-27' });

  const bytes = F.parseCsvTransactions('Дата;Сумма\n27.12.2026;-10');
  assert.equal(bytes.ok, true);

  assert.deepEqual(F.parseCsvTransactions(''), { ok: false, error: 'empty' });
  assert.deepEqual(F.parseCsvTransactions('   \n  '), { ok: false, error: 'empty' });
  assert.deepEqual(F.parseCsvTransactions('привет;мир\n1;2'), { ok: false, error: 'format' });
  assert.deepEqual(F.parseCsvTransactions('Дата;Сумма\nвчера;10'), { ok: false, error: 'empty', skipped: 1 });
});

test('toCsv и importCsvTransactions: экспорт, разбор обратно, дедупликация', () => {
  const data = { version: 1, transactions: [
    tx('a', 'expense', 123456, '2026-12-27', 'Продукты', 'Магазин; "Пятёрочка"', 2),
    tx('b', 'income', 5000000, '2026-12-26', 'Зарплата', '', 1)
  ], recurring: [] };
  const csv = F.toCsv(data);
  const lines = csv.split('\r\n');
  assert.equal(lines[0], 'Дата;Тип;Категория;Подкатегория;Сумма;Комментарий;Счёт;Счёт получателя;Теги;Валюта;Сумма в валюте;Курс;Валюта получателя;Сумма получателю');
  assert.equal(lines[1], '2026-12-26;Доход;Зарплата;;50000,00;;Основной;;;;;;;');
  assert.equal(lines[2], '2026-12-27;Расход;Продукты;;-1234,56;"Магазин; ""Пятёрочка""";Основной;;;;;;;');

  const parsed = F.parseCsvTransactions(csv);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.transactions.length, 2);
  assert.deepEqual(parsed.transactions[1], { type: 'expense', amount: 123456, category: 'Продукты', comment: 'Магазин; "Пятёрочка"', date: '2026-12-27', accountName: 'Основной' });

  const empty = F.emptyData();
  const imp = F.importCsvTransactions(empty, parsed.transactions, { now: 100 });
  assert.equal(imp.added, 2);
  assert.equal(imp.duplicates, 0);
  assert.equal(imp.data.transactions.length, 2);
  assert.ok(imp.data.transactions[0].id.indexOf('csv-') === 0);
  assert.equal(imp.data.recurring.length, 0);

  const again = F.importCsvTransactions(imp.data, parsed.transactions, { now: 200 });
  assert.equal(again.added, 0);
  assert.equal(again.duplicates, 2);
  assert.equal(again.data.transactions.length, 2);

  // две одинаковые строки в одном файле — обе добавляются (id ...-2)
  const imp2 = F.importCsvTransactions(empty, [parsed.transactions[1], parsed.transactions[1]], { now: 300 });
  assert.equal(imp2.added, 2);
  assert.equal(imp2.data.transactions.length, 2);
  assert.notEqual(imp2.data.transactions[0].id, imp2.data.transactions[1].id);
  // повторный импорт этой пары — оба дубли
  const imp2again = F.importCsvTransactions(imp2.data, [parsed.transactions[1], parsed.transactions[1]], { now: 350 });
  assert.equal(imp2again.added, 0);
  assert.equal(imp2again.duplicates, 2);

  // импорт CSV сохраняет recurring
  const withRec = F.addRecurring(empty, { type: 'expense', amount: '100', category: 'Связь', day: 1 }, { now: 1, today: '2026-12-01', id: 'r' }).data;
  const imp3 = F.importCsvTransactions(withRec, [parsed.transactions[1]], { now: 400 });
  assert.equal(imp3.data.recurring.length, 1);
});

// ---------- регрессии и граничные случаи ----------

test('applyRecurring: удалённая операция шаблона не воскресает', () => {
  const data0 = F.addRecurring(F.emptyData(), { type: 'expense', amount: '1 200', category: 'Жильё', comment: 'Аренда', day: 5 }, { now: 10, today: '2026-11-20', id: 'rent' }).data;
  let r = F.applyRecurring(data0, '2026-12-05', { now: 20 });
  assert.equal(r.added, 1);
  assert.equal(r.data.transactions[0].id, 'rec-rent-2026-12-05');
  assert.equal(r.data.recurring[0].nextDate, '2027-01-05');

  // пользователь удаляет созданную операцию
  const removed = F.removeTransaction(r.data, 'rec-rent-2026-12-05');
  assert.equal(removed.ok, true);
  assert.equal(removed.data.transactions.length, 0);

  // повторное применение на ту же дату ничего не воскрешает
  const again = F.applyRecurring(removed.data, '2026-12-05', { now: 30 });
  assert.equal(again.added, 0);
  assert.equal(again.data.transactions.length, 0);

  // в январе создаётся только январь, декабрь не возвращается
  const jan = F.applyRecurring(removed.data, '2027-01-05', { now: 40 });
  assert.deepEqual(jan.data.transactions.map((t) => t.id), ['rec-rent-2027-01-05']);
  assert.equal(F.applyRecurring(jan.data, '2027-01-31', { now: 50 }).added, 0);

  // сохранение/загрузка сохраняют nextDate
  const st = makeStorage();
  assert.equal(F.saveData(st, jan.data), true);
  const loaded = F.loadData(st);
  assert.equal(loaded.data.recurring[0].nextDate, '2027-02-05');
});

test('applyRecurring: не создаёт операции раньше startDate (startDate посреди месяца)', () => {
  // импортированный шаблон: день 5, startDate 20 января (nextDate по умолчанию = startDate)
  const tpl = { id: 'imp', type: 'expense', amount: 50000, category: 'Связь', comment: '', day: 5, active: true, startDate: '2026-01-20', createdAt: 1 };
  const data = F.normalizeData({ version: 1, transactions: [], recurring: [tpl] });
  assert.equal(data.recurring[0].nextDate, '2026-01-20');

  const r = F.applyRecurring(data, '2026-03-10', { now: 100 });
  assert.deepEqual(r.data.transactions.map((t) => t.date), ['2026-02-05', '2026-03-05']);
  assert.equal(r.data.recurring[0].nextDate, '2026-04-05');

  // до даты первого срабатывания — ничего
  assert.equal(F.applyRecurring(data, '2026-02-04', { now: 100 }).added, 0);
  // наступление февраля — первая операция, 5 января (раньше startDate) не появляется
  const feb = F.applyRecurring(data, '2026-02-05', { now: 100 });
  assert.deepEqual(feb.data.transactions.map((t) => t.date), ['2026-02-05']);
});

test('import/export: бэкап только из шаблонов переносится; битые шаблоны считаются в skipped', () => {
  const onlyRec = {
    app: 'fintech', version: 1,
    transactions: [],
    recurring: [{ id: 'r1', type: 'expense', amount: 100000, category: 'Жильё', comment: 'Аренда', day: 5, active: true, startDate: '2027-01-05', nextDate: '2027-01-05', createdAt: 1 }]
  };
  const imp = F.importData(JSON.stringify(onlyRec));
  assert.equal(imp.ok, true);
  assert.equal(imp.imported, 0);
  assert.equal(imp.skipped, 0);
  assert.equal(imp.data.transactions.length, 0);
  assert.equal(imp.data.recurring.length, 1);
  assert.equal(imp.data.recurring[0].nextDate, '2027-01-05');

  const exp = F.exportData(imp.data, 1700000000000);
  assert.equal(exp.transactions.length, 0);
  assert.equal(exp.recurring.length, 1);
  assert.equal(exp.recurring[0].nextDate, '2027-01-05');
  assert.deepEqual(F.importData(JSON.stringify(exp)).data, imp.data);

  // битый и дублирующийся шаблоны учитываются в skipped
  const withBad = F.importData({
    app: 'fintech', version: 1, transactions: [],
    recurring: [
      { id: 'ok', type: 'expense', amount: 100, category: 'X', day: 1, startDate: '2027-01-01', nextDate: '2027-01-01' },
      { id: 'bad', type: 'expense', amount: 0, category: 'X', day: 1 },
      { id: 'ok', type: 'income', amount: 50, category: 'Y', day: 2, startDate: '2027-01-02' }
    ]
  });
  assert.equal(withBad.ok, true);
  assert.equal(withBad.imported, 0);
  assert.equal(withBad.skipped, 2);
  assert.equal(withBad.data.recurring.length, 1);
});

test('normalizeData: длинные поля шаблона обрезаются, active понимает 0/"false", nextDate >= startDate', () => {
  const d = F.normalizeData({
    version: 1, transactions: [],
    recurring: [
      { id: 'long', type: 'expense', amount: 100, category: 'К'.repeat(80), comment: 'М'.repeat(260), day: 1, active: true, startDate: '2027-01-01' },
      { id: 'a0', type: 'expense', amount: 100, category: 'X', day: 1, active: 0, startDate: '2027-01-01' },
      { id: 'af', type: 'expense', amount: 100, category: 'X', day: 1, active: 'false', startDate: '2027-01-01' },
      { id: 'afalse', type: 'expense', amount: 100, category: 'X', day: 1, active: false, startDate: '2027-01-01' },
      { id: 'aon', type: 'expense', amount: 100, category: 'X', day: 1, active: 1, startDate: '2027-01-01' }
    ]
  });
  assert.equal(d.recurring.length, 5);
  assert.equal(d.recurring[0].category, 'К'.repeat(60));
  assert.equal(d.recurring[0].comment, 'М'.repeat(200));
  assert.deepEqual(d.recurring.slice(1).map((r) => r.active), [false, false, false, true]);

  const nd = F.normalizeData({ version: 1, transactions: [], recurring: [
    { id: 'x', type: 'expense', amount: 100, category: 'X', day: 1, startDate: '2027-01-10', nextDate: '2026-12-01' }
  ] });
  assert.equal(nd.recurring[0].nextDate, '2027-01-10');
});

test('parseCsvTransactions: преамбула, максимум, длинные поля, форматы дат/сумм, тип', () => {
  // заголовок на 16-й строке, преамбула без разделителей
  const pre = [];
  for (let i = 1; i <= 15; i++) pre.push('Строка шапки выписки номер ' + i);
  const csv = pre.join('\n') + '\nДата операции;Сумма операции;Категория;Описание\n27.12.2026;-250,00;Продукты;Хлеб\n';
  const r = F.parseCsvTransactions(csv);
  assert.equal(r.ok, true);
  assert.equal(r.transactions.length, 1);
  assert.deepEqual(r.transactions[0], { type: 'expense', amount: 25000, category: 'Продукты', comment: 'Хлеб', date: '2026-12-27' });

  // максимум: ровно 10 млрд ₽ — можно, на копейку больше — пропуск
  const max = F.parseCsvTransactions('Дата;Сумма\n27.12.2026;-10000000000,00\n27.12.2026;-10000000000,01\n');
  assert.equal(max.ok, true);
  assert.equal(max.transactions.length, 1);
  assert.equal(max.transactions[0].amount, F.MAX_AMOUNT_KOPECKS);
  assert.equal(max.skipped, 1);

  // обрезка категории/комментария
  const long = F.parseCsvTransactions('Дата;Сумма;Категория;Описание\n27.12.2026;-100;' + 'К'.repeat(80) + ';' + 'М'.repeat(260) + '\n');
  assert.equal(long.transactions[0].category.length, 60);
  assert.equal(long.transactions[0].comment.length, 200);

  // плюс, DD.MM.YY, DD/MM/YYYY
  const plus = F.parseCsvTransactions('Дата;Сумма\n27.12.2026;+500\n27.12.26;-10\n27/12/2026;-20\n');
  assert.deepEqual(plus.transactions.map((t) => [t.date, t.type, t.amount]), [
    ['2026-12-27', 'income', 50000],
    ['2026-12-27', 'expense', 1000],
    ['2026-12-27', 'expense', 2000]
  ]);

  // английский тип expense
  const typed = F.parseCsvTransactions('date;amount;type;category\n2026-12-27;250;expense;Продукты\n');
  assert.deepEqual(typed.transactions[0], { type: 'expense', amount: 25000, category: 'Продукты', comment: '', date: '2026-12-27' });
});

test('applyRecurring: nextDate — нижняя граница; смена дня не создаёт операцию задним числом', () => {
  // импортированный шаблон: nextDate позже 1-го числа, apply не создаёт 01.12 раньше nextDate
  const data = { version: 1, transactions: [], recurring: [
    { id: 'x', type: 'expense', amount: 100, category: 'Связь', comment: '', day: 1, active: true, startDate: '2026-10-01', nextDate: '2026-12-20', createdAt: 1 }
  ] };
  const r = F.applyRecurring(data, '2026-12-27', { now: 1 });
  assert.equal(r.added, 0);
  assert.equal(r.data.transactions.length, 0);
  assert.equal(r.data.recurring[0].nextDate, '2027-01-01');
  const jan = F.applyRecurring(r.data, '2027-01-01', { now: 2 });
  assert.deepEqual(jan.data.transactions.map((t) => t.date), ['2027-01-01']);

  // editRecurring со сменой дня при уже сдвинутом nextDate
  const withTpl = F.addRecurring(F.emptyData(), { type: 'expense', amount: '100', category: 'Связь', day: 27 }, { now: 1, today: '2026-12-27', id: 'p' }).data;
  const applied = F.applyRecurring(withTpl, '2026-12-27', { now: 2 });
  assert.equal(applied.added, 1);
  assert.equal(applied.data.recurring[0].nextDate, '2027-01-27');
  const edited = F.editRecurring(applied.data, 'p', { day: 5 }, { now: 3 });
  assert.equal(edited.recurring.nextDate, '2027-01-27');
  // 5 января (раньше nextDate 27 января) не создаётся задним числом
  const mid = F.applyRecurring(edited.data, '2027-01-28', { now: 4 });
  assert.equal(mid.added, 0);
  assert.equal(mid.data.recurring[0].nextDate, '2027-02-05');
  // первая операция по новому дню — 5 февраля (добавлена только она)
  const feb = F.applyRecurring(mid.data, '2027-02-05', { now: 5 });
  assert.deepEqual(feb.transactions.map((t) => t.date), ['2027-02-05']);
  assert.deepEqual(feb.data.transactions.filter((t) => t.id.indexOf('rec-p-') === 0).map((t) => t.date), ['2026-12-27', '2027-02-05']);
});

test('parseCsvTransactions: шапка со словами «дата/сумма» и разделителями не принимается за заголовок', () => {
  const csv = 'Дата формирования: 27.12.2026, сумма: 100,00\nДата операции;Сумма операции;Категория;Описание\n27.12.2026;-250,00;Продукты;Хлеб\n';
  const r = F.parseCsvTransactions(csv);
  assert.equal(r.ok, true);
  assert.equal(r.transactions.length, 1);
  assert.equal(r.transactions[0].amount, 25000);
  assert.equal(r.transactions[0].category, 'Продукты');

  const en = F.parseCsvTransactions('Report date: 27.12.2026, amount: 100.00\nDate;Amount;Category\n2026-12-27;-250.00;Food\n');
  assert.equal(en.ok, true);
  assert.equal(en.transactions.length, 1);
  assert.equal(en.transactions[0].amount, 25000);
});

test('1.1.1: существующий id не дублируется (m25), таб-CSV (m65), шапка без цифр и длинные имена колонок', () => {
  // m25: старый бэкап без nextDate, операция за эту дату уже есть → не дублируем, nextDate сдвигается
  const legacyData = {
    version: 1,
    transactions: [tx('rec-old-2026-12-05', 'expense', 100, '2026-12-05', 'Связь')],
    recurring: [{ id: 'old', type: 'expense', amount: 100, category: 'Связь', comment: '', day: 5, active: true, startDate: '2026-12-05' }]
  };
  const r = F.applyRecurring(legacyData, '2026-12-05', { now: 1 });
  assert.equal(r.added, 0);
  assert.equal(r.data.transactions.length, 1);
  assert.equal(r.data.recurring[0].startDate, '2026-12-05');
  assert.equal(r.data.recurring[0].nextDate, '2027-01-05');

  // m65: табуляция как разделитель
  const tsv = F.parseCsvTransactions('Дата\tСумма\tКатегория\tОписание\n27.12.2026\t-100\tПродукты\tХлеб\n');
  assert.equal(tsv.ok, true);
  assert.deepEqual(tsv.transactions[0], { type: 'expense', amount: 10000, category: 'Продукты', comment: 'Хлеб', date: '2026-12-27' });

  // преамбула без цифр со словами «дата/сумма» и запятой не становится заголовком
  const pre = 'Выписка: дата, сумма\nДата операции;Сумма операции;Категория;Описание\n27.12.2026;-100,00;Продукты;Хлеб\n';
  const p = F.parseCsvTransactions(pre);
  assert.equal(p.ok, true);
  assert.equal(p.transactions.length, 1);

  // длинное имя колонки (44 символа) и имя с уточнением в скобках распознаются
  const longHeader = F.parseCsvTransactions('Дата совершения операции по банковской карте;Сумма операции (руб.);Категория\n27.12.2026;-100,00;Продукты\n');
  assert.equal(longHeader.ok, true);
  assert.equal(longHeader.transactions[0].amount, 10000);
});

test('smoke 1.1.1: элементы UI, мосты, обёртки и защита чужих кэшей на месте', () => {
  const base = new URL('./', import.meta.url);
  const read = (rel) => readFileSync(new URL(rel, base), 'utf8');

  const html = read('index.html');
  for (const id of ['adviceLine', 'recurringList', 'recDialog', 'importCsvInput', 'importCsvBtn', 'exportCsvBtn', 'backupHint', 'lastBackupNote', 'recDaySelect']) {
    assert.ok(html.includes('id="' + id + '"'), 'нет элемента #' + id);
  }
  const app = read('app.js');
  for (const needle of ['FinTechAndroid', 'chrome.webview', 'saveTextFile', 'data-platform', '__finTechSaveResult']) {
    assert.ok(app.includes(needle), 'в app.js нет ' + needle);
  }
  const sw = read('sw.js');
  assert.ok(sw.includes("key.startsWith('fintech-')"), 'SW должен удалять только свои кэши fintech-*');

  const mf = JSON.parse(read('manifest.json'));
  assert.ok(Array.isArray(mf.shortcuts) && mf.shortcuts.some((s) => s.url === './?new=1'), 'shortcut новой операции');

  assert.ok(read('android/AndroidManifest.xml').includes('android:allowBackup="false"'), 'allowBackup=false');
  assert.ok(read('android/build.ps1').includes('KeyStorePass'), 'KeyStorePass в android/build.ps1');
  assert.ok(read('desktop/Program.cs').includes('saveFileResult'), 'мост exe');
  assert.ok(read('desktop/build.ps1').includes('win64.zip'), 'zip win64 в desktop/build.ps1');
});

// ---------- 0.2.2: импорт выписок банков, прогноз регулярных платежей ----------

test('suggestCategory: категории банков и ключевые слова → стандартные категории FinTech', () => {
  // точное совпадение со стандартной категорией не меняется
  assert.equal(F.suggestCategory('expense', 'Продукты', 'Пятёрочка'), 'Продукты');
  assert.equal(F.suggestCategory('income', 'Зарплата', ''), 'Зарплата');
  // названия категорий Сбербанка / Т-Банка / Альфа-Банка
  assert.equal(F.suggestCategory('expense', 'Супермаркеты', ''), 'Продукты');
  assert.equal(F.suggestCategory('expense', 'Рестораны', ''), 'Кафе и рестораны');
  assert.equal(F.suggestCategory('expense', 'Фастфуд', ''), 'Кафе и рестораны');
  assert.equal(F.suggestCategory('expense', 'ЖКХ', ''), 'Жильё');
  assert.equal(F.suggestCategory('expense', 'Мобильная связь', ''), 'Связь');
  assert.equal(F.suggestCategory('expense', 'Аптеки', ''), 'Здоровье');
  assert.equal(F.suggestCategory('expense', 'Одежда и аксессуары', ''), 'Покупки');
  assert.equal(F.suggestCategory('expense', 'Авиабилеты', ''), 'Путешествия');
  assert.equal(F.suggestCategory('expense', 'Такси', ''), 'Транспорт');
  // ключевые слова в описании: регистр и ё/е не важны
  assert.equal(F.suggestCategory('expense', '', 'Магазин ПЯТЁРОЧКА'), 'Продукты');
  assert.equal(F.suggestCategory('expense', 'Другое', 'АЗС Лукойл, бензин'), 'Транспорт');
  assert.equal(F.suggestCategory('expense', 'Другое', 'Кофейня у дома'), 'Кафе и рестораны');
  assert.equal(F.suggestCategory('expense', 'Супермаркеты', 'ООО Пятерочка'), 'Продукты');
  assert.equal(F.suggestCategory('income', '', 'Зарплата за декабрь'), 'Зарплата');
  assert.equal(F.suggestCategory('income', 'Другое', 'Кэшбэк по карте'), 'Проценты');
  assert.equal(F.suggestCategory('income', 'Другое', 'Возврат покупки'), 'Возврат');
  assert.equal(F.suggestCategory('income', 'Супермаркеты', 'Возврат в Пятёрочка'), 'Возврат');
  // неизвестная категория сохраняется, пустая → «Другое», длинная обрезается
  assert.equal(F.suggestCategory('expense', 'Переводы', ''), 'Переводы');
  assert.equal(F.suggestCategory('expense', '  ', 'непонятный магазин'), 'Другое');
  assert.equal(F.suggestCategory('expense', 'К'.repeat(80), '').length, 60);
  // мусорные входы не роняют
  assert.equal(F.suggestCategory('expense', null, null), 'Другое');
});

test('parseCsvTransactions: выписки Сбербанка, Т-Банка и Альфа-Банка — шапки, категории, Unicode-минус', () => {
  const sber = '\uFEFF' + [
    'Выписка по счёту дебетовой карты',
    'Дата операции;Дата платежа;Номер карты;Статус операции;Сумма операции;Валюта операции;Сумма платежа;Валюта платежа;Кэшбэк;Категория;MCC;Описание;Бонусы (включая кэшбэк);Ваша выгода;Округление на счете;Сумма операции с округлением',
    '25.12.2026 19:40;25.12.2026;2202 20** **** 1234;OK;−1 234,56;RUB;1 234,56;RUB;12,35;Супермаркеты;5411;"ООО ""Пятёрочка""";12,35;0,00;0,00;1 234,56',
    '24.12.2026 09:15;24.12.2026;2202 20** **** 1234;OK;-450,00;RUB;450,00;RUB;0,00;Рестораны;5812;"Кафе ""Пушкин""";0,00;0,00;0,00;450,00',
    '23.12.2026 10:00;23.12.2026;2202 20** **** 1234;OK;-3 500,00;RUB;3 500,00;RUB;0,00;ЖКХ;4900;"ООО ""УК Жилищник""";0,00;0,00;0,00;3 500,00',
    '22.12.2026 12:30;22.12.2026;2202 20** **** 1234;OK;+150 000,00;RUB;150 000,00;RUB;0,00;Зарплата;0000;"ООО ""Работа""";0,00;0,00;0,00;150 000,00',
    '21.12.2026 08:05;21.12.2026;2202 20** **** 1234;OK;-2 000,00;RUB;2 000,00;RUB;0,00;Переводы;0000;Перевод на карту;0,00;0,00;0,00;2 000,00'
  ].join('\r\n');
  const r = F.parseCsvTransactions(sber);
  assert.equal(r.ok, true);
  assert.equal(r.skipped, 0);
  assert.equal(r.transactions.length, 5);
  assert.deepEqual(r.transactions.map((t) => [t.date, t.type, t.amount, t.category, t.comment]), [
    ['2026-12-25', 'expense', 123456, 'Продукты', 'ООО "Пятёрочка"'],
    ['2026-12-24', 'expense', 45000, 'Кафе и рестораны', 'Кафе "Пушкин"'],
    ['2026-12-23', 'expense', 350000, 'Жильё', 'ООО "УК Жилищник"'],
    ['2026-12-22', 'income', 15000000, 'Зарплата', 'ООО "Работа"'],
    ['2026-12-21', 'expense', 200000, 'Переводы', 'Перевод на карту']
  ]);

  const tbank = [
    'Дата операции;Дата платежа;Номер карты;Статус;Сумма операции;Валюта операции;Сумма платежа;Валюта платежа;Кэшбэк;Категория;MCC;Описание',
    '20.12.2026 18:22;20.12.2026;*1234;OK;−1 000,00;RUB;1 000,00;RUB;10,00;Супермаркеты;5411;Магнит у дома',
    '19.12.2026 11:00;19.12.2026;*1234;OK;−2 500,00;RUB;2 500,00;RUB;0,00;Аптеки;5912;Аптека 36,6',
    '18.12.2026 07:45;18.12.2026;*1234;OK;+50 000,00;RUB;50 000,00;RUB;0,00;Переводы;0000;Перевод от Ивана'
  ].join('\n');
  const tb = F.parseCsvTransactions(tbank);
  assert.equal(tb.ok, true);
  assert.deepEqual(tb.transactions.map((t) => [t.amount, t.category, t.type]), [
    [100000, 'Продукты', 'expense'],
    [250000, 'Здоровье', 'expense'],
    [5000000, 'Переводы', 'income']
  ]);

  const alfa = [
    'Дата операции;Категория;Сумма;Описание',
    '17.12.2026;Кафе;−300,50;Кофейня',
    '16.12.2026;Развлечения;-1 200,00;Кинотеатр'
  ].join('\n');
  const al = F.parseCsvTransactions(alfa);
  assert.equal(al.ok, true);
  assert.deepEqual(al.transactions.map((t) => [t.amount, t.category]), [
    [30050, 'Кафе и рестораны'],
    [120000, 'Развлечения']
  ]);
});

test('recurringForecast: ближайшие дни по активным шаблонам, clamp, нижняя граница и итоги', () => {
  const data = F.normalizeData({
    version: 1, transactions: [],
    recurring: [
      { id: 'rent', type: 'expense', amount: 3500000, category: 'Жильё', comment: 'Аренда', day: 5, active: true, startDate: '2027-01-05', nextDate: '2027-01-05', createdAt: 1 },
      { id: 'salary', type: 'income', amount: 15000000, category: 'Зарплата', comment: '', day: 10, active: true, startDate: '2027-01-10', nextDate: '2027-01-10', createdAt: 2 },
      { id: 'off', type: 'expense', amount: 99900, category: 'Связь', comment: '', day: 3, active: false, startDate: '2027-01-03', nextDate: '2027-01-03', createdAt: 3 },
      { id: 'card', type: 'expense', amount: 50000, category: 'Связь', comment: '', day: 31, active: true, startDate: '2027-01-31', nextDate: '2027-01-31', createdAt: 4 }
    ]
  });

  const f = F.recurringForecast(data, '2026-12-27', { days: 30 });
  assert.equal(f.from, '2026-12-27');
  assert.equal(f.to, '2027-01-26');
  assert.deepEqual(f.items.map((i) => [i.date, i.templateId, i.type, i.amount, i.category]), [
    ['2027-01-05', 'rent', 'expense', 3500000, 'Жильё'],
    ['2027-01-10', 'salary', 'income', 15000000, 'Зарплата']
  ]);
  assert.equal(f.expense, 3500000);
  assert.equal(f.income, 15000000);
  assert.equal(f.net, 11500000);

  const f2 = F.recurringForecast(data, '2026-12-27', { days: 60 });
  assert.equal(f2.to, '2027-02-25');
  assert.deepEqual(f2.items.map((i) => i.date), ['2027-01-05', '2027-01-10', '2027-01-31', '2027-02-05', '2027-02-10']);

  const f3 = F.recurringForecast(data, '2026-12-27', { days: 90 });
  assert.equal(f3.to, '2027-03-27');
  assert.deepEqual(f3.items.map((i) => i.date), [
    '2027-01-05', '2027-01-10', '2027-01-31',
    '2027-02-05', '2027-02-10', '2027-02-28',
    '2027-03-05', '2027-03-10'
  ]);

  // nextDate — нижняя граница: декабрьское 5-е (раньше nextDate 20.12) не показывается
  const edge = F.normalizeData({ version: 1, transactions: [], recurring: [
    { id: 'e', type: 'expense', amount: 100, category: 'Связь', day: 5, active: true, startDate: '2026-10-01', nextDate: '2026-12-20', createdAt: 1 }
  ] });
  assert.deepEqual(F.recurringForecast(edge, '2026-12-27', { days: 30 }).items.map((i) => i.date), ['2027-01-05']);

  // даты раньше сегодня не показываем (если nextDate не успел сдвинуться)
  const past = F.normalizeData({ version: 1, transactions: [], recurring: [
    { id: 'p', type: 'expense', amount: 100, category: 'Связь', day: 5, active: true, startDate: '2026-10-01', nextDate: '2026-12-01', createdAt: 1 }
  ] });
  assert.deepEqual(F.recurringForecast(past, '2026-12-27', { days: 30 }).items.map((i) => i.date), ['2027-01-05']);

  // пустые данные / нет активных — пустой прогноз; days по умолчанию 30
  const empty = F.recurringForecast(F.emptyData(), '2026-12-27');
  assert.equal(empty.from, '2026-12-27');
  assert.equal(empty.to, '2027-01-26');
  assert.equal(empty.days, 30);
  assert.deepEqual(empty.items, []);
  assert.equal(empty.income, 0);
  assert.equal(empty.expense, 0);
  assert.equal(empty.net, 0);
});

// ---------- 0.3.0: бюджеты по категориям и цели/накопления ----------

function dataWithExtras() {
  return F.normalizeData({
    version: 1,
    transactions: [
      tx('i1', 'income', 10000000, '2026-12-01', 'Зарплата', '', 1),
      tx('e1', 'expense', 250000, '2026-12-05', 'Продукты', 'Магазин', 2),
      tx('e2', 'expense', 620000, '2026-12-10', 'Кафе и рестораны', 'Ужин', 3),
      tx('e3', 'expense', 99900, '2026-11-10', 'Продукты', 'Ноябрь', 4),
      tx('e4', 'expense', 50000, '2026-12-11', 'Связь', 'Тариф', 5)
    ],
    budgets: [
      { id: 'b1', category: 'Продукты', limit: 500000, createdAt: 10 },
      { id: 'b2', category: 'Кафе и рестораны', limit: 500000, createdAt: 11 }
    ],
    goals: [
      { id: 'g1', title: 'Подушка', target: 10000000, saved: 2500000, deadline: '2027-01-06', createdAt: 12 }
    ]
  });
}

test('0.3.0: бюджеты и цели нормализуются, хранятся, экспортируются и сохраняются при операциях', () => {
  // без бюджетов/целей форма данных прежняя (обратная совместимость)
  assert.deepEqual(F.normalizeData({ version: 1, transactions: [] }), { version: 1, transactions: [], recurring: [] });

  const d = dataWithExtras();
  assert.equal(d.budgets.length, 2);
  assert.equal(d.goals.length, 1);

  const junk = F.normalizeData({
    version: 1, transactions: [], recurring: [],
    budgets: [
      { id: 'b1', category: 'Продукты', limit: 500000, createdAt: 1 },
      { id: 'b1', category: 'Кафе', limit: 100, createdAt: 2 }, // дубль id
      { id: 'b2', category: 'Продукты', limit: 300, createdAt: 3 }, // дубль категории
      { id: 'b3', category: '', limit: 100 }, // нет категории
      { id: 'b4', category: 'Связь', limit: -5 }, // плохой лимит
      { id: 'b5', category: 'Связь', limit: 1.5 }, // не целые копейки
      { id: 'b6', category: 'Связь', limit: 12300, createdAt: 4 }
    ],
    goals: [
      { id: 'g1', title: ' Отпуск ', target: 5000000, saved: 0, deadline: '2027-06-01', createdAt: 1 },
      { id: 'g1', title: 'Дубль', target: 1000 }, // дубль id
      { id: 'g2', title: '', target: 1000 }, // нет названия
      { id: 'g3', title: 'К'.repeat(80), target: 1000, saved: 200, createdAt: 2 },
      { id: 'g4', title: 'Плохая цель', target: 0 },
      { id: 'g5', title: 'Плохой срок', target: 1000, deadline: '2027-02-30' }
    ]
  });
  assert.deepEqual(junk.budgets.map((b) => [b.id, b.category, b.limit]), [['b1', 'Продукты', 500000], ['b6', 'Связь', 12300]]);
  assert.deepEqual(junk.goals.map((g) => [g.id, g.title.length, g.target, g.saved, g.deadline]), [
    ['g1', 6, 5000000, 0, '2027-06-01'],
    ['g3', 60, 1000, 200, '']
  ]);

  // storage roundtrip
  const st = makeStorage();
  assert.equal(F.saveData(st, d), true);
  const loaded = F.loadData(st);
  assert.deepEqual(loaded.data, d);

  // export/import roundtrip
  const exp = F.exportData(d, 1700000000000);
  assert.equal(exp.budgets.length, 2);
  assert.equal(exp.goals.length, 1);
  const back = F.importData(JSON.stringify(exp));
  assert.equal(back.ok, true);
  assert.deepEqual(back.data, d);
  // битые бюджеты/цели в импорте считаются пропущенными
  const partial = F.importData({
    app: 'fintech', version: 1, transactions: [],
    budgets: [{ id: 'ok', category: 'Продукты', limit: 1000 }, { id: 'bad', category: 'Продукты', limit: 0 }],
    goals: [{ id: 'g', title: 'Цель', target: 1000 }, { id: 'bad', title: '', target: 1000 }]
  });
  assert.equal(partial.ok, true);
  assert.equal(partial.data.budgets.length, 1);
  assert.equal(partial.data.goals.length, 1);
  assert.equal(partial.skipped, 2);

  // операции и регулярные платежи не теряют бюджеты и цели
  const added = F.addTransaction(d, { type: 'expense', amount: '100', category: 'Продукты', date: '2026-12-12' }, { now: 20 });
  assert.equal(added.ok, true);
  assert.deepEqual(added.data.budgets, d.budgets);
  assert.deepEqual(added.data.goals, d.goals);
  const removed = F.removeTransaction(added.data, 'e1');
  assert.deepEqual(removed.data.budgets, d.budgets);
  const csv = F.importCsvTransactions(d, [{ type: 'expense', amount: 5000, category: 'Связь', comment: '', date: '2026-12-13' }], { now: 30 });
  assert.deepEqual(csv.data.budgets, d.budgets);
  const rec = F.applyRecurring({ ...d, recurring: [{ id: 'r', type: 'expense', amount: 100, category: 'Связь', comment: '', day: 12, active: true, startDate: '2026-12-12', nextDate: '2026-12-12', createdAt: 1 }] }, '2026-12-27', { now: 40 });
  assert.deepEqual(rec.data.budgets, d.budgets);
  assert.deepEqual(rec.data.goals, d.goals);
});

test('0.3.0: CRUD бюджетов и статус расходов за месяц', () => {
  let r = F.addBudget(F.emptyData(), { category: 'Продукты', limit: '5 000,50' }, { now: 100, id: 'b1' });
  assert.equal(r.ok, true);
  assert.equal(r.budget.limit, 500050);
  assert.equal(F.addBudget(F.emptyData(), { category: '', limit: '100' }).error, 'category');
  assert.equal(F.addBudget(F.emptyData(), { category: 'Продукты', limit: '0' }).error, 'amount');
  assert.equal(F.addBudget(r.data, { category: 'Продукты', limit: '100' }).error, 'duplicate');
  assert.equal(F.addBudget(null, { category: 'Продукты', limit: '100' }, { now: 1, id: 'x' }).ok, true);

  let e = F.editBudget(r.data, 'b1', { limit: '7000' }, { now: 200 });
  assert.equal(e.ok, true);
  assert.equal(e.budget.limit, 700000);
  assert.equal(e.budget.category, 'Продукты');
  assert.equal(e.budget.createdAt, 100);
  const r2 = F.addBudget(e.data, { category: 'Связь', limit: '1000' }, { now: 101, id: 'b2' }).data;
  assert.equal(F.editBudget(r2, 'b2', { category: 'Продукты' }).error, 'duplicate');
  assert.deepEqual(F.editBudget(r2, 'b2', { category: 'Связь', limit: '1200' }).budget.limit, 120000);
  assert.equal(F.editBudget(r2, 'nope', { limit: '1' }).error, 'not_found');
  const rmB = F.removeBudget(r2, 'b1');
  assert.equal(rmB.ok, true);
  assert.equal(F.removeBudget(rmB.data, 'b1').error, 'not_found');

  const d = F.normalizeData({
    version: 1,
    transactions: [
      tx('e1', 'expense', 250000, '2026-12-05', 'Продукты', '', 1),
      tx('e2', 'expense', 620000, '2026-12-10', 'Кафе и рестораны', '', 2),
      tx('e3', 'expense', 99900, '2026-11-10', 'Продукты', '', 3),
      tx('e4', 'income', 100000, '2026-12-02', 'Продукты', '', 4),
      tx('e5', 'expense', 50000, '2026-12-11', 'Связь', '', 5)
    ],
    budgets: [
      { id: 'b1', category: 'Продукты', limit: 500000, createdAt: 1 },
      { id: 'b2', category: 'Кафе и рестораны', limit: 500000, createdAt: 2 }
    ]
  });
  const st = F.budgetStatus(d, { mode: 'month', anchor: '2026-12-27' });
  assert.deepEqual(st.map((s) => [s.id, s.category, s.limit, s.spent, s.left, s.over]), [
    ['b1', 'Продукты', 500000, 250000, 250000, false],
    ['b2', 'Кафе и рестораны', 500000, 620000, -120000, true]
  ]);
  assert.equal(st[0].share, 0.5);
  assert.ok(Math.abs(st[1].share - 1.24) < 1e-9);
  // недельный/годовой вид берёт месяц якоря
  assert.equal(F.budgetStatus(d, { mode: 'week', anchor: '2026-12-27' })[0].spent, 250000);
  assert.equal(F.budgetStatus(d, { mode: 'month', anchor: '2026-11-15' })[0].spent, 99900);
  assert.deepEqual(F.budgetStatus(F.emptyData(), { mode: 'month', anchor: '2026-12-27' }), []);
});

test('0.3.0: CRUD целей, пополнение и прогресс', () => {
  let r = F.addGoal(F.emptyData(), { title: 'Отпуск', target: '100 000', deadline: '2027-01-06' }, { now: 100, id: 'g1' });
  assert.equal(r.ok, true);
  assert.equal(r.goal.target, 10000000);
  assert.equal(r.goal.saved, 0);
  assert.equal(r.goal.deadline, '2027-01-06');
  assert.equal(F.addGoal(F.emptyData(), { title: '', target: '100' }).error, 'title');
  assert.equal(F.addGoal(F.emptyData(), { title: 'x'.repeat(61), target: '100' }, { now: 1, id: 'g' }).error, 'title');
  assert.equal(F.addGoal(F.emptyData(), { title: 'Цель', target: '0' }).error, 'target');
  assert.equal(F.addGoal(F.emptyData(), { title: 'Цель', target: '100', saved: '-1' }).error, 'saved');
  assert.equal(F.addGoal(F.emptyData(), { title: 'Цель', target: '100', deadline: '2027-02-30' }).error, 'deadline');

  const c = F.contributeGoal(r.data, 'g1', '25 000', { now: 200 });
  assert.equal(c.ok, true);
  assert.equal(c.goal.saved, 2500000);
  assert.equal(c.goal.createdAt, 100);
  assert.equal(F.contributeGoal(c.data, 'g1', '0', { now: 201 }).error, 'amount');
  assert.equal(F.contributeGoal(c.data, 'g1', '9999999999', { now: 201 }).error, 'amount');
  assert.equal(F.contributeGoal(c.data, 'nope', '100').error, 'not_found');

  let e = F.editGoal(c.data, 'g1', { saved: '30000', deadline: '' }, { now: 202 });
  assert.equal(e.ok, true);
  assert.equal(e.goal.saved, 3000000);
  assert.equal(e.goal.deadline, '');
  assert.equal(F.editGoal(c.data, 'nope', { title: 'x' }).error, 'not_found');
  assert.equal(F.editGoal(c.data, 'g1', { target: '0' }).error, 'target');
  const rmG = F.removeGoal(c.data, 'g1');
  assert.equal(rmG.ok, true);
  assert.equal(F.removeGoal(rmG.data, 'g1').error, 'not_found');

  const d = F.normalizeData({
    version: 1, transactions: [],
    goals: [
      { id: 'g1', title: 'Подушка', target: 10000000, saved: 2500000, deadline: '2027-01-06', createdAt: 1 },
      { id: 'g2', title: 'Копилка', target: 100000, saved: 120000, deadline: '2026-12-01', createdAt: 2 },
      { id: 'g3', title: 'Без срока', target: 100000, saved: 0, createdAt: 3 }
    ]
  });
  const st = F.goalStatus(d, '2026-12-27');
  assert.deepEqual(st.map((g) => [g.id, g.left, g.done, g.daysLeft, g.overdue]), [
    ['g1', 7500000, false, 10, false],
    ['g2', 0, true, 0, false],
    ['g3', 100000, false, null, false]
  ]);
  assert.equal(st[0].share, 0.25);
  assert.equal(st[1].share, 1);
  assert.equal(st[2].share, 0);
  // просроченная незакрытая цель
  const overdue = F.goalStatus({ version: 1, transactions: [], recurring: [], goals: [
    { id: 'g4', title: 'Долг', target: 1000, saved: 100, deadline: '2026-12-01', createdAt: 1 }
  ] }, '2026-12-27');
  assert.equal(overdue[0].overdue, true);
  assert.equal(overdue[0].daysLeft, 0);
  assert.deepEqual(F.goalStatus(F.emptyData(), '2026-12-27'), []);
});

test('0.3.0: свои категории — добавить, удалить, сбросить и сохранить', () => {
  const defE = F.CATEGORY_SETS.expense.map((c) => c.key);
  const defI = F.CATEGORY_SETS.income.map((c) => c.key);

  // по умолчанию — стандартные наборы
  assert.deepEqual(F.listCategories(F.emptyData(), 'expense').map((c) => c.key), defE);
  assert.deepEqual(F.listCategories(null, 'income').map((c) => c.key), defI);
  assert.equal(F.listCategories(F.emptyData(), 'expense').find((c) => c.key === 'Продукты').icon, 'bag');
  assert.deepEqual(F.listCategories(F.emptyData(), 'other'), []);

  // добавление своей категории
  let r = F.addCategory(F.emptyData(), 'expense', '  Спорт  ');
  assert.equal(r.ok, true);
  assert.equal(r.category.key, 'Спорт');
  assert.equal(r.category.icon, 'tag');
  assert.equal(F.listCategories(r.data, 'expense').some((c) => c.key === 'Спорт'), true);
  assert.equal(F.listCategories(r.data, 'income').some((c) => c.key === 'Спорт'), false);
  assert.equal(r.data.categories.expense.includes('Спорт'), true);
  assert.deepEqual(r.data.categories.income, defI);
  assert.equal(F.addCategory(r.data, 'expense', 'спорт').error, 'duplicate');
  assert.equal(F.addCategory(r.data, 'expense', '').error, 'name');
  assert.equal(F.addCategory(r.data, 'expense', 'x'.repeat(61)).error, 'name');
  assert.equal(F.addCategory(r.data, 'expense', 'x'.repeat(60)).ok, true);
  assert.equal(F.addCategory(r.data, 'other', 'Спорт').error, 'type');
  // та же категория в другом типе — отдельный список
  assert.equal(F.addCategory(r.data, 'income', 'Спорт').ok, true);

  // удаление своей категории возвращает к стандартному набору без ключа categories
  const rm = F.removeCategory(r.data, 'expense', 'Спорт');
  assert.equal(rm.ok, true);
  assert.equal(rm.data.categories, undefined);
  assert.equal(F.removeCategory(r.data, 'expense', 'Нет такой').error, 'not_found');

  // удаление стандартной категории
  const rb = F.removeCategory(F.emptyData(), 'expense', 'Другое');
  assert.equal(rb.ok, true);
  assert.equal(F.listCategories(rb.data, 'expense').some((c) => c.key === 'Другое'), false);
  assert.deepEqual(F.listCategories(rb.data, 'income').map((c) => c.key), defI);
  assert.equal(F.removeCategory(rb.data, 'expense', 'другое').error, 'not_found');

  // нельзя удалить последнюю категорию типа
  let one = F.emptyData();
  for (const name of defE.slice(1)) one = F.removeCategory(one, 'expense', name).data;
  assert.deepEqual(F.listCategories(one, 'expense').map((c) => c.key), ['Продукты']);
  assert.equal(F.removeCategory(one, 'expense', 'Продукты').error, 'last');

  // сброс к стандартным
  const reset = F.resetCategories(rb.data);
  assert.equal(reset.ok, true);
  assert.deepEqual(F.listCategories(reset.data, 'expense').map((c) => c.key), defE);
  assert.equal(reset.data.categories, undefined);

  // нормализация categories из импорта/хранилища
  const norm = F.normalizeData({
    version: 1, transactions: [], recurring: [],
    categories: {
      expense: [' Еда ', 'еда', '', 'Спорт', 5, 'x'.repeat(70), 'Продукты'],
      income: ['Зарплата', 'Аванс', 'аванс']
    }
  });
  assert.deepEqual(norm.categories, { expense: ['Еда', 'Спорт', 'Продукты'], income: ['Зарплата', 'Аванс'] });
  // стандартный набор не сохраняется лишним ключом
  assert.equal(F.normalizeData({ version: 1, transactions: [], categories: { expense: defE, income: defI } }).categories, undefined);
  assert.equal(F.normalizeData({ version: 1, transactions: [], categories: { expense: [], income: [] } }).categories, undefined);
  // битый/пустой список одного типа заменяется стандартным
  const partial = F.normalizeData({ version: 1, transactions: [], categories: { expense: ['Еда'], income: [] } });
  assert.deepEqual(partial.categories, { expense: ['Еда'], income: defI });

  // хранилище, экспорт и импорт
  const st = makeStorage();
  assert.equal(F.saveData(st, rb.data), true);
  assert.deepEqual(F.loadData(st).data, rb.data);
  const exp = F.exportData(rb.data, 1700000000000);
  assert.deepEqual(exp.categories, rb.data.categories);
  const imp = F.importData(JSON.stringify(exp));
  assert.equal(imp.ok, true);
  assert.deepEqual(imp.data, rb.data);
  const impPartial = F.importData({ app: 'fintech', version: 1, transactions: [], categories: { expense: ['Еда', 'еда', 'Спорт'] } });
  assert.deepEqual(impPartial.data.categories.expense, ['Еда', 'Спорт']);
  assert.deepEqual(impPartial.data.categories.income, defI);

  // операции, регулярные, бюджеты и цели сохраняют свои категории
  const withCats = F.normalizeData({
    ...dataWithExtras(),
    categories: { expense: ['Продукты', 'Спорт'], income: defI }
  });
  const added = F.addTransaction(withCats, { type: 'expense', amount: '100', category: 'Спорт', date: '2026-12-12' }, { now: 20 });
  assert.deepEqual(added.data.categories, withCats.categories);
  const budget = F.addBudget(withCats, { category: 'Спорт', limit: '1000' }, { now: 21, id: 'b3' });
  assert.deepEqual(budget.data.categories, withCats.categories);
  const goal = F.addGoal(withCats, { title: 'Цель', target: '1000' }, { now: 22, id: 'g9' });
  assert.deepEqual(goal.data.categories, withCats.categories);
  const rec = F.addRecurring(withCats, { type: 'expense', amount: '100', category: 'Спорт', day: 5 }, { now: 23, today: '2026-12-01' });
  assert.deepEqual(rec.data.categories, withCats.categories);
  // бюджет по своей категории считается
  const stBudget = F.budgetStatus(budget.data, { mode: 'month', anchor: '2026-12-27' });
  assert.equal(stBudget.length, 3);
  assert.equal(stBudget.find((b) => b.category === 'Спорт').spent, 0);
});

// ---------- 0.4.0: локальные профили и стартовый экран ----------

test('0.4.0: профили — создание, список, переименование, удаление, активный', () => {
  const st = makeStorage();
  const d1 = F.normalizeData({ version: 1, transactions: [tx('a', 'income', 100000, '2026-12-01', 'Зарплата')] });

  // пустое хранилище и отсутствие storage
  assert.deepEqual(F.loadProfiles(st), { list: [], activeId: null, migratedLegacy: false });
  assert.deepEqual(F.loadProfiles(null), { list: [], activeId: null, migratedLegacy: false });
  assert.equal(F.profileKey('p1'), F.PROFILE_KEY_PREFIX + 'p1');

  // валидация
  assert.equal(F.createProfile(st, '   ', d1).error, 'name');
  assert.equal(F.createProfile(st, 'x'.repeat(F.MAX_PROFILE_NAME_LEN + 1), d1).error, 'name');
  assert.equal(F.createProfile(null, 'Личный', d1).error, 'storage');

  // создание
  const c1 = F.createProfile(st, '  Личный   бюджет  ', d1, { now: 1000, id: 'p1' });
  assert.equal(c1.ok, true);
  assert.equal(c1.profile.id, 'p1');
  assert.equal(c1.profile.name, 'Личный бюджет');
  assert.equal(c1.profile.createdAt, 1000);
  assert.equal(c1.profile.updatedAt, 1000);
  assert.deepEqual(F.readProfileData(st, 'p1'), d1);
  assert.equal(st.getItem(F.profileKey('p1')) !== null, true);
  assert.equal(F.createProfile(st, 'личный бюджет', d1).error, 'duplicate');
  assert.equal(F.createProfile(st, 'x'.repeat(F.MAX_PROFILE_NAME_LEN), d1, { now: 1500, id: 'p-long' }).ok, true);

  const c2 = F.createProfile(st, 'Семья', F.emptyData(), { now: 2000, id: 'p2' });
  assert.equal(c2.ok, true);
  let idx = F.loadProfiles(st);
  assert.equal(idx.list.length, 3);
  assert.equal(idx.activeId, 'p2');
  assert.deepEqual(idx.list.map((p) => p.name), ['Личный бюджет', 'x'.repeat(F.MAX_PROFILE_NAME_LEN), 'Семья']);
  assert.deepEqual(F.readProfileData(st, 'p2'), F.emptyData());
  assert.deepEqual(F.readProfileData(st, 'нет-такого'), F.emptyData());

  // переименование
  assert.equal(F.renameProfile(st, 'p1', '  ').error, 'name');
  assert.equal(F.renameProfile(st, 'p1', 'Семья').error, 'duplicate');
  assert.equal(F.renameProfile(st, 'нет-такого', 'Дом').error, 'not_found');
  const rn = F.renameProfile(st, 'p1', ' Дом ', { now: 3000 });
  assert.equal(rn.ok, true);
  assert.equal(rn.profile.name, 'Дом');
  assert.equal(rn.profile.updatedAt, 3000);
  // переименование в своё же имя (с другим регистром) разрешено
  assert.equal(F.renameProfile(st, 'p1', 'дом', { now: 3100 }).ok, true);

  // запись данных профиля обновляет updatedAt и не трогает чужие профили
  const d1b = F.normalizeData({ ...d1, transactions: [tx('a', 'income', 100000, '2026-12-01', 'Зарплата'), tx('b', 'expense', 5000, '2026-12-02', 'Продукты')] });
  assert.equal(F.writeProfileData(st, 'p1', d1b, 4000), true);
  assert.deepEqual(F.readProfileData(st, 'p1'), d1b);
  assert.deepEqual(F.readProfileData(st, 'p2'), F.emptyData());
  assert.equal(F.loadProfiles(st).list.find((p) => p.id === 'p1').updatedAt, 4000);
  assert.equal(F.writeProfileData(st, 'нет-такого', d1, 4000), false);
  assert.equal(F.writeProfileData(null, 'p1', d1, 4000), false);

  // активный профиль
  assert.equal(F.setActiveProfile(st, 'p1').ok, true);
  assert.equal(F.loadProfiles(st).activeId, 'p1');
  assert.equal(F.setActiveProfile(st, 'нет-такого').error, 'not_found');
  assert.equal(F.setActiveProfile(null, 'p1').error, 'storage');
  assert.equal(F.setActiveProfile(st, null).ok, true);
  assert.equal(F.loadProfiles(st).activeId, null);

  // очистка данных профиля
  assert.equal(F.clearProfileData(st, 'p2'), true);
  assert.deepEqual(F.readProfileData(st, 'p2'), F.emptyData());
  assert.equal(F.clearProfileData(st, 'нет-такого'), false);

  // удаление: активный удалён — активным становится другой; последний — activeId null
  assert.equal(F.setActiveProfile(st, 'p1').ok, true);
  assert.equal(F.deleteProfile(st, 'нет-такого').error, 'not_found');
  const del1 = F.deleteProfile(st, 'p-long', 5000);
  assert.equal(del1.ok, true);
  assert.equal(del1.activeId, 'p1');
  assert.equal(F.deleteProfile(st, 'p1', 5100).ok, true);
  assert.equal(F.loadProfiles(st).activeId, 'p2');
  assert.equal(st.getItem(F.profileKey('p1')), null);
  assert.equal(st.getItem(F.profileKey('p-long')), null);
  assert.deepEqual(F.loadProfiles(st).list.map((p) => p.id), ['p2']);
  const delLast = F.deleteProfile(st, 'p2', 5200);
  assert.equal(delLast.ok, true);
  assert.equal(delLast.activeId, null);
  assert.deepEqual(F.loadProfiles(st).list, []);
  assert.equal(F.loadProfiles(st).activeId, null);

  // лимит профилей
  for (let i = 0; i < F.MAX_PROFILES; i++) {
    assert.equal(F.createProfile(st, 'Профиль ' + i, F.emptyData(), { now: 6000 + i, id: 'm' + i }).ok, true);
  }
  assert.equal(F.createProfile(st, 'Лишний', F.emptyData()).error, 'limit');
  assert.equal(F.loadProfiles(st).list.length, F.MAX_PROFILES);
});

test('0.4.0: при повреждённом индексе профили не роняют приложение', () => {
  const st = makeStorage({ [F.PROFILES_KEY]: '{битый json' });
  assert.deepEqual(F.loadProfiles(st), { list: [], activeId: null, migratedLegacy: false });
  assert.equal(F.createProfile(st, 'Личный', F.emptyData(), { now: 1, id: 'p1' }).ok, true);
  assert.equal(F.loadProfiles(st).list.length, 1);

  // мусорные записи в списке отбрасываются, дубли id — тоже
  const st2 = makeStorage({
    [F.PROFILES_KEY]: JSON.stringify({
      version: 1,
      activeId: 'p2',
      list: [
        { id: 'p1', name: 'Первый', createdAt: 1, updatedAt: 2 },
        { id: 'p1', name: 'Дубль', createdAt: 1, updatedAt: 2 },
        { id: '', name: 'Без id', createdAt: 1, updatedAt: 2 },
        { id: 'bad id!', name: 'Кривой id', createdAt: 1, updatedAt: 2 },
        { id: 'p2', name: '   ', createdAt: 1, updatedAt: 2 },
        { id: 'p3', name: 'Третий', createdAt: 'x', updatedAt: -5 }
      ]
    })
  });
  const idx = F.loadProfiles(st2);
  assert.deepEqual(idx.list.map((p) => p.id), ['p1', 'p3']);
  assert.equal(idx.activeId, null);
  assert.equal(idx.list[1].createdAt, 0);
  assert.equal(idx.list[1].updatedAt, 0);

  // сбой записи в хранилище
  const broken = {
    getItem() { return null; },
    setItem() { throw new Error('QuotaExceededError'); },
    removeItem() { throw new Error('SecurityError'); }
  };
  assert.equal(F.createProfile(broken, 'Личный', F.emptyData()).error, 'storage');
  assert.equal(F.setActiveProfile(broken, null).error, 'storage');
  assert.equal(F.writeProfileData(broken, 'p1', F.emptyData()), false);
  assert.equal(F.clearProfileData(broken, 'p1'), false);

  // сбой записи индекса при удалении: профиль и его данные остаются целы
  const st3 = makeStorage();
  F.createProfile(st3, 'Рабочий', F.normalizeData({ version: 1, transactions: [tx('a', 'income', 100000, '2026-12-01', 'Зарплата')] }), { now: 1, id: 'p1' });
  const origSet = st3.setItem;
  st3.setItem = function () { throw new Error('QuotaExceededError'); };
  assert.equal(F.deleteProfile(st3, 'p1').error, 'storage');
  st3.setItem = origSet;
  assert.equal(F.loadProfiles(st3).list.length, 1);
  assert.equal(F.readProfileData(st3, 'p1').transactions.length, 1);
});

test('0.4.0: миграция старых данных в профиль «Основной»', () => {
  const old = F.normalizeData({
    version: 1,
    transactions: [tx('a', 'income', 100000, '2026-12-01', 'Зарплата')],
    recurring: [{ id: 'r1', type: 'expense', amount: 50000, category: 'Связь', day: 5, active: true, startDate: '2026-12-01', nextDate: '2027-01-05', createdAt: 1 }],
    budgets: [{ id: 'b1', category: 'Продукты', limit: 300000, createdAt: 1 }],
    goals: [{ id: 'g1', title: 'Отпуск', target: 1000000, saved: 0, deadline: '', createdAt: 1 }]
  });
  const st = makeStorage({ [F.STORAGE_KEY]: JSON.stringify(old) });
  const m = F.migrateLegacyProfile(st, 5000);
  assert.equal(m.created, true);
  assert.equal(m.migrated, false);
  assert.equal(m.profile.name, 'Основной');
  assert.deepEqual(F.readProfileData(st, m.profile.id), old);
  assert.equal(st.getItem(F.STORAGE_KEY), null); // старый ключ убран после переноса
  const idx = F.loadProfiles(st);
  assert.equal(idx.list.length, 1);
  assert.equal(idx.activeId, m.profile.id);
  assert.equal(idx.migratedLegacy, true);
  // повторно не мигрирует
  assert.equal(F.migrateLegacyProfile(st, 6000).created, false);
  assert.equal(F.loadProfiles(st).list.length, 1);

  // старый формат finspa.transactions.v1 (рубли + ts)
  const stLegacy = makeStorage({
    [F.LEGACY_STORAGE_KEY]: JSON.stringify([
      { id: 'old1', type: 'expense', amount: 150.5, category: 'Продукты', date: '2026-01-02', comment: '', ts: 1000 }
    ])
  });
  const ml = F.migrateLegacyProfile(stLegacy, 7000);
  assert.equal(ml.created, true);
  assert.equal(ml.migrated, true);
  const dLegacy = F.readProfileData(stLegacy, ml.profile.id);
  assert.equal(dLegacy.transactions.length, 1);
  assert.equal(dLegacy.transactions[0].amount, 15050);
  assert.equal(stLegacy.getItem(F.LEGACY_STORAGE_KEY), null);

  // пустые старые данные не создают профиль
  const stEmpty = makeStorage();
  assert.equal(F.migrateLegacyProfile(stEmpty, 1000).created, false);
  assert.equal(stEmpty.getItem(F.PROFILES_KEY), null);
  const stEmptyData = makeStorage({ [F.STORAGE_KEY]: JSON.stringify(F.emptyData()) });
  assert.equal(F.migrateLegacyProfile(stEmptyData, 1000).created, false);
  assert.equal(F.loadProfiles(stEmptyData).list.length, 0);

  // если профили уже есть — старый ключ не трогаем и новый профиль не создаём
  const stHas = makeStorage({ [F.STORAGE_KEY]: JSON.stringify(old) });
  F.createProfile(stHas, 'Рабочий', F.emptyData(), { now: 100, id: 'p1' });
  const mh = F.migrateLegacyProfile(stHas, 9000);
  assert.equal(mh.created, false);
  assert.ok(stHas.getItem(F.STORAGE_KEY) !== null);
  assert.equal(F.loadProfiles(stHas).list.length, 1);

  // даже если старый ключ не удалось удалить, после удаления профиля данные не воскресают
  const stStuck = makeStorage({ [F.STORAGE_KEY]: JSON.stringify(old) });
  const origRemove = stStuck.removeItem;
  stStuck.removeItem = function (k) {
    if (k === F.STORAGE_KEY) throw new Error('blocked');
    origRemove.call(stStuck, k);
  };
  const ms = F.migrateLegacyProfile(stStuck, 8000);
  assert.equal(ms.created, true);
  assert.ok(stStuck.getItem(F.STORAGE_KEY) !== null);
  assert.equal(F.loadProfiles(stStuck).migratedLegacy, true);
  assert.equal(F.deleteProfile(stStuck, ms.profile.id).ok, true);
  assert.equal(F.migrateLegacyProfile(stStuck, 8100).created, false);
  assert.equal(F.loadProfiles(stStuck).list.length, 0);
});

test('0.4.0: имя профиля в экспорте и импорте (необязательное)', () => {
  const exp = F.exportData(SAMPLE, 1700000000000, '  Семья ');
  assert.equal(exp.profileName, 'Семья');
  const imp = F.importData(JSON.stringify(exp));
  assert.equal(imp.ok, true);
  assert.equal(imp.profileName, 'Семья');
  assert.deepEqual(imp.data, F.importData(JSON.stringify(F.exportData(SAMPLE, 1700000000000))).data);

  const expNo = F.exportData(SAMPLE, 1700000000000);
  assert.equal('profileName' in expNo, false);
  assert.equal('profileName' in F.importData(JSON.stringify(expNo)), false);
  assert.equal('profileName' in F.importData('[{"id":"o","type":"expense","amount":10,"date":"2026-01-01","category":"X"}]'), false);

  assert.equal(F.importData({ app: 'fintech', version: 1, transactions: [], profileName: '  Семья  ' }).profileName, 'Семья');
  assert.equal(F.importData({ app: 'fintech', version: 1, transactions: [], profileName: 'x'.repeat(50) }).profileName, undefined);
  assert.equal(F.importData({ app: 'fintech', version: 1, transactions: [], profileName: 123 }).profileName, undefined);
});

// ---------- граничные случаи и регрессии ----------

test('0.4.0: applyRecurring сохраняет свои категории', () => {
  const defE = F.CATEGORY_SETS.expense.map((c) => c.key);
  const defI = F.CATEGORY_SETS.income.map((c) => c.key);
  const base = F.normalizeData({
    version: 1,
    transactions: [],
    recurring: [
      { id: 'r', type: 'expense', amount: 10000, category: 'Спортзал', day: 5, active: true, startDate: '2026-12-05', nextDate: '2026-12-05', createdAt: 1 }
    ],
    budgets: [{ id: 'b', category: 'Спортзал', limit: 50000, createdAt: 1 }],
    goals: [{ id: 'g', title: 'Кроссовки', target: 100000, saved: 0, deadline: '', createdAt: 1 }],
    categories: { expense: defE.concat(['Спортзал']), income: defI }
  });
  const res = F.applyRecurring(base, '2026-12-05', { now: 100 });
  assert.equal(res.added, 1);
  assert.deepEqual(res.data.categories, base.categories);
  assert.deepEqual(res.data.budgets, base.budgets);
  assert.deepEqual(res.data.goals, base.goals);
  assert.equal(F.listCategories(res.data, 'expense').some((c) => c.key === 'Спортзал'), true);
  // и при сдвиге nextDate без новых операций (повторный запуск на следующий день)
  const next = F.applyRecurring(base, '2026-12-06', { now: 101 });
  assert.deepEqual(next.data.categories, base.categories);
});

test('0.4.0: операции и импорт CSV сохраняют свои категории', () => {
  const defI = F.CATEGORY_SETS.income.map((c) => c.key);
  const base = F.normalizeData({
    version: 1,
    transactions: [tx('a', 'expense', 10000, '2026-12-05', 'Спорт', '', 1)],
    categories: { expense: ['Спорт', 'Продукты'], income: defI }
  });
  const added = F.addTransaction(base, { type: 'expense', amount: '100', category: 'Спорт', date: '2026-12-06' }, { now: 2 });
  assert.deepEqual(added.data.categories, base.categories);
  const edited = F.editTransaction(base, 'a', { type: 'expense', amount: '200', category: 'Продукты', date: '2026-12-05', comment: '' }, { now: 3 });
  assert.equal(edited.ok, true);
  assert.deepEqual(edited.data.categories, base.categories);
  const removed = F.removeTransaction(base, 'a');
  assert.deepEqual(removed.data.categories, base.categories);
  const csv = F.importCsvTransactions(base, [{ type: 'expense', amount: 5000, category: 'Спорт', comment: '', date: '2026-12-07' }], { now: 4 });
  assert.deepEqual(csv.data.categories, base.categories);
});

test('0.4.0: бюджет учитывает категорию без учёта регистра', () => {
  const d = F.normalizeData({
    version: 1,
    transactions: [
      { id: 'e1', type: 'expense', amount: 10000, category: 'продукты', date: '2026-12-05', comment: '', createdAt: 1 },
      { id: 'e2', type: 'expense', amount: 5000, category: 'ПРОДУКТЫ', date: '2026-12-31', comment: '', createdAt: 2 }
    ],
    budgets: [{ id: 'b', category: 'Продукты', limit: 50000, createdAt: 1 }]
  });
  const st = F.budgetStatus(d, { mode: 'month', anchor: '2026-12-15' });
  assert.equal(st.length, 1);
  assert.equal(st[0].spent, 15000);
  assert.equal(st[0].left, 35000);
  assert.equal(st[0].over, false);
});

test('0.4.0: importData считает битые и дублирующиеся категории в skipped', () => {
  const r = F.importData({
    app: 'fintech', version: 1, transactions: [],
    categories: { expense: ['Еда', '', 5, 'x'.repeat(70), 'еда', 'Спорт'], income: [] }
  });
  assert.equal(r.ok, true);
  assert.deepEqual(r.data.categories.expense, ['Еда', 'Спорт']);
  assert.equal(r.skipped, 4);
  // стандартные списки — не «пропущенные»
  const std = F.importData({
    app: 'fintech', version: 1, transactions: [],
    categories: { expense: F.CATEGORY_SETS.expense.map((c) => c.key), income: F.CATEGORY_SETS.income.map((c) => c.key) }
  });
  assert.equal(std.skipped, 0);
  assert.equal(std.data.categories, undefined);
});

test('0.4.0: границы бюджетов, целей и прогноза регулярных', () => {
  // ровно лимит — не перерасход; расход 31-го числа попадает в месяц
  const d = F.normalizeData({
    version: 1,
    transactions: [tx('e', 'expense', 50000, '2026-12-31', 'Связь', '', 1)],
    budgets: [{ id: 'b', category: 'Связь', limit: 50000, createdAt: 1 }]
  });
  const st = F.budgetStatus(d, { mode: 'month', anchor: '2026-12-15' });
  assert.equal(st[0].spent, 50000);
  assert.equal(st[0].left, 0);
  assert.equal(st[0].over, false);

  // срок «сегодня» — ещё не просрочка
  const g = F.goalStatus(F.normalizeData({
    version: 1, transactions: [],
    goals: [{ id: 'g', title: 'Срок сегодня', target: 1000, saved: 0, deadline: '2026-12-15' }]
  }), '2026-12-15');
  assert.equal(g[0].overdue, false);
  assert.equal(g[0].daysLeft, 0);

  // накоплено «0,00» — это ноль, а не ошибка
  const g0 = F.addGoal(F.emptyData(), { title: 'С нуля', target: '1000', saved: '0,00' }, { now: 1, id: 'g0' });
  assert.equal(g0.ok, true);
  assert.equal(g0.goal.saved, 0);

  // платёж ровно в последний день окна (to) включается; раньше nextDate — нет
  const f = F.recurringForecast(F.normalizeData({
    version: 1, transactions: [],
    recurring: [{ id: 'r', type: 'expense', amount: 1000, category: 'Связь', day: 10, active: true, startDate: '2026-01-10', nextDate: '2027-01-10', createdAt: 1 }]
  }), '2026-12-27', { days: 14 });
  assert.equal(f.to, '2027-01-10');
  assert.deepEqual(f.items.map((i) => i.date), ['2027-01-10']);
  const f13 = F.recurringForecast(F.normalizeData({
    version: 1, transactions: [],
    recurring: [{ id: 'r', type: 'expense', amount: 1000, category: 'Связь', day: 10, active: true, startDate: '2026-01-10', nextDate: '2027-01-10', createdAt: 1 }]
  }), '2026-12-27', { days: 13 });
  assert.equal(f13.items.length, 0);
  // nextDate — нижняя граница: декабрьский платёж (28.12) раньше nextDate (28.01) не показывается
  const fd = F.recurringForecast(F.normalizeData({
    version: 1, transactions: [],
    recurring: [{ id: 'r', type: 'expense', amount: 1000, category: 'Связь', day: 28, active: true, startDate: '2026-01-28', nextDate: '2027-01-28', createdAt: 1 }]
  }), '2026-12-27', { days: 60 });
  assert.equal(fd.to, '2027-02-25');
  assert.deepEqual(fd.items.map((i) => i.date), ['2027-01-28']);
});

test('0.4.0: лимит своих категорий — 40, 41-я отклоняется', () => {
  let d = F.emptyData();
  const defCount = F.listCategories(d, 'expense').length;
  for (let i = 1; i <= 40 - defCount; i++) {
    const r = F.addCategory(d, 'expense', 'Своя ' + i);
    assert.equal(r.ok, true, 'категория ' + i);
    d = r.data;
  }
  assert.equal(F.listCategories(d, 'expense').length, 40);
  assert.equal(F.addCategory(d, 'expense', 'Лишняя').error, 'limit');
});

test('0.4.0: CSV — тире «–»/«—», шапка на 25-й строке, «;» в поле без кавычек', () => {
  const p = F.parseCsvTransactions('Дата;Сумма;Категория;Комментарий\n01.12.2026;–250,50;Продукты;Хлеб\n02.12.2026;—100;Связь;Телефон\n');
  assert.equal(p.ok, true);
  assert.equal(p.transactions.length, 2);
  assert.equal(p.transactions[0].type, 'expense');
  assert.equal(p.transactions[0].amount, 25050);
  assert.equal(p.transactions[1].amount, 10000);
  const pre = Array.from({ length: 24 }, (_, i) => 'мусор ' + i).join('\n') + '\nДата;Сумма;Категория\n05.12.2026;-150;Кафе\n';
  const p25 = F.parseCsvTransactions(pre);
  assert.equal(p25.ok, true);
  assert.equal(p25.transactions.length, 1);
  const csv = F.toCsv(F.normalizeData({
    version: 1,
    transactions: [tx('a', 'expense', 10000, '2026-12-05', 'Продукты', 'Хлеб; молоко')]
  }));
  assert.ok(csv.includes('"Хлеб; молоко"'), csv);
  const back = F.parseCsvTransactions(csv);
  assert.equal(back.ok, true);
  assert.equal(back.transactions[0].comment, 'Хлеб; молоко');
});

test('0.4.0: явные лимиты профилей — 20 профилей и 40 символов имени', () => {
  assert.equal(F.MAX_PROFILES, 20);
  assert.equal(F.MAX_PROFILE_NAME_LEN, 40);
  const st = makeStorage();
  for (let i = 1; i <= 20; i++) {
    assert.equal(F.createProfile(st, 'П ' + i, F.emptyData(), { now: i, id: 'p' + i }).ok, true);
  }
  assert.equal(F.createProfile(st, 'Двадцать первый', F.emptyData(), { now: 99 }).error, 'limit');
  const st2 = makeStorage();
  assert.equal(F.createProfile(st2, 'я'.repeat(40), F.emptyData(), { now: 1, id: 'a' }).ok, true);
  assert.equal(F.createProfile(st2, 'я'.repeat(41), F.emptyData(), { now: 2, id: 'b' }).error, 'name');
});

test('0.4.0: откат ключа данных при сбое записи индекса при создании профиля', () => {
  const st = makeStorage();
  const origSet = st.setItem;
  let fail = true;
  st.setItem = function (k, v) {
    if (fail && k === F.PROFILES_KEY) throw new Error('QuotaExceededError');
    return origSet.call(st, k, v);
  };
  const r = F.createProfile(st, 'Рабочий', F.emptyData(), { now: 1, id: 'p1' });
  assert.equal(r.ok, false);
  assert.equal(r.error, 'storage');
  assert.equal(st.getItem(F.PROFILES_KEY), null);
  assert.equal(st.getItem(F.profileKey('p1')), null);
  fail = false;
  assert.equal(F.createProfile(st, 'Рабочий', F.emptyData(), { now: 2, id: 'p2' }).ok, true);
});

test('0.4.0: миграция данных только со своими категориями', () => {
  const defI = F.CATEGORY_SETS.income.map((c) => c.key);
  const old = F.normalizeData({ version: 1, transactions: [], categories: { expense: ['Еда'], income: defI } });
  const st = makeStorage({ [F.STORAGE_KEY]: JSON.stringify(old) });
  const m = F.migrateLegacyProfile(st, 1);
  assert.equal(m.created, true);
  assert.equal(m.profile.name, 'Основной');
  assert.deepEqual(F.readProfileData(st, m.profile.id).categories, old.categories);
});

// ---------- 0.5.0: счета, кошельки и переводы ----------

test('0.5.0: счета — «Основной» по умолчанию, создание, правка, лимиты и архив', () => {
  const empty = F.emptyData();
  const list0 = F.listAccounts(empty);
  assert.equal(list0.length, 1);
  assert.deepEqual(list0[0], { id: 'default', name: 'Основной', kind: 'card', initial: 0, excluded: false, archived: false, createdAt: 0 });
  assert.equal(F.DEFAULT_ACCOUNT_ID, 'default');
  assert.equal(F.DEFAULT_ACCOUNT_NAME, 'Основной');
  assert.equal(F.MAX_ACCOUNTS, 20);
  assert.equal(F.MAX_ACCOUNT_NAME_LEN, 40);
  assert.deepEqual(F.ACCOUNT_KINDS.map((k) => k.key), ['cash', 'card', 'credit', 'savings', 'other']);

  // свои счета с любыми названиями (Т-Банк, Сбер, Халва, Наличные); имя нормализуется
  let r = F.addAccount(empty, { name: '  Т-Банк   карта ', kind: 'card', initial: '15 000,50' }, { now: 100, id: 'tbank' });
  assert.equal(r.ok, true);
  assert.deepEqual(r.account, { id: 'tbank', name: 'Т-Банк карта', kind: 'card', initial: 1500050, excluded: false, archived: false, createdAt: 100 });
  assert.equal(r.data.accounts.length, 1);
  let d = r.data;
  assert.deepEqual(F.listAccounts(d).map((a) => a.name), ['Основной', 'Т-Банк карта']);
  d = F.addAccount(d, { name: 'Сбер', kind: 'savings', initial: '0' }, { now: 101, id: 'sber' }).data;
  d = F.addAccount(d, { name: 'Халва', kind: 'card' }, { now: 102, id: 'halva' }).data;
  d = F.addAccount(d, { name: 'Наличные', kind: 'cash', initial: 5000 }, { now: 103, id: 'cash' }).data;
  assert.deepEqual(F.listAccounts(d).map((a) => a.name), ['Основной', 'Т-Банк карта', 'Сбер', 'Халва', 'Наличные']);
  // ошибки
  assert.equal(F.addAccount(d, { name: '', kind: 'card' }).error, 'name');
  assert.equal(F.addAccount(d, { name: 'x'.repeat(41), kind: 'card' }).error, 'name');
  assert.equal(F.addAccount(d, { name: 'сбер', kind: 'card' }).error, 'duplicate');
  assert.equal(F.addAccount(d, { name: 'Новый', kind: 'крипта' }).error, 'kind');
  assert.equal(F.addAccount(d, { name: 'Новый', kind: 'card', initial: '-1' }).error, 'amount');
  assert.equal(F.addAccount(d, { name: 'Новый', kind: 'card', initialKopecks: 12.5 }).error, 'amount');
  assert.equal(F.addAccount(d, { name: 'Основной', kind: 'card' }).error, 'duplicate');

  // правка счёта
  const e = F.editAccount(d, 'sber', { name: 'Сбер накопления', initial: '10 000', excluded: true }, { now: 200 });
  assert.equal(e.ok, true);
  assert.equal(e.account.name, 'Сбер накопления');
  assert.equal(e.account.initial, 1000000);
  assert.equal(e.account.excluded, true);
  assert.equal(e.account.createdAt, 101);
  assert.equal(F.editAccount(d, 'sber', { name: 'Халва' }).error, 'duplicate');
  assert.equal(F.editAccount(d, 'nope', { name: 'X' }).error, 'not_found');
  assert.equal(F.editAccount(d, 'halva', { kind: 'gold' }).error, 'kind');

  // «Основной» тоже редактируется и хранится явно; возврат к умолчанию убирает ключ
  let def = F.editAccount(F.emptyData(), 'default', { name: 'Кошелёк', initial: '1000' }, { now: 300 });
  assert.equal(def.ok, true);
  assert.equal(def.data.accounts.length, 1);
  assert.equal(def.data.accounts[0].id, 'default');
  assert.equal(F.listAccounts(def.data)[0].name, 'Кошелёк');
  assert.equal(F.listAccounts(def.data)[0].initial, 100000);
  def = F.editAccount(def.data, 'default', { name: 'Основной', kind: 'card', initial: 0 }, { now: 301 });
  assert.equal(def.data.accounts, undefined);

  // архив/возврат, нельзя архивировать последний активный счёт
  const arch = F.editAccount(d, 'cash', { archived: true }, { now: 400 });
  assert.equal(arch.ok, true);
  assert.equal(F.listAccounts(arch.data).find((a) => a.id === 'cash').archived, true);
  assert.equal(F.editAccount(arch.data, 'cash', { archived: false }, { now: 401 }).account.archived, false);
  assert.equal(F.editAccount(F.emptyData(), 'default', { archived: true }).error, 'last');

  // удаление: default нельзя; счёт с операцией/шаблоном нельзя
  assert.equal(F.removeAccount(d, 'default').error, 'default');
  assert.equal(F.removeAccount(d, 'nope').error, 'not_found');
  const rm = F.removeAccount(d, 'halva');
  assert.equal(rm.ok, true);
  assert.equal(F.listAccounts(rm.data).some((a) => a.id === 'halva'), false);
  const used = F.addTransaction(d, { type: 'expense', amount: '100', category: 'Продукты', date: '2026-12-01', accountId: 'sber' }, { now: 1 }).data;
  assert.equal(F.removeAccount(used, 'sber').error, 'in_use');
  const usedRec = F.addRecurring(d, { type: 'expense', amount: '100', category: 'Связь', day: 5, accountId: 'halva' }, { now: 1, today: '2026-12-01' }).data;
  assert.equal(F.removeAccount(usedRec, 'halva').error, 'in_use');

  // лимит 20 счетов (вместе с «Основным»)
  let many = F.emptyData();
  for (let i = 1; i < 20; i++) many = F.addAccount(many, { name: 'Счёт ' + i, kind: 'other' }, { now: i, id: 'a' + i }).data;
  assert.equal(F.listAccounts(many).length, 20);
  assert.equal(F.addAccount(many, { name: 'Двадцать первый', kind: 'card' }, { now: 99 }).error, 'limit');
});

test('0.5.0: балансы счетов, переводы и «Всего на счетах»', () => {
  let d = F.emptyData();
  d = F.addAccount(d, { name: 'Т-Банк', kind: 'card', initial: '10 000' }, { now: 1, id: 'tbank' }).data;
  d = F.addAccount(d, { name: 'Наличные', kind: 'cash', initial: '2 000' }, { now: 2, id: 'cash' }).data;
  d = F.addAccount(d, { name: 'Копилка', kind: 'savings', initial: '5 000' }, { now: 3, id: 'save' }).data;
  d = F.addAccount(d, { name: 'Подотчёт', kind: 'cash', initial: '3 000', excluded: true }, { now: 4, id: 'rep' }).data;
  d = F.addAccount(d, { name: 'Старая карта', kind: 'card', initial: '7 000', archived: true }, { now: 5, id: 'old' }).data;
  d = F.addTransaction(d, { type: 'income', amount: '50 000', category: 'Зарплата', date: '2026-12-01', accountId: 'tbank' }, { now: 10, id: 'i1' }).data;
  d = F.addTransaction(d, { type: 'expense', amount: '1 000', category: 'Продукты', date: '2026-12-02', accountId: 'tbank' }, { now: 11, id: 'e1' }).data;
  d = F.addTransaction(d, { type: 'expense', amount: '500', category: 'Кафе и рестораны', date: '2026-12-03' }, { now: 12, id: 'e2' }).data;
  d = F.addTransaction(d, { type: 'expense', amount: '1 500', category: 'Продукты', date: '2026-12-04', accountId: 'rep' }, { now: 13, id: 'e3' }).data;
  d = F.addTransaction(d, { type: 'transfer', amount: '3 000', date: '2026-12-05', comment: 'Отложил', accountId: 'tbank', toAccountId: 'save' }, { now: 14, id: 't1' }).data;
  const tr = d.transactions.find((t) => t.id === 't1');
  assert.equal(tr.type, 'transfer');
  assert.equal(tr.category, '');

  const bal = F.accountBalances(d);
  const byId = Object.fromEntries(bal.items.map((a) => [a.id, a.balance]));
  assert.equal(byId.default, -50000);
  assert.equal(byId.tbank, 1000000 + 5000000 - 100000 - 300000);
  assert.equal(byId.cash, 200000);
  assert.equal(byId.save, 500000 + 300000);
  assert.equal(byId.rep, 300000 - 150000);
  assert.equal(byId.old, 700000);
  // «Всего на счетах»: без excluded («Подотчёт») и архивной «Старой карты»
  assert.equal(bal.total, -50000 + 5600000 + 200000 + 800000);
  assert.equal(bal.total, 6550000);
  assert.equal(bal.items.find((a) => a.id === 'rep').excluded, true);
  assert.equal(bal.items.find((a) => a.id === 'old').archived, true);
  assert.equal(d.transactions.length, 5);
});

test('0.5.0: перевод — проверки, правка, удаление и архивные счета', () => {
  let d = F.emptyData();
  d = F.addAccount(d, { name: 'Т-Банк', kind: 'card' }, { now: 1, id: 'tbank' }).data;
  d = F.addAccount(d, { name: 'Накопительный', kind: 'savings' }, { now: 2, id: 'save' }).data;
  assert.equal(F.addTransaction(d, { type: 'transfer', amount: '100', date: '2026-12-01', accountId: 'tbank' }, { now: 3 }).error, 'toAccount');
  assert.equal(F.addTransaction(d, { type: 'transfer', amount: '100', date: '2026-12-01', accountId: 'tbank', toAccountId: 'tbank' }, { now: 3 }).error, 'toAccount');
  assert.equal(F.addTransaction(d, { type: 'transfer', amount: '100', date: '2026-12-01', accountId: 'tbank', toAccountId: 'nope' }, { now: 3 }).error, 'toAccount');
  assert.equal(F.addTransaction(d, { type: 'transfer', amount: '0', date: '2026-12-01', accountId: 'tbank', toAccountId: 'save' }, { now: 3 }).error, 'amount');
  assert.equal(F.addTransaction(d, { type: 'transfer', amount: '100', date: '2026-12-01', accountId: 'bad id', toAccountId: 'save' }, { now: 3 }).error, 'account');

  // с «Основного» по умолчанию
  const r = F.addTransaction(d, { type: 'transfer', amount: '1 500', date: '2026-12-02', comment: 'На отпуск', toAccountId: 'save' }, { now: 4, id: 'tr1' });
  assert.equal(r.ok, true);
  assert.deepEqual(r.tx, { id: 'tr1', type: 'transfer', amount: 150000, category: '', date: '2026-12-02', comment: 'На отпуск', createdAt: 4, toAccountId: 'save' });
  d = r.data;
  const e = F.editTransaction(d, 'tr1', { amount: '2 000', accountId: 'tbank', toAccountId: 'default' }, { now: 5 });
  assert.equal(e.ok, true);
  assert.equal(e.tx.amount, 200000);
  assert.equal(e.tx.accountId, 'tbank');
  assert.equal(e.tx.toAccountId, 'default');
  assert.equal(F.editTransaction(d, 'tr1', { accountId: 'tbank', toAccountId: 'tbank' }).error, 'toAccount');

  d = F.addTransaction(e.data, { type: 'expense', amount: '100', category: 'Продукты', date: '2026-12-03', accountId: 'tbank' }, { now: 6, id: 'ex1' }).data;
  d = F.addTransaction(d, { type: 'expense', amount: '50', category: 'Связь', date: '2026-12-04', accountId: 'tbank' }, { now: 7, id: 'ex2' }).data;
  const ex = F.editTransaction(d, 'ex1', { accountId: 'default', amount: '200' }, { now: 8 });
  assert.equal(ex.ok, true);
  assert.equal(ex.tx.accountId, undefined);
  assert.equal(ex.tx.amount, 20000);
  const rm = F.removeTransaction(d, 'tr1');
  assert.equal(rm.ok, true);
  assert.equal(rm.data.transactions.some((t) => t.id === 'tr1'), false);

  // архивный счёт: новый выбор запрещён, старую операцию править можно, смена на активный — можно
  const arch = F.editAccount(d, 'tbank', { archived: true }, { now: 9 }).data;
  assert.equal(F.addTransaction(arch, { type: 'expense', amount: '100', category: 'Продукты', date: '2026-12-05', accountId: 'tbank' }, { now: 10 }).error, 'account');
  assert.equal(F.addTransaction(arch, { type: 'transfer', amount: '100', date: '2026-12-05', accountId: 'tbank', toAccountId: 'save' }, { now: 10 }).error, 'account');
  assert.equal(F.addTransaction(arch, { type: 'transfer', amount: '100', date: '2026-12-05', accountId: 'save', toAccountId: 'tbank' }, { now: 10 }).error, 'toAccount');
  assert.equal(F.editTransaction(arch, 'ex2', { amount: '70' }).ok, true);
  assert.equal(F.editTransaction(arch, 'ex2', { accountId: 'save' }).ok, true);
  assert.equal(F.addRecurring(arch, { type: 'expense', amount: '10', category: 'Связь', day: 1, accountId: 'tbank' }, { today: '2026-12-01' }).error, 'account');
});

test('0.5.0: переводы не меняют доходы, расходы, категории, ряды, бюджеты и совет', () => {
  let d = F.emptyData();
  d = F.addAccount(d, { name: 'Карта', kind: 'card' }, { now: 1, id: 'card' }).data;
  d = F.addAccount(d, { name: 'Копилка', kind: 'savings' }, { now: 2, id: 'save' }).data;
  d = F.addTransaction(d, { type: 'income', amount: '50 000', category: 'Зарплата', date: '2026-12-01', accountId: 'card' }, { now: 10, id: 'in' }).data;
  d = F.addTransaction(d, { type: 'expense', amount: '10 000', category: 'Продукты', date: '2026-12-05', accountId: 'card' }, { now: 11, id: 'ex' }).data;
  d = F.addBudget(d, { category: 'Продукты', limit: '15 000' }, { now: 12, id: 'b1' }).data;
  const view = { mode: 'month', anchor: '2026-12-15' };
  const before = {
    kpi: F.computeKpis(F.listTransactions(d, { view })),
    breakdown: F.categoryBreakdown(d.transactions, 'expense'),
    series: F.seriesData(d, view),
    budget: F.budgetStatus(d, view),
    advice: F.budgetAdvice(d.transactions, view, '2026-12-15')
  };
  d = F.addTransaction(d, { type: 'transfer', amount: '20 000', date: '2026-12-06', accountId: 'card', toAccountId: 'save' }, { now: 13, id: 'tr' }).data;
  const txs = F.listTransactions(d, { view });
  assert.equal(txs.length, 3);
  assert.deepEqual(F.computeKpis(txs), before.kpi);
  assert.equal(F.computeKpis(txs).count, 2);
  assert.deepEqual(F.categoryBreakdown(d.transactions, 'expense'), before.breakdown);
  assert.deepEqual(F.seriesData(d, view), before.series);
  assert.deepEqual(F.budgetStatus(d, view), before.budget);
  assert.deepEqual(F.budgetAdvice(d.transactions, view, '2026-12-15'), before.advice);
  assert.equal(F.averageDailySpend(txs, view, '2026-12-15'), Math.round(1000000 / 15));
  // фильтр типов: перевод только в «all» и в явном type='transfer'
  assert.equal(F.listTransactions(d, { view, type: 'expense' }).length, 1);
  assert.equal(F.listTransactions(d, { view, type: 'income' }).length, 1);
  assert.equal(F.listTransactions(d, { view, type: 'transfer' }).length, 1);
});

test('0.5.0: фильтр операций по счёту (перевод виден у обоих счетов)', () => {
  let d = F.emptyData();
  d = F.addAccount(d, { name: 'Карта', kind: 'card' }, { now: 1, id: 'card' }).data;
  d = F.addAccount(d, { name: 'Копилка', kind: 'savings' }, { now: 2, id: 'save' }).data;
  d = F.addTransaction(d, { type: 'expense', amount: '100', category: 'Продукты', date: '2026-12-01' }, { now: 10, id: 'def' }).data;
  d = F.addTransaction(d, { type: 'expense', amount: '200', category: 'Связь', date: '2026-12-02', accountId: 'card' }, { now: 11, id: 'c1' }).data;
  d = F.addTransaction(d, { type: 'transfer', amount: '300', date: '2026-12-03', accountId: 'card', toAccountId: 'save' }, { now: 12, id: 'tr' }).data;
  d = F.addTransaction(d, { type: 'income', amount: '400', category: 'Зарплата', date: '2026-12-04', accountId: 'save' }, { now: 13, id: 's1' }).data;
  const view = { mode: 'month', anchor: '2026-12-15' };
  assert.deepEqual(F.listTransactions(d, { view, accountId: 'default' }).map((t) => t.id), ['def']);
  assert.deepEqual(F.listTransactions(d, { view, accountId: 'card' }).map((t) => t.id), ['tr', 'c1']);
  assert.deepEqual(F.listTransactions(d, { view, accountId: 'save' }).map((t) => t.id), ['s1', 'tr']);
  assert.deepEqual(F.listTransactions(d, { view, accountId: 'card', type: 'expense' }).map((t) => t.id), ['c1']);
  assert.equal(F.listTransactions(d, { view, accountId: 'all' }).length, 4);
});

test('0.5.0: регулярные платежи на счетах', () => {
  let d = F.addAccount(F.emptyData(), { name: 'Карта', kind: 'card' }, { now: 1, id: 'card' }).data;
  const r = F.addRecurring(d, { type: 'expense', amount: '500', category: 'Связь', day: 10, accountId: 'card' }, { now: 2, today: '2026-12-01', id: 'rec1' });
  assert.equal(r.ok, true);
  assert.equal(r.recurring.accountId, 'card');
  assert.equal(F.addRecurring(d, { type: 'expense', amount: '500', category: 'Связь', day: 10, accountId: 'nope' }, { now: 2, today: '2026-12-01' }).error, 'account');
  assert.equal(F.addRecurring(d, { type: 'expense', amount: '500', category: 'Связь', day: 10, accountId: 'bad id!' }, { now: 2, today: '2026-12-01' }).error, 'account');
  const r0 = F.addRecurring(d, { type: 'expense', amount: '500', category: 'Связь', day: 10 }, { now: 2, today: '2026-12-01', id: 'rec0' });
  assert.equal('accountId' in r0.recurring, false);

  // срабатывание кладёт операцию на счёт шаблона
  const applied = F.applyRecurring(r.data, '2026-12-10', { now: 3 });
  const made = applied.data.transactions.find((t) => t.id === 'rec-rec1-2026-12-10');
  assert.equal(made.accountId, 'card');
  assert.equal(applied.data.recurring[0].accountId, 'card');

  // правка: смена счёта на «Основной» убирает поле
  const e = F.editRecurring(r.data, 'rec1', { accountId: 'default', day: 15 }, { now: 4, today: '2026-12-01' });
  assert.equal(e.ok, true);
  assert.equal('accountId' in e.recurring, false);
  assert.equal(e.recurring.day, 15);
  // шаблон на архивном счете: правка без смены счёта разрешена
  const arch = F.editAccount(r.data, 'card', { archived: true }, { now: 5 }).data;
  assert.equal(F.editRecurring(arch, 'rec1', { active: false }, { now: 6 }).ok, true);
  assert.equal(F.editRecurring(arch, 'rec1', { accountId: 'default' }, { now: 6 }).ok, true);
});

test('0.5.0: счета сохраняются всеми операциями и чистятся при нормализации', () => {
  let base = F.addAccount(F.emptyData(), { name: 'Т-Банк', kind: 'card' }, { now: 1, id: 'tbank' }).data;
  base = F.addAccount(base, { name: 'Наличные', kind: 'cash' }, { now: 2, id: 'cash' }).data;
  const withTx = F.addTransaction(base, { type: 'expense', amount: '100', category: 'Продукты', date: '2026-12-01', accountId: 'tbank' }, { now: 3, id: 'e1' }).data;
  assert.equal(withTx.accounts.length, 2);
  assert.equal(F.editTransaction(withTx, 'e1', { amount: '200' }).data.accounts.length, 2);
  assert.equal(F.removeTransaction(withTx, 'e1').data.accounts.length, 2);
  assert.equal(F.addBudget(withTx, { category: 'Продукты', limit: '1000' }, { now: 4, id: 'b' }).data.accounts.length, 2);
  assert.equal(F.addGoal(withTx, { title: 'Цель', target: '1000' }, { now: 5, id: 'g' }).data.accounts.length, 2);
  assert.equal(F.addCategory(withTx, 'expense', 'Своя').data.accounts.length, 2);
  assert.equal(F.addRecurring(withTx, { type: 'expense', amount: '10', category: 'Связь', day: 1, accountId: 'tbank' }, { today: '2026-12-01', now: 6, id: 'r' }).data.accounts.length, 2);
  assert.equal(F.importCsvTransactions(withTx, [{ type: 'expense', amount: 500, category: 'Связь', comment: '', date: '2026-12-02', accountName: 'Наличные' }], { now: 7 }).data.accounts.length, 2);

  // битые счета отбрасываются, дубли id/имён — тоже; неизвестный тип → other
  const norm = F.normalizeData({
    version: 1, transactions: [],
    accounts: [
      { id: 'a', name: 'Т-Банк', kind: 'card' },
      { id: 'a', name: 'Дубль id', kind: 'card' },
      { id: 'b', name: 'т-банк', kind: 'cash' },
      { id: 'bad id!', name: 'Кривой', kind: 'card' },
      { id: 'c', name: '', kind: 'card' },
      { id: 'd', name: 'Отрицательный', kind: 'card', initial: -5 },
      { id: 'e', name: 'Неизвестный тип', kind: 'крипта', initial: 1000 }
    ]
  });
  assert.deepEqual(norm.accounts.map((a) => [a.id, a.name, a.kind, a.initial]), [
    ['a', 'Т-Банк', 'card', 0],
    ['e', 'Неизвестный тип', 'other', 1000]
  ]);
  // счета только с умолчанием не хранятся
  assert.equal(F.normalizeData({ version: 1, transactions: [], accounts: [{ id: 'default', name: 'Основной', kind: 'card', initial: 0 }] }).accounts, undefined);
  // неизвестный accountId у операции → «Основной», битые переводы отбрасываются
  const mix = F.normalizeData({
    version: 1,
    accounts: [{ id: 'a', name: 'Карта', kind: 'card' }],
    transactions: [
      { id: 't1', type: 'expense', amount: 100, category: 'Продукты', date: '2026-12-01', accountId: 'nope' },
      { id: 't2', type: 'expense', amount: 100, category: 'Продукты', date: '2026-12-01', accountId: 'a' },
      { id: 'tr1', type: 'transfer', amount: 100, date: '2026-12-02', accountId: 'a', toAccountId: 'a' },
      { id: 'tr2', type: 'transfer', amount: 100, date: '2026-12-02', accountId: 'a', toAccountId: 'nope' },
      { id: 'tr3', type: 'transfer', amount: 100, date: '2026-12-02', toAccountId: 'a' }
    ]
  });
  assert.equal(mix.transactions.length, 3);
  assert.equal(mix.transactions.find((t) => t.id === 't1').accountId, undefined);
  assert.equal(mix.transactions.find((t) => t.id === 't2').accountId, 'a');
  assert.equal(mix.transactions.find((t) => t.id === 'tr3').toAccountId, 'a');
  assert.equal('accountId' in mix.transactions.find((t) => t.id === 'tr3'), false);
  // старые данные без счетов нормализуются как раньше
  assert.equal(F.normalizeData({ version: 1, transactions: [tx('x', 'expense', 100, '2026-12-01', 'Продукты')] }).accounts, undefined);
});

test('0.5.0: CSV со счетами и переводом — экспорт, импорт, дедупликация и пропуски', () => {
  let d = F.addAccount(F.emptyData(), { name: 'Т-Банк', kind: 'card', initial: '1000' }, { now: 1, id: 'tbank' }).data;
  d = F.addAccount(d, { name: 'Наличные', kind: 'cash' }, { now: 2, id: 'cash' }).data;
  d = F.addTransaction(d, { type: 'expense', amount: '250,50', category: 'Продукты', date: '2026-12-01', comment: 'Хлеб', accountId: 'tbank' }, { now: 3, id: 'e1' }).data;
  d = F.addTransaction(d, { type: 'transfer', amount: '1000', date: '2026-12-02', comment: 'Снять', accountId: 'tbank', toAccountId: 'cash' }, { now: 4, id: 'tr1' }).data;
  const csv = F.toCsv(d);
  const lines = csv.split('\r\n');
  assert.equal(lines[0], 'Дата;Тип;Категория;Подкатегория;Сумма;Комментарий;Счёт;Счёт получателя;Теги;Валюта;Сумма в валюте;Курс;Валюта получателя;Сумма получателю');
  assert.equal(lines[1], '2026-12-01;Расход;Продукты;;-250,50;Хлеб;Т-Банк;;;;;;;');
  assert.equal(lines[2], '2026-12-02;Перевод;;;1000,00;Снять;Т-Банк;Наличные;;;;;;');
  const parsed = F.parseCsvTransactions(csv);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.transactions.length, 2);
  assert.equal(parsed.transactions[1].type, 'transfer');
  assert.equal(parsed.transactions[1].accountName, 'Т-Банк');
  assert.equal(parsed.transactions[1].toAccountName, 'Наличные');

  // импорт туда, где счетов нет: обычная строка → «Основной», перевод без счетов → skipped
  const impNoAcc = F.importCsvTransactions(F.emptyData(), parsed.transactions, { now: 10 });
  assert.equal(impNoAcc.added, 1);
  assert.equal(impNoAcc.skipped, 1);
  assert.equal(impNoAcc.data.transactions[0].accountId, undefined);

  // импорт в профиль с теми же счетами (другие id): сопоставление по имени, перевод восстанавливается
  let other = F.addAccount(F.emptyData(), { name: 'Т-Банк', kind: 'card' }, { now: 1, id: 'tbank2' }).data;
  other = F.addAccount(other, { name: 'Наличные', kind: 'cash' }, { now: 2, id: 'cash2' }).data;
  const imp = F.importCsvTransactions(other, parsed.transactions, { now: 30 });
  assert.equal(imp.added, 2);
  assert.equal(imp.duplicates, 0);
  assert.equal(imp.skipped, 0);
  const transfer = imp.data.transactions.find((t) => t.type === 'transfer');
  assert.equal(transfer.accountId, 'tbank2');
  assert.equal(transfer.toAccountId, 'cash2');
  // повторный импорт — дубли
  const again = F.importCsvTransactions(imp.data, parsed.transactions, { now: 40 });
  assert.equal(again.added, 0);
  assert.equal(again.duplicates, 2);

  // выбор счёта для обычных строк банковской выписки (без колонки счёта)
  const bank = F.parseCsvTransactions('Дата операции;Сумма операции;Категория\n05.12.2026;-150;Кафе\n');
  assert.equal(bank.ok, true);
  const impBank = F.importCsvTransactions(imp.data, bank.transactions, { now: 50, accountId: 'cash2' });
  assert.equal(impBank.added, 1);
  const csvOp = impBank.data.transactions.find((t) => t.id.indexOf('csv-') === 0 && t.date === '2026-12-05');
  assert.equal(csvOp.accountId, 'cash2');
});

test('0.5.0: бэкап, импорт и профили со счетами', () => {
  let d = F.addAccount(F.emptyData(), { name: 'Сбер', kind: 'card', initial: '5000', excluded: true }, { now: 1, id: 'sber' }).data;
  d = F.addTransaction(d, { type: 'income', amount: '1000', category: 'Зарплата', date: '2026-12-01', accountId: 'sber' }, { now: 2, id: 'i1' }).data;
  d = F.addTransaction(d, { type: 'transfer', amount: '500', date: '2026-12-02', accountId: 'sber', toAccountId: 'default' }, { now: 3, id: 't1' }).data;
  d = F.addRecurring(d, { type: 'expense', amount: '100', category: 'Связь', day: 5, accountId: 'sber' }, { now: 4, today: '2026-12-01', id: 'r1' }).data;
  const exp = F.exportData(d, 1700000000000);
  assert.equal(exp.accounts.length, 1);
  assert.deepEqual(exp.accounts[0], { id: 'sber', name: 'Сбер', kind: 'card', initial: 500000, excluded: true, archived: false, createdAt: 1 });
  assert.equal(exp.transactions.find((t) => t.id === 'i1').accountId, 'sber');
  assert.equal(exp.transactions.find((t) => t.id === 't1').toAccountId, 'default');
  assert.equal(exp.recurring[0].accountId, 'sber');
  const imp = F.importData(JSON.stringify(exp));
  assert.equal(imp.ok, true);
  assert.deepEqual(imp.data, d);

  // битые счета и переводы считаются в skipped
  const bad = F.importData({
    app: 'fintech', version: 1,
    accounts: [{ id: 'a', name: 'Карта', kind: 'card' }, { id: 'a', name: 'Дубль', kind: 'card' }, { id: 'bad id!', name: 'Кривой', kind: 'card' }],
    transactions: [
      { id: 'ok', type: 'expense', amount: 100, category: 'Продукты', date: '2026-12-01', accountId: 'a' },
      { id: 'badtr', type: 'transfer', amount: 100, date: '2026-12-01', accountId: 'a', toAccountId: 'nope' },
      { id: 'todef', type: 'transfer', amount: 100, date: '2026-12-01', accountId: 'a', toAccountId: 'default' }
    ]
  });
  assert.equal(bad.ok, true);
  assert.equal(bad.skipped, 3); // 2 лишних счёта + 1 битый перевод
  assert.equal(bad.data.transactions.length, 2);
  assert.equal(bad.data.accounts.length, 1);

  // профиль с данными только из счетов переносится миграцией
  const old = F.normalizeData({ version: 1, transactions: [], accounts: [{ id: 'a', name: 'Сбер', kind: 'card' }] });
  const st = makeStorage({ [F.STORAGE_KEY]: JSON.stringify(old) });
  const m = F.migrateLegacyProfile(st, 1);
  assert.equal(m.created, true);
  assert.deepEqual(F.readProfileData(st, m.profile.id).accounts, old.accounts);
});

test('0.5.0: лимит 20 счетов с «Основным» и уникальность имени «Основной»', () => {
  const accounts = Array.from({ length: 25 }, (_, i) => ({ id: 'a' + i, name: 'Счёт ' + i, kind: 'card' }));
  const n = F.normalizeData({ version: 1, transactions: [], accounts });
  assert.equal(F.listAccounts(n).length, 20);
  assert.equal(n.accounts.length, 19);
  const imp = F.importData({ app: 'fintech', version: 1, transactions: [], accounts });
  assert.equal(F.listAccounts(imp.data).length, 20);
  assert.equal(imp.skipped, 6);
  // явный «Основной» + 19 других = 20
  const withDef = [{ id: 'default', name: 'Основной', kind: 'card' }].concat(
    Array.from({ length: 19 }, (_, i) => ({ id: 'b' + i, name: 'Б ' + i, kind: 'card' }))
  );
  assert.equal(F.listAccounts(F.normalizeData({ version: 1, transactions: [], accounts: withDef })).length, 20);
  // имя «Основной» у другого id не дублирует неявный «Основной»
  const dupName = F.normalizeData({ version: 1, transactions: [], accounts: [{ id: 'a', name: '  основной ', kind: 'cash' }] });
  assert.deepEqual(F.listAccounts(dupName).map((a) => [a.id, a.name]), [['default', 'Основной']]);
  assert.equal(dupName.accounts, undefined);
  // если «Основной» переименован, его прежнее имя свободно для другого счёта
  const renamed = F.normalizeData({ version: 1, transactions: [], accounts: [
    { id: 'default', name: 'Кошелёк', kind: 'card' },
    { id: 'a', name: 'Основной', kind: 'cash' }
  ] });
  assert.deepEqual(F.listAccounts(renamed).map((a) => [a.id, a.name]), [['default', 'Кошелёк'], ['a', 'Основной']]);
});

test('0.5.0: шаблон на архивном «Основном» запрещён, правка старого разрешена', () => {
  let d = F.addAccount(F.emptyData(), { name: 'Карта', kind: 'card' }, { now: 1, id: 'card' }).data;
  d = F.addRecurring(d, { type: 'expense', amount: '100', category: 'Связь', day: 5 }, { now: 2, today: '2026-12-01', id: 'r1' }).data;
  const arch = F.editAccount(d, 'default', { archived: true }, { now: 3 }).data;
  assert.equal(F.addRecurring(arch, { type: 'expense', amount: '100', category: 'Связь', day: 5 }, { today: '2026-12-01' }).error, 'account');
  assert.equal(F.addRecurring(arch, { type: 'expense', amount: '100', category: 'Связь', day: 5, accountId: 'default' }, { today: '2026-12-01' }).error, 'account');
  assert.equal(F.editRecurring(arch, 'r1', { active: false }, { now: 4 }).ok, true);
  const withCard = F.addRecurring(d, { type: 'expense', amount: '100', category: 'Связь', day: 6, accountId: 'card' }, { today: '2026-12-01', now: 5, id: 'r2' }).data;
  const arch2 = F.editAccount(withCard, 'default', { archived: true }, { now: 6 }).data;
  assert.equal(F.editRecurring(arch2, 'r2', { accountId: 'default' }, { now: 7 }).error, 'account');
  assert.equal(F.editRecurring(arch2, 'r2', { active: false }, { now: 8 }).ok, true);
});

test('0.5.0: нельзя удалить последний активный счёт', () => {
  let d = F.addAccount(F.emptyData(), { name: 'A', kind: 'card' }, { now: 1, id: 'a' }).data;
  d = F.editAccount(d, 'default', { archived: true }, { now: 2 }).data;
  assert.equal(F.removeAccount(d, 'a').error, 'last');
  assert.equal(F.listAccounts(d).filter((a) => !a.archived).length, 1);
  const back = F.editAccount(d, 'default', { archived: false }, { now: 3 }).data;
  assert.equal(F.removeAccount(back, 'a').ok, true);
});

test('0.5.0: границы счетов, архив, ссылки и сохранение accounts', () => {
  // имя ровно 40 символов допустимо, 41 — нет; пустой начальный остаток = 0
  const a40 = F.addAccount(F.emptyData(), { name: 'я'.repeat(40), kind: 'card', initial: '' }, { now: 1, id: 'a40' });
  assert.equal(a40.ok, true);
  assert.equal(a40.account.initial, 0);
  assert.equal(F.addAccount(F.emptyData(), { name: 'я'.repeat(41), kind: 'card' }).error, 'name');
  assert.equal(F.buildAccount({ name: 'Макс', initialKopecks: F.MAX_AMOUNT_KOPECKS }).ok, true);
  assert.equal(F.buildAccount({ name: 'Перебор', initialKopecks: F.MAX_AMOUNT_KOPECKS + 1 }).error, 'amount');

  // архив: нельзя архивировать последний активный, даже если в списке есть другие архивные
  let d = F.addAccount(F.emptyData(), { name: 'A', kind: 'card' }, { now: 1, id: 'a' }).data;
  d = F.addAccount(d, { name: 'B', kind: 'card' }, { now: 2, id: 'b' }).data;
  let onlyB = F.editAccount(d, 'default', { archived: true }, { now: 3 }).data;
  onlyB = F.editAccount(onlyB, 'a', { archived: true }, { now: 4 }).data;
  assert.equal(F.editAccount(onlyB, 'b', { archived: true }).error, 'last');
  const act = F.editAccount(onlyB, 'a', { archived: false }, { now: 5 }).data;

  // счёт-получатель перевода тоже считается занятым
  const withTr = F.addTransaction(act, { type: 'transfer', amount: '100', date: '2026-12-01', accountId: 'a', toAccountId: 'b' }, { now: 6, id: 'tr' }).data;
  assert.equal(F.removeAccount(withTr, 'b').error, 'in_use');

  // правка операции без accountId не сбрасывает её счёт
  let e = F.addAccount(F.emptyData(), { name: 'Карта', kind: 'card' }, { now: 1, id: 'card' }).data;
  e = F.addTransaction(e, { type: 'expense', amount: '100', category: 'Продукты', date: '2026-12-01', accountId: 'card' }, { now: 2, id: 'x1' }).data;
  const edited = F.editTransaction(e, 'x1', { amount: '200' });
  assert.equal(edited.tx.accountId, 'card');
  assert.equal(edited.data.accounts.length, 1);
  const rec = F.addRecurring(e, { type: 'expense', amount: '50', category: 'Связь', day: 5, accountId: 'card' }, { now: 3, today: '2026-12-01', id: 'r1' }).data;
  const recEdited = F.editRecurring(rec, 'r1', { day: 6 }, { now: 4, today: '2026-12-01' });
  assert.equal(recEdited.ok, true);
  assert.equal(recEdited.recurring.accountId, 'card');
  assert.equal(recEdited.data.accounts.length, 1);
  const budgeted = F.addBudget(rec, { category: 'Продукты', limit: '1000' }, { now: 5, id: 'b1' }).data;
  const budgetEdited = F.editBudget(budgeted, 'b1', { limit: '2000' }, { now: 6 });
  assert.equal(budgetEdited.ok, true);
  assert.equal(budgetEdited.data.accounts.length, 1);
  const applied = F.applyRecurring(recEdited.data, '2026-12-06', { now: 7 });
  assert.equal(applied.added, 1);
  assert.equal(applied.data.accounts.length, 1);
  assert.equal(applied.data.transactions.find((t) => t.id === 'rec-r1-2026-12-06').accountId, 'card');

  // шаблон с accountId=default при нормализации не хранит лишний ключ
  const normRec = F.normalizeData({ version: 1, transactions: [], recurring: [
    { id: 'r', type: 'expense', amount: 100, category: 'Связь', day: 5, active: true, startDate: '2026-12-05', accountId: 'default' }
  ] });
  assert.equal('accountId' in normRec.recurring[0], false);

  // экспорт сохраняет archived=true у счёта
  const archived = F.editAccount(e, 'card', { archived: true }, { now: 8 }).data;
  const exp = F.exportData(archived, 1700000000000);
  assert.equal(exp.accounts.length, 1);
  assert.equal(exp.accounts[0].archived, true);
  assert.equal(exp.accounts[0].id, 'card');

  // дедупликация CSV: одинаковые строки на разных счетах — разные операции
  const csvItems = [{ type: 'expense', amount: 500, category: 'Связь', comment: '', date: '2026-12-02' }];
  let two = F.addAccount(F.emptyData(), { name: 'Карта', kind: 'card' }, { now: 1, id: 'c1' }).data;
  two = F.addAccount(two, { name: 'Наличные', kind: 'cash' }, { now: 2, id: 'c2' }).data;
  const impCard = F.importCsvTransactions(two, csvItems, { now: 10, accountId: 'c1' });
  const impCash = F.importCsvTransactions(impCard.data, csvItems, { now: 20, accountId: 'c2' });
  assert.equal(impCard.added, 1);
  assert.equal(impCash.added, 1);
  assert.equal(impCash.duplicates, 0);
  assert.equal(impCash.data.transactions.length, 2);
});

test('0.5.0 model: константы и функции счетов экспортированы', () => {
  for (const k of ['DEFAULT_ACCOUNT_ID', 'DEFAULT_ACCOUNT_NAME', 'MAX_ACCOUNTS', 'MAX_ACCOUNT_NAME_LEN', 'ACCOUNT_KINDS']) {
    assert.ok(k in F, k);
  }
  for (const k of ['validAccountId', 'listAccounts', 'accountBalances', 'buildAccount', 'addAccount', 'editAccount', 'removeAccount']) {
    assert.equal(typeof F[k], 'function', k);
  }
});

// ---------- 0.6.0: планирование и отчёты ----------

test('0.6.0: планы — CRUD, нормализация, лимит и экспорт/импорт', () => {
  const r = F.addPlan(F.emptyData(), { type: 'expense', amount: '15 000', category: 'Продукты', comment: 'Еда', monthly: true }, { now: 100, id: 'p1' });
  assert.equal(r.ok, true);
  assert.deepEqual(r.plan, { id: 'p1', type: 'expense', amount: 1500000, category: 'Продукты', comment: 'Еда', monthly: true, month: '', createdAt: 100 });
  const r2 = F.addPlan(r.data, { type: 'income', amount: '50 000', category: 'Зарплата', monthly: false, month: '2026-12' }, { now: 101, id: 'p2' });
  assert.equal(r2.ok, true);
  assert.equal(r2.plan.month, '2026-12');
  assert.equal(r2.plan.monthly, false);
  assert.equal(r2.plan.comment, '');
  // ошибки
  assert.equal(F.addPlan(r.data, { type: 'transfer', amount: '100', category: 'X' }).error, 'type');
  assert.equal(F.addPlan(r.data, { type: 'expense', amount: '0', category: 'X' }).error, 'amount');
  assert.equal(F.addPlan(r.data, { type: 'expense', amount: '100', category: '' }).error, 'category');
  assert.equal(F.addPlan(r.data, { type: 'expense', amount: '100', category: 'X', monthly: false }).error, 'month');
  assert.equal(F.addPlan(r.data, { type: 'expense', amount: '100', category: 'X', monthly: false, month: '2026-13' }).error, 'month');
  assert.equal(F.addPlan(r.data, { type: 'expense', amount: '100', category: 'X', comment: 'x'.repeat(201) }).error, 'comment');
  // правка
  const e = F.editPlan(r2.data, 'p1', { amount: '20 000', monthly: false, month: '2026-11' }, { now: 102 });
  assert.equal(e.ok, true);
  assert.equal(e.plan.amount, 2000000);
  assert.equal(e.plan.month, '2026-11');
  assert.equal(e.plan.createdAt, 100);
  // правка суммой в копейках (amountKopecks)
  const ek = F.editPlan(r2.data, 'p1', { amountKopecks: 123456 }, { now: 103 });
  assert.equal(ek.ok, true);
  assert.equal(ek.plan.amount, 123456);
  assert.equal(ek.plan.id, 'p1');
  assert.equal(ek.plan.createdAt, 100);
  assert.equal(F.editPlan(r2.data, 'p1', { amountKopecks: 0 }).error, 'amount');
  assert.equal(F.editPlan(r2.data, 'p1', { monthly: false }).error, 'month');
  assert.equal(F.editPlan(r2.data, 'nope', { amount: '1' }).error, 'not_found');
  const rm = F.removePlan(r2.data, 'p1');
  assert.equal(rm.ok, true);
  assert.equal(rm.data.plans.length, 1);
  assert.equal(F.removePlan(rm.data, 'p1').error, 'not_found');
  // нормализация: битые и дубли отбрасываются; пустой раздел не хранится
  const norm = F.normalizeData({ version: 1, transactions: [], plans: [
    { id: 'a', type: 'expense', amount: 100, category: 'Продукты', monthly: false, month: '2026-12' },
    { id: 'a', type: 'income', amount: 100, category: 'Зарплата', monthly: true },
    { id: 'b', type: 'bad', amount: 100, category: 'X' },
    { id: 'c', type: 'expense', amount: 0, category: 'X' },
    { id: 'd', type: 'expense', amount: 100, category: '' },
    { id: 'e', type: 'expense', amount: 100, category: 'X', monthly: false, month: '2026-00' },
    { id: 'f', type: 'income', amount: 5000, category: 'Зарплата' }
  ] });
  assert.deepEqual(norm.plans.map((p) => [p.id, p.type, p.monthly, p.month]), [['a', 'expense', false, '2026-12'], ['f', 'income', true, '']]);
  assert.equal(F.normalizeData({ version: 1, transactions: [], plans: [] }).plans, undefined);
  // лимит 50 пунктов
  let many = F.emptyData();
  for (let i = 0; i < 50; i++) many = F.addPlan(many, { type: 'expense', amount: '10', category: 'X' }, { now: i, id: 'pl' + i }).data;
  assert.equal(F.addPlan(many, { type: 'expense', amount: '10', category: 'X' }, { now: 99 }).error, 'limit');
  // экспорт/импорт и skipped для битых планов
  const data = e.data;
  const exp = F.exportData(data, 1700000000000);
  assert.equal(exp.plans.length, 2);
  assert.equal(exp.plans.find((p) => p.id === 'p1').month, '2026-11');
  assert.deepEqual(F.importData(JSON.stringify(exp)).data, data);
  const bad = F.importData({ app: 'fintech', version: 1, transactions: [], plans: [
    { id: 'a', type: 'expense', amount: 100, category: 'X' },
    { id: 'b', type: 'bad', amount: 100, category: 'X' }
  ] });
  assert.equal(bad.skipped, 1);
  assert.equal(bad.data.plans.length, 1);
});

test('0.6.0: месяц начинается с N-го числа — периоды, сдвиг, бюджеты, ряды', () => {
  const p = F.getPeriod({ mode: 'month', anchor: '2026-12-10' }, 25);
  assert.equal(p.start, '2026-11-25');
  assert.equal(p.end, '2026-12-24');
  assert.equal(p.days, 30);
  assert.equal(p.hint, 'месяц с 25-го числа');
  assert.ok(p.label.indexOf('25 ноября 2026') !== -1);
  const p2 = F.getPeriod({ mode: 'month', anchor: '2026-11-24' }, 25);
  assert.equal(p2.start, '2026-10-25');
  assert.equal(p2.end, '2026-11-24');
  assert.equal(F.getPeriod({ mode: 'month', anchor: '2026-12-28' }, 25).start, '2026-12-25');
  assert.equal(F.getPeriod({ mode: 'month', anchor: '2026-12-28' }, 25).end, '2027-01-24');
  assert.deepEqual(F.getPeriod({ mode: 'month', anchor: '2026-12-28' }), {
    mode: 'month', anchor: '2026-12-28', start: '2026-12-01', end: '2026-12-31', days: 31,
    label: 'Статистика за декабрь 2026', hint: 'за месяц'
  });
  // сдвиг периода с 25-го
  assert.equal(F.shiftAnchor({ mode: 'month', anchor: '2026-12-10' }, 1, 25), '2026-12-25');
  assert.equal(F.shiftAnchor({ mode: 'month', anchor: '2026-12-10' }, -1, 25), '2026-10-25');
  assert.equal(F.getPeriod({ mode: 'month', anchor: '2027-01-10' }, 25).start, '2026-12-25');
  assert.equal(F.getPeriod({ mode: 'month', anchor: '2027-01-10' }, 25).end, '2027-01-24');
  assert.equal(F.canGoForward({ mode: 'month', anchor: '2026-12-10' }, '2026-12-24', 25), false);
  assert.equal(F.canGoForward({ mode: 'month', anchor: '2026-12-10' }, '2026-12-25', 25), true);
  assert.equal(F.daysElapsed({ mode: 'month', anchor: '2026-12-10' }, '2026-12-10', 25), 16);
  // настройка
  const set = F.setMonthStart(F.emptyData(), 25);
  assert.equal(set.ok, true);
  assert.deepEqual(set.data.settings, { monthStart: 25 });
  assert.equal(F.monthStartOf(set.data), 25);
  assert.equal(F.setMonthStart(set.data, 1).data.settings, undefined);
  assert.equal(F.monthStartOf(F.emptyData()), 1);
  assert.equal(F.setMonthStart(F.emptyData(), 0).error, 'value');
  assert.equal(F.setMonthStart(F.emptyData(), 29).error, 'value');
  assert.equal(F.setMonthStart(F.emptyData(), 1.5).error, 'value');

  // данные месяца с 25-го: 25.11–24.12
  const d = F.normalizeData({
    version: 1, settings: { monthStart: 25 },
    transactions: [
      tx('a', 'expense', 10000, '2026-11-26', 'Продукты', '', 1),
      tx('b', 'expense', 20000, '2026-12-24', 'Продукты', '', 2),
      tx('c', 'expense', 40000, '2026-12-25', 'Продукты', '', 3),
      tx('d', 'expense', 8000, '2026-11-24', 'Продукты', '', 4),
      tx('i', 'income', 500000, '2026-11-26', 'Зарплата', '', 5)
    ],
    budgets: [{ id: 'b1', category: 'Продукты', limit: 50000, createdAt: 1 }]
  });
  const view = { mode: 'month', anchor: '2026-12-10' };
  assert.equal(F.budgetStatus(d, view)[0].spent, 30000);
  const txs = F.listTransactions(d, { view });
  assert.deepEqual(txs.map((t) => t.id).sort(), ['a', 'b', 'i']);
  assert.equal(F.averageDailySpend(txs, view, '2026-12-10', 25), Math.round(30000 / 16));
  const adv = F.budgetAdvice(txs, view, '2026-12-10', 25);
  assert.equal(adv.active, true);
  assert.equal(adv.free, 470000);
  assert.equal(adv.daysLeft, 15);
  assert.equal(adv.perDay, Math.round(470000 / 15));
  const s = F.seriesData(d, view);
  assert.equal(s.labels.length, 30);
  assert.equal(s.labels[0], '25');
  assert.equal(s.labels[5], '30');
  assert.equal(s.labels[6], '1');
  assert.equal(s.labels[29], '24');
  assert.equal(s.expense[1], 10000);
  assert.equal(s.income[1], 500000);
  assert.equal(s.expense[29], 20000);
  assert.equal(s.expense.reduce((x, y) => x + y, 0), 30000);
});

test('0.6.0: планы и настройки сохраняются мутаторами, бэкапом и нормализацией', () => {
  let d = F.setMonthStart(F.emptyData(), 25).data;
  d = F.addPlan(d, { type: 'expense', amount: '1000', category: 'Продукты', monthly: true }, { now: 1, id: 'p1' }).data;
  d = F.addAccount(d, { name: 'Карта', kind: 'card' }, { now: 2, id: 'card' }).data;
  d = F.addTransaction(d, { type: 'expense', amount: '100', category: 'Продукты', date: '2026-12-01', accountId: 'card' }, { now: 3, id: 't1' }).data;
  assert.equal(d.plans.length, 1);
  assert.deepEqual(d.settings, { monthStart: 25 });
  assert.equal(F.editTransaction(d, 't1', { amount: '200' }).data.plans.length, 1);
  assert.equal(F.removeTransaction(d, 't1').data.settings.monthStart, 25);
  const withBudget = F.addBudget(d, { category: 'Продукты', limit: '5000' }, { now: 4, id: 'b1' }).data;
  assert.equal(withBudget.plans.length, 1);
  assert.equal(F.editBudget(withBudget, 'b1', { limit: '6000' }).data.settings.monthStart, 25);
  assert.equal(F.addGoal(d, { title: 'Цель', target: '1000' }, { now: 5, id: 'g1' }).data.plans.length, 1);
  assert.equal(F.addCategory(d, 'expense', 'Своя').data.settings.monthStart, 25);
  assert.equal(F.addAccount(d, { name: 'Кэш', kind: 'cash' }, { now: 6, id: 'cash' }).data.plans.length, 1);
  assert.equal(F.editAccount(d, 'card', { excluded: true }, { now: 7 }).data.plans.length, 1);
  const withRec = F.addRecurring(d, { type: 'expense', amount: '50', category: 'Связь', day: 5, accountId: 'card' }, { today: '2026-12-01', now: 8, id: 'r1' }).data;
  assert.equal(withRec.settings.monthStart, 25);
  assert.equal(F.editRecurring(withRec, 'r1', { active: false }, { now: 9 }).data.settings.monthStart, 25);
  assert.equal(F.applyRecurring(withRec, '2026-12-05', { now: 10 }).data.plans.length, 1);
  assert.equal(F.importCsvTransactions(d, [{ type: 'expense', amount: 500, category: 'Связь', comment: '', date: '2026-12-02', accountName: 'Карта' }], { now: 11 }).data.plans.length, 1);
  const exp = F.exportData(d, 1700000000000);
  assert.deepEqual(exp.settings, { monthStart: 25 });
  assert.equal(exp.plans.length, 1);
  const imp = F.importData(JSON.stringify(exp));
  assert.deepEqual(imp.data, d);
  // невалидные/дефолтные настройки не хранятся
  assert.equal(F.normalizeData({ version: 1, transactions: [], settings: { monthStart: 1 } }).settings, undefined);
  assert.equal(F.normalizeData({ version: 1, transactions: [], settings: { monthStart: 31 } }).settings, undefined);
  assert.equal(F.normalizeData({ version: 1, transactions: [], settings: { monthStart: 10 } }).settings.monthStart, 10);
  // профиль только с планами переносится миграцией
  const old = F.normalizeData({ version: 1, transactions: [], plans: [{ id: 'p', type: 'expense', amount: 100, category: 'X' }] });
  const st = makeStorage({ [F.STORAGE_KEY]: JSON.stringify(old) });
  const m = F.migrateLegacyProfile(st, 1);
  assert.equal(m.created, true);
  assert.equal(F.readProfileData(st, m.profile.id).plans.length, 1);
  // профиль только с настройкой периода тоже переносится
  const oldSet = F.normalizeData({ version: 1, transactions: [], settings: { monthStart: 25 } });
  const stSet = makeStorage({ [F.STORAGE_KEY]: JSON.stringify(oldSet) });
  const mSet = F.migrateLegacyProfile(stSet, 2);
  assert.equal(mSet.created, true);
  assert.deepEqual(F.readProfileData(stSet, mSet.profile.id).settings, { monthStart: 25 });
});

test('0.6.0: planStatus — план на месяц и факт, месячные и конкретный месяц', () => {
  let d = F.setMonthStart(F.emptyData(), 25).data;
  d = F.addPlan(d, { type: 'income', amount: '50 000', category: 'Зарплата', monthly: true }, { now: 1, id: 'inc' }).data;
  d = F.addPlan(d, { type: 'expense', amount: '20 000', category: 'Продукты', monthly: true }, { now: 2, id: 'exp' }).data;
  d = F.addPlan(d, { type: 'expense', amount: '5 000', category: 'Продукты', monthly: false, month: '2026-12' }, { now: 3, id: 'dec' }).data;
  d = F.addPlan(d, { type: 'expense', amount: '9 000', category: 'Продукты', monthly: false, month: '2026-11' }, { now: 4, id: 'nov' }).data;
  d = F.addTransaction(d, { type: 'income', amount: '50 000', category: 'Зарплата', date: '2026-12-05' }, { now: 5, id: 'i1' }).data;
  d = F.addTransaction(d, { type: 'expense', amount: '12 000', category: 'Продукты', date: '2026-12-10' }, { now: 6, id: 'e1' }).data;
  const s = F.planStatus(d, { mode: 'month', anchor: '2026-12-10' });
  assert.equal(s.key, '2026-11');
  assert.equal(s.plannedIncome, 5000000);
  assert.equal(s.plannedExpense, 2900000);
  assert.equal(s.plannedBalance, 2100000);
  assert.equal(s.actualIncome, 5000000);
  assert.equal(s.actualExpense, 1200000);
  assert.equal(s.actualBalance, 3800000);
  assert.equal(s.incomeShare, 1);
  assert.equal(s.expenseShare, 1200000 / 2900000);
  assert.deepEqual(s.items.map((p) => p.id).sort(), ['exp', 'inc', 'nov']);
  assert.equal(s.period.start, '2026-11-25');
  const s2 = F.planStatus(d, { mode: 'month', anchor: '2026-12-28' });
  assert.equal(s2.key, '2026-12');
  assert.equal(s2.plannedExpense, 2500000);
  assert.equal(s2.actualExpense, 0);
  assert.deepEqual(s2.items.map((p) => p.id).sort(), ['dec', 'exp', 'inc']);
  const s3 = F.planStatus(d, { mode: 'month', anchor: '2027-02-10' });
  assert.equal(s3.key, '2027-01');
  assert.equal(s3.plannedExpense, 2000000);
  // без планов — нули
  const empty = F.planStatus(F.emptyData(), { mode: 'month', anchor: '2026-12-10' });
  assert.equal(empty.plannedIncome, 0);
  assert.equal(empty.expenseShare, 0);
});

test('0.6.0: freeMoney — остатки на счетах плюс регулярные до конца периода', () => {
  let d = F.emptyData();
  d = F.addAccount(d, { name: 'Карта', kind: 'card', initial: '100 000' }, { now: 1, id: 'card' }).data;
  d = F.addAccount(d, { name: 'Подотчёт', kind: 'cash', initial: '50 000', excluded: true }, { now: 2, id: 'rep' }).data;
  d = F.addTransaction(d, { type: 'expense', amount: '10 000', category: 'Продукты', date: '2026-12-01', accountId: 'card' }, { now: 3, id: 'e1' }).data;
  d = F.addRecurring(d, { type: 'expense', amount: '1 000', category: 'Связь', day: 10, accountId: 'card' }, { today: '2026-12-01', now: 4, id: 'r1' }).data;
  d = F.addRecurring(d, { type: 'income', amount: '5 000', category: 'Зарплата', day: 15, accountId: 'card' }, { today: '2026-12-01', now: 5, id: 'r2' }).data;
  d = F.addTransaction(d, { type: 'transfer', amount: '20 000', date: '2026-12-02', accountId: 'card', toAccountId: 'rep' }, { now: 6, id: 'tr' }).data;
  const f = F.freeMoney(d, '2026-12-07', { mode: 'month', anchor: '2026-12-07' });
  assert.equal(f.active, true);
  assert.equal(f.balance, 7000000); // 100 000 − 10 000 − 20 000; «Подотчёт» вне баланса
  assert.equal(f.upcomingIncome, 500000);
  assert.equal(f.upcomingExpense, 100000);
  assert.equal(f.upcomingNet, 400000);
  assert.equal(f.free, 7400000);
  assert.equal(f.daysLeft, 25);
  assert.equal(f.perDay, Math.round(7400000 / 25));
  assert.equal(f.over, false);
  // месяц с 25-го: 25.12–24.01, сегодня 28.12 → впереди 10.01 и 15.01
  const d25 = F.setMonthStart(d, 25).data;
  const f2 = F.freeMoney(d25, '2026-12-28', { mode: 'month', anchor: '2026-12-28' });
  assert.equal(f2.balance, 7000000);
  assert.equal(f2.upcomingIncome, 500000);
  assert.equal(f2.upcomingExpense, 100000);
  assert.equal(f2.free, 7400000);
  assert.equal(f2.daysLeft, 28);
  // не текущий период / день
  assert.equal(F.freeMoney(d, '2026-12-07', { mode: 'month', anchor: '2026-11-15' }).active, false);
  assert.equal(F.freeMoney(d, '2026-12-07', { mode: 'month', anchor: '2026-11-15' }).reason, 'not_current');
  assert.equal(F.freeMoney(d, '2026-12-07', { mode: 'month', anchor: '2027-01-15' }).reason, 'not_current');
  assert.equal(F.freeMoney(d, '2026-12-07', { mode: 'day', anchor: '2026-12-07' }).reason, 'day');
  // перерасход
  let neg = F.addAccount(F.emptyData(), { name: 'Карта', kind: 'card', initial: '0' }, { now: 1, id: 'c' }).data;
  neg = F.addTransaction(neg, { type: 'expense', amount: '100', category: 'X', date: '2026-12-01', accountId: 'c' }, { now: 2, id: 'e' }).data;
  const fn = F.freeMoney(neg, '2026-12-15', { mode: 'month', anchor: '2026-12-15' });
  assert.equal(fn.free, -10000);
  assert.equal(fn.perDay, 0);
  assert.equal(fn.over, true);
});

test('0.6.0: periodReport — текущий и прошлый период, категории, накопления, monthStart', () => {
  const d = F.normalizeData({
    version: 1,
    accounts: [{ id: 'a', name: 'Карта', kind: 'card' }, { id: 'b', name: 'Копилка', kind: 'savings' }],
    transactions: [
      tx('i1', 'income', 10000000, '2026-12-01', 'Зарплата', '', 1),
      tx('e1', 'expense', 200000, '2026-12-05', 'Продукты', '', 2),
      tx('e2', 'expense', 100000, '2026-12-06', 'Кафе и рестораны', '', 3),
      { id: 't1', type: 'transfer', amount: 50000, category: '', date: '2026-12-07', comment: '', createdAt: 4, accountId: 'a', toAccountId: 'b' },
      tx('i0', 'income', 8000000, '2026-11-01', 'Зарплата', '', 5),
      tx('e0', 'expense', 150000, '2026-11-10', 'Продукты', '', 6),
      tx('e00', 'expense', 50000, '2026-11-11', 'Связь', '', 7)
    ]
  });
  const r = F.periodReport(d, { mode: 'month', anchor: '2026-12-15' });
  assert.equal(r.period.label, 'Статистика за декабрь 2026');
  assert.equal(r.previousPeriod.label, 'Статистика за ноябрь 2026');
  assert.deepEqual(r.current, { income: 10000000, expense: 300000, balance: 9700000, count: 3 });
  assert.deepEqual(r.previous, { income: 8000000, expense: 200000, balance: 7800000, count: 3 });
  assert.deepEqual(r.delta, { income: 2000000, expense: 100000, balance: 1900000 });
  assert.equal(r.savingsRate, 0.97);
  assert.deepEqual(r.categories, [
    { category: 'Продукты', amount: 200000, prevAmount: 150000, delta: 50000, share: 200000 / 300000 },
    { category: 'Кафе и рестораны', amount: 100000, prevAmount: 0, delta: 100000, share: 100000 / 300000 },
    { category: 'Связь', amount: 0, prevAmount: 50000, delta: -50000, share: 0 }
  ]);
  const r0 = F.periodReport(F.normalizeData({ version: 1, transactions: [tx('e', 'expense', 100, '2026-12-01', 'X')] }), { mode: 'month', anchor: '2026-12-15' });
  assert.equal(r0.savingsRate, 0);
  const ry = F.periodReport(d, { mode: 'year', anchor: '2026-12-15' });
  assert.equal(ry.period.start, '2026-01-01');
  assert.equal(ry.previousPeriod.start, '2025-01-01');
  const d25 = F.setMonthStart(d, 25).data;
  const r25 = F.periodReport(d25, { mode: 'month', anchor: '2026-12-10' });
  assert.equal(r25.period.start, '2026-11-25');
  assert.equal(r25.period.end, '2026-12-24');
  assert.equal(r25.previousPeriod.start, '2026-10-25');
  assert.equal(r25.previousPeriod.end, '2026-11-24');
  assert.equal(r25.current.expense, 300000);
  assert.equal(r25.previous.expense, 200000);
});

test('smoke 0.2.2: прогноз регулярных и заметный тост CSV на месте', () => {
  const base = new URL('./', import.meta.url);
  const read = (rel) => readFileSync(new URL(rel, base), 'utf8');
  const html = read('index.html');
  assert.ok(html.includes('id="recForecast"'), 'нет строки прогноза #recForecast');
  const app = read('app.js');
  assert.ok(app.includes('M.recurringForecast'), 'прогноз не выводится в UI');
  assert.ok(app.includes('CSV сохранён в папку «Загрузки»'), 'нет заметного тоста CSV');
  assert.ok(/function toast\(msg, kind, ms\)/.test(app), 'toast не поддерживает длительность');
  assert.ok(/const duration = [^;]*\? ms : \d+;/.test(app), 'тост должен учитывать переданную длительность');
});

test('smoke 0.3.0: бюджеты и цели в UI и обработчики на месте', () => {
  const base = new URL('./', import.meta.url);
  const read = (rel) => readFileSync(new URL(rel, base), 'utf8');
  const html = read('index.html');
  for (const id of [
    'addBudgetBtn', 'budgetList', 'budgetEmpty', 'addGoalBtn', 'goalList', 'goalEmpty',
    'budgetDialog', 'budgetForm', 'budgetAmountInput', 'budgetCatChips', 'budgetError',
    'goalDialog', 'goalForm', 'goalTitleInput', 'goalTargetInput', 'goalSavedInput', 'goalDeadlineInput', 'goalError',
    'catDialog', 'catTypeSeg', 'catList', 'catAddForm', 'catNewInput', 'catAddBtn', 'catResetBtn', 'catDoneBtn', 'catError',
    'txCatsBtn', 'recCatsBtn', 'budgetCatsBtn'
  ]) {
    assert.ok(html.includes('id="' + id + '"'), 'нет элемента #' + id);
  }
  const sprite = read('index.html');
  for (const sym of ['i-target', 'i-edit', 'i-tag']) {
    assert.ok(sprite.includes('id="' + sym + '"'), 'нет иконки #' + sym);
  }
  const app = read('app.js');
  for (const needle of [
    'M.budgetStatus', 'M.addBudget', 'M.editBudget', 'M.removeBudget',
    'M.goalStatus', 'M.addGoal', 'M.editGoal', 'M.removeGoal',
    'M.listCategories', 'M.addCategory', 'M.removeCategory', 'M.resetCategories'
  ]) {
    assert.ok(app.includes(needle), 'в app.js нет ' + needle);
  }
});

test('smoke 0.4.0: стартовый экран, профили и версия 0.4.0 на месте', () => {
  const base = new URL('./', import.meta.url);
  const read = (rel) => readFileSync(new URL(rel, base), 'utf8');
  const html = read('index.html');
  for (const id of [
    'profileBtn', 'profileName', 'startScreen', 'startTitle', 'startSub', 'startProfilesWrap', 'startProfiles',
    'startCreateBtn', 'startImportBtn', 'profilesDialog', 'profilesCloseBtn', 'profilesList',
    'profilesCreateBtn', 'profilesImportBtn', 'profilesStartBtn', 'profilesDoneBtn',
    'profileDialog', 'profileForm', 'profileDialogTitle', 'profileDialogCloseBtn', 'profileNameInput',
    'profileError', 'profileCancelBtn', 'profileSaveBtn', 'profileImportInput', 'dataProfilesBtn'
  ]) {
    assert.ok(html.includes('id="' + id + '"'), 'нет элемента #' + id);
  }
  assert.ok(html.includes('id="i-user"'), 'нет иконки #i-user');
  const app = read('app.js');
  for (const needle of [
    'M.migrateLegacyProfile', 'M.loadProfiles', 'M.createProfile', 'M.renameProfile', 'M.deleteProfile',
    'M.setActiveProfile', 'M.readProfileData', 'M.writeProfileData', 'M.clearProfileData',
    'M.PROFILES_KEY', 'M.PROFILE_KEY_PREFIX'
  ]) {
    assert.ok(app.includes(needle), 'в app.js нет ' + needle);
  }
});

test('smoke 0.5.0: счета, переводы, фильтр, «Повторить» и версия 0.5.0 на месте', () => {
  const base = new URL('./', import.meta.url);
  const read = (rel) => readFileSync(new URL(rel, base), 'utf8');
  const html = read('index.html');
  for (const id of [
    'accountsManageBtn', 'accountsCards', 'accountsTotal', 'accountFilter',
    'txTypeTransferBtn', 'txAccountBlock', 'txAccountSelect', 'txAccountsBtn', 'txTransferBlock',
    'txFromSelect', 'txToSelect', 'txCategoryBlock', 'txRepeatBtn',
    'recAccountSelect', 'accountsDialog', 'accountsList', 'accountsAddBtn', 'accountsDoneBtn',
    'accountsCloseBtn', 'accountDialog', 'accountForm', 'accountDialogTitle', 'accountNameInput',
    'accountPresets', 'accountKindChips', 'accountInitialInput', 'accountIncludedCheck', 'accountError',
    'accountCancelBtn', 'accountSaveBtn', 'accountCloseBtn',
    'csvDialog', 'csvForm', 'csvSummary', 'csvAccountSelect', 'csvImportConfirmBtn', 'csvCancelBtn', 'csvCloseBtn'
  ]) {
    assert.ok(html.includes('id="' + id + '"'), 'нет элемента #' + id);
  }
  for (const sym of ['i-card', 'i-swap', 'i-repeat']) {
    assert.ok(html.includes('id="' + sym + '"'), 'нет иконки #' + sym);
  }
  assert.ok(html.includes('Сбер') && html.includes('Т-Банк') && html.includes('Озон') && html.includes('Халва'), 'пресеты счетов');
  assert.ok(html.includes('FinTech 0.7.74'), 'версия в футере');
  assert.ok(html.includes('Версия 0.7.74'), 'версия в диалоге данных');
  const app = read('app.js');
  for (const needle of [
    'M.listAccounts', 'M.accountBalances', 'M.addAccount', 'M.editAccount', 'M.removeAccount',
    'M.DEFAULT_ACCOUNT_ID', 'M.DEFAULT_ACCOUNT_NAME', 'M.ACCOUNT_KINDS',
    'M.importCsvTransactions', 'state.pendingNew', 'function repeatEditing', 'txTypeTransferBtn'
  ]) {
    assert.ok(app.includes(needle), 'в app.js нет ' + needle);
  }
});

test('smoke 0.6.0: план, отчёт, свободные деньги, настройки месяца и версия 0.6.0', () => {
  const base = new URL('./', import.meta.url);
  const read = (rel) => readFileSync(new URL(rel, base), 'utf8');
  const html = read('index.html');
  for (const id of [
    'freeLine', 'reportBtn', 'reportDialog', 'reportBody', 'reportCloseBtn', 'reportDoneBtn',
    'planMonthLabel', 'planSummary', 'planList', 'planEmpty', 'addPlanBtn',
    'planDialog', 'planForm', 'planDialogTitle', 'planCloseBtn', 'planTypeSeg', 'planAmountInput',
    'planCatChips', 'planCatsBtn', 'planMonthlyCheck', 'planMonthNote', 'planCommentInput',
    'planError', 'planDeleteBtn', 'planCancelBtn', 'planSaveBtn',
    'settingsBtn', 'dataSettingsSub', 'settingsDialog', 'settingsForm', 'settingsDialogTitle',
    'settingsCloseBtn', 'monthStartSelect', 'settingsError', 'settingsCancelBtn', 'settingsSaveBtn'
  ]) {
    assert.ok(html.includes('id="' + id + '"'), 'нет элемента #' + id);
  }
  assert.ok(html.includes('FinTech 0.7.74'), 'версия в футере');
  assert.ok(html.includes('Версия 0.7.74'), 'версия в диалоге данных');
  const app = read('app.js');
  for (const needle of [
    'M.addPlan', 'M.editPlan', 'M.removePlan', 'M.planStatus', 'M.freeMoney', 'M.periodReport',
    'M.setMonthStart', 'M.monthStartOf', 'monthStartValue()', 'function renderPlans', 'function openReportDialog',
    'function saveSettings'
  ]) {
    assert.ok(app.includes(needle), 'в app.js нет ' + needle);
  }
  const sw = read('sw.js');
  assert.match(sw, /const CACHE_NAME = 'fintech-v0\.7\.74';/);
  const mf = JSON.parse(read('manifest.json'));
  assert.equal(mf.version, '0.7.74');
});

// ============================ 0.7.0: детализация трат ============================

test('0.7.0: теги — нормализация, ошибки, добавление/редактирование, поиск и фильтр', () => {
  let r = F.buildTransaction({ type: 'expense', amount: '250', category: 'Продукты', date: '2026-12-27', tags: ' #Еда,  дом , еда, ' }, { now: 10, id: 't1' });
  assert.equal(r.ok, true);
  assert.deepEqual(r.tx.tags, ['Еда', 'дом']);
  r = F.buildTransaction({ type: 'expense', amount: '10', category: 'Продукты', date: '2026-12-27', tags: ' , ' }, { now: 10, id: 't2' });
  assert.equal('tags' in r.tx, false);
  assert.equal(F.buildTransaction({ type: 'expense', amount: '10', category: 'Продукты', date: '2026-12-27', tags: 'x'.repeat(31) }).error, 'tags');
  assert.equal(F.buildTransaction({ type: 'expense', amount: '10', category: 'Продукты', date: '2026-12-27', tags: Array.from({ length: 9 }, (_, i) => 't' + i) }).error, 'tags');
  assert.equal(F.buildTransaction({ type: 'expense', amount: '10', category: 'Продукты', date: '2026-12-27', tags: 123 }).error, 'tags');
  const eight = F.buildTransaction({ type: 'expense', amount: '10', category: 'Продукты', date: '2026-12-27', tags: ['#a', '#b', 'c', 'd', 'e', 'f', 'g', 'h'] }, { now: 1, id: 't8' });
  assert.equal(eight.tx.tags.length, 8);
  // трансфер теги не хранит
  const tr = F.buildTransaction({ type: 'transfer', amount: '10', date: '2026-12-27', toAccountId: 'a1', tags: 'x' }, { now: 1, id: 'tr' });
  assert.equal(tr.ok, true);
  assert.equal('tags' in tr.tx, false);

  let data = F.addTransaction(F.emptyData(), { type: 'expense', amount: '250', category: 'Продукты', date: '2026-12-27', tags: 'Еда, дом', comment: 'Магазин' }, { now: 10, id: 't1' }).data;
  data = F.addTransaction(data, { type: 'income', amount: '100', category: 'Зарплата', date: '2026-12-28', tags: 'работа' }, { now: 11, id: 't2' }).data;
  let e = F.editTransaction(data, 't1', { comment: 'Другой' }, { now: 12 });
  assert.deepEqual(e.tx.tags, ['Еда', 'дом']);
  e = F.editTransaction(data, 't1', { tags: 'Новое, #еда' }, { now: 13 });
  assert.deepEqual(e.tx.tags, ['Новое', 'еда']);
  e = F.editTransaction(e.data, 't1', { tags: '' }, { now: 14 });
  assert.equal('tags' in e.tx, false);

  const n = F.normalizeData({
    version: 1,
    transactions: [
      { id: 'a', type: 'expense', amount: 100, category: 'Продукты', date: '2026-12-01', comment: '', createdAt: 1, tags: ['#Еда', 'еда', 'b'.repeat(40), 'c', 'd', 'e', 'f', 'g', 'h', 'i'] },
      { id: 'b', type: 'expense', amount: 100, category: 'Продукты', date: '2026-12-01', comment: '', createdAt: 2, tags: '  #Дом , дом ' },
      { id: 'c', type: 'expense', amount: 100, category: 'Продукты', date: '2026-12-01', comment: '', createdAt: 3, tags: 42 }
    ]
  });
  assert.deepEqual(n.transactions[0].tags, ['Еда', 'b'.repeat(30), 'c', 'd', 'e', 'f', 'g', 'h']);
  assert.deepEqual(n.transactions[1].tags, ['Дом']);
  assert.equal('tags' in n.transactions[2], false);

  assert.deepEqual(F.listTransactions(data, { query: 'дом' }).map((t) => t.id), ['t1']);
  assert.deepEqual(F.listTransactions(data, { query: 'раб' }).map((t) => t.id), ['t2']);
  assert.deepEqual(F.listTransactions(data, { tag: '#еда' }).map((t) => t.id), ['t1']);
  assert.deepEqual(F.listTransactions(data, { tag: 'ЕДА' }).map((t) => t.id), ['t1']);
  assert.deepEqual(F.listTransactions(data, { tag: 'ед' }), []);
});

test('0.7.0: теги и подкатегории в CSV и JSON-бэкапе', () => {
  let data = F.emptyData();
  data = F.addTransaction(data, { type: 'expense', amount: '350,50', category: 'Продукты', subcategory: 'Молочное', comment: 'Хлеб; молоко', date: '2026-12-27', tags: 'Еда, Закупка' }, { now: 10, id: 't1' }).data;
  const csv = F.toCsv(data);
  const lines = csv.split('\r\n');
  assert.equal(lines[0], 'Дата;Тип;Категория;Подкатегория;Сумма;Комментарий;Счёт;Счёт получателя;Теги;Валюта;Сумма в валюте;Курс;Валюта получателя;Сумма получателю');
  assert.equal(lines[1], '2026-12-27;Расход;Продукты;Молочное;-350,50;"Хлеб; молоко";Основной;;Еда, Закупка;;;;;');
  const parsed = F.parseCsvTransactions(csv);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.transactions.length, 1);
  assert.equal(parsed.transactions[0].subcategory, 'Молочное');
  assert.deepEqual(parsed.transactions[0].tags, ['Еда', 'Закупка']);
  // старый CSV из 7 колонок читается как раньше
  const old = F.parseCsvTransactions('Дата;Тип;Категория;Сумма;Комментарий;Счёт;Счёт получателя\n27.12.2026;Расход;Продукты;-100;Магазин;Основной;\n');
  assert.equal(old.ok, true);
  assert.equal(old.transactions[0].subcategory, undefined);
  assert.equal(old.transactions[0].tags, undefined);
  // импорт CSV переносит подкатегорию и теги, дедупликация прежняя
  const imp = F.importCsvTransactions(F.emptyData(), parsed.transactions, { now: 20 });
  assert.equal(imp.added, 1);
  assert.equal(imp.data.transactions[0].subcategory, 'Молочное');
  assert.deepEqual(imp.data.transactions[0].tags, ['Еда', 'Закупка']);
  const again = F.importCsvTransactions(imp.data, parsed.transactions, { now: 30 });
  assert.equal(again.added, 0);
  assert.equal(again.duplicates, 1);
  // если колонки «Категория» нет, «Подкатегория» не подменяет категорию
  const onlySub = F.parseCsvTransactions('Дата;Подкатегория;Сумма;Комментарий\n27.12.2026;Молочное;-100;Продукты\n');
  assert.equal(onlySub.ok, true);
  assert.equal(onlySub.transactions[0].subcategory, 'Молочное');
  assert.equal(onlySub.transactions[0].category, 'Продукты');
  // JSON-бэкап
  const exp = F.exportData(data, 123, 'Профиль');
  assert.equal(exp.transactions[0].subcategory, 'Молочное');
  assert.deepEqual(exp.transactions[0].tags, ['Еда', 'Закупка']);
  const imported = F.importData(JSON.stringify(exp));
  assert.equal(imported.ok, true);
  assert.equal(imported.data.transactions[0].subcategory, 'Молочное');
  assert.deepEqual(imported.data.transactions[0].tags, ['Еда', 'Закупка']);
});

test('0.7.0: подкатегории — CRUD, лимиты, удаление категории и сброс', () => {
  const empty = F.emptyData();
  assert.deepEqual(F.listSubcategories(empty, 'expense', 'Продукты'), []);
  assert.deepEqual(F.listSubcategories(null, 'expense', 'Продукты'), []);
  assert.equal(F.addSubcategory(empty, 'other', 'Продукты', 'X').error, 'type');
  assert.equal(F.addSubcategory(empty, 'expense', 'Нет такой', 'X').error, 'category');
  assert.equal(F.addSubcategory(empty, 'expense', 'Продукты', '   ').error, 'name');
  assert.equal(F.addSubcategory(empty, 'expense', 'Продукты', 'x'.repeat(41)).error, 'name');
  let r = F.addSubcategory(empty, 'expense', 'Продукты', '  Молочное   свежее ');
  assert.equal(r.ok, true);
  assert.equal(r.subcategory, 'Молочное свежее');
  assert.deepEqual(F.listSubcategories(r.data, 'expense', 'продукты'), ['Молочное свежее']);
  assert.equal(F.addSubcategory(r.data, 'expense', 'Продукты', 'молочное свежее').error, 'duplicate');
  r = F.addSubcategory(r.data, 'expense', 'Продукты', 'Хлеб');
  r = F.addSubcategory(r.data, 'expense', 'Транспорт', 'Метро');
  assert.deepEqual(F.listSubcategories(r.data, 'expense', 'Транспорт'), ['Метро']);
  assert.equal(F.listSubcategories(r.data, 'income', 'Продукты').length, 0);
  const rm = F.removeSubcategory(r.data, 'expense', 'Транспорт', 'метро');
  assert.equal(rm.ok, true);
  assert.equal(rm.removed, 'Метро');
  assert.deepEqual(F.listSubcategories(rm.data, 'expense', 'Транспорт'), []);
  assert.equal(F.removeSubcategory(rm.data, 'expense', 'Транспорт', 'Метро').error, 'not_found');
  assert.equal(F.removeSubcategory(rm.data, 'other', 'Продукты', 'Хлеб').error, 'type');
  assert.equal(F.removeSubcategory(rm.data, 'expense', 'Нет', 'Хлеба').error, 'category');
  // лимит 30 на категорию
  let lim = F.emptyData();
  for (let i = 0; i < F.MAX_SUBCATEGORIES_PER_CAT; i++) lim = F.addSubcategory(lim, 'expense', 'Продукты', 'Подкатегория ' + i).data;
  assert.equal(F.addSubcategory(lim, 'expense', 'Продукты', 'Лишняя').error, 'limit');
  assert.equal(F.listSubcategories(lim, 'expense', 'Продукты').length, 30);
  // удаление категории убирает её подкатегории, чужие остаются
  let d = F.addCategory(F.emptyData(), 'expense', 'Спорт').data;
  d = F.addSubcategory(d, 'expense', 'Спорт', 'Бег').data;
  d = F.addSubcategory(d, 'expense', 'Продукты', 'Молочное').data;
  d = F.removeCategory(d, 'expense', 'Спорт').data;
  assert.deepEqual(F.listSubcategories(d, 'expense', 'Спорт'), []);
  assert.deepEqual(F.listSubcategories(d, 'expense', 'Продукты'), ['Молочное']);
  assert.equal(JSON.stringify(d).includes('"Спорт":["Бег"]'), false);
  // сброс категорий очищает подкатегории
  const reset = F.resetCategories(d);
  assert.equal(reset.data.subcategories, undefined);
  assert.deepEqual(F.listSubcategories(reset.data, 'expense', 'Продукты'), []);
});

test('0.7.0: подкатегория операции, breakdown и отчёт по подкатегориям', () => {
  let r = F.buildTransaction({ type: 'expense', amount: '100', category: 'Продукты', subcategory: '  Молочное   свежее ', date: '2026-12-01' }, { now: 1, id: 't1' });
  assert.equal(r.tx.subcategory, 'Молочное свежее');
  assert.equal(F.buildTransaction({ type: 'expense', amount: '100', category: 'Продукты', date: '2026-12-01', subcategory: 'x'.repeat(41) }).error, 'subcategory');
  const tr = F.buildTransaction({ type: 'transfer', amount: '100', date: '2026-12-01', toAccountId: 'acc1', subcategory: 'X' }, { now: 1, id: 'tr' });
  assert.equal(tr.ok, true);
  assert.equal('subcategory' in tr.tx, false);
  const n = F.normalizeData({ version: 1, transactions: [{ id: 'a', type: 'expense', amount: 100, category: 'Продукты', date: '2026-12-01', comment: '', createdAt: 1, subcategory: 'x'.repeat(50) }] });
  assert.equal(n.transactions[0].subcategory.length, 40);

  let data = F.addTransaction(F.emptyData(), { type: 'expense', amount: '100', category: 'Продукты', subcategory: 'Молочное', date: '2026-12-01' }, { now: 2, id: 'e1' }).data;
  data = F.addTransaction(data, { type: 'expense', amount: '50', category: 'Продукты', subcategory: 'Молочное', date: '2026-12-02' }, { now: 3, id: 'e2' }).data;
  data = F.addTransaction(data, { type: 'expense', amount: '30', category: 'Продукты', subcategory: 'Хлеб', date: '2026-12-03' }, { now: 4, id: 'e3' }).data;
  data = F.addTransaction(data, { type: 'expense', amount: '20', category: 'Продукты', date: '2026-12-04' }, { now: 5, id: 'e4' }).data;
  data = F.addTransaction(data, { type: 'expense', amount: '500', category: 'Транспорт', subcategory: 'Метро', date: '2026-12-05' }, { now: 6, id: 'e5' }).data;
  data = F.addTransaction(data, { type: 'expense', amount: '999', category: 'Продукты', subcategory: 'Молочное', date: '2026-11-05' }, { now: 7, id: 'e0' }).data;
  assert.deepEqual(F.listTransactions(data, { view: { mode: 'month', anchor: '2026-12-15' }, query: 'молоч' }).map((t) => t.id).sort(), ['e1', 'e2']);
  const monthTxs = F.listTransactions(data, { view: { mode: 'month', anchor: '2026-12-15' } });
  const b = F.subcategoryBreakdown(monthTxs, 'expense', 'Продукты');
  assert.deepEqual(b.map((x) => [x.subcategory, x.amount]), [['Молочное', 15000], ['Хлеб', 3000], ['', 2000]]);
  assert.equal(b[0].share, 15000 / 20000);
  assert.equal(F.subcategoryBreakdown(monthTxs, 'income', 'Продукты').length, 0);
  const rep = F.periodReport(data, { mode: 'month', anchor: '2026-12-15' });
  assert.equal(rep.subcategories['Продукты'][0].subcategory, 'Молочное');
  assert.equal(rep.subcategories['Продукты'][0].amount, 15000);
  assert.equal(rep.subcategories['Транспорт'][0].subcategory, 'Метро');
  assert.equal('Молочное' in rep.subcategories, false);
});

test('0.7.0: свои иконки и цвета категорий', () => {
  const empty = F.emptyData();
  const def = F.listCategories(empty, 'expense');
  assert.equal(def.find((c) => c.key === 'Продукты').icon, 'bag');
  assert.equal(def.find((c) => c.key === 'Продукты').color, null);
  assert.deepEqual(F.categoryStyle(empty, 'expense', 'Продукты'), { icon: 'bag', color: null });
  assert.deepEqual(F.categoryStyle(null, 'other', 'X'), { icon: 'tag', color: null });
  assert.equal(F.setCategoryStyle(empty, 'other', 'Продукты', { icon: 'heart' }).error, 'type');
  assert.equal(F.setCategoryStyle(empty, 'expense', 'Нет', { icon: 'heart' }).error, 'category');
  assert.equal(F.setCategoryStyle(empty, 'expense', 'Продукты', null).error, 'icon');
  assert.equal(F.setCategoryStyle(empty, 'expense', 'Продукты', { icon: 'nope' }).error, 'icon');
  assert.equal(F.setCategoryStyle(empty, 'expense', 'Продукты', { color: 'red' }).error, 'color');
  assert.equal(F.setCategoryStyle(empty, 'expense', 'Продукты', { color: '#fff' }).error, 'color');
  let r = F.setCategoryStyle(empty, 'expense', 'Продукты', { icon: 'heart', color: '#FF8800' });
  assert.equal(r.ok, true);
  assert.deepEqual(r.style, { icon: 'heart', color: '#ff8800' });
  assert.equal(r.data.categoryStyles.expense['Продукты'].color, '#ff8800');
  assert.deepEqual(F.listCategories(r.data, 'expense').find((c) => c.key === 'Продукты'), { key: 'Продукты', icon: 'heart', color: '#ff8800' });
  assert.deepEqual(F.categoryStyle(r.data, 'expense', 'продукты'), { icon: 'heart', color: '#ff8800' });
  r = F.setCategoryStyle(r.data, 'expense', 'Продукты', { icon: null });
  assert.deepEqual(r.style, { icon: 'bag', color: '#ff8800' });
  r = F.setCategoryStyle(r.data, 'expense', 'Продукты', { color: '' });
  assert.deepEqual(r.style, { icon: 'bag', color: null });
  assert.equal(r.data.categoryStyles, undefined);

  const styled = F.setCategoryStyle(F.emptyData(), 'expense', 'Продукты', { icon: 'cart', color: '#123456' }).data;
  let d = F.addTransaction(styled, { type: 'expense', amount: '10', category: 'Продукты', date: '2026-12-01' }, { now: 1, id: 'a' }).data;
  assert.equal(d.categoryStyles.expense['Продукты'].icon, 'cart');
  d = F.setMonthStart(d, 25).data;
  assert.equal(d.categoryStyles.expense['Продукты'].color, '#123456');
  d = F.addCategory(d, 'expense', 'Спорт').data;
  assert.equal(d.categoryStyles.expense['Продукты'].color, '#123456');
  d = F.addSubcategory(d, 'expense', 'Продукты', 'Молочное').data;
  assert.equal(d.categoryStyles.expense['Продукты'].icon, 'cart');
  d = F.addBudget(d, { category: 'Продукты', limit: '1000' }, { now: 2, id: 'b1' }).data;
  assert.equal(d.categoryStyles.expense['Продукты'].icon, 'cart');
  d = F.addTemplate(d, { type: 'expense', amount: '10', category: 'Продукты' }, { now: 3, id: 'tp1' }).data;
  assert.equal(d.categoryStyles.expense['Продукты'].icon, 'cart');

  let cs = F.addCategory(F.emptyData(), 'expense', 'Спорт').data;
  cs = F.setCategoryStyle(cs, 'expense', 'Спорт', { icon: 'target', color: '#00AA00' }).data;
  cs = F.removeCategory(cs, 'expense', 'Спорт').data;
  assert.deepEqual(F.categoryStyle(cs, 'expense', 'Спорт'), { icon: 'target', color: '#00aa00' });
  cs = F.resetCategories(cs).data;
  assert.deepEqual(F.categoryStyle(cs, 'expense', 'Спорт'), { icon: 'target', color: '#00aa00' });

  const exp = F.exportData(styled, 1);
  assert.equal(exp.categoryStyles.expense['Продукты'].icon, 'cart');
  const imp = F.importData(JSON.stringify(exp));
  assert.equal(imp.data.categoryStyles.expense['Продукты'].color, '#123456');
  const bad = F.normalizeData({ version: 1, transactions: [], categoryStyles: { expense: { 'Продукты': { icon: 'evil', color: 'blue' }, 'Транспорт': { icon: 'car' } }, income: { 'Зарплата': { color: '#ABCDEF' } } } });
  assert.deepEqual(bad.categoryStyles, { expense: { 'Транспорт': { icon: 'car' } }, income: { 'Зарплата': { color: '#abcdef' } } });
  const cat = F.addCategory(F.emptyData(), 'income', 'Кэшбэк');
  assert.deepEqual(cat.category, { key: 'Кэшбэк', icon: 'tag', color: null });
});

test('0.7.0: шаблоны операций — валидация, CRUD, дубли и лимит', () => {
  const empty = F.emptyData();
  assert.equal(F.buildTemplate({ type: 'transfer', amount: '10', category: 'X' }).error, 'type');
  assert.equal(F.buildTemplate({ type: 'expense', amount: '0', category: 'Продукты' }).error, 'amount');
  assert.equal(F.buildTemplate({ type: 'expense', amount: 'abc', category: 'Продукты' }).error, 'amount');
  assert.equal(F.buildTemplate({ type: 'expense', amount: '10', category: '' }).error, 'category');
  assert.equal(F.buildTemplate({ type: 'expense', amount: '10', category: 'x'.repeat(61) }).error, 'category');
  assert.equal(F.buildTemplate({ type: 'expense', amount: '10', category: 'Продукты', comment: 'x'.repeat(201) }).error, 'comment');
  assert.equal(F.buildTemplate({ type: 'expense', amount: '10', category: 'Продукты', subcategory: 'x'.repeat(41) }).error, 'subcategory');
  assert.equal(F.buildTemplate({ type: 'expense', amount: '10', category: 'Продукты', tags: 'x'.repeat(31) }).error, 'tags');
  assert.equal(F.buildTemplate({ type: 'expense', amount: '10', category: 'Продукты', accountId: 'плохой id' }).error, 'account');
  const built = F.buildTemplate({ type: 'expense', amount: '350,50', category: 'Продукты', subcategory: 'Молочное', comment: 'Магазин', tags: 'Еда, Дом', accountId: 'default' }, { now: 100, id: 'tp1' });
  assert.equal(built.ok, true);
  assert.deepEqual(built.template, { id: 'tp1', type: 'expense', amount: 35050, category: 'Продукты', comment: 'Магазин', createdAt: 100, subcategory: 'Молочное', tags: ['Еда', 'Дом'] });
  let r = F.addTemplate(empty, { type: 'expense', amount: '350,50', category: 'Продукты', subcategory: 'Молочное', comment: 'Магазин', tags: 'Еда, Дом' }, { now: 100, id: 'tp1' });
  assert.equal(r.ok, true);
  assert.deepEqual(F.listTemplates(r.data), [r.template]);
  assert.deepEqual(F.listTemplates(empty), []);
  assert.equal(F.addTemplate(r.data, { type: 'expense', amount: '350,5', category: 'продукты', subcategory: 'молочное', comment: ' Магазин ', tags: 'еда, дом' }, { now: 101 }).error, 'duplicate');
  // 0.7.40: шаблон с другим (существующим) счётом — не дубль
  const rAcc = F.addAccount(r.data, { name: 'Второй', kind: 'card', initial: '0' }, { now: 1, id: 'acc-1' }).data;
  assert.equal(F.addTemplate(rAcc, { type: 'expense', amount: '350,5', category: 'Продукты', subcategory: 'Молочное', comment: 'Магазин', tags: 'Еда, Дом', accountId: 'acc-1' }, { now: 101 }).ok, true);
  const rem = F.removeTemplate(r.data, 'tp1');
  assert.equal(rem.ok, true);
  assert.equal(rem.template.id, 'tp1');
  assert.deepEqual(F.listTemplates(rem.data), []);
  assert.equal(F.removeTemplate(rem.data, 'tp1').error, 'not_found');
  let lim = F.emptyData();
  for (let i = 0; i < F.MAX_TEMPLATES; i++) {
    const a = F.addTemplate(lim, { type: 'expense', amountKopecks: 100 + i, category: 'Продукты' }, { now: 200 + i, id: 'tp' + i });
    assert.equal(a.ok, true);
    lim = a.data;
  }
  assert.equal(lim.templates.length, 30);
  assert.equal(F.addTemplate(lim, { type: 'expense', amountKopecks: 999, category: 'Продукты' }, { now: 300, id: 'tpX' }).error, 'limit');
});

test('0.7.0: новые разделы сохраняются мутаторами, бэкапом и не ломают старые данные', () => {
  let d = F.addCategory(F.emptyData(), 'expense', 'Спорт').data;
  d = F.setCategoryStyle(d, 'expense', 'Спорт', { icon: 'target', color: '#00aa00' }).data;
  d = F.addSubcategory(d, 'expense', 'Спорт', 'Бег').data;
  d = F.addTemplate(d, { type: 'expense', amount: '100', category: 'Спорт', subcategory: 'Бег', tags: 'утро' }, { now: 1, id: 'tp1' }).data;
  const assertAll = (x, label) => {
    assert.equal(F.listTemplates(x).length, 1, label + ': шаблон');
    assert.deepEqual(F.listSubcategories(x, 'expense', 'Спорт'), ['Бег'], label + ': подкатегория');
    assert.equal(F.categoryStyle(x, 'expense', 'Спорт').color, '#00aa00', label + ': стиль');
    assert.equal(F.listCategories(x, 'expense').some((c) => c.key === 'Спорт'), true, label + ': категория');
  };
  let x = d;
  x = F.addTransaction(x, { type: 'expense', amount: '50', category: 'Спорт', subcategory: 'Бег', date: '2026-12-01', tags: 'утро' }, { now: 2, id: 't1' }).data; assertAll(x, 'addTransaction');
  x = F.editTransaction(x, 't1', { comment: 'Кроссовки' }, { now: 3 }).data; assertAll(x, 'editTransaction');
  x = F.addRecurring(x, { type: 'expense', amount: '100', category: 'Спорт', day: 5 }, { now: 4, id: 'r1' }).data; assertAll(x, 'addRecurring');
  x = F.editRecurring(x, 'r1', { comment: 'Абонемент' }, { now: 5 }).data; assertAll(x, 'editRecurring');
  x = F.addBudget(x, { category: 'Спорт', limit: '1000' }, { now: 6, id: 'b1' }).data; assertAll(x, 'addBudget');
  x = F.addGoal(x, { title: 'Копилка', target: '10000' }, { now: 7, id: 'g1' }).data; assertAll(x, 'addGoal');
  x = F.addAccount(x, { name: 'Карта', kind: 'card' }, { now: 8, id: 'acc1' }).data; assertAll(x, 'addAccount');
  x = F.addPlan(x, { type: 'expense', amount: '500', category: 'Спорт', monthly: true }, { now: 9, id: 'p1' }).data; assertAll(x, 'addPlan');
  x = F.setMonthStart(x, 10).data; assertAll(x, 'setMonthStart');
  x = F.importCsvTransactions(x, [{ type: 'expense', amount: 12345, category: 'Продукты', comment: 'CSV', date: '2026-12-02' }], { now: 10 }).data; assertAll(x, 'importCsv');
  x = F.removeTransaction(x, 't1').data; assertAll(x, 'removeTransaction');
  x = F.removeRecurring(x, 'r1').data; assertAll(x, 'removeRecurring');
  x = F.removeBudget(x, 'b1').data; assertAll(x, 'removeBudget');
  x = F.removeGoal(x, 'g1').data; assertAll(x, 'removeGoal');
  x = F.removePlan(x, 'p1').data; assertAll(x, 'removePlan');
  const exp = F.exportData(x, 500);
  assert.equal(exp.categoryStyles.expense['Спорт'].icon, 'target');
  assert.deepEqual(exp.subcategories.expense['Спорт'], ['Бег']);
  assert.equal(exp.templates.length, 1);
  assert.equal(exp.templates[0].tags[0], 'утро');
  const imp = F.importData(JSON.stringify(exp));
  assert.equal(imp.ok, true);
  assertAll(imp.data, 'importData');
  const broken = JSON.parse(JSON.stringify(exp));
  broken.templates.push({ id: 'bad1', type: 'transfer', amount: 100, category: 'X' });
  const impBroken = F.importData(JSON.stringify(broken));
  assert.equal(impBroken.ok, true);
  assert.equal(impBroken.data.templates.length, 1);
  assert.equal(impBroken.skipped >= 1, true);
  const rawTemplates = [
    { id: 'a', type: 'expense', amount: 100, category: 'Продукты', tags: ['#Еда', 'еда'], accountId: 'default' },
    { id: 'a', type: 'expense', amount: 200, category: 'Продукты' },
    { id: 'b', type: 'transfer', amount: 300, category: 'X' },
    { id: 'c', type: 'income', amount: 0, category: 'Зарплата' },
    { id: 'd', type: 'income', amount: 500, category: 'Зарплата' }
  ];
  const nt = F.normalizeData({ version: 1, transactions: [], templates: rawTemplates });
  assert.deepEqual(nt.templates.map((t) => t.id), ['a', 'd']);
  assert.deepEqual(nt.templates[0].tags, ['Еда']);
  assert.equal(nt.templates[0].accountId, undefined);
  const old = F.normalizeData({ version: 1, transactions: [tx('a', 'expense', 100, '2026-12-01', 'Продукты')], recurring: [], budgets: [{ id: 'b', category: 'Продукты', limit: 1000 }] });
  assert.equal(old.version, 1);
  assert.equal(old.transactions.length, 1);
  assert.equal('tags' in old.transactions[0], false);
  assert.equal('subcategory' in old.transactions[0], false);
  for (const key of ['subcategories', 'categoryStyles', 'templates']) assert.equal(key in old, false);
  const oldExp = { app: 'fintech', version: 1, transactions: [{ id: 'a', type: 'expense', amount: 100, category: 'Продукты', date: '2026-12-01', comment: '', createdAt: 1 }], recurring: [] };
  const oldImp = F.importData(JSON.stringify(oldExp));
  assert.equal(oldImp.ok, true);
  for (const key of ['subcategories', 'categoryStyles', 'templates']) assert.equal(key in oldImp.data, false);
});

// ============================ 0.7.0: дополнительные проверки ============================

const TAGS_OPTS = { now: 100, id: 't1' };
const tagsOf = (tags) => F.buildTransaction({ type: 'expense', amount: '10', category: 'Продукты', date: '2026-12-01', tags }, TAGS_OPTS);

test('0.7.0: теги — очистка, ведущие #, пробелы, максимальная длина 30', () => {
  assert.deepEqual(tagsOf(' #Еда , дом , еда , ').tx.tags, ['Еда', 'дом']);
  assert.deepEqual(tagsOf(' ##Дом   и   сад ').tx.tags, ['Дом и сад']);
  assert.deepEqual(tagsOf('a'.repeat(30)).tx.tags, ['a'.repeat(30)]);
  assert.equal(tagsOf('a'.repeat(31)).error, 'tags');
  assert.equal(tagsOf('# '.repeat(1) + 'b'.repeat(30)).tx.tags[0], 'b'.repeat(30));
  assert.deepEqual(tagsOf('a,b,c,d,e,f,g,h').tx.tags, ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']);
  assert.equal(tagsOf('a,b,c,d,e,f,g,h,i').error, 'tags');
  // «#» внутри тега не трогаем, только ведущие
  assert.deepEqual(tagsOf('c#d').tx.tags, ['c#d']);
});

test('0.7.0: теги — дубли без регистра, пустые значения и нестроковый ввод', () => {
  assert.deepEqual(tagsOf(['Новое', 'новое', 'НОВОЕ']).tx.tags, ['Новое']);
  assert.deepEqual(tagsOf('a,,b, ,').tx.tags, ['a', 'b']);
  assert.equal('tags' in tagsOf(' , , ').tx, false);
  assert.equal('tags' in tagsOf(undefined).tx, false);
  assert.equal('tags' in tagsOf(null).tx, false);
  assert.equal('tags' in tagsOf('').tx, false);
  assert.equal(tagsOf(123).error, 'tags');
  assert.equal(tagsOf(true).error, 'tags');
  assert.equal(tagsOf({ a: 1 }).error, 'tags');
  // нестроковые элементы массива молча пропускаются
  assert.deepEqual(tagsOf(['a', 5, null, 'b']).tx.tags, ['a', 'b']);
  // 9 элементов, но после чистки дублей — 8: ошибки нет
  assert.deepEqual(tagsOf(['a', 'A', 'b', 'c', 'd', 'e', 'f', 'g', 'h']).tx.tags.length, 8);
  assert.deepEqual(tagsOf(['', 'a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']).tx.tags.length, 8);
});

test('0.7.0: теги — правка операции, переводы и пустые значения', () => {
  let data = F.addTransaction(F.emptyData(), { type: 'expense', amount: '10', category: 'Продукты', date: '2026-12-01' }, TAGS_OPTS).data;
  assert.equal('tags' in data.transactions[0], false);
  let e = F.editTransaction(data, 't1', { tags: ['X', 'x', ' Y '] }, { now: 1 });
  assert.deepEqual(e.tx.tags, ['X', 'Y']);
  e = F.editTransaction(e.data, 't1', { tags: 'a,b,c,d,e,f,g,h,i' }, { now: 2 });
  assert.equal(e.error, 'tags');
  e = F.editTransaction(data, 't1', { tags: '  ' }, { now: 3 });
  assert.equal(e.ok, true);
  assert.equal('tags' in e.tx, false);
  // перевод теги игнорирует — и при создании, и при правке
  let acc = F.addAccount(data, { name: 'Карта', kind: 'card' }, { now: 1, id: 'acc1' }).data;
  let tr = F.addTransaction(acc, { type: 'transfer', amount: '50', date: '2026-12-02', toAccountId: 'acc1', tags: 'отпуск' }, { now: 2, id: 'tr1' });
  assert.equal(tr.ok, true);
  assert.equal('tags' in tr.tx, false);
  tr = F.editTransaction(tr.data, 'tr1', { mass: 1, tags: 'отпуск' }, { now: 3 });
  assert.equal(tr.ok, true);
  assert.equal('tags' in tr.tx, false);
  const e2 = F.editTransaction(data, 't1', { tags: 'ok' }, { now: 4 });
  assert.equal(e2.ok, true);
  assert.equal(F.editTransaction(e2.data, 'nope', { tags: 'x' }).error, 'not_found');
});

test('0.7.0: теги — терпимая чистка в normalizeData (длина, число, регистр)', () => {
  const n = F.normalizeData({
    version: 1,
    transactions: [
      { id: 'a', type: 'expense', amount: 100, category: 'Продукты', date: '2026-12-01', comment: '', createdAt: 1, tags: '  #a  b , A   B , ' + 'я'.repeat(40) + ', c, d, e, f, g, h' },
      { id: 'b', type: 'expense', amount: 100, category: 'Продукты', date: '2026-12-01', comment: '', createdAt: 2, tags: [] },
      { id: 'c', type: 'expense', amount: 100, category: 'Продукты', date: '2026-12-01', comment: '', createdAt: 3, tags: ['', '  ', 42, null] }
    ]
  });
  assert.deepEqual(n.transactions[0].tags, ['a b', 'я'.repeat(30), 'c', 'd', 'e', 'f', 'g', 'h']);
  assert.equal('tags' in n.transactions[1], false);
  assert.equal('tags' in n.transactions[2], false);
  // перевод с тегами в файле — теги отбрасываются
  const tr = F.normalizeData({
    version: 1,
    transactions: [{ id: 'tr', type: 'transfer', amount: 100, category: '', date: '2026-12-01', comment: '', createdAt: 1, toAccountId: 'acc1', tags: ['x'], subcategory: 'Y' }],
    accounts: [{ id: 'acc1', name: 'Карта', kind: 'card' }]
  });
  assert.equal('tags' in tr.transactions[0], false);
  assert.equal('subcategory' in tr.transactions[0], false);
});

test('0.7.0: поиск listTransactions — поля ищутся по отдельности', () => {
  let data = F.emptyData();
  data = F.addTransaction(data, { type: 'expense', amount: '10', category: 'Продукты', subcategory: 'Молочное', comment: 'Магазин', date: '2026-12-01', tags: 'еда, дом' }, { now: 1, id: 'a' }).data;
  data = F.addTransaction(data, { type: 'expense', amount: '10', category: 'Транспорт', subcategory: 'Метро', comment: 'Проезд', date: '2026-12-02', tags: 'работа' }, { now: 2, id: 'b' }).data;
  data = F.addTransaction(data, { type: 'income', amount: '10', category: 'Продажа', subcategory: 'Техника', comment: 'Ноутбук', date: '2026-12-03', tags: 'б/у' }, { now: 3, id: 'c' }).data;
  const ids = (opts) => F.listTransactions(data, opts).map((t) => t.id).sort();
  assert.deepEqual(ids({ query: 'молоч' }), ['a']);
  assert.deepEqual(ids({ query: 'метро' }), ['b']);
  assert.deepEqual(ids({ query: 'ноут' }), ['c']);
  assert.deepEqual(ids({ query: 'еда' }), ['a']);
  assert.deepEqual(ids({ query: 'работ' }), ['b']);
  // запрос не склеивает разные поля: «продукты магазин» ничего не находит
  assert.deepEqual(ids({ query: 'продукты магазин' }), []);
  assert.deepEqual(ids({ query: 'продукты молочное' }), []);
  // подстрока в подкатегории с пробелом
  assert.deepEqual(ids({ query: 'техн' }), ['c']);
  assert.deepEqual(ids({ query: '  МЕТРО  ' }), ['b']);
  assert.deepEqual(ids({ query: 'нет такого' }), []);
});

test('0.7.0: фильтр listTransactions по тегу — точное совпадение без регистра и «#»', () => {
  let data = F.emptyData();
  data = F.addTransaction(data, { type: 'expense', amount: '10', category: 'Продукты', date: '2026-12-01', tags: 'Еда, дом' }, { now: 1, id: 'a' }).data;
  data = F.addTransaction(data, { type: 'expense', amount: '10', category: 'Продукты', date: '2026-12-01', tags: 'еда в кафе' }, { now: 2, id: 'b' }).data;
  data = F.addTransaction(data, { type: 'expense', amount: '10', category: 'Продукты', date: '2026-12-01' }, { now: 3, id: 'c' }).data;
  const ids = (opts) => F.listTransactions(data, opts).map((t) => t.id).sort();
  assert.deepEqual(ids({ tag: 'еда' }), ['a']);
  assert.deepEqual(ids({ tag: '#ЕДА' }), ['a']);
  assert.deepEqual(ids({ tag: ' ##еда ' }), ['a']);
  assert.deepEqual(ids({ tag: 'ед' }), []);
  assert.deepEqual(ids({ tag: 'еда в кафе' }), ['b']);
  assert.deepEqual(ids({ tag: 'дом' }), ['a']);
  assert.deepEqual(ids({ tag: '' }), ['a', 'b', 'c']);
  assert.deepEqual(ids({ tag: '###' }), ['a', 'b', 'c']);
});

test('0.7.0: поиск и фильтр тега вместе с типом, периодом и счётом', () => {
  let data = F.emptyData();
  data = F.addAccount(data, { name: 'Карта', kind: 'card' }, { now: 1, id: 'acc1' }).data;
  data = F.addTransaction(data, { type: 'expense', amount: '10', category: 'Продукты', date: '2026-12-10', tags: 'дом' }, { now: 2, id: 'a' }).data;
  data = F.addTransaction(data, { type: 'expense', amount: '10', category: 'Продукты', date: '2026-12-10', tags: 'дом', accountId: 'acc1' }, { now: 3, id: 'b' }).data;
  data = F.addTransaction(data, { type: 'income', amount: '10', category: 'Зарплата', date: '2026-12-10', tags: 'дом' }, { now: 4, id: 'c' }).data;
  data = F.addTransaction(data, { type: 'expense', amount: '10', category: 'Продукты', date: '2026-11-10', tags: 'дом' }, { now: 5, id: 'd' }).data;
  const ids = (opts) => F.listTransactions(data, opts).map((t) => t.id).sort();
  const view = { mode: 'month', anchor: '2026-12-15' };
  assert.deepEqual(ids({ tag: 'дом', view }), ['a', 'b', 'c']);
  assert.deepEqual(ids({ tag: 'дом', view, type: 'expense' }), ['a', 'b']);
  assert.deepEqual(ids({ tag: 'дом', view, accountId: 'acc1' }), ['b']);
  assert.deepEqual(ids({ tag: 'дом', view, query: 'продукт', type: 'expense', accountId: 'acc1' }), ['b']);
  assert.deepEqual(ids({ tag: 'дом', view, query: 'зарплат' }), ['c']);
  // переводы с фильтром по тегу не попадают
  data = F.addTransaction(data, { type: 'transfer', amount: '5', date: '2026-12-11', toAccountId: 'acc1' }, { now: 6, id: 'tr' }).data;
  assert.deepEqual(ids({ tag: 'дом', view }), ['a', 'b', 'c']);
});

test('0.7.0: CSV — теги без подкатегории, кавычки, точка с запятой и переводы', () => {
  let data = F.emptyData();
  data = F.addAccount(data, { name: 'Карта', kind: 'card' }, { now: 1, id: 'acc1' }).data;
  data = F.addTransaction(data, { type: 'expense', amount: '150', category: 'Продукты', comment: 'Сок; хлеб', date: '2026-12-01', tags: 'еда;дом, "акция"' }, { now: 2, id: 'a' }).data;
  data = F.addTransaction(data, { type: 'transfer', amount: '50', date: '2026-12-02', toAccountId: 'acc1', comment: 'Перевод; себе' }, { now: 3, id: 'b' }).data;
  const csv = F.toCsv(data);
  const lines = csv.split('\r\n');
  assert.equal(lines.length, 4); // шапка, две операции и пустой хвост после последнего перевода строки
  assert.equal(lines[1], '2026-12-01;Расход;Продукты;;-150,00;"Сок; хлеб";Основной;;"еда;дом, ""акция""";;;;;');
  assert.equal(lines[2], '2026-12-02;Перевод;;;50,00;"Перевод; себе";Основной;Карта;;;;;;');
  assert.equal(lines[3], '');
  const parsed = F.parseCsvTransactions(csv);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.transactions.length, 2);
  assert.equal(parsed.transactions[0].subcategory, undefined);
  assert.deepEqual(parsed.transactions[0].tags, ['еда;дом', '"акция"']);
  assert.equal(parsed.transactions[1].type, 'transfer');
  assert.equal('tags' in parsed.transactions[1], false);
  // импорт в пустой профиль: обычная строка с тегами добавляется, перевод без счёта «Карта» пропускается
  const imp = F.importCsvTransactions(F.emptyData(), parsed.transactions, { now: 10 });
  assert.equal(imp.added, 1);
  assert.equal(imp.skipped, 1);
  assert.deepEqual(imp.data.transactions[0].tags, ['еда;дом', '"акция"']);
  // импорт в профиль со счётом «Карта»: восстанавливаются обе операции
  const withAcc = F.addAccount(F.emptyData(), { name: 'Карта', kind: 'card' }, { now: 1, id: 'card2' }).data;
  const imp2 = F.importCsvTransactions(withAcc, parsed.transactions, { now: 11 });
  assert.equal(imp2.added, 2);
  assert.equal(imp2.skipped, 0);
  const tr = imp2.data.transactions.find((t) => t.type === 'transfer');
  assert.equal(tr.toAccountId, 'card2');
  assert.equal('tags' in tr, false);
});

test('0.7.0: CSV — колонки ищутся по именам, перестановка столбцов не ломает', () => {
  const csv = [
    'Комментарий;Теги;Сумма;Подкатегория;Дата;Категория',
    'Обед;работа;-250,00;Кафе;28.12.2026;Продукты'
  ].join('\n');
  const parsed = F.parseCsvTransactions(csv);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.transactions.length, 1);
  const t = parsed.transactions[0];
  assert.equal(t.type, 'expense');
  assert.equal(t.amount, 25000);
  assert.equal(t.date, '2026-12-28');
  assert.equal(t.category, 'Продукты');
  assert.equal(t.subcategory, 'Кафе');
  assert.deepEqual(t.tags, ['работа']); // теги и комментарий — разные колонки
  assert.equal(t.comment, 'Обед');
  // колонка «Теги» без «Подкатегории» и без «Категории»: категория выводится из комментария
  const onlyTags = F.parseCsvTransactions('Дата;Сумма;Комментарий;Теги\n28.12.2026;-100;Такси;работа, город\n');
  assert.equal(onlyTags.ok, true);
  assert.deepEqual(onlyTags.transactions[0].tags, ['работа', 'город']);
  assert.equal(onlyTags.transactions[0].subcategory, undefined);
});

test('0.7.0: CSV — теги из файла чистятся молча: до 8 штук и до 30 символов', () => {
  const long = 'я'.repeat(35);
  const csv = 'Дата;Сумма;Категория;Теги\n28.12.2026;-100;Продукты;"#a, a, b, c, d, e, f, g, ' + long + ', h, i"\n';
  const parsed = F.parseCsvTransactions(csv);
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.transactions[0].tags, ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'я'.repeat(30)]);
  // ровно 8 тегов в файле сохраняются все, девятый отбрасывается молча
  const eight = F.parseCsvTransactions('Дата;Сумма;Категория;Теги\n28.12.2026;-100;Продукты;a, b, c, d, e, f, g, h\n');
  assert.deepEqual(eight.transactions[0].tags, ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']);
  const nine = F.parseCsvTransactions('Дата;Сумма;Категория;Теги\n28.12.2026;-100;Продукты;a, b, c, d, e, f, g, h, i\n');
  assert.deepEqual(nine.transactions[0].tags, ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']);
  const empty = 'Дата;Сумма;Категория;Теги\n28.12.2026;-100;Продукты;" , "\n';
  const p2 = F.parseCsvTransactions(empty);
  assert.equal(p2.ok, true);
  assert.equal('tags' in p2.transactions[0], false);
});

test('0.7.0: подкатегории — имя из пробелов, ровно 40 символов, дубли без регистра', () => {
  let r = F.addSubcategory(F.emptyData(), 'expense', 'Продукты', '  Молочное    свежее  ');
  assert.equal(r.ok, true);
  assert.equal(r.subcategory, 'Молочное свежее');
  assert.equal(F.addSubcategory(r.data, 'expense', 'Продукты', 'молочное  СВЕЖЕЕ').error, 'duplicate');
  const forty = 'п'.repeat(40);
  r = F.addSubcategory(r.data, 'expense', 'Продукты', forty);
  assert.equal(r.ok, true);
  assert.equal(r.subcategory.length, 40);
  assert.equal(F.addSubcategory(r.data, 'expense', 'Продукты', 'п'.repeat(41)).error, 'name');
  assert.equal(F.addSubcategory(r.data, 'expense', 'Продукты', '  ').error, 'name');
  r = F.addSubcategory(r.data, 'expense', 'Продукты', 'X'.repeat(40) + '   ');
  assert.equal(r.ok, true, '40 символов с хвостовыми пробелами');
  assert.equal(r.subcategory.length, 40);
  assert.equal(F.addSubcategory(r.data, 'expense', 'Продукты', 'X'.repeat(40) + '  Y').error, 'name');
  // порядок добавления сохраняется
  assert.deepEqual(F.listSubcategories(r.data, 'expense', 'Продукты'), ['Молочное свежее', forty, 'X'.repeat(40)]);
});

test('0.7.0: подкатегории — разные категории и типы не смешиваются', () => {
  let d = F.addCategory(F.emptyData(), 'income', 'Спорт').data;
  d = F.addCategory(d, 'expense', 'Спорт').data;
  d = F.addSubcategory(d, 'expense', 'Транспорт', 'Метро').data;
  d = F.addSubcategory(d, 'expense', 'Продукты', 'Хлеб').data;
  d = F.addSubcategory(d, 'income', 'Спорт', 'Абонемент').data;
  d = F.addSubcategory(d, 'expense', 'Спорт', 'Бег').data;
  assert.deepEqual(F.listSubcategories(d, 'expense', 'Транспорт'), ['Метро']);
  assert.deepEqual(F.listSubcategories(d, 'expense', 'Продукты'), ['Хлеб']);
  assert.deepEqual(F.listSubcategories(d, 'income', 'Спорт'), ['Абонемент']);
  assert.deepEqual(F.listSubcategories(d, 'expense', 'Спорт'), ['Бег']);
  assert.deepEqual(F.listSubcategories(d, 'income', 'Транспорт'), []);
  assert.deepEqual(F.listSubcategories(d, 'expense', 'Нет такой'), []);
  assert.deepEqual(F.listSubcategories(d, 'expense', ''), []);
  assert.deepEqual(F.listSubcategories(d, 'other', 'Транспорт'), []);
  // одинаковая подкатегория в разных категориях допустима
  assert.equal(F.addSubcategory(d, 'expense', 'Продукты', 'Метро').ok, true);
});

test('0.7.0: подкатегории — удаление убирает пустой раздел, чужие остаются', () => {
  let d = F.addSubcategory(F.emptyData(), 'expense', 'Продукты', 'Хлеб').data;
  d = F.addSubcategory(d, 'expense', 'Продукты', 'Молоко').data;
  d = F.addSubcategory(d, 'income', 'Зарплата', 'Премия').data;
  let r = F.removeSubcategory(d, 'expense', 'Продукты', 'ХЛЕБ');
  assert.equal(r.ok, true);
  assert.equal(r.removed, 'Хлеб');
  assert.deepEqual(F.listSubcategories(r.data, 'expense', 'Продукты'), ['Молоко']);
  assert.deepEqual(F.listSubcategories(r.data, 'income', 'Зарплата'), ['Премия']);
  r = F.removeSubcategory(r.data, 'income', 'Зарплата', 'премия');
  assert.equal(r.ok, true);
  assert.equal(r.data.subcategories.income, undefined);
  assert.deepEqual(r.data.subcategories.expense, { 'Продукты': ['Молоко'] });
  r = F.removeSubcategory(r.data, 'expense', 'Продукты', 'Молоко');
  assert.equal('subcategories' in r.data, false);
  assert.equal(F.removeSubcategory(r.data, 'expense', 'Продукты', 'Молоко').error, 'not_found');
  assert.equal(F.removeSubcategory(r.data, 'other', 'Продукты', 'Молоко').error, 'type');
  assert.equal(F.removeSubcategory(r.data, 'expense', 'Нет', 'Молоко').error, 'category');
  assert.equal(F.removeSubcategory(r.data, 'expense', 'Продукты', '').error, 'not_found');
});

test('0.7.0: подкатегории — удаление категории чистит только свой тип', () => {
  let d = F.addCategory(F.emptyData(), 'income', 'Подработка').data;
  d = F.addSubcategory(d, 'income', 'Подработка', 'Репетиторство').data;
  d = F.addSubcategory(d, 'income', 'Зарплата', 'Премия').data;
  d = F.addSubcategory(d, 'expense', 'Продукты', 'Хлеб').data;
  const r = F.removeCategory(d, 'income', 'Подработка');
  assert.equal(r.ok, true);
  assert.deepEqual(F.listSubcategories(r.data, 'income', 'Подработка'), []);
  assert.deepEqual(F.listSubcategories(r.data, 'income', 'Зарплата'), ['Премия']);
  assert.deepEqual(F.listSubcategories(r.data, 'expense', 'Продукты'), ['Хлеб']);
  assert.equal(JSON.stringify(r.data.subcategories).includes('Репетиторство'), false);
  const rm = F.removeCategory(r.data, 'income', 'Зарплата');
  assert.equal(rm.ok, true);
  assert.equal(rm.data.subcategories.income, undefined);
  assert.deepEqual(F.listSubcategories(rm.data, 'expense', 'Продукты'), ['Хлеб']);
});

test('0.7.0: подкатегория операции — пустая строка не хранится, пробелы схлопываются', () => {
  const make = (subcategory) => F.buildTransaction({ type: 'expense', amount: '10', category: 'Продукты', date: '2026-12-01', subcategory }, TAGS_OPTS);
  assert.equal('subcategory' in make('   ').tx, false);
  assert.equal('subcategory' in make('').tx, false);
  assert.equal('subcategory' in make(undefined).tx, false);
  assert.equal('subcategory' in make(null).tx, false);
  assert.equal('subcategory' in make(42).tx, false);
  assert.equal(make('  Молочное   свежее ').tx.subcategory, 'Молочное свежее');
  assert.equal(make('п'.repeat(40)).tx.subcategory.length, 40);
  assert.equal(make('п'.repeat(41)).error, 'subcategory');
  assert.equal(make('  ' + 'п'.repeat(40) + '  ').ok, true);
  assert.equal(make('п'.repeat(40) + '  x').ok, false);
});

test('0.7.0: подкатегория операции — правка, сброс и сохранение при другой правке', () => {
  let data = F.addTransaction(F.emptyData(), { type: 'expense', amount: '10', category: 'Продукты', subcategory: 'Хлеб', date: '2026-12-01' }, { now: 1, id: 'a' }).data;
  let e = F.editTransaction(data, 'a', { comment: 'Батон' }, { now: 2 });
  assert.equal(e.tx.subcategory, 'Хлеб');
  e = F.editTransaction(e.data, 'a', { subcategory: '  Молоко  ' }, { now: 3 });
  assert.equal(e.tx.subcategory, 'Молоко');
  e = F.editTransaction(e.data, 'a', { subcategory: '' }, { now: 4 });
  assert.equal('subcategory' in e.tx, false);
  e = F.editTransaction(e.data, 'a', { subcategory: 'п'.repeat(41) }, { now: 5 });
  assert.equal(e.error, 'subcategory');
  // при правке суммы без subcategory прежняя подкатегория не теряется
  const e2 = F.editTransaction(data, 'a', { amount: '20' }, { now: 6 });
  assert.equal(e2.tx.subcategory, 'Хлеб');
  // смена типа на доход подкатегорию переносит как есть (пользователь мог выбрать)
  const e3 = F.editTransaction(data, 'a', { type: 'income', category: 'Зарплата' }, { now: 7 });
  assert.equal(e3.ok, true);
  assert.equal(e3.tx.subcategory, 'Хлеб');
});

test('0.7.0: normalizeData — терпимая чистка subcategories (дубли, длина, типы, регистр ключей)', () => {
  const n = F.normalizeData({
    version: 1,
    transactions: [],
    subcategories: {
      expense: {
        ' Продукты ': ['Хлеб', 'хлеб', '', 5, 'п'.repeat(41), 'Молоко'],
        'продукты': ['Масло', 'Хлеб'],
        'Пустая': [],
        '': ['X'],
        ['я'.repeat(61)]: ['Y']
      },
      income: { 'Зарплата': 'не массив' },
      other: { 'X': ['Y'] }
    }
  });
  assert.deepEqual(Object.keys(n.subcategories), ['expense']);
  assert.deepEqual(n.subcategories.expense, { 'Продукты': ['Хлеб', 'п'.repeat(40), 'Молоко', 'Масло'] });
  assert.equal(F.normalizeData({ version: 1, transactions: [], subcategories: { expense: { 'X': [] } } }).subcategories, undefined);
  assert.equal(F.normalizeData({ version: 1, transactions: [], subcategories: 'битое' }).subcategories, undefined);
  assert.equal(F.normalizeData({ version: 1, transactions: [], subcategories: [] }).subcategories, undefined);
  // > 30 подкатегорий — лишние отбрасываются молча
  const many = [];
  for (let i = 0; i < 35; i++) many.push('Подкатегория ' + i);
  const lim = F.normalizeData({ version: 1, transactions: [], subcategories: { expense: { 'Продукты': many } } });
  assert.equal(lim.subcategories.expense['Продукты'].length, 30);
  assert.equal(lim.subcategories.expense['Продукты'][29], 'Подкатегория 29');
});

test('0.7.0: subcategoryBreakdown — порядок, доли и пустой список', () => {
  const txs = [
    { id: '1', type: 'expense', amount: 100, category: 'Продукты', subcategory: 'Хлеб' },
    { id: '2', type: 'expense', amount: 100, category: 'Продукты', subcategory: 'Молоко' },
    { id: '3', type: 'expense', amount: 300, category: 'Продукты', subcategory: 'Мясо' },
    { id: '4', type: 'expense', amount: 100, category: 'Продукты' },
    { id: '5', type: 'expense', amount: 999, category: 'Транспорт', subcategory: 'Метро' },
    { id: '6', type: 'income', amount: 777, category: 'Продукты', subcategory: 'Возврат' }
  ];
  const b = F.subcategoryBreakdown(txs, 'expense', 'Продукты');
  // при равных суммах — по алфавиту (пустая подкатегория идёт первой)
  assert.deepEqual(b.map((x) => x.subcategory), ['Мясо', '', 'Молоко', 'Хлеб']);
  assert.deepEqual(b.map((x) => x.amount), [300, 100, 100, 100]);
  assert.ok(Math.abs(b.reduce((s, x) => s + x.share, 0) - 1) < 1e-9);
  assert.equal(b[0].share, 300 / 600);
  assert.deepEqual(F.subcategoryBreakdown(txs, 'expense', 'Нет'), []);
  assert.deepEqual(F.subcategoryBreakdown([], 'expense', 'Продукты'), []);
  assert.deepEqual(F.subcategoryBreakdown(null, 'expense', 'Продукты'), []);
  // без категории — все расходы
  const all = F.subcategoryBreakdown(txs, 'expense', '');
  assert.deepEqual(all.map((x) => x.subcategory), ['Метро', 'Мясо', '', 'Молоко', 'Хлеб']);
});

test('0.7.0: subcategoryBreakdown — доходы и регистр категории', () => {
  const txs = [
    { type: 'income', amount: 500, category: 'Зарплата', subcategory: 'Оклад' },
    { type: 'income', amount: 200, category: 'Зарплата', subcategory: 'Премия' },
    { type: 'expense', amount: 900, category: 'Зарплата', subcategory: 'Штраф' }
  ];
  const b = F.subcategoryBreakdown(txs, 'income', 'ЗАРПЛАТА');
  assert.deepEqual(b.map((x) => [x.subcategory, x.amount]), [['Оклад', 500], ['Премия', 200]]);
  assert.equal(b[0].share, 500 / 700);
  assert.deepEqual(F.subcategoryBreakdown(txs, 'expense', 'зарплата').map((x) => x.subcategory), ['Штраф']);
  // категория с пробелами по краям
  const p = F.subcategoryBreakdown([{ type: 'expense', amount: 10, category: 'Продукты', subcategory: 'Хлеб' }], 'expense', ' продукты ');
  assert.equal(p.length, 1);
});

test('0.7.0: periodReport — подкатегории только у расходов с именованными подкатегориями', () => {
  let data = F.emptyData();
  data = F.addTransaction(data, { type: 'expense', amount: '100', category: 'Продукты', subcategory: 'Молочное', date: '2026-12-01' }, { now: 1, id: 'a' }).data;
  data = F.addTransaction(data, { type: 'expense', amount: '50', category: 'Продукты', date: '2026-12-02' }, { now: 2, id: 'b' }).data;
  data = F.addTransaction(data, { type: 'expense', amount: '70', category: 'Транспорт', date: '2026-12-03' }, { now: 3, id: 'c' }).data;
  data = F.addTransaction(data, { type: 'income', amount: '500', category: 'Зарплата', subcategory: 'Оклад', date: '2026-12-04' }, { now: 4, id: 'd' }).data;
  data = F.addTransaction(data, { type: 'expense', amount: '999', category: 'Связь', subcategory: 'Прошлый', date: '2026-11-10' }, { now: 5, id: 'e' }).data;
  const rep = F.periodReport(data, { mode: 'month', anchor: '2026-12-15' });
  assert.deepEqual(Object.keys(rep.subcategories), ['Продукты']);
  assert.deepEqual(rep.subcategories['Продукты'].map((x) => [x.subcategory, x.amount]), [['Молочное', 10000], ['', 5000]]);
  assert.equal(rep.subcategories['Продукты'][0].share, 10000 / 15000);
  // категория без подкатегорий вообще не попадает в детализацию
  assert.equal('Транспорт' in rep.subcategories, false);
  assert.equal('Связь' in rep.subcategories, false);
  assert.equal('Зарплата' in rep.subcategories, false);
  // в пустом отчёте словарь пустой
  const empty = F.periodReport(F.emptyData(), { mode: 'month', anchor: '2026-12-15' });
  assert.deepEqual(Object.keys(empty.subcategories), []);
});

test('0.7.0: resetCategories без своих категорий чистит подкатегории, стили и шаблоны целы', () => {
  let d = F.addCategory(F.emptyData(), 'expense', 'Спорт').data;
  d = F.setCategoryStyle(d, 'expense', 'Спорт', { icon: 'target', color: '#00aa00' }).data;
  d = F.addSubcategory(d, 'expense', 'Спорт', 'Бег').data;
  d = F.addSubcategory(d, 'expense', 'Продукты', 'Хлеб').data;
  d = F.addTemplate(d, { type: 'expense', amount: '100', category: 'Спорт', subcategory: 'Бег', tags: 'утро' }, { now: 1, id: 'tp1' }).data;
  // «своих» категорий нет, но подкатегории есть
  let only = F.addSubcategory(F.emptyData(), 'expense', 'Продукты', 'Хлеб').data;
  only = F.setCategoryStyle(only, 'expense', 'Продукты', { icon: 'cart' }).data;
  let r = F.resetCategories(only);
  assert.equal(r.ok, true);
  assert.equal('subcategories' in r.data, false);
  assert.equal(r.data.categoryStyles.expense['Продукты'].icon, 'cart');
  r = F.resetCategories(d);
  assert.equal('categories' in r.data, false);
  assert.equal('subcategories' in r.data, false);
  assert.equal(r.data.categoryStyles.expense['Спорт'].color, '#00aa00');
  assert.equal(F.listTemplates(r.data).length, 1);
  assert.equal(F.listTemplates(r.data)[0].subcategory, 'Бег');
  // на пустых данных тоже безопасно
  const emptyReset = F.resetCategories(F.emptyData());
  assert.equal(emptyReset.ok, true);
  assert.deepEqual(emptyReset.data, F.emptyData());
});

test('0.7.0: стили — иконки по умолчанию для доходов и расходов', () => {
  const empty = F.emptyData();
  assert.deepEqual(F.categoryStyle(empty, 'expense', 'Кафе и рестораны'), { icon: 'utensils', color: null });
  assert.deepEqual(F.categoryStyle(empty, 'expense', 'Другое'), { icon: 'dots', color: null });
  assert.deepEqual(F.categoryStyle(empty, 'income', 'Зарплата'), { icon: 'wallet', color: null });
  assert.deepEqual(F.categoryStyle(empty, 'income', 'Фриланс'), { icon: 'briefcase', color: null });
  assert.deepEqual(F.categoryStyle(empty, 'income', 'Другое'), { icon: 'circle', color: null });
  // неизвестная категория — иконка tag, цвет авто
  assert.deepEqual(F.categoryStyle(empty, 'expense', 'Своя'), { icon: 'tag', color: null });
  assert.deepEqual(F.categoryStyle(empty, 'other', 'Продукты'), { icon: 'tag', color: null });
  assert.deepEqual(F.categoryStyle(empty, 'expense', ''), { icon: 'tag', color: null });
  // регистр не важен
  assert.deepEqual(F.categoryStyle(empty, 'expense', 'кафе и рестораны'), { icon: 'utensils', color: null });
  // список категорий включает иконку и цвет (null — авто)
  const income = F.listCategories(empty, 'income');
  assert.deepEqual(income.find((c) => c.key === 'Зарплата'), { key: 'Зарплата', icon: 'wallet', color: null });
});

test('0.7.0: стили — все CATEGORY_ICONS принимаются, чужие значения и цвета отклоняются', () => {
  assert.ok(F.CATEGORY_ICONS.length >= 20);
  assert.equal(new Set(F.CATEGORY_ICONS).size, F.CATEGORY_ICONS.length, 'иконки без дублей');
  for (const icon of F.CATEGORY_ICONS) {
    assert.match(icon, /^[a-z]+$/);
    const r = F.setCategoryStyle(F.emptyData(), 'expense', 'Продукты', { icon });
    assert.equal(r.ok, true, 'иконка ' + icon);
    assert.equal(r.style.icon, icon);
  }
  // иконки по умолчанию всех стандартных категорий есть в общем наборе
  for (const type of ['expense', 'income']) {
    for (const c of F.CATEGORY_SETS[type]) assert.ok(F.CATEGORY_ICONS.includes(c.icon), type + ':' + c.key + '→' + c.icon);
  }
  for (const bad of ['heart2', 'Heart', '<svg>', ' swap', 42, {}]) {
    assert.equal(F.setCategoryStyle(F.emptyData(), 'expense', 'Продукты', { icon: bad }).error, 'icon', 'иконка ' + JSON.stringify(bad));
  }
  for (const bad of ['#fff', '#12345', '#1234567', '123456', '#gggggg', 'rgb(1,2,3)', 42, {}]) {
    assert.equal(F.setCategoryStyle(F.emptyData(), 'expense', 'Продукты', { color: bad }).error, 'color', 'цвет ' + JSON.stringify(bad));
  }
  assert.equal(F.setCategoryStyle(F.emptyData(), 'expense', 'Продукты', { color: '#AbCdEf' }).style.color, '#abcdef');
});

test('0.7.0: стили — частичное обновление, сброс полей и каноническое имя категории', () => {
  const empty = F.emptyData();
  let r = F.setCategoryStyle(empty, 'expense', 'продукты', { icon: 'heart' });
  assert.deepEqual(r.style, { icon: 'heart', color: null });
  assert.deepEqual(Object.keys(r.data.categoryStyles.expense), ['Продукты']);
  r = F.setCategoryStyle(r.data, 'expense', 'ПРОДУКТЫ', { color: '#112233' });
  assert.deepEqual(r.style, { icon: 'heart', color: '#112233' });
  r = F.setCategoryStyle(r.data, 'expense', 'Продукты', {});
  assert.deepEqual(r.style, { icon: 'heart', color: '#112233' });
  r = F.setCategoryStyle(r.data, 'expense', 'Продукты', { icon: null });
  assert.deepEqual(r.style, { icon: 'bag', color: '#112233' });
  r = F.setCategoryStyle(r.data, 'expense', 'Продукты', { icon: '' });
  assert.deepEqual(r.style, { icon: 'bag', color: '#112233' });
  r = F.setCategoryStyle(r.data, 'expense', 'Продукты', { color: null });
  assert.deepEqual(r.style, { icon: 'bag', color: null });
  assert.equal('categoryStyles' in r.data, false);
  // сброс несуществующего стиля — не ошибка и не создаёт раздел
  r = F.setCategoryStyle(empty, 'expense', 'Продукты', { icon: null, color: null });
  assert.equal(r.ok, true);
  assert.equal('categoryStyles' in r.data, false);
  // ошибки патча и типа
  for (const bad of [null, 'x', [], 5]) {
    assert.equal(F.setCategoryStyle(empty, 'expense', 'Продукты', bad).error, 'icon');
  }
  assert.equal(F.setCategoryStyle(empty, 'other', 'Продукты', { icon: 'heart' }).error, 'type');
  assert.equal(F.setCategoryStyle(empty, 'expense', 'Нет такой', { icon: 'heart' }).error, 'category');
  assert.equal(F.setCategoryStyle(empty, 'expense', '', { icon: 'heart' }).error, 'category');
});

test('0.7.0: стили — normalizeData сводит ключи по регистру, чистит мусор и держит лимит 100', () => {
  const n = F.normalizeData({
    version: 1,
    transactions: [],
    categoryStyles: {
      expense: {
        'Продукты': { icon: 'cart' },
        'продукты': { color: '#AABBCC' },
        'Транспорт': { icon: 'evil', color: 'red' },
        'Жильё': { icon: 'home', color: '#00FF00', extra: 1 },
        '': { icon: 'home' },
        '   ': { color: '#111111' },
        'Связь': 'строка',
        'Здоровье': { icon: 'heart' },
        'Здоровье ': { icon: 'book' }
      },
      income: { 'Зарплата': { color: '#ABCDEF' } },
      other: { 'X': { icon: 'home' } }
    }
  });
  assert.deepEqual(n.categoryStyles, {
    expense: {
      'Продукты': { icon: 'cart', color: '#aabbcc' },
      'Жильё': { icon: 'home', color: '#00ff00' },
      'Здоровье': { icon: 'book' }
    },
    income: { 'Зарплата': { color: '#abcdef' } }
  });
  // лимит записей на тип
  const many = {};
  for (let i = 0; i < 105; i++) many['Категория ' + i] = { icon: 'heart', color: '#123456' };
  const lim = F.normalizeData({ version: 1, transactions: [], categoryStyles: { expense: many } });
  assert.equal(Object.keys(lim.categoryStyles.expense).length, F.MAX_CATEGORY_STYLES);
  assert.equal(Object.keys(lim.categoryStyles.expense)[0], 'Категория 0');
  // пустой раздел не хранится
  const empty = F.normalizeData({ version: 1, transactions: [], categoryStyles: { expense: { 'Продукты': { icon: 'evil' } } } });
  assert.equal('categoryStyles' in empty, false);
});

test('0.7.0: стили — после удаления и повторного добавления категории стиль возвращается', () => {
  let d = F.addCategory(F.emptyData(), 'expense', 'Спорт').data;
  d = F.setCategoryStyle(d, 'expense', 'Спорт', { icon: 'target', color: '#00aa00' }).data;
  d = F.removeCategory(d, 'expense', 'Спорт').data;
  assert.deepEqual(F.categoryStyle(d, 'expense', 'Спорт'), { icon: 'target', color: '#00aa00' });
  const again = F.addCategory(d, 'expense', 'спорт');
  assert.equal(again.ok, true);
  assert.deepEqual(again.category, { key: 'спорт', icon: 'target', color: '#00aa00' });
  assert.deepEqual(F.listCategories(again.data, 'expense').find((c) => c.key === 'спорт'), { key: 'спорт', icon: 'target', color: '#00aa00' });
  // в списке по умолчанию для новой категории иконка и цвет из стиля, если он был
  const withIncomeStyle = F.setCategoryStyle(F.emptyData(), 'income', 'Кэшбэк', { icon: 'percent' });
  // категории «Кэшбэк» в списке нет — стиль не создаётся (ошибка category)
  assert.equal(withIncomeStyle.error, 'category');
});

test('0.7.0: стили — доходы и расходы независимы', () => {
  let d = F.addCategory(F.emptyData(), 'income', 'Продукты').data;
  d = F.setCategoryStyle(d, 'expense', 'Продукты', { icon: 'heart', color: '#111111' }).data;
  assert.deepEqual(F.categoryStyle(d, 'expense', 'Продукты'), { icon: 'heart', color: '#111111' });
  assert.deepEqual(F.categoryStyle(d, 'income', 'Продукты'), { icon: 'tag', color: null });
  d = F.setCategoryStyle(d, 'income', 'Продукты', { icon: 'wallet' }).data;
  assert.deepEqual(F.categoryStyle(d, 'expense', 'Продукты'), { icon: 'heart', color: '#111111' });
  assert.deepEqual(F.categoryStyle(d, 'income', 'Продукты'), { icon: 'wallet', color: null });
  assert.deepEqual(F.listCategories(d, 'income').find((c) => c.key === 'Продукты'), { key: 'Продукты', icon: 'wallet', color: null });
  assert.deepEqual(F.listCategories(d, 'expense').find((c) => c.key === 'Продукты'), { key: 'Продукты', icon: 'heart', color: '#111111' });
  // сброс стиля доходов не трогает расходы
  const r = F.setCategoryStyle(d, 'income', 'Продукты', { icon: null });
  assert.equal(r.data.categoryStyles.income, undefined);
  assert.deepEqual(r.data.categoryStyles.expense, { 'Продукты': { icon: 'heart', color: '#111111' } });
});

test('0.7.0: стили — экспорт/импорт только стилей и запись в бэкап', () => {
  const styled = F.setCategoryStyle(F.emptyData(), 'expense', 'Продукты', { icon: 'cart', color: '#123456' }).data;
  const exp = F.exportData(styled, 10);
  assert.deepEqual(exp.categoryStyles, { expense: { 'Продукты': { icon: 'cart', color: '#123456' } } });
  assert.equal('subcategories' in exp, false);
  assert.equal('templates' in exp, false);
  const imp = F.importData(JSON.stringify(exp));
  assert.equal(imp.ok, true);
  assert.deepEqual(imp.data.categoryStyles, exp.categoryStyles);
  assert.deepEqual(F.categoryStyle(imp.data, 'expense', 'Продукты'), { icon: 'cart', color: '#123456' });
  // битый стиль в файле не ломает импорт и не даёт мусора
  const broken = JSON.parse(JSON.stringify(exp));
  broken.categoryStyles.expense['Транспорт'] = { icon: 'nope', color: 'red' };
  const imp2 = F.importData(JSON.stringify(broken));
  assert.equal(imp2.ok, true);
  assert.deepEqual(imp2.data.categoryStyles, { expense: { 'Продукты': { icon: 'cart', color: '#123456' } } });
  // пустые стили в экспорт не попадают
  assert.equal('categoryStyles' in F.exportData(F.emptyData(), 10), false);
});

test('0.7.0: шаблоны — значения по умолчанию и id с префиксом tpl-', () => {
  const b = F.buildTemplate({ type: 'income', amount: '1000', category: ' Зарплата ', comment: '  Оклад  ', tags: ['#Работа', ' работа ', ''], subcategory: 123, accountId: 'default' }, { now: 500 });
  assert.equal(b.ok, true);
  assert.match(b.template.id, /^tpl-/);
  assert.equal(b.template.createdAt, 500);
  assert.deepEqual({ ...b.template, id: 'X' }, { id: 'X', type: 'income', amount: 100000, category: 'Зарплата', comment: 'Оклад', createdAt: 500, tags: ['Работа'] });
  assert.equal('subcategory' in b.template, false);
  assert.equal('accountId' in b.template, false);
  // createdAt можно задать отдельно, id — свой
  const b2 = F.buildTemplate({ type: 'expense', amountKopecks: 250, category: 'Продукты' }, { now: 900, createdAt: 800, id: 'tp1' });
  assert.equal(b2.template.id, 'tp1');
  assert.equal(b2.template.createdAt, 800);
  assert.equal(b2.template.amount, 250);
  // id игнорируется, если пустой
  const b3 = F.buildTemplate({ type: 'expense', amountKopecks: 250, category: 'Продукты' }, { now: 900, id: '   ' });
  assert.match(b3.template.id, /^tpl-/);
  assert.notEqual(b3.template.id, b2.template.id);
  // без opts — createdAt и id генерируются
  const b4 = F.buildTemplate({ type: 'expense', amountKopecks: 1, category: 'Продукты' });
  assert.ok(Number.isFinite(b4.template.createdAt) && b4.template.createdAt > 0);
  assert.match(b4.template.id, /^tpl-/);
});

test('0.7.0: шаблоны — amountKopecks: 0, отрицательное, дробное, сверх лимита', () => {
  const bad = [0, -1, 1.5, NaN, Infinity, F.MAX_AMOUNT_KOPECKS + 1, '100'];
  for (const amountKopecks of bad) {
    const r = F.buildTemplate({ type: 'expense', amountKopecks, category: 'Продукты' });
    assert.equal(r.ok, false, 'amountKopecks=' + String(amountKopecks));
    assert.equal(r.error, 'amount');
  }
  assert.equal(F.buildTemplate({ type: 'expense', amountKopecks: F.MAX_AMOUNT_KOPECKS, category: 'Продукты' }).ok, true);
  assert.equal(F.buildTemplate({ type: 'expense', amount: '10,999', category: 'Продукты' }).error, 'amount');
  assert.equal(F.buildTemplate({ type: 'expense', amount: '10,50', category: 'Продукты' }).template.amount, 1050);
  assert.equal(F.buildTemplate({ type: 'expense', amount: '0', category: 'Продукты' }).error, 'amount');
  assert.equal(F.buildTemplate({ type: 'expense', amount: '-10', category: 'Продукты' }).error, 'amount');
  assert.equal(F.buildTemplate(null).error, 'type');
  assert.equal(F.buildTemplate({ type: 'income', amount: '1', category: 'Зарплата' }).ok, true);
});

test('0.7.0: шаблоны — дубль с переставленными тегами и регистром, разный комментарий — разные', () => {
  const base = { type: 'expense', amount: '350,50', category: 'Продукты', subcategory: 'Молочное', comment: 'Магазин', tags: 'Еда, Дом' };
  const first = F.addTemplate(F.emptyData(), base, { now: 1, id: 'tp1' });
  assert.equal(first.ok, true);
  // те же поля в другом регистре/порядке тегов — дубль
  const dup1 = F.addTemplate(first.data, { type: 'expense', amount: '350,5', category: 'продукты', subcategory: ' молочное ', comment: ' Магазин ', tags: 'дом, еда' }, { now: 2 });
  assert.equal(dup1.ok, false);
  assert.equal(dup1.error, 'duplicate');
  // лишние пробелы внутри категории/комментария не делают шаблон другим (комментарий trim)
  const dup2 = F.addTemplate(first.data, { ...base, comment: '  Магазин  ', tags: ['ДОМ', 'еда', 'дом'] }, { now: 3 });
  assert.equal(dup2.error, 'duplicate');
  // доход вместо расхода — другой шаблон
  assert.equal(F.addTemplate(first.data, { ...base, type: 'income' }, { now: 4, id: 'tp2' }).ok, true);
  // другой комментарий (даже регистр) — другой шаблон
  assert.equal(F.addTemplate(first.data, { ...base, comment: 'магазин' }, { now: 5, id: 'tp3' }).ok, true);
  // другой счёт — другой шаблон (0.7.40: счёт должен существовать)
  const withAcc = F.addAccount(first.data, { name: 'Второй', kind: 'card', initial: '0' }, { now: 1, id: 'acc1' }).data;
  assert.equal(F.addTemplate(withAcc, { ...base, accountId: 'acc1' }, { now: 6, id: 'tp4' }).ok, true);
  // без тегов vs с тегами — разные
  assert.equal(F.addTemplate(first.data, { ...base, tags: '' }, { now: 7, id: 'tp5' }).ok, true);
});

test('0.7.0: шаблоны — дубль id отклоняется, ошибки не меняют данные', () => {
  const start = F.emptyData();
  const first = F.addTemplate(start, { type: 'expense', amount: '100', category: 'Продукты' }, { now: 1, id: 'tp1' });
  const snapshot = JSON.stringify(first.data);
  // тот же id с другими полями
  const sameId = F.addTemplate(first.data, { type: 'expense', amount: '200', category: 'Продукты' }, { now: 2, id: 'tp1' });
  assert.equal(sameId.ok, false);
  assert.equal(sameId.error, 'duplicate');
  // ошибки валидации возвращают код и не трогают исходные данные
  const bads = [
    [{ type: 'transfer', amount: '10', category: 'X' }, 'type'],
    [{ type: 'expense', amount: '0', category: 'Продукты' }, 'amount'],
    [{ type: 'expense', amount: '10', category: '' }, 'category'],
    [{ type: 'expense', amount: '10', category: 'x'.repeat(61) }, 'category'],
    [{ type: 'expense', amount: '10', category: 'Продукты', comment: 'x'.repeat(201) }, 'comment'],
    [{ type: 'expense', amount: '10', category: 'Продукты', subcategory: 'x'.repeat(41) }, 'subcategory'],
    [{ type: 'expense', amount: '10', category: 'Продукты', tags: 'x'.repeat(31) }, 'tags'],
    [{ type: 'expense', amount: '10', category: 'Продукты', accountId: 'плохой id' }, 'account']
  ];
  for (const [input, code] of bads) {
    const r = F.addTemplate(first.data, input, { now: 3 });
    assert.equal(r.ok, false, JSON.stringify(input).slice(0, 60));
    assert.equal(r.error, code);
    assert.equal(JSON.stringify(first.data), snapshot);
  }
  assert.equal(F.listTemplates(start).length, 0, 'исходные данные не изменились');
});

test('0.7.0: шаблоны — удаление сохраняет остальные и новые разделы', () => {
  let d = F.addCategory(F.emptyData(), 'expense', 'Спорт').data;
  d = F.setCategoryStyle(d, 'expense', 'Спорт', { icon: 'target', color: '#00aa00' }).data;
  d = F.addSubcategory(d, 'expense', 'Спорт', 'Бег').data;
  d = F.addTemplate(d, { type: 'expense', amount: '100', category: 'Спорт', subcategory: 'Бег' }, { now: 1, id: 'tp1' }).data;
  d = F.addTemplate(d, { type: 'income', amount: '500', category: 'Зарплата', tags: 'работа' }, { now: 2, id: 'tp2' }).data;
  let r = F.removeTemplate(d, 'tp1');
  assert.equal(r.ok, true);
  assert.equal(r.template.id, 'tp1');
  assert.deepEqual(F.listTemplates(r.data).map((t) => t.id), ['tp2']);
  assert.deepEqual(F.listSubcategories(r.data, 'expense', 'Спорт'), ['Бег']);
  assert.equal(F.categoryStyle(r.data, 'expense', 'Спорт').color, '#00aa00');
  assert.equal(F.listCategories(r.data, 'expense').some((c) => c.key === 'Спорт'), true);
  r = F.removeTemplate(r.data, 'tp2');
  assert.equal('templates' in r.data, false);
  assert.equal(F.categoryStyle(r.data, 'expense', 'Спорт').icon, 'target');
  assert.equal(F.removeTemplate(r.data, 'tp2').error, 'not_found');
  assert.equal(F.removeTemplate(r.data, '').error, 'not_found');
  assert.equal(F.removeTemplate(r.data, null).error, 'not_found');
});

test('0.7.0: шаблоны — normalizeData: битые, дубли id, порядок, лимит 30, createdAt', () => {
  const list = [
    { id: 'a', type: 'expense', amount: 100, category: 'Продукты', createdAt: 5 },
    { id: 'a', type: 'expense', amount: 200, category: 'Продукты' },
    { id: 'b', type: 'transfer', amount: 100, category: 'X' },
    { id: 'c', type: 'income', amount: 0, category: 'Зарплата' },
    { id: 'd', type: 'income', amount: 500, category: 'Зарплата', createdAt: 'вчера' },
    { type: 'expense', amount: 300, category: 'Транспорт' },
    null,
    'строка',
    { id: 'e', type: 'expense', amount: 100.5, category: 'Продукты' },
    { id: 'f', type: 'expense', amount: 100, category: 'x'.repeat(70), createdAt: 7 }
  ];
  const n = F.normalizeData({ version: 1, transactions: [], templates: list });
  assert.deepEqual(n.templates.map((t) => t.amount), [100, 500, 300, 100]);
  assert.equal(n.templates[0].id, 'a');
  assert.equal(n.templates[1].id, 'd');
  assert.equal(n.templates[1].createdAt, 0);
  assert.equal(n.templates[2].id, 'tpl-5');
  assert.equal(n.templates[3].category.length, 60);
  assert.equal(n.templates[3].createdAt, 7);
  // больше 30 — лишние отбрасываются
  const many = [];
  for (let i = 0; i < 35; i++) many.push({ id: 't' + i, type: 'expense', amount: 100 + i, category: 'Продукты' });
  const lim = F.normalizeData({ version: 1, transactions: [], templates: many });
  assert.equal(lim.templates.length, 30);
  assert.equal(lim.templates[29].id, 't29');
  assert.equal('templates' in F.normalizeData({ version: 1, transactions: [], templates: [] }), false);
  assert.equal('templates' in F.normalizeData({ version: 1, transactions: [], templates: 'битое' }), false);
});

test('0.7.0: шаблоны — терпимая чистка полей (comment, subcategory, tags, accountId)', () => {
  const n = F.normalizeData({
    version: 1,
    transactions: [],
    templates: [
      { id: 'a', type: 'expense', amount: 100, category: 'Продукты', comment: 'к'.repeat(250), subcategory: 'п'.repeat(50), tags: '#x, x, ' + 'я'.repeat(40) + ', c, d, e, f, g, h, i', accountId: 'acc-1' },
      { id: 'b', type: 'expense', amount: 100, category: 'Продукты', comment: 42, accountId: 'default' },
      { id: 'c', type: 'expense', amount: 100, category: 'Продукты', accountId: 'плохой id' },
      { id: 'd', type: 'expense', amount: 100, category: 'Продукты', accountId: 'x'.repeat(49) },
      { id: 'e', type: 'expense', amount: 100, category: 'Продукты', tags: [], subcategory: '   ', comment: '   ' }
    ]
  });
  const [a, b, c, d, e] = n.templates;
  assert.equal(a.comment.length, 200);
  assert.equal(a.subcategory.length, 40);
  assert.deepEqual(a.tags, ['x', 'я'.repeat(30), 'c', 'd', 'e', 'f', 'g', 'h']);
  // 0.7.12: счёта 'acc-1' нет в данных — висячий accountId сбрасывается на «Основной»
  assert.equal('accountId' in a, false);
  assert.equal('accountId' in b, false);
  assert.equal(b.comment, '');
  assert.equal('accountId' in c, false);
  assert.equal('accountId' in d, false);
  assert.equal('tags' in e, false);
  assert.equal('subcategory' in e, false);
  assert.equal(e.comment, '');
});

test('0.7.0: шаблоны — listTemplates возвращает копию и не мутирует данные', () => {
  const d = F.addTemplate(F.emptyData(), { type: 'expense', amount: '100', category: 'Продукты' }, { now: 1, id: 'tp1' }).data;
  const list = F.listTemplates(d);
  list.push({ id: 'fake' });
  list[0].amount = 999;
  const again = F.listTemplates(d);
  assert.equal(again.length, 1);
  assert.equal(again[0].amount, 10000);
  assert.deepEqual(F.listTemplates(null), []);
  assert.deepEqual(F.listTemplates(F.emptyData()), []);
  // исходный объект не мутирован вложенными правками
  const src = { version: 1, transactions: [], templates: [{ id: 'a', type: 'expense', amount: 100, category: 'Продукты' }] };
  const before = JSON.stringify(src);
  F.listTemplates(src);
  assert.equal(JSON.stringify(src), before);
});

test('0.7.0: шаблоны — бэкап только с шаблонами и битые шаблоны в skipped', () => {
  let d = F.emptyData();
  d = F.addTemplate(d, { type: 'expense', amount: '100', category: 'Продукты', tags: 'еда' }, { now: 1, id: 'tp1' }).data;
  d = F.addTemplate(d, { type: 'income', amount: '500', category: 'Зарплата', comment: 'Оклад', subcategory: 'Оклад' }, { now: 2, id: 'tp2' }).data;
  const exp = F.exportData(d, 50);
  assert.equal(exp.transactions.length, 0);
  assert.deepEqual(exp.templates.map((t) => t.id), ['tp1', 'tp2']);
  assert.equal('subcategories' in exp, false);
  assert.equal('categoryStyles' in exp, false);
  const imp = F.importData(JSON.stringify(exp));
  assert.equal(imp.ok, true);
  assert.equal(imp.imported, 0);
  assert.equal(imp.skipped, 0);
  assert.equal(imp.data.templates.length, 2);
  assert.deepEqual(imp.data.templates[0].tags, ['еда']);
  assert.equal(imp.data.templates[1].subcategory, 'Оклад');
  const broken = JSON.parse(JSON.stringify(exp));
  broken.templates.push({ id: 'bad1', type: 'transfer', amount: 100, category: 'X' });
  broken.templates.push({ id: 'bad2', type: 'expense', amount: -5, category: 'Продукты' });
  const imp2 = F.importData(JSON.stringify(broken));
  assert.equal(imp2.ok, true);
  assert.equal(imp2.data.templates.length, 2);
  assert.equal(imp2.skipped, 2);
  // пустые шаблоны не попадают в экспорт
  assert.equal('templates' in F.exportData(F.emptyData(), 50), false);
  // чужой формат файла по-прежнему отклоняется
  assert.equal(F.importData(JSON.stringify({ app: 'other', version: 1, transactions: [] })).error, 'format');
});

test('0.7.0: шаблоны — счёт необязателен, удаление счёта с шаблоном блокируется (0.7.12)', () => {
  let d = F.addAccount(F.emptyData(), { name: 'Карта', kind: 'card' }, { now: 1, id: 'acc1' }).data;
  d = F.addAccount(d, { name: 'Наличные 2', kind: 'cash' }, { now: 2, id: 'acc2' }).data;
  let r = F.addTemplate(d, { type: 'expense', amount: '100', category: 'Продукты', accountId: 'default' }, { now: 3, id: 'tp0' });
  assert.equal('accountId' in r.template, false);
  r = F.addTemplate(r.data, { type: 'expense', amount: '100', category: 'Продукты', accountId: 'acc1' }, { now: 4, id: 'tp1' });
  assert.equal(r.template.accountId, 'acc1');
  // счёт без шаблонов удалить можно (0.7.12: acc2 тоже занят шаблоном tp2 — проверим на отдельном счёте)
  const free = F.addAccount(r.data, { name: 'Свободный', kind: 'card' }, { now: 5, id: 'acc3' }).data;
  r = F.addTemplate(free, { type: 'expense', amount: '100', category: 'Продукты', accountId: 'acc2' }, { now: 6, id: 'tp2' });
  assert.equal(F.removeAccount(r.data, 'acc3').ok, true);
  // 0.7.12: счёт, на который ссылается шаблон, удалить нельзя — иначе шаблон молча уводил бы деньги на «Основной»
  const rm = F.removeAccount(r.data, 'acc2');
  assert.equal(rm.ok, false);
  assert.equal(rm.error, 'in_use');
  assert.deepEqual(F.listTemplates(r.data).map((t) => t.id), ['tp0', 'tp1', 'tp2']);
  assert.equal(F.listTemplates(r.data).find((t) => t.id === 'tp2').accountId, 'acc2');
  // несуществующий счёт в шаблоне из бэкапа не ошибка: шаблон сохраняется, висячий accountId сбрасывается на «Основной»
  const imp = F.importData(JSON.stringify({ app: 'fintech', version: 1, transactions: [], templates: [{ id: 'tp9', type: 'expense', amount: 100, category: 'Продукты', accountId: 'ghost' }] }));
  assert.equal(imp.ok, true);
  assert.equal('accountId' in imp.data.templates[0], false);
});

test('0.7.0: шаблоны — счета из шаблона при применении проверяются приложением (activeAccounts)', () => {
  const app = readFileSync(new URL('./app.js', import.meta.url), 'utf8');
  assert.ok(app.includes('function activeAccounts'), 'activeAccounts в app.js');
  const src = /function applyTemplate\(tpl\) \{([\s\S]*?)\n  \}/.exec(app);
  assert.ok(src, 'applyTemplate в app.js');
  assert.ok(src[1].includes('activeAccounts()'), 'шаблон проверяет активные счета');
  assert.ok(src[1].includes('M.DEFAULT_ACCOUNT_ID'), 'запасной счёт по умолчанию');
  assert.ok(src[1].includes("$('amountInput').value"), 'подставляет сумму');
  assert.ok(src[1].includes("$('tagsInput').value"), 'подставляет теги');
  assert.ok(!src[1].includes("$('dateInput').value"), 'дата остаётся сегодняшней');
});

test('0.7.0: мутаторы edit/remove бюджетов, целей, планов, регулярных и счетов сохраняют разделы', () => {
  let d = F.emptyData();
  d = F.addCategory(d, 'expense', 'Спорт').data;
  d = F.setCategoryStyle(d, 'expense', 'Спорт', { icon: 'target', color: '#00aa00' }).data;
  d = F.addSubcategory(d, 'expense', 'Спорт', 'Бег').data;
  d = F.addTemplate(d, { type: 'expense', amount: '100', category: 'Спорт', subcategory: 'Бег', tags: 'утро' }, { now: 1, id: 'tp1' }).data;
  d = F.addTransaction(d, { type: 'expense', amount: '50', category: 'Продукты', date: '2026-12-01' }, { now: 2, id: 't1' }).data;
  d = F.addRecurring(d, { type: 'expense', amount: '100', category: 'Спорт', day: 5 }, { now: 3, today: '2026-11-20', id: 'r1' }).data;
  d = F.addBudget(d, { category: 'Спорт', limit: '1000' }, { now: 4, id: 'b1' }).data;
  d = F.addGoal(d, { title: 'Копилка', target: '10000' }, { now: 5, id: 'g1' }).data;
  d = F.addAccount(d, { name: 'Карта', kind: 'card' }, { now: 6, id: 'acc1' }).data;
  d = F.addAccount(d, { name: 'Лишний', kind: 'cash' }, { now: 7, id: 'acc2' }).data;
  d = F.addPlan(d, { type: 'expense', amount: '500', category: 'Спорт', monthly: true }, { now: 8, id: 'p1' }).data;
  const check = (x, label) => {
    assert.equal(F.listTemplates(x).length, 1, label + ': шаблон');
    assert.deepEqual(F.listSubcategories(x, 'expense', 'Спорт'), ['Бег'], label + ': подкатегория');
    assert.equal(F.categoryStyle(x, 'expense', 'Спорт').color, '#00aa00', label + ': стиль');
    assert.equal(F.listCategories(x, 'expense').some((c) => c.key === 'Спорт'), true, label + ': категория');
  };
  let x = d;
  x = F.editTransaction(x, 't1', { comment: 'Правка' }, { now: 10 }).data; check(x, 'editTransaction');
  x = F.editRecurring(x, 'r1', { comment: 'Правка' }, { now: 11 }).data; check(x, 'editRecurring');
  x = F.applyRecurring(x, '2026-12-05', { now: 12 }).data; check(x, 'applyRecurring');
  x = F.editBudget(x, 'b1', { limit: '2000' }, { now: 13 }).data; check(x, 'editBudget');
  x = F.editGoal(x, 'g1', { title: 'Новая цель' }, { now: 14 }).data; check(x, 'editGoal');
  x = F.contributeGoal(x, 'g1', '100', { now: 15 }).data; check(x, 'contributeGoal');
  x = F.editPlan(x, 'p1', { amount: '600' }, { now: 16 }).data; check(x, 'editPlan');
  x = F.editAccount(x, 'acc1', { name: 'Карта 2' }, { now: 17 }).data; check(x, 'editAccount');
  x = F.removeAccount(x, 'acc2').data; check(x, 'removeAccount');
  x = F.removeBudget(x, 'b1').data; check(x, 'removeBudget');
  x = F.removeGoal(x, 'g1').data; check(x, 'removeGoal');
  x = F.removePlan(x, 'p1').data; check(x, 'removePlan');
  x = F.removeRecurring(x, 'r1').data; check(x, 'removeRecurring');
  x = F.editAccount(x, 'acc1', { archived: true }, { now: 18 }).data; check(x, 'archive');
  x = F.setMonthStart(x, 10).data; check(x, 'setMonthStart');
  x = F.setMonthStart(x, 1).data; check(x, 'setMonthStart(1)');
});

test('0.7.0: мутаторы поверх данных только с одним из новых разделов и старый бэкап без пустых ключей', () => {
  // только шаблоны → addTransaction их сохраняет, а пустых subcategories/categoryStyles не появляется
  let t = F.addTemplate(F.emptyData(), { type: 'expense', amount: '100', category: 'Продукты' }, { now: 1, id: 'tp1' }).data;
  t = F.addTransaction(t, { type: 'expense', amount: '50', category: 'Продукты', date: '2026-12-01' }, { now: 2, id: 'tx1' }).data;
  assert.equal(t.templates.length, 1);
  assert.equal('subcategories' in t, false);
  assert.equal('categoryStyles' in t, false);
  // только подкатегории → добавление стиля их сохраняет, шаблонов нет
  let s = F.addSubcategory(F.emptyData(), 'expense', 'Продукты', 'Хлеб').data;
  s = F.setCategoryStyle(s, 'expense', 'Продукты', { icon: 'cart' }).data;
  assert.deepEqual(F.listSubcategories(s, 'expense', 'Продукты'), ['Хлеб']);
  assert.equal('templates' in s, false);
  // только стили → добавление подкатегории и шаблона
  let c = F.setCategoryStyle(F.emptyData(), 'expense', 'Продукты', { icon: 'cart' }).data;
  c = F.addSubcategory(c, 'expense', 'Продукты', 'Хлеб').data;
  assert.equal(F.categoryStyle(c, 'expense', 'Продукты').icon, 'cart');
  assert.equal('templates' in c, false);
  // старый бэкап → добавляем подкатегорию: пустых разделов не появляется
  const old = F.importData(JSON.stringify({ app: 'fintech', version: 1, transactions: [{ id: 'a', type: 'expense', amount: 100, category: 'Продукты', date: '2026-12-01', comment: '', createdAt: 1 }], recurring: [] })).data;
  const oldSub = F.addSubcategory(old, 'expense', 'Продукты', 'Хлеб').data;
  assert.deepEqual(Object.keys(oldSub).sort(), ['recurring', 'subcategories', 'transactions', 'version']);
  const oldTpl = F.addTemplate(old, { type: 'expense', amount: '100', category: 'Продукты' }, { now: 1, id: 'tp1' }).data;
  assert.deepEqual(Object.keys(oldTpl).sort(), ['recurring', 'templates', 'transactions', 'version']);
  // старые транзакции остаются без новых полей
  assert.equal('tags' in oldSub.transactions[0], false);
  assert.equal('subcategory' in oldSub.transactions[0], false);
});

test('0.7.0: legacy-массив не получает новые разделы, миграция профиля видит шаблоны и стили', () => {
  const legacy = F.normalizeData([{ type: 'expense', amount: 10, category: 'Продукты', comment: 'Старое', createdAt: 1764547200000 }]);
  assert.equal(legacy.transactions.length, 1);
  for (const key of ['subcategories', 'categoryStyles', 'templates']) assert.equal(key in legacy, false);
  // профиль переносится, даже если в старом ключе только шаблоны
  const st1 = makeStorage({ [F.STORAGE_KEY]: JSON.stringify({ version: 1, transactions: [], templates: [{ id: 'tp1', type: 'expense', amount: 100, category: 'Продукты' }] }) });
  const m1 = F.migrateLegacyProfile(st1, 1000);
  assert.equal(m1.created, true);
  assert.equal(m1.profile.name, 'Основной');
  assert.equal(F.readProfileData(st1, m1.profile.id).templates.length, 1);
  assert.equal(st1.getItem(F.STORAGE_KEY), null);
  // только стили
  const st2 = makeStorage({ [F.STORAGE_KEY]: JSON.stringify({ version: 1, transactions: [], categoryStyles: { expense: { 'Продукты': { icon: 'cart' } } } }) });
  const m2 = F.migrateLegacyProfile(st2, 1000);
  assert.equal(m2.created, true);
  assert.equal(F.categoryStyle(F.readProfileData(st2, m2.profile.id), 'expense', 'Продукты').icon, 'cart');
  // только подкатегории
  const st3 = makeStorage({ [F.STORAGE_KEY]: JSON.stringify({ version: 1, transactions: [], subcategories: { expense: { 'Продукты': ['Хлеб'] } } }) });
  const m3 = F.migrateLegacyProfile(st3, 1000);
  assert.equal(m3.created, true);
  assert.deepEqual(F.listSubcategories(F.readProfileData(st3, m3.profile.id), 'expense', 'Продукты'), ['Хлеб']);
  // пустой старый ключ профиль не создаёт
  const st4 = makeStorage({ [F.STORAGE_KEY]: JSON.stringify({ version: 1, transactions: [] }) });
  assert.equal(F.migrateLegacyProfile(st4, 1000).created, false);
  // повторная миграция не срабатывает
  assert.equal(F.migrateLegacyProfile(st1, 2000).created, false);
});

test('0.7.0: профили — новые разделы у каждого профиля свои, копирование и чтение/запись', () => {
  const st = makeStorage();
  const a = F.createProfile(st, 'Личный', F.addTemplate(F.emptyData(), { type: 'expense', amount: '100', category: 'Продукты' }, { now: 1, id: 'tp1' }).data, { now: 10, id: 'p-a' });
  assert.equal(a.ok, true);
  const b = F.createProfile(st, 'Работа', F.setCategoryStyle(F.emptyData(), 'expense', 'Продукты', { icon: 'cart' }).data, { now: 20, id: 'p-b' });
  assert.equal(b.ok, true);
  assert.equal(F.readProfileData(st, 'p-a').templates.length, 1);
  assert.equal('categoryStyles' in F.readProfileData(st, 'p-a'), false);
  assert.equal(F.categoryStyle(F.readProfileData(st, 'p-b'), 'expense', 'Продукты').icon, 'cart');
  assert.equal('templates' in F.readProfileData(st, 'p-b'), false);
  // запись данных с новыми разделами сохраняет их в JSON профиля
  const withSubs = F.addSubcategory(F.readProfileData(st, 'p-a'), 'expense', 'Продукты', 'Хлеб').data;
  assert.equal(F.writeProfileData(st, 'p-a', withSubs, 30), true);
  const raw = JSON.parse(st.getItem(F.profileKey('p-a')));
  assert.deepEqual(raw.subcategories, { expense: { 'Продукты': ['Хлеб'] } });
  assert.equal(raw.templates.length, 1);
  // очистка профиля убирает и новые разделы
  assert.equal(F.clearProfileData(st, 'p-a', 40), true);
  const cleared = F.readProfileData(st, 'p-a');
  for (const key of ['subcategories', 'categoryStyles', 'templates']) assert.equal(key in cleared, false);
  assert.equal(F.readProfileData(st, 'p-b').categoryStyles.expense['Продукты'].icon, 'cart');
});

test('smoke 0.7.0: элементы UI, иконки CATEGORY_ICONS и обработчики на месте', () => {
  const base = new URL('./', import.meta.url);
  const read = (rel) => readFileSync(new URL(rel, base), 'utf8');
  const html = read('index.html');
  for (const id of [
    'tplBlock', 'tplChips', 'txSubcatBlock', 'subcatSelect', 'txTagsBlock', 'tagsInput', 'txSaveTplBtn',
    'catPanel', 'tplDialog', 'tplDialogTitle', 'tplCloseBtn', 'tplCount', 'tplList', 'tplEmpty', 'tplDoneBtn',
    'dataTemplatesBtn', 'dataTemplatesSub'
  ]) {
    assert.ok(html.includes('id="' + id + '"'), 'нет элемента #' + id);
  }
  for (const icon of F.CATEGORY_ICONS) {
    assert.ok(html.includes('id="i-' + icon + '"'), 'в index.html нет SVG-символа для иконки ' + icon);
  }
  assert.ok(html.includes('В шаблон'), 'кнопка «В шаблон»');
  assert.ok(html.includes('Шаблоны операций'), 'пункт «Шаблоны операций»');
  assert.ok(html.includes('Шаблоны'), 'блок шаблонов в форме операции');
  assert.ok(html.includes('Подкатегория'), 'поле подкатегории');
  assert.ok(html.includes('maxlength="300"'), 'ограничение длины поля тегов');
  assert.ok(html.includes('Через запятую, до 8'), 'подсказка про теги в форме');
  assert.ok(html.includes('Шаблонов пока нет'), 'пустое состояние диалога шаблонов');
  const app = read('app.js');
  for (const needle of [
    'M.listTemplates', 'M.addTemplate', 'M.removeTemplate', 'M.listSubcategories',
    'M.addSubcategory', 'M.removeSubcategory', 'M.setCategoryStyle', 'M.MAX_TAGS', 'M.CATEGORY_ICONS',
    'function renderTplChips', 'function renderSubcatBlock', 'function applyTemplate', 'function saveTemplateFromForm',
    'function renderTplManager', 'function openTplDialog', 'function deleteTemplateById',
    'function toggleCatPanel', 'function buildCatPanel', 'function applyCategoryStyle', 'function removeCatSub',
    'Без подкатегории', 'Шаблон сохранён', 'Шаблон применён', 'Подкатегории расходов'
  ]) {
    assert.ok(app.includes(needle), 'в app.js нет ' + needle);
  }
  assert.ok(app.includes('Шаблоны операций'), 'пункт в «Данных» обновляется из app.js');
  assert.ok(app.includes('dataTemplatesBtn'), 'обработчик пункта шаблонов');
  assert.ok(app.includes('tplDialog'), 'диалог шаблонов в списке закрытия по фону');
  // в CSS есть стили новых блоков
  const css = read('styles.css');
  for (const cls of ['.cat-panel', '.cat-icon-grid', '.cat-icon-btn', '.cat-palette', '.cat-color-btn', '.cat-color-auto', '.cat-sub-chips', '.cat-sub-chip', '.cat-sub-del', '.tpl-list', '.tpl-item', '.tpl-title', '.tpl-sub', '.tpl-del', '.tpl-chip', '.report-subcats', '.report-subcat-list']) {
    assert.ok(css.includes(cls), 'в styles.css нет ' + cls);
  }
  // Версия 0.7.0 во всех подписях и в PWA-оболочке
  assert.ok(html.includes('FinTech 0.7.74'), 'версия в футере');
  assert.ok(html.includes('Версия 0.7.74'), 'версия в диалоге данных');
  assert.ok(read('README.md').includes('Версия: 0.7.74'), 'версия в README');
  assert.equal(JSON.parse(read('manifest.json')).version, '0.7.74');
  assert.match(read('sw.js'), /const CACHE_NAME = 'fintech-v0\.7\.74';/);
});

// ============================ 0.7.0: регрессии и исправления ============================

test('0.7.0: частичный патч стиля при ключе в другом регистре сохраняет второе поле', () => {
  const d = F.normalizeData({ version: 1, transactions: [], categoryStyles: { expense: { 'продукты': { color: '#112233', icon: 'book' } } } });
  assert.deepEqual(F.categoryStyle(d, 'expense', 'Продукты'), { icon: 'book', color: '#112233' });
  // патч только иконки сохраняет цвет и переводит ключ к написанию из списка категорий
  let r = F.setCategoryStyle(d, 'expense', 'Продукты', { icon: 'car' });
  assert.equal(r.ok, true);
  assert.deepEqual(r.style, { icon: 'car', color: '#112233' });
  assert.deepEqual(r.data.categoryStyles, { expense: { 'Продукты': { icon: 'car', color: '#112233' } } });
  // патч только цвета сохраняет иконку
  r = F.setCategoryStyle(d, 'expense', 'Продукты', { color: '#445566' });
  assert.deepEqual(r.style, { icon: 'book', color: '#445566' });
  assert.deepEqual(r.data.categoryStyles, { expense: { 'Продукты': { icon: 'book', color: '#445566' } } });
  // сброс иконки оставляет цвет
  r = F.setCategoryStyle(d, 'expense', 'Продукты', { icon: null });
  assert.deepEqual(r.style, { icon: 'bag', color: '#112233' });
  assert.deepEqual(r.data.categoryStyles.expense['Продукты'], { color: '#112233' });
  // сброс обоих полей удаляет запись и раздел
  r = F.setCategoryStyle(d, 'expense', 'Продукты', { icon: null, color: null });
  assert.equal('categoryStyles' in r.data, false);
  // ключ в другом регистре у своей категории
  let c = F.addCategory(F.emptyData(), 'expense', 'Спорт').data;
  c = F.normalizeData({ ...c, categoryStyles: { expense: { 'спорт': { icon: 'target' } } } });
  r = F.setCategoryStyle(c, 'expense', 'Спорт', { color: '#00AA00' });
  assert.deepEqual(r.style, { icon: 'target', color: '#00aa00' });
  assert.deepEqual(r.data.categoryStyles.expense['Спорт'], { icon: 'target', color: '#00aa00' });
});

test('0.7.0: перевод игнорирует невалидные теги при создании и правке', () => {
  const bad = Array.from({ length: 9 }, (_, i) => 't' + i).join(',');
  const long = 'x'.repeat(31);
  let d = F.addAccount(F.emptyData(), { name: 'Карта', kind: 'card' }, { now: 1, id: 'acc1' }).data;
  let r = F.buildTransaction({ type: 'transfer', amount: '100', date: '2026-12-01', toAccountId: 'acc1', tags: bad }, { now: 1, id: 'tr1' });
  assert.equal(r.ok, true);
  assert.equal('tags' in r.tx, false);
  r = F.addTransaction(d, { type: 'transfer', amount: '100', date: '2026-12-01', toAccountId: 'acc1', tags: long }, { now: 2, id: 'tr2' });
  assert.equal(r.ok, true);
  assert.equal('tags' in r.tx, false);
  let e = F.editTransaction(r.data, 'tr2', { tags: bad }, { now: 3 });
  assert.equal(e.ok, true);
  assert.equal('tags' in e.tx, false);
  e = F.editTransaction(r.data, 'tr2', { tags: long, comment: 'Перевод' }, { now: 4 });
  assert.equal(e.ok, true);
  assert.equal(e.tx.comment, 'Перевод');
  assert.equal('tags' in e.tx, false);
  // у дохода/расхода строгая проверка тегов осталась
  assert.equal(F.buildTransaction({ type: 'expense', amount: '10', category: 'Продукты', date: '2026-12-01', tags: bad }).error, 'tags');
  assert.equal(F.buildTransaction({ type: 'expense', amount: '10', category: 'Продукты', date: '2026-12-01', tags: long }).error, 'tags');
  // нормализация/импорт перевода с невалидными тегами тоже проходит без ошибки
  const n = F.normalizeData({ version: 1, transactions: [{ id: 'tr', type: 'transfer', amount: 100, category: '', date: '2026-12-01', comment: '', createdAt: 1, toAccountId: 'acc1', tags: bad }], accounts: [{ id: 'acc1', name: 'Карта', kind: 'card' }] });
  assert.equal(n.transactions.length, 1);
  assert.equal('tags' in n.transactions[0], false);
});

test('0.7.0: фильтр tag с пробелом после # находит тег', () => {
  const d = F.normalizeData({ version: 1, transactions: [F.buildTransaction({ type: 'expense', amount: '100', date: '2026-12-01', category: 'Продукты', tags: '#еда, дом' }, { now: 1, id: 'a' }).tx] });
  const ids = (tag) => F.listTransactions(d, { tag }).map((t) => t.id);
  assert.deepEqual(ids('# еда'), ['a']);
  assert.deepEqual(ids(' #  еда '), ['a']);
  assert.deepEqual(ids('## ЕДА'), ['a']);
  assert.deepEqual(ids(' # дом'), ['a']);
  assert.deepEqual(ids('#'), ['a']);
  assert.deepEqual(ids('# нет'), []);
  assert.deepEqual(ids(' еда '), ['a']);
});

test('0.7.0: подкатегории категорий «__proto__» и «constructor» сохраняются', () => {
  for (const name of ['__proto__', 'constructor']) {
    let d = F.addCategory(F.emptyData(), 'expense', name);
    assert.equal(d.ok, true, name + ': addCategory');
    d = d.data;
    assert.equal(F.listCategories(d, 'expense').some((c) => c.key === name), true, name + ': в списке категорий');
    let s = F.addSubcategory(d, 'expense', name, 'Мясо');
    assert.equal(s.ok, true, name + ': addSubcategory');
    assert.deepEqual(F.listSubcategories(s.data, 'expense', name), ['Мясо'], name + ': listSubcategories');
    s = F.addSubcategory(s.data, 'expense', name, 'Овощи');
    assert.deepEqual(F.listSubcategories(s.data, 'expense', name), ['Мясо', 'Овощи'], name + ': порядок');
    assert.equal(F.addSubcategory(s.data, 'expense', name, 'мясо').error, 'duplicate', name + ': дубль без регистра');
    const rm = F.removeSubcategory(s.data, 'expense', name, 'мясо');
    assert.equal(rm.ok, true, name + ': removeSubcategory');
    assert.equal(rm.removed, 'Мясо');
    assert.deepEqual(F.listSubcategories(rm.data, 'expense', name), ['Овощи']);
    // экспорт/импорт через JSON сохраняют ключ и подкатегорию
    const exp = F.exportData(rm.data, 10);
    assert.ok(Object.prototype.hasOwnProperty.call(exp.subcategories.expense, name), name + ': ключ в экспорте');
    const json = JSON.stringify(exp);
    const imp = F.importData(json);
    assert.equal(imp.ok, true);
    assert.deepEqual(F.listSubcategories(imp.data, 'expense', name), ['Овощи'], name + ': после импорта');
    // next-операция с такой категорией и подкатегорией переживает бэкап
    const txData = F.addTransaction(imp.data, { type: 'expense', amount: '10', category: name, subcategory: 'Овощи', date: '2026-12-01' }, { now: 20, id: 't1' }).data;
    const imp2 = F.importData(JSON.stringify(F.exportData(txData, 30)));
    assert.equal(imp2.data.transactions[0].category, name);
    assert.equal(imp2.data.transactions[0].subcategory, 'Овощи');
  }
  // прототип не загрязнён
  assert.equal(({}).polluted, undefined);
  assert.equal(Object.prototype.polluted, undefined);
  assert.equal(typeof ({}).icon, 'undefined');
});

test('0.7.0: стиль категорий «__proto__» и «constructor» сохраняется без порчи прототипа', () => {
  for (const name of ['__proto__', 'constructor']) {
    let d = F.addCategory(F.emptyData(), 'expense', name).data;
    let r = F.setCategoryStyle(d, 'expense', name, { icon: 'car', color: '#112233' });
    assert.equal(r.ok, true, name + ': setCategoryStyle');
    assert.deepEqual(r.style, { icon: 'car', color: '#112233' }, name + ': style');
    assert.deepEqual(F.categoryStyle(r.data, 'expense', name), { icon: 'car', color: '#112233' }, name + ': categoryStyle');
    assert.deepEqual(F.listCategories(r.data, 'expense').find((c) => c.key === name), { key: name, icon: 'car', color: '#112233' }, name + ': listCategories');
    const json = JSON.stringify(F.exportData(r.data, 10));
    const imp = F.importData(json);
    assert.deepEqual(F.categoryStyle(imp.data, 'expense', name), { icon: 'car', color: '#112233' }, name + ': после импорта');
    // частичный патч и сброс
    const r2 = F.setCategoryStyle(imp.data, 'expense', name, { color: '#445566' });
    assert.deepEqual(r2.style, { icon: 'car', color: '#445566' }, name + ': частичный патч');
    const r3 = F.setCategoryStyle(r2.data, 'expense', name, { icon: null, color: null });
    assert.equal('categoryStyles' in r3.data, false, name + ': сброс');
    assert.deepEqual(F.categoryStyle(r3.data, 'expense', name), { icon: 'tag', color: null });
  }
  assert.equal(Object.prototype.icon, undefined);
  assert.equal(({}).icon, undefined);
  // normalizeData с JSON-разобранным разделом (собственный ключ __proto__)
  const raw = JSON.parse('{"version":1,"transactions":[],"categoryStyles":{"expense":{"__proto__":{"icon":"heart","color":"#AABBCC"}}},"subcategories":{"expense":{"__proto__":["A","B"]}}}');
  const n = F.normalizeData(raw);
  assert.deepEqual(F.categoryStyle(n, 'expense', '__proto__'), { icon: 'heart', color: '#aabbcc' });
  assert.deepEqual(F.listSubcategories(n, 'expense', '__proto__'), ['A', 'B']);
  assert.equal(Object.prototype.icon, undefined);
});

test('0.7.0: syncOpenCatForms не сбрасывает подкатегорию при существующей категории', () => {
  const app = readFileSync(new URL('./app.js', import.meta.url), 'utf8');
  const fn = /function syncOpenCatForms\(\) \{([\s\S]*?)\n  \}/.exec(app);
  assert.ok(fn, 'syncOpenCatForms в app.js');
  const txBlock = fn[1].slice(0, fn[1].indexOf("if ($('recDialog').open)"));
  assert.equal((txBlock.match(/state\.formSubcategory\s*=/g) || []).length, 1, 'подкатегория сбрасывается только при смене категории');
  assert.ok(txBlock.includes("state.formSubcategory = '';"), 'сброс при исчезнувшей категории остался');
  assert.ok(!txBlock.includes('else if (state.formSubcategory)'), 'нет сброса по отсутствию в списке (удалённая подкатегория при правке)');
  // renderSubcatBlock умеет показать удалённую подкатегорию выбранной
  assert.ok(app.includes('if (curVal && list.indexOf(curVal) === -1) {'));
  assert.ok(app.includes('block.hidden = isTransfer || (!list.length && !curVal);'));
});

test('0.7.0: renderAll считает непустым профиль с шаблонами/стилями/подкатегориями/настройками', () => {
  const app = readFileSync(new URL('./app.js', import.meta.url), 'utf8');
  const fn = /function renderAll\(\) \{([\s\S]*?)\n  \}/.exec(app);
  assert.ok(fn, 'renderAll в app.js');
  const head = fn[1].slice(0, fn[1].indexOf("$('welcome').hidden = hasAny"));
  for (const needle of ['state.data.templates', 'state.data.categories', 'state.data.subcategories', 'state.data.categoryStyles', 'monthStartValue()']) {
    assert.ok(head.includes(needle), 'renderAll.hasAny без ' + needle);
  }
  // «Данные» считают профиль пустым по тем же разделам
  const data = /function updateDataDialog\(\) \{([\s\S]*?)\n  \}/.exec(app);
  assert.ok(data, 'updateDataDialog в app.js');
  assert.ok(data[1].includes('const empty = n === 0 && rn === 0 && bn === 0 && gn === 0 && dn === 0 && !hasCats && !hasSubs && !hasStyles'));
  assert.ok(data[1].includes('tn === 0 && an === 0 && pn === 0 && !hasSettings'));
});

test('0.7.0: подтверждение импорта называет подкатегории и оформление', () => {
  const app = readFileSync(new URL('./app.js', import.meta.url), 'utf8');
  const fn = /async function handleImportFile\(\) \{([\s\S]*?)\n  \}\n/.exec(app);
  assert.ok(fn, 'handleImportFile в app.js');
  const body = fn[1];
  const matches = body.match(/подкатегории и оформление/g) || [];
  assert.ok(matches.length >= 2, 'новые разделы в обеих частях подтверждения');
  assert.ok(body.includes('curHasCatExtras ?'), 'текущие подкатегории/оформление');
  assert.ok(body.includes('hasCatExtras ?'), 'подкатегории/оформление из файла');
});

test('0.7.0: мобильные размеры новых элементов категорий и периода не меньше 44 px', () => {
  const css = readFileSync(new URL('./styles.css', import.meta.url), 'utf8');
  const blocks = [...css.matchAll(/@media \(max-width: 640px\) \{([\s\S]*?)\n\}/g)].map((m) => m[1]);
  const m = blocks.find((b) => b.includes('.cat-color-btn'));
  assert.ok(m, 'мобильный блок панели категорий в styles.css');
  assert.match(m, /\.segmented button \{ min-height: 44px; min-width: 44px; \}/);
  assert.match(m, /\.cat-icon-grid \{ grid-template-columns: repeat\(auto-fill, minmax\(44px, 1fr\)\); \}/);
  assert.match(m, /\.cat-color-btn \{[\s\S]*?width: 44px;[\s\S]*?height: 44px;[\s\S]*?background-clip: content-box;/);
  assert.match(m, /\.cat-color-auto \{ min-height: 44px;/);
  assert.match(m, /\.cat-style-reset \{ min-height: 44px; \}/);
  assert.match(m, /\.cat-sub-chip \{ min-height: 44px;/);
  assert.match(m, /\.cat-sub-del \{ width: 44px; height: 44px; \}/);
  // визуальный кружок палитры остаётся 28 px: 44 − 2×8
  assert.match(css, /\.cat-color-btn \{\n  width: 28px;\n  height: 28px;/);
});

test('0.7.0: статические сторожевые тесты UI/SW (фокус, шаблоны, список, отчёт, счётчики, офлайн)', () => {
  const base = new URL('./', import.meta.url);
  const app = readFileSync(new URL('./app.js', base), 'utf8');
  const sw = readFileSync(new URL('./sw.js', base), 'utf8');
  // Фокус при ошибке тегов
  assert.ok(app.includes("if (code === 'tags') { $('tagsInput').focus(); return; }"));
  // Объявления функций — по границе слова, а не по префиксу
  for (const fn of ['renderTplChips', 'renderSubcatBlock', 'applyTemplate', 'saveTemplateFromForm', 'renderTplManager', 'openTplDialog', 'deleteTemplateById', 'toggleCatPanel', 'buildCatPanel', 'applyCategoryStyle', 'removeCatSub']) {
    assert.match(app, new RegExp('\\bfunction ' + fn + '\\('), fn + ' в app.js');
  }
  // Применение шаблона: теги, только активный счёт, дата не меняется
  const apply = /function applyTemplate\(tpl\) \{([\s\S]*?)\n  \}/.exec(app);
  assert.ok(apply, 'applyTemplate в app.js');
  assert.ok(apply[1].includes("$('tagsInput').value = (tpl.tags || []).join(', ');"), 'подстановка тегов');
  assert.ok(apply[1].includes('active.some(function (a) { return a.id === tpl.accountId; })'), 'проверка активного счёта');
  assert.ok(apply[1].includes("const def = active.find(function (a) { return a.id === M.DEFAULT_ACCOUNT_ID; });"), 'запасной счёт по умолчанию');
  assert.ok(!apply[1].includes("$('dateInput').value"), 'дата остаётся сегодняшней');
  // Список: подкатегория в заголовке и #теги в подстроке
  assert.ok(app.includes("titleText = t.category + (t.subcategory ? ' · ' + t.subcategory : '');"));
  assert.ok(app.includes("const tagText = (t.tags || []).map(function (x) { return '#' + x; }).join(' ');"));
  assert.ok(app.includes('if (tagText) parts.push(tagText);'));
  // Отчёт: блок подкатегорий
  assert.ok(app.includes("subHead.textContent = 'Подкатегории расходов';"));
  assert.ok(app.includes("block.className = 'report-subcats';"));
  // Счётчики шаблонов
  assert.ok(app.includes("'Шаблонов: ' + list.length + ' из ' + M.MAX_TEMPLATES"));
  assert.ok(app.includes("'Шаблонов: ' + tn + ' из ' + M.MAX_TEMPLATES"));
  assert.ok(app.includes("if (tn) parts.push('шаблонов: ' + tn);"));
  assert.ok(app.includes("if (tn) extras.push('шаблонов: ' + tn);"));
  assert.ok(app.includes("'шаблоны операций (' + tn + ')'"));
  // Форма: теги и «В шаблон» скрыты у перевода
  assert.ok(app.includes("$('txTagsBlock').hidden = isTransfer;"));
  assert.ok(app.includes("$('txSaveTplBtn').hidden = isTransfer || isSplit;"));
  // Сообщение дубля шаблона
  assert.ok(app.includes("if (code === 'duplicate') return 'Такой шаблон уже есть.';"));
  // catStyle читает только собственные свойства (имена вроде __proto__/constructor)
  assert.ok(app.includes('Object.prototype.hasOwnProperty.call(map, category)'));
  // Service worker: офлайн-фолбэк навигации и cache-first статики
  assert.ok(sw.includes("if (req.mode === 'navigate')"));
  assert.ok(sw.includes(".catch(() => caches.match('./index.html'))"));
  assert.ok(sw.includes('if (cached) return cached;'));
  assert.ok(sw.includes('caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));'));
});

// ============================ 0.7.1: валюты и курсы ============================

const USD_RATE = 8197260000; // 81,9726 ₽ за 1 USD (курс × 1e8)
const SAMPLE_CBR_XML = '<?xml version="1.0" encoding="windows-1251"?><ValCurs Date="29.12.2026" name="Foreign Currency Market">' +
  '<Valute ID="R01010"><NumCode>036</NumCode><CharCode>AUD</CharCode><Nominal>1</Nominal><Name>Австралийский доллар</Name><Value>53,4379</Value><VunitRate>53,4379</VunitRate></Valute>' +
  '<Valute ID="R01235"><NumCode>840</NumCode><CharCode>USD</CharCode><Nominal>1</Nominal><Name>Доллар США</Name><Value>81,9726</Value><VunitRate>81,9726</VunitRate></Valute>' +
  '<Valute ID="R01335"><NumCode>398</NumCode><CharCode>KZT</CharCode><Nominal>100</Nominal><Name>Тенге</Name><Value>17,9477</Value><VunitRate>0,179477</VunitRate></Valute>' +
  '<Valute ID="R01239"><NumCode>978</NumCode><CharCode>EUR</CharCode><Nominal>1</Nominal><Name>Евро</Name><Value>87,6697</Value><VunitRate>87,6697</VunitRate></Valute>' +
  '<Valute ID="R01720"><NumCode>980</NumCode><CharCode>UAH</CharCode><Nominal>10</Nominal><Name>Гривен</Name><Value>18,2891</Value><VunitRate>1,82891</VunitRate></Valute>' +
  '<Valute ID="R01775"><NumCode>860</NumCode><CharCode>UZS</CharCode><Nominal>10000</Nominal><Name>Узбекских сумов</Name><Value>67,2090</Value><VunitRate>0,0067209</VunitRate></Valute>' +
  '<Valute ID="R01239X"><NumCode>960</NumCode><CharCode>XDR</CharCode><Nominal>1</Nominal><Name>СДР</Name><Value>108,9154</Value><VunitRate>108,9154</VunitRate></Valute>' +
  '</ValCurs>';

test('0.7.1: convertFx — пересчёт копеек валюты в рубли, округление и границы', () => {
  assert.equal(F.convertFx(10000, USD_RATE), 819726); // 100,00 USD × 81,9726 = 8197,26 ₽
  assert.equal(F.convertFx(1, 8197260000), 82); // 0,01 USD → 0,82 ₽ (81,97 → 82 копейки)
  assert.equal(F.convertFx(3, 50000000), 2); // 3 коп. × 0,5 = 1,5 → 2 (половина вверх)
  assert.equal(F.convertFx(1, 50000000), 1); // 0,5 → 1
  assert.equal(F.convertFx(1, 49999999), 0); // 0,4999… → 0
  assert.equal(F.convertFx(0, USD_RATE), 0);
  assert.equal(F.convertFx(-1, USD_RATE), null);
  assert.equal(F.convertFx(1.5, USD_RATE), null);
  assert.equal(F.convertFx(100, 0), null);
  assert.equal(F.convertFx(100, -5), null);
  assert.equal(F.convertFx(100, 1.5), null);
  assert.equal(F.convertFx(100, F.MAX_RATE + 1), null);
  assert.equal(F.convertFx('100', USD_RATE), null);
  // крупные суммы: BigInt не теряет точность; больше MAX_AMOUNT_KOPECKS — null
  assert.equal(F.convertFx(F.MAX_AMOUNT_KOPECKS, F.RATE_SCALE), F.MAX_AMOUNT_KOPECKS);
  assert.equal(F.convertFx(F.MAX_AMOUNT_KOPECKS, F.RATE_SCALE * 2), null);
  assert.equal(F.convertFx(F.MAX_AMOUNT_KOPECKS, 8197260000), null);
});

test('0.7.1: parseRateInput — строка/число, запятая, пробелы, 8 знаков и границы', () => {
  assert.deepEqual(F.parseRateInput('81,9726'), { ok: true, rate: 8197260000 });
  assert.deepEqual(F.parseRateInput('81.9726'), { ok: true, rate: 8197260000 });
  assert.deepEqual(F.parseRateInput(' 1 000,5 '), { ok: true, rate: 100050000000 });
  assert.deepEqual(F.parseRateInput('0,00003989'), { ok: true, rate: 3989 });
  assert.deepEqual(F.parseRateInput('100'), { ok: true, rate: 10000000000 });
  assert.deepEqual(F.parseRateInput(81.9726), { ok: true, rate: 8197260000 });
  assert.deepEqual(F.parseRateInput(0.00003989), { ok: true, rate: 3989 });
  assert.deepEqual(F.parseRateInput(1e-7), { ok: true, rate: 10 });
  assert.deepEqual(F.parseRateInput('10000000'), { ok: true, rate: F.MAX_RATE });
  assert.deepEqual(F.parseRateInput('6500000'), { ok: true, rate: 650000000000000 });
  assert.deepEqual(F.parseRateInput('81,972'), { ok: true, rate: 8197200000 });
  for (const bad of ['', '  ', '0', '0,0', '-1', '81,972612345', '81,9726,1', 'abc', '1e5', '10000000,00000001', '10000001', 0, -1, NaN, Infinity, null, undefined, {}, [], true]) {
    const r = F.parseRateInput(bad);
    assert.equal(r.ok, false, 'должно быть ошибкой: ' + JSON.stringify(bad));
    assert.equal(r.error, 'rate');
  }
  // formatRate: обратное преобразование и аккуратность
  assert.equal(F.formatRate(8197260000), '81,9726');
  assert.equal(F.formatRate(3989), '0,00003989');
  assert.equal(F.formatRate(10000000000), '100');
  assert.equal(F.formatRate(100050000000), '1000,5');
  assert.equal(F.formatRate(1), '0,00000001');
  assert.equal(F.formatRate(0), '');
  assert.equal(F.formatRate(-1), '');
  assert.equal(F.formatRate(1.5), '');
  for (const r of [USD_RATE, 3989, 1, 10000000000, F.MAX_RATE]) {
    assert.equal(F.parseRateInput(F.formatRate(r)).rate, r);
  }
});

test('0.7.1: formatForeign — рубли и валюта', () => {
  assert.equal(F.formatForeign(819726, 'RUB'), '8 197,26 ₽');
  assert.equal(F.formatForeign(819726, ''), '8 197,26 ₽');
  assert.equal(F.formatForeign(10000, 'USD'), '100,00 USD');
  assert.equal(F.formatForeign(-10000, 'USD'), '-100,00 USD');
  assert.equal(F.formatForeign(10000, 'usd'), '100,00 USD');
});

test('0.7.1: CBR_CURRENCIES — 54 валюты с RUB, без XDR, коды и имена на месте', () => {
  assert.equal(F.BASE_CURRENCY, 'RUB');
  assert.equal(F.CBR_CURRENCIES.length, 54);
  const codes = F.CBR_CURRENCIES.map((c) => c.code);
  assert.equal(new Set(codes).size, 54, 'коды без дублей');
  assert.equal(codes[0], 'RUB');
  assert.equal(codes.includes('XDR'), false, 'XDR не валюта счёта');
  for (const c of F.CBR_CURRENCIES) {
    assert.match(c.code, /^[A-Z]{3}$/);
    assert.ok(typeof c.name === 'string' && c.name.length >= 3, 'имя ' + c.code);
  }
  for (const code of ['USD', 'EUR', 'CNY', 'GBP', 'JPY', 'CHF', 'TRY', 'KZT', 'BYN', 'UAH', 'AMD', 'GEL', 'AED', 'KRW', 'IRR', 'VND']) {
    assert.equal(F.isKnownCurrency(code), true, code);
  }
  assert.equal(F.isKnownCurrency('RUB'), true);
  assert.equal(F.isKnownCurrency('XDR'), false);
  assert.equal(F.isKnownCurrency('XYZ'), false);
  assert.equal(F.isKnownCurrency('usd'), false);
  assert.equal(F.isKnownCurrency(''), false);
  assert.equal(F.isKnownCurrency(null), false);
  assert.equal(F.currencyName('USD'), 'Доллар США');
  assert.equal(F.currencyName('usd'), 'Доллар США');
  assert.equal(F.currencyName('RUB'), 'Российский рубль');
  assert.equal(F.currencyName('XYZ'), 'XYZ');
  assert.equal(F.currencyName(''), '');
  assert.equal(F.currencyName(null), '');
});

test('0.7.1: parseCbrRates — разбор XML ЦБ РФ: Nominal, запятая, дата, мусор', () => {
  const r = F.parseCbrRates(SAMPLE_CBR_XML);
  assert.equal(r.ok, true);
  assert.equal(r.date, '2026-12-29');
  assert.equal(r.count, 7);
  assert.equal(r.rates.USD, 8197260000);
  assert.equal(r.rates.EUR, 8766970000);
  assert.equal(r.rates.AUD, 5343790000);
  assert.equal(r.rates.KZT, 17947700); // 17,9477 за 100 тенге → 0,179477 за 1 → ×1e8
  assert.equal(r.rates.UAH, 182891000); // 18,2891 за 10 гривен → 1,82891
  assert.equal(r.rates.UZS, 672090); // 67,2090 за 10 000 сумов → 0,0067209 ×1e8
  assert.equal(r.rates.XDR, 10891540000); // XDR разбирается, но отфильтруется нормализацией
  // пустое/битое
  for (const bad of ['', '   ', null, undefined, 42, '<html></html>', '<ValCurs Date="29.12.2026"></ValCurs>', '<ValCurs Date="29.12.2026"><Valute><CharCode>USD</CharCode></Valute></ValCurs>']) {
    const e = F.parseCbrRates(bad);
    assert.equal(e.ok, false, 'должно быть ошибкой: ' + String(bad));
    assert.ok(e.error === 'empty' || e.error === 'format');
  }
  // дата невалидна/отсутствует → date: '' (курсы разбираются)
  const noDate = F.parseCbrRates('<ValCurs><Valute><CharCode>USD</CharCode><Nominal>1</Nominal><Value>81,9726</Value></Valute></ValCurs>');
  assert.equal(noDate.ok, true);
  assert.equal(noDate.date, '');
  assert.equal(noDate.rates.USD, 8197260000);
  // пробелы в Value, атрибуты в другом порядке, дубль кода — первый
  const odd = F.parseCbrRates('<ValCurs name="x" Date="01.02.2026"><Valute ID="1"><Value> 1 234,5678 </Value><Nominal>1</Nominal><CharCode>USD</CharCode></Valute><Valute><CharCode>USD</CharCode><Nominal>1</Nominal><Value>99,0000</Value></Valute></ValCurs>');
  assert.equal(odd.ok, true);
  assert.equal(odd.rates.USD, 123456780000);
  assert.equal(odd.count, 1);
  // Nominal 0/мусор и кривое значение пропускаются; только RUB → ошибка
  const rubOnly = F.parseCbrRates('<ValCurs Date="01.02.2026"><Valute><CharCode>RUB</CharCode><Nominal>1</Nominal><Value>1,0000</Value></Valute><Valute><CharCode>USD</CharCode><Nominal>0</Nominal><Value>1,0000</Value></Valute><Valute><CharCode>EUR</CharCode><Nominal>1</Nominal><Value>abc</Value></Valute></ValCurs>');
  assert.equal(rubOnly.ok, false);
  assert.equal(rubOnly.error, 'format');
});

test('0.7.1: normalizeRates / applyCbrRates — только известные валюты, чистая структура', () => {
  const parsed = F.parseCbrRates(SAMPLE_CBR_XML);
  const applied = F.applyCbrRates(parsed, { now: 1000 });
  assert.equal(applied.ok, true);
  const r = applied.rates;
  assert.deepEqual(r, {
    version: 1, base: 'RUB', source: 'cbr', date: '2026-12-29', fetchedAt: 1000, cbrFetchedAt: 1000,
    rates: { AUD: 5343790000, USD: 8197260000, KZT: 17947700, EUR: 8766970000, UAH: 182891000, UZS: 672090 }
  });
  assert.equal(F.applyCbrRates({ ok: false }, {}).error, 'format');
  assert.equal(F.applyCbrRates(null).ok, false);
  // после нормализации остаётся только RUB/XDR → empty
  const empty = F.applyCbrRates({ ok: true, date: '', rates: { XDR: 100, RUB: 100 } }, { now: 1 });
  assert.equal(empty.ok, false);
  assert.equal(empty.error, 'empty');

  // normalizeRates: терпимость и чистка
  const n = F.normalizeRates({
    version: 9, base: 'RUB', source: 'чужое', date: '2026-13-40', fetchedAt: -5,
    rates: { usd: USD_RATE, ' EUR ': 8766970000, RUB: 100000000, XDR: 100, XXX: 5, GBP: 0, CNY: -1, JPY: 1.5, CHF: '100', KZT: F.MAX_RATE + 1, AUD: 5343790000 }
  });
  assert.deepEqual(n, {
    version: 1, base: 'RUB', source: 'manual', date: '', fetchedAt: 0,
    rates: { USD: USD_RATE, EUR: 8766970000, AUD: 5343790000 }
  });
  assert.equal(F.normalizeRates({ base: 'USD', rates: { USD: USD_RATE } }), null);
  assert.equal(F.normalizeRates({ rates: {} }), null);
  assert.equal(F.normalizeRates({ rates: [] }), null);
  assert.equal(F.normalizeRates({ rates: 'x' }), null);
  assert.equal(F.normalizeRates(null), null);
  assert.equal(F.normalizeRates('x'), null);
});

test('0.7.1: setManualRate — добавить/заменить курс, остальные сохраняются, дата/источник', () => {
  let r = F.setManualRate(null, 'usd', '81,9726', { now: Date.UTC(2026, 11, 28, 12, 0, 0) });
  assert.equal(r.ok, true);
  assert.equal(r.code, 'USD');
  assert.equal(r.rate, USD_RATE);
  assert.equal(r.rates.source, 'manual');
  assert.equal(r.rates.fetchedAt, Date.UTC(2026, 11, 28, 12, 0, 0));
  assert.match(r.rates.date, /^2026-12-2[89]$/); // локальная дата дня
  assert.deepEqual(r.rates.rates, { USD: USD_RATE });
  r = F.setManualRate(r.rates, 'EUR', 87.6697, { now: 2000 });
  assert.deepEqual(r.rates.rates, { USD: USD_RATE, EUR: 8766970000 });
  r = F.setManualRate(r.rates, 'USD', '90,5', { now: 3000 });
  assert.equal(r.rates.rates.USD, 9050000000);
  assert.equal(r.rates.rates.EUR, 8766970000);
  // исходный объект не мутирован
  const before = { version: 1, base: 'RUB', source: 'cbr', date: '2026-12-29', fetchedAt: 1, rates: { USD: 100 } };
  const snap = JSON.stringify(before);
  F.setManualRate(before, 'EUR', '1', { now: 1 });
  assert.equal(JSON.stringify(before), snap);
  // ошибки
  assert.equal(F.setManualRate(null, 'RUB', '1').error, 'currency');
  assert.equal(F.setManualRate(null, 'XDR', '1').error, 'currency');
  assert.equal(F.setManualRate(null, 'XYZ', '1').error, 'currency');
  assert.equal(F.setManualRate(null, '', '1').error, 'currency');
  assert.equal(F.setManualRate(null, 'USD', '0').error, 'rate');
  assert.equal(F.setManualRate(null, 'USD', 'abc').error, 'rate');
  assert.equal(F.setManualRate(null, 'USD', '81,123456789').error, 'rate');
});

test('0.7.1: loadRates/saveRates — хранилище курсов отдельно от данных профиля', () => {
  const st = makeStorage();
  assert.equal(F.loadRates(st), null);
  assert.equal(F.saveRates(st, { rates: { USD: USD_RATE }, source: 'cbr', date: '2026-12-29', fetchedAt: 5 }), true);
  const loaded = F.loadRates(st);
  assert.deepEqual(loaded, { version: 1, base: 'RUB', source: 'cbr', date: '2026-12-29', fetchedAt: 5, rates: { USD: USD_RATE } });
  assert.equal(st.getItem(F.RATES_KEY) !== null, true);
  assert.equal(F.saveRates(st, { rates: {} }), false);
  assert.equal(F.saveRates(st, null), false);
  assert.equal(F.saveRates(null, { rates: { USD: 1 } }), false);
  assert.equal(F.loadRates(null), null);
  const broken = makeStorage({ [F.RATES_KEY]: '{битое' });
  assert.equal(F.loadRates(broken), null);
  const badShape = makeStorage({ [F.RATES_KEY]: JSON.stringify({ rates: { USD: 0 } }) });
  assert.equal(F.loadRates(badShape), null);
  // курсы не попадают в данные и бэкап профиля
  const d = F.normalizeData({ version: 1, transactions: [], rates: { USD: USD_RATE } });
  assert.equal('rates' in d, false);
  assert.equal('rates' in F.exportData(d, 1), false);
});

test('0.7.1: buildTransaction — валютная операция пересчитывается в рубли', () => {
  let r = F.buildTransaction({ type: 'expense', amount: '999', currency: 'USD', fxAmount: '100,00', rate: USD_RATE, category: 'Продукты', date: '2026-12-28', comment: 'Поездка' }, { now: 100, id: 't1' });
  assert.equal(r.ok, true);
  assert.deepEqual(r.tx, {
    id: 't1', type: 'expense', amount: 819726, category: 'Продукты', date: '2026-12-28', comment: 'Поездка', createdAt: 100,
    currency: 'USD', fxAmount: 10000, rate: USD_RATE
  });
  // сумма amount из ввода игнорируется — считается из fxAmount × rate
  r = F.buildTransaction({ type: 'income', currency: 'usd', fxAmountKopecks: 12345, rate: 8766970000, category: 'Зарплата', date: '2026-12-28' }, { now: 1, id: 't2' });
  assert.equal(r.ok, true);
  assert.equal(r.tx.currency, 'USD');
  assert.equal(r.tx.fxAmount, 12345);
  const expected = Math.round(12345 * 8766970000 / 1e8);
  assert.equal(r.tx.amount, expected);
  assert.equal(r.tx.type, 'income');
  // рублёвые варианты: нет валюты, 'RUB', 'rub', пустая строка — полей валюты нет
  for (const cur of [undefined, null, '', '  ', 'RUB', 'rub']) {
    r = F.buildTransaction({ type: 'expense', amount: '100', currency: cur, fxAmount: '10', rate: 'плохой', category: 'Продукты', date: '2026-12-28' }, { now: 1, id: 't3' });
    assert.equal(r.ok, true, 'валюта ' + JSON.stringify(cur));
    assert.equal(r.tx.amount, 10000);
    for (const k of ['currency', 'fxAmount', 'rate']) assert.equal(k in r.tx, false);
  }
  // 0.7.4: перевод в валюте — только с валютой счёта-источника (на рублёвом счёте USD — ошибка)
  let d = F.addAccount(F.emptyData(), { name: 'Карта', kind: 'card' }, { now: 1, id: 'acc1' }).data;
  r = F.addTransaction(d, { type: 'transfer', amount: '100', date: '2026-12-28', toAccountId: 'acc1', currency: 'USD', fxAmount: '5', rate: USD_RATE }, { now: 2, id: 'tr1' });
  assert.equal(r.ok, false);
  assert.equal(r.error, 'accountCurrency');
  r = F.buildTransaction({ type: 'transfer', amount: '100', date: '2026-12-28', toAccountId: 'acc1', currency: 'чушь', rate: -1 }, { now: 2 });
  assert.equal(r.ok, false);
  assert.equal(r.error, 'currency');
  // теги/подкатегория/счёт/комментарий вместе с валютой
  r = F.buildTransaction({ type: 'expense', currency: 'EUR', fxAmount: '12,50', rate: 8766970000, category: 'Кафе и рестораны', subcategory: 'Ужин', tags: 'поездка, европа', comment: 'Париж', accountId: 'acc1', date: '2026-12-28' }, { now: 3, id: 't4' });
  assert.equal(r.ok, true);
  assert.equal(r.tx.subcategory, 'Ужин');
  assert.deepEqual(r.tx.tags, ['поездка', 'европа']);
  assert.equal(r.tx.accountId, 'acc1');
  assert.equal(r.tx.currency, 'EUR');
  assert.equal(r.tx.amount, Math.round(1250 * 8766970000 / 1e8));
});

test('0.7.1: buildTransaction — ошибки валюты/суммы в валюте/курса', () => {
  const base = { type: 'expense', category: 'Продукты', date: '2026-12-28' };
  const err = (extra) => F.buildTransaction(Object.assign({}, base, extra), { now: 1, id: 'x' }).error;
  assert.equal(err({ currency: 'XYZ', fxAmount: '10', rate: USD_RATE }), 'currency');
  assert.equal(err({ currency: 123, fxAmount: '10', rate: USD_RATE }), 'currency');
  assert.equal(err({ currency: 'US', fxAmount: '10', rate: USD_RATE }), 'currency');
  assert.equal(err({ currency: 'ZZZ', fxAmount: '10', rate: USD_RATE }), 'currency');
  assert.equal(err({ currency: 'USD', rate: USD_RATE }), 'fxAmount');
  assert.equal(err({ currency: 'USD', fxAmount: '', rate: USD_RATE }), 'fxAmount');
  assert.equal(err({ currency: 'USD', fxAmount: '0', rate: USD_RATE }), 'fxAmount');
  assert.equal(err({ currency: 'USD', fxAmount: '-5', rate: USD_RATE }), 'fxAmount');
  assert.equal(err({ currency: 'USD', fxAmount: '10,999', rate: USD_RATE }), 'fxAmount');
  assert.equal(err({ currency: 'USD', fxAmountKopecks: 0, rate: USD_RATE }), 'fxAmount');
  assert.equal(err({ currency: 'USD', fxAmountKopecks: 1.5, rate: USD_RATE }), 'fxAmount');
  assert.equal(err({ currency: 'USD', fxAmountKopecks: F.MAX_AMOUNT_KOPECKS + 1, rate: USD_RATE }), 'fxAmount');
  assert.equal(err({ currency: 'USD', fxAmount: '10' }), 'rate');
  assert.equal(err({ currency: 'USD', fxAmount: '10', rate: 0 }), 'rate');
  assert.equal(err({ currency: 'USD', fxAmount: '10', rate: -1 }), 'rate');
  assert.equal(err({ currency: 'USD', fxAmount: '10', rate: 1.5 }), 'rate');
  assert.equal(err({ currency: 'USD', fxAmount: '10', rate: '81,9726' }), 'rate');
  assert.equal(err({ currency: 'USD', fxAmount: '10', rate: F.MAX_RATE + 1 }), 'rate');
  // слишком мелкая сумма в валюте округляется в 0 копеек — ошибка fxAmount
  assert.equal(err({ currency: 'IRR', fxAmount: '0,01', rate: 3989 }), 'fxAmount');
  // слишком большая сумма в рублях после пересчёта — ошибка amount
  assert.equal(err({ currency: 'USD', fxAmountKopecks: F.MAX_AMOUNT_KOPECKS, rate: USD_RATE }), 'amount');
  // ошибки идут раньше проверки суммы в рублях: без amount валютная операция допустима
  assert.equal(F.buildTransaction(Object.assign({}, base, { currency: 'USD', fxAmount: '10', rate: USD_RATE }), { now: 1, id: 'ok' }).ok, true);
  // для рублёвой операции валюта не обязана иметь fx/rate
  assert.equal(F.buildTransaction(Object.assign({}, base, { amount: '10' }), { now: 1, id: 'ok2' }).ok, true);
});

test('0.7.1: editTransaction — правка валютной операции, смена курса/валюты/на рубли', () => {
  let d = F.addTransaction(F.emptyData(), { type: 'expense', amount: '100', category: 'Продукты', date: '2026-12-28' }, { now: 1, id: 'base1' }).data;
  // рубли → валюта: нужны сумма в валюте и курс
  assert.equal(F.editTransaction(d, 'base1', { currency: 'USD', rate: USD_RATE }).error, 'fxAmount');
  assert.equal(F.editTransaction(d, 'base1', { currency: 'USD', fxAmount: '10' }).error, 'rate');
  assert.equal(F.editTransaction(d, 'base1', { currency: 'XYZ', fxAmount: '10', rate: USD_RATE }).error, 'currency');
  let e = F.editTransaction(d, 'base1', { currency: 'USD', fxAmount: '100', rate: USD_RATE }, { now: 2 });
  assert.equal(e.ok, true);
  assert.equal(e.tx.amount, 819726);
  assert.equal(e.tx.currency, 'USD');
  assert.equal(e.tx.fxAmount, 10000);
  assert.equal(e.tx.rate, USD_RATE);
  assert.equal(e.tx.id, 'base1');
  assert.equal(e.tx.createdAt, 1);
  // правка комментария сохраняет валюту и пересчитанную сумму
  let e2 = F.editTransaction(e.data, 'base1', { comment: 'Отель' }, { now: 3 });
  assert.equal(e2.ok, true);
  assert.equal(e2.tx.currency, 'USD');
  assert.equal(e2.tx.fxAmount, 10000);
  assert.equal(e2.tx.amount, 819726);
  // правка курса без суммы в валюте пересчитывает рубли
  e2 = F.editTransaction(e2.data, 'base1', { rate: 9000000000 }, { now: 4 });
  assert.equal(e2.ok, true);
  assert.equal(e2.tx.amount, 900000);
  assert.equal(e2.tx.fxAmount, 10000);
  // правка суммы в валюте без курса — по прежнему курсу
  e2 = F.editTransaction(e2.data, 'base1', { fxAmount: '50,50' }, { now: 5 });
  assert.equal(e2.ok, true);
  assert.equal(e2.tx.fxAmount, 5050);
  assert.equal(e2.tx.amount, Math.round(5050 * 9000000000 / 1e8));
  assert.equal(e2.tx.rate, 9000000000);
  // ошибки курса/суммы при правке
  assert.equal(F.editTransaction(e2.data, 'base1', { rate: 0 }).error, 'rate');
  assert.equal(F.editTransaction(e2.data, 'base1', { fxAmount: '0' }).error, 'fxAmount');
  // смена валюты с новыми суммой и курсом
  e2 = F.editTransaction(e2.data, 'base1', { currency: 'EUR', fxAmount: '10', rate: 8766970000 }, { now: 6 });
  assert.equal(e2.ok, true);
  assert.equal(e2.tx.currency, 'EUR');
  assert.equal(e2.tx.amount, 87670); // 10,00 EUR × 87,6697 = 876,70 ₽
  // смена валюты без новой суммы — ошибка fxAmount (старая сумма в USD не подходит)
  assert.equal(F.editTransaction(e2.data, 'base1', { currency: 'CNY', rate: 1226400000 }).error, 'fxAmount');
  // смена валюты без нового курса — ошибка rate (курс старой валюты не переносится)
  assert.equal(F.editTransaction(e2.data, 'base1', { currency: 'CNY', fxAmount: '10' }).error, 'rate');
  // своя валюта + новый курс — работает
  const eEurToCny = F.editTransaction(e2.data, 'base1', { currency: 'CNY', fxAmount: '10', rate: 1226400000 }, { now: 6 });
  assert.equal(eEurToCny.ok, true);
  assert.equal(eEurToCny.tx.currency, 'CNY');
  assert.equal(eEurToCny.tx.amount, Math.round(1000 * 1226400000 / 1e8));
  // возвращаемся к EUR для продолжения сценария
  e2 = F.editTransaction(e2.data, 'base1', { comment: 'Евро' }, { now: 6 });
  // возврат в рубли: amount остаётся пересчитанной суммой (или из патча)
  let e3 = F.editTransaction(e2.data, 'base1', { currency: 'RUB' }, { now: 7 });
  assert.equal(e3.ok, true);
  assert.equal(e3.tx.amount, 87670);
  for (const k of ['currency', 'fxAmount', 'rate']) assert.equal(k in e3.tx, false);
  e3 = F.editTransaction(e3.data, 'base1', { currency: 'USD', fxAmount: '10', rate: USD_RATE }, { now: 8 });
  e3 = F.editTransaction(e3.data, 'base1', { currency: 'RUB', amount: '1234' }, { now: 9 });
  assert.equal(e3.ok, true);
  assert.equal(e3.tx.amount, 123400);
  // валютная операция → перевод: сумма в рублях сохраняется, поля валюты уходят
  let acc = F.addAccount(e3.data, { name: 'Карта', kind: 'card' }, { now: 1, id: 'acc1' }).data;
  acc = F.addTransaction(acc, { type: 'expense', amount: '100', category: 'Продукты', date: '2026-12-28' }, { now: 2, id: 'x1' }).data;
  acc = F.editTransaction(acc, 'x1', { currency: 'USD', fxAmount: '100', rate: USD_RATE }, { now: 3 }).data;
  let tr = F.editTransaction(acc, 'x1', { type: 'transfer', accountId: 'default', toAccountId: 'acc1' }, { now: 4 });
  assert.equal(tr.ok, true);
  assert.equal(tr.tx.type, 'transfer');
  assert.equal(tr.tx.amount, 819726);
  assert.equal(tr.tx.toAccountId, 'acc1');
  assert.equal(tr.tx.category, '');
  for (const k of ['currency', 'fxAmount', 'rate']) assert.equal(k in tr.tx, false);
});

test('0.7.1: normalizeStoredTx/normalizeData — валидная тройка пересчитывает рубли, битое чистится', () => {
  const n = F.normalizeData({
    version: 1,
    transactions: [
      { id: 'a', type: 'expense', amount: 1, category: 'Продукты', date: '2026-12-28', comment: '', createdAt: 1, currency: 'usd', fxAmount: 10000, rate: USD_RATE },
      { id: 'b', type: 'expense', amount: 5000, category: 'Продукты', date: '2026-12-28', comment: '', createdAt: 2, currency: 'USD', fxAmount: 10000 },
      { id: 'c', type: 'expense', amount: 5000, category: 'Продукты', date: '2026-12-28', comment: '', createdAt: 3, currency: 'XYZ', fxAmount: 10000, rate: USD_RATE },
      { id: 'd', type: 'expense', amount: 5000, category: 'Продукты', date: '2026-12-28', comment: '', createdAt: 4, currency: 'USD', fxAmount: 10000, rate: -1 },
      { id: 'e', type: 'expense', amount: 5000, category: 'Продукты', date: '2026-12-28', comment: '', createdAt: 5, currency: 'USD', fxAmount: 1.5, rate: USD_RATE },
      { id: 'f', type: 'expense', amount: 5000, category: 'Продукты', date: '2026-12-28', comment: '', createdAt: 6, currency: 'RUB', fxAmount: 10000, rate: USD_RATE },
      { id: 'g', type: 'expense', amount: 5000, category: 'Продукты', date: '2026-12-28', comment: '', createdAt: 7, currency: 'IRR', fxAmount: 1, rate: 3989 },
      { id: 'h', type: 'transfer', amount: 5000, category: '', date: '2026-12-28', comment: '', createdAt: 8, toAccountId: 'acc1', currency: 'USD', fxAmount: 100, rate: USD_RATE }
    ],
    accounts: [{ id: 'acc1', name: 'Карта', kind: 'card' }]
  });
  const byId = Object.fromEntries(n.transactions.map((t) => [t.id, t]));
  assert.equal(byId.a.currency, 'USD');
  assert.equal(byId.a.amount, 819726, 'amount пересчитан из fxAmount × rate');
  assert.equal(byId.a.fxAmount, 10000);
  assert.equal(byId.a.rate, USD_RATE);
  for (const id of ['b', 'c', 'd', 'e', 'f']) {
    assert.equal(byId[id].amount, 5000, id + ': рубли остаются');
    for (const k of ['currency', 'fxAmount', 'rate']) assert.equal(k in byId[id], false, id + ':' + k);
  }
  // 1 копейка IRR × 0,00003989 ₽ → 0 копеек: тройка не принимается, amount остаётся
  assert.equal(byId.g.amount, 5000);
  for (const k of ['currency', 'fxAmount', 'rate']) assert.equal(k in byId.g, false);
  // перевод с полями валюты — поля отбрасываются
  for (const k of ['currency', 'fxAmount', 'rate']) assert.equal(k in byId.h, false);
  // старый массив (legacy) валюту не читает
  const legacy = F.normalizeData([{ type: 'expense', amount: 10, category: 'Продукты', currency: 'USD', fxAmount: 100, rate: USD_RATE, createdAt: 1764547200000 }]);
  assert.equal(legacy.transactions[0].amount, 1000);
  for (const k of ['currency', 'fxAmount', 'rate']) assert.equal(k in legacy.transactions[0], false);
});

test('0.7.1: экспорт/импорт JSON сохраняет валютные операции и пересчитывает рубли', () => {
  let d = F.addTransaction(F.emptyData(), { type: 'expense', amount: '100', category: 'Продукты', date: '2026-12-28', currency: 'USD', fxAmount: '100,00', rate: USD_RATE, tags: 'поездка', comment: 'Отель' }, { now: 1, id: 't1' }).data;
  d = F.addTransaction(d, { type: 'income', amount: '500', category: 'Зарплата', date: '2026-12-28' }, { now: 2, id: 't2' }).data;
  const exp = F.exportData(d, 10);
  assert.equal(exp.transactions[0].currency, 'USD');
  assert.equal(exp.transactions[0].fxAmount, 10000);
  assert.equal(exp.transactions[0].rate, USD_RATE);
  assert.equal(exp.transactions[0].amount, 819726);
  assert.deepEqual(exp.transactions[0].tags, ['поездка']);
  for (const k of ['currency', 'fxAmount', 'rate']) assert.equal(k in exp.transactions[1], false);
  assert.equal('rates' in exp, false);
  const imp = F.importData(JSON.stringify(exp));
  assert.equal(imp.ok, true);
  assert.equal(imp.data.transactions[0].currency, 'USD');
  assert.equal(imp.data.transactions[0].fxAmount, 10000);
  assert.equal(imp.data.transactions[0].rate, USD_RATE);
  assert.equal(imp.data.transactions[0].amount, 819726);
  // подменённая сумма в файле не принимается на веру — пересчитывается из fx/rate
  const hacked = JSON.parse(JSON.stringify(exp));
  hacked.transactions[0].amount = 1;
  const imp2 = F.importData(JSON.stringify(hacked));
  assert.equal(imp2.data.transactions[0].amount, 819726);
  // битая валюта в файле: операция остаётся в рублях, валюта отбрасывается молча
  const broken = JSON.parse(JSON.stringify(exp));
  broken.transactions[0].currency = 'XYZ';
  const imp3 = F.importData(JSON.stringify(broken));
  assert.equal(imp3.ok, true);
  assert.equal(imp3.data.transactions[0].amount, 819726);
  for (const k of ['currency', 'fxAmount', 'rate']) assert.equal(k in imp3.data.transactions[0], false);
  // импорт с валютой и невалидным курсом — тоже терпимо
  const broken2 = JSON.parse(JSON.stringify(exp));
  broken2.transactions[0].rate = 0;
  const imp4 = F.importData(JSON.stringify(broken2));
  assert.equal(imp4.ok, true);
  assert.equal(imp4.data.transactions[0].amount, 819726);
  for (const k of ['currency', 'fxAmount', 'rate']) assert.equal(k in imp4.data.transactions[0], false);
});

test('0.7.1: CSV — валютные операции экспортируются и импортируются, старые файлы читаются', () => {
  let d = F.emptyData();
  d = F.addTransaction(d, { type: 'expense', amount: '100', category: 'Продукты', subcategory: 'Кафе', comment: 'Обед', date: '2026-12-28', tags: 'поездка, еда', currency: 'USD', fxAmount: '12,50', rate: 8766970000 }, { now: 1, id: 'fx1' }).data;
  d = F.addTransaction(d, { type: 'income', amount: '1000', category: 'Зарплата', date: '2026-12-27', currency: 'EUR', fxAmount: '10,00', rate: 8766970000 }, { now: 2, id: 'fx2' }).data;
  d = F.addTransaction(d, { type: 'expense', amount: '500', category: 'Продукты', date: '2026-12-26' }, { now: 3, id: 'rub1' }).data;
  const csv = F.toCsv(d);
  const lines = csv.split('\r\n');
  assert.equal(lines[0], 'Дата;Тип;Категория;Подкатегория;Сумма;Комментарий;Счёт;Счёт получателя;Теги;Валюта;Сумма в валюте;Курс;Валюта получателя;Сумма получателю');
  // fx1: amount 1250 × 87,6697 = 109587 (1095,87 ₽)
  assert.equal(lines[1], '2026-12-26;Расход;Продукты;;-500,00;;Основной;;;;;;;');
  assert.equal(lines[2], '2026-12-27;Доход;Зарплата;;876,70;;Основной;;;EUR;10,00;87,6697;;');
  assert.equal(lines[3], '2026-12-28;Расход;Продукты;Кафе;-1095,87;Обед;Основной;;поездка, еда;USD;-12,50;87,6697;;');
  const parsed = F.parseCsvTransactions(csv);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.transactions.length, 3);
  assert.equal(parsed.transactions[1].currency, 'EUR');
  assert.equal(parsed.transactions[1].fxAmount, 1000);
  assert.equal(parsed.transactions[1].rate, 8766970000);
  assert.equal(parsed.transactions[2].currency, 'USD');
  assert.equal(parsed.transactions[2].fxAmount, 1250); // знак минус отброшен
  assert.equal(parsed.transactions[2].rate, 8766970000);
  assert.deepEqual(parsed.transactions[2].tags, ['поездка', 'еда']);
  assert.equal('currency' in parsed.transactions[0], false);
  const imp = F.importCsvTransactions(F.emptyData(), parsed.transactions, { now: 10 });
  assert.equal(imp.added, 3);
  const fx = imp.data.transactions.find((t) => t.id !== undefined && t.comment === 'Обед');
  assert.equal(fx.currency, 'USD');
  assert.equal(fx.fxAmount, 1250);
  assert.equal(fx.rate, 8766970000);
  assert.equal(fx.amount, Math.round(1250 * 8766970000 / 1e8));
  assert.equal(fx.subcategory, 'Кафе');
  assert.deepEqual(fx.tags, ['поездка', 'еда']);
  const eur = imp.data.transactions.find((t) => t.type === 'income');
  assert.equal(eur.currency, 'EUR');
  assert.equal(eur.amount, Math.round(1000 * 8766970000 / 1e8));
  // повторный импорт того же CSV — дубли (ключ прежний)
  const again = F.importCsvTransactions(imp.data, parsed.transactions, { now: 20 });
  assert.equal(again.added, 0);
  assert.equal(again.duplicates, 3);
  // старый CSV из 9 колонок (0.7.0) и из 7 (0.5.0) — без валюты
  const old9 = F.parseCsvTransactions('Дата;Тип;Категория;Подкатегория;Сумма;Комментарий;Счёт;Счёт получателя;Теги\n28.12.2026;Расход;Продукты;;-100;Обед;Основной;;еда\n');
  assert.equal(old9.ok, true);
  assert.equal('currency' in old9.transactions[0], false);
  assert.deepEqual(old9.transactions[0].tags, ['еда']);
  const old7 = F.parseCsvTransactions('Дата;Тип;Категория;Сумма;Комментарий;Счёт;Счёт получателя\n28.12.2026;Расход;Продукты;-100;Обед;Основной;\n');
  assert.equal(old7.ok, true);
  assert.equal('currency' in old7.transactions[0], false);
  assert.equal(old7.transactions[0].amount, 10000);
});

test('0.7.1: CSV — валюта без всех трёх полей игнорируется, перестановка колонок и ручной курс', () => {
  // есть «Валюта», но нет суммы в валюте/курса → строка импортируется как рублёвая
  const partial = F.parseCsvTransactions('Дата;Сумма;Категория;Валюта\n28.12.2026;-100;Продукты;USD\n');
  assert.equal(partial.ok, true);
  assert.equal('currency' in partial.transactions[0], false);
  assert.equal(partial.transactions[0].amount, 10000);
  // неизвестный код валюты → тоже рубли, без ошибки
  const unknown = F.parseCsvTransactions('Дата;Сумма;Категория;Теги;Курс;Валюта;Сумма в валюте\n28.12.2026;-100;Продукты;еда;81,9726;XYZ;-10\n');
  assert.equal(unknown.ok, true);
  assert.equal('currency' in unknown.transactions[0], false);
  assert.deepEqual(unknown.transactions[0].tags, ['еда']);
  // «сумма в валюте» не путается с колонкой «Сумма» и с «Валютой» (перестановка)
  const shuffled = F.parseCsvTransactions('Валюта;Сумма в валюте;Курс;Сумма;Дата;Категория;Комментарий\nUSD;-10,00;81,9726;-819,73;28.12.2026;Продукты;Кофе\n');
  assert.equal(shuffled.ok, true);
  assert.equal(shuffled.transactions[0].currency, 'USD');
  assert.equal(shuffled.transactions[0].fxAmount, 1000);
  assert.equal(shuffled.transactions[0].rate, USD_RATE);
  assert.equal(shuffled.transactions[0].amount, 81973);
  assert.equal(shuffled.transactions[0].category, 'Продукты');
  assert.equal(shuffled.transactions[0].comment, 'Кофе');
  // сумма в валюте и курс с мусором → валюта отбрасывается, рубли из «Суммы»
  const bad = F.parseCsvTransactions('Дата;Сумма;Категория;Валюта;Сумма в валюте;Курс\n28.12.2026;-100;Продукты;USD;abc;81,9726\n');
  assert.equal(bad.ok, true);
  assert.equal('currency' in bad.transactions[0], false);
  assert.equal(bad.transactions[0].amount, 10000);
  const imp = F.importCsvTransactions(F.emptyData(), shuffled.transactions, { now: 1 });
  assert.equal(imp.added, 1);
  assert.equal(imp.data.transactions[0].currency, 'USD');
  assert.equal(imp.data.transactions[0].amount, 81973);
});

test('0.7.1: экспорт без валютных операций не меняет прежние поля и не добавляет валюту', () => {
  const d = F.addTransaction(F.emptyData(), { type: 'expense', amount: '100', category: 'Продукты', date: '2026-12-28' }, { now: 1, id: 't1' }).data;
  const exp = F.exportData(d, 5);
  assert.deepEqual(exp.transactions[0], { id: 't1', type: 'expense', amount: 10000, category: 'Продукты', date: '2026-12-28', comment: '', createdAt: 1 });
  // валюта не ломает расчёты: KPI/категории/отчёт считают по рублёвой сумме
  let fx = F.addTransaction(d, { type: 'expense', amount: '999', category: 'Кафе и рестораны', date: '2026-12-28', currency: 'USD', fxAmount: '100,00', rate: USD_RATE }, { now: 2, id: 't2' }).data;
  const txs = F.listTransactions(fx, { view: { mode: 'month', anchor: '2026-12-28' } });
  const kpi = F.computeKpis(txs);
  assert.equal(kpi.expense, 10000 + 819726);
  assert.equal(kpi.count, 2);
  const cats = F.categoryBreakdown(txs, 'expense');
  assert.equal(cats.find((c) => c.category === 'Кафе и рестораны').amount, 819726);
  const rep = F.periodReport(fx, { mode: 'month', anchor: '2026-12-28' });
  assert.equal(rep.current.expense, 829726);
  assert.equal(rep.categories.find((c) => c.category === 'Кафе и рестораны').amount, 819726);
});

test('0.7.1: профили — валютные операции сохраняются в профиле и очищаются вместе с ним', () => {
  const st = makeStorage();
  let d = F.addTransaction(F.emptyData(), { type: 'expense', amount: '100', category: 'Продукты', date: '2026-12-28', currency: 'USD', fxAmount: '100,00', rate: USD_RATE }, { now: 1, id: 't1' }).data;
  const cr = F.createProfile(st, 'Личный', d, { now: 10, id: 'p-a' });
  assert.equal(cr.ok, true);
  const read = F.readProfileData(st, 'p-a');
  assert.equal(read.transactions[0].currency, 'USD');
  assert.equal(read.transactions[0].amount, 819726);
  assert.equal(read.transactions[0].fxAmount, 10000);
  const raw = JSON.parse(st.getItem(F.profileKey('p-a')));
  assert.equal(raw.transactions[0].currency, 'USD');
  // курсы в профиле не лежат
  assert.equal(F.RATES_KEY.startsWith('fintech.rates'), true);
  const cleared = F.clearProfileData(st, 'p-a', 20);
  assert.equal(cleared, true);
  assert.equal(F.readProfileData(st, 'p-a').transactions.length, 0);
});

test('0.7.1: уточнения контракта (fetchedAt, formatRate, Unicode-минус, границы)', () => {
  // дробный fetchedAt не усекается, а считается невалидным → 0
  assert.equal(F.normalizeRates({ fetchedAt: 100.5, rates: { USD: 100 } }).fetchedAt, 0);
  assert.equal(F.normalizeRates({ fetchedAt: 100, rates: { USD: 100 } }).fetchedAt, 100);
  assert.equal(F.normalizeRates({ fetchedAt: '100', rates: { USD: 100 } }).fetchedAt, 0);
  assert.equal(F.normalizeRates({ fetchedAt: -1, rates: { USD: 100 } }).fetchedAt, 0);
  // formatRate не пропускает курс больше MAX_RATE
  assert.equal(F.formatRate(F.MAX_RATE), '10000000');
  assert.equal(F.formatRate(F.MAX_RATE + 1), '');
  // convertFx ограничивает результат, а не входной amountKopecks
  assert.equal(F.convertFx(F.MAX_AMOUNT_KOPECKS + 1, 1), 10000);
  assert.equal(F.convertFx(F.MAX_AMOUNT_KOPECKS + 1, F.RATE_SCALE), null);
  // applyCbrRates без объекта rates → format; normalizeRates без base → RUB
  assert.equal(F.applyCbrRates({ ok: true }).error, 'format');
  assert.equal(F.applyCbrRates({ ok: true, rates: null }).error, 'format');
  assert.equal(F.normalizeRates({ rates: { USD: 100 } }).base, 'RUB');
  // экспоненциальная запись числа округляется к 8 знакам
  assert.deepEqual(F.parseRateInput(5e-9), { ok: true, rate: 1 });
  assert.equal(F.parseRateInput('0,000000005').error, 'rate');
  // count включает XDR и любые 3-буквенные коды
  const parsed = F.parseCbrRates(SAMPLE_CBR_XML);
  assert.equal(parsed.count, 7);
  assert.equal('XDR' in parsed.rates, true);
  // CSV: «Сумма в валюте» понимает ASCII +/-, «−» (U+2212) и «–» (U+2013)
  for (const minus of ['-', '\u2212', '\u2013']) {
    const csv = 'Дата;Сумма;Категория;Валюта;Сумма в валюте;Курс\n28.12.2026;819,73;Продукты;USD;' + minus + '10,00;81,9726\n';
    const p = F.parseCsvTransactions(csv);
    assert.equal(p.ok, true, 'минус ' + JSON.stringify(minus));
    assert.equal(p.transactions[0].currency, 'USD');
    assert.equal(p.transactions[0].fxAmount, 1000);
    assert.equal(p.transactions[0].rate, USD_RATE);
    // в рублёвой «Сумме»/доходе плюс не пишется (формат CSV 0.5–0.7)
    assert.equal(p.transactions[0].type, 'income');
  }
  // CSV валютного дохода без «+» — как в 0.5–0.7
  let d = F.emptyData();
  d = F.addTransaction(d, { type: 'income', amount: '100', category: 'Зарплата', date: '2026-12-28', currency: 'USD', fxAmount: '10,00', rate: USD_RATE }, { now: 1, id: 'inc' }).data;
  d = F.addTransaction(d, { type: 'expense', amount: '100', category: 'Продукты', date: '2026-12-28', currency: 'USD', fxAmount: '10,00', rate: USD_RATE }, { now: 2, id: 'exp' }).data;
  const lines = F.toCsv(d).split('\r\n');
  assert.equal(lines[1], '2026-12-28;Доход;Зарплата;;819,73;;Основной;;;USD;10,00;81,9726;;');
  assert.equal(lines[2], '2026-12-28;Расход;Продукты;;-819,73;;Основной;;;USD;-10,00;81,9726;;');
});

// ============================ 0.7.3: автополучение операций ============================

test('0.7.3: parseBankNotification — суммы, направления и категории уведомлений банка', () => {
  const ts = new Date(2026, 11, 28, 12, 0, 0).getTime();
  const parse = (text, extra) => F.parseBankNotification(Object.assign({ title: 'Банк', text: text, ts: ts }, extra || {}), { now: ts });
  let r = parse('Покупка 540,00 ₽. Баланс: 12 345,00 ₽');
  assert.equal(r.ok, true);
  assert.equal(r.item.type, 'expense');
  assert.equal(r.item.amountKopecks, 54000);
  assert.equal(r.item.date, '2026-12-28');
  assert.equal(r.item.category, 'Покупки');
  assert.equal(r.item.comment, 'Банк: Покупка 540,00 ₽. Баланс: 12 345,00 ₽');
  assert.equal(r.item.ts, ts);
  // сумма берётся из операции, а не из «Доступно», категория — по магазину
  r = parse('Оплата 1 234,56 ₽ в Пятёрочка. Доступно 10 000 ₽');
  assert.equal(r.ok, true);
  assert.equal(r.item.type, 'expense');
  assert.equal(r.item.amountKopecks, 123456);
  assert.equal(r.item.category, 'Продукты');
  // валюта и форматы
  for (const [text, kop] of [
    ['Списание 500р. за ЖКХ', 50000],
    ['Покупка 500 рублей, АЗС', 50000],
    ['Покупка 500 RUB в Кофейня', 50000],
    ['Оплата 100.50 RUB', 10050],
    ['Покупка 1\u00A0234,56 ₽', 123456],
    ['−500 ₽ списание', 50000],
    ['Списание 100 ₽. Кэшбэк 5 ₽', 10000],
    ['Код подтверждения 1234, покупка 500 ₽', 50000],
    ['Покупка на 500 ₽ без названия', 50000]
  ]) {
    const p = parse(text);
    assert.equal(p.ok, true, text);
    assert.equal(p.item.amountKopecks, kop, text);
    assert.equal(p.item.type, 'expense', text);
  }
  assert.equal(parse('Покупка 500 RUB в Кофейня').item.category, 'Кафе и рестораны');
  assert.equal(parse('Списание 500р. за ЖКХ').item.category, 'Жильё');
  assert.equal(parse('Покупка 500 рублей, АЗС').item.category, 'Транспорт');
  // доходы
  r = parse('Зачисление 50 000 ₽. Зарплата');
  assert.equal(r.ok, true);
  assert.equal(r.item.type, 'income');
  assert.equal(r.item.amountKopecks, 5000000);
  assert.equal(r.item.category, 'Зарплата');
  r = parse('Перевод от Ивана 1000 ₽');
  assert.equal(r.item.type, 'income');
  assert.equal(r.item.category, 'Другое');
  r = parse('Кэшбэк 150 ₽ начислен на счёт');
  assert.equal(r.item.type, 'income');
  assert.equal(r.item.amountKopecks, 15000);
  assert.equal(r.item.category, 'Проценты');
  r = parse('Перевод выполнен на 500 ₽');
  assert.equal(r.item.type, 'expense');
  r = parse('Перевод с карты на карту 300 ₽');
  assert.equal(r.item.type, 'expense');
  // явный знак важнее слов
  assert.equal(parse('+500 ₽ зачислено').item.type, 'income');
  assert.equal(parse('-1 000 ₽ списание').item.type, 'expense');
  assert.equal(parse('+ 700 ₽').item.amountKopecks, 70000);
  // лимит суммы (10 млрд ₽)
  assert.equal(parse('Покупка 10 000 000 000 ₽').item.amountKopecks, F.MAX_AMOUNT_KOPECKS);
  assert.equal(parse('Покупка 12000000000 ₽').error, 'amount');
});

test('0.7.3: parseBankNotification — отбраковка, заголовок, id, дата и интеграция с addTransaction', () => {
  const ts = new Date(2026, 11, 28, 9, 30, 0).getTime();
  const parse = (raw, opts) => F.parseBankNotification(raw, opts || { now: ts });
  assert.equal(parse('').error, 'empty');
  assert.equal(parse({ text: '   ' }).error, 'empty');
  assert.equal(parse(null).error, 'empty');
  assert.equal(parse('Обычное сообщение без суммы').error, 'no_amount');
  assert.equal(parse('Баланс: 5000 ₽').error, 'not_operation');
  assert.equal(parse('Доступно 10 000 ₽, лимит 50 000 ₽').error, 'not_operation');
  assert.equal(parse('Одобрен кредит на 100 000 ₽').error, 'not_operation');
  assert.equal(parse('Покупка без суммы').error, 'no_amount');
  // строковая форма и заголовок: если текст уже содержит заголовок — не дублируем
  let r = parse('Оплата 250 ₽');
  assert.equal(r.ok, true);
  assert.equal(r.item.comment, 'Оплата 250 ₽');
  r = parse({ title: 'СберБанк', text: 'СберБанк: покупка 250 ₽', ts: ts });
  assert.equal(r.ok, true);
  assert.equal(r.item.comment, 'СберБанк: покупка 250 ₽');
  r = parse({ title: 'Т-Банк', text: 'Оплата 250 ₽', ts: ts });
  assert.equal(r.item.comment, 'Т-Банк: Оплата 250 ₽');
  // длинный комментарий обрезается до лимита
  r = parse('Покупка 100 ₽ ' + 'х'.repeat(400));
  assert.equal(r.item.comment.length, F.MAX_COMMENT_LEN);
  // id: переданный сохраняется, иначе детерминированный и разный для разных событий
  assert.equal(parse({ id: 'notif-1', text: 'Оплата 10 ₽', ts: ts }).item.id, 'notif-1');
  assert.equal(parse('Оплата 10 ₽').item.id, parse('Оплата 10 ₽').item.id);
  assert.notEqual(parse('Оплата 10 ₽').item.id, parse('Оплата 11 ₽').item.id);
  assert.notEqual(parse('Оплата 10 ₽').item.id, parse({ text: 'Оплата 10 ₽', ts: ts + 1000 }).item.id);
  // pkg переносится; кривой ts — дата «сегодня»
  r = parse({ text: 'Оплата 10 ₽', ts: 'abc', pkg: 'ru.example.bank' }, { now: ts });
  assert.equal(r.item.pkg, 'ru.example.bank');
  assert.equal(r.item.date, '2026-12-28');
  // интеграция: поля кандидата сразу годятся для addTransaction
  const item = parse({ title: 'СберБанк', text: 'Покупка 540,00 ₽. Баланс: 12 345,00 ₽', ts: ts }).item;
  const acc = F.addAccount(F.emptyData(), { name: 'Карта', kind: 'card' }, { now: 1, id: 'acc1' }).data;
  const add = F.addTransaction(acc, {
    type: item.type, amountKopecks: item.amountKopecks, category: item.category,
    date: item.date, comment: item.comment, accountId: 'acc1'
  }, { now: 2, id: 'tx-bank-1' });
  assert.equal(add.ok, true);
  assert.equal(add.tx.type, 'expense');
  assert.equal(add.tx.amount, 54000);
  assert.equal(add.tx.category, 'Покупки');
  assert.equal(add.tx.accountId, 'acc1');
  assert.equal(add.tx.date, '2026-12-28');
  assert.equal(add.tx.comment, 'СберБанк: Покупка 540,00 ₽. Баланс: 12 345,00 ₽');
});

test('0.7.3: parseBankNotification — баланс перед покупкой, переполнение суммы, стабильный авто-id', () => {
  const ts = new Date(2026, 11, 28, 12, 0, 0).getTime();
  // «Баланс» перед покупкой не должен «съедать» сумму покупки
  let r = F.parseBankNotification('Баланс: 10 000 ₽. Покупка 540 ₽', { now: ts });
  assert.equal(r.ok, true);
  assert.equal(r.item.type, 'expense');
  assert.equal(r.item.amountKopecks, 54000);
  // и наоборот: покупка, затем баланс — берётся покупка
  r = F.parseBankNotification('Покупка 540 ₽. Баланс: 10 000 ₽', { now: ts });
  assert.equal(r.ok, true);
  assert.equal(r.item.amountKopecks, 54000);
  assert.equal(F.parseBankNotification('Списание 10 000 ₽. Доступно 500 ₽', { now: ts }).item.amountKopecks, 1000000);
  assert.equal(F.parseBankNotification('Баланс: 10 000 ₽', { now: ts }).error, 'not_operation');
  // переполнение суммы — ошибка amount, а не no_amount
  assert.equal(F.parseBankNotification('Покупка 99999999999999999999 ₽', { now: ts }).error, 'amount');
  assert.equal(F.parseBankNotification('Покупка 100 ₽. Баланс: 99999999999999999999 ₽', { now: ts }).item.amountKopecks, 10000);
  // обороты со словом-пропуском и словом операции — это не операция
  assert.equal(F.parseBankNotification('Минимальный платёж 500 ₽', { now: ts }).error, 'not_operation');
  assert.equal(F.parseBankNotification('Доступно к оплате 500 ₽', { now: ts }).error, 'not_operation');
  assert.equal(F.parseBankNotification('Бонус за покупку 500 ₽', { now: ts }).error, 'not_operation');
  // …но своя сумма после пропуска перед покупкой не мешает взять покупку
  assert.equal(F.parseBankNotification('Минимальный платёж 5 000 ₽. Покупка 540 ₽', { now: ts }).item.amountKopecks, 54000);
  assert.equal(F.parseBankNotification('Лимит: 50 000 ₽. Оплата 540 ₽', { now: ts }).item.amountKopecks, 54000);
  assert.equal(F.parseBankNotification('Баланс: 0 ₽. Покупка 540 ₽', { now: ts }).item.amountKopecks, 54000);
  assert.equal(F.parseBankNotification('Доступно 500 ₽, оплата 540 ₽', { now: ts }).item.amountKopecks, 54000);
  // авто-id без ts не зависит от «сейчас» и дедуплицирует одинаковые уведомления
  const a = F.parseBankNotification('Оплата 10 ₽', { now: 1 });
  const b = F.parseBankNotification('Оплата 10 ₽', { now: 999999 });
  assert.equal(a.ok, true);
  assert.equal(a.item.id, b.item.id);
  assert.equal(F.collectBankCandidates([{ text: 'Оплата 10 ₽' }, { text: 'Оплата 10 ₽' }], [], { now: 5 }).length, 1);
 });

test('0.7.3: collectBankCandidates и mergeBankProcessed — дедупликация уведомлений', () => {
  const ts = new Date(2026, 11, 28, 12, 0, 0).getTime();
  const raw = [
    { id: 'a', title: 'Банк', text: 'Покупка 100 ₽', ts: ts },
    { id: 'b', title: 'Банк', text: 'Покупка 200 ₽', ts: ts + 1000 },
    { id: 'a', title: 'Банк', text: 'Покупка 100 ₽', ts: ts },
    { id: 'c', title: 'Банк', text: 'Баланс 5000 ₽', ts: ts },
    { id: 'd', title: 'Банк', text: 'Зачисление 50 000 ₽', ts: ts + 2000 },
    null, 'мусор', { id: 'e', text: '' }
  ];
  const cands = F.collectBankCandidates(raw, ['b'], { now: ts });
  assert.deepEqual(cands.map((c) => c.id), ['a', 'd']);
  assert.deepEqual(cands.map((c) => c.type), ['expense', 'income']);
  // повторный сбор с обработанными id ничего не возвращает
  assert.deepEqual(F.collectBankCandidates(raw, ['a', 'b', 'c', 'd', 'e'], { now: ts }), []);
  // не-массив — пусто
  assert.deepEqual(F.collectBankCandidates(null, null), []);
  // без id уведомления дедуплицируются по авто-id (одно и то же событие — один кандидат)
  const auto = F.collectBankCandidates([{ text: 'Оплата 10 ₽', ts: ts }, { text: 'Оплата 10 ₽', ts: ts }], [], { now: ts });
  assert.equal(auto.length, 1);
  // журнал обработанных id: без дублей, с ограничением длины (старые выпадают)
  assert.deepEqual(F.mergeBankProcessed(['a', 'a', 42, ''], ['b', 'c', 'a']), ['a', 'b', 'c']);
  assert.deepEqual(F.mergeBankProcessed(['a', 'b', 'c'], ['d']), ['a', 'b', 'c', 'd']);
  assert.deepEqual(F.mergeBankProcessed(['a', 'b', 'c'], ['d', 'e'], 3), ['c', 'd', 'e']);
  assert.deepEqual(F.mergeBankProcessed(null, ['x'], 5), ['x']);
  assert.equal(F.MAX_BANK_PROCESSED, 300);
  assert.equal(F.BANK_PROCESSED_KEY, 'fintech.banknotes.v1');
});

test('0.7.3: разбор CSV из папки/шаринга — BOM и несколько файлов без дублей (модель)', () => {
  const bom = '\uFEFFДата;Сумма;Категория;Комментарий\r\n2026-12-28;-540,00;Продукты;Пятёрочка\r\n2026-12-28;1000,00;Возврат;Кэшбэк';
  const parsed = F.parseCsvTransactions(bom);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.transactions.length, 2);
  // объединение двух файлов (как при автоимпорте из папки) и дедупликация повторного импорта
  const fileA = F.parseCsvTransactions('Дата;Сумма;Категория;Комментарий\n2026-12-28;-100,00;Продукты;Магнит');
  const fileB = F.parseCsvTransactions('Дата;Сумма;Категория;Комментарий\n2026-12-28;-200,00;Транспорт;Такси');
  const all = fileA.transactions.concat(fileB.transactions);
  const imp = F.importCsvTransactions(F.emptyData(), all, { now: 10 });
  assert.equal(imp.added, 2);
  assert.equal(imp.duplicates, 0);
  const again = F.importCsvTransactions(imp.data, all, { now: 20 });
  assert.equal(again.added, 0);
  assert.equal(again.duplicates, 2);
});

// ============================ 0.7.2: split-операции и теги регулярных ============================

test('0.7.2: split — buildTransaction собирает части, сумму из частей и ошибки', () => {
  const parts = [
    { category: 'Продукты', subcategory: 'Молочное', amount: '600' },
    { category: 'Кафе и рестораны', amount: '400,50' }
  ];
  let r = F.buildTransaction({ type: 'expense', splits: parts, date: '2026-12-28', comment: 'Чек', tags: 'магазин, кафе', category: 'Что-то' }, { now: 100, id: 'sp1' });
  assert.equal(r.ok, true);
  assert.deepEqual(r.tx, {
    id: 'sp1', type: 'expense', amount: 100050, category: 'Продукты', date: '2026-12-28', comment: 'Чек', createdAt: 100,
    tags: ['магазин', 'кафе'],
    splits: [
      { category: 'Продукты', subcategory: 'Молочное', amount: 60000 },
      { category: 'Кафе и рестораны', amount: 40050 }
    ]
  });
  assert.equal('subcategory' in r.tx, false);
  // явно заданная сумма должна совпасть с суммой частей
  r = F.buildTransaction({ type: 'expense', amount: '1000,50', splits: parts, date: '2026-12-28' }, { now: 1, id: 'sp2' });
  assert.equal(r.ok, true);
  r = F.buildTransaction({ type: 'expense', amount: '1000', splits: parts, date: '2026-12-28' }, { now: 1, id: 'sp3' });
  assert.equal(r.ok, false);
  assert.equal(r.error, 'splitAmount');
  assert.equal(F.buildTransaction({ type: 'expense', amountKopecks: 99999, splits: parts, date: '2026-12-28' }).error, 'splitAmount');
  assert.equal(F.buildTransaction({ type: 'expense', amountKopecks: 100050, splits: parts, date: '2026-12-28' }).ok, true);
  // части с amountKopecks
  r = F.buildTransaction({ type: 'expense', splits: [{ category: 'Продукты', amountKopecks: 150 }, { category: 'Связь', amount: '50' }], date: '2026-12-28' });
  assert.equal(r.ok, true);
  assert.equal(r.tx.amount, 5150);
  assert.deepEqual(r.tx.splits, [{ category: 'Продукты', amount: 150 }, { category: 'Связь', amount: 5000 }]);
  // ошибки формы/категорий/сумм → splits
  const bad = [
    'строка', 42, {}, [parts[0]], [{ category: 'Продукты', amount: '10' }],
    [parts[0], { category: '', amount: '10' }],
    [parts[0], { category: 'x'.repeat(61), amount: '10' }],
    [parts[0], { category: 'Связь', amount: '10', subcategory: 'y'.repeat(41) }],
    [parts[0], { category: 'Связь', amount: '0' }],
    [parts[0], { category: 'Связь', amount: '-5' }],
    [parts[0], { category: 'Связь', amount: 'abc' }],
    [parts[0], { category: 'Связь', amountKopecks: 0 }],
    [parts[0], null],
    Array.from({ length: F.MAX_SPLITS + 1 }, (_, i) => ({ category: 'Продукты', amount: '10', subcategory: 'Ч' + i }))
  ];
  for (const s of bad) {
    const e = F.buildTransaction({ type: 'expense', splits: s, date: '2026-12-28' });
    assert.equal(e.ok, false, JSON.stringify(s).slice(0, 80));
    assert.equal(e.error, 'splits', JSON.stringify(s).slice(0, 80));
  }
  // ровно MAX_SPLITS частей — можно
  const max = Array.from({ length: F.MAX_SPLITS }, (_, i) => ({ category: 'Продукты', amount: '10' }));
  assert.equal(F.buildTransaction({ type: 'expense', splits: max, date: '2026-12-28' }).ok, true);
  // сумма частей сверх лимита → splitAmount
  const huge = [{ category: 'Продукты', amount: '6000000000' }, { category: 'Связь', amount: '6000000000' }];
  assert.equal(F.buildTransaction({ type: 'expense', splits: huge, date: '2026-12-28' }).error, 'splitAmount');
  // доход со splits → ошибка splits; перевод — splits игнорируется; валюта + splits → ошибка splits
  assert.equal(F.buildTransaction({ type: 'income', splits: parts, date: '2026-12-28' }).error, 'splits');
  let d = F.addAccount(F.emptyData(), { name: 'Карта', kind: 'card' }, { now: 1, id: 'acc1' }).data;
  const tr = F.buildTransaction({ type: 'transfer', amount: '100', date: '2026-12-28', toAccountId: 'acc1', splits: parts }, { now: 1, id: 'tr' });
  assert.equal(tr.ok, true);
  assert.equal('splits' in tr.tx, false);
  assert.equal('currency' in tr.tx, false);
  // 0.7.4: у перевода в валюте нужна валютная тройка (splits по-прежнему игнорируются)
  const trFx = F.buildTransaction({ type: 'transfer', date: '2026-12-28', toAccountId: 'acc1', splits: parts, currency: 'USD', fxAmount: '10', rate: USD_RATE }, { now: 1, id: 'tr' });
  assert.equal(trFx.ok, true);
  assert.equal('splits' in trFx.tx, false);
  assert.equal(trFx.tx.currency, 'USD');
  assert.equal(F.buildTransaction({ type: 'transfer', amount: '100', date: '2026-12-28', toAccountId: 'acc1', splits: parts, currency: 'USD' }, { now: 1 }).error, 'fxAmount');
  assert.equal(F.buildTransaction({ type: 'expense', currency: 'USD', fxAmount: '10', rate: USD_RATE, splits: parts, date: '2026-12-28' }).error, 'splits');
  // пустой массив splits = обычная операция
  r = F.buildTransaction({ type: 'expense', category: 'Продукты', amount: '100', splits: [], date: '2026-12-28' }, { now: 1, id: 'pl' });
  assert.equal(r.ok, true);
  assert.equal('splits' in r.tx, false);
});

test('0.7.2: split — editTransaction: создание, правка частей, снятие, перевод, валюта', () => {
  let d = F.addTransaction(F.emptyData(), { type: 'expense', amount: '500', category: 'Продукты', date: '2026-12-28' }, { now: 1, id: 'e1' }).data;
  // рубли → split: сумма из частей, категория = первая часть
  let e = F.editTransaction(d, 'e1', { splits: [{ category: 'Продукты', amount: '300' }, { category: 'Кафе', amount: '200' }] }, { now: 2 });
  assert.equal(e.ok, true);
  assert.equal(e.tx.amount, 50000);
  assert.equal(e.tx.category, 'Продукты');
  assert.deepEqual(e.tx.splits.map((p) => [p.category, p.amount]), [['Продукты', 30000], ['Кафе', 20000]]);
  // правка комментария сохраняет части и сумму
  let e2 = F.editTransaction(e.data, 'e1', { comment: 'Ужин' }, { now: 3 });
  assert.equal(e2.ok, true);
  assert.equal(e2.tx.amount, 50000);
  assert.equal(e2.tx.splits.length, 2);
  // правка частей меняет сумму и категорию
  e2 = F.editTransaction(e2.data, 'e1', { splits: [{ category: 'Кафе', amount: '100' }, { category: 'Связь', amount: '450,50' }] }, { now: 4 });
  assert.equal(e2.ok, true);
  assert.equal(e2.tx.amount, 55050);
  assert.equal(e2.tx.category, 'Кафе');
  // явная сумма при правке частей должна совпадать
  assert.equal(F.editTransaction(e2.data, 'e1', { amount: '999', splits: [{ category: 'Кафе', amount: '100' }, { category: 'Связь', amount: '50' }] }).error, 'splitAmount');
  // patch.amount без смены частей: несовпадающая — ошибка, совпадающая — ок
  assert.equal(F.editTransaction(e2.data, 'e1', { amount: '100' }).error, 'splitAmount');
  const same = F.editTransaction(e2.data, 'e1', { amount: '550,50' }, { now: 5 });
  assert.equal(same.ok, true);
  assert.equal(same.tx.amount, 55050);
  // снять разделение: [] / null / '' — сумма и категория остаются (первая часть)
  for (const empty of [[], null, '']) {
    const off = F.editTransaction(e2.data, 'e1', { splits: empty }, { now: 6 });
    assert.equal(off.ok, true, JSON.stringify(empty));
    assert.equal(off.tx.amount, 55050);
    assert.equal(off.tx.category, 'Кафе');
    assert.equal('splits' in off.tx, false);
  }
  // снять разделение с новой категорией/суммой
  const off2 = F.editTransaction(e2.data, 'e1', { splits: null, category: 'Продукты', amount: '123' }, { now: 7 });
  assert.equal(off2.ok, true);
  assert.equal(off2.tx.amount, 12300);
  assert.equal(off2.tx.category, 'Продукты');
  // split → перевод: сумма сохраняется, части уходят
  let acc = F.addAccount(e2.data, { name: 'Карта', kind: 'card' }, { now: 1, id: 'acc1' }).data;
  const tr = F.editTransaction(acc, 'e1', { type: 'transfer', accountId: 'default', toAccountId: 'acc1' }, { now: 8 });
  assert.equal(tr.ok, true);
  assert.equal(tr.tx.type, 'transfer');
  assert.equal(tr.tx.amount, 55050);
  assert.equal('splits' in tr.tx, false);
  // split + смена валюты без снятия частей → ошибка splits; со снятием — можно
  assert.equal(F.editTransaction(acc, 'e1', { currency: 'USD', fxAmount: '10', rate: USD_RATE }).error, 'splits');
  const fxc = F.editTransaction(acc, 'e1', { currency: 'USD', fxAmount: '10', rate: USD_RATE, splits: [] }, { now: 9 });
  assert.equal(fxc.ok, true);
  assert.equal(fxc.tx.currency, 'USD');
  assert.equal('splits' in fxc.tx, false);
  // доход со splits → ошибка
  assert.equal(F.editTransaction(d, 'e1', { type: 'income', category: 'Зарплата', splits: [{ category: 'А', amount: '1' }, { category: 'Б', amount: '1' }] }).error, 'splits');
  // неверная форма частей при правке
  assert.equal(F.editTransaction(d, 'e1', { splits: [{ category: 'А', amount: '1' }] }).error, 'splits');
  assert.equal(F.editTransaction(d, 'e1', { splits: 'x' }).error, 'splits');
});

test('0.7.2: split — normalizeData/бэкап/профили/терпимость', () => {
  const n = F.normalizeData({
    version: 1,
    transactions: [
      { id: 'a', type: 'expense', amount: 1, category: 'Старая', subcategory: 'Родитель', date: '2026-12-28', comment: '', createdAt: 1, splits: [{ category: 'Продукты', subcategory: 'Хлеб', amount: 6000 }, { category: 'Связь', amount: 4000 }], tags: ['чек'] },
      { id: 'b', type: 'expense', amount: 5000, category: 'Продукты', date: '2026-12-28', comment: '', createdAt: 2, splits: [{ category: 'Продукты', amount: 5000 }] },
      { id: 'c', type: 'expense', amount: 5000, category: 'Продукты', date: '2026-12-28', comment: '', createdAt: 3, splits: 'битое' },
      { id: 'd', type: 'income', amount: 5000, category: 'Зарплата', date: '2026-12-28', comment: '', createdAt: 4, splits: [{ category: 'А', amount: 1000 }, { category: 'Б', amount: 4000 }] },
      { id: 'e', type: 'expense', amount: 5000, category: 'Продукты', date: '2026-12-28', comment: '', createdAt: 5, currency: 'USD', fxAmount: 10000, rate: USD_RATE, splits: [{ category: 'А', amount: 1000 }, { category: 'Б', amount: 4000 }] },
      { id: 'f', type: 'expense', amount: 5000, category: 'Продукты', date: '2026-12-28', comment: '', createdAt: 6, splits: [{ category: 'А', amount: 3000 }, { category: 'Б', amount: '10' }] }
    ]
  });
  const byId = Object.fromEntries(n.transactions.map((t) => [t.id, t]));
  assert.equal(byId.a.amount, 10000, 'amount = сумма частей');
  assert.equal(byId.a.category, 'Продукты');
  assert.equal('subcategory' in byId.a, false);
  assert.deepEqual(byId.a.splits, [{ category: 'Продукты', subcategory: 'Хлеб', amount: 6000 }, { category: 'Связь', amount: 4000 }]);
  assert.deepEqual(byId.a.tags, ['чек']);
  for (const id of ['b', 'c', 'd', 'f']) {
    assert.equal('splits' in byId[id], false, id + ': битые части отброшены');
    assert.equal(byId[id].amount, 5000, id + ': сумма осталась');
  }
  assert.equal(byId.e.currency, 'USD');
  assert.equal('splits' in byId.e, false, 'валюта + splits: части не применяются');
  // legacy-массив splits не читает
  const legacy = F.normalizeData([{ type: 'expense', amount: 10, category: 'Продукты', createdAt: 1764547200000, splits: [{ category: 'А', amount: 5 }, { category: 'Б', amount: 5 }] }]);
  assert.equal('splits' in legacy.transactions[0], false);
  // экспорт/импорт JSON
  const d = F.addTransaction(F.emptyData(), { type: 'expense', splits: [{ category: 'Продукты', subcategory: 'Хлеб', amount: '600' }, { category: 'Кафе', amount: '400' }], date: '2026-12-28', tags: 'чек', comment: 'Обед' }, { now: 1, id: 'sp1' }).data;
  const exp = F.exportData(d, 10);
  assert.deepEqual(exp.transactions[0].splits, [{ category: 'Продукты', subcategory: 'Хлеб', amount: 60000 }, { category: 'Кафе', amount: 40000 }]);
  assert.equal(exp.transactions[0].amount, 100000);
  const imp = F.importData(JSON.stringify(exp));
  assert.equal(imp.ok, true);
  assert.equal(imp.skipped, 0);
  assert.deepEqual(imp.data.transactions[0].splits, exp.transactions[0].splits);
  assert.equal(imp.data.transactions[0].amount, 100000);
  // подменённая сумма в файле не принимается на веру
  const hacked = JSON.parse(JSON.stringify(exp));
  hacked.transactions[0].amount = 1;
  assert.equal(F.importData(JSON.stringify(hacked)).data.transactions[0].amount, 100000);
  // профиль хранит splits
  const st = makeStorage();
  const cr = F.createProfile(st, 'Личный', d, { now: 5, id: 'p-a' });
  assert.equal(cr.ok, true);
  assert.deepEqual(F.readProfileData(st, 'p-a').transactions[0].splits, exp.transactions[0].splits);
});

test('0.7.2: normalizeStoredTx — валидные splits/валюта принимаются и без годной суммы в файле', () => {
  const base = { type: 'expense', category: 'Старая', date: '2026-12-28', comment: '', createdAt: 1 };
  const splits = [{ category: 'Продукты', amount: 6000 }, { category: 'Связь', amount: 4000 }];
  const badAmounts = [undefined, null, 0, -1, 100.5, '10000', Number.MAX_SAFE_INTEGER + 1];
  const txs = badAmounts.map((amount, i) => {
    const tx = Object.assign({ id: 's' + i, splits: splits }, base);
    if (amount !== undefined) tx.amount = amount;
    return tx;
  });
  // валидная валютная тройка без суммы в рублях — сумма считается из fx×rate
  txs.push({ id: 'fx', type: 'expense', category: 'Старая', date: '2026-12-28', comment: '', createdAt: 1, currency: 'USD', fxAmount: 10000, rate: USD_RATE });
  // невалидная сумма без валидных частей/валюты — операция пропускается
  txs.push(Object.assign({ id: 'broken', splits: [{ category: 'А', amount: 100 }] }, base));
  const n = F.normalizeData({ version: 1, transactions: txs });
  const byId = Object.fromEntries(n.transactions.map((t) => [t.id, t]));
  for (let i = 0; i < badAmounts.length; i++) {
    assert.equal(byId['s' + i].amount, 10000, 'amount из частей: ' + JSON.stringify(badAmounts[i]));
    assert.deepEqual(byId['s' + i].splits, splits);
    assert.equal(byId['s' + i].category, 'Продукты');
  }
  assert.equal(byId.fx.amount, 819726, 'amount из валютной тройки');
  assert.equal(byId.fx.currency, 'USD');
  assert.equal('broken' in byId, false, 'без валидной суммы и частей — брак');
  assert.equal(n.transactions.length, badAmounts.length + 1);
  // импорт JSON с валидными частями и без amount тоже принимает операцию
  const imp = F.importData(JSON.stringify({ format: 'fintech-backup', version: 1, transactions: [{ id: 'imp1', type: 'expense', category: 'Старая', date: '2026-12-28', comment: '', createdAt: 1, splits: splits }] }));
  assert.equal(imp.ok, true);
  assert.equal(imp.data.transactions[0].amount, 10000);
  assert.equal(imp.data.transactions[0].splits.length, 2);
});

test('0.7.2: split — разбивки, бюджеты, отчёт и поиск учитывают части', () => {
  let d = F.emptyData();
  d = F.addTransaction(d, { type: 'expense', splits: [{ category: 'Продукты', subcategory: 'Хлеб', amount: '600' }, { category: 'Кафе и рестораны', subcategory: 'Ужин', amount: '400' }], date: '2026-12-28', comment: 'Чек', tags: 'поездка' }, { now: 1, id: 'sp1' }).data;
  d = F.addTransaction(d, { type: 'expense', amount: '200', category: 'Продукты', subcategory: 'Молочное', date: '2026-12-28' }, { now: 2, id: 'e2' }).data;
  d = F.addTransaction(d, { type: 'income', amount: '5000', category: 'Зарплата', date: '2026-12-28' }, { now: 3, id: 'i1' }).data;
  const view = { mode: 'month', anchor: '2026-12-28' };
  const txs = F.listTransactions(d, { view });
  assert.equal(F.computeKpis(txs).expense, 120000, 'итог по расходам не изменился');
  const cats = F.categoryBreakdown(txs, 'expense');
  assert.deepEqual(cats.map((c) => [c.category, c.amount]), [['Продукты', 80000], ['Кафе и рестораны', 40000]]);
  assert.equal(cats[0].share, 80000 / 120000);
  const subP = F.subcategoryBreakdown(txs, 'expense', 'Продукты');
  assert.deepEqual(subP.map((x) => [x.subcategory, x.amount]), [['Хлеб', 60000], ['Молочное', 20000]]);
  const subAll = F.subcategoryBreakdown(txs, 'expense', '');
  assert.deepEqual(subAll.map((x) => [x.subcategory, x.amount]), [['Хлеб', 60000], ['Ужин', 40000], ['Молочное', 20000]]);
  // бюджеты
  d = F.addBudget(d, { category: 'Продукты', limit: '500' }, { now: 4, id: 'b1' }).data;
  d = F.addBudget(d, { category: 'Кафе и рестораны', limit: '1000' }, { now: 5, id: 'b2' }).data;
  const bs = F.budgetStatus(d, view);
  assert.equal(bs.find((b) => b.category === 'Продукты').spent, 80000);
  assert.equal(bs.find((b) => b.category === 'Продукты').over, true);
  assert.equal(bs.find((b) => b.category === 'Кафе и рестораны').spent, 40000);
  // отчёт: категории и подкатегории (у split-операции подкатегории внутри частей)
  const rep = F.periodReport(d, view);
  assert.equal(rep.current.expense, 120000);
  assert.equal(rep.categories.find((c) => c.category === 'Продукты').amount, 80000);
  assert.equal(rep.categories.find((c) => c.category === 'Кафе и рестораны').amount, 40000);
  assert.deepEqual(Object.keys(rep.subcategories).sort(), ['Кафе и рестораны', 'Продукты']);
  assert.deepEqual(rep.subcategories['Продукты'].map((x) => [x.subcategory, x.amount]), [['Хлеб', 60000], ['Молочное', 20000]]);
  assert.deepEqual(rep.subcategories['Кафе и рестораны'].map((x) => [x.subcategory, x.amount]), [['Ужин', 40000]]);
  // поиск по категории/подкатегории части и фильтр по тегу
  assert.deepEqual(F.listTransactions(d, { view, query: 'кафе' }).map((t) => t.id), ['sp1']);
  assert.deepEqual(F.listTransactions(d, { view, query: 'ужин' }).map((t) => t.id), ['sp1']);
  assert.deepEqual(F.listTransactions(d, { view, query: 'молоч' }).map((t) => t.id), ['e2']);
  assert.deepEqual(F.listTransactions(d, { view, query: 'хлеб' }).map((t) => t.id), ['sp1']);
  assert.deepEqual(F.listTransactions(d, { view, query: 'продукты хлеб' }), [], 'поля не склеиваются');
  assert.deepEqual(F.listTransactions(d, { view, tag: 'поездка' }).map((t) => t.id), ['sp1']);
});

test('0.7.2: split — CSV выгружает части отдельными строками, импорт создаёт обычные операции', () => {
  let d = F.emptyData();
  d = F.addTransaction(d, { type: 'expense', splits: [{ category: 'Продукты', subcategory: 'Хлеб', amount: '600' }, { category: 'Кафе и рестораны', amount: '400' }], date: '2026-12-28', comment: 'Чек; обед', tags: 'магазин' }, { now: 1, id: 'sp1' }).data;
  d = F.addTransaction(d, { type: 'expense', amount: '100', category: 'Связь', date: '2026-12-27' }, { now: 2, id: 'e2' }).data;
  const csv = F.toCsv(d);
  const lines = csv.split('\r\n');
  assert.equal(lines[0], 'Дата;Тип;Категория;Подкатегория;Сумма;Комментарий;Счёт;Счёт получателя;Теги;Валюта;Сумма в валюте;Курс;Валюта получателя;Сумма получателю');
  assert.equal(lines[1], '2026-12-27;Расход;Связь;;-100,00;;Основной;;;;;;;');
  assert.equal(lines[2], '2026-12-28;Расход;Продукты;Хлеб;-600,00;"Чек; обед";Основной;;магазин;;;;;');
  assert.equal(lines[3], '2026-12-28;Расход;Кафе и рестораны;;-400,00;"Чек; обед";Основной;;;;;;;');
  assert.equal(lines.length, 5);
  const parsed = F.parseCsvTransactions(csv);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.transactions.length, 3, 'каждая часть — отдельная строка');
  assert.equal(parsed.transactions[1].category, 'Продукты');
  assert.equal(parsed.transactions[1].subcategory, 'Хлеб');
  assert.equal(parsed.transactions[1].amount, 60000);
  assert.deepEqual(parsed.transactions[1].tags, ['магазин']);
  assert.equal(parsed.transactions[2].amount, 40000);
  assert.equal('tags' in parsed.transactions[2], false);
  const imp = F.importCsvTransactions(F.emptyData(), parsed.transactions, { now: 10 });
  assert.equal(imp.added, 3);
  assert.equal(imp.data.transactions.every((t) => !('splits' in t)), true);
  // JSON-бэкап сохраняет split целиком
  const exp = F.exportData(d, 20);
  assert.equal(exp.transactions.find((t) => t.id === 'sp1').splits.length, 2);
  const back = F.importData(JSON.stringify(exp)).data;
  assert.equal(back.transactions.find((t) => t.id === 'sp1').splits.length, 2);
});

test('0.7.2: теги регулярных платежей — добавление, правка, применение, нормализация, бэкап', () => {
  const today = '2026-12-01';
  let r = F.addRecurring(F.emptyData(), { type: 'expense', amount: '500', category: 'Связь', day: 5, comment: 'Тариф', tags: 'связь, ежемесячно' }, { now: 10, today: today, id: 'r1' });
  assert.equal(r.ok, true);
  assert.deepEqual(r.recurring.tags, ['связь', 'ежемесячно']);
  // ошибки тегов
  assert.equal(F.buildRecurring({ type: 'expense', amount: '10', category: 'Связь', day: 5, tags: 'x'.repeat(31) }).error, 'tags');
  assert.equal(F.buildRecurring({ type: 'expense', amount: '10', category: 'Связь', day: 5, tags: 'a,b,c,d,e,f,g,h,i' }).error, 'tags');
  assert.equal(F.buildRecurring({ type: 'expense', amount: '10', category: 'Связь', day: 5, tags: 123 }).error, 'tags');
  // без тегов поля нет
  const noTags = F.addRecurring(r.data, { type: 'expense', amount: '100', category: 'Связь', day: 3 }, { now: 11, today: today, id: 'r2' });
  assert.equal('tags' in noTags.recurring, false);
  // правка: замена тегов, сохранение без patch.tags, очистка
  let e = F.editRecurring(r.data, 'r1', { tags: 'дом, #Связь' }, { now: 12 });
  assert.equal(e.ok, true);
  assert.deepEqual(e.recurring.tags, ['дом', 'Связь']);
  e = F.editRecurring(e.data, 'r1', { comment: 'Новый тариф' }, { now: 13 });
  assert.deepEqual(e.recurring.tags, ['дом', 'Связь']);
  e = F.editRecurring(e.data, 'r1', { tags: '' }, { now: 14 });
  assert.equal(e.ok, true);
  assert.equal('tags' in e.recurring, false);
  // применение переносит теги в созданные операции и сохраняет у шаблона
  r = F.editRecurring(r.data, 'r1', { tags: 'связь' }, { now: 15 });
  let ap = F.applyRecurring(r.data, '2026-12-10', { now: 20 });
  assert.equal(ap.added >= 1, true);
  const created = ap.transactions[0];
  assert.equal(created.id, 'rec-r1-2026-12-05');
  assert.deepEqual(created.tags, ['связь']);
  const kept = ap.data.recurring.find((x) => x.id === 'r1');
  assert.deepEqual(kept.tags, ['связь']);
  assert.equal(ap.data.recurring.length, 1);
  // нормализация терпимая
  const n = F.normalizeData({ version: 1, transactions: [], recurring: [
    { id: 'a', type: 'expense', amount: 100, category: 'Связь', day: 5, tags: ' #Дом , дом, ' + 'я'.repeat(40) },
    { id: 'b', type: 'expense', amount: 100, category: 'Связь', day: 5, tags: 42 },
    { id: 'c', type: 'expense', amount: 100, category: 'Связь', day: 5, tags: 'a,b,c,d,e,f,g,h,i' }
  ] });
  const recs = Object.fromEntries(n.recurring.map((x) => [x.id, x]));
  assert.deepEqual(recs.a.tags, ['Дом', 'я'.repeat(30)]);
  assert.equal('tags' in recs.b, false);
  assert.equal(recs.c.tags.length, 8);
  // экспорт/импорт JSON и старые данные без тегов
  const exp = F.exportData(r.data, 30);
  assert.deepEqual(exp.recurring.find((x) => x.id === 'r1').tags, ['связь']);
  const imp = F.importData(JSON.stringify(exp));
  assert.deepEqual(imp.data.recurring.find((x) => x.id === 'r1').tags, ['связь']);
  const fresh = F.buildRecurring({ type: 'expense', amount: '10', category: 'Связь', day: 5, tags: ' ' }, { now: 1, today });
  assert.equal(fresh.ok, true);
  assert.equal('tags' in fresh.recurring, false);
});

test('0.7.2: статические сторожа split/тегов регулярных в модели', () => {
  assert.equal(F.MAX_SPLITS, 10);
  // split-поля не попадают в шаблон частой операции
  const tp = F.buildTemplate({ type: 'expense', amount: '500', category: 'Продукты', splits: [{ category: 'А', amount: '1' }, { category: 'Б', amount: '1' }] });
  assert.equal(tp.ok, true);
  assert.equal('splits' in tp.template, false);
});

test('smoke 0.7.2: split, теги регулярных, фильтр тегов и фото чеков — разметка, обработчики, стили и версии', () => {
  const base = new URL('./', import.meta.url);
  const read = (rel) => readFileSync(new URL(rel, base), 'utf8');
  const html = read('index.html');
  const app = read('app.js');
  const css = read('styles.css');
  const model = read('model.js');
  // модель
  assert.ok(model.includes('function parseSplitsInput'));
  assert.ok(model.includes('function txCategoryParts'));
  assert.ok(model.includes('function parseStoredSplits'));
  // разметка
  for (const id of ['txAmountBlock', 'txSplitBlock', 'splitToggle', 'splitEditor', 'splitRows', 'splitAddBtn', 'splitTotal',
    'receiptBlock', 'receiptInput', 'receiptAddBtn', 'receiptPreview', 'receiptRemoveBtn', 'receiptNote',
    'recTagsInput', 'tagFilter', 'tagFilterWrap']) {
    assert.ok(html.includes('id="' + id + '"'), 'нет элемента #' + id);
  }
  assert.ok(html.includes('Разделить по категориям'), 'подпись split в форме');
  assert.ok(html.includes('Добавить фото чека'), 'кнопка фото чека');
  assert.ok(html.includes('Тег в списке'), 'подпись фильтра тегов');
  // обработчики и ключевые функции
  for (const needle of [
    'function splitActive', 'function startFormSplit', 'function resetFormSplit', 'function readSplitRows',
    'function updateSplitTotal', 'function renderSplitRows', 'function refreshSplitCategories',
    'function saveTx', 'function renderTagFilter', 'function renderList', 'renderReceiptForm', 'loadReceiptIds',
    'persistReceiptForTx', 'removeReceiptForTx', 'clearReceiptsForIds', 'compressReceiptFile',
    "splitToggle').addEventListener", "splitAddBtn').addEventListener", "splitRows').addEventListener",
    "receiptInput').addEventListener", "receiptAddBtn').addEventListener", "receiptRemoveBtn').addEventListener",
    "tagFilter').addEventListener", "recTagsInput').value",
    'idbReceiptPut', 'idbReceiptGet', 'idbReceiptDelete', 'idbReceiptKeys', 'indexedDB',
    'RECEIPT_MAX_SIDE = 1280'
  ]) {
    assert.ok(app.includes(needle), 'в app.js нет ' + needle);
  }
  // фото чеков не попадают в модель/JSON-бэкап и не пишутся в localStorage
  assert.ok(!/receipt/i.test(model), 'в модели не должно быть чеков');
  assert.ok(app.includes('Фото сжимается и хранится только на этом устройстве'), 'подпись про хранение фото');
  assert.ok(app.includes('Шаблон для разделённой операции не сохраняется.'), 'запрет шаблона для split');
  // стили
  for (const cls of ['.split-rows', '.split-row', '.split-cat', '.split-sub', '.split-amount', '.split-del', '.split-foot', '.split-total', '.receipt-add', '.receipt-preview', '.list-filters']) {
    assert.ok(css.includes(cls), 'в styles.css нет ' + cls);
  }
  // версии оболочки
  assert.ok(html.includes('FinTech 0.7.74'), 'версия в футере');
  assert.ok(html.includes('Версия 0.7.74'), 'версия в диалоге данных');
  assert.equal(JSON.parse(read('manifest.json')).version, '0.7.74');
  assert.match(read('sw.js'), /const CACHE_NAME = 'fintech-v0\.7\.74';/);
  assert.ok(read('README.md').includes('Версия: 0.7.74'), 'версия в README');
  // шрифты и внешние ссылки не появлялись
  assert.ok(!/(?:src|href)\s*=\s*["'](?:https?:)?\/\//i.test(html), 'внешние ресурсы в index.html');
  assert.ok(!/\binnerHTML\b/.test(app), 'innerHTML в app.js');
});

test('smoke 0.7.1: валюты и курсы — разметка, обработчики, мосты exe/APK, стили и версии', () => {
  const base = new URL('./', import.meta.url);
  const read = (rel) => readFileSync(new URL(rel, base), 'utf8');
  const html = read('index.html');
  for (const id of [
    'txCurrencyBlock', 'currencySelect', 'txFxBlock', 'rateInput', 'rateUnit', 'fxPreview', 'fxHint',
    'amountLabel', 'amountCur', 'dataRatesBtn', 'dataRatesSub', 'ratesDialog', 'ratesDialogTitle',
    'ratesCloseBtn', 'ratesStatus', 'ratesAutoCheck', 'ratesUpdateBtn', 'ratesError',
    'ratesCurrencySelect', 'ratesRateInput', 'ratesSaveBtn', 'ratesList', 'ratesDoneBtn'
  ]) {
    assert.ok(html.includes('id="' + id + '"'), 'нет элемента #' + id);
  }
  assert.ok(html.includes('Курсы валют'), 'пункт «Курсы валют»');
  assert.ok(html.includes('Обновить из ЦБ РФ'), 'кнопка обновления курсов');
  const app = read('app.js');
  for (const needle of [
    'M.parseCbrRates', 'M.applyCbrRates', 'M.setManualRate', 'M.loadRates', 'M.saveRates',
    'M.parseRateInput', 'M.formatRate', 'M.formatForeign', 'M.convertFx', 'M.CBR_CURRENCIES',
    'function renderFxBlock', 'function updateFxPreview', 'function renderRatesDialog',
    'function refreshRatesFromCbr', 'function maybeAutoUpdateRates', 'function nativeRatesKind',
    'function applyCbrXml', 'window.__finRatesCb', 'ratesResult', 'fetchRates', 'RATES_AUTO_KEY',
    'dataRatesSub', 'maybeAutoUpdateRates();', 'input.currency = cur', 'input.fxAmount',
    "M.formatForeign(t.fxAmount, t.currency) + ' × ' + M.formatRate(t.rate)"
  ]) {
    assert.ok(app.includes(needle), 'в app.js нет ' + needle);
  }
  // мосты нативных обёрток: запрос курсов ЦБ РФ без CORS (+ структурные сторожа
  // критичных мест, которые не ловят строковые проверки)
  const cs = read('desktop/Program.cs');
  for (const needle of [
    'fetchRates', 'XML_daily.asp', 'ratesResult', 'Encoding.GetEncoding(1251)', 'nativeRates=',
    'reply["type"] = "ratesResult";', 'reply["requestId"] = requestId;', 'reply["ok"] = ok;',
    'SecurityProtocolType.Tls12', 'data = FetchCbrXml(15000)', 'req.Timeout = timeoutMs;',
    'FinishSelfTest(ok, (json ?? "(null)") + " nativeRates=" + ratesCheck + " nativeFolder=" + folderCheck)'
  ]) {
    assert.ok(cs.includes(needle), 'в desktop/Program.cs нет ' + needle);
  }
  const java = read('android/src/ru/pigibabay/fintech/MainActivity.java');
  for (const needle of [
    'fetchRates', 'XML_daily.asp', 'window.__finRatesCb', 'windows-1251', 'HttpURLConnection', 'jsString',
    '(ok ? "true" : "false")', "sb.append('\\\\').append(c)", 'sb.append("\\\\n")',
    'setConnectTimeout(15000)', 'setReadTimeout(15000)', 'notifyRatesJs(requestId, ok, data, error)',
    'new InputStreamReader(conn.getInputStream(), "windows-1251")'
  ]) {
    assert.ok(java.includes(needle), 'в MainActivity.java нет ' + needle);
  }
  // гонка ручного и авто-запроса курсов: кнопка управляется общим sync,
  // вытесненный запрос получает 'superseded'
  assert.ok(app.includes('function syncRatesUpdateButton()'));
  assert.ok(app.includes("btn.disabled = !!ratesPending;"));
  assert.ok(app.includes("prev.cb(false, 'superseded')"));
  assert.ok((app.match(/syncRatesUpdateButton\(\);/g) || []).length >= 4);
  const refreshFn = /function refreshRatesFromCbr\(manual\) \{([\s\S]*?)\n  \}/.exec(app);
  assert.ok(refreshFn, 'refreshRatesFromCbr в app.js');
  assert.ok(!refreshFn[1].includes('.disabled'), 'ручной запрос не должен сам менять disabled в обход sync');
  const css = read('styles.css');
  for (const cls of ['.fx-preview', '.rates-actions', '.rates-add', '.rates-list', '.rate-item', '.rate-code', '.rate-name', '.rate-val']) {
    assert.ok(css.includes(cls), 'в styles.css нет ' + cls);
  }
  // версия 0.7.1
  assert.ok(html.includes('FinTech 0.7.74'), 'версия в футере');
  assert.ok(html.includes('Версия 0.7.74'), 'версия в диалоге данных');
  assert.ok(read('README.md').includes('Версия: 0.7.74'), 'версия в README');
  assert.equal(JSON.parse(read('manifest.json')).version, '0.7.74');
  assert.match(read('sw.js'), /const CACHE_NAME = 'fintech-v0\.7\.74';/);
});

// ============================ 0.7.3: smoke автополучения операций ============================

test('smoke 0.7.3: шаринг, уведомления банка, автоимпорт папки и подсказка — разметка, обработчики, мосты, стили', () => {
  const base = new URL('./', import.meta.url);
  const read = (rel) => readFileSync(new URL(rel, base), 'utf8');
  const html = read('index.html');
  const app = read('app.js');
  const css = read('styles.css');
  for (const id of [
    'dataCsvHelpBtn', 'dataBankNotesBtn', 'dataBankNotesSub', 'dataImportFolderBtn', 'dataImportFolderSub',
    'bankNotesBar', 'bankNotesBarText', 'bankNotesDialog', 'bankNotesForm', 'bankNotesStatus',
    'bankNotesSettingsBtn', 'bankNotesList', 'bankNotesEmpty', 'bankNotesFields',
    'bankNotesAccountSelect', 'bankNotesError', 'bankNotesSkipBtn', 'bankNotesCancelBtn',
    'bankNotesAddBtn', 'bankNotesCloseBtn', 'importFolderDialog', 'importFolderStatus',
    'importFolderError', 'importFolderChooseBtn', 'importFolderScanBtn', 'importFolderClearBtn',
    'importFolderCloseBtn', 'importFolderDoneBtn', 'csvHelpBtn', 'csvHelpDialog',
    'csvHelpCloseBtn', 'csvHelpDoneBtn'
  ]) {
    assert.ok(html.includes('id="' + id + '"'), 'нет элемента #' + id);
  }
  for (const sym of ['i-bell', 'i-folder']) {
    assert.ok(html.includes('id="' + sym + '"'), 'нет иконки #' + sym);
  }
  assert.ok(html.includes('Где выгрузить выписку'), 'подсказка по выписке');
  for (const bank of ['СберБанк', 'Т-Банк', 'Альфа-Банк', 'ВТБ', 'Другие банки']) {
    assert.ok(html.includes(bank), 'в подсказке нет банка: ' + bank);
  }
  assert.ok(html.includes('Поделиться'), 'упоминание «Поделиться» в подсказке');
  assert.ok(html.includes('Уведомления банка'), 'диалог/пункт уведомлений банка');
  assert.ok(html.includes('Автоимпорт из папки'), 'диалог автоимпорта из папки');
  for (const needle of [
    'function desktopCall', 'function loadAutomationSettings', 'function androidTakeSharedJson',
    'function androidNotifyGranted', 'function androidBankNotes', 'function pullBankNotifications',
    'function renderBankNotesDialog', 'function openBankNotesDialog', 'function submitBankNotes',
    'function skipBankNotes', 'function processSharedPayload', 'function checkSharedPayload',
    'function flushPendingShare', 'function onAutomationResume', 'function maybeAutoScanImportFolder',
    'function scanImportFolder', 'function openCsvHelpDialog', 'function openCsvFromParsed',
    'function renderBankNotesBar', 'function renderImportFolderDialog',
    'M.collectBankCandidates', 'M.mergeBankProcessed', 'M.parseBankNotification', 'M.addTransaction',
    'M.BANK_PROCESSED_KEY', 'desktopCall(\'chooseImportFolder\'', 'desktopCall(\'scanImportFolder\'',
    'importFolderResult', 'importFolderScan', 'window.__finTechShared', 'window.__finTechResume',
    'share-\' + Date.now()', 'sourceLabel', 'pendingFolderFiles', 'importSeen',
    'bankNotesBar\').addEventListener', 'dataBankNotesBtn\').addEventListener',
    'dataImportFolderBtn\').addEventListener', 'dataCsvHelpBtn\').addEventListener',
    'csvHelpBtn\').addEventListener'
  ]) {
    assert.ok(app.includes(needle), 'в app.js нет ' + needle);
  }
  // Android: манифест и нативные классы
  const mf = read('android/AndroidManifest.xml');
  for (const needle of [
    'android.permission.INTERNET', 'launchMode="singleTask"', 'android.intent.action.SEND',
    'text/csv', '.BankNotificationService', 'BIND_NOTIFICATION_LISTENER_SERVICE',
    'android.service.notification.NotificationListenerService', 'android.intent.action.VIEW'
  ]) {
    assert.ok(mf.includes(needle), 'в AndroidManifest.xml нет ' + needle);
  }
  const main = read('android/src/ru/pigibabay/fintech/MainActivity.java');
  for (const needle of [
    'handleShareIntent', 'takeShared', 'notificationsGranted', 'openNotificationSettings',
    'takeBankNotifications', 'readSharedUri', 'decodeSharedText', 'OpenableColumns.DISPLAY_NAME',
    'ACTION_NOTIFICATION_LISTENER_SETTINGS', 'window.__finTechShared', 'window.__finTechResume',
    'onNewIntent', 'onResume', 'windows-1251', 'CodingErrorAction.REPORT', '2 * 1024 * 1024'
  ]) {
    assert.ok(main.includes(needle), 'в MainActivity.java нет ' + needle);
  }
  const svc = read('android/src/ru/pigibabay/fintech/BankNotificationService.java');
  for (const needle of [
    'extends NotificationListenerService', 'onNotificationPosted', 'fintech_bank_notes',
    'MAX_NOTES', 'OP_RE', 'CUR_RE', 'getSharedPreferences',
    'arr.put(o)', 'getPackageName()'
  ]) {
    assert.ok(svc.includes(needle), 'в BankNotificationService.java нет ' + needle);
  }
  // Windows: мост папки в C#
  const cs = read('desktop/Program.cs');
  for (const needle of [
    'chooseImportFolder', 'scanImportFolder', 'importFolderResult', 'importFolderScan',
    'HandleChooseImportFolder', 'HandleScanImportFolder', 'ScanCsvFolder', 'FolderBrowserDialog',
    'GetFiles("*.csv")', 'ReadCsvFileText', 'Encoding.GetEncoding(1251)', 'nativeFolder=',
    'hasAutomation', '2 * 1024 * 1024', '4 * 1024 * 1024', 'LastWriteTimeUtc', 'all.Length > 30'
  ]) {
    assert.ok(cs.includes(needle), 'в desktop/Program.cs нет ' + needle);
  }
  for (const cls of ['.bank-notes-bar', '.bank-notes-list', '.bank-note-row', '.bank-note-check', '.bank-note-main', '.bank-note-title', '.bank-note-sub', '.bank-note-amount', '.csv-help-body']) {
    assert.ok(css.includes(cls), 'в styles.css нет ' + cls);
  }
  assert.ok(!/\binnerHTML\b/.test(app), 'innerHTML в app.js');
  assert.ok(!/(?:src|href)\s*=\s*["'](?:https?:)?\/\//i.test(html), 'внешние ресурсы в index.html');
  const readme = read('README.md');
  assert.ok(readme.includes('Автоматическое получение операций (0.7.3)'), 'README: раздел автополучения');
  assert.ok(readme.includes('Уведомления банка (Android)'), 'README: уведомления банка');
  assert.ok(readme.includes('Автоимпорт из папки (Windows)'), 'README: автоимпорт папки');
  assert.ok(readme.includes('Где выгрузить выписку'), 'README: подсказка по выписке');
  const dev = read('DEVELOPMENT.md');
  assert.ok(dev.includes('## Версия 0.7.3 (patch; автополучение операций)'), 'DEVELOPMENT: раздел 0.7.3');
  assert.ok(dev.includes('195/195'), 'DEVELOPMENT: счётчик тестов');
  assert.ok(html.includes('FinTech 0.7.74'), 'версия в футере 0.7.3');
  assert.equal(JSON.parse(read('manifest.json')).version, '0.7.74');
  assert.match(read('sw.js'), /const CACHE_NAME = 'fintech-v0\.7\.74';/);
});

// ============================ 0.7.4: валютные счета ============================

const USD_C = 8197260000; // 81,9726 ₽ за 1 USD
const EUR_C = 9500000000; // 95 ₽ за 1 EUR

test('0.7.4: счета с валютой — создание, нормализация, правка и использование', () => {
  let d = F.emptyData();
  let r = F.addAccount(d, { name: 'Доллары', kind: 'card', initial: '100', currency: 'usd' }, { now: 1, id: 'usd' });
  assert.equal(r.ok, true);
  assert.equal(r.account.currency, 'USD');
  assert.equal(r.account.initial, 10000);
  d = r.data;
  assert.equal(d.accounts[0].currency, 'USD');
  // рубли — валюта не хранится
  const rub = F.addAccount(d, { name: 'Рубли', kind: 'cash', initial: '500', currency: 'RUB' }, { now: 2, id: 'rub' });
  assert.equal(rub.ok, true);
  assert.equal('currency' in rub.account, false);
  assert.equal(rub.account.initial, 50000);
  d = rub.data;
  // неизвестная валюта — ошибка
  assert.equal(F.addAccount(d, { name: 'Неизвестно', kind: 'card', currency: 'ABC' }).error, 'currency');
  assert.equal(F.addAccount(d, { name: 'Крипта', kind: 'card', currency: 123 }).error, 'currency');

  // нормализация: регистр, неизвестная → рубли без поля, счёт не теряется
  const norm = F.normalizeData({ version: 1, transactions: [], accounts: [
    { id: 'a', name: 'Доллары', kind: 'card', initial: 10000, currency: 'usd', createdAt: 1 },
    { id: 'b', name: 'Чужая', kind: 'card', initial: 5000, currency: 'XYZ', createdAt: 2 },
    { id: 'c', name: 'Рубли', kind: 'card', initial: 7000, currency: 'RUB', createdAt: 3 }
  ] });
  assert.equal(norm.accounts[0].currency, 'USD');
  assert.equal('currency' in norm.accounts[1], false);
  assert.equal(norm.accounts[1].initial, 5000);
  assert.equal('currency' in norm.accounts[2], false);

  // список счетов
  const list = F.listAccounts(d);
  assert.equal(list.find((a) => a.id === 'usd').currency, 'USD');
  assert.equal('currency' in list.find((a) => a.id === 'rub'), false);

  // правка пустого счёта: валюта меняется
  let e = F.editAccount(d, 'rub', { currency: 'EUR', initial: '200' }, { now: 10 });
  assert.equal(e.ok, true);
  assert.equal(e.account.currency, 'EUR');
  assert.equal(e.account.initial, 20000);
  e = F.editAccount(e.data, 'rub', { currency: 'RUB' }, { now: 11 });
  assert.equal(e.ok, true);
  assert.equal('currency' in e.account, false);
  assert.equal(F.editAccount(e.data, 'rub', { currency: 'XYZ' }).error, 'currency');

  // «Основной» может быть валютным и хранится явно; возврат к умолчанию убирает ключ
  let def = F.editAccount(F.emptyData(), 'default', { currency: 'USD', initial: '50' }, { now: 20 });
  assert.equal(def.ok, true);
  assert.equal(def.data.accounts.length, 1);
  assert.equal(def.data.accounts[0].id, 'default');
  assert.equal(def.data.accounts[0].currency, 'USD');
  assert.equal(F.listAccounts(def.data)[0].currency, 'USD');
  def = F.editAccount(def.data, 'default', { name: 'Основной', kind: 'card', initial: 0, currency: 'RUB', excluded: false, archived: false }, { now: 21 });
  assert.equal(def.ok, true);
  assert.equal(def.data.accounts, undefined);

  // счёт с операцией: валюту менять нельзя, остальные поля — можно
  let used = F.addAccount(F.emptyData(), { name: 'Доллары', kind: 'card', initial: '100', currency: 'USD' }, { now: 1, id: 'usd' }).data;
  used = F.addAccount(used, { name: 'Копилка', kind: 'savings', initial: '0' }, { now: 2, id: 'save' }).data;
  assert.equal(F.accountInUse(used, 'usd'), false);
  used = F.addTransaction(used, { type: 'income', category: 'Зарплата', date: '2026-12-01', accountId: 'usd', currency: 'USD', fxAmount: '10,00', rate: USD_C }, { now: 3, id: 'i1' }).data;
  assert.equal(F.accountInUse(used, 'usd'), true);
  assert.equal(F.editAccount(used, 'usd', { currency: 'EUR' }).error, 'currencyInUse');
  const rename = F.editAccount(used, 'usd', { name: 'Доллары США', initial: '200' }, { now: 4 });
  assert.equal(rename.ok, true);
  assert.equal(rename.account.currency, 'USD');
  // счёт-получатель перевода тоже занят
  const trUsed = F.addTransaction(used, { type: 'transfer', amount: '1000', date: '2026-12-02', accountId: 'default', toAccountId: 'save' }, { now: 5, id: 'tr1' }).data;
  assert.equal(F.accountInUse(trUsed, 'save'), true);
  assert.equal(F.editAccount(trUsed, 'save', { currency: 'USD' }).error, 'currencyInUse');
  // регулярный платёж
  const recUsed = F.addRecurring(used, { type: 'expense', amount: '100', category: 'Связь', day: 5, accountId: 'save' }, { now: 6, today: '2026-12-01' }).data;
  assert.equal(F.accountInUse(recUsed, 'save'), true);
  assert.equal(F.editAccount(recUsed, 'save', { currency: 'USD' }).error, 'currencyInUse');
  // шаблон частой операции тоже использование для смены валюты и для удаления счёта (0.7.12)
  const tplUsed = F.addTemplate(used, { type: 'expense', amount: '50', category: 'Продукты', accountId: 'save' }, { now: 7, id: 'tpl1' }).data;
  assert.equal(F.accountInUse(tplUsed, 'save'), true);
  assert.equal(F.editAccount(tplUsed, 'save', { currency: 'USD' }).error, 'currencyInUse');
  const rmSave = F.removeAccount(tplUsed, 'save');
  assert.equal(rmSave.ok, false);
  assert.equal(rmSave.error, 'in_use');
  assert.equal(F.listTemplates(tplUsed).length, 1);
  assert.equal(F.accountInUse(used, 'nope'), false);

  // JSON-бэкап переносит валюту счетов
  const exp = F.exportData(tplUsed, 100);
  assert.equal(exp.accounts.find((a) => a.id === 'usd').currency, 'USD');
  assert.equal('currency' in exp.accounts.find((a) => a.id === 'save'), false);
  const imp = F.importData(JSON.stringify(exp));
  assert.equal(imp.ok, true);
  assert.deepEqual(imp.data, F.normalizeData(tplUsed));
});

test('0.7.4: операции на валютном счёте — только в валюте счёта', () => {
  let d = F.addAccount(F.emptyData(), { name: 'Доллары', kind: 'card', initial: '100', currency: 'USD' }, { now: 1, id: 'usd' }).data;
  d = F.addAccount(d, { name: 'Евро', kind: 'card', initial: '50', currency: 'EUR' }, { now: 2, id: 'eur' }).data;
  d = F.addAccount(d, { name: 'Рубли', kind: 'card', initial: '10 000' }, { now: 3, id: 'rub' }).data;

  // без валютной тройки на валютном счёте нельзя
  assert.equal(F.addTransaction(d, { type: 'expense', amount: '100', category: 'Продукты', date: '2026-12-01', accountId: 'usd' }, { now: 10 }).error, 'accountCurrency');
  assert.equal(F.addTransaction(d, { type: 'income', amount: '100', category: 'Зарплата', date: '2026-12-01', accountId: 'usd' }, { now: 10 }).error, 'accountCurrency');
  // чужая валюта
  assert.equal(F.addTransaction(d, { type: 'expense', category: 'Продукты', date: '2026-12-01', accountId: 'usd', currency: 'EUR', fxAmount: '10', rate: EUR_C }, { now: 11 }).error, 'accountCurrency');
  // своя валюта без fxAmount/курса
  assert.equal(F.addTransaction(d, { type: 'expense', category: 'Продукты', date: '2026-12-01', accountId: 'usd', currency: 'USD', fxAmount: '10' }, { now: 11 }).error, 'rate');
  assert.equal(F.addTransaction(d, { type: 'expense', category: 'Продукты', date: '2026-12-01', accountId: 'usd', currency: 'USD', rate: USD_C }, { now: 11 }).error, 'fxAmount');

  // доход и расход в USD
  const inc = F.addTransaction(d, { type: 'income', category: 'Зарплата', date: '2026-12-01', accountId: 'usd', currency: 'USD', fxAmount: '50,00', rate: USD_C }, { now: 12, id: 'i1' });
  assert.equal(inc.ok, true);
  assert.equal(inc.tx.currency, 'USD');
  assert.equal(inc.tx.fxAmount, 5000);
  assert.equal(inc.tx.rate, USD_C);
  assert.equal(inc.tx.amount, F.convertFx(5000, USD_C));
  assert.equal(inc.tx.amount, 409863);
  d = inc.data;
  const ex = F.addTransaction(d, { type: 'expense', category: 'Продукты', date: '2026-12-02', accountId: 'usd', currency: 'USD', fxAmount: '20,00', rate: USD_C }, { now: 13, id: 'e1' });
  assert.equal(ex.ok, true);
  assert.equal(ex.tx.fxAmount, 2000);
  assert.equal(ex.tx.amount, F.convertFx(2000, USD_C));
  d = ex.data;

  // рублёвый счёт: как раньше — рубли и своя валюта с пересчётом
  const rubFx = F.addTransaction(d, { type: 'expense', category: 'Продукты', date: '2026-12-03', accountId: 'rub', currency: 'USD', fxAmount: '10,00', rate: USD_C }, { now: 14, id: 'rfx' });
  assert.equal(rubFx.ok, true);
  assert.equal(rubFx.tx.currency, 'USD');
  assert.equal(rubFx.tx.amount, 81973); // 1000 × 81,9726 = 819,726 ₽ → 819,73 ₽
  const rubPlain = F.addTransaction(rubFx.data, { type: 'expense', amount: '500', category: 'Продукты', date: '2026-12-03', accountId: 'rub' }, { now: 15, id: 'rrub' });
  assert.equal(rubPlain.ok, true);
  d = rubPlain.data;

  // правка: комментарий сохраняет тройку
  let e = F.editTransaction(d, 'e1', { comment: 'Кофе' }, { now: 20 });
  assert.equal(e.ok, true);
  assert.equal(e.tx.currency, 'USD');
  assert.equal(e.tx.fxAmount, 2000);
  assert.equal(e.tx.rate, USD_C);
  assert.equal(e.tx.amount, F.convertFx(2000, USD_C));
  // правка суммы в валюте пересчитывает рубли
  e = F.editTransaction(e.data, 'e1', { fxAmount: '30,00' }, { now: 21 });
  assert.equal(e.ok, true);
  assert.equal(e.tx.fxAmount, 3000);
  assert.equal(e.tx.amount, F.convertFx(3000, USD_C));
  // сменить валюту операции на чужую нельзя, пока счёт USD
  assert.equal(F.editTransaction(e.data, 'e1', { currency: 'EUR', fxAmount: '10', rate: EUR_C }, { now: 22 }).error, 'accountCurrency');
  // перенос на рублёвый счёт в рублях
  const moved = F.editTransaction(e.data, 'e1', { accountId: 'rub', currency: 'RUB', amount: '777' }, { now: 23 });
  assert.equal(moved.ok, true);
  assert.equal(moved.tx.amount, 77700);
  assert.equal('currency' in moved.tx, false);
  assert.equal(moved.tx.accountId, 'rub');
  // перенос на рублёвый счёт без смены валюты — валютная операция допустима (как раньше)
  const movedFx = F.editTransaction(e.data, 'e1', { accountId: 'rub' }, { now: 24 });
  assert.equal(movedFx.ok, true);
  assert.equal(movedFx.tx.currency, 'USD');
  assert.equal(movedFx.tx.fxAmount, 3000);
  // перенос рублёвой операции на валютный счёт без валюты — ошибка
  assert.equal(F.editTransaction(d, 'rrub', { accountId: 'usd' }, { now: 25 }).error, 'accountCurrency');

  // хранилище: на валютном счёте операции без валидной своей тройки отбрасываются
  const stored = F.normalizeData({ version: 1, transactions: [
    { id: 'ok', type: 'expense', amount: 1, category: 'Продукты', date: '2026-12-01', comment: '', createdAt: 1, accountId: 'usd', currency: 'USD', fxAmount: 2500, rate: USD_C },
    { id: 'wrong', type: 'expense', amount: 1000, category: 'Продукты', date: '2026-12-01', comment: '', createdAt: 2, accountId: 'usd', currency: 'EUR', fxAmount: 1000, rate: EUR_C },
    { id: 'rub', type: 'expense', amount: 5000, category: 'Продукты', date: '2026-12-01', comment: '', createdAt: 3, accountId: 'usd' },
    { id: 'okrub', type: 'expense', amount: 5000, category: 'Продукты', date: '2026-12-01', comment: '', createdAt: 4, accountId: 'rub', currency: 'USD', fxAmount: 100, rate: USD_C },
    { id: 'clean', type: 'expense', amount: 700, category: 'Продукты', date: '2026-12-01', comment: '', createdAt: 5, accountId: 'rub', currency: 'XYZ', fxAmount: 100, rate: USD_C }
  ], accounts: [
    { id: 'usd', name: 'Доллары', kind: 'card', initial: 10000, currency: 'USD', createdAt: 1 },
    { id: 'rub', name: 'Рубли', kind: 'card', initial: 0, createdAt: 2 }
  ] });
  assert.deepEqual(stored.transactions.map((t) => t.id), ['ok', 'okrub', 'clean']);
  assert.equal(stored.transactions[0].amount, F.convertFx(2500, USD_C));
  assert.equal(stored.transactions[1].currency, 'USD');
  assert.equal(stored.transactions[1].amount, 8197);
  assert.equal(stored.transactions[2].amount, 700);
  for (const k of ['currency', 'fxAmount', 'rate']) assert.equal(k in stored.transactions[2], false);
});

test('0.7.4: остатки валютных счетов, «Всего на счетах» по курсу и свободные деньги', () => {
  let d = F.addAccount(F.emptyData(), { name: 'Рубли', kind: 'card', initial: '10 000' }, { now: 1, id: 'rub' }).data;
  d = F.addAccount(d, { name: 'Доллары', kind: 'card', initial: '100', currency: 'USD' }, { now: 2, id: 'usd' }).data;
  d = F.addAccount(d, { name: 'Евро', kind: 'savings', initial: '50', currency: 'EUR' }, { now: 3, id: 'eur' }).data;
  d = F.addAccount(d, { name: 'Подотчёт', kind: 'cash', initial: '100', currency: 'USD', excluded: true }, { now: 4, id: 'rep' }).data;
  d = F.addAccount(d, { name: 'Старые доллары', kind: 'card', initial: '10', currency: 'USD', archived: true }, { now: 5, id: 'old' }).data;
  d = F.addTransaction(d, { type: 'income', category: 'Зарплата', date: '2026-12-01', accountId: 'usd', currency: 'USD', fxAmount: '50,00', rate: USD_C }, { now: 10, id: 'i1' }).data;
  d = F.addTransaction(d, { type: 'expense', category: 'Продукты', date: '2026-12-02', accountId: 'usd', currency: 'USD', fxAmount: '20,00', rate: USD_C }, { now: 11, id: 'e1' }).data;
  d = F.addTransaction(d, { type: 'expense', amount: '1 000', category: 'Продукты', date: '2026-12-03', accountId: 'rub' }, { now: 12, id: 'r1' }).data;

  const rates = { USD: USD_C, EUR: EUR_C };
  const bal = F.accountBalances(d, rates);
  const byId = Object.fromEntries(bal.items.map((a) => [a.id, a]));
  assert.equal(byId.rub.balance, 900000); // 10 000 − 1 000
  assert.equal(byId.rub.balanceRub, 900000);
  assert.equal(byId.rub.currency, 'RUB');
  assert.equal(byId.default.balance, 0);
  assert.equal(byId.usd.balance, 13000); // 100 + 50 − 20 USD
  assert.equal(byId.usd.currency, 'USD');
  assert.equal(byId.usd.balanceRub, Math.round(13000 * USD_C / 1e8));
  assert.equal(byId.eur.balance, 5000);
  assert.equal(byId.eur.balanceRub, 475000); // 50 EUR × 95 ₽
  assert.equal(byId.rep.balance, 10000);
  assert.equal(byId.rep.balanceRub, 819726);
  assert.equal(byId.old.balance, 1000);
  const expectRub = 900000 + Math.round(13000 * USD_C / 1e8) + 475000;
  assert.equal(bal.total, expectRub);
  assert.equal(bal.complete, true);
  assert.deepEqual(bal.missingRates, []);

  // курсы можно передать и нормализованным объектом (как из «Курсы валют»)
  const normRates = F.normalizeRates({ base: 'RUB', source: 'manual', rates: rates });
  const bal2 = F.accountBalances(d, normRates);
  assert.equal(bal2.total, expectRub);

  // без курса USD: баланс в валюте есть, рублёвого эквивалента нет, в итог не входит
  const balNo = F.accountBalances(d, { EUR: EUR_C });
  const usdNo = balNo.items.find((a) => a.id === 'usd');
  assert.equal(usdNo.balance, 13000);
  assert.equal(usdNo.balanceRub, null);
  assert.equal(balNo.total, 900000 + 475000);
  assert.equal(balNo.complete, false);
  assert.deepEqual(balNo.missingRates, ['USD']);
  // совсем без курсов
  const balNone = F.accountBalances(d);
  assert.equal(balNone.total, 900000);
  assert.equal(balNone.complete, false);
  assert.deepEqual(balNone.missingRates, ['USD', 'EUR']);

  // отрицательный валютный остаток пересчитывается со знаком
  let neg = F.addAccount(F.emptyData(), { name: 'Доллары', kind: 'card', initial: '10', currency: 'USD' }, { now: 1, id: 'usd' }).data;
  neg = F.addTransaction(neg, { type: 'expense', category: 'Продукты', date: '2026-12-01', accountId: 'usd', currency: 'USD', fxAmount: '15,00', rate: USD_C }, { now: 2, id: 'e' }).data;
  const negBal = F.accountBalances(neg, { USD: USD_C });
  assert.equal(negBal.items.find((a) => a.id === 'usd').balance, -500);
  assert.equal(negBal.items.find((a) => a.id === 'usd').balanceRub, -40986);
  assert.equal(negBal.total, -40986);

  // свободные деньги учитывают валютные счета по курсу
  let fm = F.addAccount(F.emptyData(), { name: 'Рубли', kind: 'card', initial: '1000' }, { now: 1, id: 'rub' }).data;
  fm = F.addAccount(fm, { name: 'Доллары', kind: 'card', initial: '100', currency: 'USD' }, { now: 2, id: 'usd' }).data;
  fm = F.addRecurring(fm, { type: 'expense', amount: '100', category: 'Связь', day: 20, accountId: 'rub' }, { now: 3, today: '2026-12-01' }).data;
  const f = F.freeMoney(fm, '2026-12-15', { mode: 'month', anchor: '2026-12-15' }, { USD: USD_C });
  assert.equal(f.active, true);
  assert.equal(f.balance, 100000 + 819726);
  assert.equal(f.upcomingExpense, 10000);
  assert.equal(f.free, 100000 + 819726 - 10000);
  assert.equal(f.complete, true);
  const f2 = F.freeMoney(fm, '2026-12-15', { mode: 'month', anchor: '2026-12-15' });
  assert.equal(f2.balance, 100000);
  assert.equal(f2.complete, false);
});

test('0.7.4: переводы между валютными счетами — одна валюта и кросс-курс', () => {
  let d = F.addAccount(F.emptyData(), { name: 'Рубли', kind: 'card', initial: '100 000' }, { now: 1, id: 'rub' }).data;
  d = F.addAccount(d, { name: 'Доллары', kind: 'card', initial: '1 000', currency: 'USD' }, { now: 2, id: 'usd' }).data;
  d = F.addAccount(d, { name: 'Доллары 2', kind: 'card', initial: '0', currency: 'USD' }, { now: 3, id: 'usd2' }).data;
  d = F.addAccount(d, { name: 'Евро', kind: 'card', initial: '500', currency: 'EUR' }, { now: 4, id: 'eur' }).data;
  d = F.addAccount(d, { name: 'Евро 2', kind: 'card', initial: '0', currency: 'EUR' }, { now: 5, id: 'eur2' }).data;

  // USD → USD: одна валюта, без полей получателя
  const uu = F.addTransaction(d, { type: 'transfer', currency: 'USD', fxAmount: '25,00', rate: USD_C, date: '2026-12-01', comment: 'Между долларовыми', accountId: 'usd', toAccountId: 'usd2' }, { now: 10, id: 'uu' });
  assert.equal(uu.ok, true);
  assert.equal(uu.tx.currency, 'USD');
  assert.equal(uu.tx.fxAmount, 2500);
  assert.equal(uu.tx.rate, USD_C);
  assert.equal(uu.tx.amount, F.convertFx(2500, USD_C));
  assert.equal('toAmount' in uu.tx, false);
  assert.equal('toCurrency' in uu.tx, false);
  d = uu.data;
  // та же валюта, но to-поля переданы — отбрасываются
  const uu2 = F.addTransaction(d, { type: 'transfer', currency: 'USD', fxAmount: '5,00', rate: USD_C, date: '2026-12-01', accountId: 'usd', toAccountId: 'usd2', toCurrency: 'USD', toAmount: '5' }, { now: 11, id: 'uu2' });
  assert.equal(uu2.ok, true);
  assert.equal('toAmount' in uu2.tx, false);
  assert.equal('toCurrency' in uu2.tx, false);
  d = uu2.data;

  // ошибки
  assert.equal(F.addTransaction(d, { type: 'transfer', amount: '1000', date: '2026-12-02', accountId: 'usd', toAccountId: 'rub' }, { now: 12 }).error, 'accountCurrency');
  assert.equal(F.addTransaction(d, { type: 'transfer', amount: '1000', date: '2026-12-02', accountId: 'rub', toAccountId: 'usd', currency: 'USD', fxAmount: '10', rate: USD_C, toAmount: '10' }, { now: 12 }).error, 'accountCurrency');
  assert.equal(F.addTransaction(d, { type: 'transfer', currency: 'USD', fxAmount: '10', rate: USD_C, date: '2026-12-02', accountId: 'usd', toAccountId: 'rub' }, { now: 12 }).error, 'toAmount');
  assert.equal(F.addTransaction(d, { type: 'transfer', currency: 'USD', fxAmount: '10', rate: USD_C, date: '2026-12-02', accountId: 'usd', toAccountId: 'eur' }, { now: 12 }).error, 'accountCurrency');
  assert.equal(F.addTransaction(d, { type: 'transfer', currency: 'USD', fxAmount: '10', rate: USD_C, date: '2026-12-02', accountId: 'usd', toAccountId: 'eur', toCurrency: 'EUR' }, { now: 12 }).error, 'toAmount');
  assert.equal(F.addTransaction(d, { type: 'transfer', currency: 'USD', fxAmount: '10', rate: USD_C, date: '2026-12-02', accountId: 'usd', toAccountId: 'eur', toCurrency: 'XYZ', toAmount: '9' }, { now: 12 }).error, 'toCurrency');
  assert.equal(F.addTransaction(d, { type: 'transfer', amount: '100', date: '2026-12-02', accountId: 'rub', toAccountId: 'usd', toCurrency: 'USD' }, { now: 12 }).error, 'toAmount');
  assert.equal(F.addTransaction(d, { type: 'transfer', amount: '100', date: '2026-12-02', accountId: 'rub', toAccountId: 'usd', toCurrency: 'EUR', toAmount: '1' }, { now: 12 }).error, 'accountCurrency');
  // RUB→RUB с лишними to-полями в рублях: сумма получателю игнорируется, валюта получателя — ошибка
  const rrClean = F.addTransaction(d, { type: 'transfer', amount: '100', toAmount: '200', date: '2026-12-02', accountId: 'rub', toAccountId: 'default' }, { now: 12, id: 'rrClean' });
  assert.equal(rrClean.ok, true);
  assert.equal('toAmount' in rrClean.tx, false);
  assert.equal('toCurrency' in rrClean.tx, false);
  assert.equal(F.addTransaction(d, { type: 'transfer', amount: '100', toCurrency: 'USD', toAmount: '1', date: '2026-12-02', accountId: 'rub', toAccountId: 'default' }, { now: 12 }).error, 'accountCurrency');

  // RUB → USD
  const ru = F.addTransaction(d, { type: 'transfer', amount: '8 197,26', toCurrency: 'USD', toAmount: '100,00', date: '2026-12-02', accountId: 'rub', toAccountId: 'usd', comment: 'Купил доллары' }, { now: 13, id: 'ru' });
  assert.equal(ru.ok, true);
  assert.equal(ru.tx.amount, 819726);
  assert.equal(ru.tx.toAmount, 10000);
  assert.equal(ru.tx.toCurrency, 'USD');
  assert.equal('currency' in ru.tx, false);
  d = ru.data;
  // USD → RUB: списание в USD, зачисление в рублях (toAmount), amount — рублёвый эквивалент списания
  const ur = F.addTransaction(d, { type: 'transfer', currency: 'USD', fxAmount: '100,00', rate: USD_C, toAmount: '8 000,00', date: '2026-12-03', accountId: 'usd', toAccountId: 'rub' }, { now: 14, id: 'ur' });
  assert.equal(ur.ok, true);
  assert.equal(ur.tx.currency, 'USD');
  assert.equal(ur.tx.fxAmount, 10000);
  assert.equal(ur.tx.rate, USD_C);
  assert.equal(ur.tx.amount, 819726);
  assert.equal(ur.tx.toAmount, 800000);
  assert.equal('toCurrency' in ur.tx, false);
  d = ur.data;
  // USD → EUR
  const ue = F.addTransaction(d, { type: 'transfer', currency: 'USD', fxAmount: '100,00', rate: USD_C, toCurrency: 'EUR', toAmount: '90,00', date: '2026-12-04', accountId: 'usd', toAccountId: 'eur' }, { now: 15, id: 'ue' });
  assert.equal(ue.ok, true);
  assert.equal(ue.tx.toCurrency, 'EUR');
  assert.equal(ue.tx.toAmount, 9000);
  d = ue.data;

  // остатки: USD 1000 − 25 − 5 + 100 − 100 − 100 = 870; USD2 30; EUR 500 + 90 = 590; RUB 100000 − 8197,26 + 8000 = 99802,74
  const bal = F.accountBalances(d, { USD: USD_C, EUR: EUR_C });
  const items = Object.fromEntries(bal.items.map((a) => [a.id, a]));
  assert.equal(items.usd.balance, 87000);
  assert.equal(items.usd2.balance, 3000);
  assert.equal(items.eur.balance, 59000);
  assert.equal(items.rub.balance, 9980274);
  assert.equal(items.rub.balanceRub, 9980274);
  assert.equal(items.eur.balanceRub, Math.round(59000 * EUR_C / 1e8));
  assert.equal(items.usd.balanceRub, Math.round(87000 * USD_C / 1e8));
  assert.equal(bal.total, 9980274 + Math.round(59000 * EUR_C / 1e8) +
    Math.round(87000 * USD_C / 1e8) + Math.round(3000 * USD_C / 1e8));

  // правка: комментарий сохраняет валюту и поля получателя
  let e = F.editTransaction(d, 'ue', { comment: 'Обмен' }, { now: 20 });
  assert.equal(e.ok, true);
  assert.equal(e.tx.toCurrency, 'EUR');
  assert.equal(e.tx.toAmount, 9000);
  assert.equal(e.tx.currency, 'USD');
  assert.equal(e.tx.fxAmount, 10000);
  // правка суммы получателя
  e = F.editTransaction(e.data, 'ue', { toAmount: '95,50' }, { now: 21 });
  assert.equal(e.ok, true);
  assert.equal(e.tx.toAmount, 9550);
  // меняем получателя на рублёвый счёт
  e = F.editTransaction(e.data, 'ue', { toAccountId: 'rub', toCurrency: '', toAmount: '9 000,00' }, { now: 22 });
  assert.equal(e.ok, true);
  assert.equal(e.tx.toAccountId, 'rub');
  assert.equal('toCurrency' in e.tx, false);
  assert.equal(e.tx.toAmount, 900000);
  // обратно на EUR
  const e2 = F.editTransaction(e.data, 'ue', { toAccountId: 'eur', toCurrency: 'EUR', toAmount: '90' }, { now: 23 });
  assert.equal(e2.ok, true);
  assert.equal(e2.tx.toCurrency, 'EUR');
  assert.equal(e2.tx.toAmount, 9000);
  // правка суммы списания в валюте
  const e3 = F.editTransaction(e2.data, 'ue', { fxAmount: '50,00' }, { now: 24 });
  assert.equal(e3.ok, true);
  assert.equal(e3.tx.fxAmount, 5000);
  assert.equal(e3.tx.amount, F.convertFx(5000, USD_C));
  // перенос получателя на другой счёт той же валюты сохраняет валюту и сумму зачисления
  const e4 = F.editTransaction(e3.data, 'ue', { toAccountId: 'eur2' }, { now: 24.5 });
  assert.equal(e4.ok, true);
  assert.equal(e4.tx.toAccountId, 'eur2');
  assert.equal(e4.tx.toCurrency, 'EUR');
  assert.equal(e4.tx.toAmount, 9000);
  // нельзя указать получателя в валюте другого счёта
  assert.equal(F.editTransaction(e2.data, 'ue', { toCurrency: 'GBP' }, { now: 25 }).error, 'accountCurrency');
  // RUB→RUB перевод: поля получателя очищаются
  const rr = F.editTransaction(d, 'ru', { toAccountId: 'default', toCurrency: '', toAmount: '', amount: '100' }, { now: 26 });
  assert.equal(rr.ok, true);
  assert.equal(rr.tx.amount, 10000);
  assert.equal('toAmount' in rr.tx, false);
  assert.equal('toCurrency' in rr.tx, false);

  // хранилище: валидные кросс-переводы сохраняются, битые отбрасываются
  const storedTr = F.normalizeData({ version: 1, transactions: [
    { id: 'uu', type: 'transfer', amount: 1, category: '', date: '2026-12-01', comment: '', createdAt: 1, accountId: 'usd', toAccountId: 'usd2', currency: 'USD', fxAmount: 2500, rate: USD_C },
    { id: 'ue', type: 'transfer', amount: 1, category: '', date: '2026-12-01', comment: '', createdAt: 2, accountId: 'usd', toAccountId: 'eur', currency: 'USD', fxAmount: 1000, rate: USD_C, toCurrency: 'EUR', toAmount: 900 },
    { id: 'ur', type: 'transfer', amount: 819726, category: '', date: '2026-12-01', comment: '', createdAt: 3, accountId: 'usd', toAccountId: 'rub', currency: 'USD', fxAmount: 10000, rate: USD_C },
    { id: 'ru', type: 'transfer', amount: 819726, category: '', date: '2026-12-01', comment: '', createdAt: 4, accountId: 'rub', toAccountId: 'usd', toCurrency: 'USD', toAmount: 10000 },
    { id: 'noFx', type: 'transfer', amount: 1000, category: '', date: '2026-12-01', comment: '', createdAt: 5, accountId: 'usd', toAccountId: 'rub' },
    { id: 'wrongFx', type: 'transfer', amount: 1000, category: '', date: '2026-12-01', comment: '', createdAt: 6, accountId: 'usd', toAccountId: 'rub', currency: 'EUR', fxAmount: 1000, rate: EUR_C, toAmount: 1000 },
    { id: 'noTo', type: 'transfer', amount: 1000, category: '', date: '2026-12-01', comment: '', createdAt: 7, accountId: 'usd', toAccountId: 'eur', currency: 'USD', fxAmount: 1000, rate: USD_C, toCurrency: 'EUR' },
    { id: 'wrongTo', type: 'transfer', amount: 1000, category: '', date: '2026-12-01', comment: '', createdAt: 8, accountId: 'usd', toAccountId: 'eur', currency: 'USD', fxAmount: 1000, rate: USD_C, toCurrency: 'GBP', toAmount: 900 },
    { id: 'ruBad', type: 'transfer', amount: 1000, category: '', date: '2026-12-01', comment: '', createdAt: 9, accountId: 'rub', toAccountId: 'usd', toCurrency: 'USD' },
    { id: 'rubToEur', type: 'transfer', amount: 5000, category: '', date: '2026-12-01', comment: '', createdAt: 10, accountId: 'rub', toAccountId: 'eur', currency: 'USD', fxAmount: 100, rate: USD_C, toCurrency: 'EUR', toAmount: 900 },
    { id: 'rubClean', type: 'transfer', amount: 5000, category: '', date: '2026-12-01', comment: '', createdAt: 11, accountId: 'rub', toAccountId: 'rub2', currency: 'USD', fxAmount: 100, rate: USD_C }
  ], accounts: [
    { id: 'usd', name: 'Доллары', kind: 'card', currency: 'USD', createdAt: 1 },
    { id: 'usd2', name: 'Доллары 2', kind: 'card', currency: 'USD', createdAt: 2 },
    { id: 'eur', name: 'Евро', kind: 'card', currency: 'EUR', createdAt: 3 },
    { id: 'rub', name: 'Рубли', kind: 'card', createdAt: 4 },
    { id: 'rub2', name: 'Рубли 2', kind: 'card', createdAt: 5 }
  ] });
  assert.deepEqual(storedTr.transactions.map((t) => t.id), ['uu', 'ue', 'ur', 'ru', 'rubToEur', 'rubClean']);
  const tById = Object.fromEntries(storedTr.transactions.map((t) => [t.id, t]));
  assert.equal(tById.uu.amount, F.convertFx(2500, USD_C));
  assert.equal(tById.ue.toAmount, 900);
  assert.equal(tById.ue.toCurrency, 'EUR');
  assert.equal(tById.ur.toAmount, 819726);
  assert.equal('toCurrency' in tById.ur, false);
  assert.equal(tById.ru.toAmount, 10000);
  assert.equal(tById.ru.toCurrency, 'USD');
  assert.equal(tById.ur.amount, F.convertFx(10000, USD_C));
  assert.equal(tById.rubToEur.amount, 5000);
  assert.equal(tById.rubToEur.toCurrency, 'EUR');
  assert.equal(tById.rubToEur.toAmount, 900);
  assert.equal('currency' in tById.rubToEur, false);
  assert.equal(tById.rubClean.amount, 5000);
  for (const k of ['currency', 'fxAmount', 'rate', 'toAmount', 'toCurrency']) assert.equal(k in tById.rubClean, false);

  // JSON-бэкап: кросс-валютные переводы туда и обратно без потерь
  let j = F.emptyData();
  j = F.addAccount(j, { name: 'Доллары', kind: 'card', initial: '100', currency: 'USD' }, { now: 1, id: 'usd' }).data;
  j = F.addAccount(j, { name: 'Евро', kind: 'card', initial: '50', currency: 'EUR' }, { now: 2, id: 'eur' }).data;
  j = F.addAccount(j, { name: 'Рубли', kind: 'card', initial: '1000' }, { now: 3, id: 'rub' }).data;
  j = F.addTransaction(j, { type: 'transfer', currency: 'USD', fxAmount: '25,00', rate: USD_C, toCurrency: 'EUR', toAmount: '22,00', date: '2026-12-01', comment: 'Обмен', accountId: 'usd', toAccountId: 'eur' }, { now: 4, id: 'x1' }).data;
  j = F.addTransaction(j, { type: 'transfer', amount: '8000', toCurrency: 'USD', toAmount: '100,00', date: '2026-12-02', accountId: 'rub', toAccountId: 'usd' }, { now: 5, id: 'x2' }).data;
  const je = F.exportData(j, 100);
  const jt1 = je.transactions.find((t) => t.id === 'x1');
  assert.equal(jt1.currency, 'USD');
  assert.equal(jt1.fxAmount, 2500);
  assert.equal(jt1.rate, USD_C);
  assert.equal(jt1.toAmount, 2200);
  assert.equal(jt1.toCurrency, 'EUR');
  const jt2 = je.transactions.find((t) => t.id === 'x2');
  assert.equal(jt2.toAmount, 10000);
  assert.equal(jt2.toCurrency, 'USD');
  const ji = F.importData(JSON.stringify(je));
  assert.equal(ji.ok, true);
  assert.deepEqual(ji.data, F.normalizeData(j));
});

test('0.7.4: CSV и импорт — валютные счета и кросс-валютные переводы без потерь', () => {
  let d = F.addAccount(F.emptyData(), { name: 'Рубли', kind: 'card', initial: '0' }, { now: 1, id: 'rub' }).data;
  d = F.addAccount(d, { name: 'Доллары', kind: 'card', initial: '100', currency: 'USD' }, { now: 2, id: 'usd' }).data;
  d = F.addAccount(d, { name: 'Доллары 2', kind: 'card', initial: '0', currency: 'USD' }, { now: 3, id: 'usd2' }).data;
  d = F.addAccount(d, { name: 'Евро', kind: 'card', initial: '50', currency: 'EUR' }, { now: 4, id: 'eur' }).data;
  d = F.addTransaction(d, { type: 'expense', category: 'Продукты', date: '2026-12-01', accountId: 'usd', currency: 'USD', fxAmount: '10,00', rate: USD_C }, { now: 10, id: 'e1' }).data;
  d = F.addTransaction(d, { type: 'transfer', currency: 'USD', fxAmount: '25,00', rate: USD_C, toCurrency: 'EUR', toAmount: '22,00', date: '2026-12-02', comment: 'Обмен; выгодный', accountId: 'usd', toAccountId: 'eur' }, { now: 11, id: 'tr1' }).data;
  d = F.addTransaction(d, { type: 'transfer', amount: '8197,26', toCurrency: 'USD', toAmount: '100,00', date: '2026-12-03', comment: 'Купил', accountId: 'rub', toAccountId: 'usd2' }, { now: 12, id: 'tr2' }).data;
  d = F.addTransaction(d, { type: 'transfer', currency: 'USD', fxAmount: '100,00', rate: USD_C, toAmount: '8000,00', date: '2026-12-04', accountId: 'usd', toAccountId: 'rub' }, { now: 13, id: 'tr3' }).data;
  const csv = F.toCsv(d);
  const lines = csv.split('\r\n');
  assert.equal(lines[0], 'Дата;Тип;Категория;Подкатегория;Сумма;Комментарий;Счёт;Счёт получателя;Теги;Валюта;Сумма в валюте;Курс;Валюта получателя;Сумма получателю');
  assert.equal(lines[1], '2026-12-01;Расход;Продукты;;-819,73;;Доллары;;;USD;-10,00;81,9726;;');
  assert.equal(lines[2], '2026-12-02;Перевод;;;2049,32;"Обмен; выгодный";Доллары;Евро;;USD;25,00;81,9726;EUR;22,00');
  assert.equal(lines[3], '2026-12-03;Перевод;;;8197,26;Купил;Рубли;Доллары 2;;;;;USD;100,00');
  assert.equal(lines[4], '2026-12-04;Перевод;;;8197,26;;Доллары;Рубли;;USD;100,00;81,9726;;8000,00');
  const parsed = F.parseCsvTransactions(csv);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.transactions.length, 4);
  const pExp = parsed.transactions[0];
  assert.equal(pExp.currency, 'USD');
  assert.equal(pExp.fxAmount, 1000);
  assert.equal(pExp.accountName, 'Доллары');
  const pTr1 = parsed.transactions[1];
  assert.equal(pTr1.type, 'transfer');
  assert.equal(pTr1.accountName, 'Доллары');
  assert.equal(pTr1.toAccountName, 'Евро');
  assert.equal(pTr1.currency, 'USD');
  assert.equal(pTr1.fxAmount, 2500);
  assert.equal(pTr1.rate, USD_C);
  assert.equal(pTr1.toCurrency, 'EUR');
  assert.equal(pTr1.toAmount, 2200);
  const pTr2 = parsed.transactions[2];
  assert.equal('currency' in pTr2, false);
  assert.equal(pTr2.toCurrency, 'USD');
  assert.equal(pTr2.toAmount, 10000);
  const pTr3 = parsed.transactions[3];
  assert.equal(pTr3.currency, 'USD');
  assert.equal('toCurrency' in pTr3, false);
  assert.equal(pTr3.toAmount, 800000);

  // импорт в профиль с теми же (другими id) счетами восстанавливает всё
  let target = F.addAccount(F.emptyData(), { name: 'Рубли', kind: 'card' }, { now: 1, id: 'r2' }).data;
  target = F.addAccount(target, { name: 'Доллары', kind: 'card', currency: 'USD' }, { now: 2, id: 'u2' }).data;
  target = F.addAccount(target, { name: 'Доллары 2', kind: 'card', currency: 'USD' }, { now: 3, id: 'u3' }).data;
  target = F.addAccount(target, { name: 'Евро', kind: 'card', currency: 'EUR' }, { now: 4, id: 'e2' }).data;
  const imp = F.importCsvTransactions(target, parsed.transactions, { now: 20 });
  assert.equal(imp.added, 4);
  assert.equal(imp.skipped, 0);
  const itr1 = imp.data.transactions.find((t) => t.comment === 'Обмен; выгодный');
  assert.equal(itr1.accountId, 'u2');
  assert.equal(itr1.toAccountId, 'e2');
  assert.equal(itr1.currency, 'USD');
  assert.equal(itr1.fxAmount, 2500);
  assert.equal(itr1.toCurrency, 'EUR');
  assert.equal(itr1.toAmount, 2200);
  assert.equal(itr1.amount, F.convertFx(2500, USD_C));
  const itr2 = imp.data.transactions.find((t) => t.comment === 'Купил');
  assert.equal(itr2.accountId, 'r2');
  assert.equal(itr2.toAccountId, 'u3');
  assert.equal(itr2.amount, 819726);
  assert.equal(itr2.toAmount, 10000);
  assert.equal(itr2.toCurrency, 'USD');
  const itr3 = imp.data.transactions.find((t) => t.date === '2026-12-04');
  assert.equal(itr3.toAmount, 800000);
  assert.equal('toCurrency' in itr3, false);
  // повторный импорт — дубли
  const again = F.importCsvTransactions(imp.data, parsed.transactions, { now: 30 });
  assert.equal(again.added, 0);
  assert.equal(again.duplicates, 4);
  // импорт в рублёвые счета: валютная операция расхода допустима как раньше,
  // кросс-валютные переводы (с валютой/суммой получателя) и валютный перевод с USD-счёта — пропускаются
  let rubOnly = F.addAccount(F.emptyData(), { name: 'Рубли', kind: 'card' }, { now: 1, id: 'r' }).data;
  rubOnly = F.addAccount(rubOnly, { name: 'Доллары', kind: 'card' }, { now: 2, id: 'u' }).data;
  rubOnly = F.addAccount(rubOnly, { name: 'Доллары 2', kind: 'card' }, { now: 3, id: 'u2' }).data;
  rubOnly = F.addAccount(rubOnly, { name: 'Евро', kind: 'card' }, { now: 4, id: 'e' }).data;
  const impRub = F.importCsvTransactions(rubOnly, parsed.transactions, { now: 40 });
  assert.equal(impRub.added, 1);
  assert.equal(impRub.skipped, 3);

  // старый CSV без новых колонок — рубли, как раньше
  const oldCsv = F.parseCsvTransactions('Дата;Тип;Категория;Подкатегория;Сумма;Комментарий;Счёт;Счёт получателя;Теги;Валюта;Сумма в валюте;Курс\n28.12.2026;Перевод;;;1000,00;Снять;Основной;Доллары;;;;;\n');
  assert.equal(oldCsv.ok, true);
  assert.equal(oldCsv.transactions[0].type, 'transfer');
  assert.equal(oldCsv.transactions[0].amount, 100000);
  assert.equal('currency' in oldCsv.transactions[0], false);
  assert.equal('toAmount' in oldCsv.transactions[0], false);
  assert.equal('toCurrency' in oldCsv.transactions[0], false);
  // битые новые колонки — строка пропускается
  const badTo = F.parseCsvTransactions('Дата;Тип;Сумма;Счёт;Счёт получателя;Валюта получателя;Сумма получателю\n28.12.2026;Перевод;1000;Рубли;Доллары;USD;abc\n');
  assert.deepEqual(badTo, { ok: false, error: 'empty', skipped: 1 });
  const badCur = F.parseCsvTransactions('Дата;Тип;Сумма;Счёт;Счёт получателя;Валюта получателя;Сумма получателю\n28.12.2026;Перевод;1000;Рубли;Доллары;XYZ;100\n');
  assert.deepEqual(badCur, { ok: false, error: 'empty', skipped: 1 });
  // отрицательная сумма зачисления — невалидная строка, а не положительная сумма
  const negTo = F.parseCsvTransactions('Дата;Тип;Сумма;Счёт;Счёт получателя;Валюта получателя;Сумма получателю\n28.12.2026;Перевод;1000;Рубли;Доллары;USD;-100,00\n');
  assert.deepEqual(negTo, { ok: false, error: 'empty', skipped: 1 });
});

test('0.7.4: регулярные платежи и шаблоны — только рублёвые счета', () => {
  let d = F.addAccount(F.emptyData(), { name: 'Доллары', kind: 'card', initial: '100', currency: 'USD' }, { now: 1, id: 'usd' }).data;
  d = F.addAccount(d, { name: 'Рубли', kind: 'card', initial: '1000' }, { now: 2, id: 'rub' }).data;
  assert.equal(F.addRecurring(d, { type: 'expense', amount: '10', category: 'Связь', day: 5, accountId: 'usd' }, { now: 3, today: '2026-12-01' }).error, 'accountCurrency');
  assert.equal(F.addRecurring(d, { type: 'income', amount: '10', category: 'Зарплата', day: 5, accountId: 'usd' }, { now: 3, today: '2026-12-01' }).error, 'accountCurrency');
  const r = F.addRecurring(d, { type: 'expense', amount: '100', category: 'Связь', day: 5, accountId: 'rub' }, { now: 4, today: '2026-12-01', id: 'rec1' });
  assert.equal(r.ok, true);
  const rmove = F.editRecurring(r.data, 'rec1', { accountId: 'usd' }, { now: 5 });
  assert.equal(rmove.ok, false);
  assert.equal(rmove.error, 'accountCurrency');
  // «Основной» сделали валютным — регулярный на него тоже нельзя
  const defUsd = F.editAccount(F.emptyData(), 'default', { currency: 'USD' }, { now: 1 }).data;
  assert.equal(F.addRecurring(defUsd, { type: 'expense', amount: '100', category: 'Связь', day: 5 }, { now: 2, today: '2026-12-01' }).error, 'accountCurrency');
  // шаблоны
  assert.equal(F.addTemplate(d, { type: 'expense', amount: '100', category: 'Продукты', accountId: 'usd' }, { now: 6 }).error, 'accountCurrency');
  assert.equal(F.addTemplate(d, { type: 'income', amount: '100', category: 'Зарплата', accountId: 'usd' }, { now: 6 }).error, 'accountCurrency');
  const tpl = F.addTemplate(d, { type: 'expense', amount: '100', category: 'Продукты', accountId: 'rub' }, { now: 7, id: 'tpl1' });
  assert.equal(tpl.ok, true);
  // в битом файле регулярный/шаблон на валютном счёте отбрасываются
  const broken = F.normalizeData({ version: 1, transactions: [], accounts: [
    { id: 'usd', name: 'Доллары', kind: 'card', currency: 'USD', createdAt: 1 },
    { id: 'rub', name: 'Рубли', kind: 'card', createdAt: 2 }
  ], recurring: [
    { id: 'bad', type: 'expense', amount: 100, category: 'Связь', comment: '', day: 5, active: true, startDate: '2026-12-05', nextDate: '2026-12-05', createdAt: 1, accountId: 'usd' },
    { id: 'good', type: 'expense', amount: 100, category: 'Связь', comment: '', day: 5, active: true, startDate: '2026-12-05', nextDate: '2026-12-05', createdAt: 2, accountId: 'rub' }
  ], templates: [
    { id: 'tbad', type: 'expense', amount: 100, category: 'Продукты', comment: '', createdAt: 1, accountId: 'usd' },
    { id: 'tgood', type: 'expense', amount: 100, category: 'Продукты', comment: '', createdAt: 2, accountId: 'rub' }
  ] });
  assert.deepEqual(broken.recurring.map((x) => x.id), ['good']);
  assert.deepEqual(broken.templates.map((x) => x.id), ['tgood']);
});

// ============================ 0.7.4: smoke валютных счетов ============================

test('smoke 0.7.4: валютные счета — разметка, обработчики, стили, документация и версии', () => {
  const base = new URL('./', import.meta.url);
  const read = (rel) => readFileSync(new URL(rel, base), 'utf8');
  const html = read('index.html');
  const app = read('app.js');
  const css = read('styles.css');
  for (const id of [
    'accountCurrencySelect', 'accountCurrencyHint', 'accountInitialLabel',
    'toAmountBlock', 'toAmountInput', 'toAmountLabel', 'toAmountCur', 'toAmountHint',
    'currencyLockNote'
  ]) {
    assert.ok(html.includes('id="' + id + '"'), 'нет элемента #' + id);
  }
  assert.ok(html.includes('Валюта счёта'), 'подпись «Валюта счёта»');
  assert.ok(html.includes('Сумма зачисления'), 'подпись «Сумма зачисления»');
  for (const needle of [
    'function accountCurrencyById', 'function currencyUnit', 'function fillAccountCurrencySelect',
    'function updateAccountCurrencyUi', 'function activeFormCurrency', 'function renderTransferDest',
    'function suggestTransferToAmount', 'function convertRubToFx', 'M.accountInUse',
    'M.accountBalances(state.data, getRates())', 'M.freeMoney(state.data, M.todayStr(), state.view, getRates())',
    "accountCurrencySelect').addEventListener", "toAmountInput').addEventListener",
    "rubOnly: true", "currencyInUse", "accountCurrency", "toCurrency", "'toAmount'",
    "if (!targetAccount)", "нужен активный рублёвый счёт", "else if (!rateInput.value.trim())",
    "sel.disabled = isTransfer || accCur !== M.BASE_CURRENCY;",
    "list = list.filter(function (a) { return (a.currency || M.BASE_CURRENCY) === M.BASE_CURRENCY; });",
    // 0.7.33: кнопка «В шаблон» теперь доступна и в валютных операциях (блокировка снята).
    "$('txSaveTplBtn').hidden = isTransfer || isSplit;",
    "const conv = (fx !== null && pr.ok) ? M.convertFx(fx, pr.rate) : null;",
    "$('amountInput').value = (conv !== null && conv > 0) ? formatAmountForInput(conv) : '';",
    "$('txSplitBlock').hidden = state.formType !== 'expense' || accountCurrencyById(state.formAccount) !== M.BASE_CURRENCY;",
    "const ariaAmount = t.currency ? M.formatForeign(t.fxAmount, t.currency) : fmt(t.amount);"
  ]) {
    assert.ok(app.includes(needle), 'в app.js нет ' + needle);
  }
  for (const cls of ['.accounts-total.is-incomplete', '#toAmountBlock']) {
    assert.ok(css.includes(cls), 'в styles.css нет ' + cls);
  }
  assert.ok(!/\binnerHTML\b/.test(app), 'innerHTML в app.js');
  assert.ok(!/(?:src|href)\s*=\s*["'](?:https?:)?\/\//i.test(html), 'внешние ресурсы в index.html');
  const readme = read('README.md');
  assert.ok(readme.includes('Валютные счета (0.7.4)'), 'README: раздел валютных счетов');
  assert.ok(readme.includes('Валюта получателя'), 'README: колонки получателя в CSV');
  assert.ok(readme.includes('Сумма получателю'), 'README: сумма получателю в CSV');
  const dev = read('DEVELOPMENT.md');
  assert.ok(dev.includes('## Версия 0.7.4 (patch; валютные счета)'), 'DEVELOPMENT: раздел 0.7.4');
  assert.ok(dev.includes('195/195'), 'DEVELOPMENT: счётчик тестов');
  assert.ok(html.includes('FinTech 0.7.74'), 'версия в футере 0.7.4');
  assert.ok(html.includes('Версия 0.7.74'), 'версия в диалоге данных 0.7.4');
  assert.equal(JSON.parse(read('manifest.json')).version, '0.7.74');
  assert.match(read('sw.js'), /const CACHE_NAME = 'fintech-v0\.7\.74';/);
  assert.ok(read('README.md').includes('Версия: 0.7.74'), 'версия в README');
});

// ============================ 0.7.5: уведомления банка и авто-курс ============================

test('0.7.5: parseBankNotification — «потратил/трата» распознаются как расход', () => {
  const ts = new Date(2026, 11, 29, 12, 0, 0).getTime();
  const parse = (text) => F.parseBankNotification({ title: 'Банк', text: text, ts: ts }, { now: ts });
  for (const text of ['Вы потратили 549 ₽', 'Трата 549 ₽', 'Потрачено 549 ₽ в кафе', 'Траты 549 ₽']) {
    const r = parse(text);
    assert.equal(r.ok, true, text);
    assert.equal(r.item.type, 'expense', text);
    assert.equal(r.item.amountKopecks, 54900, text);
  }
});

test('smoke 0.7.5: уведомления банка — активные уведомления, диагностика, настройки приложения; авто-курс по умолчанию', () => {
  const base = new URL('./', import.meta.url);
  const read = (rel) => readFileSync(new URL(rel, base), 'utf8');
  const html = read('index.html');
  const app = read('app.js');
  const css = read('styles.css');
  assert.ok(html.includes('id="bankNotesAppSettingsBtn"'), 'нет кнопки «Настройки приложения»');
  for (const needle of [
    'function androidBankInfo', 'function bankNotesEmptyText',
    "bankNotesAppSettingsBtn').addEventListener", 'openAppSettings',
    "M.ratesAutoSetting(raw, !!nativeRatesKind())",
    'Служба уведомлений ещё не подключилась', 'Разрешить ограниченные настройки'
  ]) {
    assert.ok(app.includes(needle), 'в app.js нет ' + needle);
  }
  assert.ok(!app.includes("getItem(RATES_AUTO_KEY) === '1'"), 'старый дефолт авто-курса');
  assert.ok(html.includes('Служба уведомлений ещё не подключилась') || app.includes('Служба уведомлений ещё не подключилась'), 'подсказка диагностики');
  assert.ok(indexText(html).includes('признаками операции и суммой в рублях'), 'текст о приватности');
  const main = read('android/src/ru/pigibabay/fintech/MainActivity.java');
  for (const needle of ['bankNotificationsInfo', 'openAppSettings', 'ACTION_APPLICATION_DETAILS_SETTINGS', 'connectedAt', 'saved']) {
    assert.ok(main.includes(needle), 'в MainActivity.java нет ' + needle);
  }
  const svc = read('android/src/ru/pigibabay/fintech/BankNotificationService.java');
  for (const needle of [
    'onListenerConnected', 'onListenerDisconnected', 'getActiveNotifications()', 'requestRebind',
    'EXTRA_TEXT_LINES', 'EXTRA_SUB_TEXT', 'KEY_CONNECTED_AT', 'KEY_LAST_POST_AT', 'KEY_LAST_SAVE_AT',
    'KEY_SEEN', 'KEY_MATCHED', 'KEY_SAVED', 'потрат', 'трат', 'получен', 'пришл'
  ]) {
    assert.ok(svc.includes(needle), 'в BankNotificationService.java нет ' + needle);
  }
  const model = read('model.js');
  assert.ok(model.includes('потрат[а-яё]*|потрач[а-яё]*|трат[а-яё]*'), 'в model.js нет слов «потратил/потрачено/трата»');
  const readme = read('README.md');
  assert.ok(readme.includes('Разрешить ограниченные настройки'), 'README: ограниченные настройки');
  assert.ok(readme.includes('уже висят в шторке'), 'README: активные уведомления');
  assert.ok(readme.includes('включено по умолчанию'), 'README: авто-курс по умолчанию');
  const dev = read('DEVELOPMENT.md');
  assert.ok(dev.includes('## Версия 0.7.5 (patch; уведомления банка и авто-курс)'), 'DEVELOPMENT: раздел 0.7.5');
  assert.ok(dev.includes('197/197'), 'DEVELOPMENT: счётчик тестов 0.7.5');
  assert.ok(dev.includes("отсутствие ключа\n  означает «включено»") || dev.includes('отсутствие ключа'), 'DEVELOPMENT: дефолт авто-курса');
  assert.ok(html.includes('FinTech 0.7.74'), 'версия в футере 0.7.5');
  assert.ok(html.includes('Версия 0.7.74'), 'версия в диалоге данных 0.7.5');
  assert.equal(JSON.parse(read('manifest.json')).version, '0.7.74');
  assert.match(read('sw.js'), /const CACHE_NAME = 'fintech-v0\.7\.74';/);
  assert.ok(read('README.md').includes('Версия: 0.7.74'), 'версия в README');
  assert.ok(!/\binnerHTML\b/.test(app), 'innerHTML в app.js');
  assert.ok(!/(?:src|href)\s*=\s*["'](?:https?:)?\/\//i.test(html), 'внешние ресурсы в index.html');
});

// ============================ 0.7.6: фильтр банковских уведомлений ============================

test('0.7.6: collectBankCandidates — сообщения мессенджеров не считаются банковскими операциями', () => {
  const ts = new Date(2026, 11, 29, 17, 30, 0).getTime();
  const tg = {
    id: 'nt-tg', pkg: 'org.telegram.messenger', title: 'Чат', ts: ts,
    text: 'Покупка 500 ₽'
  };
  // сам текст с суммой разбирается (это может быть текст «Поделиться»),
  // но уведомление Telegram с pkg мессенджера кандидатом не становится
  assert.equal(F.parseBankNotification(tg, { now: ts }).ok, true);
  assert.equal(F.isBankNotificationSource(tg), false);
  assert.equal(F.isBankNotificationSource({ pkg: 'com.whatsapp', title: 'Чат', text: 'Покупка 500 ₽' }), false);
  assert.equal(F.isBankNotificationSource({ pkg: 'com.google.android.gm', title: 'Почта', text: 'Зачисление 500 ₽' }), false);
  assert.equal(F.isBankNotificationSource('Покупка 500 ₽'), true);
  assert.equal(F.isBankNotificationSource({ title: 'Банк', text: 'Покупка 500 ₽' }), true);
  let list = F.collectBankCandidates([tg], [], { now: ts });
  assert.equal(list.length, 0);
  // банковское приложение проходит; банк в заголовке/тексте при неизвестном пакете — тоже
  const sber = { id: 'nt-sber', pkg: 'ru.sberbankmobile', title: 'СберБанк', text: 'Зачисление 10 ₽', ts: ts };
  const unknownTitle = { id: 'nt-tb', pkg: 'com.example.app', title: 'Т-Банк', text: 'Покупка 549 ₽', ts: ts };
  const unknownText = { id: 'nt-al', pkg: 'com.example.other', title: 'Уведомление', text: 'Альфа-Банк: Покупка 100 ₽', ts: ts };
  const unknownNoBank = { id: 'nt-no', pkg: 'com.example.chat', title: 'Чат', text: 'Покупка 500 ₽', ts: ts };
  list = F.collectBankCandidates([tg, sber, unknownTitle, unknownText, unknownNoBank], [], { now: ts });
  assert.deepEqual(list.map((x) => x.id).sort(), ['nt-al', 'nt-sber', 'nt-tb']);
  assert.equal(list.find((x) => x.id === 'nt-sber').type, 'income');
  assert.equal(list.find((x) => x.id === 'nt-sber').amountKopecks, 1000);
});

test('smoke 0.7.6: фильтр банковских уведомлений — Java-служба, модель, тексты и версии', () => {
  const base = new URL('./', import.meta.url);
  const read = (rel) => readFileSync(new URL(rel, base), 'utf8');
  const html = read('index.html');
  const app = read('app.js');
  const svc = read('android/src/ru/pigibabay/fintech/BankNotificationService.java');
  for (const needle of [
    'NON_BANK_PKG_RE', 'BANK_PKG_RE', 'BANK_TITLE_RE', 'BANK_TEXT_RE',
    'telegram', 'whatsapp', '!op || !cur || !bank'
  ]) {
    assert.ok(svc.includes(needle), 'в BankNotificationService.java нет ' + needle);
  }
  const model = read('model.js');
  for (const needle of [
    'function isBankNotificationSource', 'BANK_SRC_BAD_PKG_RE', 'BANK_SRC_PKG_RE',
    'BANK_SRC_TITLE_RE', 'BANK_SRC_TEXT_RE', 'if (!isBankNotificationSource(list[i], baseOpts.extraPkgs)) continue',
    'isBankNotificationSource, parseBankNotification'
  ]) {
    assert.ok(model.includes(needle), 'в model.js нет ' + needle);
  }
  const readme = read('README.md');
  assert.ok(readme.includes('банковских приложений'), 'README: только банковские приложения');
  assert.ok(readme.includes('мессенджеров'), 'README: мессенджеры не учитываются');
  assert.ok(indexText(html).includes('мессенджеров и почты не учитываются'), 'текст диалога про мессенджеры');
  const dev = read('DEVELOPMENT.md');
  assert.ok(dev.includes('## Версия 0.7.6 (patch; фильтр банковских уведомлений)'), 'DEVELOPMENT: раздел 0.7.6');
  assert.ok(dev.includes('199/199'), 'DEVELOPMENT: счётчик тестов 0.7.6');
  assert.ok(html.includes('FinTech 0.7.74'), 'версия в футере 0.7.6');
  assert.ok(html.includes('Версия 0.7.74'), 'версия в диалоге данных 0.7.6');
  assert.equal(JSON.parse(read('manifest.json')).version, '0.7.74');
  assert.match(read('sw.js'), /const CACHE_NAME = 'fintech-v0\.7\.74';/);
  assert.ok(readme.includes('Версия: 0.7.74'), 'версия в README');
  assert.ok(!/\binnerHTML\b/.test(app), 'innerHTML в app.js');
  assert.ok(!/(?:src|href)\s*=\s*["'](?:https?:)?\/\//i.test(html), 'внешние ресурсы в index.html');
});

// ============================ 0.7.7: авто-бэкап в файл только на ПК ============================

test('smoke 0.7.7: авто-бэкап в файл скрыт на Android (FSA только на ПК)', () => {
  const base = new URL('./', import.meta.url);
  const read = (rel) => readFileSync(new URL(rel, base), 'utf8');
  const app = read('app.js');
  const readme = read('README.md');
  const dev = read('DEVELOPMENT.md');
  const html = read('index.html');
  assert.ok(app.includes("const ANDROID_BRIDGE = "), 'ANDROID_BRIDGE в app.js');
  assert.ok(
    app.includes("const FSA_SUPPORTED = !ANDROID_BRIDGE && !/Android/i.test(navigator.userAgent || '')"),
    'FSA_SUPPORTED исключает Android'
  );
  assert.ok(app.indexOf('const ANDROID_BRIDGE') < app.indexOf('const FSA_SUPPORTED'), 'FSA_SUPPORTED объявлен после ANDROID_BRIDGE');
  assert.ok(app.includes('// в Android-приложении — нативный мост'), 'пояснение про Android в app.js');
  assert.ok(readme.includes('В мобильных браузерах этой кнопки'), 'README: в мобильных браузерах кнопки нет');
  assert.ok(dev.includes('## Версия 0.7.7 (patch; авто-бэкап в файл — только на ПК)'), 'DEVELOPMENT: раздел 0.7.7');
  assert.ok(dev.includes('200/200'), 'DEVELOPMENT: счётчик тестов 0.7.7');
  assert.ok(html.includes('FinTech 0.7.74'), 'версия в футере 0.7.7');
  assert.ok(html.includes('Версия 0.7.74'), 'версия в диалоге данных 0.7.7');
  assert.equal(JSON.parse(read('manifest.json')).version, '0.7.74');
  assert.match(read('sw.js'), /const CACHE_NAME = 'fintech-v0\.7\.74';/);
  assert.ok(readme.includes('Версия: 0.7.74'), 'версия в README');
});

// ============================ 0.7.8: платёжные приложения не считаются банковскими ============================

test('0.7.8: Mir Pay/СБПэй и «СБП» в заголовке не считаются банковскими уведомлениями', () => {
  const ts = new Date(2026, 11, 29, 19, 0, 0).getTime();
  const mir = { id: 'nt-mir', pkg: 'ru.nspk.mirpay', title: 'Mir Pay', text: 'Оплата 549 ₽ — карта Мир', ts: ts };
  const sbp = { id: 'nt-sbp', pkg: 'ru.nspk.sbpay', title: 'СБПэй', text: 'Перевод 100 ₽ выполнен', ts: ts };
  const fakeSbp = { id: 'nt-sbp2', pkg: 'com.example.pay', title: 'СБП', text: 'Оплата 500 ₽', ts: ts };
  // сам текст с суммой разбирается, но платёжные приложения кандидатами не становятся
  assert.equal(F.parseBankNotification(mir, { now: ts }).ok, true);
  assert.equal(F.isBankNotificationSource(mir), false);
  assert.equal(F.isBankNotificationSource(sbp), false);
  assert.equal(F.isBankNotificationSource(fakeSbp), false);
  const bank = { id: 'nt-bank', pkg: 'ru.sberbankmobile', title: 'СберБанк', text: 'Покупка 549 ₽', ts: ts };
  assert.equal(F.isBankNotificationSource(bank), true);
  const list = F.collectBankCandidates([mir, sbp, fakeSbp, bank], [], { now: ts });
  assert.deepEqual(list.map((x) => x.id), ['nt-bank']);
});

test('smoke 0.7.8: платёжные приложения (Mir Pay, СБПэй) исключены из банковских уведомлений', () => {
  const base = new URL('./', import.meta.url);
  const read = (rel) => readFileSync(new URL(rel, base), 'utf8');
  const svc = read('android/src/ru/pigibabay/fintech/BankNotificationService.java');
  const model = read('model.js');
  const html = read('index.html');
  const readme = read('README.md');
  const dev = read('DEVELOPMENT.md');
  assert.ok(svc.includes('nspk|mirpay|sbpay'), 'Java: nspk/mirpay/sbpay в NON_BANK_PKG_RE');
  assert.ok(!svc.includes('mkb|zenit|nspk|fintech'), 'Java: nspk убран из BANK_PKG_RE');
  assert.ok(!svc.includes('ситибанк|сбп)'), 'Java: сбп убран из BANK_TITLE_RE');
  assert.ok(model.includes('nspk|mirpay|sbpay'), 'JS: nspk/mirpay/sbpay в BANK_SRC_BAD_PKG_RE');
  assert.ok(!model.includes('mkb|zenit|nspk|fintech'), 'JS: nspk убран из BANK_SRC_PKG_RE');
  assert.ok(!model.includes('ситибанк|сбп)/i'), 'JS: сбп убран из BANK_SRC_TITLE_RE');
  assert.ok(readme.includes('Mir Pay'), 'README: Mir Pay');
  assert.ok(readme.includes('СБПэй'), 'README: СБПэй');
  assert.ok(dev.includes('## Версия 0.7.8 (patch; платёжные приложения не считаются банковскими уведомлениями)'), 'DEVELOPMENT: раздел 0.7.8');
  assert.ok(dev.includes('202/202'), 'DEVELOPMENT: счётчик тестов 0.7.8');
  assert.ok(html.includes('FinTech 0.7.74'), 'версия в футере 0.7.8');
  assert.ok(html.includes('Версия 0.7.74'), 'версия в диалоге данных 0.7.8');
  assert.equal(JSON.parse(read('manifest.json')).version, '0.7.74');
  assert.match(read('sw.js'), /const CACHE_NAME = 'fintech-v0\.7\.74';/);
  assert.ok(readme.includes('Версия: 0.7.74'), 'версия в README');
});

// ============================ 0.7.9: виджет Android и авто-бэкап на телефоне ============================

test('smoke 0.7.9: виджет Android «+/-», авто-бэкап на Android, манифест, ресурсы и сборка', () => {
  const base = new URL('./', import.meta.url);
  const read = (rel) => readFileSync(new URL(rel, base), 'utf8');
  const app = read('app.js');
  const html = read('index.html');
  const readme = read('README.md');
  const dev = read('DEVELOPMENT.md');
  const manifest = read('android/AndroidManifest.xml');
  const build = read('android/build.ps1');
  const activity = read('android/src/ru/pigibabay/fintech/MainActivity.java');
  const widget = read('android/src/ru/pigibabay/fintech/FinTechWidgetProvider.java');
  const layout = read('android/res/layout/fintech_widget.xml');
  const info = read('android/res/xml/fintech_widget_info.xml');
  // виджет
  assert.ok(widget.includes('extends AppWidgetProvider'), 'виджет: AppWidgetProvider');
  assert.ok(widget.includes('ACTION_NEW') && widget.includes('EXTRA_TYPE'), 'виджет: ACTION_NEW/EXTRA_TYPE');
  assert.ok(widget.includes('setOnClickPendingIntent'), 'виджет: setOnClickPendingIntent');
  assert.ok(widget.includes('widget_income') && widget.includes('widget_expense'), 'виджет: id кнопок');
  assert.ok(widget.includes('FLAG_IMMUTABLE'), 'виджет: FLAG_IMMUTABLE');
  assert.ok(layout.includes('widget_income') && layout.includes('widget_expense'), 'layout кнопок');
  assert.ok(layout.includes('Доход') && layout.includes('Расход'), 'подписи кнопок');
  assert.ok(info.includes('@layout/fintech_widget'), 'appwidget-provider: layout');
  assert.ok(manifest.includes('.FinTechWidgetProvider') && manifest.includes('APPWIDGET_UPDATE'), 'манифест: receiver виджета');
  assert.ok(manifest.includes('fintech_widget_info'), 'манифест: meta-data виджета');
  // переход по клику виджета в форму операции
  assert.ok(activity.includes('handleNewOperationIntent') && activity.includes('flushPendingNewOperation'), 'MainActivity: intent виджета');
  assert.ok(activity.includes('onPageFinished'), 'MainActivity: onPageFinished');
  assert.ok(activity.includes('window.__finTechNew'), 'MainActivity: вызов __finTechNew');
  assert.ok(app.includes("window.__finTechNew = function (type) { requestNewOperation(type); }"), 'app.js: __finTechNew');
  assert.ok(app.includes('function requestNewOperation(type)'), 'app.js: requestNewOperation');
  assert.ok(app.includes('function openAddDialog(presetType)'), 'app.js: openAddDialog(presetType)');
  assert.ok(app.includes("const initialType = presetType === 'income' ? 'income' : 'expense'"), 'app.js: тип формы из параметра');
  // авто-бэкап на Android
  assert.ok(app.includes('ANDROID_BACKUP_SUPPORTED') && app.includes('AUTO_BACKUP_SUPPORTED = FSA_SUPPORTED || ANDROID_BACKUP_SUPPORTED'), 'app.js: флаги авто-бэкапа');
  assert.ok(app.includes('function androidChooseAutoBackup()'), 'app.js: androidChooseAutoBackup');
  assert.ok(app.includes('__finTechAutoBackupChosen'), 'app.js: __finTechAutoBackupChosen');
  assert.ok(app.includes('window.FinTechAndroid.writeAutoBackup'), 'app.js: запись через мост');
  assert.ok(app.includes('window.FinTechAndroid.clearAutoBackup'), 'app.js: выключение через мост');
  for (const needle of ['chooseAutoBackupFile', 'autoBackupInfo', 'writeAutoBackup', 'clearAutoBackup', 'REQ_AUTO_BACKUP', 'takePersistableUriPermission', 'getPersistedUriPermissions', 'notifyAutoBackupChosen']) {
    assert.ok(activity.includes(needle), 'MainActivity: нет ' + needle);
  }
  // сборка и доки
  assert.ok(build.includes('--java $genDir'), 'build.ps1: R.java через --java');
  assert.ok(build.includes("Join-Path $PSScriptRoot 'res'"), 'build.ps1: копирует android/res');
  assert.ok(readme.includes('Виджет «+ / −» (Android, 0.7.9)'), 'README: виджет');
  assert.ok(readme.includes('Авто-бэкап в файл (ПК и Android, 0.7.9)'), 'README: авто-бэкап на Android');
  assert.ok(dev.includes('## Версия 0.7.9 (minor; виджет Android «+ / −» и авто-бэкап на телефоне)'), 'DEVELOPMENT: раздел 0.7.9');
  assert.ok(dev.includes('204/204'), 'DEVELOPMENT: счётчик тестов 0.7.9');
  assert.ok(html.includes('FinTech 0.7.74'), 'версия в футере 0.7.9');
  assert.ok(html.includes('Версия 0.7.74'), 'версия в диалоге данных 0.7.9');
  assert.equal(JSON.parse(read('manifest.json')).version, '0.7.74');
  assert.match(read('sw.js'), /const CACHE_NAME = 'fintech-v0\.7\.74';/);
  assert.ok(readme.includes('Версия: 0.7.74'), 'версия в README');
});

test('0.7.9: новая операция по типу (виджет/ярлык) — форма дохода и расхода', () => {
  const base = new URL('./', import.meta.url);
  const read = (rel) => readFileSync(new URL(rel, base), 'utf8');
  const app = read('app.js');
  // ярлык ?new=1&type=income|expense и виджет передают тип в requestNewOperation
  assert.ok(app.includes("if (params.get('new') === '1') requestNewOperation(params.get('type'));"), 'ярлык: type в requestNewOperation');
  assert.ok(app.includes("state.pendingNew = t;"), 'стартовый экран: тип запоминается');
  assert.ok(app.includes('setTimeout(function () { openAddDialog(pendingType); }, 60);'), 'после входа: тип передаётся в openAddDialog');
  // расход по умолчанию: неизвестный/пустой тип даёт expense
  assert.ok(app.includes("const t = type === 'income' ? 'income' : 'expense';"), 'requestNewOperation: неизвестный тип → расход');
  assert.ok(app.includes("state.formType = initialType;"), 'openAddDialog: начальный тип из параметра');
  assert.ok(app.includes("M.listCategories(state.data, initialType)"), 'openAddDialog: категория из списка этого типа');
});


// ============================ 0.7.10: курсы и валюты заметнее ============================

test('0.7.10: ratesHighlights — популярные валюты первыми для плитки курсов', () => {
  const R = 100000000;
  assert.deepEqual(F.ratesHighlights(null), []);
  assert.deepEqual(F.ratesHighlights({ rates: {} }), []);
  const cur = { rates: { GBP: 100 * R, CNY: 12 * R, USD: 80 * R, EUR: 95 * R } };
  assert.deepEqual(F.ratesHighlights(cur).map((x) => x.code), ['USD', 'EUR', 'CNY']);
  assert.equal(F.ratesHighlights(cur)[0].rate, 80 * R);
  assert.deepEqual(F.ratesHighlights({ rates: { GBP: 100 * R, CNY: 12 * R } }).map((x) => x.code), ['CNY', 'GBP']);
  assert.deepEqual(F.ratesHighlights({ rates: { USD: 80 * R, EUR: 95 * R } }, 1).map((x) => x.code), ['USD']);
  assert.deepEqual(F.ratesHighlights({ rates: { USD: 0, EUR: 95 * R } }).map((x) => x.code), ['EUR']);
});

test('smoke 0.7.10: плитка курсов на главной, ссылка из формы операции, версии и доки', () => {
  const base = new URL('./', import.meta.url);
  const read = (rel) => readFileSync(new URL(rel, base), 'utf8');
  const app = read('app.js');
  const html = read('index.html');
  const css = read('styles.css');
  const readme = read('README.md');
  const dev = read('DEVELOPMENT.md');
  // плитка курсов на главной
  assert.ok(html.includes('id="ratesBarBtn"'), 'главная: плитка курсов');
  assert.ok(html.includes('id="ratesBarSub"'), 'главная: подпись курсов');
  assert.ok(html.includes('id="ratesBarChips"'), 'главная: курсы в плитке');
  assert.ok(app.includes('function renderRatesBar()'), 'app.js: renderRatesBar');
  assert.ok(app.includes("$('ratesBarBtn').addEventListener('click', openRatesDialog)"), 'плитка открывает диалог курсов');
  // ссылка из формы операции
  assert.ok(html.includes('id="txFxRatesBtn"'), 'форма: кнопка курсов');
  assert.ok(app.includes("$('txFxRatesBtn').addEventListener('click', openRatesDialog)"), 'кнопка курсов в форме');
  // обновление плитки после смены курсов
  assert.ok(app.includes('renderRatesBar();'), 'плитка обновляется при смене курсов');
  // стили
  assert.ok(css.includes('.rates-bar'), 'стили плитки курсов');
  // доки и версии
  assert.ok(readme.includes('Курсы валют на главной'), 'README: плитка курсов');
  assert.ok(dev.includes('## Версия 0.7.10'), 'DEVELOPMENT: раздел 0.7.10');
  assert.ok(html.includes('FinTech 0.7.74'), 'версия в футере 0.7.10');
  assert.ok(html.includes('Версия 0.7.74'), 'версия в диалоге данных 0.7.10');
  assert.equal(JSON.parse(read('manifest.json')).version, '0.7.74');
  assert.match(read('sw.js'), /const CACHE_NAME = 'fintech-v0\.7\.74';/);
  assert.ok(readme.includes('Версия: 0.7.74'), 'версия в README');
});


// ============================ 0.7.11: счета — сверка, группы, кредитные лимиты, переводы в регулярных ============================

test('0.7.11: счёт — группа и кредитный лимит (валидация, нормализация, баланс, правка)', () => {
  assert.equal(F.MAX_ACCOUNT_GROUP_LEN, 30);
  assert.ok(F.ACCOUNT_KINDS.some((k) => k.key === 'credit' && k.label === 'Кредитная карта'), 'тип «Кредитная карта»');
  const added = F.addAccount(F.emptyData(), { name: 'Халва', kind: 'credit', group: '  Банки   и карты ', initial: '0', creditLimit: '100 000' }, { now: 10, id: 'acc-c' });
  assert.equal(added.ok, true);
  assert.equal(added.account.kind, 'credit');
  assert.equal(added.account.group, 'Банки и карты');
  assert.equal(added.account.creditLimit, 10000000);
  // у обычной карты лимит не хранится
  const card = F.addAccount(F.emptyData(), { name: 'Карта', kind: 'card', creditLimit: '5000' }, { now: 10, id: 'acc-card' });
  assert.equal(card.ok, true);
  assert.equal('creditLimit' in card.account, false);
  // ошибки
  assert.equal(F.addAccount(F.emptyData(), { name: 'X', kind: 'card', group: 'Г'.repeat(31) }).error, 'group');
  assert.equal(F.addAccount(F.emptyData(), { name: 'X', kind: 'credit', creditLimit: 'abc' }).error, 'creditLimit');
  assert.equal(F.addAccount(F.emptyData(), { name: 'X', kind: 'credit', creditLimit: '-500' }).error, 'creditLimit');
  assert.equal(F.addAccount(F.emptyData(), { name: 'X', kind: 'credit', creditLimit: '0' }).account.creditLimit, undefined);
  assert.equal(F.addAccount(F.emptyData(), { name: 'X', kind: 'credit', creditLimit: '' }).account.creditLimit, undefined);
  // баланс: расход уводит в минус → долг и доступный лимит
  const spent = F.addTransaction(added.data, { type: 'expense', amount: '25 000', category: 'Покупки', date: '2026-12-29', accountId: 'acc-c' }, { now: 20 });
  assert.equal(spent.ok, true);
  const bal = F.accountBalances(spent.data);
  const item = bal.items.find((a) => a.id === 'acc-c');
  assert.equal(item.balance, -2500000);
  assert.equal(item.creditLimit, 10000000);
  assert.equal(item.debt, 2500000);
  assert.equal(item.available, 7500000);
  assert.equal(bal.total, -2500000);
  // нормализация: группа и лимит сохраняются, у не-кредитного счёта лимит отбрасывается
  const nd = F.normalizeData(JSON.parse(JSON.stringify(spent.data)));
  const nacc = nd.accounts.find((a) => a.id === 'acc-c');
  assert.equal(nacc.group, 'Банки и карты');
  assert.equal(nacc.creditLimit, 10000000);
  const raw = F.normalizeData({ version: 1, transactions: [], accounts: [
    { id: 'acc-x', name: 'X', kind: 'card', group: '  Группа  ', creditLimit: 500000, createdAt: 1 },
    { id: 'acc-y', name: 'Y', kind: 'credit', creditLimit: 500000, createdAt: 2 }
  ] });
  assert.equal(raw.accounts.find((a) => a.id === 'acc-x').group, 'Группа');
  assert.equal('creditLimit' in raw.accounts.find((a) => a.id === 'acc-x'), false);
  assert.equal(raw.accounts.find((a) => a.id === 'acc-y').creditLimit, 500000);
  // правка: группа и лимит меняются, смена типа убирает лимит
  const ed = F.editAccount(spent.data, 'acc-c', { group: 'Копилки', creditLimit: '200 000' }, { now: 30 });
  assert.equal(ed.ok, true);
  assert.equal(ed.account.group, 'Копилки');
  assert.equal(ed.account.creditLimit, 20000000);
  const asCard = F.editAccount(ed.data, 'acc-c', { kind: 'card' }, { now: 31 });
  assert.equal(asCard.ok, true);
  assert.equal('creditLimit' in asCard.account, false);
  // экспорт/импорт сохраняют группу и лимит
  const exp = F.exportData(spent.data, 40);
  const eacc = exp.accounts.find((a) => a.id === 'acc-c');
  assert.equal(eacc.group, 'Банки и карты');
  assert.equal(eacc.creditLimit, 10000000);
  const imp = F.importData(JSON.stringify(exp));
  const iacc = imp.data.accounts.find((a) => a.id === 'acc-c');
  assert.equal(iacc.group, 'Банки и карты');
  assert.equal(iacc.creditLimit, 10000000);
});

test('0.7.11: accountBalances — группы счетов и итоги по группам', () => {
  let data = F.editAccount(F.emptyData(), 'default', { initial: '1000' }, { now: 1 }).data;
  data = F.addAccount(data, { name: 'Банк А', kind: 'card', group: 'Банки', initial: '5000' }, { now: 2, id: 'acc-a' }).data;
  data = F.addAccount(data, { name: 'Банк Б', kind: 'card', group: 'Банки', initial: '3000' }, { now: 3, id: 'acc-b' }).data;
  data = F.addAccount(data, { name: 'Кошелёк', kind: 'cash', group: 'Наличные', initial: '2000', excluded: true }, { now: 4, id: 'acc-c' }).data;
  let bal = F.accountBalances(data, null);
  assert.deepEqual(bal.groups.map((g) => g.name), ['', 'Банки', 'Наличные']);
  const banks = bal.groups.find((g) => g.name === 'Банки');
  assert.equal(banks.total, 800000);
  assert.equal(banks.complete, true);
  assert.deepEqual(banks.accountIds, ['acc-a', 'acc-b']);
  assert.equal(bal.groups.find((g) => g.name === '').total, 100000);
  assert.equal(bal.groups.find((g) => g.name === 'Наличные').total, 0); // вне баланса не входит в итог
  // валютный счёт без курса → группа неполная, после курса — пересчитывается в рубли
  const usd = F.addAccount(data, { name: 'USD', kind: 'card', group: 'Банки', currency: 'USD', initial: '100' }, { now: 5, id: 'acc-usd' }).data;
  bal = F.accountBalances(usd, null);
  const banksNoRate = bal.groups.find((g) => g.name === 'Банки');
  assert.equal(banksNoRate.total, 800000);
  assert.equal(banksNoRate.complete, false);
  assert.deepEqual(banksNoRate.missingRates, ['USD']);
  const R = 100000000;
  bal = F.accountBalances(usd, { USD: 80 * R });
  const banksRate = bal.groups.find((g) => g.name === 'Банки');
  assert.equal(banksRate.total, 800000 + 800000);
  assert.equal(banksRate.complete, true);
  assert.deepEqual(banksRate.missingRates, []);
});

test('0.7.11: reconcileAccount — сверка баланса создаёт корректирующую операцию', () => {
  const data = F.addAccount(F.emptyData(), { name: 'Карта', kind: 'card', initial: '1000' }, { now: 1, id: 'acc-1' }).data;
  let r = F.reconcileAccount(data, 'acc-1', '1500', { now: 2, today: '2026-12-29' });
  assert.equal(r.ok, true);
  assert.equal(r.delta, 50000);
  assert.equal(r.balance, 150000);
  assert.equal(r.tx.type, 'income');
  assert.equal(r.tx.amount, 50000);
  assert.equal(r.tx.category, 'Другое');
  assert.equal(r.tx.comment, 'Сверка баланса');
  assert.equal(r.tx.date, '2026-12-29');
  assert.equal(r.tx.accountId, 'acc-1');
  assert.equal(F.accountBalances(r.data).items.find((a) => a.id === 'acc-1').balance, 150000);
  // вниз, свои дата и комментарий
  r = F.reconcileAccount(r.data, 'acc-1', '1 200,50', { now: 3, date: '2026-12-30', comment: 'Банкомат' });
  assert.equal(r.ok, true);
  assert.equal(r.delta, -29950);
  assert.equal(r.tx.type, 'expense');
  assert.equal(r.tx.amount, 29950);
  assert.equal(r.tx.date, '2026-12-30');
  assert.equal(r.tx.comment, 'Банкомат');
  // совпадает — без операции
  const same = F.reconcileAccount(r.data, 'acc-1', '1200,50', { now: 4 });
  assert.equal(same.ok, true);
  assert.equal(same.tx, null);
  assert.equal(same.delta, 0);
  assert.equal(same.data.transactions.length, r.data.transactions.length);
  // отрицательный факт (долг)
  const neg = F.reconcileAccount(data, 'acc-1', '-500', { now: 5, today: '2026-12-29' });
  assert.equal(neg.ok, true);
  assert.equal(neg.delta, -150000);
  assert.equal(neg.tx.type, 'expense');
  assert.equal(neg.tx.amount, 150000);
  assert.equal(F.accountBalances(neg.data).items.find((a) => a.id === 'acc-1').balance, -50000);
  // ошибки
  assert.equal(F.reconcileAccount(data, 'acc-1', 'abc').error, 'amount');
  assert.equal(F.reconcileAccount(data, 'nope', '100').error, 'not_found');
  const arch = F.editAccount(F.addAccount(data, { name: 'Старая', initial: '0' }, { now: 6, id: 'acc-2' }).data, 'acc-2', { archived: true }, { now: 7 }).data;
  // 0.7.60: у архивного счёта сверка тоже работает (служебная операция)
  const archRec = F.reconcileAccount(arch, 'acc-2', '100', { now: 75, today: '2026-12-29' });
  assert.equal(archRec.ok, true);
  assert.equal(archRec.delta, 10000);
  assert.equal(archRec.tx.accountId, 'acc-2');
  // валютный счёт: без курса ошибка, с курсом — операция в валюте счёта
  const usd = F.addAccount(data, { name: 'USD', kind: 'card', currency: 'USD', initial: '100' }, { now: 8, id: 'acc-usd' }).data;
  assert.equal(F.reconcileAccount(usd, 'acc-usd', '150', { now: 9 }).error, 'rate');
  const R = 100000000;
  const fx = F.reconcileAccount(usd, 'acc-usd', '150', { now: 9, rates: { USD: 80 * R } });
  assert.equal(fx.ok, true);
  assert.equal(fx.tx.currency, 'USD');
  assert.equal(fx.tx.fxAmount, 5000);
  assert.equal(fx.tx.rate, 80 * R);
  assert.equal(fx.tx.amount, 400000);
  assert.equal(F.accountBalances(fx.data).items.find((a) => a.id === 'acc-usd').balance, 15000);
});

test('0.7.11: регулярный перевод — модель, применение, правка, прогноз, экспорт', () => {
  let data = F.addAccount(F.emptyData(), { name: 'Зарплатная', kind: 'card', initial: '0' }, { now: 1, id: 'acc-1' }).data;
  data = F.addAccount(data, { name: 'Накопления', kind: 'savings', initial: '0' }, { now: 2, id: 'acc-2' }).data;
  // ошибки
  assert.equal(F.addRecurring(data, { type: 'transfer', amount: '100', day: 10 }, { now: 3, today: '2026-12-29' }).error, 'toAccount');
  assert.equal(F.addRecurring(data, { type: 'transfer', amount: '100', day: 10, accountId: 'acc-1', toAccountId: 'acc-1' }, { now: 3, today: '2026-12-29' }).error, 'toAccount');
  assert.equal(F.addRecurring(data, { type: 'transfer', amount: '100', day: 10, accountId: 'default', toAccountId: 'default' }, { now: 3, today: '2026-12-29' }).error, 'toAccount');
  // создание
  const res = F.addRecurring(data, { type: 'transfer', amount: '5 000', day: 10, accountId: 'acc-1', toAccountId: 'acc-2', comment: 'Откладываю', tags: 'x' }, { now: 4, today: '2026-12-29', id: 't1' });
  assert.equal(res.ok, true);
  assert.equal(res.recurring.type, 'transfer');
  assert.equal(res.recurring.accountId, 'acc-1');
  assert.equal(res.recurring.toAccountId, 'acc-2');
  assert.equal(res.recurring.amount, 500000);
  assert.equal(res.recurring.category, undefined);
  assert.equal(res.recurring.tags, undefined);
  assert.equal(res.recurring.nextDate, '2027-01-10');
  data = res.data;
  // применение: перевод, остатки меняются
  const ap = F.applyRecurring(data, '2027-01-10', { now: 5 });
  assert.equal(ap.added, 1);
  const tx1 = ap.transactions[0];
  assert.equal(tx1.type, 'transfer');
  assert.equal(tx1.accountId, 'acc-1');
  assert.equal(tx1.toAccountId, 'acc-2');
  assert.equal(tx1.amount, 500000);
  assert.equal(tx1.id, 'rec-t1-2027-01-10');
  assert.equal(tx1.date, '2027-01-10');
  const bal = F.accountBalances(ap.data, null).items;
  assert.equal(bal.find((a) => a.id === 'acc-1').balance, -500000);
  assert.equal(bal.find((a) => a.id === 'acc-2').balance, 500000);
  assert.equal(F.applyRecurring(ap.data, '2027-01-10', { now: 6 }).added, 0);
  // прогноз: перевод не доход и не расход
  const fc = F.recurringForecast(ap.data, '2027-02-01', { days: 30 });
  assert.equal(fc.items.length, 1);
  assert.equal(fc.items[0].type, 'transfer');
  assert.equal(fc.income, 0);
  assert.equal(fc.expense, 0);
  // правка
  const ed = F.editRecurring(ap.data, 't1', { toAccountId: 'default', amount: '7000' }, { now: 7 });
  assert.equal(ed.ok, true);
  assert.equal(ed.recurring.toAccountId, 'default');
  assert.equal(ed.recurring.amount, 700000);
  assert.equal(F.editRecurring(ap.data, 't1', { toAccountId: 'acc-1' }).error, 'toAccount');
  // нормализация: битые/неполные отбрасываются
  const raw = { version: 1, transactions: [], accounts: [
    { id: 'acc-1', name: 'A', kind: 'card', initial: 0, createdAt: 1 },
    { id: 'acc-2', name: 'B', kind: 'card', initial: 0, createdAt: 2 }
  ], recurring: [
    { id: 'ok', type: 'transfer', amount: 100, day: 5, active: true, accountId: 'acc-1', toAccountId: 'acc-2', startDate: '2027-01-05', nextDate: '2027-01-05', createdAt: 1 },
    { id: 'no-to', type: 'transfer', amount: 100, day: 5, accountId: 'acc-1' },
    { id: 'same', type: 'transfer', amount: 100, day: 5, accountId: 'acc-1', toAccountId: 'acc-1' },
    { id: 'bad-to', type: 'transfer', amount: 100, day: 5, accountId: 'acc-1', toAccountId: 'ghost' }
  ] };
  const nd = F.normalizeData(raw);
  assert.deepEqual(nd.recurring.map((r) => r.id), ['ok']);
  assert.equal(nd.recurring[0].toAccountId, 'acc-2');
  assert.equal(nd.recurring[0].category, undefined);
  // экспорт/импорт сохраняет перевод
  const exp = F.exportData(ed.data, 8);
  assert.equal(exp.recurring[0].toAccountId, 'default');
  const imp = F.importData(JSON.stringify(exp));
  assert.equal(imp.data.recurring[0].type, 'transfer');
  assert.equal(imp.data.recurring[0].toAccountId, 'default');
  // счёт в использовании (получатель перевода) — удалить нельзя
  const inUse = F.addRecurring(data, { type: 'transfer', amount: '100', day: 15, accountId: 'default', toAccountId: 'acc-2' }, { now: 9, today: '2026-12-29', id: 't2' }).data;
  assert.equal(F.accountInUse(inUse, 'acc-2'), true);
  assert.equal(F.removeAccount(inUse, 'acc-2').error, 'in_use');
});

test('smoke 0.7.11: сверка, группы и лимит счёта, перевод в регулярных, версии и доки', () => {
  const base = new URL('./', import.meta.url);
  const read = (rel) => readFileSync(new URL(rel, base), 'utf8');
  const app = read('app.js');
  const html = read('index.html');
  const css = read('styles.css');
  const readme = read('README.md');
  const dev = read('DEVELOPMENT.md');
  // группы и кредитный лимит в форме счёта
  assert.ok(html.includes('id="accountGroupInput"'), 'форма счёта: группа');
  assert.ok(html.includes('id="accountGroupList"'), 'форма счёта: подсказки групп');
  assert.ok(html.includes('id="accountCreditWrap"') && html.includes('id="accountCreditLimitInput"'), 'форма счёта: кредитный лимит');
  // сверка баланса
  assert.ok(html.includes('id="reconcileDialog"') && html.includes('id="reconcileAmountInput"'), 'диалог сверки');
  assert.ok(app.includes('function openReconcileDialog(id)'), 'app.js: openReconcileDialog');
  assert.ok(app.includes('function submitReconcileDialog(e)'), 'app.js: submitReconcileDialog');
  assert.ok(app.includes('M.reconcileAccount('), 'app.js: вызов reconcileAccount');
  assert.ok(app.includes("$('reconcileForm').addEventListener('submit', submitReconcileDialog)"), 'обработчик формы сверки');
  assert.ok(app.includes("btn.dataset.action === 'reconcile'"), 'кнопка сверки в списке счетов');
  // группы в списках
  assert.ok(app.includes('function renderAccountGroups'), 'app.js: группы счетов');
  assert.ok(css.includes('.account-group-head'), 'стили заголовка группы');
  // перевод в регулярных платежах
  assert.ok(html.includes('data-type="transfer"'), 'регулярный: кнопка «Перевод»');
  assert.ok(html.includes('id="recToSelect"'), 'регулярный: счёт-получатель');
  assert.ok(app.includes("toAccountId: state.recToAccount"), 'app.js: toAccountId в saveRec');
  assert.ok(app.includes("r.type === 'transfer'"), 'app.js: отображение перевода в списке');
  // доки и версии
  for (const phrase of ['Сверка баланса', 'Группы счетов', 'Кредитная карта', 'Кредитный лимит', 'Переводы в регулярных платежах']) {
    assert.ok(readme.includes(phrase), 'README: ' + phrase);
  }
  assert.ok(dev.includes('## Версия 0.7.11'), 'DEVELOPMENT: раздел 0.7.11');
  assert.ok(html.includes('FinTech 0.7.74'), 'версия в футере 0.7.11');
  assert.ok(html.includes('Версия 0.7.74'), 'версия в диалоге данных 0.7.11');
  assert.equal(JSON.parse(read('manifest.json')).version, '0.7.74');
  assert.match(read('sw.js'), /const CACHE_NAME = 'fintech-v0\.7\.74';/);
  assert.ok(readme.includes('Версия: 0.7.74'), 'версия в README');
});


// ============================ 0.7.12: долги и кредиты ============================

test('0.7.12: долг — создание, валидация, нормализация, правка, удаление, экспорт', () => {
  assert.equal(F.MAX_DEBTS, 50);
  assert.equal(F.MAX_DEBT_TITLE_LEN, 60);
  assert.deepEqual(F.DEBT_DIRECTIONS.map((d) => d.key), ['owe', 'lend']);
  assert.ok(F.DEBT_DIRECTIONS.find((d) => d.key === 'owe').label === 'Я должен');
  assert.ok(F.DEBT_DIRECTIONS.find((d) => d.key === 'lend').label === 'Мне должны');

  // полный долг: кредит с ежемесячным платежом и ставкой
  const r1 = F.addDebt(F.emptyData(), {
    title: '  Сбер —   ипотека ', direction: 'owe', principal: '1 000 000', paid: '0',
    date: '2026-12-01', dueDate: '2036-12-01', rate: '12,5', monthlyPayment: '15 000',
    paymentDay: 15, note: 'Квартира'
  }, { now: 10, id: 'deb-1' });
  assert.equal(r1.ok, true);
  assert.equal(r1.debt.id, 'deb-1');
  assert.equal(r1.debt.title, 'Сбер — ипотека');
  assert.equal(r1.debt.direction, 'owe');
  assert.equal(r1.debt.principal, 100000000);
  assert.equal(r1.debt.paid, 0);
  assert.equal(r1.debt.date, '2026-12-01');
  assert.equal(r1.debt.dueDate, '2036-12-01');
  assert.equal(r1.debt.rateBp, 1250);
  assert.equal(r1.debt.monthlyPayment, 1500000);
  assert.equal(r1.debt.paymentDay, 15);
  assert.equal(r1.debt.note, 'Квартира');
  assert.equal(r1.debt.createdAt, 10);
  assert.equal(r1.data.debts.length, 1);

  // минимальный долг: дата по умолчанию — сегодня, необязательные поля не хранятся
  const r2 = F.addDebt(F.emptyData(), { title: 'Иван', direction: 'lend', principal: '5000' }, { now: 11, today: '2026-12-29', id: 'deb-2' });
  assert.equal(r2.ok, true);
  assert.equal(r2.debt.direction, 'lend');
  assert.equal(r2.debt.principal, 500000);
  assert.equal(r2.debt.paid, 0);
  assert.equal(r2.debt.date, '2026-12-29');
  for (const k of ['dueDate', 'rateBp', 'monthlyPayment', 'paymentDay', 'note']) {
    assert.equal(k in r2.debt, false, 'лишнее поле ' + k);
  }

  // ошибки
  const base = { title: 'X', direction: 'owe', principal: '100' };
  assert.equal(F.addDebt(F.emptyData(), null).error, 'type');
  assert.equal(F.addDebt(F.emptyData(), { ...base, title: '  ' }).error, 'title');
  assert.equal(F.addDebt(F.emptyData(), { ...base, title: 'Я'.repeat(61) }).error, 'title');
  assert.equal(F.addDebt(F.emptyData(), { ...base, direction: 'x' }).error, 'direction');
  assert.equal(F.addDebt(F.emptyData(), { ...base, direction: '' }).error, 'direction');
  assert.equal(F.addDebt(F.emptyData(), { ...base, principal: '0' }).error, 'principal');
  assert.equal(F.addDebt(F.emptyData(), { ...base, principal: 'abc' }).error, 'principal');
  assert.equal(F.addDebt(F.emptyData(), { ...base, paid: 'abc' }).error, 'paid');
  assert.equal(F.addDebt(F.emptyData(), { ...base, paid: '-5' }).error, 'paid');
  assert.equal(F.addDebt(F.emptyData(), { ...base, paid: '101' }).error, 'paid');
  assert.equal(F.addDebt(F.emptyData(), { ...base, date: '2026-13-40' }).error, 'date');
  assert.equal(F.addDebt(F.emptyData(), { ...base, date: '2026-12-10', dueDate: '2026-12-09' }).error, 'dueDate');
  assert.equal(F.addDebt(F.emptyData(), { ...base, dueDate: 'завтра' }).error, 'dueDate');
  assert.equal(F.addDebt(F.emptyData(), { ...base, rate: 'abc' }).error, 'rate');
  assert.equal(F.addDebt(F.emptyData(), { ...base, rate: '-5' }).error, 'rate');
  assert.equal(F.addDebt(F.emptyData(), { ...base, rate: '1001' }).error, 'rate');
  assert.equal(F.addDebt(F.emptyData(), { ...base, monthlyPayment: 'abc' }).error, 'monthlyPayment');
  assert.equal(F.addDebt(F.emptyData(), { ...base, monthlyPayment: '0' }).debt.monthlyPayment, undefined);
  assert.equal(F.addDebt(F.emptyData(), { ...base, paymentDay: 10 }).error, 'monthlyPayment');
  assert.equal(F.addDebt(F.emptyData(), { ...base, monthlyPayment: '1000' }).error, 'paymentDay');
  assert.equal(F.addDebt(F.emptyData(), { ...base, monthlyPayment: '1000', paymentDay: 0 }).error, 'paymentDay');
  assert.equal(F.addDebt(F.emptyData(), { ...base, monthlyPayment: '1000', paymentDay: 32 }).error, 'paymentDay');
  assert.equal(F.addDebt(F.emptyData(), { ...base, note: 'Я'.repeat(201) }).error, 'note');
  // нулевая ставка — то же, что не задана
  assert.equal(F.addDebt(F.emptyData(), { ...base, rate: '0' }).debt.rateBp, undefined);

  // лимит
  let many = F.emptyData();
  for (let i = 0; i < F.MAX_DEBTS; i++) {
    const r = F.addDebt(many, { title: 'Долг ' + i, direction: 'owe', principal: '100' }, { now: 100 + i, id: 'd-' + i });
    assert.equal(r.ok, true);
    many = r.data;
  }
  assert.equal(F.addDebt(many, { title: 'Лишний', direction: 'owe', principal: '100' }).error, 'limit');

  // нормализация: битые отбрасываются, дубли id — тоже
  const raw = F.normalizeData({ version: 1, transactions: [], debts: [
    { id: 'ok', title: ' Ok ', direction: 'owe', principal: 100000, paid: 50000, date: '2026-12-01', dueDate: '2027-01-01', rateBp: 1250, monthlyPayment: 10000, paymentDay: 5, note: ' n ', createdAt: 1 },
    { id: 'ok', title: 'Дубль', direction: 'owe', principal: 100, date: '2026-12-01' },
    { id: 'no-title', direction: 'owe', principal: 100, date: '2026-12-01' },
    { id: 'bad-dir', title: 'X', direction: 'x', principal: 100, date: '2026-12-01' },
    { id: 'bad-principal', title: 'X', direction: 'owe', principal: 0, date: '2026-12-01' },
    { id: 'paid-gt', title: 'X', direction: 'owe', principal: 100, paid: 200, date: '2026-12-01' },
    { id: 'bad-date', title: 'X', direction: 'owe', principal: 100, date: '2026-02-30' },
    { id: 'half', title: 'Half', direction: 'lend', principal: 100, date: '2026-12-01', monthlyPayment: 10000 },
    { id: 'half2', title: 'Half2', direction: 'lend', principal: 100, date: '2026-12-01', paymentDay: 3 }
  ] });
  assert.deepEqual(raw.debts.map((d) => d.id), ['ok']);
  assert.equal(raw.debts[0].rateBp, 1250);
  assert.equal(raw.debts[0].note, 'n');

  // правка: меняем поля и сбрасываем необязательные
  const ed = F.editDebt(r1.data, 'deb-1', { principal: '900 000', paid: '100 000', rate: '', monthlyPayment: '', paymentDay: '', dueDate: '', note: '' }, { now: 20 });
  assert.equal(ed.ok, true);
  assert.equal(ed.debt.principal, 90000000);
  assert.equal(ed.debt.paid, 10000000);
  for (const k of ['dueDate', 'rateBp', 'monthlyPayment', 'paymentDay', 'note']) {
    assert.equal(k in ed.debt, false, 'после сброса нет ' + k);
  }
  assert.equal(F.editDebt(r1.data, 'deb-1', { principal: '10', paid: '200' }).error, 'paid');
  assert.equal(F.editDebt(r1.data, 'deb-1', { paid: '200000000' }).error, 'paid');
  assert.equal(F.editDebt(r1.data, 'nope', { title: 'X' }).error, 'not_found');
  const ed2 = F.editDebt(r1.data, 'deb-1', { title: 'ВТБ', direction: 'lend', paymentDay: '' }, { now: 21 });
  assert.equal(ed2.ok, false); // ежемесячный платёж есть, дня нет — 'paymentDay'
  assert.equal(ed2.error, 'paymentDay');

  // удаление
  assert.equal(F.removeDebt(r1.data, 'deb-1').data.debts, undefined);
  assert.equal(F.removeDebt(r1.data, 'nope').error, 'not_found');

  // экспорт/импорт
  const exp = F.exportData(r1.data, 30);
  assert.equal(exp.debts.length, 1);
  assert.equal(exp.debts[0].rateBp, 1250);
  assert.equal(exp.debts[0].monthlyPayment, 1500000);
  assert.equal(exp.debts[0].paymentDay, 15);
  const imp = F.importData(JSON.stringify(exp));
  assert.equal(imp.ok, true);
  assert.equal(imp.data.debts.length, 1);
  assert.equal(imp.data.debts[0].note, 'Квартира');
  const impBad = F.importData(JSON.stringify({ version: 1, transactions: [], debts: [{ id: 'x', title: '', direction: 'owe', principal: 1, date: '2026-12-01' }, exp.debts[0]] }));
  assert.equal(impBad.skipped, 1);
  assert.equal(impBad.data.debts.length, 1);
});

test('0.7.12: платёж по долгу создаёт операцию и уменьшает остаток', () => {
  let data = F.addAccount(F.emptyData(), { name: 'Карта', kind: 'card', initial: '10000' }, { now: 1, id: 'acc-1' }).data;
  data = F.addDebt(data, { title: 'Сбер — ипотека', direction: 'owe', principal: '100 000' }, { now: 2, today: '2026-12-29', id: 'deb-1' }).data;
  data = F.addDebt(data, { title: 'Иван', direction: 'lend', principal: '5000' }, { now: 3, today: '2026-12-29', id: 'deb-2' }).data;

  // платёж по своему долгу — расход, счёт уменьшается
  const p1 = F.addDebtPayment(data, 'deb-1', { amount: '15 000', date: '2026-12-31', accountId: 'acc-1' }, { now: 4, today: '2026-12-29' });
  assert.equal(p1.ok, true);
  assert.equal(p1.debt.paid, 1500000);
  assert.equal(p1.tx.type, 'expense');
  assert.equal(p1.tx.amount, 1500000);
  assert.equal(p1.tx.category, 'Другое');
  assert.equal(p1.tx.comment, 'Платёж по долгу: Сбер — ипотека');
  assert.equal(p1.tx.date, '2026-12-31');
  assert.equal(p1.tx.accountId, 'acc-1');
  assert.equal(p1.data.transactions.length, 1);
  assert.equal(F.accountBalances(p1.data).items.find((a) => a.id === 'acc-1').balance, 1000000 - 1500000);
  data = p1.data;

  // возврат долга — доход на основной счёт, дата по умолчанию — сегодня
  const p2 = F.addDebtPayment(data, 'deb-2', { amount: '3 000' }, { now: 5, today: '2026-12-29' });
  assert.equal(p2.ok, true);
  assert.equal(p2.debt.paid, 300000);
  assert.equal(p2.tx.type, 'income');
  assert.equal(p2.tx.amount, 300000);
  assert.equal(p2.tx.category, 'Возврат');
  assert.equal(p2.tx.comment, 'Возврат долга: Иван');
  assert.equal(p2.tx.date, '2026-12-29');
  assert.equal(p2.tx.accountId, undefined);
  data = p2.data;

  // свой комментарий
  const p3 = F.addDebtPayment(data, 'deb-2', { amount: '1 000', comment: 'Часть долга' }, { now: 6, today: '2026-12-29' });
  assert.equal(p3.ok, true);
  assert.equal(p3.tx.comment, 'Часть долга');
  data = p3.data;

  // последний платёж = остаток → долг закрыт
  const p4 = F.addDebtPayment(data, 'deb-2', { amount: '1 000' }, { now: 7, today: '2026-12-29' });
  assert.equal(p4.ok, true);
  assert.equal(p4.debt.paid, 500000);
  assert.equal(F.debtStatus(p4.data, '2026-12-29').find((d) => d.id === 'deb-2').done, true);
  assert.equal(p4.tx.type, 'income');

  // ошибки
  assert.equal(F.addDebtPayment(data, 'nope', { amount: '100' }).error, 'not_found');
  assert.equal(F.addDebtPayment(data, 'deb-1', { amount: 'abc' }).error, 'amount');
  assert.equal(F.addDebtPayment(data, 'deb-1', { amount: '0' }).error, 'amount');
  assert.equal(F.addDebtPayment(data, 'deb-1', { amount: '200 000' }).error, 'overpay');
  assert.equal(F.addDebtPayment(data, 'deb-1', { amount: '100', date: '2026-13-01' }).error, 'date');
  assert.equal(F.addDebtPayment(data, 'deb-1', { amount: '100', accountId: 'ghost' }).error, 'account');
  const arch = F.editAccount(data, 'acc-1', { archived: true }, { now: 8 }).data;
  assert.equal(F.addDebtPayment(arch, 'deb-1', { amount: '100', accountId: 'acc-1' }).error, 'account');
  const usd = F.addAccount(data, { name: 'USD', kind: 'card', currency: 'USD', initial: '10' }, { now: 9, id: 'acc-usd' }).data;
  assert.equal(F.addDebtPayment(usd, 'deb-1', { amount: '100', accountId: 'acc-usd' }).error, 'accountCurrency');
  // при ошибке данные не меняются
  const before = JSON.stringify(data);
  F.addDebtPayment(data, 'deb-1', { amount: '200 000' });
  assert.equal(JSON.stringify(data), before);
  // платёж по закрытому долгу (0.7.17: отдельная ошибка 'closed' — в т.ч. для прощённых долгов)
  const closedPay = F.addDebtPayment(p4.data, 'deb-2', { amount: '100' }, { now: 9, today: '2026-12-29' });
  assert.equal(closedPay.error, 'closed');
  assert.equal(p4.tx.category, 'Возврат');

  // «Деньги переходят сейчас»: долг создаёт операцию со счёта
  let cash = F.addAccount(F.emptyData(), { name: 'Наличные', kind: 'cash', initial: '50 000' }, { now: 1, id: 'acc-cash' }).data;
  const lent = F.addDebt(cash, { title: 'Петя', direction: 'lend', principal: '10 000', moneyFlow: 'now', accountId: 'acc-cash', date: '2026-12-28' }, { now: 10, today: '2026-12-29', id: 'deb-lent' });
  assert.equal(lent.ok, true);
  assert.equal(lent.tx.type, 'expense');
  assert.equal(lent.tx.amount, 1000000);
  assert.equal(lent.tx.category, 'Другое');
  assert.equal(lent.tx.comment, 'Дал в долг: Петя');
  assert.equal(lent.tx.date, '2026-12-28');
  assert.equal(lent.tx.accountId, 'acc-cash');
  assert.equal(lent.data.transactions.length, 1);
  assert.equal(F.accountBalances(lent.data).items.find((a) => a.id === 'acc-cash').balance, 5000000 - 1000000);
  // «Я должен», деньги пришли сейчас — доход
  const borrowed = F.addDebt(cash, { title: 'Банк', direction: 'owe', principal: '30 000', moneyFlow: 'now', accountId: 'acc-cash' }, { now: 11, today: '2026-12-29', id: 'deb-borrowed' });
  assert.equal(borrowed.ok, true);
  assert.equal(borrowed.tx.type, 'income');
  assert.equal(borrowed.tx.amount, 3000000);
  assert.equal(borrowed.tx.category, 'Другое');
  assert.equal(borrowed.tx.comment, 'Занял: Банк');
  assert.equal(borrowed.tx.date, '2026-12-29');
  assert.equal(F.accountBalances(borrowed.data).items.find((a) => a.id === 'acc-cash').balance, 5000000 + 3000000);
  // без moneyFlow или «долг уже был» — операция не создаётся
  const past1 = F.addDebt(cash, { title: 'Старый', direction: 'owe', principal: '100' }, { now: 12, today: '2026-12-29', id: 'deb-old' });
  assert.equal(past1.ok, true);
  assert.equal(past1.tx, null);
  assert.equal(past1.data.transactions.length, 0);
  const past2 = F.addDebt(cash, { title: 'Старый 2', direction: 'lend', principal: '100', moneyFlow: 'past' }, { now: 13, today: '2026-12-29', id: 'deb-old2' });
  assert.equal(past2.ok, true);
  assert.equal(past2.tx, null);
  assert.equal(past2.data.transactions.length, 0);
  // ошибки счёта: долг не создаётся, операция не появляется
  assert.equal(F.addDebt(cash, { title: 'X', direction: 'lend', principal: '100', moneyFlow: 'now', accountId: 'ghost' }, { now: 14 }).error, 'account');
  const cashArch = F.editAccount(cash, 'acc-cash', { archived: true }, { now: 15 }).data;
  assert.equal(F.addDebt(cashArch, { title: 'X', direction: 'lend', principal: '100', moneyFlow: 'now', accountId: 'acc-cash' }, { now: 16 }).error, 'account');
  const usdCash = F.addAccount(cash, { name: 'USD', kind: 'card', currency: 'USD', initial: '100' }, { now: 17, id: 'acc-usd-cash' }).data;
  assert.equal(F.addDebt(usdCash, { title: 'X', direction: 'lend', principal: '100', moneyFlow: 'now', accountId: 'acc-usd-cash' }, { now: 18 }).error, 'accountCurrency');
  // по умолчанию счёт «Основной»
  const defNow = F.addDebt(F.emptyData(), { title: 'Вася', direction: 'lend', principal: '500', moneyFlow: 'now' }, { now: 19, today: '2026-12-29', id: 'deb-def' });
  assert.equal(defNow.ok, true);
  assert.equal(defNow.tx.accountId, undefined);
  assert.equal(defNow.tx.type, 'expense');
  assert.equal(defNow.data.transactions.length, 1);
});

test('0.7.12: статусы, итоги и напоминания по долгам', () => {
  let data = F.addDebt(F.emptyData(), { title: 'Ипотека', direction: 'owe', principal: '1 000 000', paid: '250 000', date: '2026-12-01', dueDate: '2027-01-05', monthlyPayment: '50 000', paymentDay: 15 }, { now: 1, id: 'deb-1' }).data;
  data = F.addDebt(data, { title: 'Иван', direction: 'lend', principal: '10 000', date: '2026-12-01', dueDate: '2026-12-20' }, { now: 2, id: 'deb-2' }).data;
  data = F.addDebt(data, { title: 'Закрытый', direction: 'owe', principal: '500', paid: '500', date: '2026-12-01', dueDate: '2026-12-25' }, { now: 3, id: 'deb-3' }).data;
  data = F.addDebt(data, { title: 'Машина', direction: 'lend', principal: '300 000', date: '2026-12-01', dueDate: '2027-06-01', monthlyPayment: '10 000', paymentDay: 31 }, { now: 4, id: 'deb-4' }).data;
  // обычный долг без срока и платежей
  data = F.addDebt(data, { title: 'Маме', direction: 'owe', principal: '2 000', date: '2026-12-01' }, { now: 5, id: 'deb-5' }).data;

  const st = F.debtStatus(data, '2026-12-29');
  const s1 = st.find((d) => d.id === 'deb-1');
  assert.equal(s1.paid, 25000000);
  assert.equal(s1.left, 75000000);
  assert.equal(s1.share, 0.25);
  assert.equal(s1.done, false);
  assert.equal(s1.daysLeft, 7);
  assert.equal(s1.overdue, false);
  // 0.7.19: якорный график — 250 000 уже выплачено = 5 платежей по 50 000 → следующий платёж 15.05.2027
  assert.deepEqual(s1.nextPayment, { date: '2027-05-15', days: 137 });
  const s2 = st.find((d) => d.id === 'deb-2');
  assert.equal(s2.left, 1000000);
  assert.equal(s2.daysLeft, 0);
  assert.equal(s2.overdue, true);
  assert.equal(s2.nextPayment, null);
  const s3 = st.find((d) => d.id === 'deb-3');
  assert.equal(s3.done, true);
  assert.equal(s3.left, 0);
  assert.equal(s3.overdue, false);
  assert.equal(s3.nextPayment, null);
  const s4 = st.find((d) => d.id === 'deb-4');
  assert.deepEqual(s4.nextPayment, { date: '2026-12-31', days: 2 });
  assert.equal(s4.daysLeft, 154);
  assert.equal(s4.overdue, false);
  const s5 = st.find((d) => d.id === 'deb-5');
  assert.equal(s5.daysLeft, null);
  assert.equal(s5.overdue, false);
  assert.equal(s5.nextPayment, null);

  // день платежа 31 в коротком феврале; день платежа 29 в невисокосном феврале (дата долга — 1 февраля)
  let feb = F.addDebt(F.emptyData(), { title: 'Фев', direction: 'owe', principal: '1000', date: '2027-02-01', monthlyPayment: '100', paymentDay: 31 }, { now: 6, id: 'feb' }).data;
  assert.deepEqual(F.debtStatus(feb, '2027-02-10')[0].nextPayment, { date: '2027-02-28', days: 18 });
  feb = F.addDebt(F.emptyData(), { title: 'Фев29', direction: 'owe', principal: '1000', date: '2027-02-01', monthlyPayment: '100', paymentDay: 29 }, { now: 7, id: 'feb29' }).data;
  assert.deepEqual(F.debtStatus(feb, '2027-02-10')[0].nextPayment, { date: '2027-02-28', days: 18 });
  // в день платежа — 0 дней и сегодняшняя дата
  assert.deepEqual(F.debtStatus(feb, '2027-02-28')[0].nextPayment, { date: '2027-02-28', days: 0 });
  // 0.7.19: пропущенный платёж остаётся в графике просроченным
  assert.deepEqual(F.debtStatus(feb, '2027-03-01')[0].nextPayment, { date: '2027-02-28', days: -1 });
  // новый долг после дня платежа — следующий месяц
  const mar = F.addDebt(F.emptyData(), { title: 'Март', direction: 'owe', principal: '1000', date: '2027-03-01', monthlyPayment: '100', paymentDay: 29 }, { now: 15, id: 'mar' }).data;
  assert.deepEqual(F.debtStatus(mar, '2027-03-01')[0].nextPayment, { date: '2027-03-29', days: 28 });

  const sum = F.debtSummary(data, '2026-12-29');
  assert.equal(sum.owe, 75200000);
  assert.equal(sum.lend, 31000000);
  assert.equal(sum.items.length, 5);
  // напоминания: просрочка по сроку (Иван, 0 дн.), скоро срок (Ипотека, 7 дн.), скорый платёж (Машина, 2 дн.)
  assert.deepEqual(sum.reminders.map((r) => [r.id, r.kind, r.date, r.days]), [
    ['deb-2', 'overdue', '2026-12-20', 0],
    ['deb-4', 'payment', '2026-12-31', 2],
    ['deb-1', 'due', '2027-01-05', 7]
  ]);
  assert.equal(sum.reminders.find((r) => r.id === 'deb-4').amount, 1000000);
  assert.equal(sum.reminders.find((r) => r.id === 'deb-1').amount, 75000000);
  // в день платежа — платёж попадает в напоминания (долг с датой после предыдущего дня платежа)
  const pdToday = F.addDebt(F.emptyData(), { title: 'Платёж сегодня', direction: 'owe', principal: '1000', date: '2027-02-01', monthlyPayment: '100', paymentDay: 31 }, { now: 14, id: 'pdt', today: '2027-02-01' }).data;
  const sumPayToday = F.debtSummary(pdToday, '2027-02-28');
  const rPay = sumPayToday.reminders.find((r) => r.id === 'pdt' && r.kind === 'payment');
  assert.ok(rPay && rPay.date === '2027-02-28' && rPay.days === 0, 'платёж в день платежа');
});

test('smoke 0.7.12: раздел долгов, диалоги, напоминание, стили, доки, версии', () => {
  const base = new URL('./', import.meta.url);
  const read = (rel) => readFileSync(new URL(rel, base), 'utf8');
  const app = read('app.js');
  const html = read('index.html');
  const css = read('styles.css');
  const readme = read('README.md');
  const dev = read('DEVELOPMENT.md');
  for (const id of [
    'debtsSection', 'debtList', 'debtEmpty', 'addDebtBtn', 'debtTotals', 'debtBar', 'debtBarText',
    'debtDialog', 'debtForm', 'debtDialogTitle', 'debtTitleInput', 'debtDirSeg', 'debtFlowBlock',
    'debtFlowSeg', 'debtFlowHint', 'debtAccountWrap', 'debtAccountSelect', 'debtPrincipalInput',
    'debtPaidInput', 'debtPaidWrap', 'debtDateInput', 'debtDueDateInput', 'debtRateInput', 'debtMonthlyInput',
    'debtDaySelect', 'debtNoteInput', 'debtError', 'debtCloseBtn', 'debtCancelBtn', 'debtSaveBtn',
    'debtPayDialog', 'debtPayForm', 'debtPayTitle', 'debtPayName', 'debtPayLeft', 'debtPayAmountInput',
    'debtPayDateInput', 'debtPayAccountSelect', 'debtPayCommentInput', 'debtPayError', 'debtPayCloseBtn',
    'debtPayCancelBtn', 'debtPaySaveBtn'
  ]) {
    assert.ok(html.includes('id="' + id + '"'), 'нет элемента #' + id);
  }
  assert.ok(html.includes('data-dir="owe"') && html.includes('data-dir="lend"'), 'направление долга в разметке');
  assert.ok(html.includes('data-flow="now"') && html.includes('data-flow="past"'), 'движение денег по долгу в разметке');
  for (const needle of [
    'function renderDebts()', 'function renderDebtBar()', 'function renderDebtDir()', 'function renderDebtFlow()',
    'function openDebtDialog(id)', 'function saveDebt(e)',
    'function openDebtPayDialog(', 'function submitDebtPay(e)', 'function debtErrorText(code)',
    'M.addDebt(', 'M.editDebt(', 'M.removeDebt(', 'M.addDebtPayment(', 'M.debtStatus(', 'M.debtSummary('
  ]) {
    assert.ok(app.includes(needle), 'app.js: ' + needle);
  }
  for (const did of ['debtDialog', 'debtPayDialog']) {
    assert.ok(app.includes("'" + did + "'"), 'закрытие по фону/Esc: ' + did);
  }
  // 0.7.12: долги учтены в «Данных», импорте, очистке и профилях; ошибки счёта/малой разницы; смена дня
  assert.ok(app.includes('dn === 0'), 'долги в пустоте «Данных»');
  assert.ok(app.includes("'долгов: ' + dn"), 'долги в счётчике «Данных»');
  assert.ok(app.includes('debtCount === 0'), 'долги в проверке импорта');
  assert.ok(app.includes("'долги и кредиты (' + dn + ')'"), 'долги в очистке данных');
  assert.ok(app.includes('code === \'fxAmount\''), 'текст ошибки малой разницы сверки');
  assert.ok(app.includes('renderedDay'), 'перерисовка при смене дня');
  assert.ok(app.includes('debtPaidWrap'), 'поле «Уже выплачено» скрывается при «сейчас»');
  for (const cls of ['.debt-item', '.debt-bar', '.debt-list', '.debt-nums', '.debt-section']) {
    assert.ok(css.includes(cls), 'styles.css: ' + cls);
  }
  for (const phrase of ['Долги и кредиты', 'Я должен', 'Мне должны', 'Ежемесячный платёж', 'напомин']) {
    assert.ok(readme.includes(phrase), 'README: ' + phrase);
  }
  assert.ok(dev.includes('## Версия 0.7.12'), 'DEVELOPMENT: раздел 0.7.12');
  assert.ok(!dev.includes('Долги и кредиты (0.7.x/0.8.0'), 'DEVELOPMENT: бэклог без долгов');
  assert.ok(html.includes('FinTech 0.7.74'), 'версия в футере 0.7.12');
  assert.ok(html.includes('Версия 0.7.74'), 'версия в диалоге данных 0.7.12');
  assert.equal(JSON.parse(read('manifest.json')).version, '0.7.74');
  assert.match(read('sw.js'), /const CACHE_NAME = 'fintech-v0\.7\.74';/);
  assert.ok(readme.includes('Версия: 0.7.74'), 'версия в README');
});


test('0.7.12: правка долга, paymentDay 0, дата и будущие платежи', () => {
  // частичный editDebt для долга без ежемесячного платежа (раньше падал на paymentDay: 0)
  const e = F.addDebt(F.emptyData(), { title: 'Без платежа', direction: 'owe', principal: '100', date: '2026-01-05' }, { now: 1, id: 'e1' }).data;
  const pe = F.editDebt(e, 'e1', { title: 'Переименован' }, { now: 2 });
  assert.equal(pe.ok, true);
  assert.equal(pe.debt.title, 'Переименован');
  assert.equal('paymentDay' in pe.debt, false);
  const pe0 = F.editDebt(e, 'e1', { paymentDay: 0 }, { now: 3 });
  assert.equal(pe0.ok, true);
  assert.equal('paymentDay' in pe0.debt, false);
  const pd0 = F.addDebt(F.emptyData(), { title: 'День 0', direction: 'owe', principal: '100', paymentDay: 0 }, { today: '2026-12-29' });
  assert.equal(pd0.ok, true);
  assert.equal('paymentDay' in pd0.debt, false);
  assert.equal(F.buildDebt({ title: 'X', direction: 'owe', principal: '100', paymentDay: '0' }).debt.paymentDay, undefined);
  // сброс пары «платёж + день» нулями
  const w = F.addDebt(F.emptyData(), { title: 'С платежом', direction: 'owe', principal: '1000', monthlyPayment: '100', paymentDay: 5 }, { today: '2026-12-29', id: 'w1' }).data;
  const w0 = F.editDebt(w, 'w1', { monthlyPaymentKopecks: 0, paymentDay: 0 }, { now: 4 });
  assert.equal(w0.ok, true);
  assert.equal(w0.debt.monthlyPayment, undefined);
  assert.equal(w0.debt.paymentDay, undefined);
  assert.equal(F.editDebt(w, 'w1', { paymentDay: '' }, { now: 5 }).error, 'paymentDay');
  // пустая дата в правке сохраняет прежнюю, а не ставит сегодня
  const edDate = F.editDebt(e, 'e1', { date: '' }, { now: 6, today: '2026-12-29' });
  assert.equal(edDate.ok, true);
  assert.equal(edDate.debt.date, '2026-01-05');
  // «Деньги переходят сейчас» + «уже выплачено» — ошибка paid (счёт и долг не расходятся)
  assert.equal(F.addDebt(F.emptyData(), { title: 'X', direction: 'lend', principal: '1000', paid: '300', moneyFlow: 'now' }, { now: 7, today: '2026-12-29' }).error, 'paid');

  // будущий долг: nextPayment не раньше даты долга, напоминаний до начала нет
  const fut = F.addDebt(F.emptyData(), { title: 'Будущий', direction: 'owe', principal: '1000', date: '2027-02-10', monthlyPayment: '100', paymentDay: 5 }, { now: 8, today: '2026-12-29', id: 'fut' }).data;
  assert.deepEqual(F.debtStatus(fut, '2026-12-29')[0].nextPayment, { date: '2027-03-05', days: 66 });
  assert.equal(F.debtSummary(fut, '2026-12-29').reminders.length, 0);
  const fut2 = F.addDebt(F.emptyData(), { title: 'Будущий 2', direction: 'owe', principal: '1000', date: '2027-06-15', monthlyPayment: '100', paymentDay: 10 }, { now: 9, today: '2026-12-01', id: 'fut2' }).data;
  assert.deepEqual(F.debtStatus(fut2, '2026-12-01')[0].nextPayment, { date: '2027-07-10', days: 221 });

  // платёж раньше даты долга запрещён
  const p = F.addDebtPayment(e, 'e1', { amount: '10', date: '2025-12-31' }, { now: 10, today: '2026-12-29' });
  assert.equal(p.ok, false);
  assert.equal(p.error, 'date');
  // платёж в дату долга — можно
  assert.equal(F.addDebtPayment(e, 'e1', { amount: '10', date: '2026-01-05' }, { now: 11 }).ok, true);

  // граница «за 7 дней» для ежемесячного платежа и «срок сегодня» — due, не overdue
  // 0.7.19: дата долга после дня платежа (6 декабря), чтобы ближайший платёж был 5 января
  const b1 = F.addDebt(F.emptyData(), { title: 'Ровно 7', direction: 'owe', principal: '1000', date: '2026-12-06', dueDate: '2027-01-05', monthlyPayment: '100', paymentDay: 5 }, { now: 12, today: '2026-12-29', id: 'b1' }).data;
  const s1 = F.debtSummary(b1, '2026-12-29');
  assert.deepEqual(s1.reminders.map((r) => r.kind).sort(), ['due', 'payment']);
  assert.deepEqual(s1.reminders.find((r) => r.kind === 'payment'), { id: 'b1', title: 'Ровно 7', kind: 'payment', date: '2027-01-05', days: 7, amount: 10000 });
  const b2 = F.addDebt(F.emptyData(), { title: 'Срок сегодня', direction: 'owe', principal: '1000', date: '2026-12-01', dueDate: '2026-12-29' }, { now: 13, today: '2026-12-29', id: 'b2' }).data;
  const st2 = F.debtStatus(b2, '2026-12-29')[0];
  assert.equal(st2.daysLeft, 0);
  assert.equal(st2.overdue, false);
  const s2 = F.debtSummary(b2, '2026-12-29');
  assert.equal(s2.reminders.length, 1);
  assert.equal(s2.reminders[0].kind, 'due');
  assert.equal(s2.reminders[0].days, 0);
});

test('0.7.12: лимит долгов при импорте, юникод-знаки и малая разница сверки', () => {
  // normalizeDebtList ограничивает 50 долгами, лишние — в skipped импорта
  const many = [];
  for (let i = 0; i < 60; i++) many.push({ id: 'db-' + i, title: 'Долг ' + i, direction: 'owe', principal: 100, date: '2026-12-01' });
  const nd = F.normalizeData({ version: 1, transactions: [], debts: many });
  assert.equal(nd.debts.length, F.MAX_DEBTS);
  const imp = F.importData(JSON.stringify({ version: 1, transactions: [], debts: many }));
  assert.equal(imp.ok, true);
  assert.equal(imp.data.debts.length, 50);
  assert.equal(imp.skipped, 10);

  // parseSignedAmountToKopecks: юникод-минус, тире, плюс, ноль
  assert.equal(F.parseSignedAmountToKopecks('\u2212500'), -50000);
  assert.equal(F.parseSignedAmountToKopecks('\u2013500'), -50000);
  assert.equal(F.parseSignedAmountToKopecks('+500'), 50000);
  assert.equal(F.parseSignedAmountToKopecks('+0'), 0);
  assert.equal(F.parseSignedAmountToKopecks('0,00'), 0);
  assert.equal(F.parseSignedAmountToKopecks('\u22120,01'), -1);

  // сверка валютного счёта с дешёвой валютой: разница < копейки в рублях — ошибка fxAmount;
  // при курсе, где разница переводится в копейки, — операция создаётся
  const R = 100000000;
  const kzt = F.addAccount(F.emptyData(), { name: 'Тенге', kind: 'card', currency: 'KZT', initial: '1000' }, { now: 1, id: 'kzt' }).data;
  const bad = F.reconcileAccount(kzt, 'kzt', '1000,01', { now: 2, rates: { KZT: 17000000 } });
  assert.equal(bad.ok, false);
  assert.equal(bad.error, 'fxAmount');
  const okFx = F.reconcileAccount(kzt, 'kzt', '1000,01', { now: 3, rates: { KZT: R } });
  assert.equal(okFx.ok, true);
  assert.equal(okFx.tx.currency, 'KZT');
  assert.equal(okFx.tx.fxAmount, 1);
  assert.equal(okFx.tx.amount, 1);
  assert.equal(F.accountBalances(okFx.data).items.find((a) => a.id === 'kzt').balance, 100001);
});

test('0.7.12: свободные деньги, архив и регулярные — учёт исключённых счетов', () => {
  let d = F.addAccount(F.emptyData(), { name: 'Карта', kind: 'card', initial: '20 000' }, { now: 1, id: 'card' }).data;
  d = F.addAccount(d, { name: 'Подотчёт', kind: 'cash', initial: '0', excluded: true }, { now: 2, id: 'rep' }).data;
  // перевод учитываемый → исключённый уменьшает свободные деньги
  d = F.addRecurring(d, { type: 'transfer', amount: '5 000', day: 10, accountId: 'card', toAccountId: 'rep' }, { today: '2026-12-01', now: 3, id: 'r1' }).data;
  let f = F.freeMoney(d, '2026-12-07', { mode: 'month', anchor: '2026-12-07' });
  assert.equal(f.balance, 2000000);
  assert.equal(f.upcomingExpense, 500000);
  assert.equal(f.upcomingIncome, 0);
  assert.equal(f.free, 1500000);
  // обратный перевод исключённый → учитываемый увеличивает; доход на исключённом — нет
  d = F.addRecurring(d, { type: 'transfer', amount: '2 000', day: 12, accountId: 'rep', toAccountId: 'card' }, { today: '2026-12-01', now: 4, id: 'r2' }).data;
  d = F.addRecurring(d, { type: 'income', amount: '3 000', category: 'Зарплата', day: 15, accountId: 'rep' }, { today: '2026-12-01', now: 5, id: 'r3' }).data;
  d = F.addRecurring(d, { type: 'expense', amount: '700', category: 'Связь', day: 16, accountId: 'rep' }, { today: '2026-12-01', now: 6, id: 'r4' }).data;
  f = F.freeMoney(d, '2026-12-07', { mode: 'month', anchor: '2026-12-07' });
  assert.equal(f.upcomingExpense, 500000);
  assert.equal(f.upcomingIncome, 200000);
  assert.equal(f.free, 2000000 - 500000 + 200000);
  // обычный перевод между учитываемыми счетами пул не меняет
  let d2 = F.addAccount(F.emptyData(), { name: 'Карта', kind: 'card', initial: '10 000' }, { now: 1, id: 'c1' }).data;
  d2 = F.addAccount(d2, { name: 'Копилка', kind: 'savings', initial: '0' }, { now: 2, id: 'c2' }).data;
  d2 = F.addRecurring(d2, { type: 'transfer', amount: '1 000', day: 10, accountId: 'c1', toAccountId: 'c2' }, { today: '2026-12-01', now: 3, id: 'tr' }).data;
  const f2 = F.freeMoney(d2, '2026-12-07', { mode: 'month', anchor: '2026-12-07' });
  assert.equal(f2.upcomingIncome, 0);
  assert.equal(f2.upcomingExpense, 0);
  assert.equal(f2.free, 1000000);
});

test('0.7.12: архив счёта выключает регулярные, applyRecurring их не создаёт; группы и лимит', () => {
  let d = F.addAccount(F.emptyData(), { name: 'Карта', kind: 'card', initial: '10 000' }, { now: 1, id: 'card' }).data;
  d = F.addAccount(d, { name: 'Копилка', kind: 'savings', initial: '0' }, { now: 2, id: 'sav' }).data;
  d = F.addRecurring(d, { type: 'transfer', amount: '1 000', day: 5, accountId: 'card', toAccountId: 'sav' }, { today: '2026-12-01', now: 3, id: 'r1' }).data;
  // архивация счёта-получателя выключает перевод
  const archSav = F.editAccount(d, 'sav', { archived: true }, { now: 4 });
  assert.equal(archSav.ok, true);
  assert.equal(archSav.disabledRecurring, 1);
  assert.equal(archSav.data.recurring[0].active, false);
  assert.equal(F.applyRecurring(archSav.data, '2026-12-05', { now: 5 }).added, 0);
  // архивация счёта-источника тоже
  const archCard = F.editAccount(d, 'card', { archived: true }, { now: 6 });
  assert.equal(archCard.disabledRecurring, 1);
  // активный шаблон на архивном счёте (из бэкапа) — пауза: не создаём и не двигаем nextDate
  const man = F.normalizeData({ version: 1, transactions: [], accounts: [
    { id: 'card', name: 'Карта', kind: 'card', initial: 0, archived: true, createdAt: 1 },
    { id: 'sav', name: 'Копилка', kind: 'savings', initial: 0, createdAt: 2 }
  ], recurring: [
    { id: 'rr', type: 'expense', amount: 1000, category: 'Связь', day: 5, active: true, accountId: 'card', startDate: '2026-12-05', nextDate: '2026-12-05', createdAt: 1 },
    { id: 'rt', type: 'transfer', amount: 1000, day: 5, active: true, accountId: 'sav', toAccountId: 'card', startDate: '2026-12-05', nextDate: '2026-12-05', createdAt: 1 }
  ] });
  const ap = F.applyRecurring(man, '2026-12-10', { now: 7 });
  assert.equal(ap.added, 0);
  assert.equal(ap.data.recurring[0].nextDate, '2026-12-05');
  assert.equal(ap.data.recurring[1].nextDate, '2026-12-05');

  // группы без учёта регистра: «Банки», «банки», «  БАНКИ » — одна группа с первым написанием
  let g = F.addAccount(F.emptyData(), { name: 'A', kind: 'card', group: 'Банки', initial: '100' }, { now: 1, id: 'ga' }).data;
  g = F.addAccount(g, { name: 'B', kind: 'card', group: 'банки', initial: '200' }, { now: 2, id: 'gb' }).data;
  g = F.addAccount(g, { name: 'C', kind: 'card', group: '  БАНКИ ', initial: '300' }, { now: 3, id: 'gc' }).data;
  const gb = F.accountBalances(g);
  const bankGroups = gb.groups.filter((x) => x.name !== '');
  assert.equal(bankGroups.length, 1);
  assert.equal(bankGroups[0].name, 'Банки');
  assert.equal(bankGroups[0].total, 60000);
  assert.deepEqual(bankGroups[0].accountIds, ['ga', 'gb', 'gc']);

  // лимит проверяется только у «Кредитной карты»; у обычной карты мусор в лимите не мешает
  const c0 = F.addAccount(F.emptyData(), { name: 'Обычная', kind: 'card', creditLimit: 'abc' }, { now: 1 });
  assert.equal(c0.ok, true);
  assert.equal('creditLimit' in c0.account, false);
  const cr = F.addAccount(F.emptyData(), { name: 'Кред', kind: 'credit', creditLimit: '50 000' }, { now: 2, id: 'cr' });
  assert.equal(cr.account.creditLimit, 5000000);
  assert.equal(F.editAccount(cr.data, 'cr', { creditLimit: '' }, { now: 3 }).account.creditLimit, undefined);
  // смена типа с кредитной карты на обычную убирает лимит
  assert.equal('creditLimit' in F.editAccount(cr.data, 'cr', { kind: 'card' }, { now: 4 }).account, false);

  // неизвестный счёт-источник регулярного платежа/перевода — битый шаблон, а не «Основной»
  const ghost = F.normalizeData({ version: 1, transactions: [], accounts: [
    { id: 'a1', name: 'A', kind: 'card', initial: 0, createdAt: 1 },
    { id: 'a2', name: 'B', kind: 'card', initial: 0, createdAt: 2 }
  ], recurring: [
    { id: 'ok-t', type: 'transfer', amount: 100, day: 5, active: true, accountId: 'a1', toAccountId: 'a2', startDate: '2027-01-05', nextDate: '2027-01-05', createdAt: 1 },
    { id: 'ghost-from', type: 'transfer', amount: 100, day: 5, active: true, accountId: 'ghost', toAccountId: 'a2', startDate: '2027-01-05', nextDate: '2027-01-05', createdAt: 1 },
    { id: 'ghost-exp', type: 'expense', amount: 100, category: 'Связь', day: 5, active: true, accountId: 'ghost', startDate: '2027-01-05', nextDate: '2027-01-05', createdAt: 1 }
  ] });
  assert.deepEqual(ghost.recurring.map((r) => r.id), ['ok-t']);

  // прогноз: у пункта есть счёт-источник, у перевода нет category; transfers считается
  const rf = F.recurringForecast(ghost, '2026-12-01', { days: 60 });
  assert.equal(rf.transfers, 1);
  assert.equal(rf.items[0].accountId, 'a1');
  assert.equal(rf.items[0].toAccountId, 'a2');
  assert.equal('category' in rf.items[0], false);
  // applyRecurring: у операции-перевода нет category
  const ap2 = F.applyRecurring(ghost, '2027-01-10', { now: 5 });
  assert.equal(ap2.added, 1);
  assert.equal('category' in ap2.transactions[0], false);
});


test('0.7.12: прогноз согласован с архивом, фокус окна, null-дата и длинное тире', () => {
  // активный перевод на архивный счёт не попадает в прогноз и не меняет свободные деньги
  const archived = F.normalizeData({ version: 1, transactions: [], accounts: [
    { id: 'card', name: 'Карта', kind: 'card', initial: 1000000, createdAt: 1 },
    { id: 'old', name: 'Старая', kind: 'savings', initial: 0, archived: true, createdAt: 2 },
    { id: 'sav', name: 'Копилка', kind: 'savings', initial: 0, createdAt: 3 }
  ], recurring: [
    { id: 'to-old', type: 'transfer', amount: 100000, day: 10, active: true, accountId: 'card', toAccountId: 'old', startDate: '2026-12-10', nextDate: '2026-12-10', createdAt: 1 },
    { id: 'from-old', type: 'transfer', amount: 200000, day: 12, active: true, accountId: 'old', toAccountId: 'card', startDate: '2026-12-12', nextDate: '2026-12-12', createdAt: 1 },
    { id: 'exp-old', type: 'expense', amount: 50000, category: 'Связь', day: 14, active: true, accountId: 'old', startDate: '2026-12-14', nextDate: '2026-12-14', createdAt: 1 },
    { id: 'ok', type: 'transfer', amount: 30000, day: 15, active: true, accountId: 'card', toAccountId: 'sav', startDate: '2026-12-15', nextDate: '2026-12-15', createdAt: 1 }
  ] });
  const f = F.recurringForecast(archived, '2026-12-01', { days: 30 });
  assert.deepEqual(f.items.map((i) => i.templateId), ['ok']);
  assert.equal(f.expense, 0);
  assert.equal(f.income, 0);
  assert.equal(f.transfers, 1);
  const fm = F.freeMoney(archived, '2026-12-05', { mode: 'month', anchor: '2026-12-05' });
  assert.equal(fm.balance, 1000000);
  assert.equal(fm.upcomingIncome, 0);
  assert.equal(fm.upcomingExpense, 0);
  assert.equal(fm.free, 1000000);
  // applyRecurring по тем же данным тоже ничего не создаёт по архивным счетам
  assert.equal(F.applyRecurring(archived, '2026-12-20', { now: 1 }).added, 1);

  // editDebt с date: null / пробелами сохраняет прежнюю дату
  const e = F.addDebt(F.emptyData(), { title: 'Дата', direction: 'owe', principal: '100', date: '2026-01-05' }, { now: 1, id: 'e1' }).data;
  for (const d of [null, '   ', '']) {
    const r = F.editDebt(e, 'e1', { date: d }, { now: 2, today: '2026-12-29' });
    assert.equal(r.ok, true, 'дата ' + JSON.stringify(d));
    assert.equal(r.debt.date, '2026-01-05');
  }
  assert.equal(F.editDebt(e, 'e1', { date: '2026-13-40' }, { now: 3 }).error, 'date');

  // длинное тире (U+2014) и дефисы U+2010/U+2011 в сумме сверки
  assert.equal(F.parseSignedAmountToKopecks('\u2014500'), -50000);
  assert.equal(F.parseSignedAmountToKopecks('\u2010500'), -50000);
  assert.equal(F.parseSignedAmountToKopecks('\u2011500'), -50000);

  // перерисовка по смене дня также по фокусу окна
  const app = readFileSync(new URL('./app.js', import.meta.url), 'utf8');
  assert.ok(app.includes('function refreshIfDayChanged()'), 'refreshIfDayChanged в app.js');
  assert.ok(app.includes("window.addEventListener('focus', refreshIfDayChanged)"), 'focus → refreshIfDayChanged');
  const vis = /visibilitychange'[\s\S]{0,400}refreshIfDayChanged\(\)/.exec(app);
  assert.ok(vis, 'visibilitychange → refreshIfDayChanged');
});


// ============================ 0.7.3: автополучение операций ============================

test('0.7.13: шаблоны банков и авто-добавление уведомлений', () => {
  assert.ok(Array.isArray(F.BANK_TEMPLATES) && F.BANK_TEMPLATES.length >= 20);
  for (const key of ['sber', 'tbank', 'alfa', 'vtb', 'gazprom', 'raiffeisen', 'sovcom', 'halva', 'ozon', 'pochta']) {
    assert.ok(F.BANK_TEMPLATES.some((b) => b.key === key && b.name), 'шаблон банка ' + key);
  }
  // банк по пакету, заголовку, тексту
  assert.deepEqual(F.detectBank({ pkg: 'ru.sberbankmobile' }), { key: 'sber', name: 'Сбербанк' });
  assert.deepEqual(F.detectBank({ pkg: 'com.idamob.tinkoff.android' }), { key: 'tbank', name: 'Т-Банк' });
  assert.deepEqual(F.detectBank({ pkg: 'ru.alfabank.mobile.android' }), { key: 'alfa', name: 'Альфа-Банк' });
  assert.deepEqual(F.detectBank({ pkg: 'com.vtb.mobilebank' }), { key: 'vtb', name: 'ВТБ' });
  assert.deepEqual(F.detectBank({ pkg: 'com.unknown.app', title: 'Альфа-Банк' }), { key: 'alfa', name: 'Альфа-Банк' });
  assert.deepEqual(F.detectBank({ pkg: 'com.unknown.app', title: 'Банк', text: 'ВТБ: Списание 500 ₽' }), { key: 'vtb', name: 'ВТБ' });
  assert.equal(F.detectBank({ pkg: 'com.unknown.app', title: 'Банк', text: 'Оплата 500 ₽' }), null);
  assert.equal(F.detectBank(null), null);
  // parseBankNotification кладёт bank/bankName в кандидата
  const ts = new Date(2026, 11, 29, 12, 0).getTime();
  const parsed = F.parseBankNotification({ title: 'Сбербанк', text: 'Покупка 500 ₽', pkg: 'ru.sberbankmobile', ts }, { now: ts });
  assert.equal(parsed.ok, true);
  assert.equal(parsed.item.bank, 'sber');
  assert.equal(parsed.item.bankName, 'Сбербанк');
  assert.equal(parsed.item.type, 'expense');
  assert.equal(parsed.item.amountKopecks, 50000);
  // шаблон банка делает источник банковским (Зенит — не в общем списке пакетов, но есть в шаблонах)
  assert.equal(F.isBankNotificationSource({ pkg: 'ru.zenit.pay', title: 'Банк Зенит', text: 'Оплата 100 ₽' }), true);
  assert.equal(F.isBankNotificationSource({ pkg: 'org.telegram.messenger', title: 'Яндекс Банк', text: 'Оплата 100 ₽' }), false);

  // авто-добавление: операции создаются сразу, битые — в failed, данные не портятся
  let data = F.addAccount(F.emptyData(), { name: 'Карта', kind: 'card', initial: '10 000' }, { now: 1, id: 'acc-card' }).data;
  const items = [
    { id: 'bn-1', type: 'expense', amountKopecks: 50000, category: 'Продукты', date: '2026-12-29', comment: 'Магнит' },
    { id: 'bn-2', type: 'income', amountKopecks: 100000, category: 'Зарплата', date: '2026-12-29', comment: 'Аванс' },
    { id: 'bn-bad', type: 'expense', amountKopecks: 0, category: 'X', date: '2026-12-29', comment: '' }
  ];
  const res = F.autoAddBankCandidates(data, items, { now: 10, accountId: 'acc-card' });
  assert.equal(res.added.length, 2);
  assert.equal(res.failed.length, 1);
  assert.equal(res.failed[0].id, 'bn-bad');
  assert.equal(res.data.transactions.length, 2);
  assert.equal(res.added[0].tx.type, 'expense');
  assert.equal(res.added[0].tx.amount, 50000);
  assert.equal(res.added[0].tx.accountId, 'acc-card');
  assert.equal(res.added[0].tx.category, 'Продукты');
  assert.equal(res.added[0].tx.comment, 'Магнит');
  assert.equal(res.added[0].tx.date, '2026-12-29');
  assert.equal(res.added[1].tx.type, 'income');
  assert.equal(res.added[1].tx.amount, 100000);
  assert.equal(F.accountBalances(res.data).items.find((a) => a.id === 'acc-card').balance, 1000000 - 50000 + 100000);
  // без счёта — на «Основной»
  const def = F.autoAddBankCandidates(data, [items[0]], { now: 11 });
  assert.equal(def.added.length, 1);
  assert.equal(def.added[0].tx.accountId, undefined);
  assert.equal(F.accountBalances(def.data).items.find((a) => a.id === 'default').balance, -50000);
  // архивный/валютный счёт — все кандидаты в failed, данные не меняются
  const arch = F.editAccount(data, 'acc-card', { archived: true }, { now: 2 }).data;
  const fail = F.autoAddBankCandidates(arch, [items[0], items[1]], { now: 12, accountId: 'acc-card' });
  assert.equal(fail.added.length, 0);
  assert.equal(fail.failed.length, 2);
  assert.equal(fail.data.transactions.length, 0);
  const usd = F.addAccount(data, { name: 'USD', kind: 'card', currency: 'USD', initial: '10' }, { now: 3, id: 'acc-usd' }).data;
  const failUsd = F.autoAddBankCandidates(usd, [items[0]], { now: 13, accountId: 'acc-usd' });
  assert.equal(failUsd.added.length, 0);
  assert.equal(failUsd.failed.length, 1);
  // пустой вход
  const none = F.autoAddBankCandidates(data, null, { now: 14 });
  assert.equal(none.added.length, 0);
  assert.equal(none.failed.length, 0);
});

test('0.7.13: импорт Excel .xlsx — zip/XML без библиотек', async () => {
  const { deflateRawSync } = await import('node:zlib');
  const enc = new TextEncoder();

  function makeZip(files, useDeflate) {
    const parts = [];
    const central = [];
    let offset = 0;
    for (const f of files) {
      const nameB = enc.encode(f.name);
      const dataB = typeof f.data === 'string' ? enc.encode(f.data) : f.data;
      const method = useDeflate ? 8 : 0;
      const comp = useDeflate ? new Uint8Array(deflateRawSync(Buffer.from(dataB))) : dataB;
      const lh = new Uint8Array(30 + nameB.length);
      const dv = new DataView(lh.buffer);
      dv.setUint32(0, 0x04034b50, true); dv.setUint16(4, 20, true); dv.setUint16(6, 0x0800, true); dv.setUint16(8, method, true);
      dv.setUint16(10, 0, true); dv.setUint16(12, 0, true); dv.setUint32(14, 0, true);
      dv.setUint32(18, comp.length, true); dv.setUint32(22, dataB.length, true);
      dv.setUint16(26, nameB.length, true); dv.setUint16(28, 0, true);
      lh.set(nameB, 30);
      parts.push(lh, comp);
      const ch = new Uint8Array(46 + nameB.length);
      const dv2 = new DataView(ch.buffer);
      dv2.setUint32(0, 0x02014b50, true); dv2.setUint16(4, 20, true); dv2.setUint16(6, 20, true); dv2.setUint16(8, 0x0800, true); dv2.setUint16(10, method, true);
      dv2.setUint16(12, 0, true); dv2.setUint16(14, 0, true); dv2.setUint32(16, 0, true);
      dv2.setUint32(20, comp.length, true); dv2.setUint32(24, dataB.length, true);
      dv2.setUint16(28, nameB.length, true); dv2.setUint16(30, 0, true); dv2.setUint16(32, 0, true);
      dv2.setUint16(34, 0, true); dv2.setUint16(36, 0, true); dv2.setUint32(38, 0, true); dv2.setUint32(42, offset, true);
      ch.set(nameB, 46);
      central.push(ch);
      offset += lh.length + comp.length;
    }
    const cdStart = offset;
    let cdSize = 0;
    central.forEach((c) => { cdSize += c.length; });
    const eocd = new Uint8Array(22);
    const dv3 = new DataView(eocd.buffer);
    dv3.setUint32(0, 0x06054b50, true); dv3.setUint16(8, files.length, true); dv3.setUint16(10, files.length, true);
    dv3.setUint32(12, cdSize, true); dv3.setUint32(16, cdStart, true); dv3.setUint16(20, 0, true);
    const all = parts.concat(central, [eocd]);
    let total = 0;
    all.forEach((x) => { total += x.length; });
    const out = new Uint8Array(total);
    let o = 0;
    all.forEach((x) => { out.set(x, o); o += x.length; });
    return out;
  }

  const serial1 = Math.round((Date.UTC(2026, 11, 29) - Date.UTC(1899, 11, 30)) / 86400000);
  const serial2 = serial1 + 1;
  const wb = '<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Выписка" sheetId="1" r:id="rId1"/></sheets></workbook>';
  const rels = '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/></Relationships>';
  const shared = '<?xml version="1.0" encoding="UTF-8"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="7" uniqueCount="7"><si><t>Дата</t></si><si><t>Сумма</t></si><si><t>Описание</t></si><si><t>Категория</t></si><si><t>Магнит</t></si><si><t>Продукты</t></si><si><t>Зарплата</t></si></sst>';
  const sheet = '<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>'
    + '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c><c r="D1" t="s"><v>3</v></c></row>'
    + '<row r="2"><c r="A2"><v>' + serial1 + '</v></c><c r="B2"><v>-1500.5</v></c><c r="C2" t="s"><v>4</v></c><c r="D2" t="s"><v>5</v></c></row>'
    + '<row r="3"><c r="A3"><v>' + serial2 + '</v></c><c r="B3"><v>50000</v></c><c r="C3" t="inlineStr"><is><t>ООО &amp; «Ромашка»</t></is></c><c r="D3" t="s"><v>6</v></c></row>'
    + '</sheetData></worksheet>';
  const files = [
    { name: 'xl/workbook.xml', data: wb },
    { name: 'xl/_rels/workbook.xml.rels', data: rels },
    { name: 'xl/sharedStrings.xml', data: shared },
    { name: 'xl/worksheets/sheet1.xml', data: sheet }
  ];
  // zip без сжатия (method 0)
  const r1 = await F.parseXlsxTransactions(makeZip(files, false));
  assert.equal(r1.ok, true);
  assert.equal(r1.transactions.length, 2);
  const t1 = r1.transactions[0];
  assert.equal(t1.type, 'expense');
  assert.equal(t1.amount, 150050);
  assert.equal(t1.date, '2026-12-29');
  assert.equal(t1.comment, 'Магнит');
  assert.equal(t1.category, 'Продукты');
  const t2 = r1.transactions[1];
  assert.equal(t2.type, 'income');
  assert.equal(t2.amount, 5000000);
  assert.equal(t2.date, '2026-12-30');
  assert.equal(t2.comment, 'ООО & «Ромашка»');
  assert.equal(t2.category, 'Зарплата');
  // zip со сжатием (deflate, method 8) — через DecompressionStream('deflate-raw')
  const r2 = await F.parseXlsxTransactions(makeZip(files, true));
  assert.equal(r2.ok, true);
  assert.equal(r2.transactions.length, 2);
  assert.equal(r2.transactions[0].amount, 150050);
  assert.equal(r2.transactions[1].comment, 'ООО & «Ромашка»');
  // импорт разобранных операций в данные (как CSV-импорт) — дубли не создаются
  const imp = F.importCsvTransactions(F.emptyData(), r1.transactions, { now: 1 });
  assert.equal(imp.added, 2);
  const imp2 = F.importCsvTransactions(imp.data, r1.transactions, { now: 2 });
  assert.equal(imp2.added, 0);
  assert.equal(imp2.duplicates, 2);

  // лист не первый по имени, а второй (workbook → rels → sheet2)
  const wb2 = wb.replace('r:id="rId1"', 'r:id="rId9"');
  const rels2 = rels.replace('Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"', 'Id="rId9" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"');
  const r3 = await F.parseXlsxTransactions(makeZip([
    { name: 'xl/workbook.xml', data: wb2 },
    { name: 'xl/_rels/workbook.xml.rels', data: rels2 },
    { name: 'xl/sharedStrings.xml', data: shared },
    { name: 'xl/worksheets/sheet1.xml', data: '<worksheet><sheetData/></worksheet>' },
    { name: 'xl/worksheets/sheet2.xml', data: sheet }
  ], false));
  assert.equal(r3.ok, true);
  assert.equal(r3.transactions.length, 2);

  // ошибки: не zip, zip без листа, лист без колонок «Дата»/«Сумма»
  assert.deepEqual(await F.parseXlsxTransactions(new Uint8Array([1, 2, 3, 4])), { ok: false, error: 'format' });
  assert.deepEqual(await F.parseXlsxTransactions(makeZip([{ name: 'readme.txt', data: 'x' }], false)), { ok: false, error: 'format' });
  const noHeader = await F.parseXlsxTransactions(makeZip([
    { name: 'xl/worksheets/sheet1.xml', data: '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Колонка</t></is></c><c r="B1"><v>1</v></c></row></sheetData></worksheet>' }
  ], false));
  assert.equal(noHeader.ok, false);
  assert.equal(noHeader.error, 'format');
  // 4-значная серийная дата Excel (1900–1927) не конвертируется: строка пропускается (0.7.15, граница \d{5})
  const fourDigit = await F.parseXlsxTransactions(makeZip([
    { name: 'xl/worksheets/sheet1.xml', data: '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Дата</t></is></c><c r="B1" t="inlineStr"><is><t>Сумма</t></is></c></row><row r="2"><c r="A2"><v>4000</v></c><c r="B2"><v>-100</v></c></row></sheetData></worksheet>' }
  ], false));
  assert.equal(fourDigit.ok, false);
  assert.equal(fourDigit.error, 'empty');
  assert.equal(fourDigit.skipped, 1);
});

test('smoke 0.7.13: авто-добавление банка, шаблоны банков, импорт .xlsx, версии и доки', () => {
  const base = new URL('./', import.meta.url);
  const read = (rel) => readFileSync(new URL(rel, base), 'utf8');
  const app = read('app.js');
  const html = read('index.html');
  const css = read('styles.css');
  const readme = read('README.md');
  const dev = read('DEVELOPMENT.md');
  for (const id of ['bankAutoBlock', 'bankAutoCheck', 'bankAutoAccountWrap', 'bankAutoAccountSelect']) {
    assert.ok(html.includes('id="' + id + '"'), 'нет элемента #' + id);
  }
  assert.ok(/id="importCsvInput"[^>]*accept="[^"]*\.xlsx/.test(html), 'поле выбора файла принимает .xlsx');
  for (const needle of [
    'BANK_AUTO_KEY', 'bankAuto', 'function saveBankAuto()', 'function renderBankAutoSettings()',
    'M.autoAddBankCandidates(', 'M.parseXlsxTransactions(', 'c.bankName', 'function handleImportCsvFile()'
  ]) {
    assert.ok(app.includes(needle) || needle === 'function handleImportCsvFile()' && app.includes('async function handleImportCsvFile()'), 'app.js: ' + needle);
  }
  assert.ok(app.includes("'bankAutoCheck'"), 'настройка авто-добавления: обработчик чекбокса');
  assert.ok(css.includes('.bank-auto'), 'стили блока авто-добавления');
  for (const phrase of ['Авто-добавление', '.xlsx', 'банк']) {
    assert.ok(readme.toLowerCase().includes(phrase.toLowerCase()), 'README: ' + phrase);
  }
  assert.ok(dev.includes('## Версия 0.7.13'), 'DEVELOPMENT: раздел 0.7.13');
  assert.ok(html.includes('FinTech 0.7.74'), 'версия в футере 0.7.13');
  assert.ok(html.includes('Версия 0.7.74'), 'версия в диалоге данных 0.7.13');
  assert.equal(JSON.parse(read('manifest.json')).version, '0.7.74');
  assert.match(read('sw.js'), /const CACHE_NAME = 'fintech-v0\.7\.74';/);
  assert.ok(readme.includes('Версия: 0.7.74'), 'версия в README');
});


// ============================ 0.7.14: валюта отображения ============================

test('0.7.14: валюта отображения — пересчёт рублей в валюту по курсу', () => {
  assert.equal(F.DISPLAY_CURRENCY_KEY, 'fintech.displayCurrency.v1');
  assert.equal(F.normalizeDisplayCurrency('usd'), 'USD');
  assert.equal(F.normalizeDisplayCurrency(' RUB '), 'RUB');
  assert.equal(F.normalizeDisplayCurrency('XYZ'), 'RUB');
  assert.equal(F.normalizeDisplayCurrency(''), 'RUB');
  assert.equal(F.normalizeDisplayCurrency(null), 'RUB');
  assert.equal(F.normalizeDisplayCurrency(123), 'RUB');
  assert.equal(F.currencyName('USD'), 'Доллар США');

  const R = F.RATE_SCALE;
  const USD = 80 * R; // 80 ₽ за 1 USD
  // обратный пересчёт (convertRubToCurrency): 8 000 ₽ → 100 USD
  assert.equal(F.convertRubToCurrency(800000, USD), 10000);
  assert.equal(F.convertRubToCurrency(0, USD), 0);
  assert.equal(F.convertRubToCurrency(100, USD), 1); // 1 ₽ = 1.25 цента → 1 цент
  assert.equal(F.convertRubToCurrency(-100, USD), null);
  assert.equal(F.convertRubToCurrency(100, 0), null);
  assert.equal(F.convertRubToCurrency(100, -5), null);

  // рубли — как formatKopecks
  let m = F.formatDisplayMoney(123456, 'RUB', null);
  assert.deepEqual(m, { text: '1 234,56 ₽', currency: 'RUB', converted: false, missingRate: false });
  assert.equal(F.formatDisplayMoney(NaN, 'RUB', null).text, '0,00 ₽');
  // доллары по курсу (нормализованный объект и простой map)
  m = F.formatDisplayMoney(800000, 'USD', { rates: { USD: USD } });
  assert.deepEqual(m, { text: '100,00 USD', currency: 'USD', converted: true, missingRate: false });
  assert.equal(F.formatDisplayMoney(800000, 'USD', { USD: USD }).text, '100,00 USD');
  assert.equal(F.formatDisplayMoney(10000, 'USD', { USD: USD }).text, '1,25 USD');
  // отрицательная сумма (расход/баланс)
  m = F.formatDisplayMoney(-800000, 'USD', { USD: USD });
  assert.equal(m.text, '-100,00 USD');
  assert.equal(m.converted, true);
  // нет курса → фолбэк на рубли и missingRate
  m = F.formatDisplayMoney(800000, 'USD', null);
  assert.deepEqual(m, { text: '8 000,00 ₽', currency: 'RUB', converted: false, missingRate: true });
  m = F.formatDisplayMoney(800000, 'EUR', { USD: USD });
  assert.equal(m.missingRate, true);
  assert.equal(m.currency, 'RUB');
  // нулевая сумма с курсом — converted true (курс есть)
  assert.equal(F.formatDisplayMoney(0, 'USD', { USD: USD }).converted, true);
  assert.equal(F.formatDisplayMoney(0, 'USD', { USD: USD }).text, '0,00 USD');

  // сохранение/загрузка на устройстве
  const st = makeStorage();
  assert.equal(F.loadDisplayCurrency(st), 'RUB');
  assert.equal(F.saveDisplayCurrency(st, 'usd'), true);
  assert.equal(F.loadDisplayCurrency(st), 'USD');
  assert.equal(st.getItem(F.DISPLAY_CURRENCY_KEY), 'USD');
  assert.equal(F.saveDisplayCurrency(st, 'XYZ'), true);
  assert.equal(F.loadDisplayCurrency(st), 'RUB');
  assert.equal(F.saveDisplayCurrency(null, 'USD'), false);
  assert.equal(F.loadDisplayCurrency(null), 'RUB');
});

test('smoke 0.7.14: валюта отображения — переключатель в «Данных», диалог, доки, версии', () => {
  const base = new URL('./', import.meta.url);
  const read = (rel) => readFileSync(new URL(rel, base), 'utf8');
  const app = read('app.js');
  const html = read('index.html');
  const readme = read('README.md');
  const dev = read('DEVELOPMENT.md');
  for (const id of ['dataDisplayCurrencyBtn', 'dataDisplayCurrencySub', 'displayCurrencyDialog',
    'displayCurrencyForm', 'displayCurrencySelect', 'displayCurrencyHint', 'displayCurrencySaveBtn',
    'displayCurrencyCancelBtn', 'displayCurrencyCloseBtn']) {
    assert.ok(html.includes('id="' + id + '"'), 'нет элемента #' + id);
  }
  for (const needle of [
    "let displayCurrency = 'RUB'", 'function fmt(', 'M.formatDisplayMoney(', 'M.loadDisplayCurrency(',
    'M.saveDisplayCurrency(', 'function openDisplayCurrencyDialog()', 'function submitDisplayCurrency(e)',
    'function renderDisplayCurrencyUi()', 'function renderDisplayCurrencyHint()'
  ]) {
    assert.ok(app.includes(needle), 'app.js: ' + needle);
  }
  // Прямые рубли (M.formatKopecks) — только рядом с рублёвыми полями долгов (0.7.15, 0.7.17)
  // и в тексте системных напоминаний (0.7.38):
  // подсказки диалога платежа (3) + кнопка «Простить остаток (… ₽)» и текст подтверждения прощения (2) + напоминания (1).
  assert.equal((app.match(/M\.formatKopecks\(/g) || []).length, 7, 'прямые рубли — только в диалогах долгов и напоминаниях');
  for (const phrase of ['Валюта отображения', 'пересчитыв']) {
    assert.ok(readme.toLowerCase().includes(phrase.toLowerCase()), 'README: ' + phrase);
  }
  assert.ok(dev.includes('## Версия 0.7.14'), 'DEVELOPMENT: раздел 0.7.14');
  assert.ok(html.includes('FinTech 0.7.74'), 'версия в футере 0.7.14');
  assert.ok(html.includes('Версия 0.7.74'), 'версия в диалоге данных 0.7.14');
  assert.equal(JSON.parse(read('manifest.json')).version, '0.7.74');
  assert.match(read('sw.js'), /const CACHE_NAME = 'fintech-v0\.7\.74';/);
  assert.ok(readme.includes('Версия: 0.7.74'), 'версия в README');
});


test('0.7.15: правка валюты (сброс), перевод → расход, отчёт, кредитка сверх лимита, округление, граница overpay', () => {
  const app = readFileSync(new URL('./app.js', import.meta.url), 'utf8');
  const R = F.RATE_SCALE;
  // F1: валютная операция → рубли (currency: '' в патче) — модель сбрасывает валюту и сумму
  const usd = F.addTransaction(F.emptyData(), { type: 'expense', amount: '100', category: 'Продукты', date: '2026-12-29', currency: 'USD', fxAmount: '100', rate: 80 * R }, { now: 1, id: 'u1' });
  assert.equal(usd.ok, true);
  assert.equal(usd.tx.currency, 'USD');
  assert.equal(usd.tx.amount, 800000);
  assert.equal(usd.tx.fxAmount, 10000);
  assert.equal(usd.tx.rate, 8000000000);
  const toRub = F.editTransaction(usd.data, 'u1', { type: 'expense', category: 'Продукты', date: '2026-12-29', amount: '500', currency: '' }, { now: 2 });
  assert.equal(toRub.ok, true);
  assert.equal(toRub.tx.amount, 50000);
  assert.equal(toRub.tx.currency, undefined);
  assert.equal(toRub.tx.fxAmount, undefined);
  assert.equal(toRub.tx.rate, undefined);
  // F2: валютный перевод → расход на рублёвый счёт: валюта перевода не наследуется (с currency: '' и без него)
  let d = F.addAccount(F.emptyData(), { name: 'Доллары', kind: 'card', currency: 'USD', initial: '500' }, { now: 1, id: 'usd' }).data;
  d = F.addAccount(d, { name: 'Рубли', kind: 'card', initial: '0' }, { now: 2, id: 'rub' }).data;
  const tr = F.addTransaction(d, { type: 'transfer', amount: '100', currency: 'USD', fxAmount: '100', rate: 80 * R, date: '2026-12-29', accountId: 'usd', toAccountId: 'rub', toAmount: '8000' }, { now: 3, id: 'tr1' });
  assert.equal(tr.ok, true);
  assert.equal(tr.tx.currency, 'USD');
  assert.equal(tr.tx.toAmount, 800000);
  const exp1 = F.editTransaction(tr.data, 'tr1', { type: 'expense', category: 'Продукты', date: '2026-12-29', accountId: 'rub', amount: '250', currency: '' }, { now: 4 });
  assert.equal(exp1.ok, true);
  assert.equal(exp1.tx.type, 'expense');
  assert.equal(exp1.tx.accountId, 'rub');
  assert.equal(exp1.tx.amount, 25000);
  assert.equal(exp1.tx.currency, undefined);
  assert.equal(exp1.tx.fxAmount, undefined);
  assert.equal(F.accountBalances(exp1.data).items.find((a) => a.id === 'rub').balance, -25000);
  const exp2 = F.editTransaction(tr.data, 'tr1', { type: 'expense', category: 'Продукты', date: '2026-12-29', accountId: 'rub', amount: '250' }, { now: 5 });
  assert.equal(exp2.ok, true);
  assert.equal(exp2.tx.amount, 25000);
  assert.equal(exp2.tx.currency, undefined);
  // UI: saveTx явно передаёт currency: '' для рублей в обеих ветках (перевод и обычная операция)
  assert.equal((app.match(/input\.currency = '';/g) || []).length, 2, 'saveTx сбрасывает валюту при рублях (2 ветки)');
  // F3/D1: отчёт при валюте отображения — нулевая разница через fmt, без захардкоженных рублей
  assert.ok(app.includes('c.delta === 0 ? fmt(0)'), 'отчёт: 0,00 в валюте отображения');
  assert.ok(!app.includes("'0,00 ₽'"), 'нет захардкоженных рублей в отчёте');
  // F4: кредитка сверх лимита — модель считает отрицательное available, UI показывает превышение
  let cr = F.addAccount(F.emptyData(), { name: 'Кредитка', kind: 'credit', creditLimit: '1000', initial: '0' }, { now: 1, id: 'cr' }).data;
  cr = F.addTransaction(cr, { type: 'expense', amount: '1200', category: 'Покупки', date: '2026-12-29', accountId: 'cr' }, { now: 2 }).data;
  const cb = F.accountBalances(cr).items.find((a) => a.id === 'cr');
  assert.equal(cb.debt, 120000);
  assert.equal(cb.available, -20000);
  assert.ok(app.includes('function creditAvailText(a)') && app.includes('превышение лимита на'), 'UI показывает превышение лимита');
  // Math.max(0, available) остаётся только внутри creditAvailText (для «доступно 0»), но не скрывает превышение
  assert.equal((app.match(/Math\.max\(0, a\.available\)/g) || []).length, 1, 'обрезка отрицательного доступного — только в creditAvailText');
  assert.ok(!app.includes("' · доступно ' + fmtAcc(Math.max(0, a.available)"), 'старый шаблон без превышения убран');
  // M2: округление half-up при пересчёте рублей в валюту (3 ₽ при курсе 80 → 0,04 USD, а не 0,03)
  assert.equal(F.convertRubToCurrency(300, 80 * R), 4);
  assert.equal(F.formatDisplayMoney(300, 'USD', { USD: 80 * R }).text, '0,04 USD');
  assert.equal(F.convertRubToCurrency(120, 80 * R), 2);
  assert.equal(F.formatDisplayMoney(120, 'USD', { USD: 80 * R }).text, '0,02 USD');
  assert.equal(F.formatDisplayMoney(-120, 'USD', { USD: 80 * R }).text, '-0,02 USD');
  assert.equal(F.convertRubToCurrency(119, 80 * R), 1);
  // M10: fmt передаёт именно displayCurrency
  assert.ok(app.includes('M.formatDisplayMoney(kopecks, displayCurrency, getRates())'), 'fmt использует displayCurrency');
  // D2: диалог платежа по долгу и подсказка об ошибке overpay — в рублях (как поле ввода)
  assert.ok(app.includes("$('debtPayLeft').textContent = 'Осталось: ' + M.formatKopecks(st.left) + ' из ' + M.formatKopecks(st.principal)"), 'Осталось в рублях');
  assert.ok(app.includes('const left = d ? M.formatKopecks(d.left)'), 'текст overpay в рублях');
  // граница overpay: остаток + 1 копейка отклоняется; ровно остаток и 1 копейка — можно
  const dd = F.addDebt(F.emptyData(), { title: 'Долг', direction: 'owe', principal: '100' }, { today: '2026-12-29', id: 'dd' }).data;
  assert.equal(F.addDebtPayment(dd, 'dd', { amount: '100,01' }).error, 'overpay');
  assert.equal(F.addDebtPayment(dd, 'dd', { amount: '100' }).ok, true);
  const dd2 = F.addDebt(F.emptyData(), { title: 'Долг 2', direction: 'owe', principal: '100' }, { today: '2026-12-29', id: 'dd2' }).data;
  const cent = F.addDebtPayment(dd2, 'dd2', { amount: '0,01' }, { now: 1, today: '2026-12-29' });
  assert.equal(cent.ok, true);
  assert.equal(cent.debt.paid, 1);
});


// ============================ 0.7.16: автообновление приложения ============================

test('0.7.16: проверка обновлений — версии, разбор релиза GitHub, ассеты и SHA-256', () => {
  assert.equal(F.APP_VERSION, JSON.parse(readFileSync(new URL('./manifest.json', import.meta.url), 'utf8')).version);
  assert.equal(F.UPDATE_API_URL, 'https://api.github.com/repos/pigibabay-tech/FinTech/releases/latest');
  // compareVersions
  assert.equal(F.compareVersions('0.7.16', '0.7.15'), 1);
  assert.equal(F.compareVersions('0.7.16', '0.7.16'), 0);
  assert.equal(F.compareVersions('v0.7.16', '0.7.16'), 0);
  assert.equal(F.compareVersions('0.8.0', '0.7.16'), 1);
  assert.equal(F.compareVersions('0.7.9', '0.7.10'), -1);
  assert.equal(F.compareVersions('0.10.0', '0.9.9'), 1);
  assert.equal(F.compareVersions('1.0.0', '0.7.16'), 1);
  assert.equal(F.compareVersions('0.7.16', '0.7.16.1'), -1);
  assert.equal(F.compareVersions('', ''), 0);
  // parseReleaseInfo: ассеты, размеры, SHA-256 из release notes
  const SHA_WIN = 'A'.repeat(64), SHA_APK = 'B'.repeat(64), SHA_SITE = 'C'.repeat(64);
  const body = [
    'FinTech 0.7.17',
    '- `fintech-v0.7.17.zip` — `' + SHA_SITE + '`',
    '- `FinTech-0.7.17-win64.zip` — `' + SHA_WIN + '`',
    '- `FinTech-0.7.17-android.apk` — `' + SHA_APK + '`'
  ].join('\n');
  const raw = {
    tag_name: 'v0.7.17', html_url: 'https://github.com/pigibabay-tech/FinTech/releases/tag/v0.7.17', body, assets: [
      { name: 'fintech-v0.7.17.zip', browser_download_url: 'https://github.com/pigibabay-tech/FinTech/releases/download/v0.7.17/fintech-v0.7.17.zip', size: 250000 },
      { name: 'FinTech-0.7.17-win64.zip', browser_download_url: 'https://github.com/pigibabay-tech/FinTech/releases/download/v0.7.17/FinTech-0.7.17-win64.zip', size: 470000 },
      { name: 'FinTech-0.7.17-android.apk', browser_download_url: 'https://github.com/pigibabay-tech/FinTech/releases/download/v0.7.17/FinTech-0.7.17-android.apk', size: 220000 }
    ]
  };
  const info = F.parseReleaseInfo(raw, '0.7.16');
  assert.equal(info.ok, true);
  assert.equal(info.latest, '0.7.17');
  assert.equal(info.available, true);
  assert.equal(info.assets.win.name, 'FinTech-0.7.17-win64.zip');
  assert.equal(info.assets.win.sha256, SHA_WIN);
  assert.equal(info.assets.win.size, 470000);
  assert.equal(info.assets.win.url, 'https://github.com/pigibabay-tech/FinTech/releases/download/v0.7.17/FinTech-0.7.17-win64.zip');
  assert.equal(info.assets.apk.name, 'FinTech-0.7.17-android.apk');
  assert.equal(info.assets.apk.sha256, SHA_APK);
  assert.ok(info.notes.includes('0.7.17'));
  // та же версия — обновление не нужно
  assert.equal(F.parseReleaseInfo(raw, '0.7.17').available, false);
  // в релизе более старая версия
  assert.equal(F.parseReleaseInfo({ tag_name: 'v0.7.15' }, '0.7.16').available, false);
  // без ассетов и SHA-256 — ассет null / пустой sha256, ссылка по умолчанию
  // 0.7.19: ассет с чужим URL пропускается; без SHA-256 — пустая строка, размер 0
  const bare = F.parseReleaseInfo({ tag_name: 'v0.9.0', assets: [{ name: 'FinTech-0.9.0-win64.zip', browser_download_url: 'https://github.com/x/y' }] }, '0.7.16');
  assert.equal(bare.ok, true);
  assert.equal(bare.available, true);
  assert.equal(bare.assets.win, null);
  assert.equal(bare.assets.apk, null);
  assert.equal(bare.url, F.UPDATE_RELEASES_URL);
  const noSha = F.parseReleaseInfo({ tag_name: 'v0.9.0', assets: [{ name: 'FinTech-0.9.0-win64.zip', browser_download_url: 'https://github.com/pigibabay-tech/FinTech/releases/download/v0.9.0/FinTech-0.9.0-win64.zip' }] }, '0.7.16');
  assert.equal(noSha.assets.win.sha256, '');
  assert.equal(noSha.assets.win.size, 0);
  // битый вход
  assert.deepEqual(F.parseReleaseInfo(null, '0.7.16'), { ok: false, error: 'format' });
  assert.deepEqual(F.parseReleaseInfo({}, '0.7.16'), { ok: false, error: 'format' });
  assert.deepEqual(F.parseReleaseInfo({ tag_name: '' }, '0.7.16'), { ok: false, error: 'format' });
  // sha256FromReleaseNotes
  assert.equal(F.sha256FromReleaseNotes('`file.zip` — `' + 'ab'.repeat(32) + '`', 'file.zip'), 'AB'.repeat(32));
  assert.equal(F.sha256FromReleaseNotes('без суммы', 'file.zip'), '');
});

test('smoke 0.7.16: окно обновления, нативные мосты Windows/Android, доки, версии', () => {
  const base = new URL('./', import.meta.url);
  const read = (rel) => readFileSync(new URL(rel, base), 'utf8');
  const app = read('app.js'), html = read('index.html'), readme = read('README.md'), dev = read('DEVELOPMENT.md');
  for (const id of ['dataUpdateBtn', 'dataUpdateSub', 'updateDialog', 'updateCurrent', 'updateStatus', 'updateAvailable',
    'updateAvailableTitle', 'updateNotes', 'updateAssetsHint', 'updateProgress', 'updateError', 'updateDoneBtn',
    'updateCloseBtn', 'updateReleaseLink', 'updateRetryBtn', 'updateInstallBtn', 'updateDownloadBtn']) {
    assert.ok(html.includes('id="' + id + '"'), 'нет элемента #' + id);
  }
  for (const needle of ['function openUpdateDialog()', 'function checkForUpdates()', 'function startUpdateDownload()',
    'function installAndroidUpdate()', 'function onAndroidUpdateResult(', 'function renderUpdateDialog()', 'function renderUpdateSub()',
    'M.parseReleaseInfo(', 'M.UPDATE_API_URL', 'M.APP_VERSION', "desktopCall('updateDownload'", 'window.FinTechAndroid.downloadUpdate',
    'window.__finTechUpdateResult', 'updateResult']) {
    assert.ok(app.includes(needle), 'app.js: ' + needle);
  }
  const cs = read('desktop/Program.cs');
  for (const needle of ['updateDownload', 'updateResult', 'HandleUpdateDownload', 'UpdateDownloadWork', 'SHA256', 'ZipFile.ExtractToDirectory', 'apply-update.ps1']) {
    assert.ok(cs.includes(needle), 'Program.cs: ' + needle);
  }
  assert.ok(read('desktop/build.ps1').includes('System.IO.Compression.FileSystem.dll'), 'build.ps1: ссылка на ZipFile');
  const java = read('android/src/ru/pigibabay/fintech/MainActivity.java');
  for (const needle of ['downloadUpdate(', 'installUpdate()', 'downloadUpdateFile(', 'tryInstallUpdate()', 'notifyUpdateJs(',
    'canRequestPackageInstalls', 'ACTION_MANAGE_UNKNOWN_APP_SOURCES', 'UpdateFileProvider.AUTHORITY_SUFFIX', 'MessageDigest.getInstance("SHA-256")']) {
    assert.ok(java.includes(needle), 'MainActivity.java: ' + needle);
  }
  const provider = read('android/src/ru/pigibabay/fintech/UpdateFileProvider.java');
  assert.ok(provider.includes('extends ContentProvider') && provider.includes('openFile') && provider.includes('MODE_READ_ONLY'));
  const mf = read('android/AndroidManifest.xml');
  assert.ok(mf.includes('REQUEST_INSTALL_PACKAGES') && mf.includes('.UpdateFileProvider') && mf.includes('ru.pigibabay.fintech.updates'));
  for (const phrase of ['Обновление приложения', 'GitHub', 'автоматическ']) assert.ok(readme.toLowerCase().includes(phrase.toLowerCase()), 'README: ' + phrase);
  assert.ok(dev.includes('## Версия 0.7.16'), 'DEVELOPMENT: раздел 0.7.16');
  assert.ok(html.includes('FinTech 0.7.74'), 'версия в футере 0.7.58');
  assert.equal(JSON.parse(read('manifest.json')).version, '0.7.74');
  assert.match(read('sw.js'), /const CACHE_NAME = 'fintech-v0\.7\.74';/);
});


// ============================ 0.7.17: прощение остатка долга ============================

test('0.7.17: прощение остатка долга — forgiveDebt, нормализация, правка, платёж, статусы', () => {
  const day = '2026-12-01';
  let res = F.addDebt(F.emptyData(), {
    title: 'Иван', direction: 'lend', principalKopecks: 1000000, paidKopecks: 200000, date: day, moneyFlow: 'past'
  }, { now: 1, today: day });
  assert.equal(res.ok, true);
  const id = res.debt.id;
  assert.equal(res.debt.forgiven, undefined);
  const txCount = res.data.transactions.length;
  let st = F.debtStatus(res.data, day).find((x) => x.id === id);
  assert.equal(st.left, 800000);
  assert.equal(st.forgiven, 0);
  assert.equal(st.done, false);
  assert.equal(F.debtSummary(res.data, day).lend, 800000);
  const f = F.forgiveDebt(res.data, id);
  assert.equal(f.ok, true);
  assert.equal(f.forgiven, 800000);
  assert.equal(f.debt.forgiven, 800000);
  assert.equal(f.debt.paid, 200000);
  assert.equal(f.data.debts[0].forgiven, 800000);
  assert.equal(f.data.transactions.length, txCount);
  st = F.debtStatus(f.data, day).find((x) => x.id === id);
  assert.equal(st.forgiven, 800000);
  assert.equal(st.left, 0);
  assert.equal(st.share, 1);
  assert.equal(st.done, true);
  const sum = F.debtSummary(f.data, day);
  assert.equal(sum.lend, 0);
  assert.equal(sum.owe, 0);
  assert.equal(sum.reminders.length, 0);
  assert.deepEqual(F.forgiveDebt(f.data, id), { ok: false, error: 'closed' });
  assert.deepEqual(F.forgiveDebt(f.data, 'nope'), { ok: false, error: 'not_found' });
  assert.deepEqual(F.addDebtPayment(f.data, id, { amountKopecks: 100 }, { now: 2, today: day }), { ok: false, error: 'closed' });
  // данные переживают normalizeData (бэкап/импорт)
  const norm = F.normalizeData(JSON.parse(JSON.stringify(f.data)));
  assert.equal(norm.debts[0].forgiven, 800000);
  // правка сохраняет прощённое; увеличение суммы открывает остаток заново
  const ed = F.editDebt(f.data, id, { principalKopecks: 1200000 }, { now: 3, today: day });
  assert.equal(ed.ok, true);
  assert.equal(ed.debt.forgiven, 800000);
  assert.equal(ed.debt.principal, 1200000);
  st = F.debtStatus(ed.data, day).find((x) => x.id === id);
  assert.equal(st.left, 200000);
  assert.equal(st.done, false);
  // уменьшение суммы ниже выплаченного и прощённого — ошибка
  assert.deepEqual(F.editDebt(f.data, id, { principalKopecks: 900000 }, { now: 4, today: day }), { ok: false, error: 'principal' });
  // выплачено больше суммы — по-прежнему 'paid'
  assert.deepEqual(F.editDebt(f.data, id, { principalKopecks: 150000, paidKopecks: 200000 }, { now: 5, today: day }), { ok: false, error: 'paid' });
  // правка paid при прощённом: 200 000 + 800 000 = 1 000 000 → увеличить нельзя
  assert.deepEqual(F.editDebt(f.data, id, { paidKopecks: 300000 }, { now: 6, today: day }), { ok: false, error: 'principal' });
  // нормализация: битое forgiven отбрасывается
  const goodRaw = { id: 'd1', title: 'Тест', direction: 'owe', principal: 100000, paid: 10000, forgiven: 20000, date: day };
  const good = F.normalizeData({ transactions: [], debts: [goodRaw] });
  assert.equal(good.debts.length, 1);
  assert.equal(good.debts[0].forgiven, 20000);
  for (const badForgiven of [-1, 2.5, '100', 100000, NaN]) {
    const d = F.normalizeData({ transactions: [], debts: [Object.assign({}, goodRaw, { forgiven: badForgiven })] });
    assert.equal((d.debts || []).length, 0, 'forgiven=' + badForgiven);
  }
  // без forgiven — как раньше
  const old = F.normalizeData({ transactions: [], debts: [{ id: 'd2', title: 'Старый', direction: 'owe', principal: 50000, paid: 10000, date: day }] });
  assert.equal(old.debts.length, 1);
  assert.equal(old.debts[0].forgiven, undefined);
  // частично прощённый долг в данных: остаток и платёж с учётом forgiven
  const partial = F.normalizeData({ transactions: [], debts: [{ id: 'd3', title: 'Частично', direction: 'owe', principal: 100000, paid: 10000, forgiven: 50000, date: day }] });
  const pst = F.debtStatus(partial, day).find((x) => x.id === 'd3');
  assert.equal(pst.left, 40000);
  assert.equal(pst.done, false);
  assert.equal(pst.share, 0.6);
  assert.deepEqual(F.addDebtPayment(partial, 'd3', { amountKopecks: 40001 }, { now: 7, today: day }), { ok: false, error: 'overpay' });
  const pp = F.addDebtPayment(partial, 'd3', { amountKopecks: 40000 }, { now: 8, today: day });
  assert.equal(pp.ok, true);
  assert.equal(pp.debt.forgiven, 50000);
  assert.equal(F.debtStatus(pp.data, day).find((x) => x.id === 'd3').done, true);
  // долг «Я должен» тоже прощается
  const owe = F.addDebt(F.emptyData(), { title: 'Банк', direction: 'owe', principalKopecks: 500000, date: day, moneyFlow: 'past' }, { now: 9, today: day });
  const fo = F.forgiveDebt(owe.data, owe.debt.id);
  assert.equal(fo.ok, true);
  assert.equal(fo.forgiven, 500000);
  assert.equal(F.debtSummary(fo.data, day).owe, 0);
  // buildDebt напрямую: отрицательное/дробное forgivenKopecks
  assert.deepEqual(F.buildDebt({ title: 'X', direction: 'owe', principalKopecks: 1000, forgivenKopecks: -5 }, {}), { ok: false, error: 'forgiven' });
  assert.deepEqual(F.buildDebt({ title: 'X', direction: 'owe', principalKopecks: 1000, forgivenKopecks: 1.5 }, {}), { ok: false, error: 'forgiven' });
});

test('smoke 0.7.17: прощение долга — разметка, обработчики, Android-подтверждения, доки, версии', () => {
  const base = new URL('./', import.meta.url);
  const read = (rel) => readFileSync(new URL(rel, base), 'utf8');
  const app = read('app.js'), html = read('index.html'), readme = read('README.md'), dev = read('DEVELOPMENT.md');
  for (const id of ['debtForgiveBtn', 'debtForgiveDialog', 'debtForgiveTitle', 'debtForgiveCloseBtn', 'debtForgiveText', 'debtForgiveCancelBtn', 'debtForgiveConfirmBtn']) {
    assert.ok(html.includes('id="' + id + '"'), 'нет элемента #' + id);
  }
  for (const needle of ['function openDebtForgiveDialog()', 'function cancelDebtForgive()', 'function confirmDebtForgive()',
    'M.forgiveDebt(', 'debtForgiveId', 'Простить остаток', 'Долг прощён', 'debtForgiveDialog']) {
    assert.ok(app.includes(needle), 'app.js: ' + needle);
  }
  assert.ok(app.includes("id === 'debtForgiveDialog'"), 'app.js: закрытие по фону для подтверждения прощения');
  const java = read('android/src/ru/pigibabay/fintech/MainActivity.java');
  for (const needle of ['onJsAlert(', 'onJsConfirm(', 'JsResult', 'AlertDialog.Builder', 'r.confirm()', 'r.cancel()']) {
    assert.ok(java.includes(needle), 'MainActivity.java: ' + needle);
  }
  assert.ok(readme.includes('Простить остаток'), 'README: Простить остаток');
  assert.ok(dev.includes('## Версия 0.7.17'), 'DEVELOPMENT: раздел 0.7.17');
  assert.ok(html.includes('FinTech 0.7.74'), 'версия в футере 0.7.58');
  assert.equal(JSON.parse(read('manifest.json')).version, '0.7.74');
  assert.match(read('sw.js'), /const CACHE_NAME = 'fintech-v0\.7\.74';/);
});


// ============================ 0.7.18: график платежей по долгам ============================

test('0.7.18: график платежей по долгу — равные платежи, последний остаток, пересчёт, оплата из графика', () => {
  const base = F.addDebt(F.emptyData(), {
    title: 'Ипотека', direction: 'owe', principalKopecks: 10000000, date: '2026-12-01',
    monthlyPaymentKopecks: 3000000, paymentDay: 15, moneyFlow: 'past'
  }, { now: 1, today: '2026-12-01' }).data;
  const st = F.debtStatus(base, '2026-12-10')[0];
  assert.equal(st.schedule.length, 4);
  assert.deepEqual(st.schedule.map((x) => [x.date, x.amount]), [
    ['2026-12-15', 3000000], ['2027-01-15', 3000000], ['2027-02-15', 3000000], ['2027-03-15', 1000000]
  ]);
  assert.equal(st.schedule[0].days, 5);
  assert.equal(st.schedule[1].days, 36);
  assert.deepEqual(st.nextPayment, { date: '2026-12-15', days: 5 });
  assert.equal(st.payoffDate, '2027-03-15');
  assert.equal(F.debtSummary(base, '2026-12-10').reminders[0].amount, 3000000);
  // день 31 в коротком месяце — последний день февраля
  const feb = F.addDebt(F.emptyData(), {
    title: 'Карта', direction: 'owe', principalKopecks: 2500000, date: '2027-01-20',
    monthlyPaymentKopecks: 1000000, paymentDay: 31, moneyFlow: 'past'
  }, { now: 2, today: '2027-01-20' }).data;
  const fst = F.debtStatus(feb, '2027-01-20')[0];
  assert.deepEqual(fst.schedule.map((x) => [x.date, x.amount]), [
    ['2027-01-31', 1000000], ['2027-02-28', 1000000], ['2027-03-31', 500000]
  ]);
  assert.equal(fst.payoffDate, '2027-03-31');
  // частично выплачено: остаток меньше платежа, первый платёж — не раньше сегодня
  const p = F.addDebtPayment(base, base.debts[0].id, { amountKopecks: 7500000, date: '2026-12-05' }, { now: 3, today: '2026-12-10' });
  assert.equal(p.ok, true);
  const pst = F.debtStatus(p.data, '2026-12-10')[0];
  // 0.7.19: 7 500 000 = 2 полных платежа по 3 000 000 + 1 500 000 → следующий месяц февраль, остаток 2 500 000
  assert.deepEqual(pst.schedule.map((x) => [x.date, x.amount]), [['2027-02-15', 2500000]]);
  assert.equal(pst.payoffDate, '2027-02-15');
  // оплата из графика: сумма и дата из строки
  const pay = F.addDebtPayment(p.data, p.data.debts[0].id, { amountKopecks: pst.schedule[0].amount, date: pst.schedule[0].date }, { now: 4, today: '2026-12-10' });
  assert.equal(pay.ok, true);
  assert.equal(pay.debt.paid, 10000000);
  const doneSt = F.debtStatus(pay.data, '2026-12-10')[0];
  assert.equal(doneSt.done, true);
  assert.deepEqual(doneSt.schedule, []);
  assert.equal(doneSt.payoffDate, '');
  assert.equal(doneSt.nextPayment, null);
  // дата долга в будущем — первый платёж после неё
  const fut = F.addDebt(F.emptyData(), {
    title: 'Рассрочка', direction: 'owe', principalKopecks: 2500000, date: '2027-01-20',
    monthlyPaymentKopecks: 1000000, paymentDay: 15, moneyFlow: 'past'
  }, { now: 5, today: '2026-12-10' }).data;
  const futSt = F.debtStatus(fut, '2026-12-10')[0];
  assert.deepEqual(futSt.schedule.map((x) => [x.date, x.amount]), [
    ['2027-02-15', 1000000], ['2027-03-15', 1000000], ['2027-04-15', 500000]
  ]);
  // без ежемесячного платежа и у прощённого — графика нет
  const noPay = F.addDebt(F.emptyData(), { title: 'Друг', direction: 'lend', principalKopecks: 500000, date: '2026-12-01', moneyFlow: 'past' }, { now: 6, today: '2026-12-10' }).data;
  const nst = F.debtStatus(noPay, '2026-12-10')[0];
  assert.deepEqual(nst.schedule, []);
  assert.equal(nst.payoffDate, '');
  const forg = F.forgiveDebt(base, base.debts[0].id);
  assert.deepEqual(F.debtStatus(forg.data, '2026-12-10')[0].schedule, []);
  // очень маленький платёж — график ограничен 600 платежами, payoffDate пустой
  const tiny = F.addDebt(F.emptyData(), { title: 'Долгий', direction: 'owe', principalKopecks: 100000000, date: '2026-12-01', monthlyPaymentKopecks: 100, paymentDay: 1, moneyFlow: 'past' }, { now: 7, today: '2026-12-01' }).data;
  const tst = F.debtStatus(tiny, '2026-12-01')[0];
  assert.equal(tst.schedule.length, 600);
  assert.equal(tst.payoffDate, '');
  // 0.7.19: якорный график — просрочка и частичный платёж строку не стирают, досрочная оплата сдвигает месяц
  const earlyBase = F.addDebt(F.emptyData(), {
    title: 'Кредит', direction: 'owe', principalKopecks: 10000000, date: '2026-12-01',
    monthlyPaymentKopecks: 3000000, paymentDay: 15, moneyFlow: 'past'
  }, { now: 8, today: '2026-12-10' }).data;
  const e0 = F.debtStatus(earlyBase, '2026-12-10')[0];
  assert.equal(e0.schedule[0].date, '2026-12-15');
  const late = F.debtStatus(earlyBase, '2026-12-20')[0];
  assert.deepEqual(late.schedule.map((x) => [x.date, x.amount, x.days]), [
    ['2026-12-15', 3000000, -5], ['2027-01-15', 3000000, 26], ['2027-02-15', 3000000, 57], ['2027-03-15', 1000000, 85]
  ]);
  assert.equal(late.payoffDate, '2027-03-15');
  assert.deepEqual(late.nextPayment, { date: '2026-12-15', days: -5 });
  assert.equal(F.debtSummary(earlyBase, '2026-12-20').reminders[0].kind, 'payment');
  assert.equal(F.debtSummary(earlyBase, '2026-12-20').reminders[0].days, -5);
  const partialPay = F.addDebtPayment(earlyBase, e0.id, { amountKopecks: 100, date: '2026-12-15' }, { now: 9, today: '2026-12-20' });
  const ePart = F.debtStatus(partialPay.data, '2026-12-20')[0];
  assert.equal(ePart.schedule[0].date, '2026-12-15');
  assert.equal(ePart.schedule[0].amount, 3000000);
  assert.equal(ePart.schedule.length, 4);
  assert.equal(ePart.payoffDate, '2027-03-15');
  const ep = F.addDebtPayment(earlyBase, e0.id, { amountKopecks: e0.schedule[0].amount, date: e0.schedule[0].date }, { now: 10, today: '2026-12-10' });
  assert.equal(ep.ok, true);
  assert.equal(ep.debt.lastPayDate, undefined);
  const e1 = F.debtStatus(ep.data, '2026-12-10')[0];
  assert.deepEqual(e1.schedule.map((x) => [x.date, x.amount]), [
    ['2027-01-15', 3000000], ['2027-02-15', 3000000], ['2027-03-15', 1000000]
  ]);
  assert.equal(e1.payoffDate, '2027-03-15');
  const far = F.addDebt(F.emptyData(), {
    title: 'Далеко', direction: 'owe', principalKopecks: 100000000, date: '9999-12-01',
    monthlyPaymentKopecks: 100, paymentDay: 1, moneyFlow: 'past'
  }, { now: 11, today: '9999-12-01' }).data;
  const farSt = F.debtStatus(far, '9999-12-01')[0];
  assert.ok(farSt.schedule.length <= 1, 'не больше одной строки до 10000 года');
  for (const row of farSt.schedule) assert.ok(row.date.slice(0, 4) <= '9999');
  assert.equal(farSt.payoffDate, '');
});

test('smoke 0.7.18: график платежей — разметка карточки, функции, стили, доки, версии', () => {
  const base = new URL('./', import.meta.url);
  const read = (rel) => readFileSync(new URL(rel, base), 'utf8');
  const app = read('app.js'), model = read('model.js'), css = read('styles.css'), readme = read('README.md'), dev = read('DEVELOPMENT.md');
  for (const needle of ['function openDebtPayDialog(id, preset)', 'debtSchedules', "action === 'schedule'",
    'debt-schedule', 'debt-sched-row', 'debt-sched-pay', 'debt-sched-date', 'debt-sched-amt', 'payoffDate',
    'btn.dataset.amount', "'Оплатить'", "'График'"]) {
    assert.ok(app.includes(needle), 'app.js: ' + needle);
  }
  for (const needle of ['MAX_DEBT_SCHEDULE', 'debtPaymentPreset', 'payoffDate']) {
    assert.ok(model.includes(needle), 'model.js: ' + needle);
  }
  for (const needle of ['.debt-schedule', '.debt-sched-row', '.debt-sched-date', '.debt-sched-amt', '.debt-sched-pay', '.debt-sched-btn']) {
    assert.ok(css.includes(needle), 'styles.css: ' + needle);
  }
  assert.ok(readme.includes('График платежей'), 'README: График платежей');
  assert.ok(dev.includes('## Версия 0.7.18'), 'DEVELOPMENT: раздел 0.7.18');
});


// ============================ 0.7.19: надёжность обновления, бэкапа и графика долгов ============================

test('0.7.19: бэкап с прощённым долгом, якорный график, подстановка платежа, URL релиза', () => {
  const day = '2026-12-01';
  const added = F.addDebt(F.emptyData(), { title: 'Иван', direction: 'lend', principalKopecks: 1000000, paidKopecks: 200000, date: day, moneyFlow: 'past' }, { now: 1, today: day });
  const forged = F.forgiveDebt(added.data, added.debt.id);
  assert.equal(forged.ok, true);
  const exported = F.exportData(forged.data);
  assert.equal(exported.debts[0].forgiven, 800000);
  const imported = F.importData(JSON.stringify(exported));
  assert.equal(imported.ok, true);
  assert.equal(imported.data.debts[0].forgiven, 800000);
  assert.equal(F.debtStatus(imported.data, day)[0].done, true);
  assert.equal(F.debtSummary(imported.data, day).lend, 0);
  const badNow = F.addDebt(F.emptyData(), { title: 'X', direction: 'lend', principalKopecks: 100000, date: day, moneyFlow: 'now', forgivenKopecks: 40000 }, { now: 2, today: day });
  assert.deepEqual(badNow, { ok: false, error: 'paid' });
  const st = { left: 500000 };
  const debt = { date: '2026-12-01' };
  assert.deepEqual(F.debtPaymentPreset(st, debt, null, '2026-12-10'), { amountKopecks: 500000, date: '2026-12-10' });
  assert.deepEqual(F.debtPaymentPreset(st, debt, { amountKopecks: 300000, date: '2026-12-15' }, '2026-12-10'), { amountKopecks: 300000, date: '2026-12-15' });
  assert.deepEqual(F.debtPaymentPreset(st, debt, { amountKopecks: 900000, date: '2026-12-15' }, '2026-12-10'), { amountKopecks: 500000, date: '2026-12-15' });
  assert.deepEqual(F.debtPaymentPreset(st, debt, { amountKopecks: 900000, date: '2026-11-01' }, '2026-12-10'), { amountKopecks: 500000, date: '2026-12-10' });
  assert.deepEqual(F.debtPaymentPreset(st, debt, { amountKopecks: 100, date: 'bad' }, '2026-12-10'), { amountKopecks: 100, date: '2026-12-10' });
  assert.deepEqual(F.debtPaymentPreset(st, debt, { amountKopecks: 0, date: '' }, '2026-12-10'), { amountKopecks: 500000, date: '2026-12-10' });
  const SHA = 'A'.repeat(64);
  const evilUrl = F.parseReleaseInfo({ tag_name: 'v0.9.0', html_url: 'https://github.com@evil.example/FinTech/releases/tag/v0.9.0', assets: [] }, '0.7.19');
  assert.equal(evilUrl.url, F.UPDATE_RELEASES_URL);
  const evilAsset = F.parseReleaseInfo({
    tag_name: 'v0.9.0', html_url: 'https://evil.example/x', assets: [
      { name: 'FinTech-0.9.0-win64.zip', browser_download_url: 'https://evil.example/FinTech/releases/download/v0.9.0/a.zip', size: 10 },
      { name: 'FinTech-0.9.0-android.apk', browser_download_url: 'https://github.com/pigibabay-tech/FinTech/releases/download/v0.9.0/FinTech-0.9.0-android.apk', size: 20 }
    ], body: '- `FinTech-0.9.0-android.apk` — `' + SHA + '`'
  }, '0.7.19');
  assert.equal(evilAsset.url, F.UPDATE_RELEASES_URL);
  assert.equal(evilAsset.assets.win, null);
  assert.equal(evilAsset.assets.apk.name, 'FinTech-0.9.0-android.apk');
  assert.equal(evilAsset.assets.apk.sha256, SHA);
});

test('smoke 0.7.19: нативные проверки, бэкап, график и диалог обновления', () => {
  const base = new URL('./', import.meta.url);
  const read = (rel) => readFileSync(new URL(rel, base), 'utf8');
  const app = read('app.js'), model = read('model.js'), html = read('index.html'), dev = read('DEVELOPMENT.md'), readme = read('README.md');
  assert.ok(html.includes('<p class="note" id="updateCurrent">Установлена версия 0.7.74.</p>'), 'плейсхолдер версии в диалоге обновления');
  // 0.7.20: проверяем тело конкретной функции (до следующей функции), а не весь файл
  const fnBody = (src, name) => {
    const start = src.indexOf('function ' + name + '(');
    if (start === -1) return '';
    let end = src.length;
    const n1 = src.indexOf('\n  function ', start + 10);
    const n2 = src.indexOf('\n  async function ', start + 10);
    if (n1 !== -1) end = Math.min(end, n1);
    if (n2 !== -1) end = Math.min(end, n2);
    return src.slice(start, end);
  };
  assert.ok(fnBody(app, 'confirmDebtForgive').includes('persist();'), 'persist в confirmDebtForgive');
  assert.ok(fnBody(app, 'openDebtPayDialog').includes('M.debtPaymentPreset('), 'preset через модель');
  assert.ok(app.includes('d.schedule.length && state.debtSchedules[d.id]'), 'ленивые строки графика');
  assert.ok(app.includes('(res.debt.paid + (res.debt.forgiven || 0)) >= res.debt.principal'), 'тост о закрытии с прощённым');
  assert.ok(app.includes('d.nextPayment.days < 0'), 'просроченный платёж в карточке');
  assert.ok(app.includes('Платёж просрочен'), 'просроченный платёж в напоминании');
  for (const needle of ['if (d.forgiven) o.forgiven = d.forgiven;', 'debtPaymentPreset', 'firstY', 'covered', 'y > 9999', 'releaseUrlOk', 'dlUrlOk', 'built.debt.forgiven || 0']) {
    assert.ok(model.includes(needle), 'model.js: ' + needle);
  }
  const cs = read('desktop/Program.cs');
  for (const needle of ['static volatile bool UpdateBusy', 'if (UpdateBusy)', 'fintech-update-" + Guid.NewGuid()', 'resp.ResponseUri', '.githubusercontent.com',
    'maxBytes', 'deadline', 'WebException', 'expectedSize', '$procId = ', "IO.File]::Open", 'Test-Path -LiteralPath',
    'Get-Process -Id $procId', '!string.Equals(actual, expected, StringComparison.Ordinal)',
    '!string.Equals(uri.Host, "github.com", StringComparison.OrdinalIgnoreCase)', 'CleanupStaleUpdateDirs();',
    'throw new IOException("limit")', 'throw new IOException("host")', '"http-" + (int)hr.StatusCode',
    'catch (Exception) { UpdateBusy = false; }', "if (-not (Get-Process -Name 'FinTech' -ErrorAction SilentlyContinue))"]) {
    assert.ok(cs.includes(needle), 'Program.cs: ' + needle);
  }
  const java = read('android/src/ru/pigibabay/fintech/MainActivity.java');
  for (const needle of ['if (expected.length() != 64) return "no-sha";', 'url.startsWith("https://github.com/pigibabay-tech/FinTech/releases/download/")',
    '!expected.equals(actual)', 'fintech_update', 'apk_sha', 'public boolean shouldOverrideUrlLoading(WebView view, String url)',
    'setSupportMultipleWindows(false)', 'isAllowedUpdateHost', 'setInstanceFollowRedirects(false)', 'UnknownHostException',
    'SocketTimeoutException', 'settleJsResult', 'closeJsDialog()', 'if (jsDialog == dlg)', 'onDestroy',
    'notifyUpdateJs(false, "error", "busy")', 'expectedSize', 'return "http-" + code;']) {
    assert.ok(java.includes(needle), 'MainActivity.java: ' + needle);
  }
  assert.ok(readme.includes('произвольное расписание'), 'README: ограничения графика');
  assert.ok(!readme.includes('Прощение долга, график платежей'), 'README: старое ограничение убрано');
  assert.ok(dev.includes('## Версия 0.7.19'), 'DEVELOPMENT: раздел 0.7.19');
  assert.ok(dev.includes('произвольное расписание платежей'), 'DEVELOPMENT: бэклог долгов обновлён');
});


test('0.7.20: подстановка платежа для закрытого и будущего долга; якорный график и хвосты', () => {
  const st = { left: 500000 };
  const debt = { date: '2026-12-01' };
  // закрытый долг (остаток 0) — сумма 0, preset её не превышает
  assert.deepEqual(F.debtPaymentPreset({ left: 0 }, debt, { amountKopecks: 300000, date: '2026-12-15' }, '2026-12-10'), { amountKopecks: 0, date: '2026-12-15' });
  assert.deepEqual(F.debtPaymentPreset({ left: 0 }, debt, null, '2026-12-10'), { amountKopecks: 0, date: '2026-12-10' });
  // будущий долг: без preset дата — дата долга, а не сегодня; preset раньше даты долга не применяется
  const fut = { date: '2027-01-20' };
  assert.deepEqual(F.debtPaymentPreset(st, fut, null, '2026-12-10'), { amountKopecks: 500000, date: '2027-01-20' });
  assert.deepEqual(F.debtPaymentPreset(st, fut, { amountKopecks: 100, date: '2027-01-15' }, '2026-12-10'), { amountKopecks: 100, date: '2027-01-20' });
  assert.deepEqual(F.debtPaymentPreset(st, fut, { amountKopecks: 100, date: '2027-02-01' }, '2026-12-10'), { amountKopecks: 100, date: '2027-02-01' });
});


// ============================ 0.7.21: кредитный калькулятор ============================

test('0.7.21: кредитный калькулятор — аннуитет, дифференцированный, досрочное погашение', () => {
  const ann = F.calcCredit({ amountKopecks: 100000000, rateBp: 1200, months: 12, type: 'annuity' });
  assert.equal(ann.ok, true);
  assert.equal(ann.type, 'annuity');
  assert.equal(ann.payment, 8884879);
  assert.equal(ann.lastPayment, 8884876);
  assert.equal(ann.total, 106618545);
  assert.equal(ann.overpay, 6618545);
  assert.equal(ann.paidMonths, 12);
  assert.equal(ann.schedule.length, 12);
  assert.equal(ann.schedule.reduce((s, x) => s + x.principal + x.early, 0), 100000000);
  assert.equal(ann.schedule[11].balance, 0);
  assert.equal(ann.overpay, ann.total - ann.amount);
  assert.equal(ann.saved, 0);
  assert.equal(ann.monthsSaved, 0);
  const zero = F.calcCredit({ amount: '1 000 000', rate: '0', months: '10', type: 'annuity' });
  assert.equal(zero.ok, true);
  assert.equal(zero.payment, 10000000);
  assert.equal(zero.total, 100000000);
  assert.equal(zero.overpay, 0);
  const diff = F.calcCredit({ amountKopecks: 100000000, rateBp: 1200, months: 12, type: 'differentiated' });
  assert.equal(diff.payment, 9333333);
  assert.equal(diff.lastPayment, 8416670);
  assert.equal(diff.total, 106500000);
  assert.equal(diff.overpay, 6500000);
  assert.equal(diff.schedule.reduce((s, x) => s + x.principal, 0), 100000000);
  const earlyTerm = F.calcCredit({ amountKopecks: 100000000, rateBp: 1200, months: 12, type: 'annuity', earlyAmountKopecks: 10000000, earlyMonth: 1, earlyMode: 'term' });
  assert.equal(earlyTerm.paidMonths, 11);
  assert.equal(earlyTerm.monthsSaved, 1);
  assert.equal(earlyTerm.total, 105484355);
  assert.equal(earlyTerm.overpay, 5484355);
  assert.equal(earlyTerm.saved, 1134190);
  assert.equal(earlyTerm.schedule[0].early, 10000000);
  const earlyPay = F.calcCredit({ amountKopecks: 100000000, rateBp: 1200, months: 12, type: 'annuity', earlyAmountKopecks: 10000000, earlyMonth: 1, earlyMode: 'payment' });
  assert.equal(earlyPay.paidMonths, 12);
  assert.equal(earlyPay.monthsSaved, 0);
  assert.equal(earlyPay.total, 106008598);
  assert.equal(earlyPay.saved, 609947);
  assert.equal(earlyPay.lastPayment, 7920339);
  const dTerm = F.calcCredit({ amountKopecks: 100000000, rateBp: 1200, months: 12, type: 'differentiated', earlyAmountKopecks: 10000000, earlyMonth: 1, earlyMode: 'term' });
  assert.equal(dTerm.paidMonths, 11);
  assert.equal(dTerm.total, 105416667);
  assert.equal(dTerm.saved, 1083333);
  const dPay = F.calcCredit({ amountKopecks: 100000000, rateBp: 1200, months: 12, type: 'differentiated', earlyAmountKopecks: 10000000, earlyMonth: 1, earlyMode: 'payment' });
  assert.equal(dPay.paidMonths, 12);
  assert.equal(dPay.total, 105900000);
  assert.equal(dPay.saved, 600000);
  const full = F.calcCredit({ amountKopecks: 100000000, rateBp: 1200, months: 12, type: 'annuity', earlyAmountKopecks: 999999999, earlyMonth: 1, earlyMode: 'term' });
  assert.equal(full.ok, true);
  assert.equal(full.paidMonths, 1);
  assert.equal(full.schedule[0].balance, 0);
  assert.equal(F.calcCredit({ amount: '0', rate: '12', months: 12 }).error, 'amount');
  assert.equal(F.calcCredit({ amount: '1000', rate: '-1', months: 12 }).error, 'rate');
  assert.equal(F.calcCredit({ amount: '1000', rate: '12', months: 0 }).error, 'months');
  assert.equal(F.calcCredit({ amount: '1000', rate: '12', months: 601 }).error, 'months');
  assert.equal(F.calcCredit({ amount: '1000', rate: '12', months: 12, type: 'other' }).error, 'type');
  assert.equal(F.calcCredit({ amount: '1000', rate: '12', months: 12, earlyAmount: 'abc' }).error, 'earlyAmount');
  assert.equal(F.calcCredit({ amount: '1000', rate: '12', months: 12, earlyAmount: '100', earlyMonth: 13 }).error, 'earlyMonth');
  assert.equal(F.calcCredit({ amount: '1000', rate: '12', months: 12, earlyAmount: '100', earlyMode: 'bad' }).error, 'earlyMode');
  // 0.7.31: «0» / «0,00» в досрочном погашении = без досрочного; месяц досрочного учитывается (7-й из 24)
  const zEarly = F.calcCredit({ amountKopecks: 100000000, rateBp: 1200, months: 12, type: 'annuity', earlyAmount: '0', earlyMonth: 1, earlyMode: 'term' });
  assert.equal(zEarly.ok, true);
  assert.equal(zEarly.saved, 0);
  assert.equal(zEarly.total, ann.total);
  assert.equal(F.calcCredit({ amountKopecks: 100000000, rateBp: 1200, months: 12, type: 'annuity', earlyAmount: '0,00' }).ok, true);
  assert.equal(F.calcCredit({ amountKopecks: 100000000, rateBp: 1200, months: 12, type: 'annuity', earlyAmount: 0 }).ok, true);
  const m7term = F.calcCredit({ amountKopecks: 100000000, rateBp: 1200, months: 24, type: 'annuity', earlyAmountKopecks: 30000000, earlyMonth: 7, earlyMode: 'term' });
  assert.equal(m7term.ok, true);
  assert.equal(m7term.payment, 4707347);
  assert.equal(m7term.paidMonths, 17);
  assert.equal(m7term.monthsSaved, 7);
  assert.equal(m7term.total, 108558186);
  assert.equal(m7term.overpay, 8558186);
  assert.equal(m7term.saved, 4418145);
  assert.equal(m7term.lastPayment, 3240634);
  assert.equal(m7term.schedule[0].early, 0);
  assert.equal(m7term.schedule[6].early, 30000000);
  assert.equal(m7term.schedule.filter((x) => x.early > 0).length, 1);
  const m7pay = F.calcCredit({ amountKopecks: 100000000, rateBp: 1200, months: 24, type: 'annuity', earlyAmountKopecks: 30000000, earlyMonth: 7, earlyMode: 'payment' });
  assert.equal(m7pay.paidMonths, 24);
  assert.equal(m7pay.total, 110204724);
  assert.equal(m7pay.saved, 2771607);
  assert.equal(m7pay.schedule[0].early, 0);
  assert.equal(m7pay.schedule[6].early, 30000000);
  assert.equal(F.CREDIT_CALC_MAX_MONTHS, 600);
});

test('smoke 0.7.21: кредитный калькулятор — разметка, функции, стили, доки, версии', () => {
  const base = new URL('./', import.meta.url);
  const read = (rel) => readFileSync(new URL(rel, base), 'utf8');
  const app = read('app.js'), model = read('model.js'), html = read('index.html'), css = read('styles.css'), readme = read('README.md'), dev = read('DEVELOPMENT.md');
  for (const id of ['creditCalcBtn', 'creditCalcDialog', 'creditCalcForm', 'creditCalcTitle', 'creditCalcCloseBtn', 'creditCalcCancelBtn', 'calcSubmitBtn',
    'calcAmountInput', 'calcRateInput', 'calcTermInput', 'calcTypeSeg', 'calcEarlyInput', 'calcEarlyMonthInput', 'calcEarlyModeSeg', 'calcError',
    'calcResult', 'calcPaymentLabel', 'calcPaymentValue', 'calcLastValue', 'calcTotalValue', 'calcOverpayValue', 'calcMonthsValue', 'calcSavedRow', 'calcSavedValue', 'calcSchedule']) {
    assert.ok(html.includes('id="' + id + '"'), 'нет элемента #' + id);
  }
  for (const needle of ['function calcRub(', 'function openCreditCalcDialog()', 'function submitCreditCalc(e)', 'function renderCreditCalcResult(res)',
    'function renderCalcSegs()', 'function calcErrorText(code)', 'M.calcCredit(', 'M.CREDIT_CALC_MAX_MONTHS', 'calcTypeSeg', 'calcEarlyModeSeg', 'creditCalcDialog']) {
    assert.ok(app.includes(needle), 'app.js: ' + needle);
  }
  for (const needle of ['CREDIT_CALC_MAX_MONTHS', 'function calcCredit(input, opts)', 'annuityPayment', 'earlyMode', 'monthsSaved']) {
    assert.ok(model.includes(needle), 'model.js: ' + needle);
  }
  for (const cls of ['.calc-summary', '.calc-row', '.calc-schedule', '.calc-sched-row', '.calc-sched-head']) {
    assert.ok(css.includes(cls), 'styles.css: ' + cls);
  }
  assert.ok(readme.includes('Кредитный калькулятор'), 'README: Кредитный калькулятор');
  assert.ok(dev.includes('## Версия 0.7.21'), 'DEVELOPMENT: раздел 0.7.21');
});


// ============================ 0.7.22: итоги долгов на главной ============================

test('0.7.22: итоги активных долгов, повторное прощение, границы графика', () => {
  const day = '2026-12-01';
  let data = F.addDebt(F.emptyData(), { title: 'Иван', direction: 'lend', principalKopecks: 1000000, paidKopecks: 200000, date: day, dueDate: '2026-12-04', moneyFlow: 'past' }, { now: 1, today: day }).data;
  data = F.addDebt(data, { title: 'Банк', direction: 'owe', principalKopecks: 500000, date: day, moneyFlow: 'past' }, { now: 2, today: day }).data;
  assert.deepEqual(F.debtActiveTotals(data, day), { owe: 500000, lend: 800000 });
  assert.equal(F.debtSummary(data, day).reminders.filter((r) => r.id === data.debts[0].id).length, 1);
  const f1 = F.forgiveDebt(data, data.debts[0].id);
  assert.equal(f1.ok, true);
  assert.deepEqual(F.debtActiveTotals(f1.data, day), { owe: 500000, lend: 0 });
  assert.equal(F.debtSummary(f1.data, day).reminders.filter((r) => r.id === data.debts[0].id).length, 0);
  const edited = F.editDebt(f1.data, data.debts[0].id, { principalKopecks: 1200000 }, { now: 3, today: day });
  assert.equal(edited.ok, true);
  assert.equal(F.debtStatus(edited.data, day).find((x) => x.id === data.debts[0].id).left, 200000);
  const f2 = F.forgiveDebt(edited.data, data.debts[0].id);
  assert.equal(f2.ok, true);
  assert.equal(f2.forgiven, 200000);
  assert.equal(f2.debt.forgiven, 1000000);
  assert.equal(F.debtStatus(f2.data, day).find((x) => x.id === data.debts[0].id).done, true);
  assert.deepEqual(F.forgiveDebt(f2.data, data.debts[0].id), { ok: false, error: 'closed' });
  const anchor = F.addDebt(F.emptyData(), { title: 'Якорь', direction: 'owe', principalKopecks: 1000000, date: '2026-12-15', monthlyPaymentKopecks: 100000, paymentDay: 15, moneyFlow: 'past' }, { now: 4, today: '2026-12-15' }).data;
  assert.equal(F.debtStatus(anchor, '2026-12-15')[0].schedule[0].date, '2026-12-15');
});

test('smoke 0.7.22: строка «Должны мне / Я должен» на главной', () => {
  const base = new URL('./', import.meta.url);
  const read = (rel) => readFileSync(new URL(rel, base), 'utf8');
  const app = read('app.js'), model = read('model.js'), html = read('index.html'), css = read('styles.css'), readme = read('README.md'), dev = read('DEVELOPMENT.md');
  const fnBody = (src, name) => {
    const start = src.indexOf('function ' + name + '(');
    if (start === -1) return '';
    let end = src.length;
    const n1 = src.indexOf('\n  function ', start + 10);
    const n2 = src.indexOf('\n  async function ', start + 10);
    if (n1 !== -1) end = Math.min(end, n1);
    if (n2 !== -1) end = Math.min(end, n2);
    return src.slice(start, end);
  };
  assert.ok(html.includes('id="debtTotalsLine"') && html.includes('id="debtTotalsLineText"'), 'разметка строки итогов долгов');
  const totalsBody = fnBody(app, 'renderDebtTotalsLine');
  for (const needle of ['M.debtActiveTotals(', "'Должны мне: '", "'Я должен: '", 'totals.lend > 0', 'totals.owe > 0',
    'el.hidden = true', "el.setAttribute('aria-label'", 'const parts = [];',
    "if (totals.lend > 0) parts.push('Должны мне: ' + fmt(totals.lend));",
    "if (totals.owe > 0) parts.push('Я должен: ' + fmt(totals.owe));"]) {
    assert.ok(totalsBody.includes(needle), 'renderDebtTotalsLine: ' + needle);
  }
  assert.ok(totalsBody.indexOf("'Должны мне: '") < totalsBody.indexOf("'Я должен: '"), 'порядок: «Должны мне» раньше «Я должен»');
  assert.ok(!totalsBody.includes('forgiven'), 'итоги на главной не добавляют forgiven');
  assert.ok(fnBody(app, 'confirmDebtForgive').includes("closeDialog($('debtForgiveDialog'))"), 'закрытие подтверждения после прощения');
  assert.ok(fnBody(app, 'openDebtForgiveDialog').includes('if (st.done)'), 'проверка закрытого долга в открытии прощения');
  assert.ok(fnBody(app, 'saveDebt').includes('persist();'), 'persist в saveDebt');
  assert.ok(fnBody(app, 'renderDebts').includes('Долг закрыт: прощено '), 'прощено в карточке');
  assert.ok(app.includes("$('debtTotalsLine').addEventListener('click'"), 'клик по строке итогов');
  assert.ok(app.includes('sbtns[i].dataset.id === sid'), 'возврат фокуса на «График»');
  assert.ok(fnBody(app, 'onAndroidUpdateResult').includes('updateUi.installing = true'), 'флаг installing после открытия установщика');
  assert.ok(fnBody(app, 'renderUpdateDialog').includes('!u.needInstall && !u.installing'), 'кнопка скачивания скрыта при открытом установщике');
  assert.ok(model.includes('function debtActiveTotals('), 'model: debtActiveTotals');
  assert.ok(css.includes('.debt-totals-line'), 'styles.css: .debt-totals-line');
  assert.ok(readme.includes('Должны мне'), 'README: Должны мне');
  assert.ok(dev.includes('## Версия 0.7.22'), 'DEVELOPMENT: раздел 0.7.22');
});

// ============================ 0.7.23: план погашения долгов ============================

function payoffData() {
  const day = '2026-12-30';
  let d = F.emptyData();
  d = F.addDebt(d, { title: 'Карта', direction: 'owe', principalKopecks: 10000000, date: day, rateBp: 2000, monthlyPaymentKopecks: 500000, paymentDay: 1, moneyFlow: 'past' }, { now: 1, today: day }).data;
  d = F.addDebt(d, { title: 'Друг', direction: 'owe', principalKopecks: 5000000, date: day, rateBp: 0, monthlyPaymentKopecks: 250000, paymentDay: 1, moneyFlow: 'past' }, { now: 2, today: day }).data;
  d = F.addDebt(d, { title: 'Мне должны', direction: 'lend', principalKopecks: 1000000, date: day, moneyFlow: 'past' }, { now: 3, today: day }).data;
  return d;
}

test('0.7.23: план погашения — ошибки входных данных, долги и бюджет', () => {
  const day = '2026-12-30';
  const d = payoffData();
  assert.equal(d.debts.length, 3);
  assert.deepEqual(F.debtPayoffPlan(d, null, { today: day }), { ok: false, error: 'type' });
  assert.deepEqual(F.debtPayoffPlan(d, [], { today: day }), { ok: false, error: 'type' });
  assert.deepEqual(F.debtPayoffPlan(d, { budget: '0' }, { today: day }), { ok: false, error: 'budget' });
  assert.deepEqual(F.debtPayoffPlan(d, { budget: 'abc' }, { today: day }), { ok: false, error: 'budget' });
  assert.deepEqual(F.debtPayoffPlan(d, { budgetKopecks: 0 }, { today: day }), { ok: false, error: 'budget' });
  assert.deepEqual(F.debtPayoffPlan(d, { budgetKopecks: 1.5 }, { today: day }), { ok: false, error: 'budget' });
  assert.deepEqual(F.debtPayoffPlan(d, { budget: '10 000', strategy: 'other' }, { today: day }), { ok: false, error: 'strategy' });
  assert.deepEqual(F.debtPayoffPlan(F.emptyData(), { budget: '10 000' }, { today: day }), { ok: false, error: 'no_debts' });
  const lendOnly = F.addDebt(F.emptyData(), { title: 'Иван', direction: 'lend', principalKopecks: 100000, date: day, moneyFlow: 'past' }, { now: 1, today: day }).data;
  assert.deepEqual(F.debtPayoffPlan(lendOnly, { budget: '10 000' }, { today: day }), { ok: false, error: 'no_debts' });
  // бюджет меньше обязательных платежей: минимум = 5 000 + 2 500 = 7 500 ₽
  const low = F.debtPayoffPlan(d, { budget: '7 000' }, { today: day });
  assert.equal(low.ok, false);
  assert.equal(low.error, 'minimum');
  assert.equal(low.minimum, 750000);
  assert.equal(F.DEBT_PAYOFF_MAX_MONTHS, 600);
  // закрытые и прощённые долги в план не входят
  const paid = F.addDebt(F.emptyData(), { title: 'Закрыт', direction: 'owe', principalKopecks: 1000000, paidKopecks: 1000000, date: day, rateBp: 5000, monthlyPaymentKopecks: 900000, paymentDay: 2, moneyFlow: 'past' }, { now: 4, today: day }).data;
  assert.equal(F.debtPayoffPlan(paid, { budget: '9 000' }, { today: day }).error, 'no_debts');
  const forgi = F.forgiveDebt(d, d.debts[1].id).data;
  const planF = F.debtPayoffPlan(forgi, { budget: '10 000' }, { today: day });
  assert.equal(planF.ok, true);
  assert.equal(planF.minimum, 500000);
  assert.equal(planF.order.length, 1);
  assert.equal(planF.totalLeft, 10000000);
});

test('0.7.23: лавина и снежный ком — порядок, проценты, переброс платежа', () => {
  const day = '2026-12-30';
  const d = payoffData();
  const av = F.debtPayoffPlan(d, { budget: '10 000', strategy: 'avalanche' }, { today: day });
  assert.equal(av.ok, true);
  assert.equal(av.strategy, 'avalanche');
  assert.equal(av.budget, 1000000);
  assert.equal(av.minimum, 750000);
  assert.equal(av.extra, 250000);
  assert.equal(av.totalLeft, 15000000);
  assert.equal(av.months, 17);
  assert.equal(av.payoffDate, '2028-05-30');
  // 10 000 000 + round(10 000 000 * 2000 / 120000) = 10 166 667; платежи 750 000 → 9 416 667; + 4 750 000
  assert.deepEqual(av.schedule[0], { month: 1, date: '2027-01-30', payment: 1000000, interest: 166667, left: 14166667 });
  assert.equal(av.schedule.length, 17);
  assert.deepEqual(av.order.map((x) => x.title), ['Карта', 'Друг']);
  assert.equal(av.order[0].payoffMonth, 16);
  assert.equal(av.order[0].payoffDate, '2028-04-30');
  assert.equal(av.order[1].payoffMonth, 17);
  assert.equal(av.order[1].payoffDate, '2028-05-30');
  assert.equal(av.order[0].interest, 1404141);
  assert.equal(av.order[1].interest, 0);
  assert.equal(av.totalInterest, 1404141);
  assert.equal(av.totalPaid, 16404141);
  assert.equal(av.totalPaid - av.totalLeft, av.totalInterest);
  // каждый месяц до конца выплачивается весь бюджет (переброс платежей закрытых долгов)
  for (let i = 0; i < av.schedule.length - 1; i++) assert.equal(av.schedule[i].payment, 1000000);
  assert.equal(av.schedule[av.schedule.length - 1].left, 0);
  assert.equal(av.schedule[av.schedule.length - 1].payment, 404141);
  // снежный ком: сначала меньший долг («Друг»), проценты больше
  const sn = F.debtPayoffPlan(d, { budget: '10 000', strategy: 'snowball' }, { today: day });
  assert.equal(sn.ok, true);
  assert.equal(sn.strategy, 'snowball');
  assert.equal(sn.months, 17);
  assert.deepEqual(sn.order.map((x) => x.title), ['Друг', 'Карта']);
  assert.equal(sn.order[0].payoffMonth, 10);
  assert.equal(sn.order[0].payoffDate, '2027-10-30');
  assert.equal(sn.order[1].payoffMonth, 17);
  assert.equal(sn.totalInterest, 1831035);
  assert.equal(sn.totalPaid - sn.totalLeft, sn.totalInterest);
  assert.ok(sn.totalInterest > av.totalInterest, 'лавина выгоднее по процентам');
});

test('0.7.23: план — равные платежи, без платежей, бюджет = минимум и слишком долгий срок', () => {
  const day = '2026-12-30';
  // ровно минимум, без процентов: 100 000 ₽ по 10 000 ₽ в месяц = 10 месяцев
  const flat = F.addDebt(F.emptyData(), { title: 'Рассрочка', direction: 'owe', principalKopecks: 10000000, date: day, monthlyPaymentKopecks: 1000000, paymentDay: 5, moneyFlow: 'past' }, { now: 1, today: day }).data;
  const p = F.debtPayoffPlan(flat, { budget: '10 000' }, { today: day });
  assert.equal(p.ok, true);
  assert.equal(p.extra, 0);
  assert.equal(p.minimum, 1000000);
  assert.equal(p.months, 10);
  assert.equal(p.totalInterest, 0);
  assert.equal(p.totalPaid, 10000000);
  assert.equal(p.schedule[9].date, '2027-10-30');
  assert.deepEqual(F.debtPayoffPlan(flat, { budgetKopecks: 1000000 }, { today: day }), p);
  // долг без ежемесячного платежа: весь бюджет идёт на него
  const noMin = F.addDebt(F.emptyData(), { title: 'Без платежа', direction: 'owe', principalKopecks: 10000000, date: day, moneyFlow: 'past' }, { now: 2, today: day }).data;
  const p2 = F.debtPayoffPlan(noMin, { budget: '10 000' }, { today: day });
  assert.equal(p2.ok, true);
  assert.equal(p2.minimum, 0);
  assert.equal(p2.months, 10);
  assert.equal(p2.order[0].monthlyPayment, 0);
  assert.equal(p2.order[0].payoffMonth, 10);
  // дата через месяц ограничивается длиной месяца: 31.01 + 1 мес → 28.02, + 2 мес → 31.03
  const jan = F.addDebt(F.emptyData(), { title: 'Короткий', direction: 'owe', principalKopecks: 10000000, date: '2027-01-31', monthlyPaymentKopecks: 500000, paymentDay: 31, moneyFlow: 'past' }, { now: 3, today: '2027-01-31' }).data;
  const pj = F.debtPayoffPlan(jan, { budget: '5 000' }, { today: '2027-01-31' });
  assert.equal(pj.ok, true);
  assert.equal(pj.schedule[0].date, '2027-02-28');
  assert.equal(pj.schedule[1].date, '2027-03-31');
  assert.equal(pj.months, 20);
  // платёж больше остатка: минимум списывается по остатку, бюджет не тратится лишний раз
  const big = F.addDebt(F.emptyData(), { title: 'Крупный платёж', direction: 'owe', principalKopecks: 300000, date: day, monthlyPaymentKopecks: 1000000, paymentDay: 1, moneyFlow: 'past' }, { now: 4, today: day }).data;
  const pb = F.debtPayoffPlan(big, { budget: '10 000' }, { today: day });
  assert.equal(pb.ok, true);
  assert.equal(pb.months, 1);
  assert.equal(pb.totalPaid, 300000);
  assert.equal(pb.schedule[0].payment, 300000);
  assert.equal(pb.schedule[0].left, 0);
  // бюджет не покрывает проценты — за 600 месяцев долг не закрывается
  const forever = F.addDebt(F.emptyData(), { title: 'Дорогой', direction: 'owe', principalKopecks: 100000000, date: day, rateBp: 10000, moneyFlow: 'past' }, { now: 5, today: day }).data;
  const pf = F.debtPayoffPlan(forever, { budget: '1 000' }, { today: day });
  assert.deepEqual(pf, { ok: false, error: 'too_long' });
});

test('smoke 0.7.23: план погашения долгов — разметка, функции, стили, доки, версии', () => {
  const base = new URL('./', import.meta.url);
  const read = (rel) => readFileSync(new URL(rel, base), 'utf8');
  const app = read('app.js'), model = read('model.js'), html = read('index.html'), css = read('styles.css'), readme = read('README.md'), dev = read('DEVELOPMENT.md');
  const fnBody = (src, name) => {
    const start = src.indexOf('function ' + name + '(');
    if (start === -1) return '';
    let end = src.length;
    const n1 = src.indexOf('\n  function ', start + 10);
    const n2 = src.indexOf('\n  async function ', start + 10);
    if (n1 !== -1) end = Math.min(end, n1);
    if (n2 !== -1) end = Math.min(end, n2);
    return src.slice(start, end);
  };
  assert.ok(html.includes('id="debtPlanBtn"'), 'кнопка «План»');
  for (const id of ['debtPlanDialog', 'debtPlanForm', 'debtPlanBudgetInput', 'debtPlanStrategySeg', 'debtPlanError', 'debtPlanSubmitBtn', 'debtPlanResult', 'planMonthsValue', 'planPayoffValue', 'planTotalValue', 'planInterestValue', 'planExtraValue', 'debtPlanCompare', 'debtPlanOrder']) {
    assert.ok(html.includes('id="' + id + '"'), 'разметка: ' + id);
  }
  assert.ok(html.includes('data-pstrategy="avalanche"') && html.includes('data-pstrategy="snowball"'), 'кнопки стратегий');
  assert.ok(model.includes('function debtPayoffPlan(') && model.includes('function addMonthsStr(') && model.includes('const DEBT_PAYOFF_MAX_MONTHS = 600;'), 'модель: план и помощник дат');
  assert.ok(model.includes('DEBT_PAYOFF_MAX_MONTHS, debtPayoffPlan'), 'экспорт debtPayoffPlan');
  const openBody = fnBody(app, 'openDebtPlanDialog');
  assert.ok(openBody.includes('renderPlanSegs()') && openBody.includes("$('debtPlanResult').hidden = true") && openBody.includes('M.debtStatus(') && openBody.includes('formatAmountForInput(min)'), 'открытие диалога');
  const submitBody = fnBody(app, 'submitDebtPlan');
  assert.ok(submitBody.includes('M.debtPayoffPlan(') && submitBody.includes('budgetKopecks: res.budget') && submitBody.includes('renderDebtPlanResult(res, alt)'), 'расчёт плана и сравнение');
  const renderBody = fnBody(app, 'renderDebtPlanResult');
  for (const needle of ["'Лавина'", "'Снежный ком'", 'лавина выгоднее на ', 'снежный ком выгоднее на ', 'не закрывается за ', 'res.order.forEach', 'String(idx + 1)', 'end.textContent', 'debtPlanResult']) {
    assert.ok(renderBody.includes(needle), 'renderDebtPlanResult: ' + needle);
  }
  assert.ok(fnBody(app, 'planErrorText').includes("res.error === 'minimum'") && fnBody(app, 'planErrorText').includes('calcRub(res.minimum)'), 'текст ошибки минимума');
  assert.ok(app.includes("$('debtPlanBtn').addEventListener('click', openDebtPlanDialog)"), 'клик «План»');
  assert.ok(app.includes("$('debtPlanForm').addEventListener('submit', submitDebtPlan)"), 'отправка формы плана');
  assert.ok(app.includes("$('debtPlanStrategySeg').addEventListener('click'"), 'переключатель стратегии');
  assert.ok(app.includes("'debtPlanDialog', 'creditCalcDialog'"), 'закрытие по фону');
  assert.ok(css.includes('.plan-compare') && css.includes('.plan-order-row'), 'стили плана');
  assert.ok(readme.includes('План погашения долгов') && readme.includes('снежный ком') && readme.includes('лавина'), 'README: план погашения');
  assert.ok(dev.includes('## Версия 0.7.23'), 'DEVELOPMENT: раздел 0.7.23');
});

// ============================ 0.7.24: системные напоминания Android ============================

test('0.7.24: события напоминаний — платежи и сроки долгов, регулярные платежи', () => {
  const day = '2026-12-30';
  let d = F.emptyData();
  d = F.addDebt(d, { title: 'Карта', direction: 'owe', principalKopecks: 10000000, date: day, rateBp: 2000, monthlyPaymentKopecks: 500000, paymentDay: 1, dueDate: '2027-01-15', moneyFlow: 'past' }, { now: 1, today: day, id: 'd1' }).data;
  d = F.addDebt(d, { title: 'Иван', direction: 'lend', principalKopecks: 1000000, date: day, dueDate: '2027-01-05', moneyFlow: 'past' }, { now: 2, today: day, id: 'd2' }).data;
  d = F.addDebt(d, { title: 'Закрыт', direction: 'owe', principalKopecks: 1000000, paidKopecks: 1000000, date: day, dueDate: '2027-01-10', moneyFlow: 'past' }, { now: 3, today: day, id: 'd3' }).data;
  d = F.addDebt(d, { title: 'Далёкий', direction: 'owe', principalKopecks: 1000000, date: day, dueDate: '2027-06-01', moneyFlow: 'past' }, { now: 4, today: day, id: 'd4' }).data;
  const rExp = F.addRecurring(d, { type: 'expense', amount: '1 200', category: 'Жильё', comment: 'Аренда', day: 5 }, { now: 5, today: day, id: 'r1' });
  assert.equal(rExp.ok, true);
  d = rExp.data;
  d = F.addRecurring(d, { type: 'income', amount: '50 000', category: 'Зарплата', day: 1 }, { now: 6, today: day, id: 'r2' }).data;
  const events = F.reminderEvents(d, day, {});
  // 0.7.31: в горизонт 60 дней входят все платежи (включая вторые платежи регулярных за февраль)
  assert.deepEqual(events.map((e) => e.date + ' ' + e.kind + ' ' + e.key), [
    '2027-01-01 payment pay-d1-2027-01-01',
    '2027-01-01 recurring rec-r2-2027-01-01',
    '2027-01-05 due due-d2-2027-01-05',
    '2027-01-05 recurring rec-r1-2027-01-05',
    '2027-01-15 due due-d1-2027-01-15',
    '2027-02-01 payment pay-d1-2027-02-01',
    '2027-02-01 recurring rec-r2-2027-02-01',
    '2027-02-05 recurring rec-r1-2027-02-05'
  ]);
  const pay = events[0];
  assert.equal(pay.amount, 500000);
  assert.equal(pay.title, 'Карта');
  assert.equal(pay.direction, 'owe');
  assert.equal(events[2].amount, 1000000);
  assert.equal(events[2].direction, 'lend');
  assert.equal(events[3].templateId, 'r1');
  assert.equal(events[3].rtype, 'expense');
  assert.equal(events[3].category, 'Жильё');
  assert.equal(events[3].comment, 'Аренда');
  // горизонт и лимит
  assert.deepEqual(F.reminderEvents(d, day, { days: 3 }).map((e) => e.key), ['pay-d1-2027-01-01', 'rec-r2-2027-01-01']);
  assert.deepEqual(F.reminderEvents(d, day, { days: 10 }).map((e) => e.date), ['2027-01-01', '2027-01-01', '2027-01-05', '2027-01-05']);
  assert.deepEqual(F.reminderEvents(d, day, { limit: 2 }).map((e) => e.key), ['pay-d1-2027-01-01', 'rec-r2-2027-01-01']);
  assert.deepEqual(F.reminderEvents(F.emptyData(), day), []);
  // события сегодняшнего дня входят; просроченные платежи — нет
  const todayDue = F.addDebt(F.emptyData(), { title: 'Сегодня', direction: 'owe', principalKopecks: 100000, date: '2026-10-01', monthlyPaymentKopecks: 10000, paymentDay: 1, dueDate: day, moneyFlow: 'past' }, { now: 7, today: day, id: 'd5' }).data;
  const tEvents = F.reminderEvents(todayDue, day, { days: 60 });
  assert.deepEqual(tEvents.map((e) => e.key), ['due-d5-2026-12-30', 'pay-d5-2027-01-01', 'pay-d5-2027-02-01']);
  // 0.7.31: на длинном горизонте входят все платежи долга и все платежи шаблона, а не 2/первый
  const yearPays = F.reminderEvents(todayDue, day, { days: 365 }).filter((e) => e.kind === 'payment').map((e) => e.date);
  assert.equal(yearPays.length, 7); // остаток 1 000 ₽ по 100 ₽/мес; 3 платежа уже прошли
  assert.equal(yearPays[0], '2027-01-01');
  assert.equal(yearPays[6], '2027-07-01');
  const monthly = F.addRecurring(F.emptyData(), { type: 'expense', amount: '1 000', category: 'Жильё', day: 5 }, { now: 10, today: day, id: 'r4' }).data;
  assert.deepEqual(F.reminderEvents(monthly, day, { days: 60, limit: 60 }).filter((e) => e.kind === 'recurring').map((e) => e.date), ['2027-01-05', '2027-02-05']);
  // лимит по умолчанию — 60 событий
  assert.equal(F.reminderEvents(todayDue, day, { days: 365 }).length, 8);
  // неактивный регулярный шаблон не попадает
  const offTpl = F.addRecurring(F.emptyData(), { type: 'expense', amount: '100', category: 'Связь', day: 3 }, { now: 8, today: day, id: 'r3' }).data;
  const off = F.editRecurring(offTpl, 'r3', { active: false }, { now: 9 });
  assert.equal(off.ok, true);
  assert.equal(F.reminderEvents(off.data, day, {}).filter((e) => e.kind === 'recurring').length, 0);
});

test('smoke 0.7.24: напоминания Android — разметка, функции, натив, манифест, доки, версии', () => {
  const base = new URL('./', import.meta.url);
  const read = (rel) => readFileSync(new URL(rel, base), 'utf8');
  const app = read('app.js'), model = read('model.js'), html = read('index.html'), readme = read('README.md'), dev = read('DEVELOPMENT.md');
  const manifest = read('android/AndroidManifest.xml');
  const main = read('android/src/ru/pigibabay/fintech/MainActivity.java');
  const sched = read('android/src/ru/pigibabay/fintech/ReminderScheduler.java');
  const recv = read('android/src/ru/pigibabay/fintech/ReminderReceiver.java');
  const icon = read('android/res/drawable/ic_stat_reminder.xml');
  const fnBody = (src, name) => {
    const start = src.indexOf('function ' + name + '(');
    if (start === -1) return '';
    let end = src.length;
    const n1 = src.indexOf('\n  function ', start + 10);
    const n2 = src.indexOf('\n  async function ', start + 10);
    if (n1 !== -1) end = Math.min(end, n1);
    if (n2 !== -1) end = Math.min(end, n2);
    return src.slice(start, end);
  };
  assert.ok(html.includes('id="dataDebtRemindersBtn"') && html.includes('id="dataDebtRemindersSub"'), 'пункт в «Данных»');
  assert.ok(model.includes('function reminderEvents(') && model.includes('reminderEvents, CREDIT_CALC_MAX_MONTHS'), 'модель: reminderEvents');
  assert.ok(app.includes("const DEBT_REMINDERS_KEY = 'fintech.debtReminders.v1'") && app.includes('const REMINDERS_SUPPORTED'), 'константы напоминаний');
  const textBody = fnBody(app, 'reminderText');
  for (const needle of ['Платёж по долгу', 'Возврат долга', 'Срок погашения долга', 'Срок возврата долга', 'Регулярный доход', 'Регулярный перевод', 'Регулярный платёж']) {
    assert.ok(textBody.includes(needle), 'reminderText: ' + needle);
  }
  assert.ok(fnBody(app, 'buildReminderPayload').includes('M.reminderEvents('), 'buildReminderPayload → M.reminderEvents');
  const syncBody = fnBody(app, 'syncRemindersNow');
  assert.ok(syncBody.includes('window.FinTechAndroid.syncReminders(JSON.stringify(payload))') && syncBody.includes('debtRemindersEnabled()'), 'syncRemindersNow');
  assert.ok(fnBody(app, 'scheduleReminderSync').includes('setTimeout(') && fnBody(app, 'scheduleReminderSync').includes('syncRemindersNow()'), 'scheduleReminderSync');
  const toggle = fnBody(app, 'toggleDebtReminders');
  for (const needle of ['requestRemindersPermission()', 'setDebtRemindersEnabled(true)', 'syncRemindersNow()', "toast('Напоминания о долгах выключены')"]) {
    assert.ok(toggle.includes(needle), 'toggleDebtReminders: ' + needle);
  }
  assert.ok(app.includes('window.__finTechRemindersPermission = function (ok)') && app.includes('remindersPermPending = true'), 'колбэк разрешения');
  assert.ok(fnBody(app, 'persist').includes('scheduleReminderSync();'), 'persist синхронизирует напоминания');
  assert.ok(fnBody(app, 'openProfile').includes('scheduleReminderSync();'), 'openProfile синхронизирует напоминания');
  assert.ok(fnBody(app, 'onAutomationResume').includes('scheduleReminderSync();'), 'возврат в приложение обновляет расписание');
  const upd = fnBody(app, 'updateDataDialog');
  assert.ok(upd.includes("$('dataDebtRemindersBtn')") && upd.includes('M.reminderEvents(') && upd.includes('Нужно разрешение на уведомления'), 'подпись пункта в «Данных»');
  assert.ok(app.includes("$('dataDebtRemindersBtn').addEventListener('click', toggleDebtReminders)"), 'клик по пункту');
  assert.ok(main.includes('REQ_REMINDERS = 1004') && main.includes('public boolean remindersPermitted()') && main.includes('public void requestRemindersPermission()') && main.includes('public void syncReminders(final String json)') && main.includes('POST_NOTIFICATIONS') && main.includes('onRequestPermissionsResult') && main.includes('notifyRemindersPermission'), 'MainActivity: мосты напоминаний');
  assert.ok(sched.includes('setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP') && sched.includes('fintech://reminder/') && sched.includes('public static void cancelAll(') && sched.includes('areNotificationsEnabled()') && sched.includes('MAX_EVENTS = 60'), 'ReminderScheduler');
  assert.ok(recv.includes('CHANNEL_ID = "fintech_reminders"') && recv.includes('R.drawable.ic_stat_reminder') && recv.includes('BigTextStyle') && recv.includes('FLAG_IMMUTABLE'), 'ReminderReceiver');
  assert.ok(icon.includes('<vector') && icon.includes('android:pathData'), 'иконка уведомления');
  assert.ok(manifest.includes('android.permission.POST_NOTIFICATIONS') && manifest.includes('android:name=".ReminderReceiver"'), 'манифест Android');
  assert.ok(readme.includes('Напоминания (Android, 0.7.24)') && readme.includes('системное уведомление'), 'README: напоминания');
  assert.ok(dev.includes('## Версия 0.7.24'), 'DEVELOPMENT: раздел 0.7.24');
});

// ============================ 0.7.25: загрузка курсов ЦБ РФ в браузере ============================

test('0.7.25: parseCbrDailyJson — курсы ЦБ РФ из CORS-JSON (cbr-xml-daily.ru)', () => {
  assert.equal(F.CBR_DAILY_JSON_URL, 'https://www.cbr-xml-daily.ru/daily_json.js');
  const sample = JSON.stringify({
    Date: '2026-12-30T11:30:00+03:00', PreviousDate: '2026-12-29T11:30:00+03:00',
    Valute: {
      AUD: { ID: 'R01010', CharCode: 'AUD', Nominal: 1, Name: 'Австралийский доллар', Value: 53.4379 },
      USD: { ID: 'R01235', CharCode: 'USD', Nominal: 1, Name: 'Доллар США', Value: 81.9726 },
      EUR: { ID: 'R01239', CharCode: 'EUR', Nominal: 1, Name: 'Евро', Value: 96.1234 },
      KZT: { ID: 'R01335', CharCode: 'KZT', Nominal: 100, Name: 'Тенге', Value: 17.9477 },
      XDR: { ID: 'R01535', CharCode: 'XDR', Nominal: 1, Name: 'СДР', Value: 108.9154 },
      RUB: { CharCode: 'RUB', Nominal: 1, Value: 1 },
      DUP: { CharCode: 'USD', Nominal: 1, Value: 999 },
      ZERO: { CharCode: 'BAD', Nominal: 0, Value: 10 },
      NEG: { CharCode: 'GBP', Nominal: 1, Value: -5 },
      BADV: { CharCode: 'CHF', Nominal: 1, Value: 'abc' }
    }
  });
  const r = F.parseCbrDailyJson(sample);
  assert.equal(r.ok, true);
  assert.equal(r.date, '2026-12-30');
  assert.equal(r.count, 5);
  assert.equal(r.rates.USD, 8197260000);
  assert.equal(r.rates.EUR, 9612340000);
  assert.equal(r.rates.AUD, 5343790000);
  assert.equal(r.rates.KZT, 17947700);
  assert.equal(r.rates.XDR, 10891540000);
  assert.equal(r.rates.USD, Math.round(81.9726 * F.RATE_SCALE));
  assert.equal(r.rates.RUB, undefined);
  assert.equal(r.rates.BAD, undefined);
  // применяется тем же applyCbrRates → нормализованный объект (XDR отбрасывается)
  const applied = F.applyCbrRates(r, { now: 2000 });
  assert.equal(applied.ok, true);
  assert.equal(applied.rates.source, 'cbr');
  assert.equal(applied.rates.date, '2026-12-30');
  assert.equal(applied.rates.fetchedAt, 2000);
  assert.equal(applied.rates.rates.USD, 8197260000);
  assert.equal(applied.rates.rates.XDR, undefined);
  // пустое/битое
  for (const bad of ['', '   ', null, undefined, 42, 'not json', '[]', '{"Valute":[]}', '{"Date":"2026-12-30"}', '{"Valute":{}}']) {
    const e = F.parseCbrDailyJson(bad);
    assert.equal(e.ok, false, 'должно быть ошибкой: ' + String(bad));
    assert.ok(e.error === 'empty' || e.error === 'format');
  }
  // без даты / плохая дата → date ''; Value строкой-числом допускается
  const noDate = F.parseCbrDailyJson('{"Date":"2026-13-40","Valute":{"USD":{"CharCode":"USD","Nominal":1,"Value":"81.5"}}}');
  assert.equal(noDate.ok, true);
  assert.equal(noDate.date, '');
  assert.equal(noDate.rates.USD, 8150000000);
  // только RUB и битые → format
  assert.equal(F.parseCbrDailyJson('{"Valute":{"RUB":{"CharCode":"RUB","Nominal":1,"Value":1}}}').error, 'format');
  // 0.7.31: строгие типы Value/Nominal — bool/массив/hex/экспонента/Infinity отбрасываются,
  // строка-целое для Nominal и строка с пробелами для Value допускаются (trim)
  const strict = F.parseCbrDailyJson(JSON.stringify({
    Valute: {
      STR: { CharCode: 'PLN', Nominal: '1', Value: ' 4.25 ' },
      NOMSTR: { CharCode: 'HUF', Nominal: '10', Value: 3.5 },
      BOOL: { CharCode: 'TRY', Nominal: 1, Value: true },
      ARR: { CharCode: 'INR', Nominal: 1, Value: [81.5] },
      HEX: { CharCode: 'BRL', Nominal: 1, Value: '0x10' },
      EXP: { CharCode: 'ZAR', Nominal: 1, Value: '1e2' },
      EMPTY: { CharCode: 'KGS', Nominal: 1, Value: '' },
      NOMBAD: { CharCode: 'CZK', Nominal: 'abc', Value: 10 },
      NOMZERO: { CharCode: 'GEL', Nominal: '0', Value: 10 },
      NOMFRAC: { CharCode: 'AMD', Nominal: 1.5, Value: 10 }
    }
  }));
  assert.equal(strict.ok, true);
  assert.equal(strict.count, 2);
  assert.equal(strict.rates.PLN, 425000000);
  assert.equal(strict.rates.HUF, 35000000);
  for (const code of ['TRY', 'INR', 'BRL', 'ZAR', 'KGS', 'CZK', 'GEL', 'AMD']) assert.equal(strict.rates[code], undefined, code);
  // округление (0.7.38): дробный курс, где floor ≠ round — проверяет именно Math.round
  const rounded = F.parseCbrDailyJson('{"Valute":{"TST":{"CharCode":"TST","Nominal":1,"Value":1.000000007}}}');
  assert.equal(rounded.ok, true);
  assert.equal(rounded.rates.TST, 100000001);
  assert.notEqual(rounded.rates.TST, Math.floor(1.000000007 * F.RATE_SCALE));
});

test('smoke 0.7.25: загрузка курсов ЦБ РФ в браузере — модель, функции, тексты, доки, версии', () => {
  const base = new URL('./', import.meta.url);
  const read = (rel) => readFileSync(new URL(rel, base), 'utf8');
  const app = read('app.js'), model = read('model.js'), html = read('index.html'), readme = read('README.md'), dev = read('DEVELOPMENT.md');
  const fnBody = (src, name) => {
    const start = src.indexOf('function ' + name + '(');
    if (start === -1) return '';
    let end = src.length;
    const n1 = src.indexOf('\n  function ', start + 10);
    const n2 = src.indexOf('\n  async function ', start + 10);
    if (n1 !== -1) end = Math.min(end, n1);
    if (n2 !== -1) end = Math.min(end, n2);
    return src.slice(start, end);
  };
  assert.ok(model.includes('function parseCbrDailyJson(') && model.includes("const CBR_DAILY_JSON_URL = 'https://www.cbr-xml-daily.ru/daily_json.js'"), 'модель: JSON-курсы');
  assert.ok(model.includes('parseCbrDailyJson, CBR_DAILY_JSON_URL'), 'экспорт parseCbrDailyJson');
  assert.ok(app.includes('function ratesSourceKind()') && app.includes('function applyCbrJson('), 'app: источник курсов и применение JSON');
  const reqBody = fnBody(app, 'requestCbrRates');
  for (const needle of ['ratesSourceKind()', "kind === 'browser'", 'fetch(M.CBR_DAILY_JSON_URL, opts)', "'no-store'", 'AbortController', 'onRatesResult(id, true, text)', "onRatesResult(id, false, 'network')", 'window.FinTechAndroid.fetchRates(id)', "else window.chrome.webview.postMessage({ type: 'fetchRates', requestId: id })"]) {
    assert.ok(reqBody.includes(needle), 'requestCbrRates: ' + needle);
  }
  const refBody = fnBody(app, 'refreshRatesFromCbr');
  assert.ok(refBody.includes("kind === 'browser' ? applyCbrJson(data, { now: Date.now() }) : applyCbrXml(data, { now: Date.now() })"), 'refreshRatesFromCbr выбирает парсер');
  assert.ok(refBody.includes('Курсы ЦБ РФ обновлены'), 'тост об обновлении');
  assert.ok(fnBody(app, 'applyCbrJson').includes('M.parseCbrDailyJson(text)'), 'applyCbrJson → M.parseCbrDailyJson');
  assert.ok(fnBody(app, 'renderRatesDialog').includes("kind === 'browser' ? 'Загрузить курсы ЦБ РФ из интернета (cbr-xml-daily.ru)'"), 'подсказка кнопки в браузере');
  assert.ok(fnBody(app, 'renderRatesBar').includes('ratesSourceKind()'), 'плитка курсов учитывает браузер');
  assert.ok(fnBody(app, 'saveRatesSubText').includes('Ручной ввод или загрузка из ЦБ РФ'), 'подпись в «Данных»');
  assert.ok(html.includes('cbr-xml-daily.ru') && html.includes('«Обновить из ЦБ РФ»'), 'тексты диалога курсов');
  const flat = (t) => t.replace(/\s+/g, ' ');
  assert.ok(readme.includes('cbr-xml-daily.ru') && flat(readme).includes('«Обновить из ЦБ РФ»'), 'README: источник в браузере');
  assert.ok(dev.includes('## Версия 0.7.25'), 'DEVELOPMENT: раздел 0.7.25');
});

// ============================ 0.7.26: доработки плана, напоминаний и курсов ============================

test('0.7.26: план — порядок по месяцу закрытия, priority, минимум с учётом остатка', () => {
  const day = '2026-12-30';
  let d = F.emptyData();
  d = F.addDebt(d, { title: 'BigHigh', direction: 'owe', principalKopecks: 10000000, date: day, rateBp: 2000, monthlyPaymentKopecks: 100000, paymentDay: 1, moneyFlow: 'past' }, { now: 1, today: day, id: 'a' }).data;
  d = F.addDebt(d, { title: 'SmallLow', direction: 'owe', principalKopecks: 200000, date: day, rateBp: 0, monthlyPaymentKopecks: 200000, paymentDay: 1, moneyFlow: 'past' }, { now: 2, today: day, id: 'b' }).data;
  const av = F.debtPayoffPlan(d, { budget: '4 000', strategy: 'avalanche' }, { today: day });
  assert.equal(av.ok, true);
  assert.equal(av.minimum, 300000);
  // порядок в отчёте — по месяцу закрытия, а не по приоритету свободных денег
  assert.equal(av.order[0].title, 'SmallLow');
  assert.equal(av.order[0].payoffMonth, 1);
  assert.equal(av.order[0].priority, 2);
  assert.equal(av.order[1].title, 'BigHigh');
  assert.ok(av.order[1].payoffMonth > 1);
  assert.equal(av.order[1].priority, 1);
  // минимум: почти закрытый долг (3 000 ₽, 20%, платёж 10 000 ₽) → 3 050 ₽, а не 10 000 ₽
  const almost = F.addDebt(F.emptyData(), { title: 'Почти', direction: 'owe', principalKopecks: 300000, date: day, rateBp: 2000, monthlyPaymentKopecks: 1000000, paymentDay: 1, moneyFlow: 'past' }, { now: 3, today: day }).data;
  const pa = F.debtPayoffPlan(almost, { budget: '5 000' }, { today: day });
  assert.equal(pa.ok, true);
  assert.equal(pa.minimum, 305000);
  assert.equal(pa.months, 1);
  assert.equal(pa.totalPaid, 305000);
  assert.equal(F.debtPayoffPlan(almost, { budget: '3 000' }, { today: day }).error, 'minimum');
});

test('smoke 0.7.26: доработки плана, напоминаний и курсов — функции, натив, доки, версии', () => {
  const base = new URL('./', import.meta.url);
  const read = (rel) => readFileSync(new URL(rel, base), 'utf8');
  const app = read('app.js'), model = read('model.js'), html = read('index.html'), readme = read('README.md'), dev = read('DEVELOPMENT.md');
  const fnBody = (src, name) => {
    const start = src.indexOf('function ' + name + '(');
    if (start === -1) return '';
    let end = src.length;
    const n1 = src.indexOf('\n  function ', start + 10);
    const n2 = src.indexOf('\n  async function ', start + 10);
    if (n1 !== -1) end = Math.min(end, n1);
    if (n2 !== -1) end = Math.min(end, n2);
    return src.slice(start, end);
  };
  assert.ok(fnBody(app, 'clearAllData').includes('syncRemindersNow();'), 'очистка данных снимает напоминания');
  assert.ok(fnBody(app, 'goToStartScreen').includes('syncRemindersNow();'), 'стартовый экран снимает напоминания');
  assert.ok(fnBody(app, 'buildReminderPayload').includes('days: 60, limit: 60'), 'payload — до 60 событий');
  assert.ok(fnBody(app, 'updateDataDialog').includes('{ days: 60, limit: 60 }'), 'счётчик в «Данных» — до 60 событий');
  assert.ok(fnBody(app, 'toggleDebtReminders').includes('if (debtRemindersEnabled() && remindersPermitted())'), 'клик без разрешения запрашивает его, а не выключает');
  assert.ok(fnBody(app, 'openDebtPlanDialog').includes('Math.min(d.monthlyPayment || 0, d.left + intr)'), 'бюджет по умолчанию — с учётом остатка');
  const renderBody = fnBody(app, 'renderDebtPlanResult');
  assert.ok(renderBody.includes('не закрывается за ') && renderBody.includes("'≈ ' + formatRuDate(res.payoffDate)"), 'план: сравнение при too_long и ≈ у дат');
  assert.ok(html.includes('Порядок погашения (по месяцу закрытия)') && html.includes('ориентировочные'), 'тексты диалога плана');
  const sched = read('android/src/ru/pigibabay/fintech/ReminderScheduler.java');
  const recv = read('android/src/ru/pigibabay/fintech/ReminderReceiver.java');
  for (const needle of ['SOON_DELAY_MS', 'wasShown(', 'markShown(', 'pruneShown(', 'fintech_reminders_shown', 'isToday(', 'EXTRA_DATE']) {
    assert.ok(sched.includes(needle), 'ReminderScheduler: ' + needle);
  }
  assert.ok(recv.includes('EXTRA_DATE') && recv.includes('ReminderScheduler.markShown('), 'ReminderReceiver: отметка о показе');
  assert.ok(model.includes('function cbrStrictNumber(') && model.includes('cbrStrictNumber(item.Value, true)') && model.includes('cbrStrictNumber(item.Nominal, false)'), 'строгие типы JSON-курсов');
  assert.ok(model.includes('priority: idx + 1') && model.includes('return a.payoffMonth - b.payoffMonth;'), 'порядок по месяцу закрытия');
  const flatReadme = readme.replace(/\s+/g, ' ');
  assert.ok(flatReadme.includes('все платежи по графику и сроки долгов') && flatReadme.includes('расписание снимается'), 'README: напоминания');
  assert.ok(flatReadme.includes('50 лет') && readme.includes('≈'), 'README: план');
  assert.ok(dev.includes('## Версия 0.7.26'), 'DEVELOPMENT: раздел 0.7.26');
});

test('smoke 0.7.27: доработки по итогам повторной проверки — разрешение, даты, тексты, доки, версии', () => {
  const base = new URL('./', import.meta.url);
  const read = (rel) => readFileSync(new URL(rel, base), 'utf8');
  const app = read('app.js'), model = read('model.js'), html = read('index.html'), readme = read('README.md'), dev = read('DEVELOPMENT.md');
  const fnBody = (src, name) => {
    const start = src.indexOf('function ' + name + '(');
    if (start === -1) return '';
    let end = src.length;
    const n1 = src.indexOf('\n  function ', start + 10);
    const n2 = src.indexOf('\n  async function ', start + 10);
    if (n1 !== -1) end = Math.min(end, n1);
    if (n2 !== -1) end = Math.min(end, n2);
    return src.slice(start, end);
  };
  const recv = read('android/src/ru/pigibabay/fintech/ReminderReceiver.java');
  const sched = read('android/src/ru/pigibabay/fintech/ReminderScheduler.java');
  assert.ok(recv.includes('if (!ReminderScheduler.isPermitted(context)) return;'), 'Receiver не показывает/не помечает без разрешения');
  assert.ok(sched.includes('(date == null || date.length() == 0) ? todayStr() : date'), 'markShown: пустая дата — сегодня');
  const renderBody = fnBody(app, 'renderDebtPlanResult');
  assert.ok(renderBody.includes('Math.round(M.DEBT_PAYOFF_MAX_MONTHS / 12)'), 'горизонт в сравнении — из константы');
  assert.ok(model.indexOf('/**\n   * Разбор JSON-курсов ЦБ РФ') > model.indexOf('function cbrStrictNumber(') && model.indexOf('/**\n   * Разбор JSON-курсов ЦБ РФ') < model.indexOf('function parseCbrDailyJson('), 'JSDoc parseCbrDailyJson — над своей функцией');
  assert.ok(html.includes('нужен остаток с процентами первого месяца'), 'подсказка про минимум в диалоге');
  const flat = readme.replace(/\s+/g, ' ');
  assert.ok(flat.includes('не больше остатка с процентами первого месяца') && flat.includes('по кнопке или по включённой настройке'), 'README: план и приватность');
  assert.ok(dev.includes('## Версия 0.7.27'), 'DEVELOPMENT: раздел 0.7.27');
});

// ============================ 0.7.28: план — привязка к счёту ============================

test('0.7.28: план — привязка к счёту и факт по счёту', () => {
  let d = F.emptyData();
  d = F.addAccount(d, { name: 'Карта', kind: 'card', initial: '100 000' }, { now: 1, id: 'card' }).data;
  d = F.addAccount(d, { name: 'Нал', kind: 'cash', initial: '10 000' }, { now: 2, id: 'cash' }).data;
  d = F.addPlan(d, { type: 'expense', amount: '20 000', category: 'Продукты', accountId: 'card' }, { now: 3, id: 'pCard' }).data;
  d = F.addPlan(d, { type: 'expense', amount: '10 000', category: 'Продукты' }, { now: 4, id: 'pAll' }).data;
  d = F.addPlan(d, { type: 'income', amount: '50 000', category: 'Зарплата', accountId: 'card' }, { now: 5, id: 'pInc' }).data;
  d = F.addTransaction(d, { type: 'expense', amount: '12 000', category: 'Продукты', date: '2026-12-10', accountId: 'card' }, { now: 6, id: 'e1' }).data;
  d = F.addTransaction(d, { type: 'expense', amount: '3 000', category: 'Продукты', date: '2026-12-11', accountId: 'cash' }, { now: 7, id: 'e2' }).data;
  d = F.addTransaction(d, { type: 'income', amount: '50 000', category: 'Зарплата', date: '2026-12-05', accountId: 'card' }, { now: 8, id: 'i1' }).data;
  const s = F.planStatus(d, { mode: 'month', anchor: '2026-12-10' });
  const byId = {};
  s.items.forEach((p) => { byId[p.id] = p; });
  assert.equal(byId.pCard.accountId, 'card');
  assert.equal(byId.pCard.actual, 1200000);
  assert.equal(byId.pCard.share, 1200000 / 2000000);
  assert.equal(byId.pAll.accountId, undefined);
  assert.equal(byId.pAll.actual, 1500000);
  assert.equal(byId.pAll.share, 1500000 / 1000000);
  assert.equal(byId.pInc.actual, 5000000);
  assert.equal(byId.pInc.share, 1);
  // общие факты — по всем счетам, как раньше
  assert.equal(s.actualExpense, 1500000);
  assert.equal(s.actualIncome, 5000000);
  // счёт «default» допустим; неизвестный/битый — ошибка
  d = F.addPlan(d, { type: 'expense', amount: '1 000', category: 'Связь', accountId: 'default' }, { now: 9, id: 'pDef' }).data;
  const def = F.planStatus(d, { mode: 'month', anchor: '2026-12-10' }).items.find((p) => p.id === 'pDef');
  assert.equal(def.accountId, 'default');
  assert.equal(def.actual, 0);
  assert.equal(F.addPlan(d, { type: 'expense', amount: '100', category: 'X', accountId: 'nope' }, { now: 10 }).error, 'account');
  assert.equal(F.addPlan(d, { type: 'expense', amount: '100', category: 'X', accountId: 'bad id!' }, { now: 11 }).error, 'account');
  assert.equal(F.addPlan(d, { type: 'expense', amount: '100', category: 'X', accountId: 5 }, { now: 12 }).error, 'account');
  // editPlan: смена счёта, сохранение при правке без поля, снятие счёта, неизвестный — ошибка
  let e = F.editPlan(d, 'pAll', { accountId: 'cash' }, { now: 13 });
  assert.equal(e.ok, true);
  assert.equal(e.plan.accountId, 'cash');
  e = F.editPlan(e.data, 'pAll', { comment: 'Еда' }, { now: 14 });
  assert.equal(e.plan.accountId, 'cash');
  e = F.editPlan(e.data, 'pAll', { accountId: '' }, { now: 15 });
  assert.equal(e.ok, true);
  assert.equal(e.plan.accountId, undefined);
  assert.equal(F.editPlan(d, 'pCard', { accountId: 'nope' }, { now: 16 }).error, 'account');
  // нормализация: старые планы без accountId — без поля, битый отбрасывается
  const accBase = F.addAccount(F.emptyData(), { name: 'Карта', kind: 'card', initial: '0' }, { now: 1, id: 'card' }).data;
  const norm = F.normalizeData({ app: 'fintech', version: 1, transactions: [], accounts: accBase.accounts, plans: [
    { id: 'old', type: 'expense', amount: 100, category: 'X', monthly: true, month: '' },
    { id: 'new', type: 'expense', amount: 100, category: 'X', monthly: true, month: '', accountId: 'card' },
    { id: 'bad', type: 'expense', amount: 100, category: 'X', monthly: true, month: '', accountId: '!!' }
  ] });
  assert.equal(norm.plans.find((p) => p.id === 'old').accountId, undefined);
  assert.equal(norm.plans.find((p) => p.id === 'new').accountId, 'card');
  assert.equal(norm.plans.find((p) => p.id === 'bad').accountId, undefined);
});

test('smoke 0.7.28: план — счёт в форме и списке; модель, доки, версии', () => {
  const base = new URL('./', import.meta.url);
  const read = (rel) => readFileSync(new URL(rel, base), 'utf8');
  const app = read('app.js'), model = read('model.js'), html = read('index.html'), readme = read('README.md'), dev = read('DEVELOPMENT.md');
  const fnBody = (src, name) => {
    const start = src.indexOf('function ' + name + '(');
    if (start === -1) return '';
    let end = src.length;
    const n1 = src.indexOf('\n  function ', start + 10);
    const n2 = src.indexOf('\n  async function ', start + 10);
    if (n1 !== -1) end = Math.min(end, n1);
    if (n2 !== -1) end = Math.min(end, n2);
    return src.slice(start, end);
  };
  assert.ok(html.includes('id="planAccountSelect"'), 'разметка: выбор счёта плана');
  const openBody = fnBody(app, 'openPlanDialog');
  assert.ok(openBody.includes("allOpt.textContent = 'Все счета'") && openBody.includes("accSel.value = (pl && pl.accountId) ? pl.accountId : ''"), 'openPlanDialog: список счетов и «Все счета»');
  assert.ok(fnBody(app, 'savePlan').includes("accountId: $('planAccountSelect') ? $('planAccountSelect').value : ''"), 'savePlan передаёт счёт');
  const renderBody = fnBody(app, 'renderPlans');
  assert.ok(renderBody.includes('p.actual > 0') && renderBody.includes('accountName(p.accountId)') && renderBody.includes('sub.title = sub.textContent'), 'renderPlans: факт, счёт, подсказка');
  assert.ok(model.includes('function planAccountExists(') && model.includes('actual: actual, share:') && model.includes('out.accountId = raw.accountId.trim()'), 'модель: счёт плана и факт');
  const flat = readme.replace(/\s+/g, ' ');
  assert.ok(flat.includes('Пункт можно привязать к рублёвому счёту (0.7.28)') && flat.includes('факт и процент'), 'README: план и счёт');
  assert.ok(dev.includes('## Версия 0.7.28'), 'DEVELOPMENT: раздел 0.7.28');
});

// ============================ 0.7.29: план в свободных деньгах ============================

test('0.7.29: свободные деньги учитывают оставшуюся часть плана на месяц', () => {
  let d = F.emptyData();
  d = F.addAccount(d, { name: 'Карта', kind: 'card', initial: '100 000' }, { now: 1, id: 'card' }).data;
  d = F.addAccount(d, { name: 'Подотчёт', kind: 'cash', initial: '0', excluded: true }, { now: 2, id: 'rep' }).data;
  d = F.addPlan(d, { type: 'expense', amount: '20 000', category: 'Продукты' }, { now: 3, id: 'pe' }).data;
  d = F.addPlan(d, { type: 'income', amount: '50 000', category: 'Зарплата' }, { now: 4, id: 'pi' }).data;
  d = F.addPlan(d, { type: 'expense', amount: '9 000', category: 'Связь', accountId: 'rep' }, { now: 5, id: 'pRep' }).data;
  d = F.addPlan(d, { type: 'expense', amount: '7 000', category: 'Прочее', monthly: false, month: '2027-01' }, { now: 6, id: 'pJan' }).data;
  d = F.addTransaction(d, { type: 'expense', amount: '5 000', category: 'Продукты', date: '2026-12-07', accountId: 'card' }, { now: 7, id: 't1' }).data;
  const v = { mode: 'month', anchor: '2026-12-07' };
  let f = F.freeMoney(d, '2026-12-07', v);
  assert.equal(f.balance, 9500000);
  assert.equal(f.plannedExpense, 1500000);
  assert.equal(f.plannedIncome, 5000000);
  assert.equal(f.plannedNet, 3500000);
  assert.equal(f.free, 9500000 + 3500000);
  // план выполнен с перебором — остаток 0 (не прибавляем и не вычитаем лишнее)
  let d2 = F.addTransaction(d, { type: 'expense', amount: '18 000', category: 'Продукты', date: '2026-12-08', accountId: 'card' }, { now: 8, id: 't2' }).data;
  f = F.freeMoney(d2, '2026-12-08', { mode: 'month', anchor: '2026-12-08' });
  assert.equal(f.plannedExpense, 0);
  assert.equal(f.plannedIncome, 5000000);
  assert.equal(f.plannedNet, 5000000);
  // без планов — как раньше
  const empty = F.freeMoney(F.addAccount(F.emptyData(), { name: 'Карта', kind: 'card', initial: '1 000' }, { now: 1, id: 'card' }).data, '2026-12-07', v);
  assert.equal(empty.plannedNet, 0);
  assert.equal(empty.free, 100000);
  assert.equal(F.freeMoney(d, '2026-12-07', { mode: 'month', anchor: '2026-11-15' }).active, false);
});

test('smoke 0.7.29: план в свободных деньгах — модель, строка, доки, версии', () => {
  const base = new URL('./', import.meta.url);
  const read = (rel) => readFileSync(new URL(rel, base), 'utf8');
  const app = read('app.js'), model = read('model.js'), readme = read('README.md'), dev = read('DEVELOPMENT.md');
  assert.ok(model.includes('plannedIncome: plannedIncome,') && model.includes('plannedExpense: plannedExpense,') && model.includes('plannedNet: plannedNet,'), 'модель: поля плана');
  assert.ok(app.includes("' · план: ' + signed(f.plannedNet)"), 'строка свободных денег: план');
  const flat = readme.replace(/\s+/g, ' ');
  assert.ok(flat.includes('оставшуюся часть плана'), 'README: план в свободных деньгах');
  assert.ok(dev.includes('## Версия 0.7.29'), 'DEVELOPMENT: раздел 0.7.29');
});

// ============================ 0.7.30: операция из плана ============================

test('smoke 0.7.30: кнопка «создать операцию» у пункта плана', () => {
  const base = new URL('./', import.meta.url);
  const read = (rel) => readFileSync(new URL(rel, base), 'utf8');
  const app = read('app.js'), readme = read('README.md'), dev = read('DEVELOPMENT.md');
  const fnBody = (src, name) => {
    const start = src.indexOf('function ' + name + '(');
    if (start === -1) return '';
    let end = src.length;
    const n1 = src.indexOf('\n  function ', start + 10);
    const n2 = src.indexOf('\n  async function ', start + 10);
    if (n1 !== -1) end = Math.min(end, n1);
    if (n2 !== -1) end = Math.min(end, n2);
    return src.slice(start, end);
  };
  const render = fnBody(app, 'renderPlans');
  assert.ok(render.includes("post.dataset.action = 'post'") && render.includes("post.title = 'Создать операцию по плану'") && render.includes("iconEl('plus')"), 'renderPlans: кнопка создания операции');
  const post = fnBody(app, 'openPlanPostDialog');
  assert.ok(post.includes('openAddDialog(pl.type)') && post.includes('state.formCategory = pl.category') && post.includes('state.formAccount = pl.accountId') && post.includes('formatAmountForInput(amount)'), 'openPlanPostDialog: предзаполнение формы');
  assert.ok(app.includes("btn.dataset.action === 'post') openPlanPostDialog(btn.dataset.id)"), 'обработчик кнопки');
  const flat = readme.replace(/\s+/g, ' ');
  assert.ok(flat.includes('открывает новую операцию с типом, категорией, счётом плана'), 'README: операция из плана');
  assert.ok(dev.includes('## Версия 0.7.30'), 'DEVELOPMENT: раздел 0.7.30');
});

// ============================ 0.7.31: исправления плана и свободных денег ============================

test('0.7.31: факт плана — по категории и счёту, с учётом разбивок', () => {
  let d = F.emptyData();
  d = F.addAccount(d, { name: 'Карта', kind: 'card', initial: '100 000' }, { now: 1, id: 'card' }).data;
  d = F.addPlan(d, { type: 'expense', amount: '20 000', category: 'Продукты', accountId: 'card' }, { now: 2, id: 'p1' }).data;
  d = F.addPlan(d, { type: 'expense', amount: '20 000', category: 'Транспорт', accountId: 'card' }, { now: 3, id: 'p2' }).data;
  d = F.addPlan(d, { type: 'income', amount: '50 000', category: 'Зарплата' }, { now: 4, id: 'p3' }).data;
  d = F.addTransaction(d, { type: 'expense', amount: '12 000', category: 'Транспорт', date: '2026-12-10', accountId: 'card' }, { now: 5, id: 't1' }).data;
  let s = F.planStatus(d, { mode: 'month', anchor: '2026-12-10' });
  let byId = {};
  s.items.forEach((p) => { byId[p.id] = p; });
  assert.equal(byId.p1.actual, 0);
  assert.equal(byId.p2.actual, 1200000);
  assert.equal(byId.p2.share, 1200000 / 2000000);
  assert.equal(byId.p3.actual, 0);
  // разбивка: части учитываются по своим категориям
  d = F.addTransaction(d, { type: 'expense', amount: '10 000', category: 'Продукты', date: '2026-12-11', accountId: 'card', splits: [{ category: 'Продукты', amount: '4 000' }, { category: 'Транспорт', amount: '6 000' }] }, { now: 6, id: 't2' }).data;
  s = F.planStatus(d, { mode: 'month', anchor: '2026-12-10' });
  byId = {};
  s.items.forEach((p) => { byId[p.id] = p; });
  assert.equal(byId.p1.actual, 400000);
  assert.equal(byId.p2.actual, 1800000);
  // общий факт — по всем операциям месяца
  assert.equal(s.actualExpense, 2200000);
});

test('0.7.31: свободные деньги — категории, план + регулярные, исключённые счета, вид периода', () => {
  const v = (anchor) => ({ mode: 'month', anchor });
  // две категории на одном счёте: факт не двоится
  let d = F.addAccount(F.emptyData(), { name: 'Карта', kind: 'card', initial: '100 000' }, { now: 1, id: 'card' }).data;
  d = F.addPlan(d, { type: 'expense', amount: '20 000', category: 'Продукты', accountId: 'card' }, { now: 2, id: 'p1' }).data;
  d = F.addPlan(d, { type: 'expense', amount: '20 000', category: 'Транспорт', accountId: 'card' }, { now: 3, id: 'p2' }).data;
  d = F.addTransaction(d, { type: 'expense', amount: '12 000', category: 'Транспорт', date: '2026-12-10', accountId: 'card' }, { now: 4, id: 't1' }).data;
  let f = F.freeMoney(d, '2026-12-10', v('2026-12-10'));
  assert.equal(f.plannedExpense, 2000000 + 800000);
  assert.equal(f.free, 8800000 - 2800000);
  // два пункта одной категории без счёта — группа: план 25 000 минус факт 5 000
  let g = F.addAccount(F.emptyData(), { name: 'Карта', kind: 'card', initial: '100 000' }, { now: 1, id: 'card' }).data;
  g = F.addPlan(g, { type: 'expense', amount: '15 000', category: 'Продукты' }, { now: 2, id: 'g1' }).data;
  g = F.addPlan(g, { type: 'expense', amount: '10 000', category: 'Продукты' }, { now: 3, id: 'g2' }).data;
  g = F.addPlan(g, { type: 'expense', amount: '10 000', category: 'Кафе' }, { now: 4, id: 'g3' }).data;
  g = F.addTransaction(g, { type: 'expense', amount: '5 000', category: 'Продукты', date: '2026-12-07', accountId: 'card' }, { now: 5, id: 'gt' }).data;
  f = F.freeMoney(g, '2026-12-07', v('2026-12-07'));
  assert.equal(f.plannedExpense, 2000000 + 1000000);
  assert.equal(f.free, 9500000 - 3000000);
  // план + регулярный платёж по той же категории не считаются дважды (доход)
  let r = F.addAccount(F.emptyData(), { name: 'Карта', kind: 'card', initial: '10 000' }, { now: 1, id: 'card' }).data;
  r = F.addPlan(r, { type: 'income', amount: '50 000', category: 'Зарплата' }, { now: 2, id: 'ri' }).data;
  r = F.addRecurring(r, { type: 'income', amount: '50 000', category: 'Зарплата', day: 10, accountId: 'card' }, { today: '2026-12-01', now: 3, id: 'rr' }).data;
  f = F.freeMoney(r, '2026-12-07', v('2026-12-07'));
  assert.equal(f.upcomingIncome, 5000000);
  assert.equal(f.plannedIncome, 0);
  assert.equal(f.free, 1000000 + 5000000);
  r = F.addTransaction(r, { type: 'income', amount: '50 000', category: 'Зарплата', date: '2026-12-10', accountId: 'card' }, { now: 4, id: 'rt' }).data;
  f = F.freeMoney(r, '2026-12-10', v('2026-12-10'));
  assert.equal(f.balance, 6000000);
  assert.equal(f.plannedIncome, 0);
  assert.equal(f.free, 6000000);
  // расход: аванс/регулярный и план — то же, свободно не меняется в день платежа
  let x = F.addAccount(F.emptyData(), { name: 'Карта', kind: 'card', initial: '100 000' }, { now: 1, id: 'card' }).data;
  x = F.addPlan(x, { type: 'expense', amount: '35 000', category: 'Жильё' }, { now: 2, id: 'xp' }).data;
  x = F.addRecurring(x, { type: 'expense', amount: '35 000', category: 'Жильё', day: 10, accountId: 'card' }, { today: '2026-12-01', now: 3, id: 'xr' }).data;
  f = F.freeMoney(x, '2026-12-07', v('2026-12-07'));
  assert.equal(f.upcomingExpense, 3500000);
  assert.equal(f.plannedExpense, 0);
  assert.equal(f.free, 10000000 - 3500000);
  x = F.addTransaction(x, { type: 'expense', amount: '35 000', category: 'Жильё', date: '2026-12-10', accountId: 'card' }, { now: 4, id: 'xt' }).data;
  f = F.freeMoney(x, '2026-12-10', v('2026-12-10'));
  assert.equal(f.balance, 6500000);
  assert.equal(f.plannedExpense, 0);
  assert.equal(f.free, 6500000);
  // планируемый расход на исключённом счёте не съедает резерв непривязанного плана
  let e = F.addAccount(F.emptyData(), { name: 'Карта', kind: 'card', initial: '100 000' }, { now: 1, id: 'card' }).data;
  e = F.addAccount(e, { name: 'Подотчёт', kind: 'cash', initial: '0', excluded: true }, { now: 2, id: 'rep' }).data;
  e = F.addPlan(e, { type: 'expense', amount: '20 000', category: 'Продукты' }, { now: 3, id: 'ep' }).data;
  e = F.addTransaction(e, { type: 'expense', amount: '15 000', category: 'Продукты', date: '2026-12-07', accountId: 'rep' }, { now: 4, id: 'et' }).data;
  f = F.freeMoney(e, '2026-12-07', v('2026-12-07'));
  assert.equal(f.plannedExpense, 2000000);
  assert.equal(f.free, 10000000 - 2000000);
  // в недельном и годовом виде план не учитывается
  const week = F.freeMoney(d, '2026-12-10', { mode: 'week', anchor: '2026-12-10' });
  assert.equal(week.plannedNet, 0);
  assert.equal(week.free, 8800000);
  const year = F.freeMoney(d, '2026-12-10', { mode: 'year', anchor: '2026-12-10' });
  assert.equal(year.plannedNet, 0);
});

test('0.7.31: экспорт/импорт сохраняет счёт плана; валютный и удалённый счёт', () => {
  let d = F.emptyData();
  d = F.addAccount(d, { name: 'Карта', kind: 'card', initial: '100 000' }, { now: 1, id: 'card', createdAt: 1 }).data;
  d = F.addAccount(d, { name: 'USD', kind: 'card', initial: '0', currency: 'USD' }, { now: 2, id: 'usd', createdAt: 2 }).data;
  d = F.addPlan(d, { type: 'expense', amount: '20 000', category: 'Продукты', accountId: 'card' }, { now: 3, id: 'p1' }).data;
  const exp = F.exportData(d);
  assert.ok(JSON.stringify(exp).includes('"accountId":"card"'), 'экспорт: accountId на месте');
  const imp = F.importData(JSON.stringify(exp));
  assert.equal(imp.ok, true);
  assert.equal(imp.data.plans[0].accountId, 'card');
  // валютный счёт для плана не подходит
  assert.equal(F.addPlan(d, { type: 'expense', amount: '100', category: 'X', accountId: 'usd' }, { now: 4 }).error, 'account');
  assert.equal(F.editPlan(d, 'p1', { accountId: 'usd' }, { now: 5 }).error, 'account');
  // висячая/валютная привязка при нормализации снимается
  const norm = F.normalizeData({ app: 'fintech', version: 1, transactions: [], accounts: d.accounts, plans: [
    { id: 'g', type: 'expense', amount: 100, category: 'X', monthly: true, month: '', accountId: 'ghost', createdAt: 1 },
    { id: 'u', type: 'expense', amount: 100, category: 'X', monthly: true, month: '', accountId: 'usd', createdAt: 2 },
    { id: 'ok', type: 'expense', amount: 100, category: 'X', monthly: true, month: '', accountId: 'card', createdAt: 3 }
  ] });
  assert.equal(norm.plans.find((p) => p.id === 'g').accountId, undefined);
  assert.equal(norm.plans.find((p) => p.id === 'u').accountId, undefined);
  assert.equal(norm.plans.find((p) => p.id === 'ok').accountId, 'card');
  // счёт, используемый планом, не удаляется
  assert.equal(F.accountInUse(d, 'card'), true);
  assert.equal(F.removeAccount(d, 'card').error, 'in_use');
});

test('smoke 0.7.31: исправления плана и свободных денег в UI и доках', () => {
  const base = new URL('./', import.meta.url);
  const read = (rel) => readFileSync(new URL(rel, base), 'utf8');
  const app = read('app.js'), model = read('model.js'), readme = read('README.md'), dev = read('DEVELOPMENT.md');
  const fnBody = (src, name) => {
    const start = src.indexOf('function ' + name + '(');
    if (start === -1) return '';
    let end = src.length;
    const n1 = src.indexOf('\n  function ', start + 10);
    const n2 = src.indexOf('\n  async function ', start + 10);
    if (n1 !== -1) end = Math.min(end, n1);
    if (n2 !== -1) end = Math.min(end, n2);
    return src.slice(start, end);
  };
  assert.ok(fnBody(app, 'openPlanDialog').includes('rubOnly: true'), 'форма плана: только рублёвые счета');
  const post = fnBody(app, 'openPlanPostDialog');
  assert.ok(post.includes('M.planDateInMonth(pl.month, ms, ms)') && post.includes("$('dateInput').value = date") && post.includes('Math.max(0, pl.amount - (it.actual || 0))'), 'операция из плана: дата и остаток');
  assert.ok(fnBody(app, 'renderPlans').includes('pct(p.share)'), 'список планов: pct');
  assert.ok(model.includes('function planAccountAllowed(') && model.includes('planAccOk[p.accountId] !== true'), 'модель: допустимость счёта плана');
  assert.ok(dev.includes('## Версия 0.7.31'), 'DEVELOPMENT: раздел 0.7.31');
  const flat = readme.replace(/\s+/g, ' ');
  assert.ok(flat.includes('В видах «Неделя» и «Год» план не учитывается'), 'README: план только в месячном виде');
});

// ============================ 0.7.32: валютные регулярные платежи ============================

test('0.7.32: валютный регулярный платёж — валюта, курс, срабатывание, прогноз, экспорт', () => {
  let d = F.emptyData();
  d = F.addAccount(d, { name: 'USD', kind: 'card', currency: 'USD', initial: '0' }, { now: 1, id: 'usd', createdAt: 1 }).data;
  d = F.addAccount(d, { name: 'Карта', kind: 'card', initial: '100 000' }, { now: 2, id: 'card', createdAt: 2 }).data;
  // рублёвый счёт с валютной тройкой — ошибка; валютный без валюты — ошибка
  assert.equal(F.addRecurring(d, { type: 'expense', amount: '100', category: 'Связь', day: 5, accountId: 'card', currency: 'USD', fxAmount: '10', rate: USD_RATE }, { today: '2026-12-01', now: 3 }).error, 'accountCurrency');
  assert.equal(F.addRecurring(d, { type: 'expense', amount: '100', category: 'Связь', day: 5, accountId: 'usd' }, { today: '2026-12-01', now: 4 }).error, 'accountCurrency');
  assert.equal(F.addRecurring(d, { type: 'expense', category: 'Связь', day: 5, accountId: 'usd', currency: 'EUR', fxAmount: '10', rate: USD_RATE }, { today: '2026-12-01', now: 5 }).error, 'accountCurrency');
  assert.equal(F.addRecurring(d, { type: 'expense', category: 'Связь', day: 5, accountId: 'usd', currency: 'USD', fxAmount: '10' }, { today: '2026-12-01', now: 6 }).error, 'rate');
  assert.equal(F.addRecurring(d, { type: 'expense', category: 'Связь', day: 5, accountId: 'usd', currency: 'USD', rate: USD_RATE }, { today: '2026-12-01', now: 7 }).error, 'fxAmount');
  // перевод с рублёвого счёта с валютой источника — ошибка (0.7.38: валюта списания = валюта счёта)
  assert.equal(F.addRecurring(d, { type: 'transfer', day: 5, accountId: 'card', toAccountId: 'usd', currency: 'USD', fxAmount: '10', rate: USD_RATE }, { today: '2026-12-01', now: 8 }).error, 'accountCurrency');
  // создание валютного платежа (расход) и дохода
  const r = F.addRecurring(d, { type: 'expense', category: 'Подписка', day: 10, accountId: 'usd', currency: 'USD', fxAmount: '100', rate: USD_RATE, comment: 'Сервис', startDate: '2026-12-01' }, { today: '2026-12-01', now: 9, id: 'rUsd' });
  assert.equal(r.ok, true);
  assert.equal(r.recurring.currency, 'USD');
  assert.equal(r.recurring.fxAmount, 10000);
  assert.equal(r.recurring.rate, USD_RATE);
  assert.equal(r.recurring.amount, 819726);
  const inc = F.addRecurring(r.data, { type: 'income', category: 'Зарплата', day: 15, accountId: 'usd', currency: 'USD', fxAmount: '500', rate: USD_RATE, startDate: '2026-12-01' }, { today: '2026-12-01', now: 10, id: 'rInc' });
  assert.equal(inc.ok, true);
  // срабатывание: создаются валютные операции
  const ap = F.applyRecurring(inc.data, '2026-12-15', { now: 11 });
  assert.equal(ap.added, 2);
  const out = ap.transactions.find((t) => t.id === 'rec-rUsd-2026-12-10');
  const inn = ap.transactions.find((t) => t.id === 'rec-rInc-2026-12-15');
  assert.equal(out.currency, 'USD');
  assert.equal(out.fxAmount, 10000);
  assert.equal(out.rate, USD_RATE);
  assert.equal(out.amount, 819726);
  assert.equal(out.accountId, 'usd');
  assert.equal(inn.type, 'income');
  assert.equal(inn.currency, 'USD');
  assert.equal(inn.fxAmount, 50000);
  // повторный вызов дублей не делает
  assert.equal(F.applyRecurring(ap.data, '2026-12-15', { now: 12 }).added, 0);
  // нормализация сохраняет валюту; невалидная тройка — шаблон отбрасывается
  const norm = F.normalizeData(ap.data);
  assert.equal(norm.recurring.length, 2);
  assert.equal(norm.recurring.find((x) => x.id === 'rUsd').currency, 'USD');
  assert.equal(norm.recurring.find((x) => x.id === 'rUsd').amount, 819726);
  const bad = F.normalizeData({ app: 'fintech', version: 1, transactions: [], accounts: d.accounts, recurring: [
    { id: 'b', type: 'expense', amount: 100, category: 'X', day: 5, active: true, startDate: '2026-12-01', nextDate: '2026-12-05', accountId: 'usd', currency: 'USD', fxAmount: 100, rate: 0 },
    { id: 'c', type: 'expense', amount: 100, category: 'X', day: 5, active: true, startDate: '2026-12-01', nextDate: '2026-12-05', accountId: 'usd', currency: 'EUR', fxAmount: 100, rate: USD_RATE },
    { id: 'ok', type: 'expense', amount: 1, category: 'X', day: 5, active: true, startDate: '2026-12-01', nextDate: '2026-12-05', accountId: 'usd', currency: 'USD', fxAmount: 100, rate: USD_RATE }
  ] });
  assert.deepEqual(bad.recurring.map((x) => x.id), ['ok']);
  assert.equal(bad.recurring[0].amount, 8197);
  // прогноз: сумма в рублях и валюта пункта
  const fc = F.recurringForecast(inc.data, '2026-12-01', { days: 20 });
  const fi = fc.items.find((x) => x.templateId === 'rUsd');
  assert.equal(fi.currency, 'USD');
  assert.equal(fi.fxAmount, 10000);
  assert.equal(fi.amount, 819726);
  assert.equal(fc.expense, 819726);
  assert.equal(fc.income, 4098630);
  // выключение и смена на рублёвый счёт/рубли
  let e = F.editRecurring(inc.data, 'rUsd', { active: false }, { now: 13 });
  assert.equal(e.ok, true);
  assert.equal(e.recurring.currency, 'USD');
  assert.equal(e.recurring.fxAmount, 10000);
  assert.equal(F.editRecurring(inc.data, 'rUsd', { currency: '', amount: '500' }, { now: 14 }).error, 'accountCurrency');
  e = F.editRecurring(inc.data, 'rUsd', { accountId: 'card', currency: '', amount: '500' }, { now: 15 });
  assert.equal(e.ok, true);
  assert.equal(e.recurring.currency, undefined);
  assert.equal(e.recurring.amount, 50000);
  // экспорт/импорт сохраняют валюту
  const exp = F.exportData(ap.data);
  assert.ok(JSON.stringify(exp).includes('"currency":"USD"'));
  const imp = F.importData(JSON.stringify(exp));
  assert.equal(imp.ok, true);
  assert.equal(imp.data.recurring.find((x) => x.id === 'rUsd').currency, 'USD');
  assert.equal(imp.data.recurring.find((x) => x.id === 'rUsd').fxAmount, 10000);
});

test('smoke 0.7.32: валютный регулярный платёж — форма, список, доки, версии', () => {
  const base = new URL('./', import.meta.url);
  const read = (rel) => readFileSync(new URL(rel, base), 'utf8');
  const app = read('app.js'), model = read('model.js'), html = read('index.html'), readme = read('README.md'), dev = read('DEVELOPMENT.md');
  const fnBody = (src, name) => {
    const start = src.indexOf('function ' + name + '(');
    if (start === -1) return '';
    let end = src.length;
    const n1 = src.indexOf('\n  function ', start + 10);
    const n2 = src.indexOf('\n  async function ', start + 10);
    if (n1 !== -1) end = Math.min(end, n1);
    if (n2 !== -1) end = Math.min(end, n2);
    return src.slice(start, end);
  };
  assert.ok(html.includes('id="recFxBlock"') && html.includes('id="recRateInput"') && html.includes('id="recAmountCur"'), 'разметка: валютный блок');
  const form = fnBody(app, 'renderRecForm');
  assert.ok(form.includes("$('recFxBlock').hidden = !fx") && form.includes("'Сумма в ' + accCur") && form.includes('renderRecFxHint()'), 'форма: валюта и курс');
  assert.ok(app.includes('function renderRecFxHint('), 'подсказка в рублях');
  const save = fnBody(app, 'saveRec');
  assert.ok(save.includes('input.currency = accCur') && save.includes('input.fxAmount') && save.includes("M.parseRateInput($('recRateInput').value)"), 'сохранение: валюта и курс');
  const list = fnBody(app, 'renderRecurring');
  assert.ok(list.includes('M.formatForeign(r.fxAmount, r.currency)') && list.includes("' · ≈ ' + fmt(r.amount)"), 'список: сумма в валюте и в рублях');
  assert.ok(model.includes('function parseStoredFx(') && model.includes('out.currency = fx.currency;') && model.includes('fx = parseStoredFx(raw);'), 'модель: валюта регулярного платежа');
  const flat = readme.replace(/\s+/g, ' ');
  assert.ok(flat.includes('Платёж можно привязать к валютному счёту (0.7.32)'), 'README: валютный регулярный платёж');
  assert.ok(dev.includes('## Версия 0.7.32'), 'DEVELOPMENT: раздел 0.7.32');
});

// ============================ 0.7.33: валютные шаблоны операций ============================

test('0.7.33: валютный шаблон — валюта, курс, дубли, нормализация, экспорт', () => {
  let d = F.emptyData();
  d = F.addAccount(d, { name: 'USD', kind: 'card', currency: 'USD', initial: '0' }, { now: 1, id: 'usd', createdAt: 1 }).data;
  d = F.addAccount(d, { name: 'Карта', kind: 'card', initial: '100 000' }, { now: 2, id: 'card', createdAt: 2 }).data;
  // валютный счёт без валюты — ошибка; валюта не подходит к счёту — ошибка
  assert.equal(F.addTemplate(d, { type: 'expense', amount: '100', category: 'Связь', accountId: 'usd' }, { now: 3 }).error, 'accountCurrency');
  assert.equal(F.addTemplate(d, { type: 'expense', category: 'Связь', accountId: 'usd', currency: 'EUR', fxAmount: '10', rate: USD_RATE }, { now: 4 }).error, 'accountCurrency');
  assert.equal(F.addTemplate(d, { type: 'expense', category: 'Связь', accountId: 'usd', currency: 'USD', fxAmount: '10' }, { now: 5 }).error, 'rate');
  assert.equal(F.addTemplate(d, { type: 'expense', category: 'Связь', accountId: 'usd', currency: 'USD', rate: USD_RATE }, { now: 6 }).error, 'fxAmount');
  // валютный шаблон на валютном счёте
  const t = F.addTemplate(d, { type: 'expense', category: 'Подписка', accountId: 'usd', currency: 'USD', fxAmount: '10', rate: USD_RATE, comment: 'Сервис' }, { now: 7, id: 'tUsd' });
  assert.equal(t.ok, true);
  assert.equal(t.template.currency, 'USD');
  assert.equal(t.template.fxAmount, 1000);
  assert.equal(t.template.rate, USD_RATE);
  assert.equal(t.template.amount, 81973);
  // дубль по валюте/сумме не проходит, другая валюта — отдельный шаблон
  assert.equal(F.addTemplate(t.data, { type: 'expense', category: 'Подписка', accountId: 'usd', currency: 'USD', fxAmount: '10', rate: USD_RATE, comment: 'Сервис' }, { now: 8 }).error, 'duplicate');
  const more = F.addTemplate(t.data, { type: 'expense', category: 'Подписка', accountId: 'usd', currency: 'USD', fxAmount: '20', rate: USD_RATE, comment: 'Сервис' }, { now: 9, id: 'tUsd2' });
  assert.equal(more.ok, true);
  assert.equal(more.template.fxAmount, 2000);
  // шаблон на рублёвом счёте с валютой операции допустим
  const tRub = F.addTemplate(more.data, { type: 'income', category: 'Зарплата', accountId: 'card', currency: 'USD', fxAmount: '100', rate: USD_RATE }, { now: 10, id: 'tRub' });
  assert.equal(tRub.ok, true);
  assert.equal(tRub.template.currency, 'USD');
  assert.equal(tRub.template.amount, 819726);
  const rubTpl = F.addTemplate(tRub.data, { type: 'expense', amount: '500', category: 'Продукты', accountId: 'card' }, { now: 11, id: 'tRuble' });
  assert.equal(rubTpl.ok, true);
  assert.equal(rubTpl.template.currency, undefined);
  // нормализация: валидный валютный шаблон сохраняется, битый/чужой — отбрасывается
  const norm = F.normalizeData(rubTpl.data);
  assert.equal(norm.templates.length, 4);
  assert.equal(norm.templates.find((x) => x.id === 'tUsd').currency, 'USD');
  assert.equal(norm.templates.find((x) => x.id === 'tUsd').amount, 81973);
  assert.equal(norm.templates.find((x) => x.id === 'tRuble').currency, undefined);
  const bad = F.normalizeData({ app: 'fintech', version: 1, transactions: [], accounts: d.accounts, templates: [
    { id: 'b1', type: 'expense', amount: 100, category: 'X', createdAt: 1, accountId: 'usd' },
    { id: 'b2', type: 'expense', amount: 100, category: 'X', createdAt: 2, accountId: 'usd', currency: 'USD', fxAmount: 100, rate: 0 },
    { id: 'ok', type: 'expense', amount: 1, category: 'X', createdAt: 3, accountId: 'usd', currency: 'USD', fxAmount: 100, rate: USD_RATE }
  ] });
  assert.deepEqual(bad.templates.map((x) => x.id), ['ok']);
  assert.equal(bad.templates[0].amount, 8197);
  // экспорт/импорт сохраняют валюту шаблона
  const exp = F.exportData(rubTpl.data);
  const imp = F.importData(JSON.stringify(exp));
  assert.equal(imp.ok, true);
  assert.equal(imp.data.templates.find((x) => x.id === 'tUsd').currency, 'USD');
  assert.equal(imp.data.templates.find((x) => x.id === 'tUsd').fxAmount, 1000);
  assert.equal(imp.data.templates.find((x) => x.id === 'tUsd').rate, USD_RATE);
});

test('smoke 0.7.33: валютный шаблон — форма, применение, список, доки, версии', () => {
  const base = new URL('./', import.meta.url);
  const read = (rel) => readFileSync(new URL(rel, base), 'utf8');
  const app = read('app.js'), model = read('model.js'), readme = read('README.md'), dev = read('DEVELOPMENT.md');
  const fnBody = (src, name) => {
    const start = src.indexOf('function ' + name + '(');
    if (start === -1) return '';
    let end = src.length;
    const n1 = src.indexOf('\n  function ', start + 10);
    const n2 = src.indexOf('\n  async function ', start + 10);
    if (n1 !== -1) end = Math.min(end, n1);
    if (n2 !== -1) end = Math.min(end, n2);
    return src.slice(start, end);
  };
  const save = fnBody(app, 'saveTemplateFromForm');
  assert.ok(save.includes("amountPart = { currency: cur, fxAmount: $('amountInput').value, rate: pr.rate }") && !save.includes('только для рублёвого счёта'), 'сохранение шаблона: валюта');
  const apply = fnBody(app, 'applyTemplate');
  assert.ok(apply.includes("state.formCurrency = tpl.currency") && apply.includes("$('rateInput').value = M.formatRate(tpl.rate)") && apply.includes('formatAmountForInput(tpl.fxAmount)'), 'применение шаблона: валюта, курс, сумма');
  assert.ok(fnBody(app, 'renderTplManager').includes("M.formatForeign(t.fxAmount, t.currency)"), 'список шаблонов: сумма в валюте');
  assert.ok(fnBody(app, 'renderTplChips').includes("t.currency ? M.formatForeign(t.fxAmount, t.currency) : fmt(t.amount)"), 'чипы шаблонов: сумма в валюте');
  assert.ok(app.includes("$('txSaveTplBtn').hidden = isTransfer || isSplit;") && !app.includes("$('txSaveTplBtn').hidden = true"), 'кнопка «В шаблон» доступна и для валютных операций');
  assert.ok(model.includes('t.currency || \'\', t.currency ? String(t.fxAmount || \'\') : \'\'') && model.includes("if (t.currency) { tpl.currency = t.currency; tpl.fxAmount = t.fxAmount; tpl.rate = t.rate; }"), 'модель: подпись и экспорт шаблона');
  const flat = readme.replace(/\s+/g, ' ');
  assert.ok(flat.includes('Валютные шаблоны операций (0.7.33)'), 'README: валютные шаблоны');
  assert.ok(dev.includes('## Версия 0.7.33'), 'DEVELOPMENT: раздел 0.7.33');
});

// ============================ 0.7.34: валютные регулярные переводы ============================

test('0.7.34: валютный регулярный перевод — валюта, зачисление, срабатывание, прогноз, экспорт', () => {
  let d = F.emptyData();
  d = F.addAccount(d, { name: 'USD', kind: 'card', currency: 'USD', initial: '0' }, { now: 1, id: 'usd', createdAt: 1 }).data;
  d = F.addAccount(d, { name: 'EUR', kind: 'card', currency: 'EUR', initial: '0' }, { now: 2, id: 'eur', createdAt: 2 }).data;
  d = F.addAccount(d, { name: 'Карта', kind: 'card', initial: '100 000' }, { now: 3, id: 'card', createdAt: 3 }).data;
  const today = '2026-12-01';
  // рубли → валюта: сумма списания в рублях, зачисление в валюте получателя
  let r = F.addRecurring(d, { type: 'transfer', day: 5, accountId: 'card', toAccountId: 'usd', amount: '10000', toAmount: '100', toCurrency: 'USD', startDate: '2026-12-01' }, { today, now: 4, id: 'rRubUsd' });
  assert.equal(r.ok, true);
  assert.equal(r.recurring.amount, 1000000);
  assert.equal(r.recurring.currency, undefined);
  assert.equal(r.recurring.toAmount, 10000);
  assert.equal(r.recurring.toCurrency, 'USD');
  // валюта → рубли: тройка источника и сумма зачисления в рублях
  const r2 = F.addRecurring(d, { type: 'transfer', day: 6, accountId: 'usd', toAccountId: 'card', currency: 'USD', fxAmount: '100', rate: USD_RATE, toAmount: '8000', startDate: '2026-12-01' }, { today, now: 5, id: 'rUsdRub' });
  assert.equal(r2.ok, true);
  assert.equal(r2.recurring.amount, 819726);
  assert.equal(r2.recurring.currency, 'USD');
  assert.equal(r2.recurring.fxAmount, 10000);
  assert.equal(r2.recurring.toAmount, 800000);
  assert.equal(r2.recurring.toCurrency, undefined);
  // валюта → другая валюта
  const r3 = F.addRecurring(d, { type: 'transfer', day: 7, accountId: 'usd', toAccountId: 'eur', currency: 'USD', fxAmount: '100', rate: USD_RATE, toCurrency: 'EUR', toAmount: '90', startDate: '2026-12-01' }, { today, now: 6, id: 'rUsdEur' });
  assert.equal(r3.ok, true);
  assert.equal(r3.recurring.toCurrency, 'EUR');
  assert.equal(r3.recurring.toAmount, 9000);
  // одна и та же валюта (USD → USD): без зачисления
  const rSame = F.addRecurring(d, { type: 'transfer', day: 8, accountId: 'usd', toAccountId: 'usd2', currency: 'USD', fxAmount: '10', rate: USD_RATE }, { today, now: 7, id: 'rUsdUsd' });
  assert.equal(rSame.ok, false); // счёта usd2 нет
  // ошибки валют/сумм
  assert.equal(F.addRecurring(d, { type: 'transfer', day: 5, accountId: 'usd', toAccountId: 'card', amount: '100' }, { today, now: 8 }).error, 'accountCurrency');
  assert.equal(F.addRecurring(d, { type: 'transfer', day: 5, accountId: 'card', toAccountId: 'usd', amount: '100', currency: 'USD', fxAmount: '1', rate: USD_RATE }, { today, now: 9 }).error, 'accountCurrency');
  assert.equal(F.addRecurring(d, { type: 'transfer', day: 5, accountId: 'card', toAccountId: 'usd', amount: '100' }, { today, now: 10 }).error, 'toCurrency');
  assert.equal(F.addRecurring(d, { type: 'transfer', day: 5, accountId: 'card', toAccountId: 'usd', amount: '100', toCurrency: 'USD' }, { today, now: 11 }).error, 'toAmount');
  assert.equal(F.addRecurring(d, { type: 'transfer', day: 5, accountId: 'usd', toAccountId: 'card', currency: 'USD', fxAmount: '10', rate: USD_RATE, toCurrency: 'USD', toAmount: '10' }, { today, now: 12 }).error, 'toCurrency');
  // срабатывание: валютный перевод создаётся с полями зачисления
  let data = r.data;
  data = F.addRecurring(data, { type: 'transfer', day: 6, accountId: 'usd', toAccountId: 'card', currency: 'USD', fxAmount: '100', rate: USD_RATE, toAmount: '8000', startDate: '2026-12-01' }, { today, now: 13, id: 'rUsdRub' }).data;
  data = F.addRecurring(data, { type: 'transfer', day: 7, accountId: 'usd', toAccountId: 'eur', currency: 'USD', fxAmount: '100', rate: USD_RATE, toCurrency: 'EUR', toAmount: '90', startDate: '2026-12-01' }, { today, now: 14, id: 'rUsdEur' }).data;
  data = F.addAccount(data, { name: 'USD2', kind: 'card', currency: 'USD', initial: '0' }, { now: 15, id: 'usd2', createdAt: 15 }).data;
  data = F.addRecurring(data, { type: 'transfer', day: 8, accountId: 'usd', toAccountId: 'usd2', currency: 'USD', fxAmount: '10', rate: USD_RATE, startDate: '2026-12-01' }, { today, now: 16, id: 'rUsdUsd' }).data;
  const ap = F.applyRecurring(data, '2026-12-08', { now: 17 });
  assert.equal(ap.added, 4);
  const t1 = ap.transactions.find((t) => t.id === 'rec-rRubUsd-2026-12-05');
  assert.equal(t1.type, 'transfer');
  assert.equal(t1.accountId, 'card');
  assert.equal(t1.toAccountId, 'usd');
  assert.equal(t1.amount, 1000000);
  assert.equal(t1.toCurrency, 'USD');
  assert.equal(t1.toAmount, 10000);
  const t2 = ap.transactions.find((t) => t.id === 'rec-rUsdRub-2026-12-06');
  assert.equal(t2.currency, 'USD');
  assert.equal(t2.fxAmount, 10000);
  assert.equal(t2.rate, USD_RATE);
  assert.equal(t2.amount, 819726);
  assert.equal(t2.toAmount, 800000);
  assert.equal(t2.toCurrency, undefined);
  const t3 = ap.transactions.find((t) => t.id === 'rec-rUsdEur-2026-12-07');
  assert.equal(t3.toCurrency, 'EUR');
  assert.equal(t3.toAmount, 9000);
  const t4 = ap.transactions.find((t) => t.id === 'rec-rUsdUsd-2026-12-08');
  assert.equal(t4.currency, 'USD');
  assert.equal(t4.toAmount, undefined);
  // нормализация сохраняет обе стороны; без зачисления для валютного получателя — отбрасывается
  const norm = F.normalizeData(ap.data);
  assert.equal(norm.recurring.length, 4);
  assert.equal(norm.recurring.find((x) => x.id === 'rRubUsd').toCurrency, 'USD');
  assert.equal(norm.recurring.find((x) => x.id === 'rUsdRub').toAmount, 800000);
  const bad = F.normalizeData({ app: 'fintech', version: 1, transactions: [], accounts: d.accounts, recurring: [
    { id: 'b1', type: 'transfer', amount: 100, toAccountId: 'usd', day: 5, active: true, startDate: '2026-12-01', nextDate: '2026-12-05' },
    { id: 'b2', type: 'transfer', amount: 100, toAccountId: 'card', day: 5, active: true, startDate: '2026-12-01', nextDate: '2026-12-05', accountId: 'usd' },
    { id: 'ok', type: 'transfer', amount: 1, toAccountId: 'usd', toCurrency: 'USD', toAmount: 100, day: 5, active: true, startDate: '2026-12-01', nextDate: '2026-12-05' }
  ] });
  assert.deepEqual(bad.recurring.map((x) => x.id), ['ok']);
  // прогноз отдаёт валюту и зачисление
  const fc = F.recurringForecast(data, '2026-12-01', { days: 10 });
  const fi = fc.items.find((x) => x.templateId === 'rRubUsd');
  assert.equal(fi.toCurrency, 'USD');
  assert.equal(fi.toAmount, 10000);
  // выключение сохраняет поля
  const e = F.editRecurring(data, 'rRubUsd', { active: false }, { now: 18 });
  assert.equal(e.ok, true);
  assert.equal(e.recurring.toCurrency, 'USD');
  assert.equal(e.recurring.toAmount, 10000);
  // экспорт/импорт сохраняют обе стороны перевода
  const exp = F.exportData(data);
  const imp = F.importData(JSON.stringify(exp));
  assert.equal(imp.ok, true);
  assert.equal(imp.data.recurring.find((x) => x.id === 'rRubUsd').toCurrency, 'USD');
  assert.equal(imp.data.recurring.find((x) => x.id === 'rRubUsd').toAmount, 10000);
  assert.equal(imp.data.recurring.find((x) => x.id === 'rUsdRub').currency, 'USD');
});

test('smoke 0.7.34: валютный регулярный перевод — форма, зачисление, список, доки, версии', () => {
  const base = new URL('./', import.meta.url);
  const read = (rel) => readFileSync(new URL(rel, base), 'utf8');
  const app = read('app.js'), model = read('model.js'), html = read('index.html'), readme = read('README.md'), dev = read('DEVELOPMENT.md');
  const fnBody = (src, name) => {
    const start = src.indexOf('function ' + name + '(');
    if (start === -1) return '';
    let end = src.length;
    const n1 = src.indexOf('\n  function ', start + 10);
    const n2 = src.indexOf('\n  async function ', start + 10);
    if (n1 !== -1) end = Math.min(end, n1);
    if (n2 !== -1) end = Math.min(end, n2);
    return src.slice(start, end);
  };
  assert.ok(html.includes('id="recToAmountBlock"') && html.includes('id="recToAmountInput"') && html.includes('id="recToAmountCur"'), 'разметка: сумма зачисления');
  const form = fnBody(app, 'renderRecForm');
  assert.ok(form.includes("fillAccountSelect($('recToSelect'), state.recToAccount, {})") && form.includes('renderRecToAmount()'), 'форма: счета без rubOnly, сумма зачисления');
  assert.ok(fnBody(app, 'renderRecToAmount').includes("$('recToAmountLabel').textContent = 'Сумма зачисления, ' + currencyUnit(toCur)"), 'сумма зачисления: подпись и валюта');
  const save = fnBody(app, 'saveRec');
  assert.ok(save.includes('input.toAmount = $(\'recToAmountInput\').value') && save.includes('input.toCurrency = toCur'), 'сохранение: сумма и валюта зачисления');
  const list = fnBody(app, 'renderRecurring');
  assert.ok(list.includes('M.formatForeign(r.fxAmount, r.currency)') && list.includes('M.formatForeign(r.toAmount, r.toCurrency)'), 'список: валюты перевода');
  assert.ok(model.includes('out.toCurrency = toCurrency;') && model.includes('out.toAmount = toAmount;') && model.includes("if (tpl.toCurrency) tx.toCurrency = tpl.toCurrency;"), 'модель: валютный перевод');
  const flat = readme.replace(/\s+/g, ' ');
  assert.ok(flat.includes('Валютные регулярные переводы (0.7.34)'), 'README: валютные переводы');
  assert.ok(dev.includes('## Версия 0.7.34'), 'DEVELOPMENT: раздел 0.7.34');
});

// ============================ 0.7.35: доработки валютных платежей, шаблонов и переводов ============================

test('0.7.35: ветки валидации, дублей и нормализации валютных платежей/переводов', () => {
  let d = F.emptyData();
  d = F.addAccount(d, { name: 'USD', kind: 'card', currency: 'USD', initial: '0' }, { now: 1, id: 'usd', createdAt: 1 }).data;
  d = F.addAccount(d, { name: 'USD2', kind: 'card', currency: 'USD', initial: '0' }, { now: 2, id: 'usd2', createdAt: 2 }).data;
  d = F.addAccount(d, { name: 'Карта', kind: 'card', initial: '100 000' }, { now: 3, id: 'card', createdAt: 3 }).data;
  d = F.addAccount(d, { name: 'Копилка', kind: 'savings', initial: '0' }, { now: 4, id: 'sav', createdAt: 4 }).data;
  const today = '2026-12-01';
  // одинаковые валюты: лишние toAmount/toCurrency — ошибки
  assert.equal(F.addRecurring(d, { type: 'transfer', day: 5, accountId: 'card', toAccountId: 'sav', amount: '100', toCurrency: 'USD', toAmount: '10' }, { today, now: 4 }).error, 'toCurrency');
  assert.equal(F.addRecurring(d, { type: 'transfer', day: 5, accountId: 'card', toAccountId: 'sav', amount: '100', toAmount: '10' }, { today, now: 14 }).error, 'toAmount');
  assert.equal(F.addRecurring(d, { type: 'transfer', day: 5, accountId: 'usd', toAccountId: 'usd2', currency: 'USD', fxAmount: '10', rate: USD_RATE, toCurrency: 'USD', toAmount: '10' }, { today, now: 5 }).error, 'toCurrency');
  assert.equal(F.addRecurring(d, { type: 'transfer', day: 5, accountId: 'usd', toAccountId: 'usd2', currency: 'USD', fxAmount: '10', rate: USD_RATE, toAmount: '10' }, { today, now: 6 }).error, 'toAmount');
  // смена направления и валюты через editRecurring: RUB→USD, затем USD→RUB, затем USD→USD
  const r = F.addRecurring(d, { type: 'transfer', day: 5, accountId: 'card', toAccountId: 'usd', amount: '10000', toCurrency: 'USD', toAmount: '100', startDate: '2026-12-01' }, { today, now: 7, id: 'r1' });
  assert.equal(r.ok, true);
  let e = F.editRecurring(r.data, 'r1', { accountId: 'usd', toAccountId: 'card', currency: 'USD', fxAmount: '100', rate: USD_RATE, toAmount: '8000', toCurrency: '' }, { now: 8 });
  assert.equal(e.ok, true);
  assert.equal(e.recurring.accountId, 'usd');
  assert.equal(e.recurring.currency, 'USD');
  assert.equal(e.recurring.amount, 819726);
  assert.equal(e.recurring.toAmount, 800000);
  assert.equal(e.recurring.toCurrency, undefined);
  e = F.editRecurring(e.data, 'r1', { accountId: 'usd', toAccountId: 'usd2', toAmount: 0 }, { now: 9 });
  assert.equal(e.ok, true);
  assert.equal(e.recurring.toAmount, undefined);
  assert.equal(e.recurring.currency, 'USD');
  assert.equal(F.editRecurring(e.data, 'r1', { toAmount: '10' }, { now: 10 }).error, 'toAmount');
  // нормализация: чужой toCurrency при валидном toAmount — запись отброшена; USD→RUB без toAmount — равен рублёвому эквиваленту
  const norm = F.normalizeData({ app: 'fintech', version: 1, transactions: [], accounts: d.accounts, recurring: [
    { id: 'badcur', type: 'transfer', amount: 1, accountId: 'card', toAccountId: 'usd', toCurrency: 'EUR', toAmount: 100, day: 5, active: true, startDate: '2026-12-01', nextDate: '2026-12-05' },
    { id: 'def', type: 'transfer', amount: 1, accountId: 'usd', toAccountId: 'card', currency: 'USD', fxAmount: 1000, rate: USD_RATE, day: 5, active: true, startDate: '2026-12-01', nextDate: '2026-12-05' }
  ] });
  assert.deepEqual(norm.recurring.map((x) => x.id), ['def']);
  assert.equal(norm.recurring[0].amount, 81973);
  assert.equal(norm.recurring[0].toAmount, 81973);
});

test('0.7.35: шаблоны — дубль при смене курса, разные валюты при равной сумме, битая тройка', () => {
  let d = F.emptyData();
  d = F.addAccount(d, { name: 'USD', kind: 'card', currency: 'USD', initial: '0' }, { now: 1, id: 'usd', createdAt: 1 }).data;
  d = F.addAccount(d, { name: 'EUR', kind: 'card', currency: 'EUR', initial: '0' }, { now: 2, id: 'eur', createdAt: 2 }).data;
  d = F.addAccount(d, { name: 'Карта', kind: 'card', initial: '100 000' }, { now: 3, id: 'card', createdAt: 3 }).data;
  // один и тот же валютный шаблон с другим курсом — дубль
  const t = F.addTemplate(d, { type: 'expense', category: 'Подписка', accountId: 'usd', currency: 'USD', fxAmount: '10', rate: USD_RATE }, { now: 4, id: 't1' });
  assert.equal(t.ok, true);
  assert.equal(F.addTemplate(t.data, { type: 'expense', category: 'Подписка', accountId: 'usd', currency: 'USD', fxAmount: '10', rate: 8500000000 }, { now: 5 }).error, 'duplicate');
  // та же рублёвая сумма (при одинаковом курсе), но другая валюта — отдельный шаблон
  const t2 = F.addTemplate(t.data, { type: 'expense', category: 'Подписка', accountId: 'eur', currency: 'EUR', fxAmount: '10', rate: USD_RATE }, { now: 6, id: 't2' });
  assert.equal(t2.ok, true);
  // битая валютная тройка на рублёвом счёте — шаблон остаётся рублёвым; на валютном — отбрасывается
  const norm = F.normalizeData({ app: 'fintech', version: 1, transactions: [], accounts: d.accounts, templates: [
    { id: 'badfx', type: 'expense', amount: 50000, category: 'X', createdAt: 1, accountId: 'card', currency: 'USD', fxAmount: 0, rate: USD_RATE },
    { id: 'badusd', type: 'expense', amount: 50000, category: 'X', createdAt: 2, accountId: 'usd', currency: 'USD', fxAmount: 0, rate: USD_RATE },
    { id: 'ok', type: 'expense', amount: 1, category: 'X', createdAt: 3, accountId: 'usd', currency: 'USD', fxAmount: 1000, rate: USD_RATE }
  ] });
  assert.deepEqual(norm.templates.map((x) => x.id).sort(), ['badfx', 'ok']);
  const badfx = norm.templates.find((x) => x.id === 'badfx');
  assert.equal(badfx.currency, undefined);
  assert.equal(badfx.amount, 50000);
});

test('smoke 0.7.35: стили, тексты и обработчики формы регулярного платежа', () => {
  const base = new URL('./', import.meta.url);
  const read = (rel) => readFileSync(new URL(rel, base), 'utf8');
  const app = read('app.js'), css = read('styles.css'), dev = read('DEVELOPMENT.md'), readme = read('README.md');
  assert.ok(css.includes('#recToAmountBlock { margin-top: 12px; }') && css.includes('#recToAmountBlock .note-sm { margin-top: 6px; }'), 'styles.css: отступ блока зачисления');
  assert.ok(app.includes("'Шаблон в валюте ' + tplCur + ' — нужен активный счёт в ' + tplCur + ' или рублёвый счёт"), 'applyTemplate: текст по валюте шаблона');
  assert.ok(app.includes("if (code === 'account') return 'Выберите существующий активный счёт (не в архиве).';"), 'errorText: нейтральный текст счёта');
  assert.ok(app.includes("' · зачислено ' + (r.toCurrency ? M.formatForeign(r.toAmount, r.toCurrency)"), 'список: «зачислено» без второй стрелки');
  assert.equal((app.match(/\$\('recAmountInput'\)\.addEventListener\('input'/g) || []).length, 1, 'один обработчик input суммы регулярного платежа');
  const flat = readme.replace(/\s+/g, ' ');
  assert.ok(flat.includes('одинаковый набор полей не дублируется'), 'README: дубли шаблонов');
  assert.ok(dev.includes('## Версия 0.7.35'), 'DEVELOPMENT: раздел 0.7.35');
});

// ============================ 0.7.36: план — день месяца и отметка «выполнено» ============================

test('0.7.36: план — день месяца и отметка «выполнено» в модели, правке, нормализации, экспорте', () => {
  let d = F.emptyData();
  d = F.addAccount(d, { name: 'Карта', kind: 'card', initial: '100 000' }, { now: 1, id: 'card', createdAt: 1 }).data;
  d = F.addPlan(d, { type: 'expense', amount: '20 000', category: 'Жильё', day: 15 }, { now: 2, id: 'p1' }).data;
  d = F.addPlan(d, { type: 'income', amount: '50 000', category: 'Зарплата', day: '5', done: true }, { now: 3, id: 'p2' }).data;
  d = F.addPlan(d, { type: 'expense', amount: '3 000', category: 'Связь', day: 0 }, { now: 4, id: 'p3' }).data;
  d = F.addPlan(d, { type: 'expense', amount: '1 000', category: 'X', day: 31 }, { now: 5, id: 'p4' }).data;
  let list = d.plans;
  assert.equal(list.find((p) => p.id === 'p1').day, 15);
  assert.equal(list.find((p) => p.id === 'p1').done, undefined);
  assert.equal(list.find((p) => p.id === 'p2').day, 5);
  assert.equal(list.find((p) => p.id === 'p2').done, true);
  assert.equal(list.find((p) => p.id === 'p3').day, undefined);
  assert.equal(list.find((p) => p.id === 'p4').day, 31);
  // ошибки дня
  assert.equal(F.addPlan(d, { type: 'expense', amount: '100', category: 'X', day: 32 }, { now: 6 }).error, 'day');
  assert.equal(F.addPlan(d, { type: 'expense', amount: '100', category: 'X', day: 'abc' }, { now: 7 }).error, 'day');
  // editPlan: смена дня, снятие дня, отметка и снятие отметки
  let e = F.editPlan(d, 'p1', { day: 20 }, { now: 8 });
  assert.equal(e.ok, true);
  assert.equal(e.plan.day, 20);
  e = F.editPlan(e.data, 'p1', { day: '' }, { now: 9 });
  assert.equal(e.ok, true);
  assert.equal(e.plan.day, undefined);
  e = F.editPlan(d, 'p1', { done: true }, { now: 10 });
  assert.equal(e.ok, true);
  assert.equal(e.plan.done, true);
  assert.equal(e.plan.day, 15);
  e = F.editPlan(e.data, 'p1', { done: false }, { now: 11 });
  assert.equal(e.ok, true);
  assert.equal(e.plan.done, undefined);
  assert.equal(e.plan.day, 15);
  // нормализация: валидный день/выполнено сохраняются, битый день отбрасывается
  const norm = F.normalizeData({ app: 'fintech', version: 1, transactions: [], plans: [
    { id: 'a', type: 'expense', amount: 100, category: 'X', monthly: true, month: '', day: 10, done: true },
    { id: 'b', type: 'expense', amount: 100, category: 'X', monthly: true, month: '', day: 99 },
    { id: 'c', type: 'expense', amount: 100, category: 'X', monthly: true, month: '', done: 'yes' }
  ] });
  assert.equal(norm.plans.find((p) => p.id === 'a').day, 10);
  assert.equal(norm.plans.find((p) => p.id === 'a').done, true);
  assert.equal(norm.plans.find((p) => p.id === 'b').day, undefined);
  assert.equal(norm.plans.find((p) => p.id === 'c').done, undefined);
  // экспорт/импорт сохраняют день и отметку
  const exp = F.exportData(d);
  const imp = F.importData(JSON.stringify(exp));
  assert.equal(imp.ok, true);
  assert.equal(imp.data.plans.find((p) => p.id === 'p1').day, 15);
  assert.equal(imp.data.plans.find((p) => p.id === 'p2').done, true);
});

test('0.7.36: порядок планов (день месяца, выполненные внизу) и свободные деньги', () => {
  let d = F.addAccount(F.emptyData(), { name: 'Карта', kind: 'card', initial: '100 000' }, { now: 1, id: 'card' }).data;
  d = F.addPlan(d, { type: 'expense', amount: '10 000', category: 'Без дня' }, { now: 2, id: 'noDay' }).data;
  d = F.addPlan(d, { type: 'expense', amount: '20 000', category: 'Двадцать', day: 20 }, { now: 3, id: 'd20' }).data;
  d = F.addPlan(d, { type: 'expense', amount: '5 000', category: 'Пять', day: 5 }, { now: 4, id: 'd5' }).data;
  d = F.addPlan(d, { type: 'expense', amount: '7 000', category: 'Отмечен', day: 1, done: true }, { now: 5, id: 'done1' }).data;
  const s = F.planStatus(d, { mode: 'month', anchor: '2026-12-10' });
  assert.deepEqual(s.items.map((p) => p.id), ['d5', 'd20', 'noDay', 'done1']);
  assert.equal(s.items[0].day, 5);
  assert.equal(s.items[3].done, true);
  // выполненные не резервируют деньги в «свободных деньгах»
  const f = F.freeMoney(d, '2026-12-10', { mode: 'month', anchor: '2026-12-10' });
  assert.equal(f.plannedExpense, 1000000 + 2000000 + 500000);
  assert.equal(f.free, 10000000 - 3500000);
  // снятие отметки возвращает резерв
  const e = F.editPlan(d, 'done1', { done: false }, { now: 6 });
  const f2 = F.freeMoney(e.data, '2026-12-10', { mode: 'month', anchor: '2026-12-10' });
  assert.equal(f2.plannedExpense, 1000000 + 2000000 + 500000 + 700000);
});

test('smoke 0.7.36: план — день месяца и отметка «выполнено» в UI, доках, версиях', () => {
  const base = new URL('./', import.meta.url);
  const read = (rel) => readFileSync(new URL(rel, base), 'utf8');
  const app = read('app.js'), html = read('index.html'), css = read('styles.css'), readme = read('README.md'), dev = read('DEVELOPMENT.md');
  const fnBody = (src, name) => {
    const start = src.indexOf('function ' + name + '(');
    if (start === -1) return '';
    let end = src.length;
    const n1 = src.indexOf('\n  function ', start + 10);
    const n2 = src.indexOf('\n  async function ', start + 10);
    if (n1 !== -1) end = Math.min(end, n1);
    if (n2 !== -1) end = Math.min(end, n2);
    return src.slice(start, end);
  };
  assert.ok(html.includes('id="planDaySelect"') && html.includes('id="planDoneCheck"'), 'разметка: день и отметка');
  const render = fnBody(app, 'renderPlans');
  assert.ok(render.includes("dayText = p.day ? ' · ' + p.day + '-го числа' : ''") && render.includes("doneText = p.done ? ' · выполнен' : ''"), 'список: день и «выполнен»');
  assert.ok(render.includes("toggle.dataset.action = 'toggle'") && render.includes("p.done ? 'check' : 'circle'"), 'список: кнопка отметки');
  assert.ok(fnBody(app, 'openPlanDialog').includes("$('planDaySelect').value = (pl && pl.day) ? String(pl.day) : (pfDay ? String(pfDay) : '')") && fnBody(app, 'openPlanDialog').includes('doneShown = !!it.done'), 'форма: день и отметка');
  const save = fnBody(app, 'savePlan');
  assert.ok(save.includes("day: $('planDaySelect') ? $('planDaySelect').value : ''") && save.includes('done: donePatch.done') && save.includes('doneKey: donePatch.doneKey'), 'сохранение: день и отметка');
  assert.ok(app.includes('function togglePlanDone(') && app.includes("btn.dataset.action === 'toggle') togglePlanDone(btn.dataset.id)"), 'обработчик отметки');
  assert.ok(css.includes('.plan-item.is-done { opacity: .62; }'), 'стиль выполненного');
  const flat = readme.replace(/\s+/g, ' ');
  assert.ok(flat.includes('День месяца (0.7.36)') && flat.includes('Отметить пункт выполненным (0.7.36)'), 'README: день и отметка');
  assert.ok(dev.includes('## Версия 0.7.36'), 'DEVELOPMENT: раздел 0.7.36');
});

// ============================ 0.7.37: напоминания о планах ============================

test('0.7.37: напоминания о планах с днём месяца', () => {
  const day = '2026-12-30';
  let d = F.addPlan(F.emptyData(), { type: 'expense', amount: '20 000', category: 'Жильё', day: 15, monthly: true }, { now: 1, id: 'p15' }).data;
  d = F.addPlan(d, { type: 'expense', amount: '5 000', category: 'Прочее', day: 5, monthly: false, month: '2027-01' }, { now: 2, id: 'pJan' }).data;
  d = F.addPlan(d, { type: 'expense', amount: '9 000', category: 'Выполнен', day: 20 }, { now: 3, id: 'pDone' }).data;
  d = F.editPlan(d, 'pDone', { done: true }, { now: 4 }).data;
  d = F.addPlan(d, { type: 'expense', amount: '3 000', category: 'Без дня' }, { now: 5, id: 'pNoDay' }).data;
  d = F.addPlan(d, { type: 'income', amount: '50 000', category: 'Зарплата', day: 31 }, { now: 6, id: 'p31' }).data;
  const ev = F.reminderEvents(d, day, { days: 60 });
  const plans = ev.filter((e) => e.kind === 'plan');
  assert.deepEqual(plans.map((e) => e.date + ' ' + e.key), [
    '2026-12-31 plan-p31-2026-12-31',
    '2027-01-05 plan-pJan-2027-01-05',
    '2027-01-15 plan-p15-2027-01-15',
    '2027-01-31 plan-p31-2027-01-31',
    '2027-02-15 plan-p15-2027-02-15',
    '2027-02-28 plan-p31-2027-02-28'
  ]);
  assert.equal(plans[0].amount, 5000000);
  assert.equal(plans[0].category, 'Зарплата');
  assert.equal(plans[0].ptype, 'income');
  assert.equal(plans[1].amount, 500000);
  assert.equal(plans[2].ptype, 'expense');
  assert.ok(!plans.some((e) => e.planId === 'pDone' || e.planId === 'pNoDay'));
  assert.deepEqual(F.reminderEvents(d, day, { days: 3 }).filter((e) => e.kind === 'plan').map((e) => e.key), ['plan-p31-2026-12-31']);
  // после снятия отметки напоминание возвращается
  const und = F.editPlan(d, 'pDone', { done: false }, { now: 7 }).data;
  assert.ok(F.reminderEvents(und, day, { days: 60 }).some((e) => e.kind === 'plan' && e.planId === 'pDone' && e.date === '2027-01-20'));
  // без планов с днём событий плана нет
  const plain = F.addPlan(F.emptyData(), { type: 'expense', amount: '1 000', category: 'X' }, { now: 8, id: 'px' }).data;
  assert.equal(F.reminderEvents(plain, day, { days: 60 }).filter((e) => e.kind === 'plan').length, 0);
});

test('smoke 0.7.37: напоминание о плане — текст, подпись, доки, версии', () => {
  const base = new URL('./', import.meta.url);
  const read = (rel) => readFileSync(new URL(rel, base), 'utf8');
  const app = read('app.js'), readme = read('README.md'), dev = read('DEVELOPMENT.md');
  assert.ok(app.includes("ev.kind === 'plan'") && app.includes("title: ev.ptype === 'income' ? 'План дохода' : 'План расхода'") && app.includes("text: 'Сегодня по плану: ' + (ev.category || 'пункт плана') + ' — ' + rub + '.'"), 'reminderText: ветка плана');
  assert.ok(app.includes('включить системные уведомления о платежах, планах и сроках'), 'подпись переключателя');
  const flat = readme.replace(/\s+/g, ' ');
  assert.ok(flat.includes('О пункте плана с днём месяца (0.7.37) напоминание'), 'README: напоминания о планах');
  assert.ok(dev.includes('## Версия 0.7.37'), 'DEVELOPMENT: раздел 0.7.37');
});

// ============================ 0.7.38: план — начало месяца, период отметки, строгие типы ============================

test('0.7.38: planDateInMonth — день периода с учётом начала месяца и коротких месяцев', () => {
  assert.equal(F.planDateInMonth('2026-12', 5, 1), '2026-12-05');
  assert.equal(F.planDateInMonth('2027-02', 31, 1), '2027-02-28');
  assert.equal(F.planDateInMonth('2028-02', 31, 1), '2028-02-29');
  assert.equal(F.planDateInMonth('2026-12', 5, 25), '2027-01-05');
  assert.equal(F.planDateInMonth('2026-12', 25, 25), '2026-12-25');
  assert.equal(F.planDateInMonth('2026-12', 24, 25), '2027-01-24');
  assert.equal(F.planDateInMonth('2026-12', 1, 25), '2027-01-01');
  assert.equal(F.planDateInMonth('2027-12', 5, 25), '2028-01-05');
  assert.equal(F.planDateInMonth('2027-02', 31, 25), '2027-02-28');
  assert.equal(F.planDateInMonth('2027-02', 1, 25), '2027-03-01');
  assert.equal(F.planDateInMonth('плохо', 5, 1), '');
});

test('0.7.38: напоминания о планах с месячным стартом и период отметки «выполнено»', () => {
  // месяц начинается с 25-го: ключ «2026-12» — период 25.12.2026–24.01.2027
  let d = F.setMonthStart(F.emptyData(), 25).data;
  d = F.addPlan(d, { type: 'expense', amount: '20 000', category: 'Жильё', day: 15, monthly: true }, { now: 1, id: 'p15' }).data;
  d = F.addPlan(d, { type: 'expense', amount: '5 000', category: 'Прочее', day: 5, monthly: false, month: '2026-12' }, { now: 2, id: 'pJan' }).data;
  // 30.12.2026: пункт pJan активен (ключ 2026-12), его день 5 → 05.01.2027 (внутри периода)
  const ev = F.reminderEvents(d, '2026-12-30', { days: 60 }).filter((e) => e.kind === 'plan');
  assert.ok(ev.some((e) => e.planId === 'pJan' && e.date === '2027-01-05'), JSON.stringify(ev));
  assert.ok(!ev.some((e) => e.planId === 'pJan' && e.date === '2026-12-05'), JSON.stringify(ev));
  // ежемесячный день 15 в декабре-периоде → 15.12.2026 (уже прошло) → 15.01.2027 в февральском периоде
  assert.ok(ev.some((e) => e.planId === 'p15' && e.date === '2027-01-15'), JSON.stringify(ev));
  // горизонт с 30.11.2026: ноябрьский период (ключ 2026-11, 25.11–24.12) даёт 05.12.2026 и 15.12.2026
  const ev2 = F.reminderEvents(d, '2026-11-30', { days: 40 }).filter((e) => e.kind === 'plan');
  assert.ok(ev2.some((e) => e.planId === 'p15' && e.date === '2026-12-15'), JSON.stringify(ev2));
  assert.ok(!ev2.some((e) => e.planId === 'pJan' && e.date === '2026-12-05'), JSON.stringify(ev2));
  // period status: отметка doneKey='2026-12' действует только в декабрьском периоде
  const done = F.editPlan(d, 'p15', { done: true, doneKey: '2026-12' }, { now: 3 });
  assert.equal(done.ok, true);
  assert.equal(done.plan.doneKey, '2026-12');
  const dec = F.planStatus(done.data, { mode: 'month', anchor: '2026-12-30' });
  assert.equal(dec.key, '2026-12');
  assert.equal(dec.items.find((x) => x.id === 'p15').done, true);
  // январь — это период с ключом 2027-01 (25.01–24.02), там отметка уже не действует
  const jan = F.planStatus(done.data, { mode: 'month', anchor: '2027-01-25' });
  assert.equal(jan.key, '2027-01');
  assert.equal(jan.items.find((x) => x.id === 'p15').done, false);
  // свободные деньги: в декабре (30.12) p15 не резервирует (pJan — 5 000), в январе-периоде — резервирует
  const fDec = F.freeMoney(done.data, '2026-12-30', { mode: 'month', anchor: '2026-12-30' });
  assert.equal(fDec.plannedExpense, 500000);
  const fJan = F.freeMoney(done.data, '2027-01-25', { mode: 'month', anchor: '2027-01-25' });
  assert.equal(fJan.plannedExpense, 2000000);
  // напоминания: в следующем периоде p15 снова напоминает (отметка была только на декабрь)
  const evJan = F.reminderEvents(done.data, '2027-01-25', { days: 40 }).filter((e) => e.kind === 'plan');
  assert.ok(evJan.some((e) => e.planId === 'p15' && e.date === '2027-02-15'), JSON.stringify(evJan));
  // старая отметка без doneKey действует всегда
  const forever = F.normalizeData({ app: 'fintech', version: 1, transactions: [], plans: [
    { id: 'f', type: 'expense', amount: 1000, category: 'X', monthly: true, month: '', done: true }
  ] });
  assert.equal(F.planStatus(forever, { mode: 'month', anchor: '2027-01-10' }).items[0].done, true);
});

test('0.7.38: строгие типы day/done у плана и экспорт doneKey', () => {
  let d = F.emptyData();
  assert.equal(F.addPlan(d, { type: 'expense', amount: '100', category: 'X', day: true }, { now: 1 }).error, 'day');
  assert.equal(F.addPlan(d, { type: 'expense', amount: '100', category: 'X', day: [5] }, { now: 2 }).error, 'day');
  assert.equal(F.addPlan(d, { type: 'expense', amount: '100', category: 'X', day: ' 5 ' }, { now: 3 }).error, 'day');
  d = F.addPlan(d, { type: 'expense', amount: '100', category: 'X', day: '5' }, { now: 4, id: 'p1' }).data;
  assert.equal(d.plans[0].day, 5);
  d = F.editPlan(d, 'p1', { done: true, doneKey: '2026-12' }, { now: 5 }).data;
  d = F.editPlan(d, 'p1', { done: 'false' }, { now: 6 }).data;
  assert.equal(d.plans[0].done, undefined);
  const norm = F.normalizeData({ app: 'fintech', version: 1, transactions: [], plans: [
    { id: 'a', type: 'expense', amount: 100, category: 'X', monthly: true, month: '', day: true, done: true },
    { id: 'b', type: 'expense', amount: 100, category: 'X', monthly: true, month: '', day: '5', done: 'true' },
    { id: 'c', type: 'expense', amount: 100, category: 'X', monthly: true, month: '', day: [5], done: true, doneKey: '2026-12' },
    { id: 'e', type: 'expense', amount: 100, category: 'X', monthly: true, month: '', done: true, doneKey: 'плохо' }
  ] });
  assert.equal(norm.plans.find((p) => p.id === 'a').day, undefined);
  assert.equal(norm.plans.find((p) => p.id === 'a').done, true);
  assert.equal(norm.plans.find((p) => p.id === 'b').day, 5);
  assert.equal(norm.plans.find((p) => p.id === 'b').done, undefined);
  assert.equal(norm.plans.find((p) => p.id === 'c').day, undefined);
  assert.equal(norm.plans.find((p) => p.id === 'c').doneKey, '2026-12');
  assert.equal(norm.plans.find((p) => p.id === 'e').doneKey, undefined);
  // экспорт сохраняет doneKey
  const exp = F.exportData(d);
  const imp = F.importData(JSON.stringify(exp));
  assert.equal(imp.ok, true);
  const withDone = F.editPlan(d, 'p1', { done: true, doneKey: '2026-12' }, { now: 7 }).data;
  const exp2 = F.exportData(withDone);
  assert.ok(JSON.stringify(exp2).includes('"doneKey":"2026-12"'));
  assert.equal(F.importData(JSON.stringify(exp2)).data.plans[0].doneKey, '2026-12');
});

test('smoke 0.7.38: план — начало месяца и период отметки в UI и доках', () => {
  const base = new URL('./', import.meta.url);
  const read = (rel) => readFileSync(new URL(rel, base), 'utf8');
  const app = read('app.js'), model = read('model.js'), readme = read('README.md'), dev = read('DEVELOPMENT.md');
  const fnBody = (src, name) => {
    const start = src.indexOf('function ' + name + '(');
    if (start === -1) return '';
    let end = src.length;
    const n1 = src.indexOf('\n  function ', start + 10);
    const n2 = src.indexOf('\n  async function ', start + 10);
    if (n1 !== -1) end = Math.min(end, n1);
    if (n2 !== -1) end = Math.min(end, n2);
    return src.slice(start, end);
  };
  assert.ok(model.includes('function planDateInMonth(') && model.includes('planDateInMonth, planDoneInPeriod, freeMoney'), 'модель: planDateInMonth');
  const post = fnBody(app, 'openPlanPostDialog');
  assert.ok(post.includes('M.planDateInMonth(pl.month, ms, ms)') && post.includes('M.planDateInMonth(key, pl.day, ms)'), 'операция из плана: дата и якорь с учётом начала месяца');
  assert.ok(fnBody(app, 'togglePlanDone').includes('M.togglePlanDone(state.data, id, state.view, { now: Date.now() })'), 'отметка: переключение по просматриваемому периоду');
  assert.ok(fnBody(app, 'savePlan').includes('M.planDonePatch(prevPlan, wasDone, doneChecked, viewSt.key') && fnBody(app, 'openPlanDialog').includes('doneShown = !!it.done'), 'форма: отметка по периоду');
  const flat = readme.replace(/\s+/g, ' ');
  assert.ok(flat.includes('отметка действует на просматриваемый период (0.7.38–0.7.39)') && flat.includes('учитывают настройку «месяц начинается'), 'README: период отметки и месяц');
  assert.ok(dev.includes('## Версия 0.7.38'), 'DEVELOPMENT: раздел 0.7.38');
});

// ============================ 0.7.39: план — переключение отметки по периоду, сортировка с началом месяца ============================

test('0.7.39: togglePlanDone — по просматриваемому периоду, повторная отметка в новом периоде', () => {
  let d = F.emptyData();
  d = F.addPlan(d, { type: 'expense', amount: '20 000', category: 'Жильё', day: 15, monthly: true }, { now: 1, id: 'p1' }).data;
  d = F.addPlan(d, { type: 'expense', amount: '5 000', category: 'Разово', day: 5, monthly: false, month: '2026-12' }, { now: 2, id: 'p2' }).data;
  const dec = { mode: 'month', anchor: '2026-12-10' };
  const jan = { mode: 'month', anchor: '2027-01-10' };
  // декабрь: отметка ставится на декабрь
  let r = F.togglePlanDone(d, 'p1', dec, { now: 3 });
  assert.equal(r.ok, true);
  assert.equal(r.plan.done, true);
  assert.equal(r.plan.doneKey, '2026-12');
  assert.equal(F.planStatus(r.data, dec).items.find((x) => x.id === 'p1').done, true);
  assert.equal(F.planStatus(r.data, jan).items.find((x) => x.id === 'p1').done, false);
  // январь: первый клик ставит отметку на январь (а не снимает старую)
  let r2 = F.togglePlanDone(r.data, 'p1', jan, { now: 4 });
  assert.equal(r2.ok, true);
  assert.equal(r2.plan.done, true);
  assert.equal(r2.plan.doneKey, '2027-01');
  assert.equal(F.planStatus(r2.data, jan).items.find((x) => x.id === 'p1').done, true);
  // повторный клик в январе снимает отметку
  let r3 = F.togglePlanDone(r2.data, 'p1', jan, { now: 5 });
  assert.equal(r3.ok, true);
  assert.equal(r3.plan.done, undefined);
  assert.equal(r3.plan.doneKey, undefined);
  // просмотр прошлого периода ставит отметку в него, а не в сегодняшний
  let r4 = F.togglePlanDone(d, 'p2', dec, { now: 6 });
  assert.equal(r4.ok, true);
  assert.equal(r4.plan.doneKey, '2026-12');
  // пункт конкретного месяца в другом периоде не активен: отметка не ставится
  let r5 = F.togglePlanDone(d, 'p2', jan, { now: 7 });
  assert.equal(r5.ok, true);
  assert.equal(F.planStatus(r5.data, jan).items.find((x) => x.id === 'p2'), undefined);
  // старая отметка без doneKey: первый клик снимает её
  const legacy = F.normalizeData({ app: 'fintech', version: 1, transactions: [], plans: [
    { id: 'old', type: 'expense', amount: 1000, category: 'X', monthly: true, month: '', done: true }
  ] });
  let r6 = F.togglePlanDone(legacy, 'old', jan, { now: 8 });
  assert.equal(r6.ok, true);
  assert.equal(r6.plan.done, undefined);
  let r7 = F.togglePlanDone(r6.data, 'old', jan, { now: 9 });
  assert.equal(r7.plan.doneKey, '2027-01');
  // нет пункта — ошибка
  assert.equal(F.togglePlanDone(d, 'nope', dec).error, 'not_found');
});

test('0.7.39: сортировка планов по дате дня в периоде (monthStart 25), строгие типы и doneKey', () => {
  let d = F.setMonthStart(F.emptyData(), 25).data;
  d = F.addPlan(d, { type: 'expense', amount: '1000', category: 'Д5', day: 5 }, { now: 1, id: 'd5' }).data;
  d = F.addPlan(d, { type: 'expense', amount: '1000', category: 'Д20', day: 20 }, { now: 2, id: 'd20' }).data;
  d = F.addPlan(d, { type: 'expense', amount: '1000', category: 'Д26', day: 26 }, { now: 3, id: 'd26' }).data;
  d = F.addPlan(d, { type: 'expense', amount: '1000', category: 'Без дня' }, { now: 4, id: 'none' }).data;
  // период 2026-12 (25.12–24.01): даты 2027-01-05, 2027-01-20, 2026-12-26 → 26, 5, 20, без дня
  const s = F.planStatus(d, { mode: 'month', anchor: '2026-12-30' });
  assert.deepEqual(s.items.map((x) => x.id), ['d26', 'd5', 'd20', 'none']);
  const sJan = F.planStatus(d, { mode: 'month', anchor: '2027-01-25' });
  // период 2027-01 (25.01–24.02): 26 → 2027-01-26, 5 → 2027-02-05, 20 → 2027-02-20
  assert.deepEqual(sJan.items.map((x) => x.id), ['d26', 'd5', 'd20', 'none']);
  // planDateInMonth: невалидный день — пустая строка
  assert.equal(F.planDateInMonth('2026-12', 0, 1), '');
  assert.equal(F.planDateInMonth('2026-12', 32, 1), '');
  assert.equal(F.planDateInMonth('2026-12', true, 1), '');
  assert.equal(F.planDateInMonth('2026-12', [5], 1), '');
  assert.equal(F.planDateInMonth('2026-12', 5.5, 1), '');
  assert.equal(F.planDateInMonth('2026-12', 5, 25), '2027-01-05');
  // невалидный doneKey: buildPlan — ошибка, normalizePlan отбрасывает пару done+doneKey
  assert.equal(F.addPlan(d, { type: 'expense', amount: '100', category: 'X', done: true, doneKey: '2026-13' }, { now: 5 }).error, 'doneKey');
  assert.equal(F.addPlan(d, { type: 'expense', amount: '100', category: 'X', done: true, doneKey: 'плохо' }, { now: 6 }).error, 'doneKey');
  const norm = F.normalizeData({ app: 'fintech', version: 1, transactions: [], plans: [
    { id: 'bad', type: 'expense', amount: 100, category: 'X', monthly: true, month: '', done: true, doneKey: 'плохо' },
    { id: 'legacy', type: 'expense', amount: 100, category: 'X', monthly: true, month: '', done: true },
    { id: 'ok', type: 'expense', amount: 100, category: 'X', monthly: true, month: '', done: true, doneKey: '2026-12' }
  ] });
  assert.equal(norm.plans.find((p) => p.id === 'bad').done, undefined);
  assert.equal(norm.plans.find((p) => p.id === 'bad').doneKey, undefined);
  assert.equal(norm.plans.find((p) => p.id === 'legacy').done, true);
  assert.equal(norm.plans.find((p) => p.id === 'ok').doneKey, '2026-12');
  // старая отметка без doneKey: не резервирует и не напоминает в любом периоде
  const old = F.addPlan(F.emptyData(), { type: 'expense', amount: '10 000', category: 'X', day: 5 }, { now: 7, id: 'old' }).data;
  const oldDone = F.editPlan(old, 'old', { done: true }, { now: 8 }).data;
  assert.equal(F.freeMoney(oldDone, '2026-12-10', { mode: 'month', anchor: '2026-12-10' }).plannedExpense, 0);
  assert.equal(F.reminderEvents(oldDone, '2026-12-01', { days: 60 }).filter((e) => e.kind === 'plan').length, 0);
  // planDoneInPeriod экспортируется и работает
  assert.equal(F.planDoneInPeriod({ done: true, doneKey: '2026-12' }, '2026-12'), true);
  assert.equal(F.planDoneInPeriod({ done: true, doneKey: '2026-12' }, '2027-01'), false);
  assert.equal(F.planDoneInPeriod({ done: true }, '2027-01'), true);
});

test('smoke 0.7.39: отметка по просматриваемому периоду, операция из плана, сортировка, доки', () => {
  const base = new URL('./', import.meta.url);
  const read = (rel) => readFileSync(new URL(rel, base), 'utf8');
  const app = read('app.js'), model = read('model.js'), readme = read('README.md'), dev = read('DEVELOPMENT.md');
  const fnBody = (src, name) => {
    const start = src.indexOf('function ' + name + '(');
    if (start === -1) return '';
    let end = src.length;
    const n1 = src.indexOf('\n  function ', start + 10);
    const n2 = src.indexOf('\n  async function ', start + 10);
    if (n1 !== -1) end = Math.min(end, n1);
    if (n2 !== -1) end = Math.min(end, n2);
    return src.slice(start, end);
  };
  assert.ok(model.includes('function togglePlanDone(') && model.includes('function planDoneInPeriod(') && model.includes('togglePlanDone, planDonePatch, planStatus, planDateInMonth, planDoneInPeriod'), 'модель: togglePlanDone/planDoneInPeriod');
  assert.ok(fnBody(app, 'togglePlanDone').includes('M.togglePlanDone(state.data, id, state.view, { now: Date.now() })'), 'UI: переключение через модель по state.view');
  const post = fnBody(app, 'openPlanPostDialog');
  assert.ok(post.includes('const viewKey = (M.planStatus(state.data, state.view) || {}).key || curKey;') && post.includes('pl.monthly ? viewKey : pl.month'), 'операция из плана: просматриваемый период');
  assert.ok(model.includes('const posOf = function (pl) { return pl.day ? planDateInMonth(key, pl.day, ms) : \'\'; };'), 'сортировка по дате дня в периоде');
  const flat = readme.replace(/\s+/g, ' ');
  assert.ok(flat.includes('по дате дня в периоде (с учётом начала месяца') && flat.includes('Старые отметки без периода остаются выполненными'), 'README: сортировка и старая отметка');
  assert.ok(dev.includes('## Версия 0.7.39'), 'DEVELOPMENT: раздел 0.7.39');
});

// ============================ 0.7.40: строгий done на входе, шаблон с несуществующим счётом ============================

test('0.7.40: done только boolean, шаблон с несуществующим счётом, остаток выполненного плана', () => {
  let d = F.emptyData();
  d = F.addAccount(d, { name: 'Карта', kind: 'card', initial: '100 000' }, { now: 1, id: 'card' }).data;
  // done строкой 'true' / числом / объектом — не отметка
  let r = F.addPlan(d, { type: 'expense', amount: '100', category: 'X', done: 'true' }, { now: 2, id: 's1' });
  assert.equal(r.ok, true);
  assert.equal(r.plan.done, undefined);
  r = F.addPlan(d, { type: 'expense', amount: '100', category: 'X', done: 1 }, { now: 3, id: 's2' });
  assert.equal(r.ok, true);
  assert.equal(r.plan.done, undefined);
  r = F.addPlan(d, { type: 'expense', amount: '100', category: 'X', done: true, doneKey: '2026-12' }, { now: 4, id: 's3' });
  assert.equal(r.plan.done, true);
  assert.equal(r.plan.doneKey, '2026-12');
  // editPlan: строка 'true' снимает отметку, boolean ставит
  let e = F.editPlan(r.data, 's3', { done: 'true' }, { now: 5 });
  assert.equal(e.ok, true);
  assert.equal(e.plan.done, undefined);
  e = F.editPlan(r.data, 's3', { done: true, doneKey: '2026-12' }, { now: 6 });
  assert.equal(e.ok, true);
  assert.equal(e.plan.done, true);
  // addTemplate с несуществующим счётом — ошибка account
  assert.equal(F.addTemplate(d, { type: 'expense', amount: '100', category: 'X', accountId: 'ghost' }, { now: 7 }).error, 'account');
  // нормализация старого бэкапа: несуществующий счёт шаблона сбрасывается на «Основной»
  const norm = F.normalizeData({ app: 'fintech', version: 1, transactions: [], templates: [
    { id: 't', type: 'expense', amount: 100, category: 'X', accountId: 'ghost', createdAt: 1 }
  ] });
  assert.equal(norm.templates.length, 1);
  assert.equal(norm.templates[0].accountId, undefined);
  // остаток «выполненного» плана: ручная отметка не влияет на остаток (план − факт)
  let p = F.addPlan(d, { type: 'expense', amount: '1000', category: 'X', done: true, doneKey: '2026-12' }, { now: 8, id: 'p1' }).data;
  p = F.addTransaction(p, { type: 'expense', amount: '300', category: 'X', date: '2026-12-05', accountId: 'card' }, { now: 9, id: 'tx1' }).data;
  const st = F.planStatus(p, { mode: 'month', anchor: '2026-12-10' });
  assert.equal(st.items[0].actual, 30000);
  assert.equal(st.items[0].done, true);
  assert.equal(st.items[0].amount - st.items[0].actual, 70000);
});

test('smoke 0.7.40: строгий done, счёт шаблона, доки, версии', () => {
  const base = new URL('./', import.meta.url);
  const read = (rel) => readFileSync(new URL(rel, base), 'utf8');
  const model = read('model.js'), readme = read('README.md'), dev = read('DEVELOPMENT.md');
  assert.ok(model.includes('const done = input.done === true;') && model.includes("done: patch.done !== undefined ? (patch.done === true) : !!prev.done"), 'модель: строгий done');
  assert.ok(model.includes("if (built.template.accountId && !acc) return { ok: false, error: 'account' };"), 'модель: шаблон с несуществующим счётом');
  const flat = readme.replace(/\s+/g, ' ');
  assert.ok(flat.includes('ручная отметка «выполнено» его не меняет'), 'README: остаток выполненного плана');
  assert.ok(dev.includes('ручная отметка «выполнено» остаток не меняет'), 'DEVELOPMENT: уточнение остатка');
  assert.ok(dev.includes('## Версия 0.7.40'), 'DEVELOPMENT: раздел 0.7.40');
});

// ============================ 0.7.41: правка плана в другом периоде сохраняет отметку ============================

test('0.7.41: planDonePatch — правка в другом периоде не сбрасывает чужую отметку', () => {
  const prev = { id: 'p1', done: true, doneKey: '2026-12' };
  // правка в ноябре (там пункт не выполнен — чекбокс снят и не менялся): отметка декабря остаётся
  const p1 = F.planDonePatch(prev, false, false, '2026-11');
  assert.equal(p1.done, true);
  assert.equal(p1.doneKey, '2026-12');
  let e = F.editPlan({ app: 'fintech', version: 1, transactions: [], plans: [{ id: 'p1', type: 'expense', amount: 100, category: 'X', monthly: true, month: '', done: true, doneKey: '2026-12' }] },
    'p1', Object.assign({ comment: 'Новый' }, p1), { now: 1 });
  assert.equal(e.ok, true);
  assert.equal(e.plan.comment, 'Новый');
  assert.equal(e.plan.done, true);
  assert.equal(e.plan.doneKey, '2026-12');
  // поставил отметку в ноябре — она ставится на ноябрь
  const p2 = F.planDonePatch(prev, false, true, '2026-11');
  assert.equal(p2.done, true);
  assert.equal(p2.doneKey, '2026-11');
  // снятие отметки в своём периоде (чекбокс был и остался снят — значит отметки этого периода нет)
  const p3 = F.planDonePatch(prev, true, false, '2026-12');
  assert.equal(p3.done, false);
  assert.equal(p3.doneKey, '');
  // правка в том же периоде без изменения отметки — сохраняется
  const p4 = F.planDonePatch(prev, true, true, '2026-12');
  assert.equal(p4.done, true);
  assert.equal(p4.doneKey, '2026-12');
  // старая отметка без периода: в другом периоде чекбокс снят → при сохранении остаётся legacy
  const legacy = { id: 'p2', done: true };
  const p5 = F.planDonePatch(legacy, true, true, '2026-12');
  assert.equal(p5.done, true);
  assert.equal(p5.doneKey, '');
  // новый план
  const p6 = F.planDonePatch(null, false, true, '2026-12');
  assert.equal(p6.done, true);
  assert.equal(p6.doneKey, '2026-12');
  const p7 = F.planDonePatch(null, false, false, '2026-12');
  assert.equal(p7.done, false);
  assert.equal(p7.doneKey, '');
});

test('smoke 0.7.41: сохранение плана не сбрасывает отметку другого периода; доки, версии', () => {
  const base = new URL('./', import.meta.url);
  const read = (rel) => readFileSync(new URL(rel, base), 'utf8');
  const app = read('app.js'), model = read('model.js'), readme = read('README.md'), dev = read('DEVELOPMENT.md');
  const fnBody = (src, name) => {
    const start = src.indexOf('function ' + name + '(');
    if (start === -1) return '';
    let end = src.length;
    const n1 = src.indexOf('\n  function ', start + 10);
    const n2 = src.indexOf('\n  async function ', start + 10);
    if (n1 !== -1) end = Math.min(end, n1);
    if (n2 !== -1) end = Math.min(end, n2);
    return src.slice(start, end);
  };
  assert.ok(model.includes('function planDonePatch(') && model.includes('planDonePatch, planStatus, planDateInMonth'))
  const save = fnBody(app, 'savePlan');
  assert.ok(save.includes('const donePatch = M.planDonePatch(prevPlan, wasDone, doneChecked, viewSt.key || \'\');') && save.includes('done: donePatch.done') && save.includes('doneKey: donePatch.doneKey'), 'savePlan: отметка через planDonePatch');
  const flat = readme.replace(/\s+/g, ' ');
  assert.ok(flat.includes('правка других полей пункта в другом периоде отметку не сбрасывает'), 'README: правка в другом периоде');
  assert.ok(dev.includes('## Версия 0.7.41'), 'DEVELOPMENT: раздел 0.7.41');
});

// ============================ 0.7.42: изоляция типа операции в факте плана и свободных деньгах ============================

test('0.7.42: факт плана и свободные деньги не смешивают доход и расход одной категории', () => {
  let d = F.addAccount(F.emptyData(), { name: 'Карта', kind: 'card', initial: '100 000' }, { now: 1, id: 'card' }).data;
  d = F.addPlan(d, { type: 'expense', amount: '5 000', category: 'Другое' }, { now: 2, id: 'pExp' }).data;
  d = F.addPlan(d, { type: 'income', amount: '3 000', category: 'Другое' }, { now: 3, id: 'pInc' }).data;
  d = F.addTransaction(d, { type: 'income', amount: '3 000', category: 'Другое', date: '2026-12-10', accountId: 'card' }, { now: 4, id: 'tInc' }).data;
  const st = F.planStatus(d, { mode: 'month', anchor: '2026-12-10' });
  const exp = st.items.find((x) => x.id === 'pExp');
  const inc = st.items.find((x) => x.id === 'pInc');
  // доход «Другое» не идёт в факт расходного плана «Другое» и наоборот
  assert.equal(exp.actual, 0);
  assert.equal(exp.share, 0);
  assert.equal(inc.actual, 300000);
  assert.equal(inc.share, 1);
  // свободные деньги: доход не покрывает расходный план той же категории
  const f = F.freeMoney(d, '2026-12-10', { mode: 'month', anchor: '2026-12-10' });
  assert.equal(f.plannedExpense, 500000);
  assert.equal(f.plannedIncome, 0);
  assert.equal(f.free, 10300000 - 500000);
  // после расхода «Другое» 2 000 → факт расходного плана 2 000, остаток плана 3 000
  const d2 = F.addTransaction(d, { type: 'expense', amount: '2 000', category: 'Другое', date: '2026-12-11', accountId: 'card' }, { now: 5, id: 'tExp' }).data;
  const st2 = F.planStatus(d2, { mode: 'month', anchor: '2026-12-10' });
  assert.equal(st2.items.find((x) => x.id === 'pExp').actual, 200000);
  assert.equal(st2.items.find((x) => x.id === 'pInc').actual, 300000);
  const f2 = F.freeMoney(d2, '2026-12-11', { mode: 'month', anchor: '2026-12-11' });
  assert.equal(f2.plannedExpense, 300000);
  assert.equal(f2.plannedIncome, 0);
});

test('smoke 0.7.42: фикстура уведомления без внутренних данных; доки, версии', () => {
  const base = new URL('./', import.meta.url);
  const read = (rel) => readFileSync(new URL(rel, base), 'utf8');
  const testSrc = read('model.test.mjs'), dev = read('DEVELOPMENT.md');
  assert.ok(!testSrc.includes('Dj' + 'inn') && !testSrc.includes('это пока ' + 'не операция'), 'в тестах нет имени ассистента и внутреннего текста');
  assert.ok(dev.includes('## Версия 0.7.42'), 'DEVELOPMENT: раздел 0.7.42');
});

// ============================ 0.7.43: будущие регулярные операции не покрывают план противоположного типа ============================

test('0.7.43: будущий регулярный доход и расход не покрывают план противоположного типа в свободных деньгах', () => {
  // расходный план + будущий регулярный доход той же категории:
  // доход идёт только в upcomingIncome, остаток расходного плана не уменьшает
  let d = F.addAccount(F.emptyData(), { name: 'Карта', kind: 'card', initial: '100 000' }, { now: 1, id: 'card' }).data;
  d = F.addPlan(d, { type: 'expense', amount: '5 000', category: 'Другое' }, { now: 2, id: 'pExp' }).data;
  d = F.addRecurring(d, { type: 'income', amount: '3 000', category: 'Другое', day: 20, accountId: 'card' }, { today: '2026-12-01', now: 3, id: 'rInc' }).data;
  const f = F.freeMoney(d, '2026-12-10', { mode: 'month', anchor: '2026-12-10' });
  assert.equal(f.upcomingIncome, 300000);
  assert.equal(f.plannedExpense, 500000);
  assert.equal(f.plannedIncome, 0);
  assert.equal(f.free, 10000000 + 300000 - 500000);
  // обратная сторона: будущий регулярный расход не покрывает доходный план
  let e = F.addAccount(F.emptyData(), { name: 'Карта', kind: 'card', initial: '100 000' }, { now: 4, id: 'card' }).data;
  e = F.addPlan(e, { type: 'income', amount: '5 000', category: 'Другое' }, { now: 5, id: 'pInc' }).data;
  e = F.addRecurring(e, { type: 'expense', amount: '3 000', category: 'Другое', day: 20, accountId: 'card' }, { today: '2026-12-01', now: 6, id: 'rExp' }).data;
  const f2 = F.freeMoney(e, '2026-12-10', { mode: 'month', anchor: '2026-12-10' });
  assert.equal(f2.upcomingExpense, 300000);
  assert.equal(f2.plannedIncome, 500000);
  assert.equal(f2.plannedExpense, 0);
  assert.equal(f2.free, 10000000 - 300000 + 500000);
});

test('smoke 0.7.43: доки, версии', () => {
  const base = new URL('./', import.meta.url);
  const read = (rel) => readFileSync(new URL(rel, base), 'utf8');
  const dev = read('DEVELOPMENT.md');
  assert.ok(dev.includes('## Версия 0.7.43'), 'DEVELOPMENT: раздел 0.7.43');
});

// ============================ 0.7.44: переводы банка глагольными формами ============================

test('0.7.44: переводы глагольными формами — направление, сумма, банки', () => {
  const ts = new Date(2026, 11, 30, 12, 0, 0).getTime();
  const parse = (pkg, title, text) => F.parseBankNotification({ pkg: pkg, title: title, text: text, ts: ts, id: 'x' }, { now: ts });
  const SBER = ['ru.sberbankmobile', 'СберБанк Онлайн'];
  const TBANK = ['ru.tinkoff.mbandroid', 'Т-Банк'];
  const check = (pkgTitle, text, type, kop) => {
    const p = parse(pkgTitle[0], pkgTitle[1], text);
    assert.equal(p.ok, true, text);
    assert.equal(p.item.type, type, text);
    assert.equal(p.item.amountKopecks, kop, text);
  };
  // исходящие: «вы …» — расход
  check(SBER, 'Вы перевели 5 000,00 ₽ Анне С. Баланс: 12 300,00 ₽', 'expense', 500000);
  check(SBER, 'Выполнен перевод 5 000,00 ₽. Получатель: Анна С.', 'expense', 500000);
  check(SBER, 'Вы перечислили 4 000 ₽', 'expense', 400000);
  check(SBER, 'Вы отправили 2 000 ₽ по СБП', 'expense', 200000);
  // входящие: «вам …» / «поступил» / «зачисление перевода» — доход, а не расход
  check(SBER, 'Анна С. перевела вам 5 000,00 ₽', 'income', 500000);
  check(SBER, 'Вам перевели 5 000,00 ₽ от Анны С.', 'income', 500000);
  check(SBER, 'Поступил перевод 5 000,00 ₽ от Анны С.', 'income', 500000);
  check(SBER, 'Зачисление перевода 5 000,00 ₽ на счёт', 'income', 500000);
  check(SBER, 'Вам перечислено 4 000 ₽', 'income', 400000);
  check(SBER, 'Вам отправили 2 000 ₽', 'income', 200000);
  // Т-Банк, Альфа, ВТБ
  check(TBANK, 'Зачисление 5 000 ₽. Перевод по СБП от Анны С.', 'income', 500000);
  check(TBANK, 'Перевод по СБП 3 000 ₽ выполнен', 'expense', 300000);
  check(TBANK, 'Анна С. перевела вам 3 000 ₽ по СБП', 'income', 300000);
  check(['ru.alfabank.mobile.alfa', 'Альфа-Банк'], 'Поступление 7 500 ₽. Перевод от ...1234', 'income', 750000);
  check(['ru.vtb24.mobilebank.android', 'ВТБ Онлайн'], 'Списание 2 500 ₽. Перевод по СБП', 'expense', 250000);
  // кандидаты собираются из живых уведомлений, СБПэй/Mir Pay по-прежнему не источники
  const found = F.collectBankCandidates([
    { pkg: SBER[0], title: SBER[1], text: 'Анна С. перевела вам 5 000,00 ₽', ts: ts, id: 'n1' },
    { pkg: 'ru.nspk.sbp', title: 'СБПэй', text: 'Перевод по СБП 3 000 ₽ выполнен', ts: ts, id: 'n2' }
  ], [], { now: ts });
  assert.equal(found.length, 1);
  assert.equal(found[0].type, 'income');
  assert.equal(found[0].amountKopecks, 500000);
});

test('smoke 0.7.44: периодический забор, диагностика, Java-фильтр; доки, версии', () => {
  const base = new URL('./', import.meta.url);
  const read = (rel) => readFileSync(new URL(rel, base), 'utf8');
  const app = read('app.js'), java = read('android/src/ru/pigibabay/fintech/BankNotificationService.java'), dev = read('DEVELOPMENT.md');
  assert.ok(app.includes('setInterval(function () { if (!document.hidden) pullBankNotifications(); }, 45000)'), 'app: периодический забор уведомлений');
  assert.ok(app.includes('bankNotesDiagText') && app.includes('bankUnparsedNotes') && app.includes('bankNotesUnparsed'), 'app: диагностика и нераспознанные уведомления');
  assert.ok(java.includes('перев|перечисл|отправ') && java.includes('поступ'), 'Java: глагольные формы перевода в фильтре');
  assert.ok(dev.includes('## Версия 0.7.44'), 'DEVELOPMENT: раздел 0.7.44');
});

// ============================ 0.7.45: понятная сводка в диалоге уведомлений банка ============================

test('smoke 0.7.45: сводка «принято / обработано / необработанных / не распознано» в диалоге уведомлений', () => {
  const base = new URL('./', import.meta.url);
  const read = (rel) => readFileSync(new URL(rel, base), 'utf8');
  const app = read('app.js'), dev = read('DEVELOPMENT.md');
  assert.ok(app.includes('function bankNotesCounts()') && app.includes('const c = bankNotesCounts();'), 'app: bankNotesCounts');
  assert.ok(app.includes("'Принято уведомлений: ' + num(info.seen) + ' · банковских операций: ' + c.saved"), 'app: счётчики в сводке');
  assert.ok(app.includes("' · обработано: ' + c.done + ' · необработанных: ' + rest"), 'app: обработано/необработанных');
  assert.ok(app.includes("' (ждут проверки: ' + c.pending + ' · не распознано: ' + c.unparsed + ' · отброшено: ' + c.skipped"), 'app: расшифровка необработанных');
  assert.ok(app.includes('if (!M.isBankNotificationSource(raw, bankPackages)) { skipped += 1; return; }'), 'app: отброшенные считаются отдельно');
  assert.ok(app.includes('Новых операций из уведомлений нет — все распознанные уже обработаны'), 'app: понятный пустой текст');
  assert.ok(app.includes("'Доступ включён · новых нет' + (doneBank > 0 ? ' · обработано: ' + doneBank : '')"), 'app: подпись в «Данных»');
  assert.ok(dev.includes('## Версия 0.7.45'), 'DEVELOPMENT: раздел 0.7.45');
});

// ============================ 0.7.46: сворачиваемые группы в меню «Данные» ============================

test('smoke 0.7.46: меню «Данные» разбито на сворачиваемые группы, авто-бэкап одной строкой', () => {
  const base = new URL('./', import.meta.url);
  const read = (rel) => readFileSync(new URL(rel, base), 'utf8');
  const html = read('index.html'), app = read('app.js'), css = read('styles.css'), dev = read('DEVELOPMENT.md');
  // 5 групп с заголовками
  const groups = ['backup', 'import', 'settings', 'reminders', 'app'];
  groups.forEach((g) => assert.ok(html.includes('data-group="' + g + '"'), 'группа ' + g));
  ['Бэкап и перенос', 'Импорт выписок', 'Настройки', 'Напоминания', 'Приложение'].forEach((t) => {
    assert.ok(html.includes('<span class="data-group-title">' + t + '</span>'), 'заголовок ' + t);
  });
  // все пункты на месте внутри групп
  const items = ['exportBtn', 'exportCsvBtn', 'importBtn', 'dataProfilesBtn', 'autoBackupBtn', 'autoBackupOffBtn',
    'importCsvBtn', 'dataCsvHelpBtn', 'dataBankNotesBtn', 'dataImportFolderBtn', 'settingsBtn', 'dataDisplayCurrencyBtn',
    'dataRatesBtn', 'dataTemplatesBtn', 'dataDebtRemindersBtn', 'dataUpdateBtn', 'clearBtn'];
  items.forEach((id) => assert.ok(html.includes('id="' + id + '"'), 'пункт ' + id));
  // разметка группы и авто-бэкапа
  assert.ok(html.includes('class="data-group-head"') && html.includes('class="data-group-body"'), 'разметка группы');
  assert.ok(html.includes('id="autoBackupRow"') && html.includes('class="data-btn danger data-btn-icon" id="autoBackupOffBtn"'), 'авто-бэкап одной строкой');
  // логика аккордеона
  assert.ok(app.includes("const DATA_GROUPS_KEY = 'fintech.datagroups.v1'") && app.includes('const DATA_GROUPS_DEFAULT = { backup: true, import: false, settings: false, reminders: false, app: false }'), 'app: состояние групп');
  assert.ok(app.includes('function applyDataGroups()') && app.includes('M.dataGroupHasVisible(flags)'), 'app: пустые группы скрываются');
  assert.ok(app.includes('M.normalizeDataGroups(safeGetJson(DATA_GROUPS_KEY, null), DATA_GROUPS_DEFAULT)'), 'app: состояние групп через модель');
  assert.ok(app.includes("(ANDROID_BRIDGE && bankCandidates.length > 0) ? 'новых: ' + bankCandidates.length"), 'app: метка «новых» в группе импорта');
  assert.ok((app.match(/applyDataGroups\(\);/g) || []).length >= 2, 'app: вызовы applyDataGroups (toggle + updateDataDialog)');
  assert.ok(app.includes('const row = $(\'autoBackupRow\');') && app.includes('if (row) row.hidden = false;'), 'app: авто-бэкап в строке');
  assert.ok(app.includes("document.querySelectorAll('#dataDialog .data-group-head')"), 'app: обработчики заголовков');
  // стили
  assert.ok(css.includes('.data-group-head') && css.includes('.data-group.is-open > .data-group-head .data-group-caret') && css.includes('.data-btn-icon'), 'css: группы');
  assert.ok(dev.includes('## Версия 0.7.46'), 'DEVELOPMENT: раздел 0.7.46');
});

// ============================ 0.7.47: календарь плана на месяц ============================

test('smoke 0.7.47: календарный вид плана — переключатель, сетка, выбранный день, стили', () => {
  const base = new URL('./', import.meta.url);
  const read = (rel) => readFileSync(new URL(rel, base), 'utf8');
  const html = read('index.html'), app = read('app.js'), css = read('styles.css'), readme = read('README.md'), dev = read('DEVELOPMENT.md');
  ['planViewSeg', 'planCalendar', 'planCalHead', 'planCalGrid', 'planCalNoDay', 'planCalDay'].forEach((id) => {
    assert.ok(html.includes('id="' + id + '"'), 'разметка: ' + id);
  });
  assert.ok(html.includes('data-pv="list"') && html.includes('data-pv="calendar"') && html.includes('>Календарь</button>'), 'переключатель Список/Календарь');
  assert.ok(app.includes("const PLAN_VIEW_KEY = 'fintech.planview.v1'") && app.includes("planView = st.getItem(PLAN_VIEW_KEY) === 'calendar' ? 'calendar' : 'list'"), 'app: вид запоминается');
  const fn = app.slice(app.indexOf('function renderPlanCalendar('), app.indexOf('function renderPlans()'));
  assert.ok(fn.length > 500, 'app: renderPlanCalendar');
  ['M.planCalendarLayout(period, status.items, ms)', 'M.planCalendarSelected(layout, today, planCalSelected)', "['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс']", 'Без дня месяца: ', 'На этот день планов нет.', 'is-selected', 'plan-cal-dot'].forEach((s) => {
    assert.ok(fn.includes(s), 'renderPlanCalendar: ' + s);
  });
  assert.ok(app.includes('renderPlanCalendar(status);'), 'renderPlans вызывает календарь');
  assert.ok(app.includes("$('planViewSeg').addEventListener('click'") && app.includes("$('planCalGrid').addEventListener('click'"), 'обработчики календаря');
  assert.ok(css.includes('.plan-cal-grid') && css.includes('.plan-cal-cell.is-selected') && css.includes('.plan-cal-day-row'), 'css: календарь');
  const flat = readme.replace(/\s+/g, ' ');
  assert.ok(flat.includes('Список / Календарь') && flat.includes('Календарь'), 'README: календарь плана');
  assert.ok(dev.includes('## Версия 0.7.47'), 'DEVELOPMENT: раздел 0.7.47');
});

// ============================ 0.7.48: очистка сохранённых уведомлений банка ============================

test('smoke 0.7.48: кнопка «Очистить сохранённые уведомления» и нативный метод очистки', () => {
  const base = new URL('./', import.meta.url);
  const read = (rel) => readFileSync(new URL(rel, base), 'utf8');
  const html = read('index.html'), app = read('app.js'), css = read('styles.css'), readme = read('README.md'), dev = read('DEVELOPMENT.md');
  const java = read('android/src/ru/pigibabay/fintech/BankNotificationService.java');
  const act = read('android/src/ru/pigibabay/fintech/MainActivity.java');
  assert.ok(html.includes('id="bankNotesClearBtn"') && html.includes('Очистить сохранённые уведомления'), 'разметка: кнопка очистки');
  assert.ok(app.includes('function clearBankNotes()') && app.includes("$('bankNotesClearBtn').addEventListener('click', clearBankNotes);"), 'app: clearBankNotes и обработчик');
  assert.ok(app.includes("typeof window.FinTechAndroid.clearBankNotifications === 'function'") && app.includes("toast('Сохранённые уведомления очищены')"), 'app: вызов нативного метода и тост');
  const fn = app.slice(app.indexOf('function clearBankNotes()'), app.indexOf('function processSharedPayload('));
  ['window.confirm(', 'bankCandidates = [];', 'bankProcessed = [];', 'safeSetJson(M.BANK_PROCESSED_KEY, bankProcessed)', 'renderBankNotesDialog()'].forEach((s) => {
    assert.ok(fn.includes(s), 'clearBankNotes: ' + s);
  });
  assert.ok(app.includes('const clearBtn = $(\'bankNotesClearBtn\');') && app.includes('clearBtn.hidden = !bankClearState(ANDROID_BRIDGE ? bankNotesCounts() : { saved: 0 }).visible'), 'app: видимость кнопки');
  assert.ok(java.includes('public static boolean clearNotes(Context ctx)') && java.includes('synchronized (BankNotificationService.class)') && java.includes('return sp.edit().putString(KEY, "[]").commit();'), 'java: clearNotes под синхронизацией');
  assert.ok(act.includes('public boolean clearBankNotifications()') && act.includes('return BankNotificationService.clearNotes(MainActivity.this);'), 'java: метод моста');
  assert.ok(css.includes('.bank-notes-clear-row'), 'css: строка очистки');
  const flat = readme.replace(/\s+/g, ' ');
  assert.ok(flat.includes('Очистить сохранённые уведомления'), 'README: очистка уведомлений');
  assert.ok(dev.includes('## Версия 0.7.48'), 'DEVELOPMENT: раздел 0.7.48');
});

// ============================ 0.7.49: чистая логика 0.7.46–0.7.48 в модели ============================

test('0.7.49: normalizeDataGroups и dataGroupHasVisible', () => {
  const def = { backup: true, import: false, settings: false, reminders: false, app: false };
  assert.deepEqual(F.normalizeDataGroups(null, def), def);
  assert.deepEqual(F.normalizeDataGroups({ import: true, settings: false }, def), { backup: true, import: true, settings: false, reminders: false, app: false });
  // только булевы значения известных ключей, остальное — дефолты
  assert.deepEqual(F.normalizeDataGroups({ backup: 'no', import: 1, app: true, unknown: true }, def), { backup: true, import: false, settings: false, reminders: false, app: true });
  assert.deepEqual(F.normalizeDataGroups([true, false], def), def);
  assert.deepEqual(F.normalizeDataGroups({}, null), {});
  // видимость группы по флагам «кнопка скрыта»
  assert.equal(F.dataGroupHasVisible([false]), true);
  assert.equal(F.dataGroupHasVisible([true, false]), true);
  assert.equal(F.dataGroupHasVisible([true, true]), false);
  assert.equal(F.dataGroupHasVisible([]), false);
  assert.equal(F.dataGroupHasVisible(null), false);
});

test('0.7.49: planCalendarLayout — недели с понедельника, дни периода, пункты по датам и без дня', () => {
  const period = F.getPeriod({ mode: 'month', anchor: '2026-12-10' }, 1);
  assert.equal(period.start, '2026-12-01');
  assert.equal(period.end, '2026-12-31');
  const items = [
    { id: 'a', type: 'expense', category: 'Жильё', amount: 1500000, day: 30, done: false },
    { id: 'b', type: 'income', category: 'Зарплата', amount: 5000000, day: 5, done: true },
    { id: 'c', type: 'expense', category: 'Прочее', amount: 100000, day: 0 },
    { id: 'd', type: 'expense', category: 'Связь', amount: 50000, day: 31 }
  ];
  const lay = F.planCalendarLayout(period, items, 1);
  // 1 декабря 2026 — вторник → 1 пустая клетка
  assert.equal(lay.blanks, 1);
  assert.equal(lay.days.length, 31);
  assert.equal(lay.days[0].date, '2026-12-01');
  assert.equal(lay.days[0].dayNum, 1);
  assert.equal(lay.days[0].weekday, 1);
  assert.equal(lay.days[30].date, '2026-12-31');
  assert.equal(lay.days[30].weekday, 3);
  assert.deepEqual(lay.days[29].items.map((p) => p.id), ['a']);
  assert.deepEqual(lay.days[4].items.map((p) => p.id), ['b']);
  assert.deepEqual(lay.days[30].items.map((p) => p.id), ['d']);
  assert.deepEqual(lay.noDay.map((p) => p.id), ['c']);
  // 6 декабря 2026 — воскресенье (weekday 6)
  assert.equal(lay.days[5].weekday, 6);
  // пустой/битый период
  assert.deepEqual(F.planCalendarLayout(null, items, 1), { blanks: 0, days: [], noDay: [] });
  assert.deepEqual(F.planCalendarLayout({ start: '2026-12-31', end: '2026-12-01' }, items, 1), { blanks: 0, days: [], noDay: [] });
  // начало месяца с 25-го: период 25.11–24.12; день 5 → 5 дек, день 24 → 24 дек, день 26 → 26 ноя
  const p25 = F.getPeriod({ mode: 'month', anchor: '2026-12-10' }, 25);
  assert.equal(p25.start, '2026-11-25');
  assert.equal(p25.end, '2026-12-24');
  const l25 = F.planCalendarLayout(p25, [
    { id: 'x', day: 5 }, { id: 'y', day: 24 }, { id: 'z', day: 26 }, { id: 'w', day: 0 }
  ], 25);
  assert.equal(l25.days.length, 30);
  assert.equal(l25.blanks, 2); // 25.11.2026 — среда
  assert.equal(l25.days[0].date, '2026-11-25');
  assert.ok(l25.days.some((d) => d.date === '2026-12-05' && d.items.length === 1 && d.items[0].id === 'x'));
  assert.ok(l25.days.some((d) => d.date === '2026-12-24' && d.items.length === 1 && d.items[0].id === 'y'));
  assert.ok(l25.days.some((d) => d.date === '2026-11-26' && d.items.length === 1 && d.items[0].id === 'z'));
  assert.deepEqual(l25.noDay.map((p) => p.id), ['w']);
  // мусорные пункты не ломают раскладку
  const layBad = F.planCalendarLayout(period, [null, 'x', { id: 'k' }], 1);
  assert.equal(layBad.days.length, 31);
  assert.deepEqual(layBad.noDay.map((p) => p.id), ['k']);
});

test('0.7.49: planCalendarSelected — прежний выбор, сегодня или первый день', () => {
  const period = F.getPeriod({ mode: 'month', anchor: '2026-12-10' }, 1);
  const lay = F.planCalendarLayout(period, [], 1);
  assert.equal(F.planCalendarSelected(lay, '2026-12-30', '2026-12-05'), '2026-12-05');
  assert.equal(F.planCalendarSelected(lay, '2026-12-30', '2026-11-01'), '2026-12-30');
  assert.equal(F.planCalendarSelected(lay, '2027-01-10', ''), '2026-12-01');
  assert.equal(F.planCalendarSelected(lay, '2026-12-30', null), '2026-12-30');
  assert.equal(F.planCalendarSelected({ days: [] }, '2026-12-30', '2026-12-05'), '');
  assert.equal(F.planCalendarSelected(null, '2026-12-30', ''), '');
});

test('0.7.49: bankClearAvailability и bankClearConfirmText', () => {
  assert.deepEqual(F.bankClearAvailability({ android: false, native: true, saved: 3, candidates: 1, processed: 2 }), { visible: false, able: false });
  assert.deepEqual(F.bankClearAvailability({ android: true, native: false, saved: 1, candidates: 0, processed: 0 }), { visible: true, able: false });
  assert.deepEqual(F.bankClearAvailability({ android: true, native: true, saved: 0, candidates: 0, processed: 0 }), { visible: false, able: true });
  assert.deepEqual(F.bankClearAvailability({ android: true, native: true, saved: 0, candidates: 1, processed: 0 }), { visible: true, able: true });
  assert.deepEqual(F.bankClearAvailability({ android: true, native: true, saved: 0, candidates: 0, processed: 1 }), { visible: true, able: true });
  assert.deepEqual(F.bankClearAvailability(null), { visible: false, able: false });
  assert.equal(F.bankClearConfirmText(4, 0), 'Очистить сохранённые уведомления банка? В памяти службы: 4. Тексты уведомлений будут удалены с устройства.');
  assert.equal(F.bankClearConfirmText(4, 2), 'Очистить сохранённые уведомления банка? В памяти службы: 4, из них необработанных: 2 (они тоже будут убраны). Тексты уведомлений будут удалены с устройства.');
  assert.equal(F.bankClearConfirmText(0, 0), 'Очистить сохранённые уведомления банка? В памяти службы: 0. Тексты уведомлений будут удалены с устройства.');
});

test('smoke 0.7.49: правки по ревью — нативная очистка возвращает результат, доки', () => {
  const base = new URL('./', import.meta.url);
  const read = (rel) => readFileSync(new URL(rel, base), 'utf8');
  const app = read('app.js'), dev = read('DEVELOPMENT.md'), readme = read('README.md');
  assert.ok(app.includes("if (first === 'unavailable') { toast('Очистка недоступна: обновите приложение FinTech', 'error'); return; }") || app.includes("if (!bankClearState(c).able) {"), 'app: проверка нативного метода до сброса');
  assert.ok(app.includes('ok = window.FinTechAndroid.clearBankNotifications() !== false;') && app.includes("toast('Не удалось очистить сохранённые уведомления', 'error');"), 'app: сброс только при успехе');
  const fn = app.slice(app.indexOf('function clearBankNotes()'), app.indexOf('function processSharedPayload('));
  assert.ok(fn.indexOf('clearBankNotifications()') < fn.indexOf('bankProcessed = [];'), 'app: сброс журнала после нативного вызова');
  assert.ok(dev.includes('в «Данных» 17 пунктов в один столбец') && dev.includes('все 17 пунктов на'), 'DEVELOPMENT: 17 пунктов, не 16');
  assert.ok(dev.includes('## Версия 0.7.49'), 'DEVELOPMENT: раздел 0.7.49');
  assert.ok(readme.replace(/\s+/g, ' ').includes('сворачиваем'), 'README: сворачиваемые разделы «Данных»');
});

// ============================ 0.7.50: «+ Добавить» на выбранный день в календаре плана ============================

test('smoke 0.7.50: кнопка «+ Добавить» в выбранном дне календаря плана', () => {
  const base = new URL('./', import.meta.url);
  const read = (rel) => readFileSync(new URL(rel, base), 'utf8');
  const app = read('app.js'), css = read('styles.css'), readme = read('README.md'), dev = read('DEVELOPMENT.md');
  assert.ok(app.includes('function openPlanDialog(id, prefill)'), 'openPlanDialog с предзаполнением');
  assert.ok(app.includes("const pf = (!pl && prefill && typeof prefill === 'object') ? prefill : {};"), 'pf из prefill');
  assert.ok(app.includes('state.planMonth = (pl && !pl.monthly) ? pl.month : (pf.month || M.planStatus(state.data, state.view).key);'), 'месяц периода в план');
  assert.ok(app.includes('const pfDay = (Number.isInteger(pf.day) && pf.day >= 1 && pf.day <= 31) ? pf.day : 0;'), 'проверка дня 1..31');
  assert.ok(app.includes("(pl && pl.day) ? String(pl.day) : (pfDay ? String(pfDay) : '')"), 'подстановка дня в форму');
  const fn = app.slice(app.indexOf('function renderPlanCalendar('), app.indexOf('function renderPlans()'));
  ['plan-cal-day-head', "addBtn.className = 'link-btn plan-cal-day-add';", "addBtn.textContent = '+ Добавить';", 'dayEl.dataset.date = sel;'].forEach((s) => {
    assert.ok(fn.includes(s), 'renderPlanCalendar: ' + s);
  });
  assert.ok(app.includes("$('planCalDay').addEventListener('click'") && app.includes('const pf = M.planPrefillFromDate(sel, key);') && app.includes('openPlanDialog(null, { day: pf.day, month: pf.month });'), 'обработчик «+ Добавить»');
  assert.ok(css.includes('.plan-cal-day-head') && css.includes('.plan-cal-day-add'), 'css: строка дня с кнопкой');
  const flat = readme.replace(/\s+/g, ' ');
  assert.ok(flat.includes('+ Добавить') && flat.includes('0.7.61'), 'README: кнопка дня в календаре');
  assert.ok(dev.includes('## Версия 0.7.50'), 'DEVELOPMENT: раздел 0.7.50');
});

// ============================ 0.7.51: отброшенные уведомления банка в диагностике ============================

test('0.7.51: bankNoteProblem — код причины, почему уведомление не стало операцией', () => {
  const ts = new Date(2026, 11, 30, 23, 0, 0).getTime();
  // пригодное уведомление — пустая строка
  assert.equal(F.bankNoteProblem({ pkg: 'com.idamob.tinkoff.android', title: '', text: 'Перевод на 10 ₽, счет RUB. Александр А.', ts }, { now: ts }), '');
  // источник не банковское приложение
  assert.equal(F.bankNoteProblem({ pkg: 'org.telegram.messenger', title: 'Чат', text: 'Оплата 500 ₽', ts }, { now: ts }), 'not_bank');
  assert.equal(F.bankNoteProblem({ pkg: 'ru.nspk.sbp', title: 'СБПэй', text: 'Перевод по СБП 3 000 ₽ выполнен', ts }, { now: ts }), 'not_bank');
  // ошибки разбора
  assert.equal(F.bankNoteProblem({ pkg: 'com.idamob.tinkoff.android', title: '', text: '5592 12 3456', ts }, { now: ts }), 'no_amount');
  assert.equal(F.bankNoteProblem({ pkg: 'com.idamob.tinkoff.android', title: '', text: '', ts }, { now: ts }), 'empty');
  assert.equal(F.bankNoteProblem(null), 'empty');
  assert.equal(F.bankNoteProblem('x'), 'empty');
  // «Баланс 100 ₽» — сумма есть, но это не операция
  assert.equal(F.bankNoteProblem({ pkg: 'sber', title: 'СберБанк', text: 'Баланс 100 ₽', ts }, { now: ts }), 'not_operation');
});

test('smoke 0.7.51: в диагностике видно и «отброшенные» уведомления с причиной', () => {
  const base = new URL('./', import.meta.url);
  const read = (rel) => readFileSync(new URL(rel, base), 'utf8');
  const app = read('app.js'), dev = read('DEVELOPMENT.md');
  assert.ok(app.includes('M.bankUnparsedList(androidBankNotes(), bankProcessed, { now: Date.now(), limit: 10, extraPkgs: bankPackages })'), 'app: список причин через модель');
  assert.ok(app.includes("not_bank: 'источник не банковское приложение'"), 'app: текст причины not_bank');
  assert.ok(!app.includes('BANK_PARSE_ERROR_TEXT'), 'app: старый словарь убран');
  assert.ok(app.includes("'Сохранено службой, но не стало операцией (' + bad.total + '):'"), 'app: заголовок списка');
  assert.ok(dev.includes('## Версия 0.7.51'), 'DEVELOPMENT: раздел 0.7.51');
});

// ============================ 0.7.52: правки по ревью 0.7.49–0.7.51 ============================

test('0.7.52: planPrefillFromDate — день и месяц для формы плана из календаря', () => {
  assert.deepEqual(F.planPrefillFromDate('2026-12-05', '2026-12'), { day: 5, month: '2026-12' });
  assert.deepEqual(F.planPrefillFromDate('2026-12-31', '2026-11'), { day: 31, month: '2026-11' });
  assert.deepEqual(F.planPrefillFromDate('2026-11-25', 'bad'), { day: 25, month: '' });
  assert.deepEqual(F.planPrefillFromDate('2026-02-30', '2026-02'), { day: 0, month: '2026-02' });
  assert.deepEqual(F.planPrefillFromDate('', null), { day: 0, month: '' });
  assert.deepEqual(F.planPrefillFromDate(null, undefined), { day: 0, month: '' });
});

test('0.7.52: bankClearDecision — ветки очистки уведомлений банка', () => {
  assert.equal(F.bankClearDecision({ android: false, native: true }), 'skip');
  assert.equal(F.bankClearDecision({ android: true, native: false, confirmed: true, result: true }), 'unavailable');
  assert.equal(F.bankClearDecision({ android: true, native: true, confirmed: false, result: true }), 'cancelled');
  assert.equal(F.bankClearDecision({ android: true, native: true, confirmed: true, result: false }), 'failed');
  assert.equal(F.bankClearDecision({ android: true, native: true, confirmed: true, result: true, threw: true }), 'failed');
  assert.equal(F.bankClearDecision({ android: true, native: true, confirmed: true, result: true }), 'cleared');
  assert.equal(F.bankClearDecision({ android: true, native: true, confirmed: true }), 'cleared');
  assert.equal(F.bankClearDecision(null), 'skip');
});

test('0.7.52: bankUnparsedList — отброшенные и нераспознанные, без обработанных, total и лимит', () => {
  const ts = new Date(2026, 11, 30, 23, 0, 0).getTime();
  const notes = [
    { id: 'ok', pkg: 'com.idamob.tinkoff.android', title: '', text: 'Перевод на 10 ₽, счет RUB. Александр А.', ts },
    { id: 'tg', pkg: 'org.telegram.messenger', title: 'Чат', text: 'Оплата 500 ₽', ts },
    { id: 'tail', pkg: 'com.idamob.tinkoff.android', title: 'Т-Банк', text: '5592 12 3456', ts },
    { id: 'done', pkg: 'com.idamob.tinkoff.android', title: '', text: '5592 0000', ts },
    null, 'x'
  ];
  const res = F.bankUnparsedList(notes, ['done'], { now: ts });
  assert.equal(res.total, 2);
  assert.deepEqual(res.items.map((x) => x.id), ['tail', 'tg']);
  assert.equal(res.items[1].label, 'Чат: Оплата 500 ₽');
  assert.equal(res.items[1].reason, 'not_bank');
  assert.equal(res.items[0].label, 'Т-Банк: 5592 12 3456');
  assert.equal(res.items[0].reason, 'no_amount');
  const many = [];
  for (let i = 1; i <= 12; i++) many.push({ id: 'n' + i, pkg: 'org.telegram.messenger', title: '', text: 'x ' + i + ' ₽', ts });
  const r2 = F.bankUnparsedList(many, [], { now: ts, limit: 10 });
  assert.equal(r2.total, 12);
  assert.equal(r2.items.length, 10);
  assert.equal(r2.items[0].id, 'n12');
  assert.equal(r2.items[9].id, 'n3');
  assert.deepEqual(F.bankUnparsedList(null, null, null), { total: 0, items: [] });
});

test('smoke 0.7.52: правки по ревью — календарь при пустом плане, commit(), ранние выходы, заголовок', () => {
  const base = new URL('./', import.meta.url);
  const read = (rel) => readFileSync(new URL(rel, base), 'utf8');
  const app = read('app.js'), readme = read('README.md'), dev = read('DEVELOPMENT.md');
  const java = read('android/src/ru/pigibabay/fintech/BankNotificationService.java');
  // очистка: ранние выходы и порядок сброса
  assert.ok(app.includes("if (first === 'unavailable') { toast('Очистка недоступна: обновите приложение FinTech', 'error'); return; }"), 'app: ранний выход недоступной очистки');
  assert.ok(app.includes("const decision = M.bankClearDecision({ android: true, native: st.able, confirmed: true, result: ok, threw: threw });"), 'app: решение из модели');
  assert.ok(app.includes("if (decision !== 'cleared') { toast('Не удалось очистить сохранённые уведомления', 'error'); return; }"), 'app: ранний выход при сбое');
  const cfn = app.slice(app.indexOf('function clearBankNotes()'), app.indexOf('function processSharedPayload('));
  assert.ok(cfn.indexOf("decision !== 'cleared'") < cfn.indexOf('bankCandidates = [];') && cfn.indexOf('bankCandidates = [];') < cfn.indexOf('bankProcessed = [];'), 'app: сброс только после успешного решения');
  // календарь и «+ Добавить»
  assert.ok(app.includes("const cal = planView === 'calendar';") && app.includes("$('planEmpty').hidden = cal ? true : has;"), 'app: календарь и при пустом плане');
  assert.ok(app.includes('const pf = M.planPrefillFromDate(sel, key);') && app.includes('openPlanDialog(null, { day: pf.day, month: pf.month });'), 'app: prefill из модели');
  // видимость групп: флаги «скрыта» передаются как есть
  assert.ok(app.includes('flags.push(btns[j].hidden);'), 'app: флаги скрытости кнопок');
  // диагностика: список из модели, заголовок с total
  assert.ok(app.includes('bad.total === 0') && app.includes('bad.total > bad.items.length') && app.includes("'Сохранено службой, но не стало операцией (всего ' + bad.total + ', показаны последние ' + bad.items.length + '):'"), 'app: заголовок и список с total');
  // Java: commit(), не apply()
  const jStart = java.indexOf('public static boolean clearNotes');
  const jfn = java.slice(jStart, java.indexOf('@Override', jStart));
  assert.ok(jfn.includes('return sp.edit().putString(KEY, "[]").commit();') && !jfn.includes('.apply()'), 'java: commit() и его результат');
  assert.ok(readme.replace(/\s+/g, ' ').includes('Календарь доступен и тогда, когда пунктов ещё нет'), 'README: календарь при пустом плане');
  assert.ok(dev.includes('## Версия 0.7.52'), 'DEVELOPMENT: раздел 0.7.52');
});

// ============================ 0.7.53: закрепление связок app.js по контрольному ревью 0.7.52 ============================

test('smoke 0.7.53: связки очистки, списка и вида календаря в app.js закреплены точными строками', () => {
  const base = new URL('./', import.meta.url);
  const read = (rel) => readFileSync(new URL(rel, base), 'utf8');
  const app = read('app.js'), dev = read('DEVELOPMENT.md');
  const cfn = app.slice(app.indexOf('function clearBankNotes()'), app.indexOf('function processSharedPayload('));
  // решение о доступности получает настоящий st.able (не константу)
  assert.ok(cfn.includes('const first = M.bankClearDecision({ android: true, native: st.able });'), 'app: доступность из st.able');
  // отмена confirm — ранний выход (без очистки и сброса)
  assert.ok(cfn.includes('if (!window.confirm(M.bankClearConfirmText(c.saved, bankCandidates.length))) return;'), 'app: отмена confirm — выход');
  // строки диагностики: рисуются элементы bad.items, а не пустой список
  assert.ok(app.includes('if (bad.total > 0) {') && app.includes('bad.items.forEach(function (b) {'), 'app: строки диагностики рисуются из bad.items');
  // в календарном виде список скрыт
  const rfn = app.slice(app.indexOf('function renderPlanCalendar('), app.indexOf('function renderPlans()'));
  assert.ok(rfn.includes('wrap.hidden = !cal;') && rfn.includes('listBox.hidden = cal;'), 'app: список скрыт в календаре');
  assert.ok(dev.includes('## Версия 0.7.53'), 'DEVELOPMENT: раздел 0.7.53');
});

// ============================ 0.7.54: свои банковские приложения вручную ============================

test('0.7.54: свои банковские приложения — валидация, нормализация, фильтр источника', () => {
  assert.equal(F.validBankPackage('ru.myapp.lk'), true);
  assert.equal(F.validBankPackage(' Com.Example_Bank2 '), true);
  assert.equal(F.validBankPackage(''), false);
  assert.equal(F.validBankPackage('wallet'), false);
  assert.equal(F.validBankPackage('com..wallet'), false);
  assert.equal(F.validBankPackage('com.example.wallet!'), false);
  assert.equal(F.validBankPackage(null), false);
  assert.equal(F.validBankPackage('1com.example'), false);
  assert.equal(F.validBankPackage('a'.repeat(110) + '.wallet'), false);
  assert.deepEqual(F.normalizeBankPackages(['Com.Example.Wallet', 'com.example.wallet', 'bad', '', 'ru.other.app']), ['com.example.wallet', 'ru.other.app']);
  const many = [];
  for (let i = 0; i < 60; i++) many.push('com.x.app' + i);
  assert.equal(F.normalizeBankPackages(many).length, 50);
  assert.deepEqual(F.normalizeBankPackages(null), []);
  const ts = new Date(2026, 11, 31, 10, 0, 0).getTime();
  const raw = { pkg: 'ru.myapp.lk', title: 'Мой Сервис', text: 'Оплата 500 ₽ в кафе', ts };
  // без списка — не банковское; со списком — банковское (регистр не важен)
  assert.equal(F.isBankNotificationSource(raw), false);
  assert.equal(F.isBankNotificationSource(raw, ['ru.myapp.lk']), true);
  assert.equal(F.isBankNotificationSource(raw, ['RU.MYAPP.LK']), true);
  assert.equal(F.isBankNotificationSource(raw, ['ru.other.app']), false);
  // явно добавленный мессенджер пользователь принимает сам
  const tg = { pkg: 'org.telegram.messenger', title: 'Чат', text: 'Оплата 500 ₽', ts };
  assert.equal(F.isBankNotificationSource(tg), false);
  assert.equal(F.isBankNotificationSource(tg, ['org.telegram.messenger']), true);
  // кандидаты, причина и список нераспознанных учитывают extraPkgs
  const cands = F.collectBankCandidates([raw, tg], [], { now: ts, extraPkgs: ['ru.myapp.lk'] });
  assert.equal(cands.length, 1);
  assert.equal(cands[0].type, 'expense');
  assert.equal(cands[0].amountKopecks, 50000);
  assert.equal(F.bankNoteProblem(raw, { now: ts }), 'not_bank');
  assert.equal(F.bankNoteProblem(raw, { now: ts, extraPkgs: ['ru.myapp.lk'] }), '');
  assert.equal(F.bankUnparsedList([raw], [], { now: ts, extraPkgs: ['ru.myapp.lk'] }).total, 0);
  const un = F.bankUnparsedList([raw], [], { now: ts });
  assert.equal(un.total, 1);
  assert.equal(un.items[0].reason, 'not_bank');
});

test('smoke 0.7.54: блок «Свои банковские приложения» в диалоге уведомлений и нативная поддержка', () => {
  const base = new URL('./', import.meta.url);
  const read = (rel) => readFileSync(new URL(rel, base), 'utf8');
  const html = read('index.html'), app = read('app.js'), css = read('styles.css'), readme = read('README.md'), dev = read('DEVELOPMENT.md');
  const java = read('android/src/ru/pigibabay/fintech/BankNotificationService.java');
  const act = read('android/src/ru/pigibabay/fintech/MainActivity.java');
  ['bankPkgsBlock', 'bankPkgInput', 'bankPkgAddBtn', 'bankPkgList', 'bankPkgError'].forEach((id) => {
    assert.ok(html.includes('id="' + id + '"'), 'разметка: ' + id);
  });
  assert.ok(app.includes("const BANK_PKGS_KEY = 'fintech.banknotes.pkgs.v1'") && app.includes('M.normalizeBankPackages(safeGetJson(BANK_PKGS_KEY, []))'), 'app: список из настроек и normalize');
  assert.ok(app.includes('M.collectBankCandidates(notes, bankProcessed, { now: Date.now(), extraPkgs: bankPackages })'), 'app: кандидаты с extraPkgs');
  assert.ok(app.includes('M.bankUnparsedList(androidBankNotes(), bankProcessed, { now: Date.now(), limit: 10, extraPkgs: bankPackages })'), 'app: нераспознанные с extraPkgs');
  assert.ok(app.includes('M.isBankNotificationSource(raw, bankPackages)'), 'app: счётчики с extraPkgs');
  assert.ok(app.includes('window.FinTechAndroid.setBankPackages(bankPackages.join(\',\'))'), 'app: синхронизация в Android');
  ['function addBankPackage()', 'function removeBankPackage(pkg)', 'function renderBankPackages()', "$('bankPkgAddBtn').addEventListener('click', addBankPackage);", "$('bankPkgList').addEventListener('click'"].forEach((s) => {
    assert.ok(app.includes(s), 'app: ' + s);
  });
  assert.ok(app.includes('const raw = String(inp.value || \'\').trim().toLowerCase();'), 'app: пакет в нижнем регистре');
  assert.ok(java.includes('KEY_EXTRA_PKGS') && java.includes('public static String sanitizeExtraPkgs(String csv)') && java.includes('public static boolean setExtraPkgs(Context ctx, String csv)') && java.includes('public static String getExtraPkgs(Context ctx)'), 'java: свои пакеты в службе');
  assert.ok(java.includes('if (!extra && NON_BANK_PKG_RE.matcher(pkgLow).find()) return;') && java.includes('boolean bank = extra'), 'java: extra до фильтров');
  assert.ok(act.includes('public boolean setBankPackages(String csv)') && act.includes('public String getBankPackages()'), 'java: мост');
  assert.ok(css.includes('.bank-pkgs') && css.includes('.bank-pkg-chip'), 'css: блок и чипы');
  assert.ok(readme.replace(/\s+/g, ' ').includes('Свои банковские приложения'), 'README: свои приложения');
  assert.ok(dev.includes('## Версия 0.7.54'), 'DEVELOPMENT: раздел 0.7.54');
});

// ============================ 0.7.55: правки по QA 0.7.54 (перевёл, SHA-256 токеном, кандидаты) ============================

test('0.7.55: «перевёл» с ё разбирается в обе стороны; SHA-256 ищется по имени файла целиком', () => {
  const ts = new Date(2026, 11, 31, 10, 0, 0).getTime();
  const parse = (pkg, title, text) => F.parseBankNotification({ pkg: pkg, title: title, text: text, ts: ts, id: 'x' }, { now: ts });
  // «перевёл вам» — доход (ё)
  let p = parse('ru.sberbankmobile', 'СберБанк Онлайн', 'Пётр перевёл вам 3 000 ₽');
  assert.equal(p.ok, true);
  assert.equal(p.item.type, 'income');
  assert.equal(p.item.amountKopecks, 300000);
  // «перевёл» без «вам» — расход (ё)
  p = parse('ru.sberbankmobile', 'СберБанк Онлайн', 'Иван перевёл 2 000 ₽ Анне');
  assert.equal(p.ok, true);
  assert.equal(p.item.type, 'expense');
  assert.equal(p.item.amountKopecks, 200000);
  // варианты без ё работают как раньше
  p = parse('ru.sberbankmobile', 'СберБанк Онлайн', 'Пётр перевел вам 3 000 ₽');
  assert.equal(p.ok, true);
  assert.equal(p.item.type, 'income');
  p = parse('ru.sberbankmobile', 'СберБанк Онлайн', 'Иван перевел 2 000 ₽ Анне');
  assert.equal(p.item.type, 'expense');
  // SHA-256: имя файла — отдельный токен
  const d64 = 'D'.repeat(64), c64 = 'C'.repeat(64), e64 = 'E'.repeat(64);
  const body = '- `FinTech-0.7.58-android.apk.idsig` — `' + c64 + '`\n' +
    '- `FinTech-0.7.58-android.apk` — `' + d64 + '`\n' +
    '- `FinTech-0.7.58-win64.zip` — `' + e64 + '`\n';
  assert.equal(F.sha256FromReleaseNotes(body, 'FinTech-0.7.58-android.apk'), d64);
  assert.equal(F.sha256FromReleaseNotes(body, 'FinTech-0.7.58-win64.zip'), e64);
  assert.equal(F.sha256FromReleaseNotes(body, 'FinTech-0.7.58-android'), '');
  assert.equal(F.sha256FromReleaseNotes('FinTech-0.7.58-win64.zip.x — ' + c64, 'FinTech-0.7.58-win64.zip'), '');
  assert.equal(F.sha256FromReleaseNotes('x FinTech-0.7.58-win64.zip ' + e64 + ' ' + d64, 'FinTech-0.7.58-win64.zip'), e64);
  // обычная строка без бэктиков
  assert.equal(F.sha256FromReleaseNotes('FinTech-0.7.58-android.apk S223: ' + d64, 'FinTech-0.7.58-android.apk'), d64);
});

test('smoke 0.7.55: удаление своего пакета убирает его кандидатов; доки', () => {
  const base = new URL('./', import.meta.url);
  const read = (rel) => readFileSync(new URL(rel, base), 'utf8');
  const app = read('app.js'), dev = read('DEVELOPMENT.md');
  assert.ok(app.includes("bankCandidates = bankCandidates.filter(function (c) {\n      return c && M.isBankNotificationSource({ pkg: c.pkg || '' }, bankPackages);\n    });"), 'app: кандидаты фильтруются при удалении пакета');
  assert.ok(dev.includes('## Версия 0.7.55'), 'DEVELOPMENT: раздел 0.7.55');
});

// ============================ 0.7.56: долги в валюте ============================

test('0.7.56: долг в валюте — сумма/курс, рубли по курсу, платёж, правка, статус, нормализация', () => {
  const RATE90 = 90 * F.RATE_SCALE;
  let d = F.emptyData();
  // 500 USD по курсу 90 → 45 000 ₽; введённая «principal» игнорируется
  let r = F.addDebt(d, { title: 'Займ', direction: 'owe', currency: 'USD', fxAmount: '500', fxRate: '90', principal: '1' }, { now: 1, id: 'd1' });
  assert.equal(r.ok, true);
  assert.equal(r.debt.principal, 4500000);
  assert.equal(r.debt.currency, 'USD');
  assert.equal(r.debt.fxAmount, 50000);
  assert.equal(r.debt.rate, RATE90);
  d = r.data;
  // валюта в нижнем регистре и рубли как «RUB» — рублёвый долг без тройки
  r = F.addDebt(d, { title: 'Руб', direction: 'lend', currency: 'rub', principal: '1000' }, { now: 2, id: 'd2' });
  assert.equal(r.ok, true);
  assert.equal(r.debt.currency, undefined);
  d = r.data;
  // ошибки валютной тройки
  assert.equal(F.addDebt(d, { title: 'X', direction: 'owe', currency: 'XXX', fxAmount: '10', fxRate: '9' }, { now: 3 }).error, 'currency');
  assert.equal(F.addDebt(d, { title: 'X', direction: 'owe', currency: 'USD', fxAmount: '0', fxRate: '9' }, { now: 3 }).error, 'fxAmount');
  assert.equal(F.addDebt(d, { title: 'X', direction: 'owe', currency: 'USD', fxAmount: '10', fxRate: 'abc' }, { now: 3 }).error, 'fxRate');
  assert.equal(F.addDebt(d, { title: 'X', direction: 'owe', currency: 'USD', fxAmount: '10' }, { now: 3 }).error, 'fxRate');
  // статус: остаток в валюте по курсу долга
  let st = F.debtStatus(d, '2026-12-31').find((x) => x.id === 'd1');
  assert.equal(st.currency, 'USD');
  assert.equal(st.fxAmount, 50000);
  assert.equal(st.rate, RATE90);
  assert.equal(st.left, 4500000);
  assert.equal(st.leftFx, 50000);
  // рублёвый долг — без валютных полей
  const st2 = F.debtStatus(d, '2026-12-31').find((x) => x.id === 'd2');
  assert.equal(st2.currency, '');
  assert.equal(st2.leftFx, null);
  // платёж 12 500 ₽ → остаток 32 500 ₽ → 361,11 USD (32500 / 90)
  const pay = F.addDebtPayment(d, 'd1', { amount: '12500', date: '2026-12-31' }, { now: 4 });
  assert.equal(pay.ok, true);
  d = pay.data;
  st = F.debtStatus(d, '2026-12-31').find((x) => x.id === 'd1');
  assert.equal(st.paid, 1250000);
  assert.equal(st.left, 3250000);
  assert.equal(st.leftFx, 36111);
  // экспорт/импорт сохраняет валютную тройку
  const imp = F.importData(JSON.stringify(F.exportData(d)));
  assert.equal(imp.ok, true);
  const impDebt = imp.data.debts.find((x) => x.id === 'd1');
  assert.equal(impDebt.currency, 'USD');
  assert.equal(impDebt.fxAmount, 50000);
  assert.equal(impDebt.rate, RATE90);
  assert.equal(impDebt.principal, 4500000);
  // правка других полей сохраняет валюту, курс и пересчитанную сумму
  let e = F.editDebt(d, 'd1', { title: 'Займ 2' }, { now: 5 });
  assert.equal(e.ok, true);
  assert.equal(e.debt.currency, 'USD');
  assert.equal(e.debt.principal, 4500000);
  assert.equal(e.debt.rate, RATE90);
  // смена суммы и курса пересчитывает рубли: 200 USD × 100 = 20 000 ₽ (больше выплаченных 12 500 ₽)
  e = F.editDebt(d, 'd1', { currency: 'USD', fxAmount: '200', fxRate: '100' }, { now: 6 });
  assert.equal(e.ok, true);
  assert.equal(e.debt.principal, 2000000);
  assert.equal(e.debt.fxAmount, 20000);
  assert.equal(e.debt.rate, 100 * F.RATE_SCALE);
  // ошибка курса при правке
  assert.equal(F.editDebt(d, 'd1', { fxRate: '0' }, { now: 7 }).error, 'fxRate');
  // переход на рубли: валюта снята, сумма из principal
  e = F.editDebt(d, 'd1', { currency: 'RUB', principal: '50000' }, { now: 8 });
  assert.equal(e.ok, true);
  assert.equal(e.debt.currency, undefined);
  assert.equal(e.debt.principal, 5000000);
  assert.equal(e.debt.fxAmount, undefined);
  // нормализация: валидная тройка сохраняется, битая — опускается
  const raw = { id: 'x', title: 'T', direction: 'owe', principal: 4500000, paid: 0, date: '2026-12-01', createdAt: 1, currency: 'USD', fxAmount: 50000, rate: RATE90 };
  const norm = F.normalizeData({ transactions: [], debts: [raw, Object.assign({}, raw, { id: 'y', rate: 0 }), Object.assign({}, raw, { id: 'z', currency: 'XXX' }), Object.assign({}, raw, { id: 'w', rate: F.MAX_RATE + 1 })] });
  assert.equal(norm.debts[0].currency, 'USD');
  assert.equal(norm.debts[0].fxAmount, 50000);
  assert.equal(norm.debts[0].rate, RATE90);
  assert.equal(norm.debts[1].currency, undefined);
  assert.equal(norm.debts[2].currency, undefined);
  assert.equal(norm.debts[3].currency, undefined);
});

test('smoke 0.7.56: поля валюты в форме долга, подписи в списке, ошибки и доки', () => {
  const base = new URL('./', import.meta.url);
  const read = (rel) => readFileSync(new URL(rel, base), 'utf8');
  const html = read('index.html'), app = read('app.js'), readme = read('README.md'), dev = read('DEVELOPMENT.md');
  ['debtCurrencySelect', 'debtPrincipalWrap', 'debtFxWrap', 'debtFxAmountInput', 'debtFxRateInput'].forEach((id) => {
    assert.ok(html.includes('id="' + id + '"'), 'разметка: ' + id);
  });
  assert.ok(app.includes('function fillDebtCurrencies()') && app.includes('function renderDebtCurrency(resetRate)'), 'app: функции валюты долга');
  assert.ok(app.includes("currency: $('debtCurrencySelect') ? $('debtCurrencySelect').value : ''") && app.includes("fxAmount: $('debtFxAmountInput') ? $('debtFxAmountInput').value : ''") && app.includes("fxRate: $('debtFxRateInput') ? $('debtFxRateInput').value : ''"), 'app: saveDebt передаёт тройку');
  assert.ok(app.includes("$('debtCurrencySelect').addEventListener('change', function () { renderDebtCurrency(true); });"), 'app: смена валюты перерисовывает поля и пересчитывает курс');
  assert.ok(app.includes("(d.currency ? ' (' + M.formatForeign(d.fxAmount, d.currency) + ')' : '')") && app.includes("if (d.currency && d.leftFx !== null && d.leftFx !== undefined) text += ' (' + M.formatForeign(d.leftFx, d.currency) + ')'"), 'app: суммы в валюте в списке');
  ['currency', 'fxAmount', 'fxRate'].forEach((code) => {
    assert.ok(app.includes("if (code === '" + code + "') return"), 'app: текст ошибки ' + code);
  });
  const flat = readme.replace(/\s+/g, ' ');
  assert.ok(flat.includes('Долг можно вести и в валюте (0.7.56)') && flat.includes('валютный долг хранит сумму в валюте'), 'README: долги в валюте');
  assert.ok(dev.includes('## Версия 0.7.56'), 'DEVELOPMENT: раздел 0.7.56');
});

// ============================ 0.7.57: криптовалюты и их курсы ============================

test('0.7.57: криптовалюты — список, разбор и вливание курсов CoinGecko, ручной курс BTC, счёт BTC', () => {
  ['BTC', 'ETH', 'USDT', 'TON', 'SOL', 'BNB'].forEach((c) => {
    assert.equal(F.isKnownCurrency(c), true, c);
    assert.equal(F.isCryptoCurrency(c), true, c);
  });
  assert.equal(F.isCryptoCurrency('USD'), false);
  assert.equal(F.isKnownCurrency('USD'), true);
  assert.equal(F.currencyName('BTC'), 'Bitcoin');
  assert.equal(F.CRYPTO_CURRENCIES.length, 6);
  const json = JSON.stringify({
    bitcoin: { rub: 6500000.5 }, ethereum: { rub: 250000 }, tether: { rub: 95.5 }, solana: { rub: 15000 },
    unknown: { rub: 1 }, binancecoin: { rub: 'bad' }, 'the-open-network': { rub: 0 }
  });
  const parsed = F.parseCryptoRates(json);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.count, 4);
  assert.equal(parsed.rates.BTC, Math.round(6500000.5 * F.RATE_SCALE));
  assert.equal(parsed.rates.ETH, 250000 * F.RATE_SCALE);
  assert.equal(parsed.rates.USDT, Math.round(95.5 * F.RATE_SCALE));
  assert.equal(parsed.rates.SOL, 15000 * F.RATE_SCALE);
  assert.equal(parsed.rates.BNB, undefined);
  assert.equal(parsed.rates.TON, undefined);
  assert.equal(F.parseCryptoRates('not json').ok, false);
  assert.equal(F.parseCryptoRates(null).ok, false);
  assert.equal(F.parseCryptoRates({}).ok, false);
  // вливание в текущие курсы: фиат и источник сохраняются
  const cur = { version: 1, base: 'RUB', source: 'cbr', date: '2026-12-31', fetchedAt: 1, rates: { USD: 8000000000 } };
  const merged = F.applyCryptoRates(parsed, cur, { now: 1000 });
  assert.equal(merged.ok, true);
  assert.equal(merged.rates.rates.USD, 8000000000);
  assert.equal(merged.rates.rates.BTC, Math.round(6500000.5 * F.RATE_SCALE));
  assert.equal(merged.rates.source, 'cbr');
  assert.equal(merged.rates.date, '2026-12-31');
  assert.equal(merged.rates.fetchedAt, 1000);
  const fresh = F.applyCryptoRates(parsed, null, { now: 2000 });
  assert.equal(fresh.ok, true);
  assert.equal(fresh.rates.source, 'manual');
  assert.equal(F.applyCryptoRates(null, cur).ok, false);
  // ручной курс BTC (6,5 млн ₽ — в пределах MAX_RATE = 10 млн)
  const mr = F.setManualRate(null, 'BTC', '6500000', { now: 1 });
  assert.equal(mr.ok, true);
  assert.equal(mr.rate, 6500000 * F.RATE_SCALE);
  // счёт BTC: 0,50 BTC по курсу 6 500 000 ₽ → 3 250 000 ₽
  const d = F.addAccount(F.emptyData(), { name: 'BTC', kind: 'card', currency: 'BTC', initial: '0.5' }, { now: 1, id: 'btc' }).data;
  const br = F.accountBalances(d, { rates: { BTC: 6500000 * F.RATE_SCALE } });
  const btcItem = br.items.find((x) => x.id === 'btc');
  assert.equal(btcItem.currency, 'BTC');
  assert.equal(btcItem.balance, 50);
  assert.equal(btcItem.balanceRub, 325000000);
  assert.equal(F.formatForeign(50, 'BTC'), '0,50 BTC');
});

test('smoke 0.7.57: кнопка «Курсы крипты», списки валют с криптой, доки', () => {
  const base = new URL('./', import.meta.url);
  const read = (rel) => readFileSync(new URL(rel, base), 'utf8');
  const html = read('index.html'), app = read('app.js'), readme = read('README.md'), dev = read('DEVELOPMENT.md');
  assert.ok(html.includes('id="ratesCryptoBtn"') && html.includes('Курсы крипты'), 'разметка: кнопка курсов крипты');
  assert.ok(app.includes('function allCurrencies()') && app.includes('return M.CBR_CURRENCIES.concat(M.CRYPTO_CURRENCIES);'), 'app: общий список валют');
  assert.ok((app.match(/allCurrencies\(\)\.forEach/g) || []).length >= 5, 'app: списки валют включают крипту');
  assert.ok(!app.includes('M.CBR_CURRENCIES.forEach'), 'app: старых списков только ЦБ не осталось');
  assert.ok(app.includes('function refreshCryptoRates(manual, runOpts)') && app.includes('fetch(M.CRYPTO_RATES_URL, opts)') && app.includes('M.applyCryptoRates(parsed, getRates(), { now: Date.now(), preserveManual: auto })'), 'app: загрузка курсов крипты');
  assert.ok(app.includes("$('ratesCryptoBtn').addEventListener('click', function () { refreshCryptoRates(true); });"), 'app: обработчик кнопки');
  const flat = readme.replace(/\s+/g, ' ');
  assert.ok(flat.includes('Криптовалюты (0.7.57)') && flat.includes('CoinGecko'), 'README: криптовалюты');
  assert.ok(dev.includes('## Версия 0.7.57'), 'DEVELOPMENT: раздел 0.7.57');
});

// ============================ 0.7.58: своё расписание платежей по долгу ============================

test('0.7.58: расписание платежей долга — разбор, долг, график, остаток, правка, экспорт', () => {
  // разбор текста
  const ps = F.parseDebtScheduleText('15.03.2027 10 000\n2027-01-20 5 000,50\n\n01.02.2027 7000');
  assert.equal(ps.ok, true);
  assert.deepEqual(ps.schedule, [
    { date: '2027-01-20', amount: 500050 },
    { date: '2027-02-01', amount: 700000 },
    { date: '2027-03-15', amount: 1000000 }
  ]);
  assert.deepEqual(F.parseDebtScheduleText(''), { ok: true, schedule: [] });
  assert.deepEqual(F.parseDebtScheduleText(null), { ok: true, schedule: [] });
  assert.equal(F.parseDebtScheduleText('15.03.2027').ok, false);
  assert.equal(F.parseDebtScheduleText('15.13.2027 100').ok, false);
  assert.equal(F.parseDebtScheduleText('15.03.2027 abc').ok, false);
  assert.equal(F.parseDebtScheduleText('15.03.2027 0').ok, false);
  const many = [];
  for (let i = 0; i < 121; i++) many.push('01.01.2027 100');
  assert.equal(F.parseDebtScheduleText(many.join('\n')).ok, false);
  // ровно 120 строк — допустимо (граница лимита)
  const exact = [];
  for (let i = 0; i < 120; i++) exact.push('01.01.2027 100');
  assert.equal(F.parseDebtScheduleText(exact.join('\n')).ok, true);
  // долг с расписанием
  let d = F.emptyData();
  let r = F.addDebt(d, { title: 'Рассрочка', direction: 'owe', principal: '30000', date: '2026-12-31', schedule: '15.02.2027 10000\n15.01.2027 10000\n15.03.2027 10000' }, { now: 1, id: 'd1' });
  assert.equal(r.ok, true);
  assert.deepEqual(r.debt.schedule, [
    { date: '2027-01-15', amount: 1000000 },
    { date: '2027-02-15', amount: 1000000 },
    { date: '2027-03-15', amount: 1000000 }
  ]);
  d = r.data;
  let st = F.debtStatus(d, '2026-12-31').find((x) => x.id === 'd1');
  assert.deepEqual(st.schedule.map((x) => [x.date, x.amount, x.days]), [
    ['2027-01-15', 1000000, 15], ['2027-02-15', 1000000, 46], ['2027-03-15', 1000000, 74]
  ]);
  assert.equal(st.payoffDate, '2027-03-15');
  assert.deepEqual(st.nextPayment, { date: '2027-01-15', days: 15 });
  // напоминание о платеже в пределах 7 дней
  const rem = F.debtSummary(d, '2027-01-10').reminders.find((x) => x.id === 'd1' && x.kind === 'payment');
  assert.ok(rem && rem.date === '2027-01-15' && rem.days === 5 && rem.amount === 1000000);
  // платёж 12 000 ₽ → остаток 18 000 ₽; строки режутся по остатку (10 000 + 8 000)
  const pay = F.addDebtPayment(d, 'd1', { amount: '12000', date: '2027-01-10' }, { now: 2 });
  assert.equal(pay.ok, true);
  d = pay.data;
  st = F.debtStatus(d, '2027-01-10').find((x) => x.id === 'd1');
  assert.equal(st.left, 1800000);
  assert.deepEqual(st.schedule.map((x) => x.amount), [1000000, 800000]);
  assert.equal(st.payoffDate, '2027-02-15');
  // противоречие: расписание + ежемесячный платёж — ошибка schedule
  assert.equal(F.addDebt(d, { title: 'X', direction: 'owe', principal: '1000', schedule: '15.01.2027 500', monthlyPayment: '500', paymentDay: 15 }, { now: 3 }).error, 'schedule');
  assert.equal(F.addDebt(d, { title: 'X', direction: 'owe', principal: '1000', schedule: 'плохая строка' }, { now: 3 }).error, 'schedule');
  // правка без расписания сохраняет его; правка расписания заменяет; пустое — убирает
  let e = F.editDebt(d, 'd1', { title: 'Рассрочка 2' }, { now: 4 });
  assert.equal(e.ok, true);
  assert.equal(e.debt.schedule.length, 3);
  e = F.editDebt(d, 'd1', { schedule: '20.02.2027 20000' }, { now: 5 });
  assert.equal(e.ok, true);
  assert.deepEqual(e.debt.schedule, [{ date: '2027-02-20', amount: 2000000 }]);
  e = F.editDebt(d, 'd1', { schedule: '' }, { now: 6 });
  assert.equal(e.ok, true);
  assert.equal(e.debt.schedule, undefined);
  // экспорт/импорт сохраняет расписание
  const full = F.addDebt(F.emptyData(), { title: 'Р', direction: 'owe', principal: '5000', schedule: [{ date: '2027-01-10', amount: '2000' }, { date: '2027-02-10', amountKopecks: 300000 }] }, { now: 7, id: 'd2' });
  assert.equal(full.ok, true);
  const imp = F.importData(JSON.stringify(F.exportData(full.data)));
  assert.equal(imp.ok, true);
  assert.deepEqual(imp.data.debts[0].schedule, [{ date: '2027-01-10', amount: 200000 }, { date: '2027-02-10', amount: 300000 }]);
  // нормализация: битые строки отбрасываются
  const norm = F.normalizeData({ transactions: [], debts: [
    { id: 'n1', title: 'T', direction: 'owe', principal: 1000, paid: 0, date: '2026-12-01', createdAt: 1, schedule: [{ date: '2027-01-01', amount: 500 }, { date: 'bad', amount: 1 }, { date: '2027-01-02', amount: 0 }] }
  ] });
  assert.deepEqual(norm.debts[0].schedule, [{ date: '2027-01-01', amount: 500 }]);
});

test('smoke 0.7.58: поле «Своё расписание платежей» в форме долга, ошибки и доки', () => {
  const base = new URL('./', import.meta.url);
  const read = (rel) => readFileSync(new URL(rel, base), 'utf8');
  const html = read('index.html'), app = read('app.js'), readme = read('README.md'), dev = read('DEVELOPMENT.md');
  assert.ok(html.includes('id="debtScheduleInput"') && html.includes('Своё расписание платежей'), 'разметка: поле расписания');
  assert.ok(app.includes("schedule: $('debtScheduleInput') ? $('debtScheduleInput').value : ''"), 'app: saveDebt передаёт расписание');
  assert.ok(app.includes("p[2] + '.' + p[1] + '.' + p[0] + ' ' + formatAmountForInput(e.amount)"), 'app: расписание в форме строк «ДД.ММ.ГГГГ сумма»');
  assert.ok(app.includes("if (code === 'schedule') return"), 'app: текст ошибки schedule');
  const flat = readme.replace(/\s+/g, ' ');
  assert.ok(flat.includes('Своё расписание платежей (0.7.58)'), 'README: расписание платежей');
  assert.ok(dev.includes('## Версия 0.7.74'), 'DEVELOPMENT: раздел 0.7.58');
});

// ============================ 0.7.59: начисление процентов (аннуитет) по долгу ============================

test('0.7.59: сборка долга с аннуитетом — проверки и поля', () => {
  const base = { title: 'Кредит', direction: 'owe', principal: '1000', rate: '12', monthlyPayment: '100', paymentDay: 10, date: '2026-01-10' };
  const ok = F.addDebt(F.emptyData(), { ...base, annuity: true }, { now: 1, today: '2026-01-10' });
  assert.equal(ok.ok, true);
  assert.equal(ok.debt.annuity, true);
  assert.equal(ok.debt.rateBp, 1200);
  assert.equal(ok.debt.interestPaid, undefined);
  // без флага аннуитета поле не ставится
  const plain = F.addDebt(F.emptyData(), base, { now: 1, today: '2026-01-10' });
  assert.equal(plain.ok, true);
  assert.equal(plain.debt.annuity, undefined);
  // аннуитет требует ставку, ежемесячный платёж и день платежа
  const noRate = F.addDebt(F.emptyData(), { ...base, rate: '', annuity: true }, { now: 1, today: '2026-01-10' });
  assert.equal(noRate.ok, false);
  assert.equal(noRate.error, 'annuity');
  const noMonthly = F.addDebt(F.emptyData(), { title: 'К', direction: 'owe', principal: '1000', rate: '12', annuity: true }, { now: 1, today: '2026-01-10' });
  assert.equal(noMonthly.ok, false);
  assert.equal(noMonthly.error, 'annuity');
  // своё расписание с аннуитетом не сочетается (в т.ч. когда ежемесячный платёж не указан — ошибка всё равно schedule)
  const withSched = F.addDebt(F.emptyData(), { ...base, annuity: true, schedule: '10.02.2027 1000' }, { now: 1, today: '2026-01-10' });
  assert.equal(withSched.ok, false);
  assert.equal(withSched.error, 'schedule');
  const withSchedNoMonthly = F.addDebt(F.emptyData(), { title: 'К', direction: 'owe', principal: '1000', rate: '12', annuity: true, schedule: '10.02.2027 1000' }, { now: 1, today: '2026-01-10' });
  assert.equal(withSchedNoMonthly.ok, false);
  assert.equal(withSchedNoMonthly.error, 'schedule');
});

test('0.7.59: график аннуитета — проценты на остаток, разбивка, итог процентов, нехватка платежа', () => {
  const d = F.addDebt(F.emptyData(), { title: 'Кредит', direction: 'owe', principalKopecks: 100000, rateBp: 1200, monthlyPaymentKopecks: 10000, paymentDay: 10, date: '2026-01-10', annuity: true }, { now: 1, id: 'a1', today: '2026-01-10' });
  assert.equal(d.ok, true);
  const st = F.debtStatus(d.data, '2026-01-10')[0];
  assert.equal(st.annuity, true);
  assert.equal(st.left, 100000);
  assert.deepEqual(st.schedule[0], { date: '2026-01-10', amount: 10000, interest: 1000, principal: 9000, days: 0 });
  assert.deepEqual(st.schedule[1], { date: '2026-02-10', amount: 10000, interest: 910, principal: 9090, days: 31 });
  // сумма частей сходится: принципал гасится полностью, проценты = interestTotal
  let principalSum = 0, interestSum = 0;
  st.schedule.forEach((p) => { assert.equal(p.amount, p.interest + p.principal); principalSum += p.principal; interestSum += p.interest; });
  assert.equal(principalSum, 100000);
  assert.equal(st.interestTotal, interestSum);
  assert.equal(st.payoffDate, st.schedule[st.schedule.length - 1].date);
  assert.ok(st.schedule.length > 10 && st.schedule.length <= 600);
  assert.equal(st.annuityInsufficient, false);
  // округление процентов: 100060 × 1% = 1000,6 → round = 1001 (не floor 1000)
  const roundCase = F.addDebt(F.emptyData(), { title: 'Округление', direction: 'owe', principalKopecks: 100060, rateBp: 1200, monthlyPaymentKopecks: 10000, paymentDay: 10, date: '2026-01-10', annuity: true }, { now: 1, today: '2026-01-10' });
  assert.equal(F.debtStatus(roundCase.data, '2026-01-10')[0].schedule[0].interest, 1001);
  assert.equal(F.debtStatus(roundCase.data, '2026-01-10')[0].schedule[0].principal, 8999);
  // платёж меньше процентов — график не строится, флаг нехватки
  const low = F.addDebt(F.emptyData(), { title: 'Мало', direction: 'owe', principalKopecks: 100000, rateBp: 1200, monthlyPaymentKopecks: 500, paymentDay: 10, date: '2026-01-10', annuity: true }, { now: 1, today: '2026-01-10' });
  const lst = F.debtStatus(low.data, '2026-01-10')[0];
  assert.equal(lst.annuity, true);
  assert.equal(lst.annuityInsufficient, true);
  assert.deepEqual(lst.schedule, []);
  assert.equal(lst.interestTotal, 0);
  assert.equal(lst.nextPayment, null);
  // платёж ровно равен процентам — тоже «не хватает» (основной долг не уменьшается)
  const eqLow = F.addDebt(F.emptyData(), { title: 'Равно', direction: 'owe', principalKopecks: 100000, rateBp: 1200, monthlyPaymentKopecks: 1000, paymentDay: 10, date: '2026-01-10', annuity: true }, { now: 1, today: '2026-01-10' });
  const elst = F.debtStatus(eqLow.data, '2026-01-10')[0];
  assert.equal(elst.annuityInsufficient, true);
  assert.deepEqual(elst.schedule, []);
  assert.equal(elst.interestTotal, 0);
});

test('0.7.59: платёж по аннуитету — проценты из платежа, остаток в основной долг, дата графика сдвигается', () => {
  const base = F.addDebt(F.emptyData(), { title: 'Кредит', direction: 'owe', principalKopecks: 100000, rateBp: 1200, monthlyPaymentKopecks: 10000, paymentDay: 10, date: '2026-01-10', annuity: true }, { now: 1, id: 'a1', today: '2026-01-10' });
  // без явных процентов — процент за месяц от текущего остатка
  const p1 = F.addDebtPayment(base.data, 'a1', { amountKopecks: 10000, date: '2026-01-10' }, { now: 2, today: '2026-01-10' });
  assert.equal(p1.ok, true);
  assert.equal(p1.debt.paid, 9000);
  assert.equal(p1.debt.interestPaid, 1000);
  assert.equal(p1.debt.paymentsMade, 1);
  assert.equal(p1.interest, 1000);
  assert.equal(p1.tx.amount, 10000); // расход — вся сумма платежа
  const st1 = F.debtStatus(p1.data, '2026-01-10')[0];
  assert.equal(st1.left, 91000);
  assert.equal(st1.paymentsMade, 1);
  assert.deepEqual(st1.schedule[0], { date: '2026-02-10', amount: 10000, interest: 910, principal: 9090, days: 31 });
  // явные проценты из строки графика (ставка могла измениться) уважаются
  const p2 = F.addDebtPayment(p1.data, 'a1', { amountKopecks: 10000, interestKopecks: 910, date: '2026-02-10' }, { now: 3, today: '2026-02-10' });
  assert.equal(p2.ok, true);
  assert.equal(p2.debt.paid, 9000 + 9090);
  assert.equal(p2.debt.interestPaid, 1910);
  assert.equal(p2.debt.paymentsMade, 2);
  // платёж не больше процентов — ошибка interest
  const bad = F.addDebtPayment(p2.data, 'a1', { amountKopecks: 500, date: '2026-03-10' }, { now: 4, today: '2026-03-10' });
  assert.equal(bad.ok, false);
  assert.equal(bad.error, 'interest');
  // больше остатка с процентами — overpay
  const st2 = F.debtStatus(p2.data, '2026-03-10')[0];
  const monthInt = Math.round(st2.left * 1200 / 120000);
  // ровно сумма процентов — тоже ошибка: долг не уменьшится
  const eq = F.addDebtPayment(p2.data, 'a1', { amountKopecks: monthInt, date: '2026-03-10' }, { now: 45, today: '2026-03-10' });
  assert.equal(eq.ok, false);
  assert.equal(eq.error, 'interest');
  const over = F.addDebtPayment(p2.data, 'a1', { amountKopecks: st2.left + monthInt + 1, date: '2026-03-10' }, { now: 5, today: '2026-03-10' });
  assert.equal(over.ok, false);
  assert.equal(over.error, 'overpay');
  // пресет платежа: без строки графика — весь остаток с процентами за месяц
  assert.deepEqual(F.debtPaymentPreset(st2, { date: '2026-01-10' }, null, '2026-03-10'), { amountKopecks: st2.left + monthInt, interestKopecks: monthInt, date: '2026-03-10' });
  // пресет из строки графика — сумма и проценты строки
  const row = st2.schedule[0];
  assert.deepEqual(F.debtPaymentPreset(st2, { date: '2026-01-10' }, { amountKopecks: row.amount, interestKopecks: row.interest, date: row.date }, '2026-03-10'), { amountKopecks: row.amount, interestKopecks: row.interest, date: row.date });
  // закрытие цикла платежей: платим по графику, пока долг не закроется
  let data = p2.data;
  let guard = 0;
  let last = null;
  while (guard++ < 100) {
    const st = F.debtStatus(data, '2026-03-10')[0];
    if (st.done) break;
    const r = st.schedule[0];
    last = F.addDebtPayment(data, 'a1', { amountKopecks: r.amount, interestKopecks: r.interest, date: r.date }, { now: 10 + guard, today: '2026-03-10' });
    assert.equal(last.ok, true);
    data = last.data;
  }
  const fin = F.debtStatus(data, '2026-03-10')[0];
  assert.equal(fin.done, true);
  assert.equal(fin.left, 0);
  assert.equal(fin.paid, 100000);
  assert.equal(fin.interestPaid, last.debt.interestPaid);
  assert.ok(fin.interestPaid > 0);
});

test('0.7.59: аннуитет — правка, нормализация, экспорт/импорт; обычный долг не затронут', () => {
  const d = F.addDebt(F.emptyData(), { title: 'Кредит', direction: 'owe', principalKopecks: 100000, rateBp: 1200, monthlyPaymentKopecks: 10000, paymentDay: 10, date: '2026-01-10', annuity: true }, { now: 1, id: 'a1', today: '2026-01-10' });
  const p = F.addDebtPayment(d.data, 'a1', { amountKopecks: 10000, date: '2026-01-10' }, { now: 2, today: '2026-01-10' });
  // правка названия сохраняет аннуитет, проценты и число платежей
  const e1 = F.editDebt(p.data, 'a1', { title: 'Ипотека' }, { now: 3, today: '2026-01-10' });
  assert.equal(e1.ok, true);
  assert.equal(e1.debt.annuity, true);
  assert.equal(e1.debt.interestPaid, 1000);
  assert.equal(e1.debt.paymentsMade, 1);
  assert.equal(e1.debt.paid, 9000);
  // снятие флага убирает поля аннуитета
  const e2 = F.editDebt(p.data, 'a1', { annuity: false }, { now: 4, today: '2026-01-10' });
  assert.equal(e2.ok, true);
  assert.equal(e2.debt.annuity, undefined);
  assert.equal(e2.debt.interestPaid, undefined);
  assert.equal(e2.debt.paymentsMade, undefined);
  // экспорт/импорт
  const exp = F.exportData(p.data);
  const imp = F.importData(JSON.stringify(exp));
  assert.equal(imp.ok, true);
  assert.equal(imp.data.debts[0].annuity, true);
  assert.equal(imp.data.debts[0].interestPaid, 1000);
  assert.equal(imp.data.debts[0].paymentsMade, 1);
  // нормализация: битый аннуитет без ставки/платежа отбрасывается
  const norm = F.normalizeData({ transactions: [], debts: [
    { id: 'n1', title: 'A', direction: 'owe', principal: 100000, paid: 0, date: '2026-01-10', createdAt: 1, rateBp: 1200, monthlyPayment: 10000, paymentDay: 10, annuity: true, interestPaid: 1000, paymentsMade: 2 },
    { id: 'n2', title: 'B', direction: 'owe', principal: 100000, paid: 0, date: '2026-01-10', createdAt: 1, annuity: true, interestPaid: 1000, paymentsMade: 2 }
  ] });
  assert.equal(norm.debts[0].annuity, true);
  assert.equal(norm.debts[0].interestPaid, 1000);
  assert.equal(norm.debts[0].paymentsMade, 2);
  assert.equal(norm.debts[1].annuity, undefined);
  assert.equal(norm.debts[1].interestPaid, undefined);
  assert.equal(norm.debts[1].paymentsMade, undefined);
  // обычный долг: платёж уменьшает долг на всю сумму, поле interest 0
  const plain = F.addDebt(F.emptyData(), { title: 'Друг', direction: 'owe', principalKopecks: 100000, rateBp: 1200, monthlyPaymentKopecks: 10000, paymentDay: 10, date: '2026-01-10' }, { now: 1, id: 'p1', today: '2026-01-10' });
  const p1 = F.addDebtPayment(plain.data, 'p1', { amountKopecks: 10000, date: '2026-01-10' }, { now: 2, today: '2026-01-10' });
  assert.equal(p1.ok, true);
  assert.equal(p1.debt.paid, 10000);
  assert.equal(p1.debt.interestPaid, undefined);
  assert.equal(p1.debt.paymentsMade, undefined);
  assert.deepEqual(F.debtPaymentPreset(F.debtStatus(plain.data, '2026-01-10')[0], plain.debt, null, '2026-01-10'), { amountKopecks: 100000, date: '2026-01-10' });
});

test('smoke 0.7.59: аннуитет в форме долга, платёж с процентами, доки', () => {
  const base = new URL('./', import.meta.url);
  const read = (rel) => readFileSync(new URL(rel, base), 'utf8');
  const html = read('index.html'), app = read('app.js'), readme = read('README.md'), dev = read('DEVELOPMENT.md');
  assert.ok(html.includes('id="debtAnnuityCheck"') && html.includes('Начислять проценты (аннуитет)'), 'разметка: флажок аннуитета');
  assert.ok(app.includes("$('debtAnnuityCheck').checked = !!(d && d.annuity)"), 'app: флажок заполняется при правке');
  assert.ok(app.includes("annuity: $('debtAnnuityCheck') ? $('debtAnnuityCheck').checked : false"), 'app: saveDebt передаёт аннуитет');
  assert.ok(app.includes("if (code === 'annuity') return"), 'app: текст ошибки annuity');
  assert.ok(app.includes("if (code === 'interest') return"), 'app: текст ошибки interest');
  assert.ok(app.includes('interestKopecks'), 'app: платёж передаёт проценты');
  const flat = readme.replace(/\s+/g, ' ');
  assert.ok(flat.includes('Начисление процентов (0.7.59)'), 'README: раздел про аннуитет');
  assert.ok(dev.includes('## Версия 0.7.74'), 'DEVELOPMENT: раздел 0.7.59');
});

// ============================ 0.7.60: удаление счёта с операциями, обнуление архивного ============================

test('0.7.60: accountUsage считает операции, переводы, регулярные, шаблоны и планы счёта', () => {
  let d = F.emptyData();
  let r = F.addAccount(d, { name: 'Второй', kind: 'card', initial: '100' }); d = r.data; const id = r.account.id;
  assert.deepEqual(F.accountUsage(d, id), { transactions: 0, transfers: 0, recurring: 0, templates: 0, plans: 0, total: 0, inUse: false });
  d = F.addTransaction(d, { type: 'expense', amount: '50', category: 'Продукты', date: '2026-12-30', accountId: id }).data;
  d = F.addTransaction(d, { type: 'transfer', amount: '25', date: '2026-12-30', accountId: id, toAccountId: F.DEFAULT_ACCOUNT_ID }).data;
  d = F.addTransaction(d, { type: 'transfer', amount: '10', date: '2026-12-30', accountId: F.DEFAULT_ACCOUNT_ID, toAccountId: id }).data;
  d = F.addRecurring(d, { type: 'expense', amount: '5', category: 'Связь', day: 1, startDate: '2026-12-01', accountId: id }, { today: '2026-12-30' }).data;
  d = F.addTemplate(d, { type: 'expense', amount: '7', category: 'Кафе и рестораны', accountId: id }).data;
  d = F.addPlan(d, { type: 'expense', amount: '9', category: 'Дом', accountId: id }).data;
  const u = F.accountUsage(d, id);
  assert.equal(u.transactions, 1);
  assert.equal(u.transfers, 2);
  assert.equal(u.recurring, 1);
  assert.equal(u.templates, 1);
  assert.equal(u.plans, 1);
  assert.equal(u.total, 6);
  assert.equal(u.inUse, true);
  // без force удаление по-прежнему блокируется
  assert.equal(F.removeAccount(d, id).error, 'in_use');
});

test('0.7.60: removeAccount с force удаляет счёт вместе с операциями, переводами, регулярными, шаблонами и планами', () => {
  let d = F.emptyData();
  let r = F.addAccount(d, { name: 'Второй', kind: 'card', initial: '1000' }); d = r.data; const id = r.account.id;
  d = F.addTransaction(d, { type: 'expense', amount: '300', category: 'Продукты', date: '2026-12-28', accountId: id }).data;
  d = F.addTransaction(d, { type: 'income', amount: '500', category: 'Зарплата', date: '2026-12-29', accountId: F.DEFAULT_ACCOUNT_ID }).data;
  d = F.addTransaction(d, { type: 'transfer', amount: '200', date: '2026-12-30', accountId: id, toAccountId: F.DEFAULT_ACCOUNT_ID }).data;
  d = F.addTransaction(d, { type: 'transfer', amount: '50', date: '2026-12-30', accountId: F.DEFAULT_ACCOUNT_ID, toAccountId: id }).data;
  d = F.addRecurring(d, { type: 'expense', amount: '5', category: 'Связь', day: 1, startDate: '2026-12-01', accountId: id }, { today: '2026-12-30' }).data;
  d = F.addRecurring(d, { type: 'expense', amount: '7', category: 'Связь', day: 1, startDate: '2026-12-01', accountId: F.DEFAULT_ACCOUNT_ID }, { today: '2026-12-30' }).data;
  d = F.addTemplate(d, { type: 'expense', amount: '7', category: 'Кафе и рестораны', accountId: id }).data;
  d = F.addTemplate(d, { type: 'expense', amount: '8', category: 'Кафе и рестораны' }).data;
  d = F.addPlan(d, { type: 'expense', amount: '9', category: 'Дом', accountId: id }).data;
  d = F.addPlan(d, { type: 'expense', amount: '11', category: 'Дом' }).data;
  const before = F.accountBalances(d, null).total;
  const res = F.removeAccount(d, id, { force: true });
  assert.equal(res.ok, true);
  assert.equal(res.removed.transactions, 1);
  assert.equal(res.removed.transfers, 2);
  assert.equal(res.removed.recurring, 1);
  assert.equal(res.removed.templates, 1);
  assert.equal(res.removed.plans, 1);
  assert.equal(res.removed.total, 6);
  assert.equal(F.accountBalances(res.data, null).items.some((a) => a.id === id), false);
  // остались только операции и настройки «Основного»
  assert.equal(res.data.transactions.length, 1);
  assert.equal(res.data.transactions[0].amount, 50000);
  assert.equal(res.data.recurring.length, 1);
  assert.equal(res.data.templates.length, 1);
  assert.equal(res.data.plans.length, 1);
  // баланс «Основного» изменился на остаток удалённого счёта (всё списалось)
  const after = F.accountBalances(res.data, null).total;
  assert.notEqual(after, before);
  // без force — ошибка in_use, данные не меняются
  assert.equal(F.removeAccount(d, id).error, 'in_use');
  // force на «Основном» — ошибка default, на последнем активном — last
  assert.equal(F.removeAccount(d, F.DEFAULT_ACCOUNT_ID, { force: true }).error, 'default');
  let only = F.addAccount(F.emptyData(), { name: 'Единственный', kind: 'card' });
  const onlyId = only.account.id;
  let archDef = F.editAccount(only.data, F.DEFAULT_ACCOUNT_ID, { archived: true });
  assert.equal(archDef.ok, true);
  let withTx = F.addTransaction(archDef.data, { type: 'expense', amount: '10', category: 'Продукты', date: '2026-12-30', accountId: onlyId }).data;
  assert.equal(F.removeAccount(withTx, onlyId, { force: true }).error, 'last');
});

test('0.7.60: сверка в 0 работает и у архивного счёта, и у второго счёта', () => {
  let d = F.emptyData();
  let r = F.addAccount(d, { name: 'Второй', kind: 'card', initial: '500' }); d = r.data; const id = r.account.id;
  d = F.addTransaction(d, { type: 'expense', amount: '200', category: 'Продукты', date: '2026-12-29', accountId: id }).data;
  // архивный счёт: раньше сверка была заблокирована, теперь обнуляется
  const arch = F.editAccount(d, id, { archived: true });
  assert.equal(arch.ok, true);
  const zero = F.reconcileAccount(arch.data, id, '0', { now: 5, today: '2026-12-31' });
  assert.equal(zero.ok, true);
  assert.equal(zero.error, undefined);
  assert.equal(zero.delta, -30000);
  assert.ok(zero.tx && zero.tx.type === 'expense' && zero.tx.accountId === id);
  const st = F.accountBalances(zero.data, null).items.find((a) => a.id === id);
  assert.equal(st.balance, 0);
  // повторно 0 — уже совпадает, операция не создаётся
  const same = F.reconcileAccount(zero.data, id, '0', { now: 6, today: '2026-12-31' });
  assert.equal(same.ok, true);
  assert.equal(same.tx, null);
  // валютный архивный с курсом — тоже можно обнулить
  let fx = F.addAccount(F.emptyData(), { name: 'Доллары', kind: 'card', initial: '100', currency: 'USD' });
  const fxId = fx.account.id;
  fx = F.editAccount(fx.data, fxId, { archived: true });
  const fxZero = F.reconcileAccount(fx.data, fxId, '0', { now: 7, today: '2026-12-31', rates: { rates: { USD: 8000000 } } });
  assert.equal(fxZero.ok, true);
  assert.equal(fxZero.tx.currency, 'USD');
  assert.equal(F.accountBalances(fxZero.data, null).items.find((a) => a.id === fxId).balance, 0);
});

test('smoke 0.7.60: удаление счёта с операциями, кнопка «В ноль», пояснение об остатке, доки', () => {
  const base = new URL('./', import.meta.url);
  const read = (rel) => readFileSync(new URL(rel, base), 'utf8');
  const html = read('index.html'), app = read('app.js'), readme = read('README.md'), dev = read('DEVELOPMENT.md');
  assert.ok(html.includes('id="reconcileZeroBtn"') && html.includes('В ноль'), 'разметка: кнопка «В ноль»');
  assert.ok(html.includes('id="accountBalanceNote"'), 'разметка: пояснение о текущем остатке');
  assert.ok(app.includes('M.accountUsage('), 'app: использование счёта перед удалением');
  assert.ok(app.includes('{ force: force }') && app.includes('force = true'), 'app: удаление с операциями');
  assert.ok(app.includes("$('reconcileZeroBtn')"), 'app: обработчик кнопки «В ноль»');
  assert.ok(!app.includes('reconcile.hidden = true'), 'app: сверка доступна и у архивного счёта');
  // правки по QA 0.7.60: удаление последнего активного до подтверждения, текст аннуитета, курс при смене валюты
  assert.ok(app.includes('if (!acc.archived && !accountsNow().some(function (a) { return a.id !== id && !a.archived; }))'), 'app: последний активный счёт проверяется до подтверждения');
  assert.ok(app.includes('долг уменьшится на часть платежа без процентов'), 'app: текст платежа по аннуитету');
  assert.ok(app.includes("rateInput.value = rate ? M.formatRate(rate) : '';"), 'app: курс очищается, если у новой валюты курса нет');
  const styles = read('styles.css');
  assert.ok(styles.includes('textarea.field { height: auto; min-height: 76px;'), 'стили: textarea расписания не сжата до строки');
  assert.ok(styles.includes('.debt-nums { flex-basis: 100%; white-space: normal; text-align: left; overflow-wrap: anywhere; }'), 'стили: суммы долга переносятся на 390px');
  const flat = readme.replace(/\s+/g, ' ');
  assert.ok(flat.includes('Удаление счёта с операциями (0.7.60)'), 'README: удаление счёта с операциями');
  assert.ok(dev.includes('## Версия 0.7.74'), 'DEVELOPMENT: раздел 0.7.60');
});

// ============================ 0.7.61: автообновление крипты и индикация ============================

test('0.7.61: обновление курсов ЦБ сохраняет курсы криптовалют', () => {
  const parsed = { ok: true, date: '2026-12-31', rates: { USD: 8000000000, EUR: 9000000000 } };
  const current = { version: 1, base: 'RUB', source: 'cbr', date: '2026-12-30', fetchedAt: 1, rates: { USD: 9000000000, BTC: 6500000000, ETH: 2500000000 } };
  const res = F.applyCbrRates(parsed, { now: 5000, current });
  assert.equal(res.ok, true);
  assert.equal(res.rates.rates.USD, 8000000000); // новый курс ЦБ
  assert.equal(res.rates.rates.EUR, 9000000000);
  assert.equal(res.rates.rates.BTC, 6500000000); // крипта сохранилась
  assert.equal(res.rates.rates.ETH, 2500000000);
  assert.equal(res.rates.source, 'cbr');
  assert.equal(res.rates.date, '2026-12-31');
  assert.equal(res.rates.fetchedAt, 5000);
  assert.equal(Object.keys(res.rates.rates).length, 4);
  // без current (старые вызовы) — только курсы ЦБ
  const plain = F.applyCbrRates(parsed, { now: 6000 });
  assert.equal(plain.rates.rates.BTC, undefined);
  assert.equal(Object.keys(plain.rates.rates).length, 2);
  // битый курс крипты в current отбрасывается, курсы ЦБ применяются
  const bad = F.applyCbrRates(parsed, { now: 7000, current: { version: 1, base: 'RUB', source: 'cbr', date: '', fetchedAt: 1, rates: { BTC: F.MAX_RATE + 1, ETH: 'x' } } });
  assert.equal(bad.ok, true);
  assert.equal(bad.rates.rates.BTC, undefined);
  assert.equal(bad.rates.rates.ETH, undefined);
  assert.equal(bad.rates.rates.USD, 8000000000);
  // курс ЦБ приоритетнее одноимённого из current (крипта не перекрывает фиат)
  const overlap = F.applyCbrRates(parsed, { now: 8000, current: { version: 1, base: 'RUB', source: 'cbr', date: '', fetchedAt: 1, rates: { USD: 111, BTC: 222 } } });
  assert.equal(overlap.rates.rates.USD, 8000000000);
  assert.equal(overlap.rates.rates.BTC, 222);
  // пустой или битый ответ ЦБ — ошибка, даже если в current есть сохранённая крипта
  const withCrypto = { version: 1, base: 'RUB', source: 'cbr', date: '2026-12-30', fetchedAt: 1, rates: { USD: 9000000000, BTC: 6500000000 } };
  assert.deepEqual(F.applyCbrRates({ ok: true, date: '2026-12-31', rates: { ZZZ: 100 } }, { now: 9000, current: withCrypto }), { ok: false, error: 'empty' });
  assert.deepEqual(F.applyCbrRates({ ok: true, date: '2026-12-31', rates: { USD: -5, EUR: 'x' } }, { now: 9000, current: withCrypto }), { ok: false, error: 'empty' });
  assert.deepEqual(F.applyCbrRates({ ok: true, date: '2026-12-31', rates: {} }, { now: 9000, current: withCrypto }), { ok: false, error: 'empty' });
  // ответ только с крипто-кодами — не курсы ЦБ РФ
  assert.deepEqual(F.applyCbrRates({ ok: true, date: '2026-12-31', rates: { BTC: 999 } }, { now: 9000, current: withCrypto }), { ok: false, error: 'empty' });
  // в смешанном синтетическом ответе крипто-код игнорируется: курс крипты остаётся из current
  const mixed = F.applyCbrRates({ ok: true, date: '2026-12-31', rates: { USD: 8050000000, BTC: 999 } }, { now: 9000, current: withCrypto });
  assert.equal(mixed.ok, true);
  assert.equal(mixed.rates.rates.USD, 8050000000);
  assert.equal(mixed.rates.rates.BTC, withCrypto.rates.BTC);
});

test('0.7.61: обновление ЦБ хранит ручные курсы крипты и раздельные метки свежести', () => {
  const parsed = { ok: true, date: '2026-12-31', rates: { USD: 8050000000 } };
  const current = { version: 1, base: 'RUB', source: 'manual', date: '2026-12-29', fetchedAt: 1000, cbrFetchedAt: 1000, cryptoFetchedAt: 2000, manualCrypto: ['BTC'], rates: { BTC: 6500000000, ETH: 2500000000 } };
  const res = F.applyCbrRates(parsed, { now: 5000, current });
  assert.equal(res.ok, true);
  assert.equal(res.rates.cbrFetchedAt, 5000);
  assert.equal(res.rates.cryptoFetchedAt, 2000);
  assert.deepEqual(res.rates.manualCrypto, ['BTC']);
  assert.deepEqual(res.rates.rates, { USD: 8050000000, BTC: 6500000000, ETH: 2500000000 });
  // без крипты в current — метка крипты и ручные курсы не появляются
  const noCrypto = F.applyCbrRates(parsed, { now: 5000, current: { version: 1, base: 'RUB', source: 'cbr', date: '', fetchedAt: 1000, rates: { USD: 9000000000 } } });
  assert.equal(noCrypto.rates.cbrFetchedAt, 5000);
  assert.equal(noCrypto.rates.cryptoFetchedAt, undefined);
  assert.equal(noCrypto.rates.manualCrypto, undefined);
  // старые данные без раздельных меток: крипта получает общий fetchedAt
  const legacy = F.applyCbrRates(parsed, { now: 5000, current: { version: 1, base: 'RUB', source: 'cbr', date: '', fetchedAt: 3000, rates: { USD: 9000000000, BTC: 1 } } });
  assert.equal(legacy.rates.cryptoFetchedAt, 3000);
  // а если возраст крипты неизвестен (fetchedAt=0) — явный 0, обновление ЦБ не делает крипту свежей
  // (даже когда все 6 монет на месте: явный 0 не подменяется свежим общим fetchedAt)
  const allCryptoFull = { BTC: 6500000000, ETH: 2500000000, USDT: 9550000000, TON: 50000000000, SOL: 1500000000000, BNB: 6000000000000 };
  const unknown = F.applyCbrRates(parsed, { now: 5000, current: { version: 1, base: 'RUB', source: 'cbr', date: '', fetchedAt: 0, rates: Object.assign({ USD: 9000000000 }, allCryptoFull) } });
  assert.equal(unknown.rates.cbrFetchedAt, 5000);
  assert.equal(unknown.rates.cryptoFetchedAt, 0);
  assert.equal(F.ratesAutoPlan(unknown.rates, 5000).hasCrypto, true);
  assert.equal(F.ratesAutoPlan(unknown.rates, 5000).needCrypto, true);
  // симметрично: неизвестная свежесть ЦБ после обновления крипты
  const unknownCbr = F.applyCryptoRates({ ok: true, rates: { BTC: 6500000000 }, count: 1 }, { version: 1, base: 'RUB', source: 'cbr', date: '', fetchedAt: 0, rates: Object.assign({ USD: 9000000000 }, allCryptoFull) }, { now: 6000 });
  assert.equal(unknownCbr.ok, true);
  assert.equal(unknownCbr.rates.cbrFetchedAt, 0);
  assert.equal(unknownCbr.rates.cryptoFetchedAt, 6000);
  assert.equal(F.ratesAutoPlan(unknownCbr.rates, 6000).hasCbr, true);
  assert.equal(F.ratesAutoPlan(unknownCbr.rates, 6000).needCbr, true);
});

test('0.7.61: ручные курсы крипты сохраняются при автообновлении и заменяются кнопкой', () => {
  const parsed = { ok: true, rates: { BTC: 7000000000, ETH: 3000000000 }, count: 2 };
  // ручной ввод BTC помечает код; ручной ввод фиата пометку не снимает
  const m0 = F.setManualRate(null, 'BTC', '6500000', { now: 1000 });
  assert.equal(m0.ok, true);
  assert.deepEqual(m0.rates.manualCrypto, ['BTC']);
  assert.equal(m0.rates.cryptoFetchedAt, undefined);
  const m1 = F.setManualRate(m0.rates, 'USD', '80', { now: 1500 });
  assert.deepEqual(m1.rates.manualCrypto, ['BTC']);
  assert.equal(m1.rates.cbrFetchedAt, 1500);
  // автообновление: BTC сохранён, ETH обновлён, ЦБ-курс и его метка на месте
  const auto = F.applyCryptoRates(parsed, m1.rates, { now: 5000, preserveManual: true });
  assert.equal(auto.ok, true);
  assert.equal(auto.rates.rates.BTC, m0.rates.rates.BTC);
  assert.equal(auto.rates.rates.ETH, 3000000000);
  assert.equal(auto.rates.rates.USD, m1.rates.rates.USD);
  assert.deepEqual(auto.preserved, ['BTC']);
  assert.deepEqual(auto.rates.manualCrypto, ['BTC']);
  assert.equal(auto.rates.cryptoFetchedAt, 5000);
  assert.equal(auto.rates.cbrFetchedAt, 1500);
  // ручная кнопка: BTC перезаписан и пометка снята
  const manual = F.applyCryptoRates(parsed, auto.rates, { now: 6000 });
  assert.equal(manual.ok, true);
  assert.equal(manual.rates.rates.BTC, 7000000000);
  assert.equal(manual.preserved, undefined);
  assert.equal(manual.rates.manualCrypto, undefined);
  // ручная монета, которой нет в ответе, остаётся ручной и при кнопке
  const m2 = F.setManualRate(null, 'BTC', '6500000', { now: 1000 });
  const auto2 = F.applyCryptoRates(parsed, m2.rates, { now: 2000, preserveManual: true });
  const btn = F.applyCryptoRates({ ok: true, rates: { ETH: 3100000000 }, count: 1 }, auto2.rates, { now: 3000 });
  assert.equal(btn.rates.rates.BTC, m2.rates.rates.BTC);
  assert.deepEqual(btn.rates.manualCrypto, ['BTC']);
  // битые/чужие коды в manualCrypto отбрасываются нормализацией
  const norm = F.normalizeRates({ base: 'RUB', source: 'manual', date: '', fetchedAt: 1, manualCrypto: ['btc', 'USD', 'XXX', 'BTC'], rates: { BTC: 5, USD: 80 } });
  assert.deepEqual(norm.manualCrypto, ['BTC']);
});

test('0.7.61: ручной ввод и частичный ответ не делают свежими остальные монеты крипты', () => {
  const H = 3600 * 1000;
  const allCrypto = { BTC: 6500000000, ETH: 2500000000, USDT: 9550000000, TON: 50000000000, SOL: 1500000000000, BNB: 6000000000000 };
  const fresh = { version: 1, base: 'RUB', source: 'cbr', date: '2026-12-31', fetchedAt: 1000, cbrFetchedAt: 1000, cryptoFetchedAt: 1000, rates: Object.assign({ USD: 8050000000 }, allCrypto) };
  // ручной ввод BTC поверх свежих курсов: метка набора не сдвигается, через 7 ч крипта снова устарела
  const m = F.setManualRate(fresh, 'BTC', '7000000', { now: 2000 });
  assert.equal(m.rates.rates.BTC, 7000000 * 1e8);
  assert.deepEqual(m.rates.manualCrypto, ['BTC']);
  assert.equal(m.rates.cryptoFetchedAt, 1000);
  assert.equal(m.rates.cbrFetchedAt, 1000);
  assert.equal(F.ratesAutoPlan(m.rates, 1000 + 7 * H).needCrypto, true);
  // ответ CoinGecko, где только ручной BTC: ничего не применено — метка крипты остаётся прежней
  const onlyManual = F.applyCryptoRates({ ok: true, rates: { BTC: 7100000 * 1e8 }, count: 1 }, m.rates, { now: 5000, preserveManual: true });
  assert.equal(onlyManual.ok, true);
  assert.equal(onlyManual.applied, 0);
  assert.deepEqual(onlyManual.preserved, ['BTC']);
  assert.equal(onlyManual.rates.rates.BTC, 7000000 * 1e8);
  assert.equal(onlyManual.rates.cryptoFetchedAt, 1000);
  assert.equal(F.ratesAutoPlan(onlyManual.rates, 1000 + 7 * H).needCrypto, true);
  // а ответ с новыми монетами: применённые обновляют метку, ручной BTC сохранён
  const partial = F.applyCryptoRates({ ok: true, rates: { BTC: 7100000 * 1e8, ETH: 2600000 * 1e8 }, count: 2 }, onlyManual.rates, { now: 6000, preserveManual: true });
  assert.equal(partial.applied, 1);
  assert.equal(partial.rates.rates.BTC, 7000000 * 1e8);
  assert.equal(partial.rates.rates.ETH, 2600000 * 1e8);
  assert.equal(partial.rates.cryptoFetchedAt, 6000);
  assert.equal(partial.rates.cbrFetchedAt, 1000);
});

test('0.7.61: ratesAutoPlan — что обновлять автоматически', () => {
  const H = 3600 * 1000;
  const now = 100 * H;
  const allCrypto = { BTC: 1, ETH: 1, USDT: 1, TON: 1, SOL: 1, BNB: 1 };
  // нет курсов вовсе → оба
  let p = F.ratesAutoPlan(null, now);
  assert.deepEqual(p, { hasCbr: false, hasCrypto: false, staleCbr: true, staleCrypto: true, needCbr: true, needCrypto: true });
  // всё свежее и полное → ничего
  p = F.ratesAutoPlan({ version: 1, base: 'RUB', source: 'cbr', date: '', fetchedAt: now - H, rates: { USD: 1, ...allCrypto } }, now);
  assert.equal(p.needCbr, false); assert.equal(p.needCrypto, false);
  // устарели (> 6 ч) → оба
  p = F.ratesAutoPlan({ version: 1, base: 'RUB', source: 'cbr', date: '', fetchedAt: now - 7 * H, rates: { USD: 1, ...allCrypto } }, now);
  assert.equal(p.staleCbr, true); assert.equal(p.staleCrypto, true); assert.equal(p.needCbr, true); assert.equal(p.needCrypto, true);
  // ровно 6 ч — ещё не устарели
  p = F.ratesAutoPlan({ version: 1, base: 'RUB', source: 'cbr', date: '', fetchedAt: now - 6 * H, rates: { USD: 1, ...allCrypto } }, now);
  assert.equal(p.needCbr, false); assert.equal(p.needCrypto, false);
  // свежий ЦБ, нет крипты → только крипта
  p = F.ratesAutoPlan({ version: 1, base: 'RUB', source: 'cbr', date: '', fetchedAt: now - H, rates: { USD: 1 } }, now);
  assert.equal(p.hasCbr, true); assert.equal(p.hasCrypto, false); assert.equal(p.needCbr, false); assert.equal(p.needCrypto, true);
  // свежая полная крипта, нет ЦБ → только ЦБ
  p = F.ratesAutoPlan({ version: 1, base: 'RUB', source: 'manual', date: '', fetchedAt: now - H, rates: { ...allCrypto } }, now);
  assert.equal(p.hasCbr, false); assert.equal(p.hasCrypto, true); assert.equal(p.needCbr, true); assert.equal(p.needCrypto, false);
  // частичная крипта (5 из 6) → крипта нужна
  p = F.ratesAutoPlan({ version: 1, base: 'RUB', source: 'cbr', date: '', fetchedAt: now - H, rates: { USD: 1, BTC: 1, ETH: 1, USDT: 1, TON: 1, SOL: 1 } }, now);
  assert.equal(p.needCrypto, true);
  // раздельные метки: свежая крипта не делает свежим старый ЦБ и наоборот
  p = F.ratesAutoPlan({ version: 1, base: 'RUB', source: 'cbr', date: '', fetchedAt: now - 10 * H, cbrFetchedAt: now - 10 * H, cryptoFetchedAt: now - H, rates: { USD: 1, ...allCrypto } }, now);
  assert.equal(p.needCbr, true); assert.equal(p.needCrypto, false);
  p = F.ratesAutoPlan({ version: 1, base: 'RUB', source: 'cbr', date: '', fetchedAt: now - 10 * H, cbrFetchedAt: now - H, cryptoFetchedAt: now - 10 * H, rates: { USD: 1, ...allCrypto } }, now);
  assert.equal(p.needCbr, false); assert.equal(p.needCrypto, true);
  // нет метки времени (fetchedAt=0) → считается устаревшим
  p = F.ratesAutoPlan({ version: 1, base: 'RUB', source: 'cbr', date: '', fetchedAt: 0, rates: { USD: 1, ...allCrypto } }, now);
  assert.equal(p.needCbr, true); assert.equal(p.needCrypto, true);
});

test('smoke 0.7.61: автообновление курсов крипты, строка хода, сохранение крипты при ЦБ, доки', () => {
  const base = new URL('./', import.meta.url);
  const read = (rel) => readFileSync(new URL(rel, base), 'utf8');
  const html = read('index.html'), app = read('app.js'), styles = read('styles.css'), readme = read('README.md'), dev = read('DEVELOPMENT.md'), model = read('model.js');
  assert.ok(html.includes('id="ratesProgress"') && html.includes('role="status"'), 'разметка: строка хода обновления курсов');
  assert.ok(html.includes('курсы ЦБ РФ и криптовалют'), 'разметка: галочка автообновления упоминает криптовалюты');
  assert.ok(styles.includes('.rates-progress {'), 'стили: строка хода');
  assert.ok(app.includes('let cryptoPending = false;') && app.includes('function renderRatesProgress()'), 'app: состояние и отрисовка хода');
  assert.ok(app.includes('let ratesProgressCbr = '), 'app: раздельные результаты ЦБ и крипты');
  assert.ok(model.includes("'Запрашиваю курсы ЦБ РФ и криптовалют…'") && model.includes("'Запрашиваю курсы криптовалют…'") && app.includes('M.ratesProgressText('), 'модель/app: тексты и сборка процесса');
  assert.ok(app.includes("setRatesProgress('crypto', doneMsg)"), 'app: результат крипты в строке хода');
  assert.ok(model.includes("' · ручные сохранены: '") && app.includes('M.cryptoRatesDoneMessage(appliedCount, res.preserved)'), 'модель/app: пометка о сохранённых ручных курсах');
  assert.ok(app.includes('if (opts.current === undefined) opts.current = getRates();'), 'app: обновление ЦБ передаёт текущие курсы');
  assert.ok(app.includes('const plan = M.ratesAutoPlan(getRates(), now);'), 'app: план автообновления из модели');
  assert.ok(app.includes('if (plan.needCbr && !ratesPending) {'), 'app: авто-ЦБ не вытесняет активный запрос');
  assert.ok(app.includes('if (plan.needCrypto && !cryptoPending && !cryptoRecent) refreshCryptoRates(\'auto\', announce ? { announceErrors: true } : undefined);'), 'app: автообновление крипты с троттлингом');
  assert.ok(app.includes('preserveManual: auto'), 'app: автообновление крипты сохраняет ручные курсы');
  assert.ok(app.includes('if (auto) markCryptoAutoAttempt(Date.now());'), 'app: троттлинг только у авто-попыток');
  assert.ok(app.includes("const CRYPTO_AUTO_ATTEMPT_KEY = 'fintech.rates.cryptoAttemptAt';") && app.includes('function loadCryptoAutoAttemptAt()'), 'app: метка троттлинга в хранилище');
  assert.ok(app.includes('allCrypto && appliedCount > 0'), 'app: авто-тост только при применённых курсах');
  assert.ok(app.includes('function cbrRatesAt(r)') && app.includes("' · крипта: обновлено '"), 'app: раздельная свежесть в статусе');
  assert.ok(app.includes('M.ratesProgressText({') && app.includes('M.ratesErrorText(ratesErrorCbr, ratesErrorCrypto, ratesErrorForm)'), 'app: раздельные результаты и ошибки через модель');
  assert.ok(app.includes('let ratesErrorCrypto = \'\';') && app.includes("setRatesError('crypto', msg);") && app.includes("setRatesError('cbr', '');"), 'app: ошибки ЦБ и крипты раздельно');
  const flat = readme.replace(/\s+/g, ' ');
  assert.ok(flat.includes('курсы криптовалют обновляются и автоматически вместе с курсами ЦБ РФ'), 'README: автообновление крипты');
  assert.ok(flat.includes('Обновление курсов ЦБ РФ не стирает курсы криптовалют (0.7.61)'), 'README: сохранение крипты при ЦБ');
  assert.ok(flat.includes('Ручной курс криптовалюты автообновление не затирает'), 'README: ручные курсы крипты при автообновлении');
  assert.ok(flat.includes('Свежесть курсов ЦБ РФ и криптовалют считается отдельно'), 'README: раздельная свежесть');
  assert.ok(dev.includes('## Версия 0.7.61') && dev.includes('## Версия 0.7.62') && dev.includes('## Версия 0.7.74') && dev.includes('ratesAutoPlan'), 'DEVELOPMENT: разделы 0.7.61–0.7.63');
  assert.ok(dev.includes('`manualCrypto`') && dev.includes('preserveManual'), 'DEVELOPMENT: ручные курсы крипты');
});

test('0.7.63: метка авто-попытки крипты — разбор, будущее, мусор, час', () => {
  const H = 3600 * 1000;
  const now = 10 * H;
  assert.equal(F.parseCryptoAutoAttempt(null, now), 0);
  assert.equal(F.parseCryptoAutoAttempt(undefined, now), 0);
  assert.equal(F.parseCryptoAutoAttempt('', now), 0);
  assert.equal(F.parseCryptoAutoAttempt('  ', now), 0);
  assert.equal(F.parseCryptoAutoAttempt('abc', now), 0);
  assert.equal(F.parseCryptoAutoAttempt('0', now), 0);
  assert.equal(F.parseCryptoAutoAttempt(-5, now), 0);
  assert.equal(F.parseCryptoAutoAttempt(Infinity, now), 0);
  // метка из будущего (сбились часы / повреждено хранилище) не блокирует автообновление
  assert.equal(F.parseCryptoAutoAttempt(now + 30 * 24 * H, now), 0);
  assert.equal(F.cryptoAutoAttemptRecent(now + H, now), false);
  // нормальная метка разбирается и живёт час
  assert.equal(F.parseCryptoAutoAttempt(now - 5 * 60 * 1000, now), now - 5 * 60 * 1000);
  assert.equal(F.parseCryptoAutoAttempt(String(now - 1000), now), now - 1000);
  assert.equal(F.cryptoAutoAttemptRecent(now - 59 * 60 * 1000, now), true);
  assert.equal(F.cryptoAutoAttemptRecent(now - 60 * 60 * 1000, now), false);
  assert.equal(F.cryptoAutoAttemptRecent(now - 2 * H, now), false);
  assert.equal(F.cryptoAutoAttemptRecent(0, now), false);
  assert.equal(F.cryptoAutoAttemptRecent(null, now), false);
  // ровно на границе часа с явным окном
  assert.equal(F.cryptoAutoAttemptRecent(now - 1000, now, 1000), false);
  assert.equal(F.cryptoAutoAttemptRecent(now - 999, now, 1000), true);
});

test('smoke 0.7.63: уведомления банка в реальном времени (Android)', () => {
  const base = new URL('./', import.meta.url);
  const read = (rel) => readFileSync(new URL(rel, base), 'utf8');
  const app = read('app.js');
  const svc = read('android/src/ru/pigibabay/fintech/BankNotificationService.java');
  const act = read('android/src/ru/pigibabay/fintech/MainActivity.java');
  const slice = (src, from, to) => { const a = src.indexOf(from); if (a === -1) return ''; const b = to ? src.indexOf(to, a + from.length) : -1; return src.slice(a, b === -1 ? src.length : b); };
  assert.ok(app.includes('window.__finTechBankNotes = function () {') && app.includes('pullBankNotifications();'), 'app: точка входа для сигнала о новом уведомлении');
  assert.ok(app.includes('M.parseCryptoAutoAttempt(raw, Date.now())') && app.includes('M.cryptoAutoAttemptRecent(cryptoAutoAttemptAt, now)'), 'app: разбор и проверка метки через модель');
  assert.ok(app.includes("if (e.key === CRYPTO_AUTO_ATTEMPT_KEY || e.key === null) cryptoAutoAttemptAt = loadCryptoAutoAttemptAt();"), 'app: перечитывание метки между вкладками');
  assert.ok(svc.includes('public static final String ACTION_NEW_NOTE = "ru.pigibabay.fintech.action.BANK_NOTE";'), 'служба: action локального сигнала');
  assert.ok(svc.includes('i.setPackage(getPackageName());') && svc.includes('sendBroadcast(i);'), 'служба: broadcast только внутри пакета');
  const handleBody = slice(svc, 'private void handle(', 'private void notifyApp(');
  const savePos = handleBody.indexOf('.putLong(KEY_LAST_SAVE_AT, now)');
  const notifyPos = handleBody.indexOf('notifyApp();');
  assert.ok(savePos !== -1 && notifyPos > savePos, 'служба: broadcast после сохранения нового уведомления');
  const regBody = slice(act, 'private void registerBankNotesReceiver()', 'private void unregisterBankNotesReceiver()');
  assert.ok(regBody.indexOf('Build.VERSION.SDK_INT >= 33') !== -1 && regBody.indexOf('Build.VERSION.SDK_INT >= 33') < regBody.indexOf('Context.RECEIVER_NOT_EXPORTED'), 'активность: guard SDK_INT до флага, приёмник с RECEIVER_NOT_EXPORTED');
  const onResumeBody = slice(act, 'protected void onResume()', 'protected void onPause()');
  assert.ok(onResumeBody.includes('registerBankNotesReceiver();'), 'активность: регистрация в onResume');
  const onPauseBody = slice(act, 'protected void onPause()', 'protected void onDestroy()');
  assert.ok(onPauseBody.includes('unregisterBankNotesReceiver();'), 'активность: снятие в onPause');
  const onReceiveBody = slice(regBody, 'new BroadcastReceiver()', '};');
  assert.ok(onReceiveBody.includes('if (web == null) return;') && onReceiveBody.includes('window.__finTechBankNotes && window.__finTechBankNotes()'), 'активность: guard web и вызов JS');
  const readme = read('README.md').replace(/\s+/g, ' ');
  assert.ok(readme.includes('Пока приложение на экране, новые уведомления банка подхватываются сразу'), 'README: реальное время, пока приложение на экране');
});

test('0.7.65: исполняемые строки прогресса/ошибок и сообщения крипты (glue-логика)', () => {
  // строка хода/результата
  assert.equal(F.ratesProgressText(null), '');
  assert.equal(F.ratesProgressText({}), '');
  assert.equal(F.ratesProgressText({ cbrMsg: 'Курсы ЦБ РФ обновлены на 31.12.2026' }), 'Курсы ЦБ РФ обновлены на 31.12.2026');
  assert.equal(F.ratesProgressText({ cbrPending: true, cryptoMsg: 'Курсы криптовалют обновлены: 6' }), 'Запрашиваю курсы ЦБ РФ… · Курсы криптовалют обновлены: 6');
  assert.equal(F.ratesProgressText({ cbrPending: true, cryptoPending: true, cbrMsg: 'старое' }), 'Запрашиваю курсы ЦБ РФ и криптовалют…');
  assert.equal(F.ratesProgressText({ cbrMsg: 'ЦБ ок', cryptoPending: true }), 'ЦБ ок · Запрашиваю курсы криптовалют…');
  assert.equal(F.ratesProgressText({ cbrMsg: 'ЦБ ок', cryptoMsg: 'Крипта ок' }), 'ЦБ ок · Крипта ок');
  assert.equal(F.ratesProgressText({ cbrMsg: '', cryptoMsg: '' }), '');
  // ошибки — раздельно, пустые не добавляются
  assert.equal(F.ratesErrorText('', '', ''), '');
  assert.equal(F.ratesErrorText('ЦБ упал', 'Крипта упала', ''), 'ЦБ упал Крипта упала');
  assert.equal(F.ratesErrorText('', 'Крипта упала', ''), 'Крипта упала');
  assert.equal(F.ratesErrorText('ЦБ', '', '   '), 'ЦБ');
  assert.equal(F.ratesErrorText(null, 'Крипта', undefined), 'Крипта');
  // сообщение обновления крипты
  assert.equal(F.cryptoRatesDoneMessage(6, undefined), 'Курсы криптовалют обновлены: 6');
  assert.equal(F.cryptoRatesDoneMessage(5, ['BTC']), 'Курсы криптовалют обновлены: 5 · ручные сохранены: BTC');
  assert.equal(F.cryptoRatesDoneMessage(0, ['BTC']), 'Курсы криптовалют не изменились · ручные сохранены: BTC');
  assert.equal(F.cryptoRatesDoneMessage(0), 'Курсы криптовалют не изменились');
  assert.equal(F.cryptoRatesDoneMessage(NaN, []), 'Курсы криптовалют не изменились');
  assert.equal(F.cryptoRatesDoneMessage(3, ['BTC', '', 'ETH']), 'Курсы криптовалют обновлены: 3 · ручные сохранены: BTC, ETH');
  assert.equal(F.cryptoRatesDoneMessage(6, 'BTC'), 'Курсы криптовалют обновлены: 6');
  // краевые значения: дробные/отрицательные округляются/отбрасываются, пробельные элементы не выводятся
  assert.equal(F.cryptoRatesDoneMessage(2.5), 'Курсы криптовалют обновлены: 2');
  assert.equal(F.cryptoRatesDoneMessage(0.5), 'Курсы криптовалют не изменились');
  assert.equal(F.cryptoRatesDoneMessage(-3), 'Курсы криптовалют не изменились');
  assert.equal(F.cryptoRatesDoneMessage(Infinity), 'Курсы криптовалют не изменились');
  assert.equal(F.cryptoRatesDoneMessage(3, [' ']), 'Курсы криптовалют обновлены: 3');
  assert.equal(F.cryptoRatesDoneMessage(3, ['BTC', ' ', 'ETH']), 'Курсы криптовалют обновлены: 3 · ручные сохранены: BTC, ETH');
  // все три ошибки сразу
  assert.equal(F.ratesErrorText('ЦБ упал', 'Крипта упала', 'Неверный курс'), 'ЦБ упал Крипта упала Неверный курс');
  // нестроковые сообщения прогресса отбрасываются
  assert.equal(F.ratesProgressText({ cbrMsg: 123, cryptoMsg: null }), '');
});

test('0.7.66: догон старых регулярных шаблонов — лимит 1200 месяцев', () => {
  const acc = [{ id: 'acc-card', name: 'Карта', kind: 'card', initial: 0 }];
  const make = (start) => F.normalizeData({ accounts: acc, transactions: [], recurring: [{ id: 'old1', type: 'expense', amount: 100, category: 'Продукты', comment: '', day: 1, active: true, startDate: start, nextDate: start, createdAt: 1, accountId: 'acc-card' }] });
  assert.equal(F.MAX_RECURRING_CATCHUP_MONTHS, 1200);
  // шаблон с 2000 года догоняет 324 месяца (2000-01 … 2026-12) за один запуск
  const r1 = F.applyRecurring(make('2000-01-01'), '2026-12-31', { now: 1 });
  assert.equal(r1.added, 324);
  assert.equal(r1.data.recurring[0].nextDate, '2027-01-01');
  assert.equal(r1.data.transactions.length, 324);
  assert.equal(r1.data.transactions[0].date, '2000-01-01');
  assert.equal(r1.data.transactions[323].date, '2026-12-01');
  // очень старый шаблон упирается в лимит за один запуск, второй запуск добирает остаток
  const r2 = F.applyRecurring(make('1900-01-01'), '2026-12-31', { now: 1 });
  assert.equal(r2.added, 1200);
  assert.equal(r2.data.recurring[0].nextDate, '2000-01-01');
  const r3 = F.applyRecurring(r2.data, '2026-12-31', { now: 2 });
  assert.equal(r3.added, 324);
  assert.equal(r3.data.recurring[0].nextDate, '2027-01-01');
  assert.equal(r3.data.transactions.length, 1524);
});

test('0.7.67: PDF-выписка — извлечение текста (FlateDecode + ToUnicode) и разбор строк', async () => {
  // --- разбор строк напрямую ---
  const lines = [
    '01.12.2026 -1 250,00 Покупка Продукты',
    '02.12.2026 50 000,00 Зарплата',
    '03.12.2026 1 000,50 Покупка Одежда',
    '03.12.2026 1 000,50 Покупка Одежда',
    'Остаток на 31.12.2026 10 000,00',
    '05.12.2026 Описание без суммы',
    '06.12.2026 250,00 Остаток на конец дня',
    '32.13.2026 100,00 Некорректная дата',
    '31.02.2026 100,00 Несуществующая дата',
    '07.12.2026 1.250,00 Точка-тысячи',
    '08.12.2026 5000 Целая сумма',
    '09.12.2026 100,00 12:30 Время'
  ].join('\n');
  const items = F.parsePdfStatementLines(lines);
  assert.equal(items.length, 7);
  assert.equal(items[0].date, '2026-12-01');
  assert.equal(items[0].amount, -125000);
  assert.equal(items[0].comment, 'Покупка Продукты');
  assert.equal(items[1].date, '2026-12-02');
  assert.equal(items[1].amount, 5000000);
  assert.equal(items[1].comment, 'Зарплата');
  assert.equal(items[2].date, '2026-12-03');
  assert.equal(items[2].amount, 100050);
  assert.equal(items[2].comment, 'Покупка Одежда');
  // легитимный дубль (та же дата/сумма/описание) не теряется: id с порядковым номером
  assert.equal(items[3].date, '2026-12-03');
  assert.equal(items[3].amount, 100050);
  assert.equal(items[3].comment, 'Покупка Одежда');
  assert.notEqual(items[2].id, items[3].id);
  // «1.250,00» — точка разделитель тысяч, запятая — копейки; целое без копеек — рубли; время не сумма
  assert.equal(items[4].date, '2026-12-07');
  assert.equal(items[4].amount, 125000);
  assert.equal(items[4].comment, 'Точка-тысячи');
  assert.equal(items[5].date, '2026-12-08');
  assert.equal(items[5].amount, 500000);
  assert.equal(items[5].comment, 'Целая сумма');
  assert.equal(items[6].date, '2026-12-09');
  assert.equal(items[6].amount, 10000);
  assert.equal(items[6].comment, 'Время');
  assert.ok(items[0].id.startsWith('pdf-'));

  // --- синтетический PDF: FlateDecode-поток + ToUnicode CMap + hex-строки ---
  const enc = new Map();
  const encodeText = (str) => {
    let hex = '';
    for (const ch of Array.from(str)) {
      if (!enc.has(ch)) enc.set(ch, 0x0100 + enc.size);
      hex += ('0000' + enc.get(ch).toString(16).toUpperCase()).slice(-4);
    }
    return hex;
  };
  const rows = ['01.12.2026 -1 250,00 Покупка Продукты', '02.12.2026 50 000,00 Зарплата', 'Остаток на 31.12.2026 10 000,00'];
  let content = 'BT\n/F1 9 Tf\n';
  rows.forEach((r, i) => {
    content += (i === 0 ? '1 0 0 1 40 760 Tm\n' : '0 -14 Td\n') + '<' + encodeText(r) + '> Tj\n';
  });
  content += 'ET\n';
  let cmap = '/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n' + enc.size + ' beginbfchar\n';
  for (const [ch, code] of enc) cmap += '<' + ('0000' + code.toString(16).toUpperCase()).slice(-4) + '> <' + ('0000' + ch.charCodeAt(0).toString(16).toUpperCase()).slice(-4) + '>\n';
  cmap += 'endbfchar\nendcmap\nend\nend\n';
  const zContent = zlib.deflateSync(Buffer.from(content, 'latin1'));
  const zCmap = zlib.deflateSync(Buffer.from(cmap, 'latin1'));
  const chunks = [];
  const push = (s) => chunks.push(Buffer.from(s, 'latin1'));
  push('%PDF-1.4\n');
  push('1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n');
  push('2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n');
  push('3 0 obj << /Type /Page /Parent 2 0 R /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj\n');
  push('5 0 obj << /Type /Font /ToUnicode 6 0 R >> endobj\n');
  push('4 0 obj << /Length ' + zContent.length + ' /Filter /FlateDecode >> stream\n'); chunks.push(zContent); push('\nendstream endobj\n');
  push('6 0 obj << /Length ' + zCmap.length + ' /Filter /FlateDecode >> stream\n'); chunks.push(zCmap); push('\nendstream endobj\n');
  push('%%EOF\n');
  const pdfBytes = new Uint8Array(Buffer.concat(chunks));

  const textRes = await F.extractPdfText(pdfBytes);
  assert.equal(textRes.ok, true);
  assert.deepEqual(textRes.lines, rows);
  assert.ok(textRes.cmapSize >= 20);
  const parsed = await F.parsePdfTransactions(pdfBytes);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.count, 2);
  assert.equal(parsed.items[0].date, '2026-12-01');
  assert.equal(parsed.items[0].amount, -125000);
  assert.equal(parsed.items[0].comment, 'Покупка Продукты');
  assert.equal(parsed.items[1].amount, 5000000);
  assert.equal(parsed.items[1].comment, 'Зарплата');

  // --- ошибки ---
  assert.deepEqual(await F.extractPdfText(new Uint8Array([1, 2, 3])), { ok: false, error: 'format' });
  assert.deepEqual(await F.extractPdfText(new Uint8Array(0)), { ok: false, error: 'empty' });
  const blank = new Uint8Array(Buffer.from('%PDF-1.4\n1 0 obj << /Length 4 >> stream\nabcd\nendstream endobj\n%%EOF\n', 'latin1'));
  assert.deepEqual(await F.extractPdfText(blank), { ok: false, error: 'notext' });
  assert.deepEqual(await F.parsePdfTransactions(new Uint8Array([1, 2, 3])), { ok: false, error: 'format' });

  // словарь потока с вложенным DecodeParms после /Filter не скрывает FlateDecode
  const buildPdf = (streams) => {
    const out = [];
    const push = (s) => out.push(Buffer.from(s, 'latin1'));
    push('%PDF-1.4\n');
    streams.forEach((st, idx) => {
      const z = zlib.deflateSync(Buffer.from(st.text, 'latin1'));
      push((idx + 1) + ' 0 obj << /Length ' + z.length + (st.filter === false ? '' : ' /Filter /FlateDecode' + (st.extraDict || '')) + ' >> stream\n');
      out.push(z);
      push('\nendstream endobj\n');
    });
    push('%%EOF\n');
    return new Uint8Array(Buffer.concat(out));
  };
  const pdfDict = buildPdf([{ text: 'BT (01.12.2026 100,00 Shop) Tj ET', extraDict: ' /DecodeParms << /Predictor 1 >>' }]);
  const rDict = await F.parsePdfTransactions(pdfDict);
  assert.equal(rDict.ok, true);
  assert.equal(rDict.count, 1);
  assert.equal(rDict.items[0].amount, 10000);
  assert.equal(rDict.items[0].comment, 'Shop');

  // таблица: ячейки тремя Tm на одном Y → одна строка с пробелами
  const pdfTable = buildPdf([{ text: 'BT /F1 9 Tf 1 0 0 1 20 700 Tm (01.12.2026) Tj 1 0 0 1 90 700 Tm (100,00) Tj 1 0 0 1 150 700 Tm (Shop) Tj ET' }]);
  const rTable = await F.extractPdfText(pdfTable);
  assert.deepEqual(rTable.lines, ['01.12.2026 100,00 Shop']);
  const rTableTx = await F.parsePdfTransactions(pdfTable);
  assert.equal(rTableTx.ok, true);
  assert.equal(rTableTx.items[0].amount, 10000);

  // текст есть, а строк-операций нет → ошибка norows, не молчаливый «0»
  const pdfNoRows = buildPdf([{ text: 'BT (Hello) Tj ET' }]);
  const rNoRows = await F.parsePdfTransactions(pdfNoRows);
  assert.equal(rNoRows.ok, false);
  assert.equal(rNoRows.error, 'norows');
  assert.equal(rNoRows.text, 'Hello');

  // 1-байтовый CMap применяется и к literal-строкам (A → А)
  const cmap1 = 'begincmap 1 begincodespacerange <00> <FF> endcodespacerange 1 beginbfchar <41> <0410> endbfchar endcmap';
  const pdfLit = buildPdf([{ text: cmap1 }, { text: 'BT (01.12.2026 100,00 A) Tj ET' }]);
  const rLit = await F.extractPdfText(pdfLit);
  assert.deepEqual(rLit.lines, ['01.12.2026 100,00 А']);

  // per-font CMap: /F1 и /F2 с разными таблицами (одна и та же hex-строка → разные буквы)
  const cmapA = 'begincmap 1 begincodespacerange <0000> <FFFF> endcodespacerange 1 beginbfchar <0001> <0410> endbfchar endcmap';
  const cmapB = 'begincmap 1 begincodespacerange <0000> <FFFF> endcodespacerange 1 beginbfchar <0001> <0411> endbfchar endcmap';
  const zA = zlib.deflateSync(Buffer.from(cmapA, 'latin1')), zB = zlib.deflateSync(Buffer.from(cmapB, 'latin1'));
  const zC = zlib.deflateSync(Buffer.from('BT /F1 9 Tf <0001> Tj /F2 9 Tf <0001> Tj ET', 'latin1'));
  const partsF = [];
  const pushF = (s) => partsF.push(Buffer.from(s, 'latin1'));
  pushF('%PDF-1.4\n');
  pushF('1 0 obj << /Type /Page /Resources << /Font << /F1 2 0 R /F2 4 0 R >> >> >> endobj\n');
  pushF('2 0 obj << /Type /Font /ToUnicode 3 0 R >> endobj\n');
  pushF('3 0 obj << /Length ' + zA.length + ' /Filter /FlateDecode >> stream\n'); partsF.push(zA); pushF('\nendstream endobj\n');
  pushF('4 0 obj << /Type /Font /ToUnicode 5 0 R >> endobj\n');
  pushF('5 0 obj << /Length ' + zB.length + ' /Filter /FlateDecode >> stream\n'); partsF.push(zB); pushF('\nendstream endobj\n');
  pushF('6 0 obj << /Length ' + zC.length + ' /Filter /FlateDecode >> stream\n'); partsF.push(zC); pushF('\nendstream endobj\n');
  pushF('%%EOF\n');
  const rFonts = await F.extractPdfText(new Uint8Array(Buffer.concat(partsF)));
  assert.equal(rFonts.ok, true);
  assert.deepEqual(rFonts.lines, ['АБ']);

  // косвенный /Font 7 0 R (словарь шрифтов отдельным объектом) — тот же результат
  const partsI = [];
  const pushI = (s) => partsI.push(Buffer.from(s, 'latin1'));
  pushI('%PDF-1.4\n');
  pushI('1 0 obj << /Type /Page /Resources << /Font 7 0 R >> >> endobj\n');
  pushI('2 0 obj << /Type /Font /ToUnicode 3 0 R >> endobj\n');
  pushI('3 0 obj << /Length ' + zA.length + ' /Filter /FlateDecode >> stream\n'); partsI.push(zA); pushI('\nendstream endobj\n');
  pushI('4 0 obj << /Type /Font /ToUnicode 5 0 R >> endobj\n');
  pushI('5 0 obj << /Length ' + zB.length + ' /Filter /FlateDecode >> stream\n'); partsI.push(zB); pushI('\nendstream endobj\n');
  pushI('6 0 obj << /Length ' + zC.length + ' /Filter /FlateDecode >> stream\n'); partsI.push(zC); pushI('\nendstream endobj\n');
  pushI('7 0 obj << /F1 2 0 R /F2 4 0 R >> endobj\n%%EOF\n');
  const rIndirect = await F.extractPdfText(new Uint8Array(Buffer.concat(partsI)));
  assert.equal(rIndirect.ok, true);
  assert.deepEqual(rIndirect.lines, ['АБ']);

  // суммарный лимит распаковки 4 МБ не обходится: три потока по ~1.5 МБ → limit на третьем
  const chunk = 'BT ' + 'A'.repeat(Math.floor(1.5 * 1024 * 1024)) + ' Tj ET';
  assert.deepEqual(await F.extractPdfText(buildPdf([{ text: chunk }, { text: chunk }, { text: chunk }])), { ok: false, error: 'limit' });

  // битый «PDF» с 20 000 «1 0 obj» без endobj/stream — линейно и быстро (notext), без зависания
  const junk = '%PDF-1.4\n' + '1 0 obj '.repeat(20000);
  const t0 = Date.now();
  assert.deepEqual(await F.extractPdfText(new Uint8Array(Buffer.from(junk, 'latin1'))), { ok: false, error: 'notext' });
  assert.ok(Date.now() - t0 < 3000, 'битый PDF с 20000 маркеров обрабатывается быстро');

  // лимиты: вход > 5 МБ и zip-bomb (распаковка > 2 МБ) → error:'limit'
  const bigInput = new Uint8Array(5 * 1024 * 1024 + 1);
  bigInput.set(Buffer.from('%PDF-'), 0);
  assert.deepEqual(await F.extractPdfText(bigInput), { ok: false, error: 'limit' });
  const bombText = 'BT ' + 'A'.repeat(3 * 1024 * 1024) + ' Tj ET';
  const zb = zlib.deflateSync(Buffer.from(bombText, 'latin1'));
  const bombPdf = Buffer.concat([Buffer.from('%PDF-1.4\n1 0 obj << /Length ' + zb.length + ' /Filter /FlateDecode >> stream\n', 'latin1'), zb, Buffer.from('\nendstream endobj\n%%EOF\n', 'latin1')]);
  assert.deepEqual(await F.extractPdfText(new Uint8Array(bombPdf)), { ok: false, error: 'limit' });
});

test('0.7.68: ratesAutoSetting — семантика значения автообновления', () => {
  assert.equal(F.ratesAutoSetting('1', false), true);
  assert.equal(F.ratesAutoSetting('1', true), true);
  assert.equal(F.ratesAutoSetting('0', false), false);
  assert.equal(F.ratesAutoSetting('0', true), false);
  assert.equal(F.ratesAutoSetting(null, false), false);
  assert.equal(F.ratesAutoSetting(null, true), true);
  assert.equal(F.ratesAutoSetting('', false), false);
  assert.equal(F.ratesAutoSetting('garbage', false), false);
  assert.equal(F.ratesAutoSetting('garbage', true), true);
  assert.equal(F.ratesAutoSetting(undefined, false), false);
});

test('smoke 0.7.68: автообновление курсов в браузере по галочке', () => {
  const base = new URL('./', import.meta.url);
  const read = (rel) => readFileSync(new URL(rel, base), 'utf8');
  const app = read('app.js'), html = read('index.html'), readme = read('README.md').replace(/\s+/g, ' '), dev = read('DEVELOPMENT.md');
  assert.ok(app.includes('M.ratesAutoSetting(raw, !!nativeRatesKind())') && !app.includes('function ratesAutoDefault()'), 'app: значение по умолчанию — через модель (по платформе)');
  assert.ok(app.includes('if (!ratesAutoEnabled()) return;') && !app.includes('if (!ratesAutoEnabled() || !nativeRatesKind()) return;'), 'app: автообновление не требует нативного моста');
  const mb = (() => { const a = app.indexOf('function maybeAutoUpdateRates('); const b = app.indexOf('\n  function ', a + 30); return app.slice(a, b === -1 ? app.length : b); })();
  assert.ok(mb.includes("ratesSourceKind() === 'browser' ? applyCbrJson(data, { now: Date.now() }) : applyCbrXml(data, { now: Date.now() })") && !mb.includes('nativeRatesKind()'), 'app: авто-ЦБ в браузере разбирает JSON, без гейта nativeRatesKind');
  assert.ok(app.includes('if (e.target.checked) maybeAutoUpdateRates({ announceErrors: true });'), 'app: включение галочки сразу проверяет курсы и показывает ошибки');
  assert.ok(app.includes('const announce = !!(opts && opts.announceErrors);') && app.includes("refreshCryptoRates('auto', announce ? { announceErrors: true } : undefined)"), 'app: ошибки авто при явном включении видны');
  assert.ok(app.includes('if (!setRatesAuto(!!e.target.checked)) {') && app.includes('e.target.checked = ratesAutoEnabled();'), 'app: ошибка записи настройки не оставляет галочку включённой');
  assert.ok(!app.includes('Автообновление работает в приложении для Windows и Android'), 'app: старый тост убран');
  assert.ok(html.includes('в браузере — только после включения этой галочки') && html.includes('в браузере — после включения галочки'), 'index: подпись и примечание');
  assert.ok(readme.includes('автообновление в браузере включается флажком') && readme.includes('в браузере — по умолчанию выключен'), 'README: автообновление в браузере');
  assert.ok(dev.includes('## Версия 0.7.74'), 'DEVELOPMENT: раздел 0.7.68');
});

test('0.7.70: импорт PDF-выписки — кандидаты CSV, типы, дубли', () => {
  const items = [
    { date: '2026-12-01', amount: -125000, comment: 'Покупка Продукты' },
    { date: '2026-12-02', amount: 5000000, comment: 'Зарплата' },
    { date: '2026-12-03', amount: 0, comment: 'Ноль' },
    null,
    { date: '2026-12-04', amount: 'x', comment: 'Битое' }
  ];
  const list = F.pdfItemsToCsvTransactions(items);
  assert.equal(list.length, 2);
  assert.equal(list[0].type, 'expense');
  assert.equal(list[0].date, '2026-12-01');
  assert.equal(list[0].amount, 125000);
  assert.equal(list[0].comment, 'Покупка Продукты');
  assert.ok(typeof list[0].category === 'string' && list[0].category.length > 0, 'категория подобрана по описанию');
  assert.equal(list[1].type, 'income');
  assert.equal(list[1].date, '2026-12-02');
  assert.equal(list[1].amount, 5000000);
  assert.equal(list[1].comment, 'Зарплата');
  // через общий CSV-путь: добавляется, повтор не дублируется
  const res = F.importCsvTransactions(F.emptyData(), list, { now: 1 });
  assert.equal(res.added, 2);
  assert.equal(res.skipped, 0);
  const again = F.importCsvTransactions(res.data, list, { now: 2 });
  assert.equal(again.added, 0);
  assert.equal(again.duplicates, 2);
  const exp = again.data.transactions.find((t) => t.type === 'expense');
  assert.equal(exp.comment, 'Покупка Продукты');
  assert.equal(exp.amount, 125000);
  assert.ok(String(exp.id).indexOf('csv-') === 0);
});

test('smoke 0.7.70: PDF-выписка в «Импорте выписки» (UI, доки)', () => {
  const base = new URL('./', import.meta.url);
  const read = (rel) => readFileSync(new URL(rel, base), 'utf8');
  const app = read('app.js'), html = read('index.html'), readme = read('README.md').replace(/\s+/g, ' '), dev = read('DEVELOPMENT.md');
  assert.ok(app.includes("const isPdf = /\\.pdf$/.test(lowerName) || /application\\/pdf/i.test(String(file.type || ''));"), 'app: определение PDF');
  assert.ok(app.includes('try { parsed = await M.parsePdfTransactions(buf); }') && app.includes("catch (e) { toast('Не удалось прочитать PDF: сохраните выписку как CSV или Excel', 'error'); return; }"), 'app: разбор PDF в try/catch');
  assert.ok(app.includes("parsed.error === 'norows'") && app.includes("parsed.error === 'notext'") && app.includes("parsed.error === 'limit'") && app.includes("parsed.error === 'unsupported'"), 'app: понятные ошибки PDF');
  assert.ok(html.includes('Импорт выписки (CSV, Excel, PDF)'), 'index: пункт меню');
  assert.ok(html.includes('PDF-выписки с текстовым слоем (0.7.70') && html.includes('Сканы и скриншоты приложение не читает') && !html.includes('PDF и скриншоты приложение не читает'), 'index: подсказка про PDF без противоречия');
  assert.ok(readme.includes('Импорт выписки (CSV, Excel, PDF)') && readme.includes('### Импорт и экспорт CSV, Excel и PDF'), 'README: PDF в импорте');
  assert.ok(readme.includes('PDF-выписку с текстовым слоем'), 'README: PDF с текстовым слоем');
  assert.ok(dev.includes('## Версия 0.7.74'), 'DEVELOPMENT: раздел 0.7.70');
});

test('smoke 0.7.71: предпросмотр операций в окне импорта выписки', () => {
  const base = new URL('./', import.meta.url);
  const read = (rel) => readFileSync(new URL(rel, base), 'utf8');
  const app = read('app.js'), html = read('index.html'), css = read('styles.css'), dev = read('DEVELOPMENT.md');
  assert.ok(html.includes('id="csvPreview"') && html.includes('Распознанные операции'), 'index: блок предпросмотра');
  assert.ok(app.includes('function renderCsvPreview(parsed)') && app.includes('renderCsvPreview(parsed);'), 'app: отрисовка предпросмотра');
  assert.ok(app.includes("className = 'csv-preview-row'") && app.includes("'… и ещё '") && app.includes("it.type === 'expense' ? '−'"), 'app: строки, знаки и «и ещё N»');
  assert.ok(css.includes('.csv-preview {') && css.includes('.csv-preview-sum.is-income') && css.includes('.csv-preview-sum.is-expense'), 'styles: предпросмотр');
  assert.ok(dev.includes('## Версия 0.7.74'), 'DEVELOPMENT: раздел 0.7.71');
});

test('0.7.72: список операций порциями — окно и «Показать ещё»', () => {
  assert.deepEqual(F.listWindow(0, 200, 200), { shown: 0, more: 0, nextLimit: 400 });
  assert.deepEqual(F.listWindow(150, 200, 200), { shown: 150, more: 0, nextLimit: 400 });
  assert.deepEqual(F.listWindow(833, 200, 200), { shown: 200, more: 633, nextLimit: 400 });
  assert.deepEqual(F.listWindow(833, 400, 200), { shown: 400, more: 433, nextLimit: 600 });
  assert.deepEqual(F.listWindow(833, 800, 200), { shown: 800, more: 33, nextLimit: 1000 });
  assert.deepEqual(F.listWindow(833, 1000, 200), { shown: 833, more: 0, nextLimit: 1200 });
  // лимит меньше страницы / мусор → страница по умолчанию
  assert.deepEqual(F.listWindow(500, 50, 200), { shown: 200, more: 300, nextLimit: 400 });
  assert.deepEqual(F.listWindow(500, NaN, 200), { shown: 200, more: 300, nextLimit: 400 });
  assert.deepEqual(F.listWindow(500, 100, 0), { shown: 200, more: 300, nextLimit: 400 });
  assert.deepEqual(F.listWindow('x', -5, 50), { shown: 0, more: 0, nextLimit: 100 });
});

test('smoke 0.7.72: порционный список операций и debounce поиска', () => {
  const base = new URL('./', import.meta.url);
  const read = (rel) => readFileSync(new URL(rel, base), 'utf8');
  const app = read('app.js'), css = read('styles.css'), dev = read('DEVELOPMENT.md');
  assert.ok(app.includes('const LIST_PAGE_SIZE = 200;'), 'app: размер порции');
  assert.ok(app.includes('state.listLimit += LIST_PAGE_SIZE;') && app.includes("closest('#listMoreBtn')"), 'app: «Показать ещё»');
  assert.ok(app.includes("const nb = $('listMoreBtn');") && app.includes('if (nb) { try { nb.focus(); } catch (e2)') && app.includes("note.setAttribute('aria-live', 'polite');"), 'app: фокус на кнопке и aria-live после «Показать ещё»');
  assert.ok(app.includes('const win = M.listWindow(page.length, state.listLimit, LIST_PAGE_SIZE);') && app.includes('page.slice(0, win.shown).forEach'), 'app: рендер только порции');
  assert.ok(app.includes('const filterKey = JSON.stringify([state.profile ? state.profile.id : \'\', monthStartValue(), state.view.mode, state.view.anchor, state.filter, state.query, state.accountFilter, state.tagFilter]);') && app.includes('if (filterKey !== state.listKey) { state.listKey = filterKey; state.listLimit = LIST_PAGE_SIZE; }'), 'app: сброс порции при смене профиля/начала месяца/фильтра');
  assert.ok(app.includes("searchTimer = setTimeout(function () { searchTimer = null; renderList(); }, 200);"), 'app: debounce поиска');
  assert.ok(css.includes('.list-more-wrap {') && css.includes('.list-more-note {'), 'styles: «Показать ещё»');
  assert.ok(dev.includes('## Версия 0.7.74'), 'DEVELOPMENT: раздел 0.7.72');
});

test('smoke 0.7.73: UX главной — итоги без дубля, компактные пустые секции, липкие кнопки формы', () => {
  const base = new URL('./', import.meta.url);
  const read = (rel) => readFileSync(new URL(rel, base), 'utf8');
  const app = read('app.js'), html = read('index.html'), css = read('styles.css'), dev = read('DEVELOPMENT.md');
  assert.ok(app.includes('if (!adv.over && M.freeMoney(state.data, today, state.view, getRates()).active) return;'), 'app: совет не дублирует строку свободных денег');
  assert.ok(app.includes("if (f.upcomingNet) text += ' · регулярные до конца периода: '") && app.includes("if (f.plannedNet) text += ' · план: '"), 'app: нулевые части freeLine не выводятся');
  assert.ok(html.includes('Пока пусто — добавьте долг, кредит или рассрочку.') && html.includes('Пока пусто — запланируйте доход или расход на месяц.'), 'index: короткие заглушки');
  assert.ok(!html.includes('Кредиты, рассрочки и долги знакомым'), 'index: старая длинная заглушка убрана');
  assert.ok(css.includes('.sheet-inner > .sheet-actions:not(.no-sticky) { position: sticky;'), 'styles: липкие кнопки формы (кроме no-sticky)');
  assert.ok(html.includes('<div class="sheet-actions no-sticky">') && html.includes('id="profilesCreateBtn"'), 'index: в «Профилях» панели без sticky');
  const prof = (html.match(/<dialog id="profilesDialog"[\s\S]*?<\/dialog>/) || [''])[0];
  assert.equal((prof.match(/class="sheet-actions"/g) || []).length, 0, 'index: в «Профилях» нет липких панелей (две панели не перекрываются)');
  assert.ok(css.includes('.debt-section > .empty, .plan-section > .empty {'), 'styles: компактные пустые секции');
  assert.ok(dev.includes('## Версия 0.7.74'), 'DEVELOPMENT: раздел 0.7.73');
});

test('0.7.74: PDF-уточнения — минусы-тире, англ. тысячи, даты, лимит потоков, preview и границы', async () => {
  // Unicode-минус и тире — расход, плюс — доход; пробел после знака допустим
  const items = F.parsePdfStatementLines([
    '01.12.2026 −1 250,00 Пятёрочка',
    '02.12.2026 –300,00 Кафе',
    '03.12.2026 —50,00 Такси',
    '04.12.2026 +500,00 Возврат',
    '05.12.2026 − 200,00 Пробел после минуса'
  ].join('\n'));
  assert.equal(items.length, 5);
  assert.equal(items[0].amount, -125000);
  assert.equal(items[0].comment, 'Пятёрочка');
  assert.equal(items[1].amount, -30000);
  assert.equal(items[1].comment, 'Кафе');
  assert.equal(items[2].amount, -5000);
  assert.equal(items[2].comment, 'Такси');
  assert.equal(items[3].amount, 50000);
  assert.equal(items[3].comment, 'Возврат');
  assert.equal(items[4].amount, -20000);
  assert.equal(items[4].comment, 'Пробел после минуса');
  // «1,250.00» (запятая — тысячи, точка — копейки) не режется в 1,25
  const en = F.parsePdfStatementLines('05.12.2026 -1,250.00 Coffee\n06.12.2026 1,250.50 Big\n07.12.2026 1,250,000.00 Mega');
  assert.equal(en[0].amount, -125000);
  assert.equal(en[0].comment, 'Coffee');
  assert.equal(en[1].amount, 125050);
  assert.equal(en[2].amount, 125000000);
  // граница слова в служебных строках: «Остаточный платёж» не отсекается, «Остаток…» отсекается
  const sw = F.parsePdfStatementLines('08.12.2026 100,00 Остаточный платёж\n09.12.2026 100,00 Остаток на конец дня');
  assert.equal(sw.length, 1);
  assert.equal(sw[0].comment, 'Остаточный платёж');
  // pdfItemsToCsvTransactions: невалидные даты пропускаются, комментарий обрезается до 200 символов
  const cv = F.pdfItemsToCsvTransactions([
    { date: '2026-02-30', amount: -100, comment: 'Битая дата' },
    { date: 'abc', amount: -100, comment: 'Битая дата 2' },
    { date: '2026-12-01', amount: -100, comment: 'Икс'.repeat(150) }
  ]);
  assert.equal(cv.length, 1);
  assert.equal(cv[0].date, '2026-12-01');
  assert.equal(cv[0].comment.length, 200);
  // csvPreviewRows: первые 8 и «ещё N»
  assert.deepEqual(F.csvPreviewRows(Array.from({ length: 10 }, (_, i) => i), 8), { rows: [0, 1, 2, 3, 4, 5, 6, 7], more: 2, total: 10 });
  assert.deepEqual(F.csvPreviewRows([1, 2, 3], 8), { rows: [1, 2, 3], more: 0, total: 3 });
  assert.deepEqual(F.csvPreviewRows(null, 8), { rows: [], more: 0, total: 0 });
  assert.equal(F.csvPreviewRows(Array.from({ length: 12 }, (_, i) => i), NaN).rows.length, 8);
  // TJ-кернинг: -120 — пробел, -119 — без пробела
  const pdfWith = (content, n) => {
    const streams = [];
    for (let i = 0; i < n; i++) {
      const z = zlib.deflateSync(Buffer.from(i === 0 ? content : 'BT (x) Tj ET', 'latin1'));
      streams.push(Buffer.from((i + 1) + ' 0 obj << /Length ' + z.length + ' /Filter /FlateDecode >> stream\n', 'latin1'), z, Buffer.from('\nendstream endobj\n', 'latin1'));
    }
    return new Uint8Array(Buffer.concat([Buffer.from('%PDF-1.4\n', 'latin1'), ...streams, Buffer.from('%%EOF\n', 'latin1')]));
  };
  const r120 = await F.extractPdfText(pdfWith('BT [(01.12.2026) -120 (100,00)] TJ ET', 1));
  assert.deepEqual(r120.lines, ['01.12.2026 100,00']);
  const r119 = await F.extractPdfText(pdfWith('BT [(01.12.2026) -119 (100,00)] TJ ET', 1));
  assert.deepEqual(r119.lines, ['01.12.2026100,00']);
  // >40 потоков контента — явная ошибка limit (без молчаливой потери страниц); ровно 40 — ок
  assert.deepEqual(await F.extractPdfText(pdfWith('BT (x) Tj ET', 41)), { ok: false, error: 'limit' });
  const r40 = await F.extractPdfText(pdfWith('BT (x) Tj ET', 40));
  assert.equal(r40.ok, true);
  assert.equal(r40.lines.length, 40);
});

test('smoke 0.7.74: тексты и мелочи — «Подробнее» в курсах и плане долгов, отчёт, поиск, период', () => {
  const base = new URL('./', import.meta.url);
  const read = (rel) => readFileSync(new URL(rel, base), 'utf8');
  const app = read('app.js'), html = read('index.html'), css = read('styles.css'), dev = read('DEVELOPMENT.md');
  assert.ok((html.match(/<details class="note-fold">/g) || []).length >= 2, 'index: сворачиваемые подсказки (курсы, план долгов)');
  assert.ok(html.includes('Подробнее о курсах и автообновлении') && html.includes('Как считается план'), 'index: подписи «Подробнее»');
  assert.ok(html.includes('Курсы хранятся только на этом устройстве; обновите их из ЦБ РФ и с CoinGecko или введите вручную.'), 'index: короткая подсказка в курсах');
  assert.ok(!html.includes('id="ratesEmpty"') && app.includes("const re = $('ratesEmpty');") && app.includes('if (re) re.hidden = codes.length > 0;'), 'дубль «Курсов пока нет» убран, app устойчив к отсутствию элемента');
  assert.ok(html.includes('Автоматически обновлять курсы ЦБ РФ и криптовалют при открытии и возврате (если им больше 6 часов;'), 'index: короткая подпись галочки');
  assert.ok(html.includes('placeholder="Поиск: категория, комментарий, тег"'), 'index: короткий placeholder поиска');
  assert.ok(app.includes("fmt(Math.abs(delta)).replace(' ₽', '\\u00a0₽')"), 'app: «₽» не отрывается в отчёте');
  assert.ok(app.includes('const pv = M.csvPreviewRows(list, 8);') && app.includes('if (pv.more > 0) {'), 'app: окно предпросмотра считается в модели');
  assert.ok(app.includes('return st.getItem(RATES_AUTO_KEY) === val;'), 'app: setRatesAuto возвращает успех по факту записи');
  assert.ok(html.includes('Выписка банка CSV, Excel (.xlsx) или PDF с текстовым слоем'), 'index: подпись пункта импорта упоминает PDF');
  assert.ok(css.includes('.period-top { display: flex; align-items: center; gap: 8px; max-width: 560px;'), 'styles: стрелки периода ближе к заголовку');
  assert.ok(css.includes('.note-fold > summary {'), 'styles: «Подробнее»');
  assert.ok(dev.includes('## Версия 0.7.74'), 'DEVELOPMENT: раздел 0.7.74');
});

test('smoke 0.7.64: совместимость CSS (фолбэки color-mix и dvh) и доки', () => {
  const base = new URL('./', import.meta.url);
  const read = (rel) => readFileSync(new URL(rel, base), 'utf8');
  const css = read('styles.css'), readme = read('README.md').replace(/\s+/g, ' '), dev = read('DEVELOPMENT.md');
  assert.ok(css.includes('-webkit-backdrop-filter: blur(14px);') && css.includes('-webkit-backdrop-filter: blur(3px);'), 'backdrop-filter с -webkit-');
  const lines = css.split(/\r?\n/);
  const tlines = lines.map((l) => l.trim());
  // точные значения фолбэков перед color-mix (9 мест)
  const colorPairs = [
    ['background: var(--bg);', 'background: color-mix(in srgb, var(--bg) 82%, transparent);'],
    ['border-color: var(--expense);', 'border-color: color-mix(in srgb, var(--expense) 35%, var(--border));'],
    ['border: 1px solid var(--warn);', 'border: 1px solid color-mix(in srgb, var(--warn) 45%, transparent);'],
    ['background: var(--accent-soft);', 'background: color-mix(in srgb, var(--accent) 18%, transparent);'],
    ['background: var(--surface-2);', 'background: color-mix(in srgb, var(--muted) 18%, transparent);'],
    ['border: 1px solid var(--expense);', 'border: 1px solid color-mix(in srgb, var(--expense) 40%, transparent);']
  ];
  for (const [fb, mx] of colorPairs) {
    const i = tlines.indexOf(mx);
    assert.ok(i > 0 && tlines[i - 1] === fb, 'фолбэк перед color-mix: ' + mx);
  }
  for (const same of [
    '.btn-danger:hover { background: var(--expense-soft); background: color-mix(in srgb, var(--expense) 18%, transparent); }',
    '.toast-error { border-color: var(--expense); border-color: color-mix(in srgb, var(--expense) 55%, var(--border)); }',
    '.toast-ok { border-color: var(--income); border-color: color-mix(in srgb, var(--income) 55%, var(--border)); }'
  ]) assert.ok(tlines.includes(same), 'фолбэк в той же строке: ' + same);
  // точные значения фолбэков перед dvh (5 мест)
  for (const [fb, dv] of [['min-height: 100vh;', 'min-height: 100dvh;'], ['max-height: 46vh;', 'max-height: 46dvh;'], ['max-height: calc(100vh - 24px);', 'max-height: calc(100dvh - 24px);']]) {
    let idx = -1, count = 0;
    while ((idx = tlines.indexOf(dv, idx + 1)) !== -1) {
      count += 1;
      assert.equal(tlines[idx - 1], fb, 'фолбэк vh перед: ' + dv);
    }
    assert.ok(count >= 1, 'dvh есть: ' + dv);
  }
  assert.ok(tlines.includes('.account-list { display: flex; flex-direction: column; gap: 8px; max-height: 46vh; max-height: 46dvh; overflow-y: auto; padding: 2px; }'), 'фолбэк vh у account-list');
  assert.ok(readme.includes('нужен iOS 15.4+ и новее'), 'README: iPhone iOS 15.4+');
  assert.ok(readme.includes('пока приложение на экране — сразу, 0.7.63'), 'README: уведомления в реальном времени');
  assert.ok(readme.includes('В Firefox и на iPhone нет авто-бэкапа в файл'), 'README: ограничения браузеров');
  assert.ok(dev.includes('## Версия 0.7.74'), 'DEVELOPMENT: раздел 0.7.64');
});

function indexText(html) {
  return String(html).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
}
