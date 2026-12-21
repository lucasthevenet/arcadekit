# Rollback capacity

Run `pnpm run bench:rollback` from the repository root. The benchmark runs the [relay](../examples/players/arena.ts) at 30 simulation ticks per second, using one Node process with the real server host, connected clients and in-memory transports. It advances the clock manually. Both cases include three sprint requests per player every 30 ticks.

The two-player baseline uses immediate confirmation and fixed membership. The 64-player case keeps two ticks open, delays selected packets by one or two ticks, and holds one client's incoming confirmations for groups of four. One membership closes on measured tick 60. A replacement claims the slot on tick 68. The new client starts from its own confirmed checkpoint.

Each case warms up for 20 ticks and measures the next 180. The run checks every remaining client's confirmed checkpoint against the authority, verifies the whole recording and checks for queue overflow. The stress case also requires a rollback of depth two.

## Reading the measurements

- `simulationMs` measures the final scene step associated with each confirmation.
- `authorityMs` covers input delivery, resimulation, server advance, recording and confirmation. `authorityOverBudget` counts measured ticks that took longer than 1/30 second in this interval.
- `phaseTotalsMs` adds up time across the 180 measured ticks. `clientPrediction` covers preparing each peer's next input and predicting ahead. `clientReceive` covers reading confirmed frames, reconciling predictions and replaying the speculative tail. Both client totals include **all** peers. The `authority` total includes the final simulation step. The totals exclude setup, connection and disconnection calls outside those phases, and replay verification.
- Traffic counts UTF-8 payload bytes in both directions per connected client tick, including the replacement's join. It excludes transport framing.
- The host counts every rollback. The depth sample uses the last rollback observed per tick.
- The heap delta covers the whole process, including all clients, the recorder and profiler, after forced GC at both boundaries. It cannot isolate server memory or establish steady-state consumption.

## Local comparison with the previous relay

These measurements used a separate child scene for each runner. The current relay stores runners in one model and reads their controls by ID. Run the benchmark again to measure that workload.

On Windows with Node 26.15.1, three alternating runs of each runtime used the same relay and benchmark. The table gives the median of each measurement across the three runs, including the median of the per-run percentiles. Wall time for the whole command after the build, including both player counts, warmup and replay, fell from 28.25 s to 12.57 s.

| 64 players | Before | After |
| --- | ---: | ---: |
| All clients receiving and reconciling, 180 ticks | 18.46 s | 7.66 s |
| All clients predicting, 180 ticks | 4.50 s | 1.99 s |
| Authority, 180 ticks | 1.36 s | 0.63 s |
| Authority p95 | 11.53 ms | 7.16 ms |
| Authority p99 | 79.95 ms | 11.21 ms |
| Final simulation step p95 | 0.717 ms | 0.341 ms |
| Final simulation step p99 | 3.56 ms | 0.98 ms |
| Replay verification | 304 ms | 254 ms |
| Process heap delta after GC | 7.09 MiB | 4.91 MiB |

Each peer predicts the whole scene. When a confirmed frame differs, that peer also replays the ticks still open. Receiving and reconciling across all peers accounted for about three quarters of the measured time. A separate CPU profile of the original runtime attributed 23% of samples to recursive freezing and 25% to garbage collection. Every authority tick over budget in that profile overlapped a major collection in the shared process.

The runtime skips flat records in the deep-freeze cache and freezes just the new frame containers around immutable inputs and commands. Each snapshot carries its scene identity in a private field.

Across the three runs, the authority exceeded 33.3 ms on 9 of 540 ticks before and 1 of 540 after. Each run had 502 rollbacks, a maximum observed depth of two and about 3,229 bytes per active client tick. All clients and the replay matched the authority. The two-player case had no rollbacks, with authority p99 moving from 1.27 ms to 0.70 ms.

These numbers characterize this short workload on one machine. Measure the intended game on its deployment hardware and network before choosing a production capacity.
