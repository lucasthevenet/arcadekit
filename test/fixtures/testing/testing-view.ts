import { Cause, Effect, Fiber, Layer, Queue, Stream } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Input, Node, Seat, Tick } from "arcadekit"
import { Browser, Canvas } from "arcadekit/browser"
import { finish, flightChecks, gates, ground, height, hz, openFlight, type Mode, type Pose } from "./testing.ts"
import { course } from "./testing-art.ts"

const Cockpit = Input.actions("Cockpit", {
  Climb: Input.button([Input.key("Space"), Input.click({ surface: true })]),
  Restart: Input.button([Input.key("KeyR")])
})

/**
 * One flight. It is a test harness, with a session, its input devices and a network, and all of that is closed when the
 * node is freed for the next one.
 */
class Attempt extends Node.Service<Attempt>()("Attempt", {
  make: Effect.fnUntraced(function*({ mode, auto, climb }: {
    readonly mode: Mode
    readonly auto: boolean
    readonly climb: Effect.Effect<boolean>
  }) {
    const start: Pose = { tick: 0, y: ground.model.y, velocity: 0 }
    const now = yield* Node.state({ flight: ground, echo: start, hoops: [] as readonly boolean[] })
    const stick = yield* Queue.make<boolean | "auto">()
    yield* Node.process(Effect.gen(function*() {
      yield* Queue.offer(stick, auto ? "auto" : yield* climb)
    }))
    // The harness waits for its network, so it flies beside the page, one tick for each of the page.
    yield* Node.fork(Effect.orDie(Effect.scoped(Effect.gen(function*() {
      const harness = yield* openFlight(mode)
      while (harness.state.tick < finish) {
        const before = harness.state.model
        const { passed, score } = (yield* harness.step(yield* Queue.take(stick))).model
        yield* now.update(({ hoops }) => ({
          flight: harness.state, echo: harness.echo, hoops: passed > before.passed ? [...hoops, score > before.score] : hoops
        }))
      }
    }))))
    return { auto, now: now.get, over: Effect.map(now.get, ({ flight }) => flight.tick === finish) }
  })
}) {}

interface Report {
  readonly result: "idle" | "running" | "passed" | "found" | "error"
  readonly text: string
  readonly replay?: string | undefined
}

/** The panel that tests the flight itself. */
class Checks extends Node.Service<Checks>()("Checks", {
  make: Effect.fnUntraced(function*({ mode }: { readonly mode: Effect.Effect<Mode> }) {
    const tight = yield* Node.state(false)
    const report = yield* Node.state<Report>({
      result: "idle", text: "Test 64 input sequences, checkpoint restores and cleanup."
    })
    return {
      report: report.get, tighten: tight.set,
      run: Effect.gen(function*() {
        yield* report.set({ result: "running", text: "Running generated flights…" })
        yield* Node.fork(flightChecks(yield* mode, yield* tight.get).pipe(
          Effect.map((found): Report => ({ result: found.ok ? "passed" : "found", text: found.text, replay: found.replay })),
          Effect.catchCause(cause => Effect.succeed<Report>({ result: "error", text: String(Cause.squash(cause)) })),
          Effect.flatMap(report.set)
        ))
      })
    }
  })
}) {}

/** The stage changes its proportions where the stylesheet does. */
const narrow = matchMedia("(max-width:850px)"), phone = matchMedia("(max-width:650px)")
const shape = (): "wide" | "narrow" | "phone" => phone.matches ? "phone" : narrow.matches ? "narrow" : "wide"
const reshaped = Stream.merge(Stream.fromEventListener(narrow, "change"), Stream.fromEventListener(phone, "change"))

const paint = course()

class Airfield extends Node.Service<Airfield>()("Airfield", {
  make: Effect.fnUntraced(function*() {
    const mode = yield* Node.state<Mode>("valley")
    const stage = yield* Node.state(shape())
    yield* Node.fork(Stream.runForEach(reshaped, () => stage.set(shape())))

    /** The stick is up by key or on the canvas, and by the button of the page. */
    const key = yield* Node.state(false), finger = yield* Node.state(false)
    const climb = Effect.map(Effect.all([key.get, finger.get]), ([key, finger]) => key || finger)

    const attempts = yield* Node.group("Attempts", Attempt)
    const attempt = Effect.map(attempts.all, ([now]) => now!)
    const launch = Effect.fnUntraced(function*(auto: boolean) {
      yield* attempts.free()
      yield* attempts.spawn({ mode: yield* mode.get, auto, climb })
    })
    /** Touching the stick takes the plane over from the autopilot, and starts again after the finish. */
    const take = Effect.gen(function*() {
      const { auto, over } = yield* attempt
      if (auto || (yield* over)) yield* launch(false)
    })
    yield* launch(true)
    const checks = yield* Checks.add("Checks", { mode: mode.get })

    yield* Node.connect(Seat.anyone.pressed(Cockpit.Climb), () => take)
    yield* Node.connect(Seat.anyone.pressed(Cockpit.Restart), () => launch(true))
    yield* Node.process(Effect.gen(function*() {
      const [player] = yield* Seat.all
      if (player !== undefined) yield* key.set((yield* Seat.of(player).read(Cockpit)).Climb)
      const { auto, over } = yield* attempt
      if (auto && (yield* over)) yield* launch(true)
    }))
    yield* Canvas.paint(Effect.fnUntraced(function*(h) {
      const { now, over } = yield* attempt, { flight, echo } = yield* now, still = yield* over
      return h.paint("course", ctx => paint(ctx, h.size[0], flight, echo, still ? 0 : h.alpha))
    }))
    return {
      stage: stage.get, climb, attempt, demo: launch(true),
      testing: Effect.map(checks.report, ({ result }) => result === "running"),
      connect: (next: Mode) => Effect.andThen(mode.set(next), launch(true)),
      hold: (down: boolean) => Effect.andThen(finger.set(down), down ? take : Effect.void)
    }
  })
}) {}

const stage = (aspect: number) => Browser.surface(Airfield, {
  size: [Math.round(height * aspect), height],
  label: "Fly the yellow plane through the striped hoops. Hold Space to climb and release to dive."
})
const stages = { wide: stage(2.72), narrow: stage(2), phone: stage(1.26) }

// An open list keeps Space to itself, and after a choice the next one belongs to the plane.
const focus = Effect.sync(() => document.querySelector<HTMLElement>("[data-arcadekit-surface]")?.focus({ preventScroll: true }))
/** The line drawings of this page. */
const paths = {
  reset: "M3 4v6h6M3 10a9 9 0 1 1 1 7", climb: "M4 13l8-8 8 8M4 20l8-8 8 8",
  checks: "M8 3h8m-6 0v6L4 19q-1 2 2 2h12q3 0 2-2L14 9V3M7 14h10"
}

const ChecksView = Browser.node(Checks, Effect.fnUntraced(function*(h, checks) {
  const report = yield* checks.report, running = report.result === "running"
  const icon = (d: string) => h.svg.attrs({ viewBox: "0 0 24 24", "aria-hidden": "true" }).children(h.path.attr("d", d))
  return h.aside.attrs({
    ...(report.result !== "idle" && { "data-result": report.result }),
    ...(report.replay !== undefined && { "data-replay": report.replay })
  }).children(
    h.div.class("report").children(
      h.h2(icon(paths.checks), "Flight checks"),
      h.p.attrs({ id: "summary", role: "status" }).children(report.text)
    ),
    h.div.class("checks").children(
      h.label(
        h.input.attrs({ id: "tight", type: "checkbox" }).disabled(running)
          .on("change", ({ checked }) => checks.tighten(checked)),
        " Lower speed limit"
      ),
      h.button.attr("id", "check").disabled(running).on("click", checks.run).children("Run checks")
    )
  )
}))

const AirfieldView = Browser.node(Airfield, Effect.fnUntraced(function*(h, airfield) {
  const { auto, now, over } = yield* airfield.attempt, { flight, echo, hoops } = yield* now
  const landed = (yield* over) && !auto, shape = yield* airfield.stage
  const icon = (d: string) => h.svg.attrs({ viewBox: "0 0 24 24", "aria-hidden": "true" }).children(h.path.attr("d", d))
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
          .on("click", airfield.demo).children(icon(paths.reset))
      )
    ),
    h.section(
      h.div.attr("id", "stage").children(
        h.div.key(shape).children(h.viewport(stages[shape])),
        h.div.attrs({ id: "status", "data-mode": auto ? "demo" : "pilot" })
          .children(auto ? "Autopilot" : landed ? "Finish" : "Flying"),
        h.div.attrs({ id: "finish", ...(!landed && { hidden: "" }) }).children(
          h.h2.attr("id", "result").children(`${flight.model.score} of ${gates.length} hoops`), "Hold to fly again")
      ),
      h.div.class("controls").children(
        h.button.attrs({ id: "fly", "aria-pressed": (yield* airfield.climb) ? "true" : "false" })
          .on("pointerdown", airfield.hold(true), { capturePointer: true })
          .on("pointerup", airfield.hold(false)).on("pointercancel", airfield.hold(false))
          .children(icon(paths.climb), "Hold to climb"),
        h.p("Hold Space or tap to fly.", h.br, "Release to dive."),
        h.div.class("signal").children(
          h.span.class("pilot").children("Pilot"), h.span.class("echo").children("Echo"),
          h.output.attr("id", "lag").children(Math.round((flight.tick - echo.tick) * 1000 / hz) + " ms"),
          // The browser keeps what this and the checkbox show: a controlled field waits for a 30 Hz tick to change.
          h.select.attrs({ id: "link", "aria-label": "Simulated connection" }).disabled(yield* airfield.testing)
            .on("change", ({ value }) => Effect.andThen(airfield.connect(value as Mode), focus)).children(
              h.option.attr("value", "clear").children("Clear"),
              h.option.attrs({ value: "valley", selected: "" }).children("Valley"),
              h.option.attr("value", "storm").children("Storm")
            )
        )
      )
    ),
    ...h.nodes(ChecksView)
  )
}))

const program = Browser.run(AirfieldView, document.getElementById("game")!, {
  input: [Cockpit], clock: Tick.fixed(hz)
}).pipe(Effect.provide([
  Canvas.configure({ pixelRatio: 2 }).layer, Layer.provide(Input.layerBindings({ key: "testing" }), KeyValueStore.layerMemory)
]))

const fiber = Effect.runFork(Effect.scoped(program))
window.addEventListener("pagehide", () => Effect.runFork(Fiber.interrupt(fiber)), { once: true })
