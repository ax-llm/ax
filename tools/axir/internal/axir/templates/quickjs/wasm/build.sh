#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"
work_dir=$(mktemp -d)
trap 'rm -rf "$work_dir"' EXIT
zig_command=${ZIG:-zig}
[[ $("$zig_command" version) == 0.17.1 ]] || { echo 'Zig 0.17.1 is required' >&2; exit 1; }
archive="$work_dir/rquickjs-sys-0.12.2.crate"
if [[ $# -eq 1 ]]; then
  cp "$1" "$archive"
else
  curl -fLsS https://static.crates.io/crates/rquickjs-sys/rquickjs-sys-0.12.2.crate -o "$archive"
fi
printf '%s  %s\n' a13ac243b86a74120814ef7e9e30ad5a2c1199b7b9963b1cf7c84e4cdc1cad99 "$archive" | shasum -a 256 -c -
tar -xzf "$archive" -C "$work_dir"
quickjs="$work_dir/rquickjs-sys-0.12.2/quickjs"
sed 's/[[:blank:]]*$//' "$quickjs/LICENSE" | cmp LICENSE -
"$zig_command" cc -target wasm32-wasi -mcpu=mvp -mexec-model=reactor -Oz -g0 \
  -Wl,--strip-all -Wl,-z,stack-size=2097152 -D_GNU_SOURCE -I"$quickjs" \
  engine.c "$quickjs/quickjs.c" "$quickjs/libregexp.c" "$quickjs/libunicode.c" "$quickjs/dtoa.c" \
  -o "$work_dir/quickjs.wasm"
gzip -9n < "$work_dir/quickjs.wasm" > quickjs.wasm.gz
