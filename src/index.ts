// homad: date watch
// Watches YAML documents for dates that parse differently across loaders.
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const VERSION = "0.3.6";

export type Status = "pass" | "note" | "repair";
export interface Finding { document: number; status: Status; text: string; dates: number; fixed: string }

const ISO = /^(\d{4})-(\d{2})-(\d{2})(?:[Tt ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:[Zz]|[+-]\d{2}:?\d{2})?)?$/;
const SLASH = /^(\d{1,2})\/(\d{1,2})\/\d{4}$/;

export function validDate(y: number, m: number, d: number): boolean {
  const dt = new Date(Date.UTC(y, m - 1, d));
  return m >= 1 && m <= 12 && dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/** Pull the scalar out of "key: value" or "- value", without a trailing comment. */
export function scalarOf(line: string): { raw: string; quoted: boolean } | null {
  const m = /^\s*(?:-\s+)?(?:[\w.-]+:\s+)?(.+?)\s*$/.exec(line.replace(/\s#.*$/, ""));
  if (!m || /^[\w.-]+:$/.test(m[1])) return null;
  const q = /^(["'])(.*)\1$/.exec(m[1]);
  return { raw: q ? q[2] : m[1], quoted: !!q };
}

/** Classify one line: null when it holds no date. */
export function checkLine(line: string): { status: Status; fixed: string } | null {
  const s = scalarOf(line);
  if (!s) return null;
  const iso = ISO.exec(s.raw);
  if (iso) {
    if (!validDate(+iso[1], +iso[2], +iso[3])) return { status: "note", fixed: line };
    if (s.quoted) return { status: "pass", fixed: line };
    return { status: "repair", fixed: line.replace(s.raw, `"${s.raw}"`) };
  }
  const sl = SLASH.exec(s.raw);
  if (sl && +sl[1] <= 12 && +sl[2] <= 12 && sl[1] !== sl[2]) return { status: "note", fixed: line };
  return sl ? { status: "pass", fixed: line } : null;
}

export function splitDocs(text: string): string[] {
  const docs: string[][] = [[]];
  for (const l of text.replace(/^﻿/, "").split(/\r?\n/)) {
    if (/^---(\s|$)/.test(l)) docs.push([]);
    else docs[docs.length - 1].push(l);
  }
  return docs.filter((d) => d.some((l) => l.trim() && !l.trim().startsWith("#"))).map((d) => d.join("\n").replace(/\n+$/, ""));
}

export function analyze(text: string, limit = Infinity, failFast = false): Finding[] {
  const out: Finding[] = [];
  for (const doc of splitDocs(text)) {
    if (out.length >= limit) break;
    let dates = 0;
    let status: Status = "pass";
    const fixed = doc.split("\n").map((l) => {
      const r = checkLine(l);
      if (!r) return l;
      dates++;
      if (r.status === "note") status = "note";
      else if (r.status === "repair" && status === "pass") status = "repair";
      return r.fixed;
    });
    const first = doc.split("\n").find((l) => l.trim() && !l.trim().startsWith("#")) ?? "";
    out.push({ document: out.length + 1, status, text: first.trim(), dates, fixed: fixed.join("\n") });
    if (failFast && status !== "pass") break;
  }
  return out;
}

export function run(argv: string[]): number {
  let stdin = false, failFast = false, write = false, ndjson = false, limit = Infinity;
  const paths: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "-") stdin = true;
    else if (a === "--fail-fast") failFast = true;
    else if (a === "--write") write = true;
    else if (a === "--format") {
      if (argv[++i] !== "ndjson") { console.error("homad: --format only supports ndjson"); return 2; }
      ndjson = true;
    } else if (a === "--limit") {
      limit = Number(argv[++i]);
      if (!Number.isInteger(limit) || limit < 1) { console.error("homad: --limit needs a positive integer"); return 2; }
    } else if (a.startsWith("--")) { console.error("homad: unknown flag " + a); return 2; }
    else paths.push(a);
  }
  if (!stdin && paths.length !== 1) { console.error("usage: homad [--format ndjson] [--fail-fast] [--write] [--limit N] FILE|-"); return 2; }
  let text: string;
  try { text = readFileSync(stdin ? 0 : paths[0], "utf8"); }
  catch (e) { console.error("homad: cannot read input: " + (e as Error).message); return 2; }
  const found = analyze(text, limit, failFast);
  for (const f of found) {
    if (ndjson) console.log(JSON.stringify({ document: f.document, status: f.status, dates: f.dates, text: f.text }));
    else console.log(`homad [${f.status}] document #${f.document}: ${f.text.slice(0, 70)} (dates ${f.dates})`);
  }
  if (write && !stdin) writeFileSync(paths[0] + ".fixed", found.map((f) => f.fixed).join("\n---\n") + "\n");
  return found.some((f) => f.status !== "pass") ? 1 : 0;
}

export function selfTest(): void {
  const eq = (a: unknown, b: unknown) => { if (a !== b) throw new Error(`expected ${String(b)}, got ${String(a)}`); };
  eq(validDate(2024, 2, 29), true);
  eq(validDate(2023, 2, 29), false);
  eq(checkLine("when: 2024-01-31")?.status, "repair");
  eq(checkLine("when: 2024-01-31")?.fixed, 'when: "2024-01-31"');
  eq(checkLine('when: "2024-01-31"')?.status, "pass");
  eq(checkLine("when: 2023-02-30")?.status, "note");
  eq(checkLine("- 03/04/2024")?.status, "note");
  eq(checkLine("when: 13/04/2024")?.status, "pass");
  eq(checkLine("name: alice"), null);
  eq(checkLine("at: 2024-01-31T10:00:00Z # utc")?.status, "repair");
  eq(analyze("a: 2024-01-01\n---\nb: x\n").map((f) => f.status).join(), "repair,pass");
  eq(analyze("a: 1\n---\nb: 2\n", 1).length, 1);
  eq(run([]), 2);
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  if (process.argv.includes("--self-test")) { selfTest(); console.log("self-test ok"); process.exit(0); }
  process.exit(run(process.argv.slice(2)));
}
