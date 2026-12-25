---
"arcadekit": patch
---

An axis bound to `Input.wheel` counts every notch once in an online session. A client that skipped a tick to hold its lead lost the notches of that tick, and one that ran two ticks for one sample counted them twice. The host repeated a notch in every tick it predicted for a player whose frames were late or missing. Keys, sticks and pointers work as before.

- An axis still moves one step a tick at most. When the notches of several ticks come in together, the next ticks take one step each until none is left.
- On an axis with a wheel and other sources, the stronger one still wins the tick. After a turn, the axis goes back to where a key or a stick holds it.
- A frame has a new optional field. `turned` names the axes a wheel moved, each with where it stands without the wheel. `Input.sampler` fills it in, and `Input.merge` and `Input.predict` read it. A number without it is a position, so add it to a frame you build by hand for a wheel. In `Story.run`, `hold` does so for an axis that only a wheel drives.
- Recordings now use format 10 and peers speak wire version 10. Upgrade all peers together.
