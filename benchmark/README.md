# Benchmark

Measures the memory (Node + every Chrome process) and latency of PDF generation, in a Docker container with limited resources. See [PLAN.md](./PLAN.md) for the context.

Requirements: Docker with cgroup v2 (Linux host), Node 22.

```bash
# Build the image for a browser and run the default benchmark
benchmark/run.sh baseline-chromium chromium

# Custom options (see the header of bench.mjs)
benchmark/run.sh shell chrome-headless-shell -- --headless shell --concurrency 1,2,5 --memory 512m
```

Results are written to `benchmark/results/<name>.json`.

How it works:
- `Dockerfile` builds the library from the current sources, installs it in `app/` from an `npm pack` tarball and installs the browser at build time (`--lock true`), so nothing is downloaded during the measurement.
- `bench.mjs` starts the container (`--memory 1g --cpus 2` by default), then reads `memory.current` and `cgroup.procs` of its cgroup from the host every 100 ms while it sends requests at increasing concurrency levels. It stops escalating when more than half of the requests fail.
- The container runs with `seccomp=unconfined` so Chrome's sandbox works with the library's default flags.
