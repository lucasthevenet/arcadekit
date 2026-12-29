---
"@arcadekit/rapier": patch
---

A 2D world that is loaded from a checkpoint or rolls back no longer leaves about 2 KB in memory until the garbage collector runs. A server that caught up on many ticks could grow by megabytes.
