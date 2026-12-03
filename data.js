export const LIMITS = Object.freeze({ bytes: 256 * 1024, rows: 1500, columns: 24, cell: 240, classes: 12 });

const numberPattern = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;

export function toNumber(text) {
  if (text === '') return null;
  if (!numberPattern.test(text) || !Number.isFinite(Number(text))) {
    throw new Error('请输入有限的十进制数值。');
  }
  return Number(text);
}

export function parseCsv(source) {
  const records = [];
  let record = [];
  let field = '';
  let quoted = false;
  let closed = false;

  function addField() {
    if (field.length > LIMITS.cell) throw new Error('单元格内容超过 240 个字符。');
    record.push(field.trim());
    if (record.length > LIMITS.columns) throw new Error('CSV 最多包含 24 列。');
    field = '';
    closed = false;
  }

  function addRecord() {
    addField();
    if (record.some(Boolean)) records.push(record);
    if (records.length > LIMITS.rows + 1) throw new Error('CSV 最多包含 1,500 行数据。');
    record = [];
  }

  const csv = source.replace(/^\uFEFF/, '');
  if (csv.includes('\u0000') || csv.includes('\uFFFD')) {
    throw new Error('请使用 UTF-8 编码的 CSV 文件。');
  }

  for (let index = 0; index < csv.length; index += 1) {
    const char = csv[index];
    if (quoted) {
      if (char !== '"') field += char;
      else if (csv[index + 1] === '"') {
        field += '"';
        index += 1;
      } else {
        quoted = false;
        closed = true;
      }
    } else if (char === ',') {
      addField();
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && csv[index + 1] === '\n') index += 1;
      addRecord();
    } else if (char === '"' && !closed && !field) {
      quoted = true;
    } else {
      if (char === '"' || closed) throw new Error('CSV 中的引号格式不正确。');
      field += char;
    }
  }

  if (quoted) throw new Error('CSV 中有尚未闭合的引号。');
  addRecord();
  const [columns, ...rows] = records;
  if (!columns?.length || !rows.length) throw new Error('CSV 需要列名以及至少一行数据。');
  if (columns.some(name => !name) || new Set(columns).size !== columns.length) {
    throw new Error('CSV 列名须非空且互不重复。');
  }
  const badRow = rows.findIndex(row => row.length !== columns.length);
  if (badRow !== -1) throw new Error(`第 ${badRow + 1} 条数据的列数与表头不一致。`);
  return { columns, rows };
}

export async function readCsvFile(file) {
  if (!file.name.toLowerCase().endsWith('.csv')) throw new Error('请选择 .csv 文件。');
  if (file.size > LIMITS.bytes) throw new Error('CSV 文件最大为 256 KB。');
  const bytes = await file.arrayBuffer();
  let source;
  try {
    source = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new Error('请将文件另存为 UTF-8 编码的 CSV。');
  }
  return parseCsv(source);
}

export function numericColumns(table) {
  return table.columns.flatMap((_, column) => {
    const values = table.rows.map(row => row[column]);
    if (!values.some(Boolean)) return [];
    try {
      values.forEach(toNumber);
      return [column];
    } catch {
      return [];
    }
  });
}

export function classifyInput(table, labelColumn, featureColumns) {
  if (!Number.isInteger(labelColumn) || !table.columns[labelColumn]) throw new Error('请选择分类标签列。');
  if (!featureColumns.length || featureColumns.includes(labelColumn)) throw new Error('请选择至少一列数值特征。');
  const labels = table.rows.map(row => row[labelColumn]);
  if (labels.some(label => !label)) throw new Error('分类标签列有空值，请补齐后重新导入。');
  const classes = [...new Set(labels)].sort((a, b) => a.localeCompare(b, 'zh-CN', { numeric: true }));
  if (classes.length < 2 || classes.length > LIMITS.classes) throw new Error('分类标签需要包含 2 到 12 个类别。');
  const indices = new Map(classes.map((label, index) => [label, index]));
  return {
    rows: table.rows.map(row => featureColumns.map(column => toNumber(row[column]))),
    labels: labels.map(label => indices.get(label)),
    featureNames: featureColumns.map(column => table.columns[column]),
    classes,
  };
}

export function batchInput(table, featureNames) {
  const positions = featureNames.map(name => table.columns.indexOf(name));
  const missing = positions.findIndex(position => position < 0);
  if (missing >= 0) throw new Error(`预测文件缺少特征列「${featureNames[missing]}」。`);
  return table.rows.map((row, index) => {
    try {
      return positions.map(position => toNumber(row[position]));
    } catch {
      throw new Error(`第 ${index + 1} 条数据包含非数值特征。`);
    }
  });
}

export function csvText(records) {
  const encode = value => {
    let cell = String(value ?? '');
    if (typeof value === 'string' && /^[\s\p{Cc}\p{Cf}]*[=+\-@＝＋－＠]|^[\t\r\n]/u.test(cell)) cell = "'" + cell;
    return /[",\r\n]/.test(cell) ? '"' + cell.replaceAll('"', '""') + '"' : cell;
  };
  return '\uFEFF' + records.map(row => row.map(encode).join(',')).join('\r\n') + '\r\n';
}
