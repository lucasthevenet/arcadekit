---
"arcadekit": minor
---

A press says when it was. `Input.pressed` brings `ago`, how many seconds before the end of this tick that was, for a game that judges the moment:

```ts
yield* Node.connect(Input.pressed(Drum.Hit), ({ ago }) => judge(ago))
```

- A key, a pointer, a gamepad button and `h.hold` say when they went down. A click says when the finger lifted. A press that no device made says 0.
- `ago` is below 0 for a press after the end of the tick, because the display was behind.
- It is part of the input, so a recording, a rollback and every machine of a match have it. A press that comes late to a room is so much longer ago.
- `story.press(player, Drum.Hit, 0.004)` says it in a test. `Tick.driver` tells when its steps were `due`, and `handle.tickAt(due)` runs a page with that.
- While a gamepad is connected, the page reads it every 4 ms.

[Judge when a button was pressed](https://arcadekit.dev/guides/input/#judge-when-a-button-was-pressed) has an example.

**Breaking:** peers speak wire version 25, so update the server and its pages together.
