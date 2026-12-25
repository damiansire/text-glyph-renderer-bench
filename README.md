# Text Glyph Renderer Bench

Comparative monorepo of high-performance text rendering engines on macOS / Apple Silicon.

## Goal

Empirically measure the performance ceiling of different stacks for massive text rendering (100 MB file, 120 Hz, 8.3 ms frame budget).

## Results

**No measured results are published yet.** No run has been committed to this
repo (`results/` is gitignored), so it does not say which stack is faster.

The timings in the docs are not measurements.
[`docs/benchmarking.md`](docs/benchmarking.md) has a table of predictions per
stack, and [`docs/macos-optimizations.md`](docs/macos-optimizations.md) splits the
8.33 ms frame budget and estimates what WebGPU's extra copies cost.

To produce a run, see [Run the benchmarks](#5-run-the-benchmarks).

## Architecture

See [`docs/architecture.md`](docs/architecture.md) for the full design.

## Included PoCs

The stacks split into two groups: those that **emit stats** today (a
schema-conforming `results/<poc-id>_stats.json`) and those that do **not yet**.
Don't read the second group as part of any comparison.

### Stacks that emit stats

| Folder | Stack | Category | What it measures |
|--------|-------|----------|------------------|
| `poc-1a-web-dom` | Electron + DOM | Web Sandboxed | End-to-end scroll frames vs the 8.33 ms budget, inside Electron (`npm run benchmark`). The benchmark runner and CI use a **Node-only baseline** instead (`benchmarks/synthetic_scroll.js`): it has no DOM, its report says so (`measures: "cpu-line-math-only"`) and it gives no frame-budget verdict. |
| `poc-1b-canvas2d` | Canvas 2D + OffscreenCanvas | Web Sandboxed | End-to-end scroll frames. Emits stats only inside the Electron GUI (`electron . --benchmark`). |
| `poc-1c-webgpu-atlas` | WebGPU + Texture Atlas | Web Sandboxed | **CPU encode only.** The timer stops right after `queue.submit()`, which is asynchronous, so the number is the cost of encoding the frame on the CPU, not of the GPU finishing it. Its report says so (`measures: "cpu-encode-only"`) and it must not be ranked against the end-to-end rows above. Emits stats only inside the Electron GUI + a WebGPU adapter. |
| `poc-2a-textkit2` | TextKit 2 (NSTextView) | Native macOS | End-to-end scroll frames. macOS-only (Swift + TextKit 2). |
| `poc-2b-metal3-coretext` | Metal 3 + CoreText + Arg Buffers | Native macOS | End-to-end scroll frames. macOS-only (Swift + Metal 3). |
| `poc-3a-rust-wgpu` | Rust + wgpu + HarfBuzz | Systems | **Real offscreen GPU render per frame** (shape → rasterize → atlas upload → single instanced draw → GPU submit) vs the 8.33 ms budget, so it *does* report a drop rate. On a GPU-less runner it writes a `gpu_available: false` report instead of fabricating timings. |
| `poc-3b-rust-vello` | Rust + Vello | Systems | **CPU-side scene-build microbenchmark** only — encodes real glyph geometry via `Scene::draw_glyphs`, but performs no on-screen GPU render, so it deliberately reports **no** frame-budget verdict (`n/a` drop rate). |

### Not yet implemented (emit no stats)

| Folder | Stack | Category | Status |
|--------|-------|----------|--------|
| `poc-1d-webgpu-msdf` | WebGPU + MSDF | Web Sandboxed | **Not implemented.** The shaders, `index.html` and loader exist, but the MSDF atlas (`assets/*.png` / `*.bin`) is generated offline and gitignored, so it never renders nor emits stats. The benchmark runner skips it explicitly. **Not counted** among the stacks that emit stats. |

## Initial Setup

### 1. Generate the test file (100 MB, deterministic)

```bash
cd shared/test-data
python3 generate_testfile.py
# → generates test_100mb.txt (~100 MB, seed=42)
```

### 2. Get a test font

`shared/fonts/*.ttf` is gitignored on purpose (fonts aren't ours to redistribute) but
was never documented — PoC 3B defaults to `shared/fonts/InterVariable.ttf` and fails
to even start without it:

```bash
mkdir -p shared/fonts
# Pinned to an immutable commit and checksummed: the font feeds the shaping hot
# path, so an unverified binary from a moving branch would make every measured
# number unreproducible. Same block runs in bench.yml.
curl --fail --location --silent --show-error -o shared/fonts/InterVariable.ttf \
  https://raw.githubusercontent.com/rsms/inter/353b61b9f4430d5f420d56605a6e7993e0941470/docs/font-files/InterVariable.ttf
echo "4989b125924991b90d05b2d16e0e388c48f7d5bb8b30539bbf9c755278d0ccaf  shared/fonts/InterVariable.ttf" \
  | sha256sum --check
```

(Any real `.ttf`/`.otf` works — pass a different one with `--font <path>`. On
macOS use `shasum -a 256 --check` instead of `sha256sum --check`.)

### 3. Build Rust workspace

```bash
# From the monorepo root
cargo build --release -p poc-3a-rust-wgpu
cargo build --release -p poc-3b-rust-vello
```

### 4. Web PoCs (Node.js / Electron)

```bash
# PoC 1A — Web DOM
cd poc-1a-web-dom && npm install && npm start

# Run synthetic scroll benchmark:
npm run benchmark
```

### 5. Run the benchmarks

```bash
# From the monorepo root
pip install jsonschema            # validates each report; without it every PoC fails
(cd poc-1b-canvas2d && npm ci)    # same for each web PoC you want to run

python3 shared/metrics/benchmark_runner.py              # every implemented PoC
python3 shared/metrics/benchmark_runner.py --poc 3a 3b  # only these
```

The runner writes `results/comparison.md`, `results/comparison.csv` and one
`results/<poc-id>_stats.json` per PoC. It exits non-zero if any PoC you asked for
produced no valid row; 2A and 2B only run on macOS.

For 1A the runner uses the Node-only baseline, which has no DOM and presents no
frames, so its row goes in a section of its own. Don't compare it with the
others: to measure the Electron app, run `npm run benchmark` inside
`poc-1a-web-dom`.

Not every report records the machine and the versions used (toolchain, Electron),
so write them down next to any number you publish.

## System Requirements

- macOS 14+ (Sonoma) · Apple Silicon (M1 or higher)
- Xcode 15+ (for PoCs 2A, 2B)
- Rust 1.92+ (`rustup update`) — MSRV impuesto por vello 0.7 / wgpu 28 (poc-3b)
- Node.js 20+ · npm 10+
- Python 3.11+

## Metrics Structure

Each implemented PoC writes an **aggregated** `results/<poc-id>_stats.json`
report — one object per run, not one record per frame — that conforms to the
`BenchmarkReport` schema in `shared/metrics/frame_stats.schema.json`. The schema
requires a `poc_id` from a closed enum of the 8 stacks and validates the
`benchmark` block (percentiles as numbers, in ms).

`shared/metrics/benchmark_runner.py` validates every `*_stats.json` against that
schema as it aggregates them: a non-conforming report is a hard failure, not a
silent pass. All PoCs write into a single canonical directory (`results/`),
which the runner passes to each via the `BENCH_RESULTS_DIR` environment variable.

PoC **3B** is a CPU-side microbenchmark that deliberately does **not** report a
frame-budget verdict (it measures Vello scene-build only); its row shows `n/a`
for the drop rate so the table never implies a comparison it did not measure.
The Node-only baseline of **1A** follows the same rule.
PoC **3A**, by contrast, now runs a real offscreen GPU render per frame and
**does** report a drop rate against the 8.33 ms budget — except on a GPU-less
runner, where it writes a `gpu_available: false` report and no timing numbers.

## Statistical Methodology

- **Hardware & single-machine caveat**: no result is published yet (see
  [Results](#results)). The protocol is a **single machine** (Apple Silicon,
  macOS 14+ — see System Requirements), with no multi-device sample and no
  averaging across machines, so read any result published here as
  single-machine, single-configuration and not a cross-hardware ranking.
  The cross-platform CI (`bench.yml`) runs the
  Rust PoCs on hosted ubuntu/windows/macOS runners as a *compile-and-run sanity
  check only* — those runners often expose no GPU adapter (`gpu_available:
  false`), so their numbers are not publishable benchmark results.
- **Runs per PoC**: each implemented PoC's `benchmark_runner.py` invocation
  aggregates a full scroll pass over `test_100mb.txt` into a single
  `results/<poc-id>_stats.json` (see `frame_stats.schema.json`) — one
  aggregated report per run, not per-frame raw samples.
- **Percentiles, not just averages**: the schema's `benchmark` block reports
  frame-time percentiles (not a single mean), so a PoC that is fast on average
  but spikes under GC/allocator pressure can't hide behind the mean.
- **Warm-up**: run each PoC's benchmark script twice and discard the first run
  before recording a comparison number — the first pass pays font-parse/shape
  cache-miss cost that a real session wouldn't repeat (see the cold/warm rule
  for Rust benches in `CLAUDE.md`).
- **Thermal throttling**: on Apple Silicon, a benchmark run right after a
  build/compile can read slower purely from thermal state, not from the code
  under test — let the machine idle a minute after `cargo build --release`
  before recording a number you intend to publish in this README.
- **What's NOT yet true**: none of the above (warm-up discipline, thermal
  cooldown) is enforced automatically by `benchmark_runner.py` today — it's a
  manual protocol for whoever runs the benchmark and publishes a number here,
  not a guarantee the JSON reports already encode.
