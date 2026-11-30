---
"arcadekit": minor
---

`Input.Pointer` has `deltaX` and `deltaY`, how far the pointer moved since the previous sample, `wheel`, how far the wheel turned over the target in CSS pixels, and `locked`, whether the page holds the pointer locked. They are the axes `Input.pointerDeltaX`, `Input.pointerDeltaY`, `Input.pointerWheel` and `Input.pointerLocked`, and reach the game through `Input.Report`, so a replay turns the camera as the game did. `Browser.layer` and `Browser.runMain` take `pointerLock: true`, with which a press on the target locks the pointer there, until Escape or until the app is closed. A game turns its camera with the mouse in a tick, and zooms with the wheel. A game that reads none of them plays as it did.
