# What a confirmed tick with an ECS world costs

Run `node --expose-gc bench/world.ts [entities]` from the repository root; it defaults to 1,000 entities. The
benchmark drives the kernel's own `Timeline` through `Session.run`, so it measures the rollback the package ships. One
node holds a world of moving entities and one system and nothing else, so what it measures is the world.

- `local` is one local session: enrol, submit, settle. There is nothing to predict, so the tick runs once.
- `lead1`, `lead6` and `lead6Jittery` are one online client with a lead of that many ticks. Its own frame is known at
  once and the other player's arrives that many ticks late. In the first two the other player holds an input and
  changes it every 30 ticks; in the third it changes every 2 ticks, which is as bad as real play gets.
- `predicted` is one `advance`, `confirmed` is one `settle` of a tick whose frames have arrived.

120 samples after a 20-tick warmup, in milliseconds. `mispredicted` stays 0 because this game reads no action, so a
tick that ran again still produced the same commit: the comparison is exact, and the counter says so.

## Why confirming used to cost more than simulating

A confirmation re-ran the tick and then encoded every world twice, to compare the commit it produced against the one
the prediction produced; it then re-ran the whole predicted tail. With 1,000 entities that encoding dominated
everything else, and a client with a lead paid it on every confirmed tick. A prediction that ran with the frames the
tick is confirmed with cannot produce a different commit, so it is now kept as it stands, and only a frame that really
contradicts one re-runs the tail and compares the two commits.

## Results
```json
{
  "entities": 1000,
  "local": { "mean": 0.619, "p50": 0.41, "p95": 0.653, "p99": 4.72 },
  "lead1": {
    "predicted": { "mean": 0.433, "p50": 0.387, "p95": 0.589, "p99": 2.158 },
    "confirmed": { "mean": 0.451, "p50": 0.002, "p95": 0.004, "p99": 7.806 },
    "rollbacks": 4,
    "mispredicted": 0
  },
  "lead6": {
    "predicted": { "mean": 0.604, "p50": 0.388, "p95": 0.734, "p99": 4.56 },
    "confirmed": { "mean": 0.61, "p50": 0.003, "p95": 0.006, "p99": 18.864 },
    "rollbacks": 4,
    "mispredicted": 0
  },
  "lead6Jittery": {
    "predicted": { "mean": 0.584, "p50": 0.493, "p95": 0.778, "p99": 2.361 },
    "confirmed": { "mean": 5.994, "p50": 0.045, "p95": 16.672, "p99": 20.161 },
    "rollbacks": 70,
    "mispredicted": 0
  },
  "heapMb": 0.939
}
```

Before predictions were kept, `confirmed` had a median of 6.8 ms in `lead1` and of 7.9 ms in `lead6` and `lead6Jittery`.
