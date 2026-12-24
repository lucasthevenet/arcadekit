import { Particles, Trail } from "arcadekit/particles"
import { Vec2 } from "arcadekit/math"

export function bloom(capacity = 2400) {
  const sparks = Particles.make({
    capacity, seed: 21, rate: 3, lifetime: [38, 90], speed: [.6, 6.5], drag: .022, gravity: Vec2.make(0, .035),
    spin: [-.1, .1], size: [6, 1], colors: [0xff8a91, 0xffcc69, 0x7bf1da, 0xb891ff]
  })
  const trail = Trail.make({ capacity: 68, lifetime: 68, minDistance: 2 })
  return { sparks, trail }
}
