# AppWorld bridge

This adapter connects both Ax arms to the same public AppWorld API documentation
and API calls. It does not expose Python execution, host filesystem access, database
queries, evaluator controls, private APIs, or ground truth to either actor.
The arms use their existing JavaScript execution environments for computation.

## Pinned environment

- Official source: [StonyBrookNLP/appworld](https://github.com/StonyBrookNLP/appworld),
  commit `42b5bcf3cd334fee33f0c37c02070a9f5807add5` (`0.2.0.dev0`).
- Official minimal data: version `0.2.0`.
- Python: 3.11; local verification used 3.11.18 on macOS arm64.
- Dependencies: `requirements.lock`, installed into a dedicated virtual environment.
- Default root: `/tmp/ax-heldout/appworld`. Data, decrypted upstream code, hidden
  evaluation reports, caches, and episode artifacts remain outside this repository.

```sh
bash tools/agentbench/appworld/setup.sh /tmp/ax-heldout/appworld
```

The lock includes compatible FastAPI, Pydantic, and SQLModel versions. AppWorld's
unbounded current dependencies initially produced a Pydantic import error; the
locked combination passes the actual world/API/reset/grader checks below.
Setup does not modify the shared Python environment.

## Data separation and selection

`catalog.py` reads only official split ID files. Its output contains task IDs,
scenario-family IDs derived from their prefixes, split names, version information,
and an ordered-ID checksum. It never reads instructions, answers, difficulty
metadata, required apps, task solutions, or evaluation programs.

```sh
APPWORLD_ROOT=/tmp/ax-heldout/appworld \
APPWORLD_CACHE=/tmp/ax-heldout/appworld/appworld-cache \
/tmp/ax-heldout/appworld/venv/bin/python tools/agentbench/appworld/catalog.py \
  --output /tmp/ax-heldout/appworld/catalog.json
```

AppWorld's [development restrictions](https://github.com/StonyBrookNLP/appworld#no_entry_sign-agent-development-restrictions)
permit training/development inspection, but require test-normal and test-challenge
use to be aggregate-only. Do not inspect held-out task contents, per-task traces,
evaluation reports, or failures, or change prompts based on those results.
The external study selection protocol chooses held-out IDs without reading tasks.
Scenario IDs are official generator groupings, not semantic labels inferred from
hidden task content. A sampled subset does not support the official scenario goal
completion score unless all required variants are included.

## Runtime and grading

Each adapter `open` creates one Python subprocess and one fresh world with the
specified task state, simulated datetime, and random seed. The active world uses
`load_ground_truth=False`. A process cannot reopen another episode. The shared
bridge passes only approved nonsecret environment variables, so real model API
credentials do not enter the benchmark process.

Two identical tools are available to both arms:

- `appworld_docs`: app list, API list, or full API documentation, using official
  `api_docs` functions.
- `appworld_call`: one public app/API call with a JSON object of arguments;
  official API responses are returned directly. Public documentation whitelists
  both API names and argument names, preventing access to host requester options.

Ordinary API errors are recoverable observations. Abort, process, setup, and
grading failures remain infrastructure failures. The actor must call the official
`supervisor.complete_task` API itself; the adapter does not complete tasks or log
in on its behalf. Model-facing task notes contain only the official instruction,
supervisor information, simulated date/time, and public app descriptions.

After actor execution ends, `evaluate` seals further actions, saves the official
world state, and calls AppWorld's canonical `evaluate_task`. It returns numeric
counts and canonical `success`, never requirement text, answers, or failure
traces. Counts labeled `no_op_fail` concern checks that fail with no action;
`no_op_pass` are preservation checks that pass with no action. Failed preservation
checks provide a benchmark-defined collateral-effect measure, not a guarantee
that every possible side effect was detected. Canonical task success requires
all task checks to pass. Evaluation does not feed back to either actor.

Private canonical reports are saved under AppWorld's experiment output directory
for reproducibility. Held-out reports must remain unread during development.
Native and staged calls share one serialized AppWorld API dispatcher; the code
runtime may batch computation, but cannot bypass the public API boundary.

## Offline validation

No model API requests are made by either command:

```sh
APPWORLD_ROOT=/tmp/ax-heldout/appworld \
APPWORLD_CACHE=/tmp/ax-heldout/appworld/appworld-cache \
IPYTHONDIR=/tmp/ax-heldout/appworld/ipython APPWORLD_INTEGRATION=1 \
/tmp/ax-heldout/appworld/venv/bin/python -m unittest discover \
  -s tools/agentbench/appworld -p 'test_*.py' -v

npm run tsx tools/agentbench/appworld/smoke.ts
```

Python integration uses only the first official train task and verifies reset,
completion persistence, recoverable errors, grader separation, valid JSONL, and
the prohibition on reopening a process. The TypeScript smoke uses only the first
dev task and checks the actual shared subprocess/adapter connection.
