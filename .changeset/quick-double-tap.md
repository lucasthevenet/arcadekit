---
"arcadekit": patch
---

`Actions.sampler` counts a button that was let go and pressed again between two ticks as a second press. Both ticks see the button held, so the second press used to be lost, which a quick double tap on a slow frame would show.
