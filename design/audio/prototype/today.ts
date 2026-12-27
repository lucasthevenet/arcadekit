/** Measures the problems of `arcadekit/audio` as it is today. Run it with `node design/audio/prototype/today.ts`. */
import { Effect, Layer } from "effect"
import { chromium } from "playwright"
import { Asset } from "arcadekit/assets"
import { Audio } from "arcadekit/audio"
import { chromiumPath } from "../../../packages/arcadekit/test/chromium.ts"

const clip = Asset.sound("https://game.example/song.ogg")
const assets = Asset.layer({ fetch: async () => new Response(new Uint8Array(8)) })
const run = <A, E>(settings: Parameters<typeof Audio.silent>[0], effect: Effect.Effect<A, E, Audio.Mixer | Asset.Store>) => Effect.runPromise(
  Effect.exit(effect).pipe(Effect.provide(Layer.merge(Audio.silent(settings), assets)))
)

// 1. A bus with a typing error in its name.
const typo = await run({}, Effect.scoped(Effect.gen(function*() {
  yield* Audio.play(clip, { bus: "musik", loop: true })
  yield* Audio.bus("music").mute(true)
  return Object.entries((yield* Audio.stats).buses).map(([name, level]) => `${name} ${JSON.stringify(level)}`)
})))
console.log("1. play on \"musik\", mute \"music\":", typo._tag === "Success" ? typo.value.join(", ") : String(typo.cause))

// 2. Music that starts before the player has done something.
const locked = await run({ suspended: true }, Effect.scoped(Effect.gen(function*() {
  const music = yield* Audio.music
  yield* music.transition(clip)
})))
console.log("2. music.transition while locked:", locked._tag, locked._tag === "Failure" ? JSON.stringify(locked.cause).slice(0, 160) : "")

// 3. A sound that crosses the listener in the plane, one meter at a time.
const browser = await chromium.launch({ executablePath: chromiumPath }), page = await browser.newPage()
const sides = await page.evaluate(async () => {
  const measure = async (x: number) => {
    const ctx = new OfflineAudioContext(2, 4800, 48_000), source = ctx.createConstantSource(), panner = ctx.createPanner()
    panner.positionX.value = x
    source.connect(panner).connect(ctx.destination)
    source.start()
    const tape = await ctx.startRendering()
    return [x, tape.getChannelData(0)[4000]!.toFixed(2), tape.getChannelData(1)[4000]!.toFixed(2)]
  }
  return Promise.all([-3, -0.1, 0, 0.1, 3].map(measure))
})
console.log("3. x, left, right of a PannerNode at z = 0:", sides.map(side => side.join(" ")).join(" | "))
await browser.close()
