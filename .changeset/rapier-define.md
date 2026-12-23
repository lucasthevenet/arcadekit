---
"@arcadekit/rapier": minor
---

Add `Rapier2D.define` and `Rapier3D.define`. They describe the physics of a world without loading the solver, so scenes, logic and views can be plain module-level values. Provide the definition's `layer` to the program that calls `Session.run` or `Browser.run`. `make` and `layer` work as before.
