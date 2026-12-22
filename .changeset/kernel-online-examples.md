---
"arcadekit": minor
---

Move the online examples onto the scene kernel. A page or a worker plays one member, and the name of that member comes from the room: a host holds it with `host.admit` and hands it to the peer, and `Session.Transport` passes it to the tree beside the connection, so nothing is named by the client.

`examples/players` keys a scene by `Player.Id` and reacts to roster changes at the next commit instead of `Player.RosterChanged`. `examples/rooms` runs one `SessionHost` per room, sizes the match from its `teams` array, and reconnects a dropped page to the seat it still holds. `examples/worker` hosts its session on the worker thread with `Transport.port(self)` and `SessionHost.pace`, and draws the shoal in the page from the model that the thread confirmed. `examples/rollback` hosts a session and two clients in one page and reads prediction, correction and rollback counts from `session.progress()` instead of keeping a copy of the simulation.

`Session.at(commit)` reads any commit of a session by contract, such as `Session.at(session.confirmed).model(Track)`. A client whose `maxPrediction` differs from the host's is now told so by name.
