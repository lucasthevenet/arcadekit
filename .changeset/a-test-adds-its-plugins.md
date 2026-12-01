---
"arcadekit": minor
---

`Test.make` takes plugins the test adds to the game, such as one with a stand-in system of its own. They are installed after the game's plugins, so their systems run ahead of the game's own, and the game they make is checked as `App.define` checks one: a stand-in that watches what the game's own systems write doesn't compile.

```ts
const game = Test.make(Grimbonk, { plugins: [Striking] });
```

Nothing breaks.
