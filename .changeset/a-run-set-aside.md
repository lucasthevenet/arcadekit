---
"arcadekit": minor
---

A run that `Driver.start` hands back can be set aside, for a program that plays a match in a second run and comes back to its own game after it. A run set aside is a run whose display the program hides, as a hidden tab hides it: `setAside` hides it, `bringBack` shows it again, unless the tab hides it still, and `aside` says whether it is set aside. Only the run that plays draws on the canvas, and the run set aside comes back where it stood, with what its plugins' layers acquired, its frame stage's time and the fields no save holds.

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

Each run plays on a display of its own, made from the one provided, and an app's plugins and systems read `Driver.Display` as that display. Everything that reacts to a run set aside reacts to a hidden display, so a hidden tab gets the same, and does some of it differently from before:

- While its display is hidden, an app runs no input stage, whoever asks: `app.input()` and a rebind of `Input.settingsOf` read nothing.
- Shown again, its first sample reports what the devices hold, with no press and no release. A tab shown again no longer replays what the player did while it was hidden: a key pressed then and still held is held, and never pressed, a key let go then is up, and never released, a tap then is nothing, and the game's input systems issue no action for any of them.
- `Input.Report` takes `unseen`, the buttons that went up or down where the game didn't see them, which the input stage reports then. No game's code stops compiling. A build from before this change accepts a report that carries `unseen` and ignores it, so a recording made with this build diverges at that report when a build from before replays it.
- `Sound.Speaker` takes `asleep`, optional: whether it sleeps now, as a page's audio does while the page is hidden. As an app's display hides, its player leaves a speaker asleep as it is, so the music of a hidden page goes on where it was when the page shows, as before. A speaker awake, or one without `asleep` such as `Sound.makeRecorder()`'s, is told to silence the app's music, which plays again from the top of the track from its first frame back, but for a track it played once. A test that hides a display by hand under a recorder sees that now.
- `Sound.layer` and `Audio.layerSound` hand each app and player that opens them a speaker of their own, and drop a silence one of them tells a channel another told something since. An app closed after a player of the program's own took its channel back leaves that player's music playing, where before it silenced it.
- A plugin that reads `Driver.Display` in its layer or its systems reads the display of the loop that plays its app, where before it read the one provided. An app no loop plays reads one that is never hidden, whose frames are those of the display provided, and watches none.
