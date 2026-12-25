# What a tick costs beside the game's own rules

Run `pnpm run bench:tick` from the repository root. The scene is a duel between two CPU fighters whose model is 3,993
bytes as JSON, with literals, tuples, lists of wounds and impacts, and a step that reads `$.seats`.

- `rulesUs` is the duel as plain function calls, `tickUs` the same duel as ticks of a local session, and `overheadUs`
  the difference: what the engine adds to one tick.
- `rollback` is one correction in which a late frame makes 12 ticks run again. Its samples include garbage collection,
  so read the median and not the maximum.

The benchmark fails when the session does not end on the model of the rules alone.

## Results

Medians in microseconds, with the range of the runs. Seven runs before and seven after, taken in turns, on Node 22 and
a shared 4-core Xeon at 2.3 GHz. The rules of this duel cost about 0.3.

|                         | before              | after               |
| ----------------------- | ------------------- | ------------------- |
| overhead of a tick      | 43.0 (40.4 - 45.8)  | 13.7 (13.1 - 14.8)  |
| correction of 12 ticks  | 540 (513 - 578)     | 174 (162 - 184)     |

## Where a tick went

Shares of a local tick, from a CPU profile of 90,000 ticks a side (`node --cpu-prof`). The microseconds are the share
of the median tick, 43.3 before and 14.0 after.

| step                          | before         | after         |
| ----------------------------- | -------------- | ------------- |
| check the model               | 75.1% (32.5)   | 31.6% (4.4)   |
| freeze the model              | 5.2% (2.3)     | 16.0% (2.2)   |
| garbage collection            | 4.9% (2.1)     | 8.4% (1.2)    |
| timeline                      | 3.0% (1.3)     | 9.8% (1.4)    |
| the game's rules              | 2.4% (1.0)     | 6.5% (0.9)    |
| session and Effect            | 2.2% (1.0)     | 6.2% (0.9)    |
| run the handlers, the rest    | 2.1% (0.9)     | 5.8% (0.8)    |
| commit, the rest              | 1.9% (0.8)     | 6.0% (0.8)    |
| tick, the rest                | 1.4% (0.6)     | 5.1% (0.7)    |
| route the input               | 1.4% (0.6)     | 3.4% (0.5)    |
| invariants                    | 0.5% (0.2)     | 1.2% (0.2)    |

The rules take more here than in the loop of plain calls, about 0.9 against 0.3, so `overheadUs` holds a little of
their cost too.

The check decoded the whole model against its schema after every tick, and a tick changes little of it. The last model
is frozen and has passed, so a part that is still the same value fits. The check now goes down only where a value
changed. Its answer can only be "this fits": everything else goes to the full decoder, which gives the same verdict
and the same error as before.

A record, a union, a class, a list of plain values and a value with a check of its own are decoded whole when
anything in them changes, so a model made of those gains less.

`freeze` is now the largest single step after the check. It already skips what is frozen, and the variants tried did
not make it faster.
