import { Schema } from "effect"
import { Browser, Input, Player, Scene, Story, type Event } from "../api/index.ts"
import { Boat, Drive, LapCompleted } from "./boat/contract.ts"
import { InventoryView, Use } from "./boat/inventory.ts"
import { BoatView } from "./boat/view.ts"
import { BoatLogic } from "./boat/logic.ts"
import { Countdown, CountdownLogic, Go } from "./countdown/countdown.ts"
import { Course, Finish } from "./course/contract.ts"
import { CourseLogic } from "./course/logic.ts"
import { Pause } from "./pause/pause.ts"
import { Race } from "./race/contract.ts"
import { RaceLogic } from "./race/logic.ts"
import { RaceView } from "./race/view.ts"
import { ScoreboardLogic } from "./scoreboard/scoreboard.ts"
import { SettingsView } from "./settings/settings.ts"
import { TitleLogic } from "./title/title.ts"

declare const ana: Player.Id
const Buddy = Scene.define({ name: "Buddy" })
const Sticker = Scene.define({ name: "Sticker", local: true })
const init = () => ({ started: false })

// 1. Sending a message the scene does not accept.
// @ts-expect-error
Buddy.logic({ uses: [Course], step: $ => $.send(Course, new LapCompleted({ lap: 1 })) })

// 2. Reading a scene that is not in `uses`.
// @ts-expect-error
Buddy.logic({ uses: [Course], step: $ => { $.read(Boat.at(ana)); return $.model } })

// 3. A simulation that names a scene nobody inside it declares.
// @ts-expect-error
Race.logic({ init, children: ({ players }) => [players.map(p => BoatLogic.of(p, { lane: 0 })), ScoreboardLogic.of()] })

// 4. Requiring a scene that is only sometimes there. `Countdown.optional` is the honest form.
// @ts-expect-error
Race.logic({ init, uses: [Countdown], children: ({ model }) => [!model.started && CountdownLogic.of()] })

// 5. Listening for an event the scene never emits.
// @ts-expect-error
Buddy.logic({ uses: [Boat], on: { Boat: { Go: ($: { readonly model: {} }) => $.model } } })

// 6. A simulation that depends on presentation state.
// @ts-expect-error
Buddy.logic({ uses: [Pause] })

// 7. Presentation submitting a message only the simulation may send.
// @ts-expect-error
Sticker.logic({ uses: [Course], step: $ => $.send(Course, new Finish({ player: ana })) })

// 8. Binding a button to an axis.
// @ts-expect-error
Input.controls("Bad", { steer: Input.axis([Input.key("Space")]) })

// 9. Handling a press of an axis.
// @ts-expect-error
Boat.logic({ init: () => { throw 0 }, press: { steer: ($: { readonly model: Scene.Model<typeof Boat.spec> }) => $.model } })

// 10. Placing a view of a scene this logic does not declare.
// @ts-expect-error
Browser.scene(RaceLogic).make({ view: h => h.place(InventoryView) })

// 11. Starting a simulation scene from a view.
// @ts-expect-error
Browser.scene(RaceLogic).make({ view: h => h.place(BoatView.of(ana, { lane: 9 })) })

// 12. Declaring in the view what the logic already declares.
// @ts-expect-error
Browser.scene(TitleLogic).make({ view: h => h.place(SettingsView.of()) })

// 13. A view changing state.
// @ts-expect-error
Browser.scene(CountdownLogic).make({ view: (h, model) => { model.left = 0; return h.el("p") } })

// 14. A view of a simulation submitting something other than a player message.
// @ts-expect-error
Browser.scene(CourseLogic).make({ view: h => h.el("button").on("click", new Finish({ player: ana })) })

// 15. Mounting a view whose local scenes need an ancestor that is not there.
// @ts-expect-error
Browser.run(RaceView, { laps: 3 }, document.body)

// 16. Addressing an instance with something that is not its key.
// @ts-expect-error
Boat.at("ana")

// 17. Feeding a control a value of the wrong kind.
declare const story: Story.Story
// @ts-expect-error
story.hold(Drive.steer, true, ana)

// 18. Accepting a message without handling it.
// @ts-expect-error
Course.logic({ init: () => ({ laps: 1, buoys: [], home: [] }) })

export const unused: readonly [Event.Any, typeof Use, typeof Schema.Int] = [Go, Use, Schema.Int]
