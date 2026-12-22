import { AllHome, Course } from "./contract.ts"

export const CourseLogic = Course.logic({
  init: $ => ({
    laps: $.props.laps,
    buoys: [0, 1, 2, 3].map(i => ({ x: 400 * Math.cos(i * Math.PI / 2), y: 300 * Math.sin(i * Math.PI / 2) })),
    home: []
  }),
  update: {
    Finish: ($, { player }) => {
      if ($.model.home.includes(player)) return $.model
      const home = [...$.model.home, player]
      const next = $.evolve({ home })
      return home.length === $.props.boats ? next.emit(new AllHome({ order: home })) : next
    }
  }
})
