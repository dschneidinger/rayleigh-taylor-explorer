// Solve ∇²φ = −ω on grid nodes: periodic in x (FFT), φ = 0 on the walls y = 0 and
// y = Ly (tridiagonal solve per Fourier mode). Arrays are row-major over Ny+1 node
// rows: index = j*Nx + i. The standard 5-point Laplacian is inverted exactly.

import { makeFFT } from './fft.js';

export function makePoisson(Nx, Ny, dx, dy) {
  const fft = makeFFT(Nx);
  const M = Ny - 1; // interior rows j = 1..Ny-1
  const specRe = new Float64Array(Nx * M);
  const specIm = new Float64Array(Nx * M);
  const rowRe = new Float64Array(Nx);
  const rowIm = new Float64Array(Nx);
  const offDiag = 1 / (dy * dy);

  // Thomas-algorithm coefficients depend only on the mode number m: precompute.
  const cp = new Float64Array(Nx * M);
  const invDen = new Float64Array(Nx * M);
  for (let m = 0; m < Nx; m++) {
    const lam = -(2 - 2 * Math.cos((2 * Math.PI * m) / Nx)) / (dx * dx);
    const diag = -2 / (dy * dy) + lam;
    let prev = 0;
    for (let k = 0; k < M; k++) {
      const den = diag - offDiag * prev;
      invDen[m * M + k] = 1 / den;
      prev = offDiag / den;
      cp[m * M + k] = prev;
    }
  }
  const dRe = new Float64Array(M);
  const dIm = new Float64Array(M);

  return function solve(omega, phi) {
    for (let j = 1; j < Ny; j++) {
      const o = j * Nx;
      for (let i = 0; i < Nx; i++) {
        rowRe[i] = -omega[o + i];
        rowIm[i] = 0;
      }
      fft(rowRe, rowIm, false);
      const s = (j - 1) * Nx;
      specRe.set(rowRe, s);
      specIm.set(rowIm, s);
    }
    for (let m = 0; m < Nx; m++) {
      const base = m * M;
      let pr = 0;
      let pi = 0;
      for (let k = 0; k < M; k++) {
        const id = k * Nx + m;
        pr = (specRe[id] - offDiag * pr) * invDen[base + k];
        pi = (specIm[id] - offDiag * pi) * invDen[base + k];
        dRe[k] = pr;
        dIm[k] = pi;
      }
      for (let k = M - 2; k >= 0; k--) {
        dRe[k] -= cp[base + k] * dRe[k + 1];
        dIm[k] -= cp[base + k] * dIm[k + 1];
      }
      for (let k = 0; k < M; k++) {
        const id = k * Nx + m;
        specRe[id] = dRe[k];
        specIm[id] = dIm[k];
      }
    }
    for (let j = 1; j < Ny; j++) {
      const s = (j - 1) * Nx;
      for (let i = 0; i < Nx; i++) {
        rowRe[i] = specRe[s + i];
        rowIm[i] = specIm[s + i];
      }
      fft(rowRe, rowIm, true);
      phi.set(rowRe, j * Nx);
    }
    phi.fill(0, 0, Nx);
    phi.fill(0, Ny * Nx, (Ny + 1) * Nx);
  };
}
