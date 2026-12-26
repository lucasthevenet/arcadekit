import { strict as assert } from "node:assert"
import { Effect } from "effect"
import { it } from "@effect/vitest"
import { Node, Session } from "arcadekit"
import { Component, Phase, Prefab, Query, Relation, System, World } from "arcadekit/ecs"
import { Story } from "arcadekit/testing"

const Knot = Component.tag("Knot")
const Unit = Prefab.make("Unit", { knot: Knot })
const Knots = Query.make({ with: [Knot] })
const Parent = Relation.parent("Parent", { onDelete: "cascade" })
const Follows = Relation.one("Follows")
const Team = Relation.many("Team")
const Locked = Relation.one("Locked", { onDelete: "restrict" })
const relations = [Parent, Follows, Team, Locked] as const
const tree = World.define({ components: [Knot], relations })
class Tree extends Node.Service<Tree>()("Tree", {
  make: () => Effect.map(World.add("World", tree, w => {
    const a = w.spawn(Unit, {})
    const b = w.spawn(Unit, {})
    const c = w.spawn(Unit, {})
    const d = w.spawn(Unit, {})
    w.relate(b, Parent, a)
    w.relate(c, Parent, b)
    w.relate(d, Follows, c)
    w.relate(d, Team, c)
    w.relate(d, Team, a)
  }), held => held.view)
}) {}
const Game = Node.simulation(Tree)

it.effect("one outgoing link, many links, deterministic reverse lookup and parent cycle checks", () => Effect.gen(function*() {
  const w = (yield* Story.simulate(Game)).read(view => view)
  const ids = w.rows(Knots).map(row => row.entity)
  const a = ids[0]!, b = ids[1]!, c = ids[2]!, d = ids[3]!
  assert.deepEqual(w.targets(d, Team), [a, c])
  assert.deepEqual(w.sources(c, Team), [d])
  assert.deepEqual(w.targets(b, Parent), [a])
  assert.throws(() => tree.commands(w, $ => $.relate(d, Follows, a)), /one target/)
  assert.throws(() => tree.commands(w, $ => $.relate(a, Parent, c)), /Cycle/)
  assert.throws(() => tree.commands(w, $ => $.relate(a, Parent, a)), /Cycle/)
  assert.throws(() => tree.commands(w, $ => $.relate(d, Team, a)), /Duplicate/)
  const moved = tree.commands(w, $ => {
    $.unrelate(c, Parent, b)
    $.relate(c, Parent, a)
  })
  assert.deepEqual(moved.sources(a, Parent), [b, c])
  assert.deepEqual(w.sources(a, Parent), [b])
}))

it.effect("deletion computes the complete cascade, checks surviving references and clears dangling edges", () => Effect.gen(function*() {
  const w = (yield* Story.simulate(Game)).read(view => view)
  const ids = w.rows(Knots).map(row => row.entity)
  const a = ids[0]!, b = ids[1]!, c = ids[2]!, d = ids[3]!
  const lock = tree.commands(w, $ => $.relate(d, Locked, c))
  assert.throws(() => tree.commands(lock, $ => $.despawn(a)), /restricted by Locked/)
  assert.equal(lock.size, 4)
  const local = tree.commands(w, $ => $.relate(b, Locked, c))
  const next = tree.commands(local, $ => $.despawn(a))
  assert.equal(next.size, 1)
  assert.ok(next.has(d))
  assert.deepEqual(next.targets(d, Follows), [])
  assert.deepEqual(next.targets(d, Team), [])
  assert.deepEqual(w.targets(d, Team), [a, c])
  assert.throws(() => tree.commands(next, $ => $.relate(d, Follows, c)), /Stale/)
  const recycled = tree.commands(next, $ => { $.spawn(Unit, {}) })
  assert.deepEqual(recycled.targets(d, Follows), [])
}))

it.effect("relation checkpoints restore new identities and reject cycles or absent endpoints", () => Effect.gen(function*() {
  const story = yield* Story.simulate(Game)
  const first = story.read(view => view)
  const save = story.checkpoint()
  story.restore(save)
  assert.equal(story.checkpoint(), save)
  const copy = story.read(view => view)
  assert.equal(copy.has(first.rows(Knots)[0]!.entity), false)
  const ids = copy.rows(Knots).map(row => row.entity)
  assert.deepEqual(copy.targets(ids[2]!, Parent), [ids[1]])
  for (const bad of [[0, 2], [0, 42], [1, 0]]) {
    const json = JSON.parse(save)
    json.tree.root.children[0].cells[0].links[0].push(bad)
    assert.throws(() => story.restore(JSON.stringify(json)), Session.InvalidCheckpoint)
  }
}))

it.effect("systems can follow only declared relations and link edits are deferred", () => Effect.gen(function*() {
  const report: number[] = []
  const link = System.define("Link", { phase: Phase.motion, commands: true, query: Knots, relations: [Team] })
    .make($ => {
      $.rows.forEach(({ entity }) => {
        $.relate(entity, Team, entity)
        report.push($.sources(entity, Team).length)
        assert.throws(() => $.targets(entity, Parent as never), /Undeclared/)
      })
    })
  const check = System.define("Check", { phase: Phase.contacts, query: Knots, relations: [Team] }).make($ => {
    $.rows.forEach(({ entity }) => { report.push($.sources(entity, Team).length) })
  })
  const world = World.define({ components: [Knot], relations, systems: [check, link] })
  class Links extends Node.Service<Links>()("Links", {
    make: () => Effect.asVoid(World.add("World", world, world => void world.spawn(Unit, {})))
  }) {}
  const story = yield* Story.simulate(Node.simulation(Links))
  story.tick()
  assert.deepEqual(report, [0, 1])
}))
