/** The page of Wind Sprint: the track on a canvas, the HTML around it that reads the same nodes, and what it sounds like. */
import { Effect, Layer } from "effect"
import { Input, Node, Seat, Session } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Audio } from "arcadekit/audio"
import { Browser, Canvas, Draw2D, WebAudio } from "arcadekit/browser"
import { Boosted, Cues, Finished, Pad, PadKeys, Sprint, SprintGame } from "./cues.ts"

class SprintView extends Node.Service<SprintView>()("SprintView", {
  make: Effect.fnUntraced(function*({ distance }: Node.Observed<typeof Sprint>) {
    yield* Draw2D.Rect.add("Surface", { x: 0, y: 0, width: 480, height: 96, fill: "#102a43" })
    yield* Draw2D.Rect.add("Track", { x: 24, y: 68, width: 432, height: 4, fill: "#527692" })
    yield* Draw2D.Rect.add("Finish", { x: 454, y: 56, width: 4, height: 28, fill: "#ffd16b" })
    yield* Draw2D.Text.add("Title", { x: 24, y: 35, font: "bold 21px system-ui", fill: "#fff", value: "Wind Sprint" })
    const x = Effect.map(Node.between(distance), at => 24 + at * 4.32)
    yield* Draw2D.Circle.add("Runner", { x, y: 70, radius: 9, fill: "#7cedcf" })
  })
}) {}

/** One run, from the start to the line. */
class Run extends Node.Service<Run>()("Run", {
  make: Effect.fnUntraced(function*() {
    const match = yield* Session.add("Sprint", SprintGame)
    yield* Node.follow(Sprint, SprintView, { in: match })
    return { match }
  })
}) {}

/**
 * The page around the runs. It turns what the runner did into sound. It hears a message once the session confirms its
 * tick, so a boost that was predicted and rolled back is never heard twice.
 *
 * `Node.fork` starts a cue outside the tick, so a slow or locked device never stalls the game. The page forks it and not
 * the run, so the last tone of a run still sounds when the next one begins.
 */
class Practice extends Node.Service<Practice>()("Practice", {
  make: Effect.fnUntraced(function*() {
    const runs = yield* Node.group("Run", Run, ({ match }) => Effect.andThen(
      Node.connect(match.heard(Boosted), () => Node.fork(Audio.cue(Cues.boost, { bus: "effects" }))),
      Node.connect(match.heard(Finished), () => Node.fork(Audio.cue(Cues.finish, { bus: "effects", priority: 5 })))
    ))
    yield* runs.spawn()
    yield* Node.connect(Seat.anyone.pressed(Pad.Restart), () => Effect.andThen(runs.free(), runs.spawn()))
  })
}) {}

/** What is around the track is HTML over the same node that is drawn on it, so it reads its state without a bridge. */
const Charges = Browser.node(Sprint, Effect.fnUntraced(function*(h, sprint) {
  const charges = yield* sprint.charges
  return h.span.attrs({ role: "status", id: "charges" }).children(
    (yield* sprint.finished) ? "Finished!" : charges === 1 ? "1 boost left" : `${charges} boosts left`
  )
}))

const Boost = Browser.node(Sprint, Effect.fnUntraced(function*(h, sprint) {
  return h.button.attrs({ type: "button", id: "boost" }).disabled((yield* sprint.finished) || (yield* sprint.charges) === 0)
    .on("click", Pad.Boost).children("Boost")
}))

const track = Browser.surface(Run, { size: [480, 96] })

const RunView = Browser.node(Run, (h, { match }) => h.div.attrs({ class: "hud" }).children(
  h.viewport(track, { label: "Wind Sprint. Space or a tap boosts, R starts again." }),
  h.session(match, Charges),
  h.session(match, Boost)
))

export const PracticeView = Browser.node(Practice, h =>
  h.main.attrs({ class: "sprint" }).children(
    ...h.nodes(RunView),
    h.p("Focus the track · Space to boost · R to restart"),
    h.button.attrs({ type: "button", id: "restart" }).on("click", Pad.Restart).children("Run again")
  ))

/**
 * The browser entry: one element holds the whole page, because the HUD is part of the view and not a second mount.
 *
 * The device is unlocked by the player's first gesture and suspended while the page is hidden.
 */
export function play(element: HTMLElement) {
  return Effect.scoped(Effect.gen(function*() {
    yield* WebAudio.unlockOn(element.ownerDocument)
    yield* WebAudio.pauseWhileHidden(element.ownerDocument)
    yield* Browser.run(PracticeView, element).pipe(Effect.provide(Input.layer(PadKeys)))
  })).pipe(Effect.provide(Layer.mergeAll(
    Asset.layer(),
    Canvas.layer,
    WebAudio.layer()
  )))
}
