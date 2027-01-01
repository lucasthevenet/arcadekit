---
"arcadekit": minor
---

The `make` of a node fails when it reads or changes the state of another node:

```
NodeStateError: Cannot read external state during make.

  Node:       Match/Bullets/# (Bullet)
  Reading:    damage of Match/Player (Shooter)

  make may run again during loading, joining or rollback.
  Reading another node's state here can produce different
  results each time the node is instantiated.

  To remember the value at spawn:
    Pass it as a prop when Bullets spawns it: spawn({ damage }).

  To follow the current value:
    Read damage inside a handler instead.
```

Until now such a node could be another one after a load, a join or a rollback, and two machines could go apart without an error.

- The stack of the error starts at the line that reads, so a test runner shows that line.
- `make` may still read its own state, its children and the members that it spawns itself.
- `Session.TickFailed` has a message and the stack of what failed, where it had neither.

**Breaking:** pass what was true at the spawn as a prop, as `bullets.spawn({ damage: yield* player.damage })`, and read what is true now in a handler, such as `Node.process`. The same goes for changes: do them in the handler that spawns. In a game with `authority: "server"`, everybody who may know a node receives its props.
