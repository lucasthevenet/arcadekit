---
"arcadekit": minor
---

Move authenticated requests to the parent and send ordinary messages through `$.children[name].send`. Children share the parent tick and checkpoint. Read their state from `state.children` and use `mounts` with `Scene.hosted` for independent sessions.

Choose `Multiplayer.rollback` for prediction. Reserve seats before the match with `Seats.make` and attach a connection with `match.serve`. Create server projections with `view.make` on the definition returned by `Replica.define`. Entity projections are optional. The owner callback receives the confirmed member ID, slot and seat label.
