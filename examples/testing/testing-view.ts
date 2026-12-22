import { Cause, Effect, Fiber, Layer, Schema, ScopedRef, Stream } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Input, Message, Scene, Tick } from "arcadekit"
import { Browser, Canvas } from "arcadekit/browser"
import { finish, flightChecks, gates, height, hz, openFlight, Pose, State, type Mode } from "./testing.ts"
import { course } from "./testing-art.ts"

const Cockpit = Input.actions("cockpit", {
  climb: Input.button([Input.key("Space"), Input.press({ surface: true })]),
  restart: Input.button([Input.key("KeyR")])
})
const modes = Schema.Literals(["clear", "valley", "storm"])
const shapes = Schema.Literals(["wide", "narrow", "phone"])
const Report = Schema.Struct({
  result: Schema.Literals(["idle", "running", "passed", "found", "error"]),
  text: Schema.String, replay: Schema.NullOr(Schema.String)
})

class Hold extends Message.make("Hold", { input: { down: Schema.Boolean } }) {}
class Demo extends Message.make("Demo") {}
class Link extends Message.make("Link", { input: { mode: modes } }) {}
class Tighten extends Message.make("Tighten", { input: { on: Schema.Boolean } }) {}
class Check extends Message.make("Check") {}
class Checked extends Message.make("Checked", { input: { report: Report } }) {}
class Shaped extends Message.make("Shaped", { input: { shape: shapes } }) {}
/** What the harness of one run answered to a tick of input. */
class Flown extends Message.make("Flown", { input: { run: Schema.Int, flight: State, echo: Pose } }) {}

const Model = Schema.Struct({
  run: Schema.Int, auto: Schema.Boolean, mode: modes,
  /** The page's own button is down. The key and the canvas are the `climb` action. */
  hold: Schema.Boolean,
  flight: State, echo: Pose, hoops: Schema.Array(Schema.Boolean),
  tight: Schema.Boolean, report: Report, shape: shapes
})
type Model = typeof Model.Type
const Airfield = Scene.local({
  name: "Airfield", model: Model, input: Cockpit,
  messages: [Hold, Demo, Link, Tighten, Check, Checked, Shaped, Flown]
})
const finished = (m: Model) => m.flight.tick === finish

/** The stage changes its proportions where the stylesheet does. */
const narrow = matchMedia("(max-width:850px)"), phone = matchMedia("(max-width:650px)")
const shape = () => phone.matches ? "phone" : narrow.matches ? "narrow" : "wide"
const reshaped = Stream.merge(Stream.fromEventListener(narrow, "change"), Stream.fromEventListener(phone, "change"))
  .pipe(Stream.map(() => new Shaped({ shape: shape() })))

// A click leaves the focus on its control, and the next Space belongs to the plane.
const focus = () => document.querySelector("canvas")?.focus({ preventScroll: true })

const program = Effect.gen(function*() {
  // The flight is a test harness: a session, its input devices and a network, closed when the next one opens.
  const hangar = yield* ScopedRef.fromAcquire(openFlight("valley"))
  const launch = (mode: Mode) => ScopedRef.set(hangar, openFlight(mode))
  const fly = (run: number, held: boolean | "auto") => Effect.gen(function*() {
    const flight = yield* ScopedRef.get(hangar)
    if (flight.state.tick < finish) yield* flight.step(held)
    return new Flown({ run, flight: flight.state, echo: flight.echo })
  }).pipe(Effect.orDie)
  const { state, echo } = yield* ScopedRef.get(hangar)
  const fresh = (m: Model, auto: boolean): Model =>
    ({ ...m, run: m.run + 1, auto, flight: state, echo, hoops: [] })

  const AirfieldLogic = Airfield.logic({
    init: () => ({
      run: 0, auto: true, mode: "valley", hold: false, flight: state, echo, hoops: [], tight: false, shape: shape(),
      report: { result: "idle", text: "Test 64 input sequences, checkpoint restores and cleanup.", replay: null }
    }),
    update: {
      Hold: ($, { down }) => {
        const m = { ...$.model, hold: down }
        return down && (m.auto || finished(m)) ? $.set(fresh(m, false)).run(launch(m.mode)) : $.set(m)
      },
      Demo: $ => $.set(fresh($.model, true)).run(launch($.model.mode)),
      Link: ($, { mode }) => $.set({ ...fresh($.model, true), mode }).run(launch(mode)),
      Tighten: ($, { on }) => $.evolve({ tight: on }),
      Check: $ =>
        $.evolve({ report: { ...$.model.report, result: "running", text: "Running generated flights…" } })
          .run(flightChecks($.model.mode, $.model.tight).pipe(
            Effect.map(result => new Checked({
              report: result.ok
                ? { result: "passed", text: result.text, replay: null }
                : { result: "found", text: result.text, replay: result.replay }
            })),
            Effect.catchCause(cause => Effect.succeed(new Checked({
              report: { result: "error", text: String(Cause.squash(cause)), replay: null }
            })))
          )),
      Checked: ($, { report }) => $.evolve({ report }),
      Shaped: ($, { shape }) => $.evolve({ shape }),
      Flown($, { run, flight, echo }) {
        if (run !== $.model.run) return $
        const before = $.model.flight.model, { passed, score } = flight.model
        return $.evolve({ flight, echo, hoops: hoops => passed > before.passed ? [...hoops, score > before.score] : hoops })
      }
    },
    press: {
      climb: $ => $.model.auto || finished($.model)
        ? $.set(fresh($.model, false)).run(launch($.model.mode)) : $,
      restart: $ => $.set(fresh($.model, true)).run(launch($.model.mode))
    },
    step($) {
      const m = $.model
      const next = $.watch("shape", reshaped)
      if (!finished(m)) return next.run(fly(m.run, m.auto ? "auto" : m.hold || $.input.climb))
      return m.auto ? next.set(fresh(m, true)).run(launch(m.mode)) : next
    }
  })

  const paint = course()
  const sharp = Canvas.configure({ pixelRatio: 2 })
  const stage = (aspect: number) => sharp.scene(AirfieldLogic).make({
    size: [Math.round(height * aspect), height],
    view: (h, m) => h.paint("course", ctx => paint(ctx, h.size[0], m.flight, m.echo, finished(m) ? 0 : h.alpha))
  })
  const stages = { wide: stage(2.72), narrow: stage(2), phone: stage(1.26) }

  const AirfieldView = Browser.scene(AirfieldLogic).make({
    view(h, m) {
      const { auto, flight, echo, hoops, report } = m
      const over = finished(m) && !auto
      const running = report.result === "running"
      const icon = (d: string) =>
        h.svg.attrs({ viewBox: "0 0 24 24", "aria-hidden": "true" }).children(h.path.attr("d", d))
      // Space on a focused button presses the button. Prevented here, it never reaches the plane.
      const space = <M>(message: () => M) => ({ code, repeat }: { readonly code: string; readonly repeat: boolean }) =>
        code === "Space" && !repeat ? message() : undefined
      const demo = () => {
        focus()
        return new Demo()
      }
      return h.main(
        h.header(
          h.h1(
            h.svg.attrs({ viewBox: "0 0 82 46", "aria-hidden": "true" }).class("wings").children(
              h.path.attrs({ d: "M1 8H81L76 16H6ZM9 20H73L68 27H14ZM17 31H65L60 37H22Z", fill: "#af4328" }),
              h.circle.attrs({ cx: "41", cy: "23", r: "20", fill: "#123d48", stroke: "#f9f4e7", "stroke-width": "3" }),
              h.path.attrs({ d: "M41 10l3.3 8.6 9 .4-7 6 2.3 9L41 29l-7.6 5 2.3-9-7-6 9-.4z", fill: "#ffbe42" })
            ),
            "Echo Pass"
          ),
          h.div.class("score").children(
            h.div.attrs({ id: "tally", "aria-hidden": "true" }).children(
              ...gates.map((_, i) => h.i.class(i < hoops.length && (hoops[i] ? "hit" : "miss")))),
            h.strong(h.b.attr("id", "score").children(String(flight.model.score)), "/8 ", h.span("hoops")),
            h.button.attrs({ id: "reset", type: "button", "aria-label": "Restart demo", title: "Restart demo (R)" })
              .on("click", demo).on("keydown", space(demo), { preventDefault: true })
              .children(icon("M3 4v6h6M3 10a9 9 0 1 1 1 7"))
          )
        ),
        h.section(
          h.div.attr("id", "stage").children(
            h.div.key(m.shape).children(h.viewport(stages[m.shape], {
              label: "Fly the yellow plane through the striped hoops. Hold Space to climb and release to dive."
            })),
            h.div.attrs({ id: "status", "data-mode": auto ? "demo" : "pilot" })
              .children(auto ? "Autopilot" : over ? "Finish" : "Flying"),
            h.div.attrs({ id: "finish", ...(!over && { hidden: "" }) }).children(
              h.h2.attr("id", "result").children(`${flight.model.score} of ${gates.length} hoops`), "Hold to fly again")
          ),
          h.div.class("controls").children(
            h.button.attrs({ id: "fly", "aria-pressed": m.hold || h.actions.climb ? "true" : "false" })
              .on("pointerdown", new Hold({ down: true }), { capturePointer: true })
              .on("pointerup", new Hold({ down: false })).on("pointercancel", new Hold({ down: false }))
              .children(icon("M4 13l8-8 8 8M4 20l8-8 8 8"), "Hold to climb"),
            h.p("Hold Space or tap to fly.", h.br, "Release to dive."),
            h.div.class("signal").children(
              h.span.class("pilot").children("Pilot"), h.span.class("echo").children("Echo"),
              h.output.attr("id", "lag").children(Math.round((flight.tick - echo.tick) * 1000 / hz) + " ms"),
              // The browser keeps what this and the checkbox show: a controlled field waits for a 30 Hz tick to change.
              h.select.attrs({ id: "link", "aria-label": "Simulated connection" }).disabled(running)
                .on("change", ({ value }) => {
                  focus()
                  return new Link({ mode: value as Mode })
                }).children(
                  h.option.attr("value", "clear").children("Clear"),
                  h.option.attrs({ value: "valley", selected: "" }).children("Valley"),
                  h.option.attr("value", "storm").children("Storm")
                )
            )
          )
        ),
        h.aside.attrs({
          ...(report.result !== "idle" && { "data-result": report.result }),
          ...(report.replay !== null && { "data-replay": report.replay })
        }).children(
          h.div.class("report").children(
            h.h2(icon("M8 3h8m-6 0v6L4 19q-1 2 2 2h12q3 0 2-2L14 9V3M7 14h10"), "Flight checks"),
            h.p.attrs({ id: "summary", role: "status" }).children(report.text)
          ),
          h.div.class("checks").children(
            h.label(
              h.input.attrs({ id: "tight", type: "checkbox" }).disabled(running)
                .on("change", ({ checked }) => new Tighten({ on: checked })),
              " Lower speed limit"
            ),
            h.button.attr("id", "check").disabled(running).on("click", new Check())
              .on("keydown", space(() => new Check()), { preventDefault: true }).children("Run checks")
          )
        )
      )
    }
  })

  return yield* Browser.run(AirfieldView, document.getElementById("game")!, {
    actions: [Cockpit], clock: Tick.fixed(hz), swallow: ["Space"]
  })
}).pipe(Effect.provide(Layer.provide(Input.layerBindings({ key: "testing" }), KeyValueStore.layerMemory)))

const fiber = Effect.runFork(Effect.scoped(program))
window.addEventListener("pagehide", () => Effect.runFork(Fiber.interrupt(fiber)), { once: true })
