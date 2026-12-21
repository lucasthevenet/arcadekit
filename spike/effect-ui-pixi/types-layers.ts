// Throwaway spike, round 4: compile-time proof that the layer is the boundary. `tsc` passes only if every
// directive below meets an error. Each directive sits on the line before the one expression that must fail.
// Run `node types-layers.mjs` to print the errors.
import { Schema } from "effect"
import { UiSchema } from "effect/ui"
import { Race } from "../../examples/race/race.ts"
import { Begin, Continue, Lobby, Pause, Results, Resume, Start, WindRelay } from "./relay-scenes.ts"
import { Browser, Html, Pixi } from "./arcade-stage.ts"

const { on, rect, text } = Pixi
const size = [480, 160] as const
const LobbyView = Pixi.view(Lobby).make({ draw: () => on("lobby", { keydown: e => e.code === "Enter" ? new Begin() : undefined }) })
const RaceView = Pixi.view(Race).make({ draw: () => rect("track", { width: 432, height: 4, fill: 0x527692 }) })
const PauseMenu = Html.view(Pause).make({ view: h => h.button.on("click", new Resume()).children("Continue") })
const ResultsMenu = Html.view(Results).make({ view: h => h.p(`${h.props.ticks} ticks`) })
const Note = Html.component({ name: "Note", model: Schema.Struct({}), message: UiSchema.TaggedEnum({ Read: {} }) })
  .make({ init: () => ({}), update: $ => $.model, view: h => h.p("note") })

// Controls: each kind in its own layer compiles.
export const Fits = Browser.stage(WindRelay).make({
  size,
  layers: (h, model) => [
    Pixi.layer("game", rect("surface", { width: 480, height: 160, fill: 0 }), h.children.lobby(LobbyView), h.children.race(RaceView)),
    Pixi.layer("hud", model._tag === "Racing" && text("hint", { value: "P to pause" })),
    Html.layer("chat", Note(h, {}), h.p("inline markup")),
    Html.modal("menu", h.children.pause(PauseMenu), h.children.results(ResultsMenu))]
})

// 1. Content goes only in a layer of its own kind.
export const WrongLayer = Browser.stage(WindRelay).make({
  size,
  layers: h => [
    Pixi.layer("game",
      // @ts-expect-error An Html view in a Pixi layer.
      h.children.pause(PauseMenu)),
    Pixi.layer("hud",
      // @ts-expect-error An HTML element in a Pixi layer.
      h.p("P to pause")),
    Pixi.layer("hud",
      // @ts-expect-error An Effect UI component in a Pixi layer.
      Note(h, {})),
    Html.layer("chat",
      // @ts-expect-error A Pixi view in an Html layer.
      h.children.race(RaceView)),
    Html.modal("menu",
      // @ts-expect-error A Pixi node in an Html layer.
      rect("dim", { width: 480, height: 160, fill: 0 }))]
})

// 2. Pixi layers draw under Html layers.
export const Order = Browser.stage(WindRelay).make({
  size,
  layers: h => [
    Pixi.layer("game", h.children.race(RaceView)),
    Html.layer("chat", Note(h, {})),
    // @ts-expect-error A Pixi layer after an Html layer.
    Pixi.layer("hud", text("hint", { value: "P to pause" }))]
})

// 3. The stage holds layers, not loose nodes.
export const Loose = Browser.stage(WindRelay).make({
  size,
  layers: () => [
    // @ts-expect-error A Pixi node outside a layer.
    rect("surface", { width: 480, height: 160, fill: 0 })]
})

// 4. A child view is bound to its own scene.
export const WrongScene = Browser.stage(WindRelay).make({
  size,
  layers: h => [
    Pixi.layer("game",
      // @ts-expect-error The lobby's view placed as the race.
      h.children.race(LobbyView)),
    Html.modal("menu",
      // @ts-expect-error The results menu placed as the pause menu.
      h.children.pause(ResultsMenu))]
})

// 5. A child view sends only its own scene's messages. Its parent maps them with Scene.child's onEmit.
export const ChildSends = [
  Html.view(Pause).make({
    view: h => h.button.on("click",
      // @ts-expect-error Continue is WindRelay's message, not Pause's.
      new Continue()).children("Continue")
  }),
  Pixi.view(Lobby).make({
    // @ts-expect-error Start is WindRelay's message, not Lobby's.
    draw: () => on("lobby", { keydown: () => new Start({ runId: "practice" }) })
  })
]

// The stage sends only WindRelay's messages, whatever the layer.
export const StageSends = Browser.stage(WindRelay).make({
  size,
  layers: h => [
    // @ts-expect-error Begin is Lobby's message, sent from a Pixi layer.
    Pixi.layer("hud", on("start", { keydown: () => new Begin() })),
    // @ts-expect-error Resume is Pause's message, sent from an Html layer.
    Html.layer("menu", h.button.on("click", new Resume()).children("Continue"))]
})

// 6. A child view has one kind. Html markup isn't on a Pixi view's `h`, and an Html view places only Html views.
export const OneKind = [
  Pixi.view(Race).make({
    // @ts-expect-error A Pixi view has no Html tags.
    draw: h => h.p("Race")
  }),
  Html.view(WindRelay).make({
    view: h => h.div(
      // @ts-expect-error A Pixi view inside an Html view.
      h.children.race(RaceView))
  })
]
