import { Canvas } from "../../api/index.ts"
import { CourseLogic } from "./logic.ts"

export const CourseView = Canvas.scene(CourseLogic).make({
  view: (h, model) => model.buoys.map((buoy, i) => h.circle(`buoy-${i}`, { ...buoy, radius: 12, fill: "#ff7a45" }))
})
