import type { Scene } from "arcadekit"
import {
  air, blocked, canExtend, capacity, Diver, Move, ReefRunner, Respec, Restart, tiles, Train, vault, width, won, type Skill
} from "./progression.ts"

// A move or upgrade takes one turn. Animation and facing stay local to this view.
let state = ReefRunner.initial({})
const el = (id: string) => document.getElementById(id)!
const button = (id: string) => el(id) as HTMLButtonElement
const cell = (i: number) => button("cell-" + i)
const sub = el("diver")
const label = (id: string, text: string) => { el(id).textContent = text }

function render(note?: string) {
  const m = state.model
  const view = Diver.view(m.diver)
  const unlocked = Diver.unlocked(m.diver, "Vault")
  const done = won(m)
  label("level", "Level " + view.level)
  label("xp", m.diver.xp + " / " + Diver.maxXp + " XP")
  label("air", air(m) + " / " + capacity(m))
  label("points", view.points + (view.points === 1 ? " point" : " points"))
  el("xpFill").style.width = m.diver.xp / Diver.maxXp * 100 + "%"
  el("airFill").style.width = air(m) / capacity(m) * 100 + "%"
  el("airFill").classList.toggle("low", air(m) <= 3)
  el("victory").hidden = !done
  if (done) label("score", m.moves + " moves · " + air(m) + " air left")
  label("goal", done ? "Treasure recovered!" : unlocked ? "Vault unlocked! Swim to the chest." :
    "Open the vault at level 5. " + view.remaining + " XP to level " + (view.level + 1) + ".")
  const goal = document.querySelector(".goal use")!
  goal.setAttribute("href", unlocked ? "#art-vault" : "#art-lock")
  const cells = new Set(m.remaining)
  for (const [i, tile] of tiles.entries()) {
    const b = cell(i)
    const here = i === m.position
    const hasPearl = cells.has(i)
    b.disabled = !!blocked(m, i)
    b.classList.toggle("here", here)
    b.classList.toggle("empty", !hasPearl && tile !== "V" && tile !== "#")
    const description = here ? "Submarine" : tile === "#" ? "Coral" :
      i === vault ? (unlocked ? "Open vault" : "Locked vault") :
      hasPearl ? (tile === "G" ? "Golden pearl, 30 XP" : "Pearl, 10 XP") : "Open water"
    b.setAttribute("aria-label", description + ", row " + (1 + Math.floor(i / width)) + ", column " + (1 + i % width))
  }
  cell(vault).classList.toggle("unlocked", unlocked)
  sub.style.transform = `translate(${m.position % width * 100}%,${Math.floor(m.position / width) * 100}%)`
  for (const skill of Diver.skills) {
    const b = button(skill)
    const { rank, failure, cost, ready } = Diver.status(m.diver, skill)
    b.disabled = !ready || done
    b.classList.toggle("owned", rank > 0)
    b.classList.toggle("max", cost === null)
    b.classList.toggle("needs", failure?._tag === "LevelRequired" || failure?._tag === "Prerequisite")
    b.querySelectorAll(".ranks i").forEach((marker, i) => marker.classList.toggle("filled", i < rank))
    const price = cost === 1 ? "1 point" : cost + " points"
    label(skill + "Cost", cost === null ? "Max rank" :
      failure?._tag === "LevelRequired" ? "Level " + failure.level + " required" :
      failure?._tag === "Prerequisite" ? "Needs " + failure.requires :
      ready && !done ? "Spend " + price : price)
  }
  button("respec").disabled = !view.spent || done
  const hint = !m.moves ? "Tap a glowing tile to move. Each move uses 1 air." :
    unlocked ? "Reach the golden vault before your air runs out." : "Collect pearls to level up and earn upgrade points."
  const stranded = air(m) === 0
  label("notice", done ? "Dive complete! Try reaching the vault in fewer moves." :
    stranded ? canExtend(m) ? "Out of air. Put more points into Tank to keep going." : "Out of air! Restart to try a new route." :
    note ?? hint)
  el("notice").classList.toggle("warn", stranded && !done)
}

function play(message: Scene.Intent<typeof ReefRunner.spec>) {
  const before = state.model
  const frame = ReefRunner.step(state, { messages: [message].map(ReefRunner.local) })
  state = frame.state
  const reason = frame.events.find(e =>
    e._tag === "NeedFins" || e._tag === "Locked" || e._tag === "Finished" ||
    e._tag === "Unreachable" || e._tag === "OutOfAir" || e._tag === "Blocked")
  if (reason) {
    if (reason._tag === "NeedFins") render("Upgrade Fins to swim diagonally.")
    if (reason._tag === "Locked") render("Reach level 5 to unlock the vault.")
    return
  }
  if (message._tag === "Restart") {
    sub.classList.remove("left")
    return render()
  }
  if (message._tag === "Respec") return render("Points returned. Choose your new upgrades.")
  if (message._tag === "Train") return render({
    Fins: "Fins equipped! Tap a diagonal tile or use Q, E, Z and C.",
    Tank: "Tank upgraded! You can swim 4 more moves.",
    Magnet: "Magnet equipped! Each move also collects pearls directly beside you."
  }[message.skill])
  const delta = message.to % width - before.position % width
  if (delta) sub.classList.toggle("left", delta < 0)
  const earned = state.model.diver.xp - before.diver.xp
  const levels = frame.events.flatMap(e => e._tag === "LeveledUp" ? [e.level] : [])
  if (frame.events.some(e => e._tag === "Unlocked")) return render("Level 5! The vault is open. Swim to the chest.")
  if (levels.length) return render("+" + earned + " XP · Level " + levels.at(-1) + "! Choose an upgrade.")
  render(earned ? "+" + earned + " XP · " + Diver.view(state.model.diver).remaining + " XP to the next level." : undefined)
}
for (const i of tiles.keys()) cell(i).onclick = () => play(new Move({ to: i }))
for (const skill of Diver.skills) button(skill).onclick = () => play(new Train({ skill }))
button("reset").onclick = button("again").onclick = () => play(new Restart())
button("respec").onclick = () => play(new Respec())
const directions: Record<string, readonly [number, number]> = {
  ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
  KeyA: [-1, 0], KeyD: [1, 0], KeyW: [0, -1], KeyS: [0, 1],
  KeyQ: [-1, -1], KeyE: [1, -1], KeyZ: [-1, 1], KeyC: [1, 1]
}
const upgrades: Record<string, Skill> = { Digit1: "Fins", Digit2: "Tank", Digit3: "Magnet" }
window.addEventListener("keydown", e => {
  if (e.altKey || e.ctrlKey || e.metaKey || e.repeat) return
  if (e.code === "KeyR") return button("reset").click()
  const skill = upgrades[e.code]
  if (skill) return button(skill).click()
  const direction = directions[e.code]
  if (!direction) return
  e.preventDefault()
  const [dx, dy] = direction
  const { position } = state.model
  const to = position + dx + width * dy
  if (to >= 0 && to < tiles.length && position % width + dx === to % width) play(new Move({ to }))
})
render()
