/**
 * Best-effort static dependency extraction for flow execute mappings.
 *
 * This intentionally never invokes user code. It only recognizes direct state
 * reads that are safe to recognize from function source. Unknown state access is
 * marked unsafe so the planner can keep execution sequential.
 */
export interface AxFlowStateDependencyAnalysis {
  dependencies: string[];
  isSafe: boolean;
}

// Escape hatch for generated mapping closures (e.g. the mermaid compiler's
// table-driven wiring): source sniffing can't see through them, which would
// classify them unsafe and serialize the whole flow. A generator that knows
// its exact reads attaches them under this key.
export const explicitDependenciesKey = Symbol('axFlowExplicitDependencies');

export function analyzeStateDependencyMetadata(
  mapping: ((state: any) => any) | undefined
): AxFlowStateDependencyAnalysis {
  if (!mapping || typeof mapping !== 'function') {
    return { dependencies: [], isSafe: true };
  }

  const explicit = (
    mapping as { [explicitDependenciesKey]?: readonly string[] }
  )[explicitDependenciesKey];
  if (Array.isArray(explicit)) {
    return { dependencies: [...explicit], isSafe: true };
  }

  const source = Function.prototype.toString.call(mapping);
  if (/\barguments\b|\[native code\]/.test(source)) {
    return { dependencies: [], isSafe: false };
  }
  const destructuredFields = getDestructuredParameterFields(source);
  if (destructuredFields.length > 0) {
    // A partial match on a nested pattern silently drops later siblings.
    // Only a complete, flat list of identifiers and aliases is schedulable.
    const flat =
      /^(?:async\s*)?(?:function\s*\w*\s*)?\(\s*\{\s*[\w$]+(?:\s*:\s*[\w$]+)?(?:\s*,\s*[\w$]+(?:\s*:\s*[\w$]+)?)*\s*,?\s*\}\s*\)/.test(
        source
      );
    if (!flat) return { dependencies: [], isSafe: false };
    return {
      dependencies: destructuredFields,
      isSafe: destructuredFields.every((field) =>
        /^[a-zA-Z_$][\w$]*$/.test(field)
      ),
    };
  }

  const stateParamName = getFirstParameterName(source);
  const dependencies = new Set<string>();

  if (!stateParamName) {
    // An unrecognized parameter list may still consume the entire state.
    return {
      dependencies: [],
      isSafe: /^(?:async\s*)?(?:function\s*\w*\s*)?\(\s*\)/.test(source),
    };
  }

  const escapedParam = escapeRegExp(stateParamName);

  const directRead = new RegExp(
    `(?<![\\w$])${escapedParam}\\.([a-zA-Z_$][\\w$]*)`,
    'g'
  );
  for (const match of source.matchAll(directRead)) {
    if (match[1]) dependencies.add(match[1]);
  }

  for (const match of source.matchAll(
    new RegExp(`\\{\\s*([\\w\\s,:]+)\\s*\\}\\s*=\\s*${escapedParam}\\b`, 'g')
  )) {
    const fields = match[1]?.split(',') ?? [];
    for (const field of fields) {
      const name = field.trim().split(':')[0]?.trim();
      if (name) dependencies.add(name);
    }
  }

  return {
    dependencies: [...dependencies],
    isSafe: !new RegExp(`(?<![\\w$])${escapedParam}(?![\\w$])`).test(
      getFunctionBodySource(source).replace(directRead, '')
    ),
  };
}

export function analyzeStateDependencies(
  mapping: ((state: any) => any) | undefined
): string[] {
  return analyzeStateDependencyMetadata(mapping).dependencies;
}

function getFirstParameterName(source: string): string | undefined {
  const functionMatch = source.match(
    /^(?:async\s+)?function[^(]*\(\s*([A-Za-z_$][\w$]*)/
  );
  if (functionMatch?.[1]) {
    return functionMatch[1];
  }

  const arrowMatch = source.match(
    /^(?:async\s*)?(?:\(\s*)?([A-Za-z_$][\w$]*)\s*(?:[):=,]|\)\s*=>|=>)/
  );
  if (arrowMatch?.[1]) {
    return arrowMatch[1];
  }

  return undefined;
}

function getDestructuredParameterFields(source: string): string[] {
  const match =
    source.match(/^(?:async\s+)?function[^(]*\(\s*\{([^}]+)\}/) ??
    source.match(/^(?:async\s*)?\(\s*\{([^}]+)\}/);
  if (!match?.[1]) {
    return [];
  }

  return match[1]
    .split(',')
    .map((field) => field.trim().split(':')[0]?.split('=')[0]?.trim())
    .filter((field): field is string => !!field);
}

/** Only simple value/index transforms are known to ignore the state argument. */
export function deriveReadsState(
  transform: (...args: any[]) => unknown
): boolean {
  const source = Function.prototype.toString.call(transform);
  if (transform.length >= 3 || /\barguments\b|\[native code\]/.test(source))
    return true;
  // Treat defaults, destructuring, rest parameters and opaque functions conservatively.
  return !/^(?:async\s*)?(?:[\w$]+\s*=>|(?:function\s*[\w$]*\s*)?\(\s*(?:[\w$]+(?:\s*,\s*[\w$]+)?)?\s*\)\s*(?:=>|\{))/.test(
    source
  );
}

function getFunctionBodySource(source: string): string {
  const arrowIndex = source.indexOf('=>');
  if (arrowIndex >= 0 && !/^(?:async\s+)?function\b/.test(source)) {
    return source.slice(arrowIndex + 2);
  }

  const bodyIndex = source.indexOf('{');
  if (bodyIndex >= 0) {
    return source.slice(bodyIndex + 1);
  }

  return '';
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
