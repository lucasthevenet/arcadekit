---
"arcadekit": patch
---

`hold` of `Story.run` presses a button once, on the first tick, and holds it after that, as a key and `hold` of `Story.simulate` do. It used to press the button again on every tick. A test that relied on that calls `press` for each press it needs.
