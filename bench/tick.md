# What a tick costs beside the game's own rules

Run `pnpm run bench:tick` from the repository root. The game is a duel between two CPU fighters in one node, whose state
is 3,993 bytes as JSON, with tuples, lists of wounds and impacts, and a process that reads the input of both players.

- `rulesUs` is the duel as plain function calls, `tickUs` the same duel as ticks of a local session, and `overheadUs`
  the difference: what the engine adds to one tick.
- `rollback` is one correction in which a late frame makes 12 ticks run again. Its samples include garbage collection,
  so read the median and not the maximum.

The benchmark fails when the session does not end on the state of the rules alone.

## Results

Medians in microseconds, with the range of the runs. Four runs on Node 22 and a shared 4-core Xeon that was busy with
other work, so run it again on a quiet machine before comparing with anything. The rules of this duel cost about 0.4.

|                         | median | range       |
| ----------------------- | ------ | ----------- |
| overhead of a tick      | 24.8   | 24.7 - 27.2 |
| correction of 12 ticks  | 299    | 233 - 339   |

## Where a tick goes

In a CPU profile of the whole benchmark (`node --cpu-prof`) the two largest single steps are `freeze`, with 15%, and
garbage collection, with 14%. The duel makes a new state in every tick, and `freeze` walks what is new in it. It skips what
is frozen already, so a list that nothing happened to costs nothing. The rules themselves take 5%. The rest is spread over
the timeline, the node tree and Effect, with no step above 5%.
