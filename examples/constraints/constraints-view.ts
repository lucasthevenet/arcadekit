import { Effect, Fiber, Layer, Schema } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Input, Message, Scene, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Rapier2D } from "@arcadekit/rapier/2d"
import { bellWalk, direction, Hike, pin, Steer } from "./constraints.ts"

class Restart extends Message.make("Restart") {}
class Hold extends Message.make("Hold", { input: { by: direction } }) {}
const Page = Input.actions("trail", { restart: Input.button([Input.key("KeyR")]) })
const Trail = Scene.local({
  name: "Trail",
  // The button the page holds down, which the hiker hears about as a message.
  model: Schema.Struct({ run: Schema.Int, by: direction }),
  messages: [Restart, Hold], input: { restart: Page.restart, walk: Hike.walk }
})
const arrow = { "-1": "←", "1": "→" }

const play = Effect.gen(function*() {
  const { BellWalk, BellWalkLogic } = yield* bellWalk
  const again = (m: { readonly run: number }) => ({ run: m.run + 1, by: 0 as const })
  const TrailLogic = Trail.logic({
    uses: [Scene.optional(BellWalk)],
    // A new walk is a new session of the same mountain.
    children: ({ model }) => ({ walk: Session.local(BellWalkLogic, { key: String(model.run) }) }),
    init: () => ({ run: 0, by: 0 }),
    update: {
      Restart: $ => $.set(again($.model)),
      Hold: ($, { by }) => $.evolve({ by }).send(BellWalk, new Steer({ by }))
    },
    press: { restart: $ => $.set(again($.model)) }
  })

  /** The hiker and the bell move. The rest of the mountain is art the page defines once. */
  const TrailView = Browser.scene(TrailLogic).make({
    view(h, model) {
      const trail = h.get(BellWalk)
      if (trail === undefined) return h.p("Preparing the trail…")
      const { hero, bell, rings } = trail
      const walk = h.actions.walk || model.by
      const hold = (id: string, by: -1 | 1, label: string) =>
        h.button.attrs({ id, "aria-label": label })
          .on("pointerdown", new Hold({ by }), { capturePointer: true })
          .on("pointerup", new Hold({ by: 0 })).on("pointercancel", new Hold({ by: 0 })).children(arrow[by])
      return h.main(
        h.header(h.h1("Bell Walk"), h.button.attr("id", "reset").on("click", new Restart()).children("↻ Restart")),
        h.section(
          h.svg.attrs({
            viewBox: "0 0 1000 480", role: "img",
            "aria-label": "A little hiker on a mountain trail with two steps and a brass bell"
          }).children(
            h.use.attr("href", "#mountain"),
            h.g.attrs({
              id: "bell",
              transform: `rotate(${-bell.angle * 180 / Math.PI} ${100 * pin.x} ${410 - 100 * pin.y})`
            }).children(h.use.attr("href", "#brass")),
            h.use.attr("href", "#ledges"),
            h.g.attrs({
              id: "hero", stroke: "#381e35", "stroke-width": "5", "stroke-linejoin": "round",
              transform: `translate(${100 * hero.x} ${410 - 100 * hero.y}) scale(${walk < 0 ? -1 : 1} 1)`
            }).class(walk !== 0 && h.tick % 20 < 10 && "stride").children(
              h.rect.class("shoe").attrs({ x: "-18", y: "25", width: "14", height: "17", rx: "5", fill: "#cb7041" }),
              h.use.attr("href", "#hiker")
            )
          ),
          h.div(
            h.span.attrs({ id: "note", role: "status" }).children(
              rings ? "Bell rung! Walk back to catch its return swing." : "Climb both steps and ring the bell."),
            h.b("Rings ", h.span.attr("id", "rings").children(String(rings)))
          )
        ),
        h.footer(h.p("Hold ← or → to walk"), hold("left", -1, "Walk left"), hold("right", 1, "Walk right"))
      )
    }
  })

  return yield* Browser.run(TrailView, document.getElementById("game")!, {
    actions: [Hike, Page], swallow: ["ArrowLeft", "ArrowRight"]
  })
}).pipe(Effect.provide([
  Rapier2D.layer({ substeps: 2 }),
  Layer.provide(Input.layerBindings({ key: "constraints" }), KeyValueStore.layerMemory)
]))

const fiber = Effect.runFork(Effect.scoped(play))
window.addEventListener("pagehide", () => Effect.runFork(Fiber.interrupt(fiber)), { once: true })
