---
"arcadekit": minor
---

A run that `Driver.start` hands back can be set aside, for a program that plays a match in a second run and comes back to its own game after it. A run set aside runs no tick, no input stage and no frame stage, so only the run that plays draws on the canvas. `bringBack` brings it back where it stood: its app was open all along, with what its plugins' layers acquired, its frame stage's time and the fields no save holds, and no tick is owed for the time away.

```ts
Effect.gen(function* () {
  const own = yield* Driver.start(FreePlay, { hz: 60 });
  yield* own.setAside;
  const match = yield* Driver.start(Match, { hz: 60 });
  // The match ends.
  yield* match.stop;
  yield* own.bringBack;
});
```

A run set aside still listens to its devices, and drops what they said while it was aside. It is silent: its music stops when it is set aside, and plays again from the top of the track when it comes back, even after the match played on the same channel. `run.aside` says whether it is set aside.

Nothing breaks.
