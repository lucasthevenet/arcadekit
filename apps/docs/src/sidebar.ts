import { defineRouteMiddleware } from "@astrojs/starlight/route-data"

// Keep the navigation focused. The header and Start here group connect both trees.
export const onRequest = defineRouteMiddleware(({ locals, url }) => {
  const route = locals.starlightRoute
  const api = url.pathname.startsWith("/api/")
  route.sidebar = route.sidebar.filter(item =>
    item.label === "Start here" || /^(?:@arcadekit\/|arcadekit)/.test(item.label) === api
  )
})
