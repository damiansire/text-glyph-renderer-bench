'use strict';

/**
 * synthetic_scroll.js — Programmatic scroll benchmark driver for PoC 1A.
 *
 * Can be run two ways:
 *   1. Embedded: loaded from index.html when ?benchmark=1 is in the URL.
 *      (The main benchmark path — uses requestAnimationFrame for accurate timing.)
 *   2. Standalone: node benchmarks/synthetic_scroll.js  (CLI stats without Electron)
 *      This mode measures pure JS line-index math and string operations,
 *      without any DOM involvement, to separate JS overhead from DOM overhead.
 *
 * Output: JSON matching frame_stats.schema.json written to results/
 */

// ── Standalone Node.js path ──────────────────────────────────────────────────

if (typeof window === 'undefined') {
    // Running in Node (not Electron renderer)
    const fs = require('fs');
    const path = require('path');

    const FILE_PATH = process.argv[2]
        || path.join(__dirname, '..', '..', 'shared', 'test-data', 'test_100mb.txt');

    const SCROLL_PX_PER_FRAME = parseFloat(process.argv[3]) || 60;
    const FRAMES = parseInt(process.argv[4], 10) || 3600;
    const LINE_H = parseFloat(process.argv[5]) || 20;

    console.log(`PoC 1A — Node.js baseline (no DOM)`);
    console.log(`File: ${FILE_PATH}`);
    console.log(`Frames: ${FRAMES}  ·  ${SCROLL_PX_PER_FRAME}px/frame  ·  ${LINE_H}px line height\n`);

    // Load
    const t0 = process.hrtime.bigint();
    const content = fs.readFileSync(FILE_PATH, 'utf8');
    const t1 = process.hrtime.bigint();
    const load_ms = Number(t1 - t0) / 1e6;

    // Split
    const t2 = process.hrtime.bigint();
    const lines = content.split('\n');
    const t3 = process.hrtime.bigint();
    const split_ms = Number(t3 - t2) / 1e6;

    console.log(`Lines: ${lines.length}  ·  Load: ${load_ms.toFixed(1)}ms  ·  Split: ${split_ms.toFixed(1)}ms`);

    // Simulate viewport rendering math
    const VIEWPORT_LINES = 50;
    const OVERSCAN = 5;
    const totalH = lines.length * LINE_H;
    let scrollY = 0;
    const frameTimes_ns = [];

    for (let frame = 0; frame < FRAMES; frame++) {
        const fStart = process.hrtime.bigint();

        const first = Math.max(0, Math.floor(scrollY / LINE_H) - OVERSCAN);
        const last = Math.min(lines.length - 1, first + VIEWPORT_LINES + OVERSCAN * 2 - 1);

        // Simulate textContent assignment (measure string access cost)
        let charCount = 0;
        for (let i = first; i <= last; i++) {
            charCount += (lines[i] || '').length;
        }
        // Dummy use to prevent dead-code elimination
        if (charCount < 0) throw new Error('unreachable');

        scrollY += SCROLL_PX_PER_FRAME;
        if (scrollY + VIEWPORT_LINES * LINE_H > totalH) scrollY = 0;

        const elapsed_ns = Number(process.hrtime.bigint() - fStart);
        frameTimes_ns.push(elapsed_ns);
    }

    frameTimes_ns.sort((a, b) => a - b);
    const n = frameTimes_ns.length;
    // Guard n==0 and clamp the index so a tiny/empty sample does not produce
    // `undefined`. Returns a NUMBER (audit P6: no strings via toFixed), in µs:
    // an iteration takes around 1 µs, which rounding to ms would lose.
    const round3 = (x) => Math.round(x * 1000) / 1000;
    const p_us = (pct) =>
        n === 0 ? 0 : round3(frameTimes_ns[Math.min(Math.floor(n * pct / 100), n - 1)] / 1e3);

    const result = {
        // Audit P2: poc_id must be a value of the closed enum in
        // frame_stats.schema.json. The Node-only baseline reports under the
        // canonical '1a-web-dom' id; `measures` tells it apart from the Electron run.
        poc_id: '1a-web-dom',
        measures: 'cpu-line-math-only (viewport line lookup + string access in Node; no DOM, no frame presented)',
        meta: { note: 'Node.js only — no DOM, no Electron' },
        file: { line_count: lines.length, load_ms, split_ms },
        // Not a `benchmark` block: no frame is presented, so there is no
        // frame-budget verdict to report (same rule as 3B's `scene_build`).
        line_math: {
            total_iters: n,
            p50_us: p_us(50),
            p95_us: p_us(95),
            p99_us: p_us(99),
        },
    };

    console.log(JSON.stringify(result, null, 2));

    // Audit P1: write to the directory the orchestrator points us at
    // (BENCH_RESULTS_DIR = absolute ROOT/results), falling back to a local
    // `results/` for standalone runs. The canonical filename matches the
    // runner's `result_file` for 1A.
    const outDir = process.env.BENCH_RESULTS_DIR || 'results';
    fs.mkdirSync(outDir, { recursive: true });
    const outFile = path.join(outDir, '1a-web-dom_stats.json');
    fs.writeFileSync(outFile, JSON.stringify(result, null, 2));
    console.log(`\nResults → ${outFile}`);

    process.exit(0);
}

// ── Electron renderer path ───────────────────────────────────────────────────
// (Loaded by index.html; the actual benchmark loop lives in index.html's
//  inline script using requestAnimationFrame for accurate wall-clock timing.)
// This file is a no-op when loaded in the renderer.
