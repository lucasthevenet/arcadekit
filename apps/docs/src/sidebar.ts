import { defineRouteMiddleware, type StarlightRouteData } from "@astrojs/starlight/route-data"
import { areaFor, areas } from "./catalog.ts"

type Entry = StarlightRouteData["sidebar"][number]

function contains(entry: Entry, href: string): boolean {
  return entry.type === "link" ? entry.href === href : entry.entries.some(child => contains(child, href))
}

// The index shows packages. Inside a package, expose only its module categories.
function referenceSidebar([index, ...categories]: Entry[], path: string) {
  const groups = categories.filter(item => item.type === "group")
  const active = groups.flatMap(group => group.entries).find(item => contains(item, path))
  if (active?.type === "group") return [index, ...active.entries]
  return [index, ...groups.map(group => ({
    ...group, entries: group.entries.map(pkg => pkg.type === "group" ? pkg.entries[0] : pkg)
  }))]
}

export const onRequest = defineRouteMiddleware(({ locals, url }) => {
  const route = locals.starlightRoute
  const area = areaFor(url.pathname)
  const group = route.sidebar.find(item => item.label === area?.label)
  route.sidebar = group?.type === "group" ? group.entries : []
  if (area === areas.reference) route.sidebar = referenceSidebar(route.sidebar, url.pathname)

  // Starlight calculates pagination from the entire tree before middleware runs.
  for (const direction of ["prev", "next"] as const) {
    const link = route.pagination[direction]
    if (link && !route.sidebar.some(item => contains(item, link.href))) route.pagination[direction] = undefined
  }
})
