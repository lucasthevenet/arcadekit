import { AllFinished, Course } from "./Course.ts"

const corners = [[80, 60], [560, 60], [560, 300], [80, 300]] as const

export const CourseLive = Course.logic({
  init: $ => ({
    buoys: corners.map(([x, y]) => ({ x: x + $.random() * 40, y: y + $.random() * 40 })),
    laps: $.props.laps,
    finished: []
  }),
  update: {
    Finish: ($, { player }) => {
      if ($.model.finished.includes(player)) return $.model
      const finished = [...$.model.finished, player]
      const next = $.evolve({ finished })
      return finished.length < $.roster.length ? next : next.emit(new AllFinished({ winner: finished[0]! }))
    }
  }
})
