import { Context, Effect, type Layer } from "effect"
import type { KeyValueStore } from "effect/persistence"
import { Browser, Input, Scene, Session } from "../../api/index.ts"
import { Race } from "../race/contract.ts"
import { RaceLogic, RaceView } from "../race/race.ts"
import { TitleLogic, TitleView } from "../title/title.ts"
import { App } from "./contract.ts"

export class Desktop extends Context.Service<Desktop, {
  readonly screenshot: Effect.Effect<void>
  readonly quit: Effect.Effect<void>
}>()("harbor-rush/Desktop") {}

export const AppLogic = App.logic({
  uses: [Scene.optional(Race)],
  children: ({ model }) => ({
    title: model._tag === "Title" && Scene.child(TitleLogic, { props: { lastWinner: model.lastWinner } }),
    race: model._tag === "Race" && (model.room === null
      ? Session.local(RaceLogic, { key: model.run, props: { laps: 3 }, seats: model.seats })
      : Session.online(RaceLogic, { key: model.run, props: { laps: 3 }, room: model.room }))
  }),
  init: () => ({ _tag: "Title", lastWinner: null }),
  press: { screenshot: $ => $.run(Desktop.use(desktop => desktop.screenshot)) },
  update: {
    NewRace: ($, { seats, room }) => $.set({ _tag: "Race", run: $.tick, seats, room }),
    ToTitle: $ => $.set({ _tag: "Title", lastWinner: null }),
    Quit: $ => $.run(Desktop.use(desktop => desktop.quit))
  },
  on: { Race: { RaceOver: ($, { winner }) => $.set({ _tag: "Title", lastWinner: winner }) } }
})

export const AppView = Browser.scene(AppLogic).make({
  view: h => h.div(h.children.title(TitleView), h.children.race(RaceView))
})

/** Services left for the platform: the two the game names, the binding store, and nothing about scenes. */
export const main = (
  element: Element, platform: Layer.Layer<Desktop | Session.Transport | KeyValueStore.KeyValueStore>
) => Browser.run(AppView, element).pipe(
  Effect.provide(Input.layerBindings({ key: "harbor-rush/bindings" })),
  Effect.provide(platform)
) satisfies Effect.Effect<void>
