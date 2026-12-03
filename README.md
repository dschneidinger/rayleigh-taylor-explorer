# Rayleigh–Taylor Explorer

**Live:** <https://dschneidinger.github.io/rayleigh-taylor-explorer/>

An interactive MHD simulation for PHYS M122 Week 10 ("Heavy Fluid on Top: Rayleigh–Taylor
and Ballooning"). Students watch a heavy fluid sitting on a light one in gravity, with a
magnetic field at any angle to the ripple, and compare the run with the worksheet's
dispersion relation

  ω² = −gkA + (**k**·**B**)²/μ₀ρ₀,  A = (ρh − ρl)/(ρh + ρl).

- **Live simulation** of the heavy-fluid fraction, with in-plane field lines (contours of the
  flux function) and out-of-page field lines (⊙ markers carried by the flow).
- **No-field copy** runs alongside from the same start, so "does the field help?" is answered
  by looking.
- **Amplitude plot**: |h|/h₀ of the seeded mode against h₀ cosh γt (or h₀ cos ωt when stable).
  In "random mix" mode it becomes a growth-per-wavelength bar chart.
- **Growth-rate plot**: γ(k) from linear theory, with the stable band, k_c, and the measured
  point(s) from the run.
- **Worksheet setups**: one-click presets for 1(b) (flute), each bullet of 1(f), and a tilted
  field. Each one asks a prediction question first and hides the answer in a fold.
  Unchecking "Show linear theory" hides every theory curve and number.

## Running it

It is a static site with no build step and no external dependencies. ES modules need an HTTP
server:

```bash
python3 scripts/serve.py 8124
```

then open <http://127.0.0.1:8124>. It works offline and on any static host (GitHub Pages, etc.).

## Linking to a setup

Settings live in the URL hash, so a link reproduces the setup (the 🔗 Link button copies it):

| Parameter | Values |
|---|---|
| `cfg` | `heavy` (default), `light` (light fluid on top) |
| `A` | Atwood number, 0–0.95 (default 0.5) |
| `B` | field strength as Alfvén speed, 0–0.8 (default 0.3) |
| `th` | angle between **B** and **k** in degrees: 90 = flute (default), 0 = k ∥ B |
| `init` | `single` (default) or `noise` |
| `m` | wavelengths across the box, 1–12 (default 2) |
| `cmp` | `0` to hide the no-field copy |
| `nu`, `N` | viscosity; grid width (64, 128, 256) |
| `preset` | `flute`, `beach`, `plasma`, `along`, `short`, `noise`, `noiseB`, `tilted` |

Examples: `#preset=flute`, `#B=0.25&th=0&m=1&preset=along`, `#B=0.12&th=0&init=noise`.

Keyboard: **Space** plays/pauses, **R** resets.

## What the model is (and isn't)

- **Geometry.** A vertical slice containing gravity and the ripple's wavevector k (the
  worksheet's y–z plane). Periodic sides, free-slip top and bottom walls, box 1 × 1.5.
- **2D incompressible ideal MHD, Boussinesq.** The density difference enters only through
  gravity. That reproduces the exact two-fluid linear result above for any A, but bubbles and
  spikes stay symmetric. A real A → 1 run grows thin falling spikes, and this model does not.
- **Field.** B∥ = B cos θ lies in the slice and is evolved as a frozen-in flux function ψ
  (∇·B = 0 exactly). B⊥ = B sin θ points out of the slice. Incompressible in-plane flow carries
  it without compressing it, so its pressure is uniform and drops out of the dynamics. This is
  worksheet 1(b), and the code has no B⊥ force term at all. The ⊙ markers are passive tracers
  that show it.
- **Initial state.** The fluid starts at rest, with the interface and the frozen-in field
  displaced together by the linear eigenmode, so theory predicts h = h₀ cosh γt or h₀ cos ωt.
- **Accuracy (128-cell grid).** The interface is about one cell thick, and the ideal eigenmode
  has a kink there, so the error is first order in k·dx. Growth rates come out about 5% low at
  m = 2 and 10–15% low at m ≈ 6. Tension-dominated oscillations come out about 10% low at
  m = 3. Every error roughly halves on the 256 grid. Explicit resistivity is off on purpose: it
  diffuses the current sheet on the interface and lets field lines slip (a resistive g-mode).
- **Units.** g = box width = ρ₀ = μ₀ = 1, with ρ₀ = (ρh + ρl)/2. Time is in units of √(L/g).
- **Numerics.** Vorticity–stream function. Arakawa Jacobian for vorticity, van Leer MUSCL
  fluxes for density and flux on exactly divergence-free face velocities, FFT + tridiagonal
  Poisson solve, SSP-RK3.

## Development

```bash
npm test        # Node ≥ 18, no dependencies
```

The tests check the FFT and Poisson solvers, exact ∇·v = 0 and mass conservation, and the
simulated γ or ω against theory: no field, flute (bit-identical to no field), k ∥ B, light on
top, a pure Alfvén wave, and tension-stabilized short ripples.

| Path | What |
|---|---|
| `src/physics/sim.js` | the solver, initial eigenmode, diagnostics, γ/ω measurement |
| `src/physics/theory.js` | linear dispersion relation, cutoff k_c |
| `src/physics/poisson.js`, `fft.js` | periodic × Dirichlet Poisson solver |
| `src/render/` | field view (colour map, field-line contours, ⊙ tracers), canvas plots |
| `src/ui/state.js` | settings, worksheet presets, URL hash |
| `src/main.js` | app wiring, animation loop, readouts |
