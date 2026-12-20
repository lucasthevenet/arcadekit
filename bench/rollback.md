# Rollback capacity

Run `pnpm run bench:rollback` from the repository root. The benchmark runs the [relay](../examples/players/arena.ts) at 30 simulation ticks per second, using one Node process with the real server host, connected clients and in-memory transports. It advances the clock manually. Both cases include three sprint requests per player every 30 ticks.

The two-player baseline uses immediate confirmation and fixed membership. The 64-player case keeps two ticks open, delays selected packets by one or two ticks, and holds one client's incoming confirmations for groups of four. One membership closes on measured tick 60. A replacement claims the slot on tick 68. The new client starts from its own confirmed checkpoint.

Each case warms up for 20 ticks and measures the next 180. The run checks every remaining client's confirmed checkpoint against the authority, verifies the whole recording and checks for queue overflow. The stress case also requires a rollback of depth two.

## Reading the measurements

- `simulationMs` measures the final scene step associated with each confirmation.
- `authorityMs` covers input delivery, resimulation, server advance, recording and confirmation. Client prediction and processing incoming frames run outside this interval.
- Traffic counts UTF-8 payload bytes in both directions per connected client tick, including the replacement's join. It excludes transport framing.
- The host counts every rollback. The depth sample uses the last rollback observed per tick.
- The heap delta covers the whole process, including all clients, the recorder and profiler, after forced GC at both boundaries. It cannot isolate server memory or establish steady-state consumption.

## One local run

On Windows with Node 26.15.1 the two-player case measured 0.038 ms p95 and 0.123 ms p99 for simulation, and 0.314 ms p95 and 1.286 ms p99 for the authority. Traffic averaged 351 bytes per client tick. There were no rollbacks. Replay took 15 ms and the heap grew by 1.4 MiB.

The 64-player case measured 0.273 ms p95 and 0.826 ms p99 for simulation, and 8.267 ms p95 and 12.172 ms p99 for the authority. Traffic averaged 3,228 bytes per active client tick. The host resimulated 502 times over 180 ticks, with a maximum observed depth of two. Replay took 169 ms and the heap grew by 97.5 MiB.

These numbers characterize this short workload on one machine. Measure the intended game on its deployment hardware and network before choosing a production capacity.
