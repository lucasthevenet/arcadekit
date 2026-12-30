import { Option } from "effect"
import { expect, it } from "vitest"
import { Quat } from "arcadekit/math"
import { Body, Shape } from "arcadekit/physics/3d"
import { random, rowsOf, Scene, settings, withSolver } from "./scene.ts"

it("never holds a character on a slope that is too steep to stand on, wherever it starts", () => withSolver(solver => {
  const r = random(5), set = settings(), held: number[] = []
  for (let match = 0; match < 1500; match++) {
    const scene = new Scene(), slope = r.between(0.8, 1.3), turn = r.between(-3, 3)
    scene.spawn(Body.fixed({ shape: Shape.box(12, 1, 12) }), {
      x: 0, y: 0, z: 0, rotation: Quat.multiply(Quat.fromAxisAngle({ x: 0, y: 1, z: 0 }, turn), Quat.fromAxisAngle({ x: 0, y: 0, z: 1 }, slope))
    })
    const character = scene.spawn(Body.kinematic({ shape: match % 2 ? Shape.capsule(0.8, 0.3) : Shape.box(0.6, 1.4, 0.6) }), { x: 0, y: r.between(1, 2.5), z: 0 })
    const snapshot = solver.step(set, undefined, rowsOf(scene.rows), 1 / 60)
    const { movement } = Option.getOrThrow(solver.restore(set, snapshot).moveCharacter(character.entity, { x: 0, y: -0.03, z: 0 }))
    if (movement.x === 0 && movement.y === 0 && movement.z === 0) held.push(match)
  }
  expect(held).toEqual([])
}))
