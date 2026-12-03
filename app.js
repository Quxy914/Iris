import { components, edge, groups, node, portTypes, templates } from './components.js';
import { csvText, parseCsv, readCsvFile } from './data.js';
import { connectIssue, graphLimits, restoreGraph } from './graph.js';
import { renderPlot } from './plot.js';

const byId = id => document.getElementById(id);
const viewport = byId('canvas-viewport');
const world = byId('world');
const storageKey = 'iris.workflow.v1:' + new URL('.', import.meta.url).pathname;
const nodeWidth = 181;
const samples = {
  iris: ['鸢尾花', ['sepal_length_cm', 'sepal_width_cm', 'petal_length_cm', 'petal_width_cm', 'species']],
  diabetes: ['糖尿病', ['age', 'sex', 'bmi', 'bp', 's1', 's2', 's3', 's4', 's5', 's6', 'target']],
  wine: ['葡萄酒', ['alcohol', 'malic_acid', 'ash', 'alcalinity_of_ash', 'magnesium', 'total_phenols', 'flavanoids',
    'nonflavanoid_phenols', 'proanthocyanins', 'color_intensity', 'hue', 'od280/od315_of_diluted_wines', 'proline', 'target']],
};
const sampleRequests = new Map();
const states = { idle: '未运行', running: '运行中', success: '成功', error: '失败', skipped: '已跳过', stopped: '已停止' };
const colors = { table: '#449784', model: '#617bd1', transform: '#9773cb' };
const files = new Map();
const fileReads = new Map();
const records = new Map();
const cards = new Map();
const sockets = new Map();
const openFolders = new Set(['通用组件', '机器学习']);
const logs = [];
const camera = { x: 0, y: 0, z: 1 };
let graph = restoreGraph(templates[0]);
let edited = false;
try {
  const saved = localStorage.getItem(storageKey);
  if (saved) {
    graph = restoreGraph(JSON.parse(saved));
    edited = true;
  }
} catch {
  byId('save-state').textContent = '使用内置模板';
}
let selected = graph.nodes.find(item => item.kind === 'forest')?.id || graph.nodes[0]?.id;
let selectedEdge = null;
let library = 'components';
let inspector = 'params';
let wire = null;
let cursor = null;
let gesture = null;
let worker = null;
const profile = 'public';
let resultFocus;
let paths = [];

function el(tag, className = '', text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function button(text, className, click) {
  const element = el('button', className, text);
  element.type = 'button';
  element.addEventListener('click', click);
  return element;
}

function icon(name) {
  const element = el('span', 'icon icon-' + name);
  element.setAttribute('aria-hidden', 'true');
  return element;
}

function glyph(group) {
  const element = el('span', 'node-glyph group-' + group);
  element.append(icon(groups[group][1]));
  return element;
}

const findNode = id => graph.nodes.find(item => item.id === id);
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const socketKey = (id, direction, key) => [id, direction, key].join('/');
const statusElement = status => el('span', 'state ' + status, states[status]);

function elapsed(ms) {
  if (!Number.isFinite(ms)) return '—';
  if (ms < 1) return '< 1 ms';
  return ms < 1000 ? Math.round(ms) + ' ms' : (ms / 1000).toFixed(2) + ' s';
}

function notify(text = '') {
  const notice = byId('notice');
  notice.textContent = text;
  notice.hidden = !text;
}

function persist() {
  edited = true;
  try {
    localStorage.setItem(storageKey, JSON.stringify(graph));
    byId('save-state').textContent = '已保存在本机';
  } catch {
    byId('save-state').textContent = '仅保留当前页面';
  }
}

function tabs(selector, key, value) {
  for (const tab of document.querySelectorAll(selector)) tab.setAttribute('aria-pressed', String(tab.dataset[key] === value));
}

function renderLibrary() {
  tabs('[data-library]', 'library', library);
  const root = byId('library-items');
  const search = byId('library-search');
  const filter = search.value.trim().toLowerCase();
  search.placeholder = library === 'components' ? '搜索组件' : '搜索模板';
  search.setAttribute('aria-label', search.placeholder);
  root.replaceChildren();
  if (library === 'templates') {
    for (const template of templates) {
      if (!(template.title + template.description).toLowerCase().includes(filter)) continue;
      const card = button('', 'template-card', () => loadTemplate(template));
      const needsLocal = template.nodes.some(requiresLocal);
      card.disabled = Boolean(worker) || (profile === 'public' && needsLocal);
      card.append(el('strong', '', template.title), el('span', '', template.description));
      if (needsLocal) card.append(el('small', 'execution-tag', '本机 Python'));
      root.append(card);
    }
  } else {
    const folders = new Map();
    for (const [key, [name, symbol, folderName]] of Object.entries(groups)) {
      const matches = Object.entries(components).filter(([, definition]) =>
        definition.group === key && (folderName + ' ' + name + ' ' + definition.name + ' ' + definition.description).toLowerCase().includes(filter));
      if (!matches.length) continue;
      const section = el('details', 'library-section group-' + key);
      section.open = true;
      const title = el('summary');
      title.append(el('i', 'group-mark'), el('span', '', name));
      section.append(title);
      for (const [kind, definition] of matches) {
        const control = button('', 'component', () => addNode(kind));
        control.disabled = Boolean(worker) || (profile === 'public' && definition.local);
        control.draggable = !control.disabled;
        control.dataset.component = kind;
        control.title = definition.local && profile === 'public' ? '请在本机工作台中运行此组件' : '点击添加或拖到画布';
        control.append(icon(symbol), el('span', '', definition.name), el('span', 'component-add', '+'));
        control.addEventListener('dragstart', event => {
          event.dataTransfer.effectAllowed = 'copy';
          event.dataTransfer.setData('application/x-iris-component', kind);
        });
        section.append(control);
      }
      let folder = folders.get(folderName);
      if (!folder) {
        folder = el('details', 'library-folder');
        folder.open = openFolders.has(folderName) || Boolean(filter);
        folder.addEventListener('toggle', () => {
          if (filter || !folder.isConnected) return;
          if (folder.open) openFolders.add(folderName);
          else openFolders.delete(folderName);
        });
        folder.append(el('summary', '', folderName));
        folders.set(folderName, folder);
        root.append(folder);
      }
      folder.append(section);
    }
  }
  if (!root.childElementCount) root.append(el('p', 'small-note', '没有匹配的结果。'));
}

function getWorldPoint({ x, y }) {
  return { x: (x - camera.x) / camera.z, y: (y - camera.y) / camera.z };
}

function mousePoint(event) {
  const area = viewport.getBoundingClientRect();
  return { x: event.clientX - area.left, y: event.clientY - area.top };
}

function addNode(kind, point) {
  if (worker || !Object.hasOwn(components, kind)) return;
  if (profile === 'public' && components[kind].local) return notify('此组件可在本机工作台中运行。');
  if (graph.nodes.length >= graphLimits.nodes) return notify('工作流最多包含 ' + graphLimits.nodes + ' 个节点。');
  const center = getWorldPoint({ x: viewport.clientWidth / 2, y: viewport.clientHeight / 2 });
  let x = point?.x ?? center.x - nodeWidth / 2;
  let y = point?.y ?? center.y - 45;
  if (!point) {
    const occupied = () => graph.nodes.some(item => Math.abs(item.x - x) < nodeWidth + 18 && Math.abs(item.y - y) < 115);
    for (let step = 0; step < graph.nodes.length && occupied(); step += 1) {
      x += step % 3 === 2 ? -84 : 42;
      y += 120;
    }
  }
  const item = node(crypto.randomUUID(), kind, Math.round(clamp(x, -graphLimits.extent, graphLimits.extent)),
    Math.round(clamp(y, -graphLimits.extent, graphLimits.extent)));
  graph.nodes.push(item);
  selected = item.id;
  selectedEdge = null;
  inspector = 'params';
  wire = null;
  cursor = null;
  graphChanged();
  const left = item.x * camera.z + camera.x;
  const top = item.y * camera.z + camera.y;
  if (left < 0 || top < 0 || left + nodeWidth * camera.z > viewport.clientWidth || top + 107 * camera.z > viewport.clientHeight) {
    camera.x = viewport.clientWidth / 2 - (item.x + nodeWidth / 2) * camera.z;
    camera.y = viewport.clientHeight / 2 - (item.y + 50) * camera.z;
    updateCamera();
  }
}

function loadTemplate(template) {
  if (worker || (graph.nodes.length && (edited || records.size || files.size)
    && !window.confirm('载入后会替换当前画布。继续吗？'))) return;
  replaceGraph(template);
}

function replaceGraph(template) {
  graph = restoreGraph(template);
  files.clear();
  fileReads.clear();
  selected = graph.nodes.find(item => item.kind === 'forest')?.id || graph.nodes[0]?.id;
  selectedEdge = null;
  inspector = 'params';
  wire = null;
  cursor = null;
  graphChanged();
  fit();
}

function requiresLocal(item) {
  return components[item.kind].local || (item.kind === 'forest' && item.params.task === 'regression');
}

function graphChanged() {
  notify();
  persist();
  renderGraph();
  clearResults();
  renderInspector();
}

function removeNode(id) {
  if (worker || !findNode(id)) return;
  graph.nodes = graph.nodes.filter(item => item.id !== id);
  graph.edges = graph.edges.filter(item => item.source !== id && item.target !== id);
  files.delete(id);
  fileReads.delete(id);
  if (wire?.id === id) {
    wire = null;
    cursor = null;
  }
  selected = undefined;
  selectedEdge = null;
  graphChanged();
}

function removeEdge(connection) {
  if (worker || !graph.edges.includes(connection)) return;
  graph.edges = graph.edges.filter(item => item !== connection);
  selectedEdge = null;
  graphChanged();
}

function selectNode(id, tab) {
  if (!findNode(id)) return;
  if (tab || selected !== id) inspector = tab || 'params';
  selected = id;
  selectedEdge = null;
  refreshCards();
  renderInspector();
  draw();
}

function startWire(port, point = null) {
  wire = port;
  cursor = point;
  notify();
  updateSockets();
  draw();
}

function clearWire() {
  wire = null;
  cursor = null;
  updateSockets();
  draw();
}

function connect(port) {
  if (!wire || worker) return;
  const connection = edge(wire.id, wire.port, port.id, port.port);
  const error = connectIssue(graph, connection);
  if (error) {
    notify(error);
    return;
  }
  graph.edges.push(connection);
  wire = null;
  cursor = null;
  selected = port.id;
  selectedEdge = null;
  inspector = 'params';
  graphChanged();
}

function updateSockets() {
  for (const socket of sockets.values()) {
    const port = socket.dataset;
    const active = wire && port.direction === 'output' && port.id === wire.id && port.port === wire.port;
    const compatible = wire && port.direction === 'input' && port.type === wire.type && port.id !== wire.id
      && !graph.edges.some(item => item.target === port.id && item.input === port.port);
    socket.classList.toggle('active', Boolean(active));
    socket.classList.toggle('compatible', Boolean(compatible));
  }
  byId('canvas-hint').textContent = wire ? '选择匹配的输入端口。按 Esc 取消。' : '拖动或依次点击输出、输入端口来连线';
}

function caption(item) {
  const { params } = item;
  if (item.kind === 'sample') return ({ iris: '鸢尾花 · 150 条', diabetes: '糖尿病 · 442 条', wine: '葡萄酒 · 178 条' })[params.dataset];
  if (item.kind === 'csv') return files.get(item.id)?.name || '选择本机 CSV';
  if (item.kind === 'preview') return '前 ' + params.rows + ' 行';
  if (item.kind === 'split') return '训练 ' + (100 - params.test) + '% · 测试 ' + params.test + '%';
  if (item.kind === 'forest') return params.trees + ' 棵树 · 深度 ' + params.depth;
  if (item.kind === 'regression') return 'L2 强度 ' + params.penalty;
  if (item.kind === 'shap') return '解释前 ' + params.rows + ' 行';
  return groups[components[item.kind].group][0];
}

function renderGraph() {
  world.replaceChildren();
  cards.clear();
  sockets.clear();
  for (const item of graph.nodes) {
    const definition = components[item.kind];
    const card = el('article', 'flow-node group-' + definition.group);
    card.dataset.nodeId = item.id;
    card.dataset.kind = item.kind;
    const head = button('', 'node-head', () => selectNode(item.id));
    head.setAttribute('aria-label', '选择' + definition.name + '节点');
    const dot = el('i', 'node-dot');
    dot.setAttribute('aria-hidden', 'true');
    head.append(glyph(definition.group), el('span', '', definition.name), dot);
    const subtitle = el('div', 'node-caption');
    const text = el('small');
    const time = el('small', 'elapsed');
    subtitle.append(text, time);
    const ports = el('div', 'ports');
    for (const [direction, list] of [['input', definition.inputs], ['output', definition.outputs]]) {
      const column = el('div', 'port-col');
      for (const port of list) {
        const socket = button(port.label, 'port ' + direction + ' ' + port.type, () => {
          if (worker) return;
          if (direction === 'output') {
            if (wire?.id === item.id && wire.port === port.key) clearWire();
            else startWire(socket.dataset);
          } else if (wire) connect(socket.dataset);
          else selectNode(item.id, 'params');
        });
        Object.assign(socket.dataset, { id: item.id, direction, port: port.key, type: port.type });
        socket.setAttribute('aria-label', definition.name + '的' + (direction === 'input' ? '输入' : '输出') + '「' + port.label + '」');
        socket.title = (direction === 'input' ? '输入 · ' : '输出 · ') + portTypes[port.type];
        socket.classList.toggle('connected', graph.edges.some(link => direction === 'input'
          ? link.target === item.id && link.input === port.key : link.source === item.id && link.output === port.key));
        sockets.set(socketKey(item.id, direction, port.key), socket);
        column.append(socket);
      }
      ports.append(column);
    }
    card.append(head, subtitle, ports);
    world.append(card);
    cards.set(item.id, { card, head, dot, text, time });
    position(item);
  }
  byId('workflow-name').value = graph.title;
  byId('canvas-count').textContent = graph.nodes.length + ' 个节点 · ' + graph.edges.length + ' 条连线';
  byId('canvas-empty').hidden = Boolean(graph.nodes.length);
  updateSockets();
  refreshCards();
  draw();
}

function refreshCards() {
  for (const item of graph.nodes) {
    const view = cards.get(item.id);
    const record = records.get(item.id);
    const status = record?.status || 'idle';
    view.card.classList.toggle('selected', selected === item.id);
    view.card.dataset.status = status;
    view.head.setAttribute('aria-pressed', String(selected === item.id));
    view.dot.className = 'node-dot ' + status;
    view.dot.title = states[status];
    view.text.textContent = status === 'idle' ? caption(item) : states[status];
    view.time.textContent = record?.ms === undefined ? '' : elapsed(record.ms);
  }
}

function position(item) {
  cards.get(item.id).card.style.transform = 'translate(' + item.x + 'px,' + item.y + 'px)';
}

function bounds() {
  if (!graph.nodes.length) return { x: 0, y: 0, w: 500, h: 400 };
  const x = Math.min(...graph.nodes.map(item => item.x));
  const y = Math.min(...graph.nodes.map(item => item.y));
  return { x, y, w: Math.max(...graph.nodes.map(item => item.x + nodeWidth)) - x,
    h: Math.max(...graph.nodes.map(item => item.y + cards.get(item.id).card.offsetHeight)) - y };
}

function updateCamera() {
  world.style.transform = 'translate(' + camera.x + 'px,' + camera.y + 'px) scale(' + camera.z + ')';
  byId('zoom-level').textContent = Math.round(camera.z * 100) + '%';
  draw();
}

function fit() {
  if (!viewport.clientWidth || !viewport.clientHeight) return;
  const { x, y, w, h } = bounds();
  const margin = viewport.clientWidth < 500 ? 32 : 68;
  camera.z = graph.nodes.length ? clamp(Math.min((viewport.clientWidth - margin) / w,
    (viewport.clientHeight - 115) / h), .24, 1.1) : 1;
  camera.x = (viewport.clientWidth - w * camera.z) / 2 - x * camera.z;
  camera.y = (viewport.clientHeight - h * camera.z) / 2 - y * camera.z - 9;
  updateCamera();
}

function zoom(by, point = { x: viewport.clientWidth / 2, y: viewport.clientHeight / 2 }) {
  const anchor = getWorldPoint(point);
  camera.z = clamp(camera.z * by, .22, 2.5);
  camera.x = point.x - anchor.x * camera.z;
  camera.y = point.y - anchor.y * camera.z;
  updateCamera();
}

function surface(canvas) {
  const box = canvas.getBoundingClientRect();
  if (!box.width || !box.height) return null;
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  const width = Math.round(box.width * ratio);
  const height = Math.round(box.height * ratio);
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) return null;
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.clearRect(0, 0, box.width, box.height);
  return { context, width: box.width, height: box.height };
}

function draw() {
  const drawing = surface(byId('edges'));
  if (!drawing) return;
  const { context } = drawing;
  const box = viewport.getBoundingClientRect();
  const anchor = (id, direction, key) => {
    const socket = sockets.get(socketKey(id, direction, key));
    if (!socket) return null;
    const rect = socket.getBoundingClientRect();
    return { x: (direction === 'input' ? rect.left : rect.right) - box.left, y: (rect.top + rect.bottom) / 2 - box.top };
  };
  paths = [];
  function trace(from, to, color, connection) {
    if (!from || !to) return;
    const step = Math.max(29, Math.abs(to.x - from.x) * .43);
    const a = { x: from.x + step, y: from.y };
    const b = { x: to.x - step, y: to.y };
    if (connection) paths.push({ connection, from, to, a, b });
    context.strokeStyle = color;
    context.lineWidth = selectedEdge === connection ? 3 : 1.7;
    context.setLineDash(connection ? [] : [5, 4]);
    context.beginPath();
    context.moveTo(from.x, from.y);
    context.bezierCurveTo(a.x, a.y, b.x, b.y, to.x, to.y);
    context.stroke();
  }
  for (const link of graph.edges) {
    const output = sockets.get(socketKey(link.source, 'output', link.output));
    trace(anchor(link.source, 'output', link.output), anchor(link.target, 'input', link.input),
      colors[output?.dataset.type] || colors.table, link);
  }
  if (wire && cursor) trace(anchor(wire.id, 'output', wire.port), cursor, colors[wire.type]);
  const minimap = surface(byId('minimap'));
  if (minimap && graph.nodes.length) drawMinimap(minimap);
}

function drawMinimap({ context, width, height }) {
  const { x, y, w, h } = bounds();
  const scale = Math.min((width - 16) / w, (height - 12) / h);
  const dx = (width - w * scale) / 2 - x * scale;
  const dy = (height - h * scale) / 2 - y * scale;
  const tint = { model: '#7897cc', prepare: '#ac94cb', explain: '#ba91b2', evaluate: '#c6a572' };
  for (const item of graph.nodes) {
    context.fillStyle = tint[components[item.kind].group] || '#86b7a3';
    context.fillRect(dx + item.x * scale, dy + item.y * scale, nodeWidth * scale, 100 * scale);
  }
  const corner = getWorldPoint({ x: 0, y: 0 });
  context.strokeStyle = '#5e8373';
  context.strokeRect(dx + corner.x * scale, dy + corner.y * scale,
    viewport.clientWidth * scale / camera.z, viewport.clientHeight * scale / camera.z);
}

function hitEdge(point) {
  for (const { connection, from, to, a, b } of [...paths].reverse()) {
    const steps = Math.max(20, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / 7));
    for (let index = 0; index <= steps; index += 1) {
      const t = index / steps;
      const s = 1 - t;
      const axis = key => s ** 3 * from[key] + 3 * s * s * t * a[key] + 3 * s * t * t * b[key] + t ** 3 * to[key];
      if (Math.hypot(point.x - axis('x'), point.y - axis('y')) <= 7) return connection;
    }
  }
  return null;
}

viewport.addEventListener('pointerdown', event => {
  if (gesture || event.button !== 0 || event.target.closest('.zoom-controls, .notice')) return;
  const point = mousePoint(event);
  const port = event.target.closest('.port');
  const head = event.target.closest('.node-head');
  if (port && !worker && port.dataset.direction === 'output') {
    gesture = { kind: 'wire', pointer: event.pointerId, point, port: port.dataset };
  } else if (head && !worker) {
    const item = findNode(head.closest('.flow-node').dataset.nodeId);
    gesture = { kind: 'node', pointer: event.pointerId, point, item, x: item.x, y: item.y };
  } else if (!event.target.closest('.flow-node')) {
    gesture = { kind: 'pan', pointer: event.pointerId, point, x: camera.x, y: camera.y };
  }
});

window.addEventListener('pointermove', event => {
  if (gesture?.pointer === event.pointerId) {
    const point = mousePoint(event);
    const dx = point.x - gesture.point.x;
    const dy = point.y - gesture.point.y;
    if (!gesture.moved && Math.hypot(dx, dy) < 4) return;
    gesture.moved = true;
    if (gesture.kind === 'wire') {
      if (wire !== gesture.port) startWire(gesture.port, point);
      cursor = point;
      draw();
    } else if (gesture.kind === 'node') {
      const { item } = gesture;
      item.x = Math.round(clamp(gesture.x + dx / camera.z, -graphLimits.extent, graphLimits.extent));
      item.y = Math.round(clamp(gesture.y + dy / camera.z, -graphLimits.extent, graphLimits.extent));
      position(item);
      draw();
    } else {
      viewport.classList.add('panning');
      camera.x = gesture.x + dx;
      camera.y = gesture.y + dy;
      updateCamera();
    }
  } else if (wire && event.target.closest?.('#canvas-viewport')) {
    cursor = mousePoint(event);
    draw();
  }
});

window.addEventListener('pointerup', event => {
  if (gesture?.pointer !== event.pointerId) return;
  const current = gesture;
  gesture = null;
  if (current.kind === 'wire' && current.moved) {
    const port = document.elementFromPoint(event.clientX, event.clientY)?.closest('.port.input');
    if (port) connect(port.dataset);
    else clearWire();
  } else if (current.kind === 'node' && current.moved) {
    selectNode(current.item.id);
    persist();
  } else if (current.kind === 'pan') {
    viewport.classList.remove('panning');
    if (!current.moved) {
      selected = undefined;
      selectedEdge = hitEdge(mousePoint(event));
      clearWire();
      refreshCards();
      renderInspector();
    }
  }
});

window.addEventListener('pointercancel', event => {
  if (gesture?.pointer !== event.pointerId) return;
  if (gesture.kind === 'node' && gesture.moved) persist();
  if (gesture.kind === 'wire') clearWire();
  viewport.classList.remove('panning');
  gesture = null;
});

viewport.addEventListener('dragover', event => {
  if (!worker && event.dataTransfer.types.includes('application/x-iris-component')) {
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  }
});
viewport.addEventListener('drop', event => {
  const kind = event.dataTransfer.getData('application/x-iris-component');
  if (worker || !Object.hasOwn(components, kind)) return;
  event.preventDefault();
  const point = getWorldPoint(mousePoint(event));
  addNode(kind, { x: point.x - nodeWidth / 2, y: point.y - 40 });
});
viewport.addEventListener('wheel', event => {
  if (!event.ctrlKey && !event.metaKey) return;
  event.preventDefault();
  zoom(event.deltaY < 0 ? 1.12 : 1 / 1.12, mousePoint(event));
}, { passive: false });
window.addEventListener('keydown', event => {
  if (byId('result-dialog').open) return;
  if (event.key === 'Escape' && wire) {
    notify();
    clearWire();
  }
  if (event.key === 'Delete' && !worker && !event.target.closest?.('input, select, textarea, [contenteditable]')) {
    if (selectedEdge) removeEdge(selectedEdge);
    else if (selected) removeNode(selected);
  }
});

function knownColumns(id, visited = new Set()) {
  if (visited.has(id)) return [];
  visited.add(id);
  const item = findNode(id);
  if (!item) return [];
  const computed = records.get(id)?.report?.columns;
  if (computed) return computed;
  if (item.kind === 'sample') return samples[item.params.dataset]?.[1] || [];
  if (item.kind === 'csv') return files.get(id)?.table.columns || [];
  const origin = graph.edges.find(link => link.target === id && link.input === 'data');
  const columns = origin ? knownColumns(origin.source, visited) : [];
  if (item.kind !== 'select' || !item.params.columns.trim()) return columns;
  const requested = item.params.columns.trim();
  return columns.includes(requested) ? [requested] : requested.split(/[,，\n]/).map(name => name.trim()).filter(Boolean);
}

function fieldControl(item, field, columns) {
  const container = el('div', 'parameter');
  const label = el('label', 'field');
  label.append(el('span', '', field.label));
  const saved = item.params[field.key];
  let input;
  if (field.kind === 'choice' || (field.kind === 'column' && columns.length)) {
    input = el('select', 'input');
    const options = field.choices ? [...field.choices] : [['', '自动选择'], ...columns.map(value => [value, value])];
    if (!field.choices && saved && !columns.includes(saved)) options.push([saved, saved + '（上游未找到）']);
    for (const [value, title] of options) {
      const option = el('option', '', title);
      option.value = value;
      input.append(option);
    }
  } else {
    input = el('input', 'input');
    input.type = field.kind === 'number' ? 'number' : 'text';
    if (field.kind === 'number') {
      input.min = String(field.min);
      input.max = String(field.max);
      input.step = String(field.step);
      input.required = true;
    } else {
      input.maxLength = 1024;
      if (field.kind === 'columns') input.placeholder = '可用逗号分隔多个列名';
    }
  }
  input.dataset.param = field.key;
  input.value = saved;
  input.disabled = Boolean(worker);
  input.addEventListener('change', () => {
    if (worker) return;
    if (!input.validity.valid) {
      input.value = item.params[field.key];
      notify('请按区间和步长设置「' + field.label + '」。');
      return;
    }
    item.params[field.key] = field.kind === 'number' ? input.valueAsNumber : input.value.trim();
    notify();
    persist();
    clearResults();
    if (field.key === 'target' || field.key === 'dataset') renderInspector();
  });
  label.append(input);
  if (field.hint) label.append(el('span', 'field-hint', field.hint));
  container.append(label);
  if (field.key === 'features' && columns.length && !columns.some(name => /[,，\n]/.test(name))) {
    const target = item.params.target || (Object.hasOwn(item.params, 'target') ? columns.at(-1) : undefined);
    const candidates = columns.filter(name => name !== target);
    if (candidates.length) container.append(featurePicker(candidates, input));
  }
  return container;
}

function predictionFields(item) {
  const upstream = graph.edges.find(link => link.target === item.id && link.input === 'model');
  if (!upstream) return null;
  const fitted = records.get(upstream.source)?.report?.modelDownload?.model;
  const origin = findNode(upstream.source);
  let names = fitted?.featureNames;
  const explicit = origin?.params.features?.trim();
  if (!names && explicit) names = explicit.split(/[,，\n]/).map(value => value.trim()).filter(Boolean);
  if (!names && ['forest', 'regression'].includes(origin?.kind)) {
    const source = graph.edges.find(link => link.target === origin.id && link.input === 'data');
    const columns = source ? knownColumns(source.source) : [];
    const target = origin.params.target || columns.at(-1);
    if (columns.length && ['species', 'target'].some(name => columns.includes(name))) names = columns.filter(name => name !== target);
  }
  if (!names?.length) return null;
  let values;
  try {
    values = JSON.parse(item.params.values || '{}');
    if (!values || typeof values !== 'object' || Array.isArray(values)
      || Object.keys(values).some(name => !names.includes(name) || !Number.isFinite(values[name]))) return null;
  } catch {
    return null;
  }
  const panel = el('div', 'params-grid');
  panel.append(el('p', 'field-hint', '留空的特征使用训练中位数。'));
  names.forEach((name, index) => {
    const label = el('label', 'field');
    const control = el('input', 'input');
    control.type = 'number';
    control.step = 'any';
    control.disabled = Boolean(worker);
    control.value = String(Object.hasOwn(values, name) ? values[name] : '');
    if (Number.isFinite(fitted?.medians?.[index])) control.placeholder = String(fitted.medians[index]);
    control.addEventListener('change', () => {
      if (worker || !control.validity.valid) return;
      const next = { ...values };
      if (control.value) Object.defineProperty(next, name, { value: control.valueAsNumber, enumerable: true, configurable: true });
      else delete next[name];
      const json = JSON.stringify(next);
      if (json.length > 1024) {
        control.value = String(Object.hasOwn(values, name) ? values[name] : '');
        notify('输入的特征值超过可保存的长度。');
        return;
      }
      values = next;
      item.params.values = json;
      persist();
      clearResults();
    });
    label.append(el('span', '', name), control);
    panel.append(label);
  });
  return panel;
}

function featurePicker(candidates, input) {
  const panel = el('details', 'feature-picker');
  panel.append(el('summary', '', '从上游数据勾选特征'));
  const list = el('div', 'feature-options');
  const checks = candidates.map(name => {
    const label = el('label');
    const check = el('input');
    check.type = 'checkbox';
    check.value = name;
    check.disabled = input.disabled;
    label.append(check, el('span', '', name));
    list.append(label);
    check.addEventListener('change', () => {
      const selected = new Set(input.value.split(/[,，\n]/).map(value => value.trim()).filter(Boolean));
      if (check.checked) selected.add(name);
      else selected.delete(name);
      const next = [...selected].join(', ');
      if (next.length > input.maxLength) {
        check.checked = !check.checked;
        notify('特征列参数超过可保存的长度。');
        return;
      }
      input.value = next;
      input.dispatchEvent(new Event('change'));
    });
    return check;
  });
  const sync = () => {
    const selected = new Set(input.value.split(/[,，\n]/).map(value => value.trim()));
    for (const check of checks) check.checked = selected.has(check.value);
  };
  input.addEventListener('input', sync);
  sync();
  panel.append(list);
  return panel;
}

const acceptedAssets = {
  model: ['.json', 8], crystal: ['.cif', 1], image: ['.png,.jpg,.jpeg,.tif,.tiff,.bmp', 8],
  images: ['.zip,.png,.jpg,.jpeg,.tif,.tiff,.bmp', 12],
};

async function localAsset(file, extension) {
  const [formats, max] = acceptedAssets[extension];
  if (!formats.split(',').some(suffix => file.name.toLowerCase().endsWith(suffix))) {
    throw new Error('请选择支持的文件类型（' + formats + '）。');
  }
  if (file.size > max * 1024 * 1024) throw new Error('文件大小上限为 ' + max + ' MB。');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const chunks = [];
  for (let index = 0; index < bytes.length; index += 16384) {
    chunks.push(String.fromCharCode(...bytes.subarray(index, index + 16384)));
  }
  return { name: file.name, asset: { name: file.name, bytes: btoa(chunks.join('')) } };
}

function importControl(item, extension) {
  const label = el('label', 'upload field');
  const input = el('input');
  input.type = 'file';
  input.accept = extension ? acceptedAssets[extension][0] : '.csv,text/csv';
  input.disabled = Boolean(worker);
  const loaded = files.get(item.id);
  const info = el('span', 'field-hint', loaded ? '已载入 ' + loaded.name + (loaded.table ? ' · ' + loaded.table.rows.length + ' 行' : '')
    : '文件只在当前页面使用。刷新后需要重新选择。');
  input.addEventListener('change', async () => {
    const [file] = input.files;
    if (!file || worker) return;
    const revision = Symbol();
    fileReads.set(item.id, revision);
    notify();
    info.textContent = '正在读取文件…';
    updateRunButton();
    try {
      const payload = extension ? await localAsset(file, extension) : { name: file.name, table: await readCsvFile(file) };
      if (fileReads.get(item.id) !== revision || !findNode(item.id)) return;
      files.set(item.id, payload);
      clearResults();
    } catch (error) {
      if (fileReads.get(item.id) === revision) notify(error.message);
    } finally {
      if (fileReads.get(item.id) === revision) {
        fileReads.delete(item.id);
        updateRunButton();
        if (selected === item.id && inspector === 'params') renderInspector();
      }
    }
  });
  label.append(el('span', '', extension ? '本机文件' : '本机 CSV 文件'), input, info);
  return label;
}

function datasetActions(item) {
  const actions = el('div', 'upload-preview');
  const uploaded = files.get(item.id)?.table;
  const sample = item.kind === 'sample' ? samples[item.params.dataset] : null;
  if (!uploaded && !sample) return actions;
  const name = sample?.[0] || files.get(item.id).name;
  if (uploaded) actions.append(el('span', 'muted', uploaded.rows.length + ' 行 · ' + uploaded.columns.length + ' 列'));
  actions.append(button('预览样本', 'button secondary', async event => {
    const trigger = event.currentTarget;
    try {
      const table = uploaded || await getSample(item.params.dataset);
      if (!trigger.isConnected) return;
      const preview = { title: '数据预览', columns: table.columns, rows: table.rows.slice(0, 30), count: table.rows.length };
      showResults(name, root => {
        root.append(resultTable(preview));
        const tools = el('div', 'result-toolbar');
        tools.append(button('导出原始样本 CSV', 'button secondary', () => download(table)));
        root.append(tools);
      });
    } catch {
      notify('无法读取内置数据，请稍后重试。');
    }
  }));
  return actions;
}

function connectionName(link) {
  const from = components[findNode(link.source).kind];
  const to = components[findNode(link.target).kind];
  const output = from.outputs.find(port => port.key === link.output);
  const input = to.inputs.find(port => port.key === link.input);
  return { type: portTypes[output.type], title: from.name + ' · ' + output.label + ' → ' + to.name + ' · ' + input.label };
}

function wiringDetails(item) {
  const section = el('section', 'connections');
  section.append(el('h3', '', '端口与连线'));
  const attached = graph.edges.filter(link => link.source === item.id || link.target === item.id);
  for (const link of attached) {
    const row = el('div', 'connection');
    const remove = button('×', 'icon-button', () => removeEdge(link));
    const { title } = connectionName(link);
    remove.title = '移除此连线';
    remove.setAttribute('aria-label', '移除 ' + title);
    remove.disabled = Boolean(worker);
    row.append(el('span', '', title), remove);
    section.append(row);
  }
  const { inputs } = components[item.kind];
  for (const port of inputs) {
    if (!port.optional && !attached.some(link => link.target === item.id && link.input === port.key)) {
      section.append(el('p', 'small-note', '待连接输入 · ' + port.label + '（' + portTypes[port.type] + '）'));
    }
  }
  if (!attached.length && !inputs.length) section.append(el('p', 'small-note', '用输出端口连接下游组件。'));
  return section;
}

function resultTable(table) {
  const section = el('section', 'result-section');
  const wrap = el('div', 'scroll-table');
  wrap.tabIndex = 0;
  wrap.setAttribute('aria-label', table.title);
  const view = el('table', 'result-table');
  const head = view.createTHead().insertRow();
  for (const key of table.columns) {
    const cell = el('th', '', key);
    cell.scope = 'col';
    head.append(cell);
  }
  const body = view.createTBody();
  for (const entry of table.rows) {
    const row = body.insertRow();
    for (const value of entry) row.insertCell().textContent = value === '' ? '—' : value;
  }
  wrap.append(view);
  section.append(el('h3', '', table.title), wrap);
  if (table.rows.length < table.count) section.append(el('p', 'muted', '显示前 ' + table.rows.length + ' 行 · 共 ' + table.count + ' 行'));
  return section;
}

function download(table) {
  downloadFile(csvText([table.columns, ...table.rows]), 'text/csv;charset=utf-8', 'iris-node-result.csv');
}

function downloadFile(data, type, name) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const anchor = el('a');
  anchor.href = url;
  anchor.download = name;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function imageResult(encoded) {
  const image = el('img', 'result-image');
  const url = URL.createObjectURL(pngBlob(encoded));
  const release = () => URL.revokeObjectURL(url);
  image.addEventListener('load', release, { once: true });
  image.addEventListener('error', release, { once: true });
  image.alt = '节点计算生成的图像';
  image.src = url;
  return image;
}

function pngBlob(encoded) {
  const bytes = Uint8Array.from(atob(encoded), character => character.charCodeAt(0));
  return new Blob([bytes], { type: 'image/png' });
}

function showResults(title, content) {
  const dialog = byId('result-dialog');
  byId('result-dialog-title').textContent = title;
  const body = byId('result-dialog-body');
  body.replaceChildren();
  if (!dialog.open) {
    resultFocus = document.activeElement;
    dialog.showModal();
  }
  content(body);
}

function renderResult(root, record, expanded = false) {
  if (!record) {
    root.append(el('p', 'small-note', '运行工作流后查看这个节点的结果。'));
    return;
  }
  const summary = el('div', 'result-header');
  summary.append(statusElement(record.status), el('span', 'muted', '耗时 ' + elapsed(record.ms)));
  root.append(summary);
  const report = record.report;
  const toolbar = el('div', 'result-toolbar');
  if (!expanded && report) toolbar.append(button('查看完整结果', 'button secondary', () => {
    const item = findNode(record.id);
    showResults(components[item.kind].name + ' · 运行结果', body => renderResult(body, record, true));
  }));
  if (report?.metrics?.length) {
    const grid = el('dl', 'result-metrics');
    for (const [key, value] of report.metrics) {
      const tile = el('div', 'metric');
      tile.append(el('dt', '', key), el('dd', '', value));
      grid.append(tile);
    }
    root.append(grid);
  }
  let canvas;
  if (report?.plot) {
    canvas = renderPlot(report.plot);
    root.append(canvas);
  }
  if (report?.image) root.append(imageResult(report.image));
  for (const table of report?.tables || []) root.append(resultTable(table));
  if (report?.download) toolbar.append(button('导出 CSV', 'button secondary', () => download(report.download)));
  if (canvas || report?.image) toolbar.append(button('导出图表 PNG', 'button secondary', () => {
    if (canvas) {
      canvas.toBlob(blob => {
        if (blob) downloadFile(blob, 'image/png', 'iris-chart.png');
      }, 'image/png');
    } else downloadFile(pngBlob(report.image), 'image/png', 'iris-chart.png');
  }));
  if (report?.modelDownload) {
    const model = report.modelDownload;
    const name = model.format === 'iris-recipe-v1' ? '导出训练配方（含训练数据）' : '保存模型';
    toolbar.append(button(name, 'button secondary', () => downloadFile(JSON.stringify(model), 'application/json', 'iris-model.json')));
  }
  if (toolbar.childElementCount) {
    if (expanded) root.append(toolbar);
    else summary.after(toolbar);
  }
  const section = el('section', 'result-section');
  const list = el('ul', 'node-logs');
  for (const message of record.logs) list.append(el('li', '', message));
  section.append(el('h3', '', '节点日志'), list);
  root.append(section);
}

function renderInspector() {
  const head = byId('inspector-heading');
  const root = byId('inspector-body');
  head.replaceChildren();
  root.replaceChildren();
  const item = findNode(selected);
  byId('inspector-tabs').hidden = !item;
  if (!item) {
    if (selectedEdge) {
      const { type, title } = connectionName(selectedEdge);
      const remove = button('移除连线', 'button danger', () => removeEdge(selectedEdge));
      remove.disabled = Boolean(worker);
      head.append(el('strong', '', '连线 · ' + type));
      root.append(el('p', 'description', title), remove);
    } else head.append(el('p', 'small-note', '选择画布节点以查看参数和结果。'));
    return;
  }
  const definition = components[item.kind];
  const identity = el('div', 'inspector-node');
  const name = el('div');
  name.append(el('h3', '', definition.name), el('p', 'muted', groups[definition.group][0]));
  const remove = button('×', 'icon-button', () => removeNode(item.id));
  remove.disabled = Boolean(worker);
  remove.title = '移除节点';
  remove.setAttribute('aria-label', '移除' + definition.name + '节点');
  identity.append(glyph(definition.group), name, remove);
  head.append(identity);
  tabs('[data-inspector]', 'inspector', inspector);
  if (inspector === 'params') {
    const fields = el('div', 'params-grid');
    if (item.kind === 'csv' || definition.file) fields.append(importControl(item, definition.file));
    if (requiresLocal(item)) fields.append(el('p', 'small-note', profile === 'public' ? '此节点可在本机工作台中运行。' : '运行此节点需要本机 Python。'));
    const upstream = graph.edges.find(link => link.target === item.id && link.input === 'data');
    const columns = upstream ? knownColumns(upstream.source) : [];
    const prediction = item.kind === 'predict_one' ? predictionFields(item) : null;
    if (prediction) fields.append(prediction);
    else for (const field of definition.fields) fields.append(fieldControl(item, field, columns));
    if (item.kind === 'csv' || item.kind === 'sample') fields.append(datasetActions(item));
    if (!fields.childElementCount) fields.append(el('p', 'small-note', '此组件使用上游输入或内置配置。'));
    root.append(fields, wiringDetails(item));
  } else if (inspector === 'method') {
    root.append(el('p', 'description', definition.description));
    for (const [title, ports] of [['输入', definition.inputs], ['输出', definition.outputs]]) {
      if (ports.length) root.append(el('p', 'small-note', title + ' · ' + ports.map(port => port.label + '（' + portTypes[port.type] + '）').join('、')));
    }
  } else if (inspector === 'code') {
    const bar = el('div', 'code-header');
    bar.append(el('span', 'muted', 'Python'), button('复制代码', 'button secondary', async () => {
      try {
        await navigator.clipboard.writeText(definition.code);
        notify('代码已复制。');
      } catch {
        notify('可选中代码文本进行复制。');
      }
    }));
    const pre = el('pre', 'code');
    pre.tabIndex = 0;
    pre.append(el('code', '', definition.code));
    root.append(bar, pre);
  } else renderResult(root, records.get(item.id));
}

function updateRunButton() {
  const control = byId('run-workflow');
  control.disabled = !worker && (!graph.nodes.length || Boolean(fileReads.size));
  control.firstElementChild.className = 'icon icon-' + (worker ? 'stop' : 'play');
  control.lastElementChild.textContent = worker ? '停止运行' : '运行工作流';
  byId('new-workflow').disabled = Boolean(worker);
  byId('workflow-import').disabled = Boolean(worker);
}

function clearResults() {
  records.clear();
  logs.length = 0;
  byId('run-log').open = false;
  refreshRunView();
}

function refreshRunView() {
  updateRunButton();
  refreshCards();
  const entries = [...records.values()];
  const failed = entries.filter(record => record.status === 'error').length;
  const stopped = entries.some(record => record.status === 'stopped');
  const status = worker ? 'running' : stopped ? 'stopped' : !entries.length ? 'idle' : failed ? 'error' : 'success';
  const label = worker ? '运行中' : stopped ? '已停止' : failed ? '完成 · ' + failed + ' 个节点失败' : entries.length ? '运行完成' : '未运行';
  const indicator = byId('run-status');
  indicator.className = 'state ' + status;
  indicator.textContent = label;
  byId('log-count').textContent = logs.length ? logs.length + ' 条记录' : '暂无记录';
  byId('log-entries').replaceChildren(...logs.slice().reverse().map(record => {
    const entry = el('li');
    const item = findNode(record.id);
    const view = button('', '', () => selectNode(record.id, 'result'));
    view.append(el('strong', '', components[item.kind].name), el('span', 'log-text', record.logs.at(-1) || ''));
    entry.append(statusElement(record.status), view, el('span', 'muted', elapsed(record.ms)));
    return entry;
  }));
  if (inspector === 'result') renderInspector();
}

let nextFrame = 0;
function receive(record) {
  const previous = records.get(record.id);
  records.set(record.id, { ...record, started: previous?.started || performance.now(), logs: [...(previous?.logs || []), ...record.logs] });
  logs.push(record);
  if (!nextFrame) nextFrame = requestAnimationFrame(() => {
    nextFrame = 0;
    refreshRunView();
  });
}

function finish(active, message = '') {
  if (worker !== active) return;
  active.terminate();
  worker = null;
  if (message) {
    for (const item of graph.nodes) {
      const entry = records.get(item.id);
      if (!entry || entry.status === 'running') receive({ id: item.id, status: 'stopped', logs: [message],
        ms: entry ? performance.now() - entry.started : 0 });
    }
  }
  renderLibrary();
  refreshRunView();
  renderInspector();
}

function getSample(name) {
  if (!Object.hasOwn(samples, name)) return Promise.reject(new Error('找不到示例数据。'));
  if (!sampleRequests.has(name)) {
    sampleRequests.set(name, fetch(new URL('./' + name + '.csv', import.meta.url)).then(response => {
      if (!response.ok) throw new Error('无法读取示例数据。');
      return response.text();
    }).then(parseCsv).catch(error => {
      sampleRequests.delete(name);
      throw error;
    }));
  }
  return sampleRequests.get(name);
}

async function run() {
  if (worker) {
    finish(worker, '工作流已手动停止。');
    return;
  }
  if (!graph.nodes.length || fileReads.size) return;
  notify();
  clearWire();
  clearResults();
  let active;
  try {
    active = new Worker(new URL('./train-worker.js', import.meta.url), { type: 'module' });
    worker = active;
    renderLibrary();
    refreshRunView();
    renderInspector();
    byId('run-log').open = true;
    active.addEventListener('message', event => {
      if (worker !== active) return;
      const { record, done, error } = event.data;
      if (record) receive(record);
      if (done || error) finish(active, error);
      if (error) notify(error);
    });
    active.addEventListener('error', () => {
      if (worker !== active) return;
      finish(active, '后台计算失败。');
      notify('后台计算失败，请刷新网页重试。');
    });
    const sources = new Set(graph.nodes.filter(item => item.kind === 'sample').map(item => item.params.dataset));
    const sample = Object.fromEntries((await Promise.all([...sources].map(async name => {
      try {
        return [name, await getSample(name)];
      } catch {
        return [name, null];
      }
    }))));
    if (worker === active) active.postMessage({ graph, files: Object.fromEntries(files), sample });
  } catch {
    if (active) finish(active, '无法启动工作流。');
    notify('无法启动工作流。');
  }
}

const graphInput = byId('workflow-import-file');
byId('workflow-import').addEventListener('click', () => {
  byId('workflow-import').closest('details')?.removeAttribute('open');
  graphInput.click();
});
graphInput.addEventListener('change', async () => {
  const [file] = graphInput.files;
  graphInput.value = '';
  if (!file || worker) return;
  if (!/\.json$/i.test(file.name) || file.size > 1024 * 1024) return notify('请选择 1 MB 以内的工作流 JSON 文件。');
  try {
    const imported = restoreGraph(JSON.parse(await file.text()));
    loadTemplate(imported);
  } catch (error) {
    notify(error instanceof SyntaxError ? '无法读取 JSON 文件。' : error.message);
  }
});
byId('workflow-export').addEventListener('click', () => {
  byId('workflow-export').closest('details')?.removeAttribute('open');
  downloadFile(JSON.stringify(graph, null, 2), 'application/json', 'iris-workflow.json');
});
byId('result-dialog-close').addEventListener('click', () => byId('result-dialog').close());
byId('result-dialog').addEventListener('close', () => {
  if (byId('result-dialog').open) return;
  byId('result-dialog-body').replaceChildren();
  if (resultFocus?.isConnected) resultFocus.focus();
});

for (const tab of document.querySelectorAll('[data-library]')) tab.addEventListener('click', () => {
  library = tab.dataset.library;
  byId('library-search').value = '';
  renderLibrary();
});
for (const tab of document.querySelectorAll('[data-inspector]')) tab.addEventListener('click', () => {
  inspector = tab.dataset.inspector;
  renderInspector();
});
byId('library-search').addEventListener('input', renderLibrary);
byId('workflow-name').addEventListener('change', event => {
  graph.title = event.target.value.trim() || '未命名工作流';
  event.target.value = graph.title;
  persist();
});
byId('new-workflow').addEventListener('click', () => loadTemplate({ title: '未命名工作流', nodes: [], edges: [] }));
byId('run-workflow').addEventListener('click', run);
byId('zoom-fit').addEventListener('click', fit);
byId('zoom-in').addEventListener('click', () => zoom(1.2));
byId('zoom-out').addEventListener('click', () => zoom(1 / 1.2));
let initialFit = true;
new ResizeObserver(() => {
  if (initialFit) {
    initialFit = false;
    fit();
  } else draw();
}).observe(viewport);
renderLibrary();
renderGraph();
renderInspector();
refreshRunView();
