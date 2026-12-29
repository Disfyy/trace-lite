export const columns = [
  'transaction_id', 'timestamp', 'sender_account', 'receiver_account',
  'amount', 'channel', 'city', 'sender_account_age_days'
];

export const maxFileSize = 10 * 1024 * 1024;

function readRecords(csv) {
  const rows = [];
  let row = [], field = '', quoted = false, closed = false;
  const pushField = () => {
    row.push(field);
    field = '';
    closed = false;
  };
  const pushRow = () => {
    const emptyLine = row.length === 0 && !closed && !field.trim();
    pushField();
    if (!emptyLine) rows.push(row);
    if (rows.length > 10001) throw new Error('В файле больше 10 000 операций.');
    row = [];
  };

  for (let index = 0; index < csv.length; index++) {
    const char = csv[index];
    if (quoted) {
      if (char === '"' && csv[index + 1] === '"') {
        field += '"';
        index++;
      } else if (char === '"') {
        quoted = false;
        closed = true;
      } else {
        field += char;
      }
    } else if (char === ',') {
      pushField();
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && csv[index + 1] === '\n') index++;
      pushRow();
    } else if (closed || (char === '"' && field)) {
      throw new Error(`CSV-запись ${rows.length + 1}: проверьте кавычки.`);
    } else if (char === '"') {
      quoted = true;
    } else {
      field += char;
    }
  }
  if (quoted) throw new Error('В последней CSV-записи не закрыты кавычки.');
  if (row.length || field || closed) pushRow();
  return rows;
}

function parseTime(value) {
  const format = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}$/;
  if (!format.test(value)) return Number.NaN;
  const iso = value.replace(' ', 'T') + '.000Z';
  const time = Date.parse(iso);
  return Number.isFinite(time) && new Date(time).toISOString() === iso ? time : Number.NaN;
}

export function parseTransactions(csv) {
  const [header, ...rows] = readRecords(csv.replace(/^\uFEFF/, ''));
  if (!header) throw new Error('Файл пуст. Выберите CSV с заголовком и операциями.');
  const names = header.map(name => name.trim());
  const indexes = columns.map(name => names.indexOf(name));
  const missing = columns.filter((_, index) => indexes[index] < 0);
  if (missing.length) throw new Error(`Не найдены колонки: ${missing.join(', ')}. Проверьте разделитель-запятую.`);
  if (new Set(names).size !== names.length) throw new Error('В заголовке есть повторяющиеся колонки.');
  if (!rows.length) throw new Error('В файле есть заголовок, но нет операций.');
  const transactionIds = new Set();
  const identifier = /^[\p{L}\p{N}][\p{L}\p{N}_.-]{0,63}$/u;

  return rows.map((row, index) => {
    const fail = message => {
      throw new Error(`Запись ${index + 2}: ${message}`);
    };
    if (row.length !== names.length) fail('число полей отличается от заголовка.');
    const [id, stamp, from, to, rawAmount, rawChannel, city, rawAge] = indexes.map(i => row[i].trim());
    if (![id, from, to].every(value => identifier.test(value))) {
      fail('проверьте transaction_id, sender_account и receiver_account.');
    }
    if (transactionIds.has(id)) fail(`повторяется ID ${id}.`);
    transactionIds.add(id);
    const time = parseTime(stamp);
    if (!Number.isFinite(time)) fail('укажите существующую дату в формате ГГГГ-ММ-ДД ЧЧ:ММ:СС.');
    const amount = Math.round(Number(rawAmount) * 100);
    if (!/^\d+(\.\d{1,2})?$/.test(rawAmount) || amount <= 0 || amount > 100_000_000_000) {
      fail('сумма должна быть больше 0 и до 1 млрд ₸, до двух знаков после точки.');
    }
    const channel = rawChannel.toLowerCase();
    if (!['mobile', 'atm', 'card', 'web'].includes(channel)) fail('канал должен быть mobile, atm, card или web.');
    if (!city) fail('укажите город.');
    const age = Number(rawAge);
    if (!/^\d+$/.test(rawAge) || !Number.isSafeInteger(age)) fail('возраст счёта должен быть целым неотрицательным числом.');
    return { id, stamp: stamp.replace('T', ' '), time, from, to, amount, channel, city, age };
  });
}

export function encodeCSV(rows) {
  const escape = value => {
    const cell = String(value);
    return /[",\r\n]/.test(cell) ? '"' + cell.replaceAll('"', '""') + '"' : cell;
  };
  return rows.map(row => row.map(escape).join(',')).join('\n') + '\n';
}

export function exportResults(transactions) {
  return encodeCSV([
    ['transaction_id', 'risk_score'],
    ...transactions.map(tx => [tx.id, tx.score])
  ]);
}
