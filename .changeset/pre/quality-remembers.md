---
"arcadekit": patch
---

`Quality.adaptive` no longer goes back and forth between two levels when one step saves a lot. A level that was too much waits before it is tried again, and twice as long each time. With 18 ms at one level, 8 ms at the next and a budget of 14 ms, the resolution changed 100 times in 6000 frames. Now it changes 13 times, and less and less often. `reset()` forgets which levels were too much.
