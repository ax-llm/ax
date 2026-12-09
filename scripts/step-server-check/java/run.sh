#!/bin/sh
# Compiles packages/java with the QuickJS profile (quickjs4j on Chicory,
# resolved from Maven Central by the package's own helper, so it needs `mvn`)
# and starts JavaStepServer. Run from the repository root.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/../../.." && pwd)
package="$root/packages/java"
classes="${TMPDIR:-/tmp}/ax-step-server-check-java"
rm -rf "$classes"
mkdir -p "$classes"
cp=${AXIR_QUICKJS4J_CP:-$(sh "$package/examples/runtime_profiles/resolve_quickjs4j_cp.sh")}
javac --release 17 -nowarn -cp "$cp" -d "$classes" \
  "$package"/dev/axllm/ax/*.java "$package"/dev/axllm/ax/runtime/quickjs/*.java \
  "$here/JavaStepServer.java" >&2
exec java -cp "$classes:$cp" JavaStepServer
