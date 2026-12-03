// Checks the solver pieces and that the simulation reproduces the worksheet's
// linear theory: ω² = −gkA + k² v_A∥².

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeFFT } from '../src/physics/fft.js';
import { makePoisson } from '../src/physics/poisson.js';
import { RTSim, measureGrowth, measureFrequency } from '../src/physics/sim.js';
import { modeTheory, cutoffK, criticalVA } from '../src/physics/theory.js';

function close(got, want, relTol, msg) {
  assert.ok(Math.abs(got - want) <= relTol * Math.abs(want), `${msg}: got ${got}, expected ${want} (±${relTol * 100}%)`);
}

function run(params, tEnd) {
  const s = new RTSim(params);
  s.advanceTo(tEnd);
  const k = (2 * Math.PI * s.p.m) / s.p.Lx;
  const amp = s.signedAmplitudes();
  return { s, k, amp, th: modeTheory(s.p, k), t: s.history.t };
}

test('FFT round trip and a pure tone', () => {
  const n = 64;
  const fft = makeFFT(n);
  const re = Float64Array.from({ length: n }, (_, i) => Math.cos((2 * Math.PI * 5 * i) / n));
  const im = new Float64Array(n);
  fft(re, im);
  close(re[5], n / 2, 1e-12, 'mode 5');
  assert.ok(Math.abs(re[7]) < 1e-9);
  fft(re, im, true);
  close(re[3], Math.cos((2 * Math.PI * 15) / n), 1e-9, 'round trip');
});

test('Poisson solve inverts the discrete Laplacian with φ = 0 on the walls', () => {
  const Nx = 32, Ny = 24, dx = 1 / 32, dy = 0.05;
  const solve = makePoisson(Nx, Ny, dx, dy);
  const want = new Float64Array(Nx * (Ny + 1));
  for (let j = 1; j < Ny; j++) for (let i = 0; i < Nx; i++) want[j * Nx + i] = Math.sin(i * 0.7) * j * (Ny - j) + Math.cos(3 * i + j);
  const om = new Float64Array(want.length);
  for (let j = 1; j < Ny; j++) {
    for (let i = 0; i < Nx; i++) {
      const P = (a, b) => want[b * Nx + ((a + Nx) % Nx)];
      om[j * Nx + i] = -((P(i + 1, j) + P(i - 1, j) - 2 * P(i, j)) / dx ** 2 + (P(i, j + 1) + P(i, j - 1) - 2 * P(i, j)) / dy ** 2);
    }
  }
  const phi = new Float64Array(want.length);
  solve(om, phi);
  for (let n = 0; n < want.length; n++) assert.ok(Math.abs(phi[n] - want[n]) < 1e-8, `node ${n}`);
});

test('face velocities are exactly divergence-free and heavy fluid is conserved', () => {
  const s = new RTSim({ init: 'noise', Nx: 64 });
  const total0 = s.c.reduce((a, b) => a + b, 0);
  s.advanceTo(1.5);
  const { Nx, Ny, dx, dy, uF, vF } = s;
  let worst = 0;
  for (let j = 0; j < Ny; j++) {
    for (let i = 0; i < Nx; i++) {
      const div = (uF[j * Nx + ((i + 1) % Nx)] - uF[j * Nx + i]) / dx + (vF[(j + 1) * Nx + i] - vF[j * Nx + i]) / dy;
      worst = Math.max(worst, Math.abs(div));
    }
  }
  assert.ok(worst < 1e-9, `max |∇·v| = ${worst}`);
  close(s.c.reduce((a, b) => a + b, 0), total0, 1e-10, 'heavy-fluid volume');
  assert.ok(Math.min(...s.c) > -1e-9 && Math.max(...s.c) < 1 + 1e-9, 'c stays in [0, 1]');
});

test('no field: grows at γ = √(gkA)', () => {
  const { th, amp, t, k } = run({ m: 2 }, 1.2);
  assert.ok(th.unstable);
  close(measureGrowth(t, amp, k), th.gamma, 0.1, 'γ');
});

test('flute (B ⊥ k): the field changes nothing, however strong (1(b))', () => {
  const hydro = run({ m: 2 }, 1.0);
  const flute = run({ m: 2, B: 0.6, thetaDeg: 90 }, 1.0);
  assert.equal(flute.s.Bpar, 0);
  assert.deepEqual(flute.amp, hydro.amp);
});

test('ripple along B: tension slows growth to √(gkA − k²v_A²)', () => {
  const { th, amp, t, k } = run({ m: 2, B: 0.15, thetaDeg: 0 }, 1.8);
  close(th.gamma, Math.sqrt(2 * Math.PI * 2 * 0.5 - (4 * Math.PI) ** 2 * 0.0225), 1e-12, 'theory');
  close(measureGrowth(t, amp, k), th.gamma, 0.12, 'γ');
});

test('light on top: surface gravity waves, ω = √(gkA) (1(f))', () => {
  const { th, amp, t } = run({ m: 2, config: 'lightTop' }, 1.0);
  assert.ok(!th.unstable);
  close(measureFrequency(t, amp), th.omega, 0.1, 'ω');
});

test('pure Alfvén wave on the field lines (A = 0): ω = k v_A', () => {
  const { amp, t, k } = run({ m: 3, A: 0, B: 0.2, thetaDeg: 0 }, 1.0);
  close(measureFrequency(t, amp), k * 0.2, 0.12, 'ω');
});

test('tension beats gravity beyond the cutoff: short ripple along B oscillates', () => {
  const p = { m: 6, B: 0.15, thetaDeg: 0 };
  const { th, amp, t } = run(p, 1.2);
  const kc = cutoffK({ ...p, A: 0.5, config: 'heavyTop' });
  assert.ok(2 * Math.PI * 6 > kc && !th.unstable);
  assert.ok(measureFrequency(t, amp) !== null, 'should cross zero');
  assert.ok(Math.max(...amp.map(Math.abs)) <= 1.05 * Math.abs(amp[0]), 'should not grow');
});

test('critical field formula is consistent with the cutoff', () => {
  const p = { A: 0.5, g: 1, config: 'heavyTop', thetaDeg: 0 };
  const k = 10;
  close(cutoffK({ ...p, B: criticalVA(p, k) }), k, 1e-12, 'k_c');
});
