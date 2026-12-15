type Messages = Readonly<Record<string, string>>
type Vars<S extends string> = S extends `${string}{${infer K}}${infer Rest}` ? K | Vars<Rest> : never
type Params<S extends string> = [Vars<S>] extends [never] ? [] : [values: Readonly<Record<Vars<S>, string | number>>]

export function direction(locale: string) {
  const script = new Intl.Locale(locale).maximize().script
  return script && ["Arab", "Hebr", "Syrc", "Thaa", "Nkoo", "Adlm", "Rohg", "Mand"].includes(script) ? "rtl" : "ltr"
}

export function define<const M extends Messages>(base: string, messages: M,
  translations: Readonly<Record<string, Partial<Record<keyof M, string>>>> = {}) {
  const catalogs = new Map<string, Messages>()
  const names = (text: string) => [...new Set([...text.matchAll(/\{([^{}]+)\}/g)].map(m => m[1]))].sort()
  const fallback = new Intl.Locale(base).baseName
  for (const [code, table] of Object.entries(translations)) {
    const key = new Intl.Locale(code).baseName
    if (catalogs.has(key) || key === fallback) throw new TypeError("Duplicate translation " + code)
    for (const [id, text] of Object.entries(table)) {
      if (!Object.hasOwn(messages, id) || typeof text !== "string" ||
        JSON.stringify(names(messages[id]!)) !== JSON.stringify(names(text))) throw new TypeError("Invalid translation for " + id)
    }
    catalogs.set(key, { ...table } as Messages)
  }
  catalogs.set(fallback, { ...messages })
  return function use(requested: string) {
    const request = new Intl.Locale(requested)
    const locale = [request.baseName, request.language, fallback].find(key => catalogs.has(key))!
    const dir = direction(locale)
    const numbers = new Intl.NumberFormat(locale)
    const rules = new Intl.PluralRules(locale)
    function text<K extends keyof M & string>(id: K, ...args: Params<M[K]>) {
      const values: Readonly<Record<string, string | number>> = args[0] ?? {}
      const table = catalogs.get(locale)!
      const template = Object.hasOwn(table, id) ? table[id] : catalogs.get(fallback)![id]
      if (template === undefined) throw new TypeError("Missing message " + id)
      return template.replace(/\{([^{}]+)\}/g, (_, name: string) => {
        if (!Object.hasOwn(values, name)) throw new TypeError("Missing interpolation " + name)
        const v = values[name]!
        return typeof v === "number" ? numbers.format(v) : v
      })
    }
    function plural<A>(count: number, choices: { readonly other: A } & Partial<Record<Intl.LDMLPluralRule, A>>) {
      return choices[rules.select(count)] ?? choices.other
    }
    return { locale, dir, text, number: numbers.format, plural }
  }
}
