import { Effect } from "effect"
import { BrowserHost, Canvas } from "arcadekit/browser"
import { Inspector } from "arcadekit/inspector"
import { deliveryRoute, Dispatch, Packages } from "../../test/legacy-couriers.ts"

const local = new Dispatch({ parcel: "local", speed: 1 })
const express = new Dispatch({ parcel: "express", speed: 2 })
const invalid = new Dispatch({ parcel: "overspeed", speed: 14 })

// A longer course gives us eight seconds to inspect a parcel on the local route.
export const Route = deliveryRoute(480)
const screen = Canvas.scene(Route).make({
  size: [600, 228],
  profiles: [{ name: "Controls", onPress: { Space: local, Enter: express, KeyX: invalid } }],
  view(h, model) {
    const rect = (key: string, x: number, y: number, width: number, height: number, fill: string) =>
      h.rect(key, { x, y, width, height, fill })
    const label = (key: string, x: number, y: number, value: string, fill: string) =>
      h.text(key, { x, y, value, font: "bold 14px monospace", fill })
    const nodes = [
      rect("surface", 0, 0, 600, 228, "#121a25"),
      label("title", 24, 31, "PARCEL SORTER", "#fafcff"),
      label("score", 444, 31, "DELIVERED  " + String(model.delivered).padStart(3, "0"), "#72efc6")
    ]
    for (const [i, name] of ["LOCAL", "EXPRESS"].entries()) {
      const y = 82 + i * 84
      const color = i ? "#ffbd6d" : "#73c5ff"
      nodes.push(
        label(name, 24, y - 20, name, color),
        rect(name + "-belt", 24, y - 6, 552, 36, "#222f40"),
        rect(name + "-line", 538, y - 10, 4, 44, color)
      )
      for (let j = 0; j < 16; j++) nodes.push(rect(name + j, 36 + j * 32, y + 11, 15, 2, "#40536a"))
    }
    for (const { at, cargo, entity } of h.world.rows(Packages)) {
      const key = "parcel-" + entity.index
      const x = 36 + at.x
      const fast = cargo.parcel === "express"
      const y = fast ? 166 : 82
      nodes.push(
        rect(key + "-shadow", x, y + 4, 31, 24, "#0d141c"),
        rect(key, x, y, 31, 24, fast ? "#ffbd6d" : "#73c5ff"),
        rect(key + "-tape", x + 12, y, 7, 8, "#fff6da"),
        rect(key + "-label", x + 4, y + 15, 10, 4, "#1f3249")
      )
    }
    return nodes
  }
})

/** Both the inspector and the browser game belong to this one scope. */
export function play(canvas: HTMLCanvasElement) {
  return Effect.scoped(Effect.gen(function*() {
    const game = yield* BrowserHost.mountEffect(screen, {}, canvas)
    yield* Inspector.mount(game, { open: true, maxTicks: 600 })
    yield* game.send(local)
    yield* game.send(express)
    canvas.focus()
    yield* game.awaitExit
  }))
}
