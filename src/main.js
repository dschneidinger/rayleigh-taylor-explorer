import { RTSim, measureGrowth, measureFrequency } from './physics/sim.js';
import { modeTheory, cutoffK, vAlfvenPar } from './physics/theory.js';
import { FieldView } from './render/fieldView.js';
import { drawPlot } from './render/plot.js';
import { readTheme } from './render/colors.js';
import { DEFAULT_STATE, PRESETS, encodeHash, decodeHash, clampState } from './ui/state.js';

const $ = (id) => document.getElementById(id);
const NOISE_MODES = 16;
const T_MAX = 6;
const TWO_PI = 2 * Math.PI;

let state = decodeHash(location.hash);
let activePreset = PRESETS.find((p) => p.id === state.preset) ?? null;
delete state.preset;
let theme = readTheme();
let playing = false;
let finished = false;
const sims = { main: null, ref: null };
const views = { main: new FieldView($('mainCanvas')), ref: new FieldView($('refCanvas')) };

// --- simulation lifecycle ---------------------------------------------------------

function simParams(s, withField) {
  return {
    config: s.config,
    A: s.A,
    B: withField ? s.B : 0,
    thetaDeg: s.thetaDeg,
    init: s.init,
    m: s.m,
    nu: s.nu,
    Nx: s.Nx,
    noiseModes: NOISE_MODES,
  };
}

function reset() {
  sims.main = new RTSim(simParams(state, true));
  sims.ref = state.compare ? new RTSim(simParams(state, false)) : null;
  finished = false;
  updatePlayButton();
}

function setPlaying(on) {
  if (on && finished) reset();
  playing = on;
  updatePlayButton();
}

function updatePlayButton() {
  $('play').textContent = playing ? '❚❚ Pause' : finished ? '↻ Replay' : '▶ Play';
}

function maxHeight(sim) {
  const h = sim.interfaceHeights();
  let m = 0;
  for (const v of h) m = Math.max(m, Math.abs(v));
  return m;
}

function checkFinished() {
  const s = sims.main;
  if (s.t >= T_MAX || maxHeight(s) > 0.8 * s.y0) {
    finished = true;
    playing = false;
    updatePlayButton();
  }
}

// --- animation loop ---------------------------------------------------------------

let lastFrame = performance.now();
let frameCount = 0;

function frame(now) {
  const dtReal = Math.min(0.05, (now - lastFrame) / 1000);
  lastFrame = now;
  if (playing) {
    const target = sims.main.t + state.speed * dtReal;
    const start = performance.now();
    while (sims.main.t < target && performance.now() - start < 30) {
      sims.main.step();
      if (sims.ref) while (sims.ref.t < sims.main.t) sims.ref.step();
    }
    checkFinished();
  }
  render();
  if (frameCount++ % 6 === 0 || !playing) updateReadout();
  requestAnimationFrame(frame);
}

// --- rendering --------------------------------------------------------------------

function render() {
  const opts = { showLines: state.lines, showTubes: state.tubes };
  views.main.draw(sims.main, theme, opts);
  if (sims.ref) views.ref.draw(sims.ref, theme, opts);
  $('clock').textContent = `t = ${sims.main.t.toFixed(2)}`;
  $('mainStatus').textContent = statusText(sims.main);
  $('refStatus').textContent = sims.ref ? statusText(sims.ref) : '';
  if (state.init === 'single') drawAmplitudePlot();
  else drawSpectrumPlot();
  drawDispersionPlot();
}

function statusText(sim) {
  if (sim.t === 0) return '';
  if (state.init === 'single') {
    const a = sim.signedAmplitudes();
    return `h/h₀ = ${(a[a.length - 1] / a[0]).toFixed(a.length && Math.abs(a[a.length - 1] / a[0]) < 10 ? 2 : 0)}`;
  }
  return `max |h| = ${maxHeight(sim).toFixed(3)}`;
}

const theoryOf = (s, k) => modeTheory({ ...s, g: 1 }, k);
const hydroOf = (s) => ({ ...s, B: 0 });

function measured(sim) {
  const k = (TWO_PI * sim.p.m) / sim.p.Lx;
  const a = sim.signedAmplitudes();
  const w = measureFrequency(sim.history.t, a);
  if (w) return { kind: 'omega', value: w };
  const g = measureGrowth(sim.history.t, a, k);
  return g ? { kind: 'gamma', value: g } : null;
}

function drawAmplitudePlot() {
  const s = sims.main;
  const k = (TWO_PI * state.m) / s.p.Lx;
  const th = theoryOf(state, k);
  const thRef = theoryOf(hydroOf(state), k);
  const a = s.signedAmplitudes();
  const ratio = a.map((v) => v / a[0]);
  const t = s.history.t;
  const tNow = s.t;
  const unstableAny = th.unstable || (sims.ref && thRef.unstable);
  const xMax = Math.max(1, tNow * 1.15);
  const lines = [];
  const N = 160;
  const tt = Array.from({ length: N + 1 }, (_, n) => (xMax * n) / N);
  if (state.theory) {
    if (sims.ref && (thRef.unstable !== th.unstable || thRef.gamma !== th.gamma || thRef.omega !== th.omega)) {
      lines.push({ x: tt, y: tt.map((x) => curve(thRef, x, unstableAny)), color: theme.ref, dash: [5, 4], width: 1.5 });
    }
    lines.push({ x: tt, y: tt.map((x) => curve(th, x, unstableAny)), color: theme.theory, dash: [5, 4], width: 1.5 });
  }
  if (sims.ref) {
    const ar = sims.ref.signedAmplitudes();
    lines.push({ x: sims.ref.history.t, y: ar.map((v) => (unstableAny ? Math.abs(v / ar[0]) : v / ar[0])), color: theme.ref, width: 2.5 });
  }
  lines.push({ x: t, y: ratio.map((v) => (unstableAny ? Math.abs(v) : v)), color: theme.sim, width: 2.5 });

  let yMax = 1.2;
  for (const l of lines) for (let n = 0; n < l.x.length; n++) if (l.x[n] <= xMax && Number.isFinite(l.y[n])) yMax = Math.max(yMax, Math.abs(l.y[n]));
  $('ampTitle').textContent = `Ripple amplitude of the m = ${state.m} mode`;
  drawPlot($('ampPlot'), {
    theme,
    x: [0, xMax],
    y: unstableAny ? [0.3, Math.max(10, yMax * 1.3)] : [-Math.max(1.2, yMax * 1.1), Math.max(1.2, yMax * 1.1)],
    logY: unstableAny,
    hline0: true,
    xLabel: 'time t',
    yLabel: unstableAny ? '|h| / h₀  (log scale)' : 'h / h₀',
    lines,
  });
  const key = [`<span><i class="key-line" style="border-color:${theme.sim}"></i>simulation</span>`];
  if (sims.ref) key.push(`<span><i class="key-line" style="border-color:${theme.ref}"></i>no-field copy</span>`);
  if (state.theory) key.push(`<span><i class="key-line dash" style="border-color:${theme.theory}"></i>linear theory: ${th.unstable ? 'h₀ cosh γt' : 'h₀ cos ωt'}</span>`);
  setHTML('ampKey', key.join(''));
}

function curve(th, t, logScale) {
  const v = th.unstable ? Math.cosh(th.gamma * t) : Math.cos(th.omega * t);
  return logScale ? Math.abs(v) : v;
}

function drawSpectrumPlot() {
  const s = sims.main;
  const now = s.spectrum();
  const amp0 = s.h0hat;
  const bars = [];
  const points = [];
  const growth = (sim, spec, m) => Math.hypot(spec.re[m], spec.im[m]) / Math.hypot(sim.h0hat.re[m], sim.h0hat.im[m]);
  let yMax = 10;
  const off = sims.ref ? 0.2 : 0;
  const refSpec = sims.ref ? sims.ref.spectrum() : null;
  for (let m = 1; m <= NOISE_MODES; m++) {
    const g = Math.hypot(now.re[m], now.im[m]) / Math.hypot(amp0.re[m], amp0.im[m]);
    bars.push({ x: m - off, w: sims.ref ? 0.38 : 0.6, y: g, color: theme.sim });
    yMax = Math.max(yMax, g);
    if (refSpec) {
      const gr = growth(sims.ref, refSpec, m);
      bars.push({ x: m + off, w: 0.38, y: gr, color: theme.ref });
      yMax = Math.max(yMax, gr);
    }
    if (state.theory) {
      const th = theoryOf(state, TWO_PI * m);
      points.push({ x: m - off, y: th.unstable ? Math.cosh(th.gamma * s.t) : 1, color: theme.theory, r: 3.5, ring: true });
    }
  }
  $('ampTitle').textContent = 'Growth of each wavelength since t = 0';
  drawPlot($('ampPlot'), {
    theme,
    x: [0.3, NOISE_MODES + 0.7],
    y: [0.1, yMax * 1.5],
    logY: true,
    xLabel: 'm  (wavelengths across the box)',
    yLabel: '|ĥₘ(t)| / |ĥₘ(0)|',
    bars,
    points,
  });
  const key = [`<span><i class="key-dot" style="background:${theme.sim}"></i>simulation</span>`];
  if (sims.ref) key.push(`<span><i class="key-dot" style="background:${theme.ref}"></i>no-field copy</span>`);
  if (state.theory) key.push(`<span><i class="key-dot" style="border:2px solid ${theme.theory}"></i>linear theory, cosh γₘt</span>`);
  setHTML('ampKey', key.join(''));
}

function drawDispersionPlot() {
  const kMax = TWO_PI * NOISE_MODES;
  const N = 300;
  const ks = Array.from({ length: N + 1 }, (_, n) => (kMax * n) / N);
  const lines = [];
  const bands = [];
  const vlines = [];
  const points = [];
  let yMax = 1;
  const vp = vAlfvenPar(state);

  if (state.theory) {
    const th = ks.map((k) => theoryOf(state, k));
    if (vp !== 0 || state.config === 'lightTop') {
      const hy = ks.map((k) => theoryOf(hydroOf({ ...state, config: 'heavyTop' }), k));
      lines.push({ x: ks, y: hy.map((t) => t.gamma), color: theme.ref, width: 1.5, dash: [2, 3] });
    }
    lines.push({ x: ks, y: th.map((t) => (t.unstable ? t.gamma : null)), color: theme.theory, width: 2.2 });
    lines.push({ x: ks, y: th.map((t) => (t.unstable ? null : t.omega)), color: theme.theory, width: 1.6, dash: [6, 4] });
    // scale to the field-free growth rate so the stable ω branch doesn't squash γ
    yMax = Math.max(yMax, Math.sqrt(Math.abs(state.A) * kMax));
    for (const t of th) if (t.unstable) yMax = Math.max(yMax, t.gamma);
    // stable bands
    let startK = null;
    for (let n = 0; n <= N; n++) {
      const st = !th[n].unstable && n > 0;
      if (st && startK === null) startK = ks[n];
      if ((!st || n === N) && startK !== null) {
        bands.push({ x0: startK, x1: ks[n], color: theme.stable, label: 'stable: oscillates' });
        startK = null;
      }
    }
    const kc = cutoffK({ ...state, g: 1 });
    if (Number.isFinite(kc) && kc > 0 && kc < kMax) vlines.push({ x: kc, color: theme.tube, dash: [4, 3], label: 'k_c', top: true });
  }

  if (state.init === 'single') {
    const k = TWO_PI * state.m;
    vlines.push({ x: k, color: theme.sim, width: 1, label: `m = ${state.m}` });
    const meas = measured(sims.main);
    if (meas) points.push({ x: k, y: meas.value, color: theme.sim, r: 5 });
    if (sims.ref) {
      const mr = measured(sims.ref);
      if (mr) points.push({ x: k, y: mr.value, color: theme.ref, r: 5, ring: true });
    }
  } else {
    // per-mode growth rates measured from the spectrum while still linear
    const s = sims.main;
    if (s.t > 0.05) {
      const spec = s.spectrum();
      for (let m = 1; m <= NOISE_MODES; m++) {
        const k = TWO_PI * m;
        const a = Math.hypot(spec.re[m], spec.im[m]);
        const r = a / Math.hypot(s.h0hat.re[m], s.h0hat.im[m]);
        if (r > 1.5 && k * a < 0.15) points.push({ x: k, y: Math.acosh(r) / s.t, color: theme.sim, r: 3.5 });
      }
    }
  }
  for (const p of points) yMax = Math.max(yMax, p.y);

  drawPlot($('dispPlot'), {
    theme,
    x: [0, kMax],
    y: [0, yMax * 1.15],
    xLabel: 'wavenumber k = 2πm / L',
    yLabel: 'γ (growth)  ·  ω (oscillation)',
    lines,
    bands,
    vlines,
    points,
  });
  const key = [];
  if (state.theory) {
    key.push(`<span><i class="key-line" style="border-color:${theme.theory}"></i>γ = √(gkA − k²v<sub>A∥</sub>²)</span>`);
    key.push(`<span><i class="key-line dash" style="border-color:${theme.theory}"></i>ω where stable</span>`);
    if (vp !== 0 || state.config === 'lightTop') key.push(`<span><i class="key-line dash" style="border-color:${theme.ref}"></i>heavy on top, no field</span>`);
  } else {
    key.push('<span>Theory hidden. Check "Show linear theory" to compare.</span>');
  }
  key.push(`<span><i class="key-dot" style="background:${theme.sim}"></i>measured</span>`);
  setHTML('dispKey', key.join(''));
}

// --- readout ----------------------------------------------------------------------

function fmt(v, d = 2) {
  return Number.isFinite(v) ? v.toFixed(d) : '∞';
}

function updateReadout() {
  const vp = vAlfvenPar(state);
  const parts = ['<h2>What theory says</h2>'];
  const single = state.init === 'single';
  const k = TWO_PI * state.m;
  const th = theoryOf(state, k);

  if (!state.theory) {
    parts.push('<p class="hidden-theory">Hidden so you can predict first.</p>');
  } else if (single) {
    parts.push(
      th.unstable
        ? '<div class="status unstable">Unstable: the ripple grows</div>'
        : '<div class="status stable">Stable: the ripple oscillates</div>',
    );
    const scale = Math.max(Math.abs(th.drive), th.tension, 1e-9);
    parts.push(`<table>
      <tr><td>k = 2πm/L</td><td></td><td class="num">${fmt(k)}</td></tr>
      <tr><td>gravity, ${state.config === 'lightTop' ? '−' : '+'}gkA</td><td><div class="bar drive"><i style="width:${(100 * Math.abs(th.drive)) / scale}%;${th.drive < 0 ? 'background:var(--ok)' : ''}"></i></div></td><td class="num">${fmt(th.drive)}</td></tr>
      <tr><td>tension, −k²v<sub>A∥</sub>²</td><td><div class="bar tension"><i style="width:${(100 * th.tension) / scale}%"></i></div></td><td class="num">${fmt(-th.tension)}</td></tr>
    </table>`);
    parts.push(
      th.unstable
        ? `<p class="formula">γ = √(gkA − k²v<sub>A∥</sub>²) = <b>${fmt(th.gamma)}</b></p>`
        : `<p class="formula">ω = √(${state.config === 'lightTop' ? 'gkA + ' : ''}k²v<sub>A∥</sub>²${state.config === 'lightTop' ? '' : ' − gkA'}) = <b>${fmt(th.omega)}</b></p>`,
    );
  } else {
    let best = 0;
    let bestM = 0;
    for (let m = 1; m <= NOISE_MODES; m++) {
      const t = theoryOf(state, TWO_PI * m);
      if (t.gamma > best) { best = t.gamma; bestM = m; }
    }
    parts.push(
      bestM
        ? `<div class="status unstable">Unstable</div><p class="formula">Fastest of m = 1…${NOISE_MODES}: <b>m = ${bestM}</b>, γ = ${fmt(best)}</p>`
        : '<div class="status stable">Every wavelength is stable</div>',
    );
    if (vp === 0 && state.config === 'heavyTop') parts.push(`<p class="note">Nothing picks a wavelength: γ = √(gkA) keeps rising with k until viscosity or the grid stops it.</p>`);
  }

  if (state.theory) {
    const notes = [];
    if (state.B > 0 && vp === 0) notes.push('B runs along the crests (<b>k</b>·<b>B</b> = 0). Field lines are carried along without bending or squeezing (a flute or interchange), so the field exerts no force.');
    if (vp !== 0 && state.config === 'heavyTop') {
      const kc = cutoffK({ ...state, g: 1 });
      notes.push(`Tension stabilizes ripples shorter than λ<sub>c</sub> = 2πv<sub>A∥</sub>²/(gA) = ${fmt(TWO_PI / kc, 3)} (k<sub>c</sub> = ${fmt(kc, 1)}).${kc < TWO_PI ? ' Even the longest ripple that fits (m = 1) is stable.' : ''}`);
    }
    if (state.config === 'lightTop') notes.push('Light fluid on top: gravity pulls the ripple back, so these are surface gravity waves.');
    if (state.thetaDeg > 0 && state.thetaDeg < 90 && state.B > 0) notes.push(`Only B∥ = B cos θ = ${fmt(Math.abs(vp))} is bent. B⊥ = ${fmt(state.B * Math.sin((state.thetaDeg * Math.PI) / 180))} just rides along.`);
    for (const n of notes) parts.push(`<p class="note">${n}</p>`);
  }

  parts.push('<h2 style="margin-top:12px">What the simulation measures</h2>');
  if (single) {
    const row = (label, sim, thRef) => {
      const m = measured(sim);
      if (!m) return `<p class="meas">${label}: <span class="hidden-theory">${sim.t === 0 ? 'press Play' : 'measuring…'}</span></p>`;
      const sym = m.kind === 'gamma' ? 'γ' : 'ω';
      const want = m.kind === 'gamma' ? thRef.gamma : thRef.omega;
      const diff = state.theory && want > 0 ? ` <span class="val">(${m.value >= want ? '+' : '−'}${Math.abs((100 * (m.value - want)) / want).toFixed(0)}% vs theory)</span>` : '';
      return `<p class="meas">${label}: ${sym} = <b>${fmt(m.value)}</b>${diff}</p>`;
    };
    parts.push(row('This run', sims.main, th));
    if (sims.ref) parts.push(row('No-field copy', sims.ref, theoryOf(hydroOf(state), k)));
  } else {
    parts.push('<p class="note">Each dot on the growth-rate plot is one wavelength, measured while it is still small.</p>');
  }
  setHTML('readout', parts.join(''));
}

const htmlCache = new Map();
function setHTML(id, html) {
  if (htmlCache.get(id) === html) return;
  htmlCache.set(id, html);
  $(id).innerHTML = html;
}

// --- controls ---------------------------------------------------------------------

function syncControls() {
  for (const b of $('configSeg').querySelectorAll('button')) b.setAttribute('aria-checked', String(b.dataset.v === state.config));
  for (const b of $('initSeg').querySelectorAll('button')) b.setAttribute('aria-checked', String(b.dataset.v === state.init));
  $('A').value = state.A;
  $('Aval').textContent = `A = ${state.A.toFixed(2)}  (ρh/ρl = ${((1 + state.A) / (1 - state.A)).toFixed(1)})`;
  $('B').value = state.B;
  $('Bval').textContent = `v_A = ${state.B.toFixed(2)}`;
  $('theta').value = state.thetaDeg;
  $('thetaVal').textContent = `θ = ${state.thetaDeg}°${state.thetaDeg === 90 ? ' (flute)' : state.thetaDeg === 0 ? ' (k ∥ B)' : ''}`;
  $('m').value = state.m;
  $('mval').textContent = `m = ${state.m}  (λ = ${(1 / state.m).toFixed(3)})`;
  $('mControl').hidden = state.init !== 'single';
  $('compare').checked = state.compare;
  $('lines').checked = state.lines;
  $('tubes').checked = state.tubes;
  $('theory').checked = state.theory;
  $('nu').value = String(state.nu);
  $('Nx').value = String(state.Nx);
  $('speed').value = String(state.speed);
  $('refStage').hidden = !state.compare;
  $('legLines').hidden = vAlfvenPar(state) === 0;
  $('legTubes').hidden = !(state.B > 0 && state.thetaDeg > 0);
  for (const b of $('presets').querySelectorAll('button')) b.setAttribute('aria-pressed', String(activePreset?.id === b.dataset.id));
  const pr = $('predict');
  pr.hidden = !activePreset;
  if (activePreset) {
    $('predictTag').textContent = activePreset.tag;
    $('predictTitle').textContent = activePreset.title;
    $('predictText').textContent = activePreset.predict;
    $('predictExplain').textContent = activePreset.explain;
  }
  drawGeometry();
  history.replaceState(null, '', `#${[encodeHash(state), activePreset ? `preset=${activePreset.id}` : ''].filter(Boolean).join('&')}`);
}

function drawGeometry() {
  const th = (state.thetaDeg * Math.PI) / 180;
  const cx = 60;
  const cy = 58;
  const L = 44;
  const bx = cx + L * Math.cos(th);
  const by = cy - L * Math.sin(th);
  const crests = [18, 38, 58, 78, 98].map((x) => `<line x1="${x}" y1="8" x2="${x}" y2="108" stroke="var(--muted)" stroke-dasharray="3 3" stroke-width="1"/>`).join('');
  const showB = state.B > 0;
  $('geom').setAttribute('viewBox', '0 0 120 116');
  $('geom').innerHTML = `
    <defs>
      <marker id="ah-k" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="var(--sim)"/></marker>
      <marker id="ah-b" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="var(--tube)"/></marker>
    </defs>
    ${crests}
    <line x1="${cx}" y1="${cy}" x2="${cx + L}" y2="${cy}" stroke="var(--sim)" stroke-width="2.5" marker-end="url(#ah-k)"/>
    <text x="${cx + L - 2}" y="${cy + 15}" fill="var(--sim)" font-size="12" font-weight="700">k</text>
    ${showB ? `<line x1="${cx}" y1="${cy - (state.thetaDeg < 15 ? 7 : 0)}" x2="${bx}" y2="${by - (state.thetaDeg < 15 ? 7 : 0)}" stroke="var(--tube)" stroke-width="2.5" marker-end="url(#ah-b)"/>
    <text x="${bx + (state.thetaDeg > 60 ? 6 : 0)}" y="${by - (state.thetaDeg < 15 ? 12 : 5)}" fill="var(--tube)" font-size="12" font-weight="700">B</text>` : ''}
    <text x="4" y="114" fill="var(--muted)" font-size="9">top view · dashed = crests</text>`;
  let txt;
  if (!showB) txt = 'No field. Dashed lines are the ripple\'s crests, seen from above.';
  else if (state.thetaDeg === 90) txt = 'B runs along the crests (k ⊥ B): the worksheet\'s flute. You see B end-on (⊙).';
  else if (state.thetaDeg === 0) txt = 'B crosses the crests (k ∥ B): every crest has to bend field lines. B lies in the picture.';
  else txt = 'Split B into B∥ (along k, in the picture) and B⊥ (along the crests, out of the page).';
  $('geomText').textContent = txt;
}

function change(patch, { restart = true, keepPreset = false } = {}) {
  state = clampState({ ...state, ...patch });
  if (!keepPreset) activePreset = null;
  syncControls();
  if (restart) reset();
  updateReadout();
}

function bindSeg(id, key) {
  $(id).addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (b) change({ [key]: b.dataset.v });
  });
}

function bindRange(id, key, parse = Number) {
  const el = $(id);
  el.addEventListener('input', () => change({ [key]: parse(el.value) }));
}

function buildPresets() {
  const host = $('presets');
  for (const p of PRESETS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'preset';
    b.dataset.id = p.id;
    b.innerHTML = `<span class="chip">${p.tag}</span><span>${p.title}</span>`;
    b.addEventListener('click', () => {
      activePreset = p;
      $('predictReveal').open = false;
      setPlaying(false);
      change({ ...DEFAULT_STATE, ...pick(state, ['speed', 'lines', 'tubes', 'theory', 'nu', 'Nx']), ...p.set }, { keepPreset: true });
    });
    host.appendChild(b);
  }
}

const pick = (o, keys) => Object.fromEntries(keys.map((k) => [k, o[k]]));

function toast(msg) {
  const t = document.createElement('div');
  t.className = 'toast';
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 1800);
}

function init() {
  buildPresets();
  bindSeg('configSeg', 'config');
  bindSeg('initSeg', 'init');
  bindRange('A', 'A');
  bindRange('B', 'B');
  bindRange('theta', 'thetaDeg');
  bindRange('m', 'm');
  $('compare').addEventListener('change', (e) => change({ compare: e.target.checked }));
  $('nu').addEventListener('change', (e) => change({ nu: Number(e.target.value) }, { keepPreset: true }));
  $('Nx').addEventListener('change', (e) => change({ Nx: Number(e.target.value) }, { keepPreset: true }));
  $('speed').addEventListener('change', (e) => change({ speed: Number(e.target.value) }, { restart: false, keepPreset: true }));
  for (const key of ['lines', 'tubes', 'theory']) {
    $(key).addEventListener('change', (e) => change({ [key]: e.target.checked }, { restart: false, keepPreset: true }));
  }
  $('play').addEventListener('click', () => setPlaying(!playing));
  $('reset').addEventListener('click', () => { reset(); updateReadout(); });
  $('share').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(location.href);
      toast('Link to this setup copied');
    } catch {
      toast('Copy the address bar to share this setup');
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.target.closest('input, select, textarea') && e.target.type !== 'range' && e.target.type !== 'checkbox') return;
    if (e.code === 'Space') { e.preventDefault(); setPlaying(!playing); }
    else if (e.key === 'r' || e.key === 'R') { reset(); updateReadout(); }
  });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { theme = readTheme(); });

  syncControls();
  reset();
  updateReadout();
  requestAnimationFrame(frame);
}

init();
