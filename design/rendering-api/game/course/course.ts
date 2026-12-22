import { Browser } from "../../api/index.ts"
import { Course, Won } from "./contract.ts"

export const CourseLogic = Course.logic({
  init: $ => ({
    buoys: [{ x: 20, y: 10 }, { x: 60 + $.random() * 20, y: 40 }, { x: 25, y: 70 }],
    finished: []
  }),
  update: {
    Finish: ($, { player }) => {
      const { finished } = $.model
      if (finished.includes(player)) return $
      const next = $.evolve({ finished: [...finished, player] })
      return finished.length === 0 ? next.emit(new Won({ player })) : next
    }
  }
})

export const CourseView = Browser.scene(CourseLogic).make({
  view: (h, model) => h.div(...model.buoys.map((buoy, i) =>
    h.span.key(String(i)).style({ left: `${buoy.x}%`, top: `${buoy.y}%` }).children("●")))
})
