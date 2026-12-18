---
"arcadekit": minor
---

Declare discrete requests with `Action.player` and include them once in the scene's actions. The decision receives the sender in `player.slot`. Keep trusted requests on `Action.make`. Send a request with `session.player.send(action)` and wait on the returned ticket's `awaitConfirmed` for that action's typed acceptance or rejection. Expiration and closing the session fail the wait.

Remove command schemas and intent mappings from multiplayer rules. Use `controls` for sampled input and `predict` for missing samples. The client host measures prediction lead up to `maxPrediction`. For manual peers, obtain a fresh player snapshot from `host.snapshot(player)` on each join. Use `host.snapshot()` for a spectator. A reconnect invalidates the previous seat's input generation, including late packets.

This alpha breaks the network and replay formats. Update all peers together. Record new replays with sender information.
