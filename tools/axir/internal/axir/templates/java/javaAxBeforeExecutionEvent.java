package dev.axllm.ax;

import java.util.Map;

/** Metadata-only snapshot passed to the process-wide execution guard. */
public record AxBeforeExecutionEvent(Map<String, Object> value) {
  public AxBeforeExecutionEvent {
    value = AxUsageEvent.freezeMap(value);
  }

  public String operation() { return String.valueOf(value.get("operation")); }
  public Map<String, Object> context() { return Core.asMap(value.get("context")); }
}
