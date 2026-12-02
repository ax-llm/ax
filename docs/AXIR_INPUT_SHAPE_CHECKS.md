# AxIR input-shape checks

Status: the option schema, the IR check and the TypeScript-vs-Python comparison
run in CI (job **AxIR Input Shapes**). The comparison covers the four agent
options that take lists of objects. Widening the coverage and reporting dropped
input to users (piece 4) are proposals; the plan is at the end.

## The short version

**The problem.** TypeScript users can only pass agent options in the shapes the
TypeScript types allow. Users of the five generated ports (Python, Go, Rust,
Java, C++) pass plain maps, so they can pass anything. Our cross-language test
fixtures are recorded by running TypeScript, so every fixture uses a shape the
TypeScript types allow. When a port handles some other shape differently, no
test sees it, and today the port just drops the input without a word.

That is what happened in ax-llm/ax#941: a Go user listed skills without their
`content`. The shared IR code that cleans up the skills catalog threw away
every entry without `content`, so no prompt in any of the five ports listed the
catalog. TypeScript crashed on the same input. Nobody was told anything.

**The fix.** All five ports are generated from one IR, so we check the IR once
instead of testing each language:

1. **Write down what TypeScript accepts.** A script reads the TypeScript option
   types and writes every agent option's shape (fields, which are required,
   value types, lists of objects) to `ir/axcore/data/agent-option-schema.json`.
   CI fails if the file is out of date.
2. **Check the IR against it.** `axir input-shapes` finds the IR code each
   option flows into and reads its "drop this entry unless…" checks. If the IR
   throws an entry away for missing a field that TypeScript calls optional,
   CI fails. Runs in well under a second.
3. **Try odd inputs on both sides and compare.** A script makes variants of
   each list option from the schema (leave out each field, wrong type, empty
   string, snake_case key, …), runs every variant through TypeScript and the
   Python port, and compares the prompts they send. Python stands in for all
   five ports because they share the IR. If TypeScript and Python disagree on
   an input the TypeScript type allows, CI fails. Inputs the type does not
   allow are reported but don't fail. All 62 variants take about 2 seconds.

And a fourth, not built: **ports should be able to say when they drop input.**
Today they are silent. We suggest an opt-in callback (and an opt-in strict mode
built on it); default behaviour stays as it is until the next major.

**What it found and what changed:**

- On the IR from just before the #941 fix (`906f62064^`), checked against
  today's types, the IR check reports the bug in one line: the catalog
  normalizer "drops the entry when `content` is missing, but TypeScript marks
  it optional".
- **Honest limit:** before #943 the TypeScript type also said `content` was
  required, so the IR check alone would not have caught #941 as it happened.
  It stops the IR from becoming stricter than the types (for example, if
  someone makes a field optional in TypeScript and forgets the IR). The
  comparison run is what shows the original bug: on the pre-fix code, the
  "content missing" variant comes out as *TypeScript crashes, Python silently
  drops the entry*.
- The comparison run found two mismatches on inputs the type allows, both in
  `skillsCatalog`: an entry with an empty or blank `name` was listed by
  TypeScript but dropped by the ports, and an entry with an empty or blank
  `id` was listed by TypeScript under an empty id while the ports used the
  name. **TypeScript now does what the ports do** (this PR), with a test for
  each.
- A lint for `core.type_is` names no port knows found five `"bool"` and one
  `"array"`. Those were fixed in #945 and #947, and #947 made the AxIR
  compiler reject unknown names, so that lint is not part of this check.

## Background

- Ports read options from plain maps. IR ops take user input as untyped
  `json`; each option is shaped by a normalizer op (70 ops named
  `*normalize*` across `ir/axcore/*.axir`, 24 of them in `agent.axir`).
- A normalizer that cannot use an entry returns `none`, and its caller skips
  it. That is the right call for garbage, but it is silent, and nothing checked
  that "garbage" means the same thing in TypeScript and in the IR.
- Fixtures come from running TypeScript (`tools/axir/extractors/*`), so they
  only contain TypeScript-typed input. The parity ledger
  (`scripts/axir-agent-parity-check.mjs`) checks that every public option is
  classified and has a fixture, but not which shapes of that option the IR
  accepts.
- #945 audited the existing options by hand. These checks catch the next case
  automatically.

## Piece 1: the option schema

`scripts/axir-option-schema.mjs` (`npm run axir:option-schema`, and
`npm run axir:option-schema:check` in CI) uses the TypeScript compiler, as the
parity check does, to walk `AxAgentConfig` (`constructor.*`) and
`AxAgentForwardOptions` (`forward.*`). It writes
`ir/axcore/data/agent-option-schema.json`:

```json
"options": {
  "constructor.skillsCatalog": {"source":"src/ax/agent/agentInternal/agentOptimizeTypes.ts","required":false,"kind":"array","items":{"kind":"ref","type":"AxAgentCatalogSkill"}}
},
"types": {
  "AxAgentCatalogSkill": {"kind":"object","fields":{"content":{"required":false,"kind":"string"},"description":{"required":false,"kind":"string"},"id":{"required":true,"kind":"string"},"name":{"required":true,"kind":"string"}}}
}
```

Shape kinds: `string`, `number`, `boolean`, `enum` (literal values), `null`,
`array` (`items`), `object` (`fields`, each with `required`), `map` (index
signature, `entries`), `union` (`of`), `ref` (named type in `types`),
`function` (callbacks), `host_object` (classes and interfaces with methods,
such as an AI service or a runtime: passed through, not normalized), `any`.

When you change an agent option type, run `npm run axir:option-schema` and
commit the result.

Choices:

- Named object types are written once under `types` and referenced, so the
  file stays small (184 options, 35 types, about 147 KB). Generic helpers
  (`Partial`, `Omit`, `Pick`, …) are inlined, since their names say nothing
  about the shape.
- One line per option and per type, so a TypeScript change shows up as a
  one-line diff on the options it touches. `ir/axcore/data/**` is excluded
  from Biome, so the format sticks. No port or generated package reads the
  file.
- Option keys use the parity ledger's `constructor.` / `forward.` prefixes, so
  the two inventories line up. The generator does not import the parity
  script because that script runs its gate on import; the shared
  `programForInventory` code (about 30 lines) could move to a small module
  later.
- Known gap: generic instantiations share a name (`AxFunction<…>`), and the
  first one seen wins. That is fine for agent options; it needs a stable
  naming rule if the schema grows to `ai()` or `flow()` options.

## Piece 2: the IR check (`axir input-shapes`)

`tools/axir/internal/axir/input_shapes.go`, command
`axir input-shapes [--schema FILE] [--options a,b] [--json] <root>`
(`npm run axir:input-shapes` in CI).

How it works:

1. **Find where the option goes.** It follows the value from
   `core.get %options["skillsCatalog"]` through the snake_case alias read
   (`core.get %options["skills_catalog"] default %camel`) and `core.let`, to
   every `core.call @op(...)` that receives it. No annotations are needed.
2. **Find the entry normalizer.** For list options, it looks in the receiving
   op for `core.for %item in %list` loops and for a call `@entry(%item)` whose
   result is kept only when it `type_is "object"`. It also reads guards
   written straight in the loop body (`continue`, or "store only inside this
   `if`").
3. **Read the guards.** Inside the entry normalizer it tracks which SSA value
   holds which field (`core.get %entry["name"]`, through `string_trim`), what
   each boolean tests (`type_is`, `eq … ""`, `not`, `and`, `or`), and which
   `core.if` ends the entry (`return none`, or `continue` in a loop). Only
   guards on the straight-line path count: a guard nested inside another
   condition is not an unconditional requirement. Calls to another
   normalizer on the same entry are followed.
4. **Compare with the schema.** For each field the IR requires:
   - optional in TypeScript → **error** (the #941 class);
   - required, but the IR wants one type where TypeScript allows several
     (`id: string | number` vs `type_is "string"`) → **error**;
   - not in the TypeScript type at all → warning;
   - required and the IR also wants it non-empty → accepted (TypeScript's
     type cannot say "non-empty"; piece 3 covers that case).

Output on today's tree (trimmed):

```
constructor.skillsCatalog -> @agent_catalog_skill_search, @agent_normalize_skill_catalog, @render_agent_skills_catalog_list (per entry: @agent_normalize_catalog_skill_entry); IR keeps an entry only with name:string, name:non-empty
constructor.memoriesCatalog -> @agent_catalog_memory_search, @agent_merge_memory_results; IR keeps an entry only with content:string, id:string, id:non-empty
constructor.skills -> … (per entry: @agent_normalize_skill_entry); IR keeps an entry only with content:string, name:string, name:non-empty
```

and on the IR from before the #941 fix (`git archive 906f62064^ ir/axcore`):

```
constructor.skillsCatalog -> … (per entry: @agent_normalize_skill_entry); IR keeps an entry only with content:string, name:string, name:non-empty
…/agent.axir:4463: error: constructor.skillsCatalog .content: @agent_normalize_skill_catalog -> @agent_normalize_skill_entry drops the entry when "content" is missing, but TypeScript marks it optional
```

With the pre-#943 TypeScript types (where `content` was required), the same
old IR passes: the check compares the IR with the types, not with what users
need. See "Honest limit" above.

Tests: `tools/axir/internal/axir/input_shapes_test.go` covers the binding
through the snake_case alias, the pre-#943 guard shape (`and` of two type
tests, `not`, `eq ""`), the fixed shape, and inline loop guards (including
that setting a field on a loop-local value is not "keeping" the entry).

### What it does not cover yet

Of 184 options, 27 are objects or lists of objects; the check finds where 14
of them go. The rest:

- **Options shaped in the same op that reads them** (`playbook`,
  `contextMap`, `agentIdentity`, `contextCache`, `speech`, …): no call to
  follow. Fix: also run the guard reader on the reading op, with the option
  value as the input.
- **Unions** (16 options plus 7 lists of unions, including `functions`,
  `contextFields`, `autoUpgrade`, `contextPolicy`): the reader needs to pick
  the object branch of the union and to accept guards that route by type
  instead of dropping.
- **Nested objects** (`playbook.learn`, `contextPolicy.budget`): recurse into
  `fields`.
- **Guards the reader does not recognise** (helper predicates, guards inside
  conditions): when dataflow is not enough, an explicit annotation on the op
  (`attr input_option = "constructor.playbook"`, `attr input_path = "learn"`)
  can name the binding. The checker should also print every option it could
  not bind, so coverage is visible rather than silently partial.
- The binding by key name is not scoped to the options map: a `core.get` with
  the same key on another object also counts (for example `skills` also binds
  `@normalize_agent_string_list`, which shapes `discover({skills})`). Harmless
  for finding drops, but the annotation above would make it exact.

## Piece 3: TypeScript-vs-Python comparison (`npm run axir:input-diff`)

`tools/axir/differential/input-variants.ts` with
`tools/axir/differential/python_first_request.py`.

1. It picks every option in the schema whose value is a list of objects:
   today `constructor.skillsCatalog`, `constructor.skills`, `forward.skills`
   and `constructor.memoriesCatalog`. Name options on the command line to
   run only those.
2. From the schema it builds a base value of two entries with sample values
   for every field. Each entry's strings share a distinctive word ("amber",
   "cobalt"). The variants change the first entry; the second is a control.
3. Variants: each field missing, `null`, wrong type, and `""` for strings; an
   unknown extra field; the option under its snake_case key; the option as an
   object instead of a list.
4. Each variant is **in-type** (the TypeScript type allows it: optional field
   missing, empty string, extra field) or **off-type** (everything else).
   In-type differences fail the run; off-type differences are reported only.
5. Each variant runs through TypeScript's `agent()` and through the Python
   port, both with a scripted model and runtime: the distiller's one turn
   hands the task to the executor, and the executor's first request ends the
   run. The script compares every message of the distiller's and the
   executor's first requests. The two harnesses' scripted runtimes differ in
   one prompt line (observation boundaries), so each side is compared by its
   change from its own base value rather than raw.
6. **No passing by looking at nothing:** if the base value does not show in
   either side's requests, the option fails ("add a seed"). Seeds in the
   script set extra options or a different question for an option that needs
   them; `memoriesCatalog` only reaches the executor as a relevance hint, so
   its seed asks about "amber".

Today's tree:

```
constructor.memoriesCatalog: 12 variants, 0 in-type difference(s), 1 off-type difference(s)
  diff  off-type  snake_case key memories_catalog    TS: entry dropped    Python: entry kept
constructor.skills: 15 variants, 0 in-type difference(s), 0 off-type difference(s)
constructor.skillsCatalog: 20 variants, 0 in-type difference(s), 9 off-type difference(s)
  diff  off-type  content (optional) wrong type      TS: error (TypeError: (skill.content ?? "").slice is not a function) Python: entry kept
  diff  off-type  id (required) missing              TS: entry kept       Python: entry kept
        TS only: ["+ - `undefined` — name amber — description amber"]; Python only: ["+ - `name amber` — name amber — description amber"]
  diff  off-type  name (required) missing            TS: entry kept       Python: entry dropped
  …
forward.skills: 15 variants, 0 in-type difference(s), 0 off-type difference(s)
62 variants: TS 680 ms, Python 884 ms (one process each)
ok: no in-type differences between TypeScript and the Python port. Off-type differences are reported only.
```

Before the TypeScript fix in this PR, the same run failed with
`FAIL in-type id (required) empty string` and `FAIL in-type name (required)
empty string`.

On the pre-#941-fix tree (`906f62064^`, with its own schema, where `content`
is required) the `skillsCatalog` run shows the original bug:

```
diff  off-type  content (required) missing         TS: error (TypeError: Cannot read properties of undefined (reading 'slice')) Python: entry dropped
```

That row is the #941 report: TypeScript crashes, every port silently drops the
entry. Because `content` was required in the type, the row is off-type: it is
reported, not failed. A useful rule when reading the report: **off-type rows
where TypeScript throws a `TypeError` and the port silently drops or ignores
the input** almost always point at a bug on one side (#945 fixed several:
groups without `title`, memories without `content`).

The off-type rows on today's tree are expected: TypeScript renders
`undefined` or `42` where the ports fall back or drop, and the ports honour
their snake_case aliases, which TypeScript ignores.

### Cost

- About 20 variants per list option. All 62 variants run in about 0.7 s in
  TypeScript and 0.9 s in the Python port (one process each, mostly start-up).
  The CI job's time is mostly setup and `npm ci`.
- All agent options, once covered: 27 structured options at 10 to 40 variants
  each, about 95 scalar options at about 4 each (wrong type, `null`, each enum
  value), plus unions: roughly 1,000 to 1,500 variants, an estimated 10 to
  20 s for TypeScript and 30 to 60 s for Python.
- Go would add a build (about a minute) for no extra coverage of IR logic.
  Python is the right single port; host-template bugs per language stay with
  the per-language fixtures.

### What it does not cover yet

- Only lists of objects. Objects, unions and scalars need small generator
  additions (`forward.*` options already go to `forward()`).
- Some options only act together with others (`functions` need stub
  implementations, callbacks need host stubs as the fixture runners already
  provide). Each needs a seed.
- The first distiller and executor requests are a good view for options that
  shape prompts. Options that act later (retries, citations, playbook
  learning) need a later request or the run result to compare; the fixture
  runners already record these.
- Off-type differences have no reviewed list yet. Once the comparison covers
  more options, keep a list of accepted off-type differences with a reason
  (like the parity ledger) and fail on new ones.

## Piece 4: what a port does with input it drops (proposal, not built)

Today: nothing visible. Options, all within the "no surprise behaviour
changes" rule (default behaviour changes must be opt-in or wait for the next
major):

| Option | Default behaviour change? | Cost | Notes |
|---|---|---|---|
| **A. Diagnostic callback** `onInputDiagnostic(d)` | none: only fires when set | moderate | `d = {option, path, reason, action}`, e.g. `{option: "skillsCatalog", path: "[0].content", reason: "missing", action: "dropped"}` |
| **B. Strict mode** `inputValidation: "strict"` | none: opt-in | small on top of A | collects A's diagnostics during construction and throws one error listing them all |
| C. Warn by default (logger / `warnings.warn` / stderr) | yes | small on top of A | next major at the earliest; noisy for hosts that pass extra keys on purpose |
| D. Error by default | yes, breaking | small on top of A | not recommended even at a major: ports accept looser input on purpose (aliases, defaults) |

Recommendation: **A, with B on top of it. Consider C for the next major.**

How A fits the IR: normalizers stay pure. Each drop site that returns `none`
also records `{option, path, reason, action}` into a per-construction list
(an extra out-parameter, or a list on the agent state that the factory
passes down). At the end of construction the factory calls the callback once
per diagnostic. TypeScript gets the same option so the feature is portable
and fixtures can pin it; for TypeScript users most diagnostics cannot happen
because the types forbid the input, but plain-JS users benefit too. Piece 2's
guard reader can list every drop site, which gives the work list and later a
check that every drop site records a diagnostic.

## Plan to cover every agent option

| Step | What | Size | State |
|---|---|---|---|
| 1 | Schema freshness, IR check and comparison in CI | | done (this PR) |
| 2 | IR check: options shaped in their reading op, unions, nested objects, print unbound options; binding annotations where dataflow is not enough | 3 to 4 days | open |
| 3 | Triage step 2's findings: fix each one or record it with a reason | 1 to 3 days, depends on findings | open |
| 4 | Reject unknown `core.type_is` names in the compiler | | done (#947) |
| 5 | Comparison for every option kind, per-option seeds and views, reviewed list of accepted off-type differences | 4 to 5 days | open (lists of objects done) |
| 6 | Diagnostic callback (A) and strict mode (B) in TS, AxIR and the five ports, with fixtures; docs and skill updates | 4 to 5 days | open, needs a decision |
| 7 | Extend the schema and both checks to other public option surfaces (`ai()` config, `ax()` / `flow()` forward options) | 3 to 5 days | open |

## Files

- `scripts/axir-option-schema.mjs`: schema generator and `--check`.
- `ir/axcore/data/agent-option-schema.json`: generated schema.
- `tools/axir/internal/axir/input_shapes.go`, `input_shapes_test.go`, and the
  `input-shapes` command in `tools/axir/main.go`.
- `tools/axir/differential/input-variants.ts`,
  `tools/axir/differential/python_first_request.py`.
- `package.json`: `axir:option-schema`, `axir:option-schema:check`,
  `axir:input-shapes`, `axir:input-diff`.
- `.github/workflows/ci.yml`: job `axir-input-shapes` (runs for any
  non-documentation change), required by CI Summary.

Reproducing the pre-#941 results:

```bash
git archive 906f62064^ ir/axcore | tar -x -C /tmp/old-ir
npm run axir -- input-shapes --options constructor.skillsCatalog /tmp/old-ir/ir/axcore/root.axir
```

For the comparison on the old tree, extract `src/ax`, `packages/python`,
`tsconfig.json` and `package.json` from `906f62064^` into a folder, link
`node_modules`, copy in `scripts/axir-option-schema.mjs` and
`tools/axir/differential/`, then run `node scripts/axir-option-schema.mjs` and
`npx tsx tools/axir/differential/input-variants.ts constructor.skillsCatalog`
there.
