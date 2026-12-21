// Throwaway spike, round 3: Wind Relay as shape C. Pixi views draw the game; HTML screens hold the menus and chat.
import { Effect, Schema } from "effect"
import { UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import type { Scene } from "arcadekit"
import { Boost, Race } from "../../examples/race/race.ts"
import { Continue, Lobby, PauseRun, ReturnHome, Start, WindRelay } from "../../examples/relay/relay.ts"
import * as Pixi from "./arcade-view.ts"
import * as Browser from "./arcade-screen.ts"

const SIZE = [480, 160] as const
type Msg = Scene.Intent<typeof WindRelay["spec"]>
const key = <M>(code: string, message: M) => (event: { readonly code: string }) => event.code === code ? message : undefined

const { stage, layer, container, on, rect, circle, text } = Pixi

// Canvas views: pure drawings of one scene each.

const LobbyView = Pixi.view(Lobby).make({
  draw: () => container("lobby",
    text("title", { x: 24, y: 34, value: "Wind Relay", fontSize: 32, fontWeight: "bold" }),
    text("start", { x: 24, y: 102, value: "Enter to run", fontSize: 16, fill: 0x7cedcf })
  )
})

const RaceView = Pixi.view(Race).make({
  draw: (h, model) => on("race", { keydown: key("Space", new Boost()) },
    rect("track", { x: 24, y: 78, width: 432, height: 4, fill: 0x527692 }),
    circle("runner", { x: 24 + h.lerp(m => m.distance) * 4.32, y: 80, radius: 9, fill: 0x7cedcf }),
    text("boost", { x: 24, y: 26, value: `Space to boost  ·  ${model.charges} left`, fontSize: 16, fontWeight: "bold" })
  )
})

export const RelayView = Pixi.view(WindRelay).make({
  size: SIZE,
  draw: (h, model) => {
    // A placement wrapped with its parent-level key. Both vanish with the child.
    const bind = <R>(name: string, child: Pixi.Node<Msg, R> | null, code: string, message: Msg) =>
      child && on(name, { keydown: key(code, message) }, child)
    return stage("stage",
      layer("game",
        rect("surface", { x: 0, y: 0, width: SIZE[0], height: SIZE[1], fill: 0x102a43 }),
        bind("lobby", h.children.lobby(LobbyView), "Enter", new Start({ runId: "practice" })),
        bind("race", h.children.race(RaceView), "KeyP", new PauseRun())
      ),
      layer("hud",
        model._tag === "Racing" && !model.paused &&
          text("pause", { x: 24, y: 120, value: "P to pause", fontSize: 14, fill: 0xc1d6e8 })
      )
    )
  }
})

// HTML: all of Effect UI. The chat keeps its own Model; the menus send WindRelay's messages.

const ChatMessage = UiSchema.TaggedEnum({ Edited: { value: Schema.String }, Sent: {} })
const Chat = Html.component({
  name: "Chat",
  model: Schema.Struct({ draft: Schema.String, lines: Schema.Array(Schema.String) }),
  message: ChatMessage
}).make({
  init: () => ({ draft: "", lines: [] }),
  update: ($, message) => message._tag === "Edited" ? { ...$.model, draft: message.value }
    : $.model.draft === "" ? $.model : { draft: "", lines: [...$.model.lines, $.model.draft].slice(-3) },
  view: (h, { draft, lines }) => h.form.class("chat").on("submit", ChatMessage.Sent()).children(
    h.ul(lines.map((line, i) => h.li.key(String(i)).children(line))),
    h.input.attrs({ "aria-label": "Chat", placeholder: "Say something", autocomplete: "off" })
      .value(draft).on("input", ({ value }) => ChatMessage.Edited({ value }))
  )
})

const PauseMenu = (h: Html.H<Msg>) => h.section.class("menu").children(
  h.h2("Paused"),
  h.button.on("click", new Continue()).children("Continue"),
  h.button.on("click", new ReturnHome()).children("Quit to lobby")
)

const ResultsMenu = (h: Html.H<Msg>, ticks: number) => h.section.class("menu").children(
  h.h2(`Finished in ${ticks} ticks`),
  h.button.on("click", new ReturnHome()).children("Back to lobby")
)

/** The seam: the canvas view, then HTML overlays stacked over it in order. */
export const RelayScreen = Browser.screen(WindRelay).make({
  view: (h, model) => h.viewport(RelayView, { label: "Wind Relay", scale: 2 },
    model._tag === "Racing" && Browser.overlay(Chat(h, {})),
    h.children.pause.active && Browser.modal("Paused", PauseMenu(h)),
    model._tag === "Results" && Browser.modal("Results", ResultsMenu(h, model.ticks))
  )
})

const app = document.getElementById("app")
if (app) Effect.runFork(Effect.scoped(Browser.play(RelayScreen, {}, app)))
