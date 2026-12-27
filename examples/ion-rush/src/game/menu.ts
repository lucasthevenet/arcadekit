import { Input, Mode, Node, Seat } from "arcadekit"
import { Effect } from "effect"

export const Menu = Input.actions("Menu", {
  Confirm: Input.button([Input.key("Enter"), Input.pad("South")]),
  Pause: Input.button([Input.key("Escape"), Input.key("KeyP"), Input.pad("Start")]),
  Controls: Input.button([Input.key("KeyC"), Input.pad("West")]),
  Restart: Input.button([Input.key("KeyR"), Input.pad("North")]),
  Leave: Input.button([Input.pad("Select")]),
  Sound: Input.button([Input.key("KeyM")]),
  Fullscreen: Input.button()
})

// The controls, for a menu to show in front of itself. While they are open they take the buttons of that menu.
export class Help extends Node.Service<Help>()("Help", {
  make: Effect.gen(function* () {
    const panel = yield* Mode.make<{ Closed: void; Open: void }>()("Panel", "Closed", panel => ({
      Closed: Node.connect(Seat.anyone.pressed(Menu.Controls), () => panel.go("Open")),
      Open: Effect.gen(function* () {
        yield* Seat.anyone.capture([Menu.Confirm, Menu.Pause, Menu.Restart])
        for (const action of [Menu.Controls, Menu.Confirm, Menu.Pause]) {
          yield* Node.connect(Seat.anyone.pressed(action), () => panel.go("Closed"))
        }
      })
    }))
    return { open: Effect.map(panel.now, now => now === "Open") }
  })
}) {}
