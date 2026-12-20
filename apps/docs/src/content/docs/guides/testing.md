---
title: "Test a scene"
topics: [testing]
---

```ts
import { Story } from "arcadekit/testing"

Story.start(Rink, {})
  .step(30, { steer: 1 })
  .at(30)
  .expect({ x: 220 })
  .done()
```

`yield* Story.make(scene, props)` checks outstanding messages and events automatically on successful scope exit. [The race tests](../../../../../../test/race.test.ts) cover two messages on the same tick, the exact cooldown boundary and 5,565 schedules with checkpoint restores. [The type tests](../../../../../../test/contract.ts) exercise the public declarations, including invalid programs that must keep failing compilation.

Use `TestDevices.make(layout, profiles, { players: 2 })` to exercise both seats with the production bindings. Call `rig.frames()` once per tick. For a mounted host, provide `TestDevices.layer` and send `TestDevices.tap("Space")` in the test scope. See [device tests](/guides/advanced/) for timed key and gamepad changes.
