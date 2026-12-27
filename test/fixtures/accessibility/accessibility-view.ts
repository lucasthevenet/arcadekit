import { Effect, Fiber, Layer, Schema, Stream } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Component, Mount } from "effect/ui"
import { Input, Node, Seat } from "arcadekit"
import { Accessibility, Captions, Focus, Haptics } from "arcadekit/accessibility"
import { Browser } from "arcadekit/browser"
import { notes, play, words } from "./accessibility.ts"

const colors = { low: "#ffb489", mid: "#ffe087", high: "#9be0cd" }
const pitches = { low: 330, mid: 440, high: 660 }
const options = ["captions", "quiet", "large", "contrast", "vibration", "sound"] as const
/** How long a caption stays, in ticks. */
const reading = 96

const Controls = Input.actions("Bells", {
  Ring: Input.choice({ note: Schema.Literals(notes) }),
  Reset: Input.button(),
  Speak: Input.choice({ locale: Schema.String }),
  Prefer: Input.choice({ option: Schema.Literals(options), on: Schema.Boolean }),
  // The keyboard already moves between the bells. A controller does the same through these.
  Left: Input.button([Input.pad("Left")]),
  Right: Input.button([Input.pad("Right")]),
  Up: Input.button([Input.pad("Up")]),
  Down: Input.button([Input.pad("Down")]),
  Activate: Input.button([Input.pad("South")])
})
const direction = Schema.Literals(["left", "right", "up", "down", "first", "activate"])

/** Arrow keys walk the bells inside this element, and every new move asked for walks them too. */
const Bells = Mount.make("Bells", { args: { turn: Schema.Int, to: direction } }, (node: HTMLElement, _args, changes) =>
  Effect.gen(function*() {
    const group = yield* Focus.group(node)
    yield* Stream.runForEach(changes, ({ turn, to }) => Effect.sync(() => {
      // The stream opens with the arguments of the first render, which nobody asked for.
      if (turn > 0 && node.ownerDocument.hasFocus()) group.move(to)
    }))
  }).pipe(Effect.as(Component.noop)))

/** What the garden is given from outside the tree. */
interface Outside {
  readonly page: Effect.Success<ReturnType<typeof Accessibility.mount>>
  readonly tone: (note: typeof notes[number]) => void
}

class Garden extends Node.Service<Garden>()("Garden", {
  make: Effect.fnUntraced(function*({ page, tone }: Outside) {
    const score = yield* Node.state(0)
    const locale = yield* Node.state("en")
    const prefer = yield* Node.state<Readonly<Record<typeof options[number], boolean>>>({
      captions: true, quiet: page.read().reducedMotion, large: false, contrast: page.read().highContrast,
      vibration: false, sound: true
    })
    /** What the last bell said, on the ticks this garden has counted. */
    const captions = yield* Node.state(Captions.track([]))
    const time = yield* Node.state(0)
    yield* Node.process(time.update(n => n + 1))
    /** The last move asked of the bells' focus group. */
    const move = yield* Node.state<{ readonly turn: number; readonly to: typeof direction.Type }>({ turn: 0, to: "first" })
    const walk = (to: typeof direction.Type) => move.update(({ turn }) => ({ turn: turn + 1, to }))

    yield* Node.connect(Seat.anyone.pressed(Controls.Ring), Effect.fnUntraced(function*({ data: { note } }) {
      const { text } = words(yield* locale.get)
      yield* score.update(at => play(at, note))
      const name = text("caption", { note: text(note) })
      const caption = (yield* score.get) === 0 ? name + " · " + text("miss") : name
      const now = yield* time.get
      yield* captions.set(Captions.track([{ text: caption, start: now, end: now + reading }]))
      if ((yield* prefer.get).sound) tone(note)
      void Haptics.pulse({ enabled: page.read().haptics, duration: 45 })
      page.announce(caption)
    }))
    yield* Node.connect(Seat.anyone.pressed(Controls.Reset), Effect.fnUntraced(function*() {
      yield* score.set(0)
      yield* captions.set(Captions.track([]))
      yield* walk("first")
    }))
    yield* Node.connect(Seat.anyone.pressed(Controls.Speak), Effect.fnUntraced(function*({ data }) {
      yield* locale.set(data.locale)
      yield* captions.set(Captions.track([]))
      page.update({ locale: words(data.locale).locale })
    }))
    yield* Node.connect(Seat.anyone.pressed(Controls.Prefer), Effect.fnUntraced(function*({ data: { option, on } }) {
      yield* prefer.update(was => ({ ...was, [option]: on }))
      switch (option) {
        case "captions": return page.update({ captions: on })
        case "quiet": return page.update({ reducedMotion: on })
        case "large": return page.update({ textScale: on ? 1.25 : 1 })
        case "contrast": return page.update({ highContrast: on })
        case "vibration": return page.update({ haptics: on })
        case "sound": return
        default: return option satisfies never
      }
    }))
    yield* Node.connect(Seat.anyone.pressed(Controls.Left), () => walk("left"))
    yield* Node.connect(Seat.anyone.pressed(Controls.Right), () => walk("right"))
    yield* Node.connect(Seat.anyone.pressed(Controls.Up), () => walk("up"))
    yield* Node.connect(Seat.anyone.pressed(Controls.Down), () => walk("down"))
    yield* Node.connect(Seat.anyone.pressed(Controls.Activate), () => walk("activate"))
    return {
      score: score.get, locale: locale.get, prefer: prefer.get, move: move.get,
      caption: Effect.flatMap(captions.get, track => Effect.map(time.get, now => track.at(now)[0]?.text))
    }
  })
}) {}

const GardenView = Browser.node(Garden, Effect.fnUntraced(function*(h, garden) {
  const score = yield* garden.score, locale = yield* garden.locale, prefer = yield* garden.prefer
  const { text } = words(locale)
  return h.div(
    h.header(h.h1(text("title")), h.output(score === 3 ? text("win") : text("score", { n: score }))),
    h.section.attrs({ role: "group", "aria-label": text("notes") }).onMount(Bells(yield* garden.move)).children(
      ...notes.map(note => h.button.on("click", Controls.Ring({ note })).children(
        h.svg.attrs({ viewBox: "0 0 100 100", "aria-hidden": "true" }).children(
          h.circle.attrs({ cx: "50", cy: "18", r: "12", fill: "none", stroke: colors[note], "stroke-width": "6" }),
          h.circle.attrs({ cx: "50", cy: "77", r: "13", fill: "#ffa25c" }),
          h.path.attrs({ d: "M13 73Q22 64 22 49C22 7 78 7 78 49Q78 64 87 73V78H13Z", fill: colors[note] }),
          h.path.attrs({
            d: "M36 42Q38 32 47 31", fill: "none", stroke: "#fff9d0", "stroke-width": "6", "stroke-linecap": "round"
          }),
          h.path.attrs({ d: "M20 67H80", stroke: "#133936", "stroke-width": "3" })
        ),
        h.span(text(note))
      ))
    ),
    h.div.attrs({ id: "caption", "aria-hidden": "true" }).children(prefer.captions && (yield* garden.caption)),
    h.nav(
      h.button.attr("id", "reset").on("click", Controls.Reset).children(text("reset")),
      h.select.attr("aria-label", "Language / اللغة").on("change", ({ value }) => Controls.Speak({ locale: value })).children(
        h.option.attr("value", "en").selected(locale === "en").children("English"),
        h.option.attr("value", "ar").selected(locale === "ar").children("العربية")
      )
    ),
    h.footer(...options.map(option => h.label(
      h.input.attrs({ id: option, type: "checkbox" }).checked(prefer[option])
        .on("change", ({ checked }) => Controls.Prefer({ option, on: checked })),
      h.span(text(option))
    ))),
    h.p(text("hint"))
  )
}))

const program = Effect.gen(function*() {
  const page = yield* Accessibility.mount(document.querySelector("main")!)
  let audio: AudioContext | undefined
  yield* Effect.addFinalizer(() => Effect.sync(() => { void audio?.close() }))
  const tone = (note: typeof notes[number]) => {
    if (!window.AudioContext) return
    const ctx = audio ??= new AudioContext()
    void ctx.resume()
    const osc = ctx.createOscillator(), gain = ctx.createGain()
    osc.frequency.value = pitches[note]
    gain.gain.setValueAtTime(.13, ctx.currentTime)
    gain.gain.exponentialRampToValueAtTime(.0001, ctx.currentTime + .6)
    osc.connect(gain).connect(ctx.destination)
    osc.start()
    osc.stop(ctx.currentTime + .6)
  }
  return yield* Browser.run(GardenView, document.getElementById("game")!, {
    input: [Controls], swallow: [], props: { page, tone }
  })
}).pipe(Effect.provide(Layer.provide(Input.layerBindings({ key: "accessibility" }), KeyValueStore.layerMemory)))

const fiber = Effect.runFork(Effect.scoped(program))
window.addEventListener("pagehide", () => Effect.runFork(Fiber.interrupt(fiber)), { once: true })
