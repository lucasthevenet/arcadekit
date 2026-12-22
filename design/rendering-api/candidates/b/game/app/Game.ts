import { Context, type Effect, Schema } from "effect"
import { Browser, Driver, Scene } from "../../api/index.ts"
import { PauseLive, PauseScreen } from "../pause/Pause.ts"
import { RaceLive } from "../race/Race.ts"
import { RaceScreen } from "../race/RaceView.ts"
import { TitleLive, TitleScreen } from "../title/Title.ts"
import { System } from "./System.ts"

export class Camera extends Context.Service<Camera, { readonly snap: Effect.Effect<void> }>()("harbor/Camera") {}

export class Game extends Scene.Local<Game>()("Game", {
  model: { route: Schema.Literals(["title", "local", "online"]), paused: Schema.Boolean }
}) {}

export const GameLive = Game.compose({
  uses: [Scene.many(System), Camera],
  children: ({ model: { route, paused }, roster: seats }) => ({
    title: route === "title" && Scene.child(TitleLive),
    race: route !== "title" && Scene.simulate(RaceLive, {
      props: { laps: 3 },
      driver: route === "online" ? Driver.rollback({ room: "harbor", seats }) : Driver.local({ seats, paused })
    }),
    pause: paused && Scene.child(PauseLive)
  })
}).logic({
  init: () => ({ route: "title", paused: false }),
  on: {
    System: {
      pause: $ => $.model.route === "title" ? $.model : $.evolve({ paused: paused => !paused }),
      screenshot: $ => $.run(Camera.use(camera => camera.snap))
    },
    Title: { RaceRequested: ($, { online }) => $.evolve({ route: online ? "online" : "local" }) },
    Pause: {
      Resumed: $ => $.evolve({ paused: false }),
      Abandoned: $ => $.set({ route: "title", paused: false })
    },
    Race: {
      RaceOver: $ => $.set({ route: "title", paused: false }),
      Ended: $ => $.set({ route: "title", paused: false })
    }
  }
})

export const GameScreen = Browser.view(GameLive, h =>
  h.div.children(h.place(TitleScreen), h.place(RaceScreen), h.place(PauseScreen)))
