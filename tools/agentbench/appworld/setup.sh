#!/usr/bin/env bash
set -euo pipefail
umask 077

script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
benchmark_root="${1:-/tmp/ax-heldout/appworld}"
source_commit="42b5bcf3cd334fee33f0c37c02070a9f5807add5"
mkdir -p "$benchmark_root"
export UV_CACHE_DIR="$benchmark_root/cache"
export UV_PYTHON_INSTALL_DIR="$benchmark_root/python"
export APPWORLD_ROOT="$benchmark_root"
export APPWORLD_CACHE="$benchmark_root/appworld-cache"
export IPYTHONDIR="$benchmark_root/ipython"

if [[ ! -d "$benchmark_root/source/.git" ]]; then
  git clone --depth 1 https://github.com/StonyBrookNLP/appworld.git "$benchmark_root/source"
fi
if [[ "$(git -C "$benchmark_root/source" rev-parse HEAD)" != "$source_commit" ]]; then
  git -C "$benchmark_root/source" fetch --depth 1 origin "$source_commit"
  git -C "$benchmark_root/source" checkout --detach "$source_commit"
fi
git -C "$benchmark_root/source" lfs pull
if [[ ! -x "$benchmark_root/venv/bin/python" ]]; then
  uv venv --python 3.11 "$benchmark_root/venv"
fi
uv pip install --python "$benchmark_root/venv/bin/python" -r "$script_dir/requirements.lock" "$benchmark_root/source"
"$benchmark_root/venv/bin/appworld" install
if [[ ! -f "$benchmark_root/data/datasets/test_challenge.txt" ]]; then
  "$benchmark_root/venv/bin/appworld" download data --version 0.2.0 --root "$benchmark_root"
fi
"$benchmark_root/venv/bin/python" "$script_dir/catalog.py" --output "$benchmark_root/catalog.json"
