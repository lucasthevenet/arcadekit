/** The picker of the inspector: every running game, and the parts of each. */
import { hostOf, type Source } from "./source.js"
import type { Tracked } from "./tracking.js"

/** A running game. The inspector tracks it from the moment it registers, whether the window shows it or not. */
export interface Game {
  readonly source: Source
  /** What the picker calls it. No other game has this name, and it stays the same when others come and go. */
  readonly name: string
  /** Its window of ticks, or why the inspector failed on it. */
  tracked: Tracked | { readonly broken: string }
}

/** A page, or a session on it by the path of the node that holds it. A page and a bare session are at the empty path. */
export interface Part {
  readonly game: Game
  readonly at: string
}

/** The name, or when another game has it, the name with the first number that is free. */
export function distinct(name: string, games: ReadonlySet<Game>): string {
  const taken = new Set([...games].map(game => game.name))
  let found = name
  for (let n = 2; taken.has(found); n++) found = name + " " + n
  return found
}

const pathsOf = ({ source, tracked }: Game): readonly string[] =>
  "broken" in tracked ? [""] : ["", ...hostOf(source)?.page.sessions.keys() ?? []]

export function picker(doc: Document, games: ReadonlySet<Game>, pick: (part: Part) => void) {
  const select = doc.querySelector<HTMLSelectElement>("#session")!
  let parts: readonly Part[] = []
  let listed = ""
  select.onchange = () => pick(parts[select.selectedIndex]!)
  return {
    /** List the parts there are now, with this one selected. The picker hides itself when there is only one. */
    show(game: Game | undefined, at: string) {
      const groups = [...games].map(game => ({ game, paths: pathsOf(game) }))
      parts = groups.flatMap(({ game, paths }) => paths.map(at => ({ game, at })))
      // New options close the list that the user has open, so they are made only for new parts.
      const list = JSON.stringify(groups.map(({ game, paths }) => [game.name, paths]))
      if (list !== listed) {
        listed = list
        select.replaceChildren(...groups.map(({ game, paths }) => {
          const group = doc.createElement("optgroup")
          group.label = game.name
          for (const path of paths) {
            const option = doc.createElement("option")
            const part = path || (hostOf(game.source) ? "Page" : "Session")
            // A closed picker shows only the option, so it names the game as soon as there is more than one.
            option.textContent = groups.length > 1 ? game.name + " · " + part : part
            group.append(option)
          }
          return group
        }))
        select.hidden = parts.length < 2
      }
      select.selectedIndex = parts.findIndex(part => part.game === game && part.at === at)
      select.title = game?.name ?? ""
    }
  }
}
