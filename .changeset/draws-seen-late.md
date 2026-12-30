---
"arcadekit": patch
---

`gpuCost` no longer drops to about 1 ms on a slow graphics card in Safari, in Firefox and on phones.

`Pixi` and `Three` look every few milliseconds there whether the card is done with a draw. When the page was held up, or the browser told late, a draw could seem to end right after the one before it. It then read as 1 ms even if it took 200 ms, and `Quality.adaptive` heard of a fast card. Draws that wait for each other now share the time that the card worked on them, so `gpuCost` is the average of the last few while the card is behind.
