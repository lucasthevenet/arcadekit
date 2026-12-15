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

`yield* Story.make(scene, props)` checks outstanding actions, events and refusals automatically on successful scope exit. [The race tests](../../../../../../test/race.test.ts) cover two actions on the same tick, the exact cooldown boundary and 5,565 schedules with checkpoint restores. [The type tests](../../../../../../test/contract.ts) exercise the public declarations, including invalid programs that must keep failing compilation.
