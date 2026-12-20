import { Effect } from "effect"
import { Input } from "arcadekit"
import { BrowserInput, Canvas } from "arcadekit/browser"
import { Multiplayer } from "arcadekit/multiplayer"
import { Dash, Race as Network } from "../examples/multiplayer/multiplayer.ts"
import { Race } from "../examples/race/race.ts"
import { Continue } from "../examples/relay/relay.ts"

const pair = Input.seats(["one", "two"], Input.layout({ move: Input.axis(), select: Input.button() }))
const controller = Input.controller(pair.layout, {
  bindings: pair.bindings({
    one: { move: Input.gamepadAxis("LeftX"), select: Input.gamepad("South") },
    two: { move: Input.gamepadAxis("LeftX", 1), select: Input.gamepad("South", 1) }
  })
})
const state = controller.sample().input
const x: number = pair.read(state, "one").move
const pressed: boolean = state["two.select"]
void [x, pressed]
// @ts-expect-error seats are a closed set
pair.read(state, "three")
// @ts-expect-error bindings must match the seat layout
pair.bindings({ two: { move: Input.key("Space") } })
// @ts-expect-error a button requires a digital signal
Input.controller(pair.layout, { bindings: { "one.select": Input.wheel() } })
// @ts-expect-error unknown names cannot expand a layout
Input.controller(pair.layout, { bindings: { "one.typo": Input.pointer("x") } })
// @ts-expect-error a chord requires buttons
Input.chord(Input.mouse(), Input.pointer("x"))
// @ts-expect-error gamepad axes and buttons have different standard names
Input.gamepad("LeftX")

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
