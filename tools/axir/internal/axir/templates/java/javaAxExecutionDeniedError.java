package dev.axllm.ax;

/** A process-wide execution policy denied an Ax operation. */
public final class AxExecutionDeniedError extends RuntimeException {
  public AxExecutionDeniedError(String operation, Throwable cause) {
    super("Ax execution denied for " + operation, cause);
  }
}
