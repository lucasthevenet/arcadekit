import { Effect } from "effect"
import { Input } from "arcadekit"
import { BrowserInput, Canvas } from "arcadekit/browser"
import { Multiplayer } from "arcadekit/multiplayer"
import { Dash, Race as Network } from "../examples/multiplayer/multiplayer.ts"
import { Race } from "../examples/race/race.ts"
import { Continue } from "../examples/relay/relay.ts"

const layout = Input.layout({ move: Input.axis(), select: Input.button() })
const profile = Input.profile(layout, {
  name: "Pad", bindings: { move: Input.padAxis("LeftX"), select: Input.pad("South") }
})
const controller = Input.controllers(layout, [
  Input.pair(profile, { seat: 0, gamepad: 0 }), Input.pair(profile, { seat: 1, gamepad: 1 })
], { players: 2 })
const state = controller.sample()
const x: number = state[0]!.input.move
const pressed: boolean = state[1]!.input.select
void [x, pressed]
// @ts-expect-error use pair to select a physical device
Input.pad("South", 1)
// @ts-expect-error bindings must match the layout
Input.rebind(profile, { move: Input.key("Space") })
// @ts-expect-error a button requires a digital signal
Input.controller(layout, { bindings: { select: Input.wheel() } })
// @ts-expect-error unknown names cannot expand a layout
Input.controller(layout, { bindings: { typo: Input.pointer("x") } })
// @ts-expect-error a chord requires buttons
Input.chord(Input.mouse(), Input.pointer("x"))
// @ts-expect-error gamepad axes and buttons have different standard names
Input.pad("LeftX")

Canvas.scene(Race).make({
  size: [1, 1],
  // @ts-expect-error only registered messages
  profiles: [{ name: "Keys", triggers: [Input.press(Input.touch(), new Continue())] }],
  view: () => []
})

const canvas = document.createElement("canvas")
Effect.gen(function*() {
  const reader = yield* BrowserInput.open(canvas, Network.input, [
    Input.profile(Network.input, {
      name: "Network", bindings: { move: Input.pointer("x") },
      triggers: [Input.press(Input.any(Input.mouse(), Input.touch()), new Dash())]
    })
  ])
  const client = yield* Multiplayer.client(Network, "mint", "")
  const { input, commands } = yield* reader.sample
  for (const command of commands) yield* client.player.send(command)
  yield* client.step(input)
  // @ts-expect-error the reader preserves literal command types
  const wrong: "walk" = commands[0]!
  void wrong
})
