---
"arcadekit": minor
---

A sound of a cue sheet can be paced, so a horde's hits, hundreds a second, are heard as hits and not as one roar. `Sound.sheet(name, { hit: { file: "/hit.wav", minGap: 0.05, maxVoices: 4, rateJitter: 0.08, volumeJitter: 0.15 } })` starts `hit` at most once every 0.05 s of the frames' time and at most 4 at once, and draws each start's rate and volume evenly from 8% and 15% either side of what was asked. A play that the gap or the cap refuses is dropped, and nothing playing is cut short. The jitter is drawn from the frame stage's `Random`, so it changes nothing in the game and repeats from the same seed. A sound given as a URL or a clip plays as before.

What breaks:

- A `Sound.Speaker` of a game's own is given a third argument to `play`, `ended`, which it calls once the cue has stopped, or at once for a cue it doesn't start. A speaker that never calls it plays a sound with `maxVoices` that many times, and no more.
- `Sound.Recorder` has `end()`, which ends every cue it plays. Its cues play until then, so a test of a sound with `maxVoices` calls it to let the sound start again.
- `Audio.ContextLike`'s buffer source has `onended`, which a page's audio sets on each cue.
