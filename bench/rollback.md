# Rollback capacity

Run `pnpm run bench:rollback` from the repository root. The benchmark runs the [relay](../packages/arcadekit/test/fixtures/players/arena.ts) at 30 simulation ticks per second, using one Node process with the authority of a room, joined clients and in-memory transports. It advances the clock manually. Both cases include three sprint requests per player every 30 ticks.

The two-player baseline uses immediate confirmation. The 64-player case keeps two ticks open, delays selected packets by one or two ticks, and holds one client's incoming confirmations for groups of four.

Each case warms up for 20 ticks and measures the next 180. The run checks every client's confirmed checkpoint against the authority and replays the whole recording down to that checkpoint. The stress case also requires at least one rollback on the authority.

## Reading the measurements

- `authorityMs` covers input delivery, resimulation, server advance, recording and confirmation. `authorityOverBudget` counts measured ticks that took longer than 1/30 second in this interval.
- `phaseTotalsMs` adds up time across the 180 measured ticks. `clientPrediction` covers preparing each peer's next input and predicting ahead. `clientReceive` covers reading confirmed frames, reconciling predictions and replaying the speculative tail. Both client totals include **all** peers. The `authority` total includes the final simulation step. The totals exclude setup, connection and disconnection calls outside those phases, and replay verification.
- Traffic counts UTF-8 payload bytes in both directions per connected client tick, including the replacement's join. It excludes transport framing.
- The host counts every rollback of its own timeline. `mispredicted` adds up the confirmed ticks whose prediction did not hold across every peer.
- The heap delta covers the whole process, including all clients, the recorder and profiler, after forced GC at both boundaries. It cannot isolate server memory or establish steady-state consumption.

## Local comparison with the previous relay

These measurements used the old runtime, one model holding every runner, and `ServerHost`. The current relay is a session with one node per member, and its numbers are further down.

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

Each peer predicts the whole game. When a confirmed frame differs, that peer also replays the ticks still open. Receiving and reconciling across all peers accounted for about three quarters of the measured time. A separate CPU profile of the original runtime attributed 23% of samples to recursive freezing and 25% to garbage collection. Every authority tick over budget in that profile overlapped a major collection in the shared process.

The runtime skips flat records in the deep-freeze cache and freezes just the new frame containers around immutable inputs and commands.

Across the three runs, the authority exceeded 33.3 ms on 9 of 540 ticks before and 1 of 540 after. Each run had 502 rollbacks, a maximum observed depth of two and about 3,229 bytes per active client tick. All clients and the replay matched the authority. The two-player case had no rollbacks, with authority p99 moving from 1.27 ms to 0.70 ms.

## Local measurement of the current relay

One run on Node 22 and a shared 4-core Xeon that was busy with other work. Every client hears what every other one did in every tick, and hardly any prediction holds, because every member steers a little differently from one tick to the next.

| | 2 players | 64 players, late packets |
| --- | ---: | ---: |
| All clients receiving and reconciling, 180 ticks | 0.29 s | 54.1 s |
| All clients predicting, 180 ticks | 0.07 s | 13.2 s |
| Authority, 180 ticks | 0.17 s | 5.2 s |
| Authority p95 | 4.4 ms | 23.4 ms |
| Bytes per active client tick | 463 | 6,189 |
| Rollbacks of the authority | 0 | 90 |
| Mispredicted ticks, all clients | 301 | 12,608 |
| Replay of the recording | 25 ms | 240 ms |
| Process heap delta after GC | 0.9 MiB | 209 MiB |

The 64 clients share one process with the authority here. On their own machines each of them does a sixty-fourth of the client work.

These numbers characterize this short workload on one machine. Measure the intended game on its deployment hardware and network before choosing a production capacity.
