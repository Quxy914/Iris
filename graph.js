import { components, node, portTypes } from './components.js';

export const graphLimits = { nodes: 48, edges: 100, extent: 12000 };

export function connectIssue(graph, edge) {
  const { source, target, output, input } = edge;
  const origin = graph.nodes.find(item => item.id === source);
  const destination = graph.nodes.find(item => item.id === target);
  if (!origin || !destination) return '找不到这条连线的节点。';
  const from = components[origin.kind].outputs.find(port => port.key === output);
  const to = components[destination.kind].inputs.find(port => port.key === input);
  if (!from || !to) return '请连接一个输出和一个输入。';
  if (from.type !== to.type) return '此输入需要' + portTypes[to.type] + '，当前输出为' + portTypes[from.type] + '。';
  if (graph.edges.some(item => item.target === target && item.input === input)) return '该输入已连接。请先移除现有连线。';
  if (graph.edges.length >= graphLimits.edges) return '当前工作流的连线已达上限。';
  const seen = new Set();
  const pending = [target];
  while (pending.length) {
    const next = pending.pop();
    if (next === source) return '这条连线会形成循环，请调整方向。';
    if (seen.has(next)) continue;
    seen.add(next);
    for (const item of graph.edges) if (item.source === next) pending.push(item.target);
  }
  return '';
}

export function restoreGraph(saved) {
  if (!saved || typeof saved.title !== 'string' || !Array.isArray(saved.nodes) || !Array.isArray(saved.edges)
    || saved.nodes.length > graphLimits.nodes || saved.edges.length > graphLimits.edges) {
    throw new Error('工作流格式不正确。');
  }
  const graph = { title: saved.title.trim().slice(0, 80) || '未命名工作流', nodes: [], edges: [] };
  const ids = new Set();
  for (const item of saved.nodes) {
    if (!item || typeof item.id !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(item.id) || ids.has(item.id)
      || !Object.hasOwn(components, item.kind)
      || ![item.x, item.y].every(value => Number.isFinite(value) && Math.abs(value) <= graphLimits.extent)) {
      throw new Error('节点类型、标识或位置不正确。');
    }
    const clean = node(item.id, item.kind, item.x, item.y);
    for (const field of components[item.kind].fields) {
      const value = item.params?.[field.key];
      if (value === undefined) continue;
      const valid = field.kind === 'number' ? Number.isFinite(value) && value >= field.min && value <= field.max
        && (field.step !== 1 || Number.isInteger(value)) : typeof value === 'string' && value.length <= 1024
        && (!field.choices || field.choices.some(([key]) => key === value));
      if (!valid) throw new Error('参数「' + field.label + '」取值无效。');
      clean.params[field.key] = value;
    }
    ids.add(item.id);
    graph.nodes.push(clean);
  }
  for (const item of saved.edges) {
    if (!item) throw new Error('连线格式不正确。');
    const { source, output, target, input } = item;
    const edge = { source, output, target, input };
    const problem = connectIssue(graph, edge);
    if (problem) throw new Error(problem);
    graph.edges.push(edge);
  }
  return graph;
}

export function orderedNodes(graph) {
  const indegree = new Map(graph.nodes.map(item => [item.id, 0]));
  const outgoing = new Map(graph.nodes.map(item => [item.id, []]));
  for (const edge of graph.edges) {
    indegree.set(edge.target, indegree.get(edge.target) + 1);
    outgoing.get(edge.source).push(edge.target);
  }
  const byId = new Map(graph.nodes.map(item => [item.id, item]));
  const next = graph.nodes.filter(item => indegree.get(item.id) === 0).map(item => item.id);
  const ordered = [];
  for (let cursor = 0; cursor < next.length; cursor += 1) {
    const id = next[cursor];
    ordered.push(byId.get(id));
    for (const target of outgoing.get(id)) {
      const count = indegree.get(target) - 1;
      indegree.set(target, count);
      if (!count) next.push(target);
    }
  }
  if (ordered.length !== graph.nodes.length) throw new Error('工作流包含无法运行的循环。');
  return ordered;
}
