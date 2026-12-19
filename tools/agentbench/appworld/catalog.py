#!/usr/bin/env python3
"""Write IDs/family IDs only; never load task instructions or ground truth."""

import argparse
import contextlib
import json
import os
from pathlib import Path
import sys

from bridge import AppWorldBridge, SPLITS


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", required=True)
    parser.add_argument("--splits", nargs="+", choices=SPLITS, default=list(SPLITS))
    args = parser.parse_args()
    with contextlib.redirect_stdout(sys.stderr):
        bridge = AppWorldBridge()
        catalogs = [bridge.catalog(split) for split in args.splits]
    output = Path(args.output)
    output.parent.mkdir(parents=True, exist_ok=True)
    descriptor = os.open(output, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(descriptor, "w") as file:
        json.dump({"suite": "appworld", "catalogs": catalogs}, file, indent=2)
        file.write("\n")
    print(json.dumps({"output": str(output), "counts": {catalog["split"]: len(catalog["tasks"]) for catalog in catalogs}}))


if __name__ == "__main__":
    main()
