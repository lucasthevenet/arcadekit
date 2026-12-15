import { defineRouteMiddleware } from "@astrojs/starlight/route-data"
import { areaFor } from "./catalog.ts"

export const onRequest = defineRouteMiddleware(({ locals, url }) => {
  const route = locals.starlightRoute
  const area = areaFor(url.pathname)
  const group = route.sidebar.find(item => item.label === area?.label)
  route.sidebar = group?.type === "group" ? group.entries : []

  // Starlight calculates pagination from the entire tree before middleware runs.
  for (const direction of ["prev", "next"] as const) {
    const link = route.pagination[direction]
    if (link && areaFor(link.href) !== area) route.pagination[direction] = undefined
  }
})
