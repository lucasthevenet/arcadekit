/**
 * The inspector over a kernel tree: a local page that selects one courier session and dispatches parcels into it.
 *
 * The page is a local scene, so its keys and its buttons belong to the machine; the parcels live in a session, which
 * has the clock, the checkpoint and the recording the panel exports. Open the panel to walk the tree, read the ECS
 * world of the session's node, scrub the window, and export a checkpoint or the recording.
 */
import { Effect, Layer, Schema } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Actions, Scene, Session } from "arcadekit"
import { Canvas, Screen } from "arcadekit/browser"
import { Inspect } from "arcadekit/inspector"
import { Couriers, CouriersLogic, Dispatch, Packages } from "../couriers/couriers.ts"

/** One key per route. The page lists them; the keys reach the seat that owns the page. */
export const Pad = Actions.actions("sorter", {
  local: Actions.button([Actions.key("Space")]),
  express: Actions.button([Actions.key("Enter")]),
  invalid: Actions.button([Actions.key("KeyX")])
})

/** A longer course gives eight seconds to inspect a parcel on the local route. */
export const distance = 480

const Sorter = Scene.local({
  name: "Sorter",
  model: Schema.Struct({ sent: Schema.Int, refused: Schema.Int }),
  input: Pad,
  shares: ({ model }) => model
})

export const CourierPanel = Canvas.scene(CouriersLogic).make({
  size: [600, 228],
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

const RouteStage = Screen.scene(CouriersLogic).make({
  view: h => h.viewport(CourierPanel, { label: "Courier routes. Press space to dispatch a parcel." })
})

const SorterLogic = Sorter.logic({
  uses: [Scene.optional(Couriers)],
  children: () => ({ route: Session.local(CouriersLogic, { props: { distance }, seats: 1 }) }),
  init: () => ({ sent: 0, refused: 0 }),
  press: {
    local: $ => $.evolve({ sent: n => n + 1 }).send(Couriers, new Dispatch({ parcel: "local", speed: 1 })),
    express: $ => $.evolve({ sent: n => n + 1 }).send(Couriers, new Dispatch({ parcel: "express", speed: 2 })),
    // The session refuses this one, which is what the Activity tab shows as an InvalidSpeed event.
    invalid: $ => $.evolve({ refused: n => n + 1 }).send(Couriers, new Dispatch({ parcel: "overspeed", speed: 14 }))
  }
})

export const SorterView = Screen.scene(SorterLogic).make({
  view: (h, model) =>
    h.main.children(
      h.header("ARCADEKIT / INSPECTOR"),
      h.h1("Couriers"),
      h.children.route(RouteStage),
      h.ul.children(
        h.li(h.kbd("Space"), " Local"),
        h.li(h.kbd("Enter"), " Express"),
        h.li(h.kbd("X"), " Invalid speed")
      ),
      h.p.attrs({ id: "sent", role: "status" }).children(
        `${model.sent} dispatched · ${model.refused} refused`
      ),
      h.p(
        "Click the game to send parcels with the keyboard. Pause the inspector and open ",
        h.b("World"),
        " to find a parcel. Drag the timeline to trace its route, or open ",
        h.b("Activity"),
        " to see why a dispatch was refused."
      )
    )
})

/** The page and the panel belong to one scope: interrupt the fiber and both go. */
export function play(element: HTMLElement) {
  return Effect.scoped(Effect.gen(function*() {
    const handle = yield* Screen.attach(SorterView, element, { actions: [Pad] })
    yield* Inspect.mount(handle, { open: true, maxTicks: 600 })
    yield* Screen.drive(handle, element)
  })).pipe(Effect.provide(Layer.provide(Actions.layerBindings({ key: "sorter" }), KeyValueStore.layerMemory)))
}
