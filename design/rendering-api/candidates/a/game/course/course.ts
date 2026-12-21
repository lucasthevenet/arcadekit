import { Browser } from "../../api/index.ts"
import { Course } from "./contract.ts"

export const CourseLogic = Course.logic({
  init: $ => ({
    buoys: [{ x: 20, y: 10 }, { x: 60 + $.random() * 20, y: 40 }, { x: 25, y: 70 }],
    finished: []
  }),
  update: {
    Finish: ($, { player }) => $.model.finished.includes(player)
      ? $ : $.evolve({ finished: done => [...done, player] })
  }
})

export const CourseView = Browser.scene(CourseLogic).make({
  view: (h, model) => h.div(...model.buoys.map((buoy, i) =>
    h.span.key(String(i)).style({ left: `${buoy.x}%`, top: `${buoy.y}%` }).children("●")))
})
