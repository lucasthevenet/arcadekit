/** The title, the pause and the results. Their buttons press the actions of `Menu`. */
import { Browser } from "arcadekit/browser"
import { Menu } from "../controls.ts"
import { PauseLogic, ResultsLogic, TitleLogic } from "../game/pages.ts"
import { player, Race } from "../race/race.ts"
import { courses, trackOf } from "../track/index.ts"
import { liveries } from "./liveries.ts"
import { mapOf } from "./map.ts"
import { clock, colour, ending } from "./words.ts"

const controls = [
  ["← →", "Steer"], ["Space", "Burn"], ["↓", "Airbrake"], ["R", "Rewind"], ["Esc", "Pause"]
] as const

export const TitleView = Browser.scene(TitleLogic).make({
  view: h => h.div.class("page title").children(
    h.header(
      h.h1("Afterglow"),
      h.p("Eight craft, three laps, one ribbon of light above the clouds.")
    ),
    h.div.class("courses").attrs({ role: "group", "aria-label": "Course" }).children(
      ...Object.values(courses).map(({ id, name }) => {
        const { race, lap } = h.props.records[id]
        return h.button.key(id).class("course").attr("aria-pressed", id === h.props.course ? "true" : "false").on("click", Menu.Pick({ course: id })).children(
          h.svg.attrs({ viewBox: "0 0 100 100", "aria-hidden": "true" }).children(h.path.attr("d", mapOf(id).outline)),
          h.span(h.strong(name), h.small(`${(trackOf(id).length / 1000).toFixed(1)} km`)),
          h.dl(h.dt("Race"), h.dd(clock(race)), h.dt("Lap"), h.dd(clock(lap)))
        )
      })
    ),
    h.button.class("primary").on("click", Menu.Go).children("Race", h.kbd("Enter")),
    h.ul.class("controls").children(...controls.map(([key, does]) => h.li.key(does).children(h.kbd(key), does))),
    h.p.class("touch").children("Hold a side to steer. Hold both to burn.")
  )
})

export const PauseView = Browser.scene(PauseLogic).make({
  view: h => h.div.class("page pause").children(
    h.h2("Paused"),
    h.nav(
      h.button.class("primary").on("click", Menu.Go).children("Resume", h.kbd("Enter")),
      h.button.on("click", Menu.Restart).children("Restart", h.kbd("T")),
      h.button.on("click", Menu.Quit).children("Quit", h.kbd("Q"))
    )
  )
})

export const ResultsView = Browser.scene(ResultsLogic).make({
  uses: [Race],
  view(h) {
    const { beaten, course, flown, rank, rewound } = h.props
    const field = (h.get(Race)?.board ?? []).map((craft, index) => ({ ...craft, livery: liveries[index]!, you: index === player }))
    return h.div.class("page results").children(
      h.header(
        h.p(courses[course].name),
        h.h2(h.strong(String(rank)), h.small(ending(rank)))
      ),
      h.dl.class("flown").children(
        h.dt("Race"), h.dd(clock(flown.race), beaten.race && h.em("Record")),
        h.dt("Best lap"), h.dd(clock(flown.lap), beaten.lap && h.em("Record"))
      ),
      rewound && h.p(h.small("You rewound this race, so it sets no record.")),
      h.ol(...field.sort((a, b) => a.rank - b.rank).map(({ livery, finish, rank, you }) =>
        h.li.key(livery.name).class(you ? "you" : "").children(
          h.b(String(rank)), h.i.style({ background: colour(livery.accent) }), h.span(livery.name),
          h.small(finish > 0 ? clock(finish) : "still flying")
        )
      )),
      h.nav(
        h.button.class("primary").on("click", Menu.Go).children("Race again", h.kbd("Enter")),
        h.button.on("click", Menu.Back).children("Title", h.kbd("Esc"))
      )
    )
  }
})
