from __future__ import annotations

from abc import ABC, abstractmethod
import base64
import codecs
import copy
from collections import deque
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass
from datetime import datetime
import hashlib
import http.client
import json
import logging
import math
import re
import os
import random
import threading
import time
import uuid
import urllib.error
import warnings
import urllib.parse
import urllib.request
from typing import Any, Callable, Iterable, Protocol, TypedDict, Literal
# AXIR_CORE_IMPORTS
from .signature import _core_string_utf8_length
from .schema import _core_url_valid, _core_string_utf16_units

def _core_string_codepoint_length(value): return len(value)

def _core_string_index_of(value, needle, start=0):
    return str(value).find(str(needle), max(0, int(start)))

from .signature import _core_record_new, _core_regex_match, _js_json_dumps, _js_number_text, _js_format, _js_text
import warnings

_CORE_DEPRECATIONS_SHOWN: set[str] = set()
_CORE_DEPRECATION_SINK = None


def _core_axgen_deprecation(key, message):
    # Deprecated port behavior warns once per process.
    if key in _CORE_DEPRECATIONS_SHOWN:
        return None
    _CORE_DEPRECATIONS_SHOWN.add(key)
    if _CORE_DEPRECATION_SINK is not None:
        _CORE_DEPRECATION_SINK(str(message))
        return None
    warnings.warn(str(message), DeprecationWarning, stacklevel=4)
    return None


def _core_axgen_capture_deprecations(sink):
    # Conformance hook: forgets the deprecations already shown and sends new
    # ones to sink (None warns again).
    global _CORE_DEPRECATION_SINK
    _CORE_DEPRECATIONS_SHOWN.clear()
    _CORE_DEPRECATION_SINK = sink

def _core_validation_error(message):
    return ValueError(str(message))

def _core_math_is_finite(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)


def _core_string_split_once(value, sep):
    left, marker, right = str(value).partition(str(sep))
    return {"left": left, "right": right, "found": bool(marker)}


def _core_regex_replace(pattern, repl, value):
    return re.sub(str(pattern), str(repl), str(value))


def _core_string_split(value, sep):
    return str(value).split(str(sep))

AxUsageContext = dict[str, Any]
AxUsageEvent = dict[str, Any]
AxUsageObserver = Callable[[AxUsageEvent], Any]
AxBeforeExecutionEvent = dict[str, Any]
AxBeforeExecution = Callable[[AxBeforeExecutionEvent], bool | None]


class AxExecutionDeniedError(RuntimeError):
    """A process-wide execution policy denied an Ax operation."""


class AxCancellationToken:
    """Thread-safe, one-shot cancellation shared by providers and event clocks."""

    def __init__(self):
        self._lock = threading.RLock()
        self._event = threading.Event()
        self._reason: str | None = None
        self._subscriptions: dict[int, Callable[[], Any]] = {}
        self._next_subscription = 0

    def __deepcopy__(self, memo):
        # Copies of call options must keep listening to the same signal.
        return self

    @property
    def cancelled(self) -> bool:
        return self._event.is_set()

    @property
    def reason(self) -> str | None:
        with self._lock:
            return self._reason

    def cancel(self, reason: str = "cancelled") -> bool:
        with self._lock:
            if self._event.is_set():
                return False
            self._reason = reason
            self._event.set()
            callbacks = list(self._subscriptions.values())
            self._subscriptions.clear()
        for callback in callbacks:
            callback()
        return True

    def wait(self, timeout: float | None = None) -> bool:
        return self._event.wait(timeout)

    def subscribe(self, callback: Callable[[], Any]) -> Callable[[], None]:
        with self._lock:
            if self._event.is_set():
                immediate = True
                subscription_id = -1
            else:
                immediate = False
                self._next_subscription += 1
                subscription_id = self._next_subscription
                self._subscriptions[subscription_id] = callback
        if immediate:
            callback()
            return lambda: None

        def remove() -> None:
            with self._lock:
                self._subscriptions.pop(subscription_id, None)

        return remove

    def throw_if_cancelled(self) -> None:
        if self.cancelled:
            raise AxAIServiceAbortedError(self.reason)

    @property
    def subscription_count(self) -> int:
        with self._lock:
            return len(self._subscriptions)


@dataclass(frozen=True)
class AxRateLimitInfo:
    operation: str
    provider: str
    model: str
    streaming: bool
    previous_model_usage: dict[str, Any] | None = None


class AxRateLimiter(Protocol):
    def __call__(self, next_request: Callable[[], Any], info: AxRateLimitInfo) -> Any:
        ...


class AxSpan(Protocol):
    def set_attributes(self, attributes: dict[str, Any]) -> None:
        ...

    def add_event(self, name: str, attributes: dict[str, Any] | None = None) -> None:
        ...

    def record_exception(self, error: BaseException | str) -> None:
        ...

    def set_status(self, status: str, description: str | None = None) -> None:
        ...

    def end(self) -> None:
        ...


class AxTracer(Protocol):
    def start_span(
        self,
        name: str,
        *,
        kind: str = "internal",
        attributes: dict[str, Any] | None = None,
        parent: AxSpan | None = None,
    ) -> AxSpan:
        ...


class AxCounter(Protocol):
    def add(self, value: float, attributes: dict[str, Any] | None = None) -> None:
        ...


class AxHistogram(Protocol):
    def record(self, value: float, attributes: dict[str, Any] | None = None) -> None:
        ...


class AxGauge(Protocol):
    def record(self, value: float, attributes: dict[str, Any] | None = None) -> None:
        ...


class AxMeter(Protocol):
    def create_counter(self, name: str, **options: Any) -> AxCounter:
        ...

    def create_histogram(self, name: str, **options: Any) -> AxHistogram:
        ...

    def create_gauge(self, name: str, **options: Any) -> AxGauge:
        ...


@dataclass(frozen=True)
class AxRuntimeHooks:
    rate_limiter: AxRateLimiter | None = None
    tracer: AxTracer | None = None
    meter: AxMeter | None = None


@dataclass(frozen=True)
class _AxRuntimeFrame:
    hooks: AxRuntimeHooks
    globals: AxRuntimeHooks
    span: AxSpan | None = None


_runtime_hooks_lock = threading.RLock()
_global_runtime_hooks = AxRuntimeHooks()
_runtime_frame: ContextVar[_AxRuntimeFrame | None] = ContextVar("ax_runtime_hooks", default=None)
_meter_cache_lock = threading.RLock()
_meter_cache: dict[int, tuple[Any, dict[tuple[str, str], Any]]] = {}


def set_rate_limiter(limiter: AxRateLimiter | None) -> None:
    """Set the process-wide rate limiter; pass None to clear it."""
    global _global_runtime_hooks
    with _runtime_hooks_lock:
        _global_runtime_hooks = AxRuntimeHooks(limiter, _global_runtime_hooks.tracer, _global_runtime_hooks.meter)


def set_tracer(tracer: AxTracer | None) -> None:
    """Set the process-wide tracer; pass None to clear it."""
    global _global_runtime_hooks
    with _runtime_hooks_lock:
        _global_runtime_hooks = AxRuntimeHooks(_global_runtime_hooks.rate_limiter, tracer, _global_runtime_hooks.meter)


def set_meter(meter: AxMeter | None) -> None:
    """Set the process-wide meter; pass None to clear it."""
    global _global_runtime_hooks
    with _runtime_hooks_lock:
        _global_runtime_hooks = AxRuntimeHooks(_global_runtime_hooks.rate_limiter, _global_runtime_hooks.tracer, meter)


def _snapshot_global_runtime_hooks() -> AxRuntimeHooks:
    with _runtime_hooks_lock:
        return _global_runtime_hooks


_global_caching_function: Callable[..., Any] | None = None


def set_caching_function(caching_function: Callable[..., Any] | None) -> None:
    """Set the process-wide AxGen caching function; pass None to clear it.

    AxGen uses it when neither the forward call nor the constructor sets
    ``caching_function``: ``fn(key)`` returns a stored output or None, and
    ``fn(key, output)`` stores one.
    """
    global _global_caching_function
    with _runtime_hooks_lock:
        _global_caching_function = caching_function


def _snapshot_global_caching_function() -> Callable[..., Any] | None:
    with _runtime_hooks_lock:
        return _global_caching_function


_global_function_result_formatter: Callable[[Any], Any] | None = None


def set_function_result_formatter(formatter: Callable[[Any], Any] | None) -> None:
    """Set the process-wide tool result formatter, as TS's
    ``axGlobals.functionResultFormatter``; pass None to restore the default.

    AxGen uses it when neither the forward call nor the program sets
    ``function_result_formatter``: ``formatter(result)`` returns the text the
    model gets for a tool result, and an empty text goes as ``done``.
    """
    global _global_function_result_formatter
    with _runtime_hooks_lock:
        _global_function_result_formatter = formatter


def _snapshot_global_function_result_formatter() -> Callable[[Any], Any] | None:
    with _runtime_hooks_lock:
        return _global_function_result_formatter


def _coerce_runtime_hooks(value: Any) -> AxRuntimeHooks:
    if isinstance(value, AxRuntimeHooks):
        return value
    if not isinstance(value, dict):
        return AxRuntimeHooks()
    return AxRuntimeHooks(
        value.get("rate_limiter") or value.get("rateLimiter"),
        value.get("tracer"),
        value.get("meter"),
    )


def _runtime_hooks_from_options(options: dict[str, Any] | None) -> AxRuntimeHooks:
    if not isinstance(options, dict):
        return AxRuntimeHooks()
    nested = _coerce_runtime_hooks(options.get("runtime_hooks") or options.get("runtimeHooks"))
    return AxRuntimeHooks(
        options.get("rate_limiter") or options.get("rateLimiter") or nested.rate_limiter,
        options.get("tracer") or nested.tracer,
        options.get("meter") or nested.meter,
    )


def _strip_runtime_hooks(options: dict[str, Any] | None) -> dict[str, Any]:
    out = dict(options or {})
    for key in ("runtime_hooks", "runtimeHooks", "rate_limiter", "rateLimiter", "tracer", "meter"):
        out.pop(key, None)
    return out


def _merge_runtime_hooks(*layers: AxRuntimeHooks | None) -> AxRuntimeHooks:
    rate_limiter = tracer = meter = None
    for layer in layers:
        if layer is None:
            continue
        if rate_limiter is None and layer.rate_limiter is not None:
            rate_limiter = layer.rate_limiter
        if tracer is None and layer.tracer is not None:
            tracer = layer.tracer
        if meter is None and layer.meter is not None:
            meter = layer.meter
    return AxRuntimeHooks(rate_limiter, tracer, meter)


def _effective_runtime_hooks(call_options: dict[str, Any] | None = None, service_hooks: AxRuntimeHooks | None = None) -> AxRuntimeHooks:
    frame = _runtime_frame.get()
    globals_snapshot = frame.globals if frame else _snapshot_global_runtime_hooks()
    return _merge_runtime_hooks(
        _runtime_hooks_from_options(call_options),
        frame.hooks if frame else None,
        service_hooks,
        globals_snapshot,
    )


def _call_optional(target: Any, snake: str, camel: str, *args: Any) -> Any:
    if target is None:
        return None
    method = getattr(target, snake, None) or getattr(target, camel, None)
    if callable(method):
        return method(*args)
    return None


def _start_runtime_span(hooks: AxRuntimeHooks, name: str, kind: str, attributes: dict[str, Any]) -> AxSpan | None:
    tracer = hooks.tracer
    if tracer is None:
        return None
    parent = _runtime_frame.get().span if _runtime_frame.get() else None
    try:
        start = getattr(tracer, "start_span", None)
        if callable(start):
            return start(name, kind=kind, attributes=dict(attributes), parent=parent)
        start = getattr(tracer, "startSpan", None)
        if callable(start):
            return start({"name": name, "kind": kind, "attributes": dict(attributes)}, parent)
    except BaseException:
        pass
    return None


def _finish_runtime_span(span: AxSpan | None, error: BaseException | None = None) -> None:
    if span is None:
        return
    try:
        if error is not None:
            _call_optional(span, "record_exception", "recordException", error)
            _call_optional(span, "set_status", "setStatus", "error", str(error))
        else:
            _call_optional(span, "set_status", "setStatus", "ok", None)
        _call_optional(span, "end", "end")
    except BaseException:
        pass


def _meter_instrument(meter: AxMeter | None, kind: str, name: str) -> Any:
    if meter is None:
        return None
    key = id(meter)
    with _meter_cache_lock:
        cached = _meter_cache.get(key)
        if cached is None or cached[0] is not meter:
            cached = (meter, {})
            _meter_cache[key] = cached
        instruments = cached[1]
        instrument = instruments.get((kind, name))
        if instrument is not None:
            return instrument
        try:
            snake = f"create_{kind}"
            camel = "create" + kind.title()
            creator = getattr(meter, snake, None) or getattr(meter, camel, None)
            instrument = creator(name) if callable(creator) else None
        except BaseException:
            instrument = None
        if instrument is not None:
            instruments[(kind, name)] = instrument
        return instrument


def _record_runtime_metric(meter: AxMeter | None, kind: str, name: str, value: float, attributes: dict[str, Any]) -> None:
    try:
        instrument = _meter_instrument(meter, kind, name)
        if instrument is None:
            return
        method = getattr(instrument, "add" if kind == "counter" else "record", None)
        if callable(method):
            method(value, dict(attributes))
    except BaseException:
        pass


@contextmanager
def _runtime_hook_scope(
    call_hooks: AxRuntimeHooks | dict[str, Any] | None,
    program_hooks: AxRuntimeHooks | None,
    *,
    span_name: str,
    span_kind: str = "internal",
    attributes: dict[str, Any] | None = None,
    metric_prefix: str = "ax_gen_generation",
    metric_labels: dict[str, Any] | None = None,
):
    # metric_labels (TS's custom labels) go on the metrics, not the span.
    parent = _runtime_frame.get()
    hooks = _merge_runtime_hooks(
        _coerce_runtime_hooks(call_hooks),
        parent.hooks if parent else None,
        program_hooks,
    )
    globals_snapshot = parent.globals if parent else _snapshot_global_runtime_hooks()
    effective = _merge_runtime_hooks(hooks, globals_snapshot)
    attrs = dict(attributes or {})
    span = _start_runtime_span(effective, span_name, span_kind, attrs)
    metric_attrs = {**attrs, **(metric_labels or {})}
    token = _runtime_frame.set(_AxRuntimeFrame(hooks, globals_snapshot, span or (parent.span if parent else None)))
    started = time.perf_counter()
    error = None
    _record_runtime_metric(effective.meter, "counter", f"{metric_prefix}_requests_total", 1, metric_attrs)
    try:
        yield effective
    except BaseException as exc:
        error = exc
        _record_runtime_metric(effective.meter, "counter", f"{metric_prefix}_errors_total", 1, metric_attrs)
        raise
    finally:
        _record_runtime_metric(effective.meter, "histogram", f"{metric_prefix}_duration_ms", (time.perf_counter() - started) * 1000, metric_attrs)
        _finish_runtime_span(span, error)
        _runtime_frame.reset(token)

_usage_observer_lock = threading.RLock()
_usage_observer: AxUsageObserver | None = None
_before_execution: AxBeforeExecution | None = None


def set_before_execution(guard: AxBeforeExecution | None) -> None:
    """Install a synchronous process-wide execution guard, or clear it with None."""
    global _before_execution
    with _usage_observer_lock:
        _before_execution = guard


def _check_execution(operation, options, **metadata):
    with _usage_observer_lock:
        guard = _before_execution
    if guard is None:
        return
    try:
        event = copy.deepcopy(build_before_execution_event(operation, options, metadata))
        decision = guard(event)
        if decision is not None and not isinstance(decision, bool):
            if hasattr(decision, "close"):
                decision.close()
            raise TypeError("The execution guard must return bool or None")
    except Exception as error:
        raise AxExecutionDeniedError(f"Ax execution denied for {operation}") from error
    if decision is False:
        raise AxExecutionDeniedError(f"Ax execution denied for {operation}")


def _check_program_execution(operation, client, defaults, options, program_id, streaming):
    if _before_execution is None:
        return
    service_options = getattr(client, "get_options", lambda: {})()
    attributed = inherit_usage_context(defaults, options)
    _check_execution(operation, inherit_usage_context(service_options, attributed),
        programId=program_id, streaming=streaming)


def set_usage_observer(observer: AxUsageObserver | None) -> None:
    """Set the process-wide best-effort usage observer; pass None to clear it."""
    global _usage_observer
    with _usage_observer_lock:
        _usage_observer = observer


_environment_diagnostics_lock = threading.Lock()
_environment_diagnostics = {}


def _core_environment_diagnostic(options, metric, usage):
    context = (options or {}).get("usageContext") or (options or {}).get("usage_context") or {}
    run_id = context.get("runId") or context.get("run_id")
    if not isinstance(run_id, str):
        return
    with _environment_diagnostics_lock:
        meter = _environment_diagnostics.get(run_id)
        if meter is not None:
            _environment_diagnostics_record(meter, metric, usage)


class _EnvironmentMeter:
    def __enter__(self):
        self.run_id = str(uuid.uuid4())
        self.started = time.perf_counter()
        with _environment_diagnostics_lock:
            _environment_diagnostics[self.run_id] = _environment_diagnostics_new()
        return self

    def __exit__(self, *_):
        self.elapsed = round((time.perf_counter() - self.started) * 1000)
        with _environment_diagnostics_lock:
            self.state = _environment_diagnostics.pop(self.run_id)

    def result(self, turns):
        return _environment_diagnostics_finish(self.state, self.elapsed, turns)


def _emit_usage_event(
    operation: str,
    response: dict[str, Any],
    options: dict[str, Any] | None,
    streaming: bool,
    track_diagnostics: bool = True,
) -> None:
    try:
        event = build_usage_event(operation, response, options or {}, streaming)
    except Exception:
        return
    if track_diagnostics:
        _core_environment_diagnostic(options, "modelCalls", event)
    if not event:
        return
    with _usage_observer_lock:
        observer = _usage_observer
    if observer is None:
        return
    try:
        observer(copy.deepcopy(event))
    except BaseException:
        pass


def _usage_observed_stream(
    values: Iterable[dict[str, Any]],
    options: dict[str, Any],
    track_diagnostics: bool = True,
):
    cancellation = _cancellation_token(options)
    last_usage_response = None
    completed = False
    try:
        for value in values:
            if cancellation is not None: cancellation.throw_if_cancelled()
            model_usage = value.get("model_usage") or value.get("modelUsage")
            if isinstance(model_usage, dict) and model_usage.get("tokens"):
                last_usage_response = value
            yield value
            if cancellation is not None: cancellation.throw_if_cancelled()
        completed = True
    finally:
        if completed:
            _emit_usage_event("chat", last_usage_response or {}, options, True, track_diagnostics)
        close = getattr(values, "close", None)
        if callable(close):
            close()


def _invoke_rate_limiter(limiter: AxRateLimiter | None, next_request: Callable[[], Any], info: AxRateLimitInfo) -> Any:
    if limiter is None:
        return next_request()
    run = getattr(limiter, "run", None)
    if callable(run):
        return run(next_request, info)
    return limiter(next_request, info)


def _labeled(attributes: dict[str, Any], service_options: Any, call_options: Any, sanitize: bool) -> dict[str, Any]:
    # A metric's attributes with TS's custom labels: the service's, then the
    # call's (ai_custom_labels). TS cuts their values for the request
    # duration and errors (sanitize) but not for the request counter.
    labels = ai_custom_labels(service_options or {}, call_options or {}, sanitize)
    return {**attributes, **labels} if labels else attributes


def _gen_metric_labels(client: Any, gen_options: Any, call_options: Any) -> dict[str, Any]:
    # An AxGen run's custom labels, as TS's getMergedCustomLabels: the AI
    # service's, then the AxGen constructor's with the call's over them, each
    # value cut to 100 characters.
    run_labels = ai_custom_labels(gen_options or {}, call_options or {}, False)
    service_options = getattr(client, "options", None)
    return ai_custom_labels(service_options if isinstance(service_options, dict) else {}, {"customLabels": run_labels}, True)


def _runtime_observed_stream(
    values: Iterable[dict[str, Any]],
    options: dict[str, Any],
    span: AxSpan | None,
    meter: AxMeter | None,
    attributes: dict[str, Any],
    started: float,
    track_diagnostics: bool = True,
):
    error = None
    completed = False
    try:
        yield from _usage_observed_stream(values, options, track_diagnostics)
        completed = True
    except BaseException as exc:
        error = exc
        _record_runtime_metric(meter, "counter", "ax_llm_errors_total", 1, attributes)
        raise
    finally:
        if not completed and error is None:
            error = RuntimeError("stream terminated before completion")
            _record_runtime_metric(meter, "counter", "ax_llm_errors_total", 1, attributes)
        _record_runtime_metric(meter, "histogram", "ax_llm_request_duration_ms", (time.perf_counter() - started) * 1000, attributes)
        _finish_runtime_span(span, error)


class AxAIServiceError(Exception):
    def __init__(
        self,
        message: str,
        *,
        status: int | None = None,
        code: str | None = None,
        response_body: Any = None,
        request: Any = None,
        retryable: bool = False,
    ):
        super().__init__(message)
        self.status = status
        self.code = code
        self.response_body = response_body
        self.request = request
        self.retryable = retryable


class AxAIServiceStatusError(AxAIServiceError):
    pass


class AxTokenLimitError(AxAIServiceStatusError):
    pass


class AxAIServiceNetworkError(AxAIServiceError):
    pass


class AxAIServiceResponseError(AxAIServiceError):
    pass


class AxAIServiceStreamTerminatedError(AxAIServiceError):
    pass


class AxAIServiceTimeoutError(AxAIServiceError):
    pass


class AxAIServiceAuthenticationError(AxAIServiceError):
    pass


class AxAIServiceAbortedError(AxAIServiceError):
    def __init__(self, reason: str | None = None):
        message = "Request aborted" + (f": {reason}" if reason and reason != "cancelled" else "")
        super().__init__(message, retryable=False)
        self.reason = reason


def _call_timeout_error(timeout_ms: Any, request: Any) -> AxAIServiceTimeoutError:
    # TS's AxAIServiceTimeoutError for a call's timeoutMs. As in TS apiCall, the
    # request layer does not retry it; AxGen still retries it as an
    # infrastructure error.
    error = AxAIServiceTimeoutError(provider_call_timeout_message(timeout_ms), request=request, retryable=True)
    error.timeout_ms = timeout_ms
    return error


def _client_timeout_error(timeout_seconds: Any, exc: BaseException, request: Any) -> AxAIServiceError:
    # The client's own timeout (in seconds here) in TS's words, in milliseconds.
    # Like a call's timeoutMs, the request layer does not retry it. Without a
    # client timeout the operating system's timed out, which TS reports as a
    # network error.
    if isinstance(timeout_seconds, bool) or not isinstance(timeout_seconds, (int, float)) or timeout_seconds <= 0:
        return _network_error(exc, request)
    return AxAIServiceTimeoutError(provider_call_timeout_message(round(float(timeout_seconds) * 1000)), request=request, retryable=True)


# Conformance hooks for the request-layer retry: a sleep that records the
# delay instead of waiting, and fixed random and clock sources.
_REQUEST_RETRY_HOOKS: dict[str, Any] = {"sleep": None, "random": None, "now_ms": None}


def _retry_after_header(headers: Any) -> Any:
    if not isinstance(headers, dict):
        getter = getattr(headers, "get", None)
        return getter("Retry-After") if callable(getter) else None
    for key, value in headers.items():
        if str(key).lower() == "retry-after":
            return value
    return None


def _retry_failure(error: BaseException) -> dict[str, Any] | None:
    # TS apiCall's view of a failed request: its HTTP status (with its
    # Retry-After) or a network failure. Anything else is not retried.
    if isinstance(error, (AxAIServiceAuthenticationError, AxAIServiceAbortedError)):
        return None
    status = getattr(error, "status", None)
    if isinstance(status, int) and not isinstance(status, bool):
        return {"status": status, "retry_after": getattr(error, "retry_after", None)}
    if isinstance(error, AxAIServiceNetworkError):
        return {"network": True}
    return None


def _request_retry_sleep(delay_ms: float, cancellation: AxCancellationToken | None) -> None:
    sleep = _REQUEST_RETRY_HOOKS["sleep"]
    if sleep is not None:
        if cancellation is not None: cancellation.throw_if_cancelled()
        sleep(delay_ms)
        return
    _wait_backoff(delay_ms, cancellation)


def _request_retry_wait(config: dict[str, Any], attempt: int, error: BaseException, cancellation: AxCancellationToken | None) -> bool:
    # Wait before the failed request goes out again, as TS apiCall does, and
    # say whether it does.
    failure = _retry_failure(error)
    if failure is None:
        return False
    now_ms = _REQUEST_RETRY_HOOKS["now_ms"]
    rand = _REQUEST_RETRY_HOOKS["random"]
    delay = request_retry_delay(
        config,
        attempt,
        failure,
        now_ms() if now_ms is not None else time.time() * 1000,
        rand() if rand is not None else random.random(),
    )
    if delay is None:
        return False
    _request_retry_sleep(delay, cancellation)
    return True


def _is_transport_timeout(error: BaseException) -> bool:
    # A timeout the request itself ran out of (the client's own, a call's
    # timeoutMs). TS apiCall does not retry it. A 408 or 504 response, which
    # the ports type as a timeout, carries its status and is retried by it.
    return isinstance(error, AxAIServiceTimeoutError) and getattr(error, "status", None) is None


def _network_error(exc: BaseException, request: Any) -> AxAIServiceNetworkError:
    # TS's AxAIServiceNetworkError: "Network Error: " and the transport's message.
    return AxAIServiceNetworkError(f"Network Error: {exc}", request=request, retryable=True)


def _cancellation_token(options: dict[str, Any] | None) -> AxCancellationToken | None:
    if not isinstance(options, dict):
        return None
    token = options.get("cancellation") or options.get("cancellation_token") or options.get("cancellationToken")
    if token is not None and not isinstance(token, AxCancellationToken):
        raise TypeError("cancellation must be an AxCancellationToken")
    return token


def _check_cancelled(options: dict[str, Any] | None) -> AxCancellationToken | None:
    token = _cancellation_token(options)
    if token is not None:
        token.throw_if_cancelled()
    return token


def _wait_backoff(milliseconds: float, token: AxCancellationToken | None) -> None:
    if milliseconds <= 0:
        if token is not None: token.throw_if_cancelled()
        return
    if token is not None and token.wait(milliseconds / 1000.0):
        token.throw_if_cancelled()
    elif token is None:
        time.sleep(milliseconds / 1000.0)


class AxAIRefusalError(AxAIServiceError):
    pass


class AxUnsupportedCapabilityError(AxAIServiceError):
    pass


def ai(provider: str = "openai", **options):
    resolved = provider_resolve_profile(provider or "openai")
    if not resolved.get("known"):
        if isinstance(provider, str):
            raise ValueError(f"unsupported AxAI provider: {provider}")
        # Name only the type: a config dict passed by mistake carries its apiKey.
        raise ValueError(f"unsupported AxAI provider: expected a provider name, got {type(provider).__name__}")
    canonical = resolved.get("id")
    descriptor = provider_descriptor(canonical)
    # A profile without a base URL of its own needs the caller's (TS
    # resolveProfileURL); the generic client also takes OPENAI_BASE_URL.
    url_options = {**(options.get("options") or {}), **options}
    env_base_url = os.environ.get("OPENAI_BASE_URL")
    if canonical == "openai-compatible" and env_base_url and not any(url_options.get(key) for key in ("base_url", "baseUrl", "apiURL")):
        url_options["base_url"] = env_base_url
    provider_require_api_url(canonical, url_options)
    transport = descriptor.get("transport")
    if transport == "openai-responses":
        return OpenAIResponsesClient(_profile=canonical, **options)
    if transport == "gemini-generate-content":
        return GoogleGeminiClient(_profile=canonical, **options)
    if transport == "anthropic-messages":
        return AnthropicClient(_profile=canonical, **options)
    if transport in ("openai-decisions", "google-gemini-decisions"):
        options.setdefault("model", descriptor["defaultModel"])
        options.setdefault("base_url", descriptor["baseUrl"])
        return ProviderOperationClient(canonical, descriptor["name"], **options)
    if transport == "typesafe-system-one":
        options.setdefault("model", descriptor["defaultModel"])
        options.setdefault("api_key", options.pop("apiKey", None) or os.environ.get("TYPESAFE_APIKEY") or os.environ.get("TYPESAFE_API_KEY"))
        options.setdefault("base_url", descriptor["baseUrl"])
        return ProviderOperationClient(canonical, descriptor["name"], **options)
    if transport == "openai-chat":
        return OpenAICompatibleClient(_profile=canonical, **options)
    raise ValueError(f"profile {canonical} uses unsupported transport: {transport}")


def default_features() -> dict[str, Any]:
    return {
        "functions": True,
        "streaming": True,
        "structured_outputs": True,
        "media": {
            "images": {"supported": True, "formats": ["image/jpeg", "image/png", "image/webp"]},
            "audio": {"supported": False, "formats": [], "output": {"supported": False, "formats": []}},
            "files": {"supported": False, "formats": [], "upload_method": "none"},
            "urls": {"supported": False, "web_search": False, "context_fetching": False},
        },
        "caching": {"supported": False, "types": []},
        "thinking": False,
        "multi_turn": True,
    }


def default_metrics() -> dict[str, Any]:
    return {
        "latency": {
            "chat": {"mean": 0.0, "p95": 0.0, "p99": 0.0, "samples": []},
            "embed": {"mean": 0.0, "p95": 0.0, "p99": 0.0, "samples": []},
        },
        "errors": {
            "chat": {"count": 0, "rate": 0.0, "total": 0},
            "embed": {"count": 0, "rate": 0.0, "total": 0},
        },
    }


def _encode_multipart(payload: dict[str, Any]) -> tuple[bytes, str]:
    """Encode a request payload as multipart/form-data.

    Multipart operations (e.g. OpenAI /audio/transcriptions) carry the audio as a
    binary `file` or `audio` part; every other field is a plain form field. Its value is
    a base64 string (optionally a data: URL) or a dict {data, mimeType?, filename?}.
    """
    boundary = "----axllmFormBoundary" + uuid.uuid4().hex
    crlf = b"\r\n"
    parts: list[bytes] = []
    for key, value in payload.items():
        if value is None:
            continue
        if key in ("file", "audio"):
            if isinstance(value, dict):
                data = str(value.get("data", ""))
                filename = str(value.get("filename") or "audio.wav")
                content_type = str(value.get("mimeType") or value.get("mime_type") or "audio/wav")
            else:
                data = str(value)
                filename = "audio.wav"
                content_type = "audio/wav"
            if data.startswith("data:") and "," in data:
                data = data.split(",", 1)[1]
            try:
                file_bytes = base64.b64decode(data)
            except Exception:
                file_bytes = data.encode()
            parts.append(b"--" + boundary.encode() + crlf)
            parts.append(
                ('Content-Disposition: form-data; name="' + str(key) + '"; filename="' + filename + '"').encode() + crlf
            )
            parts.append(("Content-Type: " + content_type).encode() + crlf + crlf)
            parts.append(file_bytes + crlf)
        else:
            parts.append(b"--" + boundary.encode() + crlf)
            parts.append(('Content-Disposition: form-data; name="' + str(key) + '"').encode() + crlf)
            if key == "request":
                parts.append(b"Content-Type: application/json" + crlf)
            parts.append(crlf)
            parts.append(str(value).encode() + crlf)
    parts.append(b"--" + boundary.encode() + b"--" + crlf)
    return b"".join(parts), "multipart/form-data; boundary=" + boundary


def _realtime_event_is_ready(event: dict[str, Any]) -> bool:
    if not event.get("type") and event.get("sessionId"):
        return True
    if event.get("type") in (
        "session.created",
        "session.updated",
        "transcription_session.created",
        "transcription_session.updated",
        "ready",
        "sessionStarted",
    ):
        return True
    return "setupComplete" in event


def _realtime_event_is_done(event: dict[str, Any]) -> bool:
    if event.get("type") in ("response.done", "response.completed"):
        return True
    server_content = event.get("serverContent")
    # Extended thinking ends an acknowledgement turn IN_PROGRESS and answers in the next turn.
    return bool(
        server_content
        and server_content.get("turnComplete")
        and server_content.get("interactionStatus") != "IN_PROGRESS"
    )


class ScriptedRealtimeTransport:
    """Deterministic realtime transport for offline tests: returns canned inbound
    frames in order and records every event the driver sends. No network, so the
    realtime turn loop runs without credentials or a live socket."""

    def __init__(self, inbound: Iterable[dict[str, Any]]):
        self._inbound = list(inbound)
        self.sent: list[dict[str, Any]] = []
        self._meta = any('sessionId' in event and 'type' not in event for event in self._inbound)
        self._ended = threading.Event()

    def send(self, event: dict[str, Any]) -> None:
        self.sent.append(event)
        if event.get('type') == 'endStream':
            self._ended.set()

    def recv(self) -> dict[str, Any] | None:
        if self._inbound:
            return self._inbound.pop(0)
        if self._meta and not self._ended.wait(30):
            raise AxAIServiceError('scripted realtime input did not finish')
        return None

    def close(self) -> None:
        self._ended.set()


class _WebSocketRealtimeTransport:
    """Real realtime transport over the optional `websocket-client` dependency."""

    def __init__(self, url: str, headers: list[str], timeout: float | None, *, persistent=False):
        try:
            import websocket  # websocket-client
        except ImportError as exc:
            raise RuntimeError(
                "realtime audio requires the optional dependency 'websocket-client' "
                "(install axllm[realtime]) or pass a custom transport"
            ) from exc
        self._websocket = websocket
        self._ws = websocket.create_connection(url, header=headers, timeout=timeout or 30)
        self._persistent = persistent
        self._ws.settimeout(None if persistent else timeout or 30)
        self.sent: list[dict[str, Any]] = []

    def send(self, event: dict[str, Any]) -> None:
        if not self._persistent:
            self.sent.append(event)
        if event.get("type") == "binary":
            self._ws.send(base64.b64decode(str(event.get("data") or "")), opcode=self._websocket.ABNF.OPCODE_BINARY)
        else:
            self._ws.send(_js_json_dumps(event))

    def recv(self) -> dict[str, Any] | None:
        opcode, raw = self._ws.recv_data(control_frame=True)
        if opcode == self._websocket.ABNF.OPCODE_CLOSE:
            code = int.from_bytes(raw[:2], "big") if len(raw) >= 2 else 1005
            if code != 1000:
                raise AxAIServiceError(f"realtime WebSocket closed abnormally (code {code})")
            return None
        if opcode in (self._websocket.ABNF.OPCODE_PING, self._websocket.ABNF.OPCODE_PONG):
            return self.recv()
        if isinstance(raw, (bytes, bytearray)):
            raw = raw.decode("utf-8")
        return json.loads(raw)

    def abort(self) -> None:
        self._ws.abort()

    def close(self) -> None:
        try:
            if self._persistent:
                self._ws.shutdown()
            else:
                self._ws.close()
        except Exception:
            pass


class GeminiLiveSession:
    """A persistent Gemini Live WebSocket interaction with one event reader."""

    def __init__(self, model, interaction_id, connect, transport, timeout, options):
        self.model = model
        self.interaction_id = interaction_id
        self._transport = transport
        self._timeout = timeout
        self._options = options
        self._state = gemini_live_session_state(model)
        self._events = deque()
        self._lock = threading.RLock()
        self._read_lock = threading.Lock()
        self._closed = False
        self._error = None
        self._silence = None
        self._silence_generation = 0
        setup = self._deadline("connection")
        try:
            transport.send(connect)
            while self._state["phase"] == "connecting":
                self._receive()
                if self._closed:
                    raise self._error or AxAIServiceError("Gemini Live disconnected during setup")
            if model == "gemini-live-duplex-1":
                with self._lock:
                    self._schedule_silence(0.2)
        except BaseException:
            self.close()
            raise
        finally:
            setup.cancel()

    def _deadline(self, operation):
        timer = threading.Timer(self._timeout, self._finish, (
            AxAIServiceError(f"Gemini Live {operation} timed out"),
        ))
        timer.daemon = True
        timer.start()
        return timer

    def _finish(self, error=None):
        with self._lock:
            if self._closed:
                return
            self._closed = True
            self._error = error
            if self._silence is not None:
                self._silence.cancel()
        self._transport.close()

    def close(self):
        self._finish(AxAIServiceError("Gemini Live session closed"))

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.close()

    def _receive(self):
        error = None
        terminal = False
        try:
            event = self._transport.recv()
            with self._lock:
                if self._closed:
                    return
                if event is None:
                    message = ("Gemini Live interaction requires reconnection" if self._state.get("reconnect")
                               else "Gemini Live transport closed before completion")
                    raise AxAIServiceError(message)
                self._events.extend(gemini_live_session_receive(self._state, event))
                phase = self._state["phase"]
                terminal = phase in ("completed", "cancelled")
                if phase == "cancelled":
                    error = AxAIServiceError("Gemini Live interaction cancelled")
        except Exception as exc:
            error = exc
        if terminal or error is not None:
            self._finish(error)

    def next_event(self):
        """Read the next normalized event, or None after completion."""
        with self._read_lock:
            while True:
                with self._lock:
                    if self._events:
                        event = self._events.popleft()
                        break
                    if self._closed:
                        if self._error is not None:
                            raise self._error
                        return None
                self._receive()
        if "token_delta" in event:
            usage = {"ai": "GoogleGeminiAI", "model": self.model, "tokens": event["token_delta"]}
            _emit_usage_event("chat", {"model_usage": usage, "remote_session_id": self.interaction_id}, self._options, True)
        return event

    def _schedule_silence(self, delay):
        if self._closed or self._state["phase"] != "connected":
            return
        if self._silence is not None:
            self._silence.cancel()
        self._silence_generation += 1
        generation = self._silence_generation
        self._silence = threading.Timer(delay, self._send_silence, (generation,))
        self._silence.daemon = True
        self._silence.start()

    def _send_silence(self, generation):
        with self._lock:
            if self._closed or generation != self._silence_generation or self._state["phase"] != "connected":
                return
            try:
                self._send({"type": "audio", "data": _GEMINI_LIVE_SILENCE}, silence=True)
            except Exception as error:
                self._finish(error)

    def _send(self, command, *, silence=False):
        with self._lock:
            if self._closed:
                raise AxAIServiceError("Gemini Live session is not accepting input")
            wire = gemini_live_session_command(self._state, command)
            try:
                self._transport.send(wire)
            except Exception as error:
                self._finish(error)
                raise
            if self.model == "gemini-live-duplex-1" and command["type"] == "audio":
                self._schedule_silence(0.2 if silence else 0.3)
            if command["type"] == "complete" and self._silence is not None:
                self._silence.cancel()

    def send_audio(self, data):
        """Send base64 signed little-endian 16 kHz mono PCM."""
        self._send({"type": "audio", "data": data})

    def send_video(self, data):
        """Send a base64 JPEG frame, up to one per second."""
        self._send({"type": "video", "data": data})

    def send_text(self, text):
        self._send({"type": "text", "text": text})

    def submit_tool_result(self, call_id, result, is_error=False):
        self._send({"type": "tool.result", "call_id": call_id, "result": result, "is_error": is_error})

    def complete(self):
        """Request graceful completion and return the remaining events."""
        with self._lock:
            if not self._closed and self._state["phase"] == "connected":
                self._send({"type": "complete"})
        deadline = self._deadline("completion")
        try:
            events = []
            while (event := self.next_event()) is not None:
                events.append(event)
            return events
        finally:
            deadline.cancel()


_GEMINI_LIVE_SILENCE = base64.b64encode(bytes(6400)).decode("ascii")


class AxAIService(ABC):
    @abstractmethod
    def get_id(self) -> str:
        ...

    @abstractmethod
    def get_name(self) -> str:
        ...

    @abstractmethod
    def get_features(self, model: str | None = None) -> dict[str, Any]:
        ...

    def validate_chat_request(self, request: dict[str, Any]) -> None:
        """Optional side-effect-free validation before routing or transport."""

    def get_model_list(self):
        return []

    @abstractmethod
    def get_metrics(self) -> dict[str, Any]:
        ...

    def get_logger(self):
        return lambda _message: None

    def get_last_used_chat_model(self):
        return None

    def get_last_used_embed_model(self):
        return None

    def get_last_used_model_config(self):
        return None

    @abstractmethod
    def chat(self, request: dict[str, Any], options: dict[str, Any] | None = None):
        ...

    def chat_with_hooks(self, request: dict[str, Any], options: dict[str, Any] | None, hooks: AxRuntimeHooks):
        return self.chat(request, {**(options or {}), "runtime_hooks": hooks})

    def stream(self, request: dict[str, Any], options: dict[str, Any] | None = None):
        stream_request = copy.deepcopy(_coerce_chat_request(request))
        stream_request.setdefault("model_config", {})["stream"] = True
        result = self.chat(stream_request, {**(options or {}), "stream": True})
        if isinstance(result, dict):
            yield result
        else:
            yield from result

    def stream_with_hooks(self, request: dict[str, Any], options: dict[str, Any] | None, hooks: AxRuntimeHooks):
        return self.stream(request, {**(options or {}), "runtime_hooks": hooks})

    @abstractmethod
    def embed(self, request: dict[str, Any], options: dict[str, Any] | None = None):
        ...

    def embed_with_hooks(self, request: dict[str, Any], options: dict[str, Any] | None, hooks: AxRuntimeHooks):
        return self.embed(request, {**(options or {}), "runtime_hooks": hooks})

    @abstractmethod
    def transcribe(self, request: dict[str, Any], options: dict[str, Any] | None = None):
        ...

    @abstractmethod
    def speak(self, request: dict[str, Any], options: dict[str, Any] | None = None):
        ...

    def get_estimated_cost(self, model_usage: dict[str, Any] | None = None) -> float:
        return 0.0

    @abstractmethod
    def set_options(self, options: dict[str, Any]):
        ...

    @abstractmethod
    def get_options(self) -> dict[str, Any]:
        ...

    def complete(self, request: dict[str, Any]) -> dict[str, Any]:
        return chat_response_to_completion(self.chat(_coerce_chat_request(request)))


class AIClient(AxAIService):
    def owned_worker_factory(self):
        """Optional factory for an independently owned concurrent client."""
        return None


class AxBaseAI(AIClient):
    _track_diagnostic_chat = True
    def __init__(
        self,
        *,
        name: str,
        model: str,
        embed_model: str | None = None,
        model_config: dict[str, Any] | None = None,
        options: dict[str, Any] | None = None,
        features: dict[str, Any] | None = None,
    ):
        if not model:
            raise ValueError("No model defined")
        self.name = name
        self.id = str(uuid.uuid4())
        self.model = model
        self.embed_model = embed_model
        self.model_config = {"temperature": 0, **(model_config or {})}
        self.runtime_hooks = _runtime_hooks_from_options(options)
        self.options = _strip_runtime_hooks(options)
        self.features = copy.deepcopy(features or default_features())
        self.metrics = default_metrics()
        self._metrics_lock = threading.RLock()
        self.last_used_chat_model = None
        self.last_used_embed_model = None
        self.last_used_model_config = None
        self.last_model_usage = None

    def get_id(self) -> str:
        return self.id

    def get_name(self) -> str:
        return self.name

    def get_features(self, model: str | None = None) -> dict[str, Any]:
        return copy.deepcopy(self.features)

    def get_model_list(self):
        for key in ("models", "model_list", "modelList"):
            if key in self.options: return copy.deepcopy(self.options[key])
        models = []
        if self.model:
            models.append({"key": self.model, "description": f"{self.name} chat model", "model": self.model})
        if self.embed_model:
            models.append({"key": self.embed_model, "description": f"{self.name} embed model", "embedModel": self.embed_model})
        return models

    def get_metrics(self) -> dict[str, Any]:
        with self._metrics_lock: return copy.deepcopy(self.metrics)

    def get_last_used_chat_model(self):
        return self.last_used_chat_model

    def get_last_used_embed_model(self):
        return self.last_used_embed_model

    def get_last_used_model_config(self):
        return copy.deepcopy(self.last_used_model_config)

    def set_options(self, options: dict[str, Any]):
        if any(key in options for key in ("runtime_hooks", "runtimeHooks", "rate_limiter", "rateLimiter", "tracer", "meter")):
            self.runtime_hooks = _runtime_hooks_from_options(options)
        self.options = _strip_runtime_hooks(options)

    def set_rate_limiter(self, limiter: AxRateLimiter | None):
        self.runtime_hooks = AxRuntimeHooks(limiter, self.runtime_hooks.tracer, self.runtime_hooks.meter)
        return self

    def set_tracer(self, tracer: AxTracer | None):
        self.runtime_hooks = AxRuntimeHooks(self.runtime_hooks.rate_limiter, tracer, self.runtime_hooks.meter)
        return self

    def set_meter(self, meter: AxMeter | None):
        self.runtime_hooks = AxRuntimeHooks(self.runtime_hooks.rate_limiter, self.runtime_hooks.tracer, meter)
        return self

    def get_options(self) -> dict[str, Any]:
        return copy.deepcopy(self.options)

    def _model_catalog_provider(self) -> str:
        return str(self.name)

    def _merged_options(self, options: dict[str, Any] | None = None) -> dict[str, Any]:
        call_options = _strip_runtime_hooks(options)
        return merge_attributed_options(self.options, call_options)

    def _resolve_model_key(self, request: dict[str, Any], options: dict[str, Any] | None, embed: bool = False):
        # A key from the client's model list stands for that entry's model and
        # brings the entry's defaults underneath the caller's settings.
        resolved = resolve_model_key(self.options, request, options, self.embed_model if embed else self.model, embed)
        return resolved["request"], resolved["options"]

    def chat(self, request: dict[str, Any], options: dict[str, Any] | None = None):
        started = time.perf_counter()
        is_error = False
        span = None
        stream_returned = False
        hooks = _effective_runtime_hooks(options, self.runtime_hooks)
        try:
            _check_cancelled(options)
            req, options = self._resolve_model_key(_coerce_chat_request(request), options)
            validate_chat_request(req)
            merged_options = self._merged_options(options)
            model = req.get("model") or self.model
            provider_require_expensive_model_confirmation(self._model_catalog_provider(), str(model or ""), self.options, _strip_runtime_hooks(options))
            model_config = merge_model_config(self.model_config, req.get("model_config"), merged_options)
            if merged_options.get("stream") is not None:
                model_config["stream"] = bool(merged_options["stream"])
            req = {**req, "model": model, "model_config": model_config}
            self.last_used_chat_model = model
            self.last_used_model_config = copy.deepcopy(model_config)
            streaming = bool(model_config.get("stream"))
            _check_execution("chat", merged_options, provider=self.name, model=str(model), streaming=streaming)
            attributes = {"ax.operation": "chat", "ax.ai": self.name, "ax.model": str(model), "ax.streaming": streaming}
            span = _start_runtime_span(hooks, "ax_llm_chat", "client", attributes)
            _record_runtime_metric(hooks.meter, "counter", "ax_llm_requests_total", 1, _labeled(attributes, self.options, options, False))
            info = AxRateLimitInfo("chat", self.name, str(model), streaming, copy.deepcopy(self.last_model_usage))
            response = _invoke_rate_limiter(hooks.rate_limiter, lambda: self._chat(req, merged_options), info)
            if isinstance(response, dict):
                self.last_model_usage = copy.deepcopy(response.get("model_usage") or response.get("modelUsage"))
                _emit_usage_event("chat", response, merged_options, False, self._track_diagnostic_chat)
                _record_runtime_metric(hooks.meter, "histogram", "ax_llm_request_duration_ms", (time.perf_counter() - started) * 1000, _labeled(attributes, self.options, options, True))
                _finish_runtime_span(span)
                return response
            stream_returned = True
            return _runtime_observed_stream(response, merged_options, span, hooks.meter, attributes, started, self._track_diagnostic_chat)
        except Exception as exc:
            is_error = True
            if span is not None:
                attributes = {"ax.operation": "chat", "ax.ai": self.name, "ax.model": str(self.last_used_chat_model or self.model), "ax.streaming": bool((options or {}).get("stream"))}
                _record_runtime_metric(hooks.meter, "counter", "ax_llm_errors_total", 1, _labeled(attributes, self.options, options, True))
                _record_runtime_metric(hooks.meter, "histogram", "ax_llm_request_duration_ms", (time.perf_counter() - started) * 1000, _labeled(attributes, self.options, options, True))
                _finish_runtime_span(span, exc)
            raise
        finally:
            self._record_metrics("chat", time.perf_counter() - started, is_error)

    def embed(self, request: dict[str, Any], options: dict[str, Any] | None = None):
        started = time.perf_counter()
        is_error = False
        span = None
        hooks = _effective_runtime_hooks(options, self.runtime_hooks)
        try:
            _check_cancelled(options)
            request, options = self._resolve_model_key(request, options, True)
            texts = request.get("texts")
            if not texts:
                raise AxAIServiceResponseError("Embed texts is empty")
            embed_model = request.get("embed_model") or request.get("embedModel") or self.embed_model
            if not embed_model:
                raise AxAIServiceResponseError("Embed model not set")
            req = {**request, "texts": list(texts), "embed_model": embed_model}
            self.last_used_embed_model = embed_model
            merged_options = self._merged_options(options)
            _check_execution("embed", merged_options, provider=self.name, model=str(embed_model), streaming=False)
            attributes = {"ax.operation": "embed", "ax.ai": self.name, "ax.model": str(embed_model), "ax.streaming": False}
            span = _start_runtime_span(hooks, "ax_llm_embed", "client", attributes)
            _record_runtime_metric(hooks.meter, "counter", "ax_llm_requests_total", 1, _labeled(attributes, self.options, options, False))
            info = AxRateLimitInfo("embed", self.name, str(embed_model), False, copy.deepcopy(self.last_model_usage))
            response = _invoke_rate_limiter(hooks.rate_limiter, lambda: self._embed(req, merged_options), info)
            self.last_model_usage = copy.deepcopy(response.get("model_usage") or response.get("modelUsage")) if isinstance(response, dict) else None
            _emit_usage_event("embed", response, merged_options, False)
            _record_runtime_metric(hooks.meter, "histogram", "ax_llm_request_duration_ms", (time.perf_counter() - started) * 1000, _labeled(attributes, self.options, options, True))
            _finish_runtime_span(span)
            return response
        except Exception as exc:
            is_error = True
            attributes = {"ax.operation": "embed", "ax.ai": self.name, "ax.model": str(self.last_used_embed_model or self.embed_model or ""), "ax.streaming": False}
            _record_runtime_metric(hooks.meter, "counter", "ax_llm_errors_total", 1, _labeled(attributes, self.options, options, True))
            _record_runtime_metric(hooks.meter, "histogram", "ax_llm_request_duration_ms", (time.perf_counter() - started) * 1000, _labeled(attributes, self.options, options, True))
            _finish_runtime_span(span, exc)
            raise
        finally:
            self._record_metrics("embed", time.perf_counter() - started, is_error)

    @abstractmethod
    def _chat(self, request: dict[str, Any], options: dict[str, Any]):
        ...

    @abstractmethod
    def _embed(self, request: dict[str, Any], options: dict[str, Any]):
        ...

    def _record_metrics(self, kind: str, duration_seconds: float, is_error: bool):
        with self._metrics_lock:
            bucket = self.metrics["latency"][kind]
            bucket["samples"].append(duration_seconds * 1000)
            samples = bucket["samples"]
            bucket["mean"] = sum(samples) / len(samples)
            ordered = sorted(samples)
            bucket["p95"] = ordered[min(len(ordered) - 1, int(len(ordered) * 0.95))]
            bucket["p99"] = ordered[min(len(ordered) - 1, int(len(ordered) * 0.99))]
            errors = self.metrics["errors"][kind]
            errors["total"] += 1
            if is_error:
                errors["count"] += 1
            errors["rate"] = errors["count"] / errors["total"] if errors["total"] else 0.0


_OPENAI_ENV_PROFILES = frozenset({"openai", "openai-responses", "openai-compatible"})


class ProviderOperationClient(AxBaseAI):
    def owned_worker_factory(self):
        transport_factory = None
        if self.transport is not None:
            method = getattr(self.transport, "owned_worker_factory", None)
            transport_factory = method() if callable(method) else None
            if transport_factory is None: return None
        memo = {id(self.runtime_hooks):self.runtime_hooks, id(self.metrics):self.metrics, id(self._metrics_lock):self._metrics_lock}
        if self.transport is not None: memo[id(self.transport)] = self.transport
        if self.credential_provider is not None: memo[id(self.credential_provider)] = self.credential_provider
        try: snapshot = copy.deepcopy(self, dict(memo))
        except (TypeError, ValueError): return None
        def factory():
            owned = copy.deepcopy(snapshot, dict(memo))
            if transport_factory is not None: owned.transport = transport_factory()
            return owned
        return factory
    def __init__(
        self,
        profile: str,
        name: str,
        model: str = "gpt-4.1-mini",
        embed_model: str = "text-embedding-3-small",
        base_url: str | None = None,
        api_key: str | None = None,
        timeout: float = 60.0,
        api_version: str | None = None,
        options: dict[str, Any] | None = None,
        model_config: dict[str, Any] | None = None,
        transport: Callable[[dict[str, Any]], Any] | None = None,
        credential_provider: Callable[[dict[str, str]], dict[str, str]] | None = None,
        credentialProvider: Callable[[dict[str, str]], dict[str, str]] | None = None,
        usage_context: AxUsageContext | None = None,
        usageContext: AxUsageContext | None = None,
        **runtime_options,
    ):
        service_options = {**(options or {}), **runtime_options}
        if api_version is not None:
            service_options["api_version"] = api_version
        descriptor = provider_resolve_descriptor(profile, service_options)
        context = usage_context or usageContext
        if context:
            service_options["usage_context"] = copy.deepcopy(context)
            service_options["usageContext"] = copy.deepcopy(context)
        super().__init__(
            name=name,
            model=model,
            embed_model=embed_model,
            model_config=model_config,
            options=service_options,
            features=descriptor.get("features") or default_features(),
        )
        self.profile = profile
        # Only the caller's settings: provider_build_chat_request adds the
        # provider's sampling defaults (as its TS class starts from) under them,
        # after dropping the explicit ones the model rejects.
        self.model_config = copy.deepcopy(model_config or {})
        if profile == "google-gemini-decisions":
            google_decisions_require_number(self.options.get("trueThreshold", self.options.get("true_threshold", 0.5)), "trueThreshold", 0, 1)
        if profile == "openai-decisions":
            decisions_require_number(self.options.get("trueThreshold", self.options.get("true_threshold", 0.5)), "trueThreshold", 0, 1)
        if profile == "typesafe":
            typesafe_require_number(self.options.get("trueThreshold", self.options.get("true_threshold", 0.5)), "trueThreshold", 0, 1)
        self.descriptor = descriptor
        # OPENAI_BASE_URL and OPENAI_API_KEY belong to OpenAI's own profiles and
        # the generic client; any other provider's key never goes to that host,
        # and the OpenAI key never goes to another provider.
        reads_openai_env = profile in _OPENAI_ENV_PROFILES
        self.base_url = (base_url or (os.environ.get("OPENAI_BASE_URL") if reads_openai_env else None) or descriptor.get("baseUrl") or "https://api.openai.com/v1").rstrip("/")
        self.base_url_override = base_url.rstrip("/") if base_url else None
        if profile == "typesafe":
            env_api_key = os.environ.get("TYPESAFE_APIKEY") or os.environ.get("TYPESAFE_API_KEY")
        else:
            env_api_key = os.environ.get("OPENAI_API_KEY") if reads_openai_env else None
        self.api_key = api_key or env_api_key
        self.credential_provider = credential_provider or credentialProvider
        if self.descriptor.get("authRequired") and not self.api_key and not self.credential_provider:
            raise AxAIServiceAuthenticationError(provider_missing_api_key_message(self.profile))
        self.api_version = descriptor.get("apiVersion") or api_version
        self.timeout = timeout
        self.transport = transport
        self._context_cache_entries: dict[str, dict[str, Any]] = {}

    def __enter__(self):
        return self

    def __exit__(self, _exc_type, _exc, _tb):
        return False

    def get_estimated_cost(self, model_usage: dict[str, Any] | None = None) -> float:
        model_info = self.options.get("modelInfo", self.options.get("model_info"))
        return float(provider_estimate_cost(model_usage or {}, model_info))

    def _model_catalog_provider(self) -> str:
        return str(self.profile)

    def get_features(self, model: str | None = None) -> dict[str, Any]:
        return copy.deepcopy(
            provider_resolve_features(
                self.profile,
                str(model or self.model),
                self.options,
            )
        )

    def chat(self, request: dict[str, Any], options: dict[str, Any] | None = None):
        if self.profile not in ("openai-decisions", "google-gemini-decisions"):
            return super().chat(request, options)
        inherited = _check_cancelled(self.options)
        per_call = _check_cancelled(options)
        cancellation = inherited or per_call
        subscriptions = []
        try:
            if inherited is not None and per_call is not None and inherited is not per_call:
                cancellation = AxCancellationToken()
                subscriptions.append(inherited.subscribe(lambda: cancellation.cancel(inherited.reason or "cancelled")))
                subscriptions.append(per_call.subscribe(lambda: cancellation.cancel(per_call.reason or "cancelled")))
            resolved = dict(options or {})
            if cancellation is not None:
                resolved["cancellation"] = cancellation
            return super().chat(request, resolved)
        finally:
            for unsubscribe in subscriptions:
                unsubscribe()

    def embed(self, request: dict[str, Any], options: dict[str, Any] | None = None):
        return super().embed(request, options)

    def open_chat_session(self, request: dict[str, Any], options: dict[str, Any] | None = None):
        request, options = self._resolve_model_key(request, options)
        model = str(request.get("model") or self.model)
        if self.profile not in ("openai", "openai-responses") or not model.startswith("gpt-6-astra"):
            raise AxUnsupportedCapabilityError("Selected provider/model does not support chat sessions")
        from .session import _ResponsesChatSession
        return _ResponsesChatSession(self, request, options)

    def validate_chat_request(self, request: dict[str, Any]) -> None:
        req, _ = self._resolve_model_key(_coerce_chat_request(copy.deepcopy(request)), None)
        req["model"] = req.get("model") or self.model
        req["model_config"] = merge_model_config(self.model_config, req.get("model_config"), self.options)
        provider_validate_chat_request(self.profile, req, self.options)

    def _chat(self, request: dict[str, Any], options: dict[str, Any]):
        realtime_model = request.get("model") or self.model
        if provider_should_use_realtime(self.profile, str(realtime_model or ""), request, options):
            return self.realtime_chat(request, options)
        payload = provider_build_chat_request(self.profile, request, options)
        if payload.get("stream"):
            return self._stream_chat(payload, request, options)
        model = request.get("model") or payload.get("model") or self.model
        endpoint = self._operation_path("chat", model, payload=payload)
        raw = self._context_cache_chat(request, payload, model, endpoint, options)
        if raw is None:
            operation = "responses" if self.descriptor.get("transport") == "openai-responses" else "chat"
            raw = self._request_json_retried(endpoint, payload, stream=False, method=self._operation_method("chat"), operation=operation, base_url=self._call_base_url(options), cancellation=_cancellation_token(options), error_options=options, retry_options=options, timeout_ms=self._call_timeout_ms(options))
        return provider_normalize_chat_response(self.profile, raw, self.name, model, google_decisions_response_context(payload, options, request) if self.profile == "google-gemini-decisions" else decisions_response_context(payload, options, request) if self.profile == "openai-decisions" else typesafe_response_context(payload, options, request) if self.profile == "typesafe" else provider_response_context(payload, request.get("model_config") or {}, options))

    def _context_cache_chat(self, request, payload, model, endpoint, options):
        cancellation = _check_cancelled(options)
        cfg = (options or {}).get("contextCache", (options or {}).get("context_cache"))
        supported = bool((((self.descriptor.get("features") or {}).get("caching") or {}).get("supported")))
        if self.profile != "google-gemini" or not supported or not cfg:
            return None
        if cfg is True:
            cfg = {}
        if not isinstance(cfg, dict):
            return None
        call_base_url = self._call_base_url(options)
        timeout_ms = self._call_timeout_ms(options)
        explicit = str(cfg.get("name") or cfg.get("cacheName") or cfg.get("cache_name") or "")
        if explicit:
            cached_payload = copy.deepcopy(payload)
            cached_payload["cachedContent"] = explicit
            return self._request_json_retried(endpoint, cached_payload, stream=False, method=self._operation_method("chat"), base_url=call_base_url, cancellation=cancellation, error_options=options, retry_options=options, timeout_ms=timeout_ms)

        prompts = request.get("chat_prompt") or request.get("chatPrompt") or request.get("messages") or []
        non_system_seen = 0
        cached_content_count = 0
        for prompt in prompts if isinstance(prompts, list) else []:
            if not isinstance(prompt, dict) or prompt.get("role") == "system":
                continue
            non_system_seen += 1
            if prompt.get("cache") is True:
                cached_content_count = non_system_seen
        cache_body = {}
        for key in ("systemInstruction", "tools", "toolConfig"):
            if key in payload:
                cache_body[key] = copy.deepcopy(payload[key])
        contents = list(payload.get("contents") or [])
        if cached_content_count:
            cache_body["contents"] = copy.deepcopy(contents[:cached_content_count])
        if not cache_body.get("systemInstruction") and not cache_body.get("contents"):
            return None
        min_tokens = int(cfg.get("minTokens", cfg.get("min_tokens", 2048)))
        encoded = _js_json_dumps(cache_body, sort_keys=True)
        eligible = math.ceil(len(encoded) / 4) >= min_tokens
        ttl_seconds = int(cfg.get("ttlSeconds", cfg.get("ttl_seconds", 3600)))
        refresh_window_ms = int(float(cfg.get("refreshWindowSeconds", cfg.get("refresh_window_seconds", 300))) * 1000)
        content_hash = hashlib.sha256(encoded.encode()).hexdigest()
        cache_key = f"{self.profile}:{model}:{content_hash}"
        namespace = str(cfg.get("namespace") or "default")
        registry = cfg.get("registry")

        def registry_call(name, *args):
            callback = registry.get(name) if isinstance(registry, dict) else getattr(registry, name, None)
            return callback(*args) if callable(callback) else None

        external = registry is not None
        entry = registry_call("get", namespace, cache_key) if external else self._context_cache_entries.get(cache_key)
        entry = copy.deepcopy(entry) if isinstance(entry, dict) else {}
        now = int(time.time() * 1000)
        plan = ai_context_cache_plan(True, True, "", entry, now, refresh_window_ms, eligible)

        def save(value):
            if external:
                registry_call("set", namespace, cache_key, copy.deepcopy(value))
            else:
                self._context_cache_entries[cache_key] = copy.deepcopy(value)

        def expiry(value):
            raw = (value or {}).get("expireTime") or (value or {}).get("expire_time")
            parsed = 0
            if isinstance(raw, (int, float)):
                parsed = int(raw)
            elif isinstance(raw, str):
                try:
                    parsed = int(datetime.fromisoformat(raw.replace("Z", "+00:00")).timestamp() * 1000)
                except ValueError:
                    pass
            return ai_context_cache_expiry(parsed, int(time.time() * 1000))

        api_key = self.api_key or ""
        cache_name = str(plan.get("cacheName") or "")
        try:
            if plan.get("action") == "refresh":
                ops = ai_gemini_cache_ops(cache_name, ttl_seconds, api_key, str(model), cache_body, options)
                refreshed = self._request_json_retried(ops["update"]["path"], ops["update"]["request"], stream=False, method=ops["update"]["method"], base_url=ops["update"].get("base_url"), cancellation=cancellation, error_options=options, retry_options=options, timeout_ms=timeout_ms)
                expires_at = expiry(refreshed)
                if not expires_at:
                    raise AxAIServiceResponseError("Gemini cache refresh omitted a future expireTime", response_body=refreshed)
                save({"cacheName": cache_name, "expiresAt": expires_at})
            if plan.get("action") in ("create", "refresh") and (plan.get("action") == "create" or not cache_name):
                ops = ai_gemini_cache_ops("", ttl_seconds, api_key, str(model), cache_body, options)
                created = self._request_json_retried(ops["create"]["path"], ops["create"]["request"], stream=False, method=ops["create"]["method"], base_url=ops["create"].get("base_url"), cancellation=cancellation, error_options=options, retry_options=options, timeout_ms=timeout_ms)
                cache_name = str((created or {}).get("name") or "")
                expires_at = expiry(created)
                if not cache_name or not expires_at:
                    raise AxAIServiceResponseError("Gemini cache creation omitted name or future expireTime", response_body=created)
                save({"cacheName": cache_name, "expiresAt": expires_at})
        except AxAIServiceAbortedError:
            raise
        except AxAIServiceError:
            if plan.get("action") == "refresh":
                try:
                    ops = ai_gemini_cache_ops("", ttl_seconds, api_key, str(model), cache_body, options)
                    created = self._request_json_retried(ops["create"]["path"], ops["create"]["request"], stream=False, method=ops["create"]["method"], base_url=ops["create"].get("base_url"), cancellation=cancellation, error_options=options, retry_options=options, timeout_ms=timeout_ms)
                    cache_name = str((created or {}).get("name") or "")
                    expires_at = expiry(created)
                    if not cache_name or not expires_at:
                        raise AxAIServiceResponseError("Gemini cache recreation omitted name or future expireTime", response_body=created)
                    save({"cacheName": cache_name, "expiresAt": expires_at})
                except AxAIServiceAbortedError:
                    raise
                except AxAIServiceError:
                    return self._request_json_retried(endpoint, payload, stream=False, method=self._operation_method("chat"), base_url=call_base_url, cancellation=cancellation, error_options=options, retry_options=options, timeout_ms=timeout_ms)
            else:
                return self._request_json_retried(endpoint, payload, stream=False, method=self._operation_method("chat"), base_url=call_base_url, cancellation=cancellation, error_options=options, retry_options=options, timeout_ms=timeout_ms)
        if not cache_name:
            return None
        cached_payload = copy.deepcopy(payload)
        cached_payload.pop("systemInstruction", None)
        cached_payload["contents"] = contents[cached_content_count:]
        cached_payload.pop("tools", None)
        cached_payload.pop("toolConfig", None)
        cached_payload["cachedContent"] = cache_name
        try:
            return self._request_json_retried(endpoint, cached_payload, stream=False, method=self._operation_method("chat"), base_url=call_base_url, cancellation=cancellation, error_options=options, retry_options=options, timeout_ms=timeout_ms)
        except AxAIServiceError as error:
            if not ai_context_cache_rejection(error.status or 0, error.response_body):
                raise
            current = registry_call("get", namespace, cache_key) if external else self._context_cache_entries.get(cache_key)
            recovery = ai_context_cache_recovery(current or {}, cache_name, external)
            if recovery.get("invalidated"):
                if external:
                    registry_call("set", namespace, cache_key, recovery.get("externalEntry"))
                elif recovery.get("deleteInMemory"):
                    self._context_cache_entries.pop(cache_key, None)
            return self._request_json_retried(endpoint, payload, stream=False, method=self._operation_method("chat"), base_url=call_base_url, cancellation=cancellation, error_options=options, retry_options=options, timeout_ms=timeout_ms)

    def stream(self, request: dict[str, Any], options: dict[str, Any] | None = None):
        request, options = self._resolve_model_key(_coerce_chat_request(request), options)
        if self.get_features(request.get("model")).get("streaming") is False:
            yield self.chat(request, {**(options or {}), "stream": False})
            return
        _check_cancelled(options)
        req = _coerce_chat_request(request)
        req.setdefault("model_config", {})["stream"] = True
        validate_chat_request(req)
        merged_options = {**self._merged_options(options), "stream": True}
        model = req.get("model") or self.model
        provider_require_expensive_model_confirmation(self._model_catalog_provider(), str(model or ""), self.options, _strip_runtime_hooks(options))
        model_config = merge_model_config(self.model_config, req.get("model_config"), merged_options)
        model_config["stream"] = True
        _check_execution("chat", merged_options, provider=self.name, model=str(model), streaming=True)
        req = {**req, "model": model, "model_config": model_config}
        self.last_used_chat_model = model
        self.last_used_model_config = copy.deepcopy(model_config)
        if provider_should_use_realtime(self.profile, str(model), req, merged_options):
            yield from self._realtime_events(req, merged_options, terminal_delta=True)
            return
        payload = provider_build_chat_request(self.profile, req, merged_options)
        hooks = _effective_runtime_hooks(options, self.runtime_hooks)
        attributes = {"ax.operation": "chat", "ax.ai": self.name, "ax.model": str(model), "ax.streaming": True}
        span = _start_runtime_span(hooks, "ax_llm_chat", "client", attributes)
        _record_runtime_metric(hooks.meter, "counter", "ax_llm_requests_total", 1, _labeled(attributes, self.options, options, False))
        started = time.perf_counter()
        info = AxRateLimitInfo("chat", self.name, str(model), True, copy.deepcopy(self.last_model_usage))
        try:
            result = _invoke_rate_limiter(hooks.rate_limiter, lambda: self._stream_chat(payload, req, merged_options), info)
        except BaseException as exc:
            _record_runtime_metric(hooks.meter, "counter", "ax_llm_errors_total", 1, _labeled(attributes, self.options, options, True))
            _record_runtime_metric(hooks.meter, "histogram", "ax_llm_request_duration_ms", (time.perf_counter() - started) * 1000, _labeled(attributes, self.options, options, True))
            _finish_runtime_span(span, exc)
            raise
        yield from _runtime_observed_stream(result, merged_options, span, hooks.meter, _labeled(attributes, self.options, options, True), started)

    def _embed(self, request: dict[str, Any], options: dict[str, Any]):
        payload = provider_build_embed_request(self.profile, request, options)
        model = request.get("embed_model") or request.get("embedModel") or payload.get("model") or self.embed_model
        # The client pops base_url out of its options; the embed route still honors an explicit one.
        route_options = {**options, "base_url": self.base_url_override} if self.base_url_override else options
        endpoint = provider_embed_url(self.profile, str(model or ""), route_options) or self._operation_path("embed", model)
        raw = self._request_json_retried(endpoint, payload, stream=False, method=self._operation_method("embed"), operation="embed", base_url=self._call_base_url(options), cancellation=_cancellation_token(options), error_options=options, retry_options=options, timeout_ms=self._call_timeout_ms(options))
        return provider_normalize_embed_response(self.profile, raw, self.name, model)

    def _stream_chat(self, payload: dict[str, Any], request: dict[str, Any], options: dict[str, Any] | None = None):
        cancellation = _check_cancelled(options)
        model = request.get("model") or payload.get("model") or self.model
        endpoint = self._operation_path("stream_chat", model, payload=payload)
        call_base_url = self._call_base_url(options)
        timeout_ms = self._call_timeout_ms(options)
        cfg = resolve_stream_retry(options or {})
        response_context = provider_response_context(payload, request.get("model_config") or {}, options)
        initial_delay = float(cfg["initial_delay_ms"])
        max_delay = float(cfg["max_delay_ms"])
        backoff = float(cfg["backoff_factor"])
        start_attempt = 0
        sentinel = object()
        while True:
            # The stream's request goes through apiCall's request-layer retry.
            # Its first event is read once, as TS reads it after apiCall
            # returns: a failure to read it surfaces.
            raw = self._request_json_retried(endpoint, payload, stream=True, method=self._operation_method("stream_chat"), operation="stream_chat", base_url=call_base_url, cancellation=cancellation, error_options=options, retry_options=options, timeout_ms=timeout_ms)
            events = _iter_sse_json(raw)
            first = next(events, sentinel)
            # The first raw frame has a separate retry budget. Normalize it only
            # after deciding whether to reopen, so it never mutates prior state.
            if first is not sentinel and provider_should_retry_stream_start(self.profile, first, model, response_context, cfg, start_attempt):
                close = getattr(events, "close", None)
                if callable(close):
                    close()
                start_attempt += 1
                delay = min(initial_delay * (backoff ** (start_attempt - 1)), max_delay)
                _request_retry_sleep(delay, cancellation)
                continue
            state: dict[str, Any] = {}
            try:
                if first is not sentinel:
                    if cancellation is not None: cancellation.throw_if_cancelled()
                    yield provider_normalize_stream_delta(self.profile, first, state, self.name, model, response_context)
                    for event in events:
                        if cancellation is not None: cancellation.throw_if_cancelled()
                        yield provider_normalize_stream_delta(self.profile, event, state, self.name, model, response_context)
            finally:
                close = getattr(events, "close", None)
                if callable(close):
                    close()
            return

    def transcribe(self, request: dict[str, Any], options: dict[str, Any] | None = None):
        cancellation = _check_cancelled(options)
        descriptor = provider_operation_descriptor(self.profile, "transcribe")
        model = request.get("model") or descriptor.get("defaultModel") or self.model
        _check_execution("transcribe", self._merged_options(options), provider=self.name, model=str(model))
        payload = provider_build_transcribe_request(self.profile, request)
        body_key = "data" if descriptor.get("body") == "multipart" else "json"
        query = payload.pop("query", None) or {}
        endpoint = self._operation_path("transcribe", model)
        if query:
            endpoint += ("&" if "?" in endpoint else "?") + urllib.parse.urlencode(query)
        event_stream = self.profile == "meta" and (request.get("partialMode") is not None or request.get("partial_mode") is not None or request.get("emitAudioProgress") is True or request.get("emit_audio_progress") is True)
        raw = self._request_json(endpoint, payload, stream=False, body_key=body_key, method=self._operation_method("transcribe"), operation="transcribe", accept="text/event-stream" if event_stream else None, cancellation=cancellation, error_options=self._merged_options(options))
        if event_stream and isinstance(raw, (str, bytes, bytearray)):
            raw = {"events": list(_iter_sse_json(raw))}
        return provider_normalize_transcribe_response(self.profile, raw, request)

    def speak(self, request: dict[str, Any], options: dict[str, Any] | None = None):
        cancellation = _check_cancelled(options)
        merged_options = self._merged_options(options)
        descriptor = provider_resolve_speak_operation(self.profile, request, merged_options)
        model = request.get("model") or descriptor.get("defaultModel") or self.model
        _check_execution("speak", merged_options, provider=self.name, model=str(model))
        payload = provider_build_speak_request(self.profile, request)
        if descriptor.get("dialect") == "openai-realtime-speech":
            transport = merged_options.get("_realtime_transport")
            response = self.realtime_chat(payload, merged_options, transport=transport)
            _check_cancelled(options)
            result = _openai_realtime_speech_result(response, request)
            if result["format"] == "wav":
                pcm = base64.b64decode(result["data"], validate=True)
                header = bytes(int(octet) for octet in _openai_realtime_wav_header(len(pcm)))
                result["data"] = base64.b64encode(header + pcm).decode()
            return result
        body_key = "data" if descriptor.get("body") == "multipart" else "json"
        binary_response = descriptor.get("response") == "binary"
        raw = self._request_json(self._operation_path("speak", model, descriptor), payload, stream=False, body_key=body_key, binary_response=binary_response, method=str(descriptor.get("method") or "POST").upper(), operation="speak", cancellation=cancellation, error_options=merged_options)
        # As TS's axFetchJsonSpeech: a JSON body arrives parsed, and a binary
        # one as base64 with its Content-Type, which names its mime type.
        content_type = None
        if isinstance(raw, _BinaryBody):
            raw, content_type = raw.data, raw.content_type
        return provider_normalize_speak_response(self.profile, raw, request, content_type)

    def realtime(self, events: Iterable[dict[str, Any]], model: str | None = None):
        state: dict[str, Any] = {}
        for event in events:
            yield provider_normalize_realtime_event(self.profile, event, state, self.name, model or self.model)

    def _gemini_live_model(self, config):
        credentials = config.get("credentials") or {}
        selected = config.get("model") or credentials.get("model") or self.model
        return gemini_live_session_model(self.profile, selected, self.options)

    def create_realtime_session_token(self, config=None):
        """Provision a Gemini Live interaction and mint scoped credentials."""
        config = config or {}
        model = self._gemini_live_model(config)
        _check_execution("chat", self.options, provider=self.name, model=model, streaming=True)
        quiet = {**self.options, "verbose": False, "include_request_body_in_errors": False}
        body = gemini_live_interaction_request(model, config)
        interaction = self._request_json("/interactions", body, stream=False, error_options=quiet)
        token = self._request_json(gemini_live_token_path(interaction), {}, stream=False, error_options=quiet)
        return gemini_live_credentials(model, interaction, token)

    def open_realtime_session(self, config=None, *, transport=None):
        """Open a persistent Gemini Live 1 or Live Duplex 1 WebSocket session."""
        config = config or {}
        model = self._gemini_live_model(config)
        credentials = config.get("credentials")
        if credentials is None:
            credentials = self.create_realtime_session_token(config)
        else:
            _check_execution("chat", self.options, provider=self.name, model=model, streaming=True)
        target = gemini_live_session_target(model, credentials)
        timeout = self.timeout or 30
        if transport is None:
            try:
                transport = _WebSocketRealtimeTransport(target["url"], [], timeout, persistent=True)
            except Exception:
                raise AxAIServiceError("Gemini Live WebSocket connection failed") from None
        return GeminiLiveSession(model, credentials["interaction_id"], target["connect"], transport, timeout, self.options.copy())

    def realtime_audio_setup(self, request: dict[str, Any], options: dict[str, Any] | None = None):
        setup_options = {"api_key": self.api_key or "", **self._merged_options(options)}
        return provider_build_realtime_audio_setup(self.profile, request, setup_options)

    def realtime_audio_input(self, request: dict[str, Any]):
        return provider_build_realtime_audio_input(self.profile, request)

    def realtime_chat(self, request: dict[str, Any], options: dict[str, Any] | None = None, *, transport: Any = None):
        final = None
        for final in self._realtime_events(request, options, transport=transport):
            pass
        return final

    def _realtime_events(self, request, options=None, *, transport=None, terminal_delta=False):
        """Drive a realtime audio turn over a WebSocket transport: send the
        Core-built session setup + input events, fold the inbound event stream
        through the shared realtime codec, and return the final response. Pass a
        ScriptedRealtimeTransport to exercise the loop offline without a socket."""
        cancellation = _check_cancelled(options)
        model = request.get("model") or self.model
        setup = self.realtime_audio_setup(request, options)
        inputs = provider_build_realtime_audio_input(self.profile, request)
        if self.profile == "meta" and self.credential_provider:
            url, _ = self._realtime_ws_target(model, self._merged_options(options))
            fresh = self.credential_provider({"profile": self.profile, "operation": "realtime", "method": "WS", "url": url})
            setup = provider_apply_realtime_credentials(setup, fresh)
        own_transport = transport is None
        if transport is None:
            merged = self._merged_options(options)
            url, headers = self._realtime_ws_target(
                model, merged, "speak" if request.get("_ax_realtime_speech") else None
            )
            timeout = merged.get("timeoutMs", merged.get("timeout_ms"))
            seconds = timeout / 1000 if timeout is not None else self.timeout
            transport = _WebSocketRealtimeTransport(url, headers, seconds)
        unsubscribe = None
        if cancellation is not None:
            unsubscribe = cancellation.subscribe(getattr(transport, "abort", transport.close))
        events: list[dict[str, Any]] = []
        state: dict[str, Any] = {"partial_mode": setup.get("partialMode"), "_ax_realtime_speech": request.get("_ax_realtime_speech", False)}
        stopped = threading.Event()
        end_stream_sent = threading.Event()
        sender = None
        send_errors: list[BaseException] = []

        def send_inputs():
            try:
                for item in inputs:
                    if stopped.is_set():
                        return
                    if setup.get("audioEncoding") and item.get("type") == "binary":
                        rate = 16000 if setup.get("audioEncoding") == "PCM_16KHZ" else 24000
                        audio = base64.b64decode(str(item.get("data") or ""), validate=True)
                        if len(audio) % 2:
                            raise AxAIServiceError("PCM16 audio must contain complete 16-bit samples")
                        chunk_size = rate * 2 * 80 // 1000
                        for offset in range(0, len(audio), chunk_size):
                            if stopped.is_set():
                                return
                            chunk = audio[offset:offset + chunk_size]
                            transport.send({"type": "binary", "data": base64.b64encode(chunk).decode()})
                            if stopped.wait(len(chunk) / float(rate * 2)):
                                return
                    else:
                        if item.get("type") == "endStream":
                            end_stream_sent.set()
                        transport.send(item)
            except BaseException as error:
                send_errors.append(error)
                transport.close()  # Wake a receiver blocked on the socket.
        try:
            transport.send(setup)
            input_sent = False
            while True:
                event = transport.recv()
                if cancellation is not None:
                    cancellation.throw_if_cancelled()
                if event is None:
                    break
                if event.get("type") == "error":
                    detail = event.get("error") or {}
                    raise AxAIServiceError(event.get("message") or detail.get("message") or "realtime error", code=detail.get("code"))
                if _realtime_event_is_ready(event):
                    if event.get("sessionId"):
                        state["session_id"] = event["sessionId"]
                    if not input_sent:
                        input_sent = True
                        if setup.get("audioEncoding"):
                            sender = threading.Thread(target=send_inputs, daemon=True)
                            sender.start()
                        else:
                            send_inputs()
                    continue
                if setup.get("audioEncoding") and not input_sent:
                    raise AxAIServiceError("Meta Voice server did not acknowledge setup")
                normalized = provider_normalize_realtime_event(self.profile, event, state, self.name, model)
                events.append(normalized)
                yield normalized
                if _realtime_event_is_done(event):
                    break
        except Exception:
            if cancellation is not None:
                cancellation.throw_if_cancelled()
            raise
        finally:
            stopped.set()
            if unsubscribe is not None:
                unsubscribe()
            if own_transport:
                transport.close()
            if sender is not None:
                sender.join()
            if send_errors:
                raise send_errors[0]
        # Fold the per-delta normalize results into one turn response: concat the
        # transcript/text content and base64-concat the audio chunks (mirrors the
        # TS makeChatResponse; base64 join can't live in Core, so it stays here).
        if setup.get("audioEncoding") and not input_sent:
            raise AxAIServiceError("Meta Voice closed before acknowledging setup")
        if setup.get("audioEncoding") and not end_stream_sent.is_set():
            raise AxAIServiceError("Meta Voice closed before audio upload completed")
        contents: list[str] = []
        audio_chunks: list[str] = []
        function_calls: list[Any] = []
        response_id = None
        finish_reason = None
        model_usage = None
        for out in events:
            result = out["results"][0]
            if result.get("content"):
                contents.append(result["content"])
            audio = result.get("audio")
            if audio and audio.get("data"):
                audio_chunks.append(audio["data"])
            if result.get("function_calls"):
                function_calls.extend(result["function_calls"])
            if result.get("finish_reason"):
                finish_reason = result["finish_reason"]
            remote_id = out.get("remote_id") or result.get("id")
            if remote_id and remote_id != "0":
                response_id = remote_id
            if out.get("model_usage"):
                model_usage = out["model_usage"]
        text = "".join(contents)
        merged: dict[str, Any] = {
            "index": 0,
            "id": response_id or "realtime",
            "content": text,
            "function_calls": function_calls,
            "finish_reason": finish_reason or "stop",
        }
        if audio_chunks:
            combined = base64.b64encode(b"".join(base64.b64decode(chunk) for chunk in audio_chunks)).decode()
            merged["audio"] = {"data": combined, "format": "pcm16", "transcript": text}
        final = provider_finalize_realtime_response(self.profile, state, {"results": [merged], "remote_id": response_id, "model_usage": model_usage})
        yield provider_realtime_terminal_response(final) if terminal_delta else final

    def _realtime_ws_target(self, model: str | None, options: dict[str, Any] | None = None, operation: str | None = None):
        # Grammar-specific URL + auth construction lives in Core so the client
        # stays provider-agnostic.
        target_options = {"base_url": self.base_url, **(options or {})}
        target = provider_realtime_ws_url(self.profile, str(model or ""), self.api_key or "", target_options)
        url = target.get("url", "")
        headers = target.get("headers") or {}
        if operation and self.credential_provider:
            fresh = self.credential_provider({"profile": self.profile, "operation": operation, "method": "GET", "url": url})
            headers = provider_merge_headers(headers, fresh)
        return url, [f"{key}: {value}" for key, value in headers.items()]

    def _operation_path(self, operation: str, model: str | None = None, descriptor=None, payload=None):
        descriptor = descriptor or (self.descriptor.get("operations") or {}).get(operation) or provider_operation_descriptor(self.profile, operation)
        path = provider_chat_operation_path(self.profile, str(model or self.model), operation, str(descriptor.get("path", "/" + operation)), payload or {})
        if model is not None:
            path = path.replace("{model}", urllib.parse.quote(str(model), safe=""))
        if self.api_version:
            separator = "&" if "?" in path else "?"
            path += separator + "api-version=" + urllib.parse.quote(str(self.api_version), safe="")
        return path

    def _operation_method(self, operation: str) -> str:
        descriptor = (self.descriptor.get("operations") or {}).get(operation) or provider_operation_descriptor(self.profile, operation)
        return str(descriptor.get("method") or "POST").upper()

    def _call_timeout_ms(self, options):
        # The call's timeoutMs: TS's per-call timeout, in milliseconds.
        return provider_call_timeout_ms(options or {})

    def _call_base_url(self, options):
        # The call's options can move the provider's base URL (a Vertex beta
        # selects v1beta1), as TS resolves it for each call. An explicit base_url
        # or OPENAI_BASE_URL still wins.
        descriptor_base = str(self.descriptor.get("baseUrl") or "").rstrip("/")
        if self.base_url_override or not options or self.base_url != descriptor_base:
            return self.base_url
        resolved = str(provider_resolve_descriptor(self.profile, options).get("baseUrl") or "").rstrip("/")
        return resolved or self.base_url

    def _restore_read_timeout(self, response, timeout_ms):
        # A call's timeoutMs bounds only the wait for the response headers, as
        # TS apiCall's timer does; the body reads under the client's timeout.
        if timeout_ms is None:
            return
        sock = getattr(getattr(getattr(response, "fp", None), "raw", None), "_sock", None)
        if sock is not None:
            try: sock.settimeout(self.timeout)
            except OSError: pass

    def _open_http_response(self, request, cancellation, timeout_ms=None):
        timeout = self.timeout if timeout_ms is None else timeout_ms / 1000.0
        if cancellation is None:
            response = urllib.request.urlopen(request, timeout=timeout)
            self._restore_read_timeout(response, timeout_ms)
            return response, lambda: None
        import socket
        connections = []
        def interrupt():
            for connection in list(connections):
                sock = connection.sock
                if sock is not None:
                    try: sock.shutdown(socket.SHUT_RDWR)
                    except OSError: pass
        def connection_factory(base):
            class Connection(base):
                def __init__(self, *args, **kwargs):
                    super().__init__(*args, **kwargs)
                    connections.append(self)
                def connect(self):
                    cancellation.throw_if_cancelled()
                    super().connect()
                    if cancellation.cancelled:
                        self.close()
                        cancellation.throw_if_cancelled()
            return Connection
        class HTTPHandler(urllib.request.HTTPHandler):
            def http_open(self, req):
                return self.do_open(connection_factory(http.client.HTTPConnection), req)
        class HTTPSHandler(urllib.request.HTTPSHandler):
            def https_open(self, req):
                return self.do_open(connection_factory(http.client.HTTPSConnection), req, context=self._context)
        unsubscribe = cancellation.subscribe(interrupt)
        try:
            cancellation.throw_if_cancelled()
            response = urllib.request.build_opener(HTTPHandler(), HTTPSHandler()).open(request, timeout=timeout)
            self._restore_read_timeout(response, timeout_ms)
            return response, unsubscribe
        except BaseException:
            unsubscribe()
            for connection in connections: connection.close()
            raise

    def _request_json_retried(self, endpoint: str, payload: dict[str, Any], *, retry_options: dict[str, Any] | None, **kwargs):
        # TS apiCall's request-layer retry around one request: a listed status
        # or a network failure goes out again after its jittered backoff (or its
        # Retry-After), under the call's retry options, else the client's.
        config = resolve_stream_retry(retry_options if retry_options is not None else self.options)
        cancellation = kwargs.get("cancellation")
        attempt = 0
        while True:
            try:
                if attempt:
                    _core_environment_diagnostic(retry_options, "httpRetries", None)
                return self._request_json(endpoint, payload, **kwargs)
            except AxAIServiceError as error:
                if cancellation is not None and cancellation.cancelled:
                    raise
                if not _request_retry_wait(config, attempt, error, cancellation):
                    raise
                attempt += 1

    def _request_json(self, endpoint: str, payload: dict[str, Any], *, stream: bool, body_key: str = "json", binary_response: bool = False, method: str = "POST", base_url: str | None = None, operation: str = "chat", accept: str | None = None, cancellation: AxCancellationToken | None = None, error_options: dict[str, Any] | None = None, timeout_ms: float | None = None):
        if cancellation is not None: cancellation.throw_if_cancelled()
        method = str(method or "POST").upper()
        request_base_url = (base_url or self.base_url).rstrip("/")
        route_options = {**(error_options or {})}
        if self.base_url_override:
            route_options["base_url"] = self.base_url_override
        request_base_url = provider_chat_base_url(self.profile, payload, request_base_url, route_options)
        request_url = endpoint if endpoint.startswith(("http://", "https://")) else request_base_url + endpoint
        headers = self._headers()
        if self.profile == "typesafe":
            headers = provider_merge_headers(headers, typesafe_image_headers(payload))
        headers = provider_merge_headers(headers, provider_prompt_cache_headers(self.profile, operation, self.options if error_options is None else error_options))
        if accept:
            headers["Accept"] = accept
        if self.credential_provider:
            credential_context = provider_chat_credential_context(self.profile, payload, operation)
            fresh = self.credential_provider({
                **credential_context,
                "method": method,
                "url": request_url,
            })
            if not isinstance(fresh, dict):
                raise AxAIServiceAuthenticationError(
                    "credential_provider must return a header dictionary"
                )
            headers = provider_merge_headers(headers, {str(key): str(value) for key, value in fresh.items()})
        call = {
            "method": method,
            "url": request_url,
            "headers": headers,
            body_key: payload,
            "stream": stream,
        }
        if method in ("GET", "HEAD"):
            call.pop(body_key, None)
        if timeout_ms is not None:
            # The call's timeoutMs, for a custom transport to honor.
            call["timeout_ms"] = timeout_ms
        # The request this call's provider errors keep (Core owns the view).
        error_request = _ai_error_request(call, self.options if error_options is None else error_options)
        # As TS's apiCall, a verbose call (the call's verbose, else the
        # client's) logs the request, then the JSON response or the stream's
        # start.
        verbose = bool((self.options if error_options is None else error_options).get("verbose"))
        if verbose:
            _verbose_log(ai_verbose_request_log(request_url, method, headers, payload))
        if self.transport:
            try:
                cancellable_name = "stream_with_cancellation" if stream else "call_with_cancellation"
                cancellable = getattr(self.transport, cancellable_name, None)
                result = cancellable(call, cancellation) if callable(cancellable) else self.transport(call)
                if cancellation is not None: cancellation.throw_if_cancelled()
                if binary_response:
                    return _binary_transport_result(result, error_request)
                value = _transport_result(result, error_request)
                if verbose:
                    _verbose_log(ai_verbose_stream_log(_transport_status(result)) if stream else ai_verbose_response_log(_transport_status(result), value))
                return value
            except AxAIServiceAbortedError:
                raise
            except AxAIServiceError:
                raise
            except TimeoutError as exc:
                if cancellation is not None and cancellation.cancelled: cancellation.throw_if_cancelled()
                if timeout_ms is not None:
                    raise _call_timeout_error(timeout_ms, error_request) from exc
                raise AxAIServiceTimeoutError("OpenAI-compatible request timed out", request=error_request, retryable=True) from exc
            except OSError as exc:
                if cancellation is not None and cancellation.cancelled: cancellation.throw_if_cancelled()
                raise _network_error(exc, error_request) from exc
        if not self.api_key and not self.credential_provider:
            raise AxAIServiceAuthenticationError("api_key or credential_provider is required")
        request_headers = call["headers"]
        if method in ("GET", "HEAD"):
            request_body = None
        elif body_key == "data":
            request_body, multipart_content_type = _encode_multipart(payload)
            request_headers = dict(request_headers)
            request_headers["Content-Type"] = multipart_content_type
        else:
            request_body = _wire_json_body(payload)
        req = urllib.request.Request(
            call["url"],
            data=request_body,
            headers=request_headers,
            method=method,
        )
        opened = False
        client_timeout = self.timeout
        try:
            if cancellation is not None: cancellation.throw_if_cancelled()
            res, stop_open = self._open_http_response(req, cancellation, timeout_ms)
            opened = True
            if stream and verbose:
                _verbose_log(ai_verbose_stream_log(int(getattr(res, "status", 200) or 200)))
            if stream:
                # A generator cannot be closed while another thread is reading it.
                # Own the response explicitly so cancellation can interrupt that read.
                import socket
                import threading
                class ResponseChunks:
                    def __init__(self):
                        self.closed = threading.Event()
                        self.socket = getattr(getattr(getattr(res, "fp", None), "raw", None), "_sock", None)
                    def __iter__(self):
                        return self
                    def __next__(self):
                        if cancellation is not None: cancellation.throw_if_cancelled()
                        if self.closed.is_set():
                            raise StopIteration
                        try:
                            chunk = getattr(res, "read1", res.read)(8192)
                            if cancellation is not None: cancellation.throw_if_cancelled()
                        except TimeoutError as exc:
                            self.close()
                            if cancellation is not None and cancellation.cancelled: cancellation.throw_if_cancelled()
                            raise _client_timeout_error(client_timeout, exc, error_request) from exc
                        except http.client.IncompleteRead as exc:
                            # A connection that drops mid-stream is a network error,
                            # as TS reports a failed body read.
                            self.close()
                            if cancellation is not None and cancellation.cancelled: cancellation.throw_if_cancelled()
                            raise _network_error(exc, error_request) from exc
                        except OSError as exc:
                            self.close()
                            if cancellation is not None and cancellation.cancelled: cancellation.throw_if_cancelled()
                            raise _network_error(exc, error_request) from exc
                        if not chunk:
                            self.close()
                            raise StopIteration
                        return chunk
                    def close(self):
                        if self.closed.is_set():
                            return
                        self.closed.set()
                        stop_open()
                        if self.socket is not None:
                            try:
                                self.socket.shutdown(socket.SHUT_RDWR)
                            except OSError:
                                pass
                        res.close()
                return ResponseChunks()
            # Interrupt blocking response reads and always release the subscription.
            def close_response():
                import socket
                sock = getattr(getattr(getattr(res, "fp", None), "raw", None), "_sock", None)
                if sock is not None:
                    try: sock.shutdown(socket.SHUT_RDWR)
                    except OSError: pass
            unsubscribe = cancellation.subscribe(close_response) if cancellation is not None else lambda: None
            try:
                with res:
                    if binary_response:
                        # Binary operations (e.g. OpenAI /audio/speech returns raw mp3)
                        # must not be UTF-8 decoded: the bytes go on as base64 with
                        # their Content-Type. A JSON body (as TS reads one by its
                        # Content-Type) goes on parsed.
                        content_type = res.headers.get("content-type") or ""
                        body_bytes = res.read()
                        if "application/json" in content_type:
                            value = json.loads(body_bytes.decode())
                        else:
                            value = _BinaryBody(base64.b64encode(body_bytes).decode(), content_type)
                    else:
                        response_text = res.read().decode()
                        try:
                            value = json.loads(response_text)
                        except json.JSONDecodeError:
                            value = response_text
                        if verbose:
                            _verbose_log(ai_verbose_response_log(int(getattr(res, "status", 200) or 200), value))
                    if cancellation is not None: cancellation.throw_if_cancelled()
                    return value
            finally:
                unsubscribe()
                stop_open()
        except AxAIServiceAbortedError:
            raise
        except http.client.HTTPException as exc:
            if cancellation is not None and cancellation.cancelled: cancellation.throw_if_cancelled()
            raise _network_error(exc, error_request) from exc
        except TimeoutError as exc:
            if cancellation is not None and cancellation.cancelled: cancellation.throw_if_cancelled()
            if timeout_ms is not None and not opened:
                raise _call_timeout_error(timeout_ms, error_request) from exc
            raise _client_timeout_error(client_timeout, exc, error_request) from exc
        except urllib.error.HTTPError as exc:
            if cancellation is not None and cancellation.cancelled: cancellation.throw_if_cancelled()
            try: body = exc.read().decode()
            finally: exc.close()
            try:
                parsed = json.loads(body)
            except json.JSONDecodeError:
                parsed = body
            error = openai_normalize_error(exc.code, parsed, error_request)
            error.retry_after = _retry_after_header(exc.headers)
            raise error from exc
        except OSError as exc:
            if cancellation is not None and cancellation.cancelled: cancellation.throw_if_cancelled()
            # urllib reports a connect that ran out of the call's timeoutMs, or
            # the client's timeout, as a URLError around the timeout.
            if isinstance(getattr(exc, "reason", None), TimeoutError):
                if timeout_ms is not None and not opened:
                    raise _call_timeout_error(timeout_ms, error_request) from exc
                raise _client_timeout_error(client_timeout, exc, error_request) from exc
            raise _network_error(exc, error_request) from exc

    def _headers(self):
        headers = {
            "Content-Type": "application/json",
        }
        if self.descriptor.get("auth") == "bearer":
            headers["Authorization"] = "Bearer " + (self.api_key or "")
        if self.descriptor.get("auth") in ("anthropic_key", "x-api-key"):
            headers["x-api-key"] = self.api_key or ""
        if self.descriptor.get("auth") == "api_key_header":
            key_name = self.descriptor.get("apiKeyHeader") or "api-key"
            headers[str(key_name)] = self.api_key or ""
        headers = provider_merge_headers(headers, {str(key): str(value) for key, value in (self.descriptor.get("headers") or {}).items()})
        return provider_merge_headers(headers, {str(key): str(value) for key, value in (self.options.get("headers") or {}).items()})


TypesafeEntry = str | dict[str, Any] | list[Any] | None

class _TypesafeQuestionOptions(TypedDict, total=False):
    instructions: TypesafeEntry
    criteria: dict[str, TypesafeEntry] | list[TypesafeEntry] | None

class TypesafeQuestion(_TypesafeQuestionOptions):
    type: Literal["noul", "choice", "score", "box"]

class AxBox(TypedDict):
    top: float
    bottom: float
    left: float
    right: float

class _TypesafeImageAssetOptions(TypedDict, total=False):
    type: Literal["image"]

class TypesafeImageAsset(_TypesafeImageAssetOptions):
    format: Literal["png", "jpg", "jpeg"]
    data_base64: str

class _TypesafeRequestOptions(TypedDict, total=False):
    model: str
    assets: dict[str, TypesafeImageAsset]

class TypesafeRequest(_TypesafeRequestOptions):
    state: TypesafeEntry
    questions: dict[str, TypesafeQuestion]

class TypesafeNoul(TypedDict):
    type: Literal["noul"]
    noul: float

class TypesafeChoice(TypedDict):
    type: Literal["choice"]
    choice: str
    probabilities: dict[str, float]
    confidence: float

class TypesafeScore(TypedDict):
    type: Literal["score"]
    score: float
    probabilities: dict[str, float]
    confidence: float
    legend: dict[str, TypesafeEntry]

class TypesafeBox(TypedDict):
    type: Literal["box"]
    box: AxBox
    confidence: float

TypesafeAnswer = TypesafeNoul | TypesafeChoice | TypesafeScore | TypesafeBox

class TypesafeUsage(TypedDict):
    input_tokens: int
    output_tokens: int

class TypesafeResponse(TypedDict):
    model: str
    answers: dict[str, TypesafeAnswer]
    usage: TypesafeUsage

class TypesafeModelCard(TypedDict):
    name: str
    description: str
    release_date: str


class AxAITypesafeClient:
    """Native System One API. Probabilities and fractional rubric scores are unchanged."""

    def __init__(self, *, model: str = "jev-latest", **options):
        # A provider transport is private implementation detail, not a new AxAI method.
        self._client = ai("typesafe", model=model, **options)

    def system_one(self, request: TypesafeRequest, options: dict[str, Any] | None = None) -> TypesafeResponse:
        # Serialize before any callback so a concurrent caller cannot change the decoding plan.
        payload = json.loads(json.dumps(request, allow_nan=False))
        payload.setdefault("model", self._client.model)
        typesafe_validate_request(payload)
        raw = self._request("POST", "/v1/systemone", payload, "chat", options)
        return typesafe_decode_response(raw, payload["questions"])

    def list_models(self, options: dict[str, Any] | None = None) -> list[TypesafeModelCard]:
        return typesafe_decode_models(self._request("GET", "/v1/models", None, "models", options))

    def _request(self, method, path, payload, operation, options):
        opts = {**self._client.options, **provider_normalize_call_options(options)}
        inherited = _check_cancelled(self._client.options)
        per_call = _check_cancelled(options)
        cancellation = inherited or per_call
        subscriptions = []
        try:
            if inherited is not None and per_call is not None and inherited is not per_call:
                cancellation = AxCancellationToken()
                subscriptions.append(inherited.subscribe(lambda: cancellation.cancel(inherited.reason or "cancelled")))
                subscriptions.append(per_call.subscribe(lambda: cancellation.cancel(per_call.reason or "cancelled")))
            return self._request_with_cancellation(method, path, payload, operation, opts, cancellation)
        finally:
            for unsubscribe in subscriptions:
                unsubscribe()

    def _request_with_cancellation(self, method, path, payload, operation, opts, cancellation):
        client = copy.copy(self._client)
        return client._request_json_retried(path, payload, stream=False, method=method, operation=operation, cancellation=cancellation, error_options=opts, retry_options=opts, timeout_ms=provider_call_timeout_ms(opts))


def typesafe(**options) -> AxAITypesafeClient:
    """Create a native Typesafe client for Noul, Choice, Score, and model discovery."""
    return AxAITypesafeClient(**options)


class AxAIOpenAIDecisionsClient:
    """Native ordered predicate/choice/score questions and complete raw answers."""
    def __init__(self, **options):
        model = options.pop("model", "gpt-6-luna")
        self._client = ai("openai-decisions", model=model, **options)

    def create(self, request: dict[str, Any], options: dict[str, Any] | None = None) -> dict[str, Any]:
        payload = json.loads(json.dumps(request, allow_nan=False))
        decisions_require_object(payload, "request")
        if payload.get("model") is None:
            payload["model"] = self._client.model
        decisions_validate_request(payload)
        raw = self._request("POST", "/decisions", payload, "chat", options)
        return decisions_decode_response(raw, payload["questions"])

    def _request(self, method, path, payload, operation, options):
        opts = {**self._client.options, **provider_normalize_call_options(options)}
        inherited = _check_cancelled(self._client.options)
        per_call = _check_cancelled(options)
        cancellation = inherited or per_call
        subscriptions = []
        try:
            if inherited is not None and per_call is not None and inherited is not per_call:
                cancellation = AxCancellationToken()
                subscriptions.append(inherited.subscribe(lambda: cancellation.cancel(inherited.reason or "cancelled")))
                subscriptions.append(per_call.subscribe(lambda: cancellation.cancel(per_call.reason or "cancelled")))
            return self._request_with_cancellation(method, path, payload, operation, opts, cancellation)
        finally:
            for unsubscribe in subscriptions:
                unsubscribe()

    def _request_with_cancellation(self, method, path, payload, operation, opts, cancellation):
        client = copy.copy(self._client)
        return client._request_json_retried(path, payload, stream=False, method=method, operation=operation, cancellation=cancellation, error_options=opts, retry_options=opts, timeout_ms=provider_call_timeout_ms(opts))


def openai_decisions(**options) -> AxAIOpenAIDecisionsClient:
    """Create a native Decisions client; predicate policies belong to the caller."""
    return AxAIOpenAIDecisionsClient(**options)


class AxAIGoogleGeminiDecisionsClient:
    """Native named yes/no, choice and rubric score questions with complete raw answers."""
    def __init__(self, **options):
        model = options.pop("model", "gemini-decision-1")
        self._client = ai("google-gemini-decisions", model=model, **options)

    def create(self, request: dict[str, Any], options: dict[str, Any] | None = None) -> dict[str, Any]:
        payload = json.loads(json.dumps(request, allow_nan=False))
        google_decisions_require_object(payload, "request")
        if payload.get("model") is None:
            payload["model"] = self._client.model
        google_decisions_validate_request(payload)
        raw = self._request("POST", "/decisions", payload, "chat", options)
        return google_decisions_decode_response(raw, payload["questions"])

    def _request(self, method, path, payload, operation, options):
        opts = {**self._client.options, **provider_normalize_call_options(options)}
        inherited = _check_cancelled(self._client.options)
        per_call = _check_cancelled(options)
        cancellation = inherited or per_call
        subscriptions = []
        try:
            if inherited is not None and per_call is not None and inherited is not per_call:
                cancellation = AxCancellationToken()
                subscriptions.append(inherited.subscribe(lambda: cancellation.cancel(inherited.reason or "cancelled")))
                subscriptions.append(per_call.subscribe(lambda: cancellation.cancel(per_call.reason or "cancelled")))
            return self._request_with_cancellation(method, path, payload, operation, opts, cancellation)
        finally:
            for unsubscribe in subscriptions:
                unsubscribe()

    def _request_with_cancellation(self, method, path, payload, operation, opts, cancellation):
        client = copy.copy(self._client)
        return client._request_json_retried(path, payload, stream=False, method=method, operation=operation, cancellation=cancellation, error_options=opts, retry_options=opts, timeout_ms=provider_call_timeout_ms(opts))


def google_gemini_decisions(**options) -> AxAIGoogleGeminiDecisionsClient:
    """Create a native Gemini Decisions client; decision thresholds belong to the caller."""
    return AxAIGoogleGeminiDecisionsClient(**options)


class OpenAICompatibleClient(ProviderOperationClient):
    def __init__(self, _profile="openai-compatible", **options):
        descriptor = provider_descriptor(_profile)
        embed_model = options.pop("embed_model", None)
        if embed_model is None:
            embed_model = options.pop("embedModel", descriptor.get("defaultEmbedModel") or "")
        super().__init__(
            _profile,
            _profile,
            model=options.pop("model", descriptor.get("defaultModel") or ""),
            embed_model=embed_model,
            **options,
        )


class OpenAIResponsesClient(ProviderOperationClient):
    def __init__(self, _profile="openai-responses", **options):
        descriptor = provider_descriptor(_profile)
        embed_model = options.pop("embed_model", None)
        if embed_model is None:
            embed_model = options.pop("embedModel", descriptor.get("defaultEmbedModel") or "")
        super().__init__(
            _profile,
            _profile,
            model=options.pop("model", descriptor.get("defaultModel") or ""),
            embed_model=embed_model,
            **options,
        )


class GoogleGeminiClient(ProviderOperationClient):
    def __init__(self, _profile="google-gemini", **options):
        descriptor = provider_descriptor(_profile)
        embed_model = options.pop("embed_model", None)
        if embed_model is None:
            embed_model = options.pop("embedModel", "gemini-embedding-2")
        is_vertex = bool((options.get("project_id") or options.get("projectId")) and options.get("region"))
        # The Google env vars belong to the google-gemini profile only.
        own_env = _profile == "google-gemini"
        api_key = options.pop("api_key", None) or options.pop("apiKey", None) or ((os.environ.get("GOOGLE_VERTEX_ACCESS_TOKEN") if is_vertex else None) or os.environ.get("GOOGLE_APIKEY") or os.environ.get("GOOGLE_API_KEY") or os.environ.get("GEMINI_API_KEY") if own_env else None)
        base_url = options.pop("base_url", None) or options.pop("baseUrl", None) or (os.environ.get("GOOGLE_GEMINI_BASE_URL") if own_env else None)
        super().__init__(
            _profile,
            _profile,
            model=options.pop("model", descriptor.get("defaultModel") or ""),
            embed_model=embed_model,
            api_key=api_key,
            base_url=base_url,
            **options,
        )


class AnthropicClient(ProviderOperationClient):
    def __init__(self, _profile="anthropic", **options):
        descriptor = provider_descriptor(_profile)
        is_vertex = bool((options.get("project_id") or options.get("projectId")) and options.get("region"))
        # The Anthropic env vars belong to the anthropic profile only: an
        # Anthropic key never goes to another anthropic-messages host.
        own_env = _profile == "anthropic"
        api_key = options.pop("api_key", None) or options.pop("apiKey", None) or ((os.environ.get("GOOGLE_VERTEX_ACCESS_TOKEN") if is_vertex else os.environ.get("ANTHROPIC_API_KEY")) if own_env else None)
        base_url = options.pop("base_url", None) or options.pop("baseUrl", None) or (os.environ.get("ANTHROPIC_BASE_URL") if own_env else None)
        super().__init__(
            _profile,
            _profile,
            model=options.pop("model", descriptor.get("defaultModel") or ""),
            embed_model=options.pop("embed_model", options.pop("embedModel", "")),
            api_key=api_key,
            base_url=base_url,
            **options,
        )


def _normalize_azure_api_version(version: Any) -> str:
    text = str(version or "2024-02-15-preview").strip()
    marker = "api-version="
    if marker in text:
        return text.split(marker, 1)[1].split("&", 1)[0]
    return text


def get_supported_ai_models(model_type: str | None = None):
    options = {} if model_type is None else {"type": model_type}
    return copy.deepcopy(provider_model_catalog(options))


def _router_default_features() -> dict[str, Any]:
    return {
        "functions": False,
        "streaming": False,
        "media": {
            "images": {"supported": False, "formats": []},
            "audio": {"supported": False, "formats": [], "output": {"supported": False, "formats": []}},
            "files": {"supported": False, "formats": [], "uploadMethod": "none"},
            "urls": {"supported": False, "webSearch": False, "contextFetching": False},
        },
        "caching": {"supported": False, "types": []},
        "thinking": False,
        "multiTurn": True,
    }


class MultiServiceRouter(AxAIService):
    def owned_worker_factory(self):
        factories = {}
        for key, entry in self.services.items():
            factory = getattr(entry['service'], 'owned_worker_factory', lambda: None)()
            if factory is None: return None
            factories[key] = factory
        metadata = {key: copy.deepcopy({k:v for k,v in entry.items() if k != 'service'}) for key,entry in self.services.items()}
        options = copy.deepcopy(self.options)
        def create():
            worker = object.__new__(MultiServiceRouter)
            worker.services = {key: {**copy.deepcopy(metadata[key]), 'service': factory()} for key,factory in factories.items()}
            worker.options = copy.deepcopy(options); worker.last_used_service = None
            return worker
        return create

    def __init__(self, services):
        if not services:
            raise ValueError("No AI services provided.")
        self.services: dict[Any, dict[str, Any]] = {}
        self.options: dict[str, Any] | None = None
        self.last_used_service = None
        for index, item in enumerate(services):
            if isinstance(item, dict) and "key" in item:
                key = item["key"]
                if key in self.services:
                    raise ValueError(f"Duplicate model key: {key}")
                self.services[key] = {
                    "service": item["service"],
                    "description": item.get("description", ""),
                    "isInternal": item.get("isInternal", item.get("is_internal")),
                    **({"model": item["model"], "explicit_model": True} if item.get("model") is not None else {}),
                    **({"embedModel": item["embedModel"]} if item.get("embedModel") is not None else {}),
                }
                continue
            service = item
            model_list = service.get_model_list()
            if not model_list:
                raise ValueError(f"Service {index} '{service.get_name()}' has no model list.")
            for entry in model_list:
                key = entry.get("key")
                if key in self.services:
                    other = self.services[key]["service"]
                    raise ValueError(f"Service {index} '{service.get_name()}' has duplicate model key: {key} as service {other.get_name()}")
                if "model" in entry and entry.get("model") is not None:
                    self.services[key] = {"service": service, "description": entry.get("description", ""), "model": entry.get("model")}
                elif "embedModel" in entry and entry.get("embedModel"):
                    self.services[key] = {"service": service, "description": entry.get("description", ""), "embedModel": entry.get("embedModel")}
                elif "embed_model" in entry and entry.get("embed_model"):
                    self.services[key] = {"service": service, "description": entry.get("description", ""), "embedModel": entry.get("embed_model")}
                else:
                    raise ValueError(f"Key {key} in model list for service {index} '{service.get_name()}' is missing a model or embedModel property.")

    @staticmethod
    def create(services):
        return MultiServiceRouter(services)

    def get_id(self) -> str:
        return "MultiServiceRouter:" + ",".join(str(entry["service"].get_id()) for entry in self.services.values())

    def get_name(self) -> str:
        return "MultiServiceRouter"

    def get_model_list(self):
        out = []
        for key, entry in self.services.items():
            if entry.get("isInternal"):
                continue
            item = {"key": key, "description": entry.get("description", "")}
            if "model" in entry:
                item["model"] = entry["model"]
            elif "embedModel" in entry:
                item["embedModel"] = entry["embedModel"]
            else:
                raise ValueError(f"Service {key} has no model or embedModel")
            out.append(item)
        return out

    def get_features(self, model: str | None = None) -> dict[str, Any]:
        if model is not None and model in self.services:
            return copy.deepcopy(self.services[model]["service"].get_features(self.services[model].get("model")))
        return _router_default_features()

    def open_chat_session(self, request, options=None):
        entry = self.services.get(request.get("model"))
        if entry is None:
            raise ValueError("No service found for model key: " + str(request.get("model")))
        self.last_used_service = entry["service"]
        resolved = provider_session_route(entry, request, options or {})
        return entry["service"].open_chat_session(resolved["request"], resolved["options"])

    def chat(self, request: dict[str, Any], options: dict[str, Any] | None = None):
        model_key = request.get("model")
        if not model_key:
            raise ValueError("Model key must be specified for multi-service")
        entry = self.services.get(model_key)
        if entry is None:
            raise ValueError(f"No service found for model key: {model_key}")
        self.last_used_service = entry["service"]
        req = copy.deepcopy(request)
        if "modelConfig" in req and "model_config" not in req:
            req["model_config"] = copy.deepcopy(req["modelConfig"])
        if entry.get("explicit_model") or "model" not in entry:
            resolved = provider_session_route(entry, req, options or {})
            return entry["service"].chat(resolved["request"], resolved["options"])
        return entry["service"].chat(req, options)

    def stream(self, request: dict[str, Any], options: dict[str, Any] | None = None):
        model_key = request.get("model")
        if not model_key:
            raise ValueError("Model key must be specified for multi-service")
        entry = self.services.get(model_key)
        if entry is None:
            raise ValueError(f"No service found for model key: {model_key}")
        self.last_used_service = entry["service"]
        req = copy.deepcopy(request)
        if "modelConfig" in req and "model_config" not in req:
            req["model_config"] = copy.deepcopy(req["modelConfig"])
        if entry.get("explicit_model") or "model" not in entry:
            resolved = provider_session_route(entry, req, options or {})
            return entry["service"].stream(resolved["request"], resolved["options"])
        return entry["service"].stream(req, options)

    def embed(self, request: dict[str, Any], options: dict[str, Any] | None = None):
        embed_key = request.get("embedModel", request.get("embed_model"))
        if not embed_key:
            raise ValueError("Embed model key must be specified for multi-service")
        entry = self.services.get(embed_key)
        if entry is None:
            raise ValueError(f"No service found for embed model key: {embed_key}")
        self.last_used_service = entry["service"]
        req = router_embed_request(request, entry.get("model"), entry.get("embedModel"))
        return entry["service"].embed(req, options)

    def transcribe(self, request: dict[str, Any], options: dict[str, Any] | None = None):
        model_key = request.get("model")
        if not model_key:
            if not self.services:
                raise ValueError("No AI services provided.")
            service = next(iter(self.services.values()))["service"]
            self.last_used_service = service
            return service.transcribe(request, options)
        entry = self.services.get(model_key)
        if entry is None:
            raise ValueError(f"No service found for transcription model key: {model_key}")
        self.last_used_service = entry["service"]
        return entry["service"].transcribe(request, options)

    def speak(self, request: dict[str, Any], options: dict[str, Any] | None = None):
        model_key = request.get("model")
        if not model_key:
            if not self.services:
                raise ValueError("No AI services provided.")
            service = next(iter(self.services.values()))["service"]
            self.last_used_service = service
            return service.speak(request, options)
        entry = self.services.get(model_key)
        if entry is None:
            raise ValueError(f"No service found for speech model key: {model_key}")
        self.last_used_service = entry["service"]
        return entry["service"].speak(request, options)

    def get_metrics(self) -> dict[str, Any]:
        service = self.last_used_service or (next(iter(self.services.values()))["service"] if self.services else None)
        if service is None:
            raise ValueError("No service available to get metrics.")
        return service.get_metrics()

    def get_estimated_cost(self, model_usage: dict[str, Any] | None = None) -> float:
        return self.last_used_service.get_estimated_cost(model_usage) if self.last_used_service else 0.0

    def get_logger(self):
        service = self.last_used_service or (next(iter(self.services.values()))["service"] if self.services else None)
        if service is None:
            raise ValueError("No service available to get logger.")
        return service.get_logger()

    def set_options(self, options: dict[str, Any]):
        for entry in self.services.values():
            entry["service"].set_options(options)
        self.options = dict(options or {})

    def get_options(self) -> dict[str, Any]:
        return dict(self.options or {})

    def get_last_used_chat_model(self):
        return self.last_used_service.get_last_used_chat_model() if self.last_used_service else None

    def get_last_used_embed_model(self):
        return self.last_used_service.get_last_used_embed_model() if self.last_used_service else None

    def get_last_used_model_config(self):
        return self.last_used_service.get_last_used_model_config() if self.last_used_service else None

    def complete(self, request: dict[str, Any]) -> dict[str, Any]:
        return chat_response_to_completion(self.chat(_coerce_chat_request(request)))


def _feature_bool(features: dict[str, Any], key: str, fallback: bool = False) -> bool:
    if key in features:
        return bool(features.get(key))
    snake = {
        "structuredOutputs": "structured_outputs",
        "multiTurn": "multi_turn",
        "functionCot": "function_cot",
        "hasThinkingBudget": "has_thinking_budget",
        "hasShowThoughts": "has_show_thoughts",
    }.get(key)
    if snake and snake in features:
        return bool(features.get(snake))
    return fallback


def _append_unique(left: list[Any], values: list[Any]):
    for value in values or []:
        if value not in left:
            left.append(value)


def _service_latency_score(service: AxAIService) -> float:
    try:
        return float(provider_balancer_metric_score(service.get_metrics()))
    except Exception:
        return 0.0


def _is_retryable_ai_error(exc: AxAIServiceError) -> bool:
    if isinstance(exc, (AxAIServiceAuthenticationError, AxAIServiceAbortedError)):
        return False
    if isinstance(exc, AxAIServiceStatusError):
        return getattr(exc, "status", None) in {408, 429, 500, 502, 503, 504, 529}
    return isinstance(
        exc,
        (
            AxAIServiceNetworkError,
            AxAIServiceResponseError,
            AxAIServiceStreamTerminatedError,
            AxAIServiceTimeoutError,
        ),
    )


AxBalancerStatsKey = dict[str, Any]
AxBalancerRouteStats = dict[str, Any]
AxBalancerStatsObservation = dict[str, Any]
AxBalancerRoutingEvent = dict[str, Any]
AxBalancerCandidateScore = dict[str, Any]
AxBalancerFailureReason = str


class AxBalancerStatsStore(ABC):
    """Shared adaptive-routing state. ``observe`` must be atomic per key."""

    @abstractmethod
    def get(self, key: AxBalancerStatsKey) -> AxBalancerRouteStats | None:
        raise NotImplementedError

    @abstractmethod
    def observe(self, key: AxBalancerStatsKey, observation: AxBalancerStatsObservation) -> None:
        raise NotImplementedError


def create_balancer_route_stats() -> AxBalancerRouteStats:
    return copy.deepcopy(provider_balancer_route_stats())


def update_balancer_route_stats(
    current: AxBalancerRouteStats | None,
    observation: AxBalancerStatsObservation,
) -> AxBalancerRouteStats:
    return copy.deepcopy(provider_balancer_observe_route(current, observation))


def sample_balancer_route_health(
    stats: AxBalancerRouteStats | None,
    deadline_ms: float,
) -> dict[str, float]:
    return copy.deepcopy(provider_balancer_sample_health(stats, deadline_ms))


class AxInMemoryBalancerStatsStore(AxBalancerStatsStore):
    """Thread-safe in-memory adaptive-routing store."""

    def __init__(self):
        self._stats: dict[tuple[str, str, str, str], AxBalancerRouteStats] = {}
        self._lock = threading.Lock()

    @staticmethod
    def _key(key: AxBalancerStatsKey) -> tuple[str, str, str, str]:
        return (
            str(key["namespace"]),
            str(key["slice"]),
            str(key["logicalModel"]),
            str(key["routeKey"]),
        )

    def get(self, key: AxBalancerStatsKey) -> AxBalancerRouteStats | None:
        with self._lock:
            value = self._stats.get(self._key(key))
            return copy.deepcopy(value) if value is not None else None

    def observe(self, key: AxBalancerStatsKey, observation: AxBalancerStatsObservation) -> None:
        with self._lock:
            encoded = self._key(key)
            self._stats[encoded] = update_balancer_route_stats(self._stats.get(encoded), observation)


@dataclass
class AxBalancerAdaptiveStrategy:
    deadline_ms: float
    bad_outcome_cost: float
    expected_tokens: dict[str, float] | None = None
    estimate_cost: Callable[[dict[str, Any]], float] | None = None
    namespace: str = "default"
    slice: Callable[[dict[str, Any]], str] | None = None
    route_key: Callable[[AxAIService, int], str] | None = None
    stats_store: AxBalancerStatsStore | None = None
    on_routing_event: Callable[[AxBalancerRoutingEvent], Any] | None = None

    def as_options(self) -> dict[str, Any]:
        return {
            "type": "adaptive",
            "deadlineMs": self.deadline_ms,
            "badOutcomeCost": self.bad_outcome_cost,
            "expectedTokens": self.expected_tokens,
            "estimateCost": self.estimate_cost,
            "namespace": self.namespace,
            "slice": self.slice,
            "routeKey": self.route_key,
            "statsStore": self.stats_store,
            "onRoutingEvent": self.on_routing_event,
        }


@dataclass
class AxBalancerOptions:
    strategy: AxBalancerAdaptiveStrategy | dict[str, Any] | str | None = None
    debug: bool = True
    initial_backoff_ms: int = 1000
    max_backoff_ms: int = 32000
    max_retries: int = 3

    def as_options(self) -> dict[str, Any]:
        strategy = self.strategy.as_options() if isinstance(self.strategy, AxBalancerAdaptiveStrategy) else self.strategy
        return {
            "strategy": strategy,
            "debug": self.debug,
            "initialBackoffMs": self.initial_backoff_ms,
            "maxBackoffMs": self.max_backoff_ms,
            "maxRetries": self.max_retries,
        }


def _service_accepts_request(service, request):
    validator = getattr(service, "validate_chat_request", None)
    if not callable(validator):
        return True
    try:
        validator(request)
        return True
    except (ValueError, RuntimeError):
        return False


def _merge_service_features(services, model=None):
    features = {
        "functions": False,
        "streaming": False,
        "thinking": False,
        "asyncTools": False, "nativeSteering": False, "reasoningUpdates": False,
        "multiTurn": False,
        "structuredOutputs": False,
        "media": {
            "images": {"supported": False, "formats": []},
            "audio": {"supported": False, "formats": []},
            "files": {"supported": False, "formats": [], "uploadMethod": "none"},
            "urls": {"supported": False, "webSearch": False, "contextFetching": False},
        },
        "caching": {"supported": False, "types": []},
    }
    if services and all((service.get_features(model) or {}).get("requiresStructuredOutput", (service.get_features(model) or {}).get("requires_structured_output", False)) for service in services):
        features["requiresStructuredOutput"] = True
    structured_output_modes: list[Any] = []
    all_modes_advertised = bool(services)
    for service in services:
        raw = service.get_features(model) or {}
        features = provider_merge_audio_output(features, raw)
        raw_modes = raw.get("structuredOutputModes", raw.get("structured_output_modes"))
        if raw_modes is None:
            all_modes_advertised = False
        else:
            _append_unique(structured_output_modes, list(raw_modes or []))
        for key in ("functions", "streaming", "thinking", "asyncTools", "nativeSteering", "reasoningUpdates", "multiTurn", "structuredOutputs", "functionCot", "hasThinkingBudget", "hasShowThoughts"):
            if _feature_bool(raw, key):
                features[key] = True
        media = raw.get("media") or {}
        for kind in ("images", "audio", "files"):
            src = media.get(kind) or {}
            if src.get("supported"):
                features["media"][kind]["supported"] = True
            _append_unique(features["media"][kind]["formats"], list(src.get("formats") or []))
        upload = (media.get("files") or {}).get("uploadMethod") or (media.get("files") or {}).get("upload_method")
        if upload and upload != "none":
            features["media"]["files"]["uploadMethod"] = upload
        urls = media.get("urls") or {}
        if urls.get("supported"):
            features["media"]["urls"]["supported"] = True
        if urls.get("webSearch") or urls.get("web_search"):
            features["media"]["urls"]["webSearch"] = True
        if urls.get("contextFetching") or urls.get("context_fetching"):
            features["media"]["urls"]["contextFetching"] = True
        caching = raw.get("caching") or {}
        if caching.get("supported"):
            features["caching"]["supported"] = True
        _append_unique(features["caching"]["types"], list(caching.get("types") or []))
    if all_modes_advertised:
        features["structured_output_modes"] = structured_output_modes
    return features

class AxBalancer(AxAIService):
    def owned_worker_factory(self):
        factories = [getattr(service, 'owned_worker_factory', lambda: None)() for service in self.services]
        if any(factory is None for factory in factories): return None
        snapshot = copy.copy(self)
        policy = copy.deepcopy(self.policy)
        adaptive = self.adaptive
        keys = [adaptive['route_keys'][id(service)] for service in self.services] if adaptive else []
        indices = [adaptive['indices'][id(service)] for service in self.services] if adaptive else []
        def create():
            worker = copy.copy(snapshot)
            worker.services = [factory() for factory in factories]
            worker.current_service = worker.services[worker.current_service_index]
            worker.policy = copy.deepcopy(policy)
            if adaptive:
                # All node workers observe the same adaptive accounting store.
                worker.adaptive = {**adaptive, 'route_keys': {id(service): keys[i] for i,service in enumerate(worker.services)}, 'indices': {id(service): indices[i] for i,service in enumerate(worker.services)}}
            return worker
        return create

    input_order_comparator = "input_order"

    @staticmethod
    def create(services, options: dict[str, Any] | None = None):
        return AxBalancer(services, options)

    def __init__(self, services, options: dict[str, Any] | AxBalancerOptions | None = None):
        if not services:
            raise ValueError("No AI services provided.")
        if isinstance(options, AxBalancerOptions):
            options = options.as_options()
        options = dict(options or {})
        raw_strategy = options.get("strategy")
        if isinstance(raw_strategy, AxBalancerAdaptiveStrategy):
            raw_strategy = raw_strategy.as_options()
            options["strategy"] = raw_strategy
        self.adaptive = self._create_adaptive_state(list(services), raw_strategy) if isinstance(raw_strategy, dict) and raw_strategy.get("type") == "adaptive" else None
        self.policy = provider_balancer_retry_policy(options or {})
        self.debug = bool(self.policy.get("debug", True))
        self.max_retries = int(self.policy.get("maxRetries", 3))
        self.initial_backoff_ms = int(self.policy.get("initialBackoffMs", 1000))
        self.max_backoff_ms = int(self.policy.get("maxBackoffMs", 32000))
        self.service_failures: dict[str, dict[str, Any]] = {}
        self._failures_lock = threading.Lock()
        self.services = list(services)
        self._validate_models()
        if self.policy.get("strategy") != "input_order":
            self.services.sort(key=_service_latency_score)
        self.current_service_index = 0
        self.current_service = self.services[0]

    def _create_adaptive_state(self, services, strategy):
        normalized = provider_balancer_adaptive_policy(strategy)
        namespace = str(normalized.get("namespace") or "").strip()
        if not namespace:
            raise ValueError("Adaptive namespace must be non-empty.")
        store = strategy.get("statsStore") or strategy.get("stats_store")
        route_key = strategy.get("routeKey") or strategy.get("route_key")
        if store is not None and route_key is None:
            raise ValueError("Adaptive routeKey is required when statsStore is supplied.")
        store = store or AxInMemoryBalancerStatsStore()
        route_keys: dict[int, str] = {}
        seen: set[str] = set()
        for index, service in enumerate(services):
            key = route_key(service, index) if route_key else service.get_id()
            key = provider_balancer_validate_route_key(str(key or ""), list(seen))
            seen.add(key)
            route_keys[id(service)] = key
        return {
            "strategy": strategy,
            "namespace": namespace,
            "store": store,
            "route_keys": route_keys,
            "indices": {id(service): index for index, service in enumerate(services)},
        }

    def _validate_models(self):
        reference = next((service.get_model_list() for service in self.services if service.get_model_list() is not None), None)
        if reference is None:
            return
        reference_keys = {entry.get("key") for entry in reference}
        for index, service in enumerate(self.services):
            model_list = service.get_model_list()
            if model_list is None:
                raise ValueError(f"Service at index {index} ({service.get_name()}) has no model list while another service does.")
            keys = {entry.get("key") for entry in model_list}
            for key in reference_keys:
                if key not in keys:
                    raise ValueError(f"Service at index {index} ({service.get_name()}) is missing model {key!r}")
            for key in keys:
                if key not in reference_keys:
                    raise ValueError(f"Service at index {index} ({service.get_name()}) has extra model {key!r}")

    def _next_service(self, services, current_index: int):
        next_index = current_index + 1
        return (services[next_index] if next_index < len(services) else None, next_index)

    def _reset(self):
        self.current_service_index = 0
        self.current_service = self.services[0]

    def _can_retry_service(self, service: AxAIService) -> bool:
        with self._failures_lock: return service.get_id() not in self.service_failures

    def _handle_failure(self, service: AxAIService, exc: AxAIServiceError):
        with self._failures_lock:
            failure = self.service_failures.get(service.get_id(), {"retries": 0})
            self.service_failures[service.get_id()] = {"retries": int(failure.get("retries", 0)) + 1}

    def _handle_success(self, service: AxAIService):
        with self._failures_lock: self.service_failures.pop(service.get_id(), None)

    def validate_chat_request(self, request: dict[str, Any]) -> None:
        self._candidate_services(request)

    def _candidate_services(self, request: dict[str, Any]):
        candidates = [service for service in self.services if _service_accepts_request(service, request) and provider_balancer_candidate_allowed(service.get_features(str(request.get("model"))) or {}, request)]
        if candidates:
            return candidates
        requirements = []
        if (request.get("responseFormat") or request.get("response_format") or {}).get("type") == "json_schema":
            requirements.append("structured outputs")
        caps = request.get("capabilities") or {}
        if caps.get("requiresImages") or caps.get("requires_images"):
            requirements.append("images")
        if caps.get("requiresAudio") or caps.get("requires_audio"):
            requirements.append("audio")
        raise ValueError(f"No services available that support required capabilities: {', '.join(requirements)}.")

    def _emit_routing_event(self, event: AxBalancerRoutingEvent):
        if self.adaptive is None:
            return
        callback = self.adaptive["strategy"].get("onRoutingEvent") or self.adaptive["strategy"].get("on_routing_event")
        if callback is None:
            return
        try:
            callback(copy.deepcopy(event))
        except Exception:
            pass

    def _adaptive_stats(self, key: AxBalancerStatsKey):
        try:
            return self.adaptive["store"].get(key)
        except Exception as error:
            self._emit_routing_event({
                "type": "store-error", **{name: key[name] for name in ("namespace", "slice", "logicalModel")},
                "operation": "get", "routeKey": key["routeKey"], "errorType": type(error).__name__,
            })
            return None

    def _adaptive_observe(self, candidate, observation, *, streaming=False, reason=None, status=None):
        try:
            self.adaptive["store"].observe(candidate["stats_key"], observation)
        except Exception as error:
            key = candidate["stats_key"]
            self._emit_routing_event({
                "type": "store-error", **{name: key[name] for name in ("namespace", "slice", "logicalModel")},
                "operation": "observe", "routeKey": key["routeKey"], "errorType": type(error).__name__,
            })
        key = candidate["stats_key"]
        self._emit_routing_event({
            "type": "observation", **{name: key[name] for name in ("namespace", "slice", "logicalModel")},
            "routeKey": candidate["route_key"], "serviceName": candidate["service"].get_name(),
            "outcome": observation["outcome"], "latencyMs": observation.get("latencyMs"),
            "streaming": streaming, "reason": reason, "status": status,
        })

    @staticmethod
    def _failure_reason(error):
        if isinstance(error, AxAIServiceStatusError): return "status"
        if isinstance(error, AxAIServiceNetworkError): return "network"
        if isinstance(error, AxAIServiceResponseError): return "response"
        if isinstance(error, AxAIServiceStreamTerminatedError): return "stream-terminated"
        if isinstance(error, AxAIServiceTimeoutError): return "timeout"
        return None

    def _adaptive_cost(self, service, route_key, request):
        strategy = self.adaptive["strategy"]
        logical_model = str(request.get("model") or "default")
        resolved_model = logical_model
        for entry in service.get_model_list() or []:
            if entry.get("key") == request.get("model"):
                resolved_model = str(entry.get("model") or logical_model)
                break
        expected = strategy.get("expectedTokens") or strategy.get("expected_tokens")
        context = {
            "service": service,
            "serviceIndex": self.adaptive["indices"][id(service)],
            "routeKey": route_key,
            "logicalModel": logical_model,
            "resolvedModel": resolved_model,
            "expectedTokens": expected,
        }
        estimate = strategy.get("estimateCost") or strategy.get("estimate_cost")
        if estimate:
            cost = float(estimate(context))
        else:
            prompt = float((expected or {}).get("promptTokens", (expected or {}).get("prompt_tokens", 0)) or 0)
            completion = float((expected or {}).get("completionTokens", (expected or {}).get("completion_tokens", 0)) or 0)
            usage = None if expected is None else {
                "ai": service.get_name(), "model": resolved_model,
                "tokens": {"promptTokens": prompt, "completionTokens": completion, "totalTokens": prompt + completion},
            }
            cost = float(service.get_estimated_cost(usage) or 0)
        if not math.isfinite(cost) or cost < 0:
            raise ValueError(f"Adaptive estimated cost for route {route_key!r} must be finite and non-negative.")
        return cost

    def _rank_adaptive(self, request, options):
        candidates = self._candidate_services(request)
        strategy = self.adaptive["strategy"]
        logical_model = str(request.get("model") or "default")
        slice_callback = strategy.get("slice")
        slice_value = slice_callback({"model": request.get("model"), "options": options}) if slice_callback else "default"
        slice_value = str(slice_value or "").strip()
        if not slice_value:
            raise ValueError("Adaptive slice must be non-empty.")
        ranked = []
        for order, service in enumerate(candidates):
            route_key = self.adaptive["route_keys"][id(service)]
            stats_key = {"namespace": self.adaptive["namespace"], "slice": slice_value, "logicalModel": logical_model, "routeKey": route_key}
            health = sample_balancer_route_health(self._adaptive_stats(stats_key), float(strategy.get("deadlineMs", strategy.get("deadline_ms"))))
            estimated_cost = self._adaptive_cost(service, route_key, request)
            failure = float(health["failureProbability"])
            late = float(health["deadlineMissProbability"])
            score = float(provider_balancer_adaptive_score(estimated_cost, float(strategy.get("badOutcomeCost", strategy.get("bad_outcome_cost"))), failure, late))
            ranked.append({"service": service, "order": order, "route_key": route_key, "stats_key": stats_key, "score": score, "estimated_cost": estimated_cost, "failure": failure, "late": late})
        ranked_by_key = {value["route_key"]: value for value in ranked}
        ranked = [ranked_by_key[value["routeKey"]] for value in provider_balancer_rank_candidates([
            {"routeKey": value["route_key"], "score": value["score"], "order": value["order"]}
            for value in ranked
        ])]
        base = {"namespace": self.adaptive["namespace"], "slice": slice_value, "logicalModel": logical_model}
        self._emit_routing_event({"type": "ranked", **base, "candidates": [
            {"routeKey": item["route_key"], "serviceName": item["service"].get_name(), "score": item["score"],
             "estimatedCost": item["estimated_cost"], "failureProbability": item["failure"], "deadlineMissProbability": item["late"]}
            for item in ranked
        ]})
        return ranked

    def _adaptive_invoke(self, method, request, options):
        ranked = self._rank_adaptive(request, options)
        last_error = None
        for attempt, candidate in enumerate(ranked, 1):
            service = candidate["service"]
            self.current_service = service
            key = candidate["stats_key"]
            base = {name: key[name] for name in ("namespace", "slice", "logicalModel")}
            self._emit_routing_event({"type": "selected", **base, "routeKey": candidate["route_key"], "serviceName": service.get_name(), "attempt": attempt})
            started = time.monotonic()
            try:
                response = getattr(service, method)(request, options)
                if method == "stream":
                    response = list(response)
                latency = max(1.0, (time.monotonic() - started) * 1000)
                self._adaptive_observe(candidate, {"outcome": "success", "latencyMs": latency}, streaming=method == "stream")
                return response
            except AxAIServiceError as error:
                if not _is_retryable_ai_error(error):
                    raise
                last_error = error
                reason = self._failure_reason(error)
                status = getattr(error, "status", None)
                self._adaptive_observe(candidate, {"outcome": "failure"}, streaming=method == "stream", reason=reason, status=status)
                next_route = ranked[attempt]["route_key"] if attempt < len(ranked) else None
                self._emit_routing_event({"type": "fallback", **base, "fromRouteKey": candidate["route_key"], "toRouteKey": next_route, "reason": reason, "status": status})
        if last_error is not None:
            raise last_error
        raise ValueError(f"All candidate services exhausted (tried {len(ranked)} service(s))")

    def get_id(self) -> str:
        return self.current_service.get_id()

    def get_name(self) -> str:
        return self.current_service.get_name()

    def get_model_list(self):
        for service in self.services:
            model_list = service.get_model_list()
            if model_list:
                return copy.deepcopy(model_list)
        return None

    def get_features(self, model: str | None = None) -> dict[str, Any]:
        return _merge_service_features(self.services, model)

    def get_metrics(self) -> dict[str, Any]:
        out = default_metrics()
        chat_sum = chat_count = embed_sum = embed_count = 0.0
        for service in self.services:
            metrics = service.get_metrics() or {}
            errors = metrics.get("errors") or {}
            for kind in ("chat", "embed"):
                src = errors.get(kind) or {}
                out["errors"][kind]["count"] += src.get("count", 0) or 0
                out["errors"][kind]["total"] += src.get("total", 0) or 0
            latency = metrics.get("latency") or {}
            chat = latency.get("chat") or {}
            chat_samples = len(chat.get("samples") or [])
            if chat_samples:
                chat_sum += (chat.get("mean", 0) or 0) * chat_samples
                chat_count += chat_samples
            embed = latency.get("embed") or {}
            embed_samples = len(embed.get("samples") or [])
            if embed_samples:
                embed_sum += (embed.get("mean", 0) or 0) * embed_samples
                embed_count += embed_samples
            out["latency"]["chat"]["p95"] = max(out["latency"]["chat"]["p95"], chat.get("p95", 0) or 0)
            out["latency"]["chat"]["p99"] = max(out["latency"]["chat"]["p99"], chat.get("p99", 0) or 0)
            out["latency"]["embed"]["p95"] = max(out["latency"]["embed"]["p95"], embed.get("p95", 0) or 0)
            out["latency"]["embed"]["p99"] = max(out["latency"]["embed"]["p99"], embed.get("p99", 0) or 0)
        for kind in ("chat", "embed"):
            total = out["errors"][kind]["total"]
            if total:
                out["errors"][kind]["rate"] = out["errors"][kind]["count"] / total
        if chat_count:
            out["latency"]["chat"]["mean"] = chat_sum / chat_count
        if embed_count:
            out["latency"]["embed"]["mean"] = embed_sum / embed_count
        return out

    def open_chat_session(self, request, options=None):
        selected = self._pin_chat_run(request, options or {})
        opener = getattr(selected, "open_chat_session", None)
        if not callable(opener):
            raise AxUnsupportedCapabilityError("Selected service does not support chat sessions")
        return opener(request, options or {})

    def _pin_chat_run(self, request, options):
        if self.adaptive is not None:
            ranked = self._rank_adaptive(request, options)
            selected = ranked[0]["service"] if ranked else None
        else:
            selected = next((service for service in self._candidate_services(request)
                             if self._can_retry_service(service)), None)
        if selected is None:
            raise AxUnsupportedCapabilityError("No eligible service for this run")
        self.current_service = selected
        return selected

    def chat(self, request: dict[str, Any], options: dict[str, Any] | None = None):
        if self.adaptive is not None:
            return self._adaptive_invoke("chat", request, options)
        candidates = self._candidate_services(request)
        index = 0
        current = candidates[index]
        self.current_service = current
        while True:
            if not self._can_retry_service(current):
                current, index = self._next_service(candidates, index)
                if current is None:
                    raise ValueError(f"All candidate services exhausted (tried {len(candidates)} service(s))")
                self.current_service = current
                continue
            try:
                response = current.chat(request, options)
                self._handle_success(current)
                return response
            except AxAIServiceError as exc:
                if not _is_retryable_ai_error(exc):
                    raise
                self._handle_failure(current, exc)
                failure = self.service_failures.get(current.get_id(), {})
                if int(failure.get("retries", 0)) >= self.max_retries:
                    current, index = self._next_service(candidates, index)
                    if current is None:
                        raise
                    self.current_service = current
            except Exception:
                raise

    def stream(self, request: dict[str, Any], options: dict[str, Any] | None = None):
        def iterate():
            if self.adaptive is not None:
                ranked = self._rank_adaptive(request, options)
                last_error = None
                for attempt, candidate in enumerate(ranked, 1):
                    service = candidate["service"]
                    self.current_service = service
                    key = candidate["stats_key"]
                    base = {name: key[name] for name in ("namespace", "slice", "logicalModel")}
                    self._emit_routing_event({"type": "selected", **base, "routeKey": candidate["route_key"], "serviceName": service.get_name(), "attempt": attempt})
                    started = time.monotonic()
                    source = None
                    try:
                        source = iter(service.stream(request, options))
                        first = next(source)
                    except StopIteration:
                        self._adaptive_observe(candidate, {"outcome": "success", "latencyMs": max(1.0, (time.monotonic() - started) * 1000)}, streaming=True)
                        return
                    except AxAIServiceError as error:
                        close = getattr(source, "close", None)
                        if callable(close): close()
                        if not _is_retryable_ai_error(error): raise
                        last_error = error
                        reason = self._failure_reason(error)
                        status = getattr(error, "status", None)
                        self._adaptive_observe(candidate, {"outcome": "failure"}, streaming=True, reason=reason, status=status)
                        next_route = ranked[attempt]["route_key"] if attempt < len(ranked) else None
                        self._emit_routing_event({"type": "fallback", **base, "fromRouteKey": candidate["route_key"], "toRouteKey": next_route, "reason": reason, "status": status})
                        continue
                    self._adaptive_observe(candidate, {"outcome": "success", "latencyMs": max(1.0, (time.monotonic() - started) * 1000)}, streaming=True)
                    try:
                        yield first
                        yield from source
                    except AxAIServiceError as error:
                        self._adaptive_observe(candidate, {"outcome": "failure"}, streaming=True, reason=self._failure_reason(error), status=getattr(error, "status", None))
                        raise
                    finally:
                        close = getattr(source, "close", None)
                        if callable(close): close()
                    return
                if last_error is not None: raise last_error
                raise ValueError(f"All candidate services exhausted (tried {len(ranked)} service(s))")

            candidates = self._candidate_services(request)
            last_error = None
            for service in candidates:
                self.current_service = service
                while self._can_retry_service(service):
                    source = None
                    try:
                        source = iter(service.stream(request, options))
                        first = next(source)
                    except StopIteration:
                        self._handle_success(service)
                        return
                    except AxAIServiceError as error:
                        close = getattr(source, "close", None)
                        if callable(close): close()
                        if not _is_retryable_ai_error(error): raise
                        last_error = error
                        self._handle_failure(service, error)
                        failure = self.service_failures.get(service.get_id(), {})
                        if int(failure.get("retries", 0)) >= self.max_retries: break
                        continue
                    self._handle_success(service)
                    try:
                        yield first
                        yield from source
                    finally:
                        close = getattr(source, "close", None)
                        if callable(close): close()
                    return
            if last_error is not None: raise last_error
            raise ValueError(f"All candidate services exhausted (tried {len(candidates)} service(s))")
        return iterate()

    def embed(self, request: dict[str, Any], options: dict[str, Any] | None = None):
        self._reset()
        index = self.current_service_index
        while True:
            if not self._can_retry_service(self.current_service):
                next_service, index = self._next_service(self.services, index)
                if next_service is None:
                    raise ValueError(f"All services exhausted (tried {len(self.services)} service(s))")
                self.current_service = next_service
                self.current_service_index = index
                continue
            try:
                response = self.current_service.embed(request, options)
                self._handle_success(self.current_service)
                return response
            except AxAIServiceError as exc:
                if not _is_retryable_ai_error(exc):
                    raise
                self._handle_failure(self.current_service, exc)
                failure = self.service_failures.get(self.current_service.get_id(), {})
                if int(failure.get("retries", 0)) >= self.max_retries:
                    next_service, index = self._next_service(self.services, index)
                    if next_service is None:
                        raise
                    self.current_service = next_service
                    self.current_service_index = index

    def transcribe(self, request: dict[str, Any], options: dict[str, Any] | None = None):
        return self.current_service.transcribe(request, options)

    def speak(self, request: dict[str, Any], options: dict[str, Any] | None = None):
        return self.current_service.speak(request, options)

    def get_estimated_cost(self, model_usage: dict[str, Any] | None = None) -> float:
        return self.current_service.get_estimated_cost(model_usage)

    def get_logger(self):
        return self.current_service.get_logger()

    def set_options(self, options: dict[str, Any]):
        for service in self.services:
            service.set_options(options)
        self.current_service.set_options(options)
        self.debug = bool((options or {}).get("debug", self.debug))

    def get_options(self) -> dict[str, Any]:
        return self.current_service.get_options()

    def get_last_used_chat_model(self):
        return self.current_service.get_last_used_chat_model()

    def get_last_used_embed_model(self):
        return self.current_service.get_last_used_embed_model()

    def get_last_used_model_config(self):
        return self.current_service.get_last_used_model_config()

    def complete(self, request: dict[str, Any]) -> dict[str, Any]:
        return chat_response_to_completion(self.chat(_coerce_chat_request(request)))


def _preprocess_provider_files(features, request, processing=None):
    options = dict(processing or {})
    options.pop("file_texts", None)
    extractor = options.get("fileToText") or options.get("file_to_text")
    if extractor is not None:
        texts = {}
        for task in provider_route_file_extractions(features, request):
            try:
                texts[task["slot"]] = extractor(task["data"], task["mime_type"])
            except Exception as error:
                raise AxAIServiceResponseError("File content processing failed: " + str(error)) from error
        options["file_texts"] = texts
    return provider_route_preprocess_request(features, request, options)


class _PinnedProviderClient:
    def __init__(self, provider, processing):
        self.provider=provider
        self.processing=processing
    def __getattr__(self,name):
        if name=="_pin_chat_run":raise AttributeError(name)
        return getattr(self.provider,name)
    def get_features(self,model=None):
        return self.provider.get_features(model)
    def _request(self,request):
        return _preprocess_provider_files(self.get_features(request.get("model")),request,self.processing)
    def chat(self,request,options=None):
        return self.provider.chat(self._request(request),options)
    def open_chat_session(self,request,options=None):
        opener=getattr(self.provider,"open_chat_session",None)
        if not callable(opener):raise AxUnsupportedCapabilityError("Selected provider does not support chat sessions")
        return opener(self._request(request),options or {})


class ProviderRouter:
    def owned_worker_factory(self):
        factories = [getattr(service, 'owned_worker_factory', lambda: None)() for service in self.providers]
        if any(factory is None for factory in factories): return None
        processing, routing = copy.deepcopy(self.processing), copy.deepcopy(self.routing)
        def create():
            worker = object.__new__(ProviderRouter)
            worker.providers = [factory() for factory in factories]
            worker.processing, worker.routing = copy.deepcopy(processing), copy.deepcopy(routing)
            return worker
        return create

    def __init__(self, config: dict[str, Any]):
        providers_config = config.get("providers") or {}
        self.providers = [providers_config.get("primary"), *(providers_config.get("alternatives") or [])]
        self.providers = [provider for provider in self.providers if provider is not None]
        self.processing = config.get("processing") or {}
        routing = config.get("routing") or {}
        self.routing = routing.get("capability") or {}

    def get_features(self, model=None):
        return _merge_service_features(self.providers, model)

    def _pin_chat_run(self, request, options):
        _, provider=self._selected_provider(request)
        visited=set()
        while callable(getattr(provider,"_pin_chat_run",None)):
            if id(provider) in visited:raise RuntimeError("Cyclic run routing")
            visited.add(id(provider));provider=provider._pin_chat_run(request,options)
        return _PinnedProviderClient(provider,self.processing)

    def open_chat_session(self,request,options=None):
        return self._pin_chat_run(request,options or {}).open_chat_session(request,options or {})

    def complete(self,request):
        return chat_response_to_completion(self.chat(request)["response"])

    def _provider_records(self, model=None, request=None):
        return [
            {"name": provider.get_name(), "id": provider.get_id(), "features": copy.deepcopy(provider.get_features(model)), "requestCompatible": request is None or _service_accepts_request(provider, request)}
            for provider in self.providers
        ]

    def _service_for_name(self, name: str):
        for provider in self.providers:
            if provider.get_name() == name:
                return provider
        return self.providers[0] if self.providers else None

    def get_routing_recommendation(self, request: dict[str, Any]):
        rec = provider_route_recommendation(self._provider_records(request.get("model"), request), _coerce_chat_request(request), self.routing)
        out = copy.deepcopy(rec)
        out["provider"] = self._service_for_name(out.get("providerName"))
        return out

    def validate_request(self, request: dict[str, Any]):
        return provider_route_validation(self._provider_records(request.get("model"), request), _coerce_chat_request(request), self.processing, self.routing)

    def get_compatibility_report(self, request):
        return provider_compatibility_report(self._provider_records(request.get("model"), request), _coerce_chat_request(request))

    def get_routing_stats(self):
        return provider_routing_stats(self._provider_records())

    def _selected_provider(self, request: dict[str, Any]):
        rec = self.get_routing_recommendation(request)
        provider = rec.get("provider")
        if provider is None:
            raise AxUnsupportedCapabilityError("No provider selected")
        return rec, provider

    def chat(self, request: dict[str, Any], options: dict[str, Any] | None = None):
        rec, provider = self._selected_provider(request)
        processed_request = _preprocess_provider_files(provider.get_features(request.get("model")), request, self.processing)
        response = provider.chat(processed_request, options)
        return {"response": response, "routing": rec}

    def stream(self, request: dict[str, Any], options: dict[str, Any] | None = None):
        _rec, provider = self._selected_provider(request)
        processed_request = _preprocess_provider_files(provider.get_features(request.get("model")), request, self.processing)
        return provider.stream(processed_request, options)

    def embed(self, request: dict[str, Any], options: dict[str, Any] | None = None):
        _rec, provider = self._selected_provider(request)
        return provider.embed(request, options)

    def transcribe(self, request: dict[str, Any], options: dict[str, Any] | None = None):
        _rec, provider = self._selected_provider(request)
        return provider.transcribe(request, options)

    def speak(self, request: dict[str, Any], options: dict[str, Any] | None = None):
        _rec, provider = self._selected_provider(request)
        return provider.speak(request, options)


def _core_not(value): return not value
def _core_and(left, right): return bool(left and right)
def _core_or(left, right): return bool(left or right)
def _core_add(left, right): return left + right
def _core_mul(left, right): return left * right
def _core_div(left, right): return float(left or 0) / float(right or 1)
def _core_math_abs(value): return abs(float(value or 0))
def _core_math_floor(value): return math.floor(value)
def _core_math_log(value): return math.log(float(value))
def _core_math_exp(value): return math.exp(float(value))
def _core_math_sqrt(value): return math.sqrt(float(value))
def _core_math_cos(value): return math.cos(float(value))
def _core_math_pow(left, right): return float(left) ** float(right)
_core_math_random_lock = threading.Lock()
_core_math_random_values: list[float] = []
def _core_set_math_random_values(values):
    with _core_math_random_lock:
        _core_math_random_values[:] = [float(value) for value in values]
def _core_math_random():
    with _core_math_random_lock:
        if _core_math_random_values:
            return _core_math_random_values.pop(0)
    return random.random()
def _core_eq(left, right): return left == right
def _core_ne(left, right): return left != right
def _core_lt(left, right): return left < right
def _core_lte(left, right): return left <= right
def _core_gt(left, right): return left > right
def _core_gte(left, right): return left >= right
def _core_contains(container, item): return False if container is None else item in container
def _core_len(value): return len(value or [])
def _core_truthy(value): return bool(value)
def _core_is_none(value): return value is None
def _core_is_not_none(value): return value is not None
def _core_none(): return None
def _core_coalesce(value, fallback): return fallback if value is None else value
def _core_runtime_error(message): return RuntimeError(str(message))


def _core_coverage_mark(name):
    path = os.environ.get("AXIR_COVERAGE_FILE")
    if not path or name in _CORE_COVERAGE_SEEN:
        return
    _CORE_COVERAGE_SEEN.add(name)
    with open(path, "a", encoding="utf-8") as handle:
        handle.write(name + "\n")


_CORE_COVERAGE_SEEN: set[str] = set()


def _core_get(target, key, default=None):
    if target is None:
        return default
    if isinstance(target, dict):
        return target.get(key, default)
    if isinstance(target, (list, tuple)) and isinstance(key, int):
        return target[key] if 0 <= key < len(target) else default
    return getattr(target, key, default)


def _core_list_get(values, index, default=None):
    return values[index] if values is not None and 0 <= index < len(values) else default


def _core_type_is(value, type_name):
    if type_name == "object":
        return isinstance(value, dict)
    if type_name == "list":
        return isinstance(value, list)
    if type_name == "string":
        return isinstance(value, str)
    if type_name == "number":
        return isinstance(value, (int, float)) and not isinstance(value, bool)
    if type_name == "boolean":
        return isinstance(value, bool)
    if type_name == "null":
        return value is None
    if type_name == "json":
        return value is None or isinstance(value, (dict, list, str, int, float, bool))
    return False


def _core_map_merge(left, right):
    out = dict(left or {})
    out.update(right or {})
    return out


def _core_map_delete(target, key):
    if isinstance(target, dict):
        target.pop(key, None)
    return target


def _core_map_contains(values, key):
    return isinstance(values, dict) and key in values


def _core_map_keys(values):
    return list(values.keys()) if isinstance(values, dict) else []


def _core_list_get(values, index, default=None):
    return values[index] if values is not None and 0 <= index < len(values) else default


def _wire_json_body(payload):
    """The JSON bytes the HTTP transport sends for a request payload, as TS
    JSON.stringify writes them: compact, RFC 8259 escapes for control
    characters, other text as UTF-8, and JavaScript's number text."""
    return _js_json_dumps(payload).encode("utf-8")


def _core_json_parse(value):
    return json.loads(value)


def _core_json_stringify(value):
    # TS JSON.stringify(value): keys in insertion order, null as null.
    return _js_json_dumps(value)


def _core_string_starts_with(value, prefix):
    return isinstance(value, str) and value.startswith(str(prefix))


def _core_string_ends_with(value, suffix):
    return str(value).endswith(str(suffix))


def _core_string_join(sep, values):
    return str(sep).join(str(item) for item in values)


def _core_string_lower(value):
    return str(value).lower()


def _core_string_slice(value, start, end=None):
    if end is None:
        return str(value)[int(start):]
    return str(value)[int(start):int(end)]


def _core_string_format(template, *args):
    return _js_format(template, args)


def _core_string_replace(value, old, new):
    return str(value).replace(str(old), str(new))


def _core_url_encode_component(value):
    # JavaScript's encodeURIComponent: every UTF-8 byte except A-Z a-z 0-9 and
    # - _ . ! ~ * ' ( ) becomes %XX.
    return urllib.parse.quote("" if value is None else str(value), safe="!~*'()")


def _core_string_str(value):
    return _js_text(value)


def _core_json_pretty(value):
    return _js_json_dumps(value, indent=2)


def _core_ai_error_response(message, response_body=None):
    return AxAIServiceResponseError(str(message), response_body=response_body)


def _core_ai_error_refusal(message, response_body=None):
    return AxAIRefusalError(str(message), response_body=response_body)


def _core_ai_error_stream(message, response_body=None, retryable=True):
    return AxAIServiceStreamTerminatedError(str(message), response_body=response_body, retryable=bool(retryable))


def _core_ai_error_unsupported(message):
    return AxUnsupportedCapabilityError(str(message))


def _core_ai_error_auth(message, status=None, code=None, response_body=None, request=None):
    return AxAIServiceAuthenticationError(str(message), status=status, code=code, response_body=response_body, request=_ai_error_request(request))


def _core_ai_error_timeout(message, status=None, code=None, response_body=None, request=None, retryable=True):
    return AxAIServiceTimeoutError(str(message), status=status, code=code, response_body=response_body, request=_ai_error_request(request), retryable=bool(retryable))


def _core_ai_error_status(message, status=None, code=None, response_body=None, request=None, retryable=False):
    return AxAIServiceStatusError(str(message), status=status, code=code, response_body=response_body, request=_ai_error_request(request), retryable=bool(retryable))


def _core_ai_error_token_limit(message, status, code, response_body):
    return AxTokenLimitError(str(message), status=status, code=code, response_body=response_body)


_CORE_AI_WARNINGS_SHOWN: set[str] = set()
_CORE_AI_WARNINGS_LOCK = threading.Lock()
_core_ai_warning_sink: Callable[[str], None] | None = None


def _core_ai_warn_once(key, message):
    # TS console.warn, once per key per process: a setting Ax could not send,
    # such as a sampling parameter the selected model rejects. None emits a per-event warning.
    with _CORE_AI_WARNINGS_LOCK:
        if key is not None:
            if key in _CORE_AI_WARNINGS_SHOWN:
                return None
            _CORE_AI_WARNINGS_SHOWN.add(key)
        sink = _core_ai_warning_sink
    if sink is not None:
        sink(str(message))
    elif key is None:
        logging.getLogger(__name__).warning(str(message))
    else:
        warnings.warn(str(message), UserWarning, stacklevel=2)
    return None


def _core_ai_capture_warnings(sink):
    # Conformance hook: forgets the one-time warnings already shown and sends
    # new ones to ``sink`` (None shows them as warnings again).
    global _core_ai_warning_sink
    with _CORE_AI_WARNINGS_LOCK:
        _CORE_AI_WARNINGS_SHOWN.clear()
        _core_ai_warning_sink = sink


# AXIR_CORE_AI_FUNCTIONS

for _axir_provider_public_name in (
    "provider_normalize_profile",
    "provider_profile_registry",
    "provider_resolve_profile",
    "provider_model_catalog_summary",
    "provider_model_catalog",
    "provider_route_request_requirements",
    "provider_route_preprocess_request",
    "provider_route_recommendation",
    "provider_route_validation",
    "provider_balancer_retry_policy",
    "provider_balancer_metric_score",
    "provider_balancer_candidate_allowed",
    "provider_routing_stats",
    "provider_descriptor",
    "provider_operation_descriptor",
    "provider_build_chat_request",
    "provider_build_embed_request",
    "provider_normalize_chat_response",
    "provider_normalize_stream_delta",
    "provider_normalize_embed_response",
    "provider_build_transcribe_request",
    "provider_build_speak_request",
    "provider_normalize_transcribe_response",
    "provider_normalize_speak_response",
    "provider_normalize_realtime_event",
    "openai_build_chat_request",
    "openai_build_embed_request",
    "openai_normalize_chat_response",
    "openai_normalize_stream_delta",
    "openai_normalize_embed_response",
    "openai_responses_build_chat_request",
    "openai_responses_normalize_chat_response",
    "openai_responses_normalize_stream_delta",
    "openai_responses_build_transcribe_request",
    "openai_responses_build_speak_request",
    "openai_responses_normalize_realtime_event",
):
    if _axir_provider_public_name in globals():
        globals().setdefault(f"_{_axir_provider_public_name}", globals()[_axir_provider_public_name])
del _axir_provider_public_name


def _coerce_chat_request(request: dict[str, Any]):
    if "chat_prompt" in request:
        return copy.deepcopy(request)
    if "chatPrompt" in request:
        out = copy.deepcopy(request)
        out["chat_prompt"] = out.pop("chatPrompt")
        return out
    if "messages" in request:
        return {
            "chat_prompt": copy.deepcopy(request["messages"]),
            "functions": request.get("functions") or _tools_to_functions(request.get("tools") or []),
            "function_call": request.get("function_call") or request.get("tool_choice"),
            "response_format": request.get("response_format"),
            "model": request.get("model"),
            "model_config": request.get("model_config") or {},
        }
    return copy.deepcopy(request)


def _tools_to_functions(tools):
    out = []
    for tool in tools:
        fn = tool.get("function", tool)
        out.append({"name": fn.get("name"), "description": fn.get("description", ""), "parameters": fn.get("parameters")})
    return out


class _BinaryBody:
    """A binary response body as base64 text, with its Content-Type."""

    __slots__ = ("data", "content_type")

    def __init__(self, data: str, content_type: str):
        self.data = data
        self.content_type = content_type


def _binary_transport_result(result: Any, request: dict[str, Any]):
    # A transport's binary answer: `body` (base64 text or bytes) with its
    # headers' Content-Type, or parsed `json`. A JSON Content-Type makes a text
    # body JSON, as TS reads it.
    headers = result.get("headers") if isinstance(result, dict) else None
    content_type = ""
    if isinstance(headers, dict):
        for key, value in headers.items():
            if str(key).lower() == "content-type":
                content_type = str(value or "")
    body = _transport_result(result, request)
    if isinstance(body, (bytes, bytearray)):
        body = base64.b64encode(bytes(body)).decode()
    if isinstance(body, str):
        if "application/json" in content_type:
            return json.loads(body)
        return _BinaryBody(body, content_type)
    return body


# Where verbose blocks go: print, as TS's apiCall uses console.log (the
# conformance runner collects them instead).
_verbose_sink = None


def _verbose_log(text: str) -> None:
    (_verbose_sink or print)(text)


def _transport_status(result: Any) -> int:
    # A transport result's HTTP status.
    if isinstance(result, tuple):
        return int(result[0])
    if isinstance(result, dict) and "status" in result:
        return int(result.get("status") or 200)
    return 200


def _transport_result(result: Any, request: dict[str, Any]):
    if isinstance(result, tuple):
        status, body = result[0], result[1]
        result = {"status": status, "json": body}
    if isinstance(result, dict) and "status" in result:
        status = int(result.get("status") or 200)
        body = result.get("json", result.get("body", result.get("data")))
        if status >= 400:
            error = openai_normalize_error(status, body, request)
            error.retry_after = _retry_after_header(result.get("headers"))
            raise error
        return body
    return result


def _iter_sse_json(raw: Any):
    if isinstance(raw, list) and all(isinstance(item, dict) or item == "[DONE]" for item in raw):
        for item in raw:
            if item != "[DONE]":
                yield item
        return

    chunks = [raw] if isinstance(raw, (str, bytes, bytearray)) else raw
    decoder = codecs.getincrementaldecoder("utf-8")()
    line = ""
    data_lines: list[str] = []
    pending_cr = False
    at_start = True
    terminated = False

    def flush_event():
        nonlocal data_lines, terminated
        if not data_lines:
            return None
        payload = "\n".join(data_lines)
        data_lines = []
        if payload.strip() == "[DONE]":
            terminated = True
            return None
        return json.loads(payload)

    def process_line(value: str):
        if value == "":
            return flush_event()
        if value.startswith(":"):
            return None
        colon = value.find(":")
        field = value if colon < 0 else value[:colon]
        field_value = "" if colon < 0 else value[colon + 1:]
        if field_value.startswith(" "):
            field_value = field_value[1:]
        if field == "data":
            data_lines.append(field_value)
        return None

    def process_text(text: str):
        nonlocal line, pending_cr, at_start
        if at_start and text:
            at_start = False
            if text.startswith("\ufeff"):
                text = text[1:]
        for char in text:
            if pending_cr:
                pending_cr = False
                event = process_line(line)
                line = ""
                if event is not None:
                    yield event
                if terminated:
                    return
                if char == "\n":
                    continue
            if char == "\r":
                pending_cr = True
            elif char == "\n":
                event = process_line(line)
                line = ""
                if event is not None:
                    yield event
                if terminated:
                    return
            else:
                line += char

    try:
        for chunk in chunks:
            if isinstance(chunk, dict):
                yield chunk
                continue
            text = chunk if isinstance(chunk, str) else decoder.decode(bytes(chunk), final=False)
            yield from process_text(text)
            if terminated:
                return
        yield from process_text(decoder.decode(b"", final=True))
        if terminated:
            return
        if pending_cr:
            event = process_line(line)
            line = ""
            if event is not None:
                yield event
        elif line:
            # Provider-compatible EOF: accept a final event without a blank line.
            process_line(line)
        event = flush_event()
        if event is not None:
            yield event
    finally:
        close = getattr(raw, "close", None)
        if callable(close):
            close()
