export const DEFAULT_OPTIONS = Object.freeze({ test: 20, seed: 42, trees: 48, depth: 7 });

export function randomGenerator(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = Math.imul(state ^ (state >>> 15), state | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle(items, random) {
  for (let last = items.length - 1; last > 0; last -= 1) {
    const picked = Math.floor(random() * (last + 1));
    [items[last], items[picked]] = [items[picked], items[last]];
  }
  return items;
}

export function splitRows(labels, classes, testPercent, seed) {
  const groups = classes.map(() => []);
  labels.forEach((label, index) => groups[label].push(index));
  const random = randomGenerator(seed);
  const train = [];
  const test = [];
  groups.forEach((group, label) => {
    if (group.length < 2) throw new Error(`类别「${classes[label]}」至少需要 2 条样本，才能分到训练集和测试集。`);
    shuffle(group, random);
    const count = Math.max(1, Math.min(group.length - 1, Math.round(group.length * testPercent / 100)));
    test.push(...group.slice(0, count));
    train.push(...group.slice(count));
  });
  return { train: shuffle(train, random), test: shuffle(test, random) };
}

export function fitMedians(rows, train, featureNames) {
  return featureNames.map((name, column) => {
    const values = train.map(index => rows[index][column]).filter(value => value !== null).sort((a, b) => a - b);
    if (!values.length) throw new Error(`训练集中的特征「${name}」全部缺失，请调整拆分或特征列。`);
    const middle = Math.floor(values.length / 2);
    if (values.length % 2) return values[middle];
    return values[middle - 1] / 2 + values[middle] / 2;
  });
}

export function buildForest(rows, labels, train, classes, options) {
  const random = randomGenerator(options.seed ^ 0x9e3779b9);
  const featureCount = rows[0].length;
  const selectedCount = Math.ceil(Math.sqrt(featureCount));

  function grow(indices, depth) {
    const size = indices.length;
    const counts = classes.map(() => 0);
    indices.forEach(index => { counts[labels[index]] += 1; });
    const majority = counts.reduce((best, count, index) => count > counts[best] ? index : best, 0);
    if (depth >= options.depth || size < 2 || counts[majority] === size) return majority;

    const features = shuffle(Array.from({ length: featureCount }, (_, index) => index), random);
    const squared = counts.reduce((sum, count) => sum + count * count, 0);
    let bestLoss = size - squared / size;
    let split = null;
    for (let position = 0; position < features.length; position += 1) {
      if (position >= selectedCount && split) break;
      const feature = features[position];
      const ordered = [...indices].sort((a, b) => rows[a][feature] - rows[b][feature]);
      const left = counts.map(() => 0);
      const right = [...counts];
      let leftSquare = 0;
      let rightSquare = squared;
      for (let cut = 1; cut < size; cut += 1) {
        const label = labels[ordered[cut - 1]];
        leftSquare += 2 * left[label] + 1;
        rightSquare -= 2 * right[label] - 1;
        left[label] += 1;
        right[label] -= 1;
        const low = rows[ordered[cut - 1]][feature];
        const high = rows[ordered[cut]][feature];
        if (low === high) continue;
        const loss = size - leftSquare / cut - rightSquare / (size - cut);
        if (loss + 1e-10 < bestLoss) {
          bestLoss = loss;
          const midpoint = low / 2 + high / 2;
          const threshold = midpoint >= low && midpoint < high ? midpoint : low;
          split = { feature, threshold, ordered, cut };
        }
      }
    }

    if (!split) return majority;
    const { feature, threshold, ordered, cut } = split;
    return [feature, threshold, grow(ordered.slice(0, cut), depth + 1), grow(ordered.slice(cut), depth + 1)];
  }

  return Array.from({ length: options.trees }, () => {
    const bootstrap = train.map(() => train[Math.floor(random() * train.length)]);
    return grow(bootstrap, 0);
  });
}

export function voteShares(model, values) {
  const row = values.map((value, index) => value ?? model.medians[index]);
  const votes = model.classes.map(() => 0);
  for (const tree of model.forest) {
    let node = tree;
    while (Array.isArray(node)) node = row[node[0]] <= node[1] ? node[2] : node[3];
    votes[node] += 1;
  }
  return votes.map(vote => vote / model.forest.length);
}

export function predict(model, values) {
  const votes = voteShares(model, values);
  const index = votes.reduce((best, vote, candidate) => vote > votes[best] ? candidate : best, 0);
  return { index, label: model.classes[index], share: votes[index] };
}

export function evaluate(model, rows, labels) {
  const matrix = model.classes.map(() => model.classes.map(() => 0));
  rows.forEach((row, index) => { matrix[labels[index]][predict(model, row).index] += 1; });
  const perClass = matrix.map((line, index) => {
    const support = line.reduce((sum, count) => sum + count, 0);
    const predicted = matrix.reduce((sum, candidate) => sum + candidate[index], 0);
    const precision = predicted ? line[index] / predicted : 0;
    const recall = support ? line[index] / support : 0;
    const f1 = precision + recall ? 2 * precision * recall / (precision + recall) : 0;
    return { precision, recall, f1, support };
  });
  return {
    matrix,
    perClass,
    accuracy: matrix.reduce((sum, line, index) => sum + line[index], 0) / rows.length,
    macroF1: perClass.reduce((sum, group) => sum + group.f1, 0) / perClass.length,
  };
}

function importance(model, rows, labels, accuracy, seed) {
  const random = randomGenerator(seed ^ 0x85ebca6b);
  const repeats = 3;
  return model.featureNames.map((name, column) => {
    let total = 0;
    const values = rows.map(row => row[column]);
    for (let repeat = 0; repeat < repeats; repeat += 1) {
      shuffle(values, random);
      let correct = 0;
      rows.forEach((row, index) => {
        const permuted = [...row];
        permuted[column] = values[index];
        if (predict(model, permuted).index === labels[index]) correct += 1;
      });
      total += accuracy - correct / rows.length;
    }
    return { name, change: total / repeats };
  }).sort((a, b) => b.change - a.change);
}

export function runWorkflow(input, options, progress = () => {}) {
  progress('split');
  const { rows, labels, classes, featureNames } = input;
  const { train, test } = splitRows(labels, classes, options.test, options.seed);
  const medians = fitMedians(rows, train, featureNames);
  const prepared = rows.map(row => row.map((value, column) => value ?? medians[column]));

  progress('model');
  const started = performance.now();
  const forest = buildForest(prepared, labels, train, classes, options);
  const trainingMs = performance.now() - started;
  const model = { classes, featureNames, medians, forest };

  progress('evaluation');
  const testRows = test.map(index => prepared[index]);
  const testLabels = test.map(index => labels[index]);
  const metrics = evaluate(model, testRows, testLabels);
  return {
    model,
    metrics,
    importance: importance(model, testRows, testLabels, metrics.accuracy, options.seed),
    trainCount: train.length,
    testCount: test.length,
    trainingMs,
  };
}
