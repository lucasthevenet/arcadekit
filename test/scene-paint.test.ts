/**
 * What the commit asks a view, and what the view is told while it answers.
 *
 * A view is evaluated twice: once by the commit, to learn which view draws each slot and which local children it
 * places, and once by the host, to draw. These checks pin the values the first pass sees, because a child placed on
 * a value the first pass cannot read would appear and vanish on every tick.
 */
import { expect, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Input, Scene, Session } from "arcadekit"
import { Canvas, Browser } from "arcadekit/browser"
import { Story } from "arcadekit/testing"

const Pad = Input.actions("Probe", {
  Open: Input.button([Input.key("KeyO")]),
  Slide: Input.axis([Input.keys("KeyA", "KeyD")])
})

const Panel = Scene.local({ name: "Panel", props: Schema.Struct({ why: Schema.String }) })
const PanelLogic = Panel.logic({})
const PanelView = Browser.scene(PanelLogic).make({ view: h => h.p.attrs({ id: "panel" }).children(h.props.why) })

const Dot = Scene.simulation({ name: "Dot", model: Schema.Struct({ x: Schema.Int }) })
const DotLogic = Dot.logic({ init: () => ({ x: 0 }), step: $ => $.evolve({ x: n => n + 1 }) })

/** A shell whose view places a panel while an action is held, and another once the tick passes two. */
const Shell = Scene.local({ name: "Shell", input: { Open: Pad.Open, Slide: Pad.Slide } })
const ShellLogic = Shell.logic({ children: () => ({ dot: Session.local(DotLogic) }) })
const ShellView = Browser.scene(ShellLogic).make({
  view: h => h.main(
    h.actions.Open ? h.place(PanelView, { key: "held", props: { why: "held" } }) : null,
    h.actions.Slide > 0.5 ? h.place(PanelView, { key: "slid", props: { why: "slid" } }) : null,
    h.children.dot(DotView)
  )
})

const DotView = Browser.scene(DotLogic).make({
  view: (h, model) => h.section(
    model.x > 2 ? h.place(PanelView, { key: "late", props: { why: "late" } }) : null,
    h.p(String(model.x))
  )
})

it.effect("a view that places a child on a held action keeps that child while the action is held", () =>
  Effect.gen(function*() {
    const story = yield* Story.run(ShellView, { seats: 1, actions: [Pad] })
    yield* story.hold(0, Pad.Open, true)
    yield* story.tick()
    const placed = () => story.state.nodes.filter(node => node.path.includes("Panel:held")).length
    expect(placed()).toBe(1)
    const mounted = story.state.nodes.find(node => node.path.includes("Panel:held"))!.mounted
    // The child must survive the next tick: the commit and the revival of the tree must see the same input.
    yield* story.tick()
    expect(placed()).toBe(1)
    expect(story.state.nodes.find(node => node.path.includes("Panel:held"))!.mounted).toBe(mounted)
    yield* story.hold(0, Pad.Open, false)
    yield* story.tick()
    expect(placed()).toBe(0)
  }))

it.effect("a view that places a child on an axis keeps it while the axis is pushed", () =>
  Effect.gen(function*() {
    const story = yield* Story.run(ShellView, { seats: 1, actions: [Pad] })
    yield* story.hold(0, Pad.Slide, 1)
    yield* story.tick(3)
    const placed = story.state.nodes.filter(node => node.path.includes("Panel:slid"))
    expect(placed.length).toBe(1)
    expect(placed[0]!.mounted).toBeLessThan(story.state.tick)
  }))

it.effect("a view of a simulation node places a local child on the committed model", () =>
  Effect.gen(function*() {
    const story = yield* Story.run(ShellView, { seats: 1, actions: [Pad] })
    yield* story.tick(6)
    const placed = story.state.nodes.filter(node => node.path.includes("Panel:late"))
    expect(placed.length).toBe(1)
    // Mounted once, on the commit after the model passed two, and kept since.
    expect(placed[0]!.mounted).toBeLessThan(story.state.tick)
  }))

const Linked = Scene.local({ name: "Linked" })
const LinkedLogic = Linked.logic({ children: () => ({ dot: Session.local(DotLogic) }) })
const LinkedView = Browser.scene(LinkedLogic).make({
  view: h => h.main(
    h.span.attrs({ id: "status" }).children(h.links.dot?.status ?? "none"),
    h.links.dot?.status === "live" ? h.place(PanelView, { key: "live", props: { why: "live" } }) : null,
    h.children.dot(DotView)
  )
})

it.effect("a view may read h.links while the commit asks it for children", () =>
  Effect.gen(function*() {
    const story = yield* Story.run(LinkedView, { seats: 1 })
    yield* story.tick(2)
    expect(story.state.nodes.some(node => node.path.includes("Panel:live"))).toBe(true)
  }))

let asked = 0

const Twice = Scene.local({ name: "Twice" })
const TwiceLogic = Twice.logic({
  children: () => ({ one: Session.local(DotLogic), two: Session.local(DotLogic, { key: "b" }) })
})
const TwiceView = Browser.scene(TwiceLogic).make({
  view: h => {
    asked++
    return h.main(h.children.one(DotView), h.children.two(DotView))
  }
})

it.effect("the commit asks each view once a host tick, whatever else reads the tree", () =>
  Effect.gen(function*() {
    const story = yield* Story.run(TwiceView, { seats: 3 })
    asked = 0
    yield* story.tick(4)
    // Routing a frame into each session, reviving the tree and reading a snapshot must not run the views again.
    expect(asked).toBe(4)
  }))

// ---------------------------------------------------------------------------------------------------------------
// What a renderer panel knows about its surface while the commit asks it for children
// ---------------------------------------------------------------------------------------------------------------

/** A panel with no surface of its own: it is drawn inside the one above it, and reads that one's size. */
const Badge = Scene.local({ name: "Badge" })
const BadgeLogic = Badge.logic({})
const BadgePanel = Canvas.scene(BadgeLogic).make({
  view: h => h.rect("badge", { x: 0, y: 0, width: h.size[0], height: h.size[1], fill: "#fff" })
})

/** The placement pass runs this too, so a child placed on the surface's size appears only when that size is right. */
const Inner = Canvas.scene(BadgeLogic).make({
  view: h => [h.place(BadgePanel, { key: "always" }), h.size[1] === 180 ? h.place(BadgePanel, { key: "sized" }) : null]
})
const Stage = Canvas.scene(DotLogic).make({ size: [320, 180], view: h => [h.place(Inner, { key: "inner" })] })
const Viewing = Browser.scene(DotLogic).make({ view: h => h.div(h.viewport(Stage, { label: "A stage" })) })
const Around = Browser.scene(ShellLogic).make({ view: h => h.main.children(h.children.dot(Viewing)) })

it.effect("a panel drawn inside another reads that surface's size while the commit asks it for children", () =>
  Effect.gen(function*() {
    const story = yield* Story.run(Around, { seats: 1, actions: [Pad] })
    yield* story.tick(2)
    const paths = story.state.nodes.map(node => node.path)
    expect(paths.some(path => path.endsWith("Badge:always"))).toBe(true)
    expect(paths.some(path => path.endsWith("Badge:sized"))).toBe(true)
  }))

const Dial = Scene.simulation({ name: "Dial", input: { Open: Pad.Open }, model: Schema.Struct({ held: Schema.Int }) })
const DialLogic = Dial.logic({
  init: () => ({ held: 0 }),
  step: $ => $.input.Open ? $.evolve({ held: n => n + 1 }) : $
})
const DialView = Browser.scene(DialLogic).make({
  view: h => h.section(h.actions.Open ? h.place(PanelView, { key: "dial", props: { why: "dial" } }) : null)
})
// The dial sits below the session's root, because the root shares its path with the session node that shows it.
const Rig = Scene.simulation({ name: "Rig" })
const RigLogic = Rig.logic({ children: () => ({ dial: Scene.child(DialLogic) }) })
const RigView = Browser.scene(RigLogic).make({ view: h => h.div(h.children.dial(DialView)) })
const Desk = Scene.local({ name: "Desk" })
const DeskLogic = Desk.logic({ children: () => ({ rig: Session.local(RigLogic) }) })
const DeskView = Browser.scene(DeskLogic).make({ view: h => h.main(h.children.rig(RigView)) })

it.effect("a view inside a session places a child on the action its own simulation hears", () =>
  Effect.gen(function*() {
    const story = yield* Story.run(DeskView, { seats: 1, actions: [Pad] })
    const placed = () => story.state.nodes.filter(node => node.path.includes("Panel:dial"))
    yield* story.tick(2)
    expect(placed()).toEqual([])
    yield* story.hold(0, Pad.Open, true)
    yield* story.tick(4)
    // One mount for the whole press, and never the session node instead of the simulation it stands for.
    expect(placed().length).toBe(1)
    expect(placed()[0]!.mounted).toBe(story.state.tick - 3)
    expect((yield* story.model(Dial))?.held).toBe(4)
    yield* story.hold(0, Pad.Open, false)
    yield* story.tick()
    expect(placed()).toEqual([])
  }))

const Sign = Scene.local({ name: "Sign", key: Schema.String })
const SignView = Browser.scene(Sign.logic({})).make({ view: h => h.p.children(h.key) })
const signs = (story: { readonly state: { readonly nodes: readonly { readonly path: string }[] } }) =>
  story.state.nodes.flatMap(node => node.path.includes("/Sign:") ? [node.path.split("/").slice(-2).join("/")] : [])

it.effect("asks every view of a child, whether its parent or an HTML view beside a surface draws it", () =>
  Effect.gen(function*() {
    const board = (name: string, shared: string) => Browser.scene(DotLogic).make({
      view: h => h.div(h.place(SignView, { key: name }), h.place(SignView, { key: shared }))
    })
    const Near = board("near", "both"), Far = board("far", "both")
    const View = Browser.scene(ShellLogic).make({ view: h => h.main(h.children.dot(Near), h.children.dot(Far)) })
    const story = yield* Story.run(View, { actions: [Pad] })
    yield* story.tick(2)
    // The sign both of them place is one scene.
    expect(signs(story)).toEqual(["Dot/Sign:near", "Dot/Sign:both", "Dot/Sign:far"])
  }))

it.effect("asks a view only about the members it draws", () =>
  Effect.gen(function*() {
    const Car = Scene.simulation({ name: "Car", key: Schema.String })
    const CarLogic = Car.logic({})
    const Track = Scene.simulation({ name: "Track" })
    const TrackLogic = Track.logic({
      children: () => ({ cars: ["mint", "coral", "teal"].map(key => Scene.child(CarLogic, { key })) })
    })
    const car = (sign: string) => Browser.scene(CarLogic).make({ view: h => h.b(h.place(SignView, { key: sign })) })
    const Mine = car("mine"), Theirs = car("theirs")
    const TrackView = Browser.scene(TrackLogic).make({
      view: h => h.div(h.children.cars(Mine, { key: "mint" }), h.children.cars(Theirs, { key: "coral" }))
    })
    const Garage = Scene.local({ name: "Garage" })
    const View = Browser.scene(Garage.logic({ children: () => ({ track: Session.local(TrackLogic) }) })).make({
      view: h => h.main(h.children.track(TrackView))
    })
    const story = yield* Story.run(View)
    yield* story.tick(2)
    expect(signs(story)).toEqual(["Car:mint/Sign:mine", "Car:coral/Sign:theirs"])
  }))

it.effect("a view deep in a session finds a scene that a view above it placed, for as long as that scene stands", () =>
  Effect.gen(function*() {
    const Lamp = Scene.local({ name: "Lamp", model: Schema.Struct({ lit: Schema.Boolean }), shares: ({ model }) => model })
    const LampView = Browser.scene(Lamp.logic({ init: () => ({ lit: true }) })).make({ view: h => h.p.children("lamp") })
    const Deep = Browser.scene(DialLogic).make({
      uses: [Lamp], view: h => h.section(h.get(Lamp)?.lit && h.place(SignView, { key: "lit" }))
    })
    const Lit = Browser.scene(RigLogic).make({ view: h => h.div(h.place(LampView), h.children.dial(Deep)) })
    const story = yield* Story.run(Browser.scene(DeskLogic).make({ view: h => h.main(h.children.rig(Lit)) }))
    yield* story.tick(4)
    const sign = story.state.nodes.find(node => node.path.endsWith("/Dial/Sign:lit"))
    expect(sign?.mounted).toBeLessThan(story.state.tick)
  }))

const Watch = Scene.simulation({ name: "Watch", model: Schema.Struct({ at: Schema.Int }), shares: ({ model }) => model.at })
const WatchLogic = Watch.logic({ init: () => ({ at: 0 }), step: $ => $.evolve({ at: n => n + 1 }) })

it.effect("a view inside a session is told the tick of that session, when it is asked and when it draws", () =>
  Effect.gen(function*() {
    const asked: number[] = []
    const WatchView = Browser.scene(WatchLogic).make({
      view: (h, { at }) => {
        // The watch counts its own ticks.
        expect(h.tick).toBe(at)
        asked.push(at)
        return h.p.children(String(at))
      }
    })
    // The session opens three ticks after the page, so the two clocks differ.
    const Page = Scene.local({ name: "Page", model: Schema.Struct({ at: Schema.Int }) })
    const PageLogic = Page.logic({
      init: () => ({ at: 0 }),
      children: ({ model }) => ({ watch: model.at >= 3 && Session.local(WatchLogic) }),
      step: $ => $.evolve({ at: n => n + 1 })
    })
    const story = yield* Story.run(Browser.scene(PageLogic).make({ view: h => h.main(h.children.watch(WatchView)) }))
    yield* story.tick(6)
    expect(asked.at(-1)).toBe(3)
    expect((yield* story.view(Watch))?.tick).toBe(3)
    expect(story.state.tick).toBe(6)
  }))

it.effect("a view of the only scene of its kind finds none of that kind, when it is asked and when it draws", () =>
  Effect.gen(function*() {
    const found: unknown[] = []
    const Alone = Browser.scene(WatchLogic).make({
      uses: [Watch],
      view: h => {
        found.push(h.get(Watch), h.confirmed.get(Watch))
        return h.p.children("alone")
      }
    })
    const Page = Scene.local({ name: "Page" })
    const PageLogic = Page.logic({ children: () => ({ watch: Session.local(WatchLogic) }) })
    const story = yield* Story.run(Browser.scene(PageLogic).make({ view: h => h.main(h.children.watch(Alone)) }))
    yield* story.tick(3)
    const drawn = (yield* story.view(Watch))!
    found.push(drawn.get("Watch"), drawn.confirmed!.get("Watch"))
    expect(found.length).toBeGreaterThan(4)
    expect(new Set(found)).toEqual(new Set([undefined]))
  }))
