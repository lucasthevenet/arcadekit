---
"arcadekit": minor
---

`Smooth.of(component, blend?)`, of the new entry `arcadekit/Smooth`, draws a component of the game's own between its last two ticks, as `Transform2d.smooth` draws a position: a facing, a lean or a charge. A frame system yields what it returns, and its `value` and `values` read each number field `Frame.alpha` of the way from its value a tick ago to the one it has now. A field given `"arc"` is an angle, which turns the shorter way round. It reads the store that `Transform2d.smooth`, `Transform3d.smooth` and `Color.smooth` read, so nothing of it is in the world.
