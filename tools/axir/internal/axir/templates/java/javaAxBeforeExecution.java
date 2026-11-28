package dev.axllm.ax;

@FunctionalInterface
public interface AxBeforeExecution {
  boolean check(AxBeforeExecutionEvent event) throws Exception;
}
