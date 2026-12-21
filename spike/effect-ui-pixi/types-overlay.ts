// Throwaway spike, round 3: compile-time proof of the two kinds. `tsc` passes only if every @ts-expect-error line errors.
// Each directive sits on the line before the one expression that must fail. Run `node types-overlay.mjs` to print the errors.
import { Schema } from "effect"
import { UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"
import { Race } from "../../examples/race/race.ts"
import { Continue, Pause, WindRelay } from "../../examples/relay/relay.ts"
import * as Pixi from "./arcade-view.ts"
import * as Browser from "./arcade-screen.ts"

const RaceView = Pixi.view(Race).make({ draw: () => Pixi.rect("track", { width: 432, height: 4, fill: 0x527692 }) })
const RelayView = Pixi.view(WindRelay).make({ size: [480, 160], draw: h => Pixi.layer("game", h.children.race(RaceView)) })
const PauseScreen = Browser.screen(Pause).make({ view: h => h.p("Paused") })
const Note = Html.component({ name: "Note", model: Schema.Struct({}), message: UiSchema.TaggedEnum({ Read: {} }) })
  .make({ init: () => ({}), update: $ => $.model, view: h => h.p("note") })
declare const html: Html.H<never>

// Controls: each kind in its own place compiles.
export const Fits = [
  Browser.screen(WindRelay).make({
    view: h => h.viewport(RelayView, {},
      Browser.overlay(Note(h, {})),
      Browser.modal("Paused", h.children.pause(PauseScreen)))
  }),
  Pixi.view(WindRelay).make({ draw: h => Pixi.layer("game", h.children.race(RaceView), Pixi.text("hint", { value: "P to pause" })) })
]

// 1. An HTML screen can't go in a Pixi layer, and neither can any other HTML.
export const ScreenInLayer = [
  Pixi.view(WindRelay).make({
    draw: h => Pixi.layer("menu",
      // @ts-expect-error A child screen where a child view goes.
      h.children.pause(PauseScreen))
  }),
  Pixi.layer("menu",
    // @ts-expect-error An Effect UI component.
    Note(html, {})),
  Pixi.layer("menu",
    // @ts-expect-error An HTML element.
    html.button("Continue")),
  Pixi.layer("menu",
    // @ts-expect-error An overlay belongs to a viewport.
    Browser.overlay(html.p("hud")))
]

// 2. A Pixi view can't go inside an HTML element. The viewport is the only way in.
export const ViewInHtml = [
  Browser.screen(WindRelay).make({
    view: h => h.div(
      // @ts-expect-error A child view where a child screen goes.
      h.children.race(RaceView))
  }),
  html.div(
    // @ts-expect-error The view itself.
    RelayView),
  html.div(
    // @ts-expect-error Its drawing.
    Pixi.rect("dim", { width: 480, height: 160, fill: 0 })),
  html.div(
    // @ts-expect-error Its Effect UI component is not part of its type.
    RelayView.component),
  Browser.overlay(
    // @ts-expect-error Overlays hold HTML only.
    Pixi.text("hint", { value: "P to pause" }))
]

// 3. The viewport takes a sized view of the screen's own scene, never a screen.
export const ViewportTakes = Browser.screen(WindRelay).make({
  view: h => h.div(
    // @ts-expect-error A view with no size.
    h.viewport(Pixi.view(WindRelay).make({ draw: () => null }), {}),
    // @ts-expect-error Another scene's view.
    h.viewport(Pixi.view(Race).make({ size: [480, 160], draw: () => null }), {}),
    // @ts-expect-error A screen.
    h.viewport(PauseScreen, {})
  )
})

// 4. Why the menus live in WindRelay's screen: a child screen sends only its own scene's messages.
export const ChildSends = Browser.screen(Pause).make({
  view: h => h.button.on("click",
    // @ts-expect-error Continue is WindRelay's message, not Pause's.
    new Continue()).children("Continue")
})
