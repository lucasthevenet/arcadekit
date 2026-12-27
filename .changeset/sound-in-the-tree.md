---
"arcadekit": minor
---

Sound is a part of the page. A node says what is heard, as it says what is seen, and nothing has to hold a voice, move it or stop it.

```ts
const music = Audio.bus("music", { gain: 0.6 }), effects = Audio.bus("effects", { maxVoices: 12 })

yield* Audio.Sound.add("Music", { clip: Sounds.drive, loop: true, bus: music, fade: "1 second" })
yield* Audio.cue(match.heard(Boosted), Sounds.boost, { bus: effects })
```

- `Audio.Sound` is for what goes on. It is heard while its node is there, so two modes with a track each crossfade. `playing`, `gain`, `rate`, `lowpass` and `pan` can follow the state of the page.
- `Audio.cue` is for what happens. It plays a clip each time a signal is told, and takes only signals that no rollback takes back.
- `from: Audio.point2D()` and `Audio.point3D()` let a sound come from where its node is. The camera hears, or a node with `Audio.ears2D` or `Audio.ears3D`.
- `Audio.bus` declares a bus as a constant, with a compressor, a reverb, a filter and sends to other buses. `Audio.mix` changes one for as long as a node is there, such as a pause menu that muffles the music.
- `Audio.inStep` keeps the layers of one piece of music on the same sample, also one that comes later.
- `WebAudio.layer` unlocks the device with the first gesture and stands still while the page is hidden. Time stands still for a sound until then, so music is heard from its first sample.
- `Audio.silent` goes by the ticks of the page, so a test hears the same every time.

**Breaking:** `Audio.play`, `Audio.stream` with options, `Audio.music`, `Audio.playTogether`, `Audio.listener`, `Audio.duck`, `Audio.snapshot`, `Audio.unlock`, `Audio.suspend`, `Audio.make`, `WebAudio.make`, `WebAudio.unlockOn` and `WebAudio.pauseWhileHidden` are gone, and so are buses by name. [Migration](https://arcadekit.dev/guides/migration/#sound) lists each old name beside its replacement.
