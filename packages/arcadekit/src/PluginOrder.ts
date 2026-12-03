import type { Any } from "./Plugin.ts";

const wasAnother = (name: string, former: string): Error =>
  new Error(
    `Migrate.was says "${name}" was "${former}", another plugin's name now: a save's "${former}" is that plugin.`
  );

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
    const claimed = formerly.get(plugin.name);
    if (claimed !== undefined) {
      throw wasAnother(claimed.name, plugin.name);
    }
    for (const former of plugin.formerNames) {
      if (names.has(former)) {
        throw wasAnother(plugin.name, former);
      }
      const also = formerly.get(former);
      if (also !== undefined) {
        throw new Error(
          `Migrate.was says both "${also.name}" and "${plugin.name}" were "${former}": a save's "${former}" loads as one plugin.`
        );
      }
    }
    names.set(plugin.name, plugin);
    for (const former of plugin.formerNames) {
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
