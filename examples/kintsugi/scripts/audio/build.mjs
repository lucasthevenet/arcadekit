// Computes every sound of the game and writes public/audio: node scripts/audio/build.mjs [name ...]
// A name is the start of a file name, such as `duel` or `porcelain`. Needs ffmpeg with libmp3lame.
import { spawnSync } from "node:child_process"
import { mkdirSync } from "node:fs"
import { ambience } from "./ambience.mjs"
import { rate } from "./dsp.mjs"
import { duel } from "./duel.mjs"
import { effects } from "./effects.mjs"
import { title } from "./title.mjs"

const folder = new URL("../../public/audio/", import.meta.url).pathname
mkdirSync(folder, { recursive: true })
const only = process.argv.slice(2)

function encode(name, sound, quality) {
  const bytes = Buffer.alloc(sound.length * 8)
  for (let i = 0; i < sound.length; i++) {
    bytes.writeFloatLE(sound.left[i], i * 8)
    bytes.writeFloatLE(sound.right[i], i * 8 + 4)
  }
  // The LAME header tells a decoder how much padding to drop. Without it a loop would have a gap.
  const { status, stderr } = spawnSync(
    "ffmpeg",
    [
      "-y",
      "-v",
      "error",
      "-f",
      "f32le",
      "-ar",
      String(rate),
      "-ac",
      "2",
      "-i",
      "-",
      "-codec:a",
      "libmp3lame",
      "-q:a",
      String(quality),
      "-compression_level",
      "0",
      "-write_xing",
      "1",
      "-map_metadata",
      "-1",
      "-id3v2_version",
      "0",
      `${folder}${name}.mp3`
    ],
    { input: bytes, maxBuffer: 1 << 30 }
  )
  if (status) throw new Error(`ffmpeg: ${stderr}`)
}

for (const { name, quality, render } of [...effects, ...ambience, ...title, ...duel]) {
  if (only.length && !only.some(start => name.startsWith(start))) continue
  const began = performance.now()
  const sound = render()
  encode(name, sound, quality)
  console.log(name, `${(sound.length / rate).toFixed(2)} s, computed in ${Math.round(performance.now() - began)} ms`)
}
