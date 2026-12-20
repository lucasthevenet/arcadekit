import { Effect } from "effect"
import { Input } from "arcadekit"
import { BrowserHost, BrowserInput, Canvas } from "arcadekit/browser"
import { Multiplayer } from "arcadekit/multiplayer"
import { Dash, Race as Network } from "../examples/multiplayer/multiplayer.ts"
import { Boost, Race } from "../examples/race/race.ts"
import { Continue, Pause, PauseRun, WindRelay } from "../examples/relay/relay.ts"
import { RelayScreen } from "../examples/relay/relay-canvas.ts"
import { Screen } from "../examples/rink/rink.ts"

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
  triggers: [Input.press(Input.touch(), new Continue())],
  view: () => []
})

declare const canvas: HTMLCanvasElement
Effect.gen(function*() {
  const host = yield* BrowserHost.mountEffect(Screen, {}, canvas)
  yield* host.input.rebind({ bindings: { steer: Input.pointer("x") } })
  // @ts-expect-error steer needs a signed axis
  yield* host.input.rebind({ bindings: { steer: Input.mouse() } })
  // @ts-expect-error no missing fields can be invented by a context
  yield* host.input.context({ bindings: { move: Input.pointer("y") } })
  const stage = yield* BrowserHost.mountEffect(RelayScreen, {}, canvas)
  yield* stage.input(Race).context({
    triggers: [Input.press(Input.gamepad("South"), new Boost())]
  })
  yield* stage.input(WindRelay).context({
    triggers: [Input.press(Input.key("Escape"), new PauseRun())]
  })
  // @ts-expect-error cannot send race messages to Pause
  yield* stage.input(Pause).rebind({ onPress: { Space: new Boost() } })
  // @ts-expect-error the scene must be registered
  stage.input(Screen.scene)
  const reader = yield* BrowserInput.open(canvas, Network.input, {
    bindings: { move: Input.pointer("x") },
    triggers: [Input.press(Input.any(Input.mouse(), Input.touch()), new Dash())]
  })
  const client = yield* Multiplayer.client(Network, "mint", "")
  const { input, commands } = yield* reader.sample
  for (const command of commands) yield* client.player.send(command)
  yield* client.step(input)
  // @ts-expect-error the reader preserves literal command types
  yield* reader.context({ onPress: { KeyA: "walk" } })
})
