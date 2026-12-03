export function renderPlot(plot) {
  const canvas = document.createElement('canvas');
  canvas.className = 'plot';
  if (plot.comparison) canvas.classList.add('comparison-plot');
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', plot.kind === 'scatter' ? plot.x + '与' + plot.y + '的散点图'
    : plot.kind === 'histogram' ? plot.x + '的频数直方图' : plot.label);
  requestAnimationFrame(() => {
    if (!canvas.isConnected) return;
    paint(canvas, plot);
  });
  return canvas;
}

function paint(canvas, plot) {
  const { width, height } = canvas.getBoundingClientRect();
  if (!width || !height) return;
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.scale(ratio, ratio);
  ctx.font = '10px "Segoe UI", "Microsoft YaHei", sans-serif';
  const shorten = (text, size) => {
    if (ctx.measureText(text).width <= size) return text;
    let value = text;
    while (value.length && ctx.measureText(value + '…').width > size) value = value.slice(0, -1);
    return value + '…';
  };
  if (plot.kind === 'bars') {
    ctx.fillStyle = '#465c51';
    ctx.fillText(plot.label, 9, 15);
    const count = Math.min(plot.labels.length, 9);
    const peak = plot.percentage ? 1 : Math.max(...plot.values) || 1;
    const left = Math.min(plot.comparison ? 160 : 102, width * .42);
    const cell = (height - 25) / count;
    for (let index = 0; index < count; index += 1) {
      const y = 23 + index * cell;
      ctx.fillStyle = '#465c51';
      ctx.fillText(shorten(plot.labels[index], left - 12), 8, y + 10);
      ctx.fillStyle = '#e7eee8';
      ctx.fillRect(left, y + 3, width - left - 45, 7);
      ctx.fillStyle = '#4f9c7e';
      ctx.fillRect(left, y + 3, (width - left - 45) * (plot.values[index] / peak), 7);
      ctx.fillStyle = '#465c51';
      const value = plot.percentage ? (plot.values[index] * 100).toFixed(1) + '%' : plot.values[index].toPrecision(2);
      ctx.fillText(value, width - 40, y + 10);
    }
    return;
  }

  const left = 41;
  const right = width - 10;
  const top = 19;
  const bottom = height - 31;
  const ratioAt = (value, min, max) => {
    if (max === min) return .5;
    const range = max - min;
    return Number.isFinite(range) ? (value - min) / range : (value / 2 - min / 2) / (max / 2 - min / 2);
  };
  ctx.strokeStyle = '#d9e5db';
  ctx.fillStyle = '#506459';
  ctx.lineWidth = 1;
  for (let step = 0; step <= 4; step += 1) {
    const y = top + (bottom - top) * step / 4;
    ctx.beginPath();
    ctx.moveTo(left, y);
    ctx.lineTo(right, y);
    ctx.stroke();
  }
  const write = (value, x, y, max) => {
    ctx.fillStyle = '#506459';
    ctx.fillText(shorten(String(value), max), x, y);
  };
  const format = number => Number(number.toPrecision(3)).toString();
  if (plot.kind === 'histogram') {
    const cell = (right - left) / plot.values.length;
    const peak = Math.max(...plot.values) || 1;
    for (const [index, count] of plot.values.entries()) {
      const size = (bottom - top) * count / peak;
      ctx.fillStyle = '#4e9c80';
      ctx.fillRect(left + index * cell + 1, bottom - size, Math.max(1, cell - 2), size);
    }
    write('频数', 8, 13, 80);
    write(peak, 3, top + 4, left - 6);
    write(plot.labels[0], left, bottom + 12, 51);
    if (plot.labels.length > 1) write(plot.labels.at(-1), right - 42, bottom + 12, 44);
  } else {
    const xs = plot.points.map(point => point[0]);
    const ys = plot.points.map(point => point[1]);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    const pointAt = (x, y) => [
      left + 3 + ratioAt(x, minX, maxX) * (right - left - 6),
      bottom - 3 - ratioAt(y, minY, maxY) * (bottom - top - 6),
    ];
    if (plot.line) {
      ctx.strokeStyle = '#287e62';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      for (const [index, [x, y]] of plot.points.entries()) {
        const point = pointAt(x, y);
        if (index === 0) ctx.moveTo(...point);
        else ctx.lineTo(...point);
      }
      ctx.stroke();
    }
    ctx.fillStyle = plot.highlights ? '#78889166' : '#287e62aa';
    for (const [x, y] of plot.points) {
      ctx.beginPath();
      ctx.arc(...pointAt(x, y), 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
    if (plot.highlights?.length) {
      ctx.fillStyle = '#b14376';
      for (const [x, y] of plot.highlights) {
        ctx.beginPath();
        ctx.arc(...pointAt(x, y), 3.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    write(plot.y, 8, 12, width - 20);
    write(format(maxY), 4, top + 4, left - 7);
    write(format(minY), 4, bottom, left - 7);
    write(format(minX), left, bottom + 12, 51);
    write(format(maxX), right - 42, bottom + 12, 44);
  }
  write(plot.x, left, height - 4, right - left);
}
