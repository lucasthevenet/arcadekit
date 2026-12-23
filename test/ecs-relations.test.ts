import { strict as assert } from "node:assert"
import { Effect } from "effect"
import { it } from "@effect/vitest"
import { Scene, Session } from "arcadekit"
import { Component, Phase, Prefab, Query, Relation, System, World } from "arcadekit/ecs"
import { Story } from "arcadekit/testing"

const Node = Component.tag("Node")
const Unit = Prefab.make("Unit", { node: Node })
const Nodes = Query.make({ with: [Node] })
const Parent = Relation.parent("Parent", { onDelete: "cascade" })
const Follows = Relation.one("Follows")
const Team = Relation.many("Team")
const Locked = Relation.one("Locked", { onDelete: "restrict" })
const relations = [Parent, Follows, Team, Locked] as const
const tree = World.define({ components: [Node], relations })
const Tree = Scene.simulation({ name: "Tree", world: tree })
const TreeLogic = Tree.logic({
  init({ world: w }) {
    const a = w.spawn(Unit, {})
    const b = w.spawn(Unit, {})
    const c = w.spawn(Unit, {})
    const d = w.spawn(Unit, {})
    w.relate(b, Parent, a)
    w.relate(c, Parent, b)
    w.relate(d, Follows, c)
    w.relate(d, Team, c)
    w.relate(d, Team, a)
    return {}
  }
})

it.effect("one outgoing link, many links, deterministic reverse lookup and parent cycle checks", () => Effect.gen(function*() {
  const w = (yield* Story.simulate(TreeLogic)).world(Tree)!
  const ids = w.rows(Nodes).map(row => row.entity)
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
  const w = (yield* Story.simulate(TreeLogic)).world(Tree)!
  const ids = w.rows(Nodes).map(row => row.entity)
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
  const story = yield* Story.simulate(TreeLogic)
  const first = story.world(Tree)!
  const save = story.checkpoint()
  story.restore(save)
  assert.equal(story.checkpoint(), save)
  const copy = story.world(Tree)!
  assert.equal(copy.has(first.rows(Nodes)[0]!.entity), false)
  const ids = copy.rows(Nodes).map(row => row.entity)
  assert.deepEqual(copy.targets(ids[2]!, Parent), [ids[1]])
  for (const bad of [[0, 2], [0, 42], [1, 0]]) {
    const json = JSON.parse(save)
    json.nodes[0].world.links[0].push(bad)
    assert.throws(() => story.restore(JSON.stringify(json)), Session.InvalidCheckpoint)
  }
}))

it.effect("systems can follow only declared relations and link edits are deferred", () => Effect.gen(function*() {
  const report: number[] = []
  const link = System.define("Link", { phase: Phase.motion, commands: true, query: Nodes, relations: [Team] })
    .make($ => {
      $.rows.forEach(({ entity }) => {
        $.relate(entity, Team, entity)
        report.push($.sources(entity, Team).length)
        assert.throws(() => $.targets(entity, Parent as never), /Undeclared/)
      })
    })
  const check = System.define("Check", { phase: Phase.contacts, query: Nodes, relations: [Team] }).make($ => {
    $.rows.forEach(({ entity }) => { report.push($.sources(entity, Team).length) })
  })
  const world = World.define({ components: [Node], relations, systems: [check, link] })
  const Links = Scene.simulation({ name: "Links", world })
  const story = yield* Story.simulate(Links.logic({ init({ world }) { world.spawn(Unit, {}); return {} } }))
  story.tick()
  assert.deepEqual(report, [0, 1])
}))
