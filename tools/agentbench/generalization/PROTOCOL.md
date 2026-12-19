# Feedback-fix generalization check

Frozen before execution, 2026-11-16. Compare the corrected Ax core against the same pre-fix core used in the preceding interface development experiment. **Both arms run the actual distiller/executor/responder pipeline.** This is a correction-bundle comparison, not native calling versus code, a stage-count experiment, or a test against an unmodified published Ax release.

The baseline source is `/private/tmp/ax-heldout/interface-v2/control/src/ax`; the candidate is the current workspace core, matching the final development freeze. Both get identical current benchmark drivers and adapters. Preserve source archives, per-file hashes, catalogs and manifests. No source changes, prompt tuning, task replacement or episode retries after held-out execution starts. Run a wiring smoke on the existing development AppWorld and ToolSandbox tasks first; do not use new held-out task content for diagnosis.

## Corrections under test

The full-history preset retains its configured fresh-output ceiling; complete compact results survive when they fit; paused action replay reports observed calls and initialized bindings rather than repeating incomplete submitted programs or inferring their suffix executed; executor instructions reflect automatic observations; detached local promise rejections return to the owning turn without destroying saved state. These are the development-derived production changes. The experimental structured-code/native interface is not used in either arm.

## Selection and scope

Use only metadata catalogs and the union of all 23 prior top-level study/development manifests. Exclude all previously scheduled task IDs and their normalized families, including the latest AppWorld development additions. Deterministic selection seed: `ax-feedback-generalization-2026-11-16-v1`.

- **AppWorld primary:** 24 new families, 12 `test_normal` and 12 `test_challenge`, one task per family.
- **ToolSandbox fresh-family primary:** all six remaining locally executable normalized families. They fall in the identifier-derived `device_settings` domain, which overlaps the earlier development domain. They are new scenario families, not a new domain. This is a narrow transfer check and cannot support broad ToolSandbox generalization by itself.
- **ToolSandbox secondary:** 12 previously unused exact task variants from previously evaluated families, with one family per task. Balance the four upstream generators across base, distractor and scrambled variants using metadata only. Exclude the device-setting domain. Report this as an unseen-variant check, never as family-held-out evidence. Do not pool it with the fresh-family slice.

Earlier studies exhausted the other locally executable ToolSandbox families. No external-service credentials are available for the excluded network cases. Do not substitute related variants and describe them as independent fresh families.

Two attempts per task (environment seeds 601 and 602), two actor models (Gemini 3.5 Flash Lite and Gemini 4 Hydrogen), two arms: **336 episodes**. Models are not sampling-seeded. AppWorld accounts for 192 episodes, fresh-family ToolSandbox for 48, secondary ToolSandbox variants for 96. Each attempt is paired across arms. The 42 families, not the 336 episodes, are the independent sampling units for uncertainty; benchmarks and cohorts remain separate.

Never inspect held-out instructions, trajectories, individual outcomes, private simulator prompts or evaluator details. Automated audit/aggregation may read them but emits only aggregate checks and statistics. No individual outcome determines inclusion or implementation changes.

## Common execution controls

Both arms: lazy discovery enabled; relevance ranking off; full history; direct response off; 3,000-character runtime-output ceiling and 50,000-character evidence bound; identical business schemas and inspection policies; 64 total actor requests across stages/helpers/repairs; 256 business calls; 8,192 output tokens/request; 600-second actor limit; 24 dialogue rounds; one simultaneous business call; five-second settlement and 60-second grading. The treatment deliberately changes the effective fresh-output cap under accumulated history and the observation renderer; configured ceilings remain equal.

ToolSandbox retains the official evaluator and role visibility with the fixed GPT-6.1 Sol user simulator, 32 separately metered simulator requests, world clock `2026-11-16T20:00:00Z`, and `America/Los_Angeles` timezone. AppWorld uses its frozen upstream task world. No extra benchmark-specific actor hints are added.

One deterministically shuffled global queue (seed 616601), four isolated workers, mixing both models, arms and suites. Start after smoke workers and unrelated development runs have exited. Avoid heavy test/build jobs during the measured run. Latency includes setup, actor work and visible dialogue before grading; provider load and local concurrency remain limitations.

## Analysis fixed in advance

Primary quality: canonical binary AppWorld success and canonical continuous ToolSandbox similarity. Report AppWorld normal/challenge partitions and both ToolSandbox cohorts separately for each model. Exact full-score ToolSandbox rate is secondary, since the official evaluator includes soft response-text matching. Report preservation/minefield metrics, execution failures, missing results, grading failures, requests by stage, known actor/simulator tokens, unknown usage and actor wall time.

Missing, ungraded and infrastructure-failed cells count as zero in the primary all-scheduled quality estimate. Also report complete usable-pair sensitivity. Compute fixed-minus-baseline differences within task/seed/attempt pairs; average repeats within each family, then use 10,000 paired family-bootstrap draws for descriptive 95% intervals. Resource contrasts omit missing measurements and disclose their pair counts. Include ToolSandbox domain sensitivity, with its limited domain count explicit. Intervals are exploratory and uncorrected for multiple comparisons.

Audit source immutability, identical catalog fingerprints within paired cells, model/stage routing, actor/tool/simulator budgets and output-token limits. Keep all failures. Do not infer universal model or architecture superiority, and do not change production defaults based on this run.
