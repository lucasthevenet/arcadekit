---
"@arcadekit/rapier": patch
---

A match with `Shape.compound` bodies no longer ends as `desynced` after a rollback when every body moved the same. Rapier wrote other bytes for the contacts of a compound after a restore, and the pages of a match compare those bytes. A world with a compound now goes on from its saved bytes on every tick, which adds about 0.5 ms to a tick with 50 such bodies.

Bodies move as before, and old saves still load. `Replay.run` names the checkpoints of an older recording with compounds as `diverged`, because their bytes are the old ones. All pages of a match need this version.

A world that is loaded from a checkpoint or rolls back no longer leaves about 2 KB in memory until the garbage collector runs. A server that caught up on many ticks could grow by megabytes.
