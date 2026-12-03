// Checks that a step of tooling/layout/move.ts changed the build by nothing but the paths of the
// files it moved and the order of their imports:
//
//   node tooling/layout/same-build.ts <before> <after> --moves <file> --step <n> [--site]
//
// --moves names the file of rows that move.ts ran from. <before> and <after> are checkouts in which `bun run build:packages` has run, and `bun run build:docs`
// too with --site. Each file of packages/*/dist before is paired with the one the step puts in its
// place, and each is "same", "same, imports reordered" or "differs":
// - .js and .d.ts: each relative specifier is replaced by the path of its target after the step.
//   The import and export-from statements are compared as a set, and the rest of the text with
//   runs of whitespace collapsed, once move.ts's rewrites of paths and entries are applied to the
//   file before.
// - .map: its `file`, `names` and `sources`, with the paths after the step. Not its `mappings`,
//   which a reordered or rewrapped import moves.
// - --site: each page of website/dist/reference, with the same rewrites and with the line anchors
//   of its links to the source taken out. It counts the anchors that changed.
// It exits 1 on any "differs", and on a file that has no counterpart.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { posix } from "node:path";

import { parseSync } from "oxc-parser";

import {
  escape,
  importKey,
  movesOption,
  option,
  packageOf,
  pathAfter,
  rewriteMentions,
  specifiersOfModule,
  stepOf,
} from "./move.ts";
import type { Step } from "./move.ts";

const { dirname, join, normalize, relative, resolve } = posix;

type Verdict = "same" | "same, imports reordered" | "differs";

interface Report {
  readonly file: string;
  readonly verdict: Verdict;
  readonly detail?: string;
}

/** Every file under a folder, as paths from `base`. */
const filesUnder = (base: string, dir: string): string[] =>
  existsSync(join(base, dir))
    ? readdirSync(join(base, dir), { recursive: true, withFileTypes: true })
        .filter((one) => one.isFile())
        .map((one) => relative(base, join(one.parentPath, one.name)))
    : [];

// A built file, or what a declaration's `import type` names: the source's own name, `./x.ts`.
const built =
  /^(packages\/[^/]+)\/dist\/(.+?)(\.d\.ts\.map|\.js\.map|\.d\.ts|\.js|\.ts)$/u;

/** Where a built file of a source is after the step, from where the step puts its source. */
const distAfter = (step: Step, file: string): string => {
  const match = built.exec(file);
  if (match === null) {
    return file;
  }
  const [, pkg = "", inner = "", extension = ""] = match;
  const source = `${pkg}/src/${inner}.ts`;
  const moved = pathAfter(step, source);
  return moved === source
    ? file
    : `${pkg}/dist/${moved.slice(`${pkg}/src/`.length, -".ts".length)}${extension}`;
};

const collapse = (text: string): string => text.replaceAll(/\s+/gu, " ").trim();

/** Where two texts first part, with some of each around it. */
const firstDifference = (before: string, after: string): string => {
  let at = 0;
  while (at < before.length && before[at] === after[at]) {
    at += 1;
  }
  const around = (text: string): string =>
    JSON.stringify(text.slice(Math.max(0, at - 120), at + 120));
  return `at character ${String(at)}:\n    before ${around(before)}\n    after  ${around(after)}`;
};

/**
 * A module's text with each relative specifier written as the path of its target after the step,
 * and, before it, each entry the step renames by its new name.
 */
const canonical = (
  step: Step,
  file: string,
  text: string,
  before: boolean
): string => {
  const target = (specifier: string): string => {
    const path = normalize(join(dirname(file), specifier));
    return `@/${before ? distAfter(step, path) : path}`;
  };
  const { specifiers } = specifiersOfModule(file, text);
  let out = text;
  for (const one of specifiers.toSorted((a, b) => b.start - a.start)) {
    const renamed = before ? step.entries.get(one.value) : undefined;
    if (one.value.startsWith("./") || one.value.startsWith("../")) {
      out = `${out.slice(0, one.start)}"${target(one.value)}"${out.slice(one.end)}`;
    } else if (renamed !== undefined) {
      out = `${out.slice(0, one.start)}"${renamed}"${out.slice(one.end)}`;
    }
  }
  return out.replaceAll(
    /(\/\/# sourceMappingURL=)(\S+)/gu,
    (_match: string, mark: string, map: string) => mark + target(`./${map}`)
  );
};

/** A module's import and export-from statements, and the rest of its text. */
const split = (
  file: string,
  text: string
): { readonly imports: string[]; readonly rest: string } => {
  const { program } = parseSync(file, text);
  const spans = program.body
    .filter(
      (one) =>
        one.type === "ImportDeclaration" ||
        one.type === "ExportAllDeclaration" ||
        (one.type === "ExportNamedDeclaration" && one.source !== null)
    )
    .map((one) => [one.start, one.end] as const);
  const imports = spans.map(([start, end]) => collapse(text.slice(start, end)));
  let rest = "";
  let from = 0;
  for (const [start, end] of spans) {
    rest += `${text.slice(from, start)} `;
    from = end;
  }
  return { imports, rest: collapse(rest + text.slice(from)) };
};

const compareModule = (
  step: Step,
  beforeRoot: string,
  file: string,
  beforeText: string,
  afterFile: string,
  afterText: string
): Report => {
  const has = (path: string): boolean => existsSync(join(beforeRoot, path));
  const old = split(file, canonical(step, file, beforeText, true));
  const now = split(afterFile, canonical(step, afterFile, afterText, false));
  const rest = rewriteMentions(step, old.rest, packageOf(file), has).text;
  const [oldKeys, nowKeys] = [
    old.imports.map(importKey),
    now.imports.map(importKey),
  ];
  const missing = old.imports.filter(
    (_, i) => !nowKeys.includes(oldKeys[i] ?? "")
  );
  const added = now.imports.filter(
    (_, i) => !oldKeys.includes(nowKeys[i] ?? "")
  );
  if (missing.length > 0 || added.length > 0 || rest !== now.rest) {
    const lines = [
      ...missing.map((one) => `    import only before: ${one}`),
      ...added.map((one) => `    import only after:  ${one}`),
      ...(rest === now.rest
        ? []
        : [`    text ${firstDifference(rest, now.rest)}`]),
    ];
    return { file, verdict: "differs", detail: lines.join("\n") };
  }
  return {
    file,
    verdict:
      oldKeys.join("\n") === nowKeys.join("\n")
        ? "same"
        : "same, imports reordered",
  };
};

interface SourceMap {
  readonly file?: string;
  readonly sourceRoot?: string;
  readonly sources?: readonly string[];
  readonly names?: readonly string[];
}

const compareMap = (
  step: Step,
  file: string,
  beforeText: string,
  afterFile: string,
  afterText: string
): Report => {
  const facts = (path: string, text: string, before: boolean): string => {
    const map = JSON.parse(text) as SourceMap;
    const from = join(dirname(path), map.sourceRoot ?? "");
    return JSON.stringify({
      file:
        map.file === undefined
          ? undefined
          : before
            ? distAfter(step, join(dirname(path), map.file))
            : join(dirname(path), map.file),
      names: map.names,
      sources: map.sources?.map((one) => {
        const source = normalize(join(from, one));
        return before ? pathAfter(step, source) : source;
      }),
    });
  };
  const [old, now] = [
    facts(file, beforeText, true),
    facts(afterFile, afterText, false),
  ];
  return old === now
    ? { file, verdict: "same" }
    : { file, verdict: "differs", detail: `    ${firstDifference(old, now)}` };
};

const comparePackages = (
  step: Step,
  before: string,
  after: string
): Report[] => {
  const dists = (base: string): string[] =>
    readdirSync(join(base, "packages")).flatMap((pkg) =>
      filesUnder(base, `packages/${pkg}/dist`)
    );
  const afterFiles = new Set(dists(after));
  const paired = new Set<string>();
  const reports = dists(before)
    .toSorted()
    .map((file): Report => {
      const afterFile = distAfter(step, file);
      if (!afterFiles.has(afterFile)) {
        return {
          file,
          verdict: "differs",
          detail: `    no ${afterFile} after`,
        };
      }
      paired.add(afterFile);
      const [old, now] = [
        readFileSync(join(before, file), "utf8"),
        readFileSync(join(after, afterFile), "utf8"),
      ];
      if (file.endsWith(".map")) {
        return compareMap(step, file, old, afterFile, now);
      }
      if (file.endsWith(".js") || file.endsWith(".d.ts")) {
        return compareModule(step, before, file, old, afterFile, now);
      }
      return old === now
        ? { file, verdict: "same" }
        : {
            file,
            verdict: "differs",
            detail: `    ${firstDifference(old, now)}`,
          };
    });
  return [
    ...reports,
    ...[...afterFiles]
      .filter((file) => !paired.has(file))
      .map((file): Report => ({
        file,
        verdict: "differs",
        detail: "    no counterpart before",
      })),
  ];
};

const anchors = /(packages\/[^"#\s]+)#L(\d+)/gu;

const compareSite = (
  step: Step,
  before: string,
  after: string
): { readonly reports: Report[]; readonly anchors: number } => {
  const pages = (base: string): string[] =>
    filesUnder(base, "website/dist/reference").filter((file) =>
      file.endsWith(".html")
    );
  const has = (path: string): boolean => existsSync(join(before, path));
  const afterPages = new Set(pages(after));
  const paired = new Set<string>();
  // The reference writes a module's subpath as a name of its own: a label of the sidebar, a
  // title, the namespace of the snippet that imports a folder's entry. <span>net/Drift</span>,
  // <title>net | arcadekit, content="net/Drift", import * as net from. A heading's id is
  // lowercase either way.
  const opens = [">", "> ", 'content="', "* as "].map(escape).join("|");
  const closes = ["<", " <", " |", '"', " from"].map(escape).join("|");
  const labels = [...step.entries]
    .map(([from, to]) =>
      [from, to].map((entry) => entry.replace(/^(?:@[^/]+\/)?[^/]+\//u, ""))
    )
    .toSorted(([a = ""], [b = ""]) => b.length - a.length);
  const relabel = (text: string): string =>
    labels.reduce(
      (out, [from = "", to = ""]) =>
        out.replaceAll(
          new RegExp(`(?<=${opens})${escape(from)}(?=${closes})`, "gu"),
          to
        ),
      text
    );
  const index = "/index.html";
  let moved = 0;
  const reports = pages(before)
    .toSorted()
    .map((file): Report => {
      const home = /^website\/dist\/reference\/([^/]+)\//u.exec(file)?.[1];
      const pkg = home === undefined ? undefined : `packages/${home}`;
      // A moved entry's page is at its new address. The rewrite of an entry leaves a name that
      // goes on with a path, so the address is rewritten without its file.
      const afterFile = file.endsWith(index)
        ? `${rewriteMentions(step, file.slice(0, -index.length), pkg, has).text}${index}`
        : rewriteMentions(step, file, pkg, has).text;
      if (!afterPages.has(afterFile)) {
        return {
          file,
          verdict: "differs",
          detail: `    no ${afterFile} after`,
        };
      }
      paired.add(afterFile);
      const old = relabel(
        rewriteMentions(
          step,
          readFileSync(join(before, file), "utf8"),
          pkg,
          has
        ).text
      );
      const now = readFileSync(join(after, afterFile), "utf8");
      const lines = (text: string): string[] =>
        [...text.matchAll(anchors)].map(
          (one) => `${one[1] ?? ""}#L${one[2] ?? ""}`
        );
      const [oldLines, nowLines] = [lines(old), lines(now)];
      moved += oldLines.filter((one, i) => one !== nowLines[i]).length;
      // Without the line anchors, and without Starlight's digest of the sidebar's labels and
      // links, which a moved address changes and which the comparison reads in full.
      const strip = (text: string): string =>
        text
          .replaceAll(/#L\d+/gu, "")
          .replaceAll(/(<sl-sidebar-state-persist data-hash=")[^"]*"/gu, '$1"');
      return strip(old) === strip(now)
        ? { file, verdict: "same" }
        : {
            file,
            verdict: "differs",
            detail: `    ${firstDifference(strip(old), strip(now))}`,
          };
    });
  return {
    reports: [
      ...reports,
      ...[...afterPages]
        .filter((file) => !paired.has(file))
        .map((file): Report => ({
          file,
          verdict: "differs",
          detail: "    no counterpart before",
        })),
    ],
    anchors: moved,
  };
};

const print = (title: string, reports: readonly Report[]): void => {
  const counts = new Map<Verdict, number>();
  for (const report of reports) {
    counts.set(report.verdict, (counts.get(report.verdict) ?? 0) + 1);
  }
  console.log(
    `${title}: ${String(reports.length)} files, ${[...counts].map(([verdict, n]) => `${String(n)} ${verdict}`).join(", ")}`
  );
  for (const report of reports) {
    if (report.verdict !== "same") {
      console.log(`  ${report.verdict}: ${report.file}`);
      if (report.detail !== undefined) {
        console.log(report.detail);
      }
    }
  }
};

const main = (args: readonly string[]): number => {
  const moves = movesOption(args);
  if (moves === undefined) {
    return 2;
  }
  const [before, after] = args;
  const value = option(args, "--step");
  const n = Number(value);
  if (
    before === undefined ||
    after === undefined ||
    value === undefined ||
    !Number.isInteger(n)
  ) {
    console.error(
      "usage: node tooling/layout/same-build.ts <before> <after> --moves <file> --step <n> [--site]"
    );
    return 2;
  }
  const step = stepOf(moves, n);
  const packages = comparePackages(step, resolve(before), resolve(after));
  print("packages/*/dist", packages);
  const site = args.includes("--site")
    ? compareSite(step, resolve(before), resolve(after))
    : undefined;
  if (site !== undefined) {
    print("website/dist/reference", site.reports);
    console.log(`  ${String(site.anchors)} line anchors changed`);
  }
  return [...packages, ...(site?.reports ?? [])].some(
    (one) => one.verdict === "differs"
  )
    ? 1
    : 0;
};

process.exitCode = main(process.argv.slice(2));
