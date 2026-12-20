import { Choose, Draft, Orchard, bonus, fruit, hare, prices, type Fruit } from "./turns.ts"

let state = Orchard.initial({})
let summary = false
const get = (id: string) => document.getElementById(id)!
const label = (id: string, text: string) => { get(id).textContent = text }
const button = (id: string) => get(id) as HTMLButtonElement

function render() {
  const { turns, picks, guesses, scores, left } = state.model
  const { phase, round, finished } = Draft.view(turns)
  const shown = summary && !finished ? round - 1 : round
  const predict = phase === "Predict" && !summary
  label("round", "Round " + shown + " of 3")
  label("phase", finished ? "Results" : summary ? "Harvest" : predict ? "Predict" : "Pick")
  label("prompt", finished ? scores.Fox > scores.Hare ? "You win!" : scores.Hare > scores.Fox ? "Hare wins!" : "A perfect tie!" :
    summary ? "The " + left!.toLowerCase() + " stayed behind" : predict ? "Which fruit will be left?" : "Pick one fruit to keep")
  label("hint", summary ? "Correct predictions earn " + bonus + " bonus points." :
    predict ? "Both players predict before either picks. Guess right for +" + bonus + " points." :
    turns.order[0] === "Fox" ? "You pick first. Hare will take one of the other two." : "Hare picked first. Choose from the two remaining fruits.")
  for (const player of Draft.players) {
    label(player, String(scores[player]))
    const guess = guesses[player]
    label(player + "Guess", predict ? "Thinking…" : "Predicted " + guess + (summary && left === guess ? " +" + bonus : ""))
  }
  for (const f of fruit) {
    const owner = predict ? null : picks.Fox === f ? "You" : picks.Hare === f ? "Hare" : null
    const b = button(f)
    b.disabled = summary || !!owner
    b.classList.toggle("taken", !!owner)
    label(f + "Price", "+" + prices[shown - 1]![f])
    label(f + "Note", owner ? owner + " picked" : summary ? "Left over" : predict ? "Predict" : "Pick")
  }
  button("next").hidden = !summary
  label("next", finished ? "Play again" : "Next round →")
  get("keys").hidden = summary
}

function play(f: Fruit) {
  const { turn, phase } = Draft.view(state.model.turns)
  const message = new Choose({ choice: { turn, player: "Fox", decision: f } })
  state = Orchard.step(state, { messages: [message] }).state
  // The bot uses only its own prediction, the visible picks and this round's prices.
  while (Draft.view(state.model.turns).pending.includes("Hare")) {
    const view = Draft.view(state.model.turns)
    if (phase === "Pick" && view.phase === "Predict") break
    state = Orchard.step(state, { messages: [hare(state.model)] }).state
  }
  summary = phase === "Pick"
  render()
}
function restart() {
  state = Orchard.initial({})
  summary = false
  render()
}
for (const f of fruit) button(f).onclick = () => play(f)
button("reset").onclick = restart
button("next").onclick = () => {
  if (Draft.view(state.model.turns).finished) return restart()
  summary = false
  render()
}
window.addEventListener("keydown", e => {
  if (e.repeat || e.ctrlKey || e.altKey || e.metaKey) return
  const f = fruit[Number(e.key) - 1]
  if (f) button(f).click()
  if (e.code === "KeyR") restart()
  if (e.code === "Enter" && summary) {
    e.preventDefault()
    button("next").click()
  }
})
render()
