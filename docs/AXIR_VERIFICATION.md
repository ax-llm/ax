# AxIR Verification Instruments

Provenance checks source definitions. Coverage traces executed functions.
Perturbation checks whether each runner rejects changed expectations.
These checks cover Python, Go, Rust, Java and C++. The default suites live
in `ir/conformance/`. The separate `axagent-real` suite needs an engine.
Use the fixture count in each verification report for the current corpus.

## 1. Provenance — are the functions *defined* from the IR?

```
npm run axir -- audit provenance ir/axcore/root.axir
```

Proves every core-function registry entry is defined exactly once inside the
generated `BEGIN/END AXIR CORE EMITTED FUNCTIONS` markers, with no shadow
definitions elsewhere in the package. Enforced for all targets at compile
time and in CI (`test:axir` phase); per-package metrics land in
`packages/<target>/axir-provenance.json`.

Catches: hand-written reimplementations masquerading as generated code,
dropped emissions, duplicate definitions.

Cannot catch: an emitted function nobody calls — wrappers can pass every
fixture while running hand orchestration beside the generated code.

## 2. Coverage — are the functions *executed* by conformance?

```
npm run axir:audit:coverage          # all five targets + asymmetry diff
npm run axir -- audit --targets rust coverage ir/axcore/root.axir
```

Every emitted function marks itself on first entry when
`AXIR_COVERAGE_FILE` is set (a single env-gated branch otherwise). The audit
compiles each target, runs its full conformance suite with tracing, and
diffs the traced names against the registry — reporting unexercised
functions per module and **cross-target asymmetries** (a function exercised
under python but not under go is a wiring or runner gap in go).

Catches: wrappers that bypass emitted orchestration, fixture runners that
exercise hand parallels, suites that never reach a module.

Cannot catch: a runner that executes the right code but asserts nothing.

## 3. Perturbation — do the runners actually *check* the results?

```
npm run axir:perturb:check           # all targets; or: ... go rust
```

The gate changes one expectation in the first fixture of each default suite.
Four additional probes require a URL to be absent, supply an invalid Mermaid
direction, replace a Boolean with a number, and remove a Meta tool's
`strict` field. Every target must pass each original and reject each change.
This samples the assertion paths. It cannot prove that every field is read.

Catches: missing assertions, allowlist-gated comparisons, error paths that
fabricate the expected error from the fixture's own text.

Each runner invocation (here and in `npm run axir:gate:response-perturb`) is
killed after 10 minutes, and the gate then fails with a `TIMEOUT:` error that
names the target and suite. A hung fixture therefore can't stall CI until the
job timeout.

## Working the gaps

The coverage asymmetry section is the work queue: drive every target to the
python reference set, then shrink the *global* unexercised list (functions
no target exercises) by adding fixtures. When changing any runner, rerun all
three instruments — each fix historically moves more than one needle, and
the instruments check each other (the python self-containment tripwire in
`tools/axir/internal/axir/axir_test.go` is the static fourth man).
