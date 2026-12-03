import { components } from './components.js';
import { batchInput, classifyInput, numericColumns, toNumber } from './data.js';
import { orderedNodes, restoreGraph } from './graph.js';
import { buildForest, evaluate, fitMedians, predict, randomGenerator, splitRows, voteShares } from './ml.js';

const indices = length => Array.from({ length }, (_, index) => index);
const formatted = value => Number.isFinite(value) ? Number(value.toPrecision(7)).toString() : '';
const fraction = value => (100 * value).toFixed(1) + '%';
const mean = values => values.reduce((total, value) => total + value / values.length, 0);
const makeTable = (columns, rows) => ({ columns, rows });

function numericDownload(table, firstNumericColumn) {
  return makeTable(table.columns, table.rows.map(row => row.map((value, index) => (
    index < firstNumericColumn || value === '' ? value : Number(value)
  ))));
}

function col(table, name) {
  const index = table.columns.indexOf(name);
  if (index < 0) throw new Error('找不到列「' + name + '」。请检查上游数据和参数。');
  return index;
}

function columnList(table, choice, fallback) {
  if (!choice.trim()) return fallback;
  const names = table.columns.includes(choice.trim()) ? [choice.trim()] : choice.split(/[,，\n]/).map(name => name.trim()).filter(Boolean);
  return [...new Set(names.map(name => col(table, name)))];
}

function numericList(table, choice, omit = -1) {
  const chosen = columnList(table, choice, numericColumns(table).filter(index => index !== omit));
  if (!chosen.length || chosen.includes(omit)) throw new Error('请至少选择一个数值列，特征列与目标列需要分开。');
  return chosen;
}

function numericValues(table, column) {
  try {
    return table.rows.map(row => toNumber(row[column]));
  } catch {
    throw new Error('列「' + table.columns[column] + '」含有非数值数据。');
  }
}

function uniqueName(columns, base) {
  let name = base;
  for (let count = 2; columns.includes(name); count += 1) name = base + '_' + count;
  return name;
}

function showTable(table, title = '数据预览', count = 12) {
  return { title, columns: table.columns, rows: table.rows.slice(0, count), count: table.rows.length };
}

function tableResult(data, note, preview = false) {
  return { outputs: { data }, report: { metrics: [['行数', data.rows.length], ['列数', data.columns.length]],
    tables: preview ? [showTable(data)] : [], note, columns: data.columns } };
}

function chooseRows(table, rows) {
  return makeTable(table.columns, rows.map(index => table.rows[index]));
}

function fitRule(data, params, kind) {
  const selected = numericList(data, params.columns);
  const rule = selected.map(index => {
    const values = numericValues(data, index).filter(value => value !== null).sort((a, b) => a - b);
    if (!values.length) throw new Error('列「' + data.columns[index] + '」没有可用于拟合的数值。');
    if (kind === 'missing') {
      const middle = Math.floor(values.length / 2);
      const median = values.length % 2 ? values[middle] : values[middle - 1] / 2 + values[middle] / 2;
      return { name: data.columns[index], center: median, scale: 1, kind };
    }
    const center = mean(values);
    const scale = Math.hypot(...values.map(value => value - center)) / Math.sqrt(values.length) || 1;
    if (!Number.isFinite(center) || !Number.isFinite(scale)) throw new Error('数值范围过大，无法计算标准差。');
    return { name: data.columns[index], center, scale, kind };
  });
  const result = tableResult(applyRule(data, rule), '已拟合 ' + rule.length + ' 列并输出可复用规则。', true);
  result.outputs.transform = rule;
  return result;
}

function applyRule(data, rules) {
  const replacements = new Map(rules.map(rule => {
    const index = col(data, rule.name);
    const values = numericValues(data, index).map(value => {
      if (rule.kind === 'missing') return value ?? rule.center;
      if (value === null) return null;
      const scaled = (value - rule.center) / rule.scale;
      if (!Number.isFinite(scaled)) throw new Error('列「' + rule.name + '」的值超出可标准化的数值范围。');
      return scaled;
    });
    return [index, values];
  }));
  return makeTable(data.columns, data.rows.map((row, rowIndex) => row.map((value, index) => {
    const values = replacements.get(index);
    return values ? String(values[rowIndex] ?? '') : value;
  })));
}

function randomSplit(length, ratio, seed) {
  if (length < 2) throw new Error('训练测试拆分至少需要两行。');
  const random = randomGenerator(seed);
  const ordered = indices(length);
  for (let index = length - 1; index > 0; index -= 1) {
    const selected = Math.floor(random() * (index + 1));
    [ordered[index], ordered[selected]] = [ordered[selected], ordered[index]];
  }
  const count = Math.max(1, Math.min(length - 1, Math.round(length * ratio / 100)));
  return { train: ordered.slice(count), test: ordered.slice(0, count) };
}

function splitData(data, params) {
  let index;
  if (params.strata.trim()) {
    const column = col(data, params.strata.trim());
    const values = data.rows.map(row => row[column]);
    if (values.some(value => !value)) throw new Error('分层列存在空值。');
    const classes = [...new Set(values)];
    const encoded = new Map(classes.map((label, labelIndex) => [label, labelIndex]));
    index = splitRows(values.map(value => encoded.get(value)), classes, params.test, params.seed);
  } else {
    index = randomSplit(data.rows.length, params.test, params.seed);
  }
  const train = chooseRows(data, index.train);
  const test = chooseRows(data, index.test);
  return { outputs: { train, test }, report: { metrics: [['训练集', train.rows.length], ['测试集', test.rows.length]],
    tables: [showTable(train, '训练集', 6), showTable(test, '测试集', 6)],
    note: params.strata ? '按「' + params.strata + '」分层。' : '按随机种子完成划分。' } };
}

function prepareModel(data, params, task) {
  const target = params.target.trim() ? col(data, params.target.trim()) : data.columns.length - 1;
  const features = numericList(data, params.features, target);
  const featureNames = features.map(index => data.columns[index]);
  let training;
  if (task === 'classification') {
    training = classifyInput(data, target, features);
  } else {
    const values = features.map(index => numericValues(data, index));
    const labels = numericValues(data, target);
    if (labels.some(value => value === null)) throw new Error('回归目标列存在空值。');
    training = { labels, rows: data.rows.map((_, row) => values.map(column => column[row])) };
  }
  const train = indices(data.rows.length);
  if (train.length < 2) throw new Error('训练至少需要两行样本。');
  const medians = fitMedians(training.rows, train, featureNames);
  const rows = training.rows.map(row => row.map((value, index) => value ?? medians[index]));
  const background = indices(Math.min(rows.length, 32)).map(index => rows[Math.floor(rows.length * index / Math.min(rows.length, 32))]);
  return { training, train, rows, base: { task, target: data.columns[target], medians, featureNames, background } };
}

function linearFit(rows, labels, penalty) {
  const columns = indices(rows[0].length).map(index => rows.map(row => row[index]));
  const centers = columns.map(mean);
  const scales = columns.map((values, index) => Math.hypot(...values.map(value => value - centers[index])) / Math.sqrt(values.length) || 1);
  const response = mean(labels);
  if (![...centers, ...scales, response].every(Number.isFinite)) throw new Error('数值范围过大，请缩放特征或目标后重试。');
  const normalized = columns.map((values, index) => values.map(value => (value - centers[index]) / scales[index]));
  const centeredLabels = labels.map(value => value - response);
  const dot = (x, y) => x.reduce((sum, value, index) => sum + value * y[index], 0);
  const equations = normalized.map((column, index) => [
    ...normalized.map((other, otherIndex) => dot(column, other) + (index === otherIndex ? penalty : 0)),
    dot(column, centeredLabels),
  ]);
  for (let pivot = 0; pivot < equations.length; pivot += 1) {
    const best = indices(equations.length).slice(pivot).reduce((selected, row) => (
      Math.abs(equations[row][pivot]) > Math.abs(equations[selected][pivot]) ? row : selected
    ), pivot);
    [equations[pivot], equations[best]] = [equations[best], equations[pivot]];
    const divisor = equations[pivot][pivot];
    if (!Number.isFinite(divisor) || Math.abs(divisor) < 1e-10) throw new Error('特征存在共线性或常数列。请设置大于零的 L2 正则强度。');
    equations[pivot] = equations[pivot].map(value => value / divisor);
    equations.forEach((row, index) => {
      if (index !== pivot) equations[index] = row.map((value, column) => value - row[pivot] * equations[pivot][column]);
    });
  }
  const weights = equations.map(row => row.at(-1));
  if (!weights.every(Number.isFinite)) throw new Error('无法拟合有限的线性系数。');
  return { centers, scales, response, weights };
}

function trainModel(data, params, task) {
  const { rows, train, training, base } = prepareModel(data, params, task);
  const fitted = task === 'classification'
    ? { classes: training.classes, forest: buildForest(rows, training.labels, train, training.classes, params) }
    : linearFit(rows, training.labels, params.penalty);
  const model = { ...base, ...fitted };
  if (task === 'regression') {
    const errors = rows.map((row, index) => Math.abs(regressionScore(model, row) - training.labels[index])).sort((a, b) => a - b);
    model.residualQuantile = errors[Math.ceil(errors.length * .95) - 1];
  }
  return { outputs: { model }, report: {
    metrics: [['训练样本', train.length], ['特征数', base.featureNames.length],
      task === 'classification' ? ['树数量', params.trees] : ['L2 强度', params.penalty]],
    note: '目标列「' + base.target + '」。特征：' + base.featureNames.join('、') + '。',
  } };
}

function regressionScore(model, row) {
  const score = model.weights.reduce((value, weight, index) => (
    value + weight * (((row[index] ?? model.medians[index]) - model.centers[index]) / model.scales[index])
  ), model.response);
  if (!Number.isFinite(score)) throw new Error('预测值超出可处理的数值范围。');
  return score;
}

function testModel(model, data) {
  const rows = batchInput(data, model.featureNames);
  const target = col(data, model.target);
  if (model.task === 'classification') {
    const labels = data.rows.map(row => model.classes.indexOf(row[target]));
    if (labels.includes(-1)) throw new Error('测试数据包含空标签或模型未见过的类别。');
    const result = evaluate(model, rows, labels);
    return { report: {
      metrics: [['准确率', fraction(result.accuracy)], ['宏平均 F1', fraction(result.macroF1)], ['测试样本', rows.length]],
      tables: [
        showTable(makeTable(['实际／预测', ...model.classes], result.matrix.map((row, index) => [model.classes[index], ...row])), '混淆矩阵'),
        showTable(makeTable(['类别', '精确率', '召回率', 'F1', '样本数'], result.perClass.map((row, index) => (
          [model.classes[index], fraction(row.precision), fraction(row.recall), fraction(row.f1), row.support]
        ))), '分类指标'),
      ], note: '在输入的测试数据上计算分类指标。',
    } };
  }
  const labels = numericValues(data, target);
  if (labels.includes(null)) throw new Error('测试数据的目标列存在空值。');
  const errors = rows.map((row, index) => regressionScore(model, row) - labels[index]);
  const rootError = Math.hypot(...errors);
  const center = mean(labels);
  const variation = Math.hypot(...labels.map(value => value - center));
  const ratio = rootError / variation;
  return { report: { metrics: [
    ['R²', variation && Number.isFinite(ratio) ? formatted(1 - ratio ** 2) || '—' : '—'],
    ['RMSE', formatted(rootError / Math.sqrt(rows.length)) || '—'], ['MAE', formatted(mean(errors.map(Math.abs))) || '—'],
    ['测试样本', rows.length],
  ], note: '在输入的测试数据上计算回归指标。' } };
}

function predictTable(model, data) {
  const rows = batchInput(data, model.featureNames);
  const columns = [...data.columns, uniqueName(data.columns, '预测值')];
  const category = model.task === 'classification';
  if (category) columns.push(uniqueName(columns, '投票占比'));
  const output = makeTable(columns, rows.map((row, index) => {
    if (!category) return [...data.rows[index], String(regressionScore(model, row))];
    const result = predict(model, row);
    return [...data.rows[index], result.label, String(result.share)];
  }));
  const result = tableResult(output, '已对全部输入行完成预测。', true);
  result.report.download = numericDownload(output, data.columns.length + (category ? 1 : 0));
  return result;
}

function compareModels(model, other, data, params) {
  if (model.engine || other.engine || model.task !== other.task || model.target !== other.target) {
    throw new Error('请选择任务和目标列一致的两个浏览器模型。');
  }
  const results = [model, other].map(candidate => testModel(candidate, data).report.metrics);
  const names = [params.first || '模型 A', params.second || '模型 B'];
  const output = makeTable(['模型', ...results[0].map(([label]) => label)],
    results.map((metrics, index) => [names[index], ...metrics.map(([, value]) => value)]));
  const metric = model.task === 'classification' ? '准确率' : 'RMSE';
  const values = results.map(list => {
    const value = list.find(([label]) => label === metric)[1];
    return model.task === 'classification' ? parseFloat(value) / 100 : Number(value);
  });
  const report = { metrics: [['测试样本', data.rows.length]], tables: [showTable(output, '同一测试集指标')],
    download: output, note: '已在相同的 ' + data.rows.length + ' 条测试数据上评估两个模型。' };
  if (values.every(Number.isFinite)) report.plot = { kind: 'bars', label: metric, labels: names, values,
    percentage: model.task === 'classification', comparison: true };
  return { outputs: { data: output }, report };
}

function predictOne(model, params) {
  let values;
  try {
    values = JSON.parse(params.values || '{}');
  } catch {
    throw new Error('请填写有效的特征值 JSON，例如 {"feature": 2.5}。');
  }
  if (!values || Array.isArray(values) || typeof values !== 'object'
    || Object.keys(values).some(name => !model.featureNames.includes(name) || !Number.isFinite(values[name]))) {
    throw new Error('特征名称必须存在于训练模型中，特征值必须为有限数值。');
  }
  const row = model.featureNames.map((name, index) => String(Object.hasOwn(values, name) ? values[name] : model.medians[index]));
  const result = predictTable(model, makeTable(model.featureNames, [row]));
  result.report.note = '已预测一组参数。未填写的特征使用训练中位数。';
  return result;
}

function parameterSweep(model, data, params) {
  const feature = params.feature || model.featureNames[0];
  const position = model.featureNames.indexOf(feature);
  if (position < 0) throw new Error('请选择模型训练时使用的数值特征。');
  const observed = numericValues(data, col(data, feature)).filter(value => value !== null);
  if (!observed.length) throw new Error('参考数据没有有效的特征取值。');
  const lower = Math.min(...observed);
  const upper = Math.max(...observed);
  const category = model.task === 'classification' ? params.category || model.classes[0] : null;
  const classIndex = category === null ? -1 : model.classes.indexOf(category);
  if (category !== null && classIndex < 0) throw new Error('参数中填写的类别未参与模型训练。');
  const label = category === null ? '预测值' : category + ' 投票占比';
  const points = indices(params.points).map(index => {
    const weight = index / (params.points - 1);
    const value = (1 - weight) * lower + weight * upper;
    const row = model.medians.slice();
    row[position] = value;
    return [value, category === null ? regressionScore(model, row) : voteShares(model, row)[classIndex]];
  });
  const output = makeTable([feature, uniqueName([feature], label)], points.map(row => row.map(String)));
  const result = tableResult(output, '其余特征固定为训练中位数，完成单特征扫描。', true);
  result.report.plot = { kind: 'scatter', x: feature, y: label, points, line: true };
  result.report.download = numericDownload(output, 0);
  return result;
}

function paretoFront(data, params) {
  const candidates = numericColumns(data);
  const x = params.x ? col(data, params.x) : candidates[0];
  const y = params.y ? col(data, params.y) : candidates.find(position => position !== x);
  if (x === undefined || y === undefined || x === y) throw new Error('请选择不同的两个数值目标列。');
  const second = numericValues(data, y);
  const points = numericValues(data, x).flatMap((value, index) => (
    value === null || second[index] === null ? [] : [[value, second[index], index]]
  ));
  if (!points.length) throw new Error('两个目标没有共同非空的候选行。');
  const best = points.filter(([a, b]) => !points.some(([c, d]) => c <= a && d <= b && (c < a || d < b)));
  const output = makeTable(data.columns, best.map(point => data.rows[point[2]]));
  const result = tableResult(output, '已在输入的候选方案中识别两个最小化目标的非支配点。', true);
  result.report.metrics.push(['候选方案', points.length]);
  result.report.plot = { kind: 'scatter', x: data.columns[x], y: data.columns[y], points, highlights: best };
  result.report.download = output;
  return result;
}

function shapAnalysis(model, data, params) {
  const target = params.target.trim();
  const classIndex = target && model.task === 'classification' ? model.classes.indexOf(target) : 0;
  if (classIndex < 0) throw new Error('解释类别应为「' + model.classes.join('」「') + '」之一。');
  const outputLabel = model.task === 'classification' ? model.classes[classIndex] + ' 的树投票占比' : '回归预测值';
  const score = model.task === 'classification' ? row => voteShares(model, row)[classIndex] : row => regressionScore(model, row);
  const featureCount = model.featureNames.length;
  const random = randomGenerator(params.seed);
  const walks = indices(params.permutations).map(() => {
    const background = model.background[Math.floor(random() * model.background.length)];
    const order = indices(featureCount);
    for (let index = order.length - 1; index > 0; index -= 1) {
      const picked = Math.floor(random() * (index + 1));
      [order[index], order[picked]] = [order[picked], order[index]];
    }
    return { background, order, score: score(background) };
  });
  const baseline = mean(walks.map(walk => walk.score));
  const examples = batchInput(makeTable(data.columns, data.rows.slice(0, params.rows)), model.featureNames);
  const rows = examples.map((example, index) => {
    const observed = example.map((value, column) => value ?? model.medians[column]);
    const phi = Array(featureCount).fill(0);
    for (const walk of walks) {
      const mixed = [...walk.background];
      let before = walk.score;
      for (const column of walk.order) {
        mixed[column] = observed[column];
        const after = score(mixed);
        phi[column] += (after - before) / walks.length;
        before = after;
      }
    }
    return [index + 1, baseline, score(observed), ...phi];
  });
  const summary = model.featureNames.map((name, index) => [name, mean(rows.map(row => Math.abs(row[index + 3])))])
    .sort((a, b) => b[1] - a[1]);
  const contributions = makeTable(['序号', '基线', '预测输出', ...model.featureNames.map(name => 'SHAP · ' + name)], rows.map(row => row.map(String)));
  return { outputs: { data: contributions }, report: {
    columns: contributions.columns,
    metrics: [['已解释样本', rows.length], ['每行排列数', walks.length], ['基线', formatted(baseline)]],
    tables: [showTable(makeTable(contributions.columns, rows.map(row => row.map(formatted))), '逐行 SHAP 贡献')],
    plot: { kind: 'bars', label: '平均绝对 SHAP 值', labels: summary.map(row => row[0]), values: summary.map(row => row[1]) },
    download: makeTable(contributions.columns, rows), note: '解释输出为「' + outputLabel + '」。使用训练背景和随机排列近似计算。',
  } };
}

function quantile(sorted, ratio) {
  const index = (sorted.length - 1) * ratio;
  const start = Math.floor(index);
  const weight = index - start;
  return sorted[start] * (1 - weight) + sorted[Math.ceil(index)] * weight;
}

function describe(data, params) {
  const columns = numericList(data, params.columns);
  const rows = columns.map(index => {
    const values = numericValues(data, index).filter(value => value !== null).sort((a, b) => a - b);
    const center = mean(values);
    const deviation = values.length > 1 ? Math.hypot(...values.map(value => value - center)) / Math.sqrt(values.length - 1) : NaN;
    return [data.columns[index], String(values.length), String(data.rows.length - values.length),
      ...[values.length ? center : NaN, deviation, ...[0, .25, .5, .75, 1].map(ratio => quantile(values, ratio))].map(formatted)];
  });
  const output = makeTable(['特征', '有效值', '缺失值', '均值', '标准差', '最小值', '25%', '中位数', '75%', '最大值'], rows);
  const result = tableResult(output, '已计算 ' + columns.length + ' 列的描述统计。', true);
  result.report.download = numericDownload(output, 1);
  return result;
}

function correlation(data, params) {
  const columns = numericList(data, params.columns);
  const values = columns.map(index => numericValues(data, index));
  const names = columns.map(index => data.columns[index]);
  const rows = names.map((name, index) => [name, ...values.map(other => {
    const pairs = values[index].flatMap((value, row) => value !== null && other[row] !== null ? [[value, other[row]]] : []);
    if (pairs.length < 2) return '';
    const x = mean(pairs.map(pair => pair[0]));
    const y = mean(pairs.map(pair => pair[1]));
    const dx = pairs.map(pair => pair[0] - x);
    const dy = pairs.map(pair => pair[1] - y);
    const sx = Math.hypot(...dx);
    const sy = Math.hypot(...dy);
    if (!sx || !sy || !Number.isFinite(sx) || !Number.isFinite(sy)) return '';
    const value = dx.reduce((sum, item, row) => sum + (item / sx) * (dy[row] / sy), 0);
    return formatted(Math.max(-1, Math.min(1, value)));
  })]);
  const output = makeTable([uniqueName(names, '特征'), ...names], rows);
  const result = tableResult(output, '已按共同非空的样本计算 Pearson 相关系数。', true);
  result.report.download = numericDownload(output, 1);
  return result;
}

function makePlot(data, params, kind) {
  const numeric = numericColumns(data);
  const x = params.x.trim() ? col(data, params.x.trim()) : numeric[0];
  if (x === undefined) throw new Error('请选择数值列。');
  const xs = numericValues(data, x);
  if (kind === 'scatter') {
    const y = params.y.trim() ? col(data, params.y.trim()) : numeric.find(index => index !== x);
    if (y === undefined) throw new Error('散点图至少需要两列数值。');
    const ys = numericValues(data, y);
    const points = xs.flatMap((value, index) => value !== null && ys[index] !== null ? [[value, ys[index]]] : []);
    if (!points.length) throw new Error('选择的两列没有共同的非空样本。');
    return { report: { metrics: [['散点数', points.length]], plot: { kind, points, x: data.columns[x], y: data.columns[y] },
      note: '横轴「' + data.columns[x] + '」，纵轴「' + data.columns[y] + '」。' } };
  }
  const values = xs.filter(value => value !== null);
  if (!values.length) throw new Error('所选列没有数值。');
  const min = Math.min(...values);
  const max = Math.max(...values);
  const count = max > min ? params.bins : 1;
  const range = max - min;
  const counts = Array(count).fill(0);
  for (const value of values) {
    const share = range === 0 ? 0 : Number.isFinite(range) ? (value - min) / range
      : (value / 2 - min / 2) / (max / 2 - min / 2);
    const bin = Math.floor(share * count);
    counts[Math.min(count - 1, Math.max(0, bin))] += 1;
  }
  const labels = indices(count).map(index => formatted(min * (1 - index / count) + max * (index / count)));
  return { report: { metrics: [['样本数', values.length], ['实际区间数', count]],
    plot: { kind, labels, values: counts, x: data.columns[x] }, note: '统计「' + data.columns[x] + '」的频数分布。' } };
}

const executors = {
  sample: ({ source }) => {
    if (!source) throw new Error('内置数据读取失败，请刷新后重试。');
    return tableResult(source, '已读取内置示例数据。', true);
  },
  csv: ({ source, name }) => {
    if (!source) throw new Error('请在节点参数中选择 CSV 文件。');
    return tableResult(source, '已在浏览器内读取「' + name + '」。', true);
  },
  preview: ({ data }, p) => {
    const result = tableResult(data, '完整数据已传递给下游。');
    result.report.tables.push(showTable(data, '数据预览', p.rows));
    return result;
  },
  select: ({ data }, p) => {
    const columns = columnList(data, p.columns, indices(data.columns.length));
    if (!columns.length) throw new Error('请至少保留一列。');
    return tableResult(makeTable(columns.map(index => data.columns[index]), data.rows.map(row => columns.map(index => row[index]))),
      '已保留 ' + columns.length + ' 列。', true);
  },
  missing: ({ data }, p) => fitRule(data, p, 'missing'),
  scale: ({ data }, p) => fitRule(data, p, 'scale'),
  transform: ({ data, transform }) => tableResult(applyRule(data, transform), '已应用上游拟合的预处理规则。', true),
  split: ({ data }, p) => splitData(data, p),
  forest: ({ data }, p) => trainModel(data, p, 'classification'),
  regression: ({ data }, p) => trainModel(data, p, 'regression'),
  evaluate: ({ model, data }) => testModel(model, data),
  predict: ({ model, data }) => predictTable(model, data),
  compare_models: ({ model, other, data }, p) => compareModels(model, other, data, p),
  predict_one: ({ model }, p) => predictOne(model, p),
  parameter_sweep: ({ model, data }, p) => parameterSweep(model, data, p),
  pareto: ({ data }, p) => paretoFront(data, p),
  shap: ({ model, data }, p) => shapAnalysis(model, data, p),
  describe: ({ data }, p) => describe(data, p),
  correlation: ({ data }, p) => correlation(data, p),
  scatter: ({ data }, p) => makePlot(data, p, 'scatter'),
  histogram: ({ data }, p) => makePlot(data, p, 'histogram'),
};

export async function runGraph(graph, files, sample, notify = () => {}, local = async () => {
  throw new Error('此组件需要本机 Python。');
}) {
  const valid = restoreGraph(graph);
  const results = new Map();
  for (const item of orderedNodes(valid)) {
    const definition = components[item.kind];
    const started = performance.now();
    const inputs = Object.create(null);
    const unavailable = [];
    for (const port of definition.inputs) {
      const connection = valid.edges.find(edge => edge.target === item.id && edge.input === port.key);
      if (!connection && port.optional) continue;
      if (!connection) unavailable.push('请连接输入「' + port.label + '」。');
      else if (!results.has(connection.source)) unavailable.push('上游节点未生成「' + port.label + '」。');
      else inputs[port.key] = results.get(connection.source)[connection.output];
    }
    if (unavailable.length) {
      const missing = definition.inputs.some(port => !port.optional && !valid.edges.some(edge => edge.target === item.id && edge.input === port.key));
      notify({ id: item.id, status: missing ? 'error' : 'skipped', ms: 0, logs: unavailable });
      continue;
    }
    notify({ id: item.id, status: 'running', logs: ['开始运行「' + definition.name + '」。'] });
    try {
      if (item.kind === 'sample') inputs.source = sample?.columns ? (item.params.dataset === 'iris' ? sample : null) : sample?.[item.params.dataset];
      if (item.kind === 'csv') {
        const file = files[item.id];
        inputs.source = file?.table;
        inputs.name = file?.name;
      }
      if (definition.file) inputs.asset = files[item.id]?.asset;
      const useLocal = definition.local || inputs.model?.engine === 'python'
        || (item.kind === 'sample' && item.params.dataset !== 'iris' && !inputs.source)
        || (item.kind === 'forest' && item.params.task === 'regression');
      const { outputs = {}, report } = useLocal ? await local(item.kind, inputs, item.params) : executors[item.kind](inputs, item.params);
      if (outputs.model?.forest || outputs.model?.weights) report.modelDownload = { format: 'iris-model-v1', model: outputs.model };
      results.set(item.id, outputs);
      notify({ id: item.id, status: 'success', ms: performance.now() - started, report, logs: [report.note] });
    } catch (error) {
      notify({ id: item.id, status: 'error', ms: performance.now() - started, logs: [error.message || '运行失败。'] });
    }
  }
}
