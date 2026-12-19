# homad

I wrote homad after the third time date watch in YAML documents broke a release; it is one TypeScript file.

homad - date watch for YAML documents, in TypeScript


## Documentation

- [Usage guide](./USAGE.md): commands, flags and exit codes
- [Design notes](./DESIGN.md): scope and the decisions behind the output format
- [FAQ](./FAQ.md): common questions about date watch
- [Changelog](./CHANGELOG.md): what changed in each release
- [Examples](./EXAMPLES.md): sample inputs and the reports they produce
- [Releases](https://github.com/gomyx/homad/releases) and [wiki](https://github.com/gomyx/homad/wiki)

## Running it

```sh
node --experimental-strip-types src/index.ts release.yaml
```

From code:

```ts
import { run } from "./index";

process.exitCode = run(["--fail-fast", "sample.yaml"]);
```

Exit codes: 0 clean, 1 findings, 2 unreadable input.

## Motivation

Dates are where YAML loaders disagree most quietly. `released: 2024-01-31` is a timestamp object to a YAML 1.1 loader and a plain string to a 1.2 loader, so the same file gives different types depending on the library. A value such as `2023-02-30` loads as a string in some tools and raises in others, and `03/04/2024` means March or April depending on who wrote it. homad reads a YAML stream document by document and points at those lines.

## Getting it

```sh
npm install github:gomyx/homad
```

Single file, standard library only. Works on Node 20 or newer. The tool is `src/index.ts`; on a Node version that strips types it runs as shown above.

## How it reads a file

A stream is split into documents on lines that start with `---`. Documents that hold only comments or blank lines are skipped. Documents are numbered from 1 in the order they appear.

Inside a document, homad looks at the value of every `key: value` line and every `- value` list item, ignoring trailing `# comments`. It does not build a YAML tree, so nested structure is irrelevant: any line whose value looks like a date counts.

Three statuses can come out:

- `pass`: no dates, only quoted valid ISO dates, or an unambiguous slash date such as `13/04/2024`.
- `repair`: an unquoted ISO date like `2024-01-31` or `2024-01-31T10:00:00Z`. Quoting it makes every loader read the same string. `--write` does this.
- `note`: something that needs a person. An impossible calendar date (`2023-02-30`, month 13), or a slash date where both numbers are 12 or less and differ, like `03/04/2024`.

When a document has several date lines, the worst status wins (`note`, then `repair`, then `pass`).

## Example run

```yaml
name: nightly
released: 2024-01-31
---
name: hotfix
released: "2024-02-03"
---
name: backport
released: 2023-02-30
---
name: eu-launch
date: 13/04/2024
window: 03/04/2024
---
name: plain
owner: alice
```

```sh
node --experimental-strip-types src/index.ts release.yaml
```

```text
homad [repair] document #1: name: nightly (dates 1)
homad [pass] document #2: name: hotfix (dates 1)
homad [note] document #3: name: backport (dates 1)
homad [note] document #4: name: eu-launch (dates 2)
homad [pass] document #5: name: plain (dates 0)
```

The first line of each document is shown (cut to 70 characters), followed by how many date lines it had. The exit code is 1.

## Flags

| Option | Effect |
|---|---|
| `-` | read from stdin |
| `--write` | save a repaired copy as <input>.fixed |
| `--fail-fast` | stop at the first finding |
| `--format ndjson` | one JSON object per finding |
| `--limit N` | inspect at most N documents |

`--limit` takes a positive integer and counts documents. `--format` accepts only `ndjson`. Unknown `--` flags exit with 2.

### Machine-readable output

```sh
node --experimental-strip-types src/index.ts --format ndjson --limit 3 release.yaml
```

```text
{"document":1,"status":"repair","dates":1,"text":"name: nightly"}
{"document":2,"status":"pass","dates":1,"text":"name: hotfix"}
{"document":3,"status":"note","dates":1,"text":"name: backport"}
```

### Stopping early

```sh
node --experimental-strip-types src/index.ts --fail-fast release.yaml
```

```text
homad [repair] document #1: name: nightly (dates 1)
```

### Saving a repaired copy

```sh
node --experimental-strip-types src/index.ts --write release.yaml
cat release.yaml.fixed
```

```yaml
name: nightly
released: "2024-01-31"
---
name: hotfix
released: "2024-02-03"
---
name: backport
released: 2023-02-30
---
name: eu-launch
date: 13/04/2024
window: 03/04/2024
---
name: plain
owner: alice
```

Only `repair` lines change: the date gets double quotes. `note` lines are left exactly as they were, because homad cannot know which date you meant. The copy joins the documents with `---` lines and does not keep comment-only documents. The original is never modified.

## Reading from stdin

```sh
cat pipe.yaml | node --experimental-strip-types src/index.ts -
```

```text
homad [repair] document #1: when: 2024-09-01 (dates 1)
```

A clean stream reports `pass` for each document and exits 0:

```text
homad [pass] document #1: a: 1 (dates 0)
homad [pass] document #2: b: 2 (dates 0)
```

## What it catches

- Unquoted ISO dates and datetimes, which loaders read as timestamps or strings.
- Calendar dates that do not exist, including February 29 in a non-leap year.
- Slash dates that could be day-first or month-first.
- A trailing comment after the date does not hide it.

## In CI

Because the exit code is the contract, a release check can be a single line:

```sh
node --experimental-strip-types src/index.ts config/releases.yaml > /dev/null || {
  echo "releases.yaml has date problems" >&2
  exit 1
}
```

Add `--write` to the same step if you want the repaired copy as a build artifact, and `--format ndjson` if another tool reads the findings.

## Using it from code

The module exports the pieces `run` is built from. `validDate(y, m, d)` checks a calendar date, `checkLine(line)` classifies one line (it returns `null` when the line has no date), and `analyze(text, limit, failFast)` returns one finding per document:

```ts
import { analyze, checkLine } from "./index";

console.log(checkLine("released: 2024-01-31"));
console.log(analyze("a: 1\n---\nb: 2024-01-01\n").map((f) => f.status));
```

```text
{ status: 'repair', fixed: 'released: "2024-01-31"' }
[ 'pass', 'repair' ]
```

`run(argv)` takes the same arguments as the command line, returns the exit code and never calls `process.exit`.

## Exit codes

| Code | Meaning |
|---|---|
| 0 | every document is `pass`, or there were no documents |
| 1 | at least one document is `repair` or `note` |
| 2 | unreadable input, an unknown flag, a bad `--limit` or `--format` value, or a missing or extra file name |

`--write` does not change the code: a run that repaired something still exits 1.

## Known gaps

Only the date forms above are recognised. Values like `Jan 5 2024` are ignored. Because there is no YAML parser, a date inside a multi-line block scalar is judged by its own line like any other. A quoted slash date is treated the same as an unquoted one.

## Questions

**Will it modify my YAML documents?**
No. `--write` creates a separate file and leaves the original alone.

**Is the ordering deterministic?**
Documents are reported in file order, so the same input always gives the same output.

**Does it work in pipelines?**
That is the main use. Check the exit code, or parse the ndjson.

**Why quote the date instead of leaving it alone?**
A quoted date is a string in every YAML version, so every loader agrees on its type. If you want a timestamp, the loader's own tag syntax is the portable way to ask for one.

**What happens with an unreadable file?**
The message goes to standard error and the exit code is 2:

```text
homad: cannot read input: ENOENT: no such file or directory, open 'gone.yaml'
```

## Tests

The source file exports `selfTest()`. Run it with:

```sh
node --experimental-strip-types src/index.ts --self-test
```

It prints `self-test ok` and exits 0.

## Helping out

Bug reports with a tiny reproducing document get fixed first.

## Choices made

Flags only, no config file. Output is ordered and reproducible. Strict by default, with flags to loosen.

## History

- v0.1.0: initial tagged release.
