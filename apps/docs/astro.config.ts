import starlight from "@astrojs/starlight"
import { unified } from "@astrojs/markdown-remark"
import { defineConfig } from "astro/config"
import { guideLinks } from "./scripts/guide-links.ts"
import { areas, repository, sections } from "./src/catalog.ts"
import { moduleGroups, packageGroups, packageSlug } from "./src/packages.ts"
import modules from "./src/generated/modules.json"

const referenceCategories = packageGroups.map(({ label, packages }) => ({
  label,
  items: packages.map(({ name }) => ({
    label: name,
    items: [
      packageSlug(name),
      ...moduleGroups(name, modules).map(({ label, items }) => ({
        label, collapsed: label !== "Modules",
        items: items.map(m => ({
          slug: m.slug,
          badge: items.some(other => other !== m && other.name === m.name) ? m.topic : undefined
        }))
      }))
    ]
  }))
}))

export default defineConfig({
  site: process.env.DOCS_SITE || undefined,
  trailingSlash: "always",
  markdown: { processor: unified({ remarkPlugins: [guideLinks] }) },
  devToolbar: { enabled: false },
  integrations: [
    starlight({
      title: "Arcadekit",
      description: "Build web games with TypeScript and Effect.",
      favicon: "/mark.svg",
      credits: false,
      expressiveCode: {
        styleOverrides: { borderRadius: "0.32rem", borderColor: "var(--edge)" }
      },
      social: [{ icon: "github", label: "GitHub", href: repository }],
      customCss: ["./src/styles/site.css"],
      components: {
        Head: "./src/components/Head.astro",
        Header: "./src/components/Header.astro",
        Sidebar: "./src/components/Sidebar.astro",
        MobileMenuFooter: "./src/components/MobileMenuFooter.astro",
        Hero: "./src/components/Home.astro",
        PageTitle: "./src/components/PageTitle.astro"
      },
      routeMiddleware: "./src/sidebar.ts",
      sidebar: [
        {
          label: areas.onboarding.label,
          items: [
            { label: "Start here", items: ["onboarding", "onboarding/game-loop"] },
            { label: "Your first game", items: ["start", "onboarding/change-the-course"] }
          ]
        },
        {
          label: areas.guides.label,
          items: [
            "guides",
            ...Object.entries(sections).map(([label, list]) => ({
              label, collapsed: true, items: list.map(id => "guides/" + id)
            }))
          ]
        },
        {
          label: areas.reference.label,
          items: ["api", ...referenceCategories]
        }
      ]
    })
  ]
})
