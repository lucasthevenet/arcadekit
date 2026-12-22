import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import { Scene, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { App } from "./app-contract.ts"
import { Race } from "./race.ts"
import { RaceLogic } from "./race.ts"
import { TitleLogic, TitleView } from "./title.ts"
import { RaceView } from "./views.ts"

/** The one service the game leaves to the platform, besides the binding store. */
export class Desktop extends Context.Service<Desktop, {
  readonly screenshot: Effect.Effect<void>
  readonly quit: Effect.Effect<void>
}>()("harbor-rush/Desktop") {}

export const AppLogic = App.logic({
  uses: [Scene.optional(Race)],
  children: ({ model }) => ({
    title: model._tag === "Title" && Scene.child(TitleLogic, { props: { lastWinner: model.lastWinner } }),
    race: model._tag === "Race" &&
      Session.local(RaceLogic, { key: model.run, props: { laps: 3 }, seats: model.seats })
  }),
  init: () => ({ _tag: "Title" as const, lastWinner: null }),
  press: { screenshot: $ => $.run(Desktop.use(desktop => desktop.screenshot)) },
  update: {
    NewRace: ($, { seats }) => $.set({ _tag: "Race", run: $.tick, seats, room: null }),
    ToTitle: $ => $.set({ _tag: "Title", lastWinner: null }),
    Quit: $ => $.run(Desktop.use(desktop => desktop.quit))
  },
  on: { Race: { RaceOver: ($, { winner }) => $.set({ _tag: "Title", lastWinner: winner }) } }
})

export const AppView = Browser.scene(AppLogic).make({
  view: h => h.div.attrs({ class: "app" }).children(h.children.title(TitleView), h.children.race(RaceView))
})
