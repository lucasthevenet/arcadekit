// Throwaway spike, round 4: Wind Relay with the layer as the only boundary. One view per scene, of one kind.
import { Effect, Schema } from "effect"
import { UiSchema } from "effect/ui"
import { Boost, Race } from "../../examples/race/race.ts"
import { Back, Begin, Leave, Lobby, Pause, PauseRun, Results, Resume, WindRelay } from "./relay-scenes.ts"
import { Browser, Html, Pixi } from "./arcade-stage.ts"

const { on, rect, circle, text } = Pixi
const key = <M>(code: string, message: M) => (event: { readonly code: string }) => event.code === code ? message : undefined

const LobbyView = Pixi.view(Lobby).make({
  draw: () => on("lobby", { keydown: key("Enter", new Begin()) },
    text("title", { x: 24, y: 34, value: "Wind Relay", fontSize: 32, fontWeight: "bold" }),
    text("start", { x: 24, y: 102, value: "Enter to run", fontSize: 16, fill: 0x7cedcf }))
})

const RaceView = Pixi.view(Race).make({
  draw: (h, model) => on("race", { keydown: key("Space", new Boost()) },
    rect("track", { x: 24, y: 78, width: 432, height: 4, fill: 0x527692 }),
    circle("runner", { x: 24 + h.lerp(m => m.distance) * 4.32, y: 80, radius: 9, fill: 0x7cedcf }),
    text("boost", { x: 24, y: 26, value: `Space to boost  ·  ${model.charges} left`, fontSize: 16, fontWeight: "bold" }))
})

const PauseMenu = Html.view(Pause).make({
  view: h => h.section.class("menu").children(
    h.h2("Paused"),
    h.button.on("click", new Resume()).children("Continue"),
    h.button.on("click", new Leave()).children("Quit to lobby"))
})

const ResultsMenu = Html.view(Results).make({
  view: h => h.section.class("menu").children(
    h.h2(`Finished in ${h.props.ticks} ticks`),
    h.button.on("click", new Back()).children("Back to lobby"))
})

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
      .value(draft).on("input", ({ value }) => ChatMessage.Edited({ value })))
})

const SURFACE = { x: 0, y: 0, width: 480, height: 160, fill: 0x102a43 }
const HINT = { x: 24, y: 120, value: "P to pause", fontSize: 14, fill: 0xc1d6e8 }

/** The root. Pixi layers draw under Html layers. The hint that says "P to pause" is the binding for P. */
export const RelayView = Browser.stage(WindRelay).make({
  size: [480, 160], label: "Wind Relay",
  layers: (h, model) => [
    Pixi.layer("game", rect("surface", SURFACE), h.children.lobby(LobbyView), h.children.race(RaceView)),
    Pixi.layer("hud", model._tag === "Racing" && !model.paused &&
      on("hint", { keydown: key("KeyP", new PauseRun()) }, text("hint", HINT))),
    Html.layer("chat", model._tag === "Racing" && Chat(h, {})),
    Html.modal("menu", h.children.pause(PauseMenu), h.children.results(ResultsMenu))]
})

const app = document.getElementById("app")
if (app) Effect.runFork(Effect.scoped(Browser.play(RelayView, {}, app)))
