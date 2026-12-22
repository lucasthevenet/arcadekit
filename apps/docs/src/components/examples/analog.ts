import { Actions } from "arcadekit"

export function response(deadZone: number) {
  const Helm = Actions.actions("helm", {
    steer: Actions.axis([Actions.padAxis("LeftX", { deadZone, curve: 1.4 })], { steps: 64 })
  })
  const seat = Actions.sampler({ actions: [Helm] })
  const sample = (stick: number) => Actions.read(seat.sample([{ axes: [stick], buttons: [] }]), Helm.steer)
  const points = Array.from({ length: 201 }, (_, x) => `${x},${50 - sample((x - 100) / 100) * 50}`)
  return { sample, points: points.join(" ") }
}
