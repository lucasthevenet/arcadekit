/**
 * Lantern Reef: a survey two pilots dive, where neither page is ever told the whole reef.
 *
 * The simulation runs on the authority alone. Every peer selects `Session.replica`, so what reaches it is a
 * projection of the committed tree made for its own member: the public scores, the submarines, the specimens inside
 * its own sonar ring, and its own next order. A pilot's order and its progress toward a set never leave the host for
 * anyone else, and a spectator is told nothing of either pilot's orders at all.
 */
import { Schema } from "effect"
import { Actions, Message, Player, Scene } from "arcadekit"
import { Interest, Replica } from "arcadekit/replication"

/** The room both ends name. A kernel session takes its match id from the room the tree asked for. */
export const room = "reef"
export const signature = "lantern-reef/1"
export const width = 960, height = 480, range = 210, hz = 30

const kinds = ["Starfish", "Scallop", "Pearl"] as const
const kind = Schema.Literals(kinds)
const point = { x: Schema.Finite, y: Schema.Finite }
const hull = { ...point, facing: Schema.Finite }
export type Treasure = typeof kind.Type

/** The sonar inside the page, in fractions of it, so a finger dragged over the reef aims a submarine. */
const sonar = { x: 0, y: 0.2, width: 1, height: 0.72 }

/** Steering. A drag on the sonar aims the submarine; the keys push it. */
export const Dive = Actions.actions("reef", {
  x: Actions.axis([Actions.keys("ArrowLeft", "ArrowRight"), Actions.keys("KeyA", "KeyD"), Actions.padAxis("LeftX")]),
  y: Actions.axis([Actions.keys("ArrowUp", "ArrowDown"), Actions.keys("KeyW", "KeyS"), Actions.padAxis("LeftY")]),
  aimX: Actions.axis([Actions.pointer("x", { zone: sonar })], { steps: 255 }),
  aimY: Actions.axis([Actions.pointer("y", { zone: sonar })], { steps: 255 }),
  /** Held while a finger or the mouse is on the sonar, which is when the submarine steers to it. */
  point: Actions.button([Actions.press({ zone: sonar })])
})

/** One pilot took one specimen, so the reef puts that site on its cooldown. */
export class Taken extends Message.make("Taken", { input: { site: Schema.Int } }) {}

const site = Schema.Struct({ ...point, kind, ready: Schema.Int })
const places = [
  [400, 240], [560, 240], [165, 225], [785, 225], [310, 364], [650, 364],
  [95, 114], [220, 96], [340, 116], [466, 80], [602, 116], [740, 96], [865, 114],
  [76, 318], [192, 365], [414, 386], [530, 340], [752, 365], [884, 318],
  [90, 198], [490, 168], [882, 198], [262, 168], [702, 168], [466, 297]
] as const
const clamp = (x: number, low: number, high: number) => Math.max(low, Math.min(x, high))

/** The reef itself: where the specimens are, and which of them are still there. */
export const Reef = Scene.simulation({
  name: "LanternReef",
  model: Schema.Struct({ sites: Schema.Array(site) }),
  messages: [Taken],
  shares: ({ model }) => model
})

/**
 * One pilot. Its model carries its own order and its progress, which is exactly the part no other member may know,
 * and the key is the member the room gave it, so each pilot's own controls reach its own submarine.
 */
export const Pilot = Scene.simulation({
  name: "Pilot",
  key: Player.Id,
  props: Schema.Struct({ slot: Schema.Int }),
  model: Schema.Struct({ ...hull, target: kind, count: Schema.Int }),
  input: { x: Dive.x, y: Dive.y, aimX: Dive.aimX, aimY: Dive.aimY, point: Dive.point },
  shares: ({ model }) => ({ x: model.x, y: model.y, facing: model.facing }),
  invariants: { onTheReef: ({ model }) => model.x >= 36 && model.x <= width - 36 }
})

export const PilotLogic = Pilot.logic({
  uses: [Reef],
  // Each seat dives on its own side of the reef, with a first order of its own.
  init: $ => $.props.slot === 0
    ? { x: 300, y: 240, facing: 1, target: "Starfish" as const, count: 0 }
    : { x: 660, y: 240, facing: -1, target: "Scallop" as const, count: 0 },
  step($) {
    const steering = $.input.point
    const dx = steering ? (($.input.aimX + 1) * width / 2 - $.model.x) / 6 : $.input.x
    const dy = steering ? (($.input.aimY + 1) * height / 2 - $.model.y) / 6 : $.input.y
    const speed = 6 / Math.max(1, Math.hypot(dx, dy))
    const x = clamp($.model.x + dx * speed, 36, width - 36)
    const y = clamp($.model.y + dy * speed, 40, height - 40)
    const facing = Math.abs(dx) < 0.01 ? $.model.facing : Math.sign(dx)
    const found = $.get(Reef).sites.findIndex(it =>
      it.kind === $.model.target && it.ready <= $.tick && Math.hypot(x - it.x, y - it.y) < 27)
    if (found < 0) return $.evolve({ x: () => x, y: () => y, facing: () => facing })
    // Keep the next order private and choose a different specimen on each pickup.
    const target = kinds[(kinds.indexOf($.model.target) + 1 + Math.floor($.random() * 2)) % kinds.length]!
    return $.set({ x, y, facing, target, count: $.model.count + 1 }).send(Reef, new Taken({ site: found }))
  }
})

export const ReefLogic = Reef.logic({
  uses: [Pilot],
  children: ({ players }) => ({ pilots: players.map((key, slot) => Scene.child(PilotLogic, { key, props: { slot } })) }),
  init: $ => {
    const offset = () => Math.floor($.random() * 17) - 8
    return { sites: places.map(([x, y], i) => ({ x: x + offset(), y: y + offset(), kind: kinds[i % 3]!, ready: 0 })) }
  },
  update: {
    Taken: ($, { site }) =>
      $.evolve({ sites: all => all.map((it, i) => i === site ? { ...it, ready: $.tick + 10 * hz } : it) })
  }
})

// ---------------------------------------------------------------------------------------------------------------------
// What a peer is allowed to know, and nothing besides.
// ---------------------------------------------------------------------------------------------------------------------

const sub = Schema.TaggedStruct("Sub", { ...hull, slot: Schema.Int })
const find = Schema.TaggedStruct("Find", { ...point, kind })
const entity = Schema.Union([sub, find])
const score = Schema.Struct({ amber: Schema.Int, aqua: Schema.Int })
const order = Schema.Struct({ target: kind, count: Schema.Int })
export type Contact = typeof entity.Type
export type Chart = Replica.View<typeof score.Type, Contact, typeof order.Type>

export const ChartView = Replica.define({
  name: "Chart", version: 1, entity, shared: score, owner: order
})

/** The scene every peer shows: one node whose model is the newest chart its member was sent. */
export const Chart = ChartView.scene

/** Completed sets are public; the order that earns them is not. */
const sets = (count: number | undefined) => Math.floor((count ?? 0) / 5)

export const survey = ChartView.project(ReefLogic, {
  keyframeEvery: hz * 5,
  shared: $ => ({
    amber: sets($.roster[0] === undefined ? 0 : $.get(Pilot, $.roster[0])?.count),
    aqua: sets($.roster[1] === undefined ? 0 : $.get(Pilot, $.roster[1])?.count)
  }),
  owner($, { member }) {
    const mine = $.get(Pilot, member)
    return { target: mine?.target ?? "Starfish", count: (mine?.count ?? 0) % 5 }
  },
  *entities($, player) {
    for (const [member, { x, y, facing }] of $.all(Pilot)) {
      yield { id: member as string, value: { _tag: "Sub", x, y, facing, slot: $.roster.indexOf(member) } as const }
    }
    // A spectator sees the submarines and the scores. The specimens are what the pilots are paid to find.
    if (player === null) return
    for (const [index, { x, y, ready, kind }] of $.model.sites.entries()) {
      if (ready <= $.tick) yield { id: "site-" + index, value: { _tag: "Find", x, y, kind } as const }
    }
  },
  id: row => row.id,
  interest($, player) {
    const mine = player === null ? undefined : $.get(Pilot, player)
    const nearby = mine && Interest.radius(mine, { enter: range, exit: range + 12 })
    return ({ value }, known) => value._tag === "Sub" || (nearby !== undefined && nearby(value, known))
  },
  entity: row => row.value
})
