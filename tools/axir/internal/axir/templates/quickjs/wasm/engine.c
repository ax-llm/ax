#include "quickjs.h"
#include <stdlib.h>
#include <stdint.h>
#include <string.h>

#define EXPORT(name) __attribute__((export_name(#name)))
#define IMPORT(name) __attribute__((import_module("ax_host"), import_name(#name)))
IMPORT(invoke) int host_invoke(const char *name, int name_len, const char *args, int args_len);
IMPORT(read_result) void host_read_result(char *buffer, int length);
IMPORT(interrupted) int host_interrupted(void);

static JSRuntime *runtime;
static JSContext *context;
static const char *output;
static size_t output_length;

EXPORT(ax_alloc) void *ax_alloc(size_t size) { return malloc(size); }
EXPORT(ax_free) void ax_free(void *pointer) { free(pointer); }
EXPORT(ax_output) const char *ax_output(void) { return output; }
EXPORT(ax_output_length) int ax_output_length(void) { return output_length; }

static int interrupted(JSRuntime *rt, void *opaque) { return host_interrupted(); }

static void clear_output(void) {
    if (output) JS_FreeCString(context, output);
    output = NULL;
    output_length = 0;
}

static int report_exception(JSContext *ctx) {
    JSValue exception = JS_GetException(ctx);
    output = JS_ToCStringLen(ctx, &output_length, exception);
    JS_FreeValue(ctx, exception);
    return -1;
}

static JSValue invoke(JSContext *ctx, JSValueConst self, int argc, JSValueConst *args) {
    if (argc != 2) return JS_ThrowTypeError(ctx, "host bridge requires name and arguments");
    size_t name_len, args_len;
    const char *name = JS_ToCStringLen(ctx, &name_len, args[0]);
    const char *body = JS_ToCStringLen(ctx, &args_len, args[1]);
    int length = name && body ? host_invoke(name, name_len, body, args_len) : -1;
    JS_FreeCString(ctx, name);
    JS_FreeCString(ctx, body);
    if (length < 0) return JS_ThrowInternalError(ctx, "host bridge invocation failed");
    char *buffer = malloc((size_t)length + 1);
    if (!buffer) return JS_ThrowOutOfMemory(ctx);
    host_read_result(buffer, length);
    JSValue result = JS_NewStringLen(ctx, buffer, length);
    free(buffer);
    return result;
}

static void rejection_tracker(JSContext *ctx, JSValueConst promise, JSValueConst reason, bool handled, void *opaque) {
    JSValue global = JS_GetGlobalObject(ctx);
    JSValue callback = JS_GetPropertyStr(ctx, global, "__ax_track_rejection");
    if (JS_IsFunction(ctx, callback)) {
        JSValueConst args[] = {promise, reason, JS_NewBool(ctx, handled)};
        JSValue result = JS_Call(ctx, callback, JS_UNDEFINED, 3, args);
        JS_FreeValue(ctx, result);
    }
    JS_FreeValue(ctx, callback);
    JS_FreeValue(ctx, global);
}

EXPORT(ax_init) int ax_init(unsigned memory_limit) {
    runtime = JS_NewRuntime();
    if (!runtime) return -1;
    JS_SetMemoryLimit(runtime, memory_limit);
    JS_SetInterruptHandler(runtime, interrupted, NULL);
    JS_SetHostPromiseRejectionTracker(runtime, rejection_tracker, NULL);
    context = JS_NewContext(runtime);
    if (!context) return -1;
    JSValue global = JS_GetGlobalObject(context);
    JS_SetPropertyStr(context, global, "__ax_host_call", JS_NewCFunction(context, invoke, "hostCall", 2));
    JS_FreeValue(context, global);
    return 0;
}

EXPORT(ax_eval) int ax_eval(char *code, unsigned length) {
    clear_output();
    code[length] = 0;
    JSValue result = JS_Eval(context, code, length, "<ax-actor>", JS_EVAL_TYPE_GLOBAL);
    if (JS_IsException(result)) return report_exception(context);
    JSValue serialized = JS_JSONStringify(context, result, JS_UNDEFINED, JS_UNDEFINED);
    JS_FreeValue(context, result);
    if (JS_IsException(serialized)) return report_exception(context);
    if (JS_IsUndefined(serialized)) return 0;
    output = JS_ToCStringLen(context, &output_length, serialized);
    JS_FreeValue(context, serialized);
    return output ? 0 : report_exception(context);
}

EXPORT(ax_job) int ax_job(void) {
    clear_output();
    JSContext *job_context;
    int status = JS_ExecutePendingJob(runtime, &job_context);
    return status < 0 ? report_exception(job_context) : status;
}
