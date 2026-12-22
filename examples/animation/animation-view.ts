import { Effect, Fiber, Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Input } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Act, clock, deliveries, end, flight, LedgeLogic, Pip, Post, PostLogic, sheet, Wings } from "./animation.ts"

/** The puffin and the letter move. The rest of the ledge, and the atlas, are art the page defines once. */
const Stage = Browser.scene(PostLogic).make({
  view(h, { pip, last }) {
    const letter = Math.floor(h.tick / flight), at = h.tick % flight
    const waiting = h.tick > 0 && h.tick < end && Math.floor(last / flight) !== letter
    const poses = Pip.sample(pip)
    return h.svg.attrs({
      id: "stage", viewBox: "0 0 760 400", role: "img", "aria-label": "A puffin on a rocky ledge below the mail route"
    }).children(
      h.use.attr("href", "#ledge"),
      h.rect.attrs({
        id: "zone", x: "415", y: "76", width: "150", height: "84", rx: "28",
        "stroke-dasharray": "9 6", stroke: "#276076", "stroke-width": "4", fill: "#fffce854"
      }).class(waiting && Math.abs(at - 26) <= 7 && "ready"),
      // A letter glides from tick to tick, and the next one is a new element, so it never glides back.
      h.g.key("mail" + letter).attr("id", "mail")
        .style({ opacity: waiting ? "1" : "0", transform: `translate(${750 - at * 10}px, 118px)` })
        .children(h.use.attr("href", "#letter")),
      // A blend samples up to three clips, each its own window onto the atlas.
      ...[0, 1, 2].map(i => {
        const pose = poses[i]
        return h.svg.key("pose" + i).class("pose").attrs({
          x: "290", y: "82", width: "160", height: "240", overflow: "hidden",
          viewBox: sheet.frame(pose?.frame ?? 0).join(" ")
        }).style({ opacity: String(pose?.weight ?? 0) }).children(h.use.attr("href", "#atlas"))
      }),
      h.svgText.attrs({ id: "bonus", x: "360", y: "50", "font-size": "32", "font-weight": "900", fill: "#184b51" })
        .style({ opacity: last > 0 && h.tick - last < 18 ? "1" : "0" }).children("+1")
    )
  }
})

const LedgeView = Browser.scene(LedgeLogic).make({
  view(h, { run, flying }) {
    const score = h.get(Post) ?? 0
    const over = run > 0 && !flying
    return h.main(
      h.header(
        h.h1("Puffin Post"),
        h.b.attr("id", "info").children(
          over ? `Delivered ${score} of ${deliveries} letters` : `Mailbag   ${score} / ${deliveries}`)
      ),
      h.div.on("click", new Act()).children(h.children.post(Stage)),
      h.footer(
        h.p("Flap when a letter enters the striped zone.", h.br, h.small("Tap the scene or press Space.")),
        h.button.attr("id", "go").on("click", new Act()).children(flying ? "Flap" : over ? "Play again" : "Start")
      )
    )
  }
})

const bindings = Layer.provide(Input.layerBindings({ key: "animation" }), KeyValueStore.layerMemory)
const fiber = Effect.runFork(
  Effect.scoped(Browser.run(LedgeView, document.getElementById("game")!, { actions: [Wings], clock, swallow: ["Space"] }))
    .pipe(Effect.provide(bindings))
)
window.addEventListener("pagehide", () => Effect.runFork(Fiber.interrupt(fiber)), { once: true })
