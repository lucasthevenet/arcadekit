/** Two players and one coin. Who gets it is a question about both of them, so a system answers it. */
import { Schema } from "effect"
import { Behavior, Component, Entity, Field, Input, Message, Player, Scene, System } from "arcadekit"
import { Vec2 } from "arcadekit/math"
import { Position } from "./parts.ts"
import { Coin } from "./spin.ts"

export const Feet = Input.actions("Feet", { Run: Input.axis([Input.keys("KeyA", "KeyD")]) })

/** Whose score a coin counts for. */
export const Runner = Component.value("Runner", Player.Id)

export const Run = Behavior.make("Run", {
  state: { speed: Field.f32(4) },
  write: [Position],
  input: Feet,
  step: ({ state, position, input, dt }) => { position.x += input.Run * state.speed * dt }
})
export const Racer = Entity.make("Racer", { has: [Position, Runner, Run] })

/** A racer has got a coin. */
export class Taken extends Message.make("Taken", { player: Player.Id }) {}
/** Somebody has more points now, for whoever outside wants to know. */
export class Scored extends Message.make("Scored", { player: Player.Id, points: Schema.Int }) {}

/** The nearest racer gets a coin. At equal distances it is the one that was spawned first. */
export const Collect = System.make("Collect", {
  queries: { coins: Coin, racers: Racer },
  emits: [Taken],
  step: ({ queries, despawn, emit }) => {
    queries.coins.forEach(coin => {
      let best: Player.Id | undefined, reach = 0.5
      queries.racers.forEach(({ position, runner }) => {
        const distance = Vec2.distance(position, coin.position)
        if (distance >= reach) return
        reach = distance
        best = runner
      })
      if (best === undefined) return
      despawn(coin.entity)
      emit(new Taken({ player: best }))
    })
  }
})

export const Track = Scene.simulation({
  name: "Track",
  entities: [Coin, Racer],
  systems: [Collect],
  model: Schema.Struct({ points: Schema.Record(Player.Id, Schema.Int) }),
  accepts: [Taken],
  emits: [Scored]
})

export const TrackLogic = Track.logic({
  init: ({ world, players }) => {
    players.forEach((owner, i) => world.spawn(Racer, { owner, runner: owner, position: { x: i === 0 ? -2 : 2.05, y: 0 } }))
    world.spawn(Coin, { position: { x: 0, y: 0 } })
    return { points: Object.fromEntries(players.map(player => [player, 0])) }
  },
  on: {
    Taken: ($, { player }) => {
      const points = ($.model.points[player] ?? 0) + 1
      return $.evolve({ points: all => ({ ...all, [player]: points }) }).emit(new Scored({ player, points }))
    }
  }
})

/** Another scene, which knows of the track only that somebody scored. */
export const Crowd = Scene.simulation({ name: "Crowd", model: Schema.Struct({ cheers: Schema.Int }) })
export const CrowdLogic = Crowd.logic({
  uses: [Track],
  init: () => ({ cheers: 0 }),
  on: { Track: { Scored: $ => $.evolve({ cheers: cheers => cheers + 1 }) } }
})

export const Stadium = Scene.simulation({ name: "Stadium" })
export const StadiumLogic = Stadium.logic({
  children: () => ({ track: Scene.child(TrackLogic), crowd: Scene.child(CrowdLogic) })
})
