import { formatMoney, levels } from './analysis.mjs';

const color = { route: '#f59c78', edge: '#7298b7', label: '#d6e5f4', current: '#8fc1ff' };

export function mapNeighborhood(data, center, depth, route) {
  const distances = new Map([[center, 0]]);
  let layer = [center];
  for (let step = 1; step <= depth; step++) {
    const next = [];
    for (const id of layer) {
      for (const tx of data.byAccount.get(id).activity) {
        const neighbor = tx.from === id ? tx.to : tx.from;
        if (distances.has(neighbor)) continue;
        distances.set(neighbor, step);
        next.push(neighbor);
      }
    }
    layer = next;
  }
  const routeIds = new Set(route?.nodes ?? []);
  const nodes = [...distances.keys()].sort((a, b) =>
    Number(routeIds.has(b)) - Number(routeIds.has(a)) ||
    distances.get(a) - distances.get(b) ||
    data.byAccount.get(b).score - data.byAccount.get(a).score || a.localeCompare(b)
  );
  const shown = [...new Set([center, ...nodes])].slice(0, 32);
  const visible = new Set(shown);
  const routeEdges = new Set(route?.steps.map(tx => tx.id) ?? []);
  const edgeMap = new Map();
  for (const from of shown) {
    for (const tx of data.byAccount.get(from).outgoing) {
      if (!visible.has(tx.to)) continue;
      const key = from + '|' + tx.to;
      if (!edgeMap.has(key)) edgeMap.set(key, { from, to: tx.to, routeSum: 0, route: false });
      const edge = edgeMap.get(key);
      if (routeEdges.has(tx.id)) {
        edge.route = true;
        edge.routeSum += tx.amount;
      }
    }
  }
  return {
    nodes: shown, edges: [...edgeMap.values()].sort((a, b) => Number(a.route) - Number(b.route)),
    total: nodes.length, distances
  };
}

function arrange(network, route, center, width, height) {
  const positions = new Map();
  const visible = new Set(network.nodes);
  const margin = 88;
  const fieldWidth = width - margin * 2;
  if (route?.kind === 'split') {
    const paths = route.paths;
    const parent = paths[0][0];
    const target = paths[0].at(-1).to;
    const rows = [[parent.from], [parent.to], paths.map(path => path[1].to), [target]];
    rows.forEach((row, column) => row.forEach((id, index) => {
      if (visible.has(id)) positions.set(id, {
        x: margin + fieldWidth * column / 3,
        y: height * 0.49 + (index - (row.length - 1) / 2) * Math.min(74, 245 / row.length)
      });
    }));
  } else if (route?.kind === 'chain') {
    const visiblePath = route.nodes.filter(id => visible.has(id));
    visiblePath.forEach((id, index) => positions.set(id, {
      x: margin + fieldWidth * index / Math.max(1, visiblePath.length - 1), y: height * 0.48
    }));
  } else {
    const inner = (route?.nodes ?? []).filter(id => id !== center && visible.has(id)).slice(0, 10);
    positions.set(center, { x: width / 2, y: height / 2 });
    inner.forEach((id, index) => {
      const angle = (index / inner.length) * Math.PI * 2 - Math.PI / 2;
      positions.set(id, { x: width / 2 + Math.cos(angle) * width * 0.24, y: height / 2 + Math.sin(angle) * 93 });
    });
  }

  const rest = network.nodes.filter(id => !positions.has(id));
  const lanes = [62, height - 63, 122, height - 124];
  const perLane = Math.ceil(rest.length / lanes.length);
  rest.forEach((id, index) => {
    const lane = index % lanes.length;
    const column = Math.floor(index / lanes.length);
    const ratio = (column + 0.5) / Math.max(1, perLane);
    positions.set(id, { x: 64 + (width - 128) * ratio, y: lanes[lane] });
  });
  return positions;
}

export function drawGraph(container, data, center, network, route, choose) {
  const width = Math.max(640, container.clientWidth);
  const height = 430;
  const positions = arrange(network, route, center, width, height);
  const pixelRatio = window.devicePixelRatio || 1;
  const canvas = document.createElement('canvas');
  canvas.width = width * pixelRatio;
  canvas.height = height * pixelRatio;
  canvas.style.width = width + 'px';
  canvas.style.height = height + 'px';
  canvas.setAttribute('aria-hidden', 'true');
  const layer = document.createElement('div');
  layer.className = 'network-layer';
  layer.style.width = width + 'px';
  layer.append(canvas);
  const ctx = canvas.getContext('2d');
  ctx.scale(pixelRatio, pixelRatio);

  const routeCount = network.edges.filter(edge => edge.route).length;
  for (const edge of network.edges) {
    const start = positions.get(edge.from), end = positions.get(edge.to);
    const dx = end.x - start.x, dy = end.y - start.y;
    const length = Math.hypot(dx, dy);
    const shade = edge.route ? color.route : color.edge;
    ctx.strokeStyle = shade;
    ctx.fillStyle = shade;
    ctx.globalAlpha = edge.route ? 0.96 : network.nodes.length > 15 ? 0.23 : 0.55;
    ctx.lineWidth = edge.route ? 2.6 : 1;
    ctx.beginPath();
    if (!length) {
      ctx.arc(start.x + 29, start.y - 5, 15, 0.7, Math.PI * 2 - 0.6);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(start.x + 42, start.y - 13);
      ctx.lineTo(start.x + 34, start.y - 17);
      ctx.lineTo(start.x + 43, start.y - 21);
      ctx.fill();
      continue;
    }
    const angle = Math.atan2(dy, dx);
    const margin = Math.min(length / 3, Math.abs(dx / length) > 0.83 ? 42 : 24);
    const ax = end.x - dx / length * margin, ay = end.y - dy / length * margin;
    ctx.moveTo(start.x, start.y);
    ctx.lineTo(ax, ay);
    ctx.stroke();
    const size = edge.route ? 9 : 6;
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(ax - Math.cos(angle - 0.5) * size, ay - Math.sin(angle - 0.5) * size);
    ctx.lineTo(ax - Math.cos(angle + 0.5) * size, ay - Math.sin(angle + 0.5) * size);
    ctx.fill();
    if (edge.route && length > 120 && routeCount <= 9) {
      const label = formatMoney(edge.routeSum);
      ctx.font = '11px system-ui';
      const x = (start.x + ax) / 2, y = (start.y + ay) / 2 - 9;
      const labelWidth = ctx.measureText(label).width;
      ctx.fillStyle = '#10273c';
      ctx.fillRect(x - labelWidth / 2 - 4, y - 10, labelWidth + 8, 14);
      ctx.fillStyle = color.label;
      ctx.textAlign = 'center';
      ctx.fillText(label, x, y);
    }
  }

  for (const id of network.nodes) {
    const account = data.byAccount.get(id);
    const { x, y } = positions.get(id);
    const node = document.createElement('button');
    node.type = 'button';
    node.className = 'graph-node' + (id === center ? ' current' : '');
    node.style.left = x + 'px';
    node.style.top = y + 'px';
    node.style.setProperty('--node-risk', levels[account.level].color);
    node.textContent = id;
    node.title = `${id} · ${levels[account.level].title} риск · ${account.score} из 100`;
    node.setAttribute('aria-label', node.title);
    node.setAttribute('aria-pressed', String(id === center));
    node.addEventListener('click', () => choose(id));
    layer.append(node);
  }
  container.replaceChildren(layer);
}
