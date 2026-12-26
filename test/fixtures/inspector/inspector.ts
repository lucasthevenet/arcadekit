/**
 * The inspector over a running page: a sorter that holds one courier session and dispatches parcels into it.
 *
 * The sorter is a node of the page, so its keys and its counts belong to the machine. The parcels live in a session,
 * which has the clock, the checkpoint and the recording the panel exports. Open the panel to walk the nodes, read the
 * ECS world of the session, scrub the window, and export a checkpoint or the recording.
 */
import { Effect, Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Input, Node, Session } from "arcadekit"
import { Canvas, Browser } from "arcadekit/browser"
import { Inspector } from "arcadekit/inspector"
import { Couriers, CouriersGame, Orders, Packages } from "../couriers/couriers.ts"

/** One key per route. The page lists them. */
export const Pad = Input.actions("Sorter", {
  Local: Input.button([Input.key("Space")]),
  Express: Input.button([Input.key("Enter")]),
  Invalid: Input.button([Input.key("KeyX")])
})

/** A longer course gives eight seconds to inspect a parcel on the local route. */
export const distance = 480

export const CourierPanel = Canvas.node(Couriers, { size: [600, 228] }, (h, couriers) => Effect.gen(function*() {
  const rect = (key: string, x: number, y: number, width: number, height: number, fill: string) =>
    h.rect(key, { x, y, width, height, fill })
  const label = (key: string, x: number, y: number, value: string, fill: string) =>
    h.text(key, { x, y, value, font: "bold 14px monospace", fill })
  const nodes = [
    rect("surface", 0, 0, 600, 228, "#121a25"),
    label("title", 24, 31, "PARCEL SORTER", "#fafcff"),
    label("score", 444, 31, "DELIVERED  " + String(yield* couriers.delivered).padStart(3, "0"), "#72efc6")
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
  for (const { at, cargo, entity } of (yield* couriers.course).rows(Packages)) {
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
}))

export class Sorter extends Node.Service<Sorter>()("Sorter", {
  make: Effect.fnUntraced(function*() {
    const route = yield* Session.add("Route", Session.local(CouriersGame, { props: { distance } }))
    const sent = yield* Node.state(0), refused = yield* Node.state(0)
    const dispatch = (parcel: string, speed: number) => Node.press(Orders.Dispatch({ parcel, speed }))
    yield* Node.connect(Node.pressed(Pad.Local), () =>
      Effect.andThen(sent.update(n => n + 1), dispatch("local", 1)))
    yield* Node.connect(Node.pressed(Pad.Express), () =>
      Effect.andThen(sent.update(n => n + 1), dispatch("express", 2)))
    // The session refuses this one, and the Activity tab shows the InvalidSpeed it announces.
    yield* Node.connect(Node.pressed(Pad.Invalid), () =>
      Effect.andThen(refused.update(n => n + 1), dispatch("overspeed", 14)))
    return { route, sent: sent.get, refused: refused.get }
  })
}) {}

export const SorterView = Browser.node(Sorter, Effect.fnUntraced(function*(h, sorter) {
  return h.main.children(
    h.header("ARCADEKIT / INSPECTOR"),
    h.h1("Couriers"),
    h.session(sorter.route, CourierPanel, { label: "Courier routes. Press space to dispatch a parcel." }),
    h.ul.children(
      h.li(h.kbd("Space"), " Local"),
      h.li(h.kbd("Enter"), " Express"),
      h.li(h.kbd("X"), " Invalid speed")
    ),
    h.p.attrs({ id: "sent", role: "status" }).children(
      `${yield* sorter.sent} dispatched · ${yield* sorter.refused} refused`
    ),
    h.p(
      "Click the game to send parcels with the keyboard. Pause the inspector and open ",
      h.b("World"),
      " to find a parcel. Drag the timeline to trace its route, or open ",
      h.b("Activity"),
      " to see why a dispatch was refused."
    )
  )
}))

/** The page and the panel belong to one scope: interrupt the fiber and both go. */
export function play(element: HTMLElement) {
  return Effect.scoped(Effect.gen(function*() {
    const handle = yield* Browser.attach(SorterView, element, { actions: [Pad] })
    yield* Inspector.mount(handle, { open: true, maxTicks: 600 })
    yield* Browser.drive(handle, element)
  })).pipe(Effect.provide(Layer.provide(Input.layerBindings({ key: "sorter" }), KeyValueStore.layerMemory)))
}
