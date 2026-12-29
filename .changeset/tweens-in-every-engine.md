---
"arcadekit": patch
---

The cubic and Bézier curves of `Tween` and `Timeline` give the same bits in every browser. Before, the last bit of a tween could differ between two machines, and so could their checkpoints. In Chromium and Node this changes the last bit of some values, so a replay that was recorded there before may differ.
