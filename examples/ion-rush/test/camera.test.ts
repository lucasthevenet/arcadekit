import { expect, it } from "@effect/vitest"
import { DirectionalLight, Group, PerspectiveCamera, Scene } from "three"
import { raceCamera } from "../src/world/camera.ts"
import { sunlight } from "../src/world/lighting.ts"
import { frame } from "../src/world/track.ts"

const grid = frame(0)
const shot = {
  d: 0,
  x: 0,
  speed: 0,
  boost: 0,
  lean: 0,
  time: 0,
  narrow: false,
  reducedMotion: false
}

it("settles before launch and skips the sweep and lean with reduced motion", () => {
  const chase = raceCamera(grid, shot)
  expect(raceCamera(grid, { ...shot, time: -3 })).not.toEqual(chase)
  expect(raceCamera(grid, { ...shot, time: -0.3 })).toEqual(chase)
  expect(raceCamera(grid, { ...shot, lean: 1 }).rotation).not.toEqual(chase.rotation)
  expect(raceCamera(grid, { ...shot, time: -3, reducedMotion: true, lean: 1 })).toEqual(chase)
})

it("keeps the pilot and both wingtips in frame during the countdown", () => {
  for (const aspect of [390 / 844, 16 / 9]) {
    const camera = new PerspectiveCamera(57, aspect)
    for (let tick = -180; tick <= 0; tick += 6) {
      const pose = raceCamera(grid, { ...shot, time: tick / 60, narrow: aspect < 1 })
      camera.position.copy(pose.eye)
      camera.quaternion.copy(pose.rotation)
      camera.fov = pose.fov
      camera.updateProjectionMatrix()
      camera.updateMatrixWorld()
      for (const x of [-2, 0, 2]) {
        const projected = grid.at(x, 1.06).project(camera)
        expect(Math.max(Math.abs(projected.x), Math.abs(projected.y))).toBeLessThan(1)
        expect(projected.z).toBeLessThan(1)
      }
    }
  }
})

it("aims the shadow camera when the race view groups its light", () => {
  const scene = new Scene()
  const sun = new DirectionalLight()
  scene.add(new Group().add(sun))
  const key = sunlight()
  const track = frame(840)
  sun.position.fromArray(key.follow(track, 2048))
  key.aim(scene)
  const ahead = track.origin.clone().addScaledVector(track.forward, 37)
  expect(sun.target.position.distanceTo(ahead)).toBeLessThan(0.1)
})
