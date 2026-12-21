---
"arcadekit": minor
---

Declare authenticated requests on the scene that handles them. Compose named scenes with `Scene.child` and map child events to parent messages with `onEmit`. Children share the parent tick and checkpoint. Read their state from `state.children`. Use `child.join(session)` to attach an external session at a single child.

Choose `Multiplayer.rollback` for prediction. Reserve seats before the match with `Seats.make` and attach a connection with `match.serve`. Create server projections with `view.make` on the definition returned by `Replica.define`. Entity projections are optional. The owner callback receives the confirmed member ID, slot and seat label.
