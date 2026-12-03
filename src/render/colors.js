// Read theme tokens from CSS custom properties and convert colours for canvas use.

const cache = new Map();
let probe = null;

/** Any CSS colour → [r, g, b, a] (0–255, a 0–1). */
export function parseColor(css) {
  if (cache.has(css)) return cache.get(css);
  let out = [128, 128, 128, 1];
  const m = /^#([0-9a-f]{6})$/i.exec(css.trim());
  if (m) {
    const n = parseInt(m[1], 16);
    out = [(n >> 16) & 255, (n >> 8) & 255, n & 255, 1];
  } else if (typeof document !== 'undefined') {
    probe ??= document.createElement('canvas').getContext('2d');
    probe.fillStyle = '#000';
    probe.fillStyle = css;
    const v = probe.fillStyle;
    const h = /^#([0-9a-f]{6})$/i.exec(v);
    if (h) {
      const n = parseInt(h[1], 16);
      out = [(n >> 16) & 255, (n >> 8) & 255, n & 255, 1];
    } else {
      const r = /rgba?\(([^)]+)\)/.exec(v);
      if (r) {
        const p = r[1].split(',').map(Number);
        out = [p[0], p[1], p[2], p[3] ?? 1];
      }
    }
  }
  cache.set(css, out);
  return out;
}

export function mix(a, b, t) {
  const A = parseColor(a);
  const B = parseColor(b);
  const c = A.map((v, i) => (i < 3 ? Math.round(v + (B[i] - v) * t) : 1));
  return `rgb(${c[0]}, ${c[1]}, ${c[2]})`;
}

const TOKENS = ['heavy', 'light', 'field-line', 'halo', 'tube', 'text', 'muted', 'border', 'surface', 'accent', 'theory', 'sim', 'ref', 'stable', 'grid'];

export function readTheme() {
  const cs = getComputedStyle(document.documentElement);
  const t = {};
  for (const k of TOKENS) {
    const camel = k.replace(/-(\w)/g, (_, c) => c.toUpperCase());
    t[camel] = cs.getPropertyValue(`--${k}`).trim() || '#888888';
  }
  return t;
}
