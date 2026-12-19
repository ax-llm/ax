#!/usr/bin/env bash
set -euo pipefail

task_dir="$(cd "$(dirname "$0")" && pwd)"
task_env="${AX_TOOLSANDBOX_ENV:-/tmp/ax-heldout/toolsandbox}"
task_python="${AX_TOOLSANDBOX_PYTHON:-python3.11}"
task_revision="c8571d7854316d2e1c5f288e59fe1e34e53f6dd1"
mkdir -p "$task_env"
if [[ ! -d "$task_env/source/.git" ]]; then
  git clone https://github.com/apple-aiml-research/ToolSandbox.git "$task_env/source"
  git -C "$task_env/source" checkout --detach "$task_revision"
fi
[[ "$(git -C "$task_env/source" rev-parse HEAD)" == "$task_revision" ]] || { echo 'Existing ToolSandbox checkout has the wrong revision.' >&2; exit 1; }
[[ -z "$(git -C "$task_env/source" status --porcelain --untracked-files=no)" ]] || { echo 'Existing upstream source has tracked modifications.' >&2; exit 1; }
if [[ ! -x "$task_env/venv/bin/python" ]]; then
  "$task_python" -m venv "$task_env/venv"
fi
export UV_CACHE_DIR="$task_env/uv-cache"
uv pip sync --python "$task_env/venv/bin/python" "$task_dir/requirements.lock"
uv pip install --python "$task_env/venv/bin/python" --no-deps -e "$task_env/source"
"$task_env/venv/bin/python" "$task_dir/bridge.py" --catalog "$task_env/catalog.json" --write-catalog
"$task_env/venv/bin/python" -m pytest -q "$task_dir/test_bridge.py"
