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

A run set aside still listens to its devices, and drops what they said while it was aside. When it comes back, the game holds what the devices hold then, with no press and no release: the input stage reports that with `unseen`, which `Input.Report` now takes. A run set aside is silent: every channel it plays stops when it is set aside. From its first frame back, its music plays what the game asks for then, from the top of the track, even after the match played on the same channel. An app's player, and `Sound.openPlayer`'s, now silences only the channels it told last, when it is closed or set aside: a run brought back before the match stops plays on when the match stops, and one set aside after the match played on their channel leaves the match's music playing. `run.aside` says whether it is set aside, and a run that has stopped isn't.

Nothing breaks in a game's code. `unseen` widens `Input.Report`. A build from before this change reads a report that carries it and ignores `unseen`, so a recording made with one diverges there.
