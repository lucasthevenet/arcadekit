import { Command, Session } from "../../api/index.ts"
import { Schema } from "effect"
import { Race } from "../race/contract.ts"
import { RaceLogic } from "../race/logic.ts"
import { Title, TitleLogic } from "../title/title.ts"
import { Game } from "./contract.ts"

export class Screenshot extends Command.Service<Screenshot>()("harbor/Screenshot", { args: {}, success: Schema.Void }) {}
export class Exit extends Command.Service<Exit>()("harbor/Exit", { args: {}, success: Schema.Void }) {}

export const GameLogic = Game.logic({
  uses: [Title.optional, Race.optional],
  init: () => ({ route: "title" }),
  children: ({ model, props }) => [
    model.route === "title" && TitleLogic.of(),
    model.route === "race" && RaceLogic.of({ laps: 3 }, {
      session: props.room === null ? undefined : Session.join(RaceLogic, { room: props.room })
    })
  ],
  press: { screenshot: $ => $.run(Screenshot.make({})) },
  update: { Leave: $ => $.set({ route: "title" }) },
  on: {
    Title: { NewRace: $ => $.set({ route: "race" }), Quit: $ => $.run(Exit.make({})) },
    Race: { RaceOver: $ => $.set({ route: "title" }), Ended: $ => $.set({ route: "title" }) }
  }
})
