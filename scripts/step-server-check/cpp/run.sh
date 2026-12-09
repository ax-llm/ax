#!/bin/sh
# Compiles packages/cpp with native QuickJS and starts the step server. Run
# from the repository root. QuickJS comes from AXIR_QUICKJS_CFLAGS and
# AXIR_QUICKJS_LDFLAGS when set, else from Homebrew or Debian's libquickjs.
# It compiles again only when a source is newer than the last build; `--build`
# builds and exits.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/../../.." && pwd)
package="$root/packages/cpp"
cflags=${AXIR_QUICKJS_CFLAGS:-}
ldflags=${AXIR_QUICKJS_LDFLAGS:-}
if [ -z "$cflags" ] || [ -z "$ldflags" ]; then
  for prefix in /opt/homebrew/opt/quickjs /usr/local/opt/quickjs; do
    if [ -f "$prefix/include/quickjs/quickjs.h" ] && [ -f "$prefix/lib/quickjs/libquickjs.a" ]; then
      cflags="-I$prefix/include/quickjs"
      ldflags="$prefix/lib/quickjs/libquickjs.a -lm -ldl -pthread"
      break
    fi
  done
fi
if { [ -z "$cflags" ] || [ -z "$ldflags" ]; } && command -v dpkg >/dev/null 2>&1; then
  archive=$(dpkg -L libquickjs 2>/dev/null | awk '/\/libquickjs\.a$/ { print; exit }')
  if [ -n "$archive" ]; then
    cflags="-I/usr/include/quickjs"
    ldflags="$archive -lm -ldl -pthread"
  fi
fi
if [ -z "$cflags" ] || [ -z "$ldflags" ]; then
  echo "QuickJS not found: set AXIR_QUICKJS_CFLAGS and AXIR_QUICKJS_LDFLAGS" >&2
  exit 1
fi
build="${TMPDIR:-/tmp}/ax-step-server-check-cpp"
bin="$build/step_server"
mkdir -p "$build"
if [ ! -x "$bin" ] || [ -n "$(find "$package/axllm" "$here/main.cpp" \( -name '*.cpp' -o -name '*.hpp' -o -name '*.inc' \) -newer "$bin" -print | head -n 1)" ]; then
  # shellcheck disable=SC2086
  ${CXX:-g++} -std=c++17 -w -I "$package" $cflags \
    "$package/axllm/axllm.cpp" "$package/axllm/train.cpp" \
    "$package/axllm/runtime/quickjs/quickjs_runtime.cpp" "$here/main.cpp" \
    $ldflags -o "$bin.tmp" >&2
  mv "$bin.tmp" "$bin"
fi
if [ "${1:-}" = "--build" ]; then exit 0; fi
exec "$bin"
