// App settings, worksheet presets, and the URL-hash encoding (so a setup can be
// linked from slides or the worksheet).

export const DEFAULT_STATE = Object.freeze({
  config: 'heavyTop',
  A: 0.5,
  B: 0.3,
  thetaDeg: 90,
  init: 'single',
  m: 2,
  compare: true,
  nu: 1e-4,
  Nx: 128,
  speed: 0.5,
  lines: true,
  tubes: true,
  theory: true,
});

export const PRESETS = [
  {
    id: 'flute',
    tag: '1(b)',
    title: 'Field along the crests (flute)',
    set: { config: 'heavyTop', A: 0.5, B: 0.4, thetaDeg: 90, init: 'single', m: 2, compare: true },
    predict: 'A strong field runs along the crests of the ripple. The right-hand run has no field. Which side grows faster?',
    explain:
      'Neither. Each field line (⊙) is carried along as a whole: never bent, never squeezed (the ⊙ stay evenly spaced). No tension, no change in magnetic pressure, no force.',
  },
  {
    id: 'beach',
    tag: '1(f)',
    title: 'Light fluid on top',
    set: { config: 'lightTop', A: 0.5, B: 0, thetaDeg: 90, init: 'single', m: 2, compare: false },
    predict: 'Flip the fluids so the light one is on top. What does the ripple do now?',
    explain: 'ω² = +gkA > 0: it oscillates. These are surface gravity waves, the ones you see at the beach.',
  },
  {
    id: 'plasma',
    tag: '1(f)',
    title: 'Plasma held up by a field',
    set: { config: 'heavyTop', A: 0.95, B: 0.6, thetaDeg: 90, init: 'single', m: 2, compare: true },
    predict: 'The "light fluid" is nearly empty magnetic field (A → 1). How much does a strong field help?',
    explain:
      'Not at all: γ → √(gk), the field-free rate. (The real A → 1 case also grows thin falling spikes; this Boussinesq model keeps bubbles and spikes symmetric.)',
  },
  {
    id: 'along',
    tag: '1(f)',
    title: 'Ripple along the field (k ∥ B)',
    set: { config: 'heavyTop', A: 0.5, B: 0.25, thetaDeg: 0, init: 'single', m: 1, compare: true },
    predict: 'Now the ripple runs along B, so the interface has to bend field lines. Does the field help now?',
    explain: 'Yes. Bent field lines pull back (tension): γ² = gkA − k²v_A². The drawn field lines bow with the interface.',
  },
  {
    id: 'short',
    tag: '1(f)',
    title: 'Short ripple along the field',
    set: { config: 'heavyTop', A: 0.5, B: 0.25, thetaDeg: 0, init: 'single', m: 3, compare: true },
    predict: 'Same field, but a ripple 3× shorter. Gravity drive ∝ k, tension ∝ k². Who wins?',
    explain: 'Tension wins at short wavelength: k²v_A² > gkA, so the ripple oscillates (an Alfvén wave on the interface) while the field-free run grows.',
  },
  {
    id: 'noise',
    tag: '1(f)',
    title: 'Random ripples, no field',
    set: { config: 'heavyTop', A: 0.5, B: 0, thetaDeg: 90, init: 'noise', m: 2, compare: false },
    predict: 'Start from random small ripples of many wavelengths. Which ones take over?',
    explain: 'Short ones: γ ∝ √k. Only the grid and a little viscosity stop the very shortest ones here (in a real plasma: viscosity, surface tension, finite Larmor radius).',
  },
  {
    id: 'noiseB',
    tag: '1(f)',
    title: 'Random ripples, k ∥ B',
    set: { config: 'heavyTop', A: 0.5, B: 0.12, thetaDeg: 0, init: 'noise', m: 2, compare: true },
    predict: 'Same random start, with a field along k. Which wavelengths win now?',
    explain: 'Long ones. Tension kills everything shorter than λc = 2πv_A²/(gA); the fastest mode sits at k = gA/(2v_A²).',
  },
  {
    id: 'tilted',
    tag: 'explore',
    title: 'Tilted field (θ = 60°)',
    set: { config: 'heavyTop', A: 0.5, B: 0.3, thetaDeg: 60, init: 'single', m: 2, compare: true },
    predict: 'The field makes 60° with k. Which part of B matters?',
    explain: 'Only B∥ = B cos θ (here half of B) bends; B⊥ just rides along. This is why the most dangerous ripples in a plasma are the flutes: k · B = 0.',
  },
];

const KEYS = {
  config: ['cfg', (v) => (v === 'lightTop' ? 'light' : 'heavy'), (s) => (s === 'light' ? 'lightTop' : 'heavyTop')],
  A: ['A', String, Number],
  B: ['B', String, Number],
  thetaDeg: ['th', String, Number],
  init: ['init', String, (s) => (s === 'noise' ? 'noise' : 'single')],
  m: ['m', String, (s) => Math.round(Number(s))],
  compare: ['cmp', (v) => (v ? '1' : '0'), (s) => s === '1'],
  nu: ['nu', String, Number],
  Nx: ['N', String, (s) => (Number(s) === 256 ? 256 : Number(s) === 64 ? 64 : 128)],
};

export function encodeHash(state) {
  const parts = [];
  for (const [key, [short, enc]] of Object.entries(KEYS)) {
    if (state[key] !== DEFAULT_STATE[key]) parts.push(`${short}=${encodeURIComponent(enc(state[key]))}`);
  }
  return parts.join('&');
}

export function decodeHash(hash) {
  const out = {};
  const params = new URLSearchParams(hash.replace(/^#/, ''));
  for (const [key, [short, , dec]] of Object.entries(KEYS)) {
    if (!params.has(short)) continue;
    const v = dec(params.get(short));
    if (typeof v === 'number' && !Number.isFinite(v)) continue;
    out[key] = v;
  }
  if (params.has('preset')) out.preset = params.get('preset');
  return clampState({ ...DEFAULT_STATE, ...out });
}

export function clampState(s) {
  const c = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  return {
    ...s,
    A: c(s.A, 0, 0.95),
    B: c(s.B, 0, 0.8),
    thetaDeg: c(s.thetaDeg, 0, 90),
    m: c(s.m, 1, 16),
    nu: c(s.nu, 0, 5e-3),
  };
}
