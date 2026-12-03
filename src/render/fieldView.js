// Draws one simulation onto a 2D canvas: heavy-fluid fraction as colour, in-plane
// field lines as contours of the flux function ψ = B∥ y + ψ1, and out-of-plane flux
// tubes (B⊥) as ⊙ markers carried by the flow.

import { parseColor } from './colors.js';

const FLUX_SPACING = 0.03; // Δψ between drawn field lines → line density ∝ B∥

export class FieldView {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.off = document.createElement('canvas');
    this.offCtx = this.off.getContext('2d');
    this.image = null;
  }

  resize() {
    const dpr = window.devicePixelRatio || 1;
    const r = this.canvas.getBoundingClientRect();
    const w = Math.max(1, Math.round(r.width * dpr));
    const h = Math.max(1, Math.round(r.height * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this.dpr = dpr;
  }

  draw(sim, theme, opts) {
    this.resize();
    const { ctx, canvas } = this;
    const W = canvas.width;
    const H = canvas.height;
    const { Nx, Ny, c } = sim;
    const { Lx, Ly } = sim.p;

    if (!this.image || this.image.width !== Nx || this.image.height !== Ny) {
      this.off.width = Nx;
      this.off.height = Ny;
      this.image = this.offCtx.createImageData(Nx, Ny);
    }
    const light = parseColor(theme.light);
    const heavy = parseColor(theme.heavy);
    const data = this.image.data;
    for (let j = 0; j < Ny; j++) {
      const row = (Ny - 1 - j) * Nx; // flip: y up
      for (let i = 0; i < Nx; i++) {
        const f = Math.min(1, Math.max(0, c[j * Nx + i]));
        const o = (row + i) * 4;
        data[o] = light[0] + (heavy[0] - light[0]) * f;
        data[o + 1] = light[1] + (heavy[1] - light[1]) * f;
        data[o + 2] = light[2] + (heavy[2] - light[2]) * f;
        data[o + 3] = 255;
      }
    }
    this.offCtx.putImageData(this.image, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.clearRect(0, 0, W, H);
    ctx.drawImage(this.off, 0, 0, W, H);

    const X = (x) => (x / Lx) * W;
    const Y = (y) => H - (y / Ly) * H;
    const lw = Math.max(1, 1.4 * this.dpr);

    if (opts.showLines && sim.Bpar !== 0) this.drawFieldLines(sim, X, Y, theme, lw);
    if (opts.showTubes && sim.tracers.length) {
      ctx.strokeStyle = theme.tube;
      ctx.fillStyle = theme.tube;
      ctx.lineWidth = Math.max(1, 1.1 * this.dpr);
      const r = 3.2 * this.dpr;
      for (const [x, y] of sim.tracers) {
        const px = X(x);
        const py = Y(y);
        ctx.beginPath();
        ctx.arc(px, py, r, 0, 2 * Math.PI);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(px, py, 0.9 * this.dpr, 0, 2 * Math.PI);
        ctx.fill();
      }
    }
  }

  drawFieldLines(sim, X, Y, theme, lw) {
    const { ctx } = this;
    const { Nx, Ny, dx, dy, psi, Bpar, y0 } = sim;
    const { Lx, Ly } = sim.p;
    const val = (i, j) => Bpar * (j + 0.5) * dy + psi[j * Nx + (i % Nx)];
    // levels: one line on the interface, then every Δψ
    const levels = [];
    const nMax = Math.ceil((Math.abs(Bpar) * Ly) / FLUX_SPACING) + 1;
    for (let n = -nMax; n <= nMax; n++) {
      const yLine = y0 + (n * FLUX_SPACING) / Math.abs(Bpar);
      if (yLine > 0.5 * dy && yLine < Ly - 0.5 * dy) levels.push(Bpar * y0 + n * FLUX_SPACING * Math.sign(Bpar));
    }
    ctx.beginPath();
    for (let j = 0; j < Ny - 1; j++) {
      for (let i = 0; i < Nx; i++) {
        const v00 = val(i, j);
        const v10 = val(i + 1, j);
        const v01 = val(i, j + 1);
        const v11 = val(i + 1, j + 1);
        const lo = Math.min(v00, v10, v01, v11);
        const hi = Math.max(v00, v10, v01, v11);
        const x0 = (i + 0.5) * dx;
        const yb = (j + 0.5) * dy;
        for (const L of levels) {
          if (L < lo || L > hi) continue;
          const pts = [];
          const edge = (va, vb, xa, ya, xb, yb2) => {
            if ((va - L) * (vb - L) < 0 || (va === L && vb !== L)) {
              const t = (L - va) / (vb - va);
              pts.push([xa + t * (xb - xa), ya + t * (yb2 - ya)]);
            }
          };
          edge(v00, v10, x0, yb, x0 + dx, yb);
          edge(v10, v11, x0 + dx, yb, x0 + dx, yb + dy);
          edge(v11, v01, x0 + dx, yb + dy, x0, yb + dy);
          edge(v01, v00, x0, yb + dy, x0, yb);
          for (let q = 0; q + 1 < pts.length; q += 2) {
            ctx.moveTo(X(pts[q][0]), Y(pts[q][1]));
            ctx.lineTo(X(pts[q + 1][0]), Y(pts[q + 1][1]));
            if (pts[q][0] > Lx - dx) {
              // the wrap-around column: draw its copy at the left edge too
              ctx.moveTo(X(pts[q][0] - Lx), Y(pts[q][1]));
              ctx.lineTo(X(pts[q + 1][0] - Lx), Y(pts[q + 1][1]));
            }
          }
        }
      }
    }
    ctx.strokeStyle = theme.halo;
    ctx.lineWidth = lw * 2.6;
    ctx.lineCap = 'round';
    ctx.stroke();
    ctx.strokeStyle = theme.fieldLine;
    ctx.lineWidth = lw;
    ctx.stroke();
  }
}
