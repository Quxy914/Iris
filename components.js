import { extendedGroups, extensionComponents } from './catalog.js';

const input = (key, label, type) => ({ key, label, type });
const output = input;
const number = (key, label, value, min, max, step = 1) => ({ key, label, kind: 'number', value, min, max, step });
const text = (key, label, value = '', hint = '') => ({ key, label, kind: 'text', value, hint });
const columns = (key, label, hint) => ({ ...text(key, label, '', hint), kind: 'columns' });
const column = (key, label, hint) => ({ ...text(key, label, '', hint), kind: 'column' });
const define = (name, group, description, inputs, outputs, fields, code) => ({ name, group, description, inputs, outputs, fields, code });

export const groups = {
  input: ['数据输入', 'table', '通用组件'], prepare: ['数据处理', 'sliders', '通用组件'],
  output: extendedGroups.output, model: ['机器学习', 'layers', '机器学习'], deep: extendedGroups.deep,
  evaluate: ['评估与预测', 'bars', '机器学习'], explain: ['可解释分析', 'spark', '机器学习'],
  statistics: ['统计方法', 'stats', '数值分析'], chart: ['图表', 'chart', '数值分析'],
  symbolic: extendedGroups.symbolic, numerical: extendedGroups.numerical,
  optimize: extendedGroups.optimize, images: extendedGroups.images,
};

const table = input('data', '数据', 'table');
const model = input('model', '模型', 'model');
const featureField = columns('features', '特征列', '留空时使用标签以外的全部数值列。');
const transformPorts = [table, output('transform', '预处理规则', 'transform')];
const transformFields = [columns('columns', '处理列', '留空时选择全部数值列。用逗号分隔列名。')];

export const components = {
  sample: define('数据集', 'input', '选择鸢尾花、糖尿病回归或葡萄酒数据集。', [], [table],
    [{ key: 'dataset', label: '数据集', kind: 'choice', value: 'iris', choices: [['iris', '鸢尾花'], ['diabetes', '糖尿病'], ['wine', '葡萄酒']] }],
    'from sklearn.datasets import load_iris\n\ndata = load_iris(as_frame=True).frame'),
  csv: define('文件导入数据表', 'input', '读取本机 UTF-8 CSV。第一行应为唯一列名，最多 256 KB、1,500 行、24 列。', [], [table], [],
    'import pandas as pd\n\ndata = pd.read_csv("dataset.csv", encoding="utf-8-sig")'),
  preview: define('数据预览', 'prepare', '展示前几行并把完整数据传给下游节点。', [table], [table],
    [number('rows', '预览行数', 8, 1, 20)], 'preview = data.head(8)'),
  select: define('选择列', 'prepare', '按给定的顺序保留列。可同时保留模型需要用到的标签列。', [table], [table],
    [columns('columns', '保留列', '用逗号分隔列名。留空保留所有列。')], 'data = data.loc[:, ["feature", "target"]]'),
  missing: define('缺失值处理', 'prepare', '用输入数据的列中位数填补空值，并输出可用于测试集的同一套填补规则。', [table], transformPorts, transformFields,
    'from sklearn.impute import SimpleImputer\n\nfill = SimpleImputer(strategy="median")\ntrain_imputed = fill.fit_transform(X_train)\ntest_imputed = fill.transform(X_test)'),
  scale: define('标准化', 'prepare', '用输入数据的均值和总体标准差做 Z-score 标准化，保留空值，并输出可复用的变换规则。', [table], transformPorts, transformFields,
    'from sklearn.preprocessing import StandardScaler\n\nscale = StandardScaler()\nX_train_scaled = scale.fit_transform(X_train)\nX_test_scaled = scale.transform(X_test)'),
  transform: define('应用预处理', 'prepare', '应用上游提供的填补或标准化规则。训练数据上拟合的规则可以直接作用于测试集或待预测数据。', [table, input('transform', '预处理规则', 'transform')], [table], [],
    'X_new_transformed = fitted_transformer.transform(X_new)'),
  split: define('训练测试拆分', 'prepare', '按比例随机划分。指定分层列时，每个类别都分到训练集和测试集。', [table],
    [output('train', '训练集', 'table'), output('test', '测试集', 'table')], [number('test', '测试集比例（%）', 20, 5, 50), number('seed', '随机种子', 42, 0, 2147483647), column('strata', '分层列', '分类任务可选择标签列。留空时随机拆分。')],
    'from sklearn.model_selection import train_test_split\n\ntrain, test = train_test_split(data, test_size=0.2,\n    random_state=42, stratify=data["species"])'),
  forest: define('随机森林', 'model', '对训练样本进行有放回抽样，用随机特征训练多棵决策树。支持分类和回归，回归模式使用本机 Python。', [table], [model],
    [{ key: 'task', label: '任务类型', kind: 'choice', value: 'classification', choices: [['classification', '分类'], ['regression', '回归']] },
      column('target', '目标列', '留空使用最后一列。'), featureField, number('trees', '树的数量', 48, 4, 128), number('depth', '最大深度', 7, 1, 12), number('seed', '随机种子', 42, 0, 2147483647)],
    'from sklearn.impute import SimpleImputer\nfrom sklearn.ensemble import RandomForestClassifier\nfrom sklearn.pipeline import make_pipeline\n\nmodel = make_pipeline(SimpleImputer(strategy="median"),\n    RandomForestClassifier(n_estimators=48, max_depth=7, random_state=42))\nmodel.fit(X_train, y_train)'),
  regression: define('线性回归', 'model', '用标准化后的数值特征拟合连续目标。L2 正则强度大于零时使用岭回归。', [table], [model],
    [column('target', '数值目标', '留空使用最后一列。'), featureField, number('penalty', 'L2 正则强度', 0.01, 0, 100, 0.01)],
    'from sklearn.pipeline import make_pipeline\nfrom sklearn.impute import SimpleImputer\nfrom sklearn.preprocessing import StandardScaler\nfrom sklearn.linear_model import Ridge\n\nmodel = make_pipeline(SimpleImputer(strategy="median"),\n    StandardScaler(), Ridge(alpha=0.01))\nmodel.fit(X_train, y_train)'),
  evaluate: define('模型评估', 'evaluate', '将模型接到留出的测试数据上。分类输出准确率、宏平均 F1 和混淆矩阵，回归输出 R²、RMSE 和 MAE。', [model, input('data', '测试数据', 'table')], [], [],
    'from sklearn.metrics import classification_report, confusion_matrix\n\ny_pred = model.predict(X_test)\nprint(classification_report(y_test, y_pred))\nprint(confusion_matrix(y_test, y_pred))'),
  predict: define('预测', 'evaluate', '按训练时的列名和规则批量预测。输出保留原数据，并追加预测值和分类投票占比。', [model, table], [table], [],
    'predicted = data.assign(prediction=model.predict(data[features]))'),
  compare_models: define('模型对比', 'evaluate', '在同一个留出测试集上比较两个浏览器模型。两个模型需要使用相同的任务和目标列。', [model, input('other', '第二个模型', 'model'), input('data', '共同测试数据', 'table')], [table],
    [text('first', '第一个模型名称', '模型 A'), text('second', '第二个模型名称', '模型 B')],
    'results = {name: estimator.score(X_test, y_test)\n           for name, estimator in models.items()}'),
  predict_one: define('单组参数预测', 'evaluate', '按模型特征名称填入一组数值。留空的特征使用训练中位数。', [model], [table],
    [text('values', '特征值 JSON', '', '例如 {"feature_1": 2.5}。使用训练模型的列名。')],
    'row = pd.DataFrame([parameters], columns=features).fillna(training_medians)\nresult = model.predict(row)'),
  parameter_sweep: define('单参数扫描', 'evaluate', '在上游数据的取值范围内改变一个特征，其余特征固定为训练中位数。分类绘制指定类别的树投票占比。', [model, input('data', '参考取值数据', 'table')], [table],
    [column('feature', '扫描特征', '留空使用模型第一个特征。'), text('category', '分类解释类别', '', '留空使用第一个类别。'), number('points', '取值点数', 30, 2, 100)],
    'points = np.linspace(reference[feature].min(), reference[feature].max(), 30)\nX = pd.DataFrame([training_medians] * len(points))\nX[feature] = points\nresult = model.predict(X)'),
  pareto: define('帕累托前沿', 'chart', '在提供的候选方案上同时最小化两个数值目标，标记并导出非支配方案。', [table], [table],
    [column('x', '目标一', '留空使用第一个数值列。'), column('y', '目标二', '留空使用第二个数值列。')],
    'scores = data[[objective_1, objective_2]].to_numpy()\nfront = [i for i, p in enumerate(scores)\n         if not ((scores <= p).all(axis=1) & (scores < p).any(axis=1)).any()]'),
  shap: define('SHAP 分析', 'explain', '用训练背景样本和随机特征排列估计 interventional SHAP 值。分类解释一个类别的树投票占比，回归解释预测值。逐行贡献与基线之和等于预测值。', [model, input('data', '解释数据', 'table')], [output('data', 'SHAP 贡献表', 'table')],
    [text('target', '解释类别（分类）', '', '留空使用第一个训练类别。回归直接解释预测值。'), number('rows', '解释样本数上限', 24, 1, 40), number('permutations', '每行采样排列数', 24, 4, 64), number('seed', '随机种子', 42, 0, 2147483647)],
    'import shap\n\nscore = lambda X: model.predict_proba(X)[:, class_index]\nexplainer = shap.PermutationExplainer(score, X_train)\nvalues = explainer(X_test.iloc[:24])\nshap.plots.bar(values)'),
  describe: define('描述统计', 'statistics', '计算每个数值列的有效值计数、缺失数、均值、样本标准差和四分位数。', [table], [output('data', '统计表', 'table')], transformFields,
    'summary = data.describe().T'),
  correlation: define('Pearson线性相关分析', 'statistics', '对每对数值列使用共同非空的样本计算 Pearson 相关系数。常数列或样本不足时结果留空。', [table], [output('data', '相关矩阵', 'table')], transformFields,
    'matrix = data.corr(method="pearson", numeric_only=True)'),
  scatter: define('散点图', 'chart', '绘制两列数值的散点。只有两列都有值的样本才进入图表。', [table], [], [column('x', '横轴列', '留空使用第一个数值列。'), column('y', '纵轴列', '留空使用第二个数值列。')],
    'import matplotlib.pyplot as plt\n\nplt.scatter(data["feature_x"], data["feature_y"])\nplt.xlabel("feature_x")\nplt.ylabel("feature_y")\nplt.show()'),
  histogram: define('直方图', 'chart', '将一列数值分入等宽区间，展示样本的频数分布。', [table], [], [column('x', '数值列', '留空使用第一个数值列。'), number('bins', '区间数', 12, 3, 40)],
    'import matplotlib.pyplot as plt\n\nplt.hist(data["feature"].dropna(), bins=12)\nplt.show()'),
  ...extensionComponents,
};

export const portTypes = { table: '数据表', model: '模型', transform: '预处理规则',
  matrix: '矩阵', image: '图像', images: '图像集', formula: '公式', curve: '曲线模型' };

export const node = (id, kind, x, y, params = {}) => ({
  id, kind, x, y, params: { ...Object.fromEntries(components[kind].fields.map(field => [field.key, field.value])), ...params },
});

export const edge = (source, output, target, input) => ({ source, output, target, input });

export const templates = [
  {
    title: '鸢尾花分类', description: '分层拆分、随机森林、独立测试集与 SHAP',
    nodes: [
      node('source', 'sample', 36, 218), node('preview', 'preview', 263, 100),
      node('split', 'split', 263, 302, { strata: 'species' }), node('forest', 'forest', 512, 132, { target: 'species' }),
      node('evaluation', 'evaluate', 772, 101), node('shap', 'shap', 772, 326, { target: 'versicolor' }),
    ],
    edges: [edge('source', 'data', 'preview', 'data'), edge('preview', 'data', 'split', 'data'),
      edge('split', 'train', 'forest', 'data'), edge('forest', 'model', 'evaluation', 'model'),
      edge('split', 'test', 'evaluation', 'data'), edge('forest', 'model', 'shap', 'model'), edge('split', 'test', 'shap', 'data')],
  },
  {
    title: '同一测试集模型对比', description: '随机森林参数对比、共同留出评估和单参数扫描',
    nodes: [node('source', 'sample', 20, 220), node('split', 'split', 244, 220, { strata: 'species' }),
      node('forest', 'forest', 485, 55, { target: 'species', depth: 4 }),
      node('forest_b', 'forest', 485, 270, { target: 'species', depth: 9 }),
      node('comparison', 'compare_models', 750, 115, { first: '随机森林 · 深度 4', second: '随机森林 · 深度 9' }),
      node('sweep', 'parameter_sweep', 750, 355, { feature: 'petal_length_cm', category: 'versicolor' })],
    edges: [edge('source', 'data', 'split', 'data'), edge('split', 'train', 'forest', 'data'),
      edge('split', 'train', 'forest_b', 'data'), edge('forest', 'model', 'comparison', 'model'),
      edge('forest_b', 'model', 'comparison', 'other'), edge('split', 'test', 'comparison', 'data'),
      edge('forest', 'model', 'sweep', 'model'), edge('split', 'train', 'sweep', 'data')],
  },
  {
    title: '表格数据探索', description: '描述统计、Pearson 相关、散点图和直方图',
    nodes: [node('source', 'sample', 32, 240), node('preview', 'preview', 257, 240), node('summary', 'describe', 527, 34),
      node('correlation', 'correlation', 527, 214), node('scatter', 'scatter', 527, 394), node('histogram', 'histogram', 757, 394)],
    edges: [edge('source', 'data', 'preview', 'data'), ...['summary', 'correlation', 'scatter', 'histogram'].map(id => edge('preview', 'data', id, 'data'))],
  },
  {
    title: '双目标帕累托分析', description: '导入候选方案，查看并导出两个最小化目标的非支配点',
    nodes: [node('source', 'csv', 130, 210), node('pareto', 'pareto', 430, 210)],
    edges: [edge('source', 'data', 'pareto', 'data')],
  },
  {
    title: '连续值回归', description: '以鸢尾花花瓣长度为例，运行岭回归和独立评估',
    nodes: [node('source', 'sample', 32, 213), node('split', 'split', 259, 213),
      node('regression', 'regression', 495, 111, { target: 'petal_length_cm' }),
      node('evaluation', 'evaluate', 734, 70), node('predict', 'predict', 734, 228),
      node('single', 'predict_one', 734, 386)],
    edges: [edge('source', 'data', 'split', 'data'), edge('split', 'train', 'regression', 'data'),
      ...['evaluation', 'predict'].flatMap(id => [edge('regression', 'model', id, 'model'), edge('split', 'test', id, 'data')]),
      edge('regression', 'model', 'single', 'model')],
  },
  {
    title: '回归全流程（糖尿病）', description: '糖尿病数据、独立拆分、线性回归和预测评估',
    nodes: [node('source', 'sample', 35, 213, { dataset: 'diabetes' }), node('split', 'split', 255, 213),
      node('regression', 'regression', 496, 111, { target: 'target' }),
      node('evaluation', 'evaluate', 735, 86), node('predict', 'predict', 735, 314)],
    edges: [edge('source', 'data', 'split', 'data'), edge('split', 'train', 'regression', 'data'),
      ...['evaluation', 'predict'].flatMap(id => [edge('regression', 'model', id, 'model'), edge('split', 'test', id, 'data')])],
  },
  {
    title: '聚类全流程（红酒）', description: '葡萄酒样本、数值特征选择、KMeans 聚类和结果预览',
    nodes: [node('source', 'sample', 36, 213, { dataset: 'wine' }), node('cluster', 'kmeans', 279, 213, { features: 'alcohol,malic_acid,ash,flavanoids,color_intensity' }),
      node('preview', 'preview', 560, 213)],
    edges: [edge('source', 'data', 'cluster', 'data'), edge('cluster', 'data', 'preview', 'data')],
  },
  {
    title: '综合演示（全流程+全图表）', description: '从回归数据准备到模型评估，并在并行分支生成图表',
    nodes: [node('source', 'sample', 24, 130), node('split', 'split', 254, 130), node('fit', 'regression', 485, 28, { target: 'petal_length_cm' }),
      node('evaluation', 'evaluate', 735, 28), node('predictions', 'predict', 735, 250),
      ...Object.entries(components).filter(([, definition]) => definition.group === 'chart').map(([kind], index) =>
        node('chart_' + index, kind, 262 + (index % 5) * 228, 476 + Math.floor(index / 5) * 150,
          kind === 'residual_chart' ? { actual: 'petal_length_cm' } : {}))],
    edges: [edge('source', 'data', 'split', 'data'), edge('split', 'train', 'fit', 'data'),
      ...['evaluation', 'predictions'].flatMap(id => [edge('fit', 'model', id, 'model'), edge('split', 'test', id, 'data')]),
      ...Object.entries(components).filter(([, definition]) => definition.group === 'chart').map(([kind], index) =>
        edge(kind === 'residual_chart' ? 'predictions' : 'source', 'data', 'chart_' + index, 'data'))],
  },
];

