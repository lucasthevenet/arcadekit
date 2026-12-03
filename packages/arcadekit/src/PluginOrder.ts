import { meetFormerNames } from "./MigrateWas.ts";
import type { Any } from "./Plugin.ts";

/**
 * Every plugin reachable from `plugins`, each once, dependencies before the
 * plugins that need them. It throws for two different plugins of one name,
 * for a name a plugin had that is another's name, and for a name that two
 * plugins had.
 * @internal
 */
export const flatten = (plugins: readonly Any[]): Any[] => {
  const out: Any[] = [];
  const seen = new Set<Any>();
  const names = new Map<string, Any>();
  const formerly = new Map<string, Any>();
  const visit = (plugin: Any): void => {
    if (seen.has(plugin)) {
      return;
    }
    seen.add(plugin);
    const other = names.get(plugin.name);
    if (other !== undefined) {
      throw new Error(`Two different plugins are both named "${plugin.name}"`);
    }
    meetFormerNames(
      "plugin",
      plugin,
      (name) => names.get(name),
      (name) => formerly.get(name)
    );
    names.set(plugin.name, plugin);
    for (const former of plugin.was) {
      formerly.set(former, plugin);
    }
    for (const dependency of plugin.plugins) {
      visit(dependency);
    }
    out.push(plugin);
  };
  for (const plugin of plugins) {
    visit(plugin);
  }
  return out;
};
