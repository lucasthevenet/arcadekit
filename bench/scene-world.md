# What a confirmed tick with an ECS world costs

Run `node --expose-gc bench/scene-world.ts [entities]` from the repository root; it defaults to 1,000 entities. The
benchmark drives the kernel's own `Timeline` through `Session.run`, so it measures the rollback the package ships. One
scene holds a world of moving entities and one system; the models are tiny, so what it measures is the world.

- `local` is one local session: enrol, submit, settle. There is nothing to predict, so the tick runs once.
- `lead1`, `lead6` and `lead6Jittery` are one online client with a lead of that many ticks. Its own frame is known at
  once and the other player's arrives that many ticks late. In the first two the other player holds an input and
  changes it every 30 ticks; in the third it changes every 2 ticks, which is as bad as real play gets.
- `predicted` is one `advance`, `confirmed` is one `settle` of a tick whose frames have arrived.

120 samples after a 20-tick warmup, in milliseconds. `mispredicted` stays 0 because this scene reads no action, so a
tick that ran again still produced the same commit: the comparison is exact, and the counter says so.

## Why confirming used to cost more than simulating

A confirmation re-ran the tick and then encoded every world twice, to compare the commit it produced against the one
the prediction produced; it then re-ran the whole predicted tail. With 1,000 entities that encoding dominated
everything else, and a client with a lead paid it on every confirmed tick. A prediction that ran with the frames the
tick is confirmed with cannot produce a different commit, so it is now kept as it stands, and only a frame that really
contradicts one re-runs the tail and compares the two commits.

## Before (HEAD)
```json
{
  "entities": 1000,
  "local": {
    "mean": 0.8,
    "p50": 0.557,
    "p95": 0.717,
    "p99": 8.838
  },
  "lead1": {
    "predicted": {
      "mean": 0.377,
      "p50": 0.324,
      "p95": 0.586,
      "p99": 0.869
    },
    "confirmed": {
      "mean": 7.64,
      "p50": 6.842,
      "p95": 12.772,
      "p99": 17.053
    },
    "rollbacks": 0,
    "mispredicted": 0
  },
  "lead6": {
    "predicted": {
      "mean": 0.404,
      "p50": 0.264,
      "p95": 0.686,
      "p99": 2.812
    },
    "confirmed": {
      "mean": 8.485,
      "p50": 7.922,
      "p95": 13.858,
      "p99": 18.453
    },
    "rollbacks": 0,
    "mispredicted": 0
  },
  "lead6Jittery": {
    "predicted": {
      "mean": 0.387,
      "p50": 0.263,
      "p95": 0.627,
      "p99": 2.496
    },
    "confirmed": {
      "mean": 8.386,
      "p50": 7.892,
      "p95": 13.27,
      "p99": 16.293
    },
    "rollbacks": 0,
    "mispredicted": 0
  },
  "heapMb": 0.828
}
```

## After
```json
{
  "entities": 1000,
  "local": {
    "mean": 1.004,
    "p50": 0.366,
    "p95": 1.249,
    "p99": 21.776
  },
  "lead1": {
    "predicted": {
      "mean": 0.54,
      "p50": 0.455,
      "p95": 0.689,
      "p99": 4.038
    },
    "confirmed": {
      "mean": 0.407,
      "p50": 0.002,
      "p95": 0.005,
      "p99": 12.388
    },
    "rollbacks": 4,
    "mispredicted": 0
  },
  "lead6": {
    "predicted": {
      "mean": 0.354,
      "p50": 0.263,
      "p95": 0.594,
      "p99": 3.376
    },
    "confirmed": {
      "mean": 0.518,
      "p50": 0.001,
      "p95": 0.006,
      "p99": 18.378
    },
    "rollbacks": 4,
    "mispredicted": 0
  },
  "lead6Jittery": {
    "predicted": {
      "mean": 0.609,
      "p50": 0.509,
      "p95": 0.73,
      "p99": 4.682
    },
    "confirmed": {
      "mean": 6.608,
      "p50": 0.06,
      "p95": 18.533,
      "p99": 29.494
    },
    "rollbacks": 70,
    "mispredicted": 0
  },
  "heapMb": 0.763
}
```
