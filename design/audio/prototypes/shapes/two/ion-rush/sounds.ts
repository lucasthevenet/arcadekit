import { Asset } from "arcadekit/assets"
import { Audio } from "arcadekit/audio"

export const clips = Asset.bundle("ion-rush", {
  signal: Asset.sound("./signal.mp3"),
  rush: Asset.sound("./rush.mp3"),
  impact: Asset.sound("./impact.mp3"),
  turbine: Asset.sound("./turbine.mp3"),
  music: Asset.sound("./music.mp3")
})

export const Cues = Audio.sheet({
  signal: { clip: clips.signal, gain: 3 },
  rush: { clip: clips.rush, gain: 0.8 },
  impact: { clip: clips.impact, gain: 1.2 }
})
export const Engine = Audio.sheet({ turbine: { clip: clips.turbine, loop: true, gain: 0.63 } })
export const Soundtrack = Audio.sheet({ music: { clip: clips.music, loop: true, gain: 0.26 } })
