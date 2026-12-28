package dev.axllm.ax;

/** A provider rejected a request because it exceeds the model's token limit. */
public final class AxTokenLimitError extends AxAIServiceStatusError {
  AxTokenLimitError(String message, int status, String code, Object responseBody) {
    super(message, status, code, responseBody, null, false);
  }
}
