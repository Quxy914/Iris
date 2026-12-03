import { runGraph } from './workflow.js';

self.addEventListener('message', async event => {
  const { graph, files, sample } = event.data;
  const localUnavailable = () => {
    throw new Error('此节点可在本机工作台中运行。');
  };
  try {
    await runGraph(graph, files, sample, record => self.postMessage({ record }), localUnavailable);
    self.postMessage({ done: true });
  } catch (error) {
    self.postMessage({ error: error.message || '运行失败，请检查工作流。' });
  }
});
