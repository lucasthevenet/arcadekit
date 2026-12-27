import { Asset } from "arcadekit/assets"

export const clips = Asset.bundle("ion-rush", {
  signal: Asset.sound("./signal.mp3"),
  rush: Asset.sound("./rush.mp3"),
  impact: Asset.sound("./impact.mp3"),
  turbine: Asset.sound("./turbine.mp3"),
  menu: Asset.sound("./menu.mp3"),
  music: Asset.sound("./music.mp3")
})
