---
"arcadekit": minor
---

An `Audio.Sound` says where it is as the player hears it, with the delay of the speakers taken off. Draw notes, subtitles and mouths with it, and judge a press by what was heard when the key went down:

```ts
const song = yield* Audio.Sound.add("Song", { clip })
yield* Draw2D.Rect.add("Note", { y: Effect.map(song.position(), at => (at - note) * 400), x: 0, width: 40, height: 10 })
yield* Node.connect(Seat.anyone.pressed(Guitar.Strum), ({ ago }) => Effect.flatMap(song.position(ago), judge))
```

- `heard(ago)` of `WebAudio.Device` says the same for audio nodes of your own, as a second of its `context`.
- `Audio.silent({ latency: "50 millis" })` is a device whose speakers are late, for a test.

[Follow a song or a voice](https://arcadekit.dev/guides/audio/#follow-a-song-or-a-voice) shows how.
