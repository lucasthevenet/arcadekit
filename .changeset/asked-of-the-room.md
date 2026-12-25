---
"arcadekit": minor
---

A room is told what a page wants to play. `Session.Transport` passes `scene` and `props` to `join`, next to `seats`: the name of the scene the child selects, and its props as JSON, encoded with the schema of the scene. A server can open the right match for its first player without a room name that carries the choice.

```ts
join: (room, { scene, props }) => Effect.gen(function*() {
  const connection = yield* connect(room)
  yield* connection.send(JSON.stringify({ scene, props }))
  return { connection, member: yield* connection.receive }
})
```

Both come from a client, so the server must validate them. Once a match runs, the props of its host are the props of every machine in it. A transport that needs neither field can ignore them.

The props of an online child must now fit the schema of its scene. If they do not, the page does not join, and `reason` on the link says why.

`Session.Asked` is the type of these options.
