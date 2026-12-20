import type { Effect } from "effect"
import { Input } from "arcadekit"
import { Canvas } from "arcadekit/browser"
import { Drop, marbles, pegDrop, pegs, scale, scores } from "../../examples/profiling/profiling.ts"

const accents = ["#74aaff", "#a699fc", "#63ddcd", "#ffd669", "#63ddcd", "#a699fc", "#74aaff"]
const width = 560, height = 420

/** Cache the static artwork. Moving bodies are still rendered by the Canvas adapter on every frame. */
export function backdrop() {
  const image = document.createElement("canvas")
  image.width = width * 2
  image.height = height * 2
  const ctx = image.getContext("2d")!
  ctx.scale(2, 2)
  const sky = ctx.createRadialGradient(280, 195, 35, 280, 145, 320)
  sky.addColorStop(0, "#1b3446")
  sky.addColorStop(1, "#102030")
  ctx.fillStyle = sky
  ctx.fillRect(0, 0, width, height)
  ctx.fillStyle = "#bcdcff20"
  for (let x = 5; x < width; x += 10) {
    for (let y = 5; y < height; y += 10) ctx.fillRect(x, y, 1, 1)
  }
  for (const { x, y } of pegs) {
    ctx.save()
    ctx.translate(x * scale, y * scale)
    for (const [r, offset, color] of [
      [8, 2, "#0a1829"], [6, 0, "#52677b"], [5, 0, "#95acc2"], [4.5, -1, "#dfebff"], [2, -2, "#ffffff"]
    ] as const) {
      ctx.beginPath()
      ctx.arc(0, offset, r, 0, Math.PI * 2)
      ctx.fillStyle = color
      ctx.fill()
    }
    ctx.restore()
  }
  ctx.textAlign = "center"
  ctx.font = "bold 17px monospace"
  for (const [i, value] of scores.entries()) {
    const x = i * 80, color = accents[i]!
    const glow = ctx.createLinearGradient(0, 360, 0, 418)
    glow.addColorStop(0, color + "00")
    glow.addColorStop(1, color + "42")
    ctx.fillStyle = glow
    ctx.fillRect(x + 3, 360, 74, 58)
    ctx.fillStyle = color
    ctx.fillRect(x + 3, 416, 74, 4)
    ctx.fillText(String(value), x + 40, 400)
    ctx.beginPath()
    ctx.roundRect(x + 15, 14, 50, 8, 4)
    ctx.fillStyle = "#081520"
    ctx.fill()
    ctx.fillStyle = color
    ctx.fillRect(x + 22, 16, 36, 2)
    if (i) {
      ctx.fillStyle = "#596c7e"
      ctx.fillRect(x - 2, 362, 4, 58)
    }
  }
  return image
}

const release = (bin: number) => new Drop({ x: (bin + .5) * 1.6, burst: false })

export function board(scene: Effect.Success<typeof pegDrop>, image: HTMLCanvasElement) {
  return Canvas.configure({ pixelRatio: 2 }).scene(scene).make({
    size: [width, height],
    profiles: [{
      name: "Controls",
      onPress: { Space: release(3) },
      triggers: [...scores.map((_, i) => Input.press(
        Input.touch({ x: i / 7, width: 1 / 7, y: 0, height: 1 }), release(i)
      )), Input.press(Input.mouse(), release(3))]
    }],
    view(h) {
      const nodes = [h.image("board", { image, x: 0, y: 0, width, height })]
      for (const { entity, pose } of h.world.rows(marbles)) {
        const x = pose.x * scale, y = pose.y * scale
        const key = String(entity.index)
        const color = ["#69efd2", "#ffad6a", "#ffe572"][entity.index % 3]!
        nodes.push(
          h.circle("halo" + key, { x, y, radius: 15, fill: color + "21" }),
          h.circle("ball" + key, { x, y, radius: 8.5, fill: color }),
          h.circle("glint" + key, { x: x - 2.5, y: y - 3, radius: 2.5, fill: "#ffffffcc" })
        )
      }
      return nodes
    }
  })
}
