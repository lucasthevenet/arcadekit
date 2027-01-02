---
"arcadekit": minor
"@arcadekit/devtools": minor
---

The inspector shows what your nodes log. **Activity** has a **Log** row for each entry, in the tick it belongs to, and `devtools.logs` returns the last thousand entries of all the games with their game, node, tick and level:

```ts
const devtools = yield* DevTools.DevTools
const logs = yield* devtools.logs
```

- You need no logger for it, and the loggers of your program go on as before. A tick that a rollback ran again is in the log once, and the entries of a game stay after it ends.
- A room that `Room.open` opens under `DevTools.layer` is in the panel under its own name.
- A session that you step yourself is measured against the rate of its game, not against 60 ticks a second. `hz` still sets another one.
- A tool of your own can hear the logs too. Give `Inspect.Sources` a `logger`, and `Inspect.originOf` says which node an entry is from. `register` gets the name of the game as its second argument.
- What the nodes log while the panel reads a checkpoint or a recording goes nowhere.
