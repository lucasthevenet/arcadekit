import { strict as assert } from "node:assert"
import { Effect } from "effect"
import { it } from "@effect/vitest"
import { Behavior, Entity, Relation, Scene, Session, World } from "arcadekit"
import { Story } from "arcadekit/testing"

const Parent = Relation.parent("Parent", { onDelete: "cascade" })
const Follows = Relation.one("Follows")
const Team = Relation.many("Team")
const Locked = Relation.one("Locked", { onDelete: "restrict" })
const Unit = Entity.make("Unit", { has: { parent: Parent, follows: Follows, team: Team, locked: Locked } })
const free = { parent: null, follows: null, team: [], locked: null }
const tree = World.make({ entities: [Unit] })
const Tree = Scene.simulation({ name: "Tree", entities: [Unit] })
const plant = (w: World.Builder<typeof Unit | typeof Team>) => {
  // What an entity points at is part of its spawn. A link made later is an edit of its own.
  const a = w.spawn(Unit, free)
  const b = w.spawn(Unit, { ...free, parent: a })
  const c = w.spawn(Unit, { ...free, parent: b })
  const d = w.spawn(Unit, { ...free, follows: c, team: [c] })
  w.relate(d, Team, a)
}
const TreeLogic = Tree.logic({ init: ({ world }) => plant(world) })

it("one outgoing link, many links, deterministic reverse lookup and parent cycle checks", () => {
  const w = tree.initial(plant)
  const ids = w.rows(Unit).map(row => row.entity)
  const a = ids[0]!, b = ids[1]!, c = ids[2]!, d = ids[3]!
  assert.deepEqual(w.targets(d, Team), [a, c])
  assert.deepEqual(w.sources(c, Team), [d])
  assert.deepEqual(w.targets(b, Parent), [a])
  assert.throws(() => tree.edit(w, $ => $.relate(d, Follows, a)), /one target/)
  assert.throws(() => tree.edit(w, $ => $.relate(a, Parent, c)), /Cycle/)
  assert.throws(() => tree.edit(w, $ => $.relate(a, Parent, a)), /Cycle/)
  assert.throws(() => tree.edit(w, $ => $.relate(d, Team, a)), /Duplicate/)
  const moved = tree.edit(w, $ => {
    $.unrelate(c, Parent, b)
    $.relate(c, Parent, a)
  })
  assert.deepEqual(moved.sources(a, Parent), [b, c])
  assert.deepEqual(w.sources(a, Parent), [b])
})

it("deletion computes the complete cascade, checks surviving references and clears dangling edges", () => {
  const w = tree.initial(plant)
  const ids = w.rows(Unit).map(row => row.entity)
  const a = ids[0]!, b = ids[1]!, c = ids[2]!, d = ids[3]!
  const lock = tree.edit(w, $ => $.relate(d, Locked, c))
  assert.throws(() => tree.edit(lock, $ => $.despawn(a)), /restricted by Locked/)
  assert.equal(lock.size, 4)
  const local = tree.edit(w, $ => $.relate(b, Locked, c))
  const next = tree.edit(local, $ => $.despawn(a))
  assert.equal(next.size, 1)
  assert.ok(next.has(d))
  assert.deepEqual(next.targets(d, Follows), [])
  assert.deepEqual(next.targets(d, Team), [])
  assert.deepEqual(w.targets(d, Team), [a, c])
  // A link to what is gone is no link.
  assert.deepEqual(tree.edit(next, $ => $.relate(d, Follows, c)).targets(d, Follows), [])
  const recycled = tree.edit(next, $ => { $.spawn(Unit, free) })
  assert.deepEqual(recycled.targets(d, Follows), [])
})

it.effect("relation checkpoints restore every link and reject cycles or absent endpoints", () => Effect.gen(function*() {
  const story = yield* Story.simulate(TreeLogic)
  const first = story.world(Tree)!
  const save = story.checkpoint()
  story.restore(save)
  assert.equal(story.checkpoint(), save)
  const copy = story.world(Tree)!
  assert.deepEqual(copy.rows(Unit), first.rows(Unit))
  const ids = copy.rows(Unit).map(row => row.entity)
  assert.deepEqual(copy.targets(ids[2]!, Parent), [ids[1]])
  for (const bad of [[0, 2], [0, 42], [1, 0]]) {
    const json = JSON.parse(save)
    json.nodes[0].world.links[0].push(bad)
    assert.throws(() => story.restore(JSON.stringify(json)), Session.InvalidCheckpoint)
  }
}))

it.effect("a rule reads whom its entity points at, and a link it makes is there from the next phase on", () => Effect.gen(function*() {
  const report: unknown[] = []
  const Link = Behavior.make("Link", {
    read: { team: Team }, phase: "motion",
    step: ({ entity, team, relate, sources }) => {
      if (team.length === 0) relate(entity, Team, entity)
      report.push(["motion", team.length, sources(entity, Team).length])
    }
  })
  const Check = Behavior.make("Check", {
    read: { team: Team }, phase: "contacts", step: ({ team, entity }) => { report.push(["contacts", Entity.same(team[0]!, entity)]) }
  })
  const Loner = Entity.make("Loner", { has: { team: Team, link: Link, check: Check } })
  const Links = Scene.simulation({ name: "Links", entities: [Loner] })
  const story = yield* Story.simulate(Links.logic({ init: ({ world }) => { world.spawn(Loner, { team: [] }) } }))
  story.tick()
  assert.deepEqual(report, [["motion", 0, 0], ["contacts", true]])
}))

it("an entity points only with a relation it has", () => {
  const Stone = Entity.make("Stone", {})
  const world = World.make({ entities: [Stone, Unit] })
  assert.throws(() => world.initial(w => { w.relate(w.spawn(Stone), Follows, w.spawn(Stone)) }), /Stone cannot point at anything with Follows/)
})
