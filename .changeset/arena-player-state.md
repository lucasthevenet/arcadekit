---
"arcadekit": minor
---

Bind player behavior with `Scene.player`, derive the effective input layout and route submissions, events, arena sends and player timers on the arena clock. Checkpoints now capture per-admission state. Composed checkpoint format 4 requires a new save.

Listen to player events with a single `onEmit` callback or one handler per tag. Each receives the event and the active player. Return an arena message or `undefined` to ignore the event. Replace partial maps with a callback or add handlers for the remaining tags.
