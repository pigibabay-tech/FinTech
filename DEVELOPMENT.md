# FinTech — технические заметки

Детали реализации для разработки и поддержки. Пользовательское описание — в
[README.md](README.md).

Статический сайт без сборки и зависимостей: HTML + CSS + классические JS-скрипты
(не ES-модули в браузере). Публикуется GitHub Pages из корня ветки `main` по
адресу https://pigibabay-tech.github.io/FinTech/.

## Состав

| Файл | Назначение |
|---|---|
| `index.html` | Разметка одного экрана, SVG-спрайт иконок, диалоги операции и данных |
| `styles.css` | Fintech Minimal: CSS-переменные тем, адаптив ПК/телефон, safe-area, `prefers-reduced-motion` |
| `model.js` | Чистая модель учёта (UMD: `window.FinModel` / `module.exports`), без DOM, сети и хранилища |
| `app.js` | Интерфейс, рендер, события, хранилище, бэкап, регистрация service worker |
| `model.test.mjs` | Тесты модели на `node --test` |
| `sw.js` | Service worker: офлайн-кэш оболочки |
| `manifest.json` | PWA-манифест (`version`, иконки `any`/`maskable`) |
| `icons/` | `icon-192.png`, `icon-512.png`, `favicon.svg` |
| `README.md`, `DEVELOPMENT.md`, `LICENSE` | Документация и лицензия MIT |
| `fintech-receipts` (IndexedDB) | Фото чеков (store `receipts`, ключ `id` — id операции); локально, не в JSON-бэкап |
| `desktop/` | Windows-обёртка: `Program.cs` (WinForms + WebView2), `app.manifest`, `build.ps1` |
| `android/` | Android-обёртка: `AndroidManifest.xml`, `src/.../MainActivity.java` (WebView), `build.ps1` |

Внешних библиотек, CDN, шрифтов и сетевых запросов нет.

## Локальный запуск и проверки

```bash
# любой статический сервер из корня проекта:
python -m http.server 8080
# открыть http://localhost:8080/
```

Для `file://` приложение работает как обычный сайт, но service worker не
регистрируется (нужен `https://` или `localhost`/`127.0.0.1`).

```bash
node --test model.test.mjs   # 348 тестов: деньги, даты/периоды, валидация,
                             # нормализация/миграция, импорт/экспорт, хранилище,
                             # совет «сколько можно тратить», регулярные платежи
                             # (nextDate), CSV-импорт/экспорт, бюджеты,
                             # цели, счета и переводы, планы и отчёты, теги,
                             # подкатегории, оформление категорий, шаблоны
                             # операций, контракт «M.* из app.js есть в экспорте
                             # модели», статические инварианты оболочки
                             # (manifest/SW/иконки/HTML, без внешних ссылок,
                             # innerHTML, eval)
node --check app.js
node --check sw.js
```

## Модель (`model.js`)

Деньги — **целые копейки** (`amount`), никаких плавающих рублей в расчётах.
Даты — строки `YYYY-MM-DD` по локальному календарю; функции не используют
`toISOString` для дат, чтобы не уезжать в UTC.

- `parseAmountToKopecks(str|number)` — строка вида `1 234,56`, `1234.5`, `100`
  (пробелы, в т.ч. NBSP/NNBSP, как разделители тысяч; не более 2 знаков после
  разделителя; `> 0`; максимум `MAX_AMOUNT_KOPECKS = 1_000_000_000_000`, т.е.
  10 млрд ₽). Иначе `null`.
- `formatKopecks(kopecks)` — `1 234,56 ₽`, `-100,50 ₽`.
- Даты: `parseDateStr`, `isValidDateStr` (реальные даты, високосные годы),
  `todayStr(now)`, `daysInMonth`, `addDaysStr`.
- Периоды: `getPeriod({mode, anchor})` → `{mode, anchor, start, end, days, label,
  hint}`; `mode` ∈ `PERIOD_MODES = ['day','week','month','year']`. Неделя —
  с понедельника по воскресенье. `shiftAnchor(view, dir)` сдвигает якорь с
  сохранением «дня месяца» (31 января → 28/29 февраля). `canGoForward(view,
  today)` — только если период полностью в прошлом (`end < today`).
- Транзакции: `buildTransaction(input, opts)` → `{ok:true, tx}` или
  `{ok:false, error}` (`type|amount|category|subcategory|tags|date|comment`).
  Лимиты: `MAX_CATEGORY_LEN = 60`, `MAX_COMMENT_LEN = 200`, теги и
  подкатегории — см. 0.7.0 ниже. `addTransaction`, `editTransaction`
  (сохраняет `id` и `createdAt`), `removeTransaction` — иммутабельные,
  возвращают новый `data`.
- Запросы: `listTransactions(data, {view, type, query, tag})` (сортировка: дата
  по убыванию, затем `createdAt`, затем `id`; `query` — подстрока в категории,
  подкатегории, комментарии или тегах по отдельности, поля не склеиваются;
  `tag` — точное совпадение тега без регистра и ведущих `#`), `computeKpis(txs)` →
  `{income, expense, balance, count}`, `categoryBreakdown(txs, type)` (доли по
  категориям, по убыванию суммы), `daysElapsed(view, today)`,
  `averageDailySpend(txs, view, today)` (расходы / прошедшие дни, округление до
  копейки), `seriesData(data, view)` — для недели 7 дней, для месяца дни
  месяца, для года 12 месяцев; для дня `null`.
- Совет «сколько можно тратить»: `budgetAdvice(txs, view, today)` →
  `{active: true, income, expense, free, daysLeft, daysTotal, over, perDay}` для
  текущего периода с доходами (`free = income − expense`, `daysLeft` включает
  сегодня, `perDay = round(free / daysLeft)` при `free > 0`); иначе
  `{active: false, reason: 'day'|'no_income'|'not_current'|'period'}` (режим
  «день» — всегда `day`).
- Регулярные платежи (ежемесячные): `firstRecurringDate(day, today)` — ближайшая
  дата с днём `day` (если в этом месяце уже прошло — следующий месяц; день
  обрезается по числу дней месяца); `buildRecurring` / `addRecurring` /
  `editRecurring` (можно менять поля и `active`) / `removeRecurring` (операции
  остаются). Шаблон хранит `startDate` (первое допустимое срабатывание) и
  `nextDate` (дата следующего срабатывания, изначально = `startDate`).
  `applyRecurring(data, today, opts)` создаёт операции за даты с `nextDate` по
  `today` включительно (даты раньше `startDate` пропускаются) и сдвигает
  `nextDate` на следующую дату, поэтому повторный вызов дублей не делает, а
  удалённая пользователем операция не создаётся заново. Нижняя граница —
  `max(startDate, nextDate)`: даты раньше `nextDate` (например, после смены дня
  шаблона или импорта с `nextDate` посреди месяца) не создаются задним числом.
  id операции `rec-<id шаблона>-<YYYY-MM-DD>`; предел догона — `MAX_RECURRING_CATCHUP_MONTHS`
  (1200 месяцев) на шаблон за один запуск (0.7.66; было 240).
  Активность принимает `true/false`, `1/0`, `"true"/"false"`.
- CSV (0.5.0, расширено в 0.7.0 и 0.7.1): `toCsv(data)` —
  `Дата;Тип;Категория;Подкатегория;Сумма;Комментарий;Счёт;Счёт получателя;Теги;Валюта;Сумма в валюте;Курс`
  (`;`, суммы `-1234,56`, кавычки и `""` по RFC 4180, сортировка по дате; у
  перевода `Тип=Перевод`, категория/подкатегория/теги/валюта пустые, сумма
  положительная, счёт и счёт получателя; у дохода/расхода — имя счёта;
  подкатегория — после категории, теги — через `, `; у валютной операции
  «Сумма» в рублях, далее код валюты, сумма в валюте со знаком и курс
  `formatRate`; у рублёвой — три пустые колонки; старые 9 и 7 колонок без
  новых полей тоже читаются; «Сумма в валюте»/«Курс» нужны только вместе с
  «Валютой», иначе строка — в рублях). `parseCsvTransactions(text)`
  → `{ok, transactions, skipped}` или `{ok:false, error:'empty'|'format'}`:
  в первых 25 строках ищется строка заголовков (есть колонки «дата»/date и
  «сумма»/amount/sum; имена колонок короткие, без цифр — строки-значения вида
  «Дата формирования: 27.12.2026, сумма: 100,00» заголовком не считаются;
  преамбула банка может быть любой длины), разделитель (`;`, `,`, таб)
  определяется по этой строке; кавычки и `""` поддержаны; даты
  `YYYY-MM-DD`, `DD.MM.YYYY`, `DD.MM.YY`, `DD/MM/YYYY`; суммы с пробелами/
  запятой/точкой/`₽`/RUB, знак `+`/`-`; тип — по колонке «Тип операции»
  («расход/списание/дебет/debit/expense» или «доход/поступление/кредит/income/
  credit») или по знаку суммы; колонка «Тип» со значением «Перевод»/transfer
  даёт перевод; категория по умолчанию «Другое», лимиты 60/200. Колонки
  подкатегории (`подкатегория`/subcategory) и тегов (`теги`/tags) ищутся по
  имени среди заголовков (если в заголовке есть только «Подкатегория» без
  «Категории», она не подменяет категорию); подкатегория чистится до 40
  символов, теги — терпимо до 8 штук по 30 символов. Колонки счёта
  (`счет`/account, `счет получателя`) необязательны; если их нет — в строке
  нет `accountName` (старые тесты и CSV работают как раньше).
  `importCsvTransactions(data, list, opts)` добавляет операции с id
  `csv-<хэш>` (одинаковые строки файла получают суффикс `-2`, `-3`; повторный
  импорт того же файла считает их дублями), возвращает
  `{data, added, duplicates, skipped}`. Счёт строки: `item.accountId` → имя
  `item.accountName` (без учёта регистра) → `opts.accountId` → «Основной»;
  ключ дедупликации для «Основного» прежний (id старых CSV-операций не
  меняются), для своего счёта/перевода в ключ входит счёт; подкатегория и
  теги в ключ не входят. Перевод импортируется, только если оба счёта найдены
  по имени/id и различаются; иначе строка считается в `skipped`.
- `normalizeData(raw)` принимает новый формат `{version, transactions,
  recurring}` и старый массив (суммы в рублях → копейки); битые записи и дубли
  `id` отбрасываются; пустая категория → «Другое». В новом формате битая дата —
  брак; в старом дата может восстанавливаться из `createdAt`/`ts`. Битые
  шаблоны регулярных отбрасываются; без `startDate` шаблон получает ближайшую
  дату, `nextDate` не может быть раньше `startDate`; длинные категория и
  комментарий обрезаются (60/200).
- В `importData` в `skipped` входят и отброшенные/дублирующиеся шаблоны
  `recurring` (наряду с битыми операциями).
- Категории — стандартные наборы `CATEGORY_SETS` (ключи — русские строки) плюс
  пользовательские списки из необязательного раздела данных `categories` (см.
  версию 0.3.0). Интерфейс получает действующий список через
  `listCategories(data, type)`; у своих категорий иконка `tag`, цвет — по хэшу
  названия. При импорте возможны произвольные категории — они показываются
  чипом, даже если их нет в текущем списке.

## Форматы данных и хранилище

`localStorage`:

- `fintech.data.v1` — `{version: 1, transactions: [{id, type, amount, category,
  date, comment, createdAt}], recurring: [{id, type, amount, category, comment,
  day, active, startDate, nextDate, createdAt}]}` (`amount` — копейки, `type` —
  `income|expense`, `day` — 1–31) плюс необязательные непустые `budgets`,
  `goals`, `categories`, `accounts` (см. версии 0.3.0 и 0.5.0; `categories`
  хранится, только если список отличается от стандартного; `accounts` — если
  отличается от одного неявного «Основного»), `plans`, `settings` (0.6.0),
  `subcategories`, `categoryStyles`, `templates` (0.7.0); у операций
  дохода/расхода необязательные `subcategory`, `tags`, а с 0.7.1 — `currency`
  (код ISO 4217 иностранной валюты; нет = рубли), `fxAmount` (копейки валюты) и
  `rate` (рублей за 1 единицу валюты × `RATE_SCALE = 1e8`, целое); `amount`
  всегда в копейках рублей и при наличии валюты пересчитывается из
  `fxAmount × rate` (округление через BigInt). `version` остался `1`: данные и
  бэкапы версии 1.0 (без `recurring`) читаются, `recurring` становится `[]`;
  шаблоны без `nextDate` получают `nextDate = startDate`.
- **Счета и переводы (0.5.0):** `accounts: [{id, name, kind:
  'cash'|'card'|'savings'|'other', initial (копейки ≥ 0), excluded, archived,
  createdAt}]` (до `MAX_ACCOUNTS = 20` вместе с «Основным», имя 1–40,
  уникальность без регистра); неявный счёт `id: 'default'` («Основной», карта,
  initial 0) не пишется в данные, пока его не изменили. У операции/шаблона —
  необязательный `accountId` (для `default` не пишется); перевод —
  `{id, type:'transfer', amount>0, category:'', date, comment, createdAt,
  toAccountId, accountId?}` (`accountId` — откуда, опущен для «Основного»,
  `toAccountId` — куда, счета различаются). Неизвестный/битый `accountId` у
  дохода/расхода при нормализации → «Основной»; битый перевод (нет счёта
  назначения, счета равны) отбрасывается и считается в `skipped` при импорте.
  Переводы не входят в доходы/расходы, KPI (`computeKpis`), категории,
  `seriesData`, бюджеты, средний расход и совет, но меняют остатки счетов;
  `excluded` исключает счёт только из «Всего на счетах» (`accountBalances`),
  `archived` — из форм, дашборда и итога; последний активный счёт архивировать
  нельзя, удалять можно только счёт без операций/шаблонов, `default` не
  удаляется. `listTransactions` принимает `opts.accountId` (перевод матчится
  по обоим счетам) и `type:'transfer'`.
  Функции: `validAccountId`, `listAccounts`, `accountBalances`,
  `buildAccount`, `addAccount`, `editAccount` (ошибки `name`/`duplicate`/
  `limit`/`amount`/`kind`/`not_found`/`last`), `removeAccount`
  (`not_found`/`default`/`in_use`), `DEFAULT_ACCOUNT_ID`,
  `DEFAULT_ACCOUNT_NAME`, `ACCOUNT_KINDS`, `MAX_ACCOUNTS`,
  `MAX_ACCOUNT_NAME_LEN`. `buildTransaction`/`addTransaction`/`editTransaction`
  поддерживают `transfer` и `accountId` (`account`/`toAccount` — нет счёта,
  архивный для нового выбора; правка старой операции на архивном счёте без
  смены счёта разрешена). `applyRecurring` переносит `accountId` шаблона в
  создаваемые операции; `profileHasContent` учитывает `accounts`.
- **Планы и настройки периода (0.6.0):** `plans: [{id, type:'income'|'expense',
  amount (копейки > 0), category (1–60), comment (0–200), monthly (bool),
  month ('' если monthly, иначе 'YYYY-MM'), createdAt}]` (до `MAX_PLANS = 50`;
  пустой раздел не хранится; битые/дубли id отбрасываются, при импорте — в
  `skipped`). Модель: `buildPlan`/`addPlan`/`editPlan`/`removePlan` (ошибки
  `type`, `amount`, `category`, `comment`, `month`, `limit`, `not_found`),
  `planStatus(data, view)` → `{key, period, items, plannedIncome,
  plannedExpense, plannedBalance, actualIncome, actualExpense, actualBalance,
  incomeShare, expenseShare}` (месяц периода с учётом `monthStart`; активны
  `monthly` или `month === key`; факт — по операциям этого месяца).
  `settings: {monthStart: 2..28}` (дефолт 1 не хранится; битые игнорируются):
  `setMonthStart(data, n)` (ошибка `value`), `monthStartOf(data)`;
  `getPeriod(view, monthStart)`, `shiftAnchor(view, dir, monthStart)`,
  `canGoForward(view, today, monthStart)`, `daysElapsed(view, today,
  monthStart)`, `averageDailySpend(txs, view, today, monthStart)`,
  `budgetAdvice(txs, view, today, monthStart)` принимают `monthStart` (2..28;
  месяц — с N-го числа по N−1 следующего; `listTransactions`, `seriesData`,
  `budgetStatus`, `planStatus`, `freeMoney`, `periodReport` берут его из
  `data.settings`). `freeMoney(data, today, view)` → для текущего периода (не
  «День»): `{active, balance (Всего на счетах), upcomingIncome/Expense/Net
  (регулярные с завтра до конца периода), free, daysLeft, perDay, over}`;
  `periodReport(data, view)` → `{period, previousPeriod, current, previous,
  delta, categories [{category, amount, prevAmount, delta, share}],
  subcategories (по категориям, где есть именованные подкатегории), savingsRate}`
  (предыдущий такой же период; переводы не учитываются).
- **Детализация трат (0.7.0):** все новые поля и разделы необязательные,
  пустые не хранятся, старые данные/бэкапы читаются без изменений.
  - Теги: `tags: string[]` у дохода/расхода (до `MAX_TAGS = 8`, каждый
    1–`MAX_TAG_LEN = 30`; trim, ведущие `#` убираются, внутренние пробелы
    схлопываются, дубли без регистра отбрасываются; у перевода игнорируются).
    `parseTagsInput` (строгий разбор формы: ошибка `tags`), `normalizeStoredTags`
    (терпимая чистка хранилища/CSV/бэкапа: лишнее отбрасывается молча).
    `buildTransaction`/`editTransaction` принимают `tags` (массив или строка
    через запятую). `listTransactions`: `query` ищет и по тегам/подкатегории,
    фильтр `tag` — точное совпадение без регистра и `#`.
  - Подкатегории: `subcategories: {expense: {[категория]: string[]}, income:
    {...}}` (на категорию до `MAX_SUBCATEGORIES_PER_CAT = 30`, имя 1–40
    символов, trim и схлопывание пробелов, уникальность без регистра, ключи
    категорий по регистру сводятся к одному написанию при нормализации).
    `listSubcategories(data, type, category)` (порядок добавления),
    `addSubcategory` (ошибки `type`, `category`, `name`, `duplicate`, `limit`),
    `removeSubcategory` (`type`, `category`, `not_found`; возвращает
    `removed`). `removeCategory` удаляет подкатегории удалённой категории,
    `resetCategories` очищает раздел. У операции `subcategory` (строка ≤ 40,
    побайтно после trim/схлопывания; у перевода игнорируется).
    `subcategoryBreakdown(txs, type, category)` → `[{subcategory, amount,
    share}]` (пустая подкатегория — `''`, сортировка по сумме, затем по
    алфавиту); `periodReport` добавляет `subcategories` только для категорий
    расходов, где есть именованные подкатегории.
  - Оформление категорий: `categoryStyles: {expense: {[категория]: {icon?,
    color?}}, income: {...}}` (до `MAX_CATEGORY_STYLES = 100` на тип; иконка —
    только из `CATEGORY_ICONS`, цвет `#rrggbb`, пустое не хранится).
    `categoryStyle(data, type, category)` → `{icon, color}` (иконка по
    умолчанию из `CATEGORY_SETS` без учёта регистра, иначе `tag`; `color:
    null` — авто-цвет в интерфейсе); `setCategoryStyle(data, type, category,
    patch)` (`icon`/`color`, `null`/`''` сбрасывает поле; ошибки `type`,
    `category`, `icon`, `color`; имя категории канонизируется по списку);
    `listCategories`/`addCategory` возвращают `icon`/`color`. Стиль удалённой
    категории сохраняется; `resetCategories` стили не трогает. Иконка по
    умолчанию для любой категории ищется без учёта регистра.
  - Шаблоны операций: `templates: [{id: 'tpl-…', type: 'income'|'expense',
    amount > 0, category (1–60), subcategory?, comment (0–200), tags?,
    accountId?, createdAt}]` (до `MAX_TEMPLATES = 30`, без переводов).
    `buildTemplate`/`addTemplate` (ошибки `type`, `amount`, `category`,
    `subcategory`, `comment`, `tags`, `account`, `duplicate`, `limit`),
    `removeTemplate` (`not_found`), `listTemplates` (копия).
    `templateSignature` сравнивает шаблоны без учёта регистра
    категории/подкатегории/тегов и порядка тегов, комментарий — с trim, счёт
    входит в подпись; одинаковый набор не дублируется (`duplicate`), в том
    числе при совпадении id. `accountId` в шаблоне необязателен; форма
    проверяет его среди активных счетов и при отсутствии/архиве берёт счёт по
    умолчанию. Битые шаблоны в бэкапе считаются в `skipped`.
  - `composeData(..., more)` — девятый параметр `{subcategories,
    categoryStyles, templates}`; все мутаторы сохраняют разделы через
    `extrasOf(base)`/`withExtras(base, patch)`. `exportData`/`importData`
    переносят разделы (пустые не пишутся), `profileHasContent` учитывает
    шаблоны, подкатегории и оформление.
- **Валюты и курсы (0.7.1):** базовая валюта — рубли (`BASE_CURRENCY = 'RUB'`);
  валютная операция дохода/расхода хранит `currency`, `fxAmount`, `rate`
  (`amount` — рубли, пересчитывается; у перевода валюта игнорируется). Список
  валют — `CBR_CURRENCIES` (RUB + 53 валюты ЦБ РФ с русскими названиями; XDR
  исключён), `isKnownCurrency`, `currencyName`. Функции: `convertFx(kopecks,
  rate)` (BigInt-округление до копейки), `parseRateInput`/`formatRate`
  (строка ↔ целое ×1e8, до 8 знаков), `formatForeign(kopecks, code)`,
  `parseCbrRates(xml)` (разбор `XML_daily.asp`: `Date="ДД.ММ.ГГГГ"`,
  `CharCode`/`Nominal`/`Value`, курс за 1 единицу; ошибки `empty`/`format`,
  XDR разбирается), `normalizeRates`, `applyCbrRates(parsed, opts)` (source
  `cbr`, date, fetchedAt), `setManualRate(current, code, value, opts)`
  (добавляет/заменяет одну валюту, source `manual`, date — сегодня),
  `loadRates(storage)`/`saveRates(storage, raw)` — отдельный ключ
  `fintech.rates.v1` (`{version:1, base:'RUB', source:'cbr'|'manual', date,
  fetchedAt, rates:{USD: 8197260000, …}}`), в профиль и JSON-бэкап курсы не
  входят. `buildTransaction`/`editTransaction` для валюты: ошибки `currency`,
  `fxAmount`, `rate` (и `amount` при пересчёте больше лимита); `editTransaction`
  пересчитывает рубли при смене курса/суммы валюты, при возврате в рубли
  оставляет пересчитанную сумму (или `patch.amount`), валютная операция →
  перевод сохраняет рубли. `normalizeStoredTx` принимает только полную
  валидную тройку и пересчитывает `amount` (битое молча отбрасывает).
  CSV: заголовок теперь из 12 колонок
  `Дата;Тип;Категория;Подкатегория;Сумма;Комментарий;Счёт;Счёт получателя;Теги;Валюта;Сумма в валюте;Курс`
  (старые 9 и 7 колонок читаются); импорт берёт валюту, только если есть все
  три колонки и значения валидны; дедупликация прежняя (по рублёвой сумме).
- `fintech.data.v1` и `finspa.transactions.v1` — ключи версий ≤ 0.3.0
  (`finspa.transactions.v1` — массив с суммами в рублях и полем `ts`).
  `loadData(storage)` по-прежнему читает оба и возвращает `{data, migrated}`;
  в 0.4.0 при первом запуске без профилей `migrateLegacyProfile(storage, now)`
  переносит их в профиль «Основной» и удаляет старые ключи (если удалить не
  удалось — ставит `migratedLegacy: true`, и после удаления профиля данные не
  «воскресают»). `loadData`/`saveData`/`clearData` оставлены для совместимости.
- **Профили (0.4.0):** индекс `fintech.profiles.v1` —
  `{version: 1, activeId, migratedLegacy, list: [{id, name, createdAt,
  updatedAt}]}`; данные профиля — отдельный ключ `fintech.data.p.<id>`
  (`profileKey(id)`) в том же формате, что `fintech.data.v1`. Модель:
  `PROFILES_KEY`, `PROFILE_KEY_PREFIX`, `MAX_PROFILES = 20`,
  `MAX_PROFILE_NAME_LEN = 40`; `loadProfiles(storage)` → `{list, activeId,
  migratedLegacy}` (битый индекс/мусорные записи отбрасываются),
  `createProfile(storage, name, data, {now, id})` (`name`/`duplicate` по
  регистронезависимому имени/`limit`/`storage`; делает профиль активным),
  `renameProfile`, `deleteProfile` (удаляет ключ данных; активным становится
  первый оставшийся или `null`), `setActiveProfile`, `readProfileData`
  (битый/отсутствующий ключ → пустые данные), `writeProfileData` (обновляет
  `updatedAt`; `false`, если профиля нет) / `clearProfileData`,
  `migrateLegacyProfile(storage, now)` → `{migrated, created, profile}`.
- `fintech.theme` — `dark|light`; при отсутствии читается старый `finspa.theme`.
- `fintech.lastBackupAt` — время последнего экспорта JSON/CSV или успешного
  авто-бэкапа (для напоминания о бэкапе).
- `fintech.rates.v1` (0.7.1) — курсы валют: `{version: 1, base: 'RUB', source:
  'cbr'|'manual', date: 'YYYY-MM-DD', fetchedAt, rates: {USD: 8197260000, …}}`
  (общие для всех профилей, в JSON-бэкап не входят); `fintech.rates.auto` —
  `'1'`/`'0'` (автообновление курсов при открытии/возврате; отсутствие ключа
  означает «включено», выключается только явным `'0'`).

Экспорт (`exportData(data, now, profileName)`): `{app: 'fintech', version: 1,
exportedAt: ISO, transactions, recurring}` плюс `budgets`, `goals`,
`categories`, `accounts`, `plans`, `settings`, `subcategories`,
`categoryStyles`, `templates`, если они есть, и `profileName` — только если
передано непустое; у операций сохраняются `accountId`/`toAccountId`,
`subcategory`, `tags`, а с 0.7.1 — `currency`/`fxAmount`/`rate`, у шаблонов —
`accountId`, если заданы. Импорт
(`importData(input)`) принимает строку/объект: формат экспорта,
`{transactions}` или старый массив (суммы в рублях → копейки); `recurring`,
`budgets`, `goals`, `categories`, `accounts`, `plans`, `settings`,
`subcategories`, `categoryStyles`, `templates` переносятся, если есть;
`profileName` возвращается в результате, только если он валиден. Ошибки:
`'json'` (не JSON) и `'format'` (не наш формат / чужой `app`). При частично
битом файле возвращает `{ok: true, data, imported, skipped}` (в `skipped`
считаются битые/дублирующиеся счета, операции/переводы, шаблоны регулярных,
бюджеты, цели, планы, категории и шаблоны операций; невалидный список
категорий заменяется стандартным и
считается в `skipped` по числу отброшенных записей).

Ошибки `localStorage` (недоступен, переполнен) не роняют приложение:
`saveData`/`clearData`/`writeProfileData`/`clearProfileData` возвращают `false`.
При ошибке сохранения `app.js` показывает баннер и работает в памяти; при
ошибке очистки — не показывает ложный успех, оставляет данные и выводит баннер.
Изменения в другой вкладке подхватываются по событию `storage`
(`fintech.profiles.v1`, `fintech.data.p.*`, старые ключи данных или полная
очистка `key === null`).

## Интерфейс (`app.js`, `index.html`, `styles.css`)

- Один экран; при пустой базе (нет ни операций, ни шаблонов, ни настроенных
  счетов, ни планов) показывается приветствие `#welcome`, иначе — `#dashboard`
  (счета, период, KPI, совет, свободные деньги, бюджеты, цели, план на месяц,
  графики, список, регулярные платежи).
- Планирование, отчёт и настройки (0.6.0): линия `#freeLine` под советом
  (`freeMoney`: «На счетах · регулярные до конца периода · свободно до конца
  периода · можно тратить в день»); секция «План на месяц» (`#planMonthLabel`,
  `#planSummary`, `#planList`, `#planEmpty`, `#addPlanBtn`) и диалог
  `#planDialog` (`#planForm`, `#planTypeSeg` доход/расход, `#planAmountInput`,
  `#planCatChips`, `#planCatsBtn` — «Настроить» категории, `#planMonthlyCheck`
  «Каждый месяц» (снят — пункт только на месяц выбранного периода,
  `#planMonthNote`), `#planCommentInput`, `#planError`, `#planDeleteBtn`);
  кнопка `#reportBtn` в баре периода и диалог `#reportDialog` (`#reportBody`:
  период и сравнение с предыдущим, карточки доходов/расходов/баланса с
  изменением и %, доля накоплений, таблица расходов по категориям); в «Данных»
  кнопка `#settingsBtn` (`#dataSettingsSub`) и диалог `#settingsDialog`
  (`#settingsForm`, `#monthStartSelect` 1–28, `#settingsSaveBtn`). `renderAll`
  вызывает `renderFreeLine()` и `renderPlans()`; периоды/совет/средний расход/
  сдвиг/бюджеты/план/отчёт используют `monthStartValue()` (`M.monthStartOf`).
  Диалоги `#planDialog`, `#reportDialog`, `#settingsDialog` закрываются по
  клику на фон; «Настроить» категории из плана синхронизирует чипы плана.
- Детализация трат (0.7.0): форма операции `#txDialog` — блок шаблонов
  `#tplBlock`/`#tplChips` (чипы: категория, знак суммы; клик подставляет
  тип/сумму/категорию/подкатегорию/комментарий/теги/счёт, дата остаётся
  сегодняшней, `applyTemplate`), поле «Теги» `#txTagsBlock`/`#tagsInput`
  (через запятую), блок подкатегории `#txSubcatBlock`/`#subcatSelect`
  («Без подкатегории» + подкатегории выбранной категории; показывается, если
  список непуст или у операции есть подкатегория; при смене категории/типа
  сбрасывается; у перевода скрыт), кнопка «В шаблон» `#txSaveTplBtn`
  (`saveTemplateFromForm`, тост «Шаблон сохранён» / ошибка в `#formError`).
  Список: `Категория · Подкатегория` и `#теги` в подстроке; иконка/цвет —
  `catStyle(type, category)` / `categoryColor(type, name)` во всех местах
  (планы, графики, список, регулярные, бюджеты, категории, шаблоны). Окно
  категорий `#catDialog`: у строки кнопки «Оформление» (иконка) и
  «Подкатегории» (ярлык) и удаление; панель `#catPanel` под списком
  (`buildCatPanel`): сетка иконок `CATEGORY_ICONS`, палитра `CAT_COLORS` +
  «Авто» + «Сброс» (изменения сохраняются сразу, `applyCategoryStyle`),
  чипы подкатегорий с удалением + поле и «Добавить» (`addSubcategory`,
  ошибки в `#catError`); делегирование кликов на весь `#catDialog`. Шаблоны:
  «Данные» → «Шаблоны операций» (`#dataTemplatesBtn`, `#dataTemplatesSub`) →
  диалог `#tplDialog` (`#tplList`, `#tplEmpty`, `#tplCount`, удаление
  `deleteTemplateById`). Отчёт `renderReport`: блок «Подкатегории расходов»
  под таблицей категорий (`.report-subcats`). `updateDataDialog` разводит
  «регулярных: N» и «шаблонов: N»; очистка/импорт учитывают новые разделы.
  Стили новых блоков — «Шаблоны операций (0.7.0)», `.cat-panel`/`.cat-*`,
  `.report-subcats` в `styles.css`. `syncOpenCatForms` сбрасывает
  несовместимую подкатегорию в открытой форме после правок категорий.
- Валюты и курсы (0.7.1): форма операции — `#txCurrencyBlock`/`#currencySelect`
  (RUB + 53 валюты), при иностранной валюте `#txFxBlock` виден: `#rateInput`
  («Курс, ₽ за 1 USD», при выборе валюты подставляется сохранённый курс,
  можно изменить), `#fxPreview` («≈ 9 000,00 ₽» — пересчёт по вводу суммы/курса),
  `#fxHint` (сохранённый курс/источник/дата или подсказка); поле суммы
  подписано «Сумма в USD», знак валюты — код; у перевода блоки валюты скрыты;
  шаблон из валютной операции сохраняется в рублях (пересчёт по текущему
  курсу), применение шаблона сбрасывает валюту на рубли. Список: сумма в
  рублях, в подстроке — «100,00 USD × 81,9726». «Данные» → `#dataRatesBtn`
  (`#dataRatesSub` — источник/дата) → диалог `#ratesDialog` (`#ratesStatus`,
  `#ratesAutoCheck` — ключ `fintech.rates.auto`, `#ratesUpdateBtn`,
  `#ratesError`, `#ratesCurrencySelect`, `#ratesRateInput`, `#ratesSaveBtn`,
  `#ratesList`/`#ratesEmpty`). `renderFxBlock`/`updateFxPreview`/
  `renderRatesDialog`/`refreshRatesFromCbr`/`maybeAutoUpdateRates`/
  `applyCbrXml`; запрос курсов: `nativeRatesKind()` → Windows
  (`chrome.webview.postMessage({type:'fetchRates', requestId})`, ответ
  `ratesResult`) или Android (`FinTechAndroid.fetchRates(id)`, ответ
  `window.__finRatesCb(id, ok, data)`), таймаут 20 с; в браузере кнопка
  показывает подсказку, ручной ввод работает везде. Автообновление: при
  запуске (`init`) и при возврате на вкладку (`visibilitychange`), если
  включено и курсам больше 6 часов; офлайн — последний кэш; `storage`-событие
  по ключам курсов обновляет кэш и открытые диалоги. Стили — блок «Валюты и
  курсы (0.7.1)» в `styles.css` (`framed` .fx-preview, .rates-*/.rate-*).
- Счета (0.5.0): секция `#accountsCards` на дашборде (активные счета: иконка
  типа, имя, остаток; бейдж «вне баланса») и `#accountsTotal` («Всего на
  счетах»). Диалог `#accountsDialog` (`#accountsList`: изменить, архивировать/
  вернуть, удалить; «+ Добавить счёт», «Готово») и `#accountDialog`
  (`#accountForm`, `#accountNameInput` с пресетами `#accountPresets` — Сбер,
  Т-Банк, Озон, Халва, Наличные, Накопительный; `#accountKindChips` — типы
  `ACCOUNT_KINDS`; `#accountInitialInput` — начальный остаток; чекбокс
  `#accountIncludedCheck` — «Учитывать в общем балансе»; ошибка `#accountError`).
  Пресет подставляет имя и тип (`suggestAccountKind`: наличные/накопления/карта),
  имя можно ввести любое. Форма операции: выбор счёта `#txAccountSelect` (+
  «Настроить» `#txAccountsBtn`, открывает `#accountDialog`), вкладка «Перевод»
  `#txTypeTransferBtn` (видна при ≥ 2 активных счетах), поля `#txFromSelect`/
  `#txToSelect`, блок категории `#txCategoryBlock` скрыт; для нового перевода
  «Куда» по умолчанию — не тот же счёт; `#txRepeatBtn` — копия операции с
  сегодняшней датой (в форме редактирования); при правке архивного счёта он
  остаётся в списке выбора. Форма регулярного платежа: `#recAccountSelect`.
  Список операций: фильтр `#accountFilter` («Все счета» + счета), у операций не
  с основного счёта в подписи — имя счёта, перевод — «Перевод: A → B» с иконкой
  `swap` и нейтральной суммой (без ±). Импорт CSV — диалог `#csvDialog`
  (`#csvSummary`, `#csvAccountSelect` — счёт для строк без счёта, «Добавить» /
  «Отмена»); после успеха передан выбранный счёт. «Данные», подтверждение
  импорта JSON и «Очистить всё» учитывают счета. Новые иконки спрайта:
  `i-card`, `i-swap`, `i-repeat`.
- Профили и стартовый экран (0.4.0): при запуске `loadInitialData` читает
  индекс; если профилей нет — пробует миграцию старых данных в «Основной»;
  один профиль открывается сразу (`openProfile`), ноль или несколько —
  показывается `#startScreen` (карточки `#startProfiles` — последний активный
  сверху; `#startCreateBtn`, `#startImportBtn`). В шапке — `#profileBtn` с
  названием (`#profileName`); на стартовом экране кнопки профиля, данных и
  добавления скрыты. `persist()` пишет в `writeProfileData` активного профиля.
  Диалог `#profilesDialog` (`#profilesList`: переключить, переименовать,
  удалить; создать; загрузить из файла; «На стартовый экран»; «Готово»),
  диалог `#profileDialog` (`#profileForm`, `#profileNameInput`, `#profileError`)
  — создание/переименование (имя по умолчанию «Личный», при занятом —
  «Профиль 2»…). `#profileImportInput` (один на приложение) загружает бэкап
  **как новый профиль**: имя — `profileName` из файла или «Импорт ДД.ММ.ГГГГ»,
  дубли получают « (2)»; текущий профиль не затирается. Импорт из «Данных»
  (`#importInput`) по-прежнему заменяет данные текущего профиля. Удаление
  профиля — с подтверждением; удаление текущего открывает единственный
  оставшийся или возвращает на стартовый экран. «Очистить все данные» очищает
  данные текущего профиля (`clearProfileData`), сам профиль остаётся. Экспорт
  JSON и авто-бэкап передают `profileName`. Иконка спрайта `i-user`; кнопка
  «Профили» также в диалоге данных (`#dataProfilesBtn`, `#dataProfileSub`).
- Совет «сколько можно тратить» (`#adviceLine`): показывается для текущего
  периода в режимах неделя/месяц/год; при доходах > 0 — «Свободно до конца
  периода · можно тратить в день · осталось N дней» (или «Перерасход»), без
  доходов — мягкая подсказка «Добавьте доход за период…».
- Регулярные платежи (`#recurringList`, `#recDialog`): форма «+ Добавить» (тип,
  сумма, категория, комментарий, день месяца 1–31; по умолчанию — сегодняшнее
  число). В списке — переключатель `role="switch"` (`aria-checked`) и удаление с
  подтверждением (созданные операции остаются). Шаблоны применяются
  `applyDueRecurring` при запуске, при возврате на вкладку (`visibilitychange`),
  после включения шаблона и при перечитывании данных из другой вкладки.
- CSV: импорт — `#importCsvInput`, файл читается как `ArrayBuffer` и
  декодируется как строгий UTF-8, при ошибке — `windows-1251`; перед
  добавлением — подтверждение с числом новых операций, дублей и пропущенных
  строк. Экспорт — `#exportCsvBtn`, имя `fintech-ГГГГ-ММ-ДД.csv`, содержимое
  `toCsv` с BOM `\uFEFF` (`text/csv;charset=utf-8`).
- Бэкап JSON/CSV доступен и когда операций нет, но есть шаблоны регулярных
  (экспорт JSON; CSV — только операции). Импорт JSON принимает файл с 0
  операций и шаблонами (`Импортировано: 0, шаблонов: N`); подтверждение замены
  показывает число операций и шаблонов.
- Мосты настольных обёрток: при `window.chrome.webview` (Windows-exe) или
  `window.FinTechAndroid` (Android) экспорт JSON/CSV идёт не через скачивание, а
  через `saveTextFile()`: `chrome.webview.postMessage({type:'saveFile', requestId,
  name, mime, text})` → C# `SaveFileDialog` → ответ `saveFileResult`; для Android
  `FinTechAndroid.saveFile(name, mime, text)` → `ACTION_CREATE_DOCUMENT` →
  `window.__finTechSaveResult(ok)`. При отмене диалога отметка о бэкапе и тост не
  ставятся. `data-platform` на `<html>` = `windows` / `android`.
- Напоминание о бэкапе: `#backupHint` в футере при ≥ 5 операциях и если бэкапа
  не было или прошло больше 14 дней (`BACKUP_REMIND_DAYS`); в диалоге данных —
  `#lastBackupNote` («Последний бэкап: ДД.ММ.ГГГГ ЧЧ:ММ»). Отметка ставится
  при экспорте JSON/CSV и успешном авто-бэкапе.
- Ярлык из манифеста `?new=1` — после запуска сразу открывается форма новой
  операции; на стартовом экране (профилей несколько) запоминается
  (`state.pendingNew`) и открывается после входа в профиль.
- Иконки — SVG-спрайт в `index.html` (`<symbol id="i-...">`, использование через
  `<use href="#i-...">`); динамически создаются `document.createElementNS`.
  Пользовательские строки выводятся через `textContent` (без `innerHTML`).
- Кольцо расходов — SVG-окружности с `stroke-dasharray`/`stroke-dashoffset`
  (`--cat-color` и цвета легенды — палитра `CAT_COLORS` по хэшу названия
  категории). Столбики динамики — HTML/CSS (`.bar-groups`, высота в % от
  максимума). Подписи месяцев/дней: `shouldLabel` — 1-е число, кратные 5 (не
  вплотную к концу) и последний день; для недели/года — все.
- Диалоги — нативные `<dialog>` (`showModal`), на узком экране — нижние шторки;
  закрытие по `Esc` и клику по затемнению. В форме операции `Enter` отправляет
  форму. Горячая клавиша `N`/`Т` (вне полей ввода и при закрытых диалогах) —
  новая операция.
- Темы: `data-theme="dark|light"` на `<html>`, по умолчанию тёмная; при
  переключении обновляются `meta[name=theme-color]` и `fintech.theme`. Цвета
  текста/акцентов в обеих темах — с контрастом не ниже 4.5:1 (WCAG AA).
- Тач-таргеты: основные кнопки, поля и шапка — 44 px; на телефоне вторичные
  (режимы периода, тип операции, фильтры, категории, «Сегодня») тоже 44 px,
  быстрые даты — 36 px.

### Авто-бэкап в файл (ПК и Android)

На ПК используется File System Access API (`window.showSaveFilePicker`); в
мобильных браузерах и на ПК без этого API кнопка скрыта. В Android-приложении
(0.7.9) — нативный мост `FinTechAndroid`: `chooseAutoBackupFile()` открывает
`ACTION_CREATE_DOCUMENT` (`REQ_AUTO_BACKUP = 1003`), выбранный URI сохраняется
в SharedPreferences `fintech_auto_backup` (`uri`, `name`) с
`takePersistableUriPermission`; `autoBackupInfo()` возвращает `{enabled, name}`
по `getPersistedUriPermissions()`; `writeAutoBackup(text)` пишет JSON в URI
(`openOutputStream(uri, "wt")`, UTF-8) и возвращает `ok` или текст ошибки;
`clearAutoBackup()` освобождает разрешение и чистит настройки. JS:
`ANDROID_BACKUP_SUPPORTED`, `AUTO_BACKUP_SUPPORTED = FSA_SUPPORTED ||
ANDROID_BACKUP_SUPPORTED`, у объекта `backup` поля `native`/`name`;
`window.__finTechAutoBackupChosen(ok, name)` приходит из `MainActivity`. Выбранный `FileSystemFileHandle`
хранится в IndexedDB (`fintech-meta`, store `kv`, ключ `backupHandle`). При
каждом `persist()` — отложенная запись (200 мс) `exportData` в файл
(`createWritable` → `write` → `close`). При запуске проверяется
`queryPermission({mode:'readwrite'})`: если не `granted`, статус `ask` —
разрешение запрашивается только по кнопке (`requestPermission`). Ошибка записи
показывается тостом и в диалоге данных, но не блокирует сохранение в
`localStorage`. «Очистить все данные» записывает пустой экспорт в файл, если
авто-бэкап включён.

## PWA

- `manifest.json`: `id`/`start_url`/`scope` — `./` (работает на любом
  подпути), `display: standalone`, `lang: ru`, `version: 0.7.1`, иконки
  192 и 512 (`any` и `maskable`); `shortcuts` — «Новая операция» (`./?new=1`).
- `sw.js`: `CACHE_NAME = 'fintech-v0.7.1'`, `APP_SHELL` — 9 файлов (`./`,
  `index.html`, `styles.css`, `app.js`, `model.js`, `manifest.json`,
  `icons/favicon.svg`, `icons/icon-192.png`, `icons/icon-512.png`). `install` —
  `cache.addAll` + `skipWaiting`; `activate` — удаляет старые кэши `fintech-*` +
  `clients.claim`; навигация — network-first с откатом на `./index.html`;
  остальные GET того же origin — cache-first с дозаписью в кэш.
- Регистрация в `app.js` только для `https:` или `localhost`/`127.0.0.1`
  (`./sw.js`), ошибки игнорируются — сайт продолжает работать без SW.
- Иконки PNG сгенерированы без зависимостей (Node + zlib): тёмный фон
  `#0b1020`, скруглённый квадрат с градиентом `#10b981 → #38bdf8`,
  стрелка графика `#04121f`. `favicon.svg` повторяет рисунок.

## Сборки для Windows (exe) и Android (APK)

Один и тот же веб-код упакован в лёгкие WebView-обёртки; исходники — `desktop/`
и `android/`. Собранные артефакты в git не входят (`dist/` в `.gitignore`) и
прикладываются к GitHub Release.

### Windows exe (`desktop/`)

- `desktop/Program.cs` — WinForms + WebView2: окно 1100×780, загружает
  `https://fintech.local/index.html` через `SetVirtualHostNameToFolderMapping`;
  веб-файлы встроены в exe ресурсами и распаковываются при каждом запуске в
  `%LOCALAPPDATA%\FinTech\web`, профиль WebView2 (localStorage) —
  `%LOCALAPPDATA%\FinTech\WebView2`. Рядом с `FinTech.exe` — три DLL из NuGet
  `Microsoft.Web.WebView2`: `Microsoft.Web.WebView2.Core.dll`,
  `Microsoft.Web.WebView2.WinForms.dll`, `WebView2Loader.dll` (x64).
- Мост сохранения: `OnWebMessage` принимает `saveFile`, показывает
  `SaveFileDialog`, пишет UTF-8 и отвечает `saveFileResult` (при отмене `ok:
  false` — тост и отметка бэкапа не появляются). Внешние ссылки открываются в
  системном браузере.
- Мост курсов (0.7.1): `OnWebMessage` принимает `fetchRates` → `FetchRatesFromCbr`
  (HttpWebRequest GET `https://www.cbr.ru/scripts/XML_daily.asp`, таймаут 15 с,
  декодирование windows-1251) → `BeginInvoke` → `ratesResult {requestId, ok,
  data, error}`. В `--selftest` добавлена best-effort проверка: нативный запрос
  → `FinModel.parseCbrRates(xml)` в странице, `nativeRates=ok:N|skip:…`
  (без сети selftest не падает; есть `hasRates` в JSON).
- Сборка: `.\desktop\build.ps1 -RunSelfTest` из корня проекта. Нужен Windows с
  .NET Framework 4.8 (встроенный `csc.exe`
  `C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe`, .NET SDK не
  требуется); NuGet `Microsoft.Web.WebView2` (последняя стабильная) качается в
  `%TEMP%\opencode\fintech-sdk\webview2` и при необходимости кладётся в
  `%TEMP%\opencode\fintech-build`. Результат — `dist\win-x64\` (FinTech.exe +
  DLL) и архив `dist\FinTech-<версия>-win64.zip` (файлы в корне архива).
  `-RunSelfTest` запускает `FinTech.exe --selftest=<файл>` и проверяет
  загрузку `index.html`, версию, наличие функций модели и
  `data-platform="windows"`.
- Требование для пользователя: Microsoft Edge WebView2 Runtime (в Windows
  10/11 обычно уже установлен; иначе — установить с сайта Microsoft).

### Android APK (`android/`)

- `android/src/ru/pigibabay/fintech/MainActivity.java` — `WebView` на
  `file:///android_asset/web/index.html`: `setJavaScriptEnabled`,
  `setDomStorageEnabled(true)`; `onShowFileChooser` (`ACTION_OPEN_DOCUMENT`) для
  `<input type=file>` (импорт JSON/CSV); JS-мост `FinTechAndroid.saveFile(name,
  mime, text)` → `ACTION_CREATE_DOCUMENT` → запись UTF-8 → вызов
  `window.__finTechSaveResult(ok)`; `FinTechAndroid.fetchRates(requestId)` →
  поток `HttpURLConnection` GET `https://www.cbr.ru/scripts/XML_daily.asp`
  (таймауты 15 с, windows-1251) → `window.__finRatesCb(id, ok, xml|error)`;
  тёмные статус-бар/навигация `#0b1020`,
  `Theme.Material.NoActionBar`. `manifest.json`/SW на `file://` не
  используются — приложение и так офлайн. С 0.7.9 — виджет и авто-бэкап:
  `FinTechWidgetProvider` (AppWidgetProvider, `res/layout/fintech_widget.xml`
  — кнопки `widget_income` «+» и `widget_expense` «−»,
  `res/xml/fintech_widget_info.xml`), клик отправляет в `MainActivity`
  `ACTION_NEW` + `optype=income|expense`; `handleNewOperationIntent()` →
  `pendingNewType` → `flushPendingNewOperation()` (`onPageFinished`/`onNewIntent`)
  зовёт `window.__finTechNew(type)`; JS `requestNewOperation(type)` /
  `openAddDialog(presetType)`; мосты авто-бэкапа — см. раздел «Авто-бэкап».
- Сборка без Gradle: `.\android\build.ps1` (из корня). Нужны Android SDK
  (`platforms;android-35`, `build-tools;35.0.0`; по умолчанию
  `%LOCALAPPDATA%\Android\Sdk`) и JDK 17+ (`JAVA_HOME` или Adoptium в
  `C:\Program Files\Eclipse Adoptium`); в `PATH` может быть старый Java —
  скрипт сам ставит `JAVA_HOME`/`PATH` для `d8` и `apksigner`. Шаги: `aapt2
  compile/link` (ресурсы, в т. ч. `android/res/*` — виджет, `--java` генерирует
  `R.java`; и `assets/web/*` из корня) → `javac -source 8 -target
  8 -bootclasspath android.jar` → `d8` → `classes.dex` в APK (python zipfile) →
  `zipalign` → `apksigner` (v2). `minSdk 24`, `targetSdk 35`; `versionCode =
  major*10000 + minor*100 + patch`; `versionName` — из `manifest.json`.
- Ключ подписи: `%LOCALAPPDATA%\FinTech\android\fintech.jks` (создаётся
  `keytool` при первой сборке, в репозиторий не попадает; пароль по умолчанию
  локальный — `fintech-local`, переопределяется `-KeyStorePass`). При смене
  ключа APK нужно переустановить. `android:allowBackup="false"` — финансовые
  данные не уходят в облачный бэкап Android. Результат —
  `dist\android\FinTech-<версия>-android.apk`.
- На реальном устройстве/эмуляторе не запускалось (в среде нет adb/эмулятора):
  проверены `aapt2 dump badging`, состав APK (`classes.dex`, `assets/web/*`,
  иконка), подпись.

## Релиз

1. Перед релизом: `node --test model.test.mjs`, `node --check app.js`,
   `node --check sw.js`, живой прогон (ПК/узкий экран, офлайн).
   В репозиторий не коммитить служебные заметки и временные файлы.
2. Поднять версию: `CACHE_NAME` в `sw.js`, `version` в `manifest.json` и
   версию в UI (`index.html` — футер и диалог данных), `README.md`,
   `DEVELOPMENT.md`. После смены `CACHE_NAME` старый кэш удалится при
   активации нового SW.
3. Публикация — GitHub Pages из корня `main` (адрес не меняется). Сборок и
   zip-архивов нет: сайт — статические файлы.
4. Ассеты GitHub Release для 1.1.0 и далее: `fintech-v<версия>.zip` (веб-сайт:
   `index.html`, `styles.css`, `model.js`, `app.js`, `sw.js`, `manifest.json`,
   `icons/`, `README.md`, `DEVELOPMENT.md`, `LICENSE`),
   `FinTech-<версия>-win64.zip` (из `desktop\build.ps1`), `FinTech-<версия>-android.apk`
   (из `android\build.ps1`). Снимок-архив — из тега (`git archive`) в `_archive`.

## Версия 0.2.1 (патч; нумерация 0.x: 1.0.0→0.1.0, 1.1.0→0.2.0, 1.1.1→0.2.1)

С 27.12.2026 версии идут как 0.x (бета): 1.0.0 → **0.1.0**, 1.1.0 → **0.2.0**,
1.1.1 → **0.2.1**; теги и релизы переименованы.

- Эвристика заголовка CSV: колонка-заголовок — точное имя или начало с имени
  (без цифр, до 60 символов): преамбула «Выписка: дата, сумма» и значения
  «Дата формирования: …» не считаются заголовком; длинные имена колонок
  («Дата совершения операции по банковской карте») распознаются.
- `applyDueRecurring`/`init` сохраняют сдвинутый `nextDate`, даже если новых
  операций не появилось.
- Тесты: округление `perDay`, существующий id в `applyRecurring`, таб в CSV,
  плюс smoke-инварианты UI/мостов/обёрток (47 тестов); selftest exe сверяет
  версию из `manifest.json`.
- Версия 0.2.1: `CACHE_NAME = 'fintech-v0.2.1'`, `manifest.version = 0.2.1`,
  подписи в UI/README; exe/APK пересобраны (`versionCode` 0201).

## Версия 0.2.2 (minor; импорт банковских выписок, прогноз регулярных платежей)

- Модель: `suggestCategory(type, category, comment)` + таблица `CATEGORY_RULES`
  (названия категорий СберБанка/Т-Банка/Альфа-Банка и ключевые слова в
  описании → стандартные категории FinTech; неизвестная категория сохраняется,
  пустая → «Другое»). `parseCsvTransactions` применяет её к каждой строке,
  `parseCsvAmount` понимает Unicode-минус `−`/`–`/`—`.
- Модель: `recurringForecast(data, today, { days })` — прогноз срабатываний
  активных шаблонов на окно `[today; today+days]` (по умолчанию 30 дней):
  нижняя граница `max(today, nextDate/startDate)`, день обрезается по числу
  дней месяца, сортировка по дате/шаблону, итоги `income`/`expense`/`net`.
- UI: строка прогноза `#recForecast` над списком регулярных платежей; тост
  экспорта CSV в браузере — «CSV сохранён в папку „Загрузки“: имя» (5 с,
  `toast-ok`), в exe/APK — «CSV сохранён: имя»; `toast(msg, kind, ms)`.
- Тесты: 50/50 (новые `suggestCategory`, `parseCsvTransactions` для
  СберБанка/Т-Банка/Альфа-Банка, `recurringForecast`, smoke 0.2.2).
- Версия 0.2.2: `CACHE_NAME = 'fintech-v0.2.2'`, `manifest.version = 0.2.2`,
  подписи в UI/README; exe/APK пересобраны (`versionCode` 0202).

## Версия 0.3.0 (minor; бюджеты по категориям и цели накопления)

- Данные: необязательные разделы `budgets: [{ id, category, limit, createdAt }]`
  (копейки) и `goals: [{ id, title, target, saved, deadline, createdAt }]`
  (копейки, `deadline` — `''` или `YYYY-MM-DD`). Пустые разделы в канонический
  объект не добавляются — старые бэкапы/тесты и форма
  `{ version, transactions, recurring }` без изменений. Все операции с
  операциями/регулярными платежами сохраняют `budgets`/`goals` (`composeData`);
  `exportData`/`importData`/`loadData`/`saveData` их поддерживают, битые
  записи при импорте считаются в `skipped`. При импорте цель с невалидным
  сроком отбрасывается (не «чинится» молча).
- Модель: `buildBudget`, `addBudget` (дубль категории → `error:'duplicate'`),
  `editBudget`, `removeBudget`, `budgetStatus(data, view)` — расходы месяца
  якоря по категории: `{ id, category, limit, spent, left, share, over }`.
  `buildGoal`, `addGoal`, `editGoal`, `removeGoal`, `contributeGoal(data, id,
  amount, { amountKopecks })`, `goalStatus(data, today)` — `{ left, share (≤1),
  done, daysLeft, overdue }`; `saved` может быть 0 (в отличие от сумм операций),
  `share` ограничен 1, `daysLeft` — целые дни до срока (0 если срок прошёл/сегодня).
- UI: секции «Бюджеты на месяц» и «Цели накопления» под строкой совета —
  полосы прогресса (`role="progressbar"`), редактирование/удаление, диалоги
  `#budgetDialog` и `#goalDialog`; превышение бюджета — красная строка
  «Превышен на …», выполненная цель — зелёная «Цель достигнута», просрочка —
  «срок истёк». Секции видны и при пустых операциях (hasAny учитывает
  бюджеты/цели); диалог данных и импорт JSON показывают их количество.
  Иконки спрайта: `i-target`, `i-edit`, `i-tag`.
- Свои категории: необязательный раздел
  `categories: { expense: [названия], income: [названия] }` (хранится, только
  если хотя бы один список отличается от `CATEGORY_SETS`; пустой/битый список
  типа при нормализации заменяется стандартным). Модель: `listCategories(data,
  type)` → `[{ key, icon }]` (у своих — `tag`), `addCategory(data, type, name)`
  (`duplicate` / `name` / `limit` — до `MAX_CATEGORIES = 40`), `removeCategory`
  (`not_found` / `last` — последнюю нельзя), `resetCategories(data)`. Удаление
  категории не меняет операции/бюджеты; `composeData` и все мутаторы сохраняют
  `categories`; экспорт/импорт/хранение их поддерживают.
- UI категорий: ссылка «Настроить» рядом с «Категория» в формах операции,
  регулярного платежа и бюджета открывает `#catDialog` (вкладки Расходы/Доходы,
  список с удалением, поле «Новая категория» + «Добавить», «Вернуть
  стандартные»); новая категория сразу выбирается в исходной форме, удалённая —
  заменяется первой доступной; чипы форм строятся по `listCategories`. Иконка
  спрайта `i-tag`; диалог данных/импорт/очистка учитывают изменённые категории.
- Тесты: 56/56 (новые 0.3.0: нормализация/хранение/экспорт/CRUD/статусы,
  свои категории, smoke 0.3.0).
- Версия 0.3.0: `CACHE_NAME = 'fintech-v0.3.0'`, `manifest.version = 0.3.0`,
  подписи в UI/README; exe/APK пересобраны (`versionCode` 0300).

## Версия 0.4.0 (minor; локальные профили и стартовый экран)

- Модель/хранилище: `PROFILES_KEY = 'fintech.profiles.v1'`,
  `PROFILE_KEY_PREFIX = 'fintech.data.p.'`, `MAX_PROFILES = 20`,
  `MAX_PROFILE_NAME_LEN = 40`, `profileKey(id)`; `loadProfiles`,
  `createProfile`, `renameProfile`, `deleteProfile`, `setActiveProfile`,
  `readProfileData`, `writeProfileData`, `clearProfileData`,
  `migrateLegacyProfile` (см. «Форматы данных и хранилище»). Имя профиля
  нормализуется (trim, схлопывание пробелов), уникальность — без учёта
  регистра; id — `^[A-Za-z0-9_-]{1,48}$`. `exportData(data, now, profileName)`
  добавляет `profileName`, только если он передан; `importData` возвращает
  `profileName`, только если он валиден в файле (старые deepEqual-тесты без
  поля не ломаются).
- UI: стартовый экран `#startScreen` (пустое состояние — «Создать профиль» /
  «Загрузить из файла»; есть профили — «Выберите профиль» со списком),
  кнопка профиля в шапке (`#profileBtn`/`#profileName`), диалоги
  `#profilesDialog` и `#profileDialog`, скрытый `#profileImportInput`, кнопка
  «Профили» в диалоге данных (`#dataProfilesBtn`). Умный старт: один профиль
  открывается сразу, несколько/ноль — стартовый экран. Миграция со старых
  версий: данные из `fintech.data.v1`/`finspa.transactions.v1` становятся
  профилем «Основной» (тост «Данные перенесены в профиль «Основной»»), старые
  ключи удаляются; при удалении профиля они не восстанавливаются
  (`migratedLegacy`). Импорт бэкапа со стартового экрана/из «Профилей» создаёт
  новый профиль, импорт из «Данных» заменяет текущий. Стили — блок «Профили и
  стартовый экран» в `styles.css`, иконка `i-user`.
- Тесты: 61/61 → 71/71 (новые 0.4.0: создание/список/переименование/дубликаты/лимит/
  удаление/активный, битый индекс и сбои хранилища, миграция из нового и
  старого ключей и защита от повторной миграции, `profileName` в экспорте и
  импорте, smoke 0.4.0; сторожевые тесты границ).
- Версия 0.4.0: `CACHE_NAME = 'fintech-v0.4.0'`, `manifest.version = 0.4.0`,
  подписи в UI/README; exe/APK пересобраны (`versionCode` 0400).

## Версия 0.5.0 (minor; счета, кошельки и переводы)

- Модель/хранилище: необязательный раздел `accounts` (свои названия — «Т-Банк»,
  «Сбер», «Озон», «Халва», «Наличные» и т. п.; типы `ACCOUNT_KINDS`: наличные,
  карта, накопления, другое; `initial`, `excluded`, `archived`; до 20 счетов,
  имя 1–40, уникальность без регистра), неявный «Основной» (`default`),
  `accountId` у операций/шаблонов, перевод `type:'transfer'` (откуда/куда, не
  доход/расход). Функции: `listAccounts`, `accountBalances` (остатки + «Всего
  на счетах»), `buildAccount`, `addAccount`, `editAccount`, `removeAccount`,
  `validAccountId` (см. «Форматы данных и хранилище»). Переводы исключены из
  KPI, категорий, `seriesData`, бюджетов, среднего расхода и совета; `excluded`
  — только из «Всего на счетах», `archived` — из форм/итога; последний
  активный счёт архивировать нельзя, счёт с операциями/шаблонами не удаляется,
  `default` не удаляется. Правка старой операции на архивном счёте без смены
  счёта разрешена.
- CSV: `toCsv` — колонки `Счёт;Счёт получателя` (переводы строкой «Перевод»);
  `parseCsvTransactions` читает колонки счёта/перевода и тип «Перевод»;
  `importCsvTransactions(data, list, {accountId})` распределяет строки по
  счетам (id/имя → выбранный счёт → «Основной»; ключ дедупликации «Основного»
  прежний), переводы восстанавливает по именам счетов, иначе `skipped`.
- UI: секция «Счета» на дашборде (`#accountsCards`, `#accountsTotal`,
  «Настроить»), диалоги `#accountsDialog` и `#accountDialog` (пресеты Сбер /
  Т-Банк / Озон / Халва / Наличные / Накопительный, тип, начальный остаток,
  «Учитывать в общем балансе»), выбор счёта в формах операции и регулярного
  платежа, вкладка «Перевод» (`#txTypeTransferBtn`, `#txFromSelect`,
  `#txToSelect`), «Повторить» (`#txRepeatBtn`), фильтр `#accountFilter` в
  списке, подписи счетов/переводов, диалог импорта CSV `#csvDialog` с выбором
  счёта, счета в «Данных»/импорте/очистке/бэкапе; `?new=1` на стартовом экране
  запоминается и открывает форму после входа в профиль. Иконки `i-card`,
  `i-swap`, `i-repeat`; стили — блок «Счета (0.5.0)» в `styles.css`.
- Тесты: 86/86 (0.5.0: счета CRUD/лимиты/архив/удаление, балансы и переводы,
  сохранение счетов всеми мутаторами, нормализация, CSV со счетами и
  переводом, бэкап/импорт, миграция только счетов, smoke 0.5.0; обновлены
  ожидания CSV-заголовка; сторожевые тесты счетов/архива).
- Версия 0.5.0: `CACHE_NAME = 'fintech-v0.5.0'`, `manifest.version = 0.5.0`,
  подписи в UI/README; exe/APK пересобраны (`versionCode` 0500).

## Версия 0.6.0 (minor; планирование и отчёты)

- Модель: `plans` (пункты плана доходов/расходов: `monthly` или конкретный
  `month` 'YYYY-MM'; до 50; CRUD, нормализация, `skipped`), `planStatus(data,
  view)` (план/факт/остаток/прогресс за месяц периода), `settings.monthStart`
  1–28 (`setMonthStart`, `monthStartOf`), `getPeriod`/`shiftAnchor`/
  `canGoForward`/`daysElapsed`/`averageDailySpend`/`budgetAdvice` с
  `monthStart` и чтение `monthStart` из данных в `listTransactions`,
  `seriesData`, `budgetStatus`, `planStatus`, `freeMoney`, `periodReport`;
  `freeMoney` (остатки + регулярные до конца периода), `periodReport`
  (текущий/прошлый период, дельта, категории, доля накоплений); сохраняются
  всеми мутаторами, экспортом/импортом/профилями; старые данные без них не
  меняются.
- UI: линия «Свободные деньги» (`#freeLine`), секция «План на месяц» и диалог
  `#planDialog`, кнопка «Отчёт» и диалог `#reportDialog`, «Настройки периода»
  в «Данных» (`#settingsDialog`, `#monthStartSelect`); стили — блок «План и
  отчёт (0.6.0)» в `styles.css`.
- Тесты: 93/93 (планы CRUD/нормализация/лимит/экспорт, monthStart для
  периодов/сдвига/бюджетов/совета/рядов, planStatus, freeMoney, periodReport,
  сохранение планов и настроек мутаторами/бэкапом, smoke 0.6.0).
- Версия 0.6.0: `CACHE_NAME = 'fintech-v0.6.0'`, `manifest.version = 0.6.0`,
  подписи в UI/README; exe/APK пересобраны (`versionCode` 0600).

## Версия 0.7.0 (minor; детализация трат)

- Модель: теги операций (`tags`, до 8 по 30 символов), подкатегории
  (`subcategories`, CRUD, до 30 на категорию, `subcategoryBreakdown`,
  детализация в `periodReport`), оформление категорий (`categoryStyles`,
  `categoryStyle`, `setCategoryStyle`, иконки из `CATEGORY_ICONS`, цвет
  `#rrggbb`), шаблоны частых операций (`templates`, `buildTemplate`,
  `addTemplate`, `removeTemplate`, `listTemplates`, дубль по подписи без
  регистра и порядка тегов); `composeData` с девятым параметром `more`
  (`subcategories`, `categoryStyles`, `templates`), сохранение разделов всеми
  мутаторами через `extrasOf`/`withExtras`; `listTransactions` ищет по
  подкатегории/тегам и фильтрует по `tag`; CSV из 9 колонок (подкатегория
  после категории, теги в конце; разбор по именам колонок, старые 7 колонок
  читаются); `importData`/`exportData`/`normalizeData` поддерживают новые
  разделы, битые шаблоны — в `skipped`; `profileHasContent` учитывает новые
  разделы.
- UI: шаблоны в форме операции (`#tplChips`, «В шаблон»), поле тегов
  (`#tagsInput`), подкатегория (`#txSubcatBlock`/`#subcatSelect`); подкатегория
  и `#теги` в списке; «Оформление» и «Подкатегории» в окне категорий (панель
  `#catPanel` под списком, сетка иконок, палитра + «Авто»/«Сброс», чипы
  подкатегорий); «Данные» → «Шаблоны операций» (`#tplDialog`); подкатегории в
  отчёте; иконка/цвет категории во всех местах; стили в `styles.css`.
- Тесты: 154/154 (0.7.0: теги, подкатегории, стили, шаблоны, CSV/бэкап,
  сохранение разделов мутаторами, старые данные без изменений, smoke 0.7.0,
  статические сторожевые тесты UI/SW).
- Версия 0.7.0: `CACHE_NAME = 'fintech-v0.7.0'`, `manifest.version = 0.7.0`,
  подписи в UI/README; exe/APK пересобраны (`versionCode` 0700).

## Версия 0.7.1 (patch; валюты и курсы)

- Модель: валютные операции дохода/расхода (`currency`, `fxAmount`, `rate`;
  `amount` в рублях пересчитывается через BigInt-округление `convertFx`),
  список `CBR_CURRENCIES` (RUB + 53 валюты ЦБ РФ), `parseRateInput`/`formatRate`
  (×1e8), `formatForeign`, `parseCbrRates(xml)` (XML_daily: Date, CharCode,
  Nominal, Value), `normalizeRates`/`applyCbrRates`/`setManualRate`,
  `loadRates`/`saveRates` (ключ `fintech.rates.v1`, отдельно от профиля и
  бэкапа); `buildTransaction`/`editTransaction`/`normalizeStoredTx` с
  пересчётом рублей и ошибками `currency`/`fxAmount`/`rate`; CSV из 12 колонок
  (`…;Теги;Валюта;Сумма в валюте;Курс`), старые 9/7 колонок читаются; экспорт/
  импорт JSON переносят валюту.
- UI: выбор валюты в форме операции (`#currencySelect`), сумма в валюте, курс
  (`#rateInput`), превью «≈ … ₽» (`#fxPreview`), подсказка об источнике курса
  (`#fxHint`); в списке — «100,00 USD × 81,9726», сумма в рублях; «Данные» →
  «Курсы валют» (`#ratesDialog`: статус, автообновление, «Обновить из ЦБ РФ»,
  ручной ввод, список курсов); «Данные» → подпись `#dataRatesSub`.
- Мосты: exe (C# HttpWebRequest к cbr.ru, windows-1251 → `ratesResult`; в
  `--selftest` best-effort `nativeRates=ok:N`), APK (Java HttpURLConnection →
  `window.__finRatesCb`); сайт/PWA — ручной ввод (у cbr.ru нет CORS).
- Тесты: 173/173 (0.7.1: convertFx, parseRateInput/formatRate, formatForeign,
  CBR_CURRENCIES, parseCbrRates, normalizeRates/applyCbrRates, setManualRate,
  loadRates/saveRates, buildTransaction/editTransaction/normalizeStoredTx с
  валютой, CSV/JSON/профили, уточнения контракта, smoke 0.7.1 со статикой
  мостов и сторожами гонки запроса курсов).
- Версия 0.7.1: `CACHE_NAME = 'fintech-v0.7.1'`, `manifest.version = 0.7.1`,
  подписи в UI/README; exe/APK пересобраны (`versionCode` 0701).

## Версия 0.7.2 (patch; чеки, split-операции и мелочи)

- Модель:
  - **Split-операции** (расход в рублях, `splits: [{category, subcategory?, amount}]`,
    2..`MAX_SPLITS=10` частей, сумма частей = `amount`): `parseSplitsInput`/
    `parseStoredSplits`/`storedSplitsToInput`, `normalizeSplitPart`,
    `txCategoryParts`; `buildTransaction`/`editTransaction` (ошибки `splits`,
    `splitAmount`; `splits: []`/`null`/`''` снимает разделение; доход и валюта
    со `splits` → ошибка `splits`; перевод игнорирует `splits`; категория и
    подкатегория операции — из первой части, подкатегория верхнего уровня не
    хранится); `normalizeStoredTx` терпимо чистит битые части (операция
    остаётся обычной); `categoryBreakdown`, `subcategoryBreakdown`,
    `budgetStatus`, `periodReport.subcategories`, `listTransactions` (поиск,
    фильтр тега) считают по частям; экспорт/импорт JSON и профили переносят
    `splits`; `toCsv` выгружает разделённую операцию отдельными строками по
    частям (теги — в первой), импорт CSV создаёт обычные операции; шаблоны
    (частые операции) `splits` не хранят.
  - **Теги регулярных платежей**: `buildRecurring` (ошибка `tags`, `tags: []`
    удаляется), `normalizeRecurring`, `editRecurring`, `applyRecurring`
    переносит `tags` шаблона в созданные операции; `removeRecurring` без
    изменений; экспорт/импорт JSON и профили хранят теги шаблонов.
- UI:
  - Форма операции: чекбокс «Разделить по категориям» (`#splitToggle`),
    редактор частей (`#splitRows`, `.split-row`: категория/подкатегория/сумма/
    удалить, `#splitAddBtn`, итог `#splitTotal`); в режиме split скрыты поле
    суммы, категория, валюта и «В шаблон»; снятие чекбокса подставляет сумму
    частей в поле суммы; правка split-операции открывает редактор; обычная
    операция при сохранении снимает прежнее разделение (`splits: []`).
  - Фото чеков: `#receiptBlock` (`#receiptAddBtn`/`#receiptInput`/
    `#receiptPreview`/`#receiptRemoveBtn`), сжатие до 1280 px по длинной
    стороне (JPEG 0.72, canvas), хранение в IndexedDB `fintech-receipts`
    (store `receipts`, ключ `id` = id операции, `{id, dataUrl, addedAt}`), набор
    `receiptIds` для пометки «чек» в списке; удаление вместе с операцией/очисткой
    данных; при недоступном IndexedDB — предупреждение и работа без фото; в
    JSON-бэкап/CSV не входит.
  - Список: фильтр «Тег в списке» (`#tagFilter`/`#tagFilterWrap`, скрыт, если
    тегов нет; значения обновляются из операций), в строке split — категории
    частей через « + » и суммы частей; пометка «чек».
  - Регулярные платежи: поле `#recTagsInput` в форме, `#теги` в списке
    шаблонов.
  - Стили: `.split-rows/.split-row/.split-cat/.split-sub/.split-amount/.
    split-del/.split-foot/.split-total`, `.receipt-add/.receipt-preview`,
    `.list-filters`; на узком экране часть суммы переносится на вторую строку.
- Тесты: 182/182 (0.7.2: split build/edit/normalize/бэкап/профили/разбивки/
  бюджеты/отчёт/поиск/CSV; теги регулярных; smoke 0.7.2; валидные
  `splits`/валюта в `normalizeStoredTx` принимаются и без годной
  суммы в файле, сумма пересчитывается).
- Версия 0.7.2: `CACHE_NAME = 'fintech-v0.7.2'`, `manifest.version = 0.7.2`,
  подписи в UI/README; exe/APK пересобраны (`versionCode` 0702).

## Версия 0.7.3 (patch; автополучение операций)

- **Модель (`model.js`):** `parseBankNotification(raw, opts)` — разбор строки или
  `{id?, title?, text, pkg?, ts?}` в кандидата `{id, type, amountKopecks,
  category, date, comment, ts, pkg}`; суммы только с валютой (`₽`, `руб…`,
  `RUB`, `RUR`, `р.`), суммы после «Баланс/Доступно/Остаток/Лимит/Бонус/Балл/
  Накоплен/Задолжен/Минимальн/Средств на» пропускаются, если в 28-символьном
  префиксе после слова-пропуска нет отдельной валютной суммы перед словом
  операции (`bankAmountSkipped`: «Баланс: 10 000 ₽. Покупка 540 ₽» → 540;
  «Минимальный платёж 500 ₽» и «Доступно к оплате 500 ₽» → пропуск);
  направление — по знаку
  `+`/`-` или по ключевым словам (ближайшее слово перед суммой, иначе самое
  раннее в тексте; «Перевод от/поступил/получен» — доход, «Перевод» и
  «Перевод выполнен/с карты» — расход); категория — `suggestCategory` по
  тексту; комментарий — `title: text` (не дублирует заголовок, до 200 знаков);
  дата из `ts` (локальная), id из `raw.id` или `bn-<hash>`. Ошибки:
  `empty`, `no_amount`, `not_operation`, `amount` (> `MAX_AMOUNT_KOPECKS`).
  `collectBankCandidates(notifications, processed, opts)` — отбрасывает битые
  и уже обработанные id, дедуплицирует по id; `mergeBankProcessed(processed,
  ids, cap)` — журнал обработанных id (без дублей, последние
  `MAX_BANK_PROCESSED = 300`). Ключ журнала — `BANK_PROCESSED_KEY =
  'fintech.banknotes.v1'` (вне профиля).
- **Android (`android/`):**
  - `AndroidManifest.xml`: `INTERNET` (нужен для `fetchRates` в нативной части),
    `launchMode="singleTask"`, intent-filter `ACTION_SEND` (`text/plain`,
    `text/csv`, `text/comma-separated-values`, `application/csv`,
    `application/vnd.ms-excel`) и `ACTION_VIEW` (CSV); сервис
    `.BankNotificationService` с `BIND_NOTIFICATION_LISTENER_SERVICE`.
  - `MainActivity.java`: `handleShareIntent` (в `onCreate` и `onNewIntent`) —
    `EXTRA_STREAM` (файл читается через `ContentResolver`, имя из
    `OpenableColumns.DISPLAY_NAME`, UTF-8 строго / fallback windows-1251,
    лимит 2 МБ → `{kind:'file'|'text'|'error', name?, title?, text?, error?}`),
    `takeShared()` (JSON-строка, очищается после чтения), `notificationsGranted()`
    (проверка `enabled_notification_listeners`), `openNotificationSettings()`
    (`ACTION_NOTIFICATION_LISTENER_SETTINGS`), `takeBankNotifications()`
    (JSON-массив из SharedPreferences). При возврате (`onResume`) и
    `onNewIntent` Java вызывает `window.__finTechResume()` /
    `window.__finTechShared()`.
  - `BankNotificationService.java`: `NotificationListenerService`, по
    `onNotificationPosted` берёт `EXTRA_TITLE/EXTRA_TEXT/EXTRA_BIG_TEXT`,
    пропускает свои уведомления, оставляет только банковские (`BANK_PKG_RE` по
    имени пакета или `BANK_WORD_RE` по тексту; `OP_RE` — ключевые слова
    операций; `CUR_RE` — валюта) и складывает `{id:'nt-<hash>', title, text,
    ts, pkg}` в `SharedPreferences` `fintech_bank_notes` (ключ `notes`, до
    `MAX_NOTES = 100`, дубли по id отбрасываются). В сеть не ходит.
- **Windows exe (`desktop/Program.cs`):** сообщения моста `chooseImportFolder`
  (`FolderBrowserDialog` → `importFolderResult {ok, path}`) и `scanImportFolder`
  (`GetFiles("*.csv")` верхнего уровня; до 30 последних,
  файл ≤ 2 МБ, суммарно ≤ 4 МБ; UTF-8 строго / fallback windows-1251 →
  `importFolderScan {ok, folder, files:[{name, size, mtime, text}]}`). Helpers
  `ScanCsvFolder`, `ReadCsvFileText`; `--selftest` проверяет `hasAutomation` и
  нативный скан временной папки с CSV (`nativeFolder=ok:1`, best-effort).
- **UI (`app.js`, `index.html`, `styles.css`):**
  - «Данные»: пункты `#dataCsvHelpBtn` «Где выгрузить выписку»,
    `#dataBankNotesBtn` «Уведомления банка» (только Android-мост; подпись —
    сколько найдено / доступ не включён / новых нет), `#dataImportFolderBtn`
    «Автоимпорт из папки» (только Windows-мост; выбранная папка/не выбрана).
  - Диалог `#bankNotesDialog`: статус доступа, «Открыть настройки доступа»,
    список `#bankNotesList` (чекбокс, иконка/цвет категории, тип · категория ·
    дата, комментарий, сумма), выбор счёта, «Пропустить все», «Отмена»,
    «Добавить выбранные (N)». При добавлении `M.addTransaction` (счёт, `now + i`),
    все показанные id помечаются обработанными; неизвестные уведомления
    повторно не показываются. Кнопка-бар `#bankNotesBar` над списком операций
    при наличии кандидатов.
  - «Поделиться» разбирается в JS: если текст — CSV (`parseCsvTransactions`),
    открывается `#csvDialog` с подписью `Файл «…»`; иначе
    `parseBankNotification` → `#bankNotesDialog` с одним кандидатом; ошибка —
    тост. На стартовом экране payload откладывается до открытия профиля.
  - Автоимпорт папки: `desktopCall` (таймаут 8 с), `chooseImportFolder`,
    `scanImportFolder`; новые файлы (по `имя+размер+mtime` в
    `fintech.importseen.v1` c ключом `папка|имя`) разбираются и открывают
    `#csvDialog` с подписью `Папка «…»: файлы`; файлы помечаются
    обработанными только после подтверждения импорта (или если операций нет /
    все уже есть / файл не распознан). Проверка при запуске, возврате
    (`visibilitychange`) и в `onAutomationResume`; при открытом другом
    диалоге — тост. Папка хранится в `fintech.importfolder.v1`.
  - `#csvHelpDialog` «Где выгрузить выписку»: общий путь и ориентиры по
    СберБанку, Т-Банку, Альфа-Банку, ВТБ, другим банкам; ссылки-кнопки
    `#dataCsvHelpBtn` и `#csvHelpBtn`.
  - CSS: `.bank-notes-bar`, `.bank-notes-list`, `.bank-note-row` (на узкой
    ширине переносится), `.csv-help-body`.
- **Тесты:** 188/188 (0.7.3: parseBankNotification — суммы/направления/
  категории/ошибки/id/дата/интеграция с addTransaction; collectBankCandidates/
  mergeBankProcessed; CSV из папки/шаринга и BOM; smoke 0.7.3 — разметка,
  обработчики, Java-манифест/классы, C#-мост, стили; баланс перед
  покупкой, переполнение суммы, стабильный авто-id без ts).
- Версия 0.7.3: `CACHE_NAME = 'fintech-v0.7.3'`, `manifest.version = 0.7.3`,
  подписи в UI/README; exe/APK пересобраны (`versionCode 0703`).

## Версия 0.7.4 (patch; валютные счета)

- **Модель (`model.js`):**
  - Счёт: необязательное поле `currency` (код валюты ЦБ); у рублёвого счёта
    поле не хранится (канон прежний). `buildAccount` проверяет валюту
    (`currency` — ошибка для неизвестной), `normalizeAccount` неизвестную
    валюту молча считает рублями (счёт не теряется), `cloneAccount` /
    `isDefaultAccount` учитывают валюту. `accountCurrencyOf(acc)` и
    `accountCurrencyFromList(accounts, id)` — внутренние помощники (нет
    счёта/поля → RUB).
  - `accountInUse(data, id)` (экспорт) — счёт используется в операциях
    (источник/получатель перевода), регулярных платежах или шаблонах.
    `editAccount`: смена валюты занятого счёта → ошибка `currencyInUse`,
    у неиспользуемого — можно; `removeAccount` по-прежнему смотрит операции и
    регулярные (шаблон удаление не блокирует, как в 0.7.0).
  - Операции (доход/расход): на валютном счёте обязательна валютная тройка
    `currency` = валюте счёта, `fxAmount`, `rate`; иначе `accountCurrency`.
    На рублёвом счёте — как раньше (рубли или своя валюта с пересчётом).
    `buildTransaction` остаётся без счетов; согласование выполняет
    `validateTxAccounts(base, tx, prev, opts)` (также в `addTransaction` /
    `editTransaction`; `opts.allowArchived` — для импорта). `normalizeStoredTx`:
    на валютном счёте операция без валидной тройки своей валюты отбрасывается.
  - Переводы: `currency`/`fxAmount`/`rate` — валюта и сумма списания
    счёта-источника (у рублёвого не хранятся), `amount` — рублёвый эквивалент
    списания. Для получателя другой валюты — `toCurrency` (код, для рублей
    отсутствует) и `toAmount` (копейки валюты получателя); при одинаковой
    валюте получателя `toAmount`/`toCurrency` не хранятся. `buildTransaction`
    проверяет тройку источника, `toCurrency`/`toAmount` (`toAmount` обязателен
    для не-RUB валюты получателя; `toAmount` в рублях у иностранного
    источника → рублёвый получатель), согласование с валютами счетов —
    `validateTxAccounts` (`accountCurrency`, `toCurrency`, `toAmount`).
    `editTransaction` переносит/меняет валютные и to-поля перевода, при
    превращении операции в перевод валюта операции не переносится.
    `normalizeStoredTx` для перевода: у валютного источника — валидная тройка
    его валюты, у валютного получателя — совпадающие `toCurrency`/`toAmount`,
    у рублёвого получателя при иностранном источнике без `toAmount` —
    зачисление равно рублёвому эквиваленту; битые переводы отбрасываются,
    лишние поля у перевода одной валюты чистятся.
  - `accountBalances(data, rates?)`: `rates` — нормализованный объект курсов
    (`{rates:{USD:...}}`) или сырая карта; `balance` — в валюте счёта
    (`fxAmount`/`toAmount` для валютных, `amount` для рублёвых), `balanceRub`
    — в рублях по курсу (отрицательные остатки тоже; без курса `null`),
    `total` — сумма `balanceRub` учитываемых счетов, `complete`/`missingRates`
    — полнота итога. `freeMoney(data, today, view, rates?)` прокидывает курсы
    и возвращает `complete`/`missingRates`.
  - Регулярные платежи (`addRecurring`/`editRecurring` →
    `validateRecurringAccount`) и шаблоны (`addTemplate`) — только для
    рублёвых счетов, иначе `accountCurrency`; при нормализации из файла
    регулярные и шаблоны на валютном счёте отбрасываются.
  - CSV: шапка `…;Валюта;Сумма в валюте;Курс;Валюта получателя;Сумма получателю`
    (14 колонок; старые файлы из 7/9/12 колонок читаются как рубли).
    У перевода пишутся тройка списания (если источник валютный) и
    `toCurrency`/`toAmount` (если валюта получателя другая); импорт передаёт их
    в `buildTransaction`, проверяет `validateTxAccounts` (архивные счета
    допустимы) и при несовпадении пропускает строку (`skipped`); ключ
    дедупликации старых рублёвых переводов прежний, у валютных — с
    валютными полями. JSON-бэкап переносит валюту счетов и `toAmount`/
    `toCurrency` переводов.
- **UI (`app.js`, `index.html`, `styles.css`):**
  - Диалог счёта: `#accountCurrencySelect` (все валюты ЦБ, RUB по умолчанию),
    `#accountInitialLabel` «Начальный остаток, <₽/код>», `#accountCurrencyHint`;
    у счёта с записями селект валюты заблокирован с подсказкой
    архивировать/создать новый. Ошибки `currency`/`currencyInUse`.
  - Карточки и список счетов: остаток в валюте счёта (`M.formatForeign`),
    код валюты, в списке — рублёвый эквивалент; «Всего на счетах» — по курсам
    `getRates()` с припиской «нет курса: …» и классом `is-incomplete`; селекты
    счетов показывают код валюты; в фильтре и CSV — тоже.
  - Форма операции: на валютном счёте `#currencySelect` заблокирован и
    показывает валюту счёта (`#currencyLockNote`), сумма и курс — в валюте
    счёта, кнопка «В шаблон» скрыта; у рублёвого счёта — как раньше.
  - Форма перевода: сумма списания — в валюте счёта-источника, для валютного
    источника показывается курс и «≈ ₽»; для перевода между разными валютами —
    блок `#toAmountBlock` (`#toAmountInput`, `#toAmountLabel`, `#toAmountCur`,
    `#toAmountHint`), сумма зачисления подставляется по сохранённому курсу
    (`suggestTransferToAmount`/`convertRubToFx`), пока пользователь её не
    поправил; смена счетов/валюты источника перерисовывает блоки.
  - Список операций: у перевода с валютного счёта сумма — в валюте источника,
    в подписи «зачислено …» для другой валюты получателя; удаление/подсказки
    показывают суммы в валюте; свободные деньги — по курсам.
- **Тесты:** 195/195 (0.7.4: счета с валютой/нормализация/использование;
  операции на валютном счёте и хранилище; остатки, итог по курсу,
  `complete`/`missingRates`, свободные деньги; переводы одной валюты и
  кросс-курс, правка, хранилище, JSON; CSV/импорт кросс-валютных переводов и
  старые файлы; регулярные/шаблоны; smoke 0.7.4 — разметка, обработчики,
  стили, README/DEVELOPMENT и версии).
- Версия 0.7.4: `CACHE_NAME = 'fintech-v0.7.4'`, `manifest.version = 0.7.4`,
  подписи в UI/README; exe/APK пересобраны (`versionCode 0704`).

## Версия 0.7.5 (patch; уведомления банка и авто-курс)

- **Курсы (`app.js`):** `ratesAutoEnabled()` — автообновление курсов ЦБ при
  открытии и возврате включено по умолчанию: отсутствие `fintech.rates.auto`
  означает «включено», выключается только явным `'0'`. Подписи в
  README/DEVELOPMENT обновлены.
- **Уведомления банка (`BankNotificationService.java`):**
  - `onListenerConnected()` записывает `KEY_CONNECTED_AT` и обходит уже висящие
    в шторке уведомления через `getActiveNotifications()` (тот же `handle`);
    `onListenerDisconnected()` просит `requestRebind` (API 24+).
  - Текст извлекается из `EXTRA_TEXT`/`EXTRA_BIG_TEXT`/`EXTRA_TEXT_LINES`/
    `EXTRA_SUB_TEXT` (до 500 символов).
  - Фильтр: только ключевые слова операции (`OP_RE` расширен: «потрат/трат/
    операц/получен/пришл» и др.) и валюта `CUR_RE`; список банковских пакетов
    больше не ограничивает (итоговый разбор — в `parseBankNotification`). Свои
    уведомления пропускаются, дубли по id отбрасываются.
  - Счётчики в `fintech_bank_notes`: `connectedAt`, `lastPostAt`, `lastSaveAt`,
    `seen`, `matched`, `saved`.
- **Модель (`model.js`):** `BANK_EXPENSE_RE` дополнен `потрат[а-яё]*`,
  `потрач[а-яё]*` и `трат[а-яё]*` («Вы потратили 549 ₽», «Потрачено 549 ₽»,
  «Трата 549 ₽» → расход).
- **Android (`MainActivity.java`):** мост `bankNotificationsInfo()` (JSON:
  `granted`, `connectedAt`, `lastPostAt`, `lastSaveAt`, `seen`, `matched`,
  `saved`, `notes`) и `openAppSettings()`
  (`ACTION_APPLICATION_DETAILS_SETTINGS`).
- **UI (`app.js`, `index.html`):** кнопка «Настройки приложения»
  (`#bankNotesAppSettingsBtn`, показывается при отсутствии доступа) открывает
  страницу приложения в системных настройках, где на Android 13+ для APK не из
  магазина включается «Разрешить ограниченные настройки» (⋮ → «Разрешить
  ограниченные настройки», на Xiaomi — «Разрешить запрещённые настройки»).
  Подсказка в статусе/пустом состоянии различает: нет доступа, служба не
  подключилась (`connectedAt == 0`), служба подключена, но подходящих
  уведомлений не было (`saved == 0`). После возврата из настроек и при
  обновлении списка открытый диалог перерисовывается. Тексты о приватности
  уточнены: только уведомления с признаками операции и суммой в рублях.
- **Доки (`README.md`, `DEVELOPMENT.md`):** раздел уведомлений — ограниченные
  настройки Android 13+, сканирование активных уведомлений, диагностика;
  авто-курс по умолчанию.
- **Тесты:** 197/197 (0.7.5: «потратил/трата» в `parseBankNotification`;
  smoke 0.7.5 — разметка, обработчики, Java-мосты/служба, модель, доки,
  версии).
- Версия 0.7.5: `CACHE_NAME = 'fintech-v0.7.5'`, `manifest.version = 0.7.5`,
  подписи в UI/README; exe/APK пересобраны (`versionCode 705`).

## Версия 0.7.6 (patch; фильтр банковских уведомлений)

- **Причина:** в 0.7.5 из службы убран фильтр по банковским приложениям, и
  уведомление Telegram (ответ бота с «+10 ₽», словами «сумма», «доход», «счёт»)
  прошло как банковская операция-кандидат. Теперь источник проверяется снова.
- **`BankNotificationService.java`:** `NON_BANK_PKG_RE` — мессенджеры, почта и
  соцсети (telegram, whatsapp, viber, signal, discord, slack, sms/mms, vk,
  instagram, facebook, tiktok, youtube, gmail/outlook/mail.ru и др.)
  отбрасываются сразу; `BANK_PKG_RE` — банковские пакеты (bank, sber,
  tinkoff/tbank/idamob, alfa, vtb, gazprom, raiff, sovcom, halva, ozon, pochta,
  otkritie, openbank, rosbank, homecredit, uralsib, akbars, tochka, mtsbank,
  psbank, promsvyaz, rencredit, renessans, russianstandard, yandex, citi,
  unicredit, mkb, zenit, nspk, fintech); `BANK_TITLE_RE` — название банка в
  заголовке; `BANK_TEXT_RE` — конкретные названия банков в тексте (без общих
  слов «счёт», «карта»). Нужны все три условия: слово операции + валюта +
  банковский источник.
- **`model.js`:** `isBankNotificationSource(raw)` (экспорт) и проверка в
  `collectBankCandidates`: без `pkg` (текст «Поделиться», строковая форма) —
  не фильтруется; с `pkg` — мессенджеры/почта отбрасываются, принимаются
  банковский пакет, банк в заголовке или конкретное название банка в тексте.
  Так старые записи из SharedPreferences (0.7.5) тоже не всплывают.
- **Тексты (`index.html`, `README.md`):** снова явно сказано, что читаются
  только уведомления банковских приложений; сообщения мессенджеров и почты не
  учитываются.
- **Тесты:** 199/199 (0.7.6: `isBankNotificationSource`/`collectBankCandidates`
  — Telegram-сообщение с «+10 ₽» отбрасывается, банковское уведомление
  остаётся; smoke 0.7.6 — шаблоны Java-службы/модели и тексты).
- Версия 0.7.6: `CACHE_NAME = 'fintech-v0.7.6'`, `manifest.version = 0.7.6`,
  подписи в UI/README; exe/APK пересобраны (`versionCode 706`).

## Версия 0.7.7 (patch; авто-бэкап в файл — только на ПК)

- **Причина:** на Android-приложении в меню «Данные» показывалась кнопка
  «Включить авто-бэкап в файл»: в Android-WebView `window.showSaveFilePicker`
  объявлен, поэтому `FSA_SUPPORTED` был истинным, но диалог не открывался —
  нажатие ничего не делало.
- **`app.js`:** `FSA_SUPPORTED = !ANDROID_BRIDGE && !/Android/i.test(navigator.userAgent || '') && typeof window.showSaveFilePicker === 'function'`
  (объявлен после `ANDROID_BRIDGE`). На Android-приложении и в мобильных
  браузерах кнопки «Включить авто-бэкап в файл» и «Выключить авто-бэкап»
  скрыты (`renderAutoBackupRow`); на ПК (Chrome/Edge, WebView2) — как раньше.
- **`README.md`:** уточнено, что на телефоне (в приложении Android и мобильных
  браузерах) кнопка не показывается, бэкап — «Скачать бэкап».
- **Тесты:** 200/200 (0.7.7: `FSA_SUPPORTED` — `!ANDROID_BRIDGE`, проверка
  Android в `navigator.userAgent`, порядок объявлений; smoke 0.7.7 — тексты и
  версии).
- Версия 0.7.7: `CACHE_NAME = 'fintech-v0.7.7'`, `manifest.version = 0.7.7`,
  подписи в UI/README; exe/APK пересобраны (`versionCode 707`).

## Версия 0.7.8 (patch; платёжные приложения не считаются банковскими уведомлениями)

- **Причина:** в `BANK_PKG_RE`/`BANK_SRC_PKG_RE` был `nspk` (пакеты `ru.nspk.mirpay`
  — Mir Pay и `ru.nspk.sbpay` — СБПэй), а в `BANK_TITLE_RE`/`BANK_SRC_TITLE_RE` —
  `сбп`. Уведомление платёжного приложения с «оплатой» и суммой в рублях могло
  попасть в список операций как банковское (и задвоить операцию банка).
- **`BankNotificationService.java`:** `nspk|mirpay|sbpay` добавлены в
  `NON_BANK_PKG_RE` (отбрасываются сразу), `nspk` убран из `BANK_PKG_RE`, `сбп`
  убран из `BANK_TITLE_RE`.
- **`model.js`:** то же в `BANK_SRC_BAD_PKG_RE`/`BANK_SRC_PKG_RE`/`BANK_SRC_TITLE_RE`
  — старые записи из SharedPreferences от Mir Pay/СБПэй тоже не всплывают.
- **`README.md`:** в разделах об уведомлениях и ограничениях указано, что
  сообщения платёжных приложений (Mir Pay, СБПэй) не учитываются.
- **Тесты:** 202/202 (0.7.8: Mir Pay/СБПэй и «СБП» в заголовке отбрасываются,
  банковское уведомление остаётся; smoke 0.7.8 — шаблоны Java/модели, тексты и
  версии).
- Версия 0.7.8: `CACHE_NAME = 'fintech-v0.7.8'`, `manifest.version = 0.7.8`,
  подписи в UI/README; exe/APK пересобраны (`versionCode 708`).

## Версия 0.7.9 (minor; виджет Android «+ / −» и авто-бэкап на телефоне)

- **Виджет Android (`FinTechWidgetProvider.java`, `android/res/`):** маленький
  виджет на рабочий стол с кнопками «+» и «−» (`LinearLayout` с двумя
  `TextView`, `#0b1020` фон, зелёная/красная кнопки). Клик — `PendingIntent` на
  `MainActivity` с `ACTION_NEW`, `optype=income|expense`, data
  `fintech://new/<type>` (отдельные intents, `FLAG_IMMUTABLE`). В манифесте —
  `<receiver>` с `APPWIDGET_UPDATE` и `meta-data` `fintech_widget_info`
  (`minWidth 110dp`, `minHeight 40dp`, `updatePeriodMillis 0`, `resizeMode`).
- **Переход в форму (`MainActivity.java`, `app.js`):** `handleNewOperationIntent()`
  читает `ACTION_NEW`/`optype` в `onCreate`/`onNewIntent`, `pendingNewType`
  сбрасывается в `window.__finTechNew(type)` после `onPageFinished`; JS
  `requestNewOperation(type)` → `openAddDialog(presetType)` (доход/расход,
  категория из списка этого типа); на стартовом экране тип запоминается в
  `state.pendingNew` и срабатывает после выбора профиля. Ярлык манифеста
  `?new=1` теперь понимает и `&type=income|expense`.
- **Авто-бэкап на Android (`MainActivity.java`, `app.js`):** нативные мосты
  `chooseAutoBackupFile()` (`ACTION_CREATE_DOCUMENT`, `REQ_AUTO_BACKUP`),
  `autoBackupInfo()`, `writeAutoBackup(text)` (`"wt"`, UTF-8), `clearAutoBackup()`;
  URI с `takePersistableUriPermission` хранится в `fintech_auto_backup`; запись —
  на каждое изменение (`scheduleAutoBackup`, 200 мс). В JS —
  `ANDROID_BACKUP_SUPPORTED`, `AUTO_BACKUP_SUPPORTED`, `backup.native`/`name`,
  `window.__finTechAutoBackupChosen(ok, name)`. Кнопки «Включить авто-бэкап в
  файл» / «Выключить авто-бэкап» снова показываются в Android-приложении
  (работают), в мобильных браузерах — нет.
- **Сборка (`android/build.ps1`):** копирует `android/res/*` (layout/drawable/xml)
  в ресурсы, `aapt2 link --java` генерирует `R.java`, он входит в `javac`.
- **Документация:** README — виджет и авто-бэкап (ПК и Android), ограничения;
  DEVELOPMENT — этот раздел, «Авто-бэкап в файл (ПК и Android)», Android-сборка.
- **Тесты:** 204/204 (0.7.9: smoke — виджет, `__finTechNew`/`openAddDialog`,
  Android-мосты авто-бэкапа, манифест/ресурсы/сборка, тексты, версии; форма
  новой операции по типу).
- Версия 0.7.9: `CACHE_NAME = 'fintech-v0.7.9'`, `manifest.version = 0.7.9`,
  подписи в UI/README; exe/APK пересобраны (`versionCode 709`).

## Версия 0.7.10 (minor; курсы и валюты заметнее)

- **Плитка «Курсы валют» на главной** (`index.html`: `#ratesBarBtn`,
  `#ratesBarSub`, `#ratesBarChips`; `app.js`: `renderRatesBar()`): под счетами,
  популярные валюты (USD, EUR, CNY — `M.ratesHighlights(rates, 3)`), источник,
  дата и время обновления; пустое состояние — призыв задать курс. Клик открывает
  диалог курсов (`openRatesDialog`), плитка обновляется в `renderAll()` и
  `refreshAfterRatesChange()`.
- **Ссылка из формы операции** (`#txFxRatesBtn` в `#txFxBlock`): при выборе
  валюты рядом с подсказкой о курсе — кнопка «Курсы валют», открывает тот же
  диалог поверх формы; после обновления курсов подсказка и превью
  пересчитываются, пустое поле курса заполняется сохранённым, форма не
  закрывается.
- **Модель:** `M.ratesHighlights(current, max)` — популярные валюты первыми,
  остальные по алфавиту; не больше `max` (по умолчанию 3).
- **Документация:** README — плитка на главной и кнопка в форме операции.
- **Тесты:** 206/206 (0.7.10: `ratesHighlights`; smoke — плитка, кнопки,
  стили, доки; версии обновлены).
- Версия 0.7.10: `CACHE_NAME = 'fintech-v0.7.10'`, `manifest.version = 0.7.10`,
  подписи в UI/README; exe/APK пересобраны (`versionCode 710`).

## Версия 0.7.11 (minor; счета: сверка, группы, кредитные лимиты, переводы в регулярных)

- **Группы счетов (`model.js`, `app.js`):** у счёта необязательное поле `group`
  (строка до 30 символов, `MAX_ACCOUNT_GROUP_LEN`, пробелы схлопываются;
  `normalizeAccountGroup`). `accountBalances()` дополнительно возвращает
  `groups: [{ name, total, complete, missingRates, accountIds }]` — итог по
  каждой группе в рублях (внебалансовые и архивные не входят, как и в общий
  итог; валютный счёт без курса делает группу неполной и попадает в
  `missingRates`). В UI `renderAccountGroups()` выводит заголовок и итог группы
  в `#accountsCards` и `#accountsList`; именованные группы идут первыми,
  «Без группы» — в конце (заголовки показываются, только если группы есть).
- **Кредитная карта и лимит:** в `ACCOUNT_KINDS` добавлен тип `credit`
  («Кредитная карта», иконка `percent`). Поле `creditLimit` (копейки > 0, до
  `MAX_AMOUNT_KOPECKS`, только для `kind === 'credit'`; у остальных типов
  отбрасывается при нормализации и смене типа). `buildAccount`/`editAccount`
  принимают `creditLimit`/`creditLimitKopecks` (ошибка `creditLimit`);
  `normalizeAccount`/`cloneAccount`/`isDefaultAccount` учитывают `group` и
  `creditLimit`. В элементах `accountBalances().items` — `group`, `creditLimit`,
  `debt` (`max(0, -balance)` для кредитной карты), `available` (`creditLimit +
  balance`, если лимит задан, иначе `null`). В форме счёта (`#accountDialog`) —
  поля «Группа» (`#accountGroupInput` + `datalist #accountGroupList` с
  существующими группами) и «Кредитный лимит» (`#accountCreditWrap` /
  `#accountCreditLimitInput`, видимое только для кредитной карты); в списке и
  плитке — долг/доступно/лимит.
- **Сверка баланса (`M.reconcileAccount(data, id, actual, opts)`):** принимает
  фактический остаток строкой (`'-500'`, `'1 200,50'`) или `opts.actualKopecks`;
  `parseSignedAmountToKopecks` понимает знак минус/плюс, десятые/сотые;
  ошибки `not_found`, `archived`, `amount`, `rate`. Сравнивает с расчётным
  балансом счёта (`accountBalances`): `delta = actual − balance`; при `delta = 0`
  возвращает `{ ok: true, data, tx: null, delta: 0 }`; иначе добавляет через
  `addTransaction` одну операцию `income`/`expense` с категорией «Другое»,
  комментарием «Сверка баланса» (или `opts.comment`) и датой `opts.date` /
  `opts.today` / сегодня; для валютного счёта — с валютой счёта, `fxAmount` и
  курсом из `opts.rates` (без курса — ошибка `rate`); результат
  `{ ok, data, tx, delta, balance }`. В UI — кнопка с галочкой
  (`data-action="reconcile"`) в строке счёта (кроме архивных), диалог
  `#reconcileDialog` (`openReconcileDialog`/`submitReconcileDialog`, формы —
  `#reconcileForm`, поле — `#reconcileAmountInput`, подсказки — текущий баланс и
  валюта; ошибки — `reconcileErrorText`).
- **Переводы в регулярных платежах:** `type === 'transfer'` в
  `normalizeRecurring`/`buildRecurring`/`validateRecurringAccount`/`editRecurring`/
  `applyRecurring`/`recurringForecast`. Обязателен `toAccountId` — существующий
  счёт, не совпадающий со счётом-источником (`accountId` или `default`), оба
  счёта рублёвые и не архивные (кроме неизменённого прежнего значения при
  правке); ошибка `toAccount`. У перевода нет `category`/`tags`. В
  `applyRecurring` операция создаётся с `type: 'transfer'`, `accountId`,
  `toAccountId`, id `rec-<id>-<дата>`; в `recurringForecast` перевод не входит в
  `income`/`expense`, добавляется `toAccountId` у пункта и счётчик `transfers`.
  `accountInUse`/`removeAccount`/`exportData` учитывают `toAccountId`. В UI —
  третий тип «Перевод» в `#recTypeSeg` (сегменты, чипы категорий/теги скрыты,
  показывается «На счёт» — `#recToWrap`/`#recToSelect`, подпись источника «Со
  счёта»), строка списка — «Счёт A → Счёт B», в прогнозе — «переводы: N»;
  в `accountErrorText` — новые коды `group`, `creditLimit`, `archived`, `rate`,
  в `errorText` — `toAccount` для регулярных переводов.
- **Документация:** README — группы счетов, кредитная карта и лимит, сверка
  баланса, переводы в регулярных платежах, ограничения; DEVELOPMENT — этот
  раздел.
- **Тесты:** 211/211 (0.7.11: `reconcileAccount`/`parseSignedAmountToKopecks`,
  группы и итоги `accountBalances`, `creditLimit`/`debt`/`available`, правка,
  нормализация, экспорт/импорт; регулярный перевод — модель, применение,
  прогноз, правка, нормализация, `accountInUse`/`removeAccount`, экспорт;
  smoke — разметка, обработчики, стили, доки, версии).
- Версия 0.7.11: `CACHE_NAME = 'fintech-v0.7.11'`, `manifest.version = 0.7.11`,
  подписи в UI/README; exe/APK пересобраны (`versionCode 711`).

## Версия 0.7.12 (minor; долги и кредиты)

- **Модель (`model.js`):** новый необязательный раздел данных `debts` (до
  `MAX_DEBTS = 50` на профиль; через `more.debts` в `composeData`/`extrasOf`/
  `withExtras`/`normalizeData`, без пустого раздела — форма данных прежняя).
  Запись: `{ id, title (≤ MAX_DEBT_TITLE_LEN = 60), direction: 'owe' | 'lend',
  principal, paid, date, dueDate?, rateBp?, monthlyPayment?, paymentDay?,
  note?, createdAt }`; `DEBT_DIRECTIONS` — «Я должен» / «Мне должны».
  `normalizeDebt`/`normalizeDebtList` отбрасывают битые записи (нет названия,
  направления, суммы; `paid > principal`; невалидные даты/срок раньше даты;
  ставка вне 0..`MAX_RATE_BP` = 100000 сотых процента = 1000% годовых;
  ежемесячный платёж без дня или день без платежа; дубли id).
  `parsePercentToBp` («12,5» → 1250), `parsePaidKopecks` (0 допустим).
  `buildDebt`/`addDebt`/`editDebt`/`removeDebt` — ошибки `type`, `title`,
  `direction`, `principal`, `paid`, `date`, `dueDate`, `rate`,
  `monthlyPayment`, `paymentDay`, `note`, `limit`, `not_found`; необязательные
  поля при пустых значениях не хранятся; сброс — пустой строкой/0.
  **Движение денег при создании (`addDebt`):** если `input.moneyFlow === 'now'`
  («Деньги переходят сейчас»; для «Мне должны» — по умолчанию в форме), сразу
  создаётся операция через `addTransaction` со счёта `input.accountId`
  (рублёвый активный, по умолчанию «Основной»; ошибки `account`/
  `accountCurrency`): «Мне должны» — расход «Дал в долг: <название>», «Я
  должен» — доход «Занял: <название>», категория «Другое», дата — дата долга.
  Иначе (`'past'`/не задано) долг только регистрируется, остатки счетов не
  меняются. Результат `addDebt` — `{ ok, data, debt, tx (null или операция) }`;
  `editDebt` движение денег не создаёт.
- **Платежи (`M.addDebtPayment(data, id, input, opts)`):** input
  `{ amount | amountKopecks, date?, accountId?, comment? }`; ошибки
  `not_found`, `amount`, `overpay` (сумма больше остатка `principal − paid`,
  в т.ч. по закрытому долгу), `date`, `comment`, `account`/`accountCurrency`
  (через `addTransaction` — только активный рублёвый счёт). Создаёт операцию:
  для `owe` — `expense` с категорией «Другое», для `lend` — `income` с
  категорией «Возврат» (стандартная категория доходов), комментарий
  по умолчанию «Платёж по долгу: <название>» / «Возврат долга: <название>»,
  дата по умолчанию — сегодня, `accountId` — выбранный (для «Основного» не
  хранится); `paid += amount`. Возвращает `{ ok, data, debt, tx }`; операции
  остаются при удалении долга, изменение операции не меняет `paid`.
- **Статусы и напоминания:** `debtStatus(data, today)` →
  `[{ id, title, direction, principal, paid, left, share, done, date, dueDate,
  daysLeft, overdue, rateBp, monthlyPayment, paymentDay, note, nextPayment }]`,
  где `nextPayment` = `{ date, days }` — ближайшая дата ежемесячного платежа
  `≥ today` (день ограничивается длиной месяца: 31 в феврале → 28/29; при
  прошедшем дне — следующий месяц), `null` у закрытых и без платежа.
  `debtSummary(data, today)` → `{ items, owe, lend, reminders }`: `owe`/`lend` —
  остатки по незакрытым долгам, `reminders` — просроченный срок (`kind
  'overdue'`), срок в пределах 7 дней (`'due'`), ежемесячный платёж в пределах
  7 дней (`'payment'`, сумма `min(monthlyPayment, left)`), сортировка по дням,
  затем по дате.
- **Экспорт/импорт и профили:** `exportData` пишет `debts` (все поля),
  `importData` нормализует `debts` и учитывает отброшенные в `skipped`;
  `profileHasContent` считает профиль с долгами непустым; долги сохраняются
  при правке категорий/сбросе категорий.
- **Интерфейс (`index.html`, `app.js`, `styles.css`):** раздел «Долги и
  кредиты» (`#debtsSection`, `#debtList`, `#debtEmpty`, `#addDebtBtn`,
  `#debtTotals` — итоги «должен»/«должны мне»); строка долга (`.debt-item`):
  название, бейдж направления, «выплачено X из Y», полоса прогресса, остаток,
  срок и дни, ближайший платёж, ставка, заметка; кнопки «Платёж»/«Возврат»
  (`data-action="pay"`), «Изменить», «Удалить». Активные долги выводятся выше
  закрытых (сортировка в `renderDebts`). Плашка-напоминание `#debtBar`
  на главной (под плиткой курсов, `renderDebtBar()`): первый пункт
  `debtSummary().reminders` + «и ещё N», клик прокручивает к разделу.
  Диалог долга `#debtDialog` (`openDebtDialog`/`saveDebt`, `renderDebtDir`,
  `renderDebtFlow`): название, направление (`#debtDirSeg`), «Деньги по долгу» —
  `#debtFlowSeg` (`data-flow="now"` «Переходят сейчас» / `data-flow="past"`
  «Долг уже был», `#debtFlowHint`) и счёт (`#debtAccountSelect`, только при
  «Переходят сейчас»; при правке блок скрыт), сумма, «Уже выплачено», дата,
  срок, ставка, ежемесячный платёж, день платежа (`#debtDaySelect`, 1–31 +
  «—»), комментарий; диалог платежа `#debtPayDialog` (`openDebtPayDialog`/
  `submitDebtPay`): остаток, сумма (по умолчанию — остаток), дата, счёт
  (рублёвые активные), комментарий; `debtErrorText`/`debtPayErrorText`.
  «Уже выплачено» (`#debtPaidWrap`) при «Деньги переходят сейчас» скрыто и
  равно 0; при «Долг уже был» и при правке — видно.
- **Точность и согласованность (дополнения 0.7.12):**
  - Долги учтены в диалоге «Данные» (`updateDataDialog`: счётчик «долгов: N»,
    пустота, «Будет удалено»), в импорте бэкапа (`handleImportFile`: проверка
    «файл не пуст», условие и текст подтверждения замены, тост), в очистке
    (`clearAllData`: guard, «долги и кредиты (N)») и в загрузке профиля
    (`handleProfileImportFile`: guard, тост).
  - `buildDebt`: `paymentDay` 0 / '0' — «дня платежа нет» (раньше частичный
    `editDebt` без `paymentDay` падал); `editDebt`: пустая, пробельная или
    `null` `date` сохраняет прежнюю дату, а не сегодняшнюю.
  - `addDebt` с `moneyFlow:'now'` при `paid > 0` → ошибка `paid` (новый долг —
    платежи вносятся после создания); `debtStatus.nextPayment` ищется не раньше
    `max(today, date)`; `addDebtPayment` требует `date >= date долга` (иначе
    `date`).
  - `normalizeDebtList` ограничивает список `MAX_DEBTS = 50` (лишние при
    импорте попадают в `skipped`); `parseSignedAmountToKopecks` понимает
    юникод-минус/тире (U+2212, U+2013, U+2014) и дефисы U+2010/U+2011, `+`,
    `0`, `0,00`; сверка валюты с дешёвым курсом, где
    разница меньше копейки в рублях, возвращает `fxAmount` (в
    `reconcileErrorText` — понятный текст).
  - Счета: `removeAccount` учитывает шаблоны (`in_use`, как и `accountInUse`);
    `normalizeTemplate` сбрасывает несуществующий `accountId` на «Основной»;
    `normalizeRecurring` отбрасывает шаблон с явно указанным несуществующим
    счётом-источником; `buildAccount` проверяет `creditLimit` только у
    «Кредитной карты» (у других типов поле игнорируется; в форме при смене типа
    очищается); группы счетов сравниваются без учёта регистра («Банки» и
    «банки» — одна группа, имя — первое написание, и в `accountBalances`, и в
    `accountGroupsOf`).
  - Архив счёта: `editAccount` при архивации выключает связанные регулярные
    платежи/переводы и возвращает `disabledRecurring` (тост сообщает число);
    `applyRecurring` пропускает активные шаблоны с архивным счётом-источником
    или получателем, не создавая операций и не двигая `nextDate`;
    `recurringForecast` пропускает такие же шаблоны (прогноз согласован с
    `applyRecurring`); у пунктов `recurringForecast` есть `accountId` источника,
    у перевода нет `category`; `freeMoney` считает доходы/расходы только по
    учитываемым счетам, а перевод учитываемый → исключённый уменьшает
    свободные деньги, обратный — увеличивает.
  - `debtErrorText`/`reconcileErrorText`: тексты для `account`/`accountCurrency`
    (и `fxAmount`, `comment`, `date`); при возврате вкладки/приложения в
    следующий день (`visibilitychange`) и при возврате фокуса окна (`focus`)
    `refreshIfDayChanged()` перерисовывает `renderAll()` по смене
    `state.renderedDay` (дни и напоминания по долгам не отстают).
  `renderAll()` вызывает `renderDebts()`/`renderDebtBar()`, диалоги добавлены
  в закрытие по фону/Esc.
- **Документация:** README — раздел «Долги и кредиты (0.7.12)», ограничения;
  DEVELOPMENT — этот раздел, бэклог.
- **Тесты:** 220/220 (0.7.12: модель долга — валидация, нормализация, правка,
  удаление, лимит, экспорт/импорт; «деньги переходят сейчас» — расход/доход со
  счёта, ошибки счёта, «долг уже был» без операции; платёж — операция и
  остаток, категория «Возврат» у возврата, ошибки; статусы/итоги/напоминания,
  дни платежа в коротких месяцах; частичный `editDebt`, `paymentDay` 0, пустая
  дата, будущие даты и платёж до даты долга, граница 7 дней и «срок сегодня»,
  лимит 50 при импорте, юникод-минус, `fxAmount` малой разницы, свободные
  деньги с исключёнными счетами и переводами, архивация счёта и регулярные,
  группы без регистра, лимит только у кредитной карты, прогноз с `accountId`;
  smoke — разметка, обработчики, стили, доки, версии).
- Версия 0.7.12: `CACHE_NAME = 'fintech-v0.7.12'`, `manifest.version = 0.7.12`,
  подписи в UI/README; exe/APK пересобраны (`versionCode 712`).

## Версия 0.7.13 (minor; автополучение операций: авто-добавление, шаблоны банков, импорт .xlsx)

- **Шаблоны банков (`model.js`: `BANK_TEMPLATES`, `detectBank(raw)`):**
  реестр из 25 банков (Сбербанк, Т-Банк, Альфа-Банк, ВТБ, Газпромбанк,
  Райффайзенбанк, Совкомбанк, Халва, Озон Банк, Почта Банк, Открытие, Росбанк,
  Хоум Кредит, Уралсиб, Ак Барс, МТС Банк, ПСБ, Ренессанс, Русский Стандарт,
  ЮниКредит, Ситибанк, Точка, Банк Зенит, МКБ, Яндекс Банк): `{ key, name,
  pkgRe, titleRe, textRe }`. `detectBank` определяет банк по пакету приложения
  (приоритет), затем по заголовку, затем по тексту; возвращает `{ key, name }`
  или `null`. `parseBankNotification` добавляет в кандидата `bank` и `bankName`;
  `isBankNotificationSource` учитывает шаблоны (банк из шаблона = банковское
  уведомление, но мессенджеры/платёжные приложения по-прежнему отбрасываются).
  В списке уведомлений (`renderBankNotesDialog`) банк выводится первым:
  «Сбербанк · Расход · Продукты · дата».
- **Авто-добавление уведомлений без подтверждения:**
  - Модель: `autoAddBankCandidates(data, items, opts)` — каждый кандидат
    добавляется через `addTransaction` (счёт `opts.accountId` или «Основной»;
    архивный/валютный счёт → кандидат в `failed`), возвращает `{ data,
    added: [{ item, tx }], failed: [item] }`; при ошибке данные не портятся.
  - Настройка устройства (`localStorage`, `fintech.banknotes.auto.v1`):
    `{ enabled, accountId }`; в окне «Уведомления банка» — блок `#bankAutoBlock`:
    чекбокс «Добавлять операции из уведомлений автоматически (без
    подтверждения)» (`#bankAutoCheck`) и счёт (`#bankAutoAccountSelect`,
    рублёвые активные, только при включённом авто). `loadAutomationSettings`
    читает настройку, `saveBankAuto` сохраняет, `renderBankAutoSettings`
    обновляет блок; при включении сразу вызывается `pullBankNotifications`.
  - `pullBankNotifications`: при включённом авто найденные кандидаты
    добавляются через `autoAddBankCandidates`, `state.data`/`persist`/
    `saveBankProcessed`/`resetView`/`renderAll`, успешно добавленные убираются
    из `bankCandidates`, не добавленные — остаются на ручную проверку;
    тост «Из уведомлений банка добавлено автоматически: N». Вызывается при
    возврате в приложение/старте (`onAutomationResume`) и при открытии окна.
  - Подпись в «Данных» (`updateDataDialog`): «· авто-добавление вкл.».
- **Импорт Excel `.xlsx` (`parseXlsxTransactions(buffer)`):** без внешних
  библиотек и сети: zip читается вручную (EOCD → central directory → local
  headers, методы 0 store и 8 deflate через `DecompressionStream('deflate-raw')`),
  `xl/workbook.xml` + `xl/_rels/workbook.xml.rels` определяют первый лист,
  `xl/sharedStrings.xml` — общие строки; ячейки листа разбираются по `<row>`/
  `<c>` (типы `s`, `inlineStr`, `str`, `b`, числа), `&…;` декодируются.
  Серийные даты Excel (`excelSerialToDateStr`, система 1900) в колонке «Дата»
  переводятся в `YYYY-MM-DD`. Таблица превращается в CSV с разделителем `;`
  и разбирается тем же `parseCsvTransactions` (все колонки, категории,
  подкатегории, теги, валюты, переводы). Ошибки: `format` (не zip/нет листа/
  нет заголовков «Дата» и «Сумма»), `empty`. В UI (`handleImportCsvFile`):
  файл `.xlsx` (или MIME spreadsheetml) до 5 МБ читается как `arrayBuffer` и
  идёт через `parseXlsxTransactions`; `#importCsvInput` принимает `.xlsx`;
  подпись — «Импорт выписки (CSV, Excel)», диалог — «Импорт выписки»;
  сводка показывает имя файла. В подсказке «Где выгрузить выписку» — про
  `.xlsx`. Шаринг на Android и автоимпорт из папки — только CSV/текст.
- **Документация:** README — авто-добавление, шаблоны банков, импорт `.xlsx`,
  ограничения; DEVELOPMENT — этот раздел, бэклог.
- **Тесты:** 223/223 (0.7.13: `BANK_TEMPLATES`/`detectBank` по пакету/заголовку/
  тексту, `bank`/`bankName` в кандидате, `isBankNotificationSource` с
  шаблонами, `autoAddBankCandidates` — счёт, «Основной», ошибки счёта,
  битые кандидаты; `parseXlsxTransactions` — zip store и deflate, shared
  strings и inline-строки, серийные даты, несколько листов, ошибки, импорт
  без дублей; smoke — разметка, обработчики, стили, доки, версии).
- Версия 0.7.13: `CACHE_NAME = 'fintech-v0.7.13'`, `manifest.version = 0.7.13`,
  подписи в UI/README; exe/APK пересобраны (`versionCode 713`).

## Версия 0.7.14 (minor; валюта отображения)

- **Модель (`model.js`):** `DISPLAY_CURRENCY_KEY = 'fintech.displayCurrency.v1'`
  (настройка устройства, как курсы), `normalizeDisplayCurrency(code)` —
  известная валюта ЦБ или `RUB`, `loadDisplayCurrency(storage)` /
  `saveDisplayCurrency(storage, code)`, `convertRubToCurrency(rubKopecks, rate)` —
  обратный `convertFx` (`round(rub × RATE_SCALE / rate)`, BigInt, округление до
  копейки валюты), `formatDisplayMoney(rubKopecks, currency, rates)` →
  `{ text, currency, converted, missingRate }`: для `RUB` — `formatKopecks`,
  для валюты — пересчёт по курсу (`rates` — нормализованный объект или
  `{ CODE: rate }`) и `formatForeign` («1 250,00 USD»), отрицательные суммы
  поддерживаются; без курса — фолбэк на рубли и `missingRate: true`. Данные,
  ввод и экспорт не меняются — всё хранится и вводится в рублях.
- **Интерфейс (`app.js`, `index.html`):** `displayCurrency` загружается из
  `localStorage` в `loadAutomationSettings`; `fmt(kopecks)` =
  `M.formatDisplayMoney(kopecks, displayCurrency, getRates()).text` — все показы
  рублёвых сумм в `app.js` переведены на `fmt` (79 вызовов `M.formatKopecks`;
  валютные счета/операции — по-прежнему `formatForeign`, поля ввода и сверка —
  в рублях/валюте счёта). В «Данных» — пункт «Валюта отображения»
  (`#dataDisplayCurrencyBtn`, подпись `#dataDisplayCurrencySub`: «Рубли (₽) —
  суммы на экране в рублях» / «Доллар США (USD) — пересчёт по курсу · курса нет
  — показываются рубли»); диалог `#displayCurrencyDialog`
  (`openDisplayCurrencyDialog`, `submitDisplayCurrency`,
  `renderDisplayCurrencyHint`): select (рубли + валюты ЦБ), подсказка с курсом
  («Курс: 1 USD = 80 ₽ — суммы пересчитываются для показа, данные и ввод
  остаются в рублях») или предупреждение об отсутствии курса; при применении —
  `saveDisplayCurrency`, `renderAll`, `updateDataDialog`, тост.
  `refreshAfterRatesChange` при `displayCurrency ≠ RUB` вызывает `renderAll()`
  (смена курса меняет все показанные суммы) и обновляет подпись;
  `updateDataDialog` вызывает `renderDisplayCurrencyUi()`. Диалог добавлен в
  закрытие по фону/Esc.
- **Документация:** README — «Валюта отображения (0.7.14)», ограничения;
  DEVELOPMENT — этот раздел.
- **Тесты:** 225/225 (0.7.14: `normalizeDisplayCurrency`, `convertRubToCurrency`,
  `formatDisplayMoney` — рубли/валюта/отрицательные/нет курса/ноль,
  `loadDisplayCurrency`/`saveDisplayCurrency`; smoke — пункт «Данных», диалог,
  `fmt` вместо прямых `formatKopecks`, доки, версии; тест 0.7.4 обновлён под
  `fmt` в aria-label).
- Версия 0.7.14: `CACHE_NAME = 'fintech-v0.7.14'`, `manifest.version = 0.7.14`,
  подписи в UI/README; exe/APK пересобраны (`versionCode 714`).

## Версия 0.7.15 (patch; PDF-выписки — исследование, без чтения PDF)

- **PDF-выписки — исследование (решение: не читать PDF в 0.7.x):**
  - Что нужно для разбора PDF без внешних библиотек: разобрать структуру
    файла (xref/потоки объектов, в т.ч. таблицы xref и сжатые потоки
    `FlateDecode` — распаковка доступна через `DecompressionStream('deflate')`),
    затем content-потоки страниц (`BT…ET`, операторы `Tj`/`TJ`/`'`/`"`),
    шрифты и кодировки (`WinAnsi`, `Identity-H`, `ToUnicode` CMap), реальный
    порядок текста по координатам (`Tm`/`Td`/`TD`), а для табличных выписок —
    восстановление строк и колонок по позициям глифов. В банковских выписках
    часть текста бывает кривыми/картинками (сканы), шрифты — встроенные
    подмножества с нестандартными CMap; у СберБанка, Т-Банка, Альфа-Банка,
    ВТБ и др. генераторы PDF различаются.
  - Оценка: реалистичный парсер текстового слоя без библиотек — сотни строк
    хрупкого кода (потоки, xref, CMap, координаты, эвристики таблиц), который
    ломается на смене генератора PDF у банка и не работает для сканов; внешние
    библиотеки (pdf.js) противоречат принципу «офлайн, без внешних
    зависимостей». Риск ошибок в суммах/датах выше пользы; CSV и `.xlsx`
    банки отдают надёжнее и уже поддержаны (0.7.3, 0.7.13).
  - Решение: в 0.7.x PDF и скриншоты не читаются (в README — в ограничениях);
    при необходимости вернуться отдельным проектом/исследованием (например,
    распознавание PDF в приложении Windows/Android с нативными средствами или
    OCR скриншотов) — вне текущего плана. PDF остаётся в бэклоге как
    исследование.
- **Дополнения 0.7.15:**
  - **Правка валютной операции в рубли (`app.js` `saveTx`):** для рублей в
    `input` теперь всегда передаётся `currency: ''` (и в ветке перевода, и в
    ветке обычной операции) — `editTransaction` сбрасывает валюту, `fxAmount` и
    `rate`, сумма сохраняется в рублях. Раньше поле не передавалось, и модель
    наследовала прежнюю валюту (операция молча оставалась валютной).
  - **Смена типа «перевод → расход/доход» (`editTransaction`):** валюта
    наследуется только при том же типе; при смене типа с перевода на
    расход/доход `curPatch = ''` (рубли), `fxAmount`/`rate` перевода не
    наследуются (`prevType !== 'transfer'` в ветке не-перевода). Явный
    `patch.currency` по-прежнему главнее.
  - **Отчёт при валюте отображения ≠ RUB (`renderReport`):** нулевая разница
    показывается через `fmt(0)` («0,00 USD»), а не захардкоженным «0,00 ₽».
  - **Кредитная карта сверх лимита (`creditAvailText`):** при `available < 0`
    показывается «доступно 0 … из … · превышение лимита на …» (в карточке на
    главной и в списке счетов), вместо скрытия отрицательного `available`.
  - **Диалог платежа по долгу при валюте отображения ≠ RUB:**
    `#debtPayLeft` («Осталось: … из …») и текст ошибки `overpay` —
    в рублях (`M.formatKopecks`), как подпись и поле «Сумма платежа, ₽» (по
    аналогии с «Сейчас в приложении» в сверке).
  - **Тесты:** 226/226 (новый тест 0.7.15: сброс валюты `currency: ''`,
    перевод → расход с `currency: ''` и без неё, `saveTx` — две ветки сброса,
    `fmt(0)` в отчёте, кредитка сверх лимита и `creditAvailText`, округление
    half-up `convertRubToCurrency` (3 ₽ @ 80 → 0,04 USD), точная строка `fmt` с
    `displayCurrency`, подсказки платежа в рублях, граница `overpay` «остаток +
    1 копейка»; в тесте 0.7.13 — 4-значная серийная дата Excel не
    конвертируется). Живой Chrome-прогон 12/12 (валютная операция 100 USD →
    500 ₽; валютный перевод → расход 250 ₽; в отчёте «0,00 USD»; кредитка —
    «превышение лимита на 200,00 ₽»; подсказка платежа по долгу в рублях при
    валюте отображения USD; телефон 390).
  - Версия остаётся 0.7.15: пересобраны exe/APK (`versionCode 715`).

## Версия 0.7.16 (minor; автообновление приложения)

- **Модель (`model.js`):** `APP_VERSION = '0.7.16'` (совпадает с
  `manifest.json`), `UPDATE_API_URL` (`https://api.github.com/repos/pigibabay-tech/FinTech/releases/latest`),
  `UPDATE_RELEASES_URL`, `compareVersions(a, b)` (числовые части, терпимо к
  `v`), `sha256FromReleaseNotes(body, fileName)` (строка с именем файла и 64
  hex-символами), `parseReleaseInfo(raw, currentVersion)` → `{ ok, latest, tag,
  available, url, notes (до 4000 символов), publishedAt, assets: { win: { name,
  url, size, sha256 } | null, apk: { … } | null } }` или `{ ok:false,
  error:'format' }`; win-ассет — `FinTech-…-win64.zip`, apk-ассет — `*.apk`.
- **Интерфейс (`app.js`, `index.html`, `styles.css`):** в «Данных» — пункт
  «Обновление приложения» (`#dataUpdateBtn`, подпись `#dataUpdateSub`: «Версия
  0.7.16 · проверить обновления»); диалог `#updateDialog` (`openUpdateDialog`,
  `checkForUpdates`, `renderUpdateDialog`, `startUpdateDownload`,
  `installAndroidUpdate`, `onAndroidUpdateResult`, `renderUpdateSub`):
  текущая версия, статус проверки, блок доступного обновления (заголовок,
  текст релиза `#updateNotes` как `textContent`, подсказка о файле/размере/
  SHA-256), кнопки «Проверить ещё раз» (`#updateRetryBtn`), «Скачать и
  обновить» (`#updateDownloadBtn` — Windows/Android при наличии ассета и
  SHA-256), «Установить» (`#updateInstallBtn` — Android после разрешения),
  ссылка «Открыть страницу релиза» (`#updateReleaseLink`, задаётся из JS).
  Проверка — `fetch(M.UPDATE_API_URL)` с `AbortController` (15 с) и
  `cache: 'no-store'`; коды ошибок (`network`, `http-*`, `format`) переводятся
  `updateErrorText`. В браузере автоматическое обновление недоступно —
  показывается ссылка на релиз. Диалог закрывается по фону/Esc. В
  `desktopCall` добавлен параметр таймаута (для скачивания 180 с), в init —
  обработка `updateResult` и регистрация `window.__finTechUpdateResult`.
- **Windows (`desktop/Program.cs`, `desktop/build.ps1`):** сообщение
  `updateDownload` (`url`, `sha256`) → `HandleUpdateDownload` /
  `UpdateDownloadWork`: проверка `https://github.com/pigibabay-tech/FinTech/releases/download/…`
  и SHA-256 (64 hex), скачивание `FinTech-…-win64.zip` в
  `%TEMP%\fintech-update\update.zip`, сверка SHA-256 (`SHA256.Create`),
  распаковка (`ZipFile.ExtractToDirectory`) в `new\`, проверка наличия
  `FinTech.exe` и прав на запись в папку программы (иначе `no-write`), запись
  PowerShell-скрипта `apply-update.ps1` (ждёт 2 с, копирует новые файлы в
  папку программы, запускает `FinTech.exe`, при ошибке копирования запускает
  из временной папки, удаляет временную папку), запуск скрыто
  (`powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden`),
  ответ `updateResult` и закрытие окна. В `build.ps1` добавлены ссылки
  `/r:System.IO.Compression.dll`, `/r:System.IO.Compression.FileSystem.dll`.
- **Android (`android/src/…/MainActivity.java`, `UpdateFileProvider.java`,
  `AndroidManifest.xml`):** мост `FinTechAndroid.downloadUpdate(url, sha256)` и
  `installUpdate()`; `downloadUpdateFile` проверяет URL GitHub, скачивает APK
  в `files/update.apk` (HttpURLConnection, редиректы, таймауты 20/60 с),
  считает SHA-256 (`MessageDigest`) и сравнивает; `tryInstallUpdate` при
  отсутствии разрешения открывает `ACTION_MANAGE_UNKNOWN_APP_SOURCES`
  (callback `permission`), иначе — `Intent.ACTION_VIEW` с
  `content://ru.pigibabay.fintech.updates/update.apk` и
  `FLAG_GRANT_READ_URI_PERMISSION` (callback `installing`); ошибки — кодом
  (`no-sha`, `download`, `sha256`, `network`). `UpdateFileProvider` — свой
  минимальный `ContentProvider` (без androidx): `openFile` (read-only),
  `query` (`_display_name`/`_size`), `getType`. В манифесте —
  `REQUEST_INSTALL_PACKAGES` и провайдер с `authorities="ru.pigibabay.fintech.updates"`,
  `exported="false"`, `grantUriPermissions="true"`. JS-колбэк —
  `window.__finTechUpdateResult(ok, kind, message)`.
- **Документация:** README — «Обновление приложения (0.7.16)», ограничения;
  DEVELOPMENT — этот раздел.
- **Тесты:** 228/228 (0.7.16: `compareVersions`, `parseReleaseInfo` — ассеты,
  SHA-256 из notes, размеры, отсутствие ассетов, битый вход,
  `sha256FromReleaseNotes`, `APP_VERSION` = manifest; smoke — разметка
  диалога, функции app.js, `desktop/Program.cs` (updateDownload/updateResult/
  SHA256/ZipFile/скрипт), `desktop/build.ps1`, `MainActivity.java`
  (downloadUpdate/installUpdate/разрешения/MessageDigest), `UpdateFileProvider.java`,
  манифест Android, доки, версии).
- Версия 0.7.16: `CACHE_NAME = 'fintech-v0.7.16'`, `manifest.version = 0.7.16`,
  `APP_VERSION = '0.7.16'`, подписи в UI/README; exe/APK пересобраны
  (`versionCode 716`).

## Версия 0.7.17 (patch; прощение остатка долга, подтверждения в Android WebView)

Аналоги (проверено 30.12.2026): Wallet by BudgetBakers — в долге `Edit /
Forgive / Close / Delete`; «Forgive» (для «мне должны») прощает долг без
изменения баланса счетов и переносит в «Closed»; активные и закрытые
отдельно. Solvory — кнопка «Простить» в долге, остаток пересчитывается сразу.
Дзен-мани — прощение через операции (перевод «дал в долг» в расход
«Благотворительность» либо возврат + списание, отражается в расходах). Взято
как в Wallet/Solvory: прощение остатка без операции, закрытый долг — внизу
списка.

- **Модель (`model.js`):**
  - `normalizeDebt`: необязательное поле `forgiven` (копейки, по умолчанию 0;
    `paid + forgiven ≤ principal`; невалидное — запись отбрасывается, старые
    данные без `forgiven` читаются как раньше); в данные пишется только если > 0.
  - `buildDebt`: вход `forgivenKopecks` (0 по умолчанию; отрицательное/не
    целое → `'forgiven'`; `paid + forgiven > principal` → `'principal'`);
    `paid > principal` по-прежнему `'paid'`.
  - `editDebt`: прощённая часть сохраняется (`prev.forgiven || 0`, можно
    передать `forgivenKopecks`); при уменьшении суммы долга меньше
    выплаченного и прощённого — ошибка `'principal'`; при увеличении суммы
    незакрытая часть (`principal - paid - forgiven`) снова появляется.
  - `forgiveDebt(data, id)` → `{ ok, data, debt, forgiven }` или
    `{ ok:false, error:'not_found' | 'closed' }`: списывает весь остаток
    (`forgiven += left`), операцию не создаёт, счета не меняет.
  - `addDebtPayment`: остаток с учётом `forgiven`; закрытый/прощённый долг →
    ошибка `'closed'` (раньше был бы `'overpay'` при остатке 0).
  - `debtStatus`: в элементе добавлено `forgiven`, `left = principal - paid -
    forgiven`, `share` и `done` учитывают прощённое. `debtSummary` и
    напоминания считают такие долги закрытыми (остаток 0).
- **Интерфейс (`app.js`, `index.html`):**
  - В `#debtDialog` (правка долга) — кнопка `#debtForgiveBtn` «Простить
    остаток (X ₽)» (`btn btn-danger`), видна только у незакрытого долга
    (`!done && left > 0`), остаток в рублях (`M.formatKopecks`), как поля формы.
  - Диалог подтверждения `#debtForgiveDialog` (`sheet sheet-sm`, поверх окна
    долга): `#debtForgiveText` — название, остаток, «Баланс счетов не
    изменится, операция не создаётся»; кнопки «Отмена» (`#debtForgiveCancelBtn`)
    и «Простить» (`#debtForgiveConfirmBtn`), крестик `#debtForgiveCloseBtn`;
    закрытие по фону — `cancelDebtForgive()` (сбрасывает id).
  - `openDebtForgiveDialog`, `cancelDebtForgive`, `confirmDebtForgive`: после
    `M.forgiveDebt` — `persist`, закрытие обоих диалогов, `renderAll`,
    `updateDataDialog`, тост «Долг прощён: списано …» (через `fmt`); ошибки
    `'closed'`/иначе — тост.
  - Карточка долга: в `debt-nums` при прощении «выплачено X · прощено Z из Y»;
    внизу у закрытого — «Долг закрыт: прощено Z» (+ комментарий).
  - Тексты ошибок: `debtErrorText` — `'principal'` с «не меньше выплаченного и
    прощённого», `'closed'`, `'forgiven'`; `debtPayErrorText` — `'closed'`.
- **Android (`MainActivity.java`):** в `WebChromeClient` добавлены `onJsAlert`
  и `onJsConfirm` (нативные `AlertDialog` с `JsResult.confirm()/cancel()`):
  `window.confirm`/`alert` (удаление долга, счетов, очистка данных и др.)
  снова работают в приложении, а не возвращают `false` молча.
- **Документация:** README — «Простить остаток (0.7.17)»; DEVELOPMENT — этот
  раздел.
- **Тесты:** 230/230 (0.7.17: `forgiveDebt` — остаток, `forgiven`, `done`,
  `left=0`, `share=1`, операций не прибавилось, повторное прощение
  `'closed'`, `not_found`, `addDebtPayment` после прощения `'closed'`,
  `normalizeDebt` с `forgiven` (валидный/отрицательный/дробный/больше
  остатка), `editDebt` сохраняет прощённое, уменьшение суммы ниже
  выплаченного+прощённого `'principal'`, увеличение суммы открывает остаток
  заново, частичное прощённое в данных — платёж не больше остатка;
  smoke — разметка `#debtForgiveBtn`/`#debtForgiveDialog`, функции app.js,
  `onJsConfirm`/`onJsAlert` в `MainActivity.java`, доки, версии).
- Версия 0.7.17: `CACHE_NAME = 'fintech-v0.7.17'`, `manifest.version = 0.7.17`,
  `APP_VERSION = '0.7.17'`, подписи в UI/README; exe/APK пересобраны
  (`versionCode 717`).

## Версия 0.7.18 (minor; график платежей по долгам)

Аналоги (30.12.2026): Solvory — рассрочка разбивается на равные ежемесячные
платежи, каждый отмечается оплаченным; Wallet by BudgetBakers — Planned
Payments и напоминания о сроках (платёж создаёт запись после подтверждения).
Взято: график равных платежей до закрытия с оплатой прямо из строки графика.

- **Модель (`model.js`):** `MAX_DEBT_SCHEDULE = 600`; `debtStatus` добавляет
  `schedule: [{ date, amount, days }]` и `payoffDate` для незакрытых долгов с
  `monthlyPayment`/`paymentDay`: якорный график — день `paymentDay` каждый
  месяц от даты долга (первый платёж не раньше даты долга; в 0.7.19 уточнено —
  покрытые платежи `floor(paid / monthlyPayment)` сдвигают начало, просроченные
  строки остаются с `days < 0`), суммы — `monthlyPayment`, последняя —
  остаток, день 29–31 в коротком месяце — последний день месяца; `payoffDate` —
  дата последнего платежа, если график уложился в лимит (иначе `''`);
  `nextPayment = schedule[0]`; напоминание `payment` берёт сумму из графика.
  Без платежа, у закрытого/прощённого — `schedule: []`, `payoffDate: ''`,
  `nextPayment: null`.
- **Интерфейс (`app.js`, `styles.css`):** в карточке долга (`renderDebts`) —
  кнопка «График» (`data-action="schedule"`, `aria-expanded`) перед
  «Платёж»/«Возврат», раскрывает `.debt-schedule` со строками
  `.debt-sched-row` (дата, сумма, кнопка «Оплатить»/«Получить» с
  `data-amount` и `data-date`); состояние раскрытия — `state.debtSchedules`
  (сохраняется при перерисовке); в подписи — «закроется <дата>» при
  нескольких платежах. `openDebtPayDialog(id, preset)` подставляет сумму (не
  больше остатка) и дату (не раньше даты долга) из строки графика; без
  `data-amount` — как раньше (остаток и сегодня). Стили `.debt-sched-btn`,
  `.debt-schedule` (прокрутка, до 240px), `.debt-sched-row/-date/-amt/-pay`.
- **Документация:** README — «График платежей (0.7.18)»; DEVELOPMENT — этот
  раздел.
- **Тесты:** 232/232 (0.7.18: график равных платежей и последний остаток;
  частичное «выплачено»; день 31 в феврале; дата долга в будущем; без
  платежа, прощённый; `nextPayment` = первый платёж и сумма в напоминании;
  оплата из строки графика `addDebtPayment` с датой и суммой из `schedule[0]`
  закрывает долг и очищает график; лимит 600 платежей; smoke — функции и
  стили, доки, версии).
- Версия 0.7.18: `CACHE_NAME = 'fintech-v0.7.18'`, `manifest.version = 0.7.18`,
  `APP_VERSION = '0.7.18'`, подписи в UI/README; exe/APK пересобраны
  (`versionCode 718`).

## Версия 0.7.19 (patch; надёжность обновления, бэкапа и графика долгов)

Исправления по итогам проверки версий 0.7.16–0.7.18.

- **Бэкап (`exportData`):** долги экспортируются с `forgiven` (прощённая часть
  больше не теряется при экспорте/импорте — раньше восстановленный бэкап снова
  открывал прощённый долг).
- **График платежей (`debtStatus`, `app.js`):**
  - якорный график: даты — день `paymentDay` каждый месяц от даты долга;
    покрытые платежи (`floor(paid / monthlyPayment)`) сдвигают начало;
    просроченные строки остаются в графике с `days < 0`; частичный платёж
    строку не стирает; `payoffDate` не уезжает при пропущенном платеже;
  - даты с годом больше 9999 не строятся (цикл прерывается, `payoffDate` пуст
    при незавершённом графике); поле `lastPayDate` из 0.7.18 удалено (не
    нужно при якорном графике; старые данные с ним читаются);
  - напоминание о платеже с `days < 0` показывается как «Платёж просрочен: …»;
    в карточке — «платёж … — просрочен»;
  - строки графика строятся только у раскрытых долгов (при 600 платежах и
    многих долгах не плодятся узлы); переключение «График» перерисовывает
    список;
  - `debtPaymentPreset(st, debt, preset, today)` в модели (сумма не больше
    остатка, дата не раньше даты долга, иначе сегодня) — используется в
    `openDebtPayDialog`;
  - тост о платеже учитывает прощённую часть (`paid + forgiven >= principal`);
  - `addDebt` с `moneyFlow: 'now'` отклоняет и прощённую часть (`'paid'`).
- **Ссылки релиза (`parseReleaseInfo`):** `html_url` принимается только на
  `https://github.com/pigibabay-tech/FinTech/releases…` (иначе
  `UPDATE_RELEASES_URL`); `browser_download_url` ассета — только
  `https://github.com/pigibabay-tech/FinTech/releases/download/…` (иначе ассет
  пропускается) — как в нативных загрузчиках.
- **Обновление, веб (`app.js`):** повторное открытие диалога во время загрузки
  не сбрасывает `busy`/прогресс/информацию (повторная проверка не
  запускается); коды `busy` («Обновление уже скачивается…») и `timeout`;
  `network`/`download` различают связь и сохранение файла; ответ Android-моста
  `busy` не сбрасывает состояние идущей загрузки; в нативные части
  передаётся размер ассета (`size`), в Android — третьим аргументом
  `downloadUpdate(url, sha256, expectedSize)`.
- **Обновление, Windows (`desktop/Program.cs`):**
  - `static volatile bool UpdateBusy` — одна загрузка за раз (повторный запрос
    → `busy`), сбрасывается при ошибке;
  - отдельный временный каталог на попытку
    (`%TEMP%\fintech-update-<guid>`), без общего `fintech-update`;
  - скачивание: проверка конечного `ResponseUri` (https, `github.com` или
    `*.githubusercontent.com`), лимит размера (размер ассета или 200 МБ, не
    больше 400 МБ), проверка итогового размера, общий дедлайн 120 с;
    `WebException` → `network`, остальные сбои → `download`;
  - скрипт `apply-update.ps1`: ждёт завершения именно своего PID (до 20 с),
    при всё ещё работающем процессе перезапускает прежнюю версию и выходит;
    до копирования проверяет доступность на запись всех целевых файлов (если
    заняты — перезапускает прежнюю версию, временную папку удаляет, файлы не
    трогает); копирование с 3 попытками; при неудачном запуске из папки
    программы запускает копию из temp и **не** удаляет её; temp удаляется
    только после успешного запуска из папки программы.
- **Обновление, Android (`MainActivity.java`):**
  - ручные редиректы (до 5) с проверкой хоста по цепочке
    (`github.com` / `*.githubusercontent.com`, только https); лимит размера и
    дедлайн 120 с, проверка размера; `UnknownHostException`/`ConnectException`/
    `SocketTimeoutException` → `network`, прочие → `download`; `busy` вместо
    `download` при повторном вызове;
  - SHA-256 проверенного APK хранится в `SharedPreferences`
    (`fintech_update.apk_sha`); старый `update.apk` и его хэш удаляются в
    начале новой загрузки; `tryInstallUpdate` пересчитывает SHA файла и при
    несовпадении/отсутствии хэша удаляет файл и отдаёт `sha256`/`download` —
    установщик открывается только для проверенного файла;
  - внешняя ссылка на релиз (`target="_blank"`):
    `s.setSupportMultipleWindows(false)` и `shouldOverrideUrlLoading` —
    `https://github.com/pigibabay-tech/FinTech/releases…` открывается в
    системном браузере (`ACTION_VIEW`), внешние переходы в WebView не
    допускаются;
  - `onJsAlert`/`onJsConfirm`: `JsResult` завершается ровно один раз
    (`settleJsResult`, `OnDismissListener`), `onDestroy` закрывает открытый
    системный диалог.
- **Документация:** README — ограничения про график платежей обновлены
  (произвольное расписание/проценты не входят; просроченный/частичный платёж),
  DEVELOPMENT — этот раздел и суженный бэклог долгов.
- **Тесты:** 234/234 (0.7.19: экспорт/импорт с `forgiven`; якорный график —
  просроченный платёж (`days < 0`, `payoffDate` не уезжает), частичный платёж
  1 ₽ строку не стирает, досрочная оплата строки сдвигает на следующий месяц,
  год > 9999 не строится; `debtPaymentPreset` — ограничение остатком,
  невалидная/ранняя дата; `parseReleaseInfo` — обманчивый `html_url` и чужой
  URL ассета отклоняются; `addDebt` `moneyFlow:'now'` с `forgivenKopecks`;
  smoke — нативные условия (хост, длина SHA, сравнение), `persist()` в
  `confirmDebtForgive`, `debtPaymentPreset` в `openDebtPayDialog`, плейсхолдер
  `#updateCurrent` = 0.7.19, `UpdateBusy`/лимит/финальный хост, Android
  `shouldOverrideUrlLoading`/`apk_sha`/ручные редиректы; версии 0.7.19).
- Версия 0.7.19: `CACHE_NAME = 'fintech-v0.7.19'`, `manifest.version = 0.7.19`,
  `APP_VERSION = '0.7.19'`, подписи в UI/README; exe/APK пересобраны
  (`versionCode 719`).

## Версия 0.7.20 (patch; доработка обновления, графика и подстановки платежа)

- **Windows (`desktop/Program.cs`):**
  - очистка временных каталогов обновления перенесена после закрытия
    `WebResponse`/`FileStream` (ошибки внутри `using` выбрасываются как
    `IOException` и обрабатываются общим `catch` с `CleanupQuiet(tmp)` —
    guid-каталоги с частичным zip больше не остаются);
  - `CleanupStaleUpdateDirs()` в начале загрузки удаляет каталоги
    `%TEMP%\fintech-update*` старше суток (оставшиеся после сбоев или запуска
    из temp);
  - HTTP-ошибки сервера (`WebException` с `HttpWebResponse` 4xx/5xx) → код
    `http-<код>` (вместо `network`); сетевые сбои — по-прежнему `network`;
  - `UpdateBusy` сбрасывается, если `Close()` бросил исключение;
  - скрипт замены: в ветках «процесс ещё жив» и «файлы заняты» прежняя версия
    перезапускается только если процессов `FinTech` нет (не открывается второе
    окно поверх работающего).
- **Android (`MainActivity.java`):**
  - HTTP-код ответа при скачивании APK (не 200) → `http-<код>`;
  - перекрывающиеся `onJsAlert`/`onJsConfirm`: `closeJsDialog()` закрывает
    прежний диалог и завершает его `JsResult` до создания нового; `onDismiss`
    срабатывает только для своего диалога (`if (jsDialog == dlg)`), поэтому
    закрытие старого не затирает новый `JsResult`; `onDestroy` использует
    `closeJsDialog()`.
- **Интерфейс (`app.js`):** после переключения «График» (перерисовка списка)
  фокус возвращается на ту же кнопку «График» этого долга.
- **Модель (`model.js`):** `debtPaymentPreset`: у закрытого долга (остаток 0)
  сумма всегда 0 (preset не превышает остаток); для долга с датой в будущем
  дата по умолчанию — дата долга (не раньше), preset раньше даты долга
  игнорируется.
- **Тесты:** 235/235 (0.7.20: `debtPaymentPreset` для закрытого и будущего
  долга; smoke 0.7.19 уточнён — проверяются тела конкретных функций
  (`confirmDebtForgive`, `openDebtPayDialog`), точные строки натива
  (`if (expected.length() != 64) return "no-sha";`,
  `public boolean shouldOverrideUrlLoading(WebView view, String url)`,
  `if (UpdateBusy)`, `throw new IOException("limit")`, `http-`-коды,
  `CleanupStaleUpdateDirs`, `closeJsDialog`), условие ленивых строк графика и
  строка тоста о закрытии).
- Версия 0.7.20: `CACHE_NAME = 'fintech-v0.7.20'`, `manifest.version = 0.7.20`,
  `APP_VERSION = '0.7.20'`, подписи в UI/README; exe/APK пересобраны
  (`versionCode 720`).

## Версия 0.7.21 (minor; кредитный калькулятор)

Аналоги (30.12.2026): Дзен-мани — кредитный счёт с параметрами (сумма, ставка,
срок) и расчётом аннуитетного платежа; банковские калькуляторы — аннуитет и
дифференцированный платёж, переплата, досрочное погашение (уменьшение срока
или платежа). Взято: оба типа платежа + досрочное погашение с экономией и
графиком.

- **Модель (`model.js`):** `CREDIT_CALC_MAX_MONTHS = 600`;
  `calcCredit(input, opts)` — вход `{ amount | amountKopecks, rate | rateBp,
  months, type: 'annuity'|'differentiated', earlyAmount? | earlyAmountKopecks?,
  earlyMonth? (1..months, по умолчанию 1), earlyMode?: 'term'|'payment' }`;
  месячная ставка `rateBp / 120000`; аннуитетный платёж
  `P = round(S·i·(1+i)^n / ((1+i)^n − 1))` (при i = 0 — `round(S / n)`),
  дифференцированный — равные доли долга `round(S / n)` (последний месяц —
  остаток) + проценты на остаток; проценты и платежи округляются до копеек
  каждый месяц; результат: `{ ok, type, amount, rateBp, termMonths, paidMonths,
  payment, lastPayment, total, overpay, schedule: [{ month, payment, interest,
  principal, early, balance }], basePayment, baseTotal, baseOverpay,
  baseMonths, saved, monthsSaved }`. Досрочное погашение — в месяце
  `earlyMonth` после обычного платежа, сумма не больше остатка (иначе
  закрывает долг); `term` — платёж/доля прежние, срок сокращается; `payment` —
  пересчёт платежа (аннуитет) или доли (дифференцированный) на оставшиеся
  месяцы. Ошибки: `amount`, `rate`, `months`, `type`, `earlyAmount`,
  `earlyMonth`, `earlyMode`.
- **Интерфейс (`index.html`, `app.js`, `styles.css`):** в шапке «Долги и
  кредиты» — кнопка «Калькулятор» (`#creditCalcBtn`); диалог
  `#creditCalcDialog` (`#creditCalcForm`): сумма, ставка, срок, переключатель
  типа `#calcTypeSeg` (аннуитет/дифференцированный), досрочное погашение
  (`#calcEarlyInput`, `#calcEarlyMonthInput`, `#calcEarlyModeSeg` — уменьшить
  срок/платёж), ошибка `#calcError`, кнопки «Закрыть»/«Рассчитать»; результат
  `#calcResult`: `#calcPaymentValue` (подпись `#calcPaymentLabel` — «Первый
  платёж» для дифференцированного), `#calcLastValue`, `#calcTotalValue`,
  `#calcOverpayValue`, `#calcMonthsValue` («N мес. (вместо M мес., короче на K)»),
  `#calcSavedRow`/`#calcSavedValue` (экономия и сокращение срока/снижение
  платежа), график `#calcSchedule` (столбцы «Мес.», «Платёж» — с пометкой
  «(досрочно …)», «Проценты», «Долг», «Остаток»). Смена типа/режима при
  показанном результате пересчитывает; суммы — в рублях (`calcRub`), расчёт
  через `M.calcCredit`. Стили `.calc-summary`, `.calc-row`, `.calc-schedule`,
  `.calc-sched-row`, `.calc-sched-head`. Диалог закрывается по фону/Esc/кнопкам.
- **Документация:** README — «Кредитный калькулятор (0.7.21)», ограничения
  расчёта; DEVELOPMENT — этот раздел.
- **Тесты:** 237/237 (0.7.21: аннуитет 1 000 000 ₽ / 12% / 12 мес — платёж
  88 848,79 ₽, последний 88 848,76 ₽, всего 1 066 185,45 ₽, переплата
  66 185,45 ₽, 12 месяцев, сумма долей = сумма, остаток 0; ставка 0 — платёж
  `S / n`, переплата 0; дифференцированный — первый 93 333,33 ₽, последний
  84 166,70 ₽, переплата 65 000,00 ₽; досрочное 100 000 ₽ в 1-м месяце:
  «уменьшить срок» — 11 месяцев, экономия 11 341,90 ₽; «уменьшить платёж» —
  12 месяцев, экономия 6 099,47 ₽; то же для дифференцированного;
  досрочное больше остатка закрывает долг; валидация `amount`, `rate`,
  `months`, `type`, `earlyAmount`, `earlyMonth`, `earlyMode`, лимит 600
  месяцев; smoke — id/функции/стили/доки/версии; счётчик прямых рублей в
  `app.js` обновлён — `calcRub`).
- Версия 0.7.21: `CACHE_NAME = 'fintech-v0.7.21'`, `manifest.version = 0.7.21`,
  `APP_VERSION = '0.7.21'`, подписи в UI/README; exe/APK пересобраны
  (`versionCode 721`).

## Версия 0.7.22 (minor; итоги долгов на главной)

- **Интерфейс (`index.html`, `app.js`, `styles.css`):** под итогами периода
  (после `#freeLine`) — кнопка-строка `#debtTotalsLine` с текстом
  `#debtTotalsLineText`: «Должны мне: …» (сумма остатков по активным долгам
  «Мне должны») и «Я должен: …» (то же для «Я должен»), через ` · ` если есть
  оба (через `fmt`, валюта отображения); закрытые и прощённые не учитываются.
  `renderDebtTotalsLine()` вызывается в `renderAll` рядом с `renderDebtBar`;
  если активных долгов нет — строка скрыта. Нажатие прокручивает к разделу
  «Долги и кредиты» (как `#debtBar`); `aria-label` и `title` поясняют суммы.
  Стили `.debt-totals-line` (нейтральная рамка, иконка, стрелка, hover).
- **Документация:** README — «Долги и кредиты» дополнен строкой итогов на
  главной; DEVELOPMENT — этот раздел.
- **Модель (`model.js`):** `debtActiveTotals(data, today)` → `{ owe, lend }`
  только по активным долгам (выплаченные и прощённые не входят; используется
  строкой итогов на главной); `calcCredit`: «0» / «0,00» / число 0 в
  `earlyAmount` — без досрочного погашения (раньше была ошибка).
- **Обновление Android (`app.js`):** флаг `updateUi.installing` — после
  открытия установщика (`installing`) кнопка «Скачать и обновить» скрыта до
  новой проверки или ошибки; сохраняется при переоткрытии диалога.
- **Тесты:** 239/239 (0.7.22: модель — `debtActiveTotals` без прощённых,
  прощённый долг с будущим сроком не даёт напоминаний, повторное прощение
  после увеличения суммы `forgiven = prev + left`, дата долга = день платежа
  → первый платёж в тот же день, `earlyAmount` «0»/«0,00»/0, досрочное в 7-м
  месяце из 24 для «уменьшить срок» и «уменьшить платёж»; smoke — разметка,
  тела функций `renderDebtTotalsLine`/`confirmDebtForgive`/`openDebtForgiveDialog`/
  `saveDebt`/`renderDebts`/`onAndroidUpdateResult`/`renderUpdateDialog`, стили,
  доки, версии).
- Версия 0.7.22: `CACHE_NAME = 'fintech-v0.7.22'`, `manifest.version = 0.7.22`,
  `APP_VERSION = '0.7.22'`, подписи в UI/README; exe/APK пересобраны
  (`versionCode 722`).

## Версия 0.7.23 (minor; план погашения долгов)

Аналоги (проверено 30.12.2026): Debt Payoff Planner (debtpayoffplanner.com) —
методы снежного кома (меньшие остатки сначала) и лавины (высокие ставки
сначала); debt snowball (debtsnowball.org) и калькуляторы погашения — весь
месячный бюджет на долги, обязательные платежи по всем долгам, остаток — на
текущий долг, после закрытия его платёж переходит следующему (переброс
платежа), сравнение обоих методов. Взято как в аналогах: общий бюджет на
месяц, порядок по ставке/остатку, переброс платежей, сравнение переплаты двух
стратегий.

- **Модель (`model.js`):**
  - `DEBT_PAYOFF_MAX_MONTHS = 600` — горизонт плана (как у графика долга).
  - `addMonthsStr(anchor, n)` — дата через n месяцев (день ограничивается
    длиной месяца, за 9999 годом — `''`).
  - `debtPayoffPlan(data, input, opts)` → `{ ok, strategy, budget, minimum,
    extra, months, payoffDate, totalLeft, totalPaid, totalInterest, order:
    [{ id, title, left, rateBp, monthlyPayment, payoffMonth, payoffDate,
    interest, paid }], schedule: [{ month, date, payment, interest, left }] }`
    или `{ ok:false, error }`: `'type'`, `'budget'` (сумма не больше 0 или
    неверный формат), `'minimum'` (+ `minimum` — бюджет меньше суммы
    ежемесячных платежей), `'strategy'`, `'no_debts'` (нет активных долгов
    «Я должен» с остатком), `'too_long'` (не закрываются за 600 месяцев).
    Вход: `{ budget | budgetKopecks, strategy: 'avalanche' | 'snowball' }`
    (по умолчанию `'avalanche'`), `opts: { today }`. В план входят только
    активные долги «Я должен»; долги «Мне должны», выплаченные и прощённые —
    нет. Порядок: лавина — ставка по убыванию, затем меньший остаток;
    снежный ком — остаток по возрастанию, затем ставка по убыванию; при
    равенстве — id. Каждый месяц: проценты `round(остаток × rateBp / 120000)`,
    обязательные платежи (не больше остатка и бюджета), затем весь остаток
    бюджета и платежи закрытых долгов — на первый долг в порядке. Сумма
    выплат − изначальный остаток = проценты (инвариант). Даты платежей — через
    1..N месяцев от `today`.
- **Интерфейс (`app.js`, `index.html`, `styles.css`):** в шапке «Долги и
  кредиты» — кнопка `#debtPlanBtn` «План»; диалог `#debtPlanDialog`
  (`openDebtPlanDialog`, `submitDebtPlan`, `renderDebtPlanResult`,
  `renderPlanSegs`, `planErrorText`, `showDebtPlanError`): поле
  `#debtPlanBudgetInput` «Бюджет на месяц, ₽» (при открытии подставляется
  сумма ежемесячных платежей активных долгов «Я должен», если она > 0),
  переключатель стратегии `#debtPlanStrategySeg` (`data-pstrategy="avalanche"`
  «Лавина» / `"snowball"` «Снежный ком»), ошибка `#debtPlanError`, кнопки
  «Закрыть»/«Построить план», результат `#debtPlanResult`: срок
  (`#planMonthsValue`), выход из долгов (`#planPayoffValue`), всего выплат
  (`#planTotalValue`), переплата (`#planInterestValue`), сверх платежей в
  месяц (`#planExtraValue`), сравнение стратегий (`#debtPlanCompare`: срок и
  проценты обеих, разница), порядок погашения (`#debtPlanOrder`: номер,
  название, остаток, ставка, платёж, месяц и дата закрытия). При смене
  стратегии после расчёта план пересчитывается. Закрытие по фону/Esc; данные
  не меняются и не сохраняются. Стили `.plan-compare`, `.plan-order`,
  `.plan-order-row`.
- **Документация:** README — «План погашения долгов (0.7.23)»; DEVELOPMENT —
  этот раздел.
- **Тесты:** 243/243 (0.7.23: ошибки входа и бюджета, `minimum` с суммой,
  исключение «Мне должны»/закрытых/прощённых, лавина и снежный ком — порядок,
  месяцы, даты, точные проценты и выплаты, инвариант выплат, полный бюджет до
  последнего месяца, равные платежи и `budgetKopecks`, долг без платежа,
  ограничение даты длиной месяца (31.01 → 28.02 → 31.03), платёж больше
  остатка, `too_long` за 600 месяцев; smoke — разметка диалога, тела функций
  `openDebtPlanDialog`/`submitDebtPlan`/`renderDebtPlanResult`/`planErrorText`,
  обработчики, стили, доки, версии).
- Версия 0.7.23: `CACHE_NAME = 'fintech-v0.7.23'`, `manifest.version = 0.7.23`,
  `APP_VERSION = '0.7.23'`, подписи в UI/README; exe/APK пересобраны
  (`versionCode 723`).

## Версия 0.7.24 (minor; системные напоминания Android о долгах и регулярных платежах)

- **Модель (`model.js`):** `reminderEvents(data, today, opts)` — события для
  системных напоминаний на горизонт [today; today + days] (days 1..365, по
  умолчанию 60; limit 1..100, по умолчанию 24). Платежи и сроки активных
  долгов: до 2 ближайших платежей из графика (`debtStatus().schedule`, только
  даты не раньше сегодня и в пределах горизонта) и срок `dueDate` (если активен
  и в горизонте); регулярные шаблоны — первый ближайший платёж каждого
  активного шаблона (из `recurringForecast`). Сортировка: дата, вид (`due` →
  `payment` → `recurring`), ключ. Элемент: `{ key, kind: 'payment' | 'due' |
  'recurring', date, amount, debtId?, title?, direction? }` или
  `{ key, kind: 'recurring', templateId, rtype, category, comment }`.
- **Интерфейс (`app.js`, `index.html`):** в «Данных» (только Android, когда
  есть мосты) — пункт `#dataDebtRemindersBtn` «Напоминания о долгах и
  платежах» (`toggleDebtReminders`, `debtRemindersEnabled`/
  `setDebtRemindersEnabled`, ключ localStorage `fintech.debtReminders.v1`):
  вкл/выкл, подпись — сколько напоминаний на 60 дней или что нужно разрешение.
  `reminderText` собирает заголовок/текст («Платёж по долгу», «Возврат
  долга», «Срок погашения долга», «Срок возврата долга», «Регулярный
  платёж/доход/перевод»), суммы — в рублях (`M.formatKopecks`).
  `buildReminderPayload`, `syncRemindersNow` (шлёт
  `FinTechAndroid.syncReminders(JSON)`; выключено — пустой массив),
  `scheduleReminderSync` (отложенно 400 мс из `persist` и `openProfile`). При
  первом включении без разрешения — `requestRemindersPermission()`, ответ —
  `window.__finTechRemindersPermission(ok)`.
- **Android (`MainActivity.java`, `ReminderScheduler.java`,
  `ReminderReceiver.java`, `ic_stat_reminder.xml`, `AndroidManifest.xml`):**
  мосты `remindersPermitted()`, `requestRemindersPermission()` (Android 13+ —
  `POST_NOTIFICATIONS`, код 1004, `onRequestPermissionsResult` →
  `notifyRemindersPermission`), `syncReminders(json)`. `ReminderScheduler`:
  `cancelAll` по сохранённым ключам (`fintech_reminders`), затем
  `AlarmManager.setAndAllowWhileIdle(RTC_WAKEUP, 10:00 местного времени,
  PendingIntent с fintech://reminder/<key>)`, не больше 60 событий, прошедшие
  даты пропускаются. `ReminderReceiver` создаёт канал `fintech_reminders` и
  показывает уведомление (иконка `ic_stat_reminder`, `BigTextStyle`, тап
  открывает `MainActivity`). В манифесте — `POST_NOTIFICATIONS` и
  `receiver .ReminderReceiver` (`exported="false"`). После перезагрузки
  расписание восстанавливается при следующем открытии приложения
  (будильники неточные, без `SCHEDULE_EXACT_ALARM`).
- **Документация:** README — «Напоминания (Android, 0.7.24)» и ограничение;
  DEVELOPMENT — этот раздел.
- **Тесты:** 245/245 (0.7.24: `reminderEvents` — платежи/сроки долгов,
  исключение закрытых и вне горизонта, регулярные шаблоны (только первый
  платёж, неактивные не входят), сортировка, горизонт/лимит, сегодняшние
  события и пропуск просроченных, не больше 2 платежей на долг; smoke —
  разметка пункта, функции app.js, тексты, мосты и Permission в
  MainActivity, ReminderScheduler/ReminderReceiver, иконка, манифест, доки,
  версии).
- Версия 0.7.24: `CACHE_NAME = 'fintech-v0.7.24'`, `manifest.version = 0.7.24`,
  `APP_VERSION = '0.7.24'`, подписи в UI/README; exe/APK пересобраны
  (`versionCode 724`).

## Версия 0.7.25 (minor; загрузка курсов ЦБ РФ в браузере)

- **Модель (`model.js`):** `CBR_DAILY_JSON_URL =
  'https://www.cbr-xml-daily.ru/daily_json.js'` (CORS-JSON зеркало курсов ЦБ РФ
  для браузера; в приложениях Windows/Android по-прежнему XML с cbr.ru).
  `parseCbrDailyJson(text)` → `{ ok:true, date:'YYYY-MM-DD'|'', rates:{CODE:
  курс × RATE_SCALE}, count }` или `{ ok:false, error:'empty'|'format' }`:
  разбирает `{ Date: ISO, Valute: { CODE: { CharCode, Nominal, Value } } }`,
  курс за 1 единицу с учётом Nominal, RUB и битые записи пропускаются, дубль
  кода — первый; результат применяется тем же `applyCbrRates`.
- **Интерфейс (`app.js`, `index.html`):** `ratesSourceKind()` — `'android'` |
  `'windows'` (нативный мост) или `'browser'` (если есть `fetch`).
  `requestCbrRates` при `'browser'` делает `fetch(M.CBR_DAILY_JSON_URL, {
  cache: 'no-store', signal })` с `AbortController`, таймаут 20 с, один
  активный запрос (`superseded`/`timeout`), результат проходит через
  `onRatesResult`; нативные ветки без изменений. `applyCbrJson(text, opts)` —
  парсинг JSON, `applyCbrRates`, сохранение курсов, обновление кэша.
  `refreshRatesFromCbr` выбирает `applyCbrJson`/`applyCbrXml` по источнику,
  тост «Курсы ЦБ РФ обновлены на …». Кнопка «Обновить из ЦБ РФ» теперь
  работает и в браузере (подсказка — `cbr-xml-daily.ru`), автообновление при
  открытии остаётся только для Windows/Android (`maybeAutoUpdateRates`).
  Плитка курсов и подпись в «Данных» учитывают браузер; тексты диалога курсов
  обновлены.
- **Документация:** README — курсы, приватность (в браузере внешний запрос
  только по нажатию «Обновить из ЦБ РФ»), ограничения; DEVELOPMENT — этот
  раздел.
- **Тесты:** 247/247 (0.7.25: `parseCbrDailyJson` — Nominal, дата, Value
  числом и строкой, RUB/дубли/битые записи, пустое/битое, применение
  `applyCbrRates`; smoke — `ratesSourceKind`, `requestCbrRates` (браузер,
  fetch, AbortController, нативные ветки), `applyCbrJson`,
  `refreshRatesFromCbr`, подсказка кнопки, плитка, подпись, тексты HTML,
  README, DEVELOPMENT).
- Версия 0.7.25: `CACHE_NAME = 'fintech-v0.7.25'`, `manifest.version = 0.7.25`,
  `APP_VERSION = '0.7.25'`, подписи в UI/README; exe/APK пересобраны
  (`versionCode 725`).

## Версия 0.7.26 (patch; доработки плана, напоминаний и курсов)

- **План погашения (`debtPayoffPlan`):** `minimum` считается с учётом остатка
  и процентов первого месяца (`min(monthlyPayment, left + round(left × rateBp /
  120000))`); `order` отсортирован по месяцу закрытия (`payoffMonth`, затем по
  приоритету), добавлено поле `priority` (1..n — куда идут свободные деньги).
  В диалоге: заголовок «Порядок погашения (по месяцу закрытия)», даты — с «≈»
  (ориентировочно от сегодня), пояснение про минимум; сравнение стратегий
  пишет «не закрывается за 50 лет», если альтернативная стратегия не
  укладывается в 600 месяцев, вместо скрытия блока.
- **Напоминания Android:**
  - `app.js`: `clearAllData` и `goToStartScreen` вызывают `syncRemindersNow()`
    (очистка данных и удаление профиля снимают будильники); `buildReminderPayload`
    и счётчик в «Данных» — `limit: 60`; `toggleDebtReminders` при включённых
    напоминаниях без разрешения запрашивает разрешение, а не выключает.
  - `model.js`: `reminderEvents` берёт все платежи долгов и все платежи
    регулярных шаблонов в горизонте (раньше — 2 на долг и первый на шаблон),
    лимит по умолчанию 60.
  - `ReminderScheduler.java`: если сегодняшние 10:00 уже прошли, событие на
    сегодня ставится через 3 с, если ещё не показывалось
    (`fintech_reminders_shown`, `wasShown`/`markShown`/`pruneShown`,
    `EXTRA_DATE`); `ReminderReceiver` отмечает показ. Это же закрывает потерю
    недоставленного сегодняшнего будильника при `sync` (`cancelAll`).
- **Курсы (`parseCbrDailyJson`):** `cbrStrictNumber` — только конечное число
  или строка строго `^\d+(\.\d+)?$` (Value) / `^\d+$` (Nominal, целое),
  bool/массив/hex/экспонента отбрасываются, пробелы по краям снимаются. Тест
  на дробный курс, где `Math.round` ≠ `Math.floor`.
- **Документация:** README — приватность (запросы также при проверке
  обновлений GitHub), план, напоминания (все события горизонта, сегодняшние
  после 10:00, снятие при очистке), ограничения; DEVELOPMENT — этот раздел и
  бэклог (исполняемые тесты glue-слоя).
- **Тесты:** 249/249 (0.7.26: план — порядок/priority/минимум; напоминания —
  все события горизонта/лимит 60; строгие типы и округление курсов; проверки —
  синхронизация при очистке/старте, счётчик, toggle, тексты, Java, доки).
- Версия 0.7.26: `CACHE_NAME = 'fintech-v0.7.26'`, `manifest.version = 0.7.26`,
  `APP_VERSION = '0.7.26'`, подписи в UI/README; exe/APK пересобраны
  (`versionCode 726`).

## Версия 0.7.27 (patch; мелкие доработки плана, напоминаний и курсов)

- **Напоминания Android:** `ReminderReceiver` перед показом проверяет
  `ReminderScheduler.isPermitted(context)` и без разрешения не помечает событие
  показанным (после выдачи разрешения сегодняшнее придёт сразу);
  `ReminderScheduler.markShown` при пустой дате (старый будильник без
  `EXTRA_DATE`) пишет сегодняшнюю дату — без дубля в день обновления.
- **План:** «не закрывается за N лет» в сравнении стратегий — N из
  `M.DEBT_PAYOFF_MAX_MONTHS`, а не литерал; подсказка в диалоге и README
  уточнены про минимум (остаток с процентами первого месяца) и бюджет по
  умолчанию.
- **Курсы:** JSDoc `parseCbrDailyJson` возвращён к своей функции (у
  `cbrStrictNumber` — короткий комментарий).
- **Документация:** README — приватность (запросы по кнопке или по включённой
  настройке); DEVELOPMENT — этот раздел.
- **Тесты:** 250/250 (0.7.27: проверки новых доработок, версий и доков).
- Версия 0.7.27: `CACHE_NAME = 'fintech-v0.7.27'`, `manifest.version = 0.7.27`,
  `APP_VERSION = '0.7.27'`, подписи в UI/README; exe/APK пересобраны
  (`versionCode 727`).

## Версия 0.7.28 (minor; план на месяц — привязка к счёту)

- **Модель (`model.js`):** у плана появилось необязательное поле `accountId`
  (0.7.28): `buildPlan`/`normalizePlan` принимают существующий id счёта
  (валидный формат; без поля — все счета), `addPlan`/`editPlan` проверяют, что
  счёт есть в данных (`planAccountExists`, ошибка `account`; `editPlan` без
  `accountId` сохраняет прежний, `''` снимает привязку). `planStatus`: у
  каждого пункта `items` теперь `actual` и `share` — факт по счёту плана
  (только доходы/расходы этого счёта), без счёта — по всем операциям месяца;
  общие `actualIncome/actualExpense/incomeShare/expenseShare` по-прежнему по
  всем счетам.
- **Интерфейс (`app.js`, `index.html`):** в форме плана `#planAccountSelect`
  («Все счета» + активные счета, при правке — и текущий архивный), `savePlan`
  передаёт `accountId`. В списке планов подпись пункта начинается с факта
  «факт 12 000,00 ₽ (60%) · …», добавлен счёт плана; полный текст — в
  `title`.
- **Документация:** README — план и счёт (возможности, описание секции,
  ограничения); DEVELOPMENT — этот раздел.
- **Тесты:** 252/252 (0.7.28: `planStatus` по счетам и по всем, `default`,
  неизвестный/битый счёт, `editPlan`, нормализация старых данных; проверки —
  разметка, форма, сохранение, список, модель, README, DEVELOPMENT).
- Версия 0.7.28: `CACHE_NAME = 'fintech-v0.7.28'`, `manifest.version = 0.7.28`,
  `APP_VERSION = '0.7.28'`, подписи в UI/README; exe/APK пересобраны
  (`versionCode 728`).

## Версия 0.7.29 (minor; план в «свободных деньгах»)

- **Модель (`model.js`):** `freeMoney` вычитает оставшуюся часть плана на
  текущий месяц (0.7.29): по каждому активному пункту `planStatus` (текущий
  период месяца) `max(0, plan − fact)`, где факт — `actual` пункта (по его
  счёту или по всем, см. 0.7.28). Пункты на исключённом/архивном счёте
  пропускаются; для дохода остаток прибавляется. Новые поля результата:
  `plannedIncome`, `plannedExpense`, `plannedNet` (остаток плана);
  `free = balance + upcomingNet + plannedNet`. Без планов — прежние числа.
- **Интерфейс (`app.js`):** в строке «Свободные деньги» при ненулевом
  остатке плана добавляется «· план: ±X».
- **Документация:** README — «Свободные деньги» и ограничения (план и счёт,
  несколько пунктов на одном счёте); DEVELOPMENT — этот раздел.
- **Тесты:** 254/254 (0.7.29: план расхода/дохода, исключённый счёт, пункт на
  другой месяц, перевыполнение плана, без планов; проверки — поля модели,
  строка, README, DEVELOPMENT).
- Версия 0.7.29: `CACHE_NAME = 'fintech-v0.7.29'`, `manifest.version = 0.7.29`,
  `APP_VERSION = '0.7.29'`, подписи в UI/README; exe/APK пересобраны
  (`versionCode 729`).

## Версия 0.7.30 (minor; операция из плана)

- **Интерфейс (`app.js`):** у каждого пункта плана появилась кнопка «+»
  («Создать операцию по плану», `data-action="post"`, 0.7.30): открывает
  обычную форму новой операции с типом пункта, категорией (если она ещё есть
  в списке), счётом пункта (если он активен) и суммой плана; дата — сегодня,
  пользователь проверяет и сохраняет. Операция создаётся обычным путём
  (валидация, факт по плану, свободные деньги), сам план не меняется.
- **Документация:** README — возможности плана и описание секции; DEVELOPMENT —
  этот раздел.
- **Тесты:** 255/255 (0.7.30: кнопка в `renderPlans`, предзаполнение в
  `openPlanPostDialog`, обработчик, README, DEVELOPMENT).
- Версия 0.7.30: `CACHE_NAME = 'fintech-v0.7.30'`, `manifest.version = 0.7.30`,
  `APP_VERSION = '0.7.30'`, подписи в UI/README; exe/APK пересобраны
  (`versionCode 730`).

## Версия 0.7.31 (patch; исправления плана и свободных денег по итогам проверки)

- **Модель (`model.js`):**
  - `planStatus`: факт пункта (`actual`/`share`) — только операции того же
    типа и категории (части разбивки учитываются, регистр не важен) и по
    счёту плана, если он задан; общие `actualIncome/actualExpense` — как
    раньше. Раньше факт был общим доходом/расходом по счёту и двоился между
    пунктами одной категории.
  - `freeMoney`: план учитывается только в месячном виде (в «Неделе» и «Годе»
    не вычитается); факт считается по категории и счёту только по учитываемым
    счетам; пункты одного типа, категории и счёта — одной группой (план
    группы − факт группы, не меньше 0); будущие регулярные платежи той же
    категории и счёта засчитываются в факт (план + регулярные не считаются
    дважды).
  - `addPlan`/`editPlan`: привязка только к активному рублёвому счёту
    (`planAccountAllowed`); прежняя архивная привязка при правке сохраняется.
  - `composeData`: висячая или валютная привязка плана при нормализации
    снимается; `accountInUse`/`removeAccount` учитывают планы — счёт,
    используемый планом, удалить нельзя.
  - `exportData`: `accountId` плана попадает в экспорт (раньше терялся в
    бэкапе).
- **Интерфейс (`app.js`):** в форме плана выбор только рублёвых счетов
  (`rubOnly`); `renderPlans` показывает процент через `pct` («<1%»);
  `openPlanPostDialog` подставляет остаток плана (если по факту остаток ≤ 0
  — полную сумму; ручная отметка «выполнено» остаток не меняет — он всегда
  «план − факт»), дату внутри месяца плана (для ежемесячного — сегодня),
  не подставляет рубли валютному счёту; текст ошибки `account` уточнён.
- **Документация:** README — свободные деньги, план, ограничения;
  DEVELOPMENT — этот раздел.
- **Тесты:** 259/259 (0.7.31: факт по категории и разбивкам, группы и две
  категории на счёте, план + регулярные доход/расход, исключённый счёт,
  «Неделя»/«Год», экспорт/импорт с `accountId`, валютный и удалённый счёт,
  `removeAccount`; проверки — UI и доки).
- Версия 0.7.31: `CACHE_NAME = 'fintech-v0.7.31'`, `manifest.version = 0.7.31`,
  `APP_VERSION = '0.7.31'`, подписи в UI/README; exe/APK пересобраны
  (`versionCode 731`).

## Версия 0.7.32 (minor; валютные регулярные платежи)

- **Модель (`model.js`):** доход/расход регулярного платежа может быть на
  валютном счёте (0.7.32): в шаблоне хранятся `currency`, `fxAmount` (в
  валюте счёта), `rate` (курс × 1e8) и `amount` (рублёвый эквивалент,
  `convertFx`). `buildRecurring` принимает `currency`/`fxAmount`/`rate`
  (для перевода валюта пока запрещена — ошибка `currency`);
  `validateRecurringAccount`: на валютном счёте валюта шаблона должна
  совпадать с валютой счёта, на рублёвом — валютной тройки быть не должно
  (иначе `accountCurrency`). `normalizeRecurring` требует для валютного
  счёта валидную тройку (как у операций), `applyRecurring` создаёт валютные
  операции (`currency`/`fxAmount`/`rate`), `editRecurring` мержит валютные
  поля (выключение шаблона их сохраняет; смена счёта на рублёвый с
  `currency: ''` и суммой переводит в рубли). `recurringForecast` отдаёт у
  пункта `currency`/`fxAmount`, суммы прогноза — в рублях.
  `exportData` сохраняет валютные поля шаблона.
- **Интерфейс (`app.js`, `index.html`):** в форме регулярного платежа
  (`#recDialog`) для дохода/расхода доступны и валютные счета
  (`rubOnly` — только у перевода); при валютном счёте показывается блок
  курса `#recFxBlock` (поле `#recRateInput`, подсказка «В рублях: ≈ …»,
  сохранённый курс подставляется автоматически), подпись суммы — «Сумма в
  USD», значок валюты — код валюты. В списке платежей сумма показана в
  валюте, в подписи — «· ≈ …» в рублях.
- **Документация:** README — регулярные платежи, описание секции,
  ограничения (валютные шаблоны, фиксированный курс, шаблоны операций —
  только рублёвые); DEVELOPMENT — этот раздел.
- **Тесты:** 261/261 (0.7.32: валидация валюты/курса, создание расхода и
  дохода, срабатывание и валютные операции, повтор без дублей, нормализация
  и битые тройки, прогноз, выключение и смена на рубли, экспорт/импорт;
  проверки — разметка, форма, сохранение, список, модель, README,
  DEVELOPMENT).
- Версия 0.7.32: `CACHE_NAME = 'fintech-v0.7.32'`, `manifest.version = 0.7.32`,
  `APP_VERSION = '0.7.32'`, подписи в UI/README; exe/APK пересобраны
  (`versionCode 732`).

## Версия 0.7.33 (minor; валютные шаблоны операций)

- **Модель (`model.js`):** шаблон операции может хранить валюту операции
  (0.7.33): `currency`, `fxAmount`, `rate` и `amount` (рублёвый эквивалент,
  `convertFx`). `buildTemplate` принимает `currency`/`fxAmount`/`rate`;
  `addTemplate` проверяет: на валютном счёте валюта шаблона обязательна и
  должна совпадать с валютой счёта (иначе `accountCurrency`), на рублёвом
  счёте — любая или без валюты. `normalizeTemplate`: валидная тройка
  `parseStoredFx` (битая отбрасывается), на валютном счёте — только валюта
  счёта; шаблоны без валюты читаются как раньше. `templateSignature`
  различает валюту и сумму в валюте (дубли не склеиваются). `exportData`
  сохраняет валютные поля шаблона.
- **Интерфейс (`app.js`):** `saveTemplateFromForm` сохраняет валютный
  шаблон (валюта операции и курс из формы, в том числе на валютном счёте —
  блокировка снята); `applyTemplate` подставляет в форму валюту, сумму в
  валюте, курс и валютный счёт (свой → любой активный в той же валюте →
  рублёвый с валютой операции); в списке шаблонов сумма в валюте и
  примерная в рублях.
- **Документация:** README — шаблоны, описание секции, ограничения;
  DEVELOPMENT — этот раздел.
- **Тесты:** 263/263 (0.7.33: валидация валюты/курса/счёта, валютный
  шаблон на валютном и рублёвом счёте, дубли по валюте/сумме, нормализация
  и битые тройки, экспорт/импорт; проверки — форма, применение, список,
  модель, README, DEVELOPMENT).
- Версия 0.7.33: `CACHE_NAME = 'fintech-v0.7.33'`, `manifest.version = 0.7.33`,
  `APP_VERSION = '0.7.33'`, подписи в UI/README; exe/APK пересобраны
  (`versionCode 733`).

## Версия 0.7.34 (minor; валютные регулярные переводы)

- **Модель (`model.js`):** регулярный перевод может быть валютным (0.7.34),
  как перевод-операция (0.7.15): валюта списания — валюта счёта-источника
  (`currency`/`fxAmount`/`rate`, если источник не рублёвый), при разных
  валютах — сумма зачисления `toAmount` в валюте получателя (`toCurrency`
  для валютного получателя). `buildRecurring` принимает `toCurrency`/
  `toAmount` (для валютного получателя `toAmount` обязателен — `toAmount`);
  `validateRecurringAccount`: валюта списания равна валюте источника,
  `currency` на рублёвом источнике и `toCurrency`/`toAmount` при одинаковых
  валютах — ошибки (`accountCurrency`/`toCurrency`/`toAmount`), для валютного
  получателя `toCurrency` обязан совпадать с его валютой. `normalizeRecurring`
  разбирает обе стороны как `normalizeStoredTx` (тройка `parseStoredFx`,
  `toAmount`/`toCurrency`, для рублёвого получателя `toAmount` по умолчанию
  равен рублёвому эквиваленту), битые шаблоны отбрасываются. `applyRecurring`
  создаёт валютный перевод с `toCurrency`/`toAmount`; `editRecurring` мержит
  эти поля (выключение сохраняет); `recurringForecast` отдаёт их в пункте;
  `exportData` сохраняет.
- **Интерфейс (`app.js`, `index.html`):** в форме регулярного перевода
  доступны все активные счета; валютный блок — по валюте источника (подпись
  «Сумма списания, USD»); при разных валютах появляется блок «Сумма
  зачисления» (`#recToAmountBlock`, `#recToAmountInput`) с подстановкой по
  сохранённому курсу и подсказкой; в списке платежей перевод показан в валюте
  источника и «→ …» в валюте получателя.
- **Документация:** README — регулярные платежи, переводы, ограничения;
  DEVELOPMENT — этот раздел.
- **Тесты:** 265/265 (0.7.34: RUB→USD, USD→RUB, USD→EUR, USD→USD, ошибки
  валют/сумм, срабатывание и поля созданных переводов, нормализация и битые
  шаблоны, прогноз, выключение, экспорт/импорт; проверки — разметка, форма,
  сохранение, список, модель, README, DEVELOPMENT).
- Версия 0.7.34: `CACHE_NAME = 'fintech-v0.7.34'`, `manifest.version = 0.7.34`,
  `APP_VERSION = '0.7.34'`, подписи в UI/README; exe/APK пересобраны
  (`versionCode 734`).

## Версия 0.7.35 (patch; доработки валютных платежей, шаблонов и переводов)

- **Модель (`model.js`):** `templateSignature` у валютного шаблона не
  учитывает производный рублёвый `amount` (только валюта и сумма в валюте):
  повтор того же шаблона после обновления курса — дубль. `normalizeTemplate`:
  на рублёвом счёте битая валютная тройка отбрасывается, шаблон остаётся
  рублёвым (как у операции); на валютном счёте без валидной тройки — брак.
- **Интерфейс (`app.js`, `styles.css`):** `#recToAmountBlock` с отступом (как
  у формы операции); `applyTemplate` — текст ошибки по валюте шаблона;
  `errorText('account')` — нейтральный («активный счёт»); в списке регулярных
  переводов «→ … · зачислено …» (без второй стрелки); убран дублирующий
  обработчик `input` суммы регулярного платежа.
- **Тесты:** 268/268 (0.7.35: лишние `toAmount`/`toCurrency` при одинаковых
  валютах, смена направления и валюты через `editRecurring`, чужой
  `toCurrency` при валидном `toAmount`, `toAmount` по умолчанию для рублёвого
  получателя, дубль шаблона при смене курса, разные валюты с равной рублёвой
  суммой, битая тройка на рублёвом счёте; проверки — стили, тексты,
  обработчик).
- **Документация:** README — дубли валютных шаблонов (валюта и сумма в
  валюте, курс не важен); DEVELOPMENT — этот раздел.
- Версия 0.7.35: `CACHE_NAME = 'fintech-v0.7.35'`, `manifest.version = 0.7.35`,
  `APP_VERSION = '0.7.35'`, подписи в UI/README; exe/APK пересобраны
  (`versionCode 735`).

## Версия 0.7.36 (minor; план — день месяца и отметка «выполнено»)

- **Модель (`model.js`):** у пункта плана появились необязательные `day`
  (1–31, день месяца платежа) и `done` (ручная отметка «выполнено», 0.7.36):
  `buildPlan`/`normalizePlan`/`editPlan` принимают и проверяют их (битый день
  — `error: 'day'`, при правке `day: ''` снимает день, `done: false` снимает
  отметку). `planStatus` отдаёт у пункта `day` и `done` и сортирует список:
  по дню (без дня — после, внутри — порядок добавления), выполненные — в
  конце. `freeMoney` не резервирует деньги по пунктам с `done`. `exportData`
  сохраняет `day` и `done`.
- **Интерфейс (`app.js`, `index.html`, `styles.css`):** в форме плана — поле
  «День месяца» (`#planDaySelect`, «Нет» + 1–31) и флажок «Выполнено»
  (`#planDoneCheck`, не резервировать в свободных деньгах); в списке — кнопка
  отметки (`data-action="toggle"`, кружок/галочка), подпись «· 15-го числа» и
  «· выполнен», выполненный пункт приглушён (`is-done`, зачёркнут).
  `openPlanPostDialog` подставляет дату дня плана (в текущем месяце или в
  месяце пункта; иначе — как раньше).
- **Документация:** README — план и свободные деньги, описание секции,
  ограничения; DEVELOPMENT — этот раздел.
- **Тесты:** 271/271 (0.7.36: день/отметка в создании, правке, нормализации,
  экспорте; порядок списка и свободные деньги без выполненных; проверки —
  разметка, форма, сохранение, список, стиль, обработчик, README,
  DEVELOPMENT).
- Версия 0.7.36: `CACHE_NAME = 'fintech-v0.7.36'`, `manifest.version = 0.7.36`,
  `APP_VERSION = '0.7.36'`, подписи в UI/README; exe/APK пересобраны
  (`versionCode 736`).

## Версия 0.7.37 (minor; напоминания о планах с днём месяца)

- **Модель (`model.js`):** `reminderEvents` (0.7.37) добавляет события плана
  (`kind: 'plan'`, `key: 'plan-<id>-<дата>'`, `amount`, `category`, `ptype`,
  `planId`) для пунктов с `day`, кроме отмеченных `done`: ежемесячные — каждый
  месяц горизонта напоминаний, пункт конкретного месяца — только в свой
  месяц; день обрезается по числу дней месяца (31 → 28/30); дата в пределах
  `[today; today+days]`.
- **Интерфейс (`app.js`):** `reminderText` — «План расхода» / «План дохода»,
  «Сегодня по плану: <категория> — <сумма>.»; подпись переключателя в
  «Данных» и сообщение о включении упоминают планы.
- **Документация:** README — напоминания (планы с днём месяца); DEVELOPMENT —
  этот раздел.
- **Тесты:** 273/273 (0.7.37: ежемесячный план, план на месяц, 31-е в
  феврале, выполненные и без дня не попадают, короткий горизонт, снятие
  отметки; проверки — текст, подпись, README, DEVELOPMENT).
- Версия 0.7.37: `CACHE_NAME = 'fintech-v0.7.37'`, `manifest.version = 0.7.37`,
  `APP_VERSION = '0.7.37'`, подписи в UI/README; exe/APK пересобраны
  (`versionCode 737`).

## Версия 0.7.38 (patch; план — начало месяца, период отметки, строгие типы)

- **Модель (`model.js`):**
  - `planDateInMonth(monthKey, day, monthStart)` (новая экспортируемая функция):
    дата «день D периода с ключом monthKey» с учётом настройки начала месяца —
    если `monthStart > D`, день относится к следующему календарному месяцу
    (в конец периода), день обрезается по числу дней месяца. `reminderEvents`
    для планов считает даты и перебирает ключи периодов через неё (раньше
    календарный `key + '-' + day` при `monthStart > day` попадал в предыдущий
    период).
  - Отметка «выполнено» привязана к периоду: `doneKey` ('YYYY-MM', ставится
    в `editPlan`/`buildPlan`/`normalizePlan`, сохраняется в экспорте).
    `planStatus` считает пункт выполненным только в периоде `doneKey` (без
    `doneKey` — как раньше, всегда); `freeMoney` и `reminderEvents` тоже
    учитывают период — у ежемесячного пункта в следующем месяце он снова
    активен (резервирует деньги и напоминает).
  - Строгие типы: `day` принимается только целым числом 1–31 или строкой из
    цифр («5»), `done` — только `true` (в `editPlan` — `true`/`'true'`), иначе
    ошибка/сброс; `doneKey` — только валидный 'YYYY-MM'. JSDoc
    `reminderEvents` дополнен `kind: 'plan'`, `planId`, `ptype`.
- **Интерфейс (`app.js`):** `togglePlanDone` ставит `doneKey` текущего периода
  (при снятии — `''`); форма плана показывает и сохраняет отметку по
  просматриваемому периоду; `openPlanPostDialog` берёт якорь остатка и дату
  через `planDateInMonth` (якорь — начало периода пункта, а не 15-е число,
  которое при `monthStart > 15` попадало в предыдущий период).
- **Документация:** README — период отметки «выполнено» и учёт начала месяца
  в дне/напоминаниях; DEVELOPMENT — этот раздел.
- **Тесты:** 277/277 (0.7.38: `planDateInMonth` для разных `monthStart` и
  коротких месяцев; напоминания и `planStatus`/`freeMoney` с `monthStart 25`
  и `doneKey`; старая отметка без `doneKey`; строгие типы `day`/`done`;
  экспорт `doneKey`; проверки — UI, README, DEVELOPMENT).
- Версия 0.7.38: `CACHE_NAME = 'fintech-v0.7.38'`, `manifest.version = 0.7.38`,
  `APP_VERSION = '0.7.38'`, подписи в UI/README; exe/APK пересобраны
  (`versionCode 738`).

## Версия 0.7.39 (patch; план — переключение отметки по периоду, сортировка с началом месяца)

- **Модель (`model.js`):**
  - `togglePlanDone(data, id, view, opts)` (новая экспортируемая функция):
    переключает ручную отметку «выполнено» по эффективному состоянию пункта
    в просматриваемом периоде `view` (а не по сырому `done` и не по
    сегодняшнему периоду): в другом периоде кнопка ставит отметку туда
    (`doneKey` = ключ периода), а не снимает чужую; старая отметка без
    `doneKey` снимается первым кликом.
  - `planDoneInPeriod(plan, key)` — одно правило «отметка действует в
    периоде» для `planStatus`, `freeMoney`, `reminderEvents` и
    `togglePlanDone` (раньше условие дублировалось в трёх местах).
  - `planStatus`: сортировка пунктов — по дате дня в этом периоде
    (`planDateInMonth`, с учётом начала месяца; без дня — в конце), а не по
    сырому числу дня.
  - `planDateInMonth`: строгая проверка дня (только целое 1..31, иначе `''`);
    начало месяца — целое 1..28, иначе 1.
  - `normalizePlan`/`buildPlan`: невалидный непустой `doneKey` — ошибка
    `doneKey` (`buildPlan`) или отбрасывание пары `done`+`doneKey`
    (`normalizePlan`), а не молчаливая бессрочная отметка; отметка без
    `doneKey` (старые данные) сохраняется и действует всегда.
- **Интерфейс (`app.js`):** `togglePlanDone` вызывает `M.togglePlanDone(...,
  state.view, ...)`; `openPlanPostDialog` для ежемесячного пункта берёт
  просматриваемый период (`state.view`), а не сегодняшний — остаток и дата
  относятся к тому месяцу, из которого создаётся операция.
- **Документация:** README — сортировка по дате дня в периоде, отметка на
  просматриваемый период, старые отметки без периода; DEVELOPMENT — этот
  раздел. Разделители разделов в `model.test.mjs` (`// ===== 0.7.X`) снова
  показывают фактические версии.
- **Тесты:** 280/280 (0.7.39: `togglePlanDone` в декабре/январе/прошлом
  периоде/старой отметке/пункте месяца; сортировка при `monthStart 25`;
  строгие типы `planDateInMonth`, `doneKey`; старая отметка в `freeMoney` и
  `reminderEvents`; проверки — UI, README, DEVELOPMENT).
- Версия 0.7.39: `CACHE_NAME = 'fintech-v0.7.39'`, `manifest.version = 0.7.39`,
  `APP_VERSION = '0.7.39'`, подписи в UI/README; exe/APK пересобраны
  (`versionCode 739`).

## Версия 0.7.40 (patch; строгий done на входе, счёт шаблона, контракт остатка)

- **Модель (`model.js`):** `buildPlan` принимает `done` только булевым
  `true` (строка `'true'`, число и т. п. — не отметка); `editPlan` тоже
  ставит отметку только `done === true` (строка `'true'` снимает/не ставит).
  `addTemplate`: явно указанный, но несуществующий счёт — ошибка `account`
  (раньше шаблон сохранялся с висячим счётом); при нормализации старого
  бэкапа несуществующий счёт шаблона по-прежнему сбрасывается на
  «Основной».
- **Документация:** README — остаток плана в операции «план минус факт»,
  ручная отметка «выполнено» его не меняет; DEVELOPMENT — уточнение в
  разделе 0.7.31 и этот раздел.
- **Тесты:** 282/282 (0.7.40: `done` строкой/числом на входе, `editPlan`
  с `'true'`, `addTemplate` с несуществующим счётом, нормализация шаблона,
  остаток «выполненного» плана = план − факт; проверки — модель, README,
  DEVELOPMENT).
- Версия 0.7.40: `CACHE_NAME = 'fintech-v0.7.40'`, `manifest.version = 0.7.40`,
  `APP_VERSION = '0.7.40'`, подписи в UI/README; exe/APK пересобраны
  (`versionCode 740`).

## Версия 0.7.41 (patch; правка плана в другом периоде сохраняет отметку)

- **Модель (`model.js`):** `planDonePatch(prevPlan, wasDone, checked, viewKey)`
  (новая экспортируемая функция): какие `done`/`doneKey` передать при
  сохранении формы плана. Если отметка в просматриваемом периоде не менялась
  (`checked === wasDone`), сохраняется прежняя отметка пункта — в том числе
  другого периода (`doneKey` не сбрасывается при правке суммы/комментария в
  другом месяце); если отметку поставили — `doneKey` просматриваемого
  периода; если сняли — `done`/`doneKey` очищаются.
- **Интерфейс (`app.js`):** `savePlan` вычисляет `wasDone` по просматриваемому
  периоду (`planStatus(state.data, state.view)`) и передаёт `done`/`doneKey`
  из `M.planDonePatch(...)`.
- **Документация:** README — правка других полей в другом периоде отметку не
  сбрасывает; DEVELOPMENT — этот раздел.
- **Тесты:** 284/284 (0.7.41: `planDonePatch` для правки в чужом периоде
  (отметка сохраняется), постановки отметки в другом периоде, снятия в своём,
  правки в своём, старой отметки без периода, нового плана; проверки — UI,
  README, DEVELOPMENT).
- Версия 0.7.41: `CACHE_NAME = 'fintech-v0.7.41'`, `manifest.version = 0.7.41`,
  `APP_VERSION = '0.7.41'`, подписи в UI/README; exe/APK пересобраны
  (`versionCode 741`).

## Версия 0.7.42 (patch; тесты изоляции типа в плане и фикстура уведомления)

- **Тесты (`model.test.mjs`):** новый тест на изоляцию типа операции: доход и
  расход одной категории «Другое» не смешиваются в факте плана
  (`planStatus.actual`/`share`) и в «свободных деньгах» (доход не покрывает
  расходный план той же категории; проверены обе стороны и после расхода).
  Фикстура теста 0.7.6 (`collectBankCandidates`) заменена на нейтральную
  («Чат», «Покупка 500 ₽») — без имени ассистента и внутреннего текста в
  публичном тестовом файле.
- **Тесты:** 286/286 (0.7.42: изоляция типа в `planStatus` и `freeMoney`,
  фикстура без внутренних данных; проверки — тесты, DEVELOPMENT).
- Версия 0.7.42: `CACHE_NAME = 'fintech-v0.7.42'`, `manifest.version = 0.7.42`,
  `APP_VERSION = '0.7.42'`, подписи в UI/README; exe/APK пересобраны
  (`versionCode 742`).

## Версия 0.7.43 (patch; будущие регулярные операции и план в свободных деньгах)

- **Тесты (`model.test.mjs`):** новый тест на третье место изоляции типа в
  «свободных деньгах»: будущий регулярный доход категории «Другое» не
  уменьшает остаток расходного плана той же категории (и наоборот — будущий
  расход не уменьшает доходный план). Доход/расход по-прежнему учитываются
  один раз — как предстоящая регулярная операция.
- **Тесты:** 288/288 (0.7.43: изоляция типа для предстоящих регулярных
  операций в `freeMoney`; проверки — тесты, DEVELOPMENT).
- Версия 0.7.43: `CACHE_NAME = 'fintech-v0.7.43'`, `manifest.version = 0.7.43`,
  `APP_VERSION = '0.7.43'`, подписи в UI/README; exe/APK пересобраны
  (`versionCode 743`).

## Версия 0.7.44 (patch; переводы банка глагольными формами, диагностика уведомлений)

- **Постановка:** два перевода не попали в автополучение. Причина — фильтры
  понимали только формы с «перевод/поступлен»: уведомления вида «вы перевели…»,
  «вам перевели…», «поступил перевод…» отбрасывались ещё службой на телефоне
  либо разбирались с обратным направлением.
- **Android (`BankNotificationService.java`):** ключевые корни расширены —
  `перев|перечисл|отправ` вместо одного «перевод», `поступ` вместо
  «поступлен», добавлен `прислал`. Служба по-прежнему сохраняет только
  банковские уведомления с валютой и признаком операции.
- **Модель (`model.js`):** в расходные/доходные слова добавлены глагольные
  формы (`перевел…`, `перечислил…`, `отправил…`, `вам перевели…` и т. п.);
  направление сначала проверяет явный входящий перевод вокруг суммы
  (`BANK_TRANSFER_INCOME_RE`: «поступил перевод», «зачисление перевода»,
  «вам перевели/перечислили/отправили», «X перевела вам»), и только потом —
  общие ключевые слова. «Поступил перевод … от …» теперь доход, а не расход.
- **Интерфейс (`app.js`, `index.html`):** пока приложение находится на экране,
  уведомления банка забираются каждые 45 секунд (дополнительно к возврату в
  приложение). В диалоге «Уведомления банка» добавлена диагностика: строка
  состояния службы (когда подключилась, последнее уведомление; получено /
  подошло под фильтр / сохранено / в памяти) и список сохранённых, но не
  распознанных уведомлений с причиной (`bankNotesDiagText`,
  `bankUnparsedNotes`, блок `#bankNotesUnparsed`).
- **Тесты:** 290/290 (0.7.44: направление и суммы переводов глагольными
  формами — СберБанк, Т-Банк, Альфа, ВТБ; СБПэй/Mir Pay не источники;
  проверки — периодический забор, диагностика, Java-фильтр).
- Версия 0.7.44: `CACHE_NAME = 'fintech-v0.7.44'`, `manifest.version = 0.7.44`,
  `APP_VERSION = '0.7.44'`, подписи в UI/README; exe/APK пересобраны
  (`versionCode 744`).

## Версия 0.7.45 (patch; понятная сводка в «Уведомлениях банка»)

- **Постановка:** в диалоге «Уведомления банка» пустой текст «новых операций
  нет» сбивал с толку — было непонятно, сколько уведомлений принято и сколько
  из них не обработано (переводы, добавленные авто-добавлением, уже не
  показываются).
- **Интерфейс (`app.js`):** `bankNotesCounts()` раскладывает сохранённые
  уведомления по непересекающимся группам: обработано (id в `bankProcessed`),
  ждут проверки (распознано, не обработано), не распознано (ошибка разбора),
  отброшено (`isBankNotificationSource` = false). Сводка в диалоге:
  «Служба уведомлений: подключена …, последнее уведомление …. Принято
  уведомлений: N · банковских операций: M · обработано: X · необработанных: R
  (ждут проверки: Y · не распознано: Z · отброшено: S)», где M = X + R.
  Пустой текст: «Новых операций из уведомлений нет — все распознанные уже
  обработаны (добавлены в «Операции» или пропущены)». В «Данных» подпись
  строки: «Доступ включён · новых нет · обработано: X · авто-добавление вкл.».
- **Тесты:** 291/291 (0.7.45: smoke — сводка и счётчики, пустой текст,
  подпись в «Данных»).
- Версия 0.7.45: `CACHE_NAME = 'fintech-v0.7.45'`, `manifest.version = 0.7.45`,
  `APP_VERSION = '0.7.45'`, подписи в UI/README; exe/APK пересобраны
  (`versionCode 745`).

## Версия 0.7.46 (patch; меню «Данные» — сворачиваемые группы)

- **Постановка:** в «Данных» 17 пунктов в один столбец — «глаза разбегаются»;
  пользователь попросил сгруппировать наглядно.
- **Разметка (`index.html`):** `.data-list` разбит на 5 сворачиваемых групп
  `.data-group` (`data-group="backup|import|settings|reminders|app"`):
  «Бэкап и перенос» — Скачать бэкап, Скачать CSV для Excel, Импорт из файла,
  Профили, Авто-бэкап; «Импорт выписок» — Импорт выписки (CSV, Excel), Где
  выгрузить выписку, Уведомления банка (Android), Автоимпорт из папки
  (Windows); «Настройки» — Настройки периода, Валюта отображения, Курсы валют,
  Шаблоны операций; «Напоминания» (Android) — Напоминания о долгах и платежах;
  «Приложение» — Обновление приложения, Очистить все данные. У каждой группы
  шапка `.data-group-head` (`aria-expanded`, стрелка `data-group-caret`) и тело
  `.data-group-body`. «Выключить авто-бэкап» стал компактной кнопкой
  `#autoBackupOffBtn` в строке `#autoBackupRow` рядом с `#autoBackupBtn`.
- **Логика (`app.js`):** состояние групп в `localStorage`
  (`fintech.datagroups.v1`, по умолчанию открыта только «Бэкап и перенос»);
  `loadDataGroupState` / `saveDataGroupState` / `applyDataGroups`; клик по
  шапке переключает группу; `applyDataGroups` вызывается в `updateDataDialog`,
  скрывает пустые группы (все `.data-btn` внутри `hidden` — например,
  «Напоминания» вне Android) и ставит метки: «новых: N» у «Импорта выписок»
  (Android, есть кандидаты уведомлений), «вкл./выкл.» у «Напоминаний».
  `renderAutoBackupRow` управляет строкой `#autoBackupRow`.
- **Стили (`styles.css`):** `.data-group`, `.data-group-head`, `.data-group-title`,
  `.data-group-meta`, `.data-group-caret` (поворот при `.is-open`), `.data-row`,
  `.data-btn-icon`.
- **Тесты:** 292/292 (0.7.46: smoke — 5 групп и заголовки, все 17 пунктов на
  месте, разметка строки авто-бэкапа, состояние/аккордеон/скрытие пустых
  групп/метки, стили).
- Версия 0.7.46: `CACHE_NAME = 'fintech-v0.7.46'`, `manifest.version = 0.7.46`,
  `APP_VERSION = '0.7.46'`, подписи в UI/README; exe/APK пересобраны
  (`versionCode 746`).

## Версия 0.7.47 (minor; календарь плана на месяц)

- **Постановка:** бэклог — «Планы: календарная сетка по датам».
- **Интерфейс (`index.html`, `app.js`, `styles.css`):** над списком плана —
  переключатель `#planViewSeg` («Список» / «Календарь», вид в
  `fintech.planview.v1`, по умолчанию список). В календарном виде
  (`renderPlanCalendar(status)`, блок `#planCalendar`): сетка недель Пн–Вс
  (`#planCalHead`, `#planCalGrid`) по дням периода плана
  (`status.period.start..end`, с учётом начала месяца; `M.addDaysStr`), пустые
  ячейки до первого дня недели, клетка дня `.plan-cal-cell` (кнопка,
  `data-date`, классы `is-weekend`/`is-today`/`is-selected`): число, до 3
  цветных точек категорий пунктов этого дня (`planDateInMonth`), дальше «+N»;
  выполненные — бледные (`is-done`). Под сеткой — строка «Без дня месяца: …»
  (`#planCalNoDay`) и блок выбранного дня (`#planCalDay`): заголовок «30
  декабря» («Сегодня, …» для сегодня), строки «категория · сумма» или «На
  этот день планов нет.». Выбранный день по умолчанию — сегодня (если в
  периоде), иначе первый день; клик по клетке выбирает день. При пустом плане
  календарь скрыт (`#planEmpty`). Сводка `#planSummary` остаётся над видом.
- **Тесты:** 293/293 (0.7.47: smoke — разметка, переключатель, состояние,
  `renderPlanCalendar`, обработчики, стили, README, DEVELOPMENT).
- Версия 0.7.47: `CACHE_NAME = 'fintech-v0.7.47'`, `manifest.version = 0.7.47`,
  `APP_VERSION = '0.7.47'`, подписи в UI/README; exe/APK пересобраны
  (`versionCode 747`).

## Версия 0.7.48 (patch; очистка сохранённых уведомлений банка)

- **Постановка:** бэклог — «удаление записей уведомлений из SharedPreferences».
- **Android (`BankNotificationService.java`, `MainActivity.java`):**
  `BankNotificationService.clearNotes(Context)` под `synchronized
  (BankNotificationService.class)` (как `handle`) пишет в `fintech_bank_notes`
  пустой список `[]`; метод моста `clearBankNotifications()`.
- **Интерфейс (`index.html`, `app.js`, `styles.css`):** в диалоге «Уведомления
  банка» — ссылка-кнопка `#bankNotesClearBtn` «Очистить сохранённые
  уведомления» (видна на Android, когда есть сохранённые уведомления, кандидаты
  или журнал обработанных). `clearBankNotes()`: подтверждение
  `window.confirm` (с числом в памяти и необработанных), вызов
  `FinTechAndroid.clearBankNotifications()`, сброс `bankCandidates` и
  `bankProcessed` (`fintech.banknotes.v1`), перерисовка диалога/плашки/«Данных»,
  тост «Сохранённые уведомления очищены». Строка `.bank-notes-clear-row`.
- **Тесты:** 294/294 (0.7.48: smoke — кнопка, `clearBankNotes` (confirm, сброс
  кандидатов и журнала, перерисовка), видимость, Java-методы, CSS, README).
- Версия 0.7.48: `CACHE_NAME = 'fintech-v0.7.48'`, `manifest.version = 0.7.48`,
  `APP_VERSION = '0.7.48'`, подписи в UI/README; exe/APK пересобраны
  (`versionCode 748`).

## Версия 0.7.49 (patch; правки по ревью 0.7.46–0.7.48: чистая логика в модели, результат очистки, доки)

- **Ревью чекпоинта 0.7.46–0.7.48** (`general`, глубокий профиль): «OK с
  замечаниями» — [важно] новые smoke-тесты только строковые (выжили 10
  логических мутаций), [мелочь] `clearBankNotes` сбрасывал журнал даже при
  отсутствии/сбое нативного метода, [мелочь] в DEVELOPMENT «16 пунктов» вместо
  17 и README не упоминал группы.
- **Модель (`model.js`):** чистые помощники и экспорт:
  `normalizeDataGroups(saved, defaults)` (только булевы значения известных
  ключей), `dataGroupHasVisible(hiddenFlags)` (видна ли группа по флагам
  «кнопка скрыта»), `planCalendarLayout(period, items, monthStart)` →
  `{ blanks, days: [{ date, dayNum, weekday, items }], noDay }`,
  `planCalendarSelected(layout, today, prev)` (прежний выбор → сегодня →
  первый день), `bankClearAvailability(opts)` → `{ visible, able }`,
  `bankClearConfirmText(saved, pending)`.
- **Интерфейс (`app.js`):** `loadDataGroupState` → `M.normalizeDataGroups`;
  `applyDataGroups` → `M.dataGroupHasVisible`; `renderPlanCalendar` →
  `M.planCalendarLayout` + `M.planCalendarSelected`; `clearBankNotes` проверяет
  `able` (нет метода — тост «Очистка недоступна: обновите приложение FinTech»,
  журнал не сбрасывается), вызывает `clearBankNotifications()` и сбрасывает
  `bankCandidates`/`bankProcessed` только при результате `!== false` (сбой —
  тост «Не удалось очистить сохранённые уведомления»); подтверждение —
  `M.bankClearConfirmText`; видимость кнопки — `bankClearState(...).visible`.
- **Android (`BankNotificationService.java`, `MainActivity.java`):** `clearNotes`
  возвращает `boolean` (`true` при записи `[]`), мост `clearBankNotifications()`
  возвращает `boolean`.
- **Документация:** DEVELOPMENT — «17 пунктов»; README — раздел о сворачиваемых
  группах «Данных» и запоминании состояния.
- **Тесты:** 299/299 (0.7.49: исполняемые тесты модели — `normalizeDataGroups`/
  `dataGroupHasVisible`, `planCalendarLayout` на декабре и «месяце с 25-го»,
  `planCalendarSelected`, `bankClearAvailability`/`bankClearConfirmText`; smoke —
  порядок сброса после нативного вызова, тексты ошибок, доки).
- Версия 0.7.49: `CACHE_NAME = 'fintech-v0.7.49'`, `manifest.version = 0.7.49`,
  `APP_VERSION = '0.7.49'`, подписи в UI/README; exe/APK пересобраны
  (`versionCode 749`).

## Версия 0.7.50 (patch; «+ Добавить» на выбранный день в календаре плана)

- **Интерфейс (`app.js`, `styles.css`):** в блоке выбранного дня календаря
  (`#planCalDay`, `data-date`) — строка `.plan-cal-day-head`: заголовок дня и
  кнопка `.plan-cal-day-add` «+ Добавить»; клик открывает форму плана
  `openPlanDialog(null, { day, month })` — день из выбранной даты
  (`Number(sel.slice(8, 10))`), месяц — ключ периода (`planStatus().key`).
  `openPlanDialog(id, prefill)`: `pf.day` (целое 1..31) подставляется в
  `#planDaySelect` (`pfDay`), `pf.month` — в `state.planMonth`; при правке
  существующего пункта prefill игнорируется.
- **README:** в описании календаря — про «+ Добавить» (0.7.50).
- **Тесты:** 300/300 (0.7.50: smoke — предзаполнение, разметка кнопки,
  обработчик, стили, доки).
- Версия 0.7.50: `CACHE_NAME = 'fintech-v0.7.50'`, `manifest.version = 0.7.50`,
  `APP_VERSION = '0.7.50'`, подписи в UI/README; exe/APK пересобраны
  (`versionCode 750`).

## Версия 0.7.51 (patch; «отброшенные» уведомления банка в диагностике)

- **Модель (`model.js`):** `bankNoteProblem(raw, opts)` → `''` (пригодно) /
  `'not_bank'` (источник не банковское приложение, `isBankNotificationSource` =
  false) / код ошибки `parseBankNotification` (`empty`, `no_amount`,
  `not_operation`, `amount`).
- **Интерфейс (`app.js`):** `bankUnparsedNotes()` берёт причину из
  `M.bankNoteProblem`; в список попадают и «отброшенные» уведомления (причина
  «источник не банковское приложение»), поэтому счётчик «отброшено: S» в
  сводке получает видимое объяснение; заголовок списка — «Сохранено службой,
  но не стало операцией (N):»; словарь `BANK_NOTE_REASON_TEXT` вместо
  `BANK_PARSE_ERROR_TEXT`.
- **Тесты:** 302/302 (0.7.51: `bankNoteProblem` — пригодное, мессенджер/СБПэй,
  нет суммы, пустое, «Баланс»; smoke — причина из модели, тексты, заголовок).
- Версия 0.7.51: `CACHE_NAME = 'fintech-v0.7.51'`, `manifest.version = 0.7.51`,
  `APP_VERSION = '0.7.51'`, подписи в UI/README; exe/APK пересобраны
  (`versionCode 751`).

## Версия 0.7.52 (patch; правки по ревью 0.7.49–0.7.51: логика очистки/календаря в модели, календарь при пустом плане, commit())

- **Ревью чекпоинта 0.7.49–0.7.51** (`general`, глубокий профиль): «OK с
  замечаниями» — [важно] smoke-тесты снова строковые (7 мутаций `app.js`
  выжили), [важно] календарь и «+ Добавить» недоступны при пустом плане,
  [важно] `clearNotes` возвращал `true` по `apply()`, [мелко] заголовок
  «не стало операцией (10)» при большем числе.
- **Модель (`model.js`):** `planPrefillFromDate(dateStr, monthKey)` →
  `{ day, month }` (день 0 при невалидной дате, месяц `''` при невалидном
  ключе); `bankClearDecision(opts)` → `'skip' | 'unavailable' | 'cancelled' |
  'failed' | 'cleared'`; `bankUnparsedList(notes, processed, opts)` →
  `{ total, items }` (последние `limit` = 10 в обратном порядке; элемент
  `{ id, label, reason }`, reason — `'not_bank'` или код ошибки разбора).
- **Интерфейс (`app.js`):** `clearBankNotes` — решение через
  `M.bankClearDecision`: недоступно → тост и выход; отказ в `confirm` → выход;
  сбой/исключение → тост и выход; сброс `bankCandidates`/`bankProcessed` только
  при `'cleared'`. `bankUnparsedNotes` → `{ total, items }` через
  `M.bankUnparsedList`; заголовок списка — «… (всего N, показаны последние
  10):» при `total > items.length`. Клик «+ Добавить» —
  `M.planPrefillFromDate(sel, key)`. `renderPlanCalendar` показывает календарь и
  при пустом плане (`const cal = planView === 'calendar'`; `#planEmpty` скрыт в
  календаре, сетка с пустыми днями и кнопкой работает).
- **Android (`BankNotificationService.java`):** `clearNotes` —
  `commit()` и его результат (а не `apply()`).
- **Тесты:** 306/306 (0.7.52: исполняемые `planPrefillFromDate`,
  `bankClearDecision`, `bankUnparsedList`; smoke — ранние выходы и порядок
  сброса, календарь при пустом плане, флаги групп, заголовок total, `commit()`).
- Версия 0.7.52: `CACHE_NAME = 'fintech-v0.7.52'`, `manifest.version = 0.7.52`,
  `APP_VERSION = '0.7.52'`, подписи в UI/README; exe/APK пересобраны
  (`versionCode 752`).

## Версия 0.7.53 (patch; закрепление связок app.js по контрольному ревью 0.7.52)

- **Контрольное ревью 0.7.52** (`general`, быстрый профиль): «OK с
  замечаниями» — правки закрыты, но 4 смысловые мутации `app.js` выживали
  (строковые проверки не закрепляли связки): `native: st.able` в первом
  решении, ранний выход при отмене `confirm`, отрисовка строк `bad.items`,
  скрытие списка в календаре.
- **Тесты (`model.test.mjs`):** smoke 0.7.53 закрепляет точными строками:
  `const first = M.bankClearDecision({ android: true, native: st.able });`,
  `if (!window.confirm(M.bankClearConfirmText(c.saved, bankCandidates.length))) return;`,
  `if (bad.total > 0) {` и `bad.items.forEach(function (b) {`,
  `wrap.hidden = !cal;` и `listBox.hidden = cal;`. Код не менялся.
- **Тесты:** 307/307 (0.7.53: smoke — связки очистки, списка и вида
  календаря).
- Версия 0.7.53: `CACHE_NAME = 'fintech-v0.7.53'`, `manifest.version = 0.7.53`,
  `APP_VERSION = '0.7.53'`, подписи в UI/README; exe/APK пересобраны
  (`versionCode 753`).

## Версия 0.7.54 (minor; свои банковские приложения для уведомлений)

- **Постановка:** бэклог — «настройка списка банковских приложений вручную».
- **Модель (`model.js`):** `validBankPackage(pkg)` (имя пакета вида
  `ru.myapp.lk`: `[a-z][a-z0-9_]*(\.[a-z0-9_]+)+`, длина ≤ 100);
  `normalizeBankPackages(list)` (валидные, нижний регистр, без дублей, ≤ 50).
  `isBankNotificationSource(raw, extraPkgs)` — пакеты из списка принимаются
  раньше всех фильтров (даже мессенджер, если добавлен явно);
  `collectBankCandidates` берёт `opts.extraPkgs`; `bankNoteProblem(raw, opts)` и
  `bankUnparsedList(..., opts)` учитывают `opts.extraPkgs`.
- **Android (`BankNotificationService.java`, `MainActivity.java`):**
  `KEY_EXTRA_PKGS = "extraPkgs"` в `fintech_bank_notes` (пакеты через запятую),
  `sanitizeExtraPkgs` (тот же формат, ≤ 50), `setExtraPkgs` (`commit`),
  `getExtraPkgs`; `handle()` читает список: при попадании пакета фильтр
  мессенджеров/платёжных пропускается и уведомление считается банковским;
  мост `setBankPackages(csv)` / `getBankPackages()`.
- **Интерфейс (`index.html`, `app.js`, `styles.css`):** в диалоге «Уведомления
  банка» (Android) блок `#bankPkgsBlock` «Свои банковские приложения»: чипы
  `#bankPkgList` с «×», поле `#bankPkgInput` + `#bankPkgAddBtn` «Добавить»
  (Enter тоже), ошибка `#bankPkgError`. Список в `localStorage`
  `fintech.banknotes.pkgs.v1` (`normalizeBankPackages`), синхронизируется с
  Android (`setBankPackages(pkgs.join(','))` при загрузке и изменении).
  Добавление/удаление сразу перезабирает уведомления (`pullBankNotifications`).
- **Документация:** README — «Свои банковские приложения (0.7.54)».
- **Тесты:** 309/309 (0.7.54: модель — валидация/нормализация/фильтр с
  `extraPkgs`; smoke — разметка, вызовы с `extraPkgs`, синхронизация, Java,
  стили, доки).
- Версия 0.7.54: `CACHE_NAME = 'fintech-v0.7.54'`, `manifest.version = 0.7.54`,
  `APP_VERSION = '0.7.54'`, подписи в UI/README; exe/APK пересобраны
  (`versionCode 754`).

## Версия 0.7.55 (patch; правки по QA 0.7.54 — «перевёл», SHA-256 токеном, кандидаты своих пакетов)

- **QA 0.7.54** (`general`, дельта `0.7.44–0.7.54`): «готово с оговорками» —
  [средняя] «перевёл» с `ё` не распознавался (`перевел[а-яё]*`), [низкая]
  `sha256FromReleaseNotes` искал имя файла подстрокой (`.apk.idsig` мог дать
  свою сумму), [низкая] удаление своего пакета (0.7.54) не убирало уже
  найденного кандидата.
- **Модель (`model.js`):** формы `перев[её]л[а-яё]*` в `BANK_EXPENSE_RE`,
  `BANK_INCOME_RE`, `BANK_TRANSFER_INCOME_RE`; `sha256FromReleaseNotes` ищет
  имя файла отдельным токеном (границы `[A-Za-z0-9_.-]`).
- **Интерфейс (`app.js`):** `removeBankPackage` фильтрует `bankCandidates`
  через `M.isBankNotificationSource({ pkg: c.pkg || '' }, bankPackages)`.
- **Тесты:** 311/311 (0.7.55: «перевёл» в обе стороны, SHA-256 с `idsig` и
  склейкой, smoke — фильтр кандидатов).
- Версия 0.7.55: `CACHE_NAME = 'fintech-v0.7.55'`, `manifest.version = 0.7.55`,
  `APP_VERSION = '0.7.55'`, подписи в UI/README; exe/APK пересобраны
  (`versionCode 755`).

## Версия 0.7.56 (minor; долги в валюте)

- **Постановка:** бэклог — «долги в валюте».
- **Модель (`model.js`):**
  - `buildDebt`: валютная тройка `currency` (код валюты: ЦБ, а с 0.7.57 и криптовалюта; не RUB), `fxAmount` /
    `fxAmountKopecks`, `fxRate` (курс рубля за 1 единицу, `parseRateInput`);
    сумма долга в рублях `principal = convertFx(fxAmount, fxRate)` (введённая
    `principal` игнорируется). Ошибки: `currency`, `fxAmount`, `fxRate`. В долге
    хранятся `currency`, `fxAmount`, `rate` (×`RATE_SCALE`); рублёвый долг — без
    них.
  - `normalizeDebt`: валютная тройка — только целиком валидная (известная
    валюта, целые fxAmount 1..MAX, rate 1..MAX_RATE), иначе опускается.
  - `editDebt`: та же валюта — тройка наследуется (`fxAmountKopecks`/`fxRate`
    из прежнего долга); смена валюты/суммы/курса пересчитывает `principal`;
    `currency: 'RUB'` — переход на рубли (сумма из `principal`).
  - `debtStatus`: у пункта `currency`, `fxAmount`, `rate` и `leftFx` (остаток в
    валюте: `convertRubToCurrency(left, rate)`; `null` для рублёвого).
    Экспорт/импорт сохраняют тройку.
- **Интерфейс (`index.html`, `app.js`):** в форме долга —
  `#debtCurrencySelect` «Валюта долга» (рубли + валюты ЦБ), поле «Сумма, ₽»
  (`#debtPrincipalWrap`) и блок `#debtFxWrap` («Сумма в USD/…» `#debtFxAmountInput`
  и «Курс, ₽ за 1 единицу» `#debtFxRateInput`; при пустом курсе подставляется
  сохранённый из курсов, если есть). `fillDebtCurrencies`/`renderDebtCurrency`;
  `saveDebt` передаёт `currency`/`fxAmount`/`fxRate`; тексты ошибок
  `debtErrorText` для `currency`/`fxAmount`/`fxRate`. В списке долгов — сумма и
  остаток в валюте (`M.formatForeign`) рядом с рублями.
- **Документация:** README — «Долг можно вести и в валюте (0.7.56)» и
  ограничения.
- **Тесты:** 313/313 (0.7.56: модель — создание/ошибки/статус/платёж/экспорт/
  правка/смена валюты/нормализация; smoke — разметка, функции, тексты ошибок,
  доки).
- Версия 0.7.56: `CACHE_NAME = 'fintech-v0.7.56'`, `manifest.version = 0.7.56`,
  `APP_VERSION = '0.7.56'`, подписи в UI/README; exe/APK пересобраны
  (`versionCode 756`).

## Версия 0.7.57 (minor; криптовалюты и их курсы)

- **Постановка:** пользователь — «добавить криптовалюты и их курс».
- **Модель (`model.js`):** `CRYPTO_CURRENCIES` — BTC (Bitcoin), ETH (Ethereum),
  USDT (Tether USD), TON (Toncoin), SOL (Solana), BNB (BNB); `isCryptoCurrency`;
  `isKnownCurrency`/`currencyName` учитывают крипту; `MAX_RATE` поднят до
  10 000 000 ₽ за единицу (хватает для BTC; сумма в рублях — как у валют,
  точность 0,01 монеты в рамках общей модели «копеек»). `CRYPTO_RATES_URL` —
  CoinGecko `simple/price` (ids × vs_currencies=rub); `parseCryptoRates(input)`
  (строка/объект → `{ ok, rates: {BTC: цена×RATE_SCALE…}, count }` | ошибка);
  `applyCryptoRates(parsed, current, opts)` — вливает курсы крипты в текущие
  (фиат, источник и дата сохраняются; без текущих — source `manual`); ручной
  курс крипты работает через `setManualRate` (проверка `isKnownCurrency`).
- **Интерфейс (`app.js`, `index.html`):** `allCurrencies()` (ЦБ + крипта) —
  все списки валют (валюты отображения, курсов, счёта, операции, долга);
  в окне «Курсы валют» — кнопка `#ratesCryptoBtn` «Курсы крипты»:
  `refreshCryptoRates(manual)` — `fetch(M.CRYPTO_RATES_URL)` (20 с таймаут),
  `M.parseCryptoRates`, `M.applyCryptoRates`, сохранение, перерисовка и тост
  «Курсы криптовалют обновлены: N»; ошибки — в `#ratesError`. Примечание
  диалога обновлено.
- **Документация:** README — «Криптовалюты (0.7.57)», списки валют и
  ограничения.
- **Тесты:** 315/315 (0.7.57: модель — известные валюты, `parseCryptoRates`,
  `applyCryptoRates`, ручной курс BTC, счёт BTC; smoke — кнопка, `allCurrencies`,
  загрузка, доки).
- Версия 0.7.57: `CACHE_NAME = 'fintech-v0.7.57'`, `manifest.version = 0.7.57`,
  `APP_VERSION = '0.7.57'`, подписи в UI/README; exe/APK пересобраны
  (`versionCode 757`).

## Версия 0.7.58 (minor; своё расписание платежей по долгу)

- **Постановка:** бэклог «Долги: произвольное расписание платежей (свои даты/суммы)».
- **Модель (`model.js`):** `MAX_DEBT_SCHEDULE_ENTRIES = 120`;
  `parseDebtScheduleText(text)` — строки «ДД.ММ.ГГГГ сумма» или «ГГГГ-ММ-ДД
  сумма» (сумма как `1 234,56`), сортировка по дате; ошибка `schedule` при
  битой строке или > 120 строк. `buildDebt` принимает `schedule` строкой или
  массивом `{date, amount|amountKopecks}`; расписание нельзя сочетать с
  `monthlyPayment`/`paymentDay` (ошибка `schedule`). В долге хранится
  `schedule: [{date, amount}]`. `normalizeDebt` оставляет валидные строки
  (≤ 120, отсортированы), при ежемесячном платеже — опускает. `editDebt`
  наследует/заменяет/снимает расписание (пустая строка). `debtStatus`: при
  своём расписании `schedule` строится из его дат и сумм, суммы режутся по
  остатку (`min(entry.amount, rest)`), `days` от `today`, `nextPayment` и
  `payoffDate` — из расписания; напоминания `debtSummary` работают как раньше.
  Экспорт/импорт сохраняют расписание.
- **Интерфейс (`index.html`, `app.js`):** в форме долга —
  `#debtScheduleInput` («Своё расписание платежей», textarea, каждая строка
  «ДД.ММ.ГГГГ сумма»); `openDebtDialog` заполняет его из `d.schedule`,
  `saveDebt` передаёт `schedule`, ошибка `schedule` фокусирует поле, текст в
  `debtErrorText`.
- **Документация:** README — «Своё расписание платежей (0.7.58)».
- **Тесты:** 317/317 (0.7.58: разбор текста, долг с расписанием, график,
  напоминания, платёж и резка по остатку, конфликт с ежемесячным платежом,
  правка/снятие, экспорт/импорт, нормализация; smoke — разметка, обработчики,
  доки).
- Версия 0.7.58: `CACHE_NAME = 'fintech-v0.7.58'`, `manifest.version = 0.7.58`,
  `APP_VERSION = '0.7.58'`, подписи в UI/README; exe/APK пересобраны
  (`versionCode 758`).

## Версия 0.7.59 (minor; начисление процентов по долгу — аннуитет)

- **Постановка:** бэклог — «Долги и кредиты: начисление процентов/аннуитет».
- **Модель (`model.js`):**
  - `buildDebt`: флаг `annuity` (bool / 1 / 'true' / 'on'); аннуитет требует
    `rateBp > 0`, `monthlyPayment > 0`, `paymentDay > 0` (иначе ошибка `annuity`),
    не сочетается со своим расписанием (`schedule`). Поля `interestPaid`
    (`interestPaidKopecks`) и `paymentsMade` — выплаченные проценты и число
    платежей по аннуитету. В долг пишутся `annuity: true` и ненулевые счётчики.
  - `normalizeDebt`: `annuity` остаётся только у валидного долга (ставка, платёж,
    день), счётчики — безопасные целые в пределах; иначе опускаются.
  - `editDebt`: флаг и счётчики наследуются (сброс `annuity: false` убирает их).
  - `debtStatus`: для аннуитета график строится от остатка `left` со сдвигом на
    `paymentsMade` месяцев: `interest = round(balance × rateBp / 120000)`,
    `principal = monthlyPayment − interest` (не больше остатка), `amount =
    principal + interest`; строки содержат `interest` и `principal`. В элементе —
    `annuity`, `interestPaid`, `paymentsMade`, `interestTotal` (проценты по
    графику) и `annuityInsufficient` (платёж не больше процентов — графика нет).
  - `addDebtPayment`: у аннуитета `interest` — из `interestKopecks` или процент
    за месяц от текущего остатка; `amount <= interest` → ошибка `interest`,
    `amount > left + interest` → `overpay`. `paid` растёт на часть без
    процентов, `interestPaid` — на проценты, `paymentsMade` — на 1; операция
    создаётся на всю сумму платежа. В ответе — `interest` (0 у обычного долга).
  - `debtPaymentPreset`: у аннуитета без строки графика — остаток + проценты за
    месяц, из строки — её сумма и проценты; возвращает `interestKopecks`. Для
    обычного долга набор полей прежний (`amountKopecks`, `date`).
  - Экспорт/импорт сохраняют `annuity`, `interestPaid`, `paymentsMade`.
- **Интерфейс (`index.html`, `app.js`):** в форме долга — флажок
  `#debtAnnuityCheck` «Начислять проценты (аннуитет)» с пояснением; подсказка у
  ставки обновлена. В списке — «проценты X» в шапке, «аннуитет, проценты по
  графику X» и предупреждение о нехватке платежа в карточке; строки графика
  показывают «сумма (проценты X)» и передают `data-interest`. В окне платежа —
  строка `#debtPayInterest` («Проценты за месяц … В счёт долга …»), обновляется
  при вводе суммы; `submitDebtPay` передаёт `interestKopecks` для аннуитета.
  Тексты ошибок `annuity` (форма) и `interest` (платёж).
- **Документация:** README — «Начисление процентов (0.7.59)»; ставка в описании
  долга — без «справочно».
- **Тесты:** 322/322 (0.7.59: модель — сборка/ошибки/график/итог процентов/
  нехватка платежа, платёж с процентами и явными процентами, ошибки `interest` и
  `overpay`, пресет, закрытие цикла, правка/снятие флага, экспорт/импорт,
  нормализация, обычный долг без изменений; smoke — разметка, флажок, передача
  полей, ошибки, доки).
- Версия 0.7.59: `CACHE_NAME = 'fintech-v0.7.59'`, `manifest.version = 0.7.59`,
  `APP_VERSION = '0.7.59'`, подписи в UI/README; exe/APK пересобраны
  (`versionCode 759`).

## Версия 0.7.60 (patch; удаление счёта с операциями, сверка и «В ноль» для архивного)

- **Постановка:** пользователь — второй счёт не удаляется и не ставится в ноль;
  удалять вместе с операциями, обнулять через сверку баланса.
- **Модель (`model.js`):**
  - `accountUsage(data, id)` — сколько к счету привязано: `transactions`
    (не-переводы), `transfers` (переводы любой стороной), `recurring`,
    `templates`, `plans`, `total`, `inUse`.
  - `removeAccount(data, id, opts)`: `opts.force` — удаляет счёт вместе с его
    операциями, переводами (любой стороной), регулярными, шаблонами и планами
    (возвращает `removed` со счётчиками); без `force` — по-прежнему
    `in_use`/`default`/`last`. Правило «последний активный» сохранено.
  - `addTransaction` принимает служебный `opts.allowArchived` (для сверки).
  - `reconcileAccount`: сверка (в т.ч. в 0) работает и у архивного счёта —
    корректирующая операция добавляется с `allowArchived`.
- **Интерфейс (`app.js`, `index.html`):** `deleteAccountById` спрашивает
  подтверждение со списком удаляемого (операции, переводы, регулярные, шаблоны,
  план) и вызывает `removeAccount` с `force`; в тосте — число удалённых записей.
  Кнопка сверки видна и у архивных счетов (в окне — «в архиве»). В окне сверки
  кнопка `#reconcileZeroBtn` «В ноль» подставляет 0. В форме счёта — строка
  `#accountBalanceNote` с текущим остатком и подсказкой, что «Начальный остаток»
  его не меняет; текст про начальный остаток уточнён.
- **Документация:** README — «В ноль»/архивный в разделе сверки, «Удаление счёта
  с операциями (0.7.60)» в ограничениях; DEVELOPMENT — этот раздел.
- **Тесты:** 326/326 (0.7.60: `accountUsage`, `removeAccount` с force и его
  ошибки, сверка в 0 второго и архивного счёта, валютный архивный, smoke;
  обновлён тест 0.7.11 — архивный счёт теперь сверяется).
- **Правки по QA 0.7.60 (до релиза):** D1 — на узком экране суммы долга
  переносятся отдельной строкой (`.debt-nums { flex-basis: 100% … }`), нет
  горизонтальной прокрутки на 390px; D2 — при смене валюты долга курс
  пересчитывается (из курсов или очищается), а не остаётся от прошлой валюты;
  D3 — `textarea.field` больше не сжата до 44px (min-height 76px, отступы);
  D4 — текст окна платежа по аннуитету говорит про часть без процентов; D5 —
  счётчик тестов в DEVELOPMENT; D6 — в 0.7.56 отмечено, что валюта долга может
  быть и криптовалютой (0.7.57); D7 — последний активный счёт проверяется до
  подтверждения удаления. Тесты дополнены: граница 120 строк расписания,
  округление процентов (100060 × 1% → 1001), платёж ровно равен процентам,
  курс долга > MAX_RATE в нормализации, аннуитет с расписанием без платежа —
  ошибка `schedule`.
- Версия 0.7.60: `CACHE_NAME = 'fintech-v0.7.60'`, `manifest.version = 0.7.60`,
  `APP_VERSION = '0.7.60'`, подписи в UI/README; exe/APK пересобраны
  (`versionCode 760`).

## Версия 0.7.61 (patch; автообновление курсов криптовалют и индикация обновления)

- **Постановка:** пользователь — «сделать автообновление и явную индикацию
  процесса»: курсы криптовалют не обновлялись автоматически, а тост об
  обновлении был скрыт под открытым окном «Курсы валют».
- **Модель (`model.js`):** `applyCbrRates(parsed, opts)` поддерживает
  `opts.current`: курсы криптовалют из текущих курсов переносятся в результат
  обновления ЦБ РФ (`isCryptoCurrency`), курсы ЦБ из ответа приоритетнее; без
  `current` поведение прежнее. Сначала проверяются сами курсы ЦБ: пустой или
  битый ответ ЦБ (в т. ч. ответ, где после чистки нет ни одного не-крипто
  кода) даёт `error:'empty'` и не затирает сохранённый фиат (раньше слияние с
  криптой могло сделать такой ответ «успешным»). Так «Обновить из ЦБ РФ» и
  автообновление ЦБ больше не стирают курсы крипты.
  Ручные курсы криптовалют помечаются в объекте курсов (`manualCrypto`):
  `setManualRate` для крипты добавляет код в пометку, `applyCryptoRates`
  с `opts.preserveManual` (автообновление) такие монеты не трогает и
  возвращает `preserved`; без `preserveManual` (кнопка «Курсы крипты»)
  перезаписывает все монеты и снимает пометку с перезаписанных.
  `applyCbrRates` сохраняет пометку вместе с курсами крипты.
  Для раздельной свежести в объекте курсов — `cbrFetchedAt` и
  `cryptoFetchedAt` (необязательные; у старых данных берётся общий
  `fetchedAt`, у явного «не обновлялось» — `0`). `ratesAutoPlan(current, now)`
  возвращает `hasCbr/hasCrypto/staleCbr/staleCrypto/needCbr/needCrypto` — что
  обновлять автоматически; явный `0` метки уважается (`!== undefined`) и не
  подменяется общим `fetchedAt`. `applyCryptoRates` возвращает `applied` (сколько
  курсов реально применено) и сдвигает `cryptoFetchedAt` только если
  `applied > 0`: ответ, где остались лишь сохранённые ручные монеты, ничего не
  обновляет. Ручной ввод одной крипто-монеты не делает свежими остальные —
  метка свежести набора крипты остаётся прежней (а введённая монета защищена
  `manualCrypto`). Обновление одного источника не сдвигает метку другого;
  если прежняя метка другого источника неизвестна (`fetchedAt=0`), ему
  явно пишется `0`, чтобы он считался устаревшим. Крипто-коды в ответе ЦБ
  игнорируются (курс крипты — только из CoinGecko/вручную).
- **Интерфейс (`app.js`, `index.html`, `styles.css`):** в окне «Курсы валют»
  под кнопками — строка `#ratesProgress` (`role=status`): «Запрашиваю курсы ЦБ
  РФ…», «Запрашиваю курсы криптовалют…», «Запрашиваю курсы ЦБ РФ и
  криптовалют…» во время запроса и «Курсы ЦБ РФ обновлены на …» / «Курсы
  криптовалют обновлены: N» (N — реально применённые курсы; если все пришедшие
  монеты ручные — «Курсы криптовалют не изменились»; при сохранённых ручных —
  «· ручные сохранены: BTC») после; ошибки — по-прежнему в `#ratesError` (ЦБ, крипта и ручной ввод
  накапливаются раздельно). Результаты ЦБ и крипты показываются раздельно
  (через «·»), если один запрос ещё идёт или завершился ошибкой, успех и
  ошибка другого остаются видны. Кнопки блокируются на время своего запроса
  (`syncRatesUpdateButton`). `applyCbrXml`/`applyCbrJson` передают
  `current: getRates()` в `applyCbrRates`. `maybeAutoUpdateRates`
  (Windows/Android, галочка): по `ratesAutoPlan` запускает обновление ЦБ РФ
  (если он устарел/его нет и не идёт другой запрос ЦБ — авто не вытесняет
  активный запрос) и/или `refreshCryptoRates('auto')` (если крипта
  устарела/её нет; повторные авто-попытки — не чаще раза в час; метка попытки
  `fintech.rates.cryptoAttemptAt` хранится в localStorage и переживает
  перезапуск; ручная попытка этот троттлинг не включает). Авто-тост
  крипты — только когда курсы реально применены (`applied > 0`), все 6 монет
  на месте и галочка всё ещё включена (при «не изменились» авто-тоста нет).
  `refreshCryptoRates` защищён от параллельного запуска (`cryptoPending`), при
  ручном нажатии ошибки — в `#ratesError`; успешное обновление источника
  (в т. ч. авто) очищает его прежнюю ошибку в диалоге. Строка статуса в окне
  курсов показывает свежесть ЦБ РФ и криптовалют раздельно («… · обновлено … ·
  крипта: обновлено …» или «крипта: не обновлялась»); плитка на главной и
  подпись в «Данных» — по свежести ЦБ РФ (`cbrRatesAt`). Тексты примечания и
  галочки в диалоге обновлены.
- **Документация:** README — раздел «Валюты и курсы» (автообновление крипты,
  индикация, сохранение крипты при обновлении ЦБ, ручные курсы крипты,
  раздельная свежесть); DEVELOPMENT — этот раздел.
- **Тесты:** 332/332 (0.7.61: модель — `applyCbrRates` с `current` сохраняет
  BTC/ETH, пустой/битый ответ ЦБ и ответ только с крипто-кодами — `empty`,
  битые курсы крипты отбрасываются, без `current` — прежнее поведение;
  `ratesAutoPlan` — все ветки stale/нет ЦБ/нет крипты/всё свежее/раздельные
  метки; `applyCryptoRates` с `preserveManual`, `manualCrypto` и `applied`;
  ручной ввод и ответ только с ручными монетами не делают свежими остальные;
  ручной курс крипты переживает автообновление и обновление ЦБ, кнопка
  «Курсы крипты» его перезаписывает; smoke — `#ratesProgress`,
  `renderRatesProgress`, `cryptoPending`, `ratesAutoPlan`, `preserveManual`,
  `current: getRates()`, тексты README/DEVELOPMENT).
- Версия 0.7.61: `CACHE_NAME = 'fintech-v0.7.61'`, `manifest.version = 0.7.61`,
  `APP_VERSION = '0.7.61'`, подписи в UI/README; exe/APK пересобраны
  (`versionCode 761`).

## Версия 0.7.62 (patch; мелочи автообновления курсов)

- **Троттлинг авто-крипты переживает перезапуск:** метка последней авто-попытки
  хранится в `localStorage` (`fintech.rates.cryptoAttemptAt`,
  `loadCryptoAutoAttemptAt`/`markCryptoAutoAttempt`); ручная попытка метку не
  ставит и троттлинг не включает. Авто-тост крипты — только при реально
  применённых курсах (`applied > 0`), полном комплекте монет и включённой
  галочке; при «Курсы криптовалют не изменились» авто-тоста нет.
- **Тесты:** 332/332 (smoke 0.7.61 дополнен проверками метки и `appliedCount > 0`);
  Chrome (headless) 5/5 (метка в хранилище, перезапуск, `applied=0`, полный ответ с
  авто-тостом).
- Версия 0.7.62: `CACHE_NAME = 'fintech-v0.7.62'`, `manifest.version = 0.7.62`,
  `APP_VERSION = '0.7.62'`, подписи в UI/README; exe/APK пересобраны
  (`versionCode 762`).

## Версия 0.7.63 (patch; уведомления банка в реальном времени, Android)

- **Зачем:** список отложенного — «фоновое авто-добавление уведомлений в реальном
  времени (сейчас — при открытии/возврате в приложение)».
- **Android (`BankNotificationService.java`, `MainActivity.java`):** после
  сохранения нового банковского уведомления служба шлёт локальный broadcast
  `ru.pigibabay.fintech.action.BANK_NOTE` только внутри пакета
  (`setPackage(getPackageName())`, без разрешений); `MainActivity` держит
  `BroadcastReceiver` только пока активность на экране (регистрация в
  `onResume`, снятие в `onPause`; на Android 13+ — `RECEIVER_NOT_EXPORTED`) и
  вызывает `window.__finTechBankNotes()`. При свёрнутом или закрытом
  приложении сигнал не принимается — уведомления остаются в `SharedPreferences`
  и подхватываются при возврате, как раньше.
- **Интерфейс (`app.js`):** `window.__finTechBankNotes` (при открытом
  приложении, не на стартовом экране) вызывает `pullBankNotifications()` —
  кандидат сразу появляется в «Из уведомлений банка: N операций — проверить»
  (или авто-добавляется при включённом авто-добавлении) с обычными тостами.
- **Документация:** README — «Уведомления банка (Android)»: пока приложение
  на экране, новые уведомления подхватываются сразу (0.7.63); свёрнуто — при
  возврате; список отложенного обновлён.
- **Дополнительно:** разбор метки троттлинга вынесен в модель
  (`parseCryptoAutoAttempt`, `cryptoAutoAttemptRecent`) — метка из будущего
  (сбились часы/повреждено хранилище) не блокирует автообновление навсегда;
  исполняемые тесты разбора/границы часа; `storage`-событие перечитывает метку
  другой вкладки; строки `app.js`/Java проверяются по телам функций (broadcast
  после сохранения, guard `SDK_INT >= 33`, регистрация в `onResume`, снятие в
  `onPause`, guard `web == null`); README уточнён («пока приложение на экране»).
  Остаточный риск до Android 13: входящий broadcast с тем же action из другого
  приложения может лишь вызвать ранний `pullBankNotifications` (данных не
  отдаёт) — принято.
- **Тесты:** 334/334 (smoke 0.7.63 и исполняемый тест метки); сборка APK
  `versionCode 763`. На реальном Android-устройстве не проверено (проверена
  компиляция и сборка APK).
- Версия 0.7.63: `CACHE_NAME = 'fintech-v0.7.63'`, `manifest.version = 0.7.63`,
  `APP_VERSION = '0.7.63'`, подписи в UI/README; exe/APK пересобраны
  (`versionCode 763`).

## Версия 0.7.74 (patch; тексты и мелочи: «Подробнее» в курсах и плане долгов, отчёт, поиск, период)

- **«Курсы валют»:** подсказка 851 символ убрана из первого плана — сверху
  короткая строка «Курсы хранятся только на этом устройстве; обновите их из
  ЦБ РФ и с CoinGecko или введите вручную», полный текст — в сворачиваемом
  `<details class="note-fold">` «Подробнее о курсах и автообновлении»; подпись
  галочки сокращена; убран дубль «Курсов пока нет…» (`#ratesEmpty`; в
  `renderRatesDialog` — null-safe). Тот же приём для длинной подсказки в «Плане
  погашения долгов» («Как считается план», 376 символов).
- **Мелочи:** в «Отчёте» «₽» не отрывается от суммы при переносе
  (`formatDeltaKopecks` — неразрывный пробел перед ₽); placeholder поиска —
  «Поиск: категория, комментарий, тег»; `.period-top` ограничен 560px по
  центру — стрелки периода ближе к заголовку на широком экране.
- **Дополнительно (0.7.72–0.7.74):** в «Профилях» обе панели
  `.sheet-actions.no-sticky` — в этом диалоге липких панелей нет (в коротком окне
  вторая наезжала на первую из-за отрицательного нижнего margin); после
  «Показать ещё» фокус возвращается на
  новую кнопку (`nb.focus()`), у заметки «Показано X из Y» —
  `aria-live="polite"`; `filterKey` включает id профиля и `monthStartValue()` —
  порция сбрасывается при смене профиля/начала месяца; поправлен отступ
  null-safe `ratesEmpty` в `renderRatesDialog`.
- **Дополнительно (PDF и мелочи):** в `parsePdfStatementLines` знак суммы
  принимает и Unicode-минус/тире `− – —` (раньше такие строки становились
  доходом), формат «1,250.00» (запятая — тысячи, точка — копейки) больше не
  режется в «1,25»; `pdfItemsToCsvTransactions` пропускает невалидные даты и
  обрезает комментарий до 200 символов; больше 40 потоков контента или 32 CMap
  в PDF — явная ошибка `limit` (раньше лишние страницы отбрасывались молча);
  окно предпросмотра импорта — `csvPreviewRows(list, 8)` в модели; `setRatesAuto`
  возвращает успех только если значение реально записалось; подпись пункта
  «Импорт выписки» упоминает PDF.
- **Тесты:** 348/348 (smoke 0.7.74, 0.7.73/0.7.72 дополнены: no-sticky в
  «Профилях», фокус, aria-live, filterKey; 0.7.74 — знаки-тире, англ. тысячи,
  даты, лимит потоков, preview, TJ-кернинг); Chrome (headless): диалог курсов (детали
  свёрнуты, одна строка статуса), отчёт (сумма не рвётся), период на 1280px,
  «Показать ещё» с фокусом, «Профили» в окне 480×520 без перекрытия панелей.
- Версия 0.7.74: `CACHE_NAME = 'fintech-v0.7.74'`, `manifest.version = 0.7.74`,
  `APP_VERSION = '0.7.74'`, подписи в UI/README; exe/APK пересобраны
  (`versionCode 774`).

## Версия 0.7.73 (patch; UX главной: итоги без дубля, компактные пустые секции, видимые кнопки формы)

- **Итоги без дубля:** `renderAdvice` не выводит «Свободно до конца периода ·
  можно тратить в день», если такая же строка уже есть в `freeLine`
  (`M.freeMoney(...).active`); остаётся только предупреждение о перерасходе.
  `renderFreeLine` не показывает нулевые части («регулярные: +0,00 ₽», «план:
  +0,00 ₽») — строка «На счетах · свободно · в день» короче.
- **Пустые секции:** «Долги и кредиты» и «План на месяц» — короткие заглушки в
  одну строку и компактные отступы (`.debt-section > .empty, .plan-section >
  .empty`); календарь, «+ Добавить», «План», «Калькулятор» работают как раньше.
- **Форма «Новая операция» (и все `.sheet`):** `.sheet-inner > .sheet-actions` —
  липкая нижняя панель кнопок (`position: sticky; bottom: 0`, фон и
  разделитель): «Сохранить»/«Отмена» видны сразу, форму не нужно прокручивать.
- **Тесты:** 346/346 (smoke 0.7.73); Chrome (headless): на главной одна строка
  итогов, кнопки формы видны без прокрутки (1280 и 390), скриншоты до/после.
- Версия 0.7.73: `CACHE_NAME = 'fintech-v0.7.73'`, `manifest.version = 0.7.73`,
  `APP_VERSION = '0.7.73'`, подписи в UI/README; exe/APK пересобраны
  (`versionCode 773`).

## Версия 0.7.72 (patch; производительность: порционный список операций и debounce поиска)

- **Зачем (замеры Chrome, 31.12.2026):** 10 000 операций в
  одном месяце — 81 777 узлов DOM, 3,3 с загрузки, список 727 490 px, поиск
  163 мс на каждый символ: `renderList` клал в DOM все операции периода,
  поиск был синхронным.
- **Модель (`model.js`):** `listWindow(total, limit, pageSize)` →
  `{shown, more, nextLimit}` — сколько показать, сколько осталось и следующий
  лимит (лимит не меньше страницы, мусор → страница по умолчанию).
- **Интерфейс (`app.js`, `styles.css`):** `LIST_PAGE_SIZE = 200`; `renderList`
  рендерит `page.slice(0, win.shown)`, в конце — «Показано X из Y» и кнопка
  «Показать ещё N операций» (`#listMoreBtn`, +200 за клик). `state.listKey` из
  периода/фильтра/поиска/счёта/тега: при смене порция сбрасывается к 200, при
  `renderAll` (добавили операцию) — сохраняется. Поиск — с паузой 200 мс.
- **Тесты:** 345/345 (0.7.72: `listWindow` — все ветки; smoke 0.7.72). Проверено в
  Chrome, 10 000 операций в одном месяце: загрузка 3,3 с → 0,87 с, узлов DOM
  81 777 → 3 245, список 727 490 → 14 651 px, переключение месяца 199 → 84 мс;
  «Показать ещё» (+200 строк) 16 мс; 10 000 за 3 года: DOM 8 132 → 3 172, режим
  «Год» 194 → 125 мс; обычные 32 операции — как были (4 мс); поиск: синхронная
  часть 0,1 мс, результат через 200 мс.
- Версия 0.7.72: `CACHE_NAME = 'fintech-v0.7.72'`, `manifest.version = 0.7.72`,
  `APP_VERSION = '0.7.72'`, подписи в UI/README; exe/APK пересобраны
  (`versionCode 772`).

## Версия 0.7.71 (patch; предпросмотр операций в окне «Импорт выписки»)

- **Интерфейс (`index.html`, `styles.css`, `app.js`):** в окне «Импорт выписки»
  под сводкой — блок `#csvPreview` (`.csv-preview`): первые 8 распознанных
  операций (дата, «категория · описание», сумма со знаком: `−` расход, `+`
  доход, `↔` перевод; доход зелёный, расход красный), дальше «… и ещё N
  операций». Строится `renderCsvPreview(parsed)` в `updateCsvSummary` —
  работает для CSV, Excel и PDF; при отсутствии операций блок скрыт.
- **Документация:** README — в «Импорт выписки» упомянут предпросмотр
  распознанных операций до добавления (полезно для PDF-прототипа);
  DEVELOPMENT — этот раздел.
- **Дополнительно:** косвенный `/Font N 0 R` в per-font CMap; сбор
  словарей объектов линейный (окно 8 КБ на объект, 20 000 маркеров — быстро);
  суммарный лимит распаковки 4 МБ не обходится (`remaining <= 0` → `limit`);
  `parsePdfTransactions` в UI обёрнут в try/catch; подсказка «Сканы и скриншоты
  приложение не читает» (было противоречие «PDF и скриншоты»); комментарий
  модели про per-font и ограничение уникальности имён; хвост версий обновлён.
- **Тесты:** 343/343 (smoke 0.7.71: разметка, отрисовка, стили, раздел; тест
  0.7.67 дополнен: косвенный `/Font N 0 R`, суммарный лимит на трёх потоках,
  битый PDF с 20 000 маркеров); Chrome (headless) 5/5 (PDF → предпросмотр 2 строк с
  датами/суммами/описаниями → импорт → скан-ошибка).
- Версия 0.7.71: `CACHE_NAME = 'fintech-v0.7.71'`, `manifest.version = 0.7.71`,
  `APP_VERSION = '0.7.71'`, подписи в UI/README; exe/APK пересобраны
  (`versionCode 771`).

## Версия 0.7.70 (patch; PDF-выписки в «Импорте выписки» — прототип в UI)

- **Модель (`model.js`):** `pdfItemsToCsvTransactions(items)` — строки PDF
  (минус — расход, плюс — доход) в формат CSV-выписки
  (`type/date/amount/category/comment`); категория подбирается по описанию
  (`suggestCategory`, как при импорте CSV); `parsePdfTransactions` возвращает и
  `transactions` (для `importCsvTransactions` и предпросмотра).
- **Интерфейс (`app.js`):** `handleImportCsvFile` принимает `.pdf` (или
  `application/pdf`, до 5 МБ): `M.parsePdfTransactions` → тот же диалог
  «Импорт выписки» с предпросмотром, выбором счёта и проверкой дублей;
  понятные тосты по ошибкам (`limit` — слишком большой/сложный, `unsupported` —
  нет `DecompressionStream`, `norows` — текст есть, строк нет, `notext` —
  скан/без текста) с советом сохранить CSV или Excel. Автоимпорт из папки
  по-прежнему только `.csv`.
- **Документация:** index.html — «Импорт выписки (CSV, Excel, PDF)», подсказка
  «Где выгрузить выписку» (CSV надёжнее, PDF с текстом тоже можно); README —
  «Импорт и экспорт CSV, Excel и PDF», ограничения (PDF — прототип: сканы и
  сложные вёрстки не читаются; надёжнее CSV).
- **Тесты:** 342/342 (0.7.70: конвертация строк PDF с подбором категории, импорт
  и повтор через `importCsvTransactions`, smoke строк UI/доков); Chrome (headless)
  (загрузка PDF через file input → предпросмотр → добавление операций; ошибка
  на PDF без текста).
- Версия 0.7.70: `CACHE_NAME = 'fintech-v0.7.70'`, `manifest.version = 0.7.70`,
  `APP_VERSION = '0.7.70'`, подписи в UI/README; exe/APK пересобраны
  (`versionCode 770`).

## Версия 0.7.69 (patch; PDF: per-font CMap)

- **Модель (`model.js`):** токенизатор контента распознаёт имена `/Имя`
  (`{t:'name'}`); `extractPdfText` собирает словари объектов (`N 0 obj …
  endobj/stream`), связывает `/Font << /Имя N 0 R >>` (или косвенный
  `/Font N 0 R`) → `/ToUnicode M 0 R` → поток CMap M (номер объекта потока —
  последний `N 0 obj` перед `stream`); `pdfContentText(src, cmap, fontMaps)`
  переключает CMap по `Tf /Имя` (fallback — общий CMap). Закрывает смешанные
  шрифты с разными таблицами символов (типично для банковских выписок); имена
  шрифтов считаются уникальными в файле (одинаковый `/F1` на разных страницах —
  берётся первый); `cmapSize` — сумма размеров карт.
- **Тесты:** 340/340 (в тесте 0.7.67: PDF с `/F1` и `/F2` и разными CMap —
  одна hex-строка `<0001>` даёт «АБ»).
- Версия 0.7.69: `CACHE_NAME = 'fintech-v0.7.69'`, `manifest.version = 0.7.69`,
  `APP_VERSION = '0.7.69'`, подписи в UI/README; exe/APK пересобраны
  (`versionCode 769`).

## Версия 0.7.68 (patch; автообновление курсов в браузере по галочке)

- **Интерфейс (`app.js`, `index.html`):** `maybeAutoUpdateRates` больше не
  требует нативного моста: при включённой галочке работает и в браузере (ЦБ РФ
  через cbr-xml-daily.ru — `applyCbrJson`, крипта — CoinGecko; прогресс/ошибки/
  тосты — те же, что в приложении). Для браузера авто-ветка ЦБ разбирает
  JSON через `applyCbrJson` (раньше всегда звала `applyCbrXml`).
- **Галочка по умолчанию:** `ratesAutoDefault()` — в приложении Windows/Android
  включено, в браузере выключено; явные значения `'1'`/`'0'` в
  `fintech.rates.auto` уважаются как раньше. При включении галочки сразу
  вызывается `maybeAutoUpdateRates()`. Подпись галочки и примечание в диалоге
  обновлены (старый тост «только в приложении…» убран).
- **Документация:** README — «Валюты и курсы», «Приватность», «Ограничения»:
  в браузере автообновление по галочке (по умолчанию выключено), запросы к
  cbr-xml-daily.ru и CoinGecko — только по кнопке или при включённой галочке.
- **Дополнительно:** разбор значения `fintech.rates.auto` вынесен в
  модель (`ratesAutoSetting`: `'1'` — включено, `'0'` — выключено, пустое/мусор
  — по платформе; в браузере не включает запросы) — с исполняемым тестом;
  `maybeAutoUpdateRates({announceErrors:true})` при явном включении галочки
  показывает ошибки ЦБ и крипты, как ручные кнопки (при старте/возврате — тихо);
  `setRatesAuto` возвращает успех записи, при отказе галочка возвращается по
  факту и показывается тост; `ratesAutoDefault` убран. Решение: унаследованное
  браузерное `'1'` из старых версий (галочка была включена) считается явным
  согласием.
- **Тесты:** 340/340 (smoke 0.7.68: `ratesAutoSetting`, `maybeAutoUpdateRates`
  без нативного моста, `applyCbrJson` в браузере, `announceErrors`, тексты
  index/README/DEVELOPMENT; исполняемый тест `ratesAutoSetting`); Chrome (headless)
  6/6 (без галочки запросов нет, с галочкой — ЦБ+крипта, выключенная — тишина,
  сбой сети при включении — обе ошибки видны).
- Версия 0.7.68: `CACHE_NAME = 'fintech-v0.7.68'`, `manifest.version = 0.7.68`,
  `APP_VERSION = '0.7.68'`, подписи в UI/README; exe/APK пересобраны
  (`versionCode 768`).

## Версия 0.7.67 (patch; прототип PDF-выписок — извлечение текста и разбор строк)

- **Исследование (без внешних библиотек):** банковские PDF-выписки обычно
  имеют текстовый слой: потоки FlateDecode (zlib) и шрифты с ToUnicode CMap
  (кириллица в hex-строках); часть выписок — сканы без текста (не разобрать).
  `DecompressionStream('deflate')` есть в Chrome/WebView2, современных
  Safari/Firefox и Node 18+, поэтому zlib-распаковка не требует библиотек;
  для старых окружений — понятная ошибка `unsupported`.
- **Модель (`model.js`, прототип):** `extractPdfText(bytes)` — находит потоки
  `stream…endstream`, распаковывает FlateDecode (иные фильтры пропускает),
  собирает ToUnicode CMap (bfchar/bfrange), токенизирует контент (`Tj/TJ/'/"`,
  строки `(...)`, hex `<...>`, массивы `[...]`, переводы строк на
  `Td/TD/T*/Tm/ET`) → `{ok, lines, text, cmapSize}` или
  `{ok:false, error:'empty'|'format'|'unsupported'|'notext'}`.
  `parsePdfStatementLines(text)` — эвристика: дата в начале строки
  `ДД.ММ.ГГГГ`, первая сумма с копейками/знаком/валютой (минус — списание),
  описание — остальное; служебные строки (остаток/баланс/итого/…) отсекаются
  явной проверкой границы слова (у `\b` в JS нет кириллицы), дубли — по id.
  `parsePdfTransactions(bytes)` — оба шага вместе (`{ok, items, count, text}`).
- **Ограничения прототипа:** только PDF с текстовым слоем; сканы, DCTDecode/
  ASCII85 и прочие фильтры, сложные вёрстки и несколько конфликтующих CMap не
  поддерживаются. Интеграция в «Выписку банка» (выбор файла) пока не
  подключена — нужны 1–2 образца реальных PDF-выписок для настройки эвристик.
- **Дополнительно:** лимиты разбора (`PDF_MAX_INPUT_BYTES` 5 МБ,
  `PDF_MAX_STREAM_BYTES` 2 МБ, `PDF_MAX_TOTAL_BYTES` 4 МБ; поток читается
  reader'ом с отменой → `error:'limit'`); словарь потока берётся от начала
  `obj` (вложенный `/DecodeParms` после `/Filter` не скрывает фильтр; `/Fl`);
  геометрия строк (новая строка — при смене Y у `Td/Tm`, сдвиг по X на том же
  Y — пробел: таблицы из ячеек `Tm` склеиваются в строку); суммы «1.250,00» /
  «1 250,00» (точка/пробел — тысячи, запятая — копейки), целые суммы без
  копеек принимаются как рубли запасным вариантом, время `12:30` вырезается;
  календарная проверка даты (`isValidDateStr`); дедуп по содержимому убран —
  легитимные дубли не теряются, `id` с порядковым номером (идентичность —
  за импортом/предпросмотром); `hexToStr` для 2-hex, ширина кода из
  `begincodespacerange`, literal-строки проходят 1-байтовый CMap;
  `parsePdfTransactions` при тексте без строк → `error:'norows'`. Per-font CMap
  для нескольких шрифтов — в 0.7.69. До интеграции в UI остаются реальные
  образцы выписок и предпросмотр импорта.
- **Тесты:** 338/338 на момент коммита 0.7.67 (синтетический PDF с FlateDecode
  + ToUnicode CMap и hex-строками, разбор строк, служебные строки, ошибки
  not-PDF/пустой/без текста; дополнено: DecodeParms-словарь,
  таблица `Tm`, `norows`, 1-байтовый CMap, лимит входа и zip-bomb).
- Версия 0.7.67: `CACHE_NAME = 'fintech-v0.7.67'`, `manifest.version = 0.7.67`,
  `APP_VERSION = '0.7.67'`, подписи в UI/README; exe/APK пересобраны
  (`versionCode 767`).

## Версия 0.7.66 (patch; догон старых регулярных шаблонов, замеры объёмов)

- **Лимит 240 месяцев (догон регулярных шаблонов):** в `applyRecurring` предельная
  защита была 240 месяцев (20 лет) — шаблон с 2000 года за один запуск доходил
  только до 2020 и добирал остаток со второго. Теперь
  `MAX_RECURRING_CATCHUP_MONTHS = 1200` (100 лет): шаблон с 2000-01-01 догоняет
  все 324 месяца до 2026-12 за один запуск; очень старый (1900) упирается в
  лимит за раз и добирает вторым запуском. Константа экспортирована, покрыта
  тестом.
- **Большие объёмы (замеры, Node, модель):** линейный рост без квадратичных
  мест. 1 000 операций: `normalizeData` ~7 мс, `applyRecurring` (20 шаблонов)
  ~8 мс, `accountBalances` ~6 мс, `freeMoney` ~13 мс, `periodReport` ~6 мс;
  10 000: 24 / 27 / 31 / 62 / 41 мс; 50 000: 121 / 185 / 161 / 367 / 309 мс.
  Оптимизация не требуется; тяжёлые места — общие проходы по всем операциям
  (`freeMoney`, `periodReport`), они остаются линейными.
- **Дополнительно:** точные значения фолбэков CSS (`banner` —
  `var(--warn)`, `.form-error` и `.btn-danger` — `var(--expense)`), smoke 0.7.64
  закрепляет конкретные фолбэк-объявления; `cryptoRatesDoneMessage` отбрасывает
  пробельные коды; тест 0.7.65 дополнен краевыми значениями (дробные/отрицательные
  округляются/отбрасываются, `Infinity`, три ошибки сразу, нестроковые сообщения);
  устаревшие «240» и список отложенного обновлены.
- **Тесты:** 337/337 (0.7.66: догон 2000→2026 за раз, лимит для 1900 и добор
  вторым запуском).
- Версия 0.7.66: `CACHE_NAME = 'fintech-v0.7.66'`, `manifest.version = 0.7.66`,
  `APP_VERSION = '0.7.66'`, подписи в UI/README; exe/APK пересобраны
  (`versionCode 766`).

## Версия 0.7.65 (patch; тестируемая glue-логика курсов)

- **Модель (`model.js`):** `ratesProgressText({cbrPending, cryptoPending,
  cbrMsg, cryptoMsg})` — строка хода/результата (оба pending → «Запрашиваю
  курсы ЦБ РФ и криптовалют…», иначе части через « · »); `ratesErrorText(cbr,
  crypto, form)` — склейка раздельных ошибок без пустых; `cryptoRatesDoneMessage
  (applied, preserved)` — «Курсы криптовалют обновлены: N» / «не изменились»
  плюс «· ручные сохранены: …».
- **Интерфейс (`app.js`):** `renderRatesProgress`, `renderRatesError` и
  `refreshCryptoRates` используют эти функции — сборка строк покрыта
  исполняемыми тестами модели (без DOM).
- **Тесты:** 336/336 (0.7.65: основные ветки и краевые значения трёх функций —
  дробные/отрицательные/`Infinity` округляются или отбрасываются, пробельные
  коды и пустые ошибки не выводятся; smoke 0.7.61 обновлён под перенос строк в
  модель).
- Версия 0.7.65: `CACHE_NAME = 'fintech-v0.7.65'`, `manifest.version = 0.7.65`,
  `APP_VERSION = '0.7.65'`, подписи в UI/README; exe/APK пересобраны
  (`versionCode 765`).

## Версия 0.7.64 (patch; совместимость с браузерами и PWA)

- **Аудит Safari/iOS/Firefox:** JS-API (`structuredClone`, `Object.hasOwn`,
  `crypto.randomUUID`, `.at`, `.replaceAll`) не используются; File System Access
  (`showSaveFilePicker`, авто-бэкап) уже за гейтом `FSA_SUPPORTED`, в Firefox и
  Safari его нет — работают `downloadBlob`/`<input type=file>`; `<dialog>` и
  `:has()` (не используется) требуют Safari 15.4+/Firefox 98+, поэтому минимум
  для сайта — iOS/Safari 15.4+. PWA-мета (`apple-mobile-web-app-capable`,
  `apple-touch-icon`, `mobile-web-app-capable`, `theme-color`,
  `viewport-fit=cover`) на месте.
- **CSS-фолбэки (`styles.css`):** перед `color-mix(...)` (9 мест: шапка,
  `.btn-danger`, предупреждение, бейджи, поле операции, тосты) — обычные
  цвета/переменные; перед `dvh` (5 мест) — `vh`; `backdrop-filter` уже с
  `-webkit-`.
- **Документация:** README — «Установка как приложение» (iPhone: iOS 15.4+),
  «Ограничения» (браузеры; Firefox/iPhone — без авто-бэкапа), уточнено
  авто-добавление уведомлений (на экране — сразу, 0.7.63; свёрнуто — при
  возврате).
- **Тесты:** 335/335 (smoke 0.7.64: фолбэки перед `color-mix`/`dvh`,
  `-webkit-backdrop-filter`, доки).
- Версия 0.7.64: `CACHE_NAME = 'fintech-v0.7.64'`, `manifest.version = 0.7.64`,
  `APP_VERSION = '0.7.64'`, подписи в UI/README; exe/APK пересобраны
  (`versionCode 764`).

## Отложенные задачи после 0.7.67 (не блокируют релиз)

- Исполняемые тесты glue-слоя `app.js` и Android (напоминания, fetch-гонки
  курсов): проверки пока только ищут подстроки; часть логики курсов вынесена
  в модель (0.7.63/0.7.65), для остального нужны тесты с фейковыми
  мостами/`fetch`/таймерами.
- Автополучение операций: PDF-выписки в «Импорте выписки» — прототип 0.7.70
  (разбор 0.7.67 + per-font CMap 0.7.69, предпросмотр операций 0.7.71; нужны
  1–2 образца реальных PDF для настройки эвристик и проверки на настоящих
  выписках банков); фоновое
  авто-добавление уведомлений банка, когда приложение закрыто (при открытом —
  сразу, 0.7.63; при возврате — в любом случае; без переноса хранилища из
  localStorage в нативный слой невозможно).
- Валюты: полная смена базовой валюты данных (данные и ввод остаются в
  рублях; отображение в выбранной валюте — 0.7.14).
- Долги и кредиты (0.7.12): осталось — график платежей банка, автозачёт
  (уточнить).
- Реальный запуск `FinTech.exe` и APK на устройствах (проверка на живых
  устройствах).
- Облачный синк между устройствами (Supabase) — нужен проект/ключи.
- Отдельный критик на другой модели; расширение автотестов.

Закрыто (реализовано, из списка убрано): календарная сетка планов (0.7.47),
валютные регулярные платежи/шаблоны/переводы (0.7.32–0.7.34), настройка
списка банковских приложений вручную (0.7.54), удаление записей уведомлений
(0.7.48), нативные диалоги сохранения/выбора файла (0.7.19: `SaveFileDialog`
в Windows, `onShowFileChooser`/`ACTION_CREATE_DOCUMENT` в Android), авто-бэкап
в файл (0.7.9: FSA в Chrome/WebView2, нативный мост Android), уведомления
банка в реальном времени при открытом приложении (0.7.63), совместимость с
браузерами и PWA (0.7.64), строки курсов в модели (0.7.65), замеры больших
объёмов и лимит догона шаблонов 1200 месяцев (0.7.66), исследование и
прототип PDF-выписок (0.7.67), автообновление курсов в браузере по галочке
(0.7.68), per-font CMap в PDF (0.7.69), PDF-выписки в «Импорте выписки»
(0.7.70), предпросмотр операций в импорте (0.7.71).
