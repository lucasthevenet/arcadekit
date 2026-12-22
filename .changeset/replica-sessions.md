---
"arcadekit": minor
---

Replicate a kernel session: each peer is served a projection of the committed tree made for its own member, and shows it as a node of its tree.

`Replica.define(contract).project(logic, options)` declares the projection of a `Scene.simulation`. Its options read a `Replica.Commit` instead of an old scene's state: `$.model` is the root model, `$.roster` the members in slot order, and `$.get(Scene, key)` and `$.all(Scene)` the committed model of any scene of that simulation, addressed by contract. Rows, `id`, `interest`, `entity`, `every`, `keyframeEvery`, the codecs, the deltas, the keyframes and `Interest.*` are the same module as before.

`SessionHost.Options.replication` takes one. A host given it serves **every** connection a projection and nothing else: no start packet with the checkpoint, no commits, so no peer is handed the seed, the authority's own model, or another member's private one. `host.admit`, `Seat.serve` and `host.serve(null, connection)` still seat members and spectators and route their frames.

`Session.replica(definition.scene, { room })` mounts what arrives as one node of a local tree. `definition.scene` is a generated simulation scene whose model is the newest view received; an ordinary `Screen.scene` or `Canvas.scene` view draws it, `h.lerp` interpolates between the last two views, and `h.links.<name>` reports the room, the member and the link status as for `Session.online`. A child that asks for `seats: 0` is served as a spectator. It is the one session a tree never runs itself: `Session.open` on a replicated plan is refused.

`Replica.define({ messages: [Play] })` lists the player messages a view of the replica may raise. The peer never sees the tree, so the host addresses each one: to the scene that player owns, or else to the first shared scene that accepts it.

`Replica.make` and `ServerHost`'s `replication` are unchanged.
