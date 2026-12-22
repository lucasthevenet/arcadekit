import { Effect, Fiber, Layer, Schema, Stream } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Component, Mount } from "effect/ui"
import { Input, Message, Scene } from "arcadekit"
import { Accessibility, Captions, Focus, Haptics } from "arcadekit/accessibility"
import { Browser } from "arcadekit/browser"
import { notes, play, words } from "./accessibility.ts"

const colors = { low: "#ffb489", mid: "#ffe087", high: "#9be0cd" }
const pitches = { low: 330, mid: 440, high: 660 }
const options = ["captions", "quiet", "large", "contrast", "vibration", "sound"] as const
/** How long a caption stays, in ticks. */
const reading = 96

class Ring extends Message.make("Ring", { input: { note: Schema.Literals(notes) } }) {}
class Reset extends Message.make("Reset") {}
class Speak extends Message.make("Speak", { input: { locale: Schema.String } }) {}
class Prefer extends Message.make("Prefer", { input: { option: Schema.Literals(options), on: Schema.Boolean } }) {}

/** The keyboard already moves between the bells. A controller does the same through these. */
const Pad = Input.actions("bells", {
  left: Input.button([Input.pad("Left")]),
  right: Input.button([Input.pad("Right")]),
  up: Input.button([Input.pad("Up")]),
  down: Input.button([Input.pad("Down")]),
  activate: Input.button([Input.pad("South")])
})
const direction = Schema.Literals(["left", "right", "up", "down", "first", "activate"])

const model = Schema.Struct({
  score: Schema.Int, locale: Schema.String,
  prefer: Schema.Record(Schema.Literals(options), Schema.Boolean),
  /** What the last bell said, and the tick it rang. */
  caption: Schema.NullOr(Schema.Struct({ text: Schema.String, at: Schema.Int })),
  /** The last move asked of the bells' focus group. */
  move: Schema.Struct({ turn: Schema.Int, to: direction })
})
const Garden = Scene.local({ name: "Garden", model, messages: [Ring, Reset, Speak, Prefer], input: Pad })

/** Arrow keys walk the bells inside this element, and every new move asked for walks them too. */
const Bells = Mount.make("Bells", { args: { turn: Schema.Int, to: direction } }, (node: HTMLElement, _args, changes) =>
  Effect.gen(function*() {
    const group = yield* Focus.group(node)
    yield* Stream.runForEach(changes, ({ turn, to }) => Effect.sync(() => {
      // The stream opens with the arguments of the first render, which nobody asked for.
      if (turn > 0 && node.ownerDocument.hasFocus()) group.move(to)
    }))
  }).pipe(Effect.as(Component.noop)))

const program = Effect.gen(function*() {
  // The page's own root: it holds the language, the preferences and the live region around the garden.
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

  const move = (to: typeof direction.Type) => (m: typeof model.Type) => ({ turn: m.move.turn + 1, to })
  const GardenLogic = Garden.logic({
    init: () => ({
      score: 0, locale: "en", caption: null, move: { turn: 0, to: "first" as const },
      prefer: {
        captions: true, quiet: page.read().reducedMotion, large: false, contrast: page.read().highContrast,
        vibration: false, sound: true
      }
    }),
    update: {
      Ring($, { note }) {
        const { text } = words($.model.locale)
        const score = play($.model.score, note)
        const name = text("caption", { note: text(note) })
        const caption = score === 0 ? name + " · " + text("miss") : name
        const { sound } = $.model.prefer
        return $.evolve({ score, caption: { text: caption, at: $.tick } }).run(Effect.sync(() => {
          if (sound) tone(note)
          void Haptics.pulse({ enabled: page.read().haptics, duration: 45 })
          page.announce(caption)
        }))
      },
      Reset: $ => $.evolve({ score: 0, caption: null, move: move("first")($.model) }),
      Speak: ($, { locale }) =>
        $.evolve({ locale, caption: null }).run(Effect.sync(() => page.update({ locale: words(locale).locale }))),
      Prefer: ($, { option, on }) =>
        $.evolve({ prefer: { ...$.model.prefer, [option]: on } }).run(Effect.sync(() => {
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
    },
    press: {
      left: $ => $.evolve({ move: move("left")($.model) }),
      right: $ => $.evolve({ move: move("right")($.model) }),
      up: $ => $.evolve({ move: move("up")($.model) }),
      down: $ => $.evolve({ move: move("down")($.model) }),
      activate: $ => $.evolve({ move: move("activate")($.model) })
    }
  })

  const GardenView = Browser.scene(GardenLogic).make({
    view(h, { score, locale, prefer, caption, move }) {
      const { text } = words(locale)
      const track = Captions.track(caption ? [{ text: caption.text, start: caption.at, end: caption.at + reading }] : [])
      return h.div(
        h.header(h.h1(text("title")), h.output(score === 3 ? text("win") : text("score", { n: score }))),
        h.section.attrs({ role: "group", "aria-label": text("notes") }).onMount(Bells(move)).children(
          ...notes.map(note => h.button.on("click", new Ring({ note })).children(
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
        h.div.attrs({ id: "caption", "aria-hidden": "true" }).children(prefer.captions && track.at(h.tick)[0]?.text),
        h.nav(
          h.button.attr("id", "reset").on("click", new Reset()).children(text("reset")),
          h.select.attr("aria-label", "Language / اللغة").on("change", ({ value }) => new Speak({ locale: value })).children(
            h.option.attr("value", "en").selected(locale === "en").children("English"),
            h.option.attr("value", "ar").selected(locale === "ar").children("العربية")
          )
        ),
        h.footer(...options.map(option => h.label(
          h.input.attrs({ id: option, type: "checkbox" }).checked(prefer[option])
            .on("change", ({ checked }) => new Prefer({ option, on: checked })),
          h.span(text(option))
        ))),
        h.p(text("hint"))
      )
    }
  })

  return yield* Browser.run(GardenView, document.getElementById("game")!, { actions: [Pad], swallow: [] })
}).pipe(Effect.provide(Layer.provide(Input.layerBindings({ key: "accessibility" }), KeyValueStore.layerMemory)))

const fiber = Effect.runFork(Effect.scoped(program))
window.addEventListener("pagehide", () => Effect.runFork(Fiber.interrupt(fiber)), { once: true })
