#!/bin/sh
# Compiles packages/java with the QuickJS profile (quickjs4j on Chicory,
# resolved from Maven Central by the package's own helper, so it needs `mvn`)
# and starts JavaStepServer. Run from the repository root. It compiles again
# only when a source is newer than the last build; `--build` builds and exits.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/../../.." && pwd)
package="$root/packages/java"
build="${TMPDIR:-/tmp}/ax-step-server-check-java"
classes="$build/classes"
stamp="$build/built"
if [ ! -f "$build/classpath" ]; then
  mkdir -p "$build"
  cp=${AXIR_QUICKJS4J_CP:-$(sh "$package/examples/runtime_profiles/resolve_quickjs4j_cp.sh")}
  test -n "$cp"
  printf '%s' "$cp" > "$build/classpath"
fi
cp=$(cat "$build/classpath")
if [ ! -f "$stamp" ] || [ -n "$(find "$package/dev" "$here/JavaStepServer.java" -name '*.java' -newer "$stamp" -print | head -n 1)" ]; then
  rm -rf "$classes"
  mkdir -p "$classes"
  javac --release 17 -nowarn -cp "$cp" -d "$classes" \
    "$package"/dev/axllm/ax/*.java "$package"/dev/axllm/ax/runtime/quickjs/*.java \
    "$here/JavaStepServer.java" >&2
  touch "$stamp"
fi
if [ "${1:-}" = "--build" ]; then exit 0; fi
exec java -cp "$classes:$cp" JavaStepServer
