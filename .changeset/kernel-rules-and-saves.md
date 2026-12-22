---
"arcadekit": minor
---

Rules, saves and world cost for scenes on the kernel.

A `Policy` now reaches every session a local tree opens, not only `Session.run`. Pass `policies` to `Screen.run`, `Screen.attach` or `Story.run` and each session the tree selects runs them on its authority for confirmed events; the result enters the next frame as a `Message.authority`.

A local scene starts work with `$.run`, which takes an Effect or a `Command.Request`. A ticket's schedule (`Command.latest` and the rest) is kept per scene node, so one scene's lanes never collide with another's. `$.watch(key, stream)` keeps a long-lived feed of messages for a scene: a timer, a socket, a store. A key that already runs keeps its feed, so `step` may watch on every tick; `$.unwatch(key)` ends it, and unmounting the scene stops every feed and pending ticket it opened. A later life of the same path never hears what an earlier one started.

`Session.local(logic, { resume })` starts a simulation from a format 5 checkpoint instead of `init`, which is how a tree resumes a saved game after a reload. A local scene reads the checkpoint of a session it selected with `$.checkpoint(name)` and writes it with `Save` through `$.run`. A checkpoint that does not follow from the logic, including a world whose components, resources, relations or systems have changed, leaves that subtree unmounted and the link `rejected` with the reason, instead of failing the tree that offered to resume it.

Confirming a predicted tick no longer runs it again. A prediction that ran with the frames the tick is confirmed with is kept as it stands, which is the common case, because a frame that has not arrived is predicted by repeating the held one. Only a frame that really contradicts a prediction re-runs the tail, and only then are the two commits compared. With 1,000 entities in an ECS world this takes a confirmed tick from about 7 ms to under 0.01 ms, and `progress().rollbacks` now counts the re-runs that happen rather than reporting none.

A handler that builds a transition and returns another is a tick failure, not a silent loss. This catches a `$.write` to an ECS world, an `$.evolve` or any other step that would never have been applied.

A policy runs on the authority of a session and nowhere else. A client of an online match knows who the authority is, but it does not run the policies of that match.
