const port = (key, label, type = 'table', optional = false) => ({ key, label, type, optional });
const field = (key, label, value = '', kind = 'text') => ({ key, label, kind, value });
const n = (key, label, value, min = 1, max = 1000, step = 1) => ({ ...field(key, label, value, 'number'), min, max, step });
const col = (key, label, value = '') => field(key, label, value, 'column');
const text = field;
const choice = (key, label, value, values) => ({ ...field(key, label, value, 'choice'), choices: values });
const data = port('data', '数据');
const model = port('model', '模型', 'model');
const matrix = port('matrix', '矩阵', 'matrix');
const image = port('image', '图像', 'image');
const images = port('images', '图像集', 'images');
const formula = port('formula', '公式', 'formula');
const curve = port('curve', '曲线模型', 'curve');
const second = port('other', '第二张表');
const more = port('extra', '第三张表（可选）', 'table', true);
const cols = text('columns', '列名（逗号分隔）');
const target = col('target', '目标列');
const seed = n('seed', '随机种子', 42, 0, 2147483647);
const rows = n('count', '样本数', 50, 1, 1500);
const task = choice('task', '任务', 'classification', [['classification', '分类'], ['regression', '回归']]);
const modelFields = [target, text('features', '数值特征列（逗号分隔）'), seed];
const x = col('x', '横轴或第一列');
const y = col('y', '纵轴或第二列');
const z = col('z', '第三轴或大小列');
const a = col('a', '第一数值列');
const b = col('b', '第二数值列');
const value = col('value', '数值列');
const group = col('group', '分组列');
const actual = col('actual', '实际值列', 'actual');
const predicted = col('predicted', '预测值列', '预测值');
const code = expression => 'import pandas as pd\n\n' + expression;

function def(name, group, description, inputs = [data], outputs = [data], fields = [], example = '', file = null) {
  return { name, group, description, inputs, outputs, fields, code: example, file, local: true };
}

export const extendedGroups = {
  output: ['输出', 'table', '通用组件'],
  deep: ['深度学习', 'layers', '机器学习'],
  symbolic: ['符号计算', 'stats', '建模仿真'],
  numerical: ['数值计算与矩阵', 'sliders', '建模仿真'],
  optimize: ['优化求解', 'spark', '建模仿真'],
  images: ['图像与缺陷', 'chart', '建模仿真'],
};

const training = (name, description, fields, example) => def(name, 'model', description, [data], [model], fields, example);
const predictNode = (name, group = 'evaluate') => def(name, group, '用上游模型对输入数据逐行预测，并输出预测表。', [model, data], [data], [], 'predictions = model.predict(X)');
const visionTrain = (name, description) => def(name, 'deep', description, [images], [model], [n('epochs', '训练轮数', 3, 1, 30), n('size', '输入尺寸', 128, 32, 640, 32), seed],
  'model.fit(training_images, training_labels)');
const visionPredict = (name) => def(name, 'deep', '使用已训练的视觉模型对图像集逐张推理。', [model, images], [data], [], 'predictions = model.predict(images)');

export const extensionComponents = {
  load_model: def('加载已保存模型', 'input', '读取 Iris 导出的 JSON 模型文件。', [], [model], [], 'import json\n\nmetadata = json.load(open("iris-model.json", encoding="utf-8"))', 'model'),
  mysql: def('MySQL数据', 'input', '使用服务器配置的只读 MySQL 账号读取指定数据表。', [], [data], [text('table', '表名'), n('count', '读取行数', 100, 1, 1500)], 'import pandas as pd\n\ndata = pd.read_sql_table("samples", connection)'),
  encode: def('类别编码', 'prepare', '将选中的类别列转为按字典序排列的整数，或独热列。', [data], [data], [cols, choice('mode', '编码方式', 'onehot', [['onehot', '独热编码'], ['ordinal', '整数编码']])], code('encoded = pd.get_dummies(data, columns=["category"])')),
  concat: def('纵向合并', 'prepare', '保留列的并集，将数据行依次叠放。', [data, second], [data], [], code('result = pd.concat([left, right], ignore_index=True)')),
  join: def('横向连接', 'prepare', '按指定键连接两张数据表。', [data, second], [data], [text('key', '连接键'), choice('how', '连接方式', 'inner', [['inner', '内连接'], ['left', '左连接'], ['right', '右连接'], ['outer', '外连接']])], code('result = left.merge(right, on="key", how="inner")')),
  balance: def('类别平衡', 'prepare', '按标签对少数类过采样，或对多数类欠采样。', [data], [data], [target, choice('mode', '策略', 'over', [['over', '过采样'], ['under', '欠采样']]), seed], code('balanced = data.groupby("target", group_keys=False).sample(n=50, replace=True)')),
  convert: def('类型转换', 'prepare', '把指定列转换为数值、整数、文本或日期。', [data], [data], [cols, choice('mode', '目标类型', 'number', [['number', '数值'], ['integer', '整数'], ['text', '文本'], ['date', '日期']])], code('data["value"] = pd.to_numeric(data["value"], errors="raise")')),
  rename: def('重命名', 'prepare', '用 JSON 对象配置原列名和新列名的映射。', [data], [data], [text('mapping', '列名映射 JSON', '{}')], code('data = data.rename(columns={"old": "new"})')),
  dedup: def('去重处理', 'prepare', '根据指定列删除重复记录。留空按整行判断。', [data], [data], [cols], 'clean = data.drop_duplicates(subset=["id"])'),
  outlier: def('异常值检测', 'prepare', '使用四分位距规则标记至少一个数值列异常的样本。', [data], [data], [cols, n('factor', 'IQR 倍数', 1.5, .1, 20, .1)], 'q1, q3 = data.quantile(.25), data.quantile(.75)\nflagged = ((data < q1 - 1.5*(q3-q1)) | (data > q3 + 1.5*(q3-q1))).any(axis=1)'),
  quality: def('数据质量检查', 'prepare', '输出各列的类型、缺失数、唯一值数，以及整表的重复行数。', [data], [data], [], 'summary = data.agg(["count", "nunique"])'),
  sample_random: def('随机抽样', 'prepare', '在输入数据中随机无放回抽取指定数量的样本。', [data], [data], [rows, seed], 'sample = data.sample(n=50, random_state=42)'),
  sample_strata: def('分层抽样', 'prepare', '在指定列的每个组内无放回抽取样本。', [data], [data], [group, n('count', '每层样本数', 10, 1, 1500), seed], 'sample = data.groupby("category", group_keys=False).sample(n=10, random_state=42)'),
  topn: def('排序取TopN', 'prepare', '按指定列排序，取前 N 行。', [data], [data], [value, n('count', '保留行数', 10, 1, 1500), choice('order', '排序', 'desc', [['desc', '降序'], ['asc', '升序']])], 'result = data.sort_values("value", ascending=False).head(10)'),
  group_summary: def('分组汇总', 'prepare', '按类别对数值列计算均值、总和、数量或中位数。', [data], [data], [group, value, choice('method', '聚合方法', 'mean', [['mean', '均值'], ['sum', '总和'], ['count', '数量'], ['median', '中位数']])], 'summary = data.groupby("category")["value"].mean()'),
  combine: def('多表拼接', 'prepare', '将两张或三张表按行追加或按行号并排。', [data, second, more], [data], [choice('mode', '拼接方向', 'rows', [['rows', '纵向'], ['columns', '横向']])], code('result = pd.concat([first, second, third], axis=0)')),
  export_data: def('数据导出', 'output', '准备当前表格的 CSV 下载，文件由浏览器保存。', [data], [], [], 'data.to_csv("result.csv", index=False, encoding="utf-8-sig")'),
  material_db: def('导入到材料数据库', 'output', '将输入表格追加到本机 SQLite 材料数据库。', [data], [], [text('collection', '集合名', 'materials')], 'import sqlite3\n\nconnection = sqlite3.connect("materials.sqlite3")\n# 按集合名和时间保存每条记录。'),
  feature: def('特征选择', 'model', '按互信息选择与标签关联较强的数值特征。', [data], [data], [target, task, n('count', '特征数', 3, 1, 24), seed], 'from sklearn.feature_selection import SelectKBest, mutual_info_classif\n\nX_selected = SelectKBest(mutual_info_classif, k=3).fit_transform(X, y)'),
  tune: training('超参搜索', '用交叉验证在有限参数网格中选择随机森林或线性模型参数。', [...modelFields, task, n('folds', '验证折数', 4, 2, 8)], 'from sklearn.model_selection import GridSearchCV\n\nsearch = GridSearchCV(estimator, parameter_grid, cv=4)\nsearch.fit(X, y)'),
  formula_import: def('材料化学式导入', 'model', '从输入列读取材料化学式，校验并标准化组成表示。', [data], [data], [col('formula', '化学式列')], 'from pymatgen.core import Composition\n\ncompositions = [Composition(value) for value in data["formula"]]'),
  crystal: def('材料晶体结构导入', 'model', '读取本机 CIF 并提取晶胞和组成信息。', [], [data], [], 'from pymatgen.core import Structure\n\nstructure = Structure.from_file("structure.cif")', 'crystal'),
  descriptors: def('材料描述符自动提取', 'model', '从化学组成计算元素数、加权原子序数和化学计量描述符。', [data], [data], [col('formula', '化学式列')], 'from pymatgen.core import Composition\n\nfractions = Composition("Al2O3").fractional_composition'),
  ridge: training('岭回归', '使用 L2 惩罚的线性回归。', [...modelFields, n('alpha', '正则强度', 1, .01, 100, .01)], 'from sklearn.linear_model import Ridge\n\nmodel = Ridge(alpha=1.0).fit(X, y)'),
  lasso: training('Lasso回归', '使用 L1 惩罚的线性回归。', [...modelFields, n('alpha', '正则强度', .1, .01, 100, .01)], 'from sklearn.linear_model import Lasso\n\nmodel = Lasso(alpha=.1).fit(X, y)'),
  elastic: training('弹性网络回归', '结合 L1 与 L2 正则项拟合线性模型。', [...modelFields, n('alpha', '正则强度', .1, .01, 100, .01), n('ratio', 'L1 比例', .5, 0, 1, .01)], 'from sklearn.linear_model import ElasticNet\n\nmodel = ElasticNet(alpha=.1, l1_ratio=.5).fit(X, y)'),
  logistic: training('逻辑回归', '用对数几率模型进行有监督分类。', [...modelFields, n('c', '逆正则强度', 1, .01, 100, .01)], 'from sklearn.linear_model import LogisticRegression\n\nmodel = LogisticRegression().fit(X, y)'),
  tree: training('决策树', '递归寻找特征分割，支持分类和回归。', [...modelFields, task, n('depth', '最大深度', 6, 1, 30)], 'from sklearn.tree import DecisionTreeClassifier\n\nmodel = DecisionTreeClassifier(max_depth=6).fit(X, y)'),
  gbdt: training('梯度提升树(GBDT)', '迭代拟合梯度残差，支持分类和回归。', [...modelFields, task, n('count', '树数量', 60, 1, 250), n('depth', '最大深度', 3, 1, 10)], 'from sklearn.ensemble import GradientBoostingClassifier\n\nmodel = GradientBoostingClassifier(n_estimators=60).fit(X, y)'),
  xgboost: training('XGBoost', '调用 XGBoost 训练分类或回归模型。', [...modelFields, task, n('count', '树数量', 60, 1, 250), n('depth', '最大深度', 4, 1, 10)], 'from xgboost import XGBClassifier\n\nmodel = XGBClassifier(n_estimators=60, max_depth=4).fit(X, y)'),
  svm: training('支持向量机(SVM)', '使用 RBF 核进行分类或回归。', [...modelFields, task, n('c', '惩罚参数 C', 1, .01, 100, .01)], 'from sklearn.svm import SVC\n\nmodel = SVC(C=1, probability=True).fit(X, y)'),
  knn: training('K近邻(KNN)', '按邻居距离做分类投票或回归。', [...modelFields, task, n('count', '近邻数', 5, 1, 50)], 'from sklearn.neighbors import KNeighborsClassifier\n\nmodel = KNeighborsClassifier(n_neighbors=5).fit(X, y)'),
  kmeans: def('KMeans聚类', 'model', '标准化后拟合 KMeans，并返回模型和带簇编号的数据表。', [data], [model, data], [text('features', '数值特征列（逗号分隔）'), n('count', '聚类数', 3, 2, 30), seed], 'from sklearn.cluster import KMeans\n\nclusters = KMeans(n_clusters=3, random_state=42).fit_predict(X)'),
  model_apply: predictNode('加载模型处理数据', 'model'),
  mlp: def('神经网络(MLP)', 'deep', '使用 scikit-learn 多层感知机训练分类或回归。', [data], [model], [...modelFields, task, n('width', '隐藏层宽度', 32, 4, 128), n('epochs', '最大迭代数', 100, 1, 500)], 'from sklearn.neural_network import MLPClassifier\n\nmodel = MLPClassifier(hidden_layer_sizes=(32, 16)).fit(X, y)'),
  torch_class: def('DNN分类（PyTorch）', 'deep', '用 PyTorch 全连接网络训练分类模型。', [data], [model], [...modelFields, n('width', '隐藏层宽度', 32, 4, 128), n('epochs', '训练轮数', 20, 1, 150)], 'from torch import nn\n\nnetwork = nn.Sequential(nn.Linear(n_features, 32), nn.ReLU(), nn.Linear(32, n_classes))'),
  torch_reg: def('DNN回归（PyTorch）', 'deep', '用 PyTorch 全连接网络拟合连续值。', [data], [model], [...modelFields, n('width', '隐藏层宽度', 32, 4, 128), n('epochs', '训练轮数', 20, 1, 150)], 'from torch import nn\n\nnetwork = nn.Sequential(nn.Linear(n_features, 32), nn.ReLU(), nn.Linear(32, 1))'),
  tf_class: def('DNN分类（TensorFlow结构等效）', 'deep', '用 TensorFlow/Keras 构建等效全连接分类结构。', [data], [model], [...modelFields, n('width', '隐藏层宽度', 32, 4, 128), n('epochs', '训练轮数', 20, 1, 150)], 'from tensorflow import keras\n\nmodel = keras.Sequential([keras.layers.Dense(32, activation="relu"), keras.layers.Dense(n_classes, activation="softmax")])'),
  tf_reg: def('DNN回归（TensorFlow结构等效）', 'deep', '用 TensorFlow/Keras 构建等效全连接回归结构。', [data], [model], [...modelFields, n('width', '隐藏层宽度', 32, 4, 128), n('epochs', '训练轮数', 20, 1, 150)], 'from tensorflow import keras\n\nmodel = keras.Sequential([keras.layers.Dense(32, activation="relu"), keras.layers.Dense(1)])'),
  torch_predict: predictNode('DNN预测（PyTorch）', 'deep'),
  tf_predict: predictNode('DNN预测（TensorFlow结构等效）', 'deep'),
  image_set: def('视觉模型图像输入', 'deep', '读取图像及其可选的分割掩膜或检测标签。', [], [images], [], 'from PIL import Image\n\nimage = Image.open("images/sample.png").convert("RGB")', 'images'),
  unet_train: visionTrain('U-net图像分割训练', '训练小型 U-Net，ZIP 内需要名称匹配的 images/ 与 masks/。'),
  unet_predict: visionPredict('U-net模型推理'),
  yolo_train: visionTrain('YOLO图像检测训练', '调用 Ultralytics 训练，ZIP 内需要 images/ 及 YOLO 格式 labels/。'),
  yolo_predict: visionPredict('YOLO模型推理'),
  cv: def('交叉验证', 'evaluate', '按传入模型的训练配置，在输入数据上重新拟合并交叉验证。', [model, data], [data], [n('folds', '折数', 5, 2, 10), seed], 'from sklearn.model_selection import cross_validate\n\nscores = cross_validate(model, X, y, cv=5)'),
  metrics_class: def('分类指标', 'evaluate', '从真实标签与预测标签计算准确率、宏平均 F1 和混淆矩阵。', [data], [data], [actual, predicted], 'from sklearn.metrics import classification_report\n\nprint(classification_report(y_true, y_pred))'),
  metrics_reg: def('回归指标', 'evaluate', '从实际值和预测值计算 RMSE、MAE 和 R²。', [data], [data], [actual, predicted], 'from sklearn.metrics import mean_absolute_error, r2_score\n\nmae = mean_absolute_error(y_true, y_pred)'),
  confidence: def('分类模型评估（置信度）', 'evaluate', '列出预测类别、模型概率，以及每条预测是否正确。', [model, data], [data], [], 'confidence = model.predict_proba(X).max(axis=1)'),
  uncertainty: def('回归模型评估（不确定性）', 'evaluate', '输出预测值和经验区间。可用树间离散度时优先使用该方法。', [model, data], [data], [], 'import numpy as np\n\nstd = np.std([tree.predict(X) for tree in forest.estimators_], axis=0)'),
  sensitivity_class: def('分类模型灵敏度', 'evaluate', '对单个特征按训练尺度扰动，比较类别翻转比例。', [model, data], [data], [n('delta', '扰动倍数（标准差）', .1, .01, 5, .01)], 'sensitivity = (model.predict(X_shifted) != model.predict(X)).mean()'),
  sensitivity_reg: def('回归模型灵敏度', 'evaluate', '按训练尺度逐个扰动特征，比较平均绝对预测变化。', [model, data], [data], [n('delta', '扰动倍数（标准差）', .1, .01, 5, .01)], 'import numpy as np\n\nsensitivity = np.mean(np.abs(model.predict(X_shifted) - model.predict(X)))'),
  cv_traditional: def('传统模型交叉验证', 'evaluate', '在同一批评估折上比较表格模型的指标。', [data], [data], [...modelFields, task, n('folds', '折数', 5, 2, 10)], 'from sklearn.model_selection import cross_val_score\n\nscores = cross_val_score(estimator, X, y, cv=5)'),
};

const stats = [
  ['ci', '置信区间估计', '用 t 分布估计样本均值的双侧置信区间。', [value, n('level', '置信水平', .95, .5, .999, .001)], 'stats.t.interval(.95, len(x)-1, loc=x.mean(), scale=stats.sem(x))'],
  ['residual_outlier', '回归残差异常识别', '计算实际值减预测值，并标记绝对标准化残差较大的样本。', [actual, predicted, n('factor', '标准化残差阈值', 3, .1, 20, .1)], 'abs(stats.zscore(y_true-y_pred)) > 3'],
  ['residual_test', '回归残差合理性检验', '计算残差均值、Shapiro–Wilk 检验和 Durbin–Watson 统计量。', [actual, predicted], 'stats.shapiro(y_true-y_pred)'],
  ['nonparam_two', '非参数两组检验', '使用 Mann–Whitney U 检验比较两个独立样本。', [a, b], 'stats.mannwhitneyu(x, y, alternative="two-sided")'],
  ['nonparam_multi', '非参数多组检验', '使用 Kruskal–Wallis 检验比较多个独立分组。', [group, value], 'stats.kruskal(*groups)'],
  ['spearman', 'Spearman秩相关分析', '生成 Spearman 秩相关矩阵。', [cols], 'data.corr(method="spearman", numeric_only=True)'],
  ['curve_fit', '常用曲线拟合', '拟合线性、二次或指数曲线，输出曲线模型和拟合表。', [x, y, choice('mode', '曲线类型', 'linear', [['linear', '线性'], ['quadratic', '二次'], ['exponential', '指数']])], 'from numpy.polynomial import Polynomial\n\ncurve = Polynomial.fit(x, y, deg=2)'],
  ['curve_predict', '常用曲线预测', '使用上游拟合的曲线计算新横坐标的预测值。', [x], 'predicted = curve(x_new)'],
  ['ttest', '两样本t检验', '使用 Welch t 检验比较独立样本均值。', [a, b], 'stats.ttest_ind(x, y, equal_var=False)'],
  ['anova', '单因素方差分析', '用 F 检验比较多个分组的均值。', [group, value], 'stats.f_oneway(*groups)'],
  ['anova_factor', '方差分析（分类因子）', '按单个分类因子分解组间与组内平方和。', [group, value], 'stats.f_oneway(*groups)'],
  ['chi', '卡方独立性检验', '构建列联表并检验两个分类变量的独立性。', [a, b], 'stats.chi2_contingency(pd.crosstab(x, y))'],
  ['factor', '因子分析', '用最大似然因子分析提取潜在因子。', [cols, n('count', '因子数', 2, 1, 24), seed], 'from sklearn.decomposition import FactorAnalysis\n\nscores = FactorAnalysis(n_components=2).fit_transform(X)'],
  ['resample_one', '单列抽样与重采样分析', '对一列做 Bootstrap 重采样，输出均值分布。', [value, n('count', '重采样次数', 100, 5, 500), seed], 'stats.bootstrap((x,), np.mean, n_resamples=100)'],
  ['resample_many', '多列抽样与重采样分析', '同步重采样多列，保留原始行内关系。', [cols, n('count', '重采样次数', 100, 5, 500), seed], 'sample = data.sample(len(data), replace=True, random_state=42)'],
  ['frequency', '频数与占比统计', '统计列中的值、频数及相对占比。', [col('value', '统计列')], 'frequency = data["category"].value_counts(dropna=False, normalize=True)'],
  ['merge_columns', '合并列数据（不同长度）', '按现有行号并排拼接两张表，补全长度不等的列。', [], 'result = pd.concat([first, second], axis=1)'],
  ['least_squares', '最小二乘法拟合', '用普通最小二乘拟合一条直线。', [x, y], 'stats.linregress(x, y)'],
  ['correlation_general', '相关性分析', '按 Pearson、Spearman 或 Kendall 方法输出两两相关性。', [cols, choice('mode', '相关方法', 'pearson', [['pearson', 'Pearson'], ['spearman', 'Spearman'], ['kendall', 'Kendall']])], 'data.corr(method="pearson", numeric_only=True)'],
  ['hypothesis', '假设检验', '对指定数值列的均值执行双侧单样本 t 检验。', [value, n('mu', '原假设均值', 0, -1000000000, 1000000000, .01)], 'stats.ttest_1samp(x, popmean=0)'],
  ['normality', '正态性检验', '使用 Shapiro–Wilk 检验样本是否与正态分布相容。', [value], 'stats.shapiro(x)'],
  ['ols', '统计回归（OLS）', '输出普通最小二乘回归的系数、标准误和 p 值。', [target, text('features', '数值特征列')], 'import statsmodels.api as sm\n\nfit = sm.OLS(y, sm.add_constant(X)).fit()'],
  ['pca', '主成分分析', '标准化输入并提取主成分得分与方差解释率。', [cols, n('count', '主成分数', 2, 1, 24)], 'from sklearn.decomposition import PCA\n\nscores = PCA(n_components=2).fit_transform(X)'],
  ['distribution', '分布拟合', '估计正态、指数或对数正态分布参数。', [value, choice('mode', '分布', 'norm', [['norm', '正态'], ['expon', '指数'], ['lognorm', '对数正态']])], 'stats.norm.fit(x)'],
];
for (const [id, name, description, fields, example] of stats) {
  const inputs = id === 'curve_predict' ? [curve, data] : id === 'merge_columns' ? [data, second] : [data];
  const outputs = ['curve_fit', 'least_squares'].includes(id) ? [curve, data] : [data];
  extensionComponents[id] = def(name, 'statistics', description, inputs, outputs, fields,
    (example.startsWith('from') || example.startsWith('import') ? '' : 'from scipy import stats\n\n') + example);
}

const charts = [
  ['pareto_chart', '帕累托前沿图', '在两个最小化目标中标记非支配点。', [x, y], 'plt.scatter(x, y)'],
  ['correlation_scatter', '相关性散点图', '绘制散点并显示 Pearson 相关系数。', [x, y], 'plt.scatter(x, y)'],
  ['line3d', '三维曲线图', '按输入顺序连成三维曲线。', [x, y, z], 'ax.plot(x, y, z)'],
  ['scatter3d', '三维散点图', '以三个数值列分别为三轴绘制散点。', [x, y, z], 'ax.scatter(x, y, z)'],
  ['stacked_bar', '堆叠柱状图', '按类别绘出多个数值列的堆叠柱。', [x, cols], 'data.plot.bar(stacked=True)'],
  ['residual_chart', '残差图', '以预测值为横轴、实际值减预测值为纵轴。', [actual, predicted], 'plt.scatter(y_pred, y_true-y_pred)'],
  ['parallel', '平行坐标图', '标准化后沿多根平行轴绘制各行特征。', [cols], 'from pandas.plotting import parallel_coordinates\n\nparallel_coordinates(data, "label")'],
  ['radar', '雷达图', '按数值列绘制前几条记录的雷达图。', [cols, n('count', '展示记录数', 4, 1, 12)], 'ax = plt.subplot(projection="polar")\nax.plot(angles, values)'],
  ['box', '箱线图', '比较数值列的分布、四分位数和离群点。', [cols], 'plt.boxplot(values)'],
  ['density', '密度图', '用高斯核估计一列数值的概率密度。', [value], 'from scipy.stats import gaussian_kde\n\nplt.plot(grid, gaussian_kde(values)(grid))'],
  ['qq', '双样本QQ图', '比较两个样本的经验分位数。', [a, b], 'plt.scatter(np.quantile(x, q), np.quantile(y, q))'],
  ['bubble', '气泡图', '以第三列的数值调整点面积。', [x, y, z], 'plt.scatter(x, y, s=sizes)'],
  ['area', '面积图', '按数据列画趋势及其与基线间的面积。', [x, y], 'plt.fill_between(x, y)'],
  ['bar', '柱状图', '按输入类别绘制数值列的柱形图。', [x, y], 'plt.bar(x, y)'],
  ['line', '折线图', '按输入顺序连接各记录。', [x, y], 'plt.plot(x, y)'],
  ['heatmap', '热力图', '用颜色展示数据表数值。', [cols], 'plt.imshow(matrix, aspect="auto")'],
  ['pairplot', '相关性散点矩阵图', '以多个数值列组成散点图矩阵。', [cols], 'from pandas.plotting import scatter_matrix\n\nscatter_matrix(data.select_dtypes("number"))'],
  ['violin', '小提琴图', '对比各数值列的核密度与范围。', [cols], 'plt.violinplot(values, showmedians=True)'],
  ['surface', '三维曲面图', '对三个数值列按三角剖分绘制曲面。', [x, y, z], 'ax.plot_trisurf(x, y, z)'],
];
for (const [id, name, description, fields, example] of charts) {
  extensionComponents[id] = def(name, 'chart', description, [data], [], fields, 'import matplotlib.pyplot as plt\n\n' + example);
}

const expression = text('expression', '数学表达式', 'x**2 + 2*x + 1');
const variable = text('variable', '变量', 'x');
const at = n('at', '指定点', 0, -1000000, 1000000, .01);
for (const [id, name, command, extra] of [
  ['symbol_expand', '公式展开', 'expand(expr)', []],
  ['symbol_simplify', '公式化简', 'simplify(expr)', []],
  ['symbol_substitute', '公式代入', 'expr.subs(x, 0)', [at]],
  ['symbol_diff', '公式微分', 'diff(expr, x)', [n('count', '阶数', 1, 1, 8)]],
  ['symbol_integral', '公式积分', 'integrate(expr, x)', []],
  ['symbol_limit', '极限', 'limit(expr, x, 0)', [at, choice('direction', '方向', '+', [['+', '右侧'], ['-', '左侧'], ['+-', '双侧']])]],
  ['symbol_ode', '常微分方程', 'dsolve(Eq(diff(y(x), x), -y(x)))', []],
]) {
  extensionComponents[id] = def(name, 'symbolic', '使用 SymPy 对数学表达式进行' + name + '。', [port('formula', '上游公式', 'formula', true)], [formula], [id === 'symbol_ode' ? text('expression', 'dy/dx 的右端（x、y）', '-y') : expression, variable, ...extra], 'from sympy import *\nx = Symbol("x")\nresult = ' + command);
}

const lo = n('lo', '起点', 0, -1000000, 1000000, .01);
const hi = n('hi', '终点', 2, -1000000, 1000000, .01);
const mat2 = port('other', '矩阵 B', 'matrix');
const numericFn = [expression, variable, lo, hi];
Object.assign(extensionComponents, {
  root: def('方程求根', 'numerical', '用 Brent 法在指定区间求标量方程的根。', [], [data], [text('expression', 'f(x)', 'x**2 - 2'), variable, lo, hi], 'from scipy.optimize import brentq\n\nroot = brentq(f, 0, 2)'),
  matrix_input: def('导入矩阵', 'numerical', '将 JSON 二维数组解析为数值矩阵。', [], [matrix], [text('matrix', '矩阵 JSON', '[[2,1],[1,3]]')], 'import numpy as np\n\nmatrix = np.array([[2, 1], [1, 3]], dtype=float)'),
  matrix_mul: def('矩阵乘法', 'numerical', '计算矩阵 A × B。', [matrix, mat2], [matrix], [], 'result = A @ B'),
  matrix_decompose: def('矩阵分解', 'numerical', '对矩阵做 SVD、QR 或 LU 分解。第一个因子可接到下游。', [matrix], [matrix], [choice('mode', '分解方式', 'svd', [['svd', 'SVD'], ['qr', 'QR'], ['lu', 'LU']])], 'import numpy as np\n\nU, singular_values, Vt = np.linalg.svd(A, full_matrices=False)'),
  num_integrate: def('数值积分', 'numerical', '对给定区间进行自适应数值积分。', [], [data], numericFn, 'from scipy.integrate import quad\n\nvalue, error = quad(f, 0, 2)'),
  num_diff: def('数值微分', 'numerical', '用中心差分估计指定点的一阶导数。', [], [data], [expression, variable, at, n('step', '差分步长', .001, .000001, 1, .000001)], 'derivative = (f(x+h) - f(x-h)) / (2*h)'),
  interpolate: def('插值与平滑', 'numerical', '按指定横纵列创建插值网格和拟合值。', [data], [data], [x, y, n('count', '输出网格点', 100, 3, 500), choice('mode', '方法', 'linear', [['linear', '线性插值'], ['cubic', '三次样条'], ['smooth', '平滑样条']])], 'from scipy.interpolate import CubicSpline\n\ninterpolated = CubicSpline(x, y)(grid)'),
  num_ode: def('常微分方程数值', 'numerical', '根据 dy/dx、初始条件和时间区间执行数值积分。', [], [data], [text('expression', 'dy/dx 的右端（x、y）', '-y'), lo, hi, n('initial', '初值 y', 1, -1000000, 1000000, .01), n('count', '输出点数', 50, 3, 500)], 'from scipy.integrate import solve_ivp\n\nsolution = solve_ivp(lambda t,y: -y, (0, 2), [1])'),
  linear_solve: def('线性方程求解', 'numerical', '求解 Ax=B，B 通过另一个矩阵节点输入。', [matrix, mat2], [matrix], [], 'import numpy as np\n\nsolution = np.linalg.solve(A, B)'),
  linprog: def('线性规划', 'optimize', '最小化 cᵀx，参数为 SciPy linprog 标准形式的 JSON。', [], [data], [text('config', '问题 JSON', '{"c":[-1,-2],"A_ub":[[1,1]],"b_ub":[4]}')], 'from scipy.optimize import linprog\n\nresult = linprog(c, A_ub=A, b_ub=b)'),
  nonlinear: def('非线性规划', 'optimize', '用有界标量最小化求解一元非线性目标。', [], [data], [text('expression', '目标 f(x)', '(x-1)**2'), variable, lo, hi], 'from scipy.optimize import minimize_scalar\n\nresult = minimize_scalar(f, bounds=(0, 2), method="bounded")'),
  multiobjective: def('多目标求解', 'optimize', '从多个数值目标中筛选 Pareto 非支配样本。', [data], [data], [cols, choice('mode', '方向', 'min', [['min', '全部最小化'], ['max', '全部最大化']])], 'dominated = ((points <= point).all(1) & (points < point).any(1)).any()'),
  image_read: def('读取图像', 'images', '读取本机 PNG、JPG 或 TIFF，并标准化为可传递的 RGB 图像。', [], [image], [], 'from PIL import Image\n\nimage = Image.open("sample.png").convert("RGB")', 'image'),
  image_show: def('材料图像显示', 'images', '显示上游图像，提供尺寸和像素数。', [image], [], [], 'plt.imshow(image)'),
  image_threshold: def('图像阈值分割', 'images', '将灰度图按指定阈值转换成二值图。', [image], [image], [n('threshold', '阈值', 128, 0, 255)], 'mask = np.asarray(image.convert("L")) >= 128'),
  image_edges: def('图像边缘检测', 'images', '用 Sobel 梯度检测图像边缘。', [image], [image], [], 'from skimage.filters import sobel\n\nedges = sobel(gray)'),
  image_dilate: def('膨胀处理', 'images', '对灰度或二值图做方形结构元素的形态学膨胀。', [image], [image], [n('radius', '结构元素半径', 1, 1, 16)], 'from scipy.ndimage import maximum_filter\n\ndilated = maximum_filter(gray, size=3)'),
});
