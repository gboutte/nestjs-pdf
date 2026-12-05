#!/usr/bin/env node
// Runs one benchmark configuration against the benchmark Docker image and
// measures the memory of the whole container (Node + every Chrome process)
// through its cgroup v2, read from the host.
//
// Usage: node benchmark/bench.mjs --image nestjs-pdf-bench:chromium --name baseline-chromium [options]
//   --browser chromium        value of BENCH_BROWSER (must match the image)
//   --headless true|shell     value of BENCH_HEADLESS
//   --pdf-error               make every page.pdf() fail (leak check)
//   --scenarios simple,heavy
//   --concurrency 1,2,5,10    levels, run in ascending order
//   --requests 5              requests per concurrency unit (total = max(10, c * requests))
//   --memory 1g --cpus 2      container limits
//   --soak 0                  extra requests at concurrency 2 to check that memory comes back down

import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const { values: opt } = parseArgs({
  options: {
    image: { type: 'string' },
    name: { type: 'string' },
    browser: { type: 'string', default: 'chromium' },
    headless: { type: 'string', default: 'true' },
    'pdf-error': { type: 'boolean', default: false },
    scenarios: { type: 'string', default: 'simple,heavy' },
    concurrency: { type: 'string', default: '1,2,5,10' },
    requests: { type: 'string', default: '5' },
    memory: { type: 'string', default: '1g' },
    cpus: { type: 'string', default: '2' },
    soak: { type: 'string', default: '0' },
    port: { type: 'string', default: '3999' },
  },
});
if (!opt.image || !opt.name) {
  console.error('--image and --name are required');
  process.exit(1);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MB = 1024 * 1024;
const mb = (bytes) => Math.round(bytes / MB);
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8' }).trim();
const baseUrl = `http://127.0.0.1:${opt.port}`;

// ---------------------------------------------------------------- container
const containerName = `nestjs-pdf-bench-${process.pid}`;
const containerId = docker(
  'run', '-d', '--name', containerName,
  // Chrome's sandbox needs user namespaces, blocked by Docker's default seccomp profile.
  // Unconfined keeps the lib's default flags (no --no-sandbox) for a fair baseline.
  '--security-opt', 'seccomp=unconfined',
  '--memory', opt.memory, '--memory-swap', opt.memory, '--cpus', opt.cpus,
  '-p', `127.0.0.1:${opt.port}:3000`,
  '-e', `BENCH_BROWSER=${opt.browser}`,
  '-e', `BENCH_HEADLESS=${opt.headless}`,
  '-e', `BENCH_PDF_ERROR=${opt['pdf-error']}`,
  opt.image,
);
const cgroup = `/sys/fs/cgroup/system.slice/docker-${containerId}.scope`;

function cleanup() {
  try { docker('rm', '-f', containerName); } catch {}
}
process.on('SIGINT', () => { cleanup(); process.exit(130); });

// ---------------------------------------------------------------- sampling
const read = (file) => readFileSync(join(cgroup, file), 'utf8');
// `memory.current` includes the page cache (e.g. the Chrome binary read from
// disk), which the kernel can reclaim. The main metric is anon + shmem, i.e. the
// memory really used by the processes; `total` is kept for reference.
function sample() {
  try {
    const stat = Object.fromEntries(
      read('memory.stat').split('\n').filter(Boolean).map((l) => { const [k, v] = l.split(' '); return [k, Number(v)]; }),
    );
    return {
      mem: stat.anon + stat.shmem,
      total: Number(read('memory.current')),
      procs: read('cgroup.procs').split('\n').filter(Boolean).length,
    };
  } catch {
    return null; // container gone (OOM / crash)
  }
}

class Window {
  constructor() { this.samples = []; }
  add(s) { if (s) this.samples.push(s); }
  get peakMb() { return mb(Math.max(0, ...this.samples.map((s) => s.mem))); }
  get avgMb() { return this.samples.length ? mb(this.samples.reduce((a, s) => a + s.mem, 0) / this.samples.length) : 0; }
  get peakTotalMb() { return mb(Math.max(0, ...this.samples.map((s) => s.total))); }
  get peakProcs() { return Math.max(0, ...this.samples.map((s) => s.procs)); }
}
let current = null;
const sampler = setInterval(() => current?.add(sample()), 100);

async function measure(fn) {
  const w = new Window();
  current = w;
  const result = await fn();
  current = null;
  return { window: w, result };
}

async function settle(ms) {
  const { window } = await measure(() => sleep(ms));
  const last = sample();
  return { avgMb: window.avgMb, endMb: last ? mb(last.mem) : null, procs: last?.procs ?? null };
}

// ---------------------------------------------------------------- load
async function load(scenario, concurrency, total) {
  const latencies = [];
  let errors = 0;
  let bytes = 0;
  let next = 0;
  const worker = async () => {
    while (next < total) {
      next++;
      const t0 = performance.now();
      try {
        const res = await fetch(`${baseUrl}/pdf?scenario=${scenario}`, { signal: AbortSignal.timeout(120_000) });
        const body = await res.arrayBuffer();
        if (!res.ok) errors++;
        else bytes = body.byteLength;
      } catch {
        errors++;
      }
      latencies.push(performance.now() - t0);
    }
  };
  const t0 = performance.now();
  await Promise.all(Array.from({ length: concurrency }, worker));
  const duration = (performance.now() - t0) / 1000;
  latencies.sort((a, b) => a - b);
  const pct = (p) => Math.round(latencies[Math.min(latencies.length - 1, Math.floor(p * latencies.length))]);
  return { total, errors, pdfKb: Math.round(bytes / 1024), p50: pct(0.5), p95: pct(0.95), rps: +(total / duration).toFixed(2) };
}

// ---------------------------------------------------------------- run
const results = { name: opt.name, date: new Date().toISOString(), options: opt, levels: [] };
try {
  const startT0 = performance.now();
  const { window: startWindow } = await measure(async () => {
    for (let i = 0; i < 240; i++) {
      try { if ((await fetch(`${baseUrl}/health`)).ok) return; } catch {}
      await sleep(250);
    }
    throw new Error('app did not become healthy');
  });
  results.startup = { ms: Math.round(performance.now() - startT0), peakMb: startWindow.peakMb };

  results.idle = await settle(5000);
  console.log(`[${opt.name}] startup ${results.startup.ms}ms, idle ${results.idle.endMb}MB (${results.idle.procs} procs)`);

  for (const scenario of opt.scenarios.split(',')) {
    for (const c of opt.concurrency.split(',').map(Number)) {
      const total = Math.max(10, c * Number(opt.requests));
      const { window, result } = await measure(() => load(scenario, c, total));
      const after = await settle(3000);
      const level = { scenario, concurrency: c, ...result, peakMb: window.peakMb, peakTotalMb: window.peakTotalMb, peakProcs: window.peakProcs, afterMb: after.endMb, afterProcs: after.procs };
      results.levels.push(level);
      console.log(
        `[${opt.name}] ${scenario} c=${c}: peak ${level.peakMb}MB (total ${level.peakTotalMb}MB) / ${level.peakProcs} procs, ` +
        `after ${level.afterMb}MB / ${level.afterProcs} procs, p50 ${level.p50}ms p95 ${level.p95}ms, ` +
        `${level.rps} pdf/s, errors ${level.errors}/${total}`,
      );
      // Stop escalating when the configuration is already failing
      if (after.endMb === null || level.errors > total / 2) {
        console.log(`[${opt.name}] stopping ${scenario}: too many errors or container died`);
        break;
      }
    }
  }

  const soak = Number(opt.soak);
  if (soak > 0) {
    const { window, result } = await measure(() => load('simple', 2, soak));
    results.soak = { ...result, peakMb: window.peakMb, peakProcs: window.peakProcs };
    console.log(`[${opt.name}] soak ${soak} req: peak ${window.peakMb}MB, errors ${result.errors}`);
  }

  results.final = await settle(10000);
  console.log(`[${opt.name}] final after 10s: ${results.final.endMb}MB (${results.final.procs} procs)`);
} catch (e) {
  results.error = String(e);
  console.error(`[${opt.name}] ${e}`);
} finally {
  clearInterval(sampler);
  try {
    results.oomKilled = docker('inspect', '-f', '{{.State.OOMKilled}}', containerName) === 'true';
    results.logsTail = docker('logs', '--tail', '30', containerName);
  } catch {}
  cleanup();
  const dir = join(dirname(fileURLToPath(import.meta.url)), 'results');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${opt.name}.json`), JSON.stringify(results, null, 2));
  if (results.oomKilled) console.log(`[${opt.name}] container was OOM killed`);
}
