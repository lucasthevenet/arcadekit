---
"@arcadekit/jolt": minor
"arcadekit": minor
---

Bodies in space stand on [land](https://arcadekit.dev/guides/land/).

**Saves, checkpoints and replays of a game with physics in space from before do not load.** `Session.run` fails with `InvalidCheckpoint`. All pages of a match need the same version, as before. Physics in the plane is not touched.

If you wrote a solver of your own, `step` gets the `ground` as its last argument, and the snapshot keeps it. `Physics.Ground` says what is in it.
