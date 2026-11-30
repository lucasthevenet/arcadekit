---
"arcadekit": minor
---

A page plays sound with no app made: a title screen's music, and the clicks of its buttons. `yield* Sound.openPlayer` opens `Sound.Output` in the current scope and returns a player of the program's own, with the `play`, `music`, `volume` and `audible` of an app's `Sound.Player`, which plays at once, so a button's handler calls it. Under a page it plays through the page's audio, which the apps made under the page share, and holds it open until its scope closes: opened for the program's lifetime, it keeps the audio open from one app to the next, and its music plays on while runs come and go. Its buses are its own, and a sheet's pace doesn't apply to it. When its scope closes, it silences what it plays.

```ts
const main = Effect.gen(function* () {
  const sound = yield* Sound.openPlayer;
  const { click, theme } = yield* Sound.Clips(Menu);
  sound.music("score", theme);
  button.onclick = () => sound.play(click);
  yield* Driver.run(game, { hz: 60 });
}).pipe(Effect.scoped);
```

The page's sound played after it was let go says that what opened it, an app or `Sound.openPlayer`, was closed. Nothing else changes.
