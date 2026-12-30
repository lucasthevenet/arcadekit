---
"@arcadekit/jolt": patch
---

Bodies that hit each other while both move fast keep their energy. The solver took the second body for where it was before the tick and not where it was hit, so two balls without friction came out of a hit with a spin, and could lose a sixth of their energy.

Bodies move differently after such hits, so **saves, checkpoints and replays of a 3D game from an earlier build do not load**: `Session.run` fails with `InvalidCheckpoint`. All pages of a match need the same version, as before.
