/** One page for each measurement of `prove.ts`, chosen by the query. Every page starts with a browser that is locked. */
import { Three } from "@arcadekit/three"
import { Effect, Layer } from "effect"
import { Input, Node } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Browser } from "arcadekit/browser"
import { Audio } from "../nodes/audio.ts"
import { Game, Menu, Pad } from "../nodes/cases.ts"
import { Game as BankGame } from "../bank/cases.ts"
import { recorded } from "./recorder.ts"

const app = document.getElementById("app")!, tape = await recorded()
const proof = { tape, heat: 0, paused: false, tasks: [] as Effect.Effect<unknown>[], shoot: () => {}, ends: [] as string[], locked: [] as string[] }
Object.assign(globalThis, { proof })

const noise = Asset.sound("/noise.wav"), shot = Asset.sound("/shot.wav")
const calm = Asset.sound("/calm.wav"), inverse = Asset.sound("/inverse.wav")

/** Two sounds that are on, one on each side, and one that is played three times before the first click. */
class Unlock extends Node.Service<Unlock>()("Unlock", {
  make: Effect.gen(function*() {
    yield* Audio.Sound.add("Left", { sound: noise, pan: -1, playing: true })
    yield* Audio.Sound.add("Right", { sound: noise, pan: 1, playing: true })
    const once = yield* Audio.Sound.add("Shot", { sound: shot })
    yield* Node.connect(once.ended, end => Effect.sync(() => void proof.ends.push(end)))
    proof.shoot = () => void proof.tasks.push(once.play())
    yield* Node.process(Effect.suspend(() => Effect.all(proof.tasks.splice(0))))
  })
}) {}

/** The second layer is the first one upside down, so together they are silent unless they are a sample apart. */
class Step extends Node.Service<Step>()("Step", {
  make: Effect.gen(function*() {
    const heat = Effect.sync(() => proof.heat)
    yield* Audio.Sound.add("Music", {
      playing: true, paused: Effect.sync(() => proof.paused),
      sound: Audio.layers({
        calm: { clip: calm, gain: Effect.map(heat, heat => 1 - heat) }, chase: { clip: inverse, gain: heat }
      })
    })
  })
}) {}

/** The guide turns its layers over 700 ms when something is on or off. */
class Heat extends Node.Service<Heat>()("Heat", {
  make: Audio.Sound.add("Music", {
    playing: true, glide: "700 millis",
    sound: Audio.layers({ chase: { clip: calm, gain: Effect.sync(() => proof.heat === 1 ? 1 : 0) } })
  })
}) {}

const keys = [Input.bind(Pad, { Boost: [Input.key("Space")] }), Input.bind(Menu, { Pause: [Input.key("KeyP")] })] as const
const services = Layer.mergeAll(
  Three.layer, Input.layer(...keys), Layer.provideMerge(Audio.layer({ context: tape.context }), Asset.layer())
)
const show = (view: Browser.Root<any>) => Effect.runFork(Browser.run(view, app).pipe(
  Effect.scoped, Effect.provide(services), Effect.tapCause(cause => Effect.sync(() => console.error(cause))), Effect.orDie
) as Effect.Effect<never>)

/** What a page does that starts its sounds by itself, as the first listing of any Web Audio guide has it. */
async function naive() {
  const { context } = tape, buffer = await context.decodeAudioData(await (await fetch("/shot.wav")).arrayBuffer())
  proof.shoot = () => {
    const source = context.createBufferSource()
    source.buffer = buffer
    source.connect(context.destination)
    source.start()
  }
  document.addEventListener("click", () => void context.resume())
}

const page = new URLSearchParams(location.search).get("page")
switch (page) {
  case "unlock": show(Browser.node(Unlock, h => h.p("Click me"))); break
  case "naive": await naive(); break
  case "step": show(Browser.node(Step, h => h.p("Click me"))); break
  case "heat": show(Browser.node(Heat, h => h.p("Click me"))); break
  case "game": show(Browser.node(Game, Effect.fn(function*(h, game) { return h.p(`Phase ${yield* game.phase}`) }))); break
  case "bank": show(Browser.node(BankGame, Effect.fn(function*(h, game) { return h.p(`Phase ${yield* game.phase}`) }))); break
  default: throw new TypeError(`No page ${page}`)
}

// A script that the test runs in the page counts as a gesture, so the page does by itself what comes before the click.
for (let shots = 0; shots < 3; shots++) {
  await new Promise(resolve => setTimeout(resolve, 150))
  proof.shoot()
}
await new Promise(resolve => setTimeout(resolve, 150))
proof.locked.push(tape.context.state, `${tape.left.length} samples played`, `activated: ${navigator.userActivation.hasBeenActive}`, ...proof.ends)
console.log("Ready")
