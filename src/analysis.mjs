const minute = 60_000;
const tenge = 100;
const money = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
export const formatMoney = cents => money.format(cents / tenge) + ' ₸';

export const levels = {
  low: { title: 'Низкий', color: '#5f92ba' },
  medium: { title: 'Средний', color: '#e0ba62' },
  high: { title: 'Высокий', color: '#f47752' }
};
export const riskLevel = score => score >= 70 ? 'high' : score >= 40 ? 'medium' : 'low';
export const byRisk = (a, b) => b.score - a.score || a.time - b.time || a.id.localeCompare(b.id);

export const ruleNames = {
  split: 'Разветвление и сбор',
  cycle: 'Круговой маршрут',
  chain: 'Цепочка посредников',
  transit: 'Быстрый транзит',
  pooling: 'Сбор и вывод',
  burst: 'Серия переводов',
  threshold: 'Дробление под порогом',
  unusual: 'Необычная сумма',
  night: 'Ночное время'
};

function groupBy(items, key) {
  const groups = new Map();
  for (const item of items) {
    const group = key(item);
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(item);
  }
  return groups;
}

function median(values) {
  const ordered = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(ordered.length / 2);
  return ordered.length % 2 ? ordered[mid] : (ordered[mid - 1] + ordered[mid]) / 2;
}

function lowerBound(items, time) {
  let start = 0, end = items.length;
  while (start < end) {
    const center = Math.floor((start + end) / 2);
    if (items[center].time < time) start = center + 1;
    else end = center;
  }
  return start;
}

function within(items = [], start, end) {
  return items.slice(lowerBound(items, start), lowerBound(items, end + 1));
}

const totalAmount = items => items.reduce((sum, tx) => sum + tx.amount, 0);
const ratioIn = (a, b, lo, hi) => b >= a * lo && b <= a * hi;
const percentage = ratio => Math.round(100 * ratio) + '%';
const elapsed = (a, b) => Math.max(1, Math.round((b.time - a.time) / minute)) + ' мин';
const distinct = (items, key) => new Set(items.map(key)).size;
const atNight = tx => Number(tx.stamp.slice(11, 13)) < 6;
const isTransfer = tx => tx.from !== tx.to;

export function analyzeTransactions(input) {
  const sorted = input.slice().sort((a, b) => a.time - b.time || a.id.localeCompare(b.id));
  const sent = groupBy(sorted, tx => tx.from);
  const received = groupBy(sorted, tx => tx.to);
  const evidence = new Map(sorted.map(tx => [tx.id, new Map()]));
  const add = (items, key, points, text) => {
    for (const tx of items) {
      const reasons = evidence.get(tx.id);
      if ((reasons.get(key)?.points ?? 0) < points) {
        reasons.set(key, { key, points, text: typeof text === 'function' ? text(tx) : text });
      }
    }
  };
  const routes = [];
  const recorded = new Set();

  function record(kind, paths, highlight) {
    const signature = kind + paths.map(path => path.map(tx => tx.id).join(',')).join('|');
    if (recorded.has(signature)) return;
    recorded.add(signature);
    const steps = [...new Map(paths.flat().map(tx => [tx.id, tx])).values()].sort((a, b) => a.time - b.time);
    const nodes = [...new Set(steps.flatMap(tx => [tx.from, tx.to]))];
    routes.push({ kind, paths, steps, nodes, highlight });
  }

  for (const operations of sent.values()) {
    const outgoing = operations.filter(isTransfer);
    const amounts = outgoing.map(tx => tx.amount);
    const baseline = median(amounts);
    for (const tx of outgoing) {
      const ratio = tx.amount / baseline;
      if (outgoing.length >= 4 && tx.amount >= 50_000 * tenge && ratio >= 5) {
        add([tx], 'unusual', ratio >= 12 ? 50 : 35, `Сумма в ${money.format(Math.round(ratio * 10) / 10)} раза выше медианы исходящих переводов.`);
      } else if (tx.amount >= 250_000 * tenge) {
        add([tx], 'unusual', 25, `Перевод на ${formatMoney(tx.amount)}. Проверьте назначение крупной операции.`);
      }
      if (atNight(tx)) add([tx], 'night', 8, `Перевод прошёл в ${tx.stamp.slice(11, 16)}, между полуночью и 06:00.`);
    }

    const nightTransfers = outgoing.filter(tx => atNight(tx) && tx.amount >= 15_000 * tenge);
    for (const first of nightTransfers) {
      const window = within(nightTransfers, first.time, first.time + 20 * minute);
      const recipients = distinct(window, tx => tx.to);
      if (recipients >= 4) {
        add(window, 'burst', 74, `Ночью счёт отправил деньги ${recipients} получателям за ${elapsed(window[0], window.at(-1))}.`);
      }
    }
    const largeTransfers = outgoing.filter(tx => tx.amount >= 100_000 * tenge);
    for (const first of largeTransfers) {
      const window = within(largeTransfers, first.time, first.time + 60 * minute);
      const recipients = distinct(window, tx => tx.to);
      if (recipients >= 4) {
        add(window, 'burst', 42, `За час счёт отправил крупные переводы ${recipients} разным получателям.`);
      }
    }

    const nearLimit = outgoing.filter(tx => [50_000, 100_000].some(limit =>
      tx.amount < limit * tenge && tx.amount >= limit * tenge * 0.99
    ));
    for (const pair of groupBy(nearLimit, tx => tx.to).values()) {
      for (const first of pair) {
        const window = within(pair, first.time, first.time + 1440 * minute);
        if (window.length >= 3) {
          add(window, 'threshold', 76, `Один получатель принял ${window.length} переводов чуть ниже 50 000 или 100 000 ₸ за 24 часа.`);
        }
      }
    }
  }

  for (const tx of sorted) {
    if (!isTransfer(tx)) continue;
    if (tx.age <= 30 && tx.amount >= 50_000 * tenge) {
      const incoming = within(received.get(tx.from), tx.time - 2160 * minute, tx.time - 1)
        .filter(item => item.amount >= 10_000 * tenge && isTransfer(item));
      const count = distinct(incoming, item => item.from);
      const total = totalAmount(incoming);
      if (count >= 5 && ratioIn(total, tx.amount, 0.85, 1.05)) {
        add([...incoming, tx], 'pooling', 83, `${count} отправителей пополнили новый счёт. За 36 ч он вывел ${percentage(tx.amount / total)} собранной суммы.`);
        record('pooling', incoming.map(item => [item, tx]), tx.from);
      }
    }
  }

  const nextById = new Map();
  const previous = new Set();
  for (const tx of sorted) {
    if (!isTransfer(tx) || tx.amount < 65_000 * tenge) continue;
    const matches = within(sent.get(tx.to), tx.time + 1, tx.time + 60 * minute)
      .filter(next => next.to !== tx.from && isTransfer(next) && ratioIn(tx.amount, next.amount, 0.82, 1.02));
    if (!matches.length) continue;
    matches.sort((a, b) => Math.abs(a.amount - tx.amount) - Math.abs(b.amount - tx.amount) || a.time - b.time);
    const next = matches[0];
    nextById.set(tx.id, next);
    previous.add(next.id);
    add([tx, next], 'transit', 46, `Счёт ${tx.to} переслал ${percentage(next.amount / tx.amount)} входящей суммы за ${elapsed(tx, next)}.`);
  }

  const visitedLinks = new Set();
  const starts = sorted.filter(tx => !previous.has(tx.id)).concat(sorted.filter(tx => previous.has(tx.id)));
  for (const first of starts) {
    if (!nextById.has(first.id) || visitedLinks.has(first.id)) continue;
    const path = [first], accounts = new Set([first.from, first.to]);
    let next = nextById.get(first.id);
    while (next && !accounts.has(next.to)) {
      visitedLinks.add(path.at(-1).id);
      path.push(next);
      accounts.add(next.to);
      next = nextById.get(next.id);
    }
    if (path.length >= 3) {
      const last = path.at(-1);
      add(path, 'chain', 85, `Сумма прошла ${path.length - 1} промежуточных счёта за ${elapsed(first, last)}.`);
      record('chain', [path], first.to);
    }
  }

  for (const first of sorted) {
    if (!isTransfer(first) || first.amount < 100_000 * tenge) continue;
    const end = first.time + 60 * minute;
    const branches = within(sent.get(first.to), first.time + 1, end)
      .filter(tx => tx.to !== first.from && isTransfer(tx) && ratioIn(first.amount, tx.amount, 0.10, 0.80));
    if (distinct(branches, tx => tx.to) < 2) continue;
    const byTarget = new Map();
    for (const branch of branches) {
      const returns = within(sent.get(branch.to), branch.time + 1, end)
        .filter(tx => ![first.from, first.to, branch.to].includes(tx.to) && ratioIn(branch.amount, tx.amount, 0.85, 1.05));
      for (const tail of returns) {
        if (!byTarget.has(tail.to)) byTarget.set(tail.to, new Map());
        const paths = byTarget.get(tail.to);
        if (!paths.has(branch.to)) paths.set(branch.to, [branch, tail]);
      }
    }
    for (const [target, pathsByBranch] of byTarget) {
      const paths = [...pathsByBranch.values()];
      if (paths.length < 2 || pathsByBranch.has(target)) continue;
      const outgoing = totalAmount(paths.map(path => path[0]));
      const final = totalAmount(paths.map(path => path[1]));
      if (!ratioIn(first.amount, outgoing, 0.80, 1.05) || !ratioIn(first.amount, final, 0.75, 1.05)) continue;
      const last = paths.map(path => path[1]).sort((a, b) => b.time - a.time)[0];
      add([first, ...paths.flat()], 'split', 92, `${formatMoney(final)} (${percentage(final / first.amount)}) сошлись на счёте ${target} через ${paths.length} разных счёта за ${elapsed(first, last)}.`);
      record('split', paths.map(path => [first, ...path]), first.to);
    }
  }

  function findCycle(path, seen, search) {
    const first = path[0], last = path.at(-1);
    const end = Math.min(first.time + 360 * minute, last.time + 125 * minute);
    const outgoing = sent.get(last.to) ?? [];
    for (let index = lowerBound(outgoing, last.time + 1);
      index < outgoing.length && outgoing[index].time <= end && search.remaining > 0; index++) {
      search.remaining--;
      const tx = outgoing[index];
      if (!isTransfer(tx) || !ratioIn(last.amount, tx.amount, 0.93, 1.03)) continue;
      if (tx.to === first.from && path.length >= 2 && ratioIn(first.amount, tx.amount, 0.90, 1.05)) {
        return [...path, tx];
      }
      if (path.length < 4 && !seen.has(tx.to)) {
        const cycle = findCycle([...path, tx], new Set([...seen, tx.to]), search);
        if (cycle) return cycle;
      }
    }
    return null;
  }
  for (const tx of sorted) {
    if (!isTransfer(tx) || tx.amount < 80_000 * tenge) continue;
    const cycle = findCycle([tx], new Set([tx.from, tx.to]), { remaining: 200 });
    if (!cycle) continue;
    const last = cycle.at(-1);
    add(cycle, 'cycle', 87, `${percentage(last.amount / tx.amount)} суммы вернулись на исходный счёт ${tx.from} за ${elapsed(tx, last)}.`);
    record('cycle', [cycle], tx.from);
  }

  const transactions = input.map(tx => {
    const ranked = [...evidence.get(tx.id).values()].sort((a, b) => b.points - a.points);
    const top = ranked.slice(0, 3);
    const first = top[0]?.points ?? 0;
    const supplement = Math.round(top.slice(1).reduce((sum, reason) => sum + reason.points * 0.12, 0));
    const score = Math.min(first >= 70 ? 100 : 69, first + supplement);
    const reasons = top.length ? top : [{ key: 'baseline', text: 'Настроенные признаки риска не сработали.' }];
    return { ...tx, score, level: riskLevel(score), reasons, rules: ranked.map(reason => reason.key) };
  });
  const byId = new Map(transactions.map(tx => [tx.id, tx]));
  const accountIds = new Set([...sent.keys(), ...received.keys()]);
  const accounts = [...accountIds].map(id => {
    const outgoing = (sent.get(id) ?? []).map(tx => byId.get(tx.id));
    const incoming = (received.get(id) ?? []).map(tx => byId.get(tx.id));
    const activity = [...outgoing, ...incoming.filter(tx => tx.from !== id)].sort(byRisk);
    const top = activity[0];
    return {
      id, score: top.score, level: top.level, activity, incoming, outgoing,
      reasons: top.reasons.map((reason, index) => index ? reason.text : top.id + ' · ' + reason.text)
    };
  }).sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  const priorities = { chain: 0, split: 1, cycle: 2, pooling: 3 };
  routes.sort((a, b) => priorities[a.kind] - priorities[b.kind] ||
    b.steps.length - a.steps.length || a.steps[0].time - b.steps[0].time);
  return { transactions, byId, accounts, byAccount: new Map(accounts.map(account => [account.id, account])),
    routes, total: totalAmount(transactions) };
}
