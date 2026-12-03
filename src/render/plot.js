// Minimal 2D plotting on a canvas: axes, ticks, lines, points, bars, shaded bands.

function niceStep(span, target) {
  const raw = span / target;
  const p = 10 ** Math.floor(Math.log10(raw));
  const f = raw / p;
  return (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * p;
}

function fmt(v) {
  if (v === 0) return '0';
  const a = Math.abs(v);
  if (a >= 1000 || a < 0.01) return v.toExponential(0).replace('e+', 'e');
  return String(+v.toFixed(a < 1 ? 2 : a < 10 ? 1 : 0));
}

/**
 * spec: { x: [min, max], y: [min, max], logY, xLabel, yLabel, theme,
 *         bands: [{x0, x1, color, label}], vlines: [{x, color, dash, label}],
 *         lines: [{x[], y[], color, dash, width}], points: [{x, y, color, r, ring}],
 *         bars: [{x, w, y, color}], hline0 }
 */
export function drawPlot(canvas, spec) {
  const dpr = window.devicePixelRatio || 1;
  const r = canvas.getBoundingClientRect();
  const W = Math.max(1, Math.round(r.width * dpr));
  const H = Math.max(1, Math.round(r.height * dpr));
  if (canvas.width !== W || canvas.height !== H) {
    canvas.width = W;
    canvas.height = H;
  }
  const ctx = canvas.getContext('2d');
  const th = spec.theme;
  ctx.clearRect(0, 0, W, H);
  const font = (px) => `${px * dpr}px system-ui, -apple-system, sans-serif`;
  const pad = { l: 46 * dpr, r: 10 * dpr, t: 10 * dpr, b: 34 * dpr };
  const pw = W - pad.l - pad.r;
  const ph = H - pad.t - pad.b;
  const [x0, x1] = spec.x;
  let [y0, y1] = spec.y;
  const log = !!spec.logY;
  const ty = (v) => (log ? Math.log10(Math.max(v, 1e-12)) : v);
  if (log) {
    y0 = Math.log10(y0);
    y1 = Math.log10(y1);
  }
  const X = (v) => pad.l + ((v - x0) / (x1 - x0)) * pw;
  const Y = (v) => pad.t + ph - ((ty(v) - y0) / (y1 - y0)) * ph;
  const Yraw = (v) => pad.t + ph - ((v - y0) / (y1 - y0)) * ph;

  ctx.save();
  ctx.beginPath();
  ctx.rect(pad.l, pad.t, pw, ph);
  ctx.clip();

  for (const b of spec.bands ?? []) {
    ctx.fillStyle = b.color;
    ctx.fillRect(X(b.x0), pad.t, X(b.x1) - X(b.x0), ph);
    if (b.label) {
      ctx.fillStyle = th.muted;
      ctx.font = font(11);
      ctx.textAlign = 'right';
      ctx.fillText(b.label, Math.min(X(b.x1), pad.l + pw) - 4 * dpr, pad.t + 13 * dpr);
    }
  }

  // grid
  ctx.strokeStyle = th.grid;
  ctx.lineWidth = dpr;
  const xs = niceStep(x1 - x0, 5);
  const xTicks = [];
  for (let v = Math.ceil(x0 / xs) * xs; v <= x1 + 1e-9; v += xs) xTicks.push(v);
  const yTicks = [];
  if (log) {
    for (let e = Math.ceil(y0); e <= Math.floor(y1); e++) yTicks.push(e);
  } else {
    const ys = niceStep(y1 - y0, 4);
    for (let v = Math.ceil(y0 / ys) * ys; v <= y1 + 1e-9; v += ys) yTicks.push(v);
  }
  ctx.beginPath();
  for (const v of xTicks) { ctx.moveTo(X(v), pad.t); ctx.lineTo(X(v), pad.t + ph); }
  for (const v of yTicks) { ctx.moveTo(pad.l, Yraw(v)); ctx.lineTo(pad.l + pw, Yraw(v)); }
  ctx.stroke();
  if (spec.hline0 && !log && y0 < 0 && y1 > 0) {
    ctx.strokeStyle = th.muted;
    ctx.beginPath();
    ctx.moveTo(pad.l, Yraw(0));
    ctx.lineTo(pad.l + pw, Yraw(0));
    ctx.stroke();
  }

  for (const b of spec.bars ?? []) {
    const base = log ? Yraw(Math.max(y0, 0)) : Yraw(Math.max(y0, 0));
    const top = Y(b.y);
    ctx.fillStyle = b.color;
    ctx.fillRect(X(b.x - b.w / 2), Math.min(base, top), X(b.x + b.w / 2) - X(b.x - b.w / 2), Math.abs(base - top));
  }

  for (const v of spec.vlines ?? []) {
    ctx.strokeStyle = v.color;
    ctx.lineWidth = (v.width ?? 1.2) * dpr;
    ctx.setLineDash(v.dash ? v.dash.map((d) => d * dpr) : []);
    ctx.beginPath();
    ctx.moveTo(X(v.x), pad.t);
    ctx.lineTo(X(v.x), pad.t + ph);
    ctx.stroke();
    if (v.label) {
      ctx.setLineDash([]);
      ctx.fillStyle = v.color;
      ctx.font = font(11);
      ctx.textAlign = X(v.x) > pad.l + pw * 0.8 ? 'right' : 'left';
      ctx.fillText(v.label, X(v.x) + (ctx.textAlign === 'left' ? 4 : -4) * dpr, v.top ? pad.t + 28 * dpr : pad.t + ph - 6 * dpr);
    }
  }
  ctx.setLineDash([]);

  for (const l of spec.lines ?? []) {
    ctx.strokeStyle = l.color;
    ctx.lineWidth = (l.width ?? 2) * dpr;
    ctx.setLineDash(l.dash ? l.dash.map((d) => d * dpr) : []);
    ctx.lineJoin = 'round';
    ctx.beginPath();
    let pen = false;
    for (let n = 0; n < l.x.length; n++) {
      const yv = l.y[n];
      if (yv == null || !Number.isFinite(yv) || (log && yv <= 0)) { pen = false; continue; }
      const px = X(l.x[n]);
      const py = Y(yv);
      if (pen) ctx.lineTo(px, py); else ctx.moveTo(px, py);
      pen = true;
    }
    ctx.stroke();
  }
  ctx.setLineDash([]);

  for (const p of spec.points ?? []) {
    if (p.y == null || !Number.isFinite(p.y)) continue;
    ctx.beginPath();
    ctx.arc(X(p.x), Y(p.y), (p.r ?? 4) * dpr, 0, 2 * Math.PI);
    if (p.ring) {
      ctx.strokeStyle = p.color;
      ctx.lineWidth = 2 * dpr;
      ctx.fillStyle = th.surface;
      ctx.fill();
      ctx.stroke();
    } else {
      ctx.fillStyle = p.color;
      ctx.fill();
      ctx.strokeStyle = th.surface;
      ctx.lineWidth = 1.5 * dpr;
      ctx.stroke();
    }
  }
  ctx.restore();

  // axes and labels
  ctx.strokeStyle = th.muted;
  ctx.lineWidth = dpr;
  ctx.strokeRect(pad.l, pad.t, pw, ph);
  ctx.fillStyle = th.muted;
  ctx.font = font(11);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  for (const v of xTicks) ctx.fillText(fmt(v), X(v), pad.t + ph + 4 * dpr);
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  for (const v of yTicks) ctx.fillText(log ? fmt(10 ** v) : fmt(v), pad.l - 5 * dpr, Yraw(v));
  ctx.fillStyle = th.text;
  ctx.font = font(12);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';
  ctx.fillText(spec.xLabel ?? '', pad.l + pw / 2, H - 2 * dpr);
  ctx.save();
  ctx.translate(12 * dpr, pad.t + ph / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.textBaseline = 'middle';
  ctx.fillText(spec.yLabel ?? '', 0, 0);
  ctx.restore();
}
