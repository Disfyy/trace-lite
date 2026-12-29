import { encodeCSV, exportResults, maxFileSize, parseTransactions } from './csv.mjs';
import { analyzeTransactions, byRisk, formatMoney, levels, ruleNames } from './analysis.mjs';
import { drawGraph, mapNeighborhood } from './graph.mjs';

const get = id => document.getElementById(id);
const number = new Intl.NumberFormat('ru-RU');
const titles = {
  data: ['Данные', 'Исходные операции и проверка загрузки'],
  risks: ['Операции для проверки', 'Очередь по убыванию риска с причинами оценки'],
  graph: ['Граф связей', 'Счета, направление переводов и найденные маршруты']
};
const state = {
  dataset: null, tab: 'risks', selected: '', marked: new Set(),
  query: '', filter: 'high', scope: 'operations', rule: '', page: 0,
  center: '', depth: 1, route: null
};
const pageSize = 12;
let loadVersion = 0;
let graphObserver;

function safe(value) {
  return String(value).replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);
}

function badge(item) {
  return `<span class="risk-tag ${item.level}" title="${levels[item.level].title} риск"><span class="risk-dot"></span>${item.score}<span class="sr-only"> из 100</span></span>`;
}

function notice(message = '', error = false) {
  const box = get('notice');
  box.hidden = !message;
  box.className = error ? 'notice error' : 'notice';
  box.textContent = message;
}

function loadDataset(text, label, version) {
  if (version !== loadVersion) return false;
  const analyzed = analyzeTransactions(parseTransactions(text));
  state.dataset = analyzed;
  state.marked.clear();
  state.selected = analyzed.transactions.slice().sort(byRisk)[0].id;
  state.center = analyzed.accounts[0].id;
  state.route = null;
  state.depth = 1;
  state.query = '';
  state.rule = '';
  state.filter = 'high';
  state.scope = 'operations';
  state.page = 0;
  get('source-label').textContent = label;
  get('source-dot').classList.add('ready');
  get('export').disabled = false;
  notice();
  render();
  return true;
}

function loadError(error, version, label) {
  if (version !== loadVersion) return;
  notice(error.message || label, true);
  if (!state.dataset) {
    get('source-label').textContent = 'Файл не загружен';
    render();
  }
}

async function loadDemo() {
  const version = ++loadVersion;
  try {
    const response = await fetch('./transactions.csv');
    if (!response.ok) throw new Error('Демо-файл недоступен. Выберите CSV с диска.');
    loadDataset(await response.text(), 'Демо · transactions.csv', version);
  } catch (error) {
    loadError(error, version, 'Не удалось открыть демо.');
  }
}

async function importFile(file) {
  const version = ++loadVersion;
  try {
    if (file.size > maxFileSize) throw new Error('Файл превышает 10 МБ. Выберите меньший CSV.');
    let text;
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
    } catch {
      throw new Error('Файл не удалось прочитать. Сохраните CSV в кодировке UTF-8.');
    }
    if (!loadDataset(text, file.name, version)) return;
    setTab('data');
    notice(`Проверка файла завершена. Загружено ${number.format(state.dataset.transactions.length)} операций.`);
  } catch (error) {
    loadError(error, version, 'Не удалось загрузить CSV.');
  }
}

function download(name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function reportAccount() {
  const account = state.dataset.byAccount.get(state.center);
  download(`trace-${account.id}.csv`, encodeCSV([
    ['transaction_id', 'timestamp', 'sender_account', 'receiver_account', 'amount_kzt', 'risk_score', 'risk_level', 'reasons'],
    ...account.activity.map(tx => [
      tx.id, tx.stamp, tx.from, tx.to, (tx.amount / 100).toFixed(2), tx.score, levels[tx.level].title,
      tx.reasons.map(reason => reason.text).join(' | ')
    ])
  ]));
}

function setTab(tab) {
  if (tab === 'graph' && state.dataset && !state.route && state.dataset.routes.length) {
    const route = state.dataset.routes.find(item => item.kind === 'chain' && item.steps.length === 4)
      ?? state.dataset.routes[0];
    selectRoute(route, false);
  }
  if (state.tab !== tab) {
    if (!get('notice').classList.contains('error')) notice();
    state.tab = tab;
    state.query = '';
    state.page = 0;
  }
  render();
}

function drawSummary() {
  const data = state.dataset;
  const high = data.transactions.filter(tx => tx.level === 'high').length;
  const highShare = high / data.transactions.length;
  get('rail-high').hidden = high === 0;
  get('rail-high').textContent = number.format(high);
  const tiles = [
    ['Операции', number.format(data.transactions.length), 'В загруженном CSV'],
    ['Уникальные счета', number.format(data.accounts.length), 'Отправители и получатели'],
    ['Объём переводов', formatMoney(data.total), 'Сумма всех операций'],
    ['Высокий риск', number.format(high), `${(highShare * 100).toLocaleString('ru-RU', { maximumFractionDigits: 1 })}% операций с оценкой 70+`]
  ];
  get('summary').hidden = false;
  get('summary').innerHTML = tiles.map(([name, value, sub], index) =>
    `<div class="metric ${index === 3 ? 'metric-risk' : ''}"><span>${name}</span><strong>${value}</strong><small>${sub}</small></div>`
  ).join('');
}

function searchMatches(tx) {
  return (tx.id + ' ' + tx.from + ' ' + tx.to + ' ' + tx.city).toLowerCase().includes(state.query);
}

function statusLabels() {
  return ['high', 'medium', 'low'].map(level =>
    `<span class="legend-item"><i style="--legend:${levels[level].color}"></i>${levels[level].title}</span>`
  ).join('');
}

function dataView() {
  const example = ['transaction_id', 'timestamp', 'sender_account', 'receiver_account', 'amount', 'channel', 'city', 'sender_account_age_days'];
  return `<section class="panel ledger">
    <header class="panel-heading"><div><h2>Журнал транзакций</h2><p>Проверено 8 обязательных полей</p></div>
      <label class="search"><span class="sr-only">Поиск по операциям</span><input id="search" type="search" placeholder="ID, счёт или город"></label>
    </header>
    <div id="rows"></div>
    <details class="schema"><summary>Формат входного CSV</summary><p>UTF-8, разделитель — запятая. Дата и время — ГГГГ-ММ-ДД ЧЧ:ММ:СС.</p><div>${example.map(name => `<code>${name}</code>`).join(' ')}</div></details>
  </section>`;
}

function risksView() {
  const filters = [['high', 'Высокий'], ['medium', 'Средний'], ['low', 'Низкий'], ['all', 'Все'], ['marked', 'Отмеченные']];
  const scopeButtons = [['operations', 'Транзакции'], ['accounts', 'Счета']];
  return `<div class="split-view">
    <section class="panel queue">
      <header class="panel-heading">
        <div><h2>Очередь проверки</h2><p id="queue-caption"></p></div>
        <div class="segmented" aria-label="Объект проверки">${scopeButtons.map(([key, label]) =>
          `<button type="button" data-scope="${key}" aria-pressed="${state.scope === key}">${label}</button>`).join('')}</div>
      </header>
      <div class="filter-bar">
        <div class="filters" aria-label="Фильтр уровня риска">${filters.filter(([key]) => key !== 'marked' || state.scope === 'operations').map(([key, label]) =>
          `<button type="button" data-filter="${key}" aria-pressed="${state.filter === key}">${label}</button>`).join('')}</div>
        ${state.scope === 'operations' ? `<label class="sr-only" for="rule-filter">Признак риска</label><select id="rule-filter"><option value="">Все признаки</option>${Object.entries(ruleNames).map(([key, label]) =>
          `<option value="${key}" ${state.rule === key ? 'selected' : ''}>${label}</option>`).join('')}</select>` : ''}
      </div>
      <div class="queue-search"><label class="search"><span class="sr-only">Поиск по ID или счёту</span><input id="search" type="search" placeholder="Поиск по ID или счёту" value="${safe(state.query)}"></label></div>
      <div id="rows"></div>
    </section>
    <aside id="detail" class="panel detail" tabindex="-1" aria-label="Карточка проверки"></aside>
  </div>`;
}

function pagination(length) {
  if (!length) return '';
  return `<div class="pagination">
    <span>${number.format(state.page * pageSize + 1)}–${number.format(Math.min((state.page + 1) * pageSize, length))} из ${number.format(length)}</span>
    <div><button type="button" class="button quiet" data-page="-1" ${state.page === 0 ? 'disabled' : ''}>Назад</button>
    <button type="button" class="button quiet" data-page="1" ${(state.page + 1) * pageSize >= length ? 'disabled' : ''}>Далее</button></div>
  </div>`;
}

function matchedRisk(item) {
  return state.filter === 'all' || state.filter === item.level ||
    (state.filter === 'marked' && state.marked.has(item.id));
}

function toggleDetail(id) {
  state.selected = id;
  renderRows(false);
  renderDetail();
}

function renderRows(adjustSelection = true) {
  const data = state.dataset;
  const isData = state.tab === 'data';
  const isAccount = !isData && state.scope === 'accounts';
  let items;
  if (isData) items = data.transactions.filter(searchMatches);
  else if (isAccount) items = data.accounts.filter(account =>
    matchedRisk(account) && account.id.toLowerCase().includes(state.query));
  else items = data.transactions.filter(tx => searchMatches(tx) && matchedRisk(tx) &&
    (!state.rule || tx.rules.includes(state.rule))).sort(byRisk);

  if (!isData && adjustSelection && !items.some(item => item.id === state.selected)) {
    state.selected = items[0]?.id ?? '';
  }
  const scopeCount = get('queue-caption');
  if (scopeCount) scopeCount.textContent = `${number.format(items.length)} в текущей выборке`;
  if (!items.length) {
    get('rows').innerHTML = '<div class="empty">Нет результатов по этим условиям. Измените фильтр или поиск.</div>';
    if (!isData) renderDetail();
    return;
  }

  const visible = items.slice(state.page * pageSize, (state.page + 1) * pageSize);
  const desktopHeaders = isAccount ? ['Счёт', 'Входящие', 'Исходящие', 'Риск'] :
    isData ? ['Операция', 'Время', 'Отправитель → получатель', 'Канал', 'Город', 'Возраст счёта', 'Сумма', 'Риск'] :
      ['Операция', 'Маршрут', 'Сумма', 'Риск'];
  const body = visible.map(item => {
    const className = state.selected === item.id && !isData ? ' class="selected"' : '';
    const id = safe(item.id);
    const idCell = isData ? `<button class="id-link" type="button" data-open-tx="${id}">${id}</button>` :
      `<button class="id-link" type="button" data-select="${id}" aria-pressed="${state.selected === item.id}">${id}</button>`;
    if (isAccount) return `<tr${className}><td>${idCell}</td><td>${item.incoming.length}</td><td>${item.outgoing.length}</td><td>${badge(item)}</td></tr>`;
    const route = `<span class="account-code">${safe(item.from)}</span><span class="table-arrow" aria-hidden="true"> → </span><span class="account-code">${safe(item.to)}</span>`;
    const time = `<time>${safe(item.stamp.slice(5, 10).split('-').reverse().join('.') + ' ' + item.stamp.slice(11, 16))}</time>`;
    const highlight = state.marked.has(item.id) ? '<span class="marked" title="Отмечено для проверки" aria-label="Отмечено для проверки">●</span>' : '';
    return `<tr${className}><td>${idCell}${highlight}${isData ? '' : `<small>${time}</small>`}</td>${isData ? `<td>${time}</td>` : ''}<td class="route-cell">${route}</td>
      ${isData ? `<td>${safe(item.channel)}</td><td>${safe(item.city)}</td><td>${number.format(item.age)} дн.</td>` : ''}
      <td class="money">${formatMoney(item.amount)}</td><td>${badge(item)}</td></tr>`;
  }).join('');
  get('rows').innerHTML = `<div class="table-scroll"><table><thead><tr>${desktopHeaders.map(title =>
    `<th scope="col">${title}</th>`).join('')}</tr></thead><tbody>${body}</tbody></table></div>${pagination(items.length)}`;
  if (!isData && adjustSelection) renderDetail();
}

function renderDetail() {
  const panel = get('detail');
  if (!panel) return;
  const isAccount = state.scope === 'accounts';
  const item = (isAccount ? state.dataset.byAccount : state.dataset.byId).get(state.selected);
  if (!item) {
    panel.innerHTML = '<div class="empty">Выберите операцию или счёт.</div>';
    return;
  }
  const reasons = item.reasons.map(reason =>
    `<li>${typeof reason === 'string' ? safe(reason) : `<strong>${ruleNames[reason.key] ?? 'Базовая оценка'}</strong><span>${safe(reason.text)}</span>`}</li>`
  ).join('');
  panel.innerHTML = `<div class="detail-title"><div><span>${isAccount ? 'Счёт' : 'Транзакция'}</span><h2>${safe(item.id)}</h2></div>${badge(item)}</div>
    <div class="score-scale"><div class="${item.level}" style="--score:${item.score}%"></div></div>
    <div class="score-legend"><strong>${levels[item.level].title} риск</strong><span>0–100</span></div>
    ${isAccount ? `<div class="fact"><span>Входящие / исходящие</span><strong>${item.incoming.length} / ${item.outgoing.length}</strong></div>` :
      `<div class="fact"><span>Сумма</span><strong>${formatMoney(item.amount)}</strong></div>
      <div class="fact"><span>Время</span><strong>${safe(item.stamp)}</strong></div>
      <div class="fact"><span>Маршрут</span><strong>${safe(item.from)} → ${safe(item.to)}</strong></div>`}
    <h3>Почему такой балл</h3>
    <ol class="reasons">${reasons}</ol>
    <div class="detail-actions">
      ${isAccount ? '' : `<button type="button" class="button primary" data-mark="${safe(item.id)}" aria-pressed="${state.marked.has(item.id)}">${state.marked.has(item.id) ? 'Снять отметку' : 'Отметить для проверки'}</button>`}
      <button type="button" class="button outline" data-open-graph="${safe(isAccount ? item.id : item.to)}">Открыть граф</button>
    </div>
    <p class="detail-note">${isAccount ? 'Балл счёта равен максимальной оценке среди его операций.' : 'Проверьте назначение платежа и контекст счёта.'}</p>`;
}

function selectRoute(route, redraw = true) {
  state.route = route;
  const path = route.paths[0];
  state.center = route.kind === 'chain' ? route.nodes[Math.floor(path.length / 2)] : route.highlight;
  state.depth = 2;
  if (redraw) render();
}

function chooseAccount(id) {
  state.center = id;
  if (!state.route?.nodes.includes(id)) state.route = state.dataset.routes.find(route => route.nodes.includes(id)) ?? null;
  if (state.tab !== 'graph') {
    state.tab = 'graph';
    state.depth = 1;
  }
  render();
}

function graphView() {
  const data = state.dataset;
  const account = data.byAccount.get(state.center);
  const route = state.route;
  const network = mapNeighborhood(data, state.center, state.depth, route);
  const routeOptions = data.routes.map((item, index) =>
    `<option value="${index}" ${item === route ? 'selected' : ''}>${ruleNames[item.kind]} · ${safe(item.steps[0].id)}</option>`
  ).join('');
  const accountOptions = data.accounts.map(item =>
    `<option value="${safe(item.id)}" ${item.id === account.id ? 'selected' : ''}>${safe(item.id)} · ${item.score}</option>`
  ).join('');
  const itinerary = route?.steps.map(tx =>
    `<li><button class="id-link" type="button" data-open-tx="${safe(tx.id)}">${safe(tx.id)}</button>
    <time>${safe(tx.stamp.slice(11, 19))}</time><strong>${formatMoney(tx.amount)}</strong>
    <small>${safe(tx.from)} → ${safe(tx.to)}</small></li>`
  ).join('');
  return { network, html: `<section class="graph-shell" aria-label="Граф переводов">
    <div class="graph-toolbar">
      <label>Счёт <select id="account-select">${accountOptions}</select></label>
      <div class="segmented" aria-label="Радиус графа">
        <button type="button" data-depth="1" aria-pressed="${state.depth === 1}">1 шаг</button><button type="button" data-depth="2" aria-pressed="${state.depth === 2}">2 шага</button>
      </div>
      <label class="route-picker">Маршрут <select id="route-select"><option value="">Без выделения</option>${routeOptions}</select></label>
    </div>
    <div class="graph-body">
      <div class="graph-main"><div class="graph-info"><div><h2>Окружение счёта ${safe(state.center)}</h2>
      <p>${network.nodes.length} из ${network.total} узлов · ${network.edges.length} направлений</p></div>
      <div class="legend" aria-label="Цвета риска">${statusLabels()}</div></div>
      <div id="network" class="network" aria-label="Интерактивные узлы графа"></div>
      <div class="graph-foot"><span>Стрелка показывает направление перевода</span>${route ? '<span><i></i> Переводы выбранного маршрута</span>' : ''}</div></div>
      <aside class="graph-detail">
        ${route ? `<h2>${ruleNames[route.kind]}</h2><p>${route.steps.length} операций в маршруте</p><ol class="itinerary">${itinerary}</ol>` :
          '<h2>Маршрут</h2><p>Выберите найденный маршрут, чтобы увидеть операции по времени.</p>'}
      </aside>
    </div>
  </section>
  <section class="panel account-panel"><div><h2>Счёт ${safe(account.id)}</h2><p>${levels[account.level].title} риск · ${account.score} из 100</p></div>
    <ul>${account.reasons.map(reason => `<li>${safe(reason)}</li>`).join('')}</ul>
    <button type="button" class="button outline" data-report>Скачать отчёт CSV</button>
  </section>` };
}

function openTransaction(id) {
  state.tab = 'risks';
  state.scope = 'operations';
  state.rule = '';
  state.filter = 'all';
  state.query = id.toLowerCase();
  state.page = 0;
  state.selected = id;
  render();
}

function render() {
  graphObserver?.disconnect();
  document.querySelectorAll('nav [data-tab]').forEach(button => {
    if (button.dataset.tab === state.tab) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  });
  const [title, subtitle] = titles[state.tab];
  get('title').textContent = title;
  get('subtitle').textContent = subtitle;
  if (!state.dataset) {
    get('view').innerHTML = '<div class="panel empty">Загрузите CSV или откройте демо, чтобы начать работу.</div>';
    return;
  }
  drawSummary();
  if (state.tab === 'graph') {
    const { html, network } = graphView();
    get('view').innerHTML = html;
    const container = get('network');
    const redraw = () => drawGraph(container, state.dataset, state.center, network, state.route, id => {
      chooseAccount(id);
      get('network').querySelector('.graph-node.current')?.focus({ preventScroll: true });
    });
    let lastWidth = container.clientWidth;
    redraw();
    graphObserver = new ResizeObserver(() => {
      if (container.clientWidth !== lastWidth) {
        lastWidth = container.clientWidth;
        redraw();
      }
    });
    graphObserver.observe(container);
  } else {
    get('view').innerHTML = state.tab === 'data' ? dataView() : risksView();
    get('search').value = state.query;
    renderRows();
  }
}

document.querySelector('nav').addEventListener('click', event => {
  const tab = event.target.closest('[data-tab]');
  if (tab) setTab(tab.dataset.tab);
});
get('demo').addEventListener('click', loadDemo);
get('upload').addEventListener('click', () => get('file').click());
get('file').addEventListener('change', event => {
  const file = event.target.files[0];
  event.target.value = '';
  if (file) importFile(file);
});
get('export').addEventListener('click', () => {
  download('results.csv', exportResults(state.dataset.transactions));
  notice(`Файл results.csv выгружен. Оценки для ${number.format(state.dataset.transactions.length)} операций.`);
});
get('view').addEventListener('input', event => {
  if (event.target.id !== 'search') return;
  state.query = event.target.value.toLowerCase().trim();
  state.page = 0;
  renderRows();
});
get('view').addEventListener('change', event => {
  if (event.target.id === 'account-select') chooseAccount(event.target.value);
  if (event.target.id === 'route-select') {
    if (event.target.value === '') {
      state.route = null;
      render();
    } else selectRoute(state.dataset.routes[Number(event.target.value)]);
  }
  if (event.target.id === 'rule-filter') {
    state.rule = event.target.value;
    state.page = 0;
    renderRows();
  }
});
get('view').addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button) return;
  const action = button.dataset;
  if (action.filter) {
    state.filter = action.filter;
    state.page = 0;
    render();
    get('view').querySelector(`[data-filter="${action.filter}"]`)?.focus();
  } else if (action.scope) {
    state.scope = action.scope;
    if (state.filter === 'marked') state.filter = 'all';
    state.page = 0;
    render();
    get('view').querySelector(`[data-scope="${action.scope}"]`)?.focus();
  } else if (action.select) {
    toggleDetail(action.select);
    if (window.matchMedia('(max-width: 660px)').matches) get('detail').focus();
    else [...get('rows').querySelectorAll('[data-select]')].find(item => item.dataset.select === action.select)?.focus();
  } else if (action.mark) {
    if (state.marked.has(action.mark)) state.marked.delete(action.mark);
    else state.marked.add(action.mark);
    if (state.filter === 'marked') state.page = 0;
    renderRows();
    get('detail').querySelector('[data-mark]')?.focus();
  } else if (action.openTx) {
    openTransaction(action.openTx);
    get('search').focus();
  } else if (action.openGraph) {
    chooseAccount(action.openGraph);
    get('account-select').focus();
  } else if (action.depth) {
    state.depth = Number(action.depth);
    render();
    get('view').querySelector(`[data-depth="${action.depth}"]`)?.focus();
  } else if (action.page) {
    state.page += Number(action.page);
    renderRows();
    (get('rows').querySelector(`[data-page="${action.page}"]:not(:disabled)`) ?? get('rows').querySelector('[data-page]:not(:disabled)'))?.focus();
  } else if ('report' in action) {
    reportAccount();
  }
});

render();
loadDemo();
