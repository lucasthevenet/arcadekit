// Usage: node bench/shot.mjs out.png "s=300&v=24&tuck=1&gap=12" [width] [height] [film frames]
// Several moments with | between them come out of one load, as out.png, out.2.png, out.3.png and so on. Moments of
// another course may follow, and each change of course takes as long as a load.
// Options: course s u v vu steer tuck slide side carve strain sway fallen finished, the same with `rival.` in front
// (the rival shows with gap=metres), props=[...],
// cause=edge|car|rock|rider for a fall, fallen=-0.2 to ride on for so long before it, halt=9 to make the cars brake then,
// cars=[{"id":1,"s":330,"u":-1.88,"v":14,"direction":-1,"paint":0,"brake":0}],
// eye=2,1,-3&target=0,.7,0&fov=.7 to look from somewhere else (metres to the player's right, up, ahead; radians),
// warm=frames drawn before the picture, share=resolution share, fps, hide=plants,sea,... to leave parts out.
import { execFileSync } from "node:child_process"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { open } from "./open.mjs"

const [out = "shot.png", query = "", width = "960", height = "540", film = "0"] = process.argv.slice(2)
const [first, ...more] = query.split("|")
const frames = Number(film)

await open(first, [Number(width), Number(height)], async page => {
  if (frames) {
    const folder = mkdtempSync(join(tmpdir(), "film-"))
    for (let i = 0; i < frames; i++) {
      await page.evaluate(time => window.bench.draw(time), i / 60)
      await page.screenshot({ path: join(folder, `${String(i).padStart(4, "0")}.png`) })
    }
    const input = ["-framerate", "60", "-i", join(folder, "%04d.png")]
    execFileSync("ffmpeg", ["-y", "-loglevel", "error", ...input, "-pix_fmt", "yuv420p", out])
    rmSync(folder, { recursive: true })
  } else await page.screenshot({ path: out })
  for (const [i, moment] of more.entries()) {
    await page.evaluate(options => window.bench.show(options), moment)
    await page.screenshot({ path: out.replace(/(\.\w+)$/, `.${i + 2}$1`) })
  }
})
