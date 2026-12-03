// 2D incompressible MHD Rayleigh–Taylor simulation (Boussinesq).
//
// The simulation plane contains gravity (−y here, "z" on the worksheet) and the
// ripple's wavevector k (x here, "y" on the worksheet). The magnetic field lies in
// the horizontal plane at angle θ to k:
//   • B∥ = B cos θ lies in the simulation plane. It is stored as a flux function
//     ψ = B∥ y + ψ1 (B = ∇ψ × ẑ), which is frozen in: ∂ψ/∂t + v·∇ψ = 0. Bending it
//     costs tension, (B·∇)J in the vorticity equation.
//   • B⊥ = B sin θ points out of the plane. With incompressible in-plane flow it is
//     carried along unchanged and stays uniform, so its pressure is a constant that
//     drops out. It is shown with passive tracer "flux tubes" and does nothing else.
//
// Fields, in units g = Lx = ρ0 = μ0 = 1:
//   c   heavy-fluid fraction (cells), ρ = ρ0 (1 + A (2c − 1))
//   ψ1  flux-function perturbation (cells)
//   ω   vorticity (nodes), φ stream function (nodes): ∇²φ = −ω, u = ∂φ/∂y, v = −∂φ/∂x
//
//   ∂ω/∂t = −v·∇ω − 2gA ∂c/∂x + (B·∇)J + ν∇²ω,   J = −∇²ψ1
//   ∂c/∂t = −v·∇c
//   ∂ψ1/∂t = −v·∇ψ1 − v_y B∥ + η∇²ψ1
//
// Numerics: Arakawa Jacobian for ω, MUSCL (van Leer) upwind fluxes for c and ψ1 on
// exactly divergence-free face velocities, FFT/tridiagonal Poisson, SSP-RK3.
// Walls at y = 0, Ly are free-slip (φ = ω = 0); x is periodic.

import { makePoisson } from './poisson.js';
import { vAlfvenPar } from './theory.js';

export const DEFAULTS = Object.freeze({
  Nx: 128,
  Lx: 1,
  Ly: 1.5,
  g: 1,
  A: 0.5,
  config: 'heavyTop', // or 'lightTop'
  B: 0, // Alfvén speed of the full field, B/√(μ0 ρ0)
  thetaDeg: 90, // angle between B and the ripple's wavevector k (90° = flute)
  nu: 1e-4,
  eta: 0,
  init: 'single', // or 'noise'
  m: 2, // wavelengths across the box (single mode)
  amp: 0.002,
  noiseModes: 24,
  seed: 7,
  cfl: 0.4,
  tracerSpacing: 1 / 11,
});

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Fourier modes of the initial ripple: h(x) = Σ a cos(k x + ph). */
export function initialModes(p) {
  if (p.init === 'noise') {
    const rnd = mulberry32(p.seed);
    const modes = [];
    for (let m = 1; m <= p.noiseModes; m++) {
      const a = (p.amp * (0.5 + rnd())) / Math.sqrt(p.noiseModes / 4);
      modes.push({ m, k: (2 * Math.PI * m) / p.Lx, a, ph: 2 * Math.PI * rnd() });
    }
    return modes;
  }
  return [{ m: p.m, k: (2 * Math.PI * p.m) / p.Lx, a: p.amp, ph: 0 }];
}

/**
 * Vertical displacement of the linear eigenmode for one Fourier mode, normalized to
 * 1 at the interface y0 and 0 at the walls (incompressible potential flow).
 */
export function eigenDisplacement(k, y, y0, Ly) {
  return y >= y0 ? Math.sinh(k * (Ly - y)) / Math.sinh(k * (Ly - y0)) : Math.sinh(k * y) / Math.sinh(k * y0);
}

export class RTSim {
  constructor(params = {}) {
    const p = { ...DEFAULTS, ...params };
    this.p = p;
    const Nx = p.Nx;
    const Ny = Math.round((Nx * p.Ly) / p.Lx);
    this.Nx = Nx;
    this.Ny = Ny;
    this.dx = p.Lx / Nx;
    this.dy = p.Ly / Ny;
    this.Bpar = vAlfvenPar(p);
    this.Bperp = Math.abs(p.B * Math.sin((p.thetaDeg * Math.PI) / 180));
    this.G = 2 * p.g * p.A;
    this.y0 = p.Ly / 2;

    const nC = Nx * Ny;
    const nN = Nx * (Ny + 1);
    this.nC = nC;
    this.nN = nN;
    const F = (n) => new Float64Array(n);
    this.c = F(nC);
    this.psi = F(nC);
    this.om = F(nN);
    this.phi = F(nN);
    // RK scratch
    this.c0 = F(nC); this.psi0 = F(nC); this.om0 = F(nN);
    this.dc = F(nC); this.dpsi = F(nC); this.dom = F(nN);
    // work arrays
    this.uF = F(nC); // x-face velocity at the left face of each cell
    this.vF = F(nN); // y-face velocity at the bottom face of each cell (Ny+1 rows)
    this.sx = F(nC); this.sy = F(nC);
    this.fx = F(nC); this.fy = F(nN);
    this.lap = F(nC); this.lor = F(nC);
    this.poisson = makePoisson(Nx, Ny, this.dx, this.dy);

    this.t = 0;
    this.steps = 0;
    this.maxSpeed = 0;

    // initial condition: tanh interface one cell thick, at rest
    // The fluid is displaced by ξ_y of the linear eigenmode. The field is frozen in,
    // so in-plane field lines are displaced with it: ψ1 = −ξ_y B∥.
    const modes = initialModes(p);
    this.modes = modes;
    const w = (p.width ?? 1) * this.dx;
    for (let i = 0; i < Nx; i++) {
      const x = (i + 0.5) * this.dx;
      const h = modes.reduce((s, md) => s + md.a * Math.cos(md.k * x + md.ph), 0);
      for (let j = 0; j < Ny; j++) {
        const y = (j + 0.5) * this.dy;
        const s = 0.5 * (1 + Math.tanh((y - this.y0 - h) / w));
        this.c[j * Nx + i] = p.config === 'lightTop' ? 1 - s : s;
        if (this.Bpar !== 0) {
          let xi = 0;
          for (const md of modes) xi += md.a * Math.cos(md.k * x + md.ph) * eigenDisplacement(md.k, y, this.y0, p.Ly);
          this.psi[j * Nx + i] = -this.Bpar * xi;
        }
      }
    }

    // out-of-plane flux tubes: passive tracers on a lattice; how many ∝ B⊥
    this.tracers = [];
    if (this.Bperp > 0) {
      const sp = p.tracerSpacing / Math.min(1, Math.sqrt(this.Bperp / 0.4));
      const nx = Math.max(1, Math.round(p.Lx / sp));
      const ny = Math.max(1, Math.round(p.Ly / sp));
      for (let a = 0; a < nx; a++) {
        for (let b = 0; b < ny; b++) {
          this.tracers.push([(a + 0.5 + 0.5 * (b % 2)) * (p.Lx / nx) % p.Lx, (b + 0.5) * (p.Ly / ny)]);
        }
      }
    }

    // diagnostics
    this.h0hat = this.spectrum();
    this.history = { t: [0], re: [this.h0hat.re[p.m] ?? 0], im: [this.h0hat.im[p.m] ?? 0] };
  }

  // --- right-hand side -----------------------------------------------------------

  rhs(c, psi, om, dc, dpsi, dom) {
    const { Nx, Ny, dx, dy, phi, uF, vF, Bpar, G } = this;
    const { nu, eta } = this.p;
    this.poisson(om, phi);

    // face velocities (exactly divergence-free in each cell)
    let vmax = 0;
    for (let j = 0; j < Ny; j++) {
      for (let i = 0; i < Nx; i++) {
        const u = (phi[(j + 1) * Nx + i] - phi[j * Nx + i]) / dy;
        uF[j * Nx + i] = u;
        if (Math.abs(u) > vmax) vmax = Math.abs(u);
      }
    }
    for (let j = 0; j <= Ny; j++) {
      for (let i = 0; i < Nx; i++) {
        const ip = i + 1 === Nx ? 0 : i + 1;
        const v = -(phi[j * Nx + ip] - phi[j * Nx + i]) / dx;
        vF[j * Nx + i] = v;
        if (Math.abs(v) > vmax) vmax = Math.abs(v);
      }
    }
    this.maxSpeed = vmax;

    this.advect(c, dc);

    const magnetic = Bpar !== 0;
    if (magnetic) {
      this.advect(psi, dpsi);
      const { lap, lor } = this;
      // Laplacian of ψ1 with odd ghosts (ψ1 = 0 on the walls)
      for (let j = 0; j < Ny; j++) {
        for (let i = 0; i < Nx; i++) {
          const id = j * Nx + i;
          const q = psi[id];
          const l = psi[j * Nx + (i === 0 ? Nx - 1 : i - 1)];
          const r = psi[j * Nx + (i === Nx - 1 ? 0 : i + 1)];
          const d = j > 0 ? psi[id - Nx] : -q;
          const u = j < Ny - 1 ? psi[id + Nx] : -q;
          lap[id] = (l + r - 2 * q) / (dx * dx) + (d + u - 2 * q) / (dy * dy);
        }
      }
      // (B·∇)J at cells, J = −∇²ψ1; and the ψ1 source −v_y B∥ + η∇²ψ1
      for (let j = 0; j < Ny; j++) {
        for (let i = 0; i < Nx; i++) {
          const id = j * Nx + i;
          const il = j * Nx + (i === 0 ? Nx - 1 : i - 1);
          const ir = j * Nx + (i === Nx - 1 ? 0 : i + 1);
          const pd = j > 0 ? psi[id - Nx] : -psi[id];
          const pu = j < Ny - 1 ? psi[id + Nx] : -psi[id];
          const Jd = j > 0 ? -lap[id - Nx] : lap[id];
          const Ju = j < Ny - 1 ? -lap[id + Nx] : lap[id];
          const Bx = Bpar + (pu - pd) / (2 * dy);
          const By = -(psi[ir] - psi[il]) / (2 * dx);
          lor[id] = Bx * (-lap[ir] + lap[il]) / (2 * dx) + By * (Ju - Jd) / (2 * dy);
          const vc = 0.5 * (vF[id] + vF[id + Nx]);
          dpsi[id] += -vc * Bpar + eta * lap[id];
        }
      }
    } else {
      dpsi.fill(0);
    }

    // vorticity at interior nodes
    const a = phi;
    const b = om;
    const inv12 = 1 / (12 * dx * dy);
    for (let j = 1; j < Ny; j++) {
      const j0 = j * Nx;
      const jp = j0 + Nx;
      const jm = j0 - Nx;
      const cj = j * Nx; // cell row above the node
      const cm = cj - Nx; // cell row below
      for (let i = 0; i < Nx; i++) {
        const ip = i === Nx - 1 ? 0 : i + 1;
        const im = i === 0 ? Nx - 1 : i - 1;
        const Jpp =
          (a[j0 + ip] - a[j0 + im]) * (b[jp + i] - b[jm + i]) -
          (a[jp + i] - a[jm + i]) * (b[j0 + ip] - b[j0 + im]);
        const Jpx =
          a[j0 + ip] * (b[jp + ip] - b[jm + ip]) -
          a[j0 + im] * (b[jp + im] - b[jm + im]) -
          a[jp + i] * (b[jp + ip] - b[jp + im]) +
          a[jm + i] * (b[jm + ip] - b[jm + im]);
        const Jxp =
          b[jp + i] * (a[jp + ip] - a[jp + im]) -
          b[jm + i] * (a[jm + ip] - a[jm + im]) -
          b[j0 + ip] * (a[jp + ip] - a[jm + ip]) +
          b[j0 + im] * (a[jp + im] - a[jm + im]);
        const w = b[j0 + i];
        const lapw = (b[j0 + ip] + b[j0 + im] - 2 * w) / (dx * dx) + (b[jp + i] + b[jm + i] - 2 * w) / (dy * dy);
        const dcdx = (c[cj + i] - c[cj + im] + c[cm + i] - c[cm + im]) / (2 * dx);
        let rate = (Jpp + Jpx + Jxp) * inv12 + nu * lapw - G * dcdx;
        if (magnetic) {
          const lor = this.lor;
          rate += 0.25 * (lor[cj + i] + lor[cj + im] + lor[cm + i] + lor[cm + im]);
        }
        dom[j0 + i] = rate;
      }
    }
    dom.fill(0, 0, Nx);
    dom.fill(0, Ny * Nx, (Ny + 1) * Nx);
  }

  /** dq = −∇·(v q) with van Leer–limited upwind reconstruction. */
  advect(q, dq) {
    const { Nx, Ny, dx, dy, uF, vF, sx, sy, fx, fy } = this;
    for (let j = 0; j < Ny; j++) {
      for (let i = 0; i < Nx; i++) {
        const id = j * Nx + i;
        const v = q[id];
        let dl = v - q[j * Nx + (i === 0 ? Nx - 1 : i - 1)];
        let dr = q[j * Nx + (i === Nx - 1 ? 0 : i + 1)] - v;
        sx[id] = dl * dr > 0 ? (2 * dl * dr) / (dl + dr) : 0;
        dl = j > 0 ? v - q[id - Nx] : 0;
        dr = j < Ny - 1 ? q[id + Nx] - v : 0;
        sy[id] = dl * dr > 0 ? (2 * dl * dr) / (dl + dr) : 0;
      }
    }
    for (let j = 0; j < Ny; j++) {
      for (let i = 0; i < Nx; i++) {
        const id = j * Nx + i;
        const L = j * Nx + (i === 0 ? Nx - 1 : i - 1);
        const u = uF[id];
        fx[id] = u * (u > 0 ? q[L] + 0.5 * sx[L] : q[id] - 0.5 * sx[id]);
      }
    }
    fy.fill(0, 0, Nx);
    fy.fill(0, Ny * Nx, (Ny + 1) * Nx);
    for (let j = 1; j < Ny; j++) {
      for (let i = 0; i < Nx; i++) {
        const id = j * Nx + i;
        const D = id - Nx;
        const v = vF[id];
        fy[id] = v * (v > 0 ? q[D] + 0.5 * sy[D] : q[id] - 0.5 * sy[id]);
      }
    }
    for (let j = 0; j < Ny; j++) {
      for (let i = 0; i < Nx; i++) {
        const id = j * Nx + i;
        const R = j * Nx + (i === Nx - 1 ? 0 : i + 1);
        dq[id] = -(fx[R] - fx[id]) / dx - (fy[id + Nx] - fy[id]) / dy;
      }
    }
  }

  // --- time stepping -----------------------------------------------------------

  chooseDt() {
    const { dx, p, Bpar } = this;
    const cfl = p.cfl;
    let dt = 0.02;
    if (this.maxSpeed > 0) dt = Math.min(dt, (cfl * dx) / this.maxSpeed);
    if (Bpar !== 0) dt = Math.min(dt, (cfl * dx) / Math.abs(Bpar));
    // fastest gravity wave / RT growth on the grid: √(2gA · π/dx)
    dt = Math.min(dt, cfl / Math.sqrt(Math.max(1e-9, this.G * Math.PI / dx)));
    const diff = Math.max(p.nu, Bpar !== 0 ? p.eta : 0);
    if (diff > 0) dt = Math.min(dt, (0.2 * dx * dx) / diff);
    return dt;
  }

  step() {
    const { c, psi, om, c0, psi0, om0, dc, dpsi, dom, nC, nN } = this;
    c0.set(c); psi0.set(psi); om0.set(om);

    // stage 1 (also gives the velocity used for dt and the tracers)
    this.rhs(c, psi, om, dc, dpsi, dom);
    const dt = this.chooseDt();
    this.moveTracers(dt);
    for (let n = 0; n < nC; n++) { c[n] += dt * dc[n]; psi[n] += dt * dpsi[n]; }
    for (let n = 0; n < nN; n++) om[n] += dt * dom[n];
    // stage 2
    this.rhs(c, psi, om, dc, dpsi, dom);
    for (let n = 0; n < nC; n++) {
      c[n] = 0.75 * c0[n] + 0.25 * (c[n] + dt * dc[n]);
      psi[n] = 0.75 * psi0[n] + 0.25 * (psi[n] + dt * dpsi[n]);
    }
    for (let n = 0; n < nN; n++) om[n] = 0.75 * om0[n] + 0.25 * (om[n] + dt * dom[n]);
    // stage 3
    this.rhs(c, psi, om, dc, dpsi, dom);
    const third = 1 / 3;
    for (let n = 0; n < nC; n++) {
      c[n] = third * c0[n] + 2 * third * (c[n] + dt * dc[n]);
      psi[n] = third * psi0[n] + 2 * third * (psi[n] + dt * dpsi[n]);
    }
    for (let n = 0; n < nN; n++) om[n] = third * om0[n] + 2 * third * (om[n] + dt * dom[n]);

    this.t += dt;
    this.steps++;
    this.record();
    return dt;
  }

  /** Advance to at least time tEnd, or until the wall-clock budget (ms) runs out. */
  advanceTo(tEnd, budgetMs = Infinity) {
    const start = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
    while (this.t < tEnd) {
      this.step();
      if (now() - start > budgetMs) break;
    }
  }

  // --- velocity sampling and tracers --------------------------------------------

  /** Velocity at a point from the current stream function (bilinear on nodes). */
  velocityAt(x, y) {
    const { Nx, Ny, dx, dy, phi } = this;
    const fx = x / dx;
    const fy = Math.min(Math.max(y / dy, 0), Ny - 1e-9);
    const i0 = Math.floor(fx);
    const j0 = Math.min(Math.floor(fy), Ny - 1);
    const tx = fx - i0;
    const ty = fy - j0;
    const node = (i, j) => {
      const ii = ((i % Nx) + Nx) % Nx;
      const jj = Math.min(Math.max(j, 0), Ny);
      const P = (a, b) => phi[Math.min(Math.max(b, 0), Ny) * Nx + (((a % Nx) + Nx) % Nx)];
      const u = jj === 0 || jj === Ny ? (jj === 0 ? P(ii, 1) - P(ii, 0) : P(ii, Ny) - P(ii, Ny - 1)) / dy : (P(ii, jj + 1) - P(ii, jj - 1)) / (2 * dy);
      const v = -(P(ii + 1, jj) - P(ii - 1, jj)) / (2 * dx);
      return [u, v];
    };
    const a = node(i0, j0), b = node(i0 + 1, j0), cc = node(i0, j0 + 1), d = node(i0 + 1, j0 + 1);
    const u = (1 - ty) * ((1 - tx) * a[0] + tx * b[0]) + ty * ((1 - tx) * cc[0] + tx * d[0]);
    const v = (1 - ty) * ((1 - tx) * a[1] + tx * b[1]) + ty * ((1 - tx) * cc[1] + tx * d[1]);
    return [u, v];
  }

  moveTracers(dt) {
    const { Lx, Ly } = this.p;
    for (const tr of this.tracers) {
      const [u1, v1] = this.velocityAt(tr[0], tr[1]);
      const xm = tr[0] + 0.5 * dt * u1;
      const ym = tr[1] + 0.5 * dt * v1;
      const [u2, v2] = this.velocityAt(((xm % Lx) + Lx) % Lx, ym);
      tr[0] = (((tr[0] + dt * u2) % Lx) + Lx) % Lx;
      tr[1] = Math.min(Math.max(tr[1] + dt * v2, 0), Ly);
    }
  }

  // --- diagnostics -------------------------------------------------------------

  /** Interface height h(x) from the heavy fluid in each column (exact for any shape of column). */
  interfaceHeights() {
    const { Nx, Ny, dy, c, y0, p } = this;
    const h = new Float64Array(Nx);
    for (let i = 0; i < Nx; i++) {
      let heavy = 0;
      for (let j = 0; j < Ny; j++) heavy += c[j * Nx + i] * dy;
      h[i] = p.config === 'lightTop' ? heavy - y0 : p.Ly - y0 - heavy;
    }
    return h;
  }

  /** Cosine/sine amplitudes ĥ_m of h(x) = Σ Re[ĥ_m e^{i k_m x}], m = 0..Nx/2. */
  spectrum() {
    const h = this.interfaceHeights();
    const { Nx, dx } = this;
    const M = Nx / 2;
    const re = new Float64Array(M + 1);
    const im = new Float64Array(M + 1);
    for (let m = 1; m <= M; m++) {
      let sr = 0;
      let si = 0;
      const k = (2 * Math.PI * m) / this.p.Lx;
      for (let i = 0; i < Nx; i++) {
        const x = (i + 0.5) * dx;
        sr += h[i] * Math.cos(k * x);
        si -= h[i] * Math.sin(k * x);
      }
      re[m] = (2 / Nx) * sr;
      im[m] = (2 / Nx) * si;
    }
    return { re, im };
  }

  record() {
    const m = this.p.m;
    const { Nx, Ny, dx, dy, c, y0, p } = this;
    const k = (2 * Math.PI * m) / p.Lx;
    let sr = 0;
    let si = 0;
    for (let i = 0; i < Nx; i++) {
      let heavy = 0;
      for (let j = 0; j < Ny; j++) heavy += c[j * Nx + i];
      heavy *= dy;
      const h = p.config === 'lightTop' ? heavy - y0 : p.Ly - y0 - heavy;
      const x = (i + 0.5) * dx;
      sr += h * Math.cos(k * x);
      si -= h * Math.sin(k * x);
    }
    this.history.t.push(this.t);
    this.history.re.push((2 / Nx) * sr);
    this.history.im.push((2 / Nx) * si);
  }

  /** Signed amplitude of the tracked mode, projected on its initial phase. */
  signedAmplitudes() {
    const { re, im } = this.history;
    const r0 = re[0];
    const i0 = im[0];
    const n0 = Math.hypot(r0, i0) || 1;
    return re.map((r, n) => (r * r0 + im[n] * i0) / n0);
  }
}

// --- measurement from a run ------------------------------------------------------

/**
 * Growth rate from h(t) = h0 cosh(γt): γ = acosh(h/h0)/t, taken when the mode has
 * grown 4× or reached kh = 0.1, whichever is first (still linear).
 */
export function measureGrowth(t, amp, k) {
  const a0 = Math.abs(amp[0]);
  if (!(a0 > 0)) return null;
  let pick = -1;
  for (let n = 1; n < t.length; n++) {
    const r = Math.abs(amp[n]) / a0;
    if (r >= 4 || k * Math.abs(amp[n]) >= 0.1) { pick = n; break; }
  }
  if (pick < 0) {
    const n = t.length - 1;
    if (n < 1 || Math.abs(amp[n]) / a0 < 1.5) return null;
    pick = n;
  }
  return Math.acosh(Math.abs(amp[pick]) / a0) / t[pick];
}

/** Oscillation frequency from h(t) = h0 cos(ωt): first zero crossing is at π/(2ω). */
export function measureFrequency(t, amp) {
  for (let n = 1; n < t.length; n++) {
    if (amp[n - 1] > 0 && amp[n] <= 0) {
      const tz = t[n - 1] + ((t[n] - t[n - 1]) * amp[n - 1]) / (amp[n - 1] - amp[n]);
      return Math.PI / (2 * tz);
    }
  }
  return null;
}
