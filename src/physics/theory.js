// Linear theory for a sharp interface between two uniform, incompressible fluids
// (worksheet Problem 1, plus the k·B tension term from 1(f)):
//
//   ω² = −g k A + k² v_A∥²,   A = (ρh − ρl)/(ρh + ρl),   v_A∥² = (B cos θ)²/(μ0 ρ0),
//
// with ρ0 = (ρh + ρl)/2 and θ the angle between B and the ripple's wavevector k.
// "Light on top" flips the sign of the gravity term. Units: g = Lx = ρ0 = μ0 = 1.

export function signOfGravity(config) {
  return config === 'lightTop' ? -1 : 1;
}

export function vAlfvenPar(params) {
  const v = params.B * Math.cos((params.thetaDeg * Math.PI) / 180);
  return Math.abs(v) < 1e-12 ? 0 : v;
}

/** Ideal growth-rate squared γ² = −ω². Positive → unstable. */
export function gammaSq(params, k) {
  const g = params.g ?? 1;
  const vp = vAlfvenPar(params);
  return signOfGravity(params.config) * g * k * params.A - k * k * vp * vp;
}

/** Everything the readout needs for one wavenumber. */
export function modeTheory(params, k) {
  const g = params.g ?? 1;
  const vp = vAlfvenPar(params);
  const drive = signOfGravity(params.config) * g * k * params.A;
  const tension = k * k * vp * vp;
  const g2 = drive - tension;
  const nu = params.nu ?? 0;
  const nk2 = nu * k * k;
  return {
    k,
    drive,
    tension,
    gammaSq: g2,
    unstable: g2 > 0,
    gamma: g2 > 0 ? Math.sqrt(g2) : 0,
    omega: g2 < 0 ? Math.sqrt(-g2) : 0,
    // Common approximation for equal kinematic viscosities (Duff et al.):
    gammaVisc: g2 > 0 ? Math.max(0, Math.sqrt(g2 + nk2 * nk2) - nk2) : 0,
    damping: nk2,
  };
}

/** Wavenumber above which tension wins (Infinity when nothing stabilizes). */
export function cutoffK(params) {
  const vp = vAlfvenPar(params);
  if (signOfGravity(params.config) < 0) return 0;
  if (vp === 0) return Infinity;
  return ((params.g ?? 1) * params.A) / (vp * vp);
}

/** Field strength that just stabilizes wavenumber k when the ripple runs along B. */
export function criticalVA(params, k) {
  return Math.sqrt(((params.g ?? 1) * params.A) / k);
}
