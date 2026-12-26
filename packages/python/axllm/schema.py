from __future__ import annotations
import os
import json

import copy
import math
import re
from typing import Any
from .signature import _js_date_millis, _js_number_text, _js_format
from .signature import (
    _box_schema_impl,
    _box_validate_impl,
    _evidence_is_type_impl,
    _signature_describe_field_values_impl,
)


class AxValidationError(ValueError):
    pass


def _core_exception_is_validation(error):
    return isinstance(error, AxValidationError)


def _core_mul(left, right): return float(left or 0) * float(right or 0)
def _core_div(left, right): return float(left or 0) / float(right or 1)
def _core_math_floor(value): return math.floor(value)


def _core_string_slice(value, start, end=None):
    return str(value)[int(start):None if end is None else int(end)]


def _core_json_parse(value): return json.loads(value)
def _core_runtime_error(message): return RuntimeError(str(message))
def _core_string_starts_with(value, prefix): return isinstance(value, str) and value.startswith(str(prefix))


def _core_not(value):
    return not value


def _core_and(left, right):
    return bool(left and right)


def _core_or(left, right):
    return bool(left or right)


def _core_eq(left, right):
    return left == right


def _core_ne(left, right):
    return left != right


def _core_lt(left, right):
    return left < right


def _core_lte(left, right):
    return left <= right


def _core_gt(left, right):
    return left > right


def _core_gte(left, right):
    return left >= right


def _core_contains(container, item):
    if container is None:
        return False
    return item in container


def _core_string_utf16_units(value):
    # A string's UTF-16 code units, as TS counts String.prototype.length.
    raw = str(value).encode("utf-16-le", "surrogatepass")
    return [raw[index] + 256 * raw[index + 1] for index in range(0, len(raw), 2)]


def _core_len(value):
    return len(value)


def _core_truthy(value):
    return bool(value)


def _core_is_none(value):
    return value is None


def _core_is_not_none(value):
    return value is not None


def _core_none():
    return None


def _core_coalesce(value, fallback):
    return fallback if value is None else value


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
        return (isinstance(value, (int, float)) and not isinstance(value, bool))
    if type_name == "boolean":
        return isinstance(value, bool)
    if type_name == "null":
        return value is None
    if type_name == "json":
        return value is None or isinstance(value, (dict, list, str, int, float, bool))
    if type_name == "date":
        # A native date or time value, which a date or datetime field takes
        # where TypeScript takes a Date.
        return _js_date_millis(value) is not None
    return False


def _core_regex_match(pattern, value):
    return isinstance(value, str) and re.search(pattern, value) is not None


def _core_map_contains(values, key):
    return isinstance(values, dict) and key in values


def _core_map_get(values, key):
    return values[key]


def _core_map_update(target, values):
    target.update(values or {})
    return target


def _core_map_keys(values):
    if values is None:
        return []
    if isinstance(values, dict):
        return list(values.keys())
    return []


def _core_map_values(values):
    if values is None:
        return []
    if isinstance(values, dict):
        return list(values.values())
    return list(values)


def _core_string_ends_with(value, suffix):
    return str(value).endswith(str(suffix))


def _core_string_join(sep, values):
    return str(sep).join(str(item) for item in values)


def _core_string_lower(value):
    return str(value).lower()


def _core_string_format(template, *args):
    return _js_format(template, args)


def _core_description_append(base, hint):
    if not hint or not str(hint).strip():
        return base
    if not base or not str(base).strip():
        return str(hint)
    text = str(base).strip()
    if not text.endswith("."):
        text += "."
    return text + " " + str(hint)


def _core_url_valid(value):
    return isinstance(value, str) and re.match(r"^[a-zA-Z][a-zA-Z0-9+.-]*://", value) is not None


def _core_validation_error(message):
    return AxValidationError(message)


def _core_field_item(field):
    if isinstance(field, dict):
        # A nested object field the IR builds as a map; its type is a
        # FieldType or a map.
        item_field = dict(field)
        field_type = item_field.get("type")
        if isinstance(field_type, dict):
            field_type = dict(field_type)
            field_type.pop("isArray", None)
            field_type["is_array"] = False
        elif field_type is not None:
            field_type = copy.deepcopy(field_type)
            field_type.is_array = False
        item_field["type"] = field_type
        return item_field
    item_field = copy.deepcopy(field)
    item_field.type.is_array = False
    return item_field


def _core_fields_from_map(fields):
    if not fields:
        return []
    return [_nested_field(name, item) for name, item in fields.items()]


def _nested_field(name, item):
    from .signature import Field, FieldType
    if isinstance(item, Field):
        return item
    if isinstance(item, FieldType):
        return Field(name=name, type=item)
    if isinstance(item, dict):
        typ = FieldType(
            item.get("type", item.get("name", "string")),
            is_array=bool(item.get("isArray", item.get("is_array", False))),
            options=item.get("options"),
            fields=item.get("fields"),
            min_length=item.get("minLength", item.get("min_length")),
            max_length=item.get("maxLength", item.get("max_length")),
            minimum=item.get("minimum"),
            maximum=item.get("maximum"),
            pattern=item.get("pattern"),
            pattern_description=item.get("patternDescription", item.get("pattern_description")),
            value_descriptions=item.get("valueDescriptions", item.get("value_descriptions")),
            evidence=item.get("evidence"),
            format=item.get("format"),
            description=item.get("description"),
        )
        return Field(
            name=name,
            type=typ,
            description=item.get("description"),
            is_optional=bool(item.get("isOptional", item.get("is_optional", False))),
            is_internal=bool(item.get("isInternal", item.get("is_internal", False))),
        )
    return Field(name=name, type=item)


def _valid_image(value):
    return isinstance(value, dict) and "mimeType" in value and "data" in value


def _valid_audio(value):
    return isinstance(value, str) or (isinstance(value, dict) and ("data" in value or "id" in value))


def _valid_file(value):
    if not isinstance(value, dict) or "mimeType" not in value:
        return False
    return ("data" in value) != ("fileUri" in value)


def _valid_url_shape(value):
    return isinstance(value, str) or (isinstance(value, dict) and "url" in value)


# BEGIN AXIR CORE EMITTED FUNCTIONS
def validate_fields(fields: list[Any], values: Any, context: str = "value") -> None:
    _core_coverage_mark("validate_fields")
    _validate_fields_impl(fields, values, context)
    return None


def _regex_peek(s: Any) -> Any:
    _core_coverage_mark("_regex_peek")
    t1 = _core_get(s, "p", None)
    t2 = _core_get(s, "u", None)
    t3 = _core_len(t2)
    t4 = _core_gte(t1, t3)
    if t4:
        t5 = _core_mul(-1, 1)
        t6 = _core_math_floor(t5)
        return t6
    else:
        pass
    t7 = _core_get(s, "u", None)
    t8 = _core_get(s, "p", None)
    t9 = _core_get(t7, t8, None)
    return t9


def to_json_schema(fields: list[Any], schema_title: str = "Schema", options: Any = None) -> dict[str, Any]:
    _core_coverage_mark("to_json_schema")
    schema = _schema_to_json_schema_impl(fields, schema_title, options)
    return schema


def _schema_required_impl(field: Field, options: Any) -> bool:
    _core_coverage_mark("_schema_required_impl")
    strict_camel = _core_get(options, "strictStructuredOutputs", False)
    strict_snake = _core_get(options, "strict_structured_outputs", False)
    strict = _core_or(strict_camel, strict_snake)
    is_optional = _core_get(field, "is_optional", False)
    not_optional = _core_not(is_optional)
    required = _core_or(strict, not_optional)
    return required


def validate_output(fields: list[Any], values: Any) -> Any:
    _core_coverage_mark("validate_output")
    validated = _validate_output_impl(fields, values)
    return validated


def _regex_take(s: Any) -> Any:
    _core_coverage_mark("_regex_take")
    c = _core_none()
    t1 = _regex_peek(s)
    c = t1
    t2 = _core_get(s, "p", None)
    t3 = _core_add(t2, 1)
    s["p"] = t3
    return c


def validate_value(field: Field, value: Any, path: str = None) -> None:
    _core_coverage_mark("validate_value")
    _validate_value_impl(field, value, path)
    return None


def _schema_flexible_json_as_string_impl(typ: FieldType, options: Any) -> bool:
    _core_coverage_mark("_schema_flexible_json_as_string_impl")
    camel = _core_get(options, "flexibleJsonFieldsAsString", False)
    snake = _core_get(options, "flexible_json_fields_as_string", False)
    enabled = _core_or(camel, snake)
    type_name = _core_get(typ, "name", None)
    is_json = _core_eq(type_name, "json")
    is_object = _core_eq(type_name, "object")
    fields = _core_get(typ, "fields", None)
    has_fields = _core_truthy(fields)
    unshaped = _core_not(has_fields)
    unshaped_object = _core_and(is_object, unshaped)
    flexible_type = _core_or(is_json, unshaped_object)
    as_string = _core_and(enabled, flexible_type)
    return as_string


def strip_internal(fields: list[Any], values: Any) -> Any:
    _core_coverage_mark("strip_internal")
    public_values = _strip_internal_fields_impl(fields, values)
    return public_values


def _regex_digit(c: Any) -> Any:
    _core_coverage_mark("_regex_digit")
    t1 = _core_gte(c, 48)
    t2 = t1
    if t2:
        t3 = _core_lte(c, 57)
        t2 = t3
    else:
        pass
    return t2


def _validate_fields_impl(fields: list[Any], values: Any, context: str) -> None:
    _core_coverage_mark("_validate_fields_impl")
    values_is_object = _core_type_is(values, "object")
    values_not_object = _core_not(values_is_object)
    if values_not_object:
        message = _core_string_format("{} must be an object", context)
        error = _core_validation_error(message)
        raise error
    else:
        pass
    for field in fields:
        field_name = _core_get(field, "name", None)
        field_title = _core_get(field, "title", field_name)
        has_title = _core_truthy(field_title)
        if has_title:
            pass
        else:
            field_title = field_name
        is_optional = _core_get(field, "is_optional", False)
        has_value = _core_map_contains(values, field_name)
        missing = _core_not(has_value)
        field_value = _core_get(values, field_name, None)
        is_null = _core_is_none(field_value)
        missing_or_null = _core_or(missing, is_null)
        if missing_or_null:
            required_missing = _core_not(is_optional)
            if required_missing:
                is_input = _core_eq(context, "input")
                if is_input:
                    input_message = _core_string_format("Value for input field '{}' is required.", field_name)
                    input_error = _core_validation_error(input_message)
                    raise input_error
                else:
                    pass
                message = _core_string_format("Required field is missing: '{}'", field_title)
                error = _core_validation_error(message)
                raise error
            else:
                pass
        else:
            child_path = _core_string_format("{}.{}", context, field_name)
            _validate_value_impl(field, field_value, child_path)
    return None


def _schema_json_type_impl(type_name: str) -> Any:
    _core_coverage_mark("_schema_json_type_impl")
    string_types = []
    string_types.append("string")
    string_types.append("code")
    string_types.append("url")
    string_types.append("date")
    string_types.append("datetime")
    string_types.append("dateRange")
    string_types.append("datetimeRange")
    string_types.append("image")
    string_types.append("audio")
    string_types.append("file")
    is_string = _core_contains(string_types, type_name)
    if is_string:
        return "string"
    else:
        pass
    is_number = _core_eq(type_name, "number")
    if is_number:
        return "number"
    else:
        pass
    is_boolean = _core_eq(type_name, "boolean")
    if is_boolean:
        return "boolean"
    else:
        pass
    json_types = []
    json_types.append("object")
    json_types.append("array")
    json_types.append("string")
    json_types.append("number")
    json_types.append("boolean")
    json_types.append("null")
    flexible_names = []
    flexible_names.append("json")
    flexible_names.append("object")
    is_flexible = _core_contains(flexible_names, type_name)
    if is_flexible:
        return json_types
    else:
        pass
    return "string"


def _regex_hexdigit(c: Any) -> Any:
    _core_coverage_mark("_regex_hexdigit")
    t1 = _regex_digit(c)
    if t1:
        t2 = _core_mul(-1, 48)
        t3 = _core_add(c, t2)
        t4 = _core_math_floor(t3)
        return t4
    else:
        pass
    t5 = _core_gte(c, 65)
    t6 = t5
    if t6:
        t7 = _core_lte(c, 70)
        t6 = t7
    else:
        pass
    if t6:
        t8 = _core_mul(-1, 55)
        t9 = _core_add(c, t8)
        t10 = _core_math_floor(t9)
        return t10
    else:
        pass
    t11 = _core_gte(c, 97)
    t12 = t11
    if t12:
        t13 = _core_lte(c, 102)
        t12 = t13
    else:
        pass
    if t12:
        t14 = _core_mul(-1, 87)
        t15 = _core_add(c, t14)
        t16 = _core_math_floor(t15)
        return t16
    else:
        pass
    t17 = _core_mul(-1, 1)
    t18 = _core_math_floor(t17)
    return t18


def _schema_enhance_description_impl(base: Any, typ: FieldType) -> Any:
    _core_coverage_mark("_schema_enhance_description_impl")
    constraints = []
    type_name = _core_get(typ, "name", None)
    format = _core_get(typ, "format", None)
    is_email = _core_eq(format, "email")
    if is_email:
        constraints.append("Must be a valid email address format")
    else:
        pass
    url_formats = []
    url_formats.append("uri")
    url_formats.append("url")
    format_url = _core_contains(url_formats, format)
    type_url = _core_eq(type_name, "url")
    is_url = _core_or(format_url, type_url)
    if is_url:
        constraints.append("Must be a valid URL format")
    else:
        pass
    length_types = []
    length_types.append("string")
    length_types.append("code")
    length_types.append("url")
    length_types.append("date")
    length_types.append("dateRange")
    length_types.append("datetime")
    length_types.append("datetimeRange")
    has_length_constraints = _core_contains(length_types, type_name)
    if has_length_constraints:
        min_length = _core_get(typ, "min_length", None)
        max_length = _core_get(typ, "max_length", None)
        has_min = _core_is_not_none(min_length)
        has_max = _core_is_not_none(max_length)
        has_both = _core_and(has_min, has_max)
        if has_both:
            text = _core_string_format("Minimum length: {} characters, maximum length: {} characters", min_length, max_length)
            constraints.append(text)
        else:
            if has_min:
                text = _core_string_format("Minimum length: {} characters", min_length)
                constraints.append(text)
            else:
                if has_max:
                    text = _core_string_format("Maximum length: {} characters", max_length)
                    constraints.append(text)
                else:
                    pass
    else:
        pass
    is_number = _core_eq(type_name, "number")
    if is_number:
        minimum = _core_get(typ, "minimum", None)
        maximum = _core_get(typ, "maximum", None)
        has_minimum = _core_is_not_none(minimum)
        has_maximum = _core_is_not_none(maximum)
        has_both = _core_and(has_minimum, has_maximum)
        if has_both:
            text = _core_string_format("Minimum value: {}, maximum value: {}", minimum, maximum)
            constraints.append(text)
        else:
            if has_minimum:
                text = _core_string_format("Minimum value: {}", minimum)
                constraints.append(text)
            else:
                if has_maximum:
                    text = _core_string_format("Maximum value: {}", maximum)
                    constraints.append(text)
                else:
                    pass
    else:
        pass
    pattern = _core_get(typ, "pattern", None)
    has_pattern = _core_is_not_none(pattern)
    if has_pattern:
        pattern_description = _core_get(typ, "pattern_description", None)
        missing_pattern_description = _core_is_none(pattern_description)
        if missing_pattern_description:
            message = _core_string_format("Field with pattern '{}' must include a patternDescription to explain the pattern to the LLM", pattern)
            error = _core_validation_error(message)
            raise error
        else:
            constraints.append(pattern_description)
    else:
        pass
    is_date = _core_eq(type_name, "date")
    if is_date:
        constraints.append("Format: YYYY-MM-DD")
    else:
        pass
    is_date_range = _core_eq(type_name, "dateRange")
    if is_date_range:
        constraints.append("Format: JSON object with start and end dates, or YYYY-MM-DD/YYYY-MM-DD")
    else:
        pass
    is_datetime = _core_eq(type_name, "datetime")
    if is_datetime:
        constraints.append("Format: ISO 8601 date-time")
    else:
        pass
    is_datetime_range = _core_eq(type_name, "datetimeRange")
    if is_datetime_range:
        constraints.append("Format: JSON object with start and end ISO 8601 date-times, or ISO interval start/end")
    else:
        pass
    constraint_count = _core_len(constraints)
    has_constraints = _core_gt(constraint_count, 0)
    if has_constraints:
        constraint_text = _core_string_join(". ", constraints)
        description = _core_description_append(base, constraint_text)
        return description
    else:
        pass
    return base


def _regex_has_property_escape(units: Any) -> bool:
    _core_coverage_mark("_regex_has_property_escape")
    escaped = False
    property = False
    for unit in units:
        if property:
            opens_property = _core_eq(unit, 123)
            if opens_property:
                return True
            else:
                pass
        else:
            pass
        after_slash = escaped
        if after_slash:
            lowercase = _core_eq(unit, 112)
            uppercase = _core_eq(unit, 80)
            property = _core_or(lowercase, uppercase)
            escaped = False
        else:
            property = False
            escaped = _core_eq(unit, 92)
    return False


def _validate_output_impl(fields: list[Any], values: Any) -> Any:
    _core_coverage_mark("_validate_output_impl")
    normalized = values
    for field in fields:
        field_name = _core_get(field, "name", None)
        field_title = _core_get(field, "title", None)
        has_name = _core_map_contains(normalized, field_name)
        missing_name = _core_not(has_name)
        has_title = _core_map_contains(normalized, field_title)
        alias_title = _core_and(missing_name, has_title)
        if alias_title:
            title_value = _core_get(normalized, field_title, None)
            normalized[field_name] = title_value
        else:
            pass
    _validate_fields_impl(fields, normalized, "output")
    return normalized


def _validate_string_constraints_impl(value: str, field: Field) -> None:
    _core_coverage_mark("_validate_string_constraints_impl")
    typ = _core_get(field, "type", None)
    title = _core_get(field, "title", None)
    units = _core_string_utf16_units(value)
    length = _core_len(units)
    min_length = _core_get(typ, "min_length", None)
    has_min = _core_is_not_none(min_length)
    if has_min:
        too_short = _core_lt(length, min_length)
        if too_short:
            message = _core_string_format("Field '{}' failed validation: String must be at least {} characters long. You provided: \"{}\" ({} characters).", title, min_length, value, length)
            error = _core_validation_error(message)
            raise error
        else:
            pass
    else:
        pass
    max_length = _core_get(typ, "max_length", None)
    has_max = _core_is_not_none(max_length)
    if has_max:
        too_long = _core_gt(length, max_length)
        if too_long:
            message = _core_string_format("Field '{}' failed validation: String must be at most {} characters long. You provided: \"{}\" ({} characters).", title, max_length, value, length)
            error = _core_validation_error(message)
            raise error
        else:
            pass
    else:
        pass
    pattern = _core_get(typ, "pattern", None)
    has_pattern = _core_is_not_none(pattern)
    if has_pattern:
        pattern_units = _core_string_utf16_units(pattern)
        property_escape = _regex_has_property_escape(pattern_units)
        matches = False
        if property_escape:
            matches = _regex_test(pattern, value)
        else:
            matches = _core_regex_match(pattern, value)
        pattern_failed = _core_not(matches)
        if pattern_failed:
            message = _core_string_format("Field '{}' failed validation: String must match pattern /{}/. You provided: \"{}\".", title, pattern, value)
            error = _core_validation_error(message)
            raise error
        else:
            pass
    else:
        pass
    format = _core_get(typ, "format", None)
    is_email = _core_eq(format, "email")
    if is_email:
        valid_email = _core_regex_match("^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$", value)
        invalid_email = _core_not(valid_email)
        if invalid_email:
            message = _core_string_format("Field '{}' failed validation: String must be a valid email address. You provided: \"{}\".", title, value)
            error = _core_validation_error(message)
            raise error
        else:
            pass
    else:
        pass
    url_formats = []
    url_formats.append("uri")
    url_formats.append("url")
    is_url_format = _core_contains(url_formats, format)
    if is_url_format:
        valid_url = _core_url_valid(value)
        invalid_url = _core_not(valid_url)
        if invalid_url:
            message = _core_string_format("Field '{}' failed validation: String must be a valid URL. You provided: \"{}\".", title, value)
            error = _core_validation_error(message)
            raise error
        else:
            pass
    else:
        pass
    return None


def _regex_ascii(unit: Any) -> str:
    _core_coverage_mark("_regex_ascii")
    in_range = _core_gte(unit, 32)
    printable = _core_lte(unit, 126)
    ascii = _core_and(in_range, printable)
    if ascii:
        start = _core_add(unit, -32)
        end = _core_add(start, 1)
        character = _core_string_slice(" !\"#$%&'()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_`abcdefghijklmnopqrstuvwxyz{|}~", start, end)
        return character
    else:
        pass
    return ""


def _regex_surrogate_pair(high: Any, low: Any) -> Any:
    _core_coverage_mark("_regex_surrogate_pair")
    high_start = _core_gte(high, 55296)
    high_end = _core_lte(high, 56319)
    is_high = _core_and(high_start, high_end)
    if is_high:
        low_start = _core_gte(low, 56320)
        low_end = _core_lte(low, 57343)
        is_low = _core_and(low_start, low_end)
        if is_low:
            high_offset = _core_add(high, -55296)
            lead = _core_mul(high_offset, 1024)
            base = _core_add(lead, 65536)
            low_offset = _core_add(low, -56320)
            point = _core_add(base, low_offset)
            integer = _core_math_floor(point)
            return integer
        else:
            pass
    else:
        pass
    return None


def _regex_code_points(units: Any) -> Any:
    _core_coverage_mark("_regex_code_points")
    points = []
    position = 0
    size = _core_len(units)
    while True:
        present = _core_lt(position, size)
        if present:
            pass
        else:
            break
        unit = _core_get(units, position, None)
        position = _core_add(position, 1)
        next = _core_get(units, position, -1)
        pair = _regex_surrogate_pair(unit, next)
        paired = _core_is_not_none(pair)
        if paired:
            points.append(pair)
            position = _core_add(position, 1)
        else:
            points.append(unit)
    return points


def _regex_error(reason: str) -> None:
    _core_coverage_mark("_regex_error")
    message = _core_string_format("Invalid regular expression: {}", reason)
    error = _core_validation_error(message)
    raise error


def _validate_number_constraints_impl(value: float, field: Field) -> None:
    _core_coverage_mark("_validate_number_constraints_impl")
    typ = _core_get(field, "type", None)
    title = _core_get(field, "title", None)
    minimum = _core_get(typ, "minimum", None)
    has_minimum = _core_is_not_none(minimum)
    if has_minimum:
        too_small = _core_lt(value, minimum)
        if too_small:
            message = _core_string_format("Field '{}' failed validation: Number must be at least {}. You provided: {}.", title, minimum, value)
            error = _core_validation_error(message)
            raise error
        else:
            pass
    else:
        pass
    maximum = _core_get(typ, "maximum", None)
    has_maximum = _core_is_not_none(maximum)
    if has_maximum:
        too_large = _core_gt(value, maximum)
        if too_large:
            message = _core_string_format("Field '{}' failed validation: Number must be at most {}. You provided: {}.", title, maximum, value)
            error = _core_validation_error(message)
            raise error
        else:
            pass
    else:
        pass
    return None


def _schema_apply_constraints_impl(schema: Any, typ: FieldType) -> Any:
    _core_coverage_mark("_schema_apply_constraints_impl")
    type_name = _core_get(typ, "name", None)
    string_types = []
    string_types.append("string")
    string_types.append("code")
    string_types.append("url")
    string_types.append("date")
    string_types.append("dateRange")
    string_types.append("datetime")
    string_types.append("datetimeRange")
    is_string_type = _core_contains(string_types, type_name)
    if is_string_type:
        min_length = _core_get(typ, "min_length", None)
        has_min = _core_is_not_none(min_length)
        if has_min:
            schema["minLength"] = min_length
        else:
            pass
        max_length = _core_get(typ, "max_length", None)
        has_max = _core_is_not_none(max_length)
        if has_max:
            schema["maxLength"] = max_length
        else:
            pass
        pattern = _core_get(typ, "pattern", None)
        has_pattern = _core_is_not_none(pattern)
        if has_pattern:
            schema["pattern"] = pattern
        else:
            pass
        format = _core_get(typ, "format", None)
        has_format = _core_is_not_none(format)
        if has_format:
            schema["format"] = format
        else:
            pass
        is_url = _core_eq(type_name, "url")
        missing_format = _core_not(has_format)
        default_url_format = _core_and(is_url, missing_format)
        if default_url_format:
            schema["format"] = "uri"
        else:
            pass
        is_date = _core_eq(type_name, "date")
        default_date_format = _core_and(is_date, missing_format)
        if default_date_format:
            schema["format"] = "date"
        else:
            pass
        is_datetime = _core_eq(type_name, "datetime")
        default_datetime_format = _core_and(is_datetime, missing_format)
        if default_datetime_format:
            schema["format"] = "date-time"
        else:
            pass
    else:
        is_number = _core_eq(type_name, "number")
        if is_number:
            minimum = _core_get(typ, "minimum", None)
            has_minimum = _core_is_not_none(minimum)
            if has_minimum:
                schema["minimum"] = minimum
            else:
                pass
            maximum = _core_get(typ, "maximum", None)
            has_maximum = _core_is_not_none(maximum)
            if has_maximum:
                schema["maximum"] = maximum
            else:
                pass
        else:
            pass
    return schema


def _regex_property(parser: Any, negative: bool) -> Any:
    _core_coverage_mark("_regex_property")
    open = _regex_take(parser)
    missing_open = _core_ne(open, 123)
    if missing_open:
        _regex_error("Invalid Unicode property escape")
    else:
        pass
    name = ""
    while True:
        unit = _regex_take(parser)
        closed = _core_eq(unit, 125)
        if closed:
            break
        else:
            pass
        word = _regex_word(unit)
        equals = _core_eq(unit, 61)
        valid = _core_or(word, equals)
        if valid:
            character = _regex_ascii(unit)
            name = _core_add(name, character)
        else:
            _regex_error("Invalid Unicode property escape")
    aliases = _core_json_parse("{\n  \"AHex\": \"AHex\",\n  \"ASCII\": \"ASCII\",\n  \"ASCII_Hex_Digit\": \"AHex\",\n  \"Alpha\": \"Alpha\",\n  \"Alphabetic\": \"Alpha\",\n  \"Any\": \"Any\",\n  \"Assigned\": \"Assigned\",\n  \"Bidi_C\": \"Bidi_C\",\n  \"Bidi_Control\": \"Bidi_C\",\n  \"Bidi_M\": \"Bidi_M\",\n  \"Bidi_Mirrored\": \"Bidi_M\",\n  \"C\": \"C\",\n  \"CI\": \"CI\",\n  \"CWCF\": \"CWCF\",\n  \"CWCM\": \"CWCM\",\n  \"CWKCF\": \"CWKCF\",\n  \"CWL\": \"CWL\",\n  \"CWT\": \"CWT\",\n  \"CWU\": \"CWU\",\n  \"Case_Ignorable\": \"CI\",\n  \"Cased\": \"Cased\",\n  \"Cased_Letter\": \"LC\",\n  \"Cc\": \"Cc\",\n  \"Cf\": \"Cf\",\n  \"Changes_When_Casefolded\": \"CWCF\",\n  \"Changes_When_Casemapped\": \"CWCM\",\n  \"Changes_When_Lowercased\": \"CWL\",\n  \"Changes_When_NFKC_Casefolded\": \"CWKCF\",\n  \"Changes_When_Titlecased\": \"CWT\",\n  \"Changes_When_Uppercased\": \"CWU\",\n  \"Close_Punctuation\": \"Pe\",\n  \"Cn\": \"Cn\",\n  \"Co\": \"Co\",\n  \"Combining_Mark\": \"M\",\n  \"Connector_Punctuation\": \"Pc\",\n  \"Control\": \"Cc\",\n  \"Cs\": \"Cs\",\n  \"Currency_Symbol\": \"Sc\",\n  \"DI\": \"DI\",\n  \"Dash\": \"Dash\",\n  \"Dash_Punctuation\": \"Pd\",\n  \"Decimal_Number\": \"Nd\",\n  \"Default_Ignorable_Code_Point\": \"DI\",\n  \"Dep\": \"Dep\",\n  \"Deprecated\": \"Dep\",\n  \"Dia\": \"Dia\",\n  \"Diacritic\": \"Dia\",\n  \"EBase\": \"EBase\",\n  \"EComp\": \"EComp\",\n  \"EMod\": \"EMod\",\n  \"EPres\": \"EPres\",\n  \"Emoji\": \"Emoji\",\n  \"Emoji_Component\": \"EComp\",\n  \"Emoji_Modifier\": \"EMod\",\n  \"Emoji_Modifier_Base\": \"EBase\",\n  \"Emoji_Presentation\": \"EPres\",\n  \"Enclosing_Mark\": \"Me\",\n  \"Ext\": \"Ext\",\n  \"ExtPict\": \"ExtPict\",\n  \"Extended_Pictographic\": \"ExtPict\",\n  \"Extender\": \"Ext\",\n  \"Final_Punctuation\": \"Pf\",\n  \"Format\": \"Cf\",\n  \"General_Category=C\": \"C\",\n  \"General_Category=Cased_Letter\": \"LC\",\n  \"General_Category=Cc\": \"Cc\",\n  \"General_Category=Cf\": \"Cf\",\n  \"General_Category=Close_Punctuation\": \"Pe\",\n  \"General_Category=Cn\": \"Cn\",\n  \"General_Category=Co\": \"Co\",\n  \"General_Category=Combining_Mark\": \"M\",\n  \"General_Category=Connector_Punctuation\": \"Pc\",\n  \"General_Category=Control\": \"Cc\",\n  \"General_Category=Cs\": \"Cs\",\n  \"General_Category=Currency_Symbol\": \"Sc\",\n  \"General_Category=Dash_Punctuation\": \"Pd\",\n  \"General_Category=Decimal_Number\": \"Nd\",\n  \"General_Category=Enclosing_Mark\": \"Me\",\n  \"General_Category=Final_Punctuation\": \"Pf\",\n  \"General_Category=Format\": \"Cf\",\n  \"General_Category=Initial_Punctuation\": \"Pi\",\n  \"General_Category=L\": \"L\",\n  \"General_Category=LC\": \"LC\",\n  \"General_Category=Letter\": \"L\",\n  \"General_Category=Letter_Number\": \"Nl\",\n  \"General_Category=Line_Separator\": \"Zl\",\n  \"General_Category=Ll\": \"Ll\",\n  \"General_Category=Lm\": \"Lm\",\n  \"General_Category=Lo\": \"Lo\",\n  \"General_Category=Lowercase_Letter\": \"Ll\",\n  \"General_Category=Lt\": \"Lt\",\n  \"General_Category=Lu\": \"Lu\",\n  \"General_Category=M\": \"M\",\n  \"General_Category=Mark\": \"M\",\n  \"General_Category=Math_Symbol\": \"Sm\",\n  \"General_Category=Mc\": \"Mc\",\n  \"General_Category=Me\": \"Me\",\n  \"General_Category=Mn\": \"Mn\",\n  \"General_Category=Modifier_Letter\": \"Lm\",\n  \"General_Category=Modifier_Symbol\": \"Sk\",\n  \"General_Category=N\": \"N\",\n  \"General_Category=Nd\": \"Nd\",\n  \"General_Category=Nl\": \"Nl\",\n  \"General_Category=No\": \"No\",\n  \"General_Category=Nonspacing_Mark\": \"Mn\",\n  \"General_Category=Number\": \"N\",\n  \"General_Category=Open_Punctuation\": \"Ps\",\n  \"General_Category=Other\": \"C\",\n  \"General_Category=Other_Letter\": \"Lo\",\n  \"General_Category=Other_Number\": \"No\",\n  \"General_Category=Other_Punctuation\": \"Po\",\n  \"General_Category=Other_Symbol\": \"So\",\n  \"General_Category=P\": \"P\",\n  \"General_Category=Paragraph_Separator\": \"Zp\",\n  \"General_Category=Pc\": \"Pc\",\n  \"General_Category=Pd\": \"Pd\",\n  \"General_Category=Pe\": \"Pe\",\n  \"General_Category=Pf\": \"Pf\",\n  \"General_Category=Pi\": \"Pi\",\n  \"General_Category=Po\": \"Po\",\n  \"General_Category=Private_Use\": \"Co\",\n  \"General_Category=Ps\": \"Ps\",\n  \"General_Category=Punctuation\": \"P\",\n  \"General_Category=S\": \"S\",\n  \"General_Category=Sc\": \"Sc\",\n  \"General_Category=Separator\": \"Z\",\n  \"General_Category=Sk\": \"Sk\",\n  \"General_Category=Sm\": \"Sm\",\n  \"General_Category=So\": \"So\",\n  \"General_Category=Space_Separator\": \"Zs\",\n  \"General_Category=Spacing_Mark\": \"Mc\",\n  \"General_Category=Surrogate\": \"Cs\",\n  \"General_Category=Symbol\": \"S\",\n  \"General_Category=Titlecase_Letter\": \"Lt\",\n  \"General_Category=Unassigned\": \"Cn\",\n  \"General_Category=Uppercase_Letter\": \"Lu\",\n  \"General_Category=Z\": \"Z\",\n  \"General_Category=Zl\": \"Zl\",\n  \"General_Category=Zp\": \"Zp\",\n  \"General_Category=Zs\": \"Zs\",\n  \"General_Category=cntrl\": \"Cc\",\n  \"General_Category=digit\": \"Nd\",\n  \"General_Category=punct\": \"P\",\n  \"Gr_Base\": \"Gr_Base\",\n  \"Gr_Ext\": \"Gr_Ext\",\n  \"Grapheme_Base\": \"Gr_Base\",\n  \"Grapheme_Extend\": \"Gr_Ext\",\n  \"Hex\": \"Hex\",\n  \"Hex_Digit\": \"Hex\",\n  \"IDC\": \"IDC\",\n  \"IDS\": \"IDS\",\n  \"IDSB\": \"IDSB\",\n  \"IDST\": \"IDST\",\n  \"IDS_Binary_Operator\": \"IDSB\",\n  \"IDS_Trinary_Operator\": \"IDST\",\n  \"ID_Continue\": \"IDC\",\n  \"ID_Start\": \"IDS\",\n  \"Ideo\": \"Ideo\",\n  \"Ideographic\": \"Ideo\",\n  \"Initial_Punctuation\": \"Pi\",\n  \"Join_C\": \"Join_C\",\n  \"Join_Control\": \"Join_C\",\n  \"L\": \"L\",\n  \"LC\": \"LC\",\n  \"LOE\": \"LOE\",\n  \"Letter\": \"L\",\n  \"Letter_Number\": \"Nl\",\n  \"Line_Separator\": \"Zl\",\n  \"Ll\": \"Ll\",\n  \"Lm\": \"Lm\",\n  \"Lo\": \"Lo\",\n  \"Logical_Order_Exception\": \"LOE\",\n  \"Lower\": \"Lower\",\n  \"Lowercase\": \"Lower\",\n  \"Lowercase_Letter\": \"Ll\",\n  \"Lt\": \"Lt\",\n  \"Lu\": \"Lu\",\n  \"M\": \"M\",\n  \"Mark\": \"M\",\n  \"Math\": \"Math\",\n  \"Math_Symbol\": \"Sm\",\n  \"Mc\": \"Mc\",\n  \"Me\": \"Me\",\n  \"Mn\": \"Mn\",\n  \"Modifier_Letter\": \"Lm\",\n  \"Modifier_Symbol\": \"Sk\",\n  \"N\": \"N\",\n  \"NChar\": \"NChar\",\n  \"Nd\": \"Nd\",\n  \"Nl\": \"Nl\",\n  \"No\": \"No\",\n  \"Noncharacter_Code_Point\": \"NChar\",\n  \"Nonspacing_Mark\": \"Mn\",\n  \"Number\": \"N\",\n  \"Open_Punctuation\": \"Ps\",\n  \"Other\": \"C\",\n  \"Other_Letter\": \"Lo\",\n  \"Other_Number\": \"No\",\n  \"Other_Punctuation\": \"Po\",\n  \"Other_Symbol\": \"So\",\n  \"P\": \"P\",\n  \"Paragraph_Separator\": \"Zp\",\n  \"Pat_Syn\": \"Pat_Syn\",\n  \"Pat_WS\": \"Pat_WS\",\n  \"Pattern_Syntax\": \"Pat_Syn\",\n  \"Pattern_White_Space\": \"Pat_WS\",\n  \"Pc\": \"Pc\",\n  \"Pd\": \"Pd\",\n  \"Pe\": \"Pe\",\n  \"Pf\": \"Pf\",\n  \"Pi\": \"Pi\",\n  \"Po\": \"Po\",\n  \"Private_Use\": \"Co\",\n  \"Ps\": \"Ps\",\n  \"Punctuation\": \"P\",\n  \"QMark\": \"QMark\",\n  \"Quotation_Mark\": \"QMark\",\n  \"RI\": \"RI\",\n  \"Radical\": \"Radical\",\n  \"Regional_Indicator\": \"RI\",\n  \"S\": \"S\",\n  \"SD\": \"SD\",\n  \"STerm\": \"STerm\",\n  \"Sc\": \"Sc\",\n  \"Script=Adlam\": \"sc=Adlm\",\n  \"Script=Adlm\": \"sc=Adlm\",\n  \"Script=Aghb\": \"sc=Aghb\",\n  \"Script=Ahom\": \"sc=Ahom\",\n  \"Script=Anatolian_Hieroglyphs\": \"sc=Hluw\",\n  \"Script=Arab\": \"sc=Arab\",\n  \"Script=Arabic\": \"sc=Arab\",\n  \"Script=Armenian\": \"sc=Armn\",\n  \"Script=Armi\": \"sc=Armi\",\n  \"Script=Armn\": \"sc=Armn\",\n  \"Script=Avestan\": \"sc=Avst\",\n  \"Script=Avst\": \"sc=Avst\",\n  \"Script=Bali\": \"sc=Bali\",\n  \"Script=Balinese\": \"sc=Bali\",\n  \"Script=Bamu\": \"sc=Bamu\",\n  \"Script=Bamum\": \"sc=Bamu\",\n  \"Script=Bass\": \"sc=Bass\",\n  \"Script=Bassa_Vah\": \"sc=Bass\",\n  \"Script=Batak\": \"sc=Batk\",\n  \"Script=Batk\": \"sc=Batk\",\n  \"Script=Beng\": \"sc=Beng\",\n  \"Script=Bengali\": \"sc=Beng\",\n  \"Script=Berf\": \"sc=Berf\",\n  \"Script=Beria_Erfe\": \"sc=Berf\",\n  \"Script=Bhaiksuki\": \"sc=Bhks\",\n  \"Script=Bhks\": \"sc=Bhks\",\n  \"Script=Bopo\": \"sc=Bopo\",\n  \"Script=Bopomofo\": \"sc=Bopo\",\n  \"Script=Brah\": \"sc=Brah\",\n  \"Script=Brahmi\": \"sc=Brah\",\n  \"Script=Brai\": \"sc=Brai\",\n  \"Script=Braille\": \"sc=Brai\",\n  \"Script=Bugi\": \"sc=Bugi\",\n  \"Script=Buginese\": \"sc=Bugi\",\n  \"Script=Buhd\": \"sc=Buhd\",\n  \"Script=Buhid\": \"sc=Buhd\",\n  \"Script=Cakm\": \"sc=Cakm\",\n  \"Script=Canadian_Aboriginal\": \"sc=Cans\",\n  \"Script=Cans\": \"sc=Cans\",\n  \"Script=Cari\": \"sc=Cari\",\n  \"Script=Carian\": \"sc=Cari\",\n  \"Script=Caucasian_Albanian\": \"sc=Aghb\",\n  \"Script=Chakma\": \"sc=Cakm\",\n  \"Script=Cham\": \"sc=Cham\",\n  \"Script=Cher\": \"sc=Cher\",\n  \"Script=Cherokee\": \"sc=Cher\",\n  \"Script=Chorasmian\": \"sc=Chrs\",\n  \"Script=Chrs\": \"sc=Chrs\",\n  \"Script=Common\": \"sc=Zyyy\",\n  \"Script=Copt\": \"sc=Copt\",\n  \"Script=Coptic\": \"sc=Copt\",\n  \"Script=Cpmn\": \"sc=Cpmn\",\n  \"Script=Cprt\": \"sc=Cprt\",\n  \"Script=Cuneiform\": \"sc=Xsux\",\n  \"Script=Cypriot\": \"sc=Cprt\",\n  \"Script=Cypro_Minoan\": \"sc=Cpmn\",\n  \"Script=Cyrillic\": \"sc=Cyrl\",\n  \"Script=Cyrl\": \"sc=Cyrl\",\n  \"Script=Deseret\": \"sc=Dsrt\",\n  \"Script=Deva\": \"sc=Deva\",\n  \"Script=Devanagari\": \"sc=Deva\",\n  \"Script=Diak\": \"sc=Diak\",\n  \"Script=Dives_Akuru\": \"sc=Diak\",\n  \"Script=Dogr\": \"sc=Dogr\",\n  \"Script=Dogra\": \"sc=Dogr\",\n  \"Script=Dsrt\": \"sc=Dsrt\",\n  \"Script=Dupl\": \"sc=Dupl\",\n  \"Script=Duployan\": \"sc=Dupl\",\n  \"Script=Egyp\": \"sc=Egyp\",\n  \"Script=Egyptian_Hieroglyphs\": \"sc=Egyp\",\n  \"Script=Elba\": \"sc=Elba\",\n  \"Script=Elbasan\": \"sc=Elba\",\n  \"Script=Elym\": \"sc=Elym\",\n  \"Script=Elymaic\": \"sc=Elym\",\n  \"Script=Ethi\": \"sc=Ethi\",\n  \"Script=Ethiopic\": \"sc=Ethi\",\n  \"Script=Gara\": \"sc=Gara\",\n  \"Script=Garay\": \"sc=Gara\",\n  \"Script=Geor\": \"sc=Geor\",\n  \"Script=Georgian\": \"sc=Geor\",\n  \"Script=Glag\": \"sc=Glag\",\n  \"Script=Glagolitic\": \"sc=Glag\",\n  \"Script=Gong\": \"sc=Gong\",\n  \"Script=Gonm\": \"sc=Gonm\",\n  \"Script=Goth\": \"sc=Goth\",\n  \"Script=Gothic\": \"sc=Goth\",\n  \"Script=Gran\": \"sc=Gran\",\n  \"Script=Grantha\": \"sc=Gran\",\n  \"Script=Greek\": \"sc=Grek\",\n  \"Script=Grek\": \"sc=Grek\",\n  \"Script=Gujarati\": \"sc=Gujr\",\n  \"Script=Gujr\": \"sc=Gujr\",\n  \"Script=Gukh\": \"sc=Gukh\",\n  \"Script=Gunjala_Gondi\": \"sc=Gong\",\n  \"Script=Gurmukhi\": \"sc=Guru\",\n  \"Script=Guru\": \"sc=Guru\",\n  \"Script=Gurung_Khema\": \"sc=Gukh\",\n  \"Script=Han\": \"sc=Hani\",\n  \"Script=Hang\": \"sc=Hang\",\n  \"Script=Hangul\": \"sc=Hang\",\n  \"Script=Hani\": \"sc=Hani\",\n  \"Script=Hanifi_Rohingya\": \"sc=Rohg\",\n  \"Script=Hano\": \"sc=Hano\",\n  \"Script=Hanunoo\": \"sc=Hano\",\n  \"Script=Hatr\": \"sc=Hatr\",\n  \"Script=Hatran\": \"sc=Hatr\",\n  \"Script=Hebr\": \"sc=Hebr\",\n  \"Script=Hebrew\": \"sc=Hebr\",\n  \"Script=Hira\": \"sc=Hira\",\n  \"Script=Hiragana\": \"sc=Hira\",\n  \"Script=Hluw\": \"sc=Hluw\",\n  \"Script=Hmng\": \"sc=Hmng\",\n  \"Script=Hmnp\": \"sc=Hmnp\",\n  \"Script=Hung\": \"sc=Hung\",\n  \"Script=Imperial_Aramaic\": \"sc=Armi\",\n  \"Script=Inherited\": \"sc=Zinh\",\n  \"Script=Inscriptional_Pahlavi\": \"sc=Phli\",\n  \"Script=Inscriptional_Parthian\": \"sc=Prti\",\n  \"Script=Ital\": \"sc=Ital\",\n  \"Script=Java\": \"sc=Java\",\n  \"Script=Javanese\": \"sc=Java\",\n  \"Script=Kaithi\": \"sc=Kthi\",\n  \"Script=Kali\": \"sc=Kali\",\n  \"Script=Kana\": \"sc=Kana\",\n  \"Script=Kannada\": \"sc=Knda\",\n  \"Script=Katakana\": \"sc=Kana\",\n  \"Script=Kawi\": \"sc=Kawi\",\n  \"Script=Kayah_Li\": \"sc=Kali\",\n  \"Script=Khar\": \"sc=Khar\",\n  \"Script=Kharoshthi\": \"sc=Khar\",\n  \"Script=Khitan_Small_Script\": \"sc=Kits\",\n  \"Script=Khmer\": \"sc=Khmr\",\n  \"Script=Khmr\": \"sc=Khmr\",\n  \"Script=Khoj\": \"sc=Khoj\",\n  \"Script=Khojki\": \"sc=Khoj\",\n  \"Script=Khudawadi\": \"sc=Sind\",\n  \"Script=Kirat_Rai\": \"sc=Krai\",\n  \"Script=Kits\": \"sc=Kits\",\n  \"Script=Knda\": \"sc=Knda\",\n  \"Script=Krai\": \"sc=Krai\",\n  \"Script=Kthi\": \"sc=Kthi\",\n  \"Script=Lana\": \"sc=Lana\",\n  \"Script=Lao\": \"sc=Laoo\",\n  \"Script=Laoo\": \"sc=Laoo\",\n  \"Script=Latin\": \"sc=Latn\",\n  \"Script=Latn\": \"sc=Latn\",\n  \"Script=Lepc\": \"sc=Lepc\",\n  \"Script=Lepcha\": \"sc=Lepc\",\n  \"Script=Limb\": \"sc=Limb\",\n  \"Script=Limbu\": \"sc=Limb\",\n  \"Script=Lina\": \"sc=Lina\",\n  \"Script=Linb\": \"sc=Linb\",\n  \"Script=Linear_A\": \"sc=Lina\",\n  \"Script=Linear_B\": \"sc=Linb\",\n  \"Script=Lisu\": \"sc=Lisu\",\n  \"Script=Lyci\": \"sc=Lyci\",\n  \"Script=Lycian\": \"sc=Lyci\",\n  \"Script=Lydi\": \"sc=Lydi\",\n  \"Script=Lydian\": \"sc=Lydi\",\n  \"Script=Mahajani\": \"sc=Mahj\",\n  \"Script=Mahj\": \"sc=Mahj\",\n  \"Script=Maka\": \"sc=Maka\",\n  \"Script=Makasar\": \"sc=Maka\",\n  \"Script=Malayalam\": \"sc=Mlym\",\n  \"Script=Mand\": \"sc=Mand\",\n  \"Script=Mandaic\": \"sc=Mand\",\n  \"Script=Mani\": \"sc=Mani\",\n  \"Script=Manichaean\": \"sc=Mani\",\n  \"Script=Marc\": \"sc=Marc\",\n  \"Script=Marchen\": \"sc=Marc\",\n  \"Script=Masaram_Gondi\": \"sc=Gonm\",\n  \"Script=Medefaidrin\": \"sc=Medf\",\n  \"Script=Medf\": \"sc=Medf\",\n  \"Script=Meetei_Mayek\": \"sc=Mtei\",\n  \"Script=Mend\": \"sc=Mend\",\n  \"Script=Mende_Kikakui\": \"sc=Mend\",\n  \"Script=Merc\": \"sc=Merc\",\n  \"Script=Mero\": \"sc=Mero\",\n  \"Script=Meroitic_Cursive\": \"sc=Merc\",\n  \"Script=Meroitic_Hieroglyphs\": \"sc=Mero\",\n  \"Script=Miao\": \"sc=Plrd\",\n  \"Script=Mlym\": \"sc=Mlym\",\n  \"Script=Modi\": \"sc=Modi\",\n  \"Script=Mong\": \"sc=Mong\",\n  \"Script=Mongolian\": \"sc=Mong\",\n  \"Script=Mro\": \"sc=Mroo\",\n  \"Script=Mroo\": \"sc=Mroo\",\n  \"Script=Mtei\": \"sc=Mtei\",\n  \"Script=Mult\": \"sc=Mult\",\n  \"Script=Multani\": \"sc=Mult\",\n  \"Script=Myanmar\": \"sc=Mymr\",\n  \"Script=Mymr\": \"sc=Mymr\",\n  \"Script=Nabataean\": \"sc=Nbat\",\n  \"Script=Nag_Mundari\": \"sc=Nagm\",\n  \"Script=Nagm\": \"sc=Nagm\",\n  \"Script=Nand\": \"sc=Nand\",\n  \"Script=Nandinagari\": \"sc=Nand\",\n  \"Script=Narb\": \"sc=Narb\",\n  \"Script=Nbat\": \"sc=Nbat\",\n  \"Script=New_Tai_Lue\": \"sc=Talu\",\n  \"Script=Newa\": \"sc=Newa\",\n  \"Script=Nko\": \"sc=Nkoo\",\n  \"Script=Nkoo\": \"sc=Nkoo\",\n  \"Script=Nshu\": \"sc=Nshu\",\n  \"Script=Nushu\": \"sc=Nshu\",\n  \"Script=Nyiakeng_Puachue_Hmong\": \"sc=Hmnp\",\n  \"Script=Ogam\": \"sc=Ogam\",\n  \"Script=Ogham\": \"sc=Ogam\",\n  \"Script=Ol_Chiki\": \"sc=Olck\",\n  \"Script=Ol_Onal\": \"sc=Onao\",\n  \"Script=Olck\": \"sc=Olck\",\n  \"Script=Old_Hungarian\": \"sc=Hung\",\n  \"Script=Old_Italic\": \"sc=Ital\",\n  \"Script=Old_North_Arabian\": \"sc=Narb\",\n  \"Script=Old_Permic\": \"sc=Perm\",\n  \"Script=Old_Persian\": \"sc=Xpeo\",\n  \"Script=Old_Sogdian\": \"sc=Sogo\",\n  \"Script=Old_South_Arabian\": \"sc=Sarb\",\n  \"Script=Old_Turkic\": \"sc=Orkh\",\n  \"Script=Old_Uyghur\": \"sc=Ougr\",\n  \"Script=Onao\": \"sc=Onao\",\n  \"Script=Oriya\": \"sc=Orya\",\n  \"Script=Orkh\": \"sc=Orkh\",\n  \"Script=Orya\": \"sc=Orya\",\n  \"Script=Osage\": \"sc=Osge\",\n  \"Script=Osge\": \"sc=Osge\",\n  \"Script=Osma\": \"sc=Osma\",\n  \"Script=Osmanya\": \"sc=Osma\",\n  \"Script=Ougr\": \"sc=Ougr\",\n  \"Script=Pahawh_Hmong\": \"sc=Hmng\",\n  \"Script=Palm\": \"sc=Palm\",\n  \"Script=Palmyrene\": \"sc=Palm\",\n  \"Script=Pau_Cin_Hau\": \"sc=Pauc\",\n  \"Script=Pauc\": \"sc=Pauc\",\n  \"Script=Perm\": \"sc=Perm\",\n  \"Script=Phag\": \"sc=Phag\",\n  \"Script=Phags_Pa\": \"sc=Phag\",\n  \"Script=Phli\": \"sc=Phli\",\n  \"Script=Phlp\": \"sc=Phlp\",\n  \"Script=Phnx\": \"sc=Phnx\",\n  \"Script=Phoenician\": \"sc=Phnx\",\n  \"Script=Plrd\": \"sc=Plrd\",\n  \"Script=Prti\": \"sc=Prti\",\n  \"Script=Psalter_Pahlavi\": \"sc=Phlp\",\n  \"Script=Qaac\": \"sc=Copt\",\n  \"Script=Qaai\": \"sc=Zinh\",\n  \"Script=Rejang\": \"sc=Rjng\",\n  \"Script=Rjng\": \"sc=Rjng\",\n  \"Script=Rohg\": \"sc=Rohg\",\n  \"Script=Runic\": \"sc=Runr\",\n  \"Script=Runr\": \"sc=Runr\",\n  \"Script=Samaritan\": \"sc=Samr\",\n  \"Script=Samr\": \"sc=Samr\",\n  \"Script=Sarb\": \"sc=Sarb\",\n  \"Script=Saur\": \"sc=Saur\",\n  \"Script=Saurashtra\": \"sc=Saur\",\n  \"Script=Sgnw\": \"sc=Sgnw\",\n  \"Script=Sharada\": \"sc=Shrd\",\n  \"Script=Shavian\": \"sc=Shaw\",\n  \"Script=Shaw\": \"sc=Shaw\",\n  \"Script=Shrd\": \"sc=Shrd\",\n  \"Script=Sidd\": \"sc=Sidd\",\n  \"Script=Siddham\": \"sc=Sidd\",\n  \"Script=Sidetic\": \"sc=Sidt\",\n  \"Script=Sidt\": \"sc=Sidt\",\n  \"Script=SignWriting\": \"sc=Sgnw\",\n  \"Script=Sind\": \"sc=Sind\",\n  \"Script=Sinh\": \"sc=Sinh\",\n  \"Script=Sinhala\": \"sc=Sinh\",\n  \"Script=Sogd\": \"sc=Sogd\",\n  \"Script=Sogdian\": \"sc=Sogd\",\n  \"Script=Sogo\": \"sc=Sogo\",\n  \"Script=Sora\": \"sc=Sora\",\n  \"Script=Sora_Sompeng\": \"sc=Sora\",\n  \"Script=Soyo\": \"sc=Soyo\",\n  \"Script=Soyombo\": \"sc=Soyo\",\n  \"Script=Sund\": \"sc=Sund\",\n  \"Script=Sundanese\": \"sc=Sund\",\n  \"Script=Sunu\": \"sc=Sunu\",\n  \"Script=Sunuwar\": \"sc=Sunu\",\n  \"Script=Sylo\": \"sc=Sylo\",\n  \"Script=Syloti_Nagri\": \"sc=Sylo\",\n  \"Script=Syrc\": \"sc=Syrc\",\n  \"Script=Syriac\": \"sc=Syrc\",\n  \"Script=Tagalog\": \"sc=Tglg\",\n  \"Script=Tagb\": \"sc=Tagb\",\n  \"Script=Tagbanwa\": \"sc=Tagb\",\n  \"Script=Tai_Le\": \"sc=Tale\",\n  \"Script=Tai_Tham\": \"sc=Lana\",\n  \"Script=Tai_Viet\": \"sc=Tavt\",\n  \"Script=Tai_Yo\": \"sc=Tayo\",\n  \"Script=Takr\": \"sc=Takr\",\n  \"Script=Takri\": \"sc=Takr\",\n  \"Script=Tale\": \"sc=Tale\",\n  \"Script=Talu\": \"sc=Talu\",\n  \"Script=Tamil\": \"sc=Taml\",\n  \"Script=Taml\": \"sc=Taml\",\n  \"Script=Tang\": \"sc=Tang\",\n  \"Script=Tangsa\": \"sc=Tnsa\",\n  \"Script=Tangut\": \"sc=Tang\",\n  \"Script=Tavt\": \"sc=Tavt\",\n  \"Script=Tayo\": \"sc=Tayo\",\n  \"Script=Telu\": \"sc=Telu\",\n  \"Script=Telugu\": \"sc=Telu\",\n  \"Script=Tfng\": \"sc=Tfng\",\n  \"Script=Tglg\": \"sc=Tglg\",\n  \"Script=Thaa\": \"sc=Thaa\",\n  \"Script=Thaana\": \"sc=Thaa\",\n  \"Script=Thai\": \"sc=Thai\",\n  \"Script=Tibetan\": \"sc=Tibt\",\n  \"Script=Tibt\": \"sc=Tibt\",\n  \"Script=Tifinagh\": \"sc=Tfng\",\n  \"Script=Tirh\": \"sc=Tirh\",\n  \"Script=Tirhuta\": \"sc=Tirh\",\n  \"Script=Tnsa\": \"sc=Tnsa\",\n  \"Script=Todhri\": \"sc=Todr\",\n  \"Script=Todr\": \"sc=Todr\",\n  \"Script=Tolong_Siki\": \"sc=Tols\",\n  \"Script=Tols\": \"sc=Tols\",\n  \"Script=Toto\": \"sc=Toto\",\n  \"Script=Tulu_Tigalari\": \"sc=Tutg\",\n  \"Script=Tutg\": \"sc=Tutg\",\n  \"Script=Ugar\": \"sc=Ugar\",\n  \"Script=Ugaritic\": \"sc=Ugar\",\n  \"Script=Unknown\": \"sc=Zzzz\",\n  \"Script=Vai\": \"sc=Vaii\",\n  \"Script=Vaii\": \"sc=Vaii\",\n  \"Script=Vith\": \"sc=Vith\",\n  \"Script=Vithkuqi\": \"sc=Vith\",\n  \"Script=Wancho\": \"sc=Wcho\",\n  \"Script=Wara\": \"sc=Wara\",\n  \"Script=Warang_Citi\": \"sc=Wara\",\n  \"Script=Wcho\": \"sc=Wcho\",\n  \"Script=Xpeo\": \"sc=Xpeo\",\n  \"Script=Xsux\": \"sc=Xsux\",\n  \"Script=Yezi\": \"sc=Yezi\",\n  \"Script=Yezidi\": \"sc=Yezi\",\n  \"Script=Yi\": \"sc=Yiii\",\n  \"Script=Yiii\": \"sc=Yiii\",\n  \"Script=Zanabazar_Square\": \"sc=Zanb\",\n  \"Script=Zanb\": \"sc=Zanb\",\n  \"Script=Zinh\": \"sc=Zinh\",\n  \"Script=Zyyy\": \"sc=Zyyy\",\n  \"Script=Zzzz\": \"sc=Zzzz\",\n  \"Script_Extensions=Adlam\": \"scx=Adlm\",\n  \"Script_Extensions=Adlm\": \"scx=Adlm\",\n  \"Script_Extensions=Aghb\": \"scx=Aghb\",\n  \"Script_Extensions=Ahom\": \"sc=Ahom\",\n  \"Script_Extensions=Anatolian_Hieroglyphs\": \"sc=Hluw\",\n  \"Script_Extensions=Arab\": \"scx=Arab\",\n  \"Script_Extensions=Arabic\": \"scx=Arab\",\n  \"Script_Extensions=Armenian\": \"scx=Armn\",\n  \"Script_Extensions=Armi\": \"sc=Armi\",\n  \"Script_Extensions=Armn\": \"scx=Armn\",\n  \"Script_Extensions=Avestan\": \"scx=Avst\",\n  \"Script_Extensions=Avst\": \"scx=Avst\",\n  \"Script_Extensions=Bali\": \"sc=Bali\",\n  \"Script_Extensions=Balinese\": \"sc=Bali\",\n  \"Script_Extensions=Bamu\": \"sc=Bamu\",\n  \"Script_Extensions=Bamum\": \"sc=Bamu\",\n  \"Script_Extensions=Bass\": \"sc=Bass\",\n  \"Script_Extensions=Bassa_Vah\": \"sc=Bass\",\n  \"Script_Extensions=Batak\": \"sc=Batk\",\n  \"Script_Extensions=Batk\": \"sc=Batk\",\n  \"Script_Extensions=Beng\": \"scx=Beng\",\n  \"Script_Extensions=Bengali\": \"scx=Beng\",\n  \"Script_Extensions=Berf\": \"sc=Berf\",\n  \"Script_Extensions=Beria_Erfe\": \"sc=Berf\",\n  \"Script_Extensions=Bhaiksuki\": \"sc=Bhks\",\n  \"Script_Extensions=Bhks\": \"sc=Bhks\",\n  \"Script_Extensions=Bopo\": \"scx=Bopo\",\n  \"Script_Extensions=Bopomofo\": \"scx=Bopo\",\n  \"Script_Extensions=Brah\": \"sc=Brah\",\n  \"Script_Extensions=Brahmi\": \"sc=Brah\",\n  \"Script_Extensions=Brai\": \"sc=Brai\",\n  \"Script_Extensions=Braille\": \"sc=Brai\",\n  \"Script_Extensions=Bugi\": \"scx=Bugi\",\n  \"Script_Extensions=Buginese\": \"scx=Bugi\",\n  \"Script_Extensions=Buhd\": \"scx=Buhd\",\n  \"Script_Extensions=Buhid\": \"scx=Buhd\",\n  \"Script_Extensions=Cakm\": \"scx=Cakm\",\n  \"Script_Extensions=Canadian_Aboriginal\": \"sc=Cans\",\n  \"Script_Extensions=Cans\": \"sc=Cans\",\n  \"Script_Extensions=Cari\": \"scx=Cari\",\n  \"Script_Extensions=Carian\": \"scx=Cari\",\n  \"Script_Extensions=Caucasian_Albanian\": \"scx=Aghb\",\n  \"Script_Extensions=Chakma\": \"scx=Cakm\",\n  \"Script_Extensions=Cham\": \"sc=Cham\",\n  \"Script_Extensions=Cher\": \"scx=Cher\",\n  \"Script_Extensions=Cherokee\": \"scx=Cher\",\n  \"Script_Extensions=Chorasmian\": \"sc=Chrs\",\n  \"Script_Extensions=Chrs\": \"sc=Chrs\",\n  \"Script_Extensions=Common\": \"scx=Zyyy\",\n  \"Script_Extensions=Copt\": \"scx=Copt\",\n  \"Script_Extensions=Coptic\": \"scx=Copt\",\n  \"Script_Extensions=Cpmn\": \"scx=Cpmn\",\n  \"Script_Extensions=Cprt\": \"scx=Cprt\",\n  \"Script_Extensions=Cuneiform\": \"sc=Xsux\",\n  \"Script_Extensions=Cypriot\": \"scx=Cprt\",\n  \"Script_Extensions=Cypro_Minoan\": \"scx=Cpmn\",\n  \"Script_Extensions=Cyrillic\": \"scx=Cyrl\",\n  \"Script_Extensions=Cyrl\": \"scx=Cyrl\",\n  \"Script_Extensions=Deseret\": \"sc=Dsrt\",\n  \"Script_Extensions=Deva\": \"scx=Deva\",\n  \"Script_Extensions=Devanagari\": \"scx=Deva\",\n  \"Script_Extensions=Diak\": \"sc=Diak\",\n  \"Script_Extensions=Dives_Akuru\": \"sc=Diak\",\n  \"Script_Extensions=Dogr\": \"scx=Dogr\",\n  \"Script_Extensions=Dogra\": \"scx=Dogr\",\n  \"Script_Extensions=Dsrt\": \"sc=Dsrt\",\n  \"Script_Extensions=Dupl\": \"scx=Dupl\",\n  \"Script_Extensions=Duployan\": \"scx=Dupl\",\n  \"Script_Extensions=Egyp\": \"sc=Egyp\",\n  \"Script_Extensions=Egyptian_Hieroglyphs\": \"sc=Egyp\",\n  \"Script_Extensions=Elba\": \"scx=Elba\",\n  \"Script_Extensions=Elbasan\": \"scx=Elba\",\n  \"Script_Extensions=Elym\": \"sc=Elym\",\n  \"Script_Extensions=Elymaic\": \"sc=Elym\",\n  \"Script_Extensions=Ethi\": \"scx=Ethi\",\n  \"Script_Extensions=Ethiopic\": \"scx=Ethi\",\n  \"Script_Extensions=Gara\": \"scx=Gara\",\n  \"Script_Extensions=Garay\": \"scx=Gara\",\n  \"Script_Extensions=Geor\": \"scx=Geor\",\n  \"Script_Extensions=Georgian\": \"scx=Geor\",\n  \"Script_Extensions=Glag\": \"scx=Glag\",\n  \"Script_Extensions=Glagolitic\": \"scx=Glag\",\n  \"Script_Extensions=Gong\": \"scx=Gong\",\n  \"Script_Extensions=Gonm\": \"scx=Gonm\",\n  \"Script_Extensions=Goth\": \"scx=Goth\",\n  \"Script_Extensions=Gothic\": \"scx=Goth\",\n  \"Script_Extensions=Gran\": \"scx=Gran\",\n  \"Script_Extensions=Grantha\": \"scx=Gran\",\n  \"Script_Extensions=Greek\": \"scx=Grek\",\n  \"Script_Extensions=Grek\": \"scx=Grek\",\n  \"Script_Extensions=Gujarati\": \"scx=Gujr\",\n  \"Script_Extensions=Gujr\": \"scx=Gujr\",\n  \"Script_Extensions=Gukh\": \"scx=Gukh\",\n  \"Script_Extensions=Gunjala_Gondi\": \"scx=Gong\",\n  \"Script_Extensions=Gurmukhi\": \"scx=Guru\",\n  \"Script_Extensions=Guru\": \"scx=Guru\",\n  \"Script_Extensions=Gurung_Khema\": \"scx=Gukh\",\n  \"Script_Extensions=Han\": \"scx=Hani\",\n  \"Script_Extensions=Hang\": \"scx=Hang\",\n  \"Script_Extensions=Hangul\": \"scx=Hang\",\n  \"Script_Extensions=Hani\": \"scx=Hani\",\n  \"Script_Extensions=Hanifi_Rohingya\": \"scx=Rohg\",\n  \"Script_Extensions=Hano\": \"scx=Hano\",\n  \"Script_Extensions=Hanunoo\": \"scx=Hano\",\n  \"Script_Extensions=Hatr\": \"sc=Hatr\",\n  \"Script_Extensions=Hatran\": \"sc=Hatr\",\n  \"Script_Extensions=Hebr\": \"scx=Hebr\",\n  \"Script_Extensions=Hebrew\": \"scx=Hebr\",\n  \"Script_Extensions=Hira\": \"scx=Hira\",\n  \"Script_Extensions=Hiragana\": \"scx=Hira\",\n  \"Script_Extensions=Hluw\": \"sc=Hluw\",\n  \"Script_Extensions=Hmng\": \"sc=Hmng\",\n  \"Script_Extensions=Hmnp\": \"sc=Hmnp\",\n  \"Script_Extensions=Hung\": \"scx=Hung\",\n  \"Script_Extensions=Imperial_Aramaic\": \"sc=Armi\",\n  \"Script_Extensions=Inherited\": \"scx=Zinh\",\n  \"Script_Extensions=Inscriptional_Pahlavi\": \"sc=Phli\",\n  \"Script_Extensions=Inscriptional_Parthian\": \"sc=Prti\",\n  \"Script_Extensions=Ital\": \"sc=Ital\",\n  \"Script_Extensions=Java\": \"scx=Java\",\n  \"Script_Extensions=Javanese\": \"scx=Java\",\n  \"Script_Extensions=Kaithi\": \"scx=Kthi\",\n  \"Script_Extensions=Kali\": \"scx=Kali\",\n  \"Script_Extensions=Kana\": \"scx=Kana\",\n  \"Script_Extensions=Kannada\": \"scx=Knda\",\n  \"Script_Extensions=Katakana\": \"scx=Kana\",\n  \"Script_Extensions=Kawi\": \"sc=Kawi\",\n  \"Script_Extensions=Kayah_Li\": \"scx=Kali\",\n  \"Script_Extensions=Khar\": \"sc=Khar\",\n  \"Script_Extensions=Kharoshthi\": \"sc=Khar\",\n  \"Script_Extensions=Khitan_Small_Script\": \"sc=Kits\",\n  \"Script_Extensions=Khmer\": \"sc=Khmr\",\n  \"Script_Extensions=Khmr\": \"sc=Khmr\",\n  \"Script_Extensions=Khoj\": \"scx=Khoj\",\n  \"Script_Extensions=Khojki\": \"scx=Khoj\",\n  \"Script_Extensions=Khudawadi\": \"scx=Sind\",\n  \"Script_Extensions=Kirat_Rai\": \"sc=Krai\",\n  \"Script_Extensions=Kits\": \"sc=Kits\",\n  \"Script_Extensions=Knda\": \"scx=Knda\",\n  \"Script_Extensions=Krai\": \"sc=Krai\",\n  \"Script_Extensions=Kthi\": \"scx=Kthi\",\n  \"Script_Extensions=Lana\": \"sc=Lana\",\n  \"Script_Extensions=Lao\": \"sc=Laoo\",\n  \"Script_Extensions=Laoo\": \"sc=Laoo\",\n  \"Script_Extensions=Latin\": \"scx=Latn\",\n  \"Script_Extensions=Latn\": \"scx=Latn\",\n  \"Script_Extensions=Lepc\": \"sc=Lepc\",\n  \"Script_Extensions=Lepcha\": \"sc=Lepc\",\n  \"Script_Extensions=Limb\": \"scx=Limb\",\n  \"Script_Extensions=Limbu\": \"scx=Limb\",\n  \"Script_Extensions=Lina\": \"scx=Lina\",\n  \"Script_Extensions=Linb\": \"scx=Linb\",\n  \"Script_Extensions=Linear_A\": \"scx=Lina\",\n  \"Script_Extensions=Linear_B\": \"scx=Linb\",\n  \"Script_Extensions=Lisu\": \"scx=Lisu\",\n  \"Script_Extensions=Lyci\": \"scx=Lyci\",\n  \"Script_Extensions=Lycian\": \"scx=Lyci\",\n  \"Script_Extensions=Lydi\": \"scx=Lydi\",\n  \"Script_Extensions=Lydian\": \"scx=Lydi\",\n  \"Script_Extensions=Mahajani\": \"scx=Mahj\",\n  \"Script_Extensions=Mahj\": \"scx=Mahj\",\n  \"Script_Extensions=Maka\": \"sc=Maka\",\n  \"Script_Extensions=Makasar\": \"sc=Maka\",\n  \"Script_Extensions=Malayalam\": \"scx=Mlym\",\n  \"Script_Extensions=Mand\": \"scx=Mand\",\n  \"Script_Extensions=Mandaic\": \"scx=Mand\",\n  \"Script_Extensions=Mani\": \"scx=Mani\",\n  \"Script_Extensions=Manichaean\": \"scx=Mani\",\n  \"Script_Extensions=Marc\": \"sc=Marc\",\n  \"Script_Extensions=Marchen\": \"sc=Marc\",\n  \"Script_Extensions=Masaram_Gondi\": \"scx=Gonm\",\n  \"Script_Extensions=Medefaidrin\": \"sc=Medf\",\n  \"Script_Extensions=Medf\": \"sc=Medf\",\n  \"Script_Extensions=Meetei_Mayek\": \"sc=Mtei\",\n  \"Script_Extensions=Mend\": \"sc=Mend\",\n  \"Script_Extensions=Mende_Kikakui\": \"sc=Mend\",\n  \"Script_Extensions=Merc\": \"sc=Merc\",\n  \"Script_Extensions=Mero\": \"scx=Mero\",\n  \"Script_Extensions=Meroitic_Cursive\": \"sc=Merc\",\n  \"Script_Extensions=Meroitic_Hieroglyphs\": \"scx=Mero\",\n  \"Script_Extensions=Miao\": \"sc=Plrd\",\n  \"Script_Extensions=Mlym\": \"scx=Mlym\",\n  \"Script_Extensions=Modi\": \"scx=Modi\",\n  \"Script_Extensions=Mong\": \"scx=Mong\",\n  \"Script_Extensions=Mongolian\": \"scx=Mong\",\n  \"Script_Extensions=Mro\": \"sc=Mroo\",\n  \"Script_Extensions=Mroo\": \"sc=Mroo\",\n  \"Script_Extensions=Mtei\": \"sc=Mtei\",\n  \"Script_Extensions=Mult\": \"scx=Mult\",\n  \"Script_Extensions=Multani\": \"scx=Mult\",\n  \"Script_Extensions=Myanmar\": \"scx=Mymr\",\n  \"Script_Extensions=Mymr\": \"scx=Mymr\",\n  \"Script_Extensions=Nabataean\": \"sc=Nbat\",\n  \"Script_Extensions=Nag_Mundari\": \"sc=Nagm\",\n  \"Script_Extensions=Nagm\": \"sc=Nagm\",\n  \"Script_Extensions=Nand\": \"scx=Nand\",\n  \"Script_Extensions=Nandinagari\": \"scx=Nand\",\n  \"Script_Extensions=Narb\": \"sc=Narb\",\n  \"Script_Extensions=Nbat\": \"sc=Nbat\",\n  \"Script_Extensions=New_Tai_Lue\": \"sc=Talu\",\n  \"Script_Extensions=Newa\": \"scx=Newa\",\n  \"Script_Extensions=Nko\": \"scx=Nkoo\",\n  \"Script_Extensions=Nkoo\": \"scx=Nkoo\",\n  \"Script_Extensions=Nshu\": \"sc=Nshu\",\n  \"Script_Extensions=Nushu\": \"sc=Nshu\",\n  \"Script_Extensions=Nyiakeng_Puachue_Hmong\": \"sc=Hmnp\",\n  \"Script_Extensions=Ogam\": \"sc=Ogam\",\n  \"Script_Extensions=Ogham\": \"sc=Ogam\",\n  \"Script_Extensions=Ol_Chiki\": \"sc=Olck\",\n  \"Script_Extensions=Ol_Onal\": \"scx=Onao\",\n  \"Script_Extensions=Olck\": \"sc=Olck\",\n  \"Script_Extensions=Old_Hungarian\": \"scx=Hung\",\n  \"Script_Extensions=Old_Italic\": \"sc=Ital\",\n  \"Script_Extensions=Old_North_Arabian\": \"sc=Narb\",\n  \"Script_Extensions=Old_Permic\": \"scx=Perm\",\n  \"Script_Extensions=Old_Persian\": \"sc=Xpeo\",\n  \"Script_Extensions=Old_Sogdian\": \"sc=Sogo\",\n  \"Script_Extensions=Old_South_Arabian\": \"sc=Sarb\",\n  \"Script_Extensions=Old_Turkic\": \"scx=Orkh\",\n  \"Script_Extensions=Old_Uyghur\": \"scx=Ougr\",\n  \"Script_Extensions=Onao\": \"scx=Onao\",\n  \"Script_Extensions=Oriya\": \"scx=Orya\",\n  \"Script_Extensions=Orkh\": \"scx=Orkh\",\n  \"Script_Extensions=Orya\": \"scx=Orya\",\n  \"Script_Extensions=Osage\": \"scx=Osge\",\n  \"Script_Extensions=Osge\": \"scx=Osge\",\n  \"Script_Extensions=Osma\": \"sc=Osma\",\n  \"Script_Extensions=Osmanya\": \"sc=Osma\",\n  \"Script_Extensions=Ougr\": \"scx=Ougr\",\n  \"Script_Extensions=Pahawh_Hmong\": \"sc=Hmng\",\n  \"Script_Extensions=Palm\": \"sc=Palm\",\n  \"Script_Extensions=Palmyrene\": \"sc=Palm\",\n  \"Script_Extensions=Pau_Cin_Hau\": \"sc=Pauc\",\n  \"Script_Extensions=Pauc\": \"sc=Pauc\",\n  \"Script_Extensions=Perm\": \"scx=Perm\",\n  \"Script_Extensions=Phag\": \"scx=Phag\",\n  \"Script_Extensions=Phags_Pa\": \"scx=Phag\",\n  \"Script_Extensions=Phli\": \"sc=Phli\",\n  \"Script_Extensions=Phlp\": \"scx=Phlp\",\n  \"Script_Extensions=Phnx\": \"sc=Phnx\",\n  \"Script_Extensions=Phoenician\": \"sc=Phnx\",\n  \"Script_Extensions=Plrd\": \"sc=Plrd\",\n  \"Script_Extensions=Prti\": \"sc=Prti\",\n  \"Script_Extensions=Psalter_Pahlavi\": \"scx=Phlp\",\n  \"Script_Extensions=Qaac\": \"scx=Copt\",\n  \"Script_Extensions=Qaai\": \"scx=Zinh\",\n  \"Script_Extensions=Rejang\": \"sc=Rjng\",\n  \"Script_Extensions=Rjng\": \"sc=Rjng\",\n  \"Script_Extensions=Rohg\": \"scx=Rohg\",\n  \"Script_Extensions=Runic\": \"scx=Runr\",\n  \"Script_Extensions=Runr\": \"scx=Runr\",\n  \"Script_Extensions=Samaritan\": \"scx=Samr\",\n  \"Script_Extensions=Samr\": \"scx=Samr\",\n  \"Script_Extensions=Sarb\": \"sc=Sarb\",\n  \"Script_Extensions=Saur\": \"sc=Saur\",\n  \"Script_Extensions=Saurashtra\": \"sc=Saur\",\n  \"Script_Extensions=Sgnw\": \"sc=Sgnw\",\n  \"Script_Extensions=Sharada\": \"scx=Shrd\",\n  \"Script_Extensions=Shavian\": \"scx=Shaw\",\n  \"Script_Extensions=Shaw\": \"scx=Shaw\",\n  \"Script_Extensions=Shrd\": \"scx=Shrd\",\n  \"Script_Extensions=Sidd\": \"sc=Sidd\",\n  \"Script_Extensions=Siddham\": \"sc=Sidd\",\n  \"Script_Extensions=Sidetic\": \"sc=Sidt\",\n  \"Script_Extensions=Sidt\": \"sc=Sidt\",\n  \"Script_Extensions=SignWriting\": \"sc=Sgnw\",\n  \"Script_Extensions=Sind\": \"scx=Sind\",\n  \"Script_Extensions=Sinh\": \"scx=Sinh\",\n  \"Script_Extensions=Sinhala\": \"scx=Sinh\",\n  \"Script_Extensions=Sogd\": \"scx=Sogd\",\n  \"Script_Extensions=Sogdian\": \"scx=Sogd\",\n  \"Script_Extensions=Sogo\": \"sc=Sogo\",\n  \"Script_Extensions=Sora\": \"sc=Sora\",\n  \"Script_Extensions=Sora_Sompeng\": \"sc=Sora\",\n  \"Script_Extensions=Soyo\": \"sc=Soyo\",\n  \"Script_Extensions=Soyombo\": \"sc=Soyo\",\n  \"Script_Extensions=Sund\": \"sc=Sund\",\n  \"Script_Extensions=Sundanese\": \"sc=Sund\",\n  \"Script_Extensions=Sunu\": \"scx=Sunu\",\n  \"Script_Extensions=Sunuwar\": \"scx=Sunu\",\n  \"Script_Extensions=Sylo\": \"scx=Sylo\",\n  \"Script_Extensions=Syloti_Nagri\": \"scx=Sylo\",\n  \"Script_Extensions=Syrc\": \"scx=Syrc\",\n  \"Script_Extensions=Syriac\": \"scx=Syrc\",\n  \"Script_Extensions=Tagalog\": \"scx=Tglg\",\n  \"Script_Extensions=Tagb\": \"scx=Tagb\",\n  \"Script_Extensions=Tagbanwa\": \"scx=Tagb\",\n  \"Script_Extensions=Tai_Le\": \"scx=Tale\",\n  \"Script_Extensions=Tai_Tham\": \"sc=Lana\",\n  \"Script_Extensions=Tai_Viet\": \"sc=Tavt\",\n  \"Script_Extensions=Tai_Yo\": \"sc=Tayo\",\n  \"Script_Extensions=Takr\": \"scx=Takr\",\n  \"Script_Extensions=Takri\": \"scx=Takr\",\n  \"Script_Extensions=Tale\": \"scx=Tale\",\n  \"Script_Extensions=Talu\": \"sc=Talu\",\n  \"Script_Extensions=Tamil\": \"scx=Taml\",\n  \"Script_Extensions=Taml\": \"scx=Taml\",\n  \"Script_Extensions=Tang\": \"scx=Tang\",\n  \"Script_Extensions=Tangsa\": \"sc=Tnsa\",\n  \"Script_Extensions=Tangut\": \"scx=Tang\",\n  \"Script_Extensions=Tavt\": \"sc=Tavt\",\n  \"Script_Extensions=Tayo\": \"sc=Tayo\",\n  \"Script_Extensions=Telu\": \"scx=Telu\",\n  \"Script_Extensions=Telugu\": \"scx=Telu\",\n  \"Script_Extensions=Tfng\": \"scx=Tfng\",\n  \"Script_Extensions=Tglg\": \"scx=Tglg\",\n  \"Script_Extensions=Thaa\": \"scx=Thaa\",\n  \"Script_Extensions=Thaana\": \"scx=Thaa\",\n  \"Script_Extensions=Thai\": \"scx=Thai\",\n  \"Script_Extensions=Tibetan\": \"scx=Tibt\",\n  \"Script_Extensions=Tibt\": \"scx=Tibt\",\n  \"Script_Extensions=Tifinagh\": \"scx=Tfng\",\n  \"Script_Extensions=Tirh\": \"scx=Tirh\",\n  \"Script_Extensions=Tirhuta\": \"scx=Tirh\",\n  \"Script_Extensions=Tnsa\": \"sc=Tnsa\",\n  \"Script_Extensions=Todhri\": \"scx=Todr\",\n  \"Script_Extensions=Todr\": \"scx=Todr\",\n  \"Script_Extensions=Tolong_Siki\": \"sc=Tols\",\n  \"Script_Extensions=Tols\": \"sc=Tols\",\n  \"Script_Extensions=Toto\": \"scx=Toto\",\n  \"Script_Extensions=Tulu_Tigalari\": \"scx=Tutg\",\n  \"Script_Extensions=Tutg\": \"scx=Tutg\",\n  \"Script_Extensions=Ugar\": \"sc=Ugar\",\n  \"Script_Extensions=Ugaritic\": \"sc=Ugar\",\n  \"Script_Extensions=Unknown\": \"sc=Zzzz\",\n  \"Script_Extensions=Vai\": \"sc=Vaii\",\n  \"Script_Extensions=Vaii\": \"sc=Vaii\",\n  \"Script_Extensions=Vith\": \"sc=Vith\",\n  \"Script_Extensions=Vithkuqi\": \"sc=Vith\",\n  \"Script_Extensions=Wancho\": \"sc=Wcho\",\n  \"Script_Extensions=Wara\": \"sc=Wara\",\n  \"Script_Extensions=Warang_Citi\": \"sc=Wara\",\n  \"Script_Extensions=Wcho\": \"sc=Wcho\",\n  \"Script_Extensions=Xpeo\": \"sc=Xpeo\",\n  \"Script_Extensions=Xsux\": \"sc=Xsux\",\n  \"Script_Extensions=Yezi\": \"scx=Yezi\",\n  \"Script_Extensions=Yezidi\": \"scx=Yezi\",\n  \"Script_Extensions=Yi\": \"scx=Yiii\",\n  \"Script_Extensions=Yiii\": \"scx=Yiii\",\n  \"Script_Extensions=Zanabazar_Square\": \"sc=Zanb\",\n  \"Script_Extensions=Zanb\": \"sc=Zanb\",\n  \"Script_Extensions=Zinh\": \"scx=Zinh\",\n  \"Script_Extensions=Zyyy\": \"scx=Zyyy\",\n  \"Script_Extensions=Zzzz\": \"sc=Zzzz\",\n  \"Sentence_Terminal\": \"STerm\",\n  \"Separator\": \"Z\",\n  \"Sk\": \"Sk\",\n  \"Sm\": \"Sm\",\n  \"So\": \"So\",\n  \"Soft_Dotted\": \"SD\",\n  \"Space_Separator\": \"Zs\",\n  \"Spacing_Mark\": \"Mc\",\n  \"Surrogate\": \"Cs\",\n  \"Symbol\": \"S\",\n  \"Term\": \"Term\",\n  \"Terminal_Punctuation\": \"Term\",\n  \"Titlecase_Letter\": \"Lt\",\n  \"UIdeo\": \"UIdeo\",\n  \"Unassigned\": \"Cn\",\n  \"Unified_Ideograph\": \"UIdeo\",\n  \"Upper\": \"Upper\",\n  \"Uppercase\": \"Upper\",\n  \"Uppercase_Letter\": \"Lu\",\n  \"VS\": \"VS\",\n  \"Variation_Selector\": \"VS\",\n  \"WSpace\": \"WSpace\",\n  \"White_Space\": \"WSpace\",\n  \"XIDC\": \"XIDC\",\n  \"XIDS\": \"XIDS\",\n  \"XID_Continue\": \"XIDC\",\n  \"XID_Start\": \"XIDS\",\n  \"Z\": \"Z\",\n  \"Zl\": \"Zl\",\n  \"Zp\": \"Zp\",\n  \"Zs\": \"Zs\",\n  \"cntrl\": \"Cc\",\n  \"digit\": \"Nd\",\n  \"gc=C\": \"C\",\n  \"gc=Cased_Letter\": \"LC\",\n  \"gc=Cc\": \"Cc\",\n  \"gc=Cf\": \"Cf\",\n  \"gc=Close_Punctuation\": \"Pe\",\n  \"gc=Cn\": \"Cn\",\n  \"gc=Co\": \"Co\",\n  \"gc=Combining_Mark\": \"M\",\n  \"gc=Connector_Punctuation\": \"Pc\",\n  \"gc=Control\": \"Cc\",\n  \"gc=Cs\": \"Cs\",\n  \"gc=Currency_Symbol\": \"Sc\",\n  \"gc=Dash_Punctuation\": \"Pd\",\n  \"gc=Decimal_Number\": \"Nd\",\n  \"gc=Enclosing_Mark\": \"Me\",\n  \"gc=Final_Punctuation\": \"Pf\",\n  \"gc=Format\": \"Cf\",\n  \"gc=Initial_Punctuation\": \"Pi\",\n  \"gc=L\": \"L\",\n  \"gc=LC\": \"LC\",\n  \"gc=Letter\": \"L\",\n  \"gc=Letter_Number\": \"Nl\",\n  \"gc=Line_Separator\": \"Zl\",\n  \"gc=Ll\": \"Ll\",\n  \"gc=Lm\": \"Lm\",\n  \"gc=Lo\": \"Lo\",\n  \"gc=Lowercase_Letter\": \"Ll\",\n  \"gc=Lt\": \"Lt\",\n  \"gc=Lu\": \"Lu\",\n  \"gc=M\": \"M\",\n  \"gc=Mark\": \"M\",\n  \"gc=Math_Symbol\": \"Sm\",\n  \"gc=Mc\": \"Mc\",\n  \"gc=Me\": \"Me\",\n  \"gc=Mn\": \"Mn\",\n  \"gc=Modifier_Letter\": \"Lm\",\n  \"gc=Modifier_Symbol\": \"Sk\",\n  \"gc=N\": \"N\",\n  \"gc=Nd\": \"Nd\",\n  \"gc=Nl\": \"Nl\",\n  \"gc=No\": \"No\",\n  \"gc=Nonspacing_Mark\": \"Mn\",\n  \"gc=Number\": \"N\",\n  \"gc=Open_Punctuation\": \"Ps\",\n  \"gc=Other\": \"C\",\n  \"gc=Other_Letter\": \"Lo\",\n  \"gc=Other_Number\": \"No\",\n  \"gc=Other_Punctuation\": \"Po\",\n  \"gc=Other_Symbol\": \"So\",\n  \"gc=P\": \"P\",\n  \"gc=Paragraph_Separator\": \"Zp\",\n  \"gc=Pc\": \"Pc\",\n  \"gc=Pd\": \"Pd\",\n  \"gc=Pe\": \"Pe\",\n  \"gc=Pf\": \"Pf\",\n  \"gc=Pi\": \"Pi\",\n  \"gc=Po\": \"Po\",\n  \"gc=Private_Use\": \"Co\",\n  \"gc=Ps\": \"Ps\",\n  \"gc=Punctuation\": \"P\",\n  \"gc=S\": \"S\",\n  \"gc=Sc\": \"Sc\",\n  \"gc=Separator\": \"Z\",\n  \"gc=Sk\": \"Sk\",\n  \"gc=Sm\": \"Sm\",\n  \"gc=So\": \"So\",\n  \"gc=Space_Separator\": \"Zs\",\n  \"gc=Spacing_Mark\": \"Mc\",\n  \"gc=Surrogate\": \"Cs\",\n  \"gc=Symbol\": \"S\",\n  \"gc=Titlecase_Letter\": \"Lt\",\n  \"gc=Unassigned\": \"Cn\",\n  \"gc=Uppercase_Letter\": \"Lu\",\n  \"gc=Z\": \"Z\",\n  \"gc=Zl\": \"Zl\",\n  \"gc=Zp\": \"Zp\",\n  \"gc=Zs\": \"Zs\",\n  \"gc=cntrl\": \"Cc\",\n  \"gc=digit\": \"Nd\",\n  \"gc=punct\": \"P\",\n  \"punct\": \"P\",\n  \"sc=Adlam\": \"sc=Adlm\",\n  \"sc=Adlm\": \"sc=Adlm\",\n  \"sc=Aghb\": \"sc=Aghb\",\n  \"sc=Ahom\": \"sc=Ahom\",\n  \"sc=Anatolian_Hieroglyphs\": \"sc=Hluw\",\n  \"sc=Arab\": \"sc=Arab\",\n  \"sc=Arabic\": \"sc=Arab\",\n  \"sc=Armenian\": \"sc=Armn\",\n  \"sc=Armi\": \"sc=Armi\",\n  \"sc=Armn\": \"sc=Armn\",\n  \"sc=Avestan\": \"sc=Avst\",\n  \"sc=Avst\": \"sc=Avst\",\n  \"sc=Bali\": \"sc=Bali\",\n  \"sc=Balinese\": \"sc=Bali\",\n  \"sc=Bamu\": \"sc=Bamu\",\n  \"sc=Bamum\": \"sc=Bamu\",\n  \"sc=Bass\": \"sc=Bass\",\n  \"sc=Bassa_Vah\": \"sc=Bass\",\n  \"sc=Batak\": \"sc=Batk\",\n  \"sc=Batk\": \"sc=Batk\",\n  \"sc=Beng\": \"sc=Beng\",\n  \"sc=Bengali\": \"sc=Beng\",\n  \"sc=Berf\": \"sc=Berf\",\n  \"sc=Beria_Erfe\": \"sc=Berf\",\n  \"sc=Bhaiksuki\": \"sc=Bhks\",\n  \"sc=Bhks\": \"sc=Bhks\",\n  \"sc=Bopo\": \"sc=Bopo\",\n  \"sc=Bopomofo\": \"sc=Bopo\",\n  \"sc=Brah\": \"sc=Brah\",\n  \"sc=Brahmi\": \"sc=Brah\",\n  \"sc=Brai\": \"sc=Brai\",\n  \"sc=Braille\": \"sc=Brai\",\n  \"sc=Bugi\": \"sc=Bugi\",\n  \"sc=Buginese\": \"sc=Bugi\",\n  \"sc=Buhd\": \"sc=Buhd\",\n  \"sc=Buhid\": \"sc=Buhd\",\n  \"sc=Cakm\": \"sc=Cakm\",\n  \"sc=Canadian_Aboriginal\": \"sc=Cans\",\n  \"sc=Cans\": \"sc=Cans\",\n  \"sc=Cari\": \"sc=Cari\",\n  \"sc=Carian\": \"sc=Cari\",\n  \"sc=Caucasian_Albanian\": \"sc=Aghb\",\n  \"sc=Chakma\": \"sc=Cakm\",\n  \"sc=Cham\": \"sc=Cham\",\n  \"sc=Cher\": \"sc=Cher\",\n  \"sc=Cherokee\": \"sc=Cher\",\n  \"sc=Chorasmian\": \"sc=Chrs\",\n  \"sc=Chrs\": \"sc=Chrs\",\n  \"sc=Common\": \"sc=Zyyy\",\n  \"sc=Copt\": \"sc=Copt\",\n  \"sc=Coptic\": \"sc=Copt\",\n  \"sc=Cpmn\": \"sc=Cpmn\",\n  \"sc=Cprt\": \"sc=Cprt\",\n  \"sc=Cuneiform\": \"sc=Xsux\",\n  \"sc=Cypriot\": \"sc=Cprt\",\n  \"sc=Cypro_Minoan\": \"sc=Cpmn\",\n  \"sc=Cyrillic\": \"sc=Cyrl\",\n  \"sc=Cyrl\": \"sc=Cyrl\",\n  \"sc=Deseret\": \"sc=Dsrt\",\n  \"sc=Deva\": \"sc=Deva\",\n  \"sc=Devanagari\": \"sc=Deva\",\n  \"sc=Diak\": \"sc=Diak\",\n  \"sc=Dives_Akuru\": \"sc=Diak\",\n  \"sc=Dogr\": \"sc=Dogr\",\n  \"sc=Dogra\": \"sc=Dogr\",\n  \"sc=Dsrt\": \"sc=Dsrt\",\n  \"sc=Dupl\": \"sc=Dupl\",\n  \"sc=Duployan\": \"sc=Dupl\",\n  \"sc=Egyp\": \"sc=Egyp\",\n  \"sc=Egyptian_Hieroglyphs\": \"sc=Egyp\",\n  \"sc=Elba\": \"sc=Elba\",\n  \"sc=Elbasan\": \"sc=Elba\",\n  \"sc=Elym\": \"sc=Elym\",\n  \"sc=Elymaic\": \"sc=Elym\",\n  \"sc=Ethi\": \"sc=Ethi\",\n  \"sc=Ethiopic\": \"sc=Ethi\",\n  \"sc=Gara\": \"sc=Gara\",\n  \"sc=Garay\": \"sc=Gara\",\n  \"sc=Geor\": \"sc=Geor\",\n  \"sc=Georgian\": \"sc=Geor\",\n  \"sc=Glag\": \"sc=Glag\",\n  \"sc=Glagolitic\": \"sc=Glag\",\n  \"sc=Gong\": \"sc=Gong\",\n  \"sc=Gonm\": \"sc=Gonm\",\n  \"sc=Goth\": \"sc=Goth\",\n  \"sc=Gothic\": \"sc=Goth\",\n  \"sc=Gran\": \"sc=Gran\",\n  \"sc=Grantha\": \"sc=Gran\",\n  \"sc=Greek\": \"sc=Grek\",\n  \"sc=Grek\": \"sc=Grek\",\n  \"sc=Gujarati\": \"sc=Gujr\",\n  \"sc=Gujr\": \"sc=Gujr\",\n  \"sc=Gukh\": \"sc=Gukh\",\n  \"sc=Gunjala_Gondi\": \"sc=Gong\",\n  \"sc=Gurmukhi\": \"sc=Guru\",\n  \"sc=Guru\": \"sc=Guru\",\n  \"sc=Gurung_Khema\": \"sc=Gukh\",\n  \"sc=Han\": \"sc=Hani\",\n  \"sc=Hang\": \"sc=Hang\",\n  \"sc=Hangul\": \"sc=Hang\",\n  \"sc=Hani\": \"sc=Hani\",\n  \"sc=Hanifi_Rohingya\": \"sc=Rohg\",\n  \"sc=Hano\": \"sc=Hano\",\n  \"sc=Hanunoo\": \"sc=Hano\",\n  \"sc=Hatr\": \"sc=Hatr\",\n  \"sc=Hatran\": \"sc=Hatr\",\n  \"sc=Hebr\": \"sc=Hebr\",\n  \"sc=Hebrew\": \"sc=Hebr\",\n  \"sc=Hira\": \"sc=Hira\",\n  \"sc=Hiragana\": \"sc=Hira\",\n  \"sc=Hluw\": \"sc=Hluw\",\n  \"sc=Hmng\": \"sc=Hmng\",\n  \"sc=Hmnp\": \"sc=Hmnp\",\n  \"sc=Hung\": \"sc=Hung\",\n  \"sc=Imperial_Aramaic\": \"sc=Armi\",\n  \"sc=Inherited\": \"sc=Zinh\",\n  \"sc=Inscriptional_Pahlavi\": \"sc=Phli\",\n  \"sc=Inscriptional_Parthian\": \"sc=Prti\",\n  \"sc=Ital\": \"sc=Ital\",\n  \"sc=Java\": \"sc=Java\",\n  \"sc=Javanese\": \"sc=Java\",\n  \"sc=Kaithi\": \"sc=Kthi\",\n  \"sc=Kali\": \"sc=Kali\",\n  \"sc=Kana\": \"sc=Kana\",\n  \"sc=Kannada\": \"sc=Knda\",\n  \"sc=Katakana\": \"sc=Kana\",\n  \"sc=Kawi\": \"sc=Kawi\",\n  \"sc=Kayah_Li\": \"sc=Kali\",\n  \"sc=Khar\": \"sc=Khar\",\n  \"sc=Kharoshthi\": \"sc=Khar\",\n  \"sc=Khitan_Small_Script\": \"sc=Kits\",\n  \"sc=Khmer\": \"sc=Khmr\",\n  \"sc=Khmr\": \"sc=Khmr\",\n  \"sc=Khoj\": \"sc=Khoj\",\n  \"sc=Khojki\": \"sc=Khoj\",\n  \"sc=Khudawadi\": \"sc=Sind\",\n  \"sc=Kirat_Rai\": \"sc=Krai\",\n  \"sc=Kits\": \"sc=Kits\",\n  \"sc=Knda\": \"sc=Knda\",\n  \"sc=Krai\": \"sc=Krai\",\n  \"sc=Kthi\": \"sc=Kthi\",\n  \"sc=Lana\": \"sc=Lana\",\n  \"sc=Lao\": \"sc=Laoo\",\n  \"sc=Laoo\": \"sc=Laoo\",\n  \"sc=Latin\": \"sc=Latn\",\n  \"sc=Latn\": \"sc=Latn\",\n  \"sc=Lepc\": \"sc=Lepc\",\n  \"sc=Lepcha\": \"sc=Lepc\",\n  \"sc=Limb\": \"sc=Limb\",\n  \"sc=Limbu\": \"sc=Limb\",\n  \"sc=Lina\": \"sc=Lina\",\n  \"sc=Linb\": \"sc=Linb\",\n  \"sc=Linear_A\": \"sc=Lina\",\n  \"sc=Linear_B\": \"sc=Linb\",\n  \"sc=Lisu\": \"sc=Lisu\",\n  \"sc=Lyci\": \"sc=Lyci\",\n  \"sc=Lycian\": \"sc=Lyci\",\n  \"sc=Lydi\": \"sc=Lydi\",\n  \"sc=Lydian\": \"sc=Lydi\",\n  \"sc=Mahajani\": \"sc=Mahj\",\n  \"sc=Mahj\": \"sc=Mahj\",\n  \"sc=Maka\": \"sc=Maka\",\n  \"sc=Makasar\": \"sc=Maka\",\n  \"sc=Malayalam\": \"sc=Mlym\",\n  \"sc=Mand\": \"sc=Mand\",\n  \"sc=Mandaic\": \"sc=Mand\",\n  \"sc=Mani\": \"sc=Mani\",\n  \"sc=Manichaean\": \"sc=Mani\",\n  \"sc=Marc\": \"sc=Marc\",\n  \"sc=Marchen\": \"sc=Marc\",\n  \"sc=Masaram_Gondi\": \"sc=Gonm\",\n  \"sc=Medefaidrin\": \"sc=Medf\",\n  \"sc=Medf\": \"sc=Medf\",\n  \"sc=Meetei_Mayek\": \"sc=Mtei\",\n  \"sc=Mend\": \"sc=Mend\",\n  \"sc=Mende_Kikakui\": \"sc=Mend\",\n  \"sc=Merc\": \"sc=Merc\",\n  \"sc=Mero\": \"sc=Mero\",\n  \"sc=Meroitic_Cursive\": \"sc=Merc\",\n  \"sc=Meroitic_Hieroglyphs\": \"sc=Mero\",\n  \"sc=Miao\": \"sc=Plrd\",\n  \"sc=Mlym\": \"sc=Mlym\",\n  \"sc=Modi\": \"sc=Modi\",\n  \"sc=Mong\": \"sc=Mong\",\n  \"sc=Mongolian\": \"sc=Mong\",\n  \"sc=Mro\": \"sc=Mroo\",\n  \"sc=Mroo\": \"sc=Mroo\",\n  \"sc=Mtei\": \"sc=Mtei\",\n  \"sc=Mult\": \"sc=Mult\",\n  \"sc=Multani\": \"sc=Mult\",\n  \"sc=Myanmar\": \"sc=Mymr\",\n  \"sc=Mymr\": \"sc=Mymr\",\n  \"sc=Nabataean\": \"sc=Nbat\",\n  \"sc=Nag_Mundari\": \"sc=Nagm\",\n  \"sc=Nagm\": \"sc=Nagm\",\n  \"sc=Nand\": \"sc=Nand\",\n  \"sc=Nandinagari\": \"sc=Nand\",\n  \"sc=Narb\": \"sc=Narb\",\n  \"sc=Nbat\": \"sc=Nbat\",\n  \"sc=New_Tai_Lue\": \"sc=Talu\",\n  \"sc=Newa\": \"sc=Newa\",\n  \"sc=Nko\": \"sc=Nkoo\",\n  \"sc=Nkoo\": \"sc=Nkoo\",\n  \"sc=Nshu\": \"sc=Nshu\",\n  \"sc=Nushu\": \"sc=Nshu\",\n  \"sc=Nyiakeng_Puachue_Hmong\": \"sc=Hmnp\",\n  \"sc=Ogam\": \"sc=Ogam\",\n  \"sc=Ogham\": \"sc=Ogam\",\n  \"sc=Ol_Chiki\": \"sc=Olck\",\n  \"sc=Ol_Onal\": \"sc=Onao\",\n  \"sc=Olck\": \"sc=Olck\",\n  \"sc=Old_Hungarian\": \"sc=Hung\",\n  \"sc=Old_Italic\": \"sc=Ital\",\n  \"sc=Old_North_Arabian\": \"sc=Narb\",\n  \"sc=Old_Permic\": \"sc=Perm\",\n  \"sc=Old_Persian\": \"sc=Xpeo\",\n  \"sc=Old_Sogdian\": \"sc=Sogo\",\n  \"sc=Old_South_Arabian\": \"sc=Sarb\",\n  \"sc=Old_Turkic\": \"sc=Orkh\",\n  \"sc=Old_Uyghur\": \"sc=Ougr\",\n  \"sc=Onao\": \"sc=Onao\",\n  \"sc=Oriya\": \"sc=Orya\",\n  \"sc=Orkh\": \"sc=Orkh\",\n  \"sc=Orya\": \"sc=Orya\",\n  \"sc=Osage\": \"sc=Osge\",\n  \"sc=Osge\": \"sc=Osge\",\n  \"sc=Osma\": \"sc=Osma\",\n  \"sc=Osmanya\": \"sc=Osma\",\n  \"sc=Ougr\": \"sc=Ougr\",\n  \"sc=Pahawh_Hmong\": \"sc=Hmng\",\n  \"sc=Palm\": \"sc=Palm\",\n  \"sc=Palmyrene\": \"sc=Palm\",\n  \"sc=Pau_Cin_Hau\": \"sc=Pauc\",\n  \"sc=Pauc\": \"sc=Pauc\",\n  \"sc=Perm\": \"sc=Perm\",\n  \"sc=Phag\": \"sc=Phag\",\n  \"sc=Phags_Pa\": \"sc=Phag\",\n  \"sc=Phli\": \"sc=Phli\",\n  \"sc=Phlp\": \"sc=Phlp\",\n  \"sc=Phnx\": \"sc=Phnx\",\n  \"sc=Phoenician\": \"sc=Phnx\",\n  \"sc=Plrd\": \"sc=Plrd\",\n  \"sc=Prti\": \"sc=Prti\",\n  \"sc=Psalter_Pahlavi\": \"sc=Phlp\",\n  \"sc=Qaac\": \"sc=Copt\",\n  \"sc=Qaai\": \"sc=Zinh\",\n  \"sc=Rejang\": \"sc=Rjng\",\n  \"sc=Rjng\": \"sc=Rjng\",\n  \"sc=Rohg\": \"sc=Rohg\",\n  \"sc=Runic\": \"sc=Runr\",\n  \"sc=Runr\": \"sc=Runr\",\n  \"sc=Samaritan\": \"sc=Samr\",\n  \"sc=Samr\": \"sc=Samr\",\n  \"sc=Sarb\": \"sc=Sarb\",\n  \"sc=Saur\": \"sc=Saur\",\n  \"sc=Saurashtra\": \"sc=Saur\",\n  \"sc=Sgnw\": \"sc=Sgnw\",\n  \"sc=Sharada\": \"sc=Shrd\",\n  \"sc=Shavian\": \"sc=Shaw\",\n  \"sc=Shaw\": \"sc=Shaw\",\n  \"sc=Shrd\": \"sc=Shrd\",\n  \"sc=Sidd\": \"sc=Sidd\",\n  \"sc=Siddham\": \"sc=Sidd\",\n  \"sc=Sidetic\": \"sc=Sidt\",\n  \"sc=Sidt\": \"sc=Sidt\",\n  \"sc=SignWriting\": \"sc=Sgnw\",\n  \"sc=Sind\": \"sc=Sind\",\n  \"sc=Sinh\": \"sc=Sinh\",\n  \"sc=Sinhala\": \"sc=Sinh\",\n  \"sc=Sogd\": \"sc=Sogd\",\n  \"sc=Sogdian\": \"sc=Sogd\",\n  \"sc=Sogo\": \"sc=Sogo\",\n  \"sc=Sora\": \"sc=Sora\",\n  \"sc=Sora_Sompeng\": \"sc=Sora\",\n  \"sc=Soyo\": \"sc=Soyo\",\n  \"sc=Soyombo\": \"sc=Soyo\",\n  \"sc=Sund\": \"sc=Sund\",\n  \"sc=Sundanese\": \"sc=Sund\",\n  \"sc=Sunu\": \"sc=Sunu\",\n  \"sc=Sunuwar\": \"sc=Sunu\",\n  \"sc=Sylo\": \"sc=Sylo\",\n  \"sc=Syloti_Nagri\": \"sc=Sylo\",\n  \"sc=Syrc\": \"sc=Syrc\",\n  \"sc=Syriac\": \"sc=Syrc\",\n  \"sc=Tagalog\": \"sc=Tglg\",\n  \"sc=Tagb\": \"sc=Tagb\",\n  \"sc=Tagbanwa\": \"sc=Tagb\",\n  \"sc=Tai_Le\": \"sc=Tale\",\n  \"sc=Tai_Tham\": \"sc=Lana\",\n  \"sc=Tai_Viet\": \"sc=Tavt\",\n  \"sc=Tai_Yo\": \"sc=Tayo\",\n  \"sc=Takr\": \"sc=Takr\",\n  \"sc=Takri\": \"sc=Takr\",\n  \"sc=Tale\": \"sc=Tale\",\n  \"sc=Talu\": \"sc=Talu\",\n  \"sc=Tamil\": \"sc=Taml\",\n  \"sc=Taml\": \"sc=Taml\",\n  \"sc=Tang\": \"sc=Tang\",\n  \"sc=Tangsa\": \"sc=Tnsa\",\n  \"sc=Tangut\": \"sc=Tang\",\n  \"sc=Tavt\": \"sc=Tavt\",\n  \"sc=Tayo\": \"sc=Tayo\",\n  \"sc=Telu\": \"sc=Telu\",\n  \"sc=Telugu\": \"sc=Telu\",\n  \"sc=Tfng\": \"sc=Tfng\",\n  \"sc=Tglg\": \"sc=Tglg\",\n  \"sc=Thaa\": \"sc=Thaa\",\n  \"sc=Thaana\": \"sc=Thaa\",\n  \"sc=Thai\": \"sc=Thai\",\n  \"sc=Tibetan\": \"sc=Tibt\",\n  \"sc=Tibt\": \"sc=Tibt\",\n  \"sc=Tifinagh\": \"sc=Tfng\",\n  \"sc=Tirh\": \"sc=Tirh\",\n  \"sc=Tirhuta\": \"sc=Tirh\",\n  \"sc=Tnsa\": \"sc=Tnsa\",\n  \"sc=Todhri\": \"sc=Todr\",\n  \"sc=Todr\": \"sc=Todr\",\n  \"sc=Tolong_Siki\": \"sc=Tols\",\n  \"sc=Tols\": \"sc=Tols\",\n  \"sc=Toto\": \"sc=Toto\",\n  \"sc=Tulu_Tigalari\": \"sc=Tutg\",\n  \"sc=Tutg\": \"sc=Tutg\",\n  \"sc=Ugar\": \"sc=Ugar\",\n  \"sc=Ugaritic\": \"sc=Ugar\",\n  \"sc=Unknown\": \"sc=Zzzz\",\n  \"sc=Vai\": \"sc=Vaii\",\n  \"sc=Vaii\": \"sc=Vaii\",\n  \"sc=Vith\": \"sc=Vith\",\n  \"sc=Vithkuqi\": \"sc=Vith\",\n  \"sc=Wancho\": \"sc=Wcho\",\n  \"sc=Wara\": \"sc=Wara\",\n  \"sc=Warang_Citi\": \"sc=Wara\",\n  \"sc=Wcho\": \"sc=Wcho\",\n  \"sc=Xpeo\": \"sc=Xpeo\",\n  \"sc=Xsux\": \"sc=Xsux\",\n  \"sc=Yezi\": \"sc=Yezi\",\n  \"sc=Yezidi\": \"sc=Yezi\",\n  \"sc=Yi\": \"sc=Yiii\",\n  \"sc=Yiii\": \"sc=Yiii\",\n  \"sc=Zanabazar_Square\": \"sc=Zanb\",\n  \"sc=Zanb\": \"sc=Zanb\",\n  \"sc=Zinh\": \"sc=Zinh\",\n  \"sc=Zyyy\": \"sc=Zyyy\",\n  \"sc=Zzzz\": \"sc=Zzzz\",\n  \"scx=Adlam\": \"scx=Adlm\",\n  \"scx=Adlm\": \"scx=Adlm\",\n  \"scx=Aghb\": \"scx=Aghb\",\n  \"scx=Ahom\": \"sc=Ahom\",\n  \"scx=Anatolian_Hieroglyphs\": \"sc=Hluw\",\n  \"scx=Arab\": \"scx=Arab\",\n  \"scx=Arabic\": \"scx=Arab\",\n  \"scx=Armenian\": \"scx=Armn\",\n  \"scx=Armi\": \"sc=Armi\",\n  \"scx=Armn\": \"scx=Armn\",\n  \"scx=Avestan\": \"scx=Avst\",\n  \"scx=Avst\": \"scx=Avst\",\n  \"scx=Bali\": \"sc=Bali\",\n  \"scx=Balinese\": \"sc=Bali\",\n  \"scx=Bamu\": \"sc=Bamu\",\n  \"scx=Bamum\": \"sc=Bamu\",\n  \"scx=Bass\": \"sc=Bass\",\n  \"scx=Bassa_Vah\": \"sc=Bass\",\n  \"scx=Batak\": \"sc=Batk\",\n  \"scx=Batk\": \"sc=Batk\",\n  \"scx=Beng\": \"scx=Beng\",\n  \"scx=Bengali\": \"scx=Beng\",\n  \"scx=Berf\": \"sc=Berf\",\n  \"scx=Beria_Erfe\": \"sc=Berf\",\n  \"scx=Bhaiksuki\": \"sc=Bhks\",\n  \"scx=Bhks\": \"sc=Bhks\",\n  \"scx=Bopo\": \"scx=Bopo\",\n  \"scx=Bopomofo\": \"scx=Bopo\",\n  \"scx=Brah\": \"sc=Brah\",\n  \"scx=Brahmi\": \"sc=Brah\",\n  \"scx=Brai\": \"sc=Brai\",\n  \"scx=Braille\": \"sc=Brai\",\n  \"scx=Bugi\": \"scx=Bugi\",\n  \"scx=Buginese\": \"scx=Bugi\",\n  \"scx=Buhd\": \"scx=Buhd\",\n  \"scx=Buhid\": \"scx=Buhd\",\n  \"scx=Cakm\": \"scx=Cakm\",\n  \"scx=Canadian_Aboriginal\": \"sc=Cans\",\n  \"scx=Cans\": \"sc=Cans\",\n  \"scx=Cari\": \"scx=Cari\",\n  \"scx=Carian\": \"scx=Cari\",\n  \"scx=Caucasian_Albanian\": \"scx=Aghb\",\n  \"scx=Chakma\": \"scx=Cakm\",\n  \"scx=Cham\": \"sc=Cham\",\n  \"scx=Cher\": \"scx=Cher\",\n  \"scx=Cherokee\": \"scx=Cher\",\n  \"scx=Chorasmian\": \"sc=Chrs\",\n  \"scx=Chrs\": \"sc=Chrs\",\n  \"scx=Common\": \"scx=Zyyy\",\n  \"scx=Copt\": \"scx=Copt\",\n  \"scx=Coptic\": \"scx=Copt\",\n  \"scx=Cpmn\": \"scx=Cpmn\",\n  \"scx=Cprt\": \"scx=Cprt\",\n  \"scx=Cuneiform\": \"sc=Xsux\",\n  \"scx=Cypriot\": \"scx=Cprt\",\n  \"scx=Cypro_Minoan\": \"scx=Cpmn\",\n  \"scx=Cyrillic\": \"scx=Cyrl\",\n  \"scx=Cyrl\": \"scx=Cyrl\",\n  \"scx=Deseret\": \"sc=Dsrt\",\n  \"scx=Deva\": \"scx=Deva\",\n  \"scx=Devanagari\": \"scx=Deva\",\n  \"scx=Diak\": \"sc=Diak\",\n  \"scx=Dives_Akuru\": \"sc=Diak\",\n  \"scx=Dogr\": \"scx=Dogr\",\n  \"scx=Dogra\": \"scx=Dogr\",\n  \"scx=Dsrt\": \"sc=Dsrt\",\n  \"scx=Dupl\": \"scx=Dupl\",\n  \"scx=Duployan\": \"scx=Dupl\",\n  \"scx=Egyp\": \"sc=Egyp\",\n  \"scx=Egyptian_Hieroglyphs\": \"sc=Egyp\",\n  \"scx=Elba\": \"scx=Elba\",\n  \"scx=Elbasan\": \"scx=Elba\",\n  \"scx=Elym\": \"sc=Elym\",\n  \"scx=Elymaic\": \"sc=Elym\",\n  \"scx=Ethi\": \"scx=Ethi\",\n  \"scx=Ethiopic\": \"scx=Ethi\",\n  \"scx=Gara\": \"scx=Gara\",\n  \"scx=Garay\": \"scx=Gara\",\n  \"scx=Geor\": \"scx=Geor\",\n  \"scx=Georgian\": \"scx=Geor\",\n  \"scx=Glag\": \"scx=Glag\",\n  \"scx=Glagolitic\": \"scx=Glag\",\n  \"scx=Gong\": \"scx=Gong\",\n  \"scx=Gonm\": \"scx=Gonm\",\n  \"scx=Goth\": \"scx=Goth\",\n  \"scx=Gothic\": \"scx=Goth\",\n  \"scx=Gran\": \"scx=Gran\",\n  \"scx=Grantha\": \"scx=Gran\",\n  \"scx=Greek\": \"scx=Grek\",\n  \"scx=Grek\": \"scx=Grek\",\n  \"scx=Gujarati\": \"scx=Gujr\",\n  \"scx=Gujr\": \"scx=Gujr\",\n  \"scx=Gukh\": \"scx=Gukh\",\n  \"scx=Gunjala_Gondi\": \"scx=Gong\",\n  \"scx=Gurmukhi\": \"scx=Guru\",\n  \"scx=Guru\": \"scx=Guru\",\n  \"scx=Gurung_Khema\": \"scx=Gukh\",\n  \"scx=Han\": \"scx=Hani\",\n  \"scx=Hang\": \"scx=Hang\",\n  \"scx=Hangul\": \"scx=Hang\",\n  \"scx=Hani\": \"scx=Hani\",\n  \"scx=Hanifi_Rohingya\": \"scx=Rohg\",\n  \"scx=Hano\": \"scx=Hano\",\n  \"scx=Hanunoo\": \"scx=Hano\",\n  \"scx=Hatr\": \"sc=Hatr\",\n  \"scx=Hatran\": \"sc=Hatr\",\n  \"scx=Hebr\": \"scx=Hebr\",\n  \"scx=Hebrew\": \"scx=Hebr\",\n  \"scx=Hira\": \"scx=Hira\",\n  \"scx=Hiragana\": \"scx=Hira\",\n  \"scx=Hluw\": \"sc=Hluw\",\n  \"scx=Hmng\": \"sc=Hmng\",\n  \"scx=Hmnp\": \"sc=Hmnp\",\n  \"scx=Hung\": \"scx=Hung\",\n  \"scx=Imperial_Aramaic\": \"sc=Armi\",\n  \"scx=Inherited\": \"scx=Zinh\",\n  \"scx=Inscriptional_Pahlavi\": \"sc=Phli\",\n  \"scx=Inscriptional_Parthian\": \"sc=Prti\",\n  \"scx=Ital\": \"sc=Ital\",\n  \"scx=Java\": \"scx=Java\",\n  \"scx=Javanese\": \"scx=Java\",\n  \"scx=Kaithi\": \"scx=Kthi\",\n  \"scx=Kali\": \"scx=Kali\",\n  \"scx=Kana\": \"scx=Kana\",\n  \"scx=Kannada\": \"scx=Knda\",\n  \"scx=Katakana\": \"scx=Kana\",\n  \"scx=Kawi\": \"sc=Kawi\",\n  \"scx=Kayah_Li\": \"scx=Kali\",\n  \"scx=Khar\": \"sc=Khar\",\n  \"scx=Kharoshthi\": \"sc=Khar\",\n  \"scx=Khitan_Small_Script\": \"sc=Kits\",\n  \"scx=Khmer\": \"sc=Khmr\",\n  \"scx=Khmr\": \"sc=Khmr\",\n  \"scx=Khoj\": \"scx=Khoj\",\n  \"scx=Khojki\": \"scx=Khoj\",\n  \"scx=Khudawadi\": \"scx=Sind\",\n  \"scx=Kirat_Rai\": \"sc=Krai\",\n  \"scx=Kits\": \"sc=Kits\",\n  \"scx=Knda\": \"scx=Knda\",\n  \"scx=Krai\": \"sc=Krai\",\n  \"scx=Kthi\": \"scx=Kthi\",\n  \"scx=Lana\": \"sc=Lana\",\n  \"scx=Lao\": \"sc=Laoo\",\n  \"scx=Laoo\": \"sc=Laoo\",\n  \"scx=Latin\": \"scx=Latn\",\n  \"scx=Latn\": \"scx=Latn\",\n  \"scx=Lepc\": \"sc=Lepc\",\n  \"scx=Lepcha\": \"sc=Lepc\",\n  \"scx=Limb\": \"scx=Limb\",\n  \"scx=Limbu\": \"scx=Limb\",\n  \"scx=Lina\": \"scx=Lina\",\n  \"scx=Linb\": \"scx=Linb\",\n  \"scx=Linear_A\": \"scx=Lina\",\n  \"scx=Linear_B\": \"scx=Linb\",\n  \"scx=Lisu\": \"scx=Lisu\",\n  \"scx=Lyci\": \"scx=Lyci\",\n  \"scx=Lycian\": \"scx=Lyci\",\n  \"scx=Lydi\": \"scx=Lydi\",\n  \"scx=Lydian\": \"scx=Lydi\",\n  \"scx=Mahajani\": \"scx=Mahj\",\n  \"scx=Mahj\": \"scx=Mahj\",\n  \"scx=Maka\": \"sc=Maka\",\n  \"scx=Makasar\": \"sc=Maka\",\n  \"scx=Malayalam\": \"scx=Mlym\",\n  \"scx=Mand\": \"scx=Mand\",\n  \"scx=Mandaic\": \"scx=Mand\",\n  \"scx=Mani\": \"scx=Mani\",\n  \"scx=Manichaean\": \"scx=Mani\",\n  \"scx=Marc\": \"sc=Marc\",\n  \"scx=Marchen\": \"sc=Marc\",\n  \"scx=Masaram_Gondi\": \"scx=Gonm\",\n  \"scx=Medefaidrin\": \"sc=Medf\",\n  \"scx=Medf\": \"sc=Medf\",\n  \"scx=Meetei_Mayek\": \"sc=Mtei\",\n  \"scx=Mend\": \"sc=Mend\",\n  \"scx=Mende_Kikakui\": \"sc=Mend\",\n  \"scx=Merc\": \"sc=Merc\",\n  \"scx=Mero\": \"scx=Mero\",\n  \"scx=Meroitic_Cursive\": \"sc=Merc\",\n  \"scx=Meroitic_Hieroglyphs\": \"scx=Mero\",\n  \"scx=Miao\": \"sc=Plrd\",\n  \"scx=Mlym\": \"scx=Mlym\",\n  \"scx=Modi\": \"scx=Modi\",\n  \"scx=Mong\": \"scx=Mong\",\n  \"scx=Mongolian\": \"scx=Mong\",\n  \"scx=Mro\": \"sc=Mroo\",\n  \"scx=Mroo\": \"sc=Mroo\",\n  \"scx=Mtei\": \"sc=Mtei\",\n  \"scx=Mult\": \"scx=Mult\",\n  \"scx=Multani\": \"scx=Mult\",\n  \"scx=Myanmar\": \"scx=Mymr\",\n  \"scx=Mymr\": \"scx=Mymr\",\n  \"scx=Nabataean\": \"sc=Nbat\",\n  \"scx=Nag_Mundari\": \"sc=Nagm\",\n  \"scx=Nagm\": \"sc=Nagm\",\n  \"scx=Nand\": \"scx=Nand\",\n  \"scx=Nandinagari\": \"scx=Nand\",\n  \"scx=Narb\": \"sc=Narb\",\n  \"scx=Nbat\": \"sc=Nbat\",\n  \"scx=New_Tai_Lue\": \"sc=Talu\",\n  \"scx=Newa\": \"scx=Newa\",\n  \"scx=Nko\": \"scx=Nkoo\",\n  \"scx=Nkoo\": \"scx=Nkoo\",\n  \"scx=Nshu\": \"sc=Nshu\",\n  \"scx=Nushu\": \"sc=Nshu\",\n  \"scx=Nyiakeng_Puachue_Hmong\": \"sc=Hmnp\",\n  \"scx=Ogam\": \"sc=Ogam\",\n  \"scx=Ogham\": \"sc=Ogam\",\n  \"scx=Ol_Chiki\": \"sc=Olck\",\n  \"scx=Ol_Onal\": \"scx=Onao\",\n  \"scx=Olck\": \"sc=Olck\",\n  \"scx=Old_Hungarian\": \"scx=Hung\",\n  \"scx=Old_Italic\": \"sc=Ital\",\n  \"scx=Old_North_Arabian\": \"sc=Narb\",\n  \"scx=Old_Permic\": \"scx=Perm\",\n  \"scx=Old_Persian\": \"sc=Xpeo\",\n  \"scx=Old_Sogdian\": \"sc=Sogo\",\n  \"scx=Old_South_Arabian\": \"sc=Sarb\",\n  \"scx=Old_Turkic\": \"scx=Orkh\",\n  \"scx=Old_Uyghur\": \"scx=Ougr\",\n  \"scx=Onao\": \"scx=Onao\",\n  \"scx=Oriya\": \"scx=Orya\",\n  \"scx=Orkh\": \"scx=Orkh\",\n  \"scx=Orya\": \"scx=Orya\",\n  \"scx=Osage\": \"scx=Osge\",\n  \"scx=Osge\": \"scx=Osge\",\n  \"scx=Osma\": \"sc=Osma\",\n  \"scx=Osmanya\": \"sc=Osma\",\n  \"scx=Ougr\": \"scx=Ougr\",\n  \"scx=Pahawh_Hmong\": \"sc=Hmng\",\n  \"scx=Palm\": \"sc=Palm\",\n  \"scx=Palmyrene\": \"sc=Palm\",\n  \"scx=Pau_Cin_Hau\": \"sc=Pauc\",\n  \"scx=Pauc\": \"sc=Pauc\",\n  \"scx=Perm\": \"scx=Perm\",\n  \"scx=Phag\": \"scx=Phag\",\n  \"scx=Phags_Pa\": \"scx=Phag\",\n  \"scx=Phli\": \"sc=Phli\",\n  \"scx=Phlp\": \"scx=Phlp\",\n  \"scx=Phnx\": \"sc=Phnx\",\n  \"scx=Phoenician\": \"sc=Phnx\",\n  \"scx=Plrd\": \"sc=Plrd\",\n  \"scx=Prti\": \"sc=Prti\",\n  \"scx=Psalter_Pahlavi\": \"scx=Phlp\",\n  \"scx=Qaac\": \"scx=Copt\",\n  \"scx=Qaai\": \"scx=Zinh\",\n  \"scx=Rejang\": \"sc=Rjng\",\n  \"scx=Rjng\": \"sc=Rjng\",\n  \"scx=Rohg\": \"scx=Rohg\",\n  \"scx=Runic\": \"scx=Runr\",\n  \"scx=Runr\": \"scx=Runr\",\n  \"scx=Samaritan\": \"scx=Samr\",\n  \"scx=Samr\": \"scx=Samr\",\n  \"scx=Sarb\": \"sc=Sarb\",\n  \"scx=Saur\": \"sc=Saur\",\n  \"scx=Saurashtra\": \"sc=Saur\",\n  \"scx=Sgnw\": \"sc=Sgnw\",\n  \"scx=Sharada\": \"scx=Shrd\",\n  \"scx=Shavian\": \"scx=Shaw\",\n  \"scx=Shaw\": \"scx=Shaw\",\n  \"scx=Shrd\": \"scx=Shrd\",\n  \"scx=Sidd\": \"sc=Sidd\",\n  \"scx=Siddham\": \"sc=Sidd\",\n  \"scx=Sidetic\": \"sc=Sidt\",\n  \"scx=Sidt\": \"sc=Sidt\",\n  \"scx=SignWriting\": \"sc=Sgnw\",\n  \"scx=Sind\": \"scx=Sind\",\n  \"scx=Sinh\": \"scx=Sinh\",\n  \"scx=Sinhala\": \"scx=Sinh\",\n  \"scx=Sogd\": \"scx=Sogd\",\n  \"scx=Sogdian\": \"scx=Sogd\",\n  \"scx=Sogo\": \"sc=Sogo\",\n  \"scx=Sora\": \"sc=Sora\",\n  \"scx=Sora_Sompeng\": \"sc=Sora\",\n  \"scx=Soyo\": \"sc=Soyo\",\n  \"scx=Soyombo\": \"sc=Soyo\",\n  \"scx=Sund\": \"sc=Sund\",\n  \"scx=Sundanese\": \"sc=Sund\",\n  \"scx=Sunu\": \"scx=Sunu\",\n  \"scx=Sunuwar\": \"scx=Sunu\",\n  \"scx=Sylo\": \"scx=Sylo\",\n  \"scx=Syloti_Nagri\": \"scx=Sylo\",\n  \"scx=Syrc\": \"scx=Syrc\",\n  \"scx=Syriac\": \"scx=Syrc\",\n  \"scx=Tagalog\": \"scx=Tglg\",\n  \"scx=Tagb\": \"scx=Tagb\",\n  \"scx=Tagbanwa\": \"scx=Tagb\",\n  \"scx=Tai_Le\": \"scx=Tale\",\n  \"scx=Tai_Tham\": \"sc=Lana\",\n  \"scx=Tai_Viet\": \"sc=Tavt\",\n  \"scx=Tai_Yo\": \"sc=Tayo\",\n  \"scx=Takr\": \"scx=Takr\",\n  \"scx=Takri\": \"scx=Takr\",\n  \"scx=Tale\": \"scx=Tale\",\n  \"scx=Talu\": \"sc=Talu\",\n  \"scx=Tamil\": \"scx=Taml\",\n  \"scx=Taml\": \"scx=Taml\",\n  \"scx=Tang\": \"scx=Tang\",\n  \"scx=Tangsa\": \"sc=Tnsa\",\n  \"scx=Tangut\": \"scx=Tang\",\n  \"scx=Tavt\": \"sc=Tavt\",\n  \"scx=Tayo\": \"sc=Tayo\",\n  \"scx=Telu\": \"scx=Telu\",\n  \"scx=Telugu\": \"scx=Telu\",\n  \"scx=Tfng\": \"scx=Tfng\",\n  \"scx=Tglg\": \"scx=Tglg\",\n  \"scx=Thaa\": \"scx=Thaa\",\n  \"scx=Thaana\": \"scx=Thaa\",\n  \"scx=Thai\": \"scx=Thai\",\n  \"scx=Tibetan\": \"scx=Tibt\",\n  \"scx=Tibt\": \"scx=Tibt\",\n  \"scx=Tifinagh\": \"scx=Tfng\",\n  \"scx=Tirh\": \"scx=Tirh\",\n  \"scx=Tirhuta\": \"scx=Tirh\",\n  \"scx=Tnsa\": \"sc=Tnsa\",\n  \"scx=Todhri\": \"scx=Todr\",\n  \"scx=Todr\": \"scx=Todr\",\n  \"scx=Tolong_Siki\": \"sc=Tols\",\n  \"scx=Tols\": \"sc=Tols\",\n  \"scx=Toto\": \"scx=Toto\",\n  \"scx=Tulu_Tigalari\": \"scx=Tutg\",\n  \"scx=Tutg\": \"scx=Tutg\",\n  \"scx=Ugar\": \"sc=Ugar\",\n  \"scx=Ugaritic\": \"sc=Ugar\",\n  \"scx=Unknown\": \"sc=Zzzz\",\n  \"scx=Vai\": \"sc=Vaii\",\n  \"scx=Vaii\": \"sc=Vaii\",\n  \"scx=Vith\": \"sc=Vith\",\n  \"scx=Vithkuqi\": \"sc=Vith\",\n  \"scx=Wancho\": \"sc=Wcho\",\n  \"scx=Wara\": \"sc=Wara\",\n  \"scx=Warang_Citi\": \"sc=Wara\",\n  \"scx=Wcho\": \"sc=Wcho\",\n  \"scx=Xpeo\": \"sc=Xpeo\",\n  \"scx=Xsux\": \"sc=Xsux\",\n  \"scx=Yezi\": \"scx=Yezi\",\n  \"scx=Yezidi\": \"scx=Yezi\",\n  \"scx=Yi\": \"scx=Yiii\",\n  \"scx=Yiii\": \"scx=Yiii\",\n  \"scx=Zanabazar_Square\": \"sc=Zanb\",\n  \"scx=Zanb\": \"sc=Zanb\",\n  \"scx=Zinh\": \"scx=Zinh\",\n  \"scx=Zyyy\": \"scx=Zyyy\",\n  \"scx=Zzzz\": \"sc=Zzzz\",\n  \"space\": \"WSpace\"\n}\n")
    key = _core_get(aliases, name, None)
    known = _core_is_not_none(key)
    if known:
        pass
    else:
        _regex_error("Unknown Unicode property")
    table = _core_json_parse("{\n  \"AHex\": \"[[48,57],[65,70],[97,102]]\",\n  \"ASCII\": \"[[0,127]]\",\n  \"Alpha\": \"[[65,90],[97,122],[170,170],[181,181],[186,186],[192,214],[216,246],[248,705],[710,721],[736,740],[748,748],[750,750],[837,837],[867,884],[886,887],[890,893],[895,895],[902,902],[904,906],[908,908],[910,929],[931,1013],[1015,1153],[1162,1327],[1329,1366],[1369,1369],[1376,1416],[1456,1469],[1471,1471],[1473,1474],[1476,1477],[1479,1479],[1488,1514],[1519,1522],[1552,1562],[1568,1623],[1625,1631],[1646,1747],[1749,1756],[1761,1768],[1773,1775],[1786,1788],[1791,1791],[1808,1855],[1869,1969],[1994,2026],[2036,2037],[2042,2042],[2048,2071],[2074,2092],[2112,2136],[2144,2154],[2160,2183],[2185,2191],[2199,2199],[2208,2249],[2260,2271],[2275,2281],[2288,2363],[2365,2380],[2382,2384],[2389,2403],[2417,2435],[2437,2444],[2447,2448],[2451,2472],[2474,2480],[2482,2482],[2486,2489],[2493,2500],[2503,2504],[2507,2508],[2510,2510],[2519,2519],[2524,2525],[2527,2531],[2544,2545],[2556,2556],[2561,2563],[2565,2570],[2575,2576],[2579,2600],[2602,2608],[2610,2611],[2613,2614],[2616,2617],[2622,2626],[2631,2632],[2635,2636],[2641,2641],[2649,2652],[2654,2654],[2672,2677],[2689,2691],[2693,2701],[2703,2705],[2707,2728],[2730,2736],[2738,2739],[2741,2745],[2749,2757],[2759,2761],[2763,2764],[2768,2768],[2784,2787],[2809,2812],[2817,2819],[2821,2828],[2831,2832],[2835,2856],[2858,2864],[2866,2867],[2869,2873],[2877,2884],[2887,2888],[2891,2892],[2902,2903],[2908,2909],[2911,2915],[2929,2929],[2946,2947],[2949,2954],[2958,2960],[2962,2965],[2969,2970],[2972,2972],[2974,2975],[2979,2980],[2984,2986],[2990,3001],[3006,3010],[3014,3016],[3018,3020],[3024,3024],[3031,3031],[3072,3084],[3086,3088],[3090,3112],[3114,3129],[3133,3140],[3142,3144],[3146,3148],[3157,3158],[3160,3162],[3164,3165],[3168,3171],[3200,3203],[3205,3212],[3214,3216],[3218,3240],[3242,3251],[3253,3257],[3261,3268],[3270,3272],[3274,3276],[3285,3286],[3292,3294],[3296,3299],[3313,3315],[3328,3340],[3342,3344],[3346,3386],[3389,3396],[3398,3400],[3402,3404],[3406,3406],[3412,3415],[3423,3427],[3450,3455],[3457,3459],[3461,3478],[3482,3505],[3507,3515],[3517,3517],[3520,3526],[3535,3540],[3542,3542],[3544,3551],[3570,3571],[3585,3642],[3648,3654],[3661,3661],[3713,3714],[3716,3716],[3718,3722],[3724,3747],[3749,3749],[3751,3769],[3771,3773],[3776,3780],[3782,3782],[3789,3789],[3804,3807],[3840,3840],[3904,3911],[3913,3948],[3953,3971],[3976,3991],[3993,4028],[4096,4150],[4152,4152],[4155,4159],[4176,4239],[4250,4253],[4256,4293],[4295,4295],[4301,4301],[4304,4346],[4348,4680],[4682,4685],[4688,4694],[4696,4696],[4698,4701],[4704,4744],[4746,4749],[4752,4784],[4786,4789],[4792,4798],[4800,4800],[4802,4805],[4808,4822],[4824,4880],[4882,4885],[4888,4954],[4992,5007],[5024,5109],[5112,5117],[5121,5740],[5743,5759],[5761,5786],[5792,5866],[5870,5880],[5888,5907],[5919,5939],[5952,5971],[5984,5996],[5998,6000],[6002,6003],[6016,6067],[6070,6088],[6103,6103],[6108,6108],[6176,6264],[6272,6314],[6320,6389],[6400,6430],[6432,6443],[6448,6456],[6480,6509],[6512,6516],[6528,6571],[6576,6601],[6656,6683],[6688,6750],[6753,6772],[6823,6823],[6847,6848],[6860,6862],[6912,6963],[6965,6979],[6981,6988],[7040,7081],[7084,7087],[7098,7141],[7143,7153],[7168,7222],[7245,7247],[7258,7293],[7296,7306],[7312,7354],[7357,7359],[7401,7404],[7406,7411],[7413,7414],[7418,7418],[7424,7615],[7635,7668],[7680,7957],[7960,7965],[7968,8005],[8008,8013],[8016,8023],[8025,8025],[8027,8027],[8029,8029],[8031,8061],[8064,8116],[8118,8124],[8126,8126],[8130,8132],[8134,8140],[8144,8147],[8150,8155],[8160,8172],[8178,8180],[8182,8188],[8305,8305],[8319,8319],[8336,8348],[8450,8450],[8455,8455],[8458,8467],[8469,8469],[8473,8477],[8484,8484],[8486,8486],[8488,8488],[8490,8493],[8495,8505],[8508,8511],[8517,8521],[8526,8526],[8544,8584],[9398,9449],[11264,11492],[11499,11502],[11506,11507],[11520,11557],[11559,11559],[11565,11565],[11568,11623],[11631,11631],[11648,11670],[11680,11686],[11688,11694],[11696,11702],[11704,11710],[11712,11718],[11720,11726],[11728,11734],[11736,11742],[11744,11775],[11823,11823],[12293,12295],[12321,12329],[12337,12341],[12344,12348],[12353,12438],[12445,12447],[12449,12538],[12540,12543],[12549,12591],[12593,12686],[12704,12735],[12784,12799],[13312,19903],[19968,42124],[42192,42237],[42240,42508],[42512,42527],[42538,42539],[42560,42606],[42612,42619],[42623,42735],[42775,42783],[42786,42888],[42891,42972],[42993,43013],[43015,43047],[43072,43123],[43136,43203],[43205,43205],[43250,43255],[43259,43259],[43261,43263],[43274,43306],[43312,43346],[43360,43388],[43392,43442],[43444,43455],[43471,43471],[43488,43503],[43514,43518],[43520,43574],[43584,43597],[43616,43638],[43642,43710],[43712,43712],[43714,43714],[43739,43741],[43744,43759],[43762,43765],[43777,43782],[43785,43790],[43793,43798],[43808,43814],[43816,43822],[43824,43866],[43868,43881],[43888,44010],[44032,55203],[55216,55238],[55243,55291],[63744,64109],[64112,64217],[64256,64262],[64275,64279],[64285,64296],[64298,64310],[64312,64316],[64318,64318],[64320,64321],[64323,64324],[64326,64433],[64467,64829],[64848,64911],[64914,64967],[65008,65019],[65136,65140],[65142,65276],[65313,65338],[65345,65370],[65382,65470],[65474,65479],[65482,65487],[65490,65495],[65498,65500],[65536,65547],[65549,65574],[65576,65594],[65596,65597],[65599,65613],[65616,65629],[65664,65786],[65856,65908],[66176,66204],[66208,66256],[66304,66335],[66349,66378],[66384,66426],[66432,66461],[66464,66499],[66504,66511],[66513,66517],[66560,66717],[66736,66771],[66776,66811],[66816,66855],[66864,66915],[66928,66938],[66940,66954],[66956,66962],[66964,66965],[66967,66977],[66979,66993],[66995,67001],[67003,67004],[67008,67059],[67072,67382],[67392,67413],[67424,67431],[67456,67461],[67463,67504],[67506,67514],[67584,67589],[67592,67592],[67594,67637],[67639,67640],[67644,67644],[67647,67669],[67680,67702],[67712,67742],[67808,67826],[67828,67829],[67840,67861],[67872,67897],[67904,67929],[67968,68023],[68030,68031],[68096,68099],[68101,68102],[68108,68115],[68117,68119],[68121,68149],[68192,68220],[68224,68252],[68288,68295],[68297,68324],[68352,68405],[68416,68437],[68448,68466],[68480,68497],[68608,68680],[68736,68786],[68800,68850],[68864,68903],[68938,68965],[68969,68969],[68975,68997],[69248,69289],[69291,69292],[69296,69297],[69314,69319],[69370,69372],[69376,69404],[69415,69415],[69424,69445],[69488,69505],[69552,69572],[69600,69622],[69632,69701],[69745,69749],[69760,69816],[69826,69826],[69840,69864],[69888,69938],[69956,69959],[69968,70002],[70006,70006],[70016,70079],[70081,70084],[70094,70095],[70106,70106],[70108,70108],[70144,70161],[70163,70196],[70199,70199],[70206,70209],[70272,70278],[70280,70280],[70282,70285],[70287,70301],[70303,70312],[70320,70376],[70400,70403],[70405,70412],[70415,70416],[70419,70440],[70442,70448],[70450,70451],[70453,70457],[70461,70468],[70471,70472],[70475,70476],[70480,70480],[70487,70487],[70493,70499],[70528,70537],[70539,70539],[70542,70542],[70544,70581],[70583,70592],[70594,70594],[70597,70597],[70599,70602],[70604,70605],[70609,70609],[70611,70611],[70656,70721],[70723,70725],[70727,70730],[70751,70753],[70784,70849],[70852,70853],[70855,70855],[71040,71093],[71096,71102],[71128,71133],[71168,71230],[71232,71232],[71236,71236],[71296,71349],[71352,71352],[71424,71450],[71453,71466],[71488,71494],[71680,71736],[71840,71903],[71935,71942],[71945,71945],[71948,71955],[71957,71958],[71960,71989],[71991,71992],[71995,71996],[71999,72002],[72096,72103],[72106,72151],[72154,72159],[72161,72161],[72163,72164],[72192,72242],[72245,72254],[72272,72343],[72349,72349],[72368,72440],[72544,72551],[72640,72672],[72704,72712],[72714,72758],[72760,72766],[72768,72768],[72818,72847],[72850,72871],[72873,72886],[72960,72966],[72968,72969],[72971,73014],[73018,73018],[73020,73021],[73023,73025],[73027,73027],[73030,73031],[73056,73061],[73063,73064],[73066,73102],[73104,73105],[73107,73110],[73112,73112],[73136,73179],[73440,73462],[73472,73488],[73490,73530],[73534,73536],[73648,73648],[73728,74649],[74752,74862],[74880,75075],[77712,77808],[77824,78895],[78913,78918],[78944,82938],[82944,83526],[90368,90414],[92160,92728],[92736,92766],[92784,92862],[92880,92909],[92928,92975],[92992,92995],[93027,93047],[93053,93071],[93504,93548],[93760,93823],[93856,93880],[93883,93907],[93952,94026],[94031,94087],[94095,94111],[94176,94177],[94179,94179],[94192,94198],[94208,101589],[101631,101662],[101760,101874],[110576,110579],[110581,110587],[110589,110590],[110592,110882],[110898,110898],[110928,110930],[110933,110933],[110948,110951],[110960,111355],[113664,113770],[113776,113788],[113792,113800],[113808,113817],[113822,113822],[119808,119892],[119894,119964],[119966,119967],[119970,119970],[119973,119974],[119977,119980],[119982,119993],[119995,119995],[119997,120003],[120005,120069],[120071,120074],[120077,120084],[120086,120092],[120094,120121],[120123,120126],[120128,120132],[120134,120134],[120138,120144],[120146,120485],[120488,120512],[120514,120538],[120540,120570],[120572,120596],[120598,120628],[120630,120654],[120656,120686],[120688,120712],[120714,120744],[120746,120770],[120772,120779],[122624,122654],[122661,122666],[122880,122886],[122888,122904],[122907,122913],[122915,122916],[122918,122922],[122928,122989],[123023,123023],[123136,123180],[123191,123197],[123214,123214],[123536,123565],[123584,123627],[124112,124139],[124368,124397],[124400,124400],[124608,124638],[124640,124661],[124670,124671],[124896,124902],[124904,124907],[124909,124910],[124912,124926],[124928,125124],[125184,125251],[125255,125255],[125259,125259],[126464,126467],[126469,126495],[126497,126498],[126500,126500],[126503,126503],[126505,126514],[126516,126519],[126521,126521],[126523,126523],[126530,126530],[126535,126535],[126537,126537],[126539,126539],[126541,126543],[126545,126546],[126548,126548],[126551,126551],[126553,126553],[126555,126555],[126557,126557],[126559,126559],[126561,126562],[126564,126564],[126567,126570],[126572,126578],[126580,126583],[126585,126588],[126590,126590],[126592,126601],[126603,126619],[126625,126627],[126629,126633],[126635,126651],[127280,127305],[127312,127337],[127344,127369],[131072,173791],[173824,178205],[178208,183981],[183984,191456],[191472,192093],[194560,195101],[196608,201546],[201552,210041]]\",\n  \"Any\": \"[[0,1114111]]\",\n  \"Assigned\": \"[[0,887],[890,895],[900,906],[908,908],[910,929],[931,1327],[1329,1366],[1369,1418],[1421,1423],[1425,1479],[1488,1514],[1519,1524],[1536,1805],[1807,1866],[1869,1969],[1984,2042],[2045,2093],[2096,2110],[2112,2139],[2142,2142],[2144,2154],[2160,2193],[2199,2435],[2437,2444],[2447,2448],[2451,2472],[2474,2480],[2482,2482],[2486,2489],[2492,2500],[2503,2504],[2507,2510],[2519,2519],[2524,2525],[2527,2531],[2534,2558],[2561,2563],[2565,2570],[2575,2576],[2579,2600],[2602,2608],[2610,2611],[2613,2614],[2616,2617],[2620,2620],[2622,2626],[2631,2632],[2635,2637],[2641,2641],[2649,2652],[2654,2654],[2662,2678],[2689,2691],[2693,2701],[2703,2705],[2707,2728],[2730,2736],[2738,2739],[2741,2745],[2748,2757],[2759,2761],[2763,2765],[2768,2768],[2784,2787],[2790,2801],[2809,2815],[2817,2819],[2821,2828],[2831,2832],[2835,2856],[2858,2864],[2866,2867],[2869,2873],[2876,2884],[2887,2888],[2891,2893],[2901,2903],[2908,2909],[2911,2915],[2918,2935],[2946,2947],[2949,2954],[2958,2960],[2962,2965],[2969,2970],[2972,2972],[2974,2975],[2979,2980],[2984,2986],[2990,3001],[3006,3010],[3014,3016],[3018,3021],[3024,3024],[3031,3031],[3046,3066],[3072,3084],[3086,3088],[3090,3112],[3114,3129],[3132,3140],[3142,3144],[3146,3149],[3157,3158],[3160,3162],[3164,3165],[3168,3171],[3174,3183],[3191,3212],[3214,3216],[3218,3240],[3242,3251],[3253,3257],[3260,3268],[3270,3272],[3274,3277],[3285,3286],[3292,3294],[3296,3299],[3302,3311],[3313,3315],[3328,3340],[3342,3344],[3346,3396],[3398,3400],[3402,3407],[3412,3427],[3430,3455],[3457,3459],[3461,3478],[3482,3505],[3507,3515],[3517,3517],[3520,3526],[3530,3530],[3535,3540],[3542,3542],[3544,3551],[3558,3567],[3570,3572],[3585,3642],[3647,3675],[3713,3714],[3716,3716],[3718,3722],[3724,3747],[3749,3749],[3751,3773],[3776,3780],[3782,3782],[3784,3790],[3792,3801],[3804,3807],[3840,3911],[3913,3948],[3953,3991],[3993,4028],[4030,4044],[4046,4058],[4096,4293],[4295,4295],[4301,4301],[4304,4680],[4682,4685],[4688,4694],[4696,4696],[4698,4701],[4704,4744],[4746,4749],[4752,4784],[4786,4789],[4792,4798],[4800,4800],[4802,4805],[4808,4822],[4824,4880],[4882,4885],[4888,4954],[4957,4988],[4992,5017],[5024,5109],[5112,5117],[5120,5788],[5792,5880],[5888,5909],[5919,5942],[5952,5971],[5984,5996],[5998,6000],[6002,6003],[6016,6109],[6112,6121],[6128,6137],[6144,6169],[6176,6264],[6272,6314],[6320,6389],[6400,6430],[6432,6443],[6448,6459],[6464,6464],[6468,6509],[6512,6516],[6528,6571],[6576,6601],[6608,6618],[6622,6683],[6686,6750],[6752,6780],[6783,6793],[6800,6809],[6816,6829],[6832,6877],[6880,6891],[6912,6988],[6990,7155],[7164,7223],[7227,7241],[7245,7306],[7312,7354],[7357,7367],[7376,7418],[7424,7957],[7960,7965],[7968,8005],[8008,8013],[8016,8023],[8025,8025],[8027,8027],[8029,8029],[8031,8061],[8064,8116],[8118,8132],[8134,8147],[8150,8155],[8157,8175],[8178,8180],[8182,8190],[8192,8292],[8294,8305],[8308,8334],[8336,8348],[8352,8385],[8400,8432],[8448,8587],[8592,9257],[9280,9290],[9312,11123],[11126,11507],[11513,11557],[11559,11559],[11565,11565],[11568,11623],[11631,11632],[11647,11670],[11680,11686],[11688,11694],[11696,11702],[11704,11710],[11712,11718],[11720,11726],[11728,11734],[11736,11742],[11744,11869],[11904,11929],[11931,12019],[12032,12245],[12272,12351],[12353,12438],[12441,12543],[12549,12591],[12593,12686],[12688,12773],[12783,12830],[12832,42124],[42128,42182],[42192,42539],[42560,42743],[42752,42972],[42993,43052],[43056,43065],[43072,43127],[43136,43205],[43214,43225],[43232,43347],[43359,43388],[43392,43469],[43471,43481],[43486,43518],[43520,43574],[43584,43597],[43600,43609],[43612,43714],[43739,43766],[43777,43782],[43785,43790],[43793,43798],[43808,43814],[43816,43822],[43824,43883],[43888,44013],[44016,44025],[44032,55203],[55216,55238],[55243,55291],[55296,64109],[64112,64217],[64256,64262],[64275,64279],[64285,64310],[64312,64316],[64318,64318],[64320,64321],[64323,64324],[64326,64975],[65008,65049],[65056,65106],[65108,65126],[65128,65131],[65136,65140],[65142,65276],[65279,65279],[65281,65470],[65474,65479],[65482,65487],[65490,65495],[65498,65500],[65504,65510],[65512,65518],[65529,65533],[65536,65547],[65549,65574],[65576,65594],[65596,65597],[65599,65613],[65616,65629],[65664,65786],[65792,65794],[65799,65843],[65847,65934],[65936,65948],[65952,65952],[66000,66045],[66176,66204],[66208,66256],[66272,66299],[66304,66339],[66349,66378],[66384,66426],[66432,66461],[66463,66499],[66504,66517],[66560,66717],[66720,66729],[66736,66771],[66776,66811],[66816,66855],[66864,66915],[66927,66938],[66940,66954],[66956,66962],[66964,66965],[66967,66977],[66979,66993],[66995,67001],[67003,67004],[67008,67059],[67072,67382],[67392,67413],[67424,67431],[67456,67461],[67463,67504],[67506,67514],[67584,67589],[67592,67592],[67594,67637],[67639,67640],[67644,67644],[67647,67669],[67671,67742],[67751,67759],[67808,67826],[67828,67829],[67835,67867],[67871,67897],[67903,67929],[67968,68023],[68028,68047],[68050,68099],[68101,68102],[68108,68115],[68117,68119],[68121,68149],[68152,68154],[68159,68168],[68176,68184],[68192,68255],[68288,68326],[68331,68342],[68352,68405],[68409,68437],[68440,68466],[68472,68497],[68505,68508],[68521,68527],[68608,68680],[68736,68786],[68800,68850],[68858,68903],[68912,68921],[68928,68965],[68969,68997],[69006,69007],[69216,69246],[69248,69289],[69291,69293],[69296,69297],[69314,69319],[69328,69336],[69370,69415],[69424,69465],[69488,69513],[69552,69579],[69600,69622],[69632,69709],[69714,69749],[69759,69826],[69837,69837],[69840,69864],[69872,69881],[69888,69940],[69942,69959],[69968,70006],[70016,70111],[70113,70132],[70144,70161],[70163,70209],[70272,70278],[70280,70280],[70282,70285],[70287,70301],[70303,70313],[70320,70378],[70384,70393],[70400,70403],[70405,70412],[70415,70416],[70419,70440],[70442,70448],[70450,70451],[70453,70457],[70459,70468],[70471,70472],[70475,70477],[70480,70480],[70487,70487],[70493,70499],[70502,70508],[70512,70516],[70528,70537],[70539,70539],[70542,70542],[70544,70581],[70583,70592],[70594,70594],[70597,70597],[70599,70602],[70604,70613],[70615,70616],[70625,70626],[70656,70747],[70749,70753],[70784,70855],[70864,70873],[71040,71093],[71096,71133],[71168,71236],[71248,71257],[71264,71276],[71296,71353],[71360,71369],[71376,71395],[71424,71450],[71453,71467],[71472,71494],[71680,71739],[71840,71922],[71935,71942],[71945,71945],[71948,71955],[71957,71958],[71960,71989],[71991,71992],[71995,72006],[72016,72025],[72096,72103],[72106,72151],[72154,72164],[72192,72263],[72272,72354],[72368,72440],[72448,72457],[72544,72551],[72640,72673],[72688,72697],[72704,72712],[72714,72758],[72760,72773],[72784,72812],[72816,72847],[72850,72871],[72873,72886],[72960,72966],[72968,72969],[72971,73014],[73018,73018],[73020,73021],[73023,73031],[73040,73049],[73056,73061],[73063,73064],[73066,73102],[73104,73105],[73107,73112],[73120,73129],[73136,73179],[73184,73193],[73440,73464],[73472,73488],[73490,73530],[73534,73562],[73648,73648],[73664,73713],[73727,74649],[74752,74862],[74864,74868],[74880,75075],[77712,77810],[77824,78933],[78944,82938],[82944,83526],[90368,90425],[92160,92728],[92736,92766],[92768,92777],[92782,92862],[92864,92873],[92880,92909],[92912,92917],[92928,92997],[93008,93017],[93019,93025],[93027,93047],[93053,93071],[93504,93561],[93760,93850],[93856,93880],[93883,93907],[93952,94026],[94031,94087],[94095,94111],[94176,94180],[94192,94198],[94208,101589],[101631,101662],[101760,101874],[110576,110579],[110581,110587],[110589,110590],[110592,110882],[110898,110898],[110928,110930],[110933,110933],[110948,110951],[110960,111355],[113664,113770],[113776,113788],[113792,113800],[113808,113817],[113820,113827],[117760,118012],[118016,118451],[118458,118480],[118496,118512],[118528,118573],[118576,118598],[118608,118723],[118784,119029],[119040,119078],[119081,119274],[119296,119365],[119488,119507],[119520,119539],[119552,119638],[119648,119672],[119808,119892],[119894,119964],[119966,119967],[119970,119970],[119973,119974],[119977,119980],[119982,119993],[119995,119995],[119997,120003],[120005,120069],[120071,120074],[120077,120084],[120086,120092],[120094,120121],[120123,120126],[120128,120132],[120134,120134],[120138,120144],[120146,120485],[120488,120779],[120782,121483],[121499,121503],[121505,121519],[122624,122654],[122661,122666],[122880,122886],[122888,122904],[122907,122913],[122915,122916],[122918,122922],[122928,122989],[123023,123023],[123136,123180],[123184,123197],[123200,123209],[123214,123215],[123536,123566],[123584,123641],[123647,123647],[124112,124153],[124368,124410],[124415,124415],[124608,124638],[124640,124661],[124670,124671],[124896,124902],[124904,124907],[124909,124910],[124912,124926],[124928,125124],[125127,125142],[125184,125259],[125264,125273],[125278,125279],[126065,126132],[126209,126269],[126464,126467],[126469,126495],[126497,126498],[126500,126500],[126503,126503],[126505,126514],[126516,126519],[126521,126521],[126523,126523],[126530,126530],[126535,126535],[126537,126537],[126539,126539],[126541,126543],[126545,126546],[126548,126548],[126551,126551],[126553,126553],[126555,126555],[126557,126557],[126559,126559],[126561,126562],[126564,126564],[126567,126570],[126572,126578],[126580,126583],[126585,126588],[126590,126590],[126592,126601],[126603,126619],[126625,126627],[126629,126633],[126635,126651],[126704,126705],[126976,127019],[127024,127123],[127136,127150],[127153,127167],[127169,127183],[127185,127221],[127232,127405],[127462,127490],[127504,127547],[127552,127560],[127568,127569],[127584,127589],[127744,128728],[128732,128748],[128752,128764],[128768,128985],[128992,129003],[129008,129008],[129024,129035],[129040,129095],[129104,129113],[129120,129159],[129168,129197],[129200,129211],[129216,129217],[129232,129240],[129280,129623],[129632,129645],[129648,129660],[129664,129674],[129678,129734],[129736,129736],[129741,129756],[129759,129770],[129775,129784],[129792,129938],[129940,130042],[131072,173791],[173824,178205],[178208,183981],[183984,191456],[191472,192093],[194560,195101],[196608,201546],[201552,210041],[917505,917505],[917536,917631],[917760,917999],[983040,1048573],[1048576,1114109]]\",\n  \"Bidi_C\": \"[[1564,1564],[8206,8207],[8234,8238],[8294,8297]]\",\n  \"Bidi_M\": \"[[40,41],[60,60],[62,62],[91,91],[93,93],[123,123],[125,125],[171,171],[187,187],[3898,3901],[5787,5788],[8249,8250],[8261,8262],[8317,8318],[8333,8334],[8512,8512],[8705,8708],[8712,8717],[8721,8721],[8725,8726],[8730,8733],[8735,8738],[8740,8740],[8742,8742],[8747,8755],[8761,8761],[8763,8780],[8786,8789],[8799,8800],[8802,8802],[8804,8811],[8813,8844],[8847,8850],[8856,8856],[8866,8867],[8870,8888],[8894,8895],[8905,8909],[8912,8913],[8918,8941],[8944,8959],[8968,8971],[8992,8993],[9001,9002],[10088,10101],[10176,10176],[10179,10182],[10184,10185],[10187,10189],[10195,10198],[10204,10206],[10210,10223],[10627,10648],[10651,10656],[10658,10671],[10680,10680],[10688,10693],[10697,10697],[10702,10706],[10708,10709],[10712,10716],[10721,10721],[10723,10725],[10728,10729],[10740,10745],[10748,10749],[10762,10780],[10782,10785],[10788,10788],[10790,10790],[10793,10793],[10795,10798],[10804,10805],[10812,10814],[10839,10840],[10852,10853],[10858,10861],[10863,10864],[10867,10868],[10873,10915],[10918,10925],[10927,10966],[10972,10972],[10974,10974],[10978,10982],[10988,10990],[10995,10995],[10999,11003],[11005,11005],[11262,11262],[11778,11781],[11785,11786],[11788,11789],[11804,11805],[11808,11817],[11861,11868],[12296,12305],[12308,12315],[65113,65118],[65124,65125],[65288,65289],[65308,65308],[65310,65310],[65339,65339],[65341,65341],[65371,65371],[65373,65373],[65375,65376],[65378,65379],[120539,120539],[120597,120597],[120655,120655],[120713,120713],[120771,120771]]\",\n  \"C\": \"[[0,31],[127,159],[173,173],[888,889],[896,899],[907,907],[909,909],[930,930],[1328,1328],[1367,1368],[1419,1420],[1424,1424],[1480,1487],[1515,1518],[1525,1541],[1564,1564],[1757,1757],[1806,1807],[1867,1868],[1970,1983],[2043,2044],[2094,2095],[2111,2111],[2140,2141],[2143,2143],[2155,2159],[2192,2198],[2274,2274],[2436,2436],[2445,2446],[2449,2450],[2473,2473],[2481,2481],[2483,2485],[2490,2491],[2501,2502],[2505,2506],[2511,2518],[2520,2523],[2526,2526],[2532,2533],[2559,2560],[2564,2564],[2571,2574],[2577,2578],[2601,2601],[2609,2609],[2612,2612],[2615,2615],[2618,2619],[2621,2621],[2627,2630],[2633,2634],[2638,2640],[2642,2648],[2653,2653],[2655,2661],[2679,2688],[2692,2692],[2702,2702],[2706,2706],[2729,2729],[2737,2737],[2740,2740],[2746,2747],[2758,2758],[2762,2762],[2766,2767],[2769,2783],[2788,2789],[2802,2808],[2816,2816],[2820,2820],[2829,2830],[2833,2834],[2857,2857],[2865,2865],[2868,2868],[2874,2875],[2885,2886],[2889,2890],[2894,2900],[2904,2907],[2910,2910],[2916,2917],[2936,2945],[2948,2948],[2955,2957],[2961,2961],[2966,2968],[2971,2971],[2973,2973],[2976,2978],[2981,2983],[2987,2989],[3002,3005],[3011,3013],[3017,3017],[3022,3023],[3025,3030],[3032,3045],[3067,3071],[3085,3085],[3089,3089],[3113,3113],[3130,3131],[3141,3141],[3145,3145],[3150,3156],[3159,3159],[3163,3163],[3166,3167],[3172,3173],[3184,3190],[3213,3213],[3217,3217],[3241,3241],[3252,3252],[3258,3259],[3269,3269],[3273,3273],[3278,3284],[3287,3291],[3295,3295],[3300,3301],[3312,3312],[3316,3327],[3341,3341],[3345,3345],[3397,3397],[3401,3401],[3408,3411],[3428,3429],[3456,3456],[3460,3460],[3479,3481],[3506,3506],[3516,3516],[3518,3519],[3527,3529],[3531,3534],[3541,3541],[3543,3543],[3552,3557],[3568,3569],[3573,3584],[3643,3646],[3676,3712],[3715,3715],[3717,3717],[3723,3723],[3748,3748],[3750,3750],[3774,3775],[3781,3781],[3783,3783],[3791,3791],[3802,3803],[3808,3839],[3912,3912],[3949,3952],[3992,3992],[4029,4029],[4045,4045],[4059,4095],[4294,4294],[4296,4300],[4302,4303],[4681,4681],[4686,4687],[4695,4695],[4697,4697],[4702,4703],[4745,4745],[4750,4751],[4785,4785],[4790,4791],[4799,4799],[4801,4801],[4806,4807],[4823,4823],[4881,4881],[4886,4887],[4955,4956],[4989,4991],[5018,5023],[5110,5111],[5118,5119],[5789,5791],[5881,5887],[5910,5918],[5943,5951],[5972,5983],[5997,5997],[6001,6001],[6004,6015],[6110,6111],[6122,6127],[6138,6143],[6158,6158],[6170,6175],[6265,6271],[6315,6319],[6390,6399],[6431,6431],[6444,6447],[6460,6463],[6465,6467],[6510,6511],[6517,6527],[6572,6575],[6602,6607],[6619,6621],[6684,6685],[6751,6751],[6781,6782],[6794,6799],[6810,6815],[6830,6831],[6878,6879],[6892,6911],[6989,6989],[7156,7163],[7224,7226],[7242,7244],[7307,7311],[7355,7356],[7368,7375],[7419,7423],[7958,7959],[7966,7967],[8006,8007],[8014,8015],[8024,8024],[8026,8026],[8028,8028],[8030,8030],[8062,8063],[8117,8117],[8133,8133],[8148,8149],[8156,8156],[8176,8177],[8181,8181],[8191,8191],[8203,8207],[8234,8238],[8288,8303],[8306,8307],[8335,8335],[8349,8351],[8386,8399],[8433,8447],[8588,8591],[9258,9279],[9291,9311],[11124,11125],[11508,11512],[11558,11558],[11560,11564],[11566,11567],[11624,11630],[11633,11646],[11671,11679],[11687,11687],[11695,11695],[11703,11703],[11711,11711],[11719,11719],[11727,11727],[11735,11735],[11743,11743],[11870,11903],[11930,11930],[12020,12031],[12246,12271],[12352,12352],[12439,12440],[12544,12548],[12592,12592],[12687,12687],[12774,12782],[12831,12831],[42125,42127],[42183,42191],[42540,42559],[42744,42751],[42973,42992],[43053,43055],[43066,43071],[43128,43135],[43206,43213],[43226,43231],[43348,43358],[43389,43391],[43470,43470],[43482,43485],[43519,43519],[43575,43583],[43598,43599],[43610,43611],[43715,43738],[43767,43776],[43783,43784],[43791,43792],[43799,43807],[43815,43815],[43823,43823],[43884,43887],[44014,44015],[44026,44031],[55204,55215],[55239,55242],[55292,63743],[64110,64111],[64218,64255],[64263,64274],[64280,64284],[64311,64311],[64317,64317],[64319,64319],[64322,64322],[64325,64325],[64976,65007],[65050,65055],[65107,65107],[65127,65127],[65132,65135],[65141,65141],[65277,65280],[65471,65473],[65480,65481],[65488,65489],[65496,65497],[65501,65503],[65511,65511],[65519,65531],[65534,65535],[65548,65548],[65575,65575],[65595,65595],[65598,65598],[65614,65615],[65630,65663],[65787,65791],[65795,65798],[65844,65846],[65935,65935],[65949,65951],[65953,65999],[66046,66175],[66205,66207],[66257,66271],[66300,66303],[66340,66348],[66379,66383],[66427,66431],[66462,66462],[66500,66503],[66518,66559],[66718,66719],[66730,66735],[66772,66775],[66812,66815],[66856,66863],[66916,66926],[66939,66939],[66955,66955],[66963,66963],[66966,66966],[66978,66978],[66994,66994],[67002,67002],[67005,67007],[67060,67071],[67383,67391],[67414,67423],[67432,67455],[67462,67462],[67505,67505],[67515,67583],[67590,67591],[67593,67593],[67638,67638],[67641,67643],[67645,67646],[67670,67670],[67743,67750],[67760,67807],[67827,67827],[67830,67834],[67868,67870],[67898,67902],[67930,67967],[68024,68027],[68048,68049],[68100,68100],[68103,68107],[68116,68116],[68120,68120],[68150,68151],[68155,68158],[68169,68175],[68185,68191],[68256,68287],[68327,68330],[68343,68351],[68406,68408],[68438,68439],[68467,68471],[68498,68504],[68509,68520],[68528,68607],[68681,68735],[68787,68799],[68851,68857],[68904,68911],[68922,68927],[68966,68968],[68998,69005],[69008,69215],[69247,69247],[69290,69290],[69294,69295],[69298,69313],[69320,69327],[69337,69369],[69416,69423],[69466,69487],[69514,69551],[69580,69599],[69623,69631],[69710,69713],[69750,69758],[69821,69821],[69827,69839],[69865,69871],[69882,69887],[69941,69941],[69960,69967],[70007,70015],[70112,70112],[70133,70143],[70162,70162],[70210,70271],[70279,70279],[70281,70281],[70286,70286],[70302,70302],[70314,70319],[70379,70383],[70394,70399],[70404,70404],[70413,70414],[70417,70418],[70441,70441],[70449,70449],[70452,70452],[70458,70458],[70469,70470],[70473,70474],[70478,70479],[70481,70486],[70488,70492],[70500,70501],[70509,70511],[70517,70527],[70538,70538],[70540,70541],[70543,70543],[70582,70582],[70593,70593],[70595,70596],[70598,70598],[70603,70603],[70614,70614],[70617,70624],[70627,70655],[70748,70748],[70754,70783],[70856,70863],[70874,71039],[71094,71095],[71134,71167],[71237,71247],[71258,71263],[71277,71295],[71354,71359],[71370,71375],[71396,71423],[71451,71452],[71468,71471],[71495,71679],[71740,71839],[71923,71934],[71943,71944],[71946,71947],[71956,71956],[71959,71959],[71990,71990],[71993,71994],[72007,72015],[72026,72095],[72104,72105],[72152,72153],[72165,72191],[72264,72271],[72355,72367],[72441,72447],[72458,72543],[72552,72639],[72674,72687],[72698,72703],[72713,72713],[72759,72759],[72774,72783],[72813,72815],[72848,72849],[72872,72872],[72887,72959],[72967,72967],[72970,72970],[73015,73017],[73019,73019],[73022,73022],[73032,73039],[73050,73055],[73062,73062],[73065,73065],[73103,73103],[73106,73106],[73113,73119],[73130,73135],[73180,73183],[73194,73439],[73465,73471],[73489,73489],[73531,73533],[73563,73647],[73649,73663],[73714,73726],[74650,74751],[74863,74863],[74869,74879],[75076,77711],[77811,77823],[78896,78911],[78934,78943],[82939,82943],[83527,90367],[90426,92159],[92729,92735],[92767,92767],[92778,92781],[92863,92863],[92874,92879],[92910,92911],[92918,92927],[92998,93007],[93018,93018],[93026,93026],[93048,93052],[93072,93503],[93562,93759],[93851,93855],[93881,93882],[93908,93951],[94027,94030],[94088,94094],[94112,94175],[94181,94191],[94199,94207],[101590,101630],[101663,101759],[101875,110575],[110580,110580],[110588,110588],[110591,110591],[110883,110897],[110899,110927],[110931,110932],[110934,110947],[110952,110959],[111356,113663],[113771,113775],[113789,113791],[113801,113807],[113818,113819],[113824,117759],[118013,118015],[118452,118457],[118481,118495],[118513,118527],[118574,118575],[118599,118607],[118724,118783],[119030,119039],[119079,119080],[119155,119162],[119275,119295],[119366,119487],[119508,119519],[119540,119551],[119639,119647],[119673,119807],[119893,119893],[119965,119965],[119968,119969],[119971,119972],[119975,119976],[119981,119981],[119994,119994],[119996,119996],[120004,120004],[120070,120070],[120075,120076],[120085,120085],[120093,120093],[120122,120122],[120127,120127],[120133,120133],[120135,120137],[120145,120145],[120486,120487],[120780,120781],[121484,121498],[121504,121504],[121520,122623],[122655,122660],[122667,122879],[122887,122887],[122905,122906],[122914,122914],[122917,122917],[122923,122927],[122990,123022],[123024,123135],[123181,123183],[123198,123199],[123210,123213],[123216,123535],[123567,123583],[123642,123646],[123648,124111],[124154,124367],[124411,124414],[124416,124607],[124639,124639],[124662,124669],[124672,124895],[124903,124903],[124908,124908],[124911,124911],[124927,124927],[125125,125126],[125143,125183],[125260,125263],[125274,125277],[125280,126064],[126133,126208],[126270,126463],[126468,126468],[126496,126496],[126499,126499],[126501,126502],[126504,126504],[126515,126515],[126520,126520],[126522,126522],[126524,126529],[126531,126534],[126536,126536],[126538,126538],[126540,126540],[126544,126544],[126547,126547],[126549,126550],[126552,126552],[126554,126554],[126556,126556],[126558,126558],[126560,126560],[126563,126563],[126565,126566],[126571,126571],[126579,126579],[126584,126584],[126589,126589],[126591,126591],[126602,126602],[126620,126624],[126628,126628],[126634,126634],[126652,126703],[126706,126975],[127020,127023],[127124,127135],[127151,127152],[127168,127168],[127184,127184],[127222,127231],[127406,127461],[127491,127503],[127548,127551],[127561,127567],[127570,127583],[127590,127743],[128729,128731],[128749,128751],[128765,128767],[128986,128991],[129004,129007],[129009,129023],[129036,129039],[129096,129103],[129114,129119],[129160,129167],[129198,129199],[129212,129215],[129218,129231],[129241,129279],[129624,129631],[129646,129647],[129661,129663],[129675,129677],[129735,129735],[129737,129740],[129757,129758],[129771,129774],[129785,129791],[129939,129939],[130043,131071],[173792,173823],[178206,178207],[183982,183983],[191457,191471],[192094,194559],[195102,196607],[201547,201551],[210042,917759],[918000,1114111]]\",\n  \"CI\": \"[[39,39],[46,46],[58,58],[94,94],[96,96],[168,168],[173,173],[175,175],[180,180],[183,184],[688,879],[884,885],[890,890],[900,901],[903,903],[1155,1161],[1369,1369],[1375,1375],[1425,1469],[1471,1471],[1473,1474],[1476,1477],[1479,1479],[1524,1524],[1536,1541],[1552,1562],[1564,1564],[1600,1600],[1611,1631],[1648,1648],[1750,1757],[1759,1768],[1770,1773],[1807,1807],[1809,1809],[1840,1866],[1958,1968],[2027,2037],[2042,2042],[2045,2045],[2070,2093],[2137,2139],[2184,2184],[2192,2193],[2199,2207],[2249,2306],[2362,2362],[2364,2364],[2369,2376],[2381,2381],[2385,2391],[2402,2403],[2417,2417],[2433,2433],[2492,2492],[2497,2500],[2509,2509],[2530,2531],[2558,2558],[2561,2562],[2620,2620],[2625,2626],[2631,2632],[2635,2637],[2641,2641],[2672,2673],[2677,2677],[2689,2690],[2748,2748],[2753,2757],[2759,2760],[2765,2765],[2786,2787],[2810,2815],[2817,2817],[2876,2876],[2879,2879],[2881,2884],[2893,2893],[2901,2902],[2914,2915],[2946,2946],[3008,3008],[3021,3021],[3072,3072],[3076,3076],[3132,3132],[3134,3136],[3142,3144],[3146,3149],[3157,3158],[3170,3171],[3201,3201],[3260,3260],[3263,3263],[3270,3270],[3276,3277],[3298,3299],[3328,3329],[3387,3388],[3393,3396],[3405,3405],[3426,3427],[3457,3457],[3530,3530],[3538,3540],[3542,3542],[3633,3633],[3636,3642],[3654,3662],[3761,3761],[3764,3772],[3782,3782],[3784,3790],[3864,3865],[3893,3893],[3895,3895],[3897,3897],[3953,3966],[3968,3972],[3974,3975],[3981,3991],[3993,4028],[4038,4038],[4141,4144],[4146,4151],[4153,4154],[4157,4158],[4184,4185],[4190,4192],[4209,4212],[4226,4226],[4229,4230],[4237,4237],[4253,4253],[4348,4348],[4957,4959],[5906,5908],[5938,5939],[5970,5971],[6002,6003],[6068,6069],[6071,6077],[6086,6086],[6089,6099],[6103,6103],[6109,6109],[6155,6159],[6211,6211],[6277,6278],[6313,6313],[6432,6434],[6439,6440],[6450,6450],[6457,6459],[6679,6680],[6683,6683],[6742,6742],[6744,6750],[6752,6752],[6754,6754],[6757,6764],[6771,6780],[6783,6783],[6823,6823],[6832,6877],[6880,6891],[6912,6915],[6964,6964],[6966,6970],[6972,6972],[6978,6978],[7019,7027],[7040,7041],[7074,7077],[7080,7081],[7083,7085],[7142,7142],[7144,7145],[7149,7149],[7151,7153],[7212,7219],[7222,7223],[7288,7293],[7376,7378],[7380,7392],[7394,7400],[7405,7405],[7412,7412],[7416,7417],[7468,7530],[7544,7544],[7579,7679],[8125,8125],[8127,8129],[8141,8143],[8157,8159],[8173,8175],[8189,8190],[8203,8207],[8216,8217],[8228,8228],[8231,8231],[8234,8238],[8288,8292],[8294,8303],[8305,8305],[8319,8319],[8336,8348],[8400,8432],[11388,11389],[11503,11505],[11631,11631],[11647,11647],[11744,11775],[11823,11823],[12293,12293],[12330,12333],[12337,12341],[12347,12347],[12441,12446],[12540,12542],[40981,40981],[42232,42237],[42508,42508],[42607,42610],[42612,42621],[42623,42623],[42652,42655],[42736,42737],[42752,42785],[42864,42864],[42888,42890],[42993,42996],[43000,43001],[43010,43010],[43014,43014],[43019,43019],[43045,43046],[43052,43052],[43204,43205],[43232,43249],[43263,43263],[43302,43309],[43335,43345],[43392,43394],[43443,43443],[43446,43449],[43452,43453],[43471,43471],[43493,43494],[43561,43566],[43569,43570],[43573,43574],[43587,43587],[43596,43596],[43632,43632],[43644,43644],[43696,43696],[43698,43700],[43703,43704],[43710,43711],[43713,43713],[43741,43741],[43756,43757],[43763,43764],[43766,43766],[43867,43871],[43881,43883],[44005,44005],[44008,44008],[44013,44013],[64286,64286],[64434,64450],[65024,65039],[65043,65043],[65056,65071],[65106,65106],[65109,65109],[65279,65279],[65287,65287],[65294,65294],[65306,65306],[65342,65342],[65344,65344],[65392,65392],[65438,65439],[65507,65507],[65529,65531],[66045,66045],[66272,66272],[66422,66426],[67456,67461],[67463,67504],[67506,67514],[68097,68099],[68101,68102],[68108,68111],[68152,68154],[68159,68159],[68325,68326],[68900,68903],[68942,68942],[68969,68973],[68975,68975],[69291,69292],[69317,69317],[69370,69375],[69446,69456],[69506,69509],[69633,69633],[69688,69702],[69744,69744],[69747,69748],[69759,69761],[69811,69814],[69817,69818],[69821,69821],[69826,69826],[69837,69837],[69888,69890],[69927,69931],[69933,69940],[70003,70003],[70016,70017],[70070,70078],[70089,70092],[70095,70095],[70191,70193],[70196,70196],[70198,70199],[70206,70206],[70209,70209],[70367,70367],[70371,70378],[70400,70401],[70459,70460],[70464,70464],[70502,70508],[70512,70516],[70587,70592],[70606,70606],[70608,70608],[70610,70610],[70625,70626],[70712,70719],[70722,70724],[70726,70726],[70750,70750],[70835,70840],[70842,70842],[70847,70848],[70850,70851],[71090,71093],[71100,71101],[71103,71104],[71132,71133],[71219,71226],[71229,71229],[71231,71232],[71339,71339],[71341,71341],[71344,71349],[71351,71351],[71453,71453],[71455,71455],[71458,71461],[71463,71467],[71727,71735],[71737,71738],[71995,71996],[71998,71998],[72003,72003],[72148,72151],[72154,72155],[72160,72160],[72193,72202],[72243,72248],[72251,72254],[72263,72263],[72273,72278],[72281,72283],[72330,72342],[72344,72345],[72544,72544],[72546,72548],[72550,72550],[72752,72758],[72760,72765],[72767,72767],[72850,72871],[72874,72880],[72882,72883],[72885,72886],[73009,73014],[73018,73018],[73020,73021],[73023,73029],[73031,73031],[73104,73105],[73109,73109],[73111,73111],[73177,73177],[73459,73460],[73472,73473],[73526,73530],[73536,73536],[73538,73538],[73562,73562],[78896,78912],[78919,78933],[90398,90409],[90413,90415],[92912,92916],[92976,92982],[92992,92995],[93504,93506],[93547,93548],[94031,94031],[94095,94111],[94176,94177],[94179,94180],[94194,94195],[110576,110579],[110581,110587],[110589,110590],[113821,113822],[113824,113827],[118528,118573],[118576,118598],[119143,119145],[119155,119170],[119173,119179],[119210,119213],[119362,119364],[121344,121398],[121403,121452],[121461,121461],[121476,121476],[121499,121503],[121505,121519],[122880,122886],[122888,122904],[122907,122913],[122915,122916],[122918,122922],[122928,122989],[123023,123023],[123184,123197],[123566,123566],[123628,123631],[124139,124143],[124398,124399],[124643,124643],[124646,124646],[124654,124655],[124661,124661],[124671,124671],[125136,125142],[125252,125259],[127995,127999],[917505,917505],[917536,917631],[917760,917999]]\",\n  \"CWCF\": \"[[65,90],[181,181],[192,214],[216,223],[256,256],[258,258],[260,260],[262,262],[264,264],[266,266],[268,268],[270,270],[272,272],[274,274],[276,276],[278,278],[280,280],[282,282],[284,284],[286,286],[288,288],[290,290],[292,292],[294,294],[296,296],[298,298],[300,300],[302,302],[304,304],[306,306],[308,308],[310,310],[313,313],[315,315],[317,317],[319,319],[321,321],[323,323],[325,325],[327,327],[329,330],[332,332],[334,334],[336,336],[338,338],[340,340],[342,342],[344,344],[346,346],[348,348],[350,350],[352,352],[354,354],[356,356],[358,358],[360,360],[362,362],[364,364],[366,366],[368,368],[370,370],[372,372],[374,374],[376,377],[379,379],[381,381],[383,383],[385,386],[388,388],[390,391],[393,395],[398,401],[403,404],[406,408],[412,413],[415,416],[418,418],[420,420],[422,423],[425,425],[428,428],[430,431],[433,435],[437,437],[439,440],[444,444],[452,453],[455,456],[458,459],[461,461],[463,463],[465,465],[467,467],[469,469],[471,471],[473,473],[475,475],[478,478],[480,480],[482,482],[484,484],[486,486],[488,488],[490,490],[492,492],[494,494],[497,498],[500,500],[502,504],[506,506],[508,508],[510,510],[512,512],[514,514],[516,516],[518,518],[520,520],[522,522],[524,524],[526,526],[528,528],[530,530],[532,532],[534,534],[536,536],[538,538],[540,540],[542,542],[544,544],[546,546],[548,548],[550,550],[552,552],[554,554],[556,556],[558,558],[560,560],[562,562],[570,571],[573,574],[577,577],[579,582],[584,584],[586,586],[588,588],[590,590],[837,837],[880,880],[882,882],[886,886],[895,895],[902,902],[904,906],[908,908],[910,911],[913,929],[931,939],[962,962],[975,977],[981,982],[984,984],[986,986],[988,988],[990,990],[992,992],[994,994],[996,996],[998,998],[1000,1000],[1002,1002],[1004,1004],[1006,1006],[1008,1009],[1012,1013],[1015,1015],[1017,1018],[1021,1071],[1120,1120],[1122,1122],[1124,1124],[1126,1126],[1128,1128],[1130,1130],[1132,1132],[1134,1134],[1136,1136],[1138,1138],[1140,1140],[1142,1142],[1144,1144],[1146,1146],[1148,1148],[1150,1150],[1152,1152],[1162,1162],[1164,1164],[1166,1166],[1168,1168],[1170,1170],[1172,1172],[1174,1174],[1176,1176],[1178,1178],[1180,1180],[1182,1182],[1184,1184],[1186,1186],[1188,1188],[1190,1190],[1192,1192],[1194,1194],[1196,1196],[1198,1198],[1200,1200],[1202,1202],[1204,1204],[1206,1206],[1208,1208],[1210,1210],[1212,1212],[1214,1214],[1216,1217],[1219,1219],[1221,1221],[1223,1223],[1225,1225],[1227,1227],[1229,1229],[1232,1232],[1234,1234],[1236,1236],[1238,1238],[1240,1240],[1242,1242],[1244,1244],[1246,1246],[1248,1248],[1250,1250],[1252,1252],[1254,1254],[1256,1256],[1258,1258],[1260,1260],[1262,1262],[1264,1264],[1266,1266],[1268,1268],[1270,1270],[1272,1272],[1274,1274],[1276,1276],[1278,1278],[1280,1280],[1282,1282],[1284,1284],[1286,1286],[1288,1288],[1290,1290],[1292,1292],[1294,1294],[1296,1296],[1298,1298],[1300,1300],[1302,1302],[1304,1304],[1306,1306],[1308,1308],[1310,1310],[1312,1312],[1314,1314],[1316,1316],[1318,1318],[1320,1320],[1322,1322],[1324,1324],[1326,1326],[1329,1366],[1415,1415],[4256,4293],[4295,4295],[4301,4301],[5112,5117],[7296,7305],[7312,7354],[7357,7359],[7680,7680],[7682,7682],[7684,7684],[7686,7686],[7688,7688],[7690,7690],[7692,7692],[7694,7694],[7696,7696],[7698,7698],[7700,7700],[7702,7702],[7704,7704],[7706,7706],[7708,7708],[7710,7710],[7712,7712],[7714,7714],[7716,7716],[7718,7718],[7720,7720],[7722,7722],[7724,7724],[7726,7726],[7728,7728],[7730,7730],[7732,7732],[7734,7734],[7736,7736],[7738,7738],[7740,7740],[7742,7742],[7744,7744],[7746,7746],[7748,7748],[7750,7750],[7752,7752],[7754,7754],[7756,7756],[7758,7758],[7760,7760],[7762,7762],[7764,7764],[7766,7766],[7768,7768],[7770,7770],[7772,7772],[7774,7774],[7776,7776],[7778,7778],[7780,7780],[7782,7782],[7784,7784],[7786,7786],[7788,7788],[7790,7790],[7792,7792],[7794,7794],[7796,7796],[7798,7798],[7800,7800],[7802,7802],[7804,7804],[7806,7806],[7808,7808],[7810,7810],[7812,7812],[7814,7814],[7816,7816],[7818,7818],[7820,7820],[7822,7822],[7824,7824],[7826,7826],[7828,7828],[7834,7835],[7838,7838],[7840,7840],[7842,7842],[7844,7844],[7846,7846],[7848,7848],[7850,7850],[7852,7852],[7854,7854],[7856,7856],[7858,7858],[7860,7860],[7862,7862],[7864,7864],[7866,7866],[7868,7868],[7870,7870],[7872,7872],[7874,7874],[7876,7876],[7878,7878],[7880,7880],[7882,7882],[7884,7884],[7886,7886],[7888,7888],[7890,7890],[7892,7892],[7894,7894],[7896,7896],[7898,7898],[7900,7900],[7902,7902],[7904,7904],[7906,7906],[7908,7908],[7910,7910],[7912,7912],[7914,7914],[7916,7916],[7918,7918],[7920,7920],[7922,7922],[7924,7924],[7926,7926],[7928,7928],[7930,7930],[7932,7932],[7934,7934],[7944,7951],[7960,7965],[7976,7983],[7992,7999],[8008,8013],[8025,8025],[8027,8027],[8029,8029],[8031,8031],[8040,8047],[8064,8111],[8114,8116],[8119,8124],[8130,8132],[8135,8140],[8152,8155],[8168,8172],[8178,8180],[8183,8188],[8486,8486],[8490,8491],[8498,8498],[8544,8559],[8579,8579],[9398,9423],[11264,11311],[11360,11360],[11362,11364],[11367,11367],[11369,11369],[11371,11371],[11373,11376],[11378,11378],[11381,11381],[11390,11392],[11394,11394],[11396,11396],[11398,11398],[11400,11400],[11402,11402],[11404,11404],[11406,11406],[11408,11408],[11410,11410],[11412,11412],[11414,11414],[11416,11416],[11418,11418],[11420,11420],[11422,11422],[11424,11424],[11426,11426],[11428,11428],[11430,11430],[11432,11432],[11434,11434],[11436,11436],[11438,11438],[11440,11440],[11442,11442],[11444,11444],[11446,11446],[11448,11448],[11450,11450],[11452,11452],[11454,11454],[11456,11456],[11458,11458],[11460,11460],[11462,11462],[11464,11464],[11466,11466],[11468,11468],[11470,11470],[11472,11472],[11474,11474],[11476,11476],[11478,11478],[11480,11480],[11482,11482],[11484,11484],[11486,11486],[11488,11488],[11490,11490],[11499,11499],[11501,11501],[11506,11506],[42560,42560],[42562,42562],[42564,42564],[42566,42566],[42568,42568],[42570,42570],[42572,42572],[42574,42574],[42576,42576],[42578,42578],[42580,42580],[42582,42582],[42584,42584],[42586,42586],[42588,42588],[42590,42590],[42592,42592],[42594,42594],[42596,42596],[42598,42598],[42600,42600],[42602,42602],[42604,42604],[42624,42624],[42626,42626],[42628,42628],[42630,42630],[42632,42632],[42634,42634],[42636,42636],[42638,42638],[42640,42640],[42642,42642],[42644,42644],[42646,42646],[42648,42648],[42650,42650],[42786,42786],[42788,42788],[42790,42790],[42792,42792],[42794,42794],[42796,42796],[42798,42798],[42802,42802],[42804,42804],[42806,42806],[42808,42808],[42810,42810],[42812,42812],[42814,42814],[42816,42816],[42818,42818],[42820,42820],[42822,42822],[42824,42824],[42826,42826],[42828,42828],[42830,42830],[42832,42832],[42834,42834],[42836,42836],[42838,42838],[42840,42840],[42842,42842],[42844,42844],[42846,42846],[42848,42848],[42850,42850],[42852,42852],[42854,42854],[42856,42856],[42858,42858],[42860,42860],[42862,42862],[42873,42873],[42875,42875],[42877,42878],[42880,42880],[42882,42882],[42884,42884],[42886,42886],[42891,42891],[42893,42893],[42896,42896],[42898,42898],[42902,42902],[42904,42904],[42906,42906],[42908,42908],[42910,42910],[42912,42912],[42914,42914],[42916,42916],[42918,42918],[42920,42920],[42922,42926],[42928,42932],[42934,42934],[42936,42936],[42938,42938],[42940,42940],[42942,42942],[42944,42944],[42946,42946],[42948,42951],[42953,42953],[42955,42956],[42958,42958],[42960,42960],[42962,42962],[42964,42964],[42966,42966],[42968,42968],[42970,42970],[42972,42972],[42997,42997],[43888,43967],[64256,64262],[64275,64279],[65313,65338],[66560,66599],[66736,66771],[66928,66938],[66940,66954],[66956,66962],[66964,66965],[68736,68786],[68944,68965],[71840,71871],[93760,93791],[93856,93880],[125184,125217]]\",\n  \"CWCM\": \"[[65,90],[97,122],[181,181],[192,214],[216,246],[248,311],[313,396],[398,425],[428,441],[444,445],[447,447],[452,544],[546,563],[570,596],[598,599],[601,601],[603,604],[608,609],[611,614],[616,620],[623,623],[625,626],[629,629],[637,637],[640,640],[642,643],[647,652],[658,658],[669,670],[837,837],[880,883],[886,887],[891,893],[895,895],[902,902],[904,906],[908,908],[910,929],[931,977],[981,1013],[1015,1019],[1021,1153],[1162,1327],[1329,1366],[1377,1415],[4256,4293],[4295,4295],[4301,4301],[4304,4346],[4349,4351],[5024,5109],[5112,5117],[7296,7306],[7312,7354],[7357,7359],[7545,7545],[7549,7549],[7566,7566],[7680,7835],[7838,7838],[7840,7957],[7960,7965],[7968,8005],[8008,8013],[8016,8023],[8025,8025],[8027,8027],[8029,8029],[8031,8061],[8064,8116],[8118,8124],[8126,8126],[8130,8132],[8134,8140],[8144,8147],[8150,8155],[8160,8172],[8178,8180],[8182,8188],[8486,8486],[8490,8491],[8498,8498],[8526,8526],[8544,8575],[8579,8580],[9398,9449],[11264,11376],[11378,11379],[11381,11382],[11390,11491],[11499,11502],[11506,11507],[11520,11557],[11559,11559],[11565,11565],[42560,42605],[42624,42651],[42786,42799],[42802,42863],[42873,42887],[42891,42893],[42896,42900],[42902,42926],[42928,42972],[42997,42998],[43859,43859],[43888,43967],[64256,64262],[64275,64279],[65313,65338],[65345,65370],[66560,66639],[66736,66771],[66776,66811],[66928,66938],[66940,66954],[66956,66962],[66964,66965],[66967,66977],[66979,66993],[66995,67001],[67003,67004],[68736,68786],[68800,68850],[68944,68965],[68976,68997],[71840,71903],[93760,93823],[93856,93880],[93883,93907],[125184,125251]]\",\n  \"CWKCF\": \"[[65,90],[160,160],[168,168],[170,170],[173,173],[175,175],[178,181],[184,186],[188,190],[192,214],[216,223],[256,256],[258,258],[260,260],[262,262],[264,264],[266,266],[268,268],[270,270],[272,272],[274,274],[276,276],[278,278],[280,280],[282,282],[284,284],[286,286],[288,288],[290,290],[292,292],[294,294],[296,296],[298,298],[300,300],[302,302],[304,304],[306,308],[310,310],[313,313],[315,315],[317,317],[319,321],[323,323],[325,325],[327,327],[329,330],[332,332],[334,334],[336,336],[338,338],[340,340],[342,342],[344,344],[346,346],[348,348],[350,350],[352,352],[354,354],[356,356],[358,358],[360,360],[362,362],[364,364],[366,366],[368,368],[370,370],[372,372],[374,374],[376,377],[379,379],[381,381],[383,383],[385,386],[388,388],[390,391],[393,395],[398,401],[403,404],[406,408],[412,413],[415,416],[418,418],[420,420],[422,423],[425,425],[428,428],[430,431],[433,435],[437,437],[439,440],[444,444],[452,461],[463,463],[465,465],[467,467],[469,469],[471,471],[473,473],[475,475],[478,478],[480,480],[482,482],[484,484],[486,486],[488,488],[490,490],[492,492],[494,494],[497,500],[502,504],[506,506],[508,508],[510,510],[512,512],[514,514],[516,516],[518,518],[520,520],[522,522],[524,524],[526,526],[528,528],[530,530],[532,532],[534,534],[536,536],[538,538],[540,540],[542,542],[544,544],[546,546],[548,548],[550,550],[552,552],[554,554],[556,556],[558,558],[560,560],[562,562],[570,571],[573,574],[577,577],[579,582],[584,584],[586,586],[588,588],[590,590],[688,696],[728,733],[736,740],[832,833],[835,837],[847,847],[880,880],[882,882],[884,884],[886,886],[890,890],[894,895],[900,906],[908,908],[910,911],[913,929],[931,939],[962,962],[975,982],[984,984],[986,986],[988,988],[990,990],[992,992],[994,994],[996,996],[998,998],[1000,1000],[1002,1002],[1004,1004],[1006,1006],[1008,1010],[1012,1013],[1015,1015],[1017,1018],[1021,1071],[1120,1120],[1122,1122],[1124,1124],[1126,1126],[1128,1128],[1130,1130],[1132,1132],[1134,1134],[1136,1136],[1138,1138],[1140,1140],[1142,1142],[1144,1144],[1146,1146],[1148,1148],[1150,1150],[1152,1152],[1162,1162],[1164,1164],[1166,1166],[1168,1168],[1170,1170],[1172,1172],[1174,1174],[1176,1176],[1178,1178],[1180,1180],[1182,1182],[1184,1184],[1186,1186],[1188,1188],[1190,1190],[1192,1192],[1194,1194],[1196,1196],[1198,1198],[1200,1200],[1202,1202],[1204,1204],[1206,1206],[1208,1208],[1210,1210],[1212,1212],[1214,1214],[1216,1217],[1219,1219],[1221,1221],[1223,1223],[1225,1225],[1227,1227],[1229,1229],[1232,1232],[1234,1234],[1236,1236],[1238,1238],[1240,1240],[1242,1242],[1244,1244],[1246,1246],[1248,1248],[1250,1250],[1252,1252],[1254,1254],[1256,1256],[1258,1258],[1260,1260],[1262,1262],[1264,1264],[1266,1266],[1268,1268],[1270,1270],[1272,1272],[1274,1274],[1276,1276],[1278,1278],[1280,1280],[1282,1282],[1284,1284],[1286,1286],[1288,1288],[1290,1290],[1292,1292],[1294,1294],[1296,1296],[1298,1298],[1300,1300],[1302,1302],[1304,1304],[1306,1306],[1308,1308],[1310,1310],[1312,1312],[1314,1314],[1316,1316],[1318,1318],[1320,1320],[1322,1322],[1324,1324],[1326,1326],[1329,1366],[1415,1415],[1564,1564],[1653,1656],[2392,2399],[2524,2525],[2527,2527],[2611,2611],[2614,2614],[2649,2651],[2654,2654],[2908,2909],[3635,3635],[3763,3763],[3804,3805],[3852,3852],[3907,3907],[3917,3917],[3922,3922],[3927,3927],[3932,3932],[3945,3945],[3955,3955],[3957,3961],[3969,3969],[3987,3987],[3997,3997],[4002,4002],[4007,4007],[4012,4012],[4025,4025],[4256,4293],[4295,4295],[4301,4301],[4348,4348],[4447,4448],[5112,5117],[6068,6069],[6155,6159],[7296,7305],[7312,7354],[7357,7359],[7468,7470],[7472,7482],[7484,7501],[7503,7530],[7544,7544],[7579,7615],[7680,7680],[7682,7682],[7684,7684],[7686,7686],[7688,7688],[7690,7690],[7692,7692],[7694,7694],[7696,7696],[7698,7698],[7700,7700],[7702,7702],[7704,7704],[7706,7706],[7708,7708],[7710,7710],[7712,7712],[7714,7714],[7716,7716],[7718,7718],[7720,7720],[7722,7722],[7724,7724],[7726,7726],[7728,7728],[7730,7730],[7732,7732],[7734,7734],[7736,7736],[7738,7738],[7740,7740],[7742,7742],[7744,7744],[7746,7746],[7748,7748],[7750,7750],[7752,7752],[7754,7754],[7756,7756],[7758,7758],[7760,7760],[7762,7762],[7764,7764],[7766,7766],[7768,7768],[7770,7770],[7772,7772],[7774,7774],[7776,7776],[7778,7778],[7780,7780],[7782,7782],[7784,7784],[7786,7786],[7788,7788],[7790,7790],[7792,7792],[7794,7794],[7796,7796],[7798,7798],[7800,7800],[7802,7802],[7804,7804],[7806,7806],[7808,7808],[7810,7810],[7812,7812],[7814,7814],[7816,7816],[7818,7818],[7820,7820],[7822,7822],[7824,7824],[7826,7826],[7828,7828],[7834,7835],[7838,7838],[7840,7840],[7842,7842],[7844,7844],[7846,7846],[7848,7848],[7850,7850],[7852,7852],[7854,7854],[7856,7856],[7858,7858],[7860,7860],[7862,7862],[7864,7864],[7866,7866],[7868,7868],[7870,7870],[7872,7872],[7874,7874],[7876,7876],[7878,7878],[7880,7880],[7882,7882],[7884,7884],[7886,7886],[7888,7888],[7890,7890],[7892,7892],[7894,7894],[7896,7896],[7898,7898],[7900,7900],[7902,7902],[7904,7904],[7906,7906],[7908,7908],[7910,7910],[7912,7912],[7914,7914],[7916,7916],[7918,7918],[7920,7920],[7922,7922],[7924,7924],[7926,7926],[7928,7928],[7930,7930],[7932,7932],[7934,7934],[7944,7951],[7960,7965],[7976,7983],[7992,7999],[8008,8013],[8025,8025],[8027,8027],[8029,8029],[8031,8031],[8040,8047],[8049,8049],[8051,8051],[8053,8053],[8055,8055],[8057,8057],[8059,8059],[8061,8061],[8064,8111],[8114,8116],[8119,8132],[8135,8143],[8147,8147],[8152,8155],[8157,8159],[8163,8163],[8168,8175],[8178,8180],[8183,8190],[8192,8207],[8209,8209],[8215,8215],[8228,8230],[8234,8239],[8243,8244],[8246,8247],[8252,8252],[8254,8254],[8263,8265],[8279,8279],[8287,8305],[8308,8334],[8336,8348],[8360,8360],[8448,8451],[8453,8455],[8457,8467],[8469,8470],[8473,8477],[8480,8482],[8484,8484],[8486,8486],[8488,8488],[8490,8493],[8495,8505],[8507,8512],[8517,8521],[8528,8575],[8579,8579],[8585,8585],[8748,8749],[8751,8752],[9001,9002],[9312,9450],[10764,10764],[10868,10870],[10972,10972],[11264,11311],[11360,11360],[11362,11364],[11367,11367],[11369,11369],[11371,11371],[11373,11376],[11378,11378],[11381,11381],[11388,11392],[11394,11394],[11396,11396],[11398,11398],[11400,11400],[11402,11402],[11404,11404],[11406,11406],[11408,11408],[11410,11410],[11412,11412],[11414,11414],[11416,11416],[11418,11418],[11420,11420],[11422,11422],[11424,11424],[11426,11426],[11428,11428],[11430,11430],[11432,11432],[11434,11434],[11436,11436],[11438,11438],[11440,11440],[11442,11442],[11444,11444],[11446,11446],[11448,11448],[11450,11450],[11452,11452],[11454,11454],[11456,11456],[11458,11458],[11460,11460],[11462,11462],[11464,11464],[11466,11466],[11468,11468],[11470,11470],[11472,11472],[11474,11474],[11476,11476],[11478,11478],[11480,11480],[11482,11482],[11484,11484],[11486,11486],[11488,11488],[11490,11490],[11499,11499],[11501,11501],[11506,11506],[11631,11631],[11935,11935],[12019,12019],[12032,12245],[12288,12288],[12342,12342],[12344,12346],[12443,12444],[12447,12447],[12543,12543],[12593,12686],[12690,12703],[12800,12830],[12832,12871],[12880,12926],[12928,13311],[42560,42560],[42562,42562],[42564,42564],[42566,42566],[42568,42568],[42570,42570],[42572,42572],[42574,42574],[42576,42576],[42578,42578],[42580,42580],[42582,42582],[42584,42584],[42586,42586],[42588,42588],[42590,42590],[42592,42592],[42594,42594],[42596,42596],[42598,42598],[42600,42600],[42602,42602],[42604,42604],[42624,42624],[42626,42626],[42628,42628],[42630,42630],[42632,42632],[42634,42634],[42636,42636],[42638,42638],[42640,42640],[42642,42642],[42644,42644],[42646,42646],[42648,42648],[42650,42650],[42652,42653],[42786,42786],[42788,42788],[42790,42790],[42792,42792],[42794,42794],[42796,42796],[42798,42798],[42802,42802],[42804,42804],[42806,42806],[42808,42808],[42810,42810],[42812,42812],[42814,42814],[42816,42816],[42818,42818],[42820,42820],[42822,42822],[42824,42824],[42826,42826],[42828,42828],[42830,42830],[42832,42832],[42834,42834],[42836,42836],[42838,42838],[42840,42840],[42842,42842],[42844,42844],[42846,42846],[42848,42848],[42850,42850],[42852,42852],[42854,42854],[42856,42856],[42858,42858],[42860,42860],[42862,42862],[42864,42864],[42873,42873],[42875,42875],[42877,42878],[42880,42880],[42882,42882],[42884,42884],[42886,42886],[42891,42891],[42893,42893],[42896,42896],[42898,42898],[42902,42902],[42904,42904],[42906,42906],[42908,42908],[42910,42910],[42912,42912],[42914,42914],[42916,42916],[42918,42918],[42920,42920],[42922,42926],[42928,42932],[42934,42934],[42936,42936],[42938,42938],[42940,42940],[42942,42942],[42944,42944],[42946,42946],[42948,42951],[42953,42953],[42955,42956],[42958,42958],[42960,42960],[42962,42962],[42964,42964],[42966,42966],[42968,42968],[42970,42970],[42972,42972],[42993,42997],[43000,43001],[43868,43871],[43881,43881],[43888,43967],[63744,64013],[64016,64016],[64018,64018],[64021,64030],[64032,64032],[64034,64034],[64037,64038],[64042,64109],[64112,64217],[64256,64262],[64275,64279],[64285,64285],[64287,64310],[64312,64316],[64318,64318],[64320,64321],[64323,64324],[64326,64433],[64467,64829],[64848,64911],[64914,64967],[65008,65020],[65024,65049],[65072,65092],[65095,65106],[65108,65126],[65128,65131],[65136,65138],[65140,65140],[65142,65276],[65279,65279],[65281,65470],[65474,65479],[65482,65487],[65490,65495],[65498,65500],[65504,65510],[65512,65518],[65520,65528],[66560,66599],[66736,66771],[66928,66938],[66940,66954],[66956,66962],[66964,66965],[67457,67461],[67463,67504],[67506,67514],[68736,68786],[68944,68965],[71840,71871],[93760,93791],[93856,93880],[113824,113827],[117974,118009],[119134,119140],[119155,119162],[119227,119232],[119808,119892],[119894,119964],[119966,119967],[119970,119970],[119973,119974],[119977,119980],[119982,119993],[119995,119995],[119997,120003],[120005,120069],[120071,120074],[120077,120084],[120086,120092],[120094,120121],[120123,120126],[120128,120132],[120134,120134],[120138,120144],[120146,120485],[120488,120779],[120782,120831],[122928,122989],[125184,125217],[126464,126467],[126469,126495],[126497,126498],[126500,126500],[126503,126503],[126505,126514],[126516,126519],[126521,126521],[126523,126523],[126530,126530],[126535,126535],[126537,126537],[126539,126539],[126541,126543],[126545,126546],[126548,126548],[126551,126551],[126553,126553],[126555,126555],[126557,126557],[126559,126559],[126561,126562],[126564,126564],[126567,126570],[126572,126578],[126580,126583],[126585,126588],[126590,126590],[126592,126601],[126603,126619],[126625,126627],[126629,126633],[126635,126651],[127232,127242],[127248,127278],[127280,127311],[127338,127340],[127376,127376],[127488,127490],[127504,127547],[127552,127560],[127568,127569],[130032,130041],[194560,195101],[917504,921599]]\",\n  \"CWL\": \"[[65,90],[192,214],[216,222],[256,256],[258,258],[260,260],[262,262],[264,264],[266,266],[268,268],[270,270],[272,272],[274,274],[276,276],[278,278],[280,280],[282,282],[284,284],[286,286],[288,288],[290,290],[292,292],[294,294],[296,296],[298,298],[300,300],[302,302],[304,304],[306,306],[308,308],[310,310],[313,313],[315,315],[317,317],[319,319],[321,321],[323,323],[325,325],[327,327],[330,330],[332,332],[334,334],[336,336],[338,338],[340,340],[342,342],[344,344],[346,346],[348,348],[350,350],[352,352],[354,354],[356,356],[358,358],[360,360],[362,362],[364,364],[366,366],[368,368],[370,370],[372,372],[374,374],[376,377],[379,379],[381,381],[385,386],[388,388],[390,391],[393,395],[398,401],[403,404],[406,408],[412,413],[415,416],[418,418],[420,420],[422,423],[425,425],[428,428],[430,431],[433,435],[437,437],[439,440],[444,444],[452,453],[455,456],[458,459],[461,461],[463,463],[465,465],[467,467],[469,469],[471,471],[473,473],[475,475],[478,478],[480,480],[482,482],[484,484],[486,486],[488,488],[490,490],[492,492],[494,494],[497,498],[500,500],[502,504],[506,506],[508,508],[510,510],[512,512],[514,514],[516,516],[518,518],[520,520],[522,522],[524,524],[526,526],[528,528],[530,530],[532,532],[534,534],[536,536],[538,538],[540,540],[542,542],[544,544],[546,546],[548,548],[550,550],[552,552],[554,554],[556,556],[558,558],[560,560],[562,562],[570,571],[573,574],[577,577],[579,582],[584,584],[586,586],[588,588],[590,590],[880,880],[882,882],[886,886],[895,895],[902,902],[904,906],[908,908],[910,911],[913,929],[931,939],[975,975],[984,984],[986,986],[988,988],[990,990],[992,992],[994,994],[996,996],[998,998],[1000,1000],[1002,1002],[1004,1004],[1006,1006],[1012,1012],[1015,1015],[1017,1018],[1021,1071],[1120,1120],[1122,1122],[1124,1124],[1126,1126],[1128,1128],[1130,1130],[1132,1132],[1134,1134],[1136,1136],[1138,1138],[1140,1140],[1142,1142],[1144,1144],[1146,1146],[1148,1148],[1150,1150],[1152,1152],[1162,1162],[1164,1164],[1166,1166],[1168,1168],[1170,1170],[1172,1172],[1174,1174],[1176,1176],[1178,1178],[1180,1180],[1182,1182],[1184,1184],[1186,1186],[1188,1188],[1190,1190],[1192,1192],[1194,1194],[1196,1196],[1198,1198],[1200,1200],[1202,1202],[1204,1204],[1206,1206],[1208,1208],[1210,1210],[1212,1212],[1214,1214],[1216,1217],[1219,1219],[1221,1221],[1223,1223],[1225,1225],[1227,1227],[1229,1229],[1232,1232],[1234,1234],[1236,1236],[1238,1238],[1240,1240],[1242,1242],[1244,1244],[1246,1246],[1248,1248],[1250,1250],[1252,1252],[1254,1254],[1256,1256],[1258,1258],[1260,1260],[1262,1262],[1264,1264],[1266,1266],[1268,1268],[1270,1270],[1272,1272],[1274,1274],[1276,1276],[1278,1278],[1280,1280],[1282,1282],[1284,1284],[1286,1286],[1288,1288],[1290,1290],[1292,1292],[1294,1294],[1296,1296],[1298,1298],[1300,1300],[1302,1302],[1304,1304],[1306,1306],[1308,1308],[1310,1310],[1312,1312],[1314,1314],[1316,1316],[1318,1318],[1320,1320],[1322,1322],[1324,1324],[1326,1326],[1329,1366],[4256,4293],[4295,4295],[4301,4301],[5024,5109],[7305,7305],[7312,7354],[7357,7359],[7680,7680],[7682,7682],[7684,7684],[7686,7686],[7688,7688],[7690,7690],[7692,7692],[7694,7694],[7696,7696],[7698,7698],[7700,7700],[7702,7702],[7704,7704],[7706,7706],[7708,7708],[7710,7710],[7712,7712],[7714,7714],[7716,7716],[7718,7718],[7720,7720],[7722,7722],[7724,7724],[7726,7726],[7728,7728],[7730,7730],[7732,7732],[7734,7734],[7736,7736],[7738,7738],[7740,7740],[7742,7742],[7744,7744],[7746,7746],[7748,7748],[7750,7750],[7752,7752],[7754,7754],[7756,7756],[7758,7758],[7760,7760],[7762,7762],[7764,7764],[7766,7766],[7768,7768],[7770,7770],[7772,7772],[7774,7774],[7776,7776],[7778,7778],[7780,7780],[7782,7782],[7784,7784],[7786,7786],[7788,7788],[7790,7790],[7792,7792],[7794,7794],[7796,7796],[7798,7798],[7800,7800],[7802,7802],[7804,7804],[7806,7806],[7808,7808],[7810,7810],[7812,7812],[7814,7814],[7816,7816],[7818,7818],[7820,7820],[7822,7822],[7824,7824],[7826,7826],[7828,7828],[7838,7838],[7840,7840],[7842,7842],[7844,7844],[7846,7846],[7848,7848],[7850,7850],[7852,7852],[7854,7854],[7856,7856],[7858,7858],[7860,7860],[7862,7862],[7864,7864],[7866,7866],[7868,7868],[7870,7870],[7872,7872],[7874,7874],[7876,7876],[7878,7878],[7880,7880],[7882,7882],[7884,7884],[7886,7886],[7888,7888],[7890,7890],[7892,7892],[7894,7894],[7896,7896],[7898,7898],[7900,7900],[7902,7902],[7904,7904],[7906,7906],[7908,7908],[7910,7910],[7912,7912],[7914,7914],[7916,7916],[7918,7918],[7920,7920],[7922,7922],[7924,7924],[7926,7926],[7928,7928],[7930,7930],[7932,7932],[7934,7934],[7944,7951],[7960,7965],[7976,7983],[7992,7999],[8008,8013],[8025,8025],[8027,8027],[8029,8029],[8031,8031],[8040,8047],[8072,8079],[8088,8095],[8104,8111],[8120,8124],[8136,8140],[8152,8155],[8168,8172],[8184,8188],[8486,8486],[8490,8491],[8498,8498],[8544,8559],[8579,8579],[9398,9423],[11264,11311],[11360,11360],[11362,11364],[11367,11367],[11369,11369],[11371,11371],[11373,11376],[11378,11378],[11381,11381],[11390,11392],[11394,11394],[11396,11396],[11398,11398],[11400,11400],[11402,11402],[11404,11404],[11406,11406],[11408,11408],[11410,11410],[11412,11412],[11414,11414],[11416,11416],[11418,11418],[11420,11420],[11422,11422],[11424,11424],[11426,11426],[11428,11428],[11430,11430],[11432,11432],[11434,11434],[11436,11436],[11438,11438],[11440,11440],[11442,11442],[11444,11444],[11446,11446],[11448,11448],[11450,11450],[11452,11452],[11454,11454],[11456,11456],[11458,11458],[11460,11460],[11462,11462],[11464,11464],[11466,11466],[11468,11468],[11470,11470],[11472,11472],[11474,11474],[11476,11476],[11478,11478],[11480,11480],[11482,11482],[11484,11484],[11486,11486],[11488,11488],[11490,11490],[11499,11499],[11501,11501],[11506,11506],[42560,42560],[42562,42562],[42564,42564],[42566,42566],[42568,42568],[42570,42570],[42572,42572],[42574,42574],[42576,42576],[42578,42578],[42580,42580],[42582,42582],[42584,42584],[42586,42586],[42588,42588],[42590,42590],[42592,42592],[42594,42594],[42596,42596],[42598,42598],[42600,42600],[42602,42602],[42604,42604],[42624,42624],[42626,42626],[42628,42628],[42630,42630],[42632,42632],[42634,42634],[42636,42636],[42638,42638],[42640,42640],[42642,42642],[42644,42644],[42646,42646],[42648,42648],[42650,42650],[42786,42786],[42788,42788],[42790,42790],[42792,42792],[42794,42794],[42796,42796],[42798,42798],[42802,42802],[42804,42804],[42806,42806],[42808,42808],[42810,42810],[42812,42812],[42814,42814],[42816,42816],[42818,42818],[42820,42820],[42822,42822],[42824,42824],[42826,42826],[42828,42828],[42830,42830],[42832,42832],[42834,42834],[42836,42836],[42838,42838],[42840,42840],[42842,42842],[42844,42844],[42846,42846],[42848,42848],[42850,42850],[42852,42852],[42854,42854],[42856,42856],[42858,42858],[42860,42860],[42862,42862],[42873,42873],[42875,42875],[42877,42878],[42880,42880],[42882,42882],[42884,42884],[42886,42886],[42891,42891],[42893,42893],[42896,42896],[42898,42898],[42902,42902],[42904,42904],[42906,42906],[42908,42908],[42910,42910],[42912,42912],[42914,42914],[42916,42916],[42918,42918],[42920,42920],[42922,42926],[42928,42932],[42934,42934],[42936,42936],[42938,42938],[42940,42940],[42942,42942],[42944,42944],[42946,42946],[42948,42951],[42953,42953],[42955,42956],[42958,42958],[42960,42960],[42962,42962],[42964,42964],[42966,42966],[42968,42968],[42970,42970],[42972,42972],[42997,42997],[65313,65338],[66560,66599],[66736,66771],[66928,66938],[66940,66954],[66956,66962],[66964,66965],[68736,68786],[68944,68965],[71840,71871],[93760,93791],[93856,93880],[125184,125217]]\",\n  \"CWT\": \"[[97,122],[181,181],[223,246],[248,255],[257,257],[259,259],[261,261],[263,263],[265,265],[267,267],[269,269],[271,271],[273,273],[275,275],[277,277],[279,279],[281,281],[283,283],[285,285],[287,287],[289,289],[291,291],[293,293],[295,295],[297,297],[299,299],[301,301],[303,303],[305,305],[307,307],[309,309],[311,311],[314,314],[316,316],[318,318],[320,320],[322,322],[324,324],[326,326],[328,329],[331,331],[333,333],[335,335],[337,337],[339,339],[341,341],[343,343],[345,345],[347,347],[349,349],[351,351],[353,353],[355,355],[357,357],[359,359],[361,361],[363,363],[365,365],[367,367],[369,369],[371,371],[373,373],[375,375],[378,378],[380,380],[382,384],[387,387],[389,389],[392,392],[396,396],[402,402],[405,405],[409,411],[414,414],[417,417],[419,419],[421,421],[424,424],[429,429],[432,432],[436,436],[438,438],[441,441],[445,445],[447,447],[452,452],[454,455],[457,458],[460,460],[462,462],[464,464],[466,466],[468,468],[470,470],[472,472],[474,474],[476,477],[479,479],[481,481],[483,483],[485,485],[487,487],[489,489],[491,491],[493,493],[495,497],[499,499],[501,501],[505,505],[507,507],[509,509],[511,511],[513,513],[515,515],[517,517],[519,519],[521,521],[523,523],[525,525],[527,527],[529,529],[531,531],[533,533],[535,535],[537,537],[539,539],[541,541],[543,543],[547,547],[549,549],[551,551],[553,553],[555,555],[557,557],[559,559],[561,561],[563,563],[572,572],[575,576],[578,578],[583,583],[585,585],[587,587],[589,589],[591,596],[598,599],[601,601],[603,604],[608,609],[611,614],[616,620],[623,623],[625,626],[629,629],[637,637],[640,640],[642,643],[647,652],[658,658],[669,670],[837,837],[881,881],[883,883],[887,887],[891,893],[912,912],[940,974],[976,977],[981,983],[985,985],[987,987],[989,989],[991,991],[993,993],[995,995],[997,997],[999,999],[1001,1001],[1003,1003],[1005,1005],[1007,1011],[1013,1013],[1016,1016],[1019,1019],[1072,1119],[1121,1121],[1123,1123],[1125,1125],[1127,1127],[1129,1129],[1131,1131],[1133,1133],[1135,1135],[1137,1137],[1139,1139],[1141,1141],[1143,1143],[1145,1145],[1147,1147],[1149,1149],[1151,1151],[1153,1153],[1163,1163],[1165,1165],[1167,1167],[1169,1169],[1171,1171],[1173,1173],[1175,1175],[1177,1177],[1179,1179],[1181,1181],[1183,1183],[1185,1185],[1187,1187],[1189,1189],[1191,1191],[1193,1193],[1195,1195],[1197,1197],[1199,1199],[1201,1201],[1203,1203],[1205,1205],[1207,1207],[1209,1209],[1211,1211],[1213,1213],[1215,1215],[1218,1218],[1220,1220],[1222,1222],[1224,1224],[1226,1226],[1228,1228],[1230,1231],[1233,1233],[1235,1235],[1237,1237],[1239,1239],[1241,1241],[1243,1243],[1245,1245],[1247,1247],[1249,1249],[1251,1251],[1253,1253],[1255,1255],[1257,1257],[1259,1259],[1261,1261],[1263,1263],[1265,1265],[1267,1267],[1269,1269],[1271,1271],[1273,1273],[1275,1275],[1277,1277],[1279,1279],[1281,1281],[1283,1283],[1285,1285],[1287,1287],[1289,1289],[1291,1291],[1293,1293],[1295,1295],[1297,1297],[1299,1299],[1301,1301],[1303,1303],[1305,1305],[1307,1307],[1309,1309],[1311,1311],[1313,1313],[1315,1315],[1317,1317],[1319,1319],[1321,1321],[1323,1323],[1325,1325],[1327,1327],[1377,1415],[5112,5117],[7296,7304],[7306,7306],[7545,7545],[7549,7549],[7566,7566],[7681,7681],[7683,7683],[7685,7685],[7687,7687],[7689,7689],[7691,7691],[7693,7693],[7695,7695],[7697,7697],[7699,7699],[7701,7701],[7703,7703],[7705,7705],[7707,7707],[7709,7709],[7711,7711],[7713,7713],[7715,7715],[7717,7717],[7719,7719],[7721,7721],[7723,7723],[7725,7725],[7727,7727],[7729,7729],[7731,7731],[7733,7733],[7735,7735],[7737,7737],[7739,7739],[7741,7741],[7743,7743],[7745,7745],[7747,7747],[7749,7749],[7751,7751],[7753,7753],[7755,7755],[7757,7757],[7759,7759],[7761,7761],[7763,7763],[7765,7765],[7767,7767],[7769,7769],[7771,7771],[7773,7773],[7775,7775],[7777,7777],[7779,7779],[7781,7781],[7783,7783],[7785,7785],[7787,7787],[7789,7789],[7791,7791],[7793,7793],[7795,7795],[7797,7797],[7799,7799],[7801,7801],[7803,7803],[7805,7805],[7807,7807],[7809,7809],[7811,7811],[7813,7813],[7815,7815],[7817,7817],[7819,7819],[7821,7821],[7823,7823],[7825,7825],[7827,7827],[7829,7835],[7841,7841],[7843,7843],[7845,7845],[7847,7847],[7849,7849],[7851,7851],[7853,7853],[7855,7855],[7857,7857],[7859,7859],[7861,7861],[7863,7863],[7865,7865],[7867,7867],[7869,7869],[7871,7871],[7873,7873],[7875,7875],[7877,7877],[7879,7879],[7881,7881],[7883,7883],[7885,7885],[7887,7887],[7889,7889],[7891,7891],[7893,7893],[7895,7895],[7897,7897],[7899,7899],[7901,7901],[7903,7903],[7905,7905],[7907,7907],[7909,7909],[7911,7911],[7913,7913],[7915,7915],[7917,7917],[7919,7919],[7921,7921],[7923,7923],[7925,7925],[7927,7927],[7929,7929],[7931,7931],[7933,7933],[7935,7943],[7952,7957],[7968,7975],[7984,7991],[8000,8005],[8016,8023],[8032,8039],[8048,8061],[8064,8071],[8080,8087],[8096,8103],[8112,8116],[8118,8119],[8126,8126],[8130,8132],[8134,8135],[8144,8147],[8150,8151],[8160,8167],[8178,8180],[8182,8183],[8526,8526],[8560,8575],[8580,8580],[9424,9449],[11312,11359],[11361,11361],[11365,11366],[11368,11368],[11370,11370],[11372,11372],[11379,11379],[11382,11382],[11393,11393],[11395,11395],[11397,11397],[11399,11399],[11401,11401],[11403,11403],[11405,11405],[11407,11407],[11409,11409],[11411,11411],[11413,11413],[11415,11415],[11417,11417],[11419,11419],[11421,11421],[11423,11423],[11425,11425],[11427,11427],[11429,11429],[11431,11431],[11433,11433],[11435,11435],[11437,11437],[11439,11439],[11441,11441],[11443,11443],[11445,11445],[11447,11447],[11449,11449],[11451,11451],[11453,11453],[11455,11455],[11457,11457],[11459,11459],[11461,11461],[11463,11463],[11465,11465],[11467,11467],[11469,11469],[11471,11471],[11473,11473],[11475,11475],[11477,11477],[11479,11479],[11481,11481],[11483,11483],[11485,11485],[11487,11487],[11489,11489],[11491,11491],[11500,11500],[11502,11502],[11507,11507],[11520,11557],[11559,11559],[11565,11565],[42561,42561],[42563,42563],[42565,42565],[42567,42567],[42569,42569],[42571,42571],[42573,42573],[42575,42575],[42577,42577],[42579,42579],[42581,42581],[42583,42583],[42585,42585],[42587,42587],[42589,42589],[42591,42591],[42593,42593],[42595,42595],[42597,42597],[42599,42599],[42601,42601],[42603,42603],[42605,42605],[42625,42625],[42627,42627],[42629,42629],[42631,42631],[42633,42633],[42635,42635],[42637,42637],[42639,42639],[42641,42641],[42643,42643],[42645,42645],[42647,42647],[42649,42649],[42651,42651],[42787,42787],[42789,42789],[42791,42791],[42793,42793],[42795,42795],[42797,42797],[42799,42799],[42803,42803],[42805,42805],[42807,42807],[42809,42809],[42811,42811],[42813,42813],[42815,42815],[42817,42817],[42819,42819],[42821,42821],[42823,42823],[42825,42825],[42827,42827],[42829,42829],[42831,42831],[42833,42833],[42835,42835],[42837,42837],[42839,42839],[42841,42841],[42843,42843],[42845,42845],[42847,42847],[42849,42849],[42851,42851],[42853,42853],[42855,42855],[42857,42857],[42859,42859],[42861,42861],[42863,42863],[42874,42874],[42876,42876],[42879,42879],[42881,42881],[42883,42883],[42885,42885],[42887,42887],[42892,42892],[42897,42897],[42899,42900],[42903,42903],[42905,42905],[42907,42907],[42909,42909],[42911,42911],[42913,42913],[42915,42915],[42917,42917],[42919,42919],[42921,42921],[42933,42933],[42935,42935],[42937,42937],[42939,42939],[42941,42941],[42943,42943],[42945,42945],[42947,42947],[42952,42952],[42954,42954],[42957,42957],[42959,42959],[42961,42961],[42963,42963],[42965,42965],[42967,42967],[42969,42969],[42971,42971],[42998,42998],[43859,43859],[43888,43967],[64256,64262],[64275,64279],[65345,65370],[66600,66639],[66776,66811],[66967,66977],[66979,66993],[66995,67001],[67003,67004],[68800,68850],[68976,68997],[71872,71903],[93792,93823],[93883,93907],[125218,125251]]\",\n  \"CWU\": \"[[97,122],[181,181],[223,246],[248,255],[257,257],[259,259],[261,261],[263,263],[265,265],[267,267],[269,269],[271,271],[273,273],[275,275],[277,277],[279,279],[281,281],[283,283],[285,285],[287,287],[289,289],[291,291],[293,293],[295,295],[297,297],[299,299],[301,301],[303,303],[305,305],[307,307],[309,309],[311,311],[314,314],[316,316],[318,318],[320,320],[322,322],[324,324],[326,326],[328,329],[331,331],[333,333],[335,335],[337,337],[339,339],[341,341],[343,343],[345,345],[347,347],[349,349],[351,351],[353,353],[355,355],[357,357],[359,359],[361,361],[363,363],[365,365],[367,367],[369,369],[371,371],[373,373],[375,375],[378,378],[380,380],[382,384],[387,387],[389,389],[392,392],[396,396],[402,402],[405,405],[409,411],[414,414],[417,417],[419,419],[421,421],[424,424],[429,429],[432,432],[436,436],[438,438],[441,441],[445,445],[447,447],[453,454],[456,457],[459,460],[462,462],[464,464],[466,466],[468,468],[470,470],[472,472],[474,474],[476,477],[479,479],[481,481],[483,483],[485,485],[487,487],[489,489],[491,491],[493,493],[495,496],[498,499],[501,501],[505,505],[507,507],[509,509],[511,511],[513,513],[515,515],[517,517],[519,519],[521,521],[523,523],[525,525],[527,527],[529,529],[531,531],[533,533],[535,535],[537,537],[539,539],[541,541],[543,543],[547,547],[549,549],[551,551],[553,553],[555,555],[557,557],[559,559],[561,561],[563,563],[572,572],[575,576],[578,578],[583,583],[585,585],[587,587],[589,589],[591,596],[598,599],[601,601],[603,604],[608,609],[611,614],[616,620],[623,623],[625,626],[629,629],[637,637],[640,640],[642,643],[647,652],[658,658],[669,670],[837,837],[881,881],[883,883],[887,887],[891,893],[912,912],[940,974],[976,977],[981,983],[985,985],[987,987],[989,989],[991,991],[993,993],[995,995],[997,997],[999,999],[1001,1001],[1003,1003],[1005,1005],[1007,1011],[1013,1013],[1016,1016],[1019,1019],[1072,1119],[1121,1121],[1123,1123],[1125,1125],[1127,1127],[1129,1129],[1131,1131],[1133,1133],[1135,1135],[1137,1137],[1139,1139],[1141,1141],[1143,1143],[1145,1145],[1147,1147],[1149,1149],[1151,1151],[1153,1153],[1163,1163],[1165,1165],[1167,1167],[1169,1169],[1171,1171],[1173,1173],[1175,1175],[1177,1177],[1179,1179],[1181,1181],[1183,1183],[1185,1185],[1187,1187],[1189,1189],[1191,1191],[1193,1193],[1195,1195],[1197,1197],[1199,1199],[1201,1201],[1203,1203],[1205,1205],[1207,1207],[1209,1209],[1211,1211],[1213,1213],[1215,1215],[1218,1218],[1220,1220],[1222,1222],[1224,1224],[1226,1226],[1228,1228],[1230,1231],[1233,1233],[1235,1235],[1237,1237],[1239,1239],[1241,1241],[1243,1243],[1245,1245],[1247,1247],[1249,1249],[1251,1251],[1253,1253],[1255,1255],[1257,1257],[1259,1259],[1261,1261],[1263,1263],[1265,1265],[1267,1267],[1269,1269],[1271,1271],[1273,1273],[1275,1275],[1277,1277],[1279,1279],[1281,1281],[1283,1283],[1285,1285],[1287,1287],[1289,1289],[1291,1291],[1293,1293],[1295,1295],[1297,1297],[1299,1299],[1301,1301],[1303,1303],[1305,1305],[1307,1307],[1309,1309],[1311,1311],[1313,1313],[1315,1315],[1317,1317],[1319,1319],[1321,1321],[1323,1323],[1325,1325],[1327,1327],[1377,1415],[4304,4346],[4349,4351],[5112,5117],[7296,7304],[7306,7306],[7545,7545],[7549,7549],[7566,7566],[7681,7681],[7683,7683],[7685,7685],[7687,7687],[7689,7689],[7691,7691],[7693,7693],[7695,7695],[7697,7697],[7699,7699],[7701,7701],[7703,7703],[7705,7705],[7707,7707],[7709,7709],[7711,7711],[7713,7713],[7715,7715],[7717,7717],[7719,7719],[7721,7721],[7723,7723],[7725,7725],[7727,7727],[7729,7729],[7731,7731],[7733,7733],[7735,7735],[7737,7737],[7739,7739],[7741,7741],[7743,7743],[7745,7745],[7747,7747],[7749,7749],[7751,7751],[7753,7753],[7755,7755],[7757,7757],[7759,7759],[7761,7761],[7763,7763],[7765,7765],[7767,7767],[7769,7769],[7771,7771],[7773,7773],[7775,7775],[7777,7777],[7779,7779],[7781,7781],[7783,7783],[7785,7785],[7787,7787],[7789,7789],[7791,7791],[7793,7793],[7795,7795],[7797,7797],[7799,7799],[7801,7801],[7803,7803],[7805,7805],[7807,7807],[7809,7809],[7811,7811],[7813,7813],[7815,7815],[7817,7817],[7819,7819],[7821,7821],[7823,7823],[7825,7825],[7827,7827],[7829,7835],[7841,7841],[7843,7843],[7845,7845],[7847,7847],[7849,7849],[7851,7851],[7853,7853],[7855,7855],[7857,7857],[7859,7859],[7861,7861],[7863,7863],[7865,7865],[7867,7867],[7869,7869],[7871,7871],[7873,7873],[7875,7875],[7877,7877],[7879,7879],[7881,7881],[7883,7883],[7885,7885],[7887,7887],[7889,7889],[7891,7891],[7893,7893],[7895,7895],[7897,7897],[7899,7899],[7901,7901],[7903,7903],[7905,7905],[7907,7907],[7909,7909],[7911,7911],[7913,7913],[7915,7915],[7917,7917],[7919,7919],[7921,7921],[7923,7923],[7925,7925],[7927,7927],[7929,7929],[7931,7931],[7933,7933],[7935,7943],[7952,7957],[7968,7975],[7984,7991],[8000,8005],[8016,8023],[8032,8039],[8048,8061],[8064,8116],[8118,8119],[8124,8124],[8126,8126],[8130,8132],[8134,8135],[8140,8140],[8144,8147],[8150,8151],[8160,8167],[8178,8180],[8182,8183],[8188,8188],[8526,8526],[8560,8575],[8580,8580],[9424,9449],[11312,11359],[11361,11361],[11365,11366],[11368,11368],[11370,11370],[11372,11372],[11379,11379],[11382,11382],[11393,11393],[11395,11395],[11397,11397],[11399,11399],[11401,11401],[11403,11403],[11405,11405],[11407,11407],[11409,11409],[11411,11411],[11413,11413],[11415,11415],[11417,11417],[11419,11419],[11421,11421],[11423,11423],[11425,11425],[11427,11427],[11429,11429],[11431,11431],[11433,11433],[11435,11435],[11437,11437],[11439,11439],[11441,11441],[11443,11443],[11445,11445],[11447,11447],[11449,11449],[11451,11451],[11453,11453],[11455,11455],[11457,11457],[11459,11459],[11461,11461],[11463,11463],[11465,11465],[11467,11467],[11469,11469],[11471,11471],[11473,11473],[11475,11475],[11477,11477],[11479,11479],[11481,11481],[11483,11483],[11485,11485],[11487,11487],[11489,11489],[11491,11491],[11500,11500],[11502,11502],[11507,11507],[11520,11557],[11559,11559],[11565,11565],[42561,42561],[42563,42563],[42565,42565],[42567,42567],[42569,42569],[42571,42571],[42573,42573],[42575,42575],[42577,42577],[42579,42579],[42581,42581],[42583,42583],[42585,42585],[42587,42587],[42589,42589],[42591,42591],[42593,42593],[42595,42595],[42597,42597],[42599,42599],[42601,42601],[42603,42603],[42605,42605],[42625,42625],[42627,42627],[42629,42629],[42631,42631],[42633,42633],[42635,42635],[42637,42637],[42639,42639],[42641,42641],[42643,42643],[42645,42645],[42647,42647],[42649,42649],[42651,42651],[42787,42787],[42789,42789],[42791,42791],[42793,42793],[42795,42795],[42797,42797],[42799,42799],[42803,42803],[42805,42805],[42807,42807],[42809,42809],[42811,42811],[42813,42813],[42815,42815],[42817,42817],[42819,42819],[42821,42821],[42823,42823],[42825,42825],[42827,42827],[42829,42829],[42831,42831],[42833,42833],[42835,42835],[42837,42837],[42839,42839],[42841,42841],[42843,42843],[42845,42845],[42847,42847],[42849,42849],[42851,42851],[42853,42853],[42855,42855],[42857,42857],[42859,42859],[42861,42861],[42863,42863],[42874,42874],[42876,42876],[42879,42879],[42881,42881],[42883,42883],[42885,42885],[42887,42887],[42892,42892],[42897,42897],[42899,42900],[42903,42903],[42905,42905],[42907,42907],[42909,42909],[42911,42911],[42913,42913],[42915,42915],[42917,42917],[42919,42919],[42921,42921],[42933,42933],[42935,42935],[42937,42937],[42939,42939],[42941,42941],[42943,42943],[42945,42945],[42947,42947],[42952,42952],[42954,42954],[42957,42957],[42959,42959],[42961,42961],[42963,42963],[42965,42965],[42967,42967],[42969,42969],[42971,42971],[42998,42998],[43859,43859],[43888,43967],[64256,64262],[64275,64279],[65345,65370],[66600,66639],[66776,66811],[66967,66977],[66979,66993],[66995,67001],[67003,67004],[68800,68850],[68976,68997],[71872,71903],[93792,93823],[93883,93907],[125218,125251]]\",\n  \"Cased\": \"[[65,90],[97,122],[170,170],[181,181],[186,186],[192,214],[216,246],[248,442],[444,447],[452,659],[662,696],[704,705],[736,740],[837,837],[880,883],[886,887],[890,893],[895,895],[902,902],[904,906],[908,908],[910,929],[931,1013],[1015,1153],[1162,1327],[1329,1366],[1376,1416],[4256,4293],[4295,4295],[4301,4301],[4304,4346],[4348,4351],[5024,5109],[5112,5117],[7296,7306],[7312,7354],[7357,7359],[7424,7615],[7680,7957],[7960,7965],[7968,8005],[8008,8013],[8016,8023],[8025,8025],[8027,8027],[8029,8029],[8031,8061],[8064,8116],[8118,8124],[8126,8126],[8130,8132],[8134,8140],[8144,8147],[8150,8155],[8160,8172],[8178,8180],[8182,8188],[8305,8305],[8319,8319],[8336,8348],[8450,8450],[8455,8455],[8458,8467],[8469,8469],[8473,8477],[8484,8484],[8486,8486],[8488,8488],[8490,8493],[8495,8500],[8505,8505],[8508,8511],[8517,8521],[8526,8526],[8544,8575],[8579,8580],[9398,9449],[11264,11492],[11499,11502],[11506,11507],[11520,11557],[11559,11559],[11565,11565],[42560,42605],[42624,42653],[42786,42887],[42891,42894],[42896,42972],[42993,42998],[43000,43002],[43824,43866],[43868,43881],[43888,43967],[64256,64262],[64275,64279],[65313,65338],[65345,65370],[66560,66639],[66736,66771],[66776,66811],[66928,66938],[66940,66954],[66956,66962],[66964,66965],[66967,66977],[66979,66993],[66995,67001],[67003,67004],[67456,67456],[67459,67461],[67463,67504],[67506,67514],[68736,68786],[68800,68850],[68944,68965],[68976,68997],[71840,71903],[93760,93823],[93856,93880],[93883,93907],[119808,119892],[119894,119964],[119966,119967],[119970,119970],[119973,119974],[119977,119980],[119982,119993],[119995,119995],[119997,120003],[120005,120069],[120071,120074],[120077,120084],[120086,120092],[120094,120121],[120123,120126],[120128,120132],[120134,120134],[120138,120144],[120146,120485],[120488,120512],[120514,120538],[120540,120570],[120572,120596],[120598,120628],[120630,120654],[120656,120686],[120688,120712],[120714,120744],[120746,120770],[120772,120779],[122624,122633],[122635,122654],[122661,122666],[122928,122989],[125184,125251],[127280,127305],[127312,127337],[127344,127369]]\",\n  \"Cc\": \"[[0,31],[127,159]]\",\n  \"Cf\": \"[[173,173],[1536,1541],[1564,1564],[1757,1757],[1807,1807],[2192,2193],[2274,2274],[6158,6158],[8203,8207],[8234,8238],[8288,8292],[8294,8303],[65279,65279],[65529,65531],[69821,69821],[69837,69837],[78896,78911],[113824,113827],[119155,119162],[917505,917505],[917536,917631]]\",\n  \"Cn\": \"[[888,889],[896,899],[907,907],[909,909],[930,930],[1328,1328],[1367,1368],[1419,1420],[1424,1424],[1480,1487],[1515,1518],[1525,1535],[1806,1806],[1867,1868],[1970,1983],[2043,2044],[2094,2095],[2111,2111],[2140,2141],[2143,2143],[2155,2159],[2194,2198],[2436,2436],[2445,2446],[2449,2450],[2473,2473],[2481,2481],[2483,2485],[2490,2491],[2501,2502],[2505,2506],[2511,2518],[2520,2523],[2526,2526],[2532,2533],[2559,2560],[2564,2564],[2571,2574],[2577,2578],[2601,2601],[2609,2609],[2612,2612],[2615,2615],[2618,2619],[2621,2621],[2627,2630],[2633,2634],[2638,2640],[2642,2648],[2653,2653],[2655,2661],[2679,2688],[2692,2692],[2702,2702],[2706,2706],[2729,2729],[2737,2737],[2740,2740],[2746,2747],[2758,2758],[2762,2762],[2766,2767],[2769,2783],[2788,2789],[2802,2808],[2816,2816],[2820,2820],[2829,2830],[2833,2834],[2857,2857],[2865,2865],[2868,2868],[2874,2875],[2885,2886],[2889,2890],[2894,2900],[2904,2907],[2910,2910],[2916,2917],[2936,2945],[2948,2948],[2955,2957],[2961,2961],[2966,2968],[2971,2971],[2973,2973],[2976,2978],[2981,2983],[2987,2989],[3002,3005],[3011,3013],[3017,3017],[3022,3023],[3025,3030],[3032,3045],[3067,3071],[3085,3085],[3089,3089],[3113,3113],[3130,3131],[3141,3141],[3145,3145],[3150,3156],[3159,3159],[3163,3163],[3166,3167],[3172,3173],[3184,3190],[3213,3213],[3217,3217],[3241,3241],[3252,3252],[3258,3259],[3269,3269],[3273,3273],[3278,3284],[3287,3291],[3295,3295],[3300,3301],[3312,3312],[3316,3327],[3341,3341],[3345,3345],[3397,3397],[3401,3401],[3408,3411],[3428,3429],[3456,3456],[3460,3460],[3479,3481],[3506,3506],[3516,3516],[3518,3519],[3527,3529],[3531,3534],[3541,3541],[3543,3543],[3552,3557],[3568,3569],[3573,3584],[3643,3646],[3676,3712],[3715,3715],[3717,3717],[3723,3723],[3748,3748],[3750,3750],[3774,3775],[3781,3781],[3783,3783],[3791,3791],[3802,3803],[3808,3839],[3912,3912],[3949,3952],[3992,3992],[4029,4029],[4045,4045],[4059,4095],[4294,4294],[4296,4300],[4302,4303],[4681,4681],[4686,4687],[4695,4695],[4697,4697],[4702,4703],[4745,4745],[4750,4751],[4785,4785],[4790,4791],[4799,4799],[4801,4801],[4806,4807],[4823,4823],[4881,4881],[4886,4887],[4955,4956],[4989,4991],[5018,5023],[5110,5111],[5118,5119],[5789,5791],[5881,5887],[5910,5918],[5943,5951],[5972,5983],[5997,5997],[6001,6001],[6004,6015],[6110,6111],[6122,6127],[6138,6143],[6170,6175],[6265,6271],[6315,6319],[6390,6399],[6431,6431],[6444,6447],[6460,6463],[6465,6467],[6510,6511],[6517,6527],[6572,6575],[6602,6607],[6619,6621],[6684,6685],[6751,6751],[6781,6782],[6794,6799],[6810,6815],[6830,6831],[6878,6879],[6892,6911],[6989,6989],[7156,7163],[7224,7226],[7242,7244],[7307,7311],[7355,7356],[7368,7375],[7419,7423],[7958,7959],[7966,7967],[8006,8007],[8014,8015],[8024,8024],[8026,8026],[8028,8028],[8030,8030],[8062,8063],[8117,8117],[8133,8133],[8148,8149],[8156,8156],[8176,8177],[8181,8181],[8191,8191],[8293,8293],[8306,8307],[8335,8335],[8349,8351],[8386,8399],[8433,8447],[8588,8591],[9258,9279],[9291,9311],[11124,11125],[11508,11512],[11558,11558],[11560,11564],[11566,11567],[11624,11630],[11633,11646],[11671,11679],[11687,11687],[11695,11695],[11703,11703],[11711,11711],[11719,11719],[11727,11727],[11735,11735],[11743,11743],[11870,11903],[11930,11930],[12020,12031],[12246,12271],[12352,12352],[12439,12440],[12544,12548],[12592,12592],[12687,12687],[12774,12782],[12831,12831],[42125,42127],[42183,42191],[42540,42559],[42744,42751],[42973,42992],[43053,43055],[43066,43071],[43128,43135],[43206,43213],[43226,43231],[43348,43358],[43389,43391],[43470,43470],[43482,43485],[43519,43519],[43575,43583],[43598,43599],[43610,43611],[43715,43738],[43767,43776],[43783,43784],[43791,43792],[43799,43807],[43815,43815],[43823,43823],[43884,43887],[44014,44015],[44026,44031],[55204,55215],[55239,55242],[55292,55295],[64110,64111],[64218,64255],[64263,64274],[64280,64284],[64311,64311],[64317,64317],[64319,64319],[64322,64322],[64325,64325],[64976,65007],[65050,65055],[65107,65107],[65127,65127],[65132,65135],[65141,65141],[65277,65278],[65280,65280],[65471,65473],[65480,65481],[65488,65489],[65496,65497],[65501,65503],[65511,65511],[65519,65528],[65534,65535],[65548,65548],[65575,65575],[65595,65595],[65598,65598],[65614,65615],[65630,65663],[65787,65791],[65795,65798],[65844,65846],[65935,65935],[65949,65951],[65953,65999],[66046,66175],[66205,66207],[66257,66271],[66300,66303],[66340,66348],[66379,66383],[66427,66431],[66462,66462],[66500,66503],[66518,66559],[66718,66719],[66730,66735],[66772,66775],[66812,66815],[66856,66863],[66916,66926],[66939,66939],[66955,66955],[66963,66963],[66966,66966],[66978,66978],[66994,66994],[67002,67002],[67005,67007],[67060,67071],[67383,67391],[67414,67423],[67432,67455],[67462,67462],[67505,67505],[67515,67583],[67590,67591],[67593,67593],[67638,67638],[67641,67643],[67645,67646],[67670,67670],[67743,67750],[67760,67807],[67827,67827],[67830,67834],[67868,67870],[67898,67902],[67930,67967],[68024,68027],[68048,68049],[68100,68100],[68103,68107],[68116,68116],[68120,68120],[68150,68151],[68155,68158],[68169,68175],[68185,68191],[68256,68287],[68327,68330],[68343,68351],[68406,68408],[68438,68439],[68467,68471],[68498,68504],[68509,68520],[68528,68607],[68681,68735],[68787,68799],[68851,68857],[68904,68911],[68922,68927],[68966,68968],[68998,69005],[69008,69215],[69247,69247],[69290,69290],[69294,69295],[69298,69313],[69320,69327],[69337,69369],[69416,69423],[69466,69487],[69514,69551],[69580,69599],[69623,69631],[69710,69713],[69750,69758],[69827,69836],[69838,69839],[69865,69871],[69882,69887],[69941,69941],[69960,69967],[70007,70015],[70112,70112],[70133,70143],[70162,70162],[70210,70271],[70279,70279],[70281,70281],[70286,70286],[70302,70302],[70314,70319],[70379,70383],[70394,70399],[70404,70404],[70413,70414],[70417,70418],[70441,70441],[70449,70449],[70452,70452],[70458,70458],[70469,70470],[70473,70474],[70478,70479],[70481,70486],[70488,70492],[70500,70501],[70509,70511],[70517,70527],[70538,70538],[70540,70541],[70543,70543],[70582,70582],[70593,70593],[70595,70596],[70598,70598],[70603,70603],[70614,70614],[70617,70624],[70627,70655],[70748,70748],[70754,70783],[70856,70863],[70874,71039],[71094,71095],[71134,71167],[71237,71247],[71258,71263],[71277,71295],[71354,71359],[71370,71375],[71396,71423],[71451,71452],[71468,71471],[71495,71679],[71740,71839],[71923,71934],[71943,71944],[71946,71947],[71956,71956],[71959,71959],[71990,71990],[71993,71994],[72007,72015],[72026,72095],[72104,72105],[72152,72153],[72165,72191],[72264,72271],[72355,72367],[72441,72447],[72458,72543],[72552,72639],[72674,72687],[72698,72703],[72713,72713],[72759,72759],[72774,72783],[72813,72815],[72848,72849],[72872,72872],[72887,72959],[72967,72967],[72970,72970],[73015,73017],[73019,73019],[73022,73022],[73032,73039],[73050,73055],[73062,73062],[73065,73065],[73103,73103],[73106,73106],[73113,73119],[73130,73135],[73180,73183],[73194,73439],[73465,73471],[73489,73489],[73531,73533],[73563,73647],[73649,73663],[73714,73726],[74650,74751],[74863,74863],[74869,74879],[75076,77711],[77811,77823],[78934,78943],[82939,82943],[83527,90367],[90426,92159],[92729,92735],[92767,92767],[92778,92781],[92863,92863],[92874,92879],[92910,92911],[92918,92927],[92998,93007],[93018,93018],[93026,93026],[93048,93052],[93072,93503],[93562,93759],[93851,93855],[93881,93882],[93908,93951],[94027,94030],[94088,94094],[94112,94175],[94181,94191],[94199,94207],[101590,101630],[101663,101759],[101875,110575],[110580,110580],[110588,110588],[110591,110591],[110883,110897],[110899,110927],[110931,110932],[110934,110947],[110952,110959],[111356,113663],[113771,113775],[113789,113791],[113801,113807],[113818,113819],[113828,117759],[118013,118015],[118452,118457],[118481,118495],[118513,118527],[118574,118575],[118599,118607],[118724,118783],[119030,119039],[119079,119080],[119275,119295],[119366,119487],[119508,119519],[119540,119551],[119639,119647],[119673,119807],[119893,119893],[119965,119965],[119968,119969],[119971,119972],[119975,119976],[119981,119981],[119994,119994],[119996,119996],[120004,120004],[120070,120070],[120075,120076],[120085,120085],[120093,120093],[120122,120122],[120127,120127],[120133,120133],[120135,120137],[120145,120145],[120486,120487],[120780,120781],[121484,121498],[121504,121504],[121520,122623],[122655,122660],[122667,122879],[122887,122887],[122905,122906],[122914,122914],[122917,122917],[122923,122927],[122990,123022],[123024,123135],[123181,123183],[123198,123199],[123210,123213],[123216,123535],[123567,123583],[123642,123646],[123648,124111],[124154,124367],[124411,124414],[124416,124607],[124639,124639],[124662,124669],[124672,124895],[124903,124903],[124908,124908],[124911,124911],[124927,124927],[125125,125126],[125143,125183],[125260,125263],[125274,125277],[125280,126064],[126133,126208],[126270,126463],[126468,126468],[126496,126496],[126499,126499],[126501,126502],[126504,126504],[126515,126515],[126520,126520],[126522,126522],[126524,126529],[126531,126534],[126536,126536],[126538,126538],[126540,126540],[126544,126544],[126547,126547],[126549,126550],[126552,126552],[126554,126554],[126556,126556],[126558,126558],[126560,126560],[126563,126563],[126565,126566],[126571,126571],[126579,126579],[126584,126584],[126589,126589],[126591,126591],[126602,126602],[126620,126624],[126628,126628],[126634,126634],[126652,126703],[126706,126975],[127020,127023],[127124,127135],[127151,127152],[127168,127168],[127184,127184],[127222,127231],[127406,127461],[127491,127503],[127548,127551],[127561,127567],[127570,127583],[127590,127743],[128729,128731],[128749,128751],[128765,128767],[128986,128991],[129004,129007],[129009,129023],[129036,129039],[129096,129103],[129114,129119],[129160,129167],[129198,129199],[129212,129215],[129218,129231],[129241,129279],[129624,129631],[129646,129647],[129661,129663],[129675,129677],[129735,129735],[129737,129740],[129757,129758],[129771,129774],[129785,129791],[129939,129939],[130043,131071],[173792,173823],[178206,178207],[183982,183983],[191457,191471],[192094,194559],[195102,196607],[201547,201551],[210042,917504],[917506,917535],[917632,917759],[918000,983039],[1048574,1048575],[1114110,1114111]]\",\n  \"Co\": \"[[57344,63743],[983040,1048573],[1048576,1114109]]\",\n  \"Cs\": \"[[55296,57343]]\",\n  \"DI\": \"[[173,173],[847,847],[1564,1564],[4447,4448],[6068,6069],[6155,6159],[8203,8207],[8234,8238],[8288,8303],[12644,12644],[65024,65039],[65279,65279],[65440,65440],[65520,65528],[113824,113827],[119155,119162],[917504,921599]]\",\n  \"Dash\": \"[[45,45],[1418,1418],[1470,1470],[5120,5120],[6150,6150],[8208,8213],[8275,8275],[8315,8315],[8331,8331],[8722,8722],[11799,11799],[11802,11802],[11834,11835],[11840,11840],[11869,11869],[12316,12316],[12336,12336],[12448,12448],[65073,65074],[65112,65112],[65123,65123],[65293,65293],[68974,68974],[69293,69293]]\",\n  \"Dep\": \"[[329,329],[1651,1651],[3959,3959],[3961,3961],[6051,6052],[8298,8303],[9001,9002],[917505,917505]]\",\n  \"Dia\": \"[[94,94],[96,96],[168,168],[175,175],[180,180],[183,184],[688,846],[848,855],[861,866],[884,885],[890,890],[900,901],[1155,1159],[1369,1369],[1425,1469],[1471,1471],[1473,1474],[1476,1477],[1479,1479],[1611,1618],[1623,1624],[1759,1760],[1765,1766],[1770,1772],[1840,1866],[1958,1968],[2027,2037],[2072,2073],[2200,2207],[2249,2258],[2275,2302],[2364,2364],[2381,2381],[2385,2388],[2417,2417],[2492,2492],[2509,2509],[2620,2620],[2637,2637],[2748,2748],[2765,2765],[2813,2815],[2876,2876],[2893,2893],[2901,2901],[3021,3021],[3132,3132],[3149,3149],[3260,3260],[3277,3277],[3387,3388],[3405,3405],[3530,3530],[3642,3642],[3655,3660],[3662,3662],[3770,3770],[3784,3788],[3864,3865],[3893,3893],[3895,3895],[3897,3897],[3902,3903],[3970,3972],[3974,3975],[4038,4038],[4151,4151],[4153,4154],[4195,4196],[4201,4205],[4231,4237],[4239,4239],[4250,4251],[4957,4959],[5908,5909],[5940,5940],[6089,6099],[6109,6109],[6457,6459],[6752,6752],[6773,6780],[6783,6783],[6832,6846],[6849,6859],[6863,6877],[6880,6891],[6964,6964],[6980,6980],[7019,7027],[7082,7083],[7142,7142],[7154,7155],[7222,7223],[7288,7293],[7376,7400],[7405,7405],[7412,7412],[7415,7417],[7468,7530],[7579,7614],[7620,7631],[7669,7679],[8125,8125],[8127,8129],[8141,8143],[8157,8159],[8173,8175],[8189,8190],[11503,11505],[11823,11823],[12330,12335],[12441,12444],[12540,12540],[42607,42607],[42620,42621],[42623,42623],[42652,42653],[42736,42737],[42752,42785],[42888,42890],[42993,42993],[43000,43001],[43014,43014],[43052,43052],[43204,43204],[43232,43249],[43307,43310],[43347,43347],[43443,43443],[43456,43456],[43493,43493],[43643,43645],[43711,43714],[43766,43766],[43867,43871],[43881,43883],[44012,44013],[64286,64286],[65056,65071],[65342,65342],[65344,65344],[65392,65392],[65438,65439],[65507,65507],[66272,66272],[67456,67461],[67463,67504],[67506,67514],[68152,68154],[68159,68159],[68325,68326],[68898,68903],[68942,68942],[68969,68973],[69370,69370],[69373,69375],[69446,69456],[69506,69509],[69702,69702],[69744,69744],[69817,69818],[69939,69940],[70003,70003],[70080,70080],[70090,70092],[70197,70198],[70377,70378],[70459,70460],[70477,70477],[70502,70508],[70512,70516],[70606,70608],[70610,70611],[70625,70626],[70722,70722],[70726,70726],[70850,70851],[71103,71104],[71231,71231],[71350,71351],[71467,71467],[71737,71738],[71997,71998],[72003,72003],[72160,72160],[72244,72244],[72263,72263],[72345,72345],[72767,72767],[73026,73026],[73028,73029],[73111,73111],[73177,73177],[73537,73538],[73562,73562],[78919,78933],[90415,90415],[92912,92916],[92976,92982],[93547,93548],[94095,94111],[94192,94193],[110576,110579],[110581,110587],[110589,110590],[118528,118573],[118576,118598],[119143,119145],[119149,119154],[119163,119170],[119173,119179],[119210,119213],[122928,122989],[123184,123190],[123566,123566],[123628,123631],[124398,124399],[125136,125142],[125252,125254],[125256,125258]]\",\n  \"EBase\": \"[[9757,9757],[9977,9977],[9994,9997],[127877,127877],[127938,127940],[127943,127943],[127946,127948],[128066,128067],[128070,128080],[128102,128120],[128124,128124],[128129,128131],[128133,128135],[128143,128143],[128145,128145],[128170,128170],[128372,128373],[128378,128378],[128400,128400],[128405,128406],[128581,128583],[128587,128591],[128675,128675],[128692,128694],[128704,128704],[128716,128716],[129292,129292],[129295,129295],[129304,129311],[129318,129318],[129328,129337],[129340,129342],[129399,129399],[129461,129462],[129464,129465],[129467,129467],[129485,129487],[129489,129501],[129731,129733],[129776,129784]]\",\n  \"EComp\": \"[[35,35],[42,42],[48,57],[8205,8205],[8419,8419],[65039,65039],[127462,127487],[127995,127999],[129456,129459],[917536,917631]]\",\n  \"EMod\": \"[[127995,127999]]\",\n  \"EPres\": \"[[8986,8987],[9193,9196],[9200,9200],[9203,9203],[9725,9726],[9748,9749],[9800,9811],[9855,9855],[9875,9875],[9889,9889],[9898,9899],[9917,9918],[9924,9925],[9934,9934],[9940,9940],[9962,9962],[9970,9971],[9973,9973],[9978,9978],[9981,9981],[9989,9989],[9994,9995],[10024,10024],[10060,10060],[10062,10062],[10067,10069],[10071,10071],[10133,10135],[10160,10160],[10175,10175],[11035,11036],[11088,11088],[11093,11093],[126980,126980],[127183,127183],[127374,127374],[127377,127386],[127462,127487],[127489,127489],[127514,127514],[127535,127535],[127538,127542],[127544,127546],[127568,127569],[127744,127776],[127789,127797],[127799,127868],[127870,127891],[127904,127946],[127951,127955],[127968,127984],[127988,127988],[127992,128062],[128064,128064],[128066,128252],[128255,128317],[128331,128334],[128336,128359],[128378,128378],[128405,128406],[128420,128420],[128507,128591],[128640,128709],[128716,128716],[128720,128722],[128725,128728],[128732,128735],[128747,128748],[128756,128764],[128992,129003],[129008,129008],[129292,129338],[129340,129349],[129351,129535],[129648,129660],[129664,129674],[129678,129734],[129736,129736],[129741,129756],[129759,129770],[129775,129784]]\",\n  \"Emoji\": \"[[35,35],[42,42],[48,57],[169,169],[174,174],[8252,8252],[8265,8265],[8482,8482],[8505,8505],[8596,8601],[8617,8618],[8986,8987],[9000,9000],[9167,9167],[9193,9203],[9208,9210],[9410,9410],[9642,9643],[9654,9654],[9664,9664],[9723,9726],[9728,9732],[9742,9742],[9745,9745],[9748,9749],[9752,9752],[9757,9757],[9760,9760],[9762,9763],[9766,9766],[9770,9770],[9774,9775],[9784,9786],[9792,9792],[9794,9794],[9800,9811],[9823,9824],[9827,9827],[9829,9830],[9832,9832],[9851,9851],[9854,9855],[9874,9879],[9881,9881],[9883,9884],[9888,9889],[9895,9895],[9898,9899],[9904,9905],[9917,9918],[9924,9925],[9928,9928],[9934,9935],[9937,9937],[9939,9940],[9961,9962],[9968,9973],[9975,9978],[9981,9981],[9986,9986],[9989,9989],[9992,9997],[9999,9999],[10002,10002],[10004,10004],[10006,10006],[10013,10013],[10017,10017],[10024,10024],[10035,10036],[10052,10052],[10055,10055],[10060,10060],[10062,10062],[10067,10069],[10071,10071],[10083,10084],[10133,10135],[10145,10145],[10160,10160],[10175,10175],[10548,10549],[11013,11015],[11035,11036],[11088,11088],[11093,11093],[12336,12336],[12349,12349],[12951,12951],[12953,12953],[126980,126980],[127183,127183],[127344,127345],[127358,127359],[127374,127374],[127377,127386],[127462,127487],[127489,127490],[127514,127514],[127535,127535],[127538,127546],[127568,127569],[127744,127777],[127780,127891],[127894,127895],[127897,127899],[127902,127984],[127987,127989],[127991,128253],[128255,128317],[128329,128334],[128336,128359],[128367,128368],[128371,128378],[128391,128391],[128394,128397],[128400,128400],[128405,128406],[128420,128421],[128424,128424],[128433,128434],[128444,128444],[128450,128452],[128465,128467],[128476,128478],[128481,128481],[128483,128483],[128488,128488],[128495,128495],[128499,128499],[128506,128591],[128640,128709],[128715,128722],[128725,128728],[128732,128741],[128745,128745],[128747,128748],[128752,128752],[128755,128764],[128992,129003],[129008,129008],[129292,129338],[129340,129349],[129351,129535],[129648,129660],[129664,129674],[129678,129734],[129736,129736],[129741,129756],[129759,129770],[129775,129784]]\",\n  \"Ext\": \"[[183,183],[720,721],[1600,1600],[2042,2042],[2673,2673],[2811,2811],[2901,2901],[3654,3654],[3782,3782],[6154,6154],[6211,6211],[6823,6823],[7222,7222],[7291,7291],[12293,12293],[12337,12341],[12445,12446],[12540,12542],[40981,40981],[42508,42508],[43471,43471],[43494,43494],[43632,43632],[43741,43741],[43763,43764],[65392,65392],[67457,67458],[68942,68942],[68970,68970],[68975,68975],[70199,70199],[70493,70493],[70610,70611],[71110,71112],[72344,72344],[73177,73177],[92994,92995],[94176,94177],[94179,94179],[94194,94195],[123196,123197],[124399,124399],[125252,125254]]\",\n  \"ExtPict\": \"[[169,169],[174,174],[8252,8252],[8265,8265],[8482,8482],[8505,8505],[8596,8601],[8617,8618],[8986,8987],[9000,9000],[9167,9167],[9193,9203],[9208,9210],[9410,9410],[9642,9643],[9654,9654],[9664,9664],[9723,9726],[9728,9732],[9742,9742],[9745,9745],[9748,9749],[9752,9752],[9757,9757],[9760,9760],[9762,9763],[9766,9766],[9770,9770],[9774,9775],[9784,9786],[9792,9792],[9794,9794],[9800,9811],[9823,9824],[9827,9827],[9829,9830],[9832,9832],[9851,9851],[9854,9855],[9874,9879],[9881,9881],[9883,9884],[9888,9889],[9895,9895],[9898,9899],[9904,9905],[9917,9918],[9924,9925],[9928,9928],[9934,9935],[9937,9937],[9939,9940],[9961,9962],[9968,9973],[9975,9978],[9981,9981],[9986,9986],[9989,9989],[9992,9997],[9999,9999],[10002,10002],[10004,10004],[10006,10006],[10013,10013],[10017,10017],[10024,10024],[10035,10036],[10052,10052],[10055,10055],[10060,10060],[10062,10062],[10067,10069],[10071,10071],[10083,10084],[10133,10135],[10145,10145],[10160,10160],[10175,10175],[10548,10549],[11013,11015],[11035,11036],[11088,11088],[11093,11093],[12336,12336],[12349,12349],[12951,12951],[12953,12953],[126980,126980],[127020,127023],[127124,127135],[127151,127152],[127168,127168],[127183,127184],[127222,127231],[127344,127345],[127358,127359],[127374,127374],[127377,127386],[127406,127461],[127489,127503],[127514,127514],[127535,127535],[127538,127546],[127548,127551],[127561,127583],[127590,127777],[127780,127891],[127894,127895],[127897,127899],[127902,127984],[127987,127989],[127991,127994],[128000,128253],[128255,128317],[128329,128334],[128336,128359],[128367,128368],[128371,128378],[128391,128391],[128394,128397],[128400,128400],[128405,128406],[128420,128421],[128424,128424],[128433,128434],[128444,128444],[128450,128452],[128465,128467],[128476,128478],[128481,128481],[128483,128483],[128488,128488],[128495,128495],[128499,128499],[128506,128591],[128640,128709],[128715,128722],[128725,128741],[128745,128745],[128747,128752],[128755,128767],[128986,129023],[129036,129039],[129096,129103],[129114,129119],[129160,129167],[129198,129199],[129212,129215],[129218,129231],[129241,129279],[129292,129338],[129340,129349],[129351,129535],[129624,129631],[129646,129791],[130048,131069]]\",\n  \"Gr_Base\": \"[[32,126],[160,172],[174,767],[880,887],[890,895],[900,906],[908,908],[910,929],[931,1154],[1162,1327],[1329,1366],[1369,1418],[1421,1423],[1470,1470],[1472,1472],[1475,1475],[1478,1478],[1488,1514],[1519,1524],[1542,1551],[1563,1563],[1565,1610],[1632,1647],[1649,1749],[1758,1758],[1765,1766],[1769,1769],[1774,1805],[1808,1808],[1810,1839],[1869,1957],[1969,1969],[1984,2026],[2036,2042],[2046,2069],[2074,2074],[2084,2084],[2088,2088],[2096,2110],[2112,2136],[2142,2142],[2144,2154],[2160,2191],[2208,2249],[2307,2361],[2363,2363],[2365,2368],[2377,2380],[2382,2384],[2392,2401],[2404,2432],[2434,2435],[2437,2444],[2447,2448],[2451,2472],[2474,2480],[2482,2482],[2486,2489],[2493,2493],[2495,2496],[2503,2504],[2507,2508],[2510,2510],[2524,2525],[2527,2529],[2534,2557],[2563,2563],[2565,2570],[2575,2576],[2579,2600],[2602,2608],[2610,2611],[2613,2614],[2616,2617],[2622,2624],[2649,2652],[2654,2654],[2662,2671],[2674,2676],[2678,2678],[2691,2691],[2693,2701],[2703,2705],[2707,2728],[2730,2736],[2738,2739],[2741,2745],[2749,2752],[2761,2761],[2763,2764],[2768,2768],[2784,2785],[2790,2801],[2809,2809],[2818,2819],[2821,2828],[2831,2832],[2835,2856],[2858,2864],[2866,2867],[2869,2873],[2877,2877],[2880,2880],[2887,2888],[2891,2892],[2908,2909],[2911,2913],[2918,2935],[2947,2947],[2949,2954],[2958,2960],[2962,2965],[2969,2970],[2972,2972],[2974,2975],[2979,2980],[2984,2986],[2990,3001],[3007,3007],[3009,3010],[3014,3016],[3018,3020],[3024,3024],[3046,3066],[3073,3075],[3077,3084],[3086,3088],[3090,3112],[3114,3129],[3133,3133],[3137,3140],[3160,3162],[3164,3165],[3168,3169],[3174,3183],[3191,3200],[3202,3212],[3214,3216],[3218,3240],[3242,3251],[3253,3257],[3261,3262],[3265,3265],[3267,3268],[3292,3294],[3296,3297],[3302,3311],[3313,3315],[3330,3340],[3342,3344],[3346,3386],[3389,3389],[3391,3392],[3398,3400],[3402,3404],[3406,3407],[3412,3414],[3416,3425],[3430,3455],[3458,3459],[3461,3478],[3482,3505],[3507,3515],[3517,3517],[3520,3526],[3536,3537],[3544,3550],[3558,3567],[3570,3572],[3585,3632],[3634,3635],[3647,3654],[3663,3675],[3713,3714],[3716,3716],[3718,3722],[3724,3747],[3749,3749],[3751,3760],[3762,3763],[3773,3773],[3776,3780],[3782,3782],[3792,3801],[3804,3807],[3840,3863],[3866,3892],[3894,3894],[3896,3896],[3898,3911],[3913,3948],[3967,3967],[3973,3973],[3976,3980],[4030,4037],[4039,4044],[4046,4058],[4096,4140],[4145,4145],[4152,4152],[4155,4156],[4159,4183],[4186,4189],[4193,4208],[4213,4225],[4227,4228],[4231,4236],[4238,4252],[4254,4293],[4295,4295],[4301,4301],[4304,4680],[4682,4685],[4688,4694],[4696,4696],[4698,4701],[4704,4744],[4746,4749],[4752,4784],[4786,4789],[4792,4798],[4800,4800],[4802,4805],[4808,4822],[4824,4880],[4882,4885],[4888,4954],[4960,4988],[4992,5017],[5024,5109],[5112,5117],[5120,5788],[5792,5880],[5888,5905],[5919,5937],[5941,5942],[5952,5969],[5984,5996],[5998,6000],[6016,6067],[6070,6070],[6078,6085],[6087,6088],[6100,6108],[6112,6121],[6128,6137],[6144,6154],[6160,6169],[6176,6264],[6272,6276],[6279,6312],[6314,6314],[6320,6389],[6400,6430],[6435,6438],[6441,6443],[6448,6449],[6451,6456],[6464,6464],[6468,6509],[6512,6516],[6528,6571],[6576,6601],[6608,6618],[6622,6678],[6681,6682],[6686,6741],[6743,6743],[6753,6753],[6755,6756],[6765,6770],[6784,6793],[6800,6809],[6816,6829],[6916,6963],[6974,6977],[6981,6988],[6990,7018],[7028,7039],[7042,7073],[7078,7079],[7086,7141],[7143,7143],[7146,7148],[7150,7150],[7164,7211],[7220,7221],[7227,7241],[7245,7306],[7312,7354],[7357,7367],[7379,7379],[7393,7393],[7401,7404],[7406,7411],[7413,7415],[7418,7418],[7424,7615],[7680,7957],[7960,7965],[7968,8005],[8008,8013],[8016,8023],[8025,8025],[8027,8027],[8029,8029],[8031,8061],[8064,8116],[8118,8132],[8134,8147],[8150,8155],[8157,8175],[8178,8180],[8182,8190],[8192,8202],[8208,8231],[8239,8287],[8304,8305],[8308,8334],[8336,8348],[8352,8385],[8448,8587],[8592,9257],[9280,9290],[9312,11123],[11126,11502],[11506,11507],[11513,11557],[11559,11559],[11565,11565],[11568,11623],[11631,11632],[11648,11670],[11680,11686],[11688,11694],[11696,11702],[11704,11710],[11712,11718],[11720,11726],[11728,11734],[11736,11742],[11776,11869],[11904,11929],[11931,12019],[12032,12245],[12272,12329],[12336,12351],[12353,12438],[12443,12543],[12549,12591],[12593,12686],[12688,12773],[12783,12830],[12832,42124],[42128,42182],[42192,42539],[42560,42606],[42611,42611],[42622,42653],[42656,42735],[42738,42743],[42752,42972],[42993,43009],[43011,43013],[43015,43018],[43020,43044],[43047,43051],[43056,43065],[43072,43127],[43136,43203],[43214,43225],[43250,43262],[43264,43301],[43310,43334],[43346,43346],[43359,43388],[43395,43442],[43444,43445],[43450,43451],[43454,43455],[43457,43469],[43471,43481],[43486,43492],[43494,43518],[43520,43560],[43567,43568],[43571,43572],[43584,43586],[43588,43595],[43597,43597],[43600,43609],[43612,43643],[43645,43695],[43697,43697],[43701,43702],[43705,43709],[43712,43712],[43714,43714],[43739,43755],[43758,43765],[43777,43782],[43785,43790],[43793,43798],[43808,43814],[43816,43822],[43824,43883],[43888,44004],[44006,44007],[44009,44012],[44016,44025],[44032,55203],[55216,55238],[55243,55291],[63744,64109],[64112,64217],[64256,64262],[64275,64279],[64285,64285],[64287,64310],[64312,64316],[64318,64318],[64320,64321],[64323,64324],[64326,64975],[65008,65023],[65040,65049],[65072,65106],[65108,65126],[65128,65131],[65136,65140],[65142,65276],[65281,65437],[65440,65470],[65474,65479],[65482,65487],[65490,65495],[65498,65500],[65504,65510],[65512,65518],[65532,65533],[65536,65547],[65549,65574],[65576,65594],[65596,65597],[65599,65613],[65616,65629],[65664,65786],[65792,65794],[65799,65843],[65847,65934],[65936,65948],[65952,65952],[66000,66044],[66176,66204],[66208,66256],[66273,66299],[66304,66339],[66349,66378],[66384,66421],[66432,66461],[66463,66499],[66504,66517],[66560,66717],[66720,66729],[66736,66771],[66776,66811],[66816,66855],[66864,66915],[66927,66938],[66940,66954],[66956,66962],[66964,66965],[66967,66977],[66979,66993],[66995,67001],[67003,67004],[67008,67059],[67072,67382],[67392,67413],[67424,67431],[67456,67461],[67463,67504],[67506,67514],[67584,67589],[67592,67592],[67594,67637],[67639,67640],[67644,67644],[67647,67669],[67671,67742],[67751,67759],[67808,67826],[67828,67829],[67835,67867],[67871,67897],[67903,67929],[67968,68023],[68028,68047],[68050,68096],[68112,68115],[68117,68119],[68121,68149],[68160,68168],[68176,68184],[68192,68255],[68288,68324],[68331,68342],[68352,68405],[68409,68437],[68440,68466],[68472,68497],[68505,68508],[68521,68527],[68608,68680],[68736,68786],[68800,68850],[68858,68899],[68912,68921],[68928,68965],[68974,68997],[69006,69007],[69216,69246],[69248,69289],[69293,69293],[69296,69297],[69314,69319],[69328,69336],[69376,69415],[69424,69445],[69457,69465],[69488,69505],[69510,69513],[69552,69579],[69600,69622],[69632,69632],[69634,69687],[69703,69709],[69714,69743],[69745,69746],[69749,69749],[69762,69810],[69815,69816],[69819,69820],[69822,69825],[69840,69864],[69872,69881],[69891,69926],[69932,69932],[69942,69959],[69968,70002],[70004,70006],[70018,70069],[70079,70079],[70081,70088],[70093,70094],[70096,70111],[70113,70132],[70144,70161],[70163,70190],[70194,70195],[70200,70205],[70207,70208],[70272,70278],[70280,70280],[70282,70285],[70287,70301],[70303,70313],[70320,70366],[70368,70370],[70384,70393],[70402,70403],[70405,70412],[70415,70416],[70419,70440],[70442,70448],[70450,70451],[70453,70457],[70461,70461],[70463,70463],[70465,70468],[70471,70472],[70475,70476],[70480,70480],[70493,70499],[70528,70537],[70539,70539],[70542,70542],[70544,70581],[70583,70583],[70585,70586],[70602,70602],[70604,70605],[70609,70609],[70611,70613],[70615,70616],[70656,70711],[70720,70721],[70725,70725],[70727,70747],[70749,70749],[70751,70753],[70784,70831],[70833,70834],[70841,70841],[70843,70844],[70846,70846],[70849,70849],[70852,70855],[70864,70873],[71040,71086],[71088,71089],[71096,71099],[71102,71102],[71105,71131],[71168,71218],[71227,71228],[71230,71230],[71233,71236],[71248,71257],[71264,71276],[71296,71338],[71340,71340],[71342,71343],[71352,71353],[71360,71369],[71376,71395],[71424,71450],[71454,71454],[71456,71457],[71462,71462],[71472,71494],[71680,71726],[71736,71736],[71739,71739],[71840,71922],[71935,71942],[71945,71945],[71948,71955],[71957,71958],[71960,71983],[71985,71989],[71991,71992],[71999,72002],[72004,72006],[72016,72025],[72096,72103],[72106,72147],[72156,72159],[72161,72164],[72192,72192],[72203,72242],[72249,72250],[72255,72262],[72272,72272],[72279,72280],[72284,72329],[72343,72343],[72346,72354],[72368,72440],[72448,72457],[72545,72545],[72549,72549],[72551,72551],[72640,72673],[72688,72697],[72704,72712],[72714,72751],[72766,72766],[72768,72773],[72784,72812],[72816,72847],[72873,72873],[72881,72881],[72884,72884],[72960,72966],[72968,72969],[72971,73008],[73030,73030],[73040,73049],[73056,73061],[73063,73064],[73066,73102],[73107,73108],[73110,73110],[73112,73112],[73120,73129],[73136,73179],[73184,73193],[73440,73458],[73461,73464],[73474,73488],[73490,73525],[73534,73535],[73539,73561],[73648,73648],[73664,73713],[73727,74649],[74752,74862],[74864,74868],[74880,75075],[77712,77810],[77824,78895],[78913,78918],[78944,82938],[82944,83526],[90368,90397],[90410,90412],[90416,90425],[92160,92728],[92736,92766],[92768,92777],[92782,92862],[92864,92873],[92880,92909],[92917,92917],[92928,92975],[92983,92997],[93008,93017],[93019,93025],[93027,93047],[93053,93071],[93504,93561],[93760,93850],[93856,93880],[93883,93907],[93952,94026],[94032,94087],[94099,94111],[94176,94179],[94194,94198],[94208,101589],[101631,101662],[101760,101874],[110576,110579],[110581,110587],[110589,110590],[110592,110882],[110898,110898],[110928,110930],[110933,110933],[110948,110951],[110960,111355],[113664,113770],[113776,113788],[113792,113800],[113808,113817],[113820,113820],[113823,113823],[117760,118012],[118016,118451],[118458,118480],[118496,118512],[118608,118723],[118784,119029],[119040,119078],[119081,119140],[119146,119148],[119171,119172],[119180,119209],[119214,119274],[119296,119361],[119365,119365],[119488,119507],[119520,119539],[119552,119638],[119648,119672],[119808,119892],[119894,119964],[119966,119967],[119970,119970],[119973,119974],[119977,119980],[119982,119993],[119995,119995],[119997,120003],[120005,120069],[120071,120074],[120077,120084],[120086,120092],[120094,120121],[120123,120126],[120128,120132],[120134,120134],[120138,120144],[120146,120485],[120488,120779],[120782,121343],[121399,121402],[121453,121460],[121462,121475],[121477,121483],[122624,122654],[122661,122666],[122928,122989],[123136,123180],[123191,123197],[123200,123209],[123214,123215],[123536,123565],[123584,123627],[123632,123641],[123647,123647],[124112,124139],[124144,124153],[124368,124397],[124400,124410],[124415,124415],[124608,124638],[124640,124642],[124644,124645],[124647,124653],[124656,124660],[124670,124671],[124896,124902],[124904,124907],[124909,124910],[124912,124926],[124928,125124],[125127,125135],[125184,125251],[125259,125259],[125264,125273],[125278,125279],[126065,126132],[126209,126269],[126464,126467],[126469,126495],[126497,126498],[126500,126500],[126503,126503],[126505,126514],[126516,126519],[126521,126521],[126523,126523],[126530,126530],[126535,126535],[126537,126537],[126539,126539],[126541,126543],[126545,126546],[126548,126548],[126551,126551],[126553,126553],[126555,126555],[126557,126557],[126559,126559],[126561,126562],[126564,126564],[126567,126570],[126572,126578],[126580,126583],[126585,126588],[126590,126590],[126592,126601],[126603,126619],[126625,126627],[126629,126633],[126635,126651],[126704,126705],[126976,127019],[127024,127123],[127136,127150],[127153,127167],[127169,127183],[127185,127221],[127232,127405],[127462,127490],[127504,127547],[127552,127560],[127568,127569],[127584,127589],[127744,128728],[128732,128748],[128752,128764],[128768,128985],[128992,129003],[129008,129008],[129024,129035],[129040,129095],[129104,129113],[129120,129159],[129168,129197],[129200,129211],[129216,129217],[129232,129240],[129280,129623],[129632,129645],[129648,129660],[129664,129674],[129678,129734],[129736,129736],[129741,129756],[129759,129770],[129775,129784],[129792,129938],[129940,130042],[131072,173791],[173824,178205],[178208,183981],[183984,191456],[191472,192093],[194560,195101],[196608,201546],[201552,210041]]\",\n  \"Gr_Ext\": \"[[768,879],[1155,1161],[1425,1469],[1471,1471],[1473,1474],[1476,1477],[1479,1479],[1552,1562],[1611,1631],[1648,1648],[1750,1756],[1759,1764],[1767,1768],[1770,1773],[1809,1809],[1840,1866],[1958,1968],[2027,2035],[2045,2045],[2070,2073],[2075,2083],[2085,2087],[2089,2093],[2137,2139],[2199,2207],[2250,2273],[2275,2306],[2362,2362],[2364,2364],[2369,2376],[2381,2381],[2385,2391],[2402,2403],[2433,2433],[2492,2492],[2494,2494],[2497,2500],[2509,2509],[2519,2519],[2530,2531],[2558,2558],[2561,2562],[2620,2620],[2625,2626],[2631,2632],[2635,2637],[2641,2641],[2672,2673],[2677,2677],[2689,2690],[2748,2748],[2753,2757],[2759,2760],[2765,2765],[2786,2787],[2810,2815],[2817,2817],[2876,2876],[2878,2879],[2881,2884],[2893,2893],[2901,2903],[2914,2915],[2946,2946],[3006,3006],[3008,3008],[3021,3021],[3031,3031],[3072,3072],[3076,3076],[3132,3132],[3134,3136],[3142,3144],[3146,3149],[3157,3158],[3170,3171],[3201,3201],[3260,3260],[3263,3264],[3266,3266],[3270,3272],[3274,3277],[3285,3286],[3298,3299],[3328,3329],[3387,3388],[3390,3390],[3393,3396],[3405,3405],[3415,3415],[3426,3427],[3457,3457],[3530,3530],[3535,3535],[3538,3540],[3542,3542],[3551,3551],[3633,3633],[3636,3642],[3655,3662],[3761,3761],[3764,3772],[3784,3790],[3864,3865],[3893,3893],[3895,3895],[3897,3897],[3953,3966],[3968,3972],[3974,3975],[3981,3991],[3993,4028],[4038,4038],[4141,4144],[4146,4151],[4153,4154],[4157,4158],[4184,4185],[4190,4192],[4209,4212],[4226,4226],[4229,4230],[4237,4237],[4253,4253],[4957,4959],[5906,5909],[5938,5940],[5970,5971],[6002,6003],[6068,6069],[6071,6077],[6086,6086],[6089,6099],[6109,6109],[6155,6157],[6159,6159],[6277,6278],[6313,6313],[6432,6434],[6439,6440],[6450,6450],[6457,6459],[6679,6680],[6683,6683],[6742,6742],[6744,6750],[6752,6752],[6754,6754],[6757,6764],[6771,6780],[6783,6783],[6832,6877],[6880,6891],[6912,6915],[6964,6973],[6978,6980],[7019,7027],[7040,7041],[7074,7077],[7080,7085],[7142,7142],[7144,7145],[7149,7149],[7151,7155],[7212,7219],[7222,7223],[7376,7378],[7380,7392],[7394,7400],[7405,7405],[7412,7412],[7416,7417],[7616,7679],[8204,8204],[8400,8432],[11503,11505],[11647,11647],[11744,11775],[12330,12335],[12441,12442],[42607,42610],[42612,42621],[42654,42655],[42736,42737],[43010,43010],[43014,43014],[43019,43019],[43045,43046],[43052,43052],[43204,43205],[43232,43249],[43263,43263],[43302,43309],[43335,43345],[43347,43347],[43392,43394],[43443,43443],[43446,43449],[43452,43453],[43456,43456],[43493,43493],[43561,43566],[43569,43570],[43573,43574],[43587,43587],[43596,43596],[43644,43644],[43696,43696],[43698,43700],[43703,43704],[43710,43711],[43713,43713],[43756,43757],[43766,43766],[44005,44005],[44008,44008],[44013,44013],[64286,64286],[65024,65039],[65056,65071],[65438,65439],[66045,66045],[66272,66272],[66422,66426],[68097,68099],[68101,68102],[68108,68111],[68152,68154],[68159,68159],[68325,68326],[68900,68903],[68969,68973],[69291,69292],[69370,69375],[69446,69456],[69506,69509],[69633,69633],[69688,69702],[69744,69744],[69747,69748],[69759,69761],[69811,69814],[69817,69818],[69826,69826],[69888,69890],[69927,69931],[69933,69940],[70003,70003],[70016,70017],[70070,70078],[70080,70080],[70089,70092],[70095,70095],[70191,70193],[70196,70199],[70206,70206],[70209,70209],[70367,70367],[70371,70378],[70400,70401],[70459,70460],[70462,70462],[70464,70464],[70477,70477],[70487,70487],[70502,70508],[70512,70516],[70584,70584],[70587,70592],[70594,70594],[70597,70597],[70599,70601],[70606,70608],[70610,70610],[70625,70626],[70712,70719],[70722,70724],[70726,70726],[70750,70750],[70832,70832],[70835,70840],[70842,70842],[70845,70845],[70847,70848],[70850,70851],[71087,71087],[71090,71093],[71100,71101],[71103,71104],[71132,71133],[71219,71226],[71229,71229],[71231,71232],[71339,71339],[71341,71341],[71344,71351],[71453,71453],[71455,71455],[71458,71461],[71463,71467],[71727,71735],[71737,71738],[71984,71984],[71995,71998],[72003,72003],[72148,72151],[72154,72155],[72160,72160],[72193,72202],[72243,72248],[72251,72254],[72263,72263],[72273,72278],[72281,72283],[72330,72342],[72344,72345],[72544,72544],[72546,72548],[72550,72550],[72752,72758],[72760,72765],[72767,72767],[72850,72871],[72874,72880],[72882,72883],[72885,72886],[73009,73014],[73018,73018],[73020,73021],[73023,73029],[73031,73031],[73104,73105],[73109,73109],[73111,73111],[73459,73460],[73472,73473],[73526,73530],[73536,73538],[73562,73562],[78912,78912],[78919,78933],[90398,90409],[90413,90415],[92912,92916],[92976,92982],[94031,94031],[94095,94098],[94180,94180],[94192,94193],[113821,113822],[118528,118573],[118576,118598],[119141,119145],[119149,119154],[119163,119170],[119173,119179],[119210,119213],[119362,119364],[121344,121398],[121403,121452],[121461,121461],[121476,121476],[121499,121503],[121505,121519],[122880,122886],[122888,122904],[122907,122913],[122915,122916],[122918,122922],[123023,123023],[123184,123190],[123566,123566],[123628,123631],[124140,124143],[124398,124399],[124643,124643],[124646,124646],[124654,124655],[124661,124661],[125136,125142],[125252,125258],[917536,917631],[917760,917999]]\",\n  \"Hex\": \"[[48,57],[65,70],[97,102],[65296,65305],[65313,65318],[65345,65350]]\",\n  \"IDC\": \"[[48,57],[65,90],[95,95],[97,122],[170,170],[181,181],[183,183],[186,186],[192,214],[216,246],[248,705],[710,721],[736,740],[748,748],[750,750],[768,884],[886,887],[890,893],[895,895],[902,906],[908,908],[910,929],[931,1013],[1015,1153],[1155,1159],[1162,1327],[1329,1366],[1369,1369],[1376,1416],[1425,1469],[1471,1471],[1473,1474],[1476,1477],[1479,1479],[1488,1514],[1519,1522],[1552,1562],[1568,1641],[1646,1747],[1749,1756],[1759,1768],[1770,1788],[1791,1791],[1808,1866],[1869,1969],[1984,2037],[2042,2042],[2045,2045],[2048,2093],[2112,2139],[2144,2154],[2160,2183],[2185,2191],[2199,2273],[2275,2403],[2406,2415],[2417,2435],[2437,2444],[2447,2448],[2451,2472],[2474,2480],[2482,2482],[2486,2489],[2492,2500],[2503,2504],[2507,2510],[2519,2519],[2524,2525],[2527,2531],[2534,2545],[2556,2556],[2558,2558],[2561,2563],[2565,2570],[2575,2576],[2579,2600],[2602,2608],[2610,2611],[2613,2614],[2616,2617],[2620,2620],[2622,2626],[2631,2632],[2635,2637],[2641,2641],[2649,2652],[2654,2654],[2662,2677],[2689,2691],[2693,2701],[2703,2705],[2707,2728],[2730,2736],[2738,2739],[2741,2745],[2748,2757],[2759,2761],[2763,2765],[2768,2768],[2784,2787],[2790,2799],[2809,2815],[2817,2819],[2821,2828],[2831,2832],[2835,2856],[2858,2864],[2866,2867],[2869,2873],[2876,2884],[2887,2888],[2891,2893],[2901,2903],[2908,2909],[2911,2915],[2918,2927],[2929,2929],[2946,2947],[2949,2954],[2958,2960],[2962,2965],[2969,2970],[2972,2972],[2974,2975],[2979,2980],[2984,2986],[2990,3001],[3006,3010],[3014,3016],[3018,3021],[3024,3024],[3031,3031],[3046,3055],[3072,3084],[3086,3088],[3090,3112],[3114,3129],[3132,3140],[3142,3144],[3146,3149],[3157,3158],[3160,3162],[3164,3165],[3168,3171],[3174,3183],[3200,3203],[3205,3212],[3214,3216],[3218,3240],[3242,3251],[3253,3257],[3260,3268],[3270,3272],[3274,3277],[3285,3286],[3292,3294],[3296,3299],[3302,3311],[3313,3315],[3328,3340],[3342,3344],[3346,3396],[3398,3400],[3402,3406],[3412,3415],[3423,3427],[3430,3439],[3450,3455],[3457,3459],[3461,3478],[3482,3505],[3507,3515],[3517,3517],[3520,3526],[3530,3530],[3535,3540],[3542,3542],[3544,3551],[3558,3567],[3570,3571],[3585,3642],[3648,3662],[3664,3673],[3713,3714],[3716,3716],[3718,3722],[3724,3747],[3749,3749],[3751,3773],[3776,3780],[3782,3782],[3784,3790],[3792,3801],[3804,3807],[3840,3840],[3864,3865],[3872,3881],[3893,3893],[3895,3895],[3897,3897],[3902,3911],[3913,3948],[3953,3972],[3974,3991],[3993,4028],[4038,4038],[4096,4169],[4176,4253],[4256,4293],[4295,4295],[4301,4301],[4304,4346],[4348,4680],[4682,4685],[4688,4694],[4696,4696],[4698,4701],[4704,4744],[4746,4749],[4752,4784],[4786,4789],[4792,4798],[4800,4800],[4802,4805],[4808,4822],[4824,4880],[4882,4885],[4888,4954],[4957,4959],[4969,4977],[4992,5007],[5024,5109],[5112,5117],[5121,5740],[5743,5759],[5761,5786],[5792,5866],[5870,5880],[5888,5909],[5919,5940],[5952,5971],[5984,5996],[5998,6000],[6002,6003],[6016,6099],[6103,6103],[6108,6109],[6112,6121],[6155,6157],[6159,6169],[6176,6264],[6272,6314],[6320,6389],[6400,6430],[6432,6443],[6448,6459],[6470,6509],[6512,6516],[6528,6571],[6576,6601],[6608,6618],[6656,6683],[6688,6750],[6752,6780],[6783,6793],[6800,6809],[6823,6823],[6832,6845],[6847,6877],[6880,6891],[6912,6988],[6992,7001],[7019,7027],[7040,7155],[7168,7223],[7232,7241],[7245,7293],[7296,7306],[7312,7354],[7357,7359],[7376,7378],[7380,7418],[7424,7957],[7960,7965],[7968,8005],[8008,8013],[8016,8023],[8025,8025],[8027,8027],[8029,8029],[8031,8061],[8064,8116],[8118,8124],[8126,8126],[8130,8132],[8134,8140],[8144,8147],[8150,8155],[8160,8172],[8178,8180],[8182,8188],[8204,8205],[8255,8256],[8276,8276],[8305,8305],[8319,8319],[8336,8348],[8400,8412],[8417,8417],[8421,8432],[8450,8450],[8455,8455],[8458,8467],[8469,8469],[8472,8477],[8484,8484],[8486,8486],[8488,8488],[8490,8505],[8508,8511],[8517,8521],[8526,8526],[8544,8584],[11264,11492],[11499,11507],[11520,11557],[11559,11559],[11565,11565],[11568,11623],[11631,11631],[11647,11670],[11680,11686],[11688,11694],[11696,11702],[11704,11710],[11712,11718],[11720,11726],[11728,11734],[11736,11742],[11744,11775],[12293,12295],[12321,12335],[12337,12341],[12344,12348],[12353,12438],[12441,12447],[12449,12543],[12549,12591],[12593,12686],[12704,12735],[12784,12799],[13312,19903],[19968,42124],[42192,42237],[42240,42508],[42512,42539],[42560,42607],[42612,42621],[42623,42737],[42775,42783],[42786,42888],[42891,42972],[42993,43047],[43052,43052],[43072,43123],[43136,43205],[43216,43225],[43232,43255],[43259,43259],[43261,43309],[43312,43347],[43360,43388],[43392,43456],[43471,43481],[43488,43518],[43520,43574],[43584,43597],[43600,43609],[43616,43638],[43642,43714],[43739,43741],[43744,43759],[43762,43766],[43777,43782],[43785,43790],[43793,43798],[43808,43814],[43816,43822],[43824,43866],[43868,43881],[43888,44010],[44012,44013],[44016,44025],[44032,55203],[55216,55238],[55243,55291],[63744,64109],[64112,64217],[64256,64262],[64275,64279],[64285,64296],[64298,64310],[64312,64316],[64318,64318],[64320,64321],[64323,64324],[64326,64433],[64467,64829],[64848,64911],[64914,64967],[65008,65019],[65024,65039],[65056,65071],[65075,65076],[65101,65103],[65136,65140],[65142,65276],[65296,65305],[65313,65338],[65343,65343],[65345,65370],[65381,65470],[65474,65479],[65482,65487],[65490,65495],[65498,65500],[65536,65547],[65549,65574],[65576,65594],[65596,65597],[65599,65613],[65616,65629],[65664,65786],[65856,65908],[66045,66045],[66176,66204],[66208,66256],[66272,66272],[66304,66335],[66349,66378],[66384,66426],[66432,66461],[66464,66499],[66504,66511],[66513,66517],[66560,66717],[66720,66729],[66736,66771],[66776,66811],[66816,66855],[66864,66915],[66928,66938],[66940,66954],[66956,66962],[66964,66965],[66967,66977],[66979,66993],[66995,67001],[67003,67004],[67008,67059],[67072,67382],[67392,67413],[67424,67431],[67456,67461],[67463,67504],[67506,67514],[67584,67589],[67592,67592],[67594,67637],[67639,67640],[67644,67644],[67647,67669],[67680,67702],[67712,67742],[67808,67826],[67828,67829],[67840,67861],[67872,67897],[67904,67929],[67968,68023],[68030,68031],[68096,68099],[68101,68102],[68108,68115],[68117,68119],[68121,68149],[68152,68154],[68159,68159],[68192,68220],[68224,68252],[68288,68295],[68297,68326],[68352,68405],[68416,68437],[68448,68466],[68480,68497],[68608,68680],[68736,68786],[68800,68850],[68864,68903],[68912,68921],[68928,68965],[68969,68973],[68975,68997],[69248,69289],[69291,69292],[69296,69297],[69314,69319],[69370,69404],[69415,69415],[69424,69456],[69488,69509],[69552,69572],[69600,69622],[69632,69702],[69734,69749],[69759,69818],[69826,69826],[69840,69864],[69872,69881],[69888,69940],[69942,69951],[69956,69959],[69968,70003],[70006,70006],[70016,70084],[70089,70092],[70094,70106],[70108,70108],[70144,70161],[70163,70199],[70206,70209],[70272,70278],[70280,70280],[70282,70285],[70287,70301],[70303,70312],[70320,70378],[70384,70393],[70400,70403],[70405,70412],[70415,70416],[70419,70440],[70442,70448],[70450,70451],[70453,70457],[70459,70468],[70471,70472],[70475,70477],[70480,70480],[70487,70487],[70493,70499],[70502,70508],[70512,70516],[70528,70537],[70539,70539],[70542,70542],[70544,70581],[70583,70592],[70594,70594],[70597,70597],[70599,70602],[70604,70611],[70625,70626],[70656,70730],[70736,70745],[70750,70753],[70784,70853],[70855,70855],[70864,70873],[71040,71093],[71096,71104],[71128,71133],[71168,71232],[71236,71236],[71248,71257],[71296,71352],[71360,71369],[71376,71395],[71424,71450],[71453,71467],[71472,71481],[71488,71494],[71680,71738],[71840,71913],[71935,71942],[71945,71945],[71948,71955],[71957,71958],[71960,71989],[71991,71992],[71995,72003],[72016,72025],[72096,72103],[72106,72151],[72154,72161],[72163,72164],[72192,72254],[72263,72263],[72272,72345],[72349,72349],[72368,72440],[72544,72551],[72640,72672],[72688,72697],[72704,72712],[72714,72758],[72760,72768],[72784,72793],[72818,72847],[72850,72871],[72873,72886],[72960,72966],[72968,72969],[72971,73014],[73018,73018],[73020,73021],[73023,73031],[73040,73049],[73056,73061],[73063,73064],[73066,73102],[73104,73105],[73107,73112],[73120,73129],[73136,73179],[73184,73193],[73440,73462],[73472,73488],[73490,73530],[73534,73538],[73552,73562],[73648,73648],[73728,74649],[74752,74862],[74880,75075],[77712,77808],[77824,78895],[78912,78933],[78944,82938],[82944,83526],[90368,90425],[92160,92728],[92736,92766],[92768,92777],[92784,92862],[92864,92873],[92880,92909],[92912,92916],[92928,92982],[92992,92995],[93008,93017],[93027,93047],[93053,93071],[93504,93548],[93552,93561],[93760,93823],[93856,93880],[93883,93907],[93952,94026],[94031,94087],[94095,94111],[94176,94177],[94179,94180],[94192,94198],[94208,101589],[101631,101662],[101760,101874],[110576,110579],[110581,110587],[110589,110590],[110592,110882],[110898,110898],[110928,110930],[110933,110933],[110948,110951],[110960,111355],[113664,113770],[113776,113788],[113792,113800],[113808,113817],[113821,113822],[118000,118009],[118528,118573],[118576,118598],[119141,119145],[119149,119154],[119163,119170],[119173,119179],[119210,119213],[119362,119364],[119808,119892],[119894,119964],[119966,119967],[119970,119970],[119973,119974],[119977,119980],[119982,119993],[119995,119995],[119997,120003],[120005,120069],[120071,120074],[120077,120084],[120086,120092],[120094,120121],[120123,120126],[120128,120132],[120134,120134],[120138,120144],[120146,120485],[120488,120512],[120514,120538],[120540,120570],[120572,120596],[120598,120628],[120630,120654],[120656,120686],[120688,120712],[120714,120744],[120746,120770],[120772,120779],[120782,120831],[121344,121398],[121403,121452],[121461,121461],[121476,121476],[121499,121503],[121505,121519],[122624,122654],[122661,122666],[122880,122886],[122888,122904],[122907,122913],[122915,122916],[122918,122922],[122928,122989],[123023,123023],[123136,123180],[123184,123197],[123200,123209],[123214,123214],[123536,123566],[123584,123641],[124112,124153],[124368,124410],[124608,124638],[124640,124661],[124670,124671],[124896,124902],[124904,124907],[124909,124910],[124912,124926],[124928,125124],[125136,125142],[125184,125259],[125264,125273],[126464,126467],[126469,126495],[126497,126498],[126500,126500],[126503,126503],[126505,126514],[126516,126519],[126521,126521],[126523,126523],[126530,126530],[126535,126535],[126537,126537],[126539,126539],[126541,126543],[126545,126546],[126548,126548],[126551,126551],[126553,126553],[126555,126555],[126557,126557],[126559,126559],[126561,126562],[126564,126564],[126567,126570],[126572,126578],[126580,126583],[126585,126588],[126590,126590],[126592,126601],[126603,126619],[126625,126627],[126629,126633],[126635,126651],[130032,130041],[131072,173791],[173824,178205],[178208,183981],[183984,191456],[191472,192093],[194560,195101],[196608,201546],[201552,210041],[917760,917999]]\",\n  \"IDS\": \"[[65,90],[97,122],[170,170],[181,181],[186,186],[192,214],[216,246],[248,705],[710,721],[736,740],[748,748],[750,750],[880,884],[886,887],[890,893],[895,895],[902,902],[904,906],[908,908],[910,929],[931,1013],[1015,1153],[1162,1327],[1329,1366],[1369,1369],[1376,1416],[1488,1514],[1519,1522],[1568,1610],[1646,1647],[1649,1747],[1749,1749],[1765,1766],[1774,1775],[1786,1788],[1791,1791],[1808,1808],[1810,1839],[1869,1957],[1969,1969],[1994,2026],[2036,2037],[2042,2042],[2048,2069],[2074,2074],[2084,2084],[2088,2088],[2112,2136],[2144,2154],[2160,2183],[2185,2191],[2208,2249],[2308,2361],[2365,2365],[2384,2384],[2392,2401],[2417,2432],[2437,2444],[2447,2448],[2451,2472],[2474,2480],[2482,2482],[2486,2489],[2493,2493],[2510,2510],[2524,2525],[2527,2529],[2544,2545],[2556,2556],[2565,2570],[2575,2576],[2579,2600],[2602,2608],[2610,2611],[2613,2614],[2616,2617],[2649,2652],[2654,2654],[2674,2676],[2693,2701],[2703,2705],[2707,2728],[2730,2736],[2738,2739],[2741,2745],[2749,2749],[2768,2768],[2784,2785],[2809,2809],[2821,2828],[2831,2832],[2835,2856],[2858,2864],[2866,2867],[2869,2873],[2877,2877],[2908,2909],[2911,2913],[2929,2929],[2947,2947],[2949,2954],[2958,2960],[2962,2965],[2969,2970],[2972,2972],[2974,2975],[2979,2980],[2984,2986],[2990,3001],[3024,3024],[3077,3084],[3086,3088],[3090,3112],[3114,3129],[3133,3133],[3160,3162],[3164,3165],[3168,3169],[3200,3200],[3205,3212],[3214,3216],[3218,3240],[3242,3251],[3253,3257],[3261,3261],[3292,3294],[3296,3297],[3313,3314],[3332,3340],[3342,3344],[3346,3386],[3389,3389],[3406,3406],[3412,3414],[3423,3425],[3450,3455],[3461,3478],[3482,3505],[3507,3515],[3517,3517],[3520,3526],[3585,3632],[3634,3635],[3648,3654],[3713,3714],[3716,3716],[3718,3722],[3724,3747],[3749,3749],[3751,3760],[3762,3763],[3773,3773],[3776,3780],[3782,3782],[3804,3807],[3840,3840],[3904,3911],[3913,3948],[3976,3980],[4096,4138],[4159,4159],[4176,4181],[4186,4189],[4193,4193],[4197,4198],[4206,4208],[4213,4225],[4238,4238],[4256,4293],[4295,4295],[4301,4301],[4304,4346],[4348,4680],[4682,4685],[4688,4694],[4696,4696],[4698,4701],[4704,4744],[4746,4749],[4752,4784],[4786,4789],[4792,4798],[4800,4800],[4802,4805],[4808,4822],[4824,4880],[4882,4885],[4888,4954],[4992,5007],[5024,5109],[5112,5117],[5121,5740],[5743,5759],[5761,5786],[5792,5866],[5870,5880],[5888,5905],[5919,5937],[5952,5969],[5984,5996],[5998,6000],[6016,6067],[6103,6103],[6108,6108],[6176,6264],[6272,6312],[6314,6314],[6320,6389],[6400,6430],[6480,6509],[6512,6516],[6528,6571],[6576,6601],[6656,6678],[6688,6740],[6823,6823],[6917,6963],[6981,6988],[7043,7072],[7086,7087],[7098,7141],[7168,7203],[7245,7247],[7258,7293],[7296,7306],[7312,7354],[7357,7359],[7401,7404],[7406,7411],[7413,7414],[7418,7418],[7424,7615],[7680,7957],[7960,7965],[7968,8005],[8008,8013],[8016,8023],[8025,8025],[8027,8027],[8029,8029],[8031,8061],[8064,8116],[8118,8124],[8126,8126],[8130,8132],[8134,8140],[8144,8147],[8150,8155],[8160,8172],[8178,8180],[8182,8188],[8305,8305],[8319,8319],[8336,8348],[8450,8450],[8455,8455],[8458,8467],[8469,8469],[8472,8477],[8484,8484],[8486,8486],[8488,8488],[8490,8505],[8508,8511],[8517,8521],[8526,8526],[8544,8584],[11264,11492],[11499,11502],[11506,11507],[11520,11557],[11559,11559],[11565,11565],[11568,11623],[11631,11631],[11648,11670],[11680,11686],[11688,11694],[11696,11702],[11704,11710],[11712,11718],[11720,11726],[11728,11734],[11736,11742],[12293,12295],[12321,12329],[12337,12341],[12344,12348],[12353,12438],[12443,12447],[12449,12538],[12540,12543],[12549,12591],[12593,12686],[12704,12735],[12784,12799],[13312,19903],[19968,42124],[42192,42237],[42240,42508],[42512,42527],[42538,42539],[42560,42606],[42623,42653],[42656,42735],[42775,42783],[42786,42888],[42891,42972],[42993,43009],[43011,43013],[43015,43018],[43020,43042],[43072,43123],[43138,43187],[43250,43255],[43259,43259],[43261,43262],[43274,43301],[43312,43334],[43360,43388],[43396,43442],[43471,43471],[43488,43492],[43494,43503],[43514,43518],[43520,43560],[43584,43586],[43588,43595],[43616,43638],[43642,43642],[43646,43695],[43697,43697],[43701,43702],[43705,43709],[43712,43712],[43714,43714],[43739,43741],[43744,43754],[43762,43764],[43777,43782],[43785,43790],[43793,43798],[43808,43814],[43816,43822],[43824,43866],[43868,43881],[43888,44002],[44032,55203],[55216,55238],[55243,55291],[63744,64109],[64112,64217],[64256,64262],[64275,64279],[64285,64285],[64287,64296],[64298,64310],[64312,64316],[64318,64318],[64320,64321],[64323,64324],[64326,64433],[64467,64829],[64848,64911],[64914,64967],[65008,65019],[65136,65140],[65142,65276],[65313,65338],[65345,65370],[65382,65470],[65474,65479],[65482,65487],[65490,65495],[65498,65500],[65536,65547],[65549,65574],[65576,65594],[65596,65597],[65599,65613],[65616,65629],[65664,65786],[65856,65908],[66176,66204],[66208,66256],[66304,66335],[66349,66378],[66384,66421],[66432,66461],[66464,66499],[66504,66511],[66513,66517],[66560,66717],[66736,66771],[66776,66811],[66816,66855],[66864,66915],[66928,66938],[66940,66954],[66956,66962],[66964,66965],[66967,66977],[66979,66993],[66995,67001],[67003,67004],[67008,67059],[67072,67382],[67392,67413],[67424,67431],[67456,67461],[67463,67504],[67506,67514],[67584,67589],[67592,67592],[67594,67637],[67639,67640],[67644,67644],[67647,67669],[67680,67702],[67712,67742],[67808,67826],[67828,67829],[67840,67861],[67872,67897],[67904,67929],[67968,68023],[68030,68031],[68096,68096],[68112,68115],[68117,68119],[68121,68149],[68192,68220],[68224,68252],[68288,68295],[68297,68324],[68352,68405],[68416,68437],[68448,68466],[68480,68497],[68608,68680],[68736,68786],[68800,68850],[68864,68899],[68938,68965],[68975,68997],[69248,69289],[69296,69297],[69314,69319],[69376,69404],[69415,69415],[69424,69445],[69488,69505],[69552,69572],[69600,69622],[69635,69687],[69745,69746],[69749,69749],[69763,69807],[69840,69864],[69891,69926],[69956,69956],[69959,69959],[69968,70002],[70006,70006],[70019,70066],[70081,70084],[70106,70106],[70108,70108],[70144,70161],[70163,70187],[70207,70208],[70272,70278],[70280,70280],[70282,70285],[70287,70301],[70303,70312],[70320,70366],[70405,70412],[70415,70416],[70419,70440],[70442,70448],[70450,70451],[70453,70457],[70461,70461],[70480,70480],[70493,70497],[70528,70537],[70539,70539],[70542,70542],[70544,70581],[70583,70583],[70609,70609],[70611,70611],[70656,70708],[70727,70730],[70751,70753],[70784,70831],[70852,70853],[70855,70855],[71040,71086],[71128,71131],[71168,71215],[71236,71236],[71296,71338],[71352,71352],[71424,71450],[71488,71494],[71680,71723],[71840,71903],[71935,71942],[71945,71945],[71948,71955],[71957,71958],[71960,71983],[71999,71999],[72001,72001],[72096,72103],[72106,72144],[72161,72161],[72163,72163],[72192,72192],[72203,72242],[72250,72250],[72272,72272],[72284,72329],[72349,72349],[72368,72440],[72640,72672],[72704,72712],[72714,72750],[72768,72768],[72818,72847],[72960,72966],[72968,72969],[72971,73008],[73030,73030],[73056,73061],[73063,73064],[73066,73097],[73112,73112],[73136,73179],[73440,73458],[73474,73474],[73476,73488],[73490,73523],[73648,73648],[73728,74649],[74752,74862],[74880,75075],[77712,77808],[77824,78895],[78913,78918],[78944,82938],[82944,83526],[90368,90397],[92160,92728],[92736,92766],[92784,92862],[92880,92909],[92928,92975],[92992,92995],[93027,93047],[93053,93071],[93504,93548],[93760,93823],[93856,93880],[93883,93907],[93952,94026],[94032,94032],[94099,94111],[94176,94177],[94179,94179],[94194,94198],[94208,101589],[101631,101662],[101760,101874],[110576,110579],[110581,110587],[110589,110590],[110592,110882],[110898,110898],[110928,110930],[110933,110933],[110948,110951],[110960,111355],[113664,113770],[113776,113788],[113792,113800],[113808,113817],[119808,119892],[119894,119964],[119966,119967],[119970,119970],[119973,119974],[119977,119980],[119982,119993],[119995,119995],[119997,120003],[120005,120069],[120071,120074],[120077,120084],[120086,120092],[120094,120121],[120123,120126],[120128,120132],[120134,120134],[120138,120144],[120146,120485],[120488,120512],[120514,120538],[120540,120570],[120572,120596],[120598,120628],[120630,120654],[120656,120686],[120688,120712],[120714,120744],[120746,120770],[120772,120779],[122624,122654],[122661,122666],[122928,122989],[123136,123180],[123191,123197],[123214,123214],[123536,123565],[123584,123627],[124112,124139],[124368,124397],[124400,124400],[124608,124638],[124640,124642],[124644,124645],[124647,124653],[124656,124660],[124670,124671],[124896,124902],[124904,124907],[124909,124910],[124912,124926],[124928,125124],[125184,125251],[125259,125259],[126464,126467],[126469,126495],[126497,126498],[126500,126500],[126503,126503],[126505,126514],[126516,126519],[126521,126521],[126523,126523],[126530,126530],[126535,126535],[126537,126537],[126539,126539],[126541,126543],[126545,126546],[126548,126548],[126551,126551],[126553,126553],[126555,126555],[126557,126557],[126559,126559],[126561,126562],[126564,126564],[126567,126570],[126572,126578],[126580,126583],[126585,126588],[126590,126590],[126592,126601],[126603,126619],[126625,126627],[126629,126633],[126635,126651],[131072,173791],[173824,178205],[178208,183981],[183984,191456],[191472,192093],[194560,195101],[196608,201546],[201552,210041]]\",\n  \"IDSB\": \"[[12272,12273],[12276,12285],[12783,12783]]\",\n  \"IDST\": \"[[12274,12275]]\",\n  \"Ideo\": \"[[12294,12295],[12321,12329],[12344,12346],[13312,19903],[19968,40959],[63744,64109],[64112,64217],[94180,94180],[94194,94198],[94208,101589],[101631,101662],[101760,101874],[110960,111355],[131072,173791],[173824,178205],[178208,183981],[183984,191456],[191472,192093],[194560,195101],[196608,201546],[201552,210041]]\",\n  \"Join_C\": \"[[8204,8205]]\",\n  \"L\": \"[[65,90],[97,122],[170,170],[181,181],[186,186],[192,214],[216,246],[248,705],[710,721],[736,740],[748,748],[750,750],[880,884],[886,887],[890,893],[895,895],[902,902],[904,906],[908,908],[910,929],[931,1013],[1015,1153],[1162,1327],[1329,1366],[1369,1369],[1376,1416],[1488,1514],[1519,1522],[1568,1610],[1646,1647],[1649,1747],[1749,1749],[1765,1766],[1774,1775],[1786,1788],[1791,1791],[1808,1808],[1810,1839],[1869,1957],[1969,1969],[1994,2026],[2036,2037],[2042,2042],[2048,2069],[2074,2074],[2084,2084],[2088,2088],[2112,2136],[2144,2154],[2160,2183],[2185,2191],[2208,2249],[2308,2361],[2365,2365],[2384,2384],[2392,2401],[2417,2432],[2437,2444],[2447,2448],[2451,2472],[2474,2480],[2482,2482],[2486,2489],[2493,2493],[2510,2510],[2524,2525],[2527,2529],[2544,2545],[2556,2556],[2565,2570],[2575,2576],[2579,2600],[2602,2608],[2610,2611],[2613,2614],[2616,2617],[2649,2652],[2654,2654],[2674,2676],[2693,2701],[2703,2705],[2707,2728],[2730,2736],[2738,2739],[2741,2745],[2749,2749],[2768,2768],[2784,2785],[2809,2809],[2821,2828],[2831,2832],[2835,2856],[2858,2864],[2866,2867],[2869,2873],[2877,2877],[2908,2909],[2911,2913],[2929,2929],[2947,2947],[2949,2954],[2958,2960],[2962,2965],[2969,2970],[2972,2972],[2974,2975],[2979,2980],[2984,2986],[2990,3001],[3024,3024],[3077,3084],[3086,3088],[3090,3112],[3114,3129],[3133,3133],[3160,3162],[3164,3165],[3168,3169],[3200,3200],[3205,3212],[3214,3216],[3218,3240],[3242,3251],[3253,3257],[3261,3261],[3292,3294],[3296,3297],[3313,3314],[3332,3340],[3342,3344],[3346,3386],[3389,3389],[3406,3406],[3412,3414],[3423,3425],[3450,3455],[3461,3478],[3482,3505],[3507,3515],[3517,3517],[3520,3526],[3585,3632],[3634,3635],[3648,3654],[3713,3714],[3716,3716],[3718,3722],[3724,3747],[3749,3749],[3751,3760],[3762,3763],[3773,3773],[3776,3780],[3782,3782],[3804,3807],[3840,3840],[3904,3911],[3913,3948],[3976,3980],[4096,4138],[4159,4159],[4176,4181],[4186,4189],[4193,4193],[4197,4198],[4206,4208],[4213,4225],[4238,4238],[4256,4293],[4295,4295],[4301,4301],[4304,4346],[4348,4680],[4682,4685],[4688,4694],[4696,4696],[4698,4701],[4704,4744],[4746,4749],[4752,4784],[4786,4789],[4792,4798],[4800,4800],[4802,4805],[4808,4822],[4824,4880],[4882,4885],[4888,4954],[4992,5007],[5024,5109],[5112,5117],[5121,5740],[5743,5759],[5761,5786],[5792,5866],[5873,5880],[5888,5905],[5919,5937],[5952,5969],[5984,5996],[5998,6000],[6016,6067],[6103,6103],[6108,6108],[6176,6264],[6272,6276],[6279,6312],[6314,6314],[6320,6389],[6400,6430],[6480,6509],[6512,6516],[6528,6571],[6576,6601],[6656,6678],[6688,6740],[6823,6823],[6917,6963],[6981,6988],[7043,7072],[7086,7087],[7098,7141],[7168,7203],[7245,7247],[7258,7293],[7296,7306],[7312,7354],[7357,7359],[7401,7404],[7406,7411],[7413,7414],[7418,7418],[7424,7615],[7680,7957],[7960,7965],[7968,8005],[8008,8013],[8016,8023],[8025,8025],[8027,8027],[8029,8029],[8031,8061],[8064,8116],[8118,8124],[8126,8126],[8130,8132],[8134,8140],[8144,8147],[8150,8155],[8160,8172],[8178,8180],[8182,8188],[8305,8305],[8319,8319],[8336,8348],[8450,8450],[8455,8455],[8458,8467],[8469,8469],[8473,8477],[8484,8484],[8486,8486],[8488,8488],[8490,8493],[8495,8505],[8508,8511],[8517,8521],[8526,8526],[8579,8580],[11264,11492],[11499,11502],[11506,11507],[11520,11557],[11559,11559],[11565,11565],[11568,11623],[11631,11631],[11648,11670],[11680,11686],[11688,11694],[11696,11702],[11704,11710],[11712,11718],[11720,11726],[11728,11734],[11736,11742],[11823,11823],[12293,12294],[12337,12341],[12347,12348],[12353,12438],[12445,12447],[12449,12538],[12540,12543],[12549,12591],[12593,12686],[12704,12735],[12784,12799],[13312,19903],[19968,42124],[42192,42237],[42240,42508],[42512,42527],[42538,42539],[42560,42606],[42623,42653],[42656,42725],[42775,42783],[42786,42888],[42891,42972],[42993,43009],[43011,43013],[43015,43018],[43020,43042],[43072,43123],[43138,43187],[43250,43255],[43259,43259],[43261,43262],[43274,43301],[43312,43334],[43360,43388],[43396,43442],[43471,43471],[43488,43492],[43494,43503],[43514,43518],[43520,43560],[43584,43586],[43588,43595],[43616,43638],[43642,43642],[43646,43695],[43697,43697],[43701,43702],[43705,43709],[43712,43712],[43714,43714],[43739,43741],[43744,43754],[43762,43764],[43777,43782],[43785,43790],[43793,43798],[43808,43814],[43816,43822],[43824,43866],[43868,43881],[43888,44002],[44032,55203],[55216,55238],[55243,55291],[63744,64109],[64112,64217],[64256,64262],[64275,64279],[64285,64285],[64287,64296],[64298,64310],[64312,64316],[64318,64318],[64320,64321],[64323,64324],[64326,64433],[64467,64829],[64848,64911],[64914,64967],[65008,65019],[65136,65140],[65142,65276],[65313,65338],[65345,65370],[65382,65470],[65474,65479],[65482,65487],[65490,65495],[65498,65500],[65536,65547],[65549,65574],[65576,65594],[65596,65597],[65599,65613],[65616,65629],[65664,65786],[66176,66204],[66208,66256],[66304,66335],[66349,66368],[66370,66377],[66384,66421],[66432,66461],[66464,66499],[66504,66511],[66560,66717],[66736,66771],[66776,66811],[66816,66855],[66864,66915],[66928,66938],[66940,66954],[66956,66962],[66964,66965],[66967,66977],[66979,66993],[66995,67001],[67003,67004],[67008,67059],[67072,67382],[67392,67413],[67424,67431],[67456,67461],[67463,67504],[67506,67514],[67584,67589],[67592,67592],[67594,67637],[67639,67640],[67644,67644],[67647,67669],[67680,67702],[67712,67742],[67808,67826],[67828,67829],[67840,67861],[67872,67897],[67904,67929],[67968,68023],[68030,68031],[68096,68096],[68112,68115],[68117,68119],[68121,68149],[68192,68220],[68224,68252],[68288,68295],[68297,68324],[68352,68405],[68416,68437],[68448,68466],[68480,68497],[68608,68680],[68736,68786],[68800,68850],[68864,68899],[68938,68965],[68975,68997],[69248,69289],[69296,69297],[69314,69319],[69376,69404],[69415,69415],[69424,69445],[69488,69505],[69552,69572],[69600,69622],[69635,69687],[69745,69746],[69749,69749],[69763,69807],[69840,69864],[69891,69926],[69956,69956],[69959,69959],[69968,70002],[70006,70006],[70019,70066],[70081,70084],[70106,70106],[70108,70108],[70144,70161],[70163,70187],[70207,70208],[70272,70278],[70280,70280],[70282,70285],[70287,70301],[70303,70312],[70320,70366],[70405,70412],[70415,70416],[70419,70440],[70442,70448],[70450,70451],[70453,70457],[70461,70461],[70480,70480],[70493,70497],[70528,70537],[70539,70539],[70542,70542],[70544,70581],[70583,70583],[70609,70609],[70611,70611],[70656,70708],[70727,70730],[70751,70753],[70784,70831],[70852,70853],[70855,70855],[71040,71086],[71128,71131],[71168,71215],[71236,71236],[71296,71338],[71352,71352],[71424,71450],[71488,71494],[71680,71723],[71840,71903],[71935,71942],[71945,71945],[71948,71955],[71957,71958],[71960,71983],[71999,71999],[72001,72001],[72096,72103],[72106,72144],[72161,72161],[72163,72163],[72192,72192],[72203,72242],[72250,72250],[72272,72272],[72284,72329],[72349,72349],[72368,72440],[72640,72672],[72704,72712],[72714,72750],[72768,72768],[72818,72847],[72960,72966],[72968,72969],[72971,73008],[73030,73030],[73056,73061],[73063,73064],[73066,73097],[73112,73112],[73136,73179],[73440,73458],[73474,73474],[73476,73488],[73490,73523],[73648,73648],[73728,74649],[74880,75075],[77712,77808],[77824,78895],[78913,78918],[78944,82938],[82944,83526],[90368,90397],[92160,92728],[92736,92766],[92784,92862],[92880,92909],[92928,92975],[92992,92995],[93027,93047],[93053,93071],[93504,93548],[93760,93823],[93856,93880],[93883,93907],[93952,94026],[94032,94032],[94099,94111],[94176,94177],[94179,94179],[94194,94195],[94208,101589],[101631,101662],[101760,101874],[110576,110579],[110581,110587],[110589,110590],[110592,110882],[110898,110898],[110928,110930],[110933,110933],[110948,110951],[110960,111355],[113664,113770],[113776,113788],[113792,113800],[113808,113817],[119808,119892],[119894,119964],[119966,119967],[119970,119970],[119973,119974],[119977,119980],[119982,119993],[119995,119995],[119997,120003],[120005,120069],[120071,120074],[120077,120084],[120086,120092],[120094,120121],[120123,120126],[120128,120132],[120134,120134],[120138,120144],[120146,120485],[120488,120512],[120514,120538],[120540,120570],[120572,120596],[120598,120628],[120630,120654],[120656,120686],[120688,120712],[120714,120744],[120746,120770],[120772,120779],[122624,122654],[122661,122666],[122928,122989],[123136,123180],[123191,123197],[123214,123214],[123536,123565],[123584,123627],[124112,124139],[124368,124397],[124400,124400],[124608,124638],[124640,124642],[124644,124645],[124647,124653],[124656,124660],[124670,124671],[124896,124902],[124904,124907],[124909,124910],[124912,124926],[124928,125124],[125184,125251],[125259,125259],[126464,126467],[126469,126495],[126497,126498],[126500,126500],[126503,126503],[126505,126514],[126516,126519],[126521,126521],[126523,126523],[126530,126530],[126535,126535],[126537,126537],[126539,126539],[126541,126543],[126545,126546],[126548,126548],[126551,126551],[126553,126553],[126555,126555],[126557,126557],[126559,126559],[126561,126562],[126564,126564],[126567,126570],[126572,126578],[126580,126583],[126585,126588],[126590,126590],[126592,126601],[126603,126619],[126625,126627],[126629,126633],[126635,126651],[131072,173791],[173824,178205],[178208,183981],[183984,191456],[191472,192093],[194560,195101],[196608,201546],[201552,210041]]\",\n  \"LC\": \"[[65,90],[97,122],[181,181],[192,214],[216,246],[248,442],[444,447],[452,659],[662,687],[880,883],[886,887],[891,893],[895,895],[902,902],[904,906],[908,908],[910,929],[931,1013],[1015,1153],[1162,1327],[1329,1366],[1376,1416],[4256,4293],[4295,4295],[4301,4301],[4304,4346],[4349,4351],[5024,5109],[5112,5117],[7296,7306],[7312,7354],[7357,7359],[7424,7467],[7531,7543],[7545,7578],[7680,7957],[7960,7965],[7968,8005],[8008,8013],[8016,8023],[8025,8025],[8027,8027],[8029,8029],[8031,8061],[8064,8116],[8118,8124],[8126,8126],[8130,8132],[8134,8140],[8144,8147],[8150,8155],[8160,8172],[8178,8180],[8182,8188],[8450,8450],[8455,8455],[8458,8467],[8469,8469],[8473,8477],[8484,8484],[8486,8486],[8488,8488],[8490,8493],[8495,8500],[8505,8505],[8508,8511],[8517,8521],[8526,8526],[8579,8580],[11264,11387],[11390,11492],[11499,11502],[11506,11507],[11520,11557],[11559,11559],[11565,11565],[42560,42605],[42624,42651],[42786,42863],[42865,42887],[42891,42894],[42896,42972],[42997,42998],[43002,43002],[43824,43866],[43872,43880],[43888,43967],[64256,64262],[64275,64279],[65313,65338],[65345,65370],[66560,66639],[66736,66771],[66776,66811],[66928,66938],[66940,66954],[66956,66962],[66964,66965],[66967,66977],[66979,66993],[66995,67001],[67003,67004],[68736,68786],[68800,68850],[68944,68965],[68976,68997],[71840,71903],[93760,93823],[93856,93880],[93883,93907],[119808,119892],[119894,119964],[119966,119967],[119970,119970],[119973,119974],[119977,119980],[119982,119993],[119995,119995],[119997,120003],[120005,120069],[120071,120074],[120077,120084],[120086,120092],[120094,120121],[120123,120126],[120128,120132],[120134,120134],[120138,120144],[120146,120485],[120488,120512],[120514,120538],[120540,120570],[120572,120596],[120598,120628],[120630,120654],[120656,120686],[120688,120712],[120714,120744],[120746,120770],[120772,120779],[122624,122633],[122635,122654],[122661,122666],[125184,125251]]\",\n  \"LOE\": \"[[3648,3652],[3776,3780],[6581,6583],[6586,6586],[43701,43702],[43705,43705],[43707,43708]]\",\n  \"Ll\": \"[[97,122],[181,181],[223,246],[248,255],[257,257],[259,259],[261,261],[263,263],[265,265],[267,267],[269,269],[271,271],[273,273],[275,275],[277,277],[279,279],[281,281],[283,283],[285,285],[287,287],[289,289],[291,291],[293,293],[295,295],[297,297],[299,299],[301,301],[303,303],[305,305],[307,307],[309,309],[311,312],[314,314],[316,316],[318,318],[320,320],[322,322],[324,324],[326,326],[328,329],[331,331],[333,333],[335,335],[337,337],[339,339],[341,341],[343,343],[345,345],[347,347],[349,349],[351,351],[353,353],[355,355],[357,357],[359,359],[361,361],[363,363],[365,365],[367,367],[369,369],[371,371],[373,373],[375,375],[378,378],[380,380],[382,384],[387,387],[389,389],[392,392],[396,397],[402,402],[405,405],[409,411],[414,414],[417,417],[419,419],[421,421],[424,424],[426,427],[429,429],[432,432],[436,436],[438,438],[441,442],[445,447],[454,454],[457,457],[460,460],[462,462],[464,464],[466,466],[468,468],[470,470],[472,472],[474,474],[476,477],[479,479],[481,481],[483,483],[485,485],[487,487],[489,489],[491,491],[493,493],[495,496],[499,499],[501,501],[505,505],[507,507],[509,509],[511,511],[513,513],[515,515],[517,517],[519,519],[521,521],[523,523],[525,525],[527,527],[529,529],[531,531],[533,533],[535,535],[537,537],[539,539],[541,541],[543,543],[545,545],[547,547],[549,549],[551,551],[553,553],[555,555],[557,557],[559,559],[561,561],[563,569],[572,572],[575,576],[578,578],[583,583],[585,585],[587,587],[589,589],[591,659],[662,687],[881,881],[883,883],[887,887],[891,893],[912,912],[940,974],[976,977],[981,983],[985,985],[987,987],[989,989],[991,991],[993,993],[995,995],[997,997],[999,999],[1001,1001],[1003,1003],[1005,1005],[1007,1011],[1013,1013],[1016,1016],[1019,1020],[1072,1119],[1121,1121],[1123,1123],[1125,1125],[1127,1127],[1129,1129],[1131,1131],[1133,1133],[1135,1135],[1137,1137],[1139,1139],[1141,1141],[1143,1143],[1145,1145],[1147,1147],[1149,1149],[1151,1151],[1153,1153],[1163,1163],[1165,1165],[1167,1167],[1169,1169],[1171,1171],[1173,1173],[1175,1175],[1177,1177],[1179,1179],[1181,1181],[1183,1183],[1185,1185],[1187,1187],[1189,1189],[1191,1191],[1193,1193],[1195,1195],[1197,1197],[1199,1199],[1201,1201],[1203,1203],[1205,1205],[1207,1207],[1209,1209],[1211,1211],[1213,1213],[1215,1215],[1218,1218],[1220,1220],[1222,1222],[1224,1224],[1226,1226],[1228,1228],[1230,1231],[1233,1233],[1235,1235],[1237,1237],[1239,1239],[1241,1241],[1243,1243],[1245,1245],[1247,1247],[1249,1249],[1251,1251],[1253,1253],[1255,1255],[1257,1257],[1259,1259],[1261,1261],[1263,1263],[1265,1265],[1267,1267],[1269,1269],[1271,1271],[1273,1273],[1275,1275],[1277,1277],[1279,1279],[1281,1281],[1283,1283],[1285,1285],[1287,1287],[1289,1289],[1291,1291],[1293,1293],[1295,1295],[1297,1297],[1299,1299],[1301,1301],[1303,1303],[1305,1305],[1307,1307],[1309,1309],[1311,1311],[1313,1313],[1315,1315],[1317,1317],[1319,1319],[1321,1321],[1323,1323],[1325,1325],[1327,1327],[1376,1416],[4304,4346],[4349,4351],[5112,5117],[7296,7304],[7306,7306],[7424,7467],[7531,7543],[7545,7578],[7681,7681],[7683,7683],[7685,7685],[7687,7687],[7689,7689],[7691,7691],[7693,7693],[7695,7695],[7697,7697],[7699,7699],[7701,7701],[7703,7703],[7705,7705],[7707,7707],[7709,7709],[7711,7711],[7713,7713],[7715,7715],[7717,7717],[7719,7719],[7721,7721],[7723,7723],[7725,7725],[7727,7727],[7729,7729],[7731,7731],[7733,7733],[7735,7735],[7737,7737],[7739,7739],[7741,7741],[7743,7743],[7745,7745],[7747,7747],[7749,7749],[7751,7751],[7753,7753],[7755,7755],[7757,7757],[7759,7759],[7761,7761],[7763,7763],[7765,7765],[7767,7767],[7769,7769],[7771,7771],[7773,7773],[7775,7775],[7777,7777],[7779,7779],[7781,7781],[7783,7783],[7785,7785],[7787,7787],[7789,7789],[7791,7791],[7793,7793],[7795,7795],[7797,7797],[7799,7799],[7801,7801],[7803,7803],[7805,7805],[7807,7807],[7809,7809],[7811,7811],[7813,7813],[7815,7815],[7817,7817],[7819,7819],[7821,7821],[7823,7823],[7825,7825],[7827,7827],[7829,7837],[7839,7839],[7841,7841],[7843,7843],[7845,7845],[7847,7847],[7849,7849],[7851,7851],[7853,7853],[7855,7855],[7857,7857],[7859,7859],[7861,7861],[7863,7863],[7865,7865],[7867,7867],[7869,7869],[7871,7871],[7873,7873],[7875,7875],[7877,7877],[7879,7879],[7881,7881],[7883,7883],[7885,7885],[7887,7887],[7889,7889],[7891,7891],[7893,7893],[7895,7895],[7897,7897],[7899,7899],[7901,7901],[7903,7903],[7905,7905],[7907,7907],[7909,7909],[7911,7911],[7913,7913],[7915,7915],[7917,7917],[7919,7919],[7921,7921],[7923,7923],[7925,7925],[7927,7927],[7929,7929],[7931,7931],[7933,7933],[7935,7943],[7952,7957],[7968,7975],[7984,7991],[8000,8005],[8016,8023],[8032,8039],[8048,8061],[8064,8071],[8080,8087],[8096,8103],[8112,8116],[8118,8119],[8126,8126],[8130,8132],[8134,8135],[8144,8147],[8150,8151],[8160,8167],[8178,8180],[8182,8183],[8458,8458],[8462,8463],[8467,8467],[8495,8495],[8500,8500],[8505,8505],[8508,8509],[8518,8521],[8526,8526],[8580,8580],[11312,11359],[11361,11361],[11365,11366],[11368,11368],[11370,11370],[11372,11372],[11377,11377],[11379,11380],[11382,11387],[11393,11393],[11395,11395],[11397,11397],[11399,11399],[11401,11401],[11403,11403],[11405,11405],[11407,11407],[11409,11409],[11411,11411],[11413,11413],[11415,11415],[11417,11417],[11419,11419],[11421,11421],[11423,11423],[11425,11425],[11427,11427],[11429,11429],[11431,11431],[11433,11433],[11435,11435],[11437,11437],[11439,11439],[11441,11441],[11443,11443],[11445,11445],[11447,11447],[11449,11449],[11451,11451],[11453,11453],[11455,11455],[11457,11457],[11459,11459],[11461,11461],[11463,11463],[11465,11465],[11467,11467],[11469,11469],[11471,11471],[11473,11473],[11475,11475],[11477,11477],[11479,11479],[11481,11481],[11483,11483],[11485,11485],[11487,11487],[11489,11489],[11491,11492],[11500,11500],[11502,11502],[11507,11507],[11520,11557],[11559,11559],[11565,11565],[42561,42561],[42563,42563],[42565,42565],[42567,42567],[42569,42569],[42571,42571],[42573,42573],[42575,42575],[42577,42577],[42579,42579],[42581,42581],[42583,42583],[42585,42585],[42587,42587],[42589,42589],[42591,42591],[42593,42593],[42595,42595],[42597,42597],[42599,42599],[42601,42601],[42603,42603],[42605,42605],[42625,42625],[42627,42627],[42629,42629],[42631,42631],[42633,42633],[42635,42635],[42637,42637],[42639,42639],[42641,42641],[42643,42643],[42645,42645],[42647,42647],[42649,42649],[42651,42651],[42787,42787],[42789,42789],[42791,42791],[42793,42793],[42795,42795],[42797,42797],[42799,42801],[42803,42803],[42805,42805],[42807,42807],[42809,42809],[42811,42811],[42813,42813],[42815,42815],[42817,42817],[42819,42819],[42821,42821],[42823,42823],[42825,42825],[42827,42827],[42829,42829],[42831,42831],[42833,42833],[42835,42835],[42837,42837],[42839,42839],[42841,42841],[42843,42843],[42845,42845],[42847,42847],[42849,42849],[42851,42851],[42853,42853],[42855,42855],[42857,42857],[42859,42859],[42861,42861],[42863,42863],[42865,42872],[42874,42874],[42876,42876],[42879,42879],[42881,42881],[42883,42883],[42885,42885],[42887,42887],[42892,42892],[42894,42894],[42897,42897],[42899,42901],[42903,42903],[42905,42905],[42907,42907],[42909,42909],[42911,42911],[42913,42913],[42915,42915],[42917,42917],[42919,42919],[42921,42921],[42927,42927],[42933,42933],[42935,42935],[42937,42937],[42939,42939],[42941,42941],[42943,42943],[42945,42945],[42947,42947],[42952,42952],[42954,42954],[42957,42957],[42959,42959],[42961,42961],[42963,42963],[42965,42965],[42967,42967],[42969,42969],[42971,42971],[42998,42998],[43002,43002],[43824,43866],[43872,43880],[43888,43967],[64256,64262],[64275,64279],[65345,65370],[66600,66639],[66776,66811],[66967,66977],[66979,66993],[66995,67001],[67003,67004],[68800,68850],[68976,68997],[71872,71903],[93792,93823],[93883,93907],[119834,119859],[119886,119892],[119894,119911],[119938,119963],[119990,119993],[119995,119995],[119997,120003],[120005,120015],[120042,120067],[120094,120119],[120146,120171],[120198,120223],[120250,120275],[120302,120327],[120354,120379],[120406,120431],[120458,120485],[120514,120538],[120540,120545],[120572,120596],[120598,120603],[120630,120654],[120656,120661],[120688,120712],[120714,120719],[120746,120770],[120772,120777],[120779,120779],[122624,122633],[122635,122654],[122661,122666],[125218,125251]]\",\n  \"Lm\": \"[[688,705],[710,721],[736,740],[748,748],[750,750],[884,884],[890,890],[1369,1369],[1600,1600],[1765,1766],[2036,2037],[2042,2042],[2074,2074],[2084,2084],[2088,2088],[2249,2249],[2417,2417],[3654,3654],[3782,3782],[4348,4348],[6103,6103],[6211,6211],[6823,6823],[7288,7293],[7468,7530],[7544,7544],[7579,7615],[8305,8305],[8319,8319],[8336,8348],[11388,11389],[11631,11631],[11823,11823],[12293,12293],[12337,12341],[12347,12347],[12445,12446],[12540,12542],[40981,40981],[42232,42237],[42508,42508],[42623,42623],[42652,42653],[42775,42783],[42864,42864],[42888,42888],[42993,42996],[43000,43001],[43471,43471],[43494,43494],[43632,43632],[43741,43741],[43763,43764],[43868,43871],[43881,43881],[65392,65392],[65438,65439],[67456,67461],[67463,67504],[67506,67514],[68942,68942],[68975,68975],[69317,69317],[73177,73177],[92992,92995],[93504,93506],[93547,93548],[94099,94111],[94176,94177],[94179,94179],[94194,94195],[110576,110579],[110581,110587],[110589,110590],[122928,122989],[123191,123197],[124139,124139],[124671,124671],[125259,125259]]\",\n  \"Lo\": \"[[170,170],[186,186],[443,443],[448,451],[660,661],[1488,1514],[1519,1522],[1568,1599],[1601,1610],[1646,1647],[1649,1747],[1749,1749],[1774,1775],[1786,1788],[1791,1791],[1808,1808],[1810,1839],[1869,1957],[1969,1969],[1994,2026],[2048,2069],[2112,2136],[2144,2154],[2160,2183],[2185,2191],[2208,2248],[2308,2361],[2365,2365],[2384,2384],[2392,2401],[2418,2432],[2437,2444],[2447,2448],[2451,2472],[2474,2480],[2482,2482],[2486,2489],[2493,2493],[2510,2510],[2524,2525],[2527,2529],[2544,2545],[2556,2556],[2565,2570],[2575,2576],[2579,2600],[2602,2608],[2610,2611],[2613,2614],[2616,2617],[2649,2652],[2654,2654],[2674,2676],[2693,2701],[2703,2705],[2707,2728],[2730,2736],[2738,2739],[2741,2745],[2749,2749],[2768,2768],[2784,2785],[2809,2809],[2821,2828],[2831,2832],[2835,2856],[2858,2864],[2866,2867],[2869,2873],[2877,2877],[2908,2909],[2911,2913],[2929,2929],[2947,2947],[2949,2954],[2958,2960],[2962,2965],[2969,2970],[2972,2972],[2974,2975],[2979,2980],[2984,2986],[2990,3001],[3024,3024],[3077,3084],[3086,3088],[3090,3112],[3114,3129],[3133,3133],[3160,3162],[3164,3165],[3168,3169],[3200,3200],[3205,3212],[3214,3216],[3218,3240],[3242,3251],[3253,3257],[3261,3261],[3292,3294],[3296,3297],[3313,3314],[3332,3340],[3342,3344],[3346,3386],[3389,3389],[3406,3406],[3412,3414],[3423,3425],[3450,3455],[3461,3478],[3482,3505],[3507,3515],[3517,3517],[3520,3526],[3585,3632],[3634,3635],[3648,3653],[3713,3714],[3716,3716],[3718,3722],[3724,3747],[3749,3749],[3751,3760],[3762,3763],[3773,3773],[3776,3780],[3804,3807],[3840,3840],[3904,3911],[3913,3948],[3976,3980],[4096,4138],[4159,4159],[4176,4181],[4186,4189],[4193,4193],[4197,4198],[4206,4208],[4213,4225],[4238,4238],[4352,4680],[4682,4685],[4688,4694],[4696,4696],[4698,4701],[4704,4744],[4746,4749],[4752,4784],[4786,4789],[4792,4798],[4800,4800],[4802,4805],[4808,4822],[4824,4880],[4882,4885],[4888,4954],[4992,5007],[5121,5740],[5743,5759],[5761,5786],[5792,5866],[5873,5880],[5888,5905],[5919,5937],[5952,5969],[5984,5996],[5998,6000],[6016,6067],[6108,6108],[6176,6210],[6212,6264],[6272,6276],[6279,6312],[6314,6314],[6320,6389],[6400,6430],[6480,6509],[6512,6516],[6528,6571],[6576,6601],[6656,6678],[6688,6740],[6917,6963],[6981,6988],[7043,7072],[7086,7087],[7098,7141],[7168,7203],[7245,7247],[7258,7287],[7401,7404],[7406,7411],[7413,7414],[7418,7418],[8501,8504],[11568,11623],[11648,11670],[11680,11686],[11688,11694],[11696,11702],[11704,11710],[11712,11718],[11720,11726],[11728,11734],[11736,11742],[12294,12294],[12348,12348],[12353,12438],[12447,12447],[12449,12538],[12543,12543],[12549,12591],[12593,12686],[12704,12735],[12784,12799],[13312,19903],[19968,40980],[40982,42124],[42192,42231],[42240,42507],[42512,42527],[42538,42539],[42606,42606],[42656,42725],[42895,42895],[42999,42999],[43003,43009],[43011,43013],[43015,43018],[43020,43042],[43072,43123],[43138,43187],[43250,43255],[43259,43259],[43261,43262],[43274,43301],[43312,43334],[43360,43388],[43396,43442],[43488,43492],[43495,43503],[43514,43518],[43520,43560],[43584,43586],[43588,43595],[43616,43631],[43633,43638],[43642,43642],[43646,43695],[43697,43697],[43701,43702],[43705,43709],[43712,43712],[43714,43714],[43739,43740],[43744,43754],[43762,43762],[43777,43782],[43785,43790],[43793,43798],[43808,43814],[43816,43822],[43968,44002],[44032,55203],[55216,55238],[55243,55291],[63744,64109],[64112,64217],[64285,64285],[64287,64296],[64298,64310],[64312,64316],[64318,64318],[64320,64321],[64323,64324],[64326,64433],[64467,64829],[64848,64911],[64914,64967],[65008,65019],[65136,65140],[65142,65276],[65382,65391],[65393,65437],[65440,65470],[65474,65479],[65482,65487],[65490,65495],[65498,65500],[65536,65547],[65549,65574],[65576,65594],[65596,65597],[65599,65613],[65616,65629],[65664,65786],[66176,66204],[66208,66256],[66304,66335],[66349,66368],[66370,66377],[66384,66421],[66432,66461],[66464,66499],[66504,66511],[66640,66717],[66816,66855],[66864,66915],[67008,67059],[67072,67382],[67392,67413],[67424,67431],[67584,67589],[67592,67592],[67594,67637],[67639,67640],[67644,67644],[67647,67669],[67680,67702],[67712,67742],[67808,67826],[67828,67829],[67840,67861],[67872,67897],[67904,67929],[67968,68023],[68030,68031],[68096,68096],[68112,68115],[68117,68119],[68121,68149],[68192,68220],[68224,68252],[68288,68295],[68297,68324],[68352,68405],[68416,68437],[68448,68466],[68480,68497],[68608,68680],[68864,68899],[68938,68941],[68943,68943],[69248,69289],[69296,69297],[69314,69316],[69318,69319],[69376,69404],[69415,69415],[69424,69445],[69488,69505],[69552,69572],[69600,69622],[69635,69687],[69745,69746],[69749,69749],[69763,69807],[69840,69864],[69891,69926],[69956,69956],[69959,69959],[69968,70002],[70006,70006],[70019,70066],[70081,70084],[70106,70106],[70108,70108],[70144,70161],[70163,70187],[70207,70208],[70272,70278],[70280,70280],[70282,70285],[70287,70301],[70303,70312],[70320,70366],[70405,70412],[70415,70416],[70419,70440],[70442,70448],[70450,70451],[70453,70457],[70461,70461],[70480,70480],[70493,70497],[70528,70537],[70539,70539],[70542,70542],[70544,70581],[70583,70583],[70609,70609],[70611,70611],[70656,70708],[70727,70730],[70751,70753],[70784,70831],[70852,70853],[70855,70855],[71040,71086],[71128,71131],[71168,71215],[71236,71236],[71296,71338],[71352,71352],[71424,71450],[71488,71494],[71680,71723],[71935,71942],[71945,71945],[71948,71955],[71957,71958],[71960,71983],[71999,71999],[72001,72001],[72096,72103],[72106,72144],[72161,72161],[72163,72163],[72192,72192],[72203,72242],[72250,72250],[72272,72272],[72284,72329],[72349,72349],[72368,72440],[72640,72672],[72704,72712],[72714,72750],[72768,72768],[72818,72847],[72960,72966],[72968,72969],[72971,73008],[73030,73030],[73056,73061],[73063,73064],[73066,73097],[73112,73112],[73136,73176],[73178,73179],[73440,73458],[73474,73474],[73476,73488],[73490,73523],[73648,73648],[73728,74649],[74880,75075],[77712,77808],[77824,78895],[78913,78918],[78944,82938],[82944,83526],[90368,90397],[92160,92728],[92736,92766],[92784,92862],[92880,92909],[92928,92975],[93027,93047],[93053,93071],[93507,93546],[93952,94026],[94032,94032],[94208,101589],[101631,101662],[101760,101874],[110592,110882],[110898,110898],[110928,110930],[110933,110933],[110948,110951],[110960,111355],[113664,113770],[113776,113788],[113792,113800],[113808,113817],[122634,122634],[123136,123180],[123214,123214],[123536,123565],[123584,123627],[124112,124138],[124368,124397],[124400,124400],[124608,124638],[124640,124642],[124644,124645],[124647,124653],[124656,124660],[124670,124670],[124896,124902],[124904,124907],[124909,124910],[124912,124926],[124928,125124],[126464,126467],[126469,126495],[126497,126498],[126500,126500],[126503,126503],[126505,126514],[126516,126519],[126521,126521],[126523,126523],[126530,126530],[126535,126535],[126537,126537],[126539,126539],[126541,126543],[126545,126546],[126548,126548],[126551,126551],[126553,126553],[126555,126555],[126557,126557],[126559,126559],[126561,126562],[126564,126564],[126567,126570],[126572,126578],[126580,126583],[126585,126588],[126590,126590],[126592,126601],[126603,126619],[126625,126627],[126629,126633],[126635,126651],[131072,173791],[173824,178205],[178208,183981],[183984,191456],[191472,192093],[194560,195101],[196608,201546],[201552,210041]]\",\n  \"Lower\": \"[[97,122],[170,170],[181,181],[186,186],[223,246],[248,255],[257,257],[259,259],[261,261],[263,263],[265,265],[267,267],[269,269],[271,271],[273,273],[275,275],[277,277],[279,279],[281,281],[283,283],[285,285],[287,287],[289,289],[291,291],[293,293],[295,295],[297,297],[299,299],[301,301],[303,303],[305,305],[307,307],[309,309],[311,312],[314,314],[316,316],[318,318],[320,320],[322,322],[324,324],[326,326],[328,329],[331,331],[333,333],[335,335],[337,337],[339,339],[341,341],[343,343],[345,345],[347,347],[349,349],[351,351],[353,353],[355,355],[357,357],[359,359],[361,361],[363,363],[365,365],[367,367],[369,369],[371,371],[373,373],[375,375],[378,378],[380,380],[382,384],[387,387],[389,389],[392,392],[396,397],[402,402],[405,405],[409,411],[414,414],[417,417],[419,419],[421,421],[424,424],[426,427],[429,429],[432,432],[436,436],[438,438],[441,442],[445,447],[454,454],[457,457],[460,460],[462,462],[464,464],[466,466],[468,468],[470,470],[472,472],[474,474],[476,477],[479,479],[481,481],[483,483],[485,485],[487,487],[489,489],[491,491],[493,493],[495,496],[499,499],[501,501],[505,505],[507,507],[509,509],[511,511],[513,513],[515,515],[517,517],[519,519],[521,521],[523,523],[525,525],[527,527],[529,529],[531,531],[533,533],[535,535],[537,537],[539,539],[541,541],[543,543],[545,545],[547,547],[549,549],[551,551],[553,553],[555,555],[557,557],[559,559],[561,561],[563,569],[572,572],[575,576],[578,578],[583,583],[585,585],[587,587],[589,589],[591,659],[662,696],[704,705],[736,740],[837,837],[881,881],[883,883],[887,887],[890,893],[912,912],[940,974],[976,977],[981,983],[985,985],[987,987],[989,989],[991,991],[993,993],[995,995],[997,997],[999,999],[1001,1001],[1003,1003],[1005,1005],[1007,1011],[1013,1013],[1016,1016],[1019,1020],[1072,1119],[1121,1121],[1123,1123],[1125,1125],[1127,1127],[1129,1129],[1131,1131],[1133,1133],[1135,1135],[1137,1137],[1139,1139],[1141,1141],[1143,1143],[1145,1145],[1147,1147],[1149,1149],[1151,1151],[1153,1153],[1163,1163],[1165,1165],[1167,1167],[1169,1169],[1171,1171],[1173,1173],[1175,1175],[1177,1177],[1179,1179],[1181,1181],[1183,1183],[1185,1185],[1187,1187],[1189,1189],[1191,1191],[1193,1193],[1195,1195],[1197,1197],[1199,1199],[1201,1201],[1203,1203],[1205,1205],[1207,1207],[1209,1209],[1211,1211],[1213,1213],[1215,1215],[1218,1218],[1220,1220],[1222,1222],[1224,1224],[1226,1226],[1228,1228],[1230,1231],[1233,1233],[1235,1235],[1237,1237],[1239,1239],[1241,1241],[1243,1243],[1245,1245],[1247,1247],[1249,1249],[1251,1251],[1253,1253],[1255,1255],[1257,1257],[1259,1259],[1261,1261],[1263,1263],[1265,1265],[1267,1267],[1269,1269],[1271,1271],[1273,1273],[1275,1275],[1277,1277],[1279,1279],[1281,1281],[1283,1283],[1285,1285],[1287,1287],[1289,1289],[1291,1291],[1293,1293],[1295,1295],[1297,1297],[1299,1299],[1301,1301],[1303,1303],[1305,1305],[1307,1307],[1309,1309],[1311,1311],[1313,1313],[1315,1315],[1317,1317],[1319,1319],[1321,1321],[1323,1323],[1325,1325],[1327,1327],[1376,1416],[4304,4346],[4348,4351],[5112,5117],[7296,7304],[7306,7306],[7424,7615],[7681,7681],[7683,7683],[7685,7685],[7687,7687],[7689,7689],[7691,7691],[7693,7693],[7695,7695],[7697,7697],[7699,7699],[7701,7701],[7703,7703],[7705,7705],[7707,7707],[7709,7709],[7711,7711],[7713,7713],[7715,7715],[7717,7717],[7719,7719],[7721,7721],[7723,7723],[7725,7725],[7727,7727],[7729,7729],[7731,7731],[7733,7733],[7735,7735],[7737,7737],[7739,7739],[7741,7741],[7743,7743],[7745,7745],[7747,7747],[7749,7749],[7751,7751],[7753,7753],[7755,7755],[7757,7757],[7759,7759],[7761,7761],[7763,7763],[7765,7765],[7767,7767],[7769,7769],[7771,7771],[7773,7773],[7775,7775],[7777,7777],[7779,7779],[7781,7781],[7783,7783],[7785,7785],[7787,7787],[7789,7789],[7791,7791],[7793,7793],[7795,7795],[7797,7797],[7799,7799],[7801,7801],[7803,7803],[7805,7805],[7807,7807],[7809,7809],[7811,7811],[7813,7813],[7815,7815],[7817,7817],[7819,7819],[7821,7821],[7823,7823],[7825,7825],[7827,7827],[7829,7837],[7839,7839],[7841,7841],[7843,7843],[7845,7845],[7847,7847],[7849,7849],[7851,7851],[7853,7853],[7855,7855],[7857,7857],[7859,7859],[7861,7861],[7863,7863],[7865,7865],[7867,7867],[7869,7869],[7871,7871],[7873,7873],[7875,7875],[7877,7877],[7879,7879],[7881,7881],[7883,7883],[7885,7885],[7887,7887],[7889,7889],[7891,7891],[7893,7893],[7895,7895],[7897,7897],[7899,7899],[7901,7901],[7903,7903],[7905,7905],[7907,7907],[7909,7909],[7911,7911],[7913,7913],[7915,7915],[7917,7917],[7919,7919],[7921,7921],[7923,7923],[7925,7925],[7927,7927],[7929,7929],[7931,7931],[7933,7933],[7935,7943],[7952,7957],[7968,7975],[7984,7991],[8000,8005],[8016,8023],[8032,8039],[8048,8061],[8064,8071],[8080,8087],[8096,8103],[8112,8116],[8118,8119],[8126,8126],[8130,8132],[8134,8135],[8144,8147],[8150,8151],[8160,8167],[8178,8180],[8182,8183],[8305,8305],[8319,8319],[8336,8348],[8458,8458],[8462,8463],[8467,8467],[8495,8495],[8500,8500],[8505,8505],[8508,8509],[8518,8521],[8526,8526],[8560,8575],[8580,8580],[9424,9449],[11312,11359],[11361,11361],[11365,11366],[11368,11368],[11370,11370],[11372,11372],[11377,11377],[11379,11380],[11382,11389],[11393,11393],[11395,11395],[11397,11397],[11399,11399],[11401,11401],[11403,11403],[11405,11405],[11407,11407],[11409,11409],[11411,11411],[11413,11413],[11415,11415],[11417,11417],[11419,11419],[11421,11421],[11423,11423],[11425,11425],[11427,11427],[11429,11429],[11431,11431],[11433,11433],[11435,11435],[11437,11437],[11439,11439],[11441,11441],[11443,11443],[11445,11445],[11447,11447],[11449,11449],[11451,11451],[11453,11453],[11455,11455],[11457,11457],[11459,11459],[11461,11461],[11463,11463],[11465,11465],[11467,11467],[11469,11469],[11471,11471],[11473,11473],[11475,11475],[11477,11477],[11479,11479],[11481,11481],[11483,11483],[11485,11485],[11487,11487],[11489,11489],[11491,11492],[11500,11500],[11502,11502],[11507,11507],[11520,11557],[11559,11559],[11565,11565],[42561,42561],[42563,42563],[42565,42565],[42567,42567],[42569,42569],[42571,42571],[42573,42573],[42575,42575],[42577,42577],[42579,42579],[42581,42581],[42583,42583],[42585,42585],[42587,42587],[42589,42589],[42591,42591],[42593,42593],[42595,42595],[42597,42597],[42599,42599],[42601,42601],[42603,42603],[42605,42605],[42625,42625],[42627,42627],[42629,42629],[42631,42631],[42633,42633],[42635,42635],[42637,42637],[42639,42639],[42641,42641],[42643,42643],[42645,42645],[42647,42647],[42649,42649],[42651,42653],[42787,42787],[42789,42789],[42791,42791],[42793,42793],[42795,42795],[42797,42797],[42799,42801],[42803,42803],[42805,42805],[42807,42807],[42809,42809],[42811,42811],[42813,42813],[42815,42815],[42817,42817],[42819,42819],[42821,42821],[42823,42823],[42825,42825],[42827,42827],[42829,42829],[42831,42831],[42833,42833],[42835,42835],[42837,42837],[42839,42839],[42841,42841],[42843,42843],[42845,42845],[42847,42847],[42849,42849],[42851,42851],[42853,42853],[42855,42855],[42857,42857],[42859,42859],[42861,42861],[42863,42872],[42874,42874],[42876,42876],[42879,42879],[42881,42881],[42883,42883],[42885,42885],[42887,42887],[42892,42892],[42894,42894],[42897,42897],[42899,42901],[42903,42903],[42905,42905],[42907,42907],[42909,42909],[42911,42911],[42913,42913],[42915,42915],[42917,42917],[42919,42919],[42921,42921],[42927,42927],[42933,42933],[42935,42935],[42937,42937],[42939,42939],[42941,42941],[42943,42943],[42945,42945],[42947,42947],[42952,42952],[42954,42954],[42957,42957],[42959,42959],[42961,42961],[42963,42963],[42965,42965],[42967,42967],[42969,42969],[42971,42971],[42993,42996],[42998,42998],[43000,43002],[43824,43866],[43868,43881],[43888,43967],[64256,64262],[64275,64279],[65345,65370],[66600,66639],[66776,66811],[66967,66977],[66979,66993],[66995,67001],[67003,67004],[67456,67456],[67459,67461],[67463,67504],[67506,67514],[68800,68850],[68976,68997],[71872,71903],[93792,93823],[93883,93907],[119834,119859],[119886,119892],[119894,119911],[119938,119963],[119990,119993],[119995,119995],[119997,120003],[120005,120015],[120042,120067],[120094,120119],[120146,120171],[120198,120223],[120250,120275],[120302,120327],[120354,120379],[120406,120431],[120458,120485],[120514,120538],[120540,120545],[120572,120596],[120598,120603],[120630,120654],[120656,120661],[120688,120712],[120714,120719],[120746,120770],[120772,120777],[120779,120779],[122624,122633],[122635,122654],[122661,122666],[122928,122989],[125218,125251]]\",\n  \"Lt\": \"[[453,453],[456,456],[459,459],[498,498],[8072,8079],[8088,8095],[8104,8111],[8124,8124],[8140,8140],[8188,8188]]\",\n  \"Lu\": \"[[65,90],[192,214],[216,222],[256,256],[258,258],[260,260],[262,262],[264,264],[266,266],[268,268],[270,270],[272,272],[274,274],[276,276],[278,278],[280,280],[282,282],[284,284],[286,286],[288,288],[290,290],[292,292],[294,294],[296,296],[298,298],[300,300],[302,302],[304,304],[306,306],[308,308],[310,310],[313,313],[315,315],[317,317],[319,319],[321,321],[323,323],[325,325],[327,327],[330,330],[332,332],[334,334],[336,336],[338,338],[340,340],[342,342],[344,344],[346,346],[348,348],[350,350],[352,352],[354,354],[356,356],[358,358],[360,360],[362,362],[364,364],[366,366],[368,368],[370,370],[372,372],[374,374],[376,377],[379,379],[381,381],[385,386],[388,388],[390,391],[393,395],[398,401],[403,404],[406,408],[412,413],[415,416],[418,418],[420,420],[422,423],[425,425],[428,428],[430,431],[433,435],[437,437],[439,440],[444,444],[452,452],[455,455],[458,458],[461,461],[463,463],[465,465],[467,467],[469,469],[471,471],[473,473],[475,475],[478,478],[480,480],[482,482],[484,484],[486,486],[488,488],[490,490],[492,492],[494,494],[497,497],[500,500],[502,504],[506,506],[508,508],[510,510],[512,512],[514,514],[516,516],[518,518],[520,520],[522,522],[524,524],[526,526],[528,528],[530,530],[532,532],[534,534],[536,536],[538,538],[540,540],[542,542],[544,544],[546,546],[548,548],[550,550],[552,552],[554,554],[556,556],[558,558],[560,560],[562,562],[570,571],[573,574],[577,577],[579,582],[584,584],[586,586],[588,588],[590,590],[880,880],[882,882],[886,886],[895,895],[902,902],[904,906],[908,908],[910,911],[913,929],[931,939],[975,975],[978,980],[984,984],[986,986],[988,988],[990,990],[992,992],[994,994],[996,996],[998,998],[1000,1000],[1002,1002],[1004,1004],[1006,1006],[1012,1012],[1015,1015],[1017,1018],[1021,1071],[1120,1120],[1122,1122],[1124,1124],[1126,1126],[1128,1128],[1130,1130],[1132,1132],[1134,1134],[1136,1136],[1138,1138],[1140,1140],[1142,1142],[1144,1144],[1146,1146],[1148,1148],[1150,1150],[1152,1152],[1162,1162],[1164,1164],[1166,1166],[1168,1168],[1170,1170],[1172,1172],[1174,1174],[1176,1176],[1178,1178],[1180,1180],[1182,1182],[1184,1184],[1186,1186],[1188,1188],[1190,1190],[1192,1192],[1194,1194],[1196,1196],[1198,1198],[1200,1200],[1202,1202],[1204,1204],[1206,1206],[1208,1208],[1210,1210],[1212,1212],[1214,1214],[1216,1217],[1219,1219],[1221,1221],[1223,1223],[1225,1225],[1227,1227],[1229,1229],[1232,1232],[1234,1234],[1236,1236],[1238,1238],[1240,1240],[1242,1242],[1244,1244],[1246,1246],[1248,1248],[1250,1250],[1252,1252],[1254,1254],[1256,1256],[1258,1258],[1260,1260],[1262,1262],[1264,1264],[1266,1266],[1268,1268],[1270,1270],[1272,1272],[1274,1274],[1276,1276],[1278,1278],[1280,1280],[1282,1282],[1284,1284],[1286,1286],[1288,1288],[1290,1290],[1292,1292],[1294,1294],[1296,1296],[1298,1298],[1300,1300],[1302,1302],[1304,1304],[1306,1306],[1308,1308],[1310,1310],[1312,1312],[1314,1314],[1316,1316],[1318,1318],[1320,1320],[1322,1322],[1324,1324],[1326,1326],[1329,1366],[4256,4293],[4295,4295],[4301,4301],[5024,5109],[7305,7305],[7312,7354],[7357,7359],[7680,7680],[7682,7682],[7684,7684],[7686,7686],[7688,7688],[7690,7690],[7692,7692],[7694,7694],[7696,7696],[7698,7698],[7700,7700],[7702,7702],[7704,7704],[7706,7706],[7708,7708],[7710,7710],[7712,7712],[7714,7714],[7716,7716],[7718,7718],[7720,7720],[7722,7722],[7724,7724],[7726,7726],[7728,7728],[7730,7730],[7732,7732],[7734,7734],[7736,7736],[7738,7738],[7740,7740],[7742,7742],[7744,7744],[7746,7746],[7748,7748],[7750,7750],[7752,7752],[7754,7754],[7756,7756],[7758,7758],[7760,7760],[7762,7762],[7764,7764],[7766,7766],[7768,7768],[7770,7770],[7772,7772],[7774,7774],[7776,7776],[7778,7778],[7780,7780],[7782,7782],[7784,7784],[7786,7786],[7788,7788],[7790,7790],[7792,7792],[7794,7794],[7796,7796],[7798,7798],[7800,7800],[7802,7802],[7804,7804],[7806,7806],[7808,7808],[7810,7810],[7812,7812],[7814,7814],[7816,7816],[7818,7818],[7820,7820],[7822,7822],[7824,7824],[7826,7826],[7828,7828],[7838,7838],[7840,7840],[7842,7842],[7844,7844],[7846,7846],[7848,7848],[7850,7850],[7852,7852],[7854,7854],[7856,7856],[7858,7858],[7860,7860],[7862,7862],[7864,7864],[7866,7866],[7868,7868],[7870,7870],[7872,7872],[7874,7874],[7876,7876],[7878,7878],[7880,7880],[7882,7882],[7884,7884],[7886,7886],[7888,7888],[7890,7890],[7892,7892],[7894,7894],[7896,7896],[7898,7898],[7900,7900],[7902,7902],[7904,7904],[7906,7906],[7908,7908],[7910,7910],[7912,7912],[7914,7914],[7916,7916],[7918,7918],[7920,7920],[7922,7922],[7924,7924],[7926,7926],[7928,7928],[7930,7930],[7932,7932],[7934,7934],[7944,7951],[7960,7965],[7976,7983],[7992,7999],[8008,8013],[8025,8025],[8027,8027],[8029,8029],[8031,8031],[8040,8047],[8120,8123],[8136,8139],[8152,8155],[8168,8172],[8184,8187],[8450,8450],[8455,8455],[8459,8461],[8464,8466],[8469,8469],[8473,8477],[8484,8484],[8486,8486],[8488,8488],[8490,8493],[8496,8499],[8510,8511],[8517,8517],[8579,8579],[11264,11311],[11360,11360],[11362,11364],[11367,11367],[11369,11369],[11371,11371],[11373,11376],[11378,11378],[11381,11381],[11390,11392],[11394,11394],[11396,11396],[11398,11398],[11400,11400],[11402,11402],[11404,11404],[11406,11406],[11408,11408],[11410,11410],[11412,11412],[11414,11414],[11416,11416],[11418,11418],[11420,11420],[11422,11422],[11424,11424],[11426,11426],[11428,11428],[11430,11430],[11432,11432],[11434,11434],[11436,11436],[11438,11438],[11440,11440],[11442,11442],[11444,11444],[11446,11446],[11448,11448],[11450,11450],[11452,11452],[11454,11454],[11456,11456],[11458,11458],[11460,11460],[11462,11462],[11464,11464],[11466,11466],[11468,11468],[11470,11470],[11472,11472],[11474,11474],[11476,11476],[11478,11478],[11480,11480],[11482,11482],[11484,11484],[11486,11486],[11488,11488],[11490,11490],[11499,11499],[11501,11501],[11506,11506],[42560,42560],[42562,42562],[42564,42564],[42566,42566],[42568,42568],[42570,42570],[42572,42572],[42574,42574],[42576,42576],[42578,42578],[42580,42580],[42582,42582],[42584,42584],[42586,42586],[42588,42588],[42590,42590],[42592,42592],[42594,42594],[42596,42596],[42598,42598],[42600,42600],[42602,42602],[42604,42604],[42624,42624],[42626,42626],[42628,42628],[42630,42630],[42632,42632],[42634,42634],[42636,42636],[42638,42638],[42640,42640],[42642,42642],[42644,42644],[42646,42646],[42648,42648],[42650,42650],[42786,42786],[42788,42788],[42790,42790],[42792,42792],[42794,42794],[42796,42796],[42798,42798],[42802,42802],[42804,42804],[42806,42806],[42808,42808],[42810,42810],[42812,42812],[42814,42814],[42816,42816],[42818,42818],[42820,42820],[42822,42822],[42824,42824],[42826,42826],[42828,42828],[42830,42830],[42832,42832],[42834,42834],[42836,42836],[42838,42838],[42840,42840],[42842,42842],[42844,42844],[42846,42846],[42848,42848],[42850,42850],[42852,42852],[42854,42854],[42856,42856],[42858,42858],[42860,42860],[42862,42862],[42873,42873],[42875,42875],[42877,42878],[42880,42880],[42882,42882],[42884,42884],[42886,42886],[42891,42891],[42893,42893],[42896,42896],[42898,42898],[42902,42902],[42904,42904],[42906,42906],[42908,42908],[42910,42910],[42912,42912],[42914,42914],[42916,42916],[42918,42918],[42920,42920],[42922,42926],[42928,42932],[42934,42934],[42936,42936],[42938,42938],[42940,42940],[42942,42942],[42944,42944],[42946,42946],[42948,42951],[42953,42953],[42955,42956],[42958,42958],[42960,42960],[42962,42962],[42964,42964],[42966,42966],[42968,42968],[42970,42970],[42972,42972],[42997,42997],[65313,65338],[66560,66599],[66736,66771],[66928,66938],[66940,66954],[66956,66962],[66964,66965],[68736,68786],[68944,68965],[71840,71871],[93760,93791],[93856,93880],[119808,119833],[119860,119885],[119912,119937],[119964,119964],[119966,119967],[119970,119970],[119973,119974],[119977,119980],[119982,119989],[120016,120041],[120068,120069],[120071,120074],[120077,120084],[120086,120092],[120120,120121],[120123,120126],[120128,120132],[120134,120134],[120138,120144],[120172,120197],[120224,120249],[120276,120301],[120328,120353],[120380,120405],[120432,120457],[120488,120512],[120546,120570],[120604,120628],[120662,120686],[120720,120744],[120778,120778],[125184,125217]]\",\n  \"M\": \"[[768,879],[1155,1161],[1425,1469],[1471,1471],[1473,1474],[1476,1477],[1479,1479],[1552,1562],[1611,1631],[1648,1648],[1750,1756],[1759,1764],[1767,1768],[1770,1773],[1809,1809],[1840,1866],[1958,1968],[2027,2035],[2045,2045],[2070,2073],[2075,2083],[2085,2087],[2089,2093],[2137,2139],[2199,2207],[2250,2273],[2275,2307],[2362,2364],[2366,2383],[2385,2391],[2402,2403],[2433,2435],[2492,2492],[2494,2500],[2503,2504],[2507,2509],[2519,2519],[2530,2531],[2558,2558],[2561,2563],[2620,2620],[2622,2626],[2631,2632],[2635,2637],[2641,2641],[2672,2673],[2677,2677],[2689,2691],[2748,2748],[2750,2757],[2759,2761],[2763,2765],[2786,2787],[2810,2815],[2817,2819],[2876,2876],[2878,2884],[2887,2888],[2891,2893],[2901,2903],[2914,2915],[2946,2946],[3006,3010],[3014,3016],[3018,3021],[3031,3031],[3072,3076],[3132,3132],[3134,3140],[3142,3144],[3146,3149],[3157,3158],[3170,3171],[3201,3203],[3260,3260],[3262,3268],[3270,3272],[3274,3277],[3285,3286],[3298,3299],[3315,3315],[3328,3331],[3387,3388],[3390,3396],[3398,3400],[3402,3405],[3415,3415],[3426,3427],[3457,3459],[3530,3530],[3535,3540],[3542,3542],[3544,3551],[3570,3571],[3633,3633],[3636,3642],[3655,3662],[3761,3761],[3764,3772],[3784,3790],[3864,3865],[3893,3893],[3895,3895],[3897,3897],[3902,3903],[3953,3972],[3974,3975],[3981,3991],[3993,4028],[4038,4038],[4139,4158],[4182,4185],[4190,4192],[4194,4196],[4199,4205],[4209,4212],[4226,4237],[4239,4239],[4250,4253],[4957,4959],[5906,5909],[5938,5940],[5970,5971],[6002,6003],[6068,6099],[6109,6109],[6155,6157],[6159,6159],[6277,6278],[6313,6313],[6432,6443],[6448,6459],[6679,6683],[6741,6750],[6752,6780],[6783,6783],[6832,6877],[6880,6891],[6912,6916],[6964,6980],[7019,7027],[7040,7042],[7073,7085],[7142,7155],[7204,7223],[7376,7378],[7380,7400],[7405,7405],[7412,7412],[7415,7417],[7616,7679],[8400,8432],[11503,11505],[11647,11647],[11744,11775],[12330,12335],[12441,12442],[42607,42610],[42612,42621],[42654,42655],[42736,42737],[43010,43010],[43014,43014],[43019,43019],[43043,43047],[43052,43052],[43136,43137],[43188,43205],[43232,43249],[43263,43263],[43302,43309],[43335,43347],[43392,43395],[43443,43456],[43493,43493],[43561,43574],[43587,43587],[43596,43597],[43643,43645],[43696,43696],[43698,43700],[43703,43704],[43710,43711],[43713,43713],[43755,43759],[43765,43766],[44003,44010],[44012,44013],[64286,64286],[65024,65039],[65056,65071],[66045,66045],[66272,66272],[66422,66426],[68097,68099],[68101,68102],[68108,68111],[68152,68154],[68159,68159],[68325,68326],[68900,68903],[68969,68973],[69291,69292],[69370,69375],[69446,69456],[69506,69509],[69632,69634],[69688,69702],[69744,69744],[69747,69748],[69759,69762],[69808,69818],[69826,69826],[69888,69890],[69927,69940],[69957,69958],[70003,70003],[70016,70018],[70067,70080],[70089,70092],[70094,70095],[70188,70199],[70206,70206],[70209,70209],[70367,70378],[70400,70403],[70459,70460],[70462,70468],[70471,70472],[70475,70477],[70487,70487],[70498,70499],[70502,70508],[70512,70516],[70584,70592],[70594,70594],[70597,70597],[70599,70602],[70604,70608],[70610,70610],[70625,70626],[70709,70726],[70750,70750],[70832,70851],[71087,71093],[71096,71104],[71132,71133],[71216,71232],[71339,71351],[71453,71467],[71724,71738],[71984,71989],[71991,71992],[71995,71998],[72000,72000],[72002,72003],[72145,72151],[72154,72160],[72164,72164],[72193,72202],[72243,72249],[72251,72254],[72263,72263],[72273,72283],[72330,72345],[72544,72551],[72751,72758],[72760,72767],[72850,72871],[72873,72886],[73009,73014],[73018,73018],[73020,73021],[73023,73029],[73031,73031],[73098,73102],[73104,73105],[73107,73111],[73459,73462],[73472,73473],[73475,73475],[73524,73530],[73534,73538],[73562,73562],[78912,78912],[78919,78933],[90398,90415],[92912,92916],[92976,92982],[94031,94031],[94033,94087],[94095,94098],[94180,94180],[94192,94193],[113821,113822],[118528,118573],[118576,118598],[119141,119145],[119149,119154],[119163,119170],[119173,119179],[119210,119213],[119362,119364],[121344,121398],[121403,121452],[121461,121461],[121476,121476],[121499,121503],[121505,121519],[122880,122886],[122888,122904],[122907,122913],[122915,122916],[122918,122922],[123023,123023],[123184,123190],[123566,123566],[123628,123631],[124140,124143],[124398,124399],[124643,124643],[124646,124646],[124654,124655],[124661,124661],[125136,125142],[125252,125258],[917760,917999]]\",\n  \"Math\": \"[[43,43],[60,62],[94,94],[124,124],[126,126],[172,172],[177,177],[215,215],[247,247],[976,978],[981,981],[1008,1009],[1012,1014],[1542,1544],[8214,8214],[8242,8244],[8256,8256],[8260,8260],[8274,8274],[8289,8292],[8314,8318],[8330,8334],[8400,8412],[8417,8417],[8421,8422],[8427,8431],[8450,8450],[8455,8455],[8458,8467],[8469,8469],[8472,8477],[8484,8484],[8488,8489],[8492,8493],[8495,8497],[8499,8504],[8508,8521],[8523,8523],[8592,8615],[8617,8622],[8624,8625],[8630,8631],[8636,8667],[8669,8669],[8676,8677],[8692,8959],[8968,8971],[8992,8993],[9084,9084],[9115,9141],[9143,9143],[9168,9168],[9180,9186],[9632,9633],[9646,9655],[9660,9665],[9670,9671],[9674,9675],[9679,9683],[9698,9698],[9700,9700],[9703,9708],[9720,9727],[9733,9734],[9792,9792],[9794,9794],[9824,9827],[9837,9839],[10176,10239],[10496,11007],[11056,11076],[11079,11084],[64297,64297],[65121,65126],[65128,65128],[65291,65291],[65308,65310],[65340,65340],[65342,65342],[65372,65372],[65374,65374],[65506,65506],[65513,65516],[69006,69007],[118512,118512],[119808,119892],[119894,119964],[119966,119967],[119970,119970],[119973,119974],[119977,119980],[119982,119993],[119995,119995],[119997,120003],[120005,120069],[120071,120074],[120077,120084],[120086,120092],[120094,120121],[120123,120126],[120128,120132],[120134,120134],[120138,120144],[120146,120485],[120488,120779],[120782,120831],[126464,126467],[126469,126495],[126497,126498],[126500,126500],[126503,126503],[126505,126514],[126516,126519],[126521,126521],[126523,126523],[126530,126530],[126535,126535],[126537,126537],[126539,126539],[126541,126543],[126545,126546],[126548,126548],[126551,126551],[126553,126553],[126555,126555],[126557,126557],[126559,126559],[126561,126562],[126564,126564],[126567,126570],[126572,126578],[126580,126583],[126585,126588],[126590,126590],[126592,126601],[126603,126619],[126625,126627],[126629,126633],[126635,126651],[126704,126705],[129232,129240]]\",\n  \"Mc\": \"[[2307,2307],[2363,2363],[2366,2368],[2377,2380],[2382,2383],[2434,2435],[2494,2496],[2503,2504],[2507,2508],[2519,2519],[2563,2563],[2622,2624],[2691,2691],[2750,2752],[2761,2761],[2763,2764],[2818,2819],[2878,2878],[2880,2880],[2887,2888],[2891,2892],[2903,2903],[3006,3007],[3009,3010],[3014,3016],[3018,3020],[3031,3031],[3073,3075],[3137,3140],[3202,3203],[3262,3262],[3264,3268],[3271,3272],[3274,3275],[3285,3286],[3315,3315],[3330,3331],[3390,3392],[3398,3400],[3402,3404],[3415,3415],[3458,3459],[3535,3537],[3544,3551],[3570,3571],[3902,3903],[3967,3967],[4139,4140],[4145,4145],[4152,4152],[4155,4156],[4182,4183],[4194,4196],[4199,4205],[4227,4228],[4231,4236],[4239,4239],[4250,4252],[5909,5909],[5940,5940],[6070,6070],[6078,6085],[6087,6088],[6435,6438],[6441,6443],[6448,6449],[6451,6456],[6681,6682],[6741,6741],[6743,6743],[6753,6753],[6755,6756],[6765,6770],[6916,6916],[6965,6965],[6971,6971],[6973,6977],[6979,6980],[7042,7042],[7073,7073],[7078,7079],[7082,7082],[7143,7143],[7146,7148],[7150,7150],[7154,7155],[7204,7211],[7220,7221],[7393,7393],[7415,7415],[12334,12335],[43043,43044],[43047,43047],[43136,43137],[43188,43203],[43346,43347],[43395,43395],[43444,43445],[43450,43451],[43454,43456],[43567,43568],[43571,43572],[43597,43597],[43643,43643],[43645,43645],[43755,43755],[43758,43759],[43765,43765],[44003,44004],[44006,44007],[44009,44010],[44012,44012],[69632,69632],[69634,69634],[69762,69762],[69808,69810],[69815,69816],[69932,69932],[69957,69958],[70018,70018],[70067,70069],[70079,70080],[70094,70094],[70188,70190],[70194,70195],[70197,70197],[70368,70370],[70402,70403],[70462,70463],[70465,70468],[70471,70472],[70475,70477],[70487,70487],[70498,70499],[70584,70586],[70594,70594],[70597,70597],[70599,70602],[70604,70605],[70607,70607],[70709,70711],[70720,70721],[70725,70725],[70832,70834],[70841,70841],[70843,70846],[70849,70849],[71087,71089],[71096,71099],[71102,71102],[71216,71218],[71227,71228],[71230,71230],[71340,71340],[71342,71343],[71350,71350],[71454,71454],[71456,71457],[71462,71462],[71724,71726],[71736,71736],[71984,71989],[71991,71992],[71997,71997],[72000,72000],[72002,72002],[72145,72147],[72156,72159],[72164,72164],[72249,72249],[72279,72280],[72343,72343],[72545,72545],[72549,72549],[72551,72551],[72751,72751],[72766,72766],[72873,72873],[72881,72881],[72884,72884],[73098,73102],[73107,73108],[73110,73110],[73461,73462],[73475,73475],[73524,73525],[73534,73535],[73537,73537],[90410,90412],[94033,94087],[94192,94193],[119141,119142],[119149,119154]]\",\n  \"Me\": \"[[1160,1161],[6846,6846],[8413,8416],[8418,8420],[42608,42610]]\",\n  \"Mn\": \"[[768,879],[1155,1159],[1425,1469],[1471,1471],[1473,1474],[1476,1477],[1479,1479],[1552,1562],[1611,1631],[1648,1648],[1750,1756],[1759,1764],[1767,1768],[1770,1773],[1809,1809],[1840,1866],[1958,1968],[2027,2035],[2045,2045],[2070,2073],[2075,2083],[2085,2087],[2089,2093],[2137,2139],[2199,2207],[2250,2273],[2275,2306],[2362,2362],[2364,2364],[2369,2376],[2381,2381],[2385,2391],[2402,2403],[2433,2433],[2492,2492],[2497,2500],[2509,2509],[2530,2531],[2558,2558],[2561,2562],[2620,2620],[2625,2626],[2631,2632],[2635,2637],[2641,2641],[2672,2673],[2677,2677],[2689,2690],[2748,2748],[2753,2757],[2759,2760],[2765,2765],[2786,2787],[2810,2815],[2817,2817],[2876,2876],[2879,2879],[2881,2884],[2893,2893],[2901,2902],[2914,2915],[2946,2946],[3008,3008],[3021,3021],[3072,3072],[3076,3076],[3132,3132],[3134,3136],[3142,3144],[3146,3149],[3157,3158],[3170,3171],[3201,3201],[3260,3260],[3263,3263],[3270,3270],[3276,3277],[3298,3299],[3328,3329],[3387,3388],[3393,3396],[3405,3405],[3426,3427],[3457,3457],[3530,3530],[3538,3540],[3542,3542],[3633,3633],[3636,3642],[3655,3662],[3761,3761],[3764,3772],[3784,3790],[3864,3865],[3893,3893],[3895,3895],[3897,3897],[3953,3966],[3968,3972],[3974,3975],[3981,3991],[3993,4028],[4038,4038],[4141,4144],[4146,4151],[4153,4154],[4157,4158],[4184,4185],[4190,4192],[4209,4212],[4226,4226],[4229,4230],[4237,4237],[4253,4253],[4957,4959],[5906,5908],[5938,5939],[5970,5971],[6002,6003],[6068,6069],[6071,6077],[6086,6086],[6089,6099],[6109,6109],[6155,6157],[6159,6159],[6277,6278],[6313,6313],[6432,6434],[6439,6440],[6450,6450],[6457,6459],[6679,6680],[6683,6683],[6742,6742],[6744,6750],[6752,6752],[6754,6754],[6757,6764],[6771,6780],[6783,6783],[6832,6845],[6847,6877],[6880,6891],[6912,6915],[6964,6964],[6966,6970],[6972,6972],[6978,6978],[7019,7027],[7040,7041],[7074,7077],[7080,7081],[7083,7085],[7142,7142],[7144,7145],[7149,7149],[7151,7153],[7212,7219],[7222,7223],[7376,7378],[7380,7392],[7394,7400],[7405,7405],[7412,7412],[7416,7417],[7616,7679],[8400,8412],[8417,8417],[8421,8432],[11503,11505],[11647,11647],[11744,11775],[12330,12333],[12441,12442],[42607,42607],[42612,42621],[42654,42655],[42736,42737],[43010,43010],[43014,43014],[43019,43019],[43045,43046],[43052,43052],[43204,43205],[43232,43249],[43263,43263],[43302,43309],[43335,43345],[43392,43394],[43443,43443],[43446,43449],[43452,43453],[43493,43493],[43561,43566],[43569,43570],[43573,43574],[43587,43587],[43596,43596],[43644,43644],[43696,43696],[43698,43700],[43703,43704],[43710,43711],[43713,43713],[43756,43757],[43766,43766],[44005,44005],[44008,44008],[44013,44013],[64286,64286],[65024,65039],[65056,65071],[66045,66045],[66272,66272],[66422,66426],[68097,68099],[68101,68102],[68108,68111],[68152,68154],[68159,68159],[68325,68326],[68900,68903],[68969,68973],[69291,69292],[69370,69375],[69446,69456],[69506,69509],[69633,69633],[69688,69702],[69744,69744],[69747,69748],[69759,69761],[69811,69814],[69817,69818],[69826,69826],[69888,69890],[69927,69931],[69933,69940],[70003,70003],[70016,70017],[70070,70078],[70089,70092],[70095,70095],[70191,70193],[70196,70196],[70198,70199],[70206,70206],[70209,70209],[70367,70367],[70371,70378],[70400,70401],[70459,70460],[70464,70464],[70502,70508],[70512,70516],[70587,70592],[70606,70606],[70608,70608],[70610,70610],[70625,70626],[70712,70719],[70722,70724],[70726,70726],[70750,70750],[70835,70840],[70842,70842],[70847,70848],[70850,70851],[71090,71093],[71100,71101],[71103,71104],[71132,71133],[71219,71226],[71229,71229],[71231,71232],[71339,71339],[71341,71341],[71344,71349],[71351,71351],[71453,71453],[71455,71455],[71458,71461],[71463,71467],[71727,71735],[71737,71738],[71995,71996],[71998,71998],[72003,72003],[72148,72151],[72154,72155],[72160,72160],[72193,72202],[72243,72248],[72251,72254],[72263,72263],[72273,72278],[72281,72283],[72330,72342],[72344,72345],[72544,72544],[72546,72548],[72550,72550],[72752,72758],[72760,72765],[72767,72767],[72850,72871],[72874,72880],[72882,72883],[72885,72886],[73009,73014],[73018,73018],[73020,73021],[73023,73029],[73031,73031],[73104,73105],[73109,73109],[73111,73111],[73459,73460],[73472,73473],[73526,73530],[73536,73536],[73538,73538],[73562,73562],[78912,78912],[78919,78933],[90398,90409],[90413,90415],[92912,92916],[92976,92982],[94031,94031],[94095,94098],[94180,94180],[113821,113822],[118528,118573],[118576,118598],[119143,119145],[119163,119170],[119173,119179],[119210,119213],[119362,119364],[121344,121398],[121403,121452],[121461,121461],[121476,121476],[121499,121503],[121505,121519],[122880,122886],[122888,122904],[122907,122913],[122915,122916],[122918,122922],[123023,123023],[123184,123190],[123566,123566],[123628,123631],[124140,124143],[124398,124399],[124643,124643],[124646,124646],[124654,124655],[124661,124661],[125136,125142],[125252,125258],[917760,917999]]\",\n  \"N\": \"[[48,57],[178,179],[185,185],[188,190],[1632,1641],[1776,1785],[1984,1993],[2406,2415],[2534,2543],[2548,2553],[2662,2671],[2790,2799],[2918,2927],[2930,2935],[3046,3058],[3174,3183],[3192,3198],[3302,3311],[3416,3422],[3430,3448],[3558,3567],[3664,3673],[3792,3801],[3872,3891],[4160,4169],[4240,4249],[4969,4988],[5870,5872],[6112,6121],[6128,6137],[6160,6169],[6470,6479],[6608,6618],[6784,6793],[6800,6809],[6992,7001],[7088,7097],[7232,7241],[7248,7257],[8304,8304],[8308,8313],[8320,8329],[8528,8578],[8581,8585],[9312,9371],[9450,9471],[10102,10131],[11517,11517],[12295,12295],[12321,12329],[12344,12346],[12690,12693],[12832,12841],[12872,12879],[12881,12895],[12928,12937],[12977,12991],[42528,42537],[42726,42735],[43056,43061],[43216,43225],[43264,43273],[43472,43481],[43504,43513],[43600,43609],[44016,44025],[65296,65305],[65799,65843],[65856,65912],[65930,65931],[66273,66299],[66336,66339],[66369,66369],[66378,66378],[66513,66517],[66720,66729],[67672,67679],[67705,67711],[67751,67759],[67835,67839],[67862,67867],[68028,68029],[68032,68047],[68050,68095],[68160,68168],[68221,68222],[68253,68255],[68331,68335],[68440,68447],[68472,68479],[68521,68527],[68858,68863],[68912,68921],[68928,68937],[69216,69246],[69405,69414],[69457,69460],[69573,69579],[69714,69743],[69872,69881],[69942,69951],[70096,70105],[70113,70132],[70384,70393],[70736,70745],[70864,70873],[71248,71257],[71360,71369],[71376,71395],[71472,71483],[71904,71922],[72016,72025],[72688,72697],[72784,72812],[73040,73049],[73120,73129],[73184,73193],[73552,73561],[73664,73684],[74752,74862],[90416,90425],[92768,92777],[92864,92873],[93008,93017],[93019,93025],[93552,93561],[93824,93846],[94196,94198],[118000,118009],[119488,119507],[119520,119539],[119648,119672],[120782,120831],[123200,123209],[123632,123641],[124144,124153],[124401,124410],[125127,125135],[125264,125273],[126065,126123],[126125,126127],[126129,126132],[126209,126253],[126255,126269],[127232,127244],[130032,130041]]\",\n  \"NChar\": \"[[64976,65007],[65534,65535],[131070,131071],[196606,196607],[262142,262143],[327678,327679],[393214,393215],[458750,458751],[524286,524287],[589822,589823],[655358,655359],[720894,720895],[786430,786431],[851966,851967],[917502,917503],[983038,983039],[1048574,1048575],[1114110,1114111]]\",\n  \"Nd\": \"[[48,57],[1632,1641],[1776,1785],[1984,1993],[2406,2415],[2534,2543],[2662,2671],[2790,2799],[2918,2927],[3046,3055],[3174,3183],[3302,3311],[3430,3439],[3558,3567],[3664,3673],[3792,3801],[3872,3881],[4160,4169],[4240,4249],[6112,6121],[6160,6169],[6470,6479],[6608,6617],[6784,6793],[6800,6809],[6992,7001],[7088,7097],[7232,7241],[7248,7257],[42528,42537],[43216,43225],[43264,43273],[43472,43481],[43504,43513],[43600,43609],[44016,44025],[65296,65305],[66720,66729],[68912,68921],[68928,68937],[69734,69743],[69872,69881],[69942,69951],[70096,70105],[70384,70393],[70736,70745],[70864,70873],[71248,71257],[71360,71369],[71376,71395],[71472,71481],[71904,71913],[72016,72025],[72688,72697],[72784,72793],[73040,73049],[73120,73129],[73184,73193],[73552,73561],[90416,90425],[92768,92777],[92864,92873],[93008,93017],[93552,93561],[118000,118009],[120782,120831],[123200,123209],[123632,123641],[124144,124153],[124401,124410],[125264,125273],[130032,130041]]\",\n  \"Nl\": \"[[5870,5872],[8544,8578],[8581,8584],[12295,12295],[12321,12329],[12344,12346],[42726,42735],[65856,65908],[66369,66369],[66378,66378],[66513,66517],[74752,74862],[94196,94198]]\",\n  \"No\": \"[[178,179],[185,185],[188,190],[2548,2553],[2930,2935],[3056,3058],[3192,3198],[3416,3422],[3440,3448],[3882,3891],[4969,4988],[6128,6137],[6618,6618],[8304,8304],[8308,8313],[8320,8329],[8528,8543],[8585,8585],[9312,9371],[9450,9471],[10102,10131],[11517,11517],[12690,12693],[12832,12841],[12872,12879],[12881,12895],[12928,12937],[12977,12991],[43056,43061],[65799,65843],[65909,65912],[65930,65931],[66273,66299],[66336,66339],[67672,67679],[67705,67711],[67751,67759],[67835,67839],[67862,67867],[68028,68029],[68032,68047],[68050,68095],[68160,68168],[68221,68222],[68253,68255],[68331,68335],[68440,68447],[68472,68479],[68521,68527],[68858,68863],[69216,69246],[69405,69414],[69457,69460],[69573,69579],[69714,69733],[70113,70132],[71482,71483],[71914,71922],[72794,72812],[73664,73684],[93019,93025],[93824,93846],[119488,119507],[119520,119539],[119648,119672],[125127,125135],[126065,126123],[126125,126127],[126129,126132],[126209,126253],[126255,126269],[127232,127244]]\",\n  \"P\": \"[[33,35],[37,42],[44,47],[58,59],[63,64],[91,93],[95,95],[123,123],[125,125],[161,161],[167,167],[171,171],[182,183],[187,187],[191,191],[894,894],[903,903],[1370,1375],[1417,1418],[1470,1470],[1472,1472],[1475,1475],[1478,1478],[1523,1524],[1545,1546],[1548,1549],[1563,1563],[1565,1567],[1642,1645],[1748,1748],[1792,1805],[2039,2041],[2096,2110],[2142,2142],[2404,2405],[2416,2416],[2557,2557],[2678,2678],[2800,2800],[3191,3191],[3204,3204],[3572,3572],[3663,3663],[3674,3675],[3844,3858],[3860,3860],[3898,3901],[3973,3973],[4048,4052],[4057,4058],[4170,4175],[4347,4347],[4960,4968],[5120,5120],[5742,5742],[5787,5788],[5867,5869],[5941,5942],[6100,6102],[6104,6106],[6144,6154],[6468,6469],[6686,6687],[6816,6822],[6824,6829],[6990,6991],[7002,7008],[7037,7039],[7164,7167],[7227,7231],[7294,7295],[7360,7367],[7379,7379],[8208,8231],[8240,8259],[8261,8273],[8275,8286],[8317,8318],[8333,8334],[8968,8971],[9001,9002],[10088,10101],[10181,10182],[10214,10223],[10627,10648],[10712,10715],[10748,10749],[11513,11516],[11518,11519],[11632,11632],[11776,11822],[11824,11855],[11858,11869],[12289,12291],[12296,12305],[12308,12319],[12336,12336],[12349,12349],[12448,12448],[12539,12539],[42238,42239],[42509,42511],[42611,42611],[42622,42622],[42738,42743],[43124,43127],[43214,43215],[43256,43258],[43260,43260],[43310,43311],[43359,43359],[43457,43469],[43486,43487],[43612,43615],[43742,43743],[43760,43761],[44011,44011],[64830,64831],[65040,65049],[65072,65106],[65108,65121],[65123,65123],[65128,65128],[65130,65131],[65281,65283],[65285,65290],[65292,65295],[65306,65307],[65311,65312],[65339,65341],[65343,65343],[65371,65371],[65373,65373],[65375,65381],[65792,65794],[66463,66463],[66512,66512],[66927,66927],[67671,67671],[67871,67871],[67903,67903],[68176,68184],[68223,68223],[68336,68342],[68409,68415],[68505,68508],[68974,68974],[69293,69293],[69328,69328],[69461,69465],[69510,69513],[69703,69709],[69819,69820],[69822,69825],[69952,69955],[70004,70005],[70085,70088],[70093,70093],[70107,70107],[70109,70111],[70200,70205],[70313,70313],[70612,70613],[70615,70616],[70731,70735],[70746,70747],[70749,70749],[70854,70854],[71105,71127],[71233,71235],[71264,71276],[71353,71353],[71484,71486],[71739,71739],[72004,72006],[72162,72162],[72255,72262],[72346,72348],[72350,72354],[72448,72457],[72673,72673],[72769,72773],[72816,72817],[73463,73464],[73539,73551],[73727,73727],[74864,74868],[77809,77810],[92782,92783],[92917,92917],[92983,92987],[92996,92996],[93549,93551],[93847,93850],[94178,94178],[113823,113823],[121479,121483],[124415,124415],[125278,125279]]\",\n  \"Pat_Syn\": \"[[33,47],[58,64],[91,94],[96,96],[123,126],[161,167],[169,169],[171,172],[174,174],[176,177],[182,182],[187,187],[191,191],[215,215],[247,247],[8208,8231],[8240,8254],[8257,8275],[8277,8286],[8592,9311],[9472,10101],[10132,11263],[11776,11903],[12289,12291],[12296,12320],[12336,12336],[64830,64831],[65093,65094]]\",\n  \"Pat_WS\": \"[[9,13],[32,32],[133,133],[8206,8207],[8232,8233]]\",\n  \"Pc\": \"[[95,95],[8255,8256],[8276,8276],[65075,65076],[65101,65103],[65343,65343]]\",\n  \"Pd\": \"[[45,45],[1418,1418],[1470,1470],[5120,5120],[6150,6150],[8208,8213],[11799,11799],[11802,11802],[11834,11835],[11840,11840],[11869,11869],[12316,12316],[12336,12336],[12448,12448],[65073,65074],[65112,65112],[65123,65123],[65293,65293],[68974,68974],[69293,69293]]\",\n  \"Pe\": \"[[41,41],[93,93],[125,125],[3899,3899],[3901,3901],[5788,5788],[8262,8262],[8318,8318],[8334,8334],[8969,8969],[8971,8971],[9002,9002],[10089,10089],[10091,10091],[10093,10093],[10095,10095],[10097,10097],[10099,10099],[10101,10101],[10182,10182],[10215,10215],[10217,10217],[10219,10219],[10221,10221],[10223,10223],[10628,10628],[10630,10630],[10632,10632],[10634,10634],[10636,10636],[10638,10638],[10640,10640],[10642,10642],[10644,10644],[10646,10646],[10648,10648],[10713,10713],[10715,10715],[10749,10749],[11811,11811],[11813,11813],[11815,11815],[11817,11817],[11862,11862],[11864,11864],[11866,11866],[11868,11868],[12297,12297],[12299,12299],[12301,12301],[12303,12303],[12305,12305],[12309,12309],[12311,12311],[12313,12313],[12315,12315],[12318,12319],[64830,64830],[65048,65048],[65078,65078],[65080,65080],[65082,65082],[65084,65084],[65086,65086],[65088,65088],[65090,65090],[65092,65092],[65096,65096],[65114,65114],[65116,65116],[65118,65118],[65289,65289],[65341,65341],[65373,65373],[65376,65376],[65379,65379]]\",\n  \"Pf\": \"[[187,187],[8217,8217],[8221,8221],[8250,8250],[11779,11779],[11781,11781],[11786,11786],[11789,11789],[11805,11805],[11809,11809]]\",\n  \"Pi\": \"[[171,171],[8216,8216],[8219,8220],[8223,8223],[8249,8249],[11778,11778],[11780,11780],[11785,11785],[11788,11788],[11804,11804],[11808,11808]]\",\n  \"Po\": \"[[33,35],[37,39],[42,42],[44,44],[46,47],[58,59],[63,64],[92,92],[161,161],[167,167],[182,183],[191,191],[894,894],[903,903],[1370,1375],[1417,1417],[1472,1472],[1475,1475],[1478,1478],[1523,1524],[1545,1546],[1548,1549],[1563,1563],[1565,1567],[1642,1645],[1748,1748],[1792,1805],[2039,2041],[2096,2110],[2142,2142],[2404,2405],[2416,2416],[2557,2557],[2678,2678],[2800,2800],[3191,3191],[3204,3204],[3572,3572],[3663,3663],[3674,3675],[3844,3858],[3860,3860],[3973,3973],[4048,4052],[4057,4058],[4170,4175],[4347,4347],[4960,4968],[5742,5742],[5867,5869],[5941,5942],[6100,6102],[6104,6106],[6144,6149],[6151,6154],[6468,6469],[6686,6687],[6816,6822],[6824,6829],[6990,6991],[7002,7008],[7037,7039],[7164,7167],[7227,7231],[7294,7295],[7360,7367],[7379,7379],[8214,8215],[8224,8231],[8240,8248],[8251,8254],[8257,8259],[8263,8273],[8275,8275],[8277,8286],[11513,11516],[11518,11519],[11632,11632],[11776,11777],[11782,11784],[11787,11787],[11790,11798],[11800,11801],[11803,11803],[11806,11807],[11818,11822],[11824,11833],[11836,11839],[11841,11841],[11843,11855],[11858,11860],[12289,12291],[12349,12349],[12539,12539],[42238,42239],[42509,42511],[42611,42611],[42622,42622],[42738,42743],[43124,43127],[43214,43215],[43256,43258],[43260,43260],[43310,43311],[43359,43359],[43457,43469],[43486,43487],[43612,43615],[43742,43743],[43760,43761],[44011,44011],[65040,65046],[65049,65049],[65072,65072],[65093,65094],[65097,65100],[65104,65106],[65108,65111],[65119,65121],[65128,65128],[65130,65131],[65281,65283],[65285,65287],[65290,65290],[65292,65292],[65294,65295],[65306,65307],[65311,65312],[65340,65340],[65377,65377],[65380,65381],[65792,65794],[66463,66463],[66512,66512],[66927,66927],[67671,67671],[67871,67871],[67903,67903],[68176,68184],[68223,68223],[68336,68342],[68409,68415],[68505,68508],[69328,69328],[69461,69465],[69510,69513],[69703,69709],[69819,69820],[69822,69825],[69952,69955],[70004,70005],[70085,70088],[70093,70093],[70107,70107],[70109,70111],[70200,70205],[70313,70313],[70612,70613],[70615,70616],[70731,70735],[70746,70747],[70749,70749],[70854,70854],[71105,71127],[71233,71235],[71264,71276],[71353,71353],[71484,71486],[71739,71739],[72004,72006],[72162,72162],[72255,72262],[72346,72348],[72350,72354],[72448,72457],[72673,72673],[72769,72773],[72816,72817],[73463,73464],[73539,73551],[73727,73727],[74864,74868],[77809,77810],[92782,92783],[92917,92917],[92983,92987],[92996,92996],[93549,93551],[93847,93850],[94178,94178],[113823,113823],[121479,121483],[124415,124415],[125278,125279]]\",\n  \"Ps\": \"[[40,40],[91,91],[123,123],[3898,3898],[3900,3900],[5787,5787],[8218,8218],[8222,8222],[8261,8261],[8317,8317],[8333,8333],[8968,8968],[8970,8970],[9001,9001],[10088,10088],[10090,10090],[10092,10092],[10094,10094],[10096,10096],[10098,10098],[10100,10100],[10181,10181],[10214,10214],[10216,10216],[10218,10218],[10220,10220],[10222,10222],[10627,10627],[10629,10629],[10631,10631],[10633,10633],[10635,10635],[10637,10637],[10639,10639],[10641,10641],[10643,10643],[10645,10645],[10647,10647],[10712,10712],[10714,10714],[10748,10748],[11810,11810],[11812,11812],[11814,11814],[11816,11816],[11842,11842],[11861,11861],[11863,11863],[11865,11865],[11867,11867],[12296,12296],[12298,12298],[12300,12300],[12302,12302],[12304,12304],[12308,12308],[12310,12310],[12312,12312],[12314,12314],[12317,12317],[64831,64831],[65047,65047],[65077,65077],[65079,65079],[65081,65081],[65083,65083],[65085,65085],[65087,65087],[65089,65089],[65091,65091],[65095,65095],[65113,65113],[65115,65115],[65117,65117],[65288,65288],[65339,65339],[65371,65371],[65375,65375],[65378,65378]]\",\n  \"QMark\": \"[[34,34],[39,39],[171,171],[187,187],[8216,8223],[8249,8250],[11842,11842],[12300,12303],[12317,12319],[65089,65092],[65282,65282],[65287,65287],[65378,65379]]\",\n  \"RI\": \"[[127462,127487]]\",\n  \"Radical\": \"[[11904,11929],[11931,12019],[12032,12245]]\",\n  \"S\": \"[[36,36],[43,43],[60,62],[94,94],[96,96],[124,124],[126,126],[162,166],[168,169],[172,172],[174,177],[180,180],[184,184],[215,215],[247,247],[706,709],[722,735],[741,747],[749,749],[751,767],[885,885],[900,901],[1014,1014],[1154,1154],[1421,1423],[1542,1544],[1547,1547],[1550,1551],[1758,1758],[1769,1769],[1789,1790],[2038,2038],[2046,2047],[2184,2184],[2546,2547],[2554,2555],[2801,2801],[2928,2928],[3059,3066],[3199,3199],[3407,3407],[3449,3449],[3647,3647],[3841,3843],[3859,3859],[3861,3863],[3866,3871],[3892,3892],[3894,3894],[3896,3896],[4030,4037],[4039,4044],[4046,4047],[4053,4056],[4254,4255],[5008,5017],[5741,5741],[6107,6107],[6464,6464],[6622,6655],[7009,7018],[7028,7036],[8125,8125],[8127,8129],[8141,8143],[8157,8159],[8173,8175],[8189,8190],[8260,8260],[8274,8274],[8314,8316],[8330,8332],[8352,8385],[8448,8449],[8451,8454],[8456,8457],[8468,8468],[8470,8472],[8478,8483],[8485,8485],[8487,8487],[8489,8489],[8494,8494],[8506,8507],[8512,8516],[8522,8525],[8527,8527],[8586,8587],[8592,8967],[8972,9000],[9003,9257],[9280,9290],[9372,9449],[9472,10087],[10132,10180],[10183,10213],[10224,10626],[10649,10711],[10716,10747],[10750,11123],[11126,11263],[11493,11498],[11856,11857],[11904,11929],[11931,12019],[12032,12245],[12272,12287],[12292,12292],[12306,12307],[12320,12320],[12342,12343],[12350,12351],[12443,12444],[12688,12689],[12694,12703],[12736,12773],[12783,12783],[12800,12830],[12842,12871],[12880,12880],[12896,12927],[12938,12976],[12992,13311],[19904,19967],[42128,42182],[42752,42774],[42784,42785],[42889,42890],[43048,43051],[43062,43065],[43639,43641],[43867,43867],[43882,43883],[64297,64297],[64434,64466],[64832,64847],[64912,64913],[64968,64975],[65020,65023],[65122,65122],[65124,65126],[65129,65129],[65284,65284],[65291,65291],[65308,65310],[65342,65342],[65344,65344],[65372,65372],[65374,65374],[65504,65510],[65512,65518],[65532,65533],[65847,65855],[65913,65929],[65932,65934],[65936,65948],[65952,65952],[66000,66044],[67703,67704],[68296,68296],[69006,69007],[69329,69336],[71487,71487],[73685,73713],[92988,92991],[92997,92997],[113820,113820],[117760,117999],[118010,118012],[118016,118451],[118458,118480],[118496,118512],[118608,118723],[118784,119029],[119040,119078],[119081,119140],[119146,119148],[119171,119172],[119180,119209],[119214,119274],[119296,119361],[119365,119365],[119552,119638],[120513,120513],[120539,120539],[120571,120571],[120597,120597],[120629,120629],[120655,120655],[120687,120687],[120713,120713],[120745,120745],[120771,120771],[120832,121343],[121399,121402],[121453,121460],[121462,121475],[121477,121478],[123215,123215],[123647,123647],[126124,126124],[126128,126128],[126254,126254],[126704,126705],[126976,127019],[127024,127123],[127136,127150],[127153,127167],[127169,127183],[127185,127221],[127245,127405],[127462,127490],[127504,127547],[127552,127560],[127568,127569],[127584,127589],[127744,128728],[128732,128748],[128752,128764],[128768,128985],[128992,129003],[129008,129008],[129024,129035],[129040,129095],[129104,129113],[129120,129159],[129168,129197],[129200,129211],[129216,129217],[129232,129240],[129280,129623],[129632,129645],[129648,129660],[129664,129674],[129678,129734],[129736,129736],[129741,129756],[129759,129770],[129775,129784],[129792,129938],[129940,130031],[130042,130042]]\",\n  \"SD\": \"[[105,106],[303,303],[585,585],[616,616],[669,669],[690,690],[1011,1011],[1110,1110],[1112,1112],[7522,7522],[7574,7574],[7588,7588],[7592,7592],[7725,7725],[7883,7883],[8305,8305],[8520,8521],[11388,11388],[119842,119843],[119894,119895],[119946,119947],[119998,119999],[120050,120051],[120102,120103],[120154,120155],[120206,120207],[120258,120259],[120310,120311],[120362,120363],[120414,120415],[120466,120467],[122650,122650],[122956,122957],[122984,122984]]\",\n  \"STerm\": \"[[33,33],[46,46],[63,63],[1417,1417],[1565,1567],[1748,1748],[1792,1794],[2041,2041],[2103,2103],[2105,2105],[2109,2110],[2404,2405],[4170,4171],[4962,4962],[4967,4968],[5742,5742],[5941,5942],[6100,6101],[6147,6147],[6153,6153],[6468,6469],[6824,6827],[6990,6991],[7002,7003],[7006,7007],[7037,7039],[7227,7228],[7294,7295],[8228,8228],[8252,8253],[8263,8265],[11513,11515],[11822,11822],[11836,11836],[11859,11860],[12290,12290],[42239,42239],[42510,42511],[42739,42739],[42743,42743],[43126,43127],[43214,43215],[43311,43311],[43464,43465],[43613,43615],[43760,43761],[44011,44011],[65042,65042],[65045,65046],[65106,65106],[65110,65111],[65281,65281],[65294,65294],[65311,65311],[65377,65377],[68182,68183],[69461,69465],[69510,69513],[69703,69704],[69822,69825],[69953,69955],[70085,70086],[70093,70093],[70110,70111],[70200,70201],[70203,70204],[70313,70313],[70612,70613],[70731,70732],[71106,71107],[71113,71127],[71233,71234],[71484,71486],[72004,72004],[72006,72006],[72258,72259],[72347,72348],[72769,72770],[73463,73464],[73539,73540],[92782,92783],[92917,92917],[92983,92984],[92996,92996],[93550,93551],[93848,93848],[113823,113823],[121480,121480]]\",\n  \"Sc\": \"[[36,36],[162,165],[1423,1423],[1547,1547],[2046,2047],[2546,2547],[2555,2555],[2801,2801],[3065,3065],[3647,3647],[6107,6107],[8352,8385],[43064,43064],[65020,65020],[65129,65129],[65284,65284],[65504,65505],[65509,65510],[73693,73696],[123647,123647],[126128,126128]]\",\n  \"Sk\": \"[[94,94],[96,96],[168,168],[175,175],[180,180],[184,184],[706,709],[722,735],[741,747],[749,749],[751,767],[885,885],[900,901],[2184,2184],[8125,8125],[8127,8129],[8141,8143],[8157,8159],[8173,8175],[8189,8190],[12443,12444],[42752,42774],[42784,42785],[42889,42890],[43867,43867],[43882,43883],[64434,64450],[65342,65342],[65344,65344],[65507,65507],[127995,127999]]\",\n  \"Sm\": \"[[43,43],[60,62],[124,124],[126,126],[172,172],[177,177],[215,215],[247,247],[1014,1014],[1542,1544],[8260,8260],[8274,8274],[8314,8316],[8330,8332],[8472,8472],[8512,8516],[8523,8523],[8592,8596],[8602,8603],[8608,8608],[8611,8611],[8614,8614],[8622,8622],[8654,8655],[8658,8658],[8660,8660],[8692,8959],[8992,8993],[9084,9084],[9115,9139],[9180,9185],[9655,9655],[9665,9665],[9720,9727],[9839,9839],[10176,10180],[10183,10213],[10224,10239],[10496,10626],[10649,10711],[10716,10747],[10750,11007],[11056,11076],[11079,11084],[64297,64297],[65122,65122],[65124,65126],[65291,65291],[65308,65310],[65372,65372],[65374,65374],[65506,65506],[65513,65516],[69006,69007],[118512,118512],[120513,120513],[120539,120539],[120571,120571],[120597,120597],[120629,120629],[120655,120655],[120687,120687],[120713,120713],[120745,120745],[120771,120771],[126704,126705],[129232,129240]]\",\n  \"So\": \"[[166,166],[169,169],[174,174],[176,176],[1154,1154],[1421,1422],[1550,1551],[1758,1758],[1769,1769],[1789,1790],[2038,2038],[2554,2554],[2928,2928],[3059,3064],[3066,3066],[3199,3199],[3407,3407],[3449,3449],[3841,3843],[3859,3859],[3861,3863],[3866,3871],[3892,3892],[3894,3894],[3896,3896],[4030,4037],[4039,4044],[4046,4047],[4053,4056],[4254,4255],[5008,5017],[5741,5741],[6464,6464],[6622,6655],[7009,7018],[7028,7036],[8448,8449],[8451,8454],[8456,8457],[8468,8468],[8470,8471],[8478,8483],[8485,8485],[8487,8487],[8489,8489],[8494,8494],[8506,8507],[8522,8522],[8524,8525],[8527,8527],[8586,8587],[8597,8601],[8604,8607],[8609,8610],[8612,8613],[8615,8621],[8623,8653],[8656,8657],[8659,8659],[8661,8691],[8960,8967],[8972,8991],[8994,9000],[9003,9083],[9085,9114],[9140,9179],[9186,9257],[9280,9290],[9372,9449],[9472,9654],[9656,9664],[9666,9719],[9728,9838],[9840,10087],[10132,10175],[10240,10495],[11008,11055],[11077,11078],[11085,11123],[11126,11263],[11493,11498],[11856,11857],[11904,11929],[11931,12019],[12032,12245],[12272,12287],[12292,12292],[12306,12307],[12320,12320],[12342,12343],[12350,12351],[12688,12689],[12694,12703],[12736,12773],[12783,12783],[12800,12830],[12842,12871],[12880,12880],[12896,12927],[12938,12976],[12992,13311],[19904,19967],[42128,42182],[43048,43051],[43062,43063],[43065,43065],[43639,43641],[64451,64466],[64832,64847],[64912,64913],[64968,64975],[65021,65023],[65508,65508],[65512,65512],[65517,65518],[65532,65533],[65847,65855],[65913,65929],[65932,65934],[65936,65948],[65952,65952],[66000,66044],[67703,67704],[68296,68296],[69329,69336],[71487,71487],[73685,73692],[73697,73713],[92988,92991],[92997,92997],[113820,113820],[117760,117999],[118010,118012],[118016,118451],[118458,118480],[118496,118511],[118608,118723],[118784,119029],[119040,119078],[119081,119140],[119146,119148],[119171,119172],[119180,119209],[119214,119274],[119296,119361],[119365,119365],[119552,119638],[120832,121343],[121399,121402],[121453,121460],[121462,121475],[121477,121478],[123215,123215],[126124,126124],[126254,126254],[126976,127019],[127024,127123],[127136,127150],[127153,127167],[127169,127183],[127185,127221],[127245,127405],[127462,127490],[127504,127547],[127552,127560],[127568,127569],[127584,127589],[127744,127994],[128000,128728],[128732,128748],[128752,128764],[128768,128985],[128992,129003],[129008,129008],[129024,129035],[129040,129095],[129104,129113],[129120,129159],[129168,129197],[129200,129211],[129216,129217],[129280,129623],[129632,129645],[129648,129660],[129664,129674],[129678,129734],[129736,129736],[129741,129756],[129759,129770],[129775,129784],[129792,129938],[129940,130031],[130042,130042]]\",\n  \"Term\": \"[[33,33],[44,44],[46,46],[58,59],[63,63],[894,894],[903,903],[1417,1417],[1475,1475],[1548,1548],[1563,1563],[1565,1567],[1748,1748],[1792,1802],[1804,1804],[2040,2041],[2096,2101],[2103,2110],[2142,2142],[2404,2405],[3674,3675],[3848,3848],[3853,3858],[4170,4171],[4961,4968],[5742,5742],[5867,5869],[5941,5942],[6100,6102],[6106,6106],[6146,6149],[6152,6153],[6468,6469],[6824,6827],[6990,6991],[7002,7003],[7005,7007],[7037,7039],[7227,7231],[7294,7295],[8228,8228],[8252,8253],[8263,8265],[11513,11515],[11822,11822],[11836,11836],[11841,11841],[11852,11852],[11854,11855],[11859,11860],[12289,12290],[42238,42239],[42509,42511],[42739,42743],[43126,43127],[43214,43215],[43311,43311],[43463,43465],[43613,43615],[43743,43743],[43760,43761],[44011,44011],[65042,65042],[65045,65046],[65104,65106],[65108,65111],[65281,65281],[65292,65292],[65294,65294],[65306,65307],[65311,65311],[65377,65377],[65380,65380],[66463,66463],[66512,66512],[67671,67671],[67871,67871],[68182,68183],[68336,68341],[68410,68415],[68505,68508],[69461,69465],[69510,69513],[69703,69709],[69822,69825],[69953,69955],[70085,70086],[70093,70093],[70110,70111],[70200,70204],[70313,70313],[70612,70613],[70731,70733],[70746,70747],[71106,71109],[71113,71127],[71233,71234],[71484,71486],[72004,72004],[72006,72006],[72258,72259],[72347,72348],[72353,72354],[72769,72771],[72817,72817],[73463,73464],[73539,73540],[74864,74868],[92782,92783],[92917,92917],[92983,92985],[92996,92996],[93550,93551],[93847,93848],[113823,113823],[121479,121482]]\",\n  \"UIdeo\": \"[[13312,19903],[19968,40959],[64014,64015],[64017,64017],[64019,64020],[64031,64031],[64033,64033],[64035,64036],[64039,64041],[131072,173791],[173824,178205],[178208,183981],[183984,191456],[191472,192093],[196608,201546],[201552,210041]]\",\n  \"Upper\": \"[[65,90],[192,214],[216,222],[256,256],[258,258],[260,260],[262,262],[264,264],[266,266],[268,268],[270,270],[272,272],[274,274],[276,276],[278,278],[280,280],[282,282],[284,284],[286,286],[288,288],[290,290],[292,292],[294,294],[296,296],[298,298],[300,300],[302,302],[304,304],[306,306],[308,308],[310,310],[313,313],[315,315],[317,317],[319,319],[321,321],[323,323],[325,325],[327,327],[330,330],[332,332],[334,334],[336,336],[338,338],[340,340],[342,342],[344,344],[346,346],[348,348],[350,350],[352,352],[354,354],[356,356],[358,358],[360,360],[362,362],[364,364],[366,366],[368,368],[370,370],[372,372],[374,374],[376,377],[379,379],[381,381],[385,386],[388,388],[390,391],[393,395],[398,401],[403,404],[406,408],[412,413],[415,416],[418,418],[420,420],[422,423],[425,425],[428,428],[430,431],[433,435],[437,437],[439,440],[444,444],[452,452],[455,455],[458,458],[461,461],[463,463],[465,465],[467,467],[469,469],[471,471],[473,473],[475,475],[478,478],[480,480],[482,482],[484,484],[486,486],[488,488],[490,490],[492,492],[494,494],[497,497],[500,500],[502,504],[506,506],[508,508],[510,510],[512,512],[514,514],[516,516],[518,518],[520,520],[522,522],[524,524],[526,526],[528,528],[530,530],[532,532],[534,534],[536,536],[538,538],[540,540],[542,542],[544,544],[546,546],[548,548],[550,550],[552,552],[554,554],[556,556],[558,558],[560,560],[562,562],[570,571],[573,574],[577,577],[579,582],[584,584],[586,586],[588,588],[590,590],[880,880],[882,882],[886,886],[895,895],[902,902],[904,906],[908,908],[910,911],[913,929],[931,939],[975,975],[978,980],[984,984],[986,986],[988,988],[990,990],[992,992],[994,994],[996,996],[998,998],[1000,1000],[1002,1002],[1004,1004],[1006,1006],[1012,1012],[1015,1015],[1017,1018],[1021,1071],[1120,1120],[1122,1122],[1124,1124],[1126,1126],[1128,1128],[1130,1130],[1132,1132],[1134,1134],[1136,1136],[1138,1138],[1140,1140],[1142,1142],[1144,1144],[1146,1146],[1148,1148],[1150,1150],[1152,1152],[1162,1162],[1164,1164],[1166,1166],[1168,1168],[1170,1170],[1172,1172],[1174,1174],[1176,1176],[1178,1178],[1180,1180],[1182,1182],[1184,1184],[1186,1186],[1188,1188],[1190,1190],[1192,1192],[1194,1194],[1196,1196],[1198,1198],[1200,1200],[1202,1202],[1204,1204],[1206,1206],[1208,1208],[1210,1210],[1212,1212],[1214,1214],[1216,1217],[1219,1219],[1221,1221],[1223,1223],[1225,1225],[1227,1227],[1229,1229],[1232,1232],[1234,1234],[1236,1236],[1238,1238],[1240,1240],[1242,1242],[1244,1244],[1246,1246],[1248,1248],[1250,1250],[1252,1252],[1254,1254],[1256,1256],[1258,1258],[1260,1260],[1262,1262],[1264,1264],[1266,1266],[1268,1268],[1270,1270],[1272,1272],[1274,1274],[1276,1276],[1278,1278],[1280,1280],[1282,1282],[1284,1284],[1286,1286],[1288,1288],[1290,1290],[1292,1292],[1294,1294],[1296,1296],[1298,1298],[1300,1300],[1302,1302],[1304,1304],[1306,1306],[1308,1308],[1310,1310],[1312,1312],[1314,1314],[1316,1316],[1318,1318],[1320,1320],[1322,1322],[1324,1324],[1326,1326],[1329,1366],[4256,4293],[4295,4295],[4301,4301],[5024,5109],[7305,7305],[7312,7354],[7357,7359],[7680,7680],[7682,7682],[7684,7684],[7686,7686],[7688,7688],[7690,7690],[7692,7692],[7694,7694],[7696,7696],[7698,7698],[7700,7700],[7702,7702],[7704,7704],[7706,7706],[7708,7708],[7710,7710],[7712,7712],[7714,7714],[7716,7716],[7718,7718],[7720,7720],[7722,7722],[7724,7724],[7726,7726],[7728,7728],[7730,7730],[7732,7732],[7734,7734],[7736,7736],[7738,7738],[7740,7740],[7742,7742],[7744,7744],[7746,7746],[7748,7748],[7750,7750],[7752,7752],[7754,7754],[7756,7756],[7758,7758],[7760,7760],[7762,7762],[7764,7764],[7766,7766],[7768,7768],[7770,7770],[7772,7772],[7774,7774],[7776,7776],[7778,7778],[7780,7780],[7782,7782],[7784,7784],[7786,7786],[7788,7788],[7790,7790],[7792,7792],[7794,7794],[7796,7796],[7798,7798],[7800,7800],[7802,7802],[7804,7804],[7806,7806],[7808,7808],[7810,7810],[7812,7812],[7814,7814],[7816,7816],[7818,7818],[7820,7820],[7822,7822],[7824,7824],[7826,7826],[7828,7828],[7838,7838],[7840,7840],[7842,7842],[7844,7844],[7846,7846],[7848,7848],[7850,7850],[7852,7852],[7854,7854],[7856,7856],[7858,7858],[7860,7860],[7862,7862],[7864,7864],[7866,7866],[7868,7868],[7870,7870],[7872,7872],[7874,7874],[7876,7876],[7878,7878],[7880,7880],[7882,7882],[7884,7884],[7886,7886],[7888,7888],[7890,7890],[7892,7892],[7894,7894],[7896,7896],[7898,7898],[7900,7900],[7902,7902],[7904,7904],[7906,7906],[7908,7908],[7910,7910],[7912,7912],[7914,7914],[7916,7916],[7918,7918],[7920,7920],[7922,7922],[7924,7924],[7926,7926],[7928,7928],[7930,7930],[7932,7932],[7934,7934],[7944,7951],[7960,7965],[7976,7983],[7992,7999],[8008,8013],[8025,8025],[8027,8027],[8029,8029],[8031,8031],[8040,8047],[8120,8123],[8136,8139],[8152,8155],[8168,8172],[8184,8187],[8450,8450],[8455,8455],[8459,8461],[8464,8466],[8469,8469],[8473,8477],[8484,8484],[8486,8486],[8488,8488],[8490,8493],[8496,8499],[8510,8511],[8517,8517],[8544,8559],[8579,8579],[9398,9423],[11264,11311],[11360,11360],[11362,11364],[11367,11367],[11369,11369],[11371,11371],[11373,11376],[11378,11378],[11381,11381],[11390,11392],[11394,11394],[11396,11396],[11398,11398],[11400,11400],[11402,11402],[11404,11404],[11406,11406],[11408,11408],[11410,11410],[11412,11412],[11414,11414],[11416,11416],[11418,11418],[11420,11420],[11422,11422],[11424,11424],[11426,11426],[11428,11428],[11430,11430],[11432,11432],[11434,11434],[11436,11436],[11438,11438],[11440,11440],[11442,11442],[11444,11444],[11446,11446],[11448,11448],[11450,11450],[11452,11452],[11454,11454],[11456,11456],[11458,11458],[11460,11460],[11462,11462],[11464,11464],[11466,11466],[11468,11468],[11470,11470],[11472,11472],[11474,11474],[11476,11476],[11478,11478],[11480,11480],[11482,11482],[11484,11484],[11486,11486],[11488,11488],[11490,11490],[11499,11499],[11501,11501],[11506,11506],[42560,42560],[42562,42562],[42564,42564],[42566,42566],[42568,42568],[42570,42570],[42572,42572],[42574,42574],[42576,42576],[42578,42578],[42580,42580],[42582,42582],[42584,42584],[42586,42586],[42588,42588],[42590,42590],[42592,42592],[42594,42594],[42596,42596],[42598,42598],[42600,42600],[42602,42602],[42604,42604],[42624,42624],[42626,42626],[42628,42628],[42630,42630],[42632,42632],[42634,42634],[42636,42636],[42638,42638],[42640,42640],[42642,42642],[42644,42644],[42646,42646],[42648,42648],[42650,42650],[42786,42786],[42788,42788],[42790,42790],[42792,42792],[42794,42794],[42796,42796],[42798,42798],[42802,42802],[42804,42804],[42806,42806],[42808,42808],[42810,42810],[42812,42812],[42814,42814],[42816,42816],[42818,42818],[42820,42820],[42822,42822],[42824,42824],[42826,42826],[42828,42828],[42830,42830],[42832,42832],[42834,42834],[42836,42836],[42838,42838],[42840,42840],[42842,42842],[42844,42844],[42846,42846],[42848,42848],[42850,42850],[42852,42852],[42854,42854],[42856,42856],[42858,42858],[42860,42860],[42862,42862],[42873,42873],[42875,42875],[42877,42878],[42880,42880],[42882,42882],[42884,42884],[42886,42886],[42891,42891],[42893,42893],[42896,42896],[42898,42898],[42902,42902],[42904,42904],[42906,42906],[42908,42908],[42910,42910],[42912,42912],[42914,42914],[42916,42916],[42918,42918],[42920,42920],[42922,42926],[42928,42932],[42934,42934],[42936,42936],[42938,42938],[42940,42940],[42942,42942],[42944,42944],[42946,42946],[42948,42951],[42953,42953],[42955,42956],[42958,42958],[42960,42960],[42962,42962],[42964,42964],[42966,42966],[42968,42968],[42970,42970],[42972,42972],[42997,42997],[65313,65338],[66560,66599],[66736,66771],[66928,66938],[66940,66954],[66956,66962],[66964,66965],[68736,68786],[68944,68965],[71840,71871],[93760,93791],[93856,93880],[119808,119833],[119860,119885],[119912,119937],[119964,119964],[119966,119967],[119970,119970],[119973,119974],[119977,119980],[119982,119989],[120016,120041],[120068,120069],[120071,120074],[120077,120084],[120086,120092],[120120,120121],[120123,120126],[120128,120132],[120134,120134],[120138,120144],[120172,120197],[120224,120249],[120276,120301],[120328,120353],[120380,120405],[120432,120457],[120488,120512],[120546,120570],[120604,120628],[120662,120686],[120720,120744],[120778,120778],[125184,125217],[127280,127305],[127312,127337],[127344,127369]]\",\n  \"VS\": \"[[6155,6157],[6159,6159],[65024,65039],[917760,917999]]\",\n  \"WSpace\": \"[[9,13],[32,32],[133,133],[160,160],[5760,5760],[8192,8202],[8232,8233],[8239,8239],[8287,8287],[12288,12288]]\",\n  \"XIDC\": \"[[48,57],[65,90],[95,95],[97,122],[170,170],[181,181],[183,183],[186,186],[192,214],[216,246],[248,705],[710,721],[736,740],[748,748],[750,750],[768,884],[886,887],[891,893],[895,895],[902,906],[908,908],[910,929],[931,1013],[1015,1153],[1155,1159],[1162,1327],[1329,1366],[1369,1369],[1376,1416],[1425,1469],[1471,1471],[1473,1474],[1476,1477],[1479,1479],[1488,1514],[1519,1522],[1552,1562],[1568,1641],[1646,1747],[1749,1756],[1759,1768],[1770,1788],[1791,1791],[1808,1866],[1869,1969],[1984,2037],[2042,2042],[2045,2045],[2048,2093],[2112,2139],[2144,2154],[2160,2183],[2185,2191],[2199,2273],[2275,2403],[2406,2415],[2417,2435],[2437,2444],[2447,2448],[2451,2472],[2474,2480],[2482,2482],[2486,2489],[2492,2500],[2503,2504],[2507,2510],[2519,2519],[2524,2525],[2527,2531],[2534,2545],[2556,2556],[2558,2558],[2561,2563],[2565,2570],[2575,2576],[2579,2600],[2602,2608],[2610,2611],[2613,2614],[2616,2617],[2620,2620],[2622,2626],[2631,2632],[2635,2637],[2641,2641],[2649,2652],[2654,2654],[2662,2677],[2689,2691],[2693,2701],[2703,2705],[2707,2728],[2730,2736],[2738,2739],[2741,2745],[2748,2757],[2759,2761],[2763,2765],[2768,2768],[2784,2787],[2790,2799],[2809,2815],[2817,2819],[2821,2828],[2831,2832],[2835,2856],[2858,2864],[2866,2867],[2869,2873],[2876,2884],[2887,2888],[2891,2893],[2901,2903],[2908,2909],[2911,2915],[2918,2927],[2929,2929],[2946,2947],[2949,2954],[2958,2960],[2962,2965],[2969,2970],[2972,2972],[2974,2975],[2979,2980],[2984,2986],[2990,3001],[3006,3010],[3014,3016],[3018,3021],[3024,3024],[3031,3031],[3046,3055],[3072,3084],[3086,3088],[3090,3112],[3114,3129],[3132,3140],[3142,3144],[3146,3149],[3157,3158],[3160,3162],[3164,3165],[3168,3171],[3174,3183],[3200,3203],[3205,3212],[3214,3216],[3218,3240],[3242,3251],[3253,3257],[3260,3268],[3270,3272],[3274,3277],[3285,3286],[3292,3294],[3296,3299],[3302,3311],[3313,3315],[3328,3340],[3342,3344],[3346,3396],[3398,3400],[3402,3406],[3412,3415],[3423,3427],[3430,3439],[3450,3455],[3457,3459],[3461,3478],[3482,3505],[3507,3515],[3517,3517],[3520,3526],[3530,3530],[3535,3540],[3542,3542],[3544,3551],[3558,3567],[3570,3571],[3585,3642],[3648,3662],[3664,3673],[3713,3714],[3716,3716],[3718,3722],[3724,3747],[3749,3749],[3751,3773],[3776,3780],[3782,3782],[3784,3790],[3792,3801],[3804,3807],[3840,3840],[3864,3865],[3872,3881],[3893,3893],[3895,3895],[3897,3897],[3902,3911],[3913,3948],[3953,3972],[3974,3991],[3993,4028],[4038,4038],[4096,4169],[4176,4253],[4256,4293],[4295,4295],[4301,4301],[4304,4346],[4348,4680],[4682,4685],[4688,4694],[4696,4696],[4698,4701],[4704,4744],[4746,4749],[4752,4784],[4786,4789],[4792,4798],[4800,4800],[4802,4805],[4808,4822],[4824,4880],[4882,4885],[4888,4954],[4957,4959],[4969,4977],[4992,5007],[5024,5109],[5112,5117],[5121,5740],[5743,5759],[5761,5786],[5792,5866],[5870,5880],[5888,5909],[5919,5940],[5952,5971],[5984,5996],[5998,6000],[6002,6003],[6016,6099],[6103,6103],[6108,6109],[6112,6121],[6155,6157],[6159,6169],[6176,6264],[6272,6314],[6320,6389],[6400,6430],[6432,6443],[6448,6459],[6470,6509],[6512,6516],[6528,6571],[6576,6601],[6608,6618],[6656,6683],[6688,6750],[6752,6780],[6783,6793],[6800,6809],[6823,6823],[6832,6845],[6847,6877],[6880,6891],[6912,6988],[6992,7001],[7019,7027],[7040,7155],[7168,7223],[7232,7241],[7245,7293],[7296,7306],[7312,7354],[7357,7359],[7376,7378],[7380,7418],[7424,7957],[7960,7965],[7968,8005],[8008,8013],[8016,8023],[8025,8025],[8027,8027],[8029,8029],[8031,8061],[8064,8116],[8118,8124],[8126,8126],[8130,8132],[8134,8140],[8144,8147],[8150,8155],[8160,8172],[8178,8180],[8182,8188],[8204,8205],[8255,8256],[8276,8276],[8305,8305],[8319,8319],[8336,8348],[8400,8412],[8417,8417],[8421,8432],[8450,8450],[8455,8455],[8458,8467],[8469,8469],[8472,8477],[8484,8484],[8486,8486],[8488,8488],[8490,8505],[8508,8511],[8517,8521],[8526,8526],[8544,8584],[11264,11492],[11499,11507],[11520,11557],[11559,11559],[11565,11565],[11568,11623],[11631,11631],[11647,11670],[11680,11686],[11688,11694],[11696,11702],[11704,11710],[11712,11718],[11720,11726],[11728,11734],[11736,11742],[11744,11775],[12293,12295],[12321,12335],[12337,12341],[12344,12348],[12353,12438],[12441,12442],[12445,12447],[12449,12543],[12549,12591],[12593,12686],[12704,12735],[12784,12799],[13312,19903],[19968,42124],[42192,42237],[42240,42508],[42512,42539],[42560,42607],[42612,42621],[42623,42737],[42775,42783],[42786,42888],[42891,42972],[42993,43047],[43052,43052],[43072,43123],[43136,43205],[43216,43225],[43232,43255],[43259,43259],[43261,43309],[43312,43347],[43360,43388],[43392,43456],[43471,43481],[43488,43518],[43520,43574],[43584,43597],[43600,43609],[43616,43638],[43642,43714],[43739,43741],[43744,43759],[43762,43766],[43777,43782],[43785,43790],[43793,43798],[43808,43814],[43816,43822],[43824,43866],[43868,43881],[43888,44010],[44012,44013],[44016,44025],[44032,55203],[55216,55238],[55243,55291],[63744,64109],[64112,64217],[64256,64262],[64275,64279],[64285,64296],[64298,64310],[64312,64316],[64318,64318],[64320,64321],[64323,64324],[64326,64433],[64467,64605],[64612,64829],[64848,64911],[64914,64967],[65008,65017],[65024,65039],[65056,65071],[65075,65076],[65101,65103],[65137,65137],[65139,65139],[65143,65143],[65145,65145],[65147,65147],[65149,65149],[65151,65276],[65296,65305],[65313,65338],[65343,65343],[65345,65370],[65381,65470],[65474,65479],[65482,65487],[65490,65495],[65498,65500],[65536,65547],[65549,65574],[65576,65594],[65596,65597],[65599,65613],[65616,65629],[65664,65786],[65856,65908],[66045,66045],[66176,66204],[66208,66256],[66272,66272],[66304,66335],[66349,66378],[66384,66426],[66432,66461],[66464,66499],[66504,66511],[66513,66517],[66560,66717],[66720,66729],[66736,66771],[66776,66811],[66816,66855],[66864,66915],[66928,66938],[66940,66954],[66956,66962],[66964,66965],[66967,66977],[66979,66993],[66995,67001],[67003,67004],[67008,67059],[67072,67382],[67392,67413],[67424,67431],[67456,67461],[67463,67504],[67506,67514],[67584,67589],[67592,67592],[67594,67637],[67639,67640],[67644,67644],[67647,67669],[67680,67702],[67712,67742],[67808,67826],[67828,67829],[67840,67861],[67872,67897],[67904,67929],[67968,68023],[68030,68031],[68096,68099],[68101,68102],[68108,68115],[68117,68119],[68121,68149],[68152,68154],[68159,68159],[68192,68220],[68224,68252],[68288,68295],[68297,68326],[68352,68405],[68416,68437],[68448,68466],[68480,68497],[68608,68680],[68736,68786],[68800,68850],[68864,68903],[68912,68921],[68928,68965],[68969,68973],[68975,68997],[69248,69289],[69291,69292],[69296,69297],[69314,69319],[69370,69404],[69415,69415],[69424,69456],[69488,69509],[69552,69572],[69600,69622],[69632,69702],[69734,69749],[69759,69818],[69826,69826],[69840,69864],[69872,69881],[69888,69940],[69942,69951],[69956,69959],[69968,70003],[70006,70006],[70016,70084],[70089,70092],[70094,70106],[70108,70108],[70144,70161],[70163,70199],[70206,70209],[70272,70278],[70280,70280],[70282,70285],[70287,70301],[70303,70312],[70320,70378],[70384,70393],[70400,70403],[70405,70412],[70415,70416],[70419,70440],[70442,70448],[70450,70451],[70453,70457],[70459,70468],[70471,70472],[70475,70477],[70480,70480],[70487,70487],[70493,70499],[70502,70508],[70512,70516],[70528,70537],[70539,70539],[70542,70542],[70544,70581],[70583,70592],[70594,70594],[70597,70597],[70599,70602],[70604,70611],[70625,70626],[70656,70730],[70736,70745],[70750,70753],[70784,70853],[70855,70855],[70864,70873],[71040,71093],[71096,71104],[71128,71133],[71168,71232],[71236,71236],[71248,71257],[71296,71352],[71360,71369],[71376,71395],[71424,71450],[71453,71467],[71472,71481],[71488,71494],[71680,71738],[71840,71913],[71935,71942],[71945,71945],[71948,71955],[71957,71958],[71960,71989],[71991,71992],[71995,72003],[72016,72025],[72096,72103],[72106,72151],[72154,72161],[72163,72164],[72192,72254],[72263,72263],[72272,72345],[72349,72349],[72368,72440],[72544,72551],[72640,72672],[72688,72697],[72704,72712],[72714,72758],[72760,72768],[72784,72793],[72818,72847],[72850,72871],[72873,72886],[72960,72966],[72968,72969],[72971,73014],[73018,73018],[73020,73021],[73023,73031],[73040,73049],[73056,73061],[73063,73064],[73066,73102],[73104,73105],[73107,73112],[73120,73129],[73136,73179],[73184,73193],[73440,73462],[73472,73488],[73490,73530],[73534,73538],[73552,73562],[73648,73648],[73728,74649],[74752,74862],[74880,75075],[77712,77808],[77824,78895],[78912,78933],[78944,82938],[82944,83526],[90368,90425],[92160,92728],[92736,92766],[92768,92777],[92784,92862],[92864,92873],[92880,92909],[92912,92916],[92928,92982],[92992,92995],[93008,93017],[93027,93047],[93053,93071],[93504,93548],[93552,93561],[93760,93823],[93856,93880],[93883,93907],[93952,94026],[94031,94087],[94095,94111],[94176,94177],[94179,94180],[94192,94198],[94208,101589],[101631,101662],[101760,101874],[110576,110579],[110581,110587],[110589,110590],[110592,110882],[110898,110898],[110928,110930],[110933,110933],[110948,110951],[110960,111355],[113664,113770],[113776,113788],[113792,113800],[113808,113817],[113821,113822],[118000,118009],[118528,118573],[118576,118598],[119141,119145],[119149,119154],[119163,119170],[119173,119179],[119210,119213],[119362,119364],[119808,119892],[119894,119964],[119966,119967],[119970,119970],[119973,119974],[119977,119980],[119982,119993],[119995,119995],[119997,120003],[120005,120069],[120071,120074],[120077,120084],[120086,120092],[120094,120121],[120123,120126],[120128,120132],[120134,120134],[120138,120144],[120146,120485],[120488,120512],[120514,120538],[120540,120570],[120572,120596],[120598,120628],[120630,120654],[120656,120686],[120688,120712],[120714,120744],[120746,120770],[120772,120779],[120782,120831],[121344,121398],[121403,121452],[121461,121461],[121476,121476],[121499,121503],[121505,121519],[122624,122654],[122661,122666],[122880,122886],[122888,122904],[122907,122913],[122915,122916],[122918,122922],[122928,122989],[123023,123023],[123136,123180],[123184,123197],[123200,123209],[123214,123214],[123536,123566],[123584,123641],[124112,124153],[124368,124410],[124608,124638],[124640,124661],[124670,124671],[124896,124902],[124904,124907],[124909,124910],[124912,124926],[124928,125124],[125136,125142],[125184,125259],[125264,125273],[126464,126467],[126469,126495],[126497,126498],[126500,126500],[126503,126503],[126505,126514],[126516,126519],[126521,126521],[126523,126523],[126530,126530],[126535,126535],[126537,126537],[126539,126539],[126541,126543],[126545,126546],[126548,126548],[126551,126551],[126553,126553],[126555,126555],[126557,126557],[126559,126559],[126561,126562],[126564,126564],[126567,126570],[126572,126578],[126580,126583],[126585,126588],[126590,126590],[126592,126601],[126603,126619],[126625,126627],[126629,126633],[126635,126651],[130032,130041],[131072,173791],[173824,178205],[178208,183981],[183984,191456],[191472,192093],[194560,195101],[196608,201546],[201552,210041],[917760,917999]]\",\n  \"XIDS\": \"[[65,90],[97,122],[170,170],[181,181],[186,186],[192,214],[216,246],[248,705],[710,721],[736,740],[748,748],[750,750],[880,884],[886,887],[891,893],[895,895],[902,902],[904,906],[908,908],[910,929],[931,1013],[1015,1153],[1162,1327],[1329,1366],[1369,1369],[1376,1416],[1488,1514],[1519,1522],[1568,1610],[1646,1647],[1649,1747],[1749,1749],[1765,1766],[1774,1775],[1786,1788],[1791,1791],[1808,1808],[1810,1839],[1869,1957],[1969,1969],[1994,2026],[2036,2037],[2042,2042],[2048,2069],[2074,2074],[2084,2084],[2088,2088],[2112,2136],[2144,2154],[2160,2183],[2185,2191],[2208,2249],[2308,2361],[2365,2365],[2384,2384],[2392,2401],[2417,2432],[2437,2444],[2447,2448],[2451,2472],[2474,2480],[2482,2482],[2486,2489],[2493,2493],[2510,2510],[2524,2525],[2527,2529],[2544,2545],[2556,2556],[2565,2570],[2575,2576],[2579,2600],[2602,2608],[2610,2611],[2613,2614],[2616,2617],[2649,2652],[2654,2654],[2674,2676],[2693,2701],[2703,2705],[2707,2728],[2730,2736],[2738,2739],[2741,2745],[2749,2749],[2768,2768],[2784,2785],[2809,2809],[2821,2828],[2831,2832],[2835,2856],[2858,2864],[2866,2867],[2869,2873],[2877,2877],[2908,2909],[2911,2913],[2929,2929],[2947,2947],[2949,2954],[2958,2960],[2962,2965],[2969,2970],[2972,2972],[2974,2975],[2979,2980],[2984,2986],[2990,3001],[3024,3024],[3077,3084],[3086,3088],[3090,3112],[3114,3129],[3133,3133],[3160,3162],[3164,3165],[3168,3169],[3200,3200],[3205,3212],[3214,3216],[3218,3240],[3242,3251],[3253,3257],[3261,3261],[3292,3294],[3296,3297],[3313,3314],[3332,3340],[3342,3344],[3346,3386],[3389,3389],[3406,3406],[3412,3414],[3423,3425],[3450,3455],[3461,3478],[3482,3505],[3507,3515],[3517,3517],[3520,3526],[3585,3632],[3634,3634],[3648,3654],[3713,3714],[3716,3716],[3718,3722],[3724,3747],[3749,3749],[3751,3760],[3762,3762],[3773,3773],[3776,3780],[3782,3782],[3804,3807],[3840,3840],[3904,3911],[3913,3948],[3976,3980],[4096,4138],[4159,4159],[4176,4181],[4186,4189],[4193,4193],[4197,4198],[4206,4208],[4213,4225],[4238,4238],[4256,4293],[4295,4295],[4301,4301],[4304,4346],[4348,4680],[4682,4685],[4688,4694],[4696,4696],[4698,4701],[4704,4744],[4746,4749],[4752,4784],[4786,4789],[4792,4798],[4800,4800],[4802,4805],[4808,4822],[4824,4880],[4882,4885],[4888,4954],[4992,5007],[5024,5109],[5112,5117],[5121,5740],[5743,5759],[5761,5786],[5792,5866],[5870,5880],[5888,5905],[5919,5937],[5952,5969],[5984,5996],[5998,6000],[6016,6067],[6103,6103],[6108,6108],[6176,6264],[6272,6312],[6314,6314],[6320,6389],[6400,6430],[6480,6509],[6512,6516],[6528,6571],[6576,6601],[6656,6678],[6688,6740],[6823,6823],[6917,6963],[6981,6988],[7043,7072],[7086,7087],[7098,7141],[7168,7203],[7245,7247],[7258,7293],[7296,7306],[7312,7354],[7357,7359],[7401,7404],[7406,7411],[7413,7414],[7418,7418],[7424,7615],[7680,7957],[7960,7965],[7968,8005],[8008,8013],[8016,8023],[8025,8025],[8027,8027],[8029,8029],[8031,8061],[8064,8116],[8118,8124],[8126,8126],[8130,8132],[8134,8140],[8144,8147],[8150,8155],[8160,8172],[8178,8180],[8182,8188],[8305,8305],[8319,8319],[8336,8348],[8450,8450],[8455,8455],[8458,8467],[8469,8469],[8472,8477],[8484,8484],[8486,8486],[8488,8488],[8490,8505],[8508,8511],[8517,8521],[8526,8526],[8544,8584],[11264,11492],[11499,11502],[11506,11507],[11520,11557],[11559,11559],[11565,11565],[11568,11623],[11631,11631],[11648,11670],[11680,11686],[11688,11694],[11696,11702],[11704,11710],[11712,11718],[11720,11726],[11728,11734],[11736,11742],[12293,12295],[12321,12329],[12337,12341],[12344,12348],[12353,12438],[12445,12447],[12449,12538],[12540,12543],[12549,12591],[12593,12686],[12704,12735],[12784,12799],[13312,19903],[19968,42124],[42192,42237],[42240,42508],[42512,42527],[42538,42539],[42560,42606],[42623,42653],[42656,42735],[42775,42783],[42786,42888],[42891,42972],[42993,43009],[43011,43013],[43015,43018],[43020,43042],[43072,43123],[43138,43187],[43250,43255],[43259,43259],[43261,43262],[43274,43301],[43312,43334],[43360,43388],[43396,43442],[43471,43471],[43488,43492],[43494,43503],[43514,43518],[43520,43560],[43584,43586],[43588,43595],[43616,43638],[43642,43642],[43646,43695],[43697,43697],[43701,43702],[43705,43709],[43712,43712],[43714,43714],[43739,43741],[43744,43754],[43762,43764],[43777,43782],[43785,43790],[43793,43798],[43808,43814],[43816,43822],[43824,43866],[43868,43881],[43888,44002],[44032,55203],[55216,55238],[55243,55291],[63744,64109],[64112,64217],[64256,64262],[64275,64279],[64285,64285],[64287,64296],[64298,64310],[64312,64316],[64318,64318],[64320,64321],[64323,64324],[64326,64433],[64467,64605],[64612,64829],[64848,64911],[64914,64967],[65008,65017],[65137,65137],[65139,65139],[65143,65143],[65145,65145],[65147,65147],[65149,65149],[65151,65276],[65313,65338],[65345,65370],[65382,65437],[65440,65470],[65474,65479],[65482,65487],[65490,65495],[65498,65500],[65536,65547],[65549,65574],[65576,65594],[65596,65597],[65599,65613],[65616,65629],[65664,65786],[65856,65908],[66176,66204],[66208,66256],[66304,66335],[66349,66378],[66384,66421],[66432,66461],[66464,66499],[66504,66511],[66513,66517],[66560,66717],[66736,66771],[66776,66811],[66816,66855],[66864,66915],[66928,66938],[66940,66954],[66956,66962],[66964,66965],[66967,66977],[66979,66993],[66995,67001],[67003,67004],[67008,67059],[67072,67382],[67392,67413],[67424,67431],[67456,67461],[67463,67504],[67506,67514],[67584,67589],[67592,67592],[67594,67637],[67639,67640],[67644,67644],[67647,67669],[67680,67702],[67712,67742],[67808,67826],[67828,67829],[67840,67861],[67872,67897],[67904,67929],[67968,68023],[68030,68031],[68096,68096],[68112,68115],[68117,68119],[68121,68149],[68192,68220],[68224,68252],[68288,68295],[68297,68324],[68352,68405],[68416,68437],[68448,68466],[68480,68497],[68608,68680],[68736,68786],[68800,68850],[68864,68899],[68938,68965],[68975,68997],[69248,69289],[69296,69297],[69314,69319],[69376,69404],[69415,69415],[69424,69445],[69488,69505],[69552,69572],[69600,69622],[69635,69687],[69745,69746],[69749,69749],[69763,69807],[69840,69864],[69891,69926],[69956,69956],[69959,69959],[69968,70002],[70006,70006],[70019,70066],[70081,70084],[70106,70106],[70108,70108],[70144,70161],[70163,70187],[70207,70208],[70272,70278],[70280,70280],[70282,70285],[70287,70301],[70303,70312],[70320,70366],[70405,70412],[70415,70416],[70419,70440],[70442,70448],[70450,70451],[70453,70457],[70461,70461],[70480,70480],[70493,70497],[70528,70537],[70539,70539],[70542,70542],[70544,70581],[70583,70583],[70609,70609],[70611,70611],[70656,70708],[70727,70730],[70751,70753],[70784,70831],[70852,70853],[70855,70855],[71040,71086],[71128,71131],[71168,71215],[71236,71236],[71296,71338],[71352,71352],[71424,71450],[71488,71494],[71680,71723],[71840,71903],[71935,71942],[71945,71945],[71948,71955],[71957,71958],[71960,71983],[71999,71999],[72001,72001],[72096,72103],[72106,72144],[72161,72161],[72163,72163],[72192,72192],[72203,72242],[72250,72250],[72272,72272],[72284,72329],[72349,72349],[72368,72440],[72640,72672],[72704,72712],[72714,72750],[72768,72768],[72818,72847],[72960,72966],[72968,72969],[72971,73008],[73030,73030],[73056,73061],[73063,73064],[73066,73097],[73112,73112],[73136,73179],[73440,73458],[73474,73474],[73476,73488],[73490,73523],[73648,73648],[73728,74649],[74752,74862],[74880,75075],[77712,77808],[77824,78895],[78913,78918],[78944,82938],[82944,83526],[90368,90397],[92160,92728],[92736,92766],[92784,92862],[92880,92909],[92928,92975],[92992,92995],[93027,93047],[93053,93071],[93504,93548],[93760,93823],[93856,93880],[93883,93907],[93952,94026],[94032,94032],[94099,94111],[94176,94177],[94179,94179],[94194,94198],[94208,101589],[101631,101662],[101760,101874],[110576,110579],[110581,110587],[110589,110590],[110592,110882],[110898,110898],[110928,110930],[110933,110933],[110948,110951],[110960,111355],[113664,113770],[113776,113788],[113792,113800],[113808,113817],[119808,119892],[119894,119964],[119966,119967],[119970,119970],[119973,119974],[119977,119980],[119982,119993],[119995,119995],[119997,120003],[120005,120069],[120071,120074],[120077,120084],[120086,120092],[120094,120121],[120123,120126],[120128,120132],[120134,120134],[120138,120144],[120146,120485],[120488,120512],[120514,120538],[120540,120570],[120572,120596],[120598,120628],[120630,120654],[120656,120686],[120688,120712],[120714,120744],[120746,120770],[120772,120779],[122624,122654],[122661,122666],[122928,122989],[123136,123180],[123191,123197],[123214,123214],[123536,123565],[123584,123627],[124112,124139],[124368,124397],[124400,124400],[124608,124638],[124640,124642],[124644,124645],[124647,124653],[124656,124660],[124670,124671],[124896,124902],[124904,124907],[124909,124910],[124912,124926],[124928,125124],[125184,125251],[125259,125259],[126464,126467],[126469,126495],[126497,126498],[126500,126500],[126503,126503],[126505,126514],[126516,126519],[126521,126521],[126523,126523],[126530,126530],[126535,126535],[126537,126537],[126539,126539],[126541,126543],[126545,126546],[126548,126548],[126551,126551],[126553,126553],[126555,126555],[126557,126557],[126559,126559],[126561,126562],[126564,126564],[126567,126570],[126572,126578],[126580,126583],[126585,126588],[126590,126590],[126592,126601],[126603,126619],[126625,126627],[126629,126633],[126635,126651],[131072,173791],[173824,178205],[178208,183981],[183984,191456],[191472,192093],[194560,195101],[196608,201546],[201552,210041]]\",\n  \"Z\": \"[[32,32],[160,160],[5760,5760],[8192,8202],[8232,8233],[8239,8239],[8287,8287],[12288,12288]]\",\n  \"Zl\": \"[[8232,8232]]\",\n  \"Zp\": \"[[8233,8233]]\",\n  \"Zs\": \"[[32,32],[160,160],[5760,5760],[8192,8202],[8239,8239],[8287,8287],[12288,12288]]\",\n  \"sc=Adlm\": \"[[125184,125259],[125264,125273],[125278,125279]]\",\n  \"sc=Aghb\": \"[[66864,66915],[66927,66927]]\",\n  \"sc=Ahom\": \"[[71424,71450],[71453,71467],[71472,71494]]\",\n  \"sc=Arab\": \"[[1536,1540],[1542,1547],[1549,1562],[1564,1566],[1568,1599],[1601,1610],[1622,1647],[1649,1756],[1758,1791],[1872,1919],[2160,2193],[2199,2273],[2275,2303],[64336,64829],[64832,64975],[65008,65023],[65136,65140],[65142,65276],[69216,69246],[69314,69319],[69328,69336],[69370,69375],[126464,126467],[126469,126495],[126497,126498],[126500,126500],[126503,126503],[126505,126514],[126516,126519],[126521,126521],[126523,126523],[126530,126530],[126535,126535],[126537,126537],[126539,126539],[126541,126543],[126545,126546],[126548,126548],[126551,126551],[126553,126553],[126555,126555],[126557,126557],[126559,126559],[126561,126562],[126564,126564],[126567,126570],[126572,126578],[126580,126583],[126585,126588],[126590,126590],[126592,126601],[126603,126619],[126625,126627],[126629,126633],[126635,126651],[126704,126705]]\",\n  \"sc=Armi\": \"[[67648,67669],[67671,67679]]\",\n  \"sc=Armn\": \"[[1329,1366],[1369,1418],[1421,1423],[64275,64279]]\",\n  \"sc=Avst\": \"[[68352,68405],[68409,68415]]\",\n  \"sc=Bali\": \"[[6912,6988],[6990,7039]]\",\n  \"sc=Bamu\": \"[[42656,42743],[92160,92728]]\",\n  \"sc=Bass\": \"[[92880,92909],[92912,92917]]\",\n  \"sc=Batk\": \"[[7104,7155],[7164,7167]]\",\n  \"sc=Beng\": \"[[2432,2435],[2437,2444],[2447,2448],[2451,2472],[2474,2480],[2482,2482],[2486,2489],[2492,2500],[2503,2504],[2507,2510],[2519,2519],[2524,2525],[2527,2531],[2534,2558]]\",\n  \"sc=Berf\": \"[[93856,93880],[93883,93907]]\",\n  \"sc=Bhks\": \"[[72704,72712],[72714,72758],[72760,72773],[72784,72812]]\",\n  \"sc=Bopo\": \"[[746,747],[12549,12591],[12704,12735]]\",\n  \"sc=Brah\": \"[[69632,69709],[69714,69749],[69759,69759]]\",\n  \"sc=Brai\": \"[[10240,10495]]\",\n  \"sc=Bugi\": \"[[6656,6683],[6686,6687]]\",\n  \"sc=Buhd\": \"[[5952,5971]]\",\n  \"sc=Cakm\": \"[[69888,69940],[69942,69959]]\",\n  \"sc=Cans\": \"[[5120,5759],[6320,6389],[72368,72383]]\",\n  \"sc=Cari\": \"[[66208,66256]]\",\n  \"sc=Cham\": \"[[43520,43574],[43584,43597],[43600,43609],[43612,43615]]\",\n  \"sc=Cher\": \"[[5024,5109],[5112,5117],[43888,43967]]\",\n  \"sc=Chrs\": \"[[69552,69579]]\",\n  \"sc=Copt\": \"[[994,1007],[11392,11507],[11513,11519]]\",\n  \"sc=Cpmn\": \"[[77712,77810]]\",\n  \"sc=Cprt\": \"[[67584,67589],[67592,67592],[67594,67637],[67639,67640],[67644,67644],[67647,67647]]\",\n  \"sc=Cyrl\": \"[[1024,1156],[1159,1327],[7296,7306],[7467,7467],[7544,7544],[11744,11775],[42560,42655],[65070,65071],[122928,122989],[123023,123023]]\",\n  \"sc=Deva\": \"[[2304,2384],[2389,2403],[2406,2431],[43232,43263],[72448,72457]]\",\n  \"sc=Diak\": \"[[71936,71942],[71945,71945],[71948,71955],[71957,71958],[71960,71989],[71991,71992],[71995,72006],[72016,72025]]\",\n  \"sc=Dogr\": \"[[71680,71739]]\",\n  \"sc=Dsrt\": \"[[66560,66639]]\",\n  \"sc=Dupl\": \"[[113664,113770],[113776,113788],[113792,113800],[113808,113817],[113820,113823]]\",\n  \"sc=Egyp\": \"[[77824,78933],[78944,82938]]\",\n  \"sc=Elba\": \"[[66816,66855]]\",\n  \"sc=Elym\": \"[[69600,69622]]\",\n  \"sc=Ethi\": \"[[4608,4680],[4682,4685],[4688,4694],[4696,4696],[4698,4701],[4704,4744],[4746,4749],[4752,4784],[4786,4789],[4792,4798],[4800,4800],[4802,4805],[4808,4822],[4824,4880],[4882,4885],[4888,4954],[4957,4988],[4992,5017],[11648,11670],[11680,11686],[11688,11694],[11696,11702],[11704,11710],[11712,11718],[11720,11726],[11728,11734],[11736,11742],[43777,43782],[43785,43790],[43793,43798],[43808,43814],[43816,43822],[124896,124902],[124904,124907],[124909,124910],[124912,124926]]\",\n  \"sc=Gara\": \"[[68928,68965],[68969,68997],[69006,69007]]\",\n  \"sc=Geor\": \"[[4256,4293],[4295,4295],[4301,4301],[4304,4346],[4348,4351],[7312,7354],[7357,7359],[11520,11557],[11559,11559],[11565,11565]]\",\n  \"sc=Glag\": \"[[11264,11359],[122880,122886],[122888,122904],[122907,122913],[122915,122916],[122918,122922]]\",\n  \"sc=Gong\": \"[[73056,73061],[73063,73064],[73066,73102],[73104,73105],[73107,73112],[73120,73129]]\",\n  \"sc=Gonm\": \"[[72960,72966],[72968,72969],[72971,73014],[73018,73018],[73020,73021],[73023,73031],[73040,73049]]\",\n  \"sc=Goth\": \"[[66352,66378]]\",\n  \"sc=Gran\": \"[[70400,70403],[70405,70412],[70415,70416],[70419,70440],[70442,70448],[70450,70451],[70453,70457],[70460,70468],[70471,70472],[70475,70477],[70480,70480],[70487,70487],[70493,70499],[70502,70508],[70512,70516]]\",\n  \"sc=Grek\": \"[[880,883],[885,887],[890,893],[895,895],[900,900],[902,902],[904,906],[908,908],[910,929],[931,993],[1008,1023],[7462,7466],[7517,7521],[7526,7530],[7615,7615],[7936,7957],[7960,7965],[7968,8005],[8008,8013],[8016,8023],[8025,8025],[8027,8027],[8029,8029],[8031,8061],[8064,8116],[8118,8132],[8134,8147],[8150,8155],[8157,8175],[8178,8180],[8182,8190],[8486,8486],[43877,43877],[65856,65934],[65952,65952],[119296,119365]]\",\n  \"sc=Gujr\": \"[[2689,2691],[2693,2701],[2703,2705],[2707,2728],[2730,2736],[2738,2739],[2741,2745],[2748,2757],[2759,2761],[2763,2765],[2768,2768],[2784,2787],[2790,2801],[2809,2815]]\",\n  \"sc=Gukh\": \"[[90368,90425]]\",\n  \"sc=Guru\": \"[[2561,2563],[2565,2570],[2575,2576],[2579,2600],[2602,2608],[2610,2611],[2613,2614],[2616,2617],[2620,2620],[2622,2626],[2631,2632],[2635,2637],[2641,2641],[2649,2652],[2654,2654],[2662,2678]]\",\n  \"sc=Hang\": \"[[4352,4607],[12334,12335],[12593,12686],[12800,12830],[12896,12926],[43360,43388],[44032,55203],[55216,55238],[55243,55291],[65440,65470],[65474,65479],[65482,65487],[65490,65495],[65498,65500]]\",\n  \"sc=Hani\": \"[[11904,11929],[11931,12019],[12032,12245],[12293,12293],[12295,12295],[12321,12329],[12344,12347],[13312,19903],[19968,40959],[63744,64109],[64112,64217],[94178,94179],[94192,94198],[131072,173791],[173824,178205],[178208,183981],[183984,191456],[191472,192093],[194560,195101],[196608,201546],[201552,210041]]\",\n  \"sc=Hano\": \"[[5920,5940]]\",\n  \"sc=Hatr\": \"[[67808,67826],[67828,67829],[67835,67839]]\",\n  \"sc=Hebr\": \"[[1425,1479],[1488,1514],[1519,1524],[64285,64310],[64312,64316],[64318,64318],[64320,64321],[64323,64324],[64326,64335]]\",\n  \"sc=Hira\": \"[[12353,12438],[12445,12447],[110593,110879],[110898,110898],[110928,110930],[127488,127488]]\",\n  \"sc=Hluw\": \"[[82944,83526]]\",\n  \"sc=Hmng\": \"[[92928,92997],[93008,93017],[93019,93025],[93027,93047],[93053,93071]]\",\n  \"sc=Hmnp\": \"[[123136,123180],[123184,123197],[123200,123209],[123214,123215]]\",\n  \"sc=Hung\": \"[[68736,68786],[68800,68850],[68858,68863]]\",\n  \"sc=Ital\": \"[[66304,66339],[66349,66351]]\",\n  \"sc=Java\": \"[[43392,43469],[43472,43481],[43486,43487]]\",\n  \"sc=Kali\": \"[[43264,43309],[43311,43311]]\",\n  \"sc=Kana\": \"[[12449,12538],[12541,12543],[12784,12799],[13008,13054],[13056,13143],[65382,65391],[65393,65437],[110576,110579],[110581,110587],[110589,110590],[110592,110592],[110880,110882],[110933,110933],[110948,110951]]\",\n  \"sc=Kawi\": \"[[73472,73488],[73490,73530],[73534,73562]]\",\n  \"sc=Khar\": \"[[68096,68099],[68101,68102],[68108,68115],[68117,68119],[68121,68149],[68152,68154],[68159,68168],[68176,68184]]\",\n  \"sc=Khmr\": \"[[6016,6109],[6112,6121],[6128,6137],[6624,6655]]\",\n  \"sc=Khoj\": \"[[70144,70161],[70163,70209]]\",\n  \"sc=Kits\": \"[[94180,94180],[101120,101589],[101631,101631]]\",\n  \"sc=Knda\": \"[[3200,3212],[3214,3216],[3218,3240],[3242,3251],[3253,3257],[3260,3268],[3270,3272],[3274,3277],[3285,3286],[3292,3294],[3296,3299],[3302,3311],[3313,3315]]\",\n  \"sc=Krai\": \"[[93504,93561]]\",\n  \"sc=Kthi\": \"[[69760,69826],[69837,69837]]\",\n  \"sc=Lana\": \"[[6688,6750],[6752,6780],[6783,6793],[6800,6809],[6816,6829]]\",\n  \"sc=Laoo\": \"[[3713,3714],[3716,3716],[3718,3722],[3724,3747],[3749,3749],[3751,3773],[3776,3780],[3782,3782],[3784,3790],[3792,3801],[3804,3807]]\",\n  \"sc=Latn\": \"[[65,90],[97,122],[170,170],[186,186],[192,214],[216,246],[248,696],[736,740],[7424,7461],[7468,7516],[7522,7525],[7531,7543],[7545,7614],[7680,7935],[8305,8305],[8319,8319],[8336,8348],[8490,8491],[8498,8498],[8526,8526],[8544,8584],[11360,11391],[42786,42887],[42891,42972],[42993,43007],[43824,43866],[43868,43876],[43878,43881],[64256,64262],[65313,65338],[65345,65370],[67456,67461],[67463,67504],[67506,67514],[122624,122654],[122661,122666]]\",\n  \"sc=Lepc\": \"[[7168,7223],[7227,7241],[7245,7247]]\",\n  \"sc=Limb\": \"[[6400,6430],[6432,6443],[6448,6459],[6464,6464],[6468,6479]]\",\n  \"sc=Lina\": \"[[67072,67382],[67392,67413],[67424,67431]]\",\n  \"sc=Linb\": \"[[65536,65547],[65549,65574],[65576,65594],[65596,65597],[65599,65613],[65616,65629],[65664,65786]]\",\n  \"sc=Lisu\": \"[[42192,42239],[73648,73648]]\",\n  \"sc=Lyci\": \"[[66176,66204]]\",\n  \"sc=Lydi\": \"[[67872,67897],[67903,67903]]\",\n  \"sc=Mahj\": \"[[69968,70006]]\",\n  \"sc=Maka\": \"[[73440,73464]]\",\n  \"sc=Mand\": \"[[2112,2139],[2142,2142]]\",\n  \"sc=Mani\": \"[[68288,68326],[68331,68342]]\",\n  \"sc=Marc\": \"[[72816,72847],[72850,72871],[72873,72886]]\",\n  \"sc=Medf\": \"[[93760,93850]]\",\n  \"sc=Mend\": \"[[124928,125124],[125127,125142]]\",\n  \"sc=Merc\": \"[[68000,68023],[68028,68047],[68050,68095]]\",\n  \"sc=Mero\": \"[[67968,67999]]\",\n  \"sc=Mlym\": \"[[3328,3340],[3342,3344],[3346,3396],[3398,3400],[3402,3407],[3412,3427],[3430,3455]]\",\n  \"sc=Modi\": \"[[71168,71236],[71248,71257]]\",\n  \"sc=Mong\": \"[[6144,6145],[6148,6148],[6150,6169],[6176,6264],[6272,6314],[71264,71276]]\",\n  \"sc=Mroo\": \"[[92736,92766],[92768,92777],[92782,92783]]\",\n  \"sc=Mtei\": \"[[43744,43766],[43968,44013],[44016,44025]]\",\n  \"sc=Mult\": \"[[70272,70278],[70280,70280],[70282,70285],[70287,70301],[70303,70313]]\",\n  \"sc=Mymr\": \"[[4096,4255],[43488,43518],[43616,43647],[71376,71395]]\",\n  \"sc=Nagm\": \"[[124112,124153]]\",\n  \"sc=Nand\": \"[[72096,72103],[72106,72151],[72154,72164]]\",\n  \"sc=Narb\": \"[[68224,68255]]\",\n  \"sc=Nbat\": \"[[67712,67742],[67751,67759]]\",\n  \"sc=Newa\": \"[[70656,70747],[70749,70753]]\",\n  \"sc=Nkoo\": \"[[1984,2042],[2045,2047]]\",\n  \"sc=Nshu\": \"[[94177,94177],[110960,111355]]\",\n  \"sc=Ogam\": \"[[5760,5788]]\",\n  \"sc=Olck\": \"[[7248,7295]]\",\n  \"sc=Onao\": \"[[124368,124410],[124415,124415]]\",\n  \"sc=Orkh\": \"[[68608,68680]]\",\n  \"sc=Orya\": \"[[2817,2819],[2821,2828],[2831,2832],[2835,2856],[2858,2864],[2866,2867],[2869,2873],[2876,2884],[2887,2888],[2891,2893],[2901,2903],[2908,2909],[2911,2915],[2918,2935]]\",\n  \"sc=Osge\": \"[[66736,66771],[66776,66811]]\",\n  \"sc=Osma\": \"[[66688,66717],[66720,66729]]\",\n  \"sc=Ougr\": \"[[69488,69513]]\",\n  \"sc=Palm\": \"[[67680,67711]]\",\n  \"sc=Pauc\": \"[[72384,72440]]\",\n  \"sc=Perm\": \"[[66384,66426]]\",\n  \"sc=Phag\": \"[[43072,43127]]\",\n  \"sc=Phli\": \"[[68448,68466],[68472,68479]]\",\n  \"sc=Phlp\": \"[[68480,68497],[68505,68508],[68521,68527]]\",\n  \"sc=Phnx\": \"[[67840,67867],[67871,67871]]\",\n  \"sc=Plrd\": \"[[93952,94026],[94031,94087],[94095,94111]]\",\n  \"sc=Prti\": \"[[68416,68437],[68440,68447]]\",\n  \"sc=Rjng\": \"[[43312,43347],[43359,43359]]\",\n  \"sc=Rohg\": \"[[68864,68903],[68912,68921]]\",\n  \"sc=Runr\": \"[[5792,5866],[5870,5880]]\",\n  \"sc=Samr\": \"[[2048,2093],[2096,2110]]\",\n  \"sc=Sarb\": \"[[68192,68223]]\",\n  \"sc=Saur\": \"[[43136,43205],[43214,43225]]\",\n  \"sc=Sgnw\": \"[[120832,121483],[121499,121503],[121505,121519]]\",\n  \"sc=Shaw\": \"[[66640,66687]]\",\n  \"sc=Shrd\": \"[[70016,70111],[72544,72551]]\",\n  \"sc=Sidd\": \"[[71040,71093],[71096,71133]]\",\n  \"sc=Sidt\": \"[[67904,67929]]\",\n  \"sc=Sind\": \"[[70320,70378],[70384,70393]]\",\n  \"sc=Sinh\": \"[[3457,3459],[3461,3478],[3482,3505],[3507,3515],[3517,3517],[3520,3526],[3530,3530],[3535,3540],[3542,3542],[3544,3551],[3558,3567],[3570,3572],[70113,70132]]\",\n  \"sc=Sogd\": \"[[69424,69465]]\",\n  \"sc=Sogo\": \"[[69376,69415]]\",\n  \"sc=Sora\": \"[[69840,69864],[69872,69881]]\",\n  \"sc=Soyo\": \"[[72272,72354]]\",\n  \"sc=Sund\": \"[[7040,7103],[7360,7367]]\",\n  \"sc=Sunu\": \"[[72640,72673],[72688,72697]]\",\n  \"sc=Sylo\": \"[[43008,43052]]\",\n  \"sc=Syrc\": \"[[1792,1805],[1807,1866],[1869,1871],[2144,2154]]\",\n  \"sc=Tagb\": \"[[5984,5996],[5998,6000],[6002,6003]]\",\n  \"sc=Takr\": \"[[71296,71353],[71360,71369]]\",\n  \"sc=Tale\": \"[[6480,6509],[6512,6516]]\",\n  \"sc=Talu\": \"[[6528,6571],[6576,6601],[6608,6618],[6622,6623]]\",\n  \"sc=Taml\": \"[[2946,2947],[2949,2954],[2958,2960],[2962,2965],[2969,2970],[2972,2972],[2974,2975],[2979,2980],[2984,2986],[2990,3001],[3006,3010],[3014,3016],[3018,3021],[3024,3024],[3031,3031],[3046,3066],[73664,73713],[73727,73727]]\",\n  \"sc=Tang\": \"[[94176,94176],[94208,101119],[101632,101662],[101760,101874]]\",\n  \"sc=Tavt\": \"[[43648,43714],[43739,43743]]\",\n  \"sc=Tayo\": \"[[124608,124638],[124640,124661],[124670,124671]]\",\n  \"sc=Telu\": \"[[3072,3084],[3086,3088],[3090,3112],[3114,3129],[3132,3140],[3142,3144],[3146,3149],[3157,3158],[3160,3162],[3164,3165],[3168,3171],[3174,3183],[3191,3199]]\",\n  \"sc=Tfng\": \"[[11568,11623],[11631,11632],[11647,11647]]\",\n  \"sc=Tglg\": \"[[5888,5909],[5919,5919]]\",\n  \"sc=Thaa\": \"[[1920,1969]]\",\n  \"sc=Thai\": \"[[3585,3642],[3648,3675]]\",\n  \"sc=Tibt\": \"[[3840,3911],[3913,3948],[3953,3991],[3993,4028],[4030,4044],[4046,4052],[4057,4058]]\",\n  \"sc=Tirh\": \"[[70784,70855],[70864,70873]]\",\n  \"sc=Tnsa\": \"[[92784,92862],[92864,92873]]\",\n  \"sc=Todr\": \"[[67008,67059]]\",\n  \"sc=Tols\": \"[[73136,73179],[73184,73193]]\",\n  \"sc=Toto\": \"[[123536,123566]]\",\n  \"sc=Tutg\": \"[[70528,70537],[70539,70539],[70542,70542],[70544,70581],[70583,70592],[70594,70594],[70597,70597],[70599,70602],[70604,70613],[70615,70616],[70625,70626]]\",\n  \"sc=Ugar\": \"[[66432,66461],[66463,66463]]\",\n  \"sc=Vaii\": \"[[42240,42539]]\",\n  \"sc=Vith\": \"[[66928,66938],[66940,66954],[66956,66962],[66964,66965],[66967,66977],[66979,66993],[66995,67001],[67003,67004]]\",\n  \"sc=Wara\": \"[[71840,71922],[71935,71935]]\",\n  \"sc=Wcho\": \"[[123584,123641],[123647,123647]]\",\n  \"sc=Xpeo\": \"[[66464,66499],[66504,66517]]\",\n  \"sc=Xsux\": \"[[73728,74649],[74752,74862],[74864,74868],[74880,75075]]\",\n  \"sc=Yezi\": \"[[69248,69289],[69291,69293],[69296,69297]]\",\n  \"sc=Yiii\": \"[[40960,42124],[42128,42182]]\",\n  \"sc=Zanb\": \"[[72192,72263]]\",\n  \"sc=Zinh\": \"[[768,879],[1157,1158],[1611,1621],[1648,1648],[2385,2388],[6832,6877],[6880,6891],[7376,7378],[7380,7392],[7394,7400],[7405,7405],[7412,7412],[7416,7417],[7616,7679],[8204,8205],[8400,8432],[12330,12333],[12441,12442],[65024,65039],[65056,65069],[66045,66045],[66272,66272],[70459,70459],[118528,118573],[118576,118598],[119143,119145],[119163,119170],[119173,119179],[119210,119213],[917760,917999]]\",\n  \"sc=Zyyy\": \"[[0,64],[91,96],[123,169],[171,185],[187,191],[215,215],[247,247],[697,735],[741,745],[748,767],[884,884],[894,894],[901,901],[903,903],[1541,1541],[1548,1548],[1563,1563],[1567,1567],[1600,1600],[1757,1757],[2274,2274],[2404,2405],[3647,3647],[4053,4056],[4347,4347],[5867,5869],[5941,5942],[6146,6147],[6149,6149],[7379,7379],[7393,7393],[7401,7404],[7406,7411],[7413,7415],[7418,7418],[8192,8203],[8206,8292],[8294,8304],[8308,8318],[8320,8334],[8352,8385],[8448,8485],[8487,8489],[8492,8497],[8499,8525],[8527,8543],[8585,8587],[8592,9257],[9280,9290],[9312,10239],[10496,11123],[11126,11263],[11776,11869],[12272,12292],[12294,12294],[12296,12320],[12336,12343],[12348,12351],[12443,12444],[12448,12448],[12539,12540],[12688,12703],[12736,12773],[12783,12783],[12832,12895],[12927,13007],[13055,13055],[13144,13311],[19904,19967],[42752,42785],[42888,42890],[43056,43065],[43310,43310],[43471,43471],[43867,43867],[43882,43883],[64830,64831],[65040,65049],[65072,65106],[65108,65126],[65128,65131],[65279,65279],[65281,65312],[65339,65344],[65371,65381],[65392,65392],[65438,65439],[65504,65510],[65512,65518],[65529,65533],[65792,65794],[65799,65843],[65847,65855],[65936,65948],[66000,66044],[66273,66299],[113824,113827],[117760,118012],[118016,118451],[118458,118480],[118496,118512],[118608,118723],[118784,119029],[119040,119078],[119081,119142],[119146,119162],[119171,119172],[119180,119209],[119214,119274],[119488,119507],[119520,119539],[119552,119638],[119648,119672],[119808,119892],[119894,119964],[119966,119967],[119970,119970],[119973,119974],[119977,119980],[119982,119993],[119995,119995],[119997,120003],[120005,120069],[120071,120074],[120077,120084],[120086,120092],[120094,120121],[120123,120126],[120128,120132],[120134,120134],[120138,120144],[120146,120485],[120488,120779],[120782,120831],[126065,126132],[126209,126269],[126976,127019],[127024,127123],[127136,127150],[127153,127167],[127169,127183],[127185,127221],[127232,127405],[127462,127487],[127489,127490],[127504,127547],[127552,127560],[127568,127569],[127584,127589],[127744,128728],[128732,128748],[128752,128764],[128768,128985],[128992,129003],[129008,129008],[129024,129035],[129040,129095],[129104,129113],[129120,129159],[129168,129197],[129200,129211],[129216,129217],[129232,129240],[129280,129623],[129632,129645],[129648,129660],[129664,129674],[129678,129734],[129736,129736],[129741,129756],[129759,129770],[129775,129784],[129792,129938],[129940,130042],[917505,917505],[917536,917631]]\",\n  \"sc=Zzzz\": \"[[888,889],[896,899],[907,907],[909,909],[930,930],[1328,1328],[1367,1368],[1419,1420],[1424,1424],[1480,1487],[1515,1518],[1525,1535],[1806,1806],[1867,1868],[1970,1983],[2043,2044],[2094,2095],[2111,2111],[2140,2141],[2143,2143],[2155,2159],[2194,2198],[2436,2436],[2445,2446],[2449,2450],[2473,2473],[2481,2481],[2483,2485],[2490,2491],[2501,2502],[2505,2506],[2511,2518],[2520,2523],[2526,2526],[2532,2533],[2559,2560],[2564,2564],[2571,2574],[2577,2578],[2601,2601],[2609,2609],[2612,2612],[2615,2615],[2618,2619],[2621,2621],[2627,2630],[2633,2634],[2638,2640],[2642,2648],[2653,2653],[2655,2661],[2679,2688],[2692,2692],[2702,2702],[2706,2706],[2729,2729],[2737,2737],[2740,2740],[2746,2747],[2758,2758],[2762,2762],[2766,2767],[2769,2783],[2788,2789],[2802,2808],[2816,2816],[2820,2820],[2829,2830],[2833,2834],[2857,2857],[2865,2865],[2868,2868],[2874,2875],[2885,2886],[2889,2890],[2894,2900],[2904,2907],[2910,2910],[2916,2917],[2936,2945],[2948,2948],[2955,2957],[2961,2961],[2966,2968],[2971,2971],[2973,2973],[2976,2978],[2981,2983],[2987,2989],[3002,3005],[3011,3013],[3017,3017],[3022,3023],[3025,3030],[3032,3045],[3067,3071],[3085,3085],[3089,3089],[3113,3113],[3130,3131],[3141,3141],[3145,3145],[3150,3156],[3159,3159],[3163,3163],[3166,3167],[3172,3173],[3184,3190],[3213,3213],[3217,3217],[3241,3241],[3252,3252],[3258,3259],[3269,3269],[3273,3273],[3278,3284],[3287,3291],[3295,3295],[3300,3301],[3312,3312],[3316,3327],[3341,3341],[3345,3345],[3397,3397],[3401,3401],[3408,3411],[3428,3429],[3456,3456],[3460,3460],[3479,3481],[3506,3506],[3516,3516],[3518,3519],[3527,3529],[3531,3534],[3541,3541],[3543,3543],[3552,3557],[3568,3569],[3573,3584],[3643,3646],[3676,3712],[3715,3715],[3717,3717],[3723,3723],[3748,3748],[3750,3750],[3774,3775],[3781,3781],[3783,3783],[3791,3791],[3802,3803],[3808,3839],[3912,3912],[3949,3952],[3992,3992],[4029,4029],[4045,4045],[4059,4095],[4294,4294],[4296,4300],[4302,4303],[4681,4681],[4686,4687],[4695,4695],[4697,4697],[4702,4703],[4745,4745],[4750,4751],[4785,4785],[4790,4791],[4799,4799],[4801,4801],[4806,4807],[4823,4823],[4881,4881],[4886,4887],[4955,4956],[4989,4991],[5018,5023],[5110,5111],[5118,5119],[5789,5791],[5881,5887],[5910,5918],[5943,5951],[5972,5983],[5997,5997],[6001,6001],[6004,6015],[6110,6111],[6122,6127],[6138,6143],[6170,6175],[6265,6271],[6315,6319],[6390,6399],[6431,6431],[6444,6447],[6460,6463],[6465,6467],[6510,6511],[6517,6527],[6572,6575],[6602,6607],[6619,6621],[6684,6685],[6751,6751],[6781,6782],[6794,6799],[6810,6815],[6830,6831],[6878,6879],[6892,6911],[6989,6989],[7156,7163],[7224,7226],[7242,7244],[7307,7311],[7355,7356],[7368,7375],[7419,7423],[7958,7959],[7966,7967],[8006,8007],[8014,8015],[8024,8024],[8026,8026],[8028,8028],[8030,8030],[8062,8063],[8117,8117],[8133,8133],[8148,8149],[8156,8156],[8176,8177],[8181,8181],[8191,8191],[8293,8293],[8306,8307],[8335,8335],[8349,8351],[8386,8399],[8433,8447],[8588,8591],[9258,9279],[9291,9311],[11124,11125],[11508,11512],[11558,11558],[11560,11564],[11566,11567],[11624,11630],[11633,11646],[11671,11679],[11687,11687],[11695,11695],[11703,11703],[11711,11711],[11719,11719],[11727,11727],[11735,11735],[11743,11743],[11870,11903],[11930,11930],[12020,12031],[12246,12271],[12352,12352],[12439,12440],[12544,12548],[12592,12592],[12687,12687],[12774,12782],[12831,12831],[42125,42127],[42183,42191],[42540,42559],[42744,42751],[42973,42992],[43053,43055],[43066,43071],[43128,43135],[43206,43213],[43226,43231],[43348,43358],[43389,43391],[43470,43470],[43482,43485],[43519,43519],[43575,43583],[43598,43599],[43610,43611],[43715,43738],[43767,43776],[43783,43784],[43791,43792],[43799,43807],[43815,43815],[43823,43823],[43884,43887],[44014,44015],[44026,44031],[55204,55215],[55239,55242],[55292,63743],[64110,64111],[64218,64255],[64263,64274],[64280,64284],[64311,64311],[64317,64317],[64319,64319],[64322,64322],[64325,64325],[64976,65007],[65050,65055],[65107,65107],[65127,65127],[65132,65135],[65141,65141],[65277,65278],[65280,65280],[65471,65473],[65480,65481],[65488,65489],[65496,65497],[65501,65503],[65511,65511],[65519,65528],[65534,65535],[65548,65548],[65575,65575],[65595,65595],[65598,65598],[65614,65615],[65630,65663],[65787,65791],[65795,65798],[65844,65846],[65935,65935],[65949,65951],[65953,65999],[66046,66175],[66205,66207],[66257,66271],[66300,66303],[66340,66348],[66379,66383],[66427,66431],[66462,66462],[66500,66503],[66518,66559],[66718,66719],[66730,66735],[66772,66775],[66812,66815],[66856,66863],[66916,66926],[66939,66939],[66955,66955],[66963,66963],[66966,66966],[66978,66978],[66994,66994],[67002,67002],[67005,67007],[67060,67071],[67383,67391],[67414,67423],[67432,67455],[67462,67462],[67505,67505],[67515,67583],[67590,67591],[67593,67593],[67638,67638],[67641,67643],[67645,67646],[67670,67670],[67743,67750],[67760,67807],[67827,67827],[67830,67834],[67868,67870],[67898,67902],[67930,67967],[68024,68027],[68048,68049],[68100,68100],[68103,68107],[68116,68116],[68120,68120],[68150,68151],[68155,68158],[68169,68175],[68185,68191],[68256,68287],[68327,68330],[68343,68351],[68406,68408],[68438,68439],[68467,68471],[68498,68504],[68509,68520],[68528,68607],[68681,68735],[68787,68799],[68851,68857],[68904,68911],[68922,68927],[68966,68968],[68998,69005],[69008,69215],[69247,69247],[69290,69290],[69294,69295],[69298,69313],[69320,69327],[69337,69369],[69416,69423],[69466,69487],[69514,69551],[69580,69599],[69623,69631],[69710,69713],[69750,69758],[69827,69836],[69838,69839],[69865,69871],[69882,69887],[69941,69941],[69960,69967],[70007,70015],[70112,70112],[70133,70143],[70162,70162],[70210,70271],[70279,70279],[70281,70281],[70286,70286],[70302,70302],[70314,70319],[70379,70383],[70394,70399],[70404,70404],[70413,70414],[70417,70418],[70441,70441],[70449,70449],[70452,70452],[70458,70458],[70469,70470],[70473,70474],[70478,70479],[70481,70486],[70488,70492],[70500,70501],[70509,70511],[70517,70527],[70538,70538],[70540,70541],[70543,70543],[70582,70582],[70593,70593],[70595,70596],[70598,70598],[70603,70603],[70614,70614],[70617,70624],[70627,70655],[70748,70748],[70754,70783],[70856,70863],[70874,71039],[71094,71095],[71134,71167],[71237,71247],[71258,71263],[71277,71295],[71354,71359],[71370,71375],[71396,71423],[71451,71452],[71468,71471],[71495,71679],[71740,71839],[71923,71934],[71943,71944],[71946,71947],[71956,71956],[71959,71959],[71990,71990],[71993,71994],[72007,72015],[72026,72095],[72104,72105],[72152,72153],[72165,72191],[72264,72271],[72355,72367],[72441,72447],[72458,72543],[72552,72639],[72674,72687],[72698,72703],[72713,72713],[72759,72759],[72774,72783],[72813,72815],[72848,72849],[72872,72872],[72887,72959],[72967,72967],[72970,72970],[73015,73017],[73019,73019],[73022,73022],[73032,73039],[73050,73055],[73062,73062],[73065,73065],[73103,73103],[73106,73106],[73113,73119],[73130,73135],[73180,73183],[73194,73439],[73465,73471],[73489,73489],[73531,73533],[73563,73647],[73649,73663],[73714,73726],[74650,74751],[74863,74863],[74869,74879],[75076,77711],[77811,77823],[78934,78943],[82939,82943],[83527,90367],[90426,92159],[92729,92735],[92767,92767],[92778,92781],[92863,92863],[92874,92879],[92910,92911],[92918,92927],[92998,93007],[93018,93018],[93026,93026],[93048,93052],[93072,93503],[93562,93759],[93851,93855],[93881,93882],[93908,93951],[94027,94030],[94088,94094],[94112,94175],[94181,94191],[94199,94207],[101590,101630],[101663,101759],[101875,110575],[110580,110580],[110588,110588],[110591,110591],[110883,110897],[110899,110927],[110931,110932],[110934,110947],[110952,110959],[111356,113663],[113771,113775],[113789,113791],[113801,113807],[113818,113819],[113828,117759],[118013,118015],[118452,118457],[118481,118495],[118513,118527],[118574,118575],[118599,118607],[118724,118783],[119030,119039],[119079,119080],[119275,119295],[119366,119487],[119508,119519],[119540,119551],[119639,119647],[119673,119807],[119893,119893],[119965,119965],[119968,119969],[119971,119972],[119975,119976],[119981,119981],[119994,119994],[119996,119996],[120004,120004],[120070,120070],[120075,120076],[120085,120085],[120093,120093],[120122,120122],[120127,120127],[120133,120133],[120135,120137],[120145,120145],[120486,120487],[120780,120781],[121484,121498],[121504,121504],[121520,122623],[122655,122660],[122667,122879],[122887,122887],[122905,122906],[122914,122914],[122917,122917],[122923,122927],[122990,123022],[123024,123135],[123181,123183],[123198,123199],[123210,123213],[123216,123535],[123567,123583],[123642,123646],[123648,124111],[124154,124367],[124411,124414],[124416,124607],[124639,124639],[124662,124669],[124672,124895],[124903,124903],[124908,124908],[124911,124911],[124927,124927],[125125,125126],[125143,125183],[125260,125263],[125274,125277],[125280,126064],[126133,126208],[126270,126463],[126468,126468],[126496,126496],[126499,126499],[126501,126502],[126504,126504],[126515,126515],[126520,126520],[126522,126522],[126524,126529],[126531,126534],[126536,126536],[126538,126538],[126540,126540],[126544,126544],[126547,126547],[126549,126550],[126552,126552],[126554,126554],[126556,126556],[126558,126558],[126560,126560],[126563,126563],[126565,126566],[126571,126571],[126579,126579],[126584,126584],[126589,126589],[126591,126591],[126602,126602],[126620,126624],[126628,126628],[126634,126634],[126652,126703],[126706,126975],[127020,127023],[127124,127135],[127151,127152],[127168,127168],[127184,127184],[127222,127231],[127406,127461],[127491,127503],[127548,127551],[127561,127567],[127570,127583],[127590,127743],[128729,128731],[128749,128751],[128765,128767],[128986,128991],[129004,129007],[129009,129023],[129036,129039],[129096,129103],[129114,129119],[129160,129167],[129198,129199],[129212,129215],[129218,129231],[129241,129279],[129624,129631],[129646,129647],[129661,129663],[129675,129677],[129735,129735],[129737,129740],[129757,129758],[129771,129774],[129785,129791],[129939,129939],[130043,131071],[173792,173823],[178206,178207],[183982,183983],[191457,191471],[192094,194559],[195102,196607],[201547,201551],[210042,917504],[917506,917535],[917632,917759],[918000,1114111]]\",\n  \"scx=Adlm\": \"[[1567,1567],[1600,1600],[8271,8271],[11841,11841],[125184,125259],[125264,125273],[125278,125279]]\",\n  \"scx=Aghb\": \"[[772,772],[817,817],[862,862],[66864,66915],[66927,66927]]\",\n  \"scx=Arab\": \"[[1536,1540],[1542,1756],[1758,1791],[1872,1919],[2160,2193],[2199,2273],[2275,2303],[8271,8271],[11841,11841],[64336,64975],[65008,65023],[65136,65140],[65142,65276],[66272,66299],[69216,69246],[69314,69319],[69328,69336],[69370,69375],[126464,126467],[126469,126495],[126497,126498],[126500,126500],[126503,126503],[126505,126514],[126516,126519],[126521,126521],[126523,126523],[126530,126530],[126535,126535],[126537,126537],[126539,126539],[126541,126543],[126545,126546],[126548,126548],[126551,126551],[126553,126553],[126555,126555],[126557,126557],[126559,126559],[126561,126562],[126564,126564],[126567,126570],[126572,126578],[126580,126583],[126585,126588],[126590,126590],[126592,126601],[126603,126619],[126625,126627],[126629,126633],[126635,126651],[126704,126705]]\",\n  \"scx=Armn\": \"[[776,776],[1329,1366],[1369,1418],[1421,1423],[64275,64279]]\",\n  \"scx=Avst\": \"[[183,183],[11824,11825],[68352,68405],[68409,68415]]\",\n  \"scx=Beng\": \"[[700,700],[2385,2386],[2404,2405],[2432,2435],[2437,2444],[2447,2448],[2451,2472],[2474,2480],[2482,2482],[2486,2489],[2492,2500],[2503,2504],[2507,2510],[2519,2519],[2524,2525],[2527,2531],[2534,2558],[7376,7376],[7378,7378],[7381,7382],[7384,7384],[7393,7393],[7402,7402],[7405,7405],[7410,7410],[7413,7415],[43249,43249]]\",\n  \"scx=Bopo\": \"[[711,711],[713,715],[729,729],[746,747],[12289,12291],[12296,12305],[12307,12319],[12330,12333],[12336,12336],[12343,12343],[12539,12539],[12549,12591],[12704,12735],[65093,65094],[65377,65381]]\",\n  \"scx=Bugi\": \"[[6656,6683],[6686,6687],[43471,43471]]\",\n  \"scx=Buhd\": \"[[5941,5942],[5952,5971]]\",\n  \"scx=Cakm\": \"[[2534,2543],[4160,4169],[69888,69940],[69942,69959]]\",\n  \"scx=Cari\": \"[[183,183],[8282,8282],[8285,8285],[11825,11825],[66208,66256]]\",\n  \"scx=Cher\": \"[[768,770],[772,772],[779,780],[803,804],[816,817],[5024,5109],[5112,5117],[43888,43967]]\",\n  \"scx=Copt\": \"[[183,183],[768,768],[772,773],[775,775],[884,885],[994,1007],[11392,11507],[11513,11519],[11799,11799],[66272,66299]]\",\n  \"scx=Cpmn\": \"[[65792,65793],[77712,77810]]\",\n  \"scx=Cprt\": \"[[65792,65794],[65799,65843],[65847,65855],[67584,67589],[67592,67592],[67594,67637],[67639,67640],[67644,67644],[67647,67647]]\",\n  \"scx=Cyrl\": \"[[700,700],[768,770],[772,772],[774,774],[776,776],[779,779],[785,785],[1024,1327],[7296,7306],[7467,7467],[7544,7544],[7672,7672],[11744,11775],[11843,11843],[42560,42655],[65070,65071],[122928,122989],[123023,123023]]\",\n  \"scx=Deva\": \"[[700,700],[2304,2386],[2389,2431],[7376,7414],[7416,7417],[8432,8432],[43056,43065],[43232,43263],[72448,72457]]\",\n  \"scx=Dogr\": \"[[2404,2415],[43056,43065],[71680,71739]]\",\n  \"scx=Dupl\": \"[[183,183],[775,776],[778,778],[803,804],[11836,11836],[113664,113770],[113776,113788],[113792,113800],[113808,113817],[113820,113827]]\",\n  \"scx=Elba\": \"[[183,183],[773,773],[66816,66855]]\",\n  \"scx=Ethi\": \"[[782,782],[4608,4680],[4682,4685],[4688,4694],[4696,4696],[4698,4701],[4704,4744],[4746,4749],[4752,4784],[4786,4789],[4792,4798],[4800,4800],[4802,4805],[4808,4822],[4824,4880],[4882,4885],[4888,4954],[4957,4988],[4992,5017],[11648,11670],[11680,11686],[11688,11694],[11696,11702],[11704,11710],[11712,11718],[11720,11726],[11728,11734],[11736,11742],[43777,43782],[43785,43790],[43793,43798],[43808,43814],[43816,43822],[124896,124902],[124904,124907],[124909,124910],[124912,124926]]\",\n  \"scx=Gara\": \"[[1548,1548],[1563,1563],[1567,1567],[68928,68965],[68969,68997],[69006,69007]]\",\n  \"scx=Geor\": \"[[183,183],[1417,1417],[4256,4293],[4295,4295],[4301,4301],[4304,4351],[7312,7354],[7357,7359],[8282,8282],[11520,11557],[11559,11559],[11565,11565],[11825,11825]]\",\n  \"scx=Glag\": \"[[183,183],[771,771],[773,773],[1156,1156],[1159,1159],[1417,1417],[4347,4347],[8282,8282],[11264,11359],[11843,11843],[42607,42607],[122880,122886],[122888,122904],[122907,122913],[122915,122916],[122918,122922]]\",\n  \"scx=Gong\": \"[[183,183],[2404,2405],[73056,73061],[73063,73064],[73066,73102],[73104,73105],[73107,73112],[73120,73129]]\",\n  \"scx=Gonm\": \"[[2404,2405],[72960,72966],[72968,72969],[72971,73014],[73018,73018],[73020,73021],[73023,73031],[73040,73049]]\",\n  \"scx=Goth\": \"[[183,183],[772,773],[776,776],[817,817],[66352,66378]]\",\n  \"scx=Gran\": \"[[2385,2386],[2404,2405],[3046,3059],[7376,7376],[7378,7379],[7410,7412],[7416,7417],[8432,8432],[70400,70403],[70405,70412],[70415,70416],[70419,70440],[70442,70448],[70450,70451],[70453,70457],[70459,70468],[70471,70472],[70475,70477],[70480,70480],[70487,70487],[70493,70499],[70502,70508],[70512,70516],[73680,73681],[73683,73683]]\",\n  \"scx=Grek\": \"[[183,183],[768,769],[772,772],[774,774],[776,776],[787,787],[834,834],[837,837],[880,887],[890,893],[895,895],[900,900],[902,902],[904,906],[908,908],[910,929],[931,993],[1008,1023],[7462,7466],[7517,7521],[7526,7530],[7615,7617],[7936,7957],[7960,7965],[7968,8005],[8008,8013],[8016,8023],[8025,8025],[8027,8027],[8029,8029],[8031,8061],[8064,8116],[8118,8132],[8134,8147],[8150,8155],[8157,8175],[8178,8180],[8182,8190],[8285,8285],[8486,8486],[43877,43877],[65856,65934],[65952,65952],[119296,119365]]\",\n  \"scx=Gujr\": \"[[2385,2386],[2404,2405],[2689,2691],[2693,2701],[2703,2705],[2707,2728],[2730,2736],[2738,2739],[2741,2745],[2748,2757],[2759,2761],[2763,2765],[2768,2768],[2784,2787],[2790,2801],[2809,2815],[43056,43065]]\",\n  \"scx=Gukh\": \"[[2405,2405],[90368,90425]]\",\n  \"scx=Guru\": \"[[2385,2386],[2404,2405],[2561,2563],[2565,2570],[2575,2576],[2579,2600],[2602,2608],[2610,2611],[2613,2614],[2616,2617],[2620,2620],[2622,2626],[2631,2632],[2635,2637],[2641,2641],[2649,2652],[2654,2654],[2662,2678],[43056,43065]]\",\n  \"scx=Hang\": \"[[4352,4607],[12289,12291],[12296,12305],[12307,12319],[12334,12336],[12343,12343],[12539,12539],[12593,12686],[12800,12830],[12896,12926],[43360,43388],[44032,55203],[55216,55238],[55243,55291],[65093,65094],[65377,65381],[65440,65470],[65474,65479],[65482,65487],[65490,65495],[65498,65500]]\",\n  \"scx=Hani\": \"[[183,183],[11904,11929],[11931,12019],[12032,12245],[12272,12287],[12289,12291],[12293,12305],[12307,12319],[12321,12333],[12336,12336],[12343,12351],[12539,12539],[12688,12703],[12736,12773],[12783,12783],[12832,12871],[12928,12976],[12992,13003],[13055,13055],[13144,13168],[13179,13183],[13280,13310],[13312,19903],[19968,40959],[42752,42759],[63744,64109],[64112,64217],[65093,65094],[65377,65381],[94178,94179],[94192,94198],[119648,119665],[127568,127569],[131072,173791],[173824,178205],[178208,183981],[183984,191456],[191472,192093],[194560,195101],[196608,201546],[201552,210041]]\",\n  \"scx=Hano\": \"[[5920,5942]]\",\n  \"scx=Hebr\": \"[[775,776],[1425,1479],[1488,1514],[1519,1524],[64285,64310],[64312,64316],[64318,64318],[64320,64321],[64323,64324],[64326,64335]]\",\n  \"scx=Hira\": \"[[12289,12291],[12296,12305],[12307,12319],[12336,12341],[12343,12343],[12348,12349],[12353,12438],[12441,12448],[12539,12540],[65093,65094],[65377,65381],[65392,65392],[65438,65439],[110593,110879],[110898,110898],[110928,110930],[127488,127488]]\",\n  \"scx=Hung\": \"[[8282,8282],[8285,8285],[11825,11825],[11841,11841],[68736,68786],[68800,68850],[68858,68863]]\",\n  \"scx=Java\": \"[[43392,43469],[43471,43481],[43486,43487]]\",\n  \"scx=Kali\": \"[[43264,43311]]\",\n  \"scx=Kana\": \"[[773,773],[803,803],[12289,12291],[12296,12305],[12307,12319],[12336,12341],[12343,12343],[12348,12349],[12441,12444],[12448,12543],[12784,12799],[13008,13054],[13056,13143],[65093,65094],[65377,65439],[110576,110579],[110581,110587],[110589,110590],[110592,110592],[110880,110882],[110933,110933],[110948,110951]]\",\n  \"scx=Khoj\": \"[[2790,2799],[43056,43065],[70144,70161],[70163,70209]]\",\n  \"scx=Knda\": \"[[2385,2386],[2404,2405],[3200,3212],[3214,3216],[3218,3240],[3242,3251],[3253,3257],[3260,3268],[3270,3272],[3274,3277],[3285,3286],[3292,3294],[3296,3299],[3302,3311],[3313,3315],[7376,7376],[7378,7379],[7386,7386],[7410,7410],[7412,7412],[43056,43061]]\",\n  \"scx=Kthi\": \"[[2406,2415],[11825,11825],[43056,43065],[69760,69826],[69837,69837]]\",\n  \"scx=Latn\": \"[[65,90],[97,122],[170,170],[183,183],[186,186],[192,214],[216,246],[248,696],[700,700],[711,711],[713,715],[717,717],[727,727],[729,729],[736,740],[768,782],[784,785],[787,787],[803,805],[813,814],[816,817],[856,856],[862,862],[867,879],[1157,1158],[2385,2386],[4347,4347],[7424,7461],[7468,7516],[7522,7525],[7531,7543],[7545,7614],[7672,7672],[7680,7935],[8239,8239],[8305,8305],[8319,8319],[8336,8348],[8432,8432],[8490,8491],[8498,8498],[8526,8526],[8544,8584],[11360,11391],[11799,11799],[42752,42759],[42786,42887],[42891,42972],[42993,43007],[43310,43310],[43824,43866],[43868,43876],[43878,43881],[64256,64262],[65313,65338],[65345,65370],[67456,67461],[67463,67504],[67506,67514],[122624,122654],[122661,122666]]\",\n  \"scx=Limb\": \"[[2405,2405],[6400,6430],[6432,6443],[6448,6459],[6464,6464],[6468,6479]]\",\n  \"scx=Lina\": \"[[65799,65843],[67072,67382],[67392,67413],[67424,67431]]\",\n  \"scx=Linb\": \"[[65536,65547],[65549,65574],[65576,65594],[65596,65597],[65599,65613],[65616,65629],[65664,65786],[65792,65794],[65799,65843],[65847,65855]]\",\n  \"scx=Lisu\": \"[[700,700],[717,717],[12298,12299],[42192,42239],[73648,73648]]\",\n  \"scx=Lyci\": \"[[8282,8282],[66176,66204]]\",\n  \"scx=Lydi\": \"[[183,183],[11825,11825],[67872,67897],[67903,67903]]\",\n  \"scx=Mahj\": \"[[183,183],[2404,2415],[43056,43065],[69968,70006]]\",\n  \"scx=Mand\": \"[[1600,1600],[2112,2139],[2142,2142]]\",\n  \"scx=Mani\": \"[[1600,1600],[68288,68326],[68331,68342]]\",\n  \"scx=Mero\": \"[[8285,8285],[67968,67999]]\",\n  \"scx=Mlym\": \"[[2385,2386],[2404,2405],[3328,3340],[3342,3344],[3346,3396],[3398,3400],[3402,3407],[3412,3427],[3430,3455],[7386,7386],[7410,7410],[43056,43058]]\",\n  \"scx=Modi\": \"[[43056,43065],[71168,71236],[71248,71257]]\",\n  \"scx=Mong\": \"[[6144,6169],[6176,6264],[6272,6314],[8239,8239],[12289,12290],[12296,12299],[71264,71276]]\",\n  \"scx=Mult\": \"[[2662,2671],[70272,70278],[70280,70280],[70282,70285],[70287,70301],[70303,70313]]\",\n  \"scx=Mymr\": \"[[4096,4255],[43310,43310],[43488,43518],[43616,43647],[71376,71395]]\",\n  \"scx=Nand\": \"[[2385,2385],[2404,2405],[3302,3311],[7401,7401],[7410,7410],[7418,7418],[43056,43061],[72096,72103],[72106,72151],[72154,72164]]\",\n  \"scx=Newa\": \"[[2385,2386],[7381,7381],[7383,7384],[7394,7394],[7401,7401],[7403,7403],[7405,7405],[70656,70747],[70749,70753]]\",\n  \"scx=Nkoo\": \"[[1548,1548],[1563,1563],[1567,1567],[1984,2042],[2045,2047],[64830,64831]]\",\n  \"scx=Onao\": \"[[2404,2405],[124368,124410],[124415,124415]]\",\n  \"scx=Orkh\": \"[[8282,8282],[11824,11824],[68608,68680]]\",\n  \"scx=Orya\": \"[[2385,2386],[2404,2405],[2817,2819],[2821,2828],[2831,2832],[2835,2856],[2858,2864],[2866,2867],[2869,2873],[2876,2884],[2887,2888],[2891,2893],[2901,2903],[2908,2909],[2911,2915],[2918,2935],[7386,7386],[7410,7410]]\",\n  \"scx=Osge\": \"[[769,769],[772,772],[779,779],[856,856],[66736,66771],[66776,66811]]\",\n  \"scx=Ougr\": \"[[1600,1600],[68338,68338],[69488,69513]]\",\n  \"scx=Perm\": \"[[183,183],[768,768],[774,776],[787,787],[1155,1155],[66384,66426]]\",\n  \"scx=Phag\": \"[[6146,6147],[6149,6149],[8239,8239],[12290,12290],[43072,43127]]\",\n  \"scx=Phlp\": \"[[1600,1600],[68480,68497],[68505,68508],[68521,68527]]\",\n  \"scx=Rohg\": \"[[1548,1548],[1563,1563],[1567,1567],[1600,1600],[1748,1748],[68864,68903],[68912,68921]]\",\n  \"scx=Runr\": \"[[5792,5880]]\",\n  \"scx=Samr\": \"[[2048,2093],[2096,2110],[11825,11825]]\",\n  \"scx=Shaw\": \"[[183,183],[66640,66687]]\",\n  \"scx=Shrd\": \"[[2385,2385],[7383,7383],[7385,7385],[7388,7389],[7392,7392],[7402,7402],[7405,7405],[43056,43061],[43064,43064],[70016,70111],[72544,72551]]\",\n  \"scx=Sind\": \"[[2404,2405],[43056,43065],[70320,70378],[70384,70393]]\",\n  \"scx=Sinh\": \"[[2404,2405],[3457,3459],[3461,3478],[3482,3505],[3507,3515],[3517,3517],[3520,3526],[3530,3530],[3535,3540],[3542,3542],[3544,3551],[3558,3567],[3570,3572],[7410,7410],[70113,70132]]\",\n  \"scx=Sogd\": \"[[1600,1600],[69424,69465]]\",\n  \"scx=Sunu\": \"[[768,769],[771,771],[781,781],[784,784],[813,813],[817,817],[72640,72673],[72688,72697]]\",\n  \"scx=Sylo\": \"[[2404,2405],[2534,2543],[43008,43052]]\",\n  \"scx=Syrc\": \"[[771,772],[775,776],[778,778],[803,805],[813,814],[816,817],[1548,1548],[1563,1564],[1567,1567],[1600,1600],[1611,1621],[1648,1648],[1792,1805],[1807,1866],[1869,1871],[2144,2154],[7672,7672],[7674,7674]]\",\n  \"scx=Tagb\": \"[[5941,5942],[5984,5996],[5998,6000],[6002,6003]]\",\n  \"scx=Takr\": \"[[2404,2405],[43056,43065],[71296,71353],[71360,71369]]\",\n  \"scx=Tale\": \"[[768,769],[775,776],[780,780],[4160,4169],[6480,6509],[6512,6516]]\",\n  \"scx=Taml\": \"[[2385,2386],[2404,2405],[2946,2947],[2949,2954],[2958,2960],[2962,2965],[2969,2970],[2972,2972],[2974,2975],[2979,2980],[2984,2986],[2990,3001],[3006,3010],[3014,3016],[3018,3021],[3024,3024],[3031,3031],[3046,3066],[7386,7386],[43251,43251],[70401,70401],[70403,70403],[70459,70460],[73664,73713],[73727,73727]]\",\n  \"scx=Tang\": \"[[12272,12287],[12783,12783],[94176,94176],[94208,101119],[101632,101662],[101760,101874]]\",\n  \"scx=Telu\": \"[[2385,2386],[2404,2405],[3072,3084],[3086,3088],[3090,3112],[3114,3129],[3132,3140],[3142,3144],[3146,3149],[3157,3158],[3160,3162],[3164,3165],[3168,3171],[3174,3183],[3191,3199],[7381,7382],[7384,7384],[7386,7386],[7410,7410]]\",\n  \"scx=Tfng\": \"[[770,770],[772,772],[774,777],[803,803],[11568,11623],[11631,11632],[11647,11647]]\",\n  \"scx=Tglg\": \"[[5888,5909],[5919,5919],[5941,5942]]\",\n  \"scx=Thaa\": \"[[1548,1548],[1563,1564],[1567,1567],[1632,1641],[1920,1969],[65010,65010],[65021,65021]]\",\n  \"scx=Thai\": \"[[700,700],[727,727],[771,771],[817,817],[3585,3642],[3648,3675]]\",\n  \"scx=Tibt\": \"[[3840,3911],[3913,3948],[3953,3991],[3993,4028],[4030,4044],[4046,4052],[4057,4058],[12296,12299]]\",\n  \"scx=Tirh\": \"[[2385,2386],[2404,2405],[7381,7381],[7394,7394],[7410,7410],[43056,43065],[70784,70855],[70864,70873]]\",\n  \"scx=Todr\": \"[[769,769],[772,772],[775,775],[785,785],[787,787],[862,862],[67008,67059]]\",\n  \"scx=Toto\": \"[[700,700],[123536,123566]]\",\n  \"scx=Tutg\": \"[[3302,3311],[7410,7410],[7412,7412],[43056,43061],[43249,43249],[70528,70537],[70539,70539],[70542,70542],[70544,70581],[70583,70592],[70594,70594],[70597,70597],[70599,70602],[70604,70613],[70615,70616],[70625,70626]]\",\n  \"scx=Yezi\": \"[[1548,1548],[1563,1563],[1567,1567],[1632,1641],[69248,69289],[69291,69293],[69296,69297]]\",\n  \"scx=Yiii\": \"[[12289,12290],[12296,12305],[12308,12315],[12539,12539],[40960,42124],[42128,42182],[65377,65381]]\",\n  \"scx=Zinh\": \"[[783,783],[786,786],[788,802],[806,812],[815,815],[818,833],[835,836],[838,855],[857,861],[863,866],[2387,2388],[6832,6877],[6880,6891],[7618,7671],[7673,7673],[7675,7679],[8204,8205],[8400,8431],[65024,65039],[65056,65069],[66045,66045],[118528,118573],[118576,118598],[119143,119145],[119163,119170],[119173,119179],[119210,119213],[917760,917999]]\",\n  \"scx=Zyyy\": \"[[0,64],[91,96],[123,169],[171,182],[184,185],[187,191],[215,215],[247,247],[697,699],[701,710],[712,712],[716,716],[718,726],[728,728],[730,735],[741,745],[748,767],[894,894],[901,901],[903,903],[1541,1541],[1757,1757],[2274,2274],[3647,3647],[4053,4056],[8192,8203],[8206,8238],[8240,8270],[8272,8281],[8283,8284],[8286,8292],[8294,8304],[8308,8318],[8320,8334],[8352,8385],[8448,8485],[8487,8489],[8492,8497],[8499,8525],[8527,8543],[8585,8587],[8592,9257],[9280,9290],[9312,10239],[10496,11123],[11126,11263],[11776,11798],[11800,11823],[11826,11835],[11837,11840],[11842,11842],[11844,11869],[12288,12288],[12292,12292],[12306,12306],[12320,12320],[12342,12342],[12872,12895],[12927,12927],[12977,12991],[13004,13007],[13169,13178],[13184,13279],[13311,13311],[19904,19967],[42760,42785],[42888,42890],[43867,43867],[43882,43883],[65040,65049],[65072,65092],[65095,65106],[65108,65126],[65128,65131],[65279,65279],[65281,65312],[65339,65344],[65371,65376],[65504,65510],[65512,65518],[65529,65533],[65936,65948],[66000,66044],[117760,118012],[118016,118451],[118458,118480],[118496,118512],[118608,118723],[118784,119029],[119040,119078],[119081,119142],[119146,119162],[119171,119172],[119180,119209],[119214,119274],[119488,119507],[119520,119539],[119552,119638],[119666,119672],[119808,119892],[119894,119964],[119966,119967],[119970,119970],[119973,119974],[119977,119980],[119982,119993],[119995,119995],[119997,120003],[120005,120069],[120071,120074],[120077,120084],[120086,120092],[120094,120121],[120123,120126],[120128,120132],[120134,120134],[120138,120144],[120146,120485],[120488,120779],[120782,120831],[126065,126132],[126209,126269],[126976,127019],[127024,127123],[127136,127150],[127153,127167],[127169,127183],[127185,127221],[127232,127405],[127462,127487],[127489,127490],[127504,127547],[127552,127560],[127584,127589],[127744,128728],[128732,128748],[128752,128764],[128768,128985],[128992,129003],[129008,129008],[129024,129035],[129040,129095],[129104,129113],[129120,129159],[129168,129197],[129200,129211],[129216,129217],[129232,129240],[129280,129623],[129632,129645],[129648,129660],[129664,129674],[129678,129734],[129736,129736],[129741,129756],[129759,129770],[129775,129784],[129792,129938],[129940,130042],[917505,917505],[917536,917631]]\"\n}\n")
    encoded = _core_get(table, key, None)
    ranges = _core_json_parse(encoded)
    node = _regex_node("property")
    node["ranges"] = ranges
    node["negative"] = negative
    return node


def _validate_value_impl(field: Field, value: Any, path: str) -> None:
    _core_coverage_mark("_validate_value_impl")
    field_name = _core_get(field, "name", None)
    typ = _core_get(field, "type", None)
    type_name = _core_get(typ, "name", None)
    is_array = _core_get(typ, "is_array", False)
    if is_array:
        is_list = _core_type_is(value, "list")
        not_list = _core_not(is_list)
        if not_list:
            message = _core_string_format("{} must be an array", path)
            error = _core_validation_error(message)
            raise error
        else:
            pass
        item_field = _core_field_item(field)
        for item in value:
            _validate_value_impl(item_field, item, path)
        return None
    else:
        pass
    box = _core_eq(type_name, "box")
    if box:
        evidence = _core_get(typ, "evidence", None)
        rich = _core_is_not_none(evidence)
        coordinates = value
        if rich:
            policy = _core_get(evidence, "onRefusal", None)
            return_refusal = _core_eq(policy, "return")
            status = _core_get(value, "status", None)
            refused = _core_eq(status, "refused")
            allow_refusal = _core_and(return_refusal, refused)
            if allow_refusal:
                return None
            else:
                pass
            wire = _core_get(value, "box", value)
            coordinates = _core_get(value, "value", wire)
        else:
            pass
        _box_validate_impl(coordinates, path)
        return None
    else:
        pass
    decision = _evidence_is_type_impl(typ)
    if decision:
        return None
    else:
        pass
    is_image = _core_eq(type_name, "image")
    if is_image:
        valid_image = _valid_image(value)
        invalid_image = _core_not(valid_image)
        if invalid_image:
            message = _core_string_format("Validation failed: Expected '{}' to be type '{}'", field_name, "object ({ mimeType: string; data: string })")
            error = _core_validation_error(message)
            raise error
        else:
            pass
        return None
    else:
        pass
    is_audio = _core_eq(type_name, "audio")
    if is_audio:
        valid_audio = _valid_audio(value)
        invalid_audio = _core_not(valid_audio)
        if invalid_audio:
            message = _core_string_format("Validation failed: Expected '{}' to be type '{}'", field_name, "string or object ({ data: string; format?: string })")
            error = _core_validation_error(message)
            raise error
        else:
            pass
        return None
    else:
        pass
    is_file = _core_eq(type_name, "file")
    if is_file:
        has_source = _core_map_contains(value, "source")
        if has_source:
            _validate_document_input(value)
            return None
        else:
            pass
        valid_file = _valid_file(value)
        invalid_file = _core_not(valid_file)
        if invalid_file:
            message = _core_string_format("Validation failed: Expected '{}' to be type '{}'", field_name, "object ({ mimeType: string; data: string } | { mimeType: string; fileUri: string })")
            error = _core_validation_error(message)
            raise error
        else:
            pass
        return None
    else:
        pass
    is_url = _core_eq(type_name, "url")
    if is_url:
        valid_url_shape = _valid_url_shape(value)
        invalid_url_shape = _core_not(valid_url_shape)
        if invalid_url_shape:
            message = _core_string_format("Validation failed: Expected '{}' to be type '{}'", field_name, "string or object ({ url: string; title?: string; description?: string })")
            error = _core_validation_error(message)
            raise error
        else:
            pass
        url_is_string = _core_type_is(value, "string")
        if url_is_string:
            valid_url = _core_url_valid(value)
            invalid_url = _core_not(valid_url)
            if invalid_url:
                field_title = _core_get(field, "title", None)
                message = _core_string_format("Invalid URL for '{}': Invalid URL format. Expected a valid URL like https://example.com. Use a valid URL format (e.g., https://example.com). You provided: {}.", field_title, value)
                error = _core_validation_error(message)
                raise error
            else:
                pass
        else:
            pass
        return None
    else:
        pass
    date_types = []
    date_types.append("date")
    date_types.append("datetime")
    is_date_type = _core_contains(date_types, type_name)
    is_native_date = _core_type_is(value, "date")
    native_date_value = _core_and(is_date_type, is_native_date)
    if native_date_value:
        return None
    else:
        pass
    range_types = []
    range_types.append("dateRange")
    range_types.append("datetimeRange")
    is_range_type = _core_contains(range_types, type_name)
    is_range_object = _core_type_is(value, "object")
    range_object = _core_and(is_range_type, is_range_object)
    if range_object:
        has_start = _core_map_contains(value, "start")
        has_end = _core_map_contains(value, "end")
        has_bounds = _core_and(has_start, has_end)
        if has_bounds:
            return None
        else:
            pass
    else:
        pass
    string_types = []
    string_types.append("string")
    string_types.append("code")
    string_types.append("date")
    string_types.append("datetime")
    string_types.append("dateRange")
    string_types.append("datetimeRange")
    is_string_type = _core_contains(string_types, type_name)
    if is_string_type:
        is_string = _core_type_is(value, "string")
        not_string = _core_not(is_string)
        if not_string:
            message = _core_string_format("Validation failed: Expected '{}' to be a {}", field_name, type_name)
            error = _core_validation_error(message)
            raise error
        else:
            pass
        _validate_string_constraints_impl(value, field)
        return None
    else:
        pass
    is_number_type = _core_eq(type_name, "number")
    if is_number_type:
        is_number = _core_type_is(value, "number")
        not_number = _core_not(is_number)
        if not_number:
            message = _core_string_format("Validation failed: Expected '{}' to be a number", field_name)
            error = _core_validation_error(message)
            raise error
        else:
            pass
        _validate_number_constraints_impl(value, field)
        return None
    else:
        pass
    is_boolean_type = _core_eq(type_name, "boolean")
    if is_boolean_type:
        is_boolean = _core_type_is(value, "boolean")
        not_boolean = _core_not(is_boolean)
        if not_boolean:
            message = _core_string_format("Validation failed: Expected '{}' to be a boolean", field_name)
            error = _core_validation_error(message)
            raise error
        else:
            pass
        return None
    else:
        pass
    is_class_type = _core_eq(type_name, "class")
    if is_class_type:
        is_class_string = _core_type_is(value, "string")
        not_class_string = _core_not(is_class_string)
        if not_class_string:
            message = _core_string_format("Validation failed: Expected '{}' to be a class", field_name)
            error = _core_validation_error(message)
            raise error
        else:
            pass
        options = _core_get(typ, "options", None)
        has_options = _core_truthy(options)
        if has_options:
            known_class = _core_contains(options, value)
            unknown_class = _core_not(known_class)
            if unknown_class:
                message = _core_string_format("{} must be one of {}", path, options)
                error = _core_validation_error(message)
                raise error
            else:
                pass
        else:
            pass
        return None
    else:
        pass
    is_json_type = _core_eq(type_name, "json")
    if is_json_type:
        is_json = _core_type_is(value, "json")
        not_json = _core_not(is_json)
        if not_json:
            message = _core_string_format("Validation failed: Expected '{}' to be JSON", field_name)
            error = _core_validation_error(message)
            raise error
        else:
            pass
        return None
    else:
        pass
    is_object_type = _core_eq(type_name, "object")
    if is_object_type:
        is_object = _core_type_is(value, "object")
        not_object = _core_not(is_object)
        if not_object:
            message = _core_string_format("{} must be an object", path)
            error = _core_validation_error(message)
            raise error
        else:
            pass
        nested_map = _core_get(typ, "fields", None)
        has_nested = _core_truthy(nested_map)
        if has_nested:
            nested_fields = _validate_keyed_fields_impl(nested_map)
            _validate_fields_impl(nested_fields, value, path)
        else:
            pass
        return None
    else:
        pass
    return None


def _regex_node(k: Any) -> Any:
    _core_coverage_mark("_regex_node")
    t1 = {}
    t1["k"] = k
    return t1


def _regex_literal(c: Any) -> Any:
    _core_coverage_mark("_regex_literal")
    t1 = {}
    t1["k"] = "char"
    t1["c"] = c
    return t1


def _schema_nullable_optional_impl(schema: Any, field: Field, options: Any) -> Any:
    _core_coverage_mark("_schema_nullable_optional_impl")
    is_optional = _core_get(field, "is_optional", False)
    strict_camel = _core_get(options, "strictStructuredOutputs", False)
    strict_snake = _core_get(options, "strict_structured_outputs", False)
    strict = _core_or(strict_camel, strict_snake)
    make_nullable = _core_and(is_optional, strict)
    if make_nullable:
        schema_type = _core_get(schema, "type", None)
        type_is_list = _core_type_is(schema_type, "list")
        if type_is_list:
            has_null_type = _core_contains(schema_type, "null")
            needs_null_type = _core_not(has_null_type)
            if needs_null_type:
                schema_type.append("null")
            else:
                pass
        else:
            nullable_type = []
            nullable_type.append(schema_type)
            nullable_type.append("null")
            schema["type"] = nullable_type
        enum_values = _core_get(schema, "enum", None)
        enum_is_list = _core_type_is(enum_values, "list")
        if enum_is_list:
            none = _core_none()
            enum_has_null = _core_contains(enum_values, none)
            enum_needs_null = _core_not(enum_has_null)
            if enum_needs_null:
                enum_values.append(none)
            else:
                pass
        else:
            pass
    else:
        pass
    return schema


def _regex_scan_groups(u: Any) -> Any:
    _core_coverage_mark("_regex_scan_groups")
    c = _core_none()
    count = _core_none()
    i = _core_none()
    ids = _core_none()
    inside = _core_none()
    name = _core_none()
    named = _core_none()
    names = _core_none()
    parser = _core_none()
    special = _core_none()
    count = 0
    i = 0
    inside = False
    t1 = {}
    names = t1
    while True:
        t2 = _core_len(u)
        t3 = _core_lt(i, t2)
        t4 = _core_not(t3)
        if t4:
            break
        else:
            pass
        t5 = _core_get(u, i, None)
        c = t5
        t6 = _core_add(i, 1)
        i = t6
        t7 = _core_eq(c, 92)
        if t7:
            t8 = _core_add(i, 1)
            i = t8
            continue
        else:
            pass
        t9 = _core_eq(c, 91)
        if t9:
            inside = True
        else:
            pass
        t10 = _core_eq(c, 93)
        if t10:
            inside = False
        else:
            pass
        t11 = _core_eq(c, 40)
        t12 = t11
        if t12:
            t13 = _core_not(inside)
            t12 = t13
        else:
            pass
        if t12:
            t14 = _core_len(u)
            t15 = _core_lt(i, t14)
            t16 = t15
            if t16:
                t17 = _core_get(u, i, None)
                t18 = _core_eq(t17, 63)
                t16 = t18
            else:
                pass
            special = t16
            t19 = special
            if t19:
                t20 = _core_add(i, 2)
                t21 = _core_len(u)
                t22 = _core_lt(t20, t21)
                t19 = t22
            else:
                pass
            if t19:
                t23 = _core_add(i, 1)
                t24 = _core_get(u, t23, None)
                t25 = _core_eq(t24, 60)
                t19 = t25
            else:
                pass
            if t19:
                t26 = _core_add(i, 2)
                t27 = _core_get(u, t26, None)
                t28 = _core_ne(t27, 61)
                t19 = t28
            else:
                pass
            if t19:
                t29 = _core_add(i, 2)
                t30 = _core_get(u, t29, None)
                t31 = _core_ne(t30, 33)
                t19 = t31
            else:
                pass
            named = t19
            t32 = _core_not(special)
            t33 = t32
            t34 = _core_not(t33)
            if t34:
                t33 = named
            else:
                pass
            if t33:
                t35 = _core_add(count, 1)
                count = t35
                if named:
                    t36 = {}
                    t36["u"] = u
                    t37 = _core_add(i, 2)
                    t36["p"] = t37
                    parser = t36
                    t38 = _regex_read_name(parser)
                    name = t38
                    t39 = _core_get(parser, "p", None)
                    i = t39
                    t40 = _core_get(names, name, None)
                    ids = t40
                    t41 = _core_none()
                    t42 = _core_eq(ids, t41)
                    if t42:
                        t43 = []
                        ids = t43
                    else:
                        pass
                    ids.append(count)
                    names[name] = ids
                else:
                    pass
            else:
                pass
        else:
            pass
    t44 = {}
    t44["count"] = count
    t44["names"] = names
    return t44


def _evidence_schema_impl(typ: FieldType) -> Any:
    _core_coverage_mark("_evidence_schema_impl")
    name = _core_get(typ, "name", None)
    labels = _core_get(typ, "options", None)
    p = {}
    p["type"] = "number"
    p["minimum"] = 0
    p["maximum"] = 1
    props = {}
    is_boolean = _core_eq(name, "boolean")
    score = _core_eq(name, "score")
    box = _core_eq(name, "box")
    required = []
    if box:
        coordinates = _box_schema_impl()
        evidence = _core_get(typ, "evidence", None)
        plain = _core_is_none(evidence)
        if plain:
            array = _core_get(typ, "is_array", False)
            if array:
                wrapped = {}
                wrapped["type"] = "array"
                wrapped["items"] = coordinates
                return wrapped
            else:
                pass
            return coordinates
        else:
            pass
        props["box"] = coordinates
        required.append("box")
    else:
        if is_boolean:
            props["probability"] = p
            required.append("probability")
        else:
            distribution = {}
            if score:
                distribution["type"] = "array"
                distribution["items"] = p
                count = _core_len(labels)
                distribution["minItems"] = count
                distribution["maxItems"] = count
                order = _core_string_join(", ", labels)
                hint = _core_string_format("Probabilities in rubric order, lowest to highest: {}", order)
                distribution["description"] = hint
            else:
                distribution["type"] = "object"
                ps = {}
                for label in labels:
                    ps[label] = p
                distribution["properties"] = ps
                distribution["required"] = labels
                distribution["additionalProperties"] = False
            props["probabilities"] = distribution
            required.append("probabilities")
    schema = {}
    schema["type"] = "object"
    schema["properties"] = props
    schema["required"] = required
    schema["additionalProperties"] = False
    evidence = _core_get(typ, "evidence", None)
    policy = _core_get(evidence, "onRefusal", "throw")
    return_policy = _core_eq(policy, "return")
    if return_policy:
        status = {}
        status["type"] = "string"
        answered = []
        answered.append("answered")
        status["enum"] = answered
        props["status"] = status
        required.append("status")
        schema["required"] = required
        if box:
            required = []
            required.append("status")
            required.append("box")
            schema["required"] = required
        else:
            pass
        refused = {}
        refused["type"] = "object"
        refusal_props = {}
        refusal_status = {}
        refusal_status["type"] = "string"
        tags = []
        tags.append("refused")
        refusal_status["enum"] = tags
        refusal_props["status"] = refusal_status
        refused["properties"] = refusal_props
        keys = []
        keys.append("status")
        refused["required"] = keys
        refused["additionalProperties"] = False
        alternatives = []
        alternatives.append(schema)
        alternatives.append(refused)
        schema = {}
        schema["anyOf"] = alternatives
    else:
        pass
    array = _core_get(typ, "is_array", False)
    if array:
        wrapped = {}
        wrapped["type"] = "array"
        wrapped["items"] = schema
        schema = wrapped
    else:
        pass
    return schema


def _schema_object_from_fields_impl(fields_map: Any, is_nested: bool, options: Any) -> Any:
    _core_coverage_mark("_schema_object_from_fields_impl")
    schema = {}
    properties = {}
    required = []
    schema["type"] = "object"
    schema["properties"] = properties
    schema["required"] = required
    schema["additionalProperties"] = False
    fields = _core_fields_from_map(fields_map)
    for field in fields:
        is_internal = _core_get(field, "is_internal", False)
        include = _core_not(is_internal)
        if include:
            field_name = _core_get(field, "name", None)
            field_schema = _schema_field_schema_impl(field, is_nested, options)
            properties[field_name] = field_schema
            is_required = _schema_required_impl(field, options)
            if is_required:
                required.append(field_name)
            else:
                pass
        else:
            pass
    return schema


def _schema_field_schema_impl(field: Field, is_nested: bool, options: Any) -> Any:
    _core_coverage_mark("_schema_field_schema_impl")
    typ = _core_get(field, "type", None)
    type_name = _core_get(typ, "name", None)
    decision = _evidence_is_type_impl(typ)
    if decision:
        box = _core_eq(type_name, "box")
        array = _core_get(typ, "is_array", False)
        if box:
            item_field = _core_field_item(field)
            typ = _core_get(item_field, "type", None)
        else:
            pass
        schema = _evidence_schema_impl(typ)
        decision_mode = _core_get(options, "decisionMode", "request")
        result_mode = _core_eq(decision_mode, "result")
        if result_mode:
            schema = _evidence_result_schema_impl(typ)
        else:
            pass
        description = _signature_describe_field_values_impl(field)
        if result_mode:
            description = _core_coalesce(description, "")
        else:
            pass
        if box:
            hint = "Return normalized top, bottom, left and right edges in [0, 1], measured from the image top-left; top < bottom and left < right."
            if result_mode:
                hint = ""
            else:
                pass
            has_description = _core_truthy(description)
            if has_description:
                has_hint = _core_truthy(hint)
                if has_hint:
                    description = _core_string_format("{} {}", description, hint)
                else:
                    pass
            else:
                description = hint
        else:
            pass
        schema["description"] = description
        box_array = _core_and(box, array)
        if box_array:
            wrapped = {}
            wrapped["type"] = "array"
            wrapped["items"] = schema
            schema = wrapped
        else:
            pass
        nullable = _schema_nullable_optional_impl(schema, field, options)
        return nullable
    else:
        pass
    media_types = []
    media_types.append("image")
    media_types.append("audio")
    media_types.append("file")
    is_media = _core_contains(media_types, type_name)
    nested_media = _core_and(is_nested, is_media)
    if nested_media:
        message = _core_string_format("Media type '{}' is not allowed in nested object fields", type_name)
        error = _core_validation_error(message)
        raise error
    else:
        pass
    schema = {}
    field_description = _signature_describe_field_values_impl(field)
    description = _schema_enhance_description_impl(field_description, typ)
    has_description = _core_truthy(description)
    if has_description:
        schema["description"] = description
    else:
        pass
    is_array = _core_get(typ, "is_array", False)
    if is_array:
        schema["type"] = "array"
        fields_map = _core_get(typ, "fields", None)
        has_fields = _core_truthy(fields_map)
        if has_fields:
            items = _schema_object_from_fields_impl(fields_map, True, options)
            type_description = _core_get(typ, "description", None)
            has_type_description = _core_truthy(type_description)
            if has_type_description:
                items["description"] = type_description
            else:
                pass
            schema["items"] = items
            nullable = _schema_nullable_optional_impl(schema, field, options)
            return nullable
        else:
            pass
        is_class = _core_eq(type_name, "class")
        if is_class:
            items = {}
            items["type"] = "string"
            class_options = _core_get(typ, "options", None)
            items["enum"] = class_options
            schema["items"] = items
            nullable = _schema_nullable_optional_impl(schema, field, options)
            return nullable
        else:
            pass
        items = {}
        flexible_string = _schema_flexible_json_as_string_impl(typ, options)
        if flexible_string:
            items["type"] = "string"
            type_description = _core_get(typ, "description", None)
            item_base_description = _core_coalesce(type_description, field_description)
            item_description = _schema_enhance_description_impl(item_base_description, typ)
            json_description = _core_description_append(item_description, "Return this field as a JSON-encoded string that can be parsed with JSON.parse.")
            items["description"] = json_description
        else:
            json_type = _schema_json_type_impl(type_name)
            items["type"] = json_type
            type_description = _core_get(typ, "description", None)
            item_base_description = _core_coalesce(type_description, field_description)
            item_description = _schema_enhance_description_impl(item_base_description, typ)
            has_item_description = _core_truthy(item_description)
            if has_item_description:
                items["description"] = item_description
            else:
                pass
        items_with_constraints = _schema_apply_constraints_impl(items, typ)
        schema["items"] = items_with_constraints
        nullable = _schema_nullable_optional_impl(schema, field, options)
        return nullable
    else:
        pass
    fields_map = _core_get(typ, "fields", None)
    is_object = _core_eq(type_name, "object")
    has_fields = _core_truthy(fields_map)
    is_shaped_object = _core_and(is_object, has_fields)
    if is_shaped_object:
        object_schema = _schema_object_from_fields_impl(fields_map, True, options)
        updated = _core_map_update(schema, object_schema)
        nullable = _schema_nullable_optional_impl(updated, field, options)
        return nullable
    else:
        pass
    is_class = _core_eq(type_name, "class")
    if is_class:
        schema["type"] = "string"
        class_options = _core_get(typ, "options", None)
        schema["enum"] = class_options
        nullable = _schema_nullable_optional_impl(schema, field, options)
        return nullable
    else:
        pass
    flexible_string = _schema_flexible_json_as_string_impl(typ, options)
    if flexible_string:
        schema["type"] = "string"
        json_description = _core_description_append(description, "Return this field as a JSON-encoded string that can be parsed with JSON.parse.")
        schema["description"] = json_description
        nullable = _schema_nullable_optional_impl(schema, field, options)
        return nullable
    else:
        pass
    json_type = _schema_json_type_impl(type_name)
    schema["type"] = json_type
    is_audio = _core_eq(type_name, "audio")
    if is_audio:
        audio_description = _core_description_append(description, "Return plain text to synthesize as speech; do not return audio bytes or JSON audio objects.")
        schema["description"] = audio_description
    else:
        pass
    schema_with_constraints = _schema_apply_constraints_impl(schema, typ)
    nullable = _schema_nullable_optional_impl(schema_with_constraints, field, options)
    return nullable


def _evidence_probability_impl(v: Any, path: str) -> f64:
    _core_coverage_mark("_evidence_probability_impl")
    valid = _core_type_is(v, "number")
    if valid:
        finite = _core_math_is_finite(v)
        low = _core_gte(v, 0)
        high = _core_lte(v, 1)
        range = _core_and(low, high)
        valid = _core_and(finite, range)
    else:
        pass
    invalid = _core_not(valid)
    if invalid:
        message = _core_string_format("Invalid probability for {}", path)
        error = _core_validation_error(message)
        raise error
    else:
        pass
    return v


def _regex_fixed_hex(parser: Any, count: int) -> Any:
    _core_coverage_mark("_regex_fixed_hex")
    value = 0
    read = 0
    while True:
        complete = _core_eq(read, count)
        if complete:
            break
        else:
            pass
        unit = _regex_take(parser)
        digit = _regex_hexdigit(unit)
        invalid = _core_lt(digit, 0)
        if invalid:
            return None
        else:
            pass
        shifted = _core_mul(value, 16)
        integer = _core_math_floor(shifted)
        value = _core_add(integer, digit)
        read = _core_add(read, 1)
    return value


def _regex_unicode_hex(parser: Any) -> Any:
    _core_coverage_mark("_regex_unicode_hex")
    next = _regex_peek(parser)
    braced = _core_eq(next, 123)
    if braced:
        _regex_take(parser)
        point = 0
        has_digit = False
        while True:
            unit = _regex_take(parser)
            closing = _core_eq(unit, 125)
            done = _core_and(closing, has_digit)
            if done:
                return point
            else:
                pass
            digit = _regex_hexdigit(unit)
            invalid = _core_lt(digit, 0)
            if invalid:
                _regex_error("Invalid Unicode escape")
            else:
                pass
            shifted = _core_mul(point, 16)
            integer = _core_math_floor(shifted)
            point = _core_add(integer, digit)
            outside = _core_gt(point, 1114111)
            if outside:
                _regex_error("Invalid Unicode code point")
            else:
                pass
            has_digit = True
    else:
        pass
    unit = _regex_fixed_hex(parser, 4)
    valid = _core_is_not_none(unit)
    if valid:
        pass
    else:
        _regex_error("Invalid Unicode escape")
    high_start = _core_gte(unit, 55296)
    high_end = _core_lte(unit, 56319)
    is_high = _core_and(high_start, high_end)
    if is_high:
        position = _core_get(parser, "p", None)
        slash = _regex_take(parser)
        kind = _regex_take(parser)
        has_slash = _core_eq(slash, 92)
        has_u = _core_eq(kind, 117)
        escape = _core_and(has_slash, has_u)
        if escape:
            low = _regex_fixed_hex(parser, 4)
            valid_low = _core_is_not_none(low)
            if valid_low:
                pair = _regex_surrogate_pair(unit, low)
                paired = _core_is_not_none(pair)
                if paired:
                    return pair
                else:
                    pass
            else:
                pass
        else:
            pass
        parser["p"] = position
    else:
        pass
    return unit


def _strip_internal_fields_impl(fields: list[Any], values: Any) -> Any:
    _core_coverage_mark("_strip_internal_fields_impl")
    public_values = {}
    for field in fields:
        is_internal = _core_get(field, "is_internal", False)
        is_public = _core_not(is_internal)
        field_name = _core_get(field, "name", None)
        has_value = _core_map_contains(values, field_name)
        keep = _core_and(is_public, has_value)
        if keep:
            field_value = _core_map_get(values, field_name)
            public_values[field_name] = field_value
        else:
            pass
    return public_values


def _validate_keyed_fields_impl(fields_map: Any) -> list[Any]:
    _core_coverage_mark("_validate_keyed_fields_impl")
    out = []
    nested_fields = _core_fields_from_map(fields_map)
    for nested in nested_fields:
        name = _core_get(nested, "name", "")
        typ = _core_get(nested, "type", None)
        optional_snake = _core_get(nested, "is_optional", False)
        optional_value = _core_get(nested, "isOptional", optional_snake)
        optional = _core_truthy(optional_value)
        internal_snake = _core_get(nested, "is_internal", False)
        internal_value = _core_get(nested, "isInternal", internal_snake)
        internal = _core_truthy(internal_value)
        field = {}
        field["name"] = name
        field["title"] = name
        field["type"] = typ
        field["is_optional"] = optional
        field["is_internal"] = internal
        out.append(field)
    return out


def _regex_escaped(s: Any, inside: Any) -> Any:
    _core_coverage_mark("_regex_escaped")
    c = _core_none()
    d = _core_none()
    i = _core_none()
    limit = _core_none()
    n = _core_none()
    name = _core_none()
    start = _core_none()
    value = _core_none()
    t1 = _regex_take(s)
    c = t1
    t2 = _core_lt(c, 0)
    if t2:
        t3 = _core_string_format("Invalid regular expression: {}", "Trailing escape")
        t4 = _core_validation_error(t3)
        raise t4
    else:
        pass
    unicode = _core_get(s, "unicode", False)
    if unicode:
        positive_property = _core_eq(c, 112)
        negative_property = _core_eq(c, 80)
        is_property = _core_or(positive_property, negative_property)
        if is_property:
            property = _regex_property(s, negative_property)
            return property
        else:
            pass
        is_unicode_hex = _core_eq(c, 117)
        if is_unicode_hex:
            point = _regex_unicode_hex(s)
            unicode_literal = _regex_literal(point)
            return unicode_literal
        else:
            pass
    else:
        pass
    t5 = _core_eq(c, 100)
    t6 = t5
    t7 = _core_not(t6)
    if t7:
        t8 = _core_eq(c, 68)
        t6 = t8
    else:
        pass
    t9 = _core_not(t6)
    if t9:
        t10 = _core_eq(c, 119)
        t6 = t10
    else:
        pass
    t11 = _core_not(t6)
    if t11:
        t12 = _core_eq(c, 87)
        t6 = t12
    else:
        pass
    t13 = _core_not(t6)
    if t13:
        t14 = _core_eq(c, 115)
        t6 = t14
    else:
        pass
    t15 = _core_not(t6)
    if t15:
        t16 = _core_eq(c, 83)
        t6 = t16
    else:
        pass
    if t6:
        t17 = {}
        t17["k"] = "class_escape"
        t17["c"] = c
        return t17
    else:
        pass
    t18 = _core_eq(c, 98)
    if t18:
        if inside:
            t19 = _regex_literal(8)
            return t19
        else:
            pass
        t20 = {}
        t20["k"] = "boundary"
        t20["negative"] = False
        return t20
    else:
        pass
    t21 = _core_eq(c, 66)
    t22 = t21
    if t22:
        t23 = _core_not(inside)
        t22 = t23
    else:
        pass
    if t22:
        t24 = {}
        t24["k"] = "boundary"
        t24["negative"] = True
        return t24
    else:
        pass
    t25 = _core_eq(c, 102)
    if t25:
        t26 = _regex_literal(12)
        return t26
    else:
        pass
    t27 = _core_eq(c, 110)
    if t27:
        t28 = _regex_literal(10)
        return t28
    else:
        pass
    t29 = _core_eq(c, 114)
    if t29:
        t30 = _regex_literal(13)
        return t30
    else:
        pass
    t31 = _core_eq(c, 116)
    if t31:
        t32 = _regex_literal(9)
        return t32
    else:
        pass
    t33 = _core_eq(c, 118)
    if t33:
        t34 = _regex_literal(11)
        return t34
    else:
        pass
    t35 = _core_eq(c, 120)
    t36 = t35
    t37 = _core_not(t36)
    if t37:
        t38 = _core_eq(c, 117)
        t36 = t38
    else:
        pass
    if t36:
        n = 2
        t39 = _core_eq(c, 117)
        if t39:
            n = 4
        else:
            pass
        t40 = _core_get(s, "p", None)
        start = t40
        value = 0
        i = 0
        while True:
            t41 = _core_lt(i, n)
            t42 = t41
            if t42:
                t43 = _regex_peek(s)
                t44 = _regex_hexdigit(t43)
                t45 = _core_gte(t44, 0)
                t42 = t45
            else:
                pass
            t46 = _core_not(t42)
            if t46:
                break
            else:
                pass
            t47 = _core_mul(value, 16)
            t48 = _core_math_floor(t47)
            t49 = _regex_take(s)
            t50 = _regex_hexdigit(t49)
            t51 = _core_add(t48, t50)
            value = t51
            t52 = _core_add(i, 1)
            i = t52
        t53 = _core_eq(i, n)
        if t53:
            t54 = _regex_literal(value)
            return t54
        else:
            pass
        if unicode:
            _regex_error("Invalid hexadecimal escape")
        else:
            pass
        s["p"] = start
        t55 = _regex_literal(c)
        return t55
    else:
        pass
    t56 = _core_eq(c, 99)
    if t56:
        t57 = _regex_peek(s)
        d = t57
        t58 = _core_gte(d, 65)
        t59 = t58
        if t59:
            t60 = _core_lte(d, 90)
            t59 = t60
        else:
            pass
        t61 = t59
        t62 = _core_not(t61)
        if t62:
            t63 = _core_gte(d, 97)
            t64 = t63
            if t64:
                t65 = _core_lte(d, 122)
                t64 = t65
            else:
                pass
            t61 = t64
        else:
            pass
        strict_or_letter = _core_or(unicode, t61)
        t66 = _core_not(strict_or_letter)
        if t66:
            t67 = inside
            if t67:
                t68 = _regex_digit(d)
                t69 = t68
                t70 = _core_not(t69)
                if t70:
                    t71 = _core_eq(d, 95)
                    t69 = t71
                else:
                    pass
                t67 = t69
            else:
                pass
            t61 = t67
        else:
            pass
        if t61:
            t72 = _regex_take(s)
            t73 = _core_div(d, 32)
            t74 = _core_math_floor(t73)
            t75 = _core_mul(32, t74)
            t76 = _core_mul(-1, t75)
            t77 = _core_add(d, t76)
            t78 = _core_math_floor(t77)
            t79 = _regex_literal(t78)
            return t79
        else:
            pass
        if unicode:
            _regex_error("Invalid control escape")
        else:
            pass
        t80 = _core_get(s, "p", None)
        t81 = _core_mul(-1, 1)
        t82 = _core_add(t80, t81)
        t83 = _core_math_floor(t82)
        s["p"] = t83
        t84 = _regex_literal(92)
        return t84
    else:
        pass
    t85 = _regex_digit(c)
    if t85:
        t86 = _core_get(s, "p", None)
        start = t86
        t87 = _core_mul(-1, 48)
        t88 = _core_add(c, t87)
        t89 = _core_math_floor(t88)
        value = t89
        while True:
            t90 = _regex_peek(s)
            t91 = _regex_digit(t90)
            t92 = _core_not(t91)
            if t92:
                break
            else:
                pass
            t93 = _core_mul(value, 10)
            t94 = _core_math_floor(t93)
            t95 = _regex_take(s)
            t96 = _core_add(t94, t95)
            t97 = _core_mul(-1, 48)
            t98 = _core_add(t96, t97)
            t99 = _core_math_floor(t98)
            value = t99
        t100 = _core_ne(c, 48)
        t101 = t100
        if t101:
            t102 = _core_not(inside)
            t101 = t102
        else:
            pass
        if t101:
            t103 = _core_get(s, "total", None)
            t104 = _core_lte(value, t103)
            t101 = t104
        else:
            pass
        if t101:
            t105 = {}
            t105["k"] = "ref"
            t106 = []
            t106.append(value)
            t105["ids"] = t106
            return t105
        else:
            pass
        if unicode:
            is_zero = _core_eq(c, 48)
            position = _core_get(s, "p", None)
            single_digit = _core_eq(position, start)
            is_null = _core_and(is_zero, single_digit)
            if is_null:
                null_literal = _regex_literal(0)
                return null_literal
            else:
                pass
            _regex_error("Invalid decimal escape")
        else:
            pass
        s["p"] = start
        t107 = _core_lte(c, 55)
        if t107:
            t108 = _core_mul(-1, 48)
            t109 = _core_add(c, t108)
            t110 = _core_math_floor(t109)
            value = t110
            n = 1
            limit = 3
            t111 = _core_gt(c, 51)
            if t111:
                limit = 2
            else:
                pass
            while True:
                t112 = _core_lt(n, limit)
                t113 = t112
                if t113:
                    t114 = _regex_peek(s)
                    t115 = _core_gte(t114, 48)
                    t113 = t115
                else:
                    pass
                if t113:
                    t116 = _regex_peek(s)
                    t117 = _core_lte(t116, 55)
                    t113 = t117
                else:
                    pass
                t118 = _core_not(t113)
                if t118:
                    break
                else:
                    pass
                t119 = _core_mul(value, 8)
                t120 = _core_math_floor(t119)
                t121 = _regex_take(s)
                t122 = _core_add(t120, t121)
                t123 = _core_mul(-1, 48)
                t124 = _core_add(t122, t123)
                t125 = _core_math_floor(t124)
                value = t125
                t126 = _core_add(n, 1)
                n = t126
            t127 = _regex_literal(value)
            return t127
        else:
            pass
        t128 = _regex_literal(c)
        return t128
    else:
        pass
    t129 = _core_eq(c, 107)
    t130 = t129
    if t130:
        t131 = _core_not(inside)
        t130 = t131
    else:
        pass
    if t130:
        t132 = _core_get(s, "names", None)
        t133 = _core_len(t132)
        t134 = _core_gt(t133, 0)
        t130 = t134
    else:
        pass
    if t130:
        t135 = _regex_take(s)
        t136 = _core_ne(t135, 60)
        if t136:
            t137 = _core_string_format("Invalid regular expression: {}", "Invalid named backreference")
            t138 = _core_validation_error(t137)
            raise t138
        else:
            pass
        t139 = _regex_read_name(s)
        name = t139
        t140 = _core_get(s, "names", None)
        t141 = _core_map_contains(t140, name)
        t142 = _core_not(t141)
        if t142:
            t143 = _core_string_format("Invalid regular expression: {}", "Unknown named backreference")
            t144 = _core_validation_error(t143)
            raise t144
        else:
            pass
        t145 = {}
        t145["k"] = "ref"
        t146 = _core_get(s, "names", None)
        t147 = _core_get(t146, name, None)
        t145["ids"] = t147
        return t145
    else:
        pass
    if unicode:
        ascii = _regex_ascii(c)
        is_syntax = False
        if ascii:
            is_syntax = _core_contains("^$\\.*+?()[]{}|/", ascii)
        else:
            pass
        is_hyphen = _core_eq(c, 45)
        class_hyphen = _core_and(inside, is_hyphen)
        valid_escape = _core_or(is_syntax, class_hyphen)
        if valid_escape:
            pass
        else:
            _regex_error("Invalid identity escape")
    else:
        pass
    t148 = _regex_literal(c)
    return t148


def _schema_to_json_schema_impl(fields: list[Any], schema_title: str, options: Any) -> dict[str, Any]:
    _core_coverage_mark("_schema_to_json_schema_impl")
    schema = {}
    properties = {}
    required = []
    schema["type"] = "object"
    schema["title"] = schema_title
    schema["properties"] = properties
    schema["required"] = required
    schema["additionalProperties"] = False
    for field in fields:
        is_internal = _core_get(field, "is_internal", False)
        include = _core_not(is_internal)
        if include:
            field_name = _core_get(field, "name", None)
            field_schema = _schema_field_schema_impl(field, False, options)
            properties[field_name] = field_schema
            is_required = _schema_required_impl(field, options)
            if is_required:
                required.append(field_name)
            else:
                pass
        else:
            pass
    return schema


def _document_nonempty_string(value: Any) -> bool:
    _core_coverage_mark("_document_nonempty_string")
    is_string = _core_type_is(value, "string")
    if is_string:
        trimmed = str(value).strip("\t\n\x0b\x0c\r \xa0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff")
        nonempty = _core_ne(trimmed, "")
        return nonempty
    else:
        pass
    return False


def _validate_document_input(doc: Any) -> None:
    _core_coverage_mark("_validate_document_input")
    source = _core_get(doc, "source", None)
    has_source = _core_map_contains(doc, "source")
    if has_source:
        pass
    else:
        error = _core_runtime_error("Document input must contain a source")
        raise error
    metadata = _core_json_parse("[\"title\",\"context\"]")
    for key in metadata:
        has = _core_map_contains(doc, key)
        if has:
            value = _core_get(doc, key, None)
            is_string = _core_type_is(value, "string")
            if is_string:
                pass
            else:
                message = _core_string_format("Document {} must be a string", key)
                error = _core_runtime_error(message)
                raise error
        else:
            pass
    has_citations = _core_map_contains(doc, "citations")
    if has_citations:
        citations = _core_get(doc, "citations", None)
        enabled = _core_get(citations, "enabled", None)
        is_bool = _core_type_is(enabled, "boolean")
        if is_bool:
            pass
        else:
            error = _core_runtime_error("Document citations.enabled must be a boolean")
            raise error
    else:
        pass
    source_is_object = _core_type_is(source, "object")
    if source_is_object:
        pass
    else:
        error = _core_runtime_error("Document source must be an object")
        raise error
    type = _core_get(source, "type", "")
    is_text = _core_eq(type, "text")
    if is_text:
        data = _core_get(source, "data", None)
        valid = _document_nonempty_string(data)
        if valid:
            return None
        else:
            pass
        error = _core_runtime_error("Document text must not be empty")
        raise error
    else:
        pass
    is_base64 = _core_eq(type, "base64")
    if is_base64:
        data = _core_get(source, "data", None)
        media_snake = _core_get(source, "media_type", None)
        media = _core_get(source, "mediaType", media_snake)
        pdf = _core_eq(media, "application/pdf")
        nonempty = _document_nonempty_string(data)
        valid = _core_and(pdf, nonempty)
        if valid:
            return None
        else:
            pass
        error = _core_runtime_error("Document base64 source requires PDF data and mediaType application/pdf")
        raise error
    else:
        pass
    is_url = _core_eq(type, "url")
    if is_url:
        url = _core_get(source, "url", None)
        nonempty = _document_nonempty_string(url)
        if nonempty:
            lower = _core_string_lower(url)
            http = _core_string_starts_with(lower, "http://")
            https = _core_string_starts_with(lower, "https://")
            valid = _core_or(http, https)
            if valid:
                return None
            else:
                pass
        else:
            pass
        error = _core_runtime_error("Document URL must use http or https")
        raise error
    else:
        pass
    is_file = _core_eq(type, "file")
    if is_file:
        file_snake = _core_get(source, "file_id", None)
        file = _core_get(source, "fileId", file_snake)
        valid = _document_nonempty_string(file)
        if valid:
            return None
        else:
            pass
        error = _core_runtime_error("Document fileId must not be empty")
        raise error
    else:
        pass
    is_content = _core_eq(type, "content")
    if is_content:
        content = _core_get(source, "content", None)
        is_list = _core_type_is(content, "list")
        valid = False
        if is_list:
            length = _core_len(content)
            valid = _core_gt(length, 0)
            for block in content:
                block_type = _core_get(block, "type", None)
                text = _core_get(block, "text", None)
                is_text = _core_eq(block_type, "text")
                nonempty = _document_nonempty_string(text)
                block_valid = _core_and(is_text, nonempty)
                valid = _core_and(valid, block_valid)
        else:
            pass
        if valid:
            return None
        else:
            pass
        error = _core_runtime_error("Document custom content must contain nonempty text blocks")
        raise error
    else:
        pass
    error = _core_runtime_error("Unsupported document source type")
    raise error


def _evidence_result_schema_impl(typ: FieldType) -> Any:
    _core_coverage_mark("_evidence_result_schema_impl")
    name = _core_get(typ, "name", None)
    levels = _core_get(typ, "options", None)
    evidence = _core_get(typ, "evidence", None)
    is_boolean = _core_eq(name, "boolean")
    score = _core_eq(name, "score")
    p = {}
    p["type"] = "number"
    p["minimum"] = 0
    p["maximum"] = 1
    value = {}
    if is_boolean:
        value["type"] = "boolean"
    else:
        if score:
            value["type"] = "number"
            value["minimum"] = 0
            count = _core_len(levels)
            maximum = _core_add(count, -1)
            value["maximum"] = maximum
        else:
            value["type"] = "string"
            value["enum"] = levels
    box = _core_eq(name, "box")
    if box:
        value = _box_schema_impl()
    else:
        pass
    plain = _core_is_none(evidence)
    plain_value = _core_or(score, box)
    plain_score = _core_and(plain, plain_value)
    schema = value
    rich = _core_not(plain_score)
    if rich:
        schema = {}
        schema["type"] = "object"
        props = {}
        props["value"] = value
        provenance = {}
        provenance["type"] = "object"
        provenance_props = {}
        text = {}
        text["type"] = "string"
        source = {}
        source["type"] = "string"
        sources = []
        sources.append("native")
        sources.append("elicited")
        source["enum"] = sources
        provenance_props["source"] = source
        provenance_props["provider"] = text
        provenance_props["model"] = text
        provenance["properties"] = provenance_props
        provenance_required = []
        provenance_required.append("source")
        provenance_required.append("provider")
        provenance["required"] = provenance_required
        provenance["additionalProperties"] = False
        props["provenance"] = provenance
        not_box = _core_not(box)
        if not_box:
            if is_boolean:
                props["probability"] = p
                props["threshold"] = p
            else:
                ps = {}
                if score:
                    ps["type"] = "array"
                    ps["items"] = p
                    labels = {}
                    labels["type"] = "array"
                    labels["items"] = text
                    props["levels"] = labels
                else:
                    ps["type"] = "object"
                    probability_props = {}
                    for label in levels:
                        probability_props[label] = p
                    ps["properties"] = probability_props
                    ps["required"] = levels
                    ps["additionalProperties"] = False
                props["probabilities"] = ps
        else:
            pass
        required = _core_map_keys(props)
        schema["required"] = required
        schema["properties"] = props
        schema["additionalProperties"] = False
        props["confidence"] = p
        policy = _core_get(evidence, "onRefusal", "throw")
        return_policy = _core_eq(policy, "return")
        if return_policy:
            status = {}
            status["type"] = "string"
            answered = []
            answered.append("answered")
            status["enum"] = answered
            props["status"] = status
            required.append("status")
            schema["required"] = required
            refusal = {}
            refusal["type"] = "object"
            refusal_props = {}
            refusal_status = {}
            refusal_status["type"] = "string"
            refused = []
            refused.append("refused")
            refusal_status["enum"] = refused
            refusal_props["status"] = refusal_status
            refusal_props["provenance"] = provenance
            refusal["properties"] = refusal_props
            refusal_required = []
            refusal_required.append("status")
            refusal_required.append("provenance")
            refusal["required"] = refusal_required
            refusal["additionalProperties"] = False
            alternatives = []
            alternatives.append(schema)
            alternatives.append(refusal)
            schema = {}
            schema["anyOf"] = alternatives
        else:
            pass
    else:
        pass
    array = _core_get(typ, "is_array", False)
    if array:
        wrapped = {}
        wrapped["type"] = "array"
        wrapped["items"] = schema
        schema = wrapped
    else:
        pass
    return schema


def _regex_class_atom(s: Any) -> Any:
    _core_coverage_mark("_regex_class_atom")
    c = _core_none()
    t1 = _regex_take(s)
    c = t1
    t2 = _core_eq(c, 92)
    if t2:
        t3 = _regex_escaped(s, True)
        return t3
    else:
        pass
    t4 = _regex_literal(c)
    return t4


def _regex_character_class(s: Any) -> Any:
    _core_coverage_mark("_regex_character_class")
    first = _core_none()
    last = _core_none()
    negative = _core_none()
    terms = _core_none()
    negative = False
    t1 = []
    terms = t1
    t2 = _regex_peek(s)
    t3 = _core_eq(t2, 94)
    if t3:
        t4 = _regex_take(s)
        negative = True
    else:
        pass
    while True:
        t5 = _regex_peek(s)
        t6 = _core_ne(t5, 93)
        t7 = _core_not(t6)
        if t7:
            break
        else:
            pass
        t8 = _regex_peek(s)
        t9 = _core_lt(t8, 0)
        if t9:
            t10 = _core_string_format("Invalid regular expression: {}", "Unterminated character class")
            t11 = _core_validation_error(t10)
            raise t11
        else:
            pass
        t12 = _regex_class_atom(s)
        first = t12
        t13 = _regex_peek(s)
        t14 = _core_eq(t13, 45)
        t15 = t14
        if t15:
            t16 = _core_get(s, "p", None)
            t17 = _core_add(t16, 1)
            t18 = _core_get(s, "u", None)
            t19 = _core_len(t18)
            t20 = _core_lt(t17, t19)
            t15 = t20
        else:
            pass
        if t15:
            t21 = _core_get(s, "u", None)
            t22 = _core_get(s, "p", None)
            t23 = _core_add(t22, 1)
            t24 = _core_get(t21, t23, None)
            t25 = _core_ne(t24, 93)
            t15 = t25
        else:
            pass
        if t15:
            t26 = _regex_take(s)
            t27 = _regex_class_atom(s)
            last = t27
            t28 = _core_get(first, "k", None)
            t29 = _core_eq(t28, "char")
            t30 = t29
            if t30:
                t31 = _core_get(last, "k", None)
                t32 = _core_eq(t31, "char")
                t30 = t32
            else:
                pass
            if t30:
                t33 = _core_get(first, "c", None)
                t34 = _core_get(last, "c", None)
                t35 = _core_gt(t33, t34)
                if t35:
                    t36 = _core_string_format("Invalid regular expression: {}", "Invalid character range")
                    t37 = _core_validation_error(t36)
                    raise t37
                else:
                    pass
                t38 = {}
                t38["k"] = "range"
                t39 = _core_get(first, "c", None)
                t38["lo"] = t39
                t40 = _core_get(last, "c", None)
                t38["hi"] = t40
                terms.append(t38)
            else:
                unicode = _core_get(s, "unicode", False)
                if unicode:
                    _regex_error("Invalid character class range")
                else:
                    pass
                terms.append(first)
                t41 = _regex_literal(45)
                terms.append(t41)
                terms.append(last)
        else:
            terms.append(first)
    t42 = _regex_take(s)
    t43 = {}
    t43["k"] = "class"
    t43["negative"] = negative
    t43["terms"] = terms
    return t43


def _regex_atom(s: Any) -> Any:
    _core_coverage_mark("_regex_atom")
    c = _core_none()
    candidate = _core_none()
    capture = _core_none()
    child = _core_none()
    direction = _core_none()
    kind = _core_none()
    mode = _core_none()
    name = _core_none()
    negative = _core_none()
    t1 = _regex_take(s)
    c = t1
    t2 = _core_eq(c, 46)
    if t2:
        t3 = _regex_node("dot")
        return t3
    else:
        pass
    t4 = _core_eq(c, 94)
    if t4:
        t5 = _regex_node("start")
        return t5
    else:
        pass
    t6 = _core_eq(c, 36)
    if t6:
        t7 = _regex_node("end")
        return t7
    else:
        pass
    t8 = _core_eq(c, 92)
    if t8:
        t9 = _regex_escaped(s, False)
        return t9
    else:
        pass
    t10 = _core_eq(c, 91)
    if t10:
        t11 = _regex_character_class(s)
        return t11
    else:
        pass
    t12 = _core_eq(c, 42)
    t13 = t12
    t14 = _core_not(t13)
    if t14:
        t15 = _core_eq(c, 43)
        t13 = t15
    else:
        pass
    t16 = _core_not(t13)
    if t16:
        t17 = _core_eq(c, 63)
        t13 = t17
    else:
        pass
    if t13:
        t18 = _core_string_format("Invalid regular expression: {}", "Nothing to repeat")
        t19 = _core_validation_error(t18)
        raise t19
    else:
        pass
    t20 = _core_eq(c, 40)
    if t20:
        kind = "capture"
        negative = False
        direction = 1
        capture = 0
        t21 = _core_none()
        name = t21
        t22 = _regex_peek(s)
        t23 = _core_eq(t22, 63)
        if t23:
            t24 = _regex_take(s)
            t25 = _regex_take(s)
            mode = t25
            t26 = _core_eq(mode, 58)
            if t26:
                kind = "group"
            else:
                t27 = _core_eq(mode, 61)
                t28 = t27
                t29 = _core_not(t28)
                if t29:
                    t30 = _core_eq(mode, 33)
                    t28 = t30
                else:
                    pass
                if t28:
                    kind = "look"
                    t31 = _core_eq(mode, 33)
                    negative = t31
                else:
                    t32 = _core_eq(mode, 60)
                    if t32:
                        t33 = _regex_peek(s)
                        t34 = _core_eq(t33, 61)
                        t35 = t34
                        t36 = _core_not(t35)
                        if t36:
                            t37 = _regex_peek(s)
                            t38 = _core_eq(t37, 33)
                            t35 = t38
                        else:
                            pass
                        if t35:
                            kind = "look"
                            t39 = _regex_take(s)
                            t40 = _core_eq(t39, 33)
                            negative = t40
                            t41 = _core_mul(-1, 1)
                            t42 = _core_math_floor(t41)
                            direction = t42
                        else:
                            t43 = _regex_read_name(s)
                            name = t43
                    else:
                        t44 = _core_string_format("Invalid regular expression: {}", "Invalid group")
                        t45 = _core_validation_error(t44)
                        raise t45
        else:
            pass
        t46 = _core_eq(kind, "capture")
        if t46:
            t47 = _core_get(s, "next", None)
            t48 = _core_add(t47, 1)
            s["next"] = t48
            t49 = _core_get(s, "next", None)
            capture = t49
        else:
            pass
        t50 = _regex_alternative(s)
        child = t50
        t51 = _regex_take(s)
        t52 = _core_ne(t51, 41)
        if t52:
            t53 = _core_string_format("Invalid regular expression: {}", "Unterminated group")
            t54 = _core_validation_error(t53)
            raise t54
        else:
            pass
        t55 = {}
        t55["k"] = kind
        t55["child"] = child
        t55["id"] = capture
        t55["negative"] = negative
        t55["direction"] = direction
        t55["name"] = name
        return t55
    else:
        pass
    unicode = _core_get(s, "unicode", False)
    if unicode:
        open_brace = _core_eq(c, 123)
        close_brace = _core_eq(c, 125)
        close_class = _core_eq(c, 93)
        brace = _core_or(open_brace, close_brace)
        unescaped = _core_or(brace, close_class)
        if unescaped:
            _regex_error("Unescaped syntax character")
        else:
            pass
    else:
        pass
    t56 = _core_eq(c, 123)
    if t56:
        t57 = _core_get(s, "p", None)
        t58 = _core_mul(-1, 1)
        t59 = _core_add(t57, t58)
        t60 = _core_math_floor(t59)
        s["p"] = t60
        t61 = _regex_node("empty")
        t62 = _regex_quantifier(s, t61)
        candidate = t62
        t63 = _core_get(candidate, "k", None)
        t64 = _core_eq(t63, "repeat")
        if t64:
            t65 = _core_string_format("Invalid regular expression: {}", "Nothing to repeat")
            t66 = _core_validation_error(t65)
            raise t66
        else:
            pass
        t67 = _regex_take(s)
    else:
        pass
    t68 = _regex_literal(c)
    return t68


def _regex_quantifier(s: Any, child: Any) -> Any:
    _core_coverage_mark("_regex_quantifier")
    c = _core_none()
    hi = _core_none()
    lazy = _core_none()
    lo = _core_none()
    start = _core_none()
    t1 = _core_get(s, "p", None)
    start = t1
    t2 = _regex_peek(s)
    c = t2
    lo = 0
    t3 = _core_mul(-1, 1)
    t4 = _core_math_floor(t3)
    hi = t4
    t5 = _core_eq(c, 42)
    if t5:
        t6 = _regex_take(s)
    else:
        t7 = _core_eq(c, 43)
        if t7:
            t8 = _regex_take(s)
            lo = 1
        else:
            t9 = _core_eq(c, 63)
            if t9:
                t10 = _regex_take(s)
                hi = 1
            else:
                t11 = _core_eq(c, 123)
                if t11:
                    t12 = _regex_take(s)
                    t13 = _regex_peek(s)
                    t14 = _regex_digit(t13)
                    t15 = _core_not(t14)
                    if t15:
                        s["p"] = start
                        return child
                    else:
                        pass
                    while True:
                        t16 = _regex_peek(s)
                        t17 = _regex_digit(t16)
                        t18 = _core_not(t17)
                        if t18:
                            break
                        else:
                            pass
                        t19 = _core_mul(lo, 10)
                        t20 = _core_math_floor(t19)
                        t21 = _regex_take(s)
                        t22 = _core_add(t20, t21)
                        t23 = _core_mul(-1, 48)
                        t24 = _core_add(t22, t23)
                        t25 = _core_math_floor(t24)
                        lo = t25
                    hi = lo
                    t26 = _regex_peek(s)
                    t27 = _core_eq(t26, 44)
                    if t27:
                        t28 = _regex_take(s)
                        t29 = _core_mul(-1, 1)
                        t30 = _core_math_floor(t29)
                        hi = t30
                        t31 = _regex_peek(s)
                        t32 = _regex_digit(t31)
                        if t32:
                            hi = 0
                            while True:
                                t33 = _regex_peek(s)
                                t34 = _regex_digit(t33)
                                t35 = _core_not(t34)
                                if t35:
                                    break
                                else:
                                    pass
                                t36 = _core_mul(hi, 10)
                                t37 = _core_math_floor(t36)
                                t38 = _regex_take(s)
                                t39 = _core_add(t37, t38)
                                t40 = _core_mul(-1, 48)
                                t41 = _core_add(t39, t40)
                                t42 = _core_math_floor(t41)
                                hi = t42
                        else:
                            pass
                    else:
                        pass
                    t43 = _regex_peek(s)
                    t44 = _core_ne(t43, 125)
                    if t44:
                        s["p"] = start
                        return child
                    else:
                        pass
                    t45 = _regex_take(s)
                    t46 = _core_gte(hi, 0)
                    t47 = t46
                    if t47:
                        t48 = _core_lt(hi, lo)
                        t47 = t48
                    else:
                        pass
                    if t47:
                        t49 = _core_string_format("Invalid regular expression: {}", "Invalid quantifier range")
                        t50 = _core_validation_error(t49)
                        raise t50
                    else:
                        pass
                else:
                    return child
    t51 = _core_get(child, "k", None)
    t52 = _core_eq(t51, "start")
    t53 = t52
    t54 = _core_not(t53)
    if t54:
        t55 = _core_get(child, "k", None)
        t56 = _core_eq(t55, "end")
        t53 = t56
    else:
        pass
    t57 = _core_not(t53)
    if t57:
        t58 = _core_get(child, "k", None)
        t59 = _core_eq(t58, "boundary")
        t53 = t59
    else:
        pass
    t60 = _core_not(t53)
    if t60:
        t61 = _core_get(child, "k", None)
        t62 = _core_eq(t61, "look")
        t63 = t62
        if t63:
            t64 = _core_get(child, "direction", None)
            t65 = _core_mul(-1, 1)
            t66 = _core_math_floor(t65)
            t67 = _core_eq(t64, t66)
            unicode = _core_get(s, "unicode", False)
            t63 = _core_or(t67, unicode)
        else:
            pass
        t53 = t63
    else:
        pass
    if t53:
        t68 = _core_string_format("Invalid regular expression: {}", "Invalid quantified assertion")
        t69 = _core_validation_error(t68)
        raise t69
    else:
        pass
    lazy = False
    t70 = _regex_peek(s)
    t71 = _core_eq(t70, 63)
    if t71:
        t72 = _regex_take(s)
        lazy = True
    else:
        pass
    t73 = {}
    t73["k"] = "repeat"
    t73["child"] = child
    t73["lo"] = lo
    t73["hi"] = hi
    t73["lazy"] = lazy
    return t73


def _regex_alternative(s: Any) -> Any:
    _core_coverage_mark("_regex_alternative")
    choices = _core_none()
    terms = _core_none()
    t1 = []
    choices = t1
    t2 = []
    terms = t2
    while True:
        t3 = _regex_peek(s)
        t4 = _core_gte(t3, 0)
        t5 = t4
        if t5:
            t6 = _regex_peek(s)
            t7 = _core_ne(t6, 41)
            t5 = t7
        else:
            pass
        t8 = _core_not(t5)
        if t8:
            break
        else:
            pass
        t9 = _regex_peek(s)
        t10 = _core_eq(t9, 124)
        if t10:
            t11 = _regex_take(s)
            t12 = {}
            t12["k"] = "seq"
            t12["terms"] = terms
            choices.append(t12)
            t13 = []
            terms = t13
        else:
            t14 = _regex_atom(s)
            t15 = _regex_quantifier(s, t14)
            terms.append(t15)
    t16 = {}
    t16["k"] = "seq"
    t16["terms"] = terms
    choices.append(t16)
    t17 = {}
    t17["k"] = "alt"
    t17["terms"] = choices
    return t17


def _regex_word(c: Any) -> Any:
    _core_coverage_mark("_regex_word")
    t1 = _core_gte(c, 48)
    t2 = t1
    if t2:
        t3 = _core_lte(c, 57)
        t2 = t3
    else:
        pass
    t4 = t2
    t5 = _core_not(t4)
    if t5:
        t6 = _core_gte(c, 65)
        t7 = t6
        if t7:
            t8 = _core_lte(c, 90)
            t7 = t8
        else:
            pass
        t4 = t7
    else:
        pass
    t9 = _core_not(t4)
    if t9:
        t10 = _core_gte(c, 97)
        t11 = t10
        if t11:
            t12 = _core_lte(c, 122)
            t11 = t12
        else:
            pass
        t4 = t11
    else:
        pass
    t13 = _core_not(t4)
    if t13:
        t14 = _core_eq(c, 95)
        t4 = t14
    else:
        pass
    return t4


def _regex_space(c: Any) -> Any:
    _core_coverage_mark("_regex_space")
    t1 = _core_eq(c, 9)
    t2 = t1
    t3 = _core_not(t2)
    if t3:
        t4 = _core_eq(c, 10)
        t2 = t4
    else:
        pass
    t5 = _core_not(t2)
    if t5:
        t6 = _core_eq(c, 11)
        t2 = t6
    else:
        pass
    t7 = _core_not(t2)
    if t7:
        t8 = _core_eq(c, 12)
        t2 = t8
    else:
        pass
    t9 = _core_not(t2)
    if t9:
        t10 = _core_eq(c, 13)
        t2 = t10
    else:
        pass
    t11 = _core_not(t2)
    if t11:
        t12 = _core_eq(c, 32)
        t2 = t12
    else:
        pass
    t13 = _core_not(t2)
    if t13:
        t14 = _core_eq(c, 160)
        t2 = t14
    else:
        pass
    t15 = _core_not(t2)
    if t15:
        t16 = _core_eq(c, 5760)
        t2 = t16
    else:
        pass
    t17 = _core_not(t2)
    if t17:
        t18 = _core_gte(c, 8192)
        t19 = t18
        if t19:
            t20 = _core_lte(c, 8202)
            t19 = t20
        else:
            pass
        t2 = t19
    else:
        pass
    t21 = _core_not(t2)
    if t21:
        t22 = _core_eq(c, 8232)
        t2 = t22
    else:
        pass
    t23 = _core_not(t2)
    if t23:
        t24 = _core_eq(c, 8233)
        t2 = t24
    else:
        pass
    t25 = _core_not(t2)
    if t25:
        t26 = _core_eq(c, 8239)
        t2 = t26
    else:
        pass
    t27 = _core_not(t2)
    if t27:
        t28 = _core_eq(c, 8287)
        t2 = t28
    else:
        pass
    t29 = _core_not(t2)
    if t29:
        t30 = _core_eq(c, 12288)
        t2 = t30
    else:
        pass
    t31 = _core_not(t2)
    if t31:
        t32 = _core_eq(c, 65279)
        t2 = t32
    else:
        pass
    return t2


def _regex_member(n: Any, c: Any) -> Any:
    _core_coverage_mark("_regex_member")
    e = _core_none()
    k = _core_none()
    term = _core_none()
    yes = _core_none()
    t1 = _core_get(n, "k", None)
    k = t1
    t2 = _core_eq(k, "char")
    if t2:
        t3 = _core_get(n, "c", None)
        t4 = _core_eq(c, t3)
        return t4
    else:
        pass
    t5 = _core_eq(k, "range")
    if t5:
        t6 = _core_get(n, "lo", None)
        t7 = _core_gte(c, t6)
        t8 = t7
        if t8:
            t9 = _core_get(n, "hi", None)
            t10 = _core_lte(c, t9)
            t8 = t10
        else:
            pass
        return t8
    else:
        pass
    t11 = _core_eq(k, "dot")
    if t11:
        t12 = _core_ne(c, 10)
        t13 = t12
        if t13:
            t14 = _core_ne(c, 13)
            t13 = t14
        else:
            pass
        if t13:
            t15 = _core_ne(c, 8232)
            t13 = t15
        else:
            pass
        if t13:
            t16 = _core_ne(c, 8233)
            t13 = t16
        else:
            pass
        return t13
    else:
        pass
    t17 = _core_eq(k, "class_escape")
    if t17:
        t18 = _core_get(n, "c", None)
        e = t18
        yes = False
        t19 = _core_eq(e, 100)
        t20 = t19
        t21 = _core_not(t20)
        if t21:
            t22 = _core_eq(e, 68)
            t20 = t22
        else:
            pass
        if t20:
            t23 = _regex_digit(c)
            yes = t23
        else:
            pass
        t24 = _core_eq(e, 119)
        t25 = t24
        t26 = _core_not(t25)
        if t26:
            t27 = _core_eq(e, 87)
            t25 = t27
        else:
            pass
        if t25:
            t28 = _regex_word(c)
            yes = t28
        else:
            pass
        t29 = _core_eq(e, 115)
        t30 = t29
        t31 = _core_not(t30)
        if t31:
            t32 = _core_eq(e, 83)
            t30 = t32
        else:
            pass
        if t30:
            t33 = _regex_space(c)
            yes = t33
        else:
            pass
        t34 = _core_eq(e, 68)
        t35 = t34
        t36 = _core_not(t35)
        if t36:
            t37 = _core_eq(e, 87)
            t35 = t37
        else:
            pass
        t38 = _core_not(t35)
        if t38:
            t39 = _core_eq(e, 83)
            t35 = t39
        else:
            pass
        if t35:
            t40 = _core_not(yes)
            return t40
        else:
            pass
        return yes
    else:
        pass
    is_property = _core_eq(k, "property")
    if is_property:
        ranges = _core_get(n, "ranges", None)
        member = _regex_range_contains(ranges, c)
        negative = _core_get(n, "negative", None)
        matches = _core_ne(member, negative)
        return matches
    else:
        pass
    t41 = _core_eq(k, "class")
    if t41:
        yes = False
        t42 = _core_get(n, "terms", None)
        for iter_43 in t42:
            term = iter_43
            t44 = _regex_member(term, c)
            if t44:
                yes = True
            else:
                pass
        t45 = _core_get(n, "negative", None)
        if t45:
            t46 = _core_not(yes)
            return t46
        else:
            pass
        return yes
    else:
        pass
    return False


def _regex_state(pos: Any, caps: Any) -> Any:
    _core_coverage_mark("_regex_state")
    t1 = {}
    t1["pos"] = pos
    t2 = _regex_copy_map(caps)
    t1["caps"] = t2
    return t1


def _regex_capture_ids(n: Any) -> Any:
    _core_coverage_mark("_regex_capture_ids")
    i = _core_none()
    k = _core_none()
    out = _core_none()
    term = _core_none()
    t1 = []
    out = t1
    t2 = _core_get(n, "k", None)
    k = t2
    t3 = _core_eq(k, "capture")
    if t3:
        t4 = _core_get(n, "id", None)
        out.append(t4)
    else:
        pass
    t5 = _core_map_contains(n, "child")
    if t5:
        t6 = _core_get(n, "child", None)
        t7 = _regex_capture_ids(t6)
        for iter_8 in t7:
            i = iter_8
            out.append(i)
    else:
        pass
    t9 = _core_eq(k, "seq")
    t10 = t9
    t11 = _core_not(t10)
    if t11:
        t12 = _core_eq(k, "alt")
        t10 = t12
    else:
        pass
    if t10:
        t13 = _core_get(n, "terms", None)
        for iter_14 in t13:
            term = iter_14
            t15 = _regex_capture_ids(term)
            for iter_16 in t15:
                i = iter_16
                out.append(i)
    else:
        pass
    return out


def _regex_push(stack: Any, top: Any, value: Any) -> Any:
    _core_coverage_mark("_regex_push")
    t1 = _core_string_format("{}", top)
    stack[t1] = value
    t2 = _core_add(top, 1)
    return t2


def _regex_task(n: Any, next: Any) -> Any:
    _core_coverage_mark("_regex_task")
    t1 = {}
    t1["node"] = n
    t1["next"] = next
    return t1


def _regex_frame(todo: Any, st: Any) -> Any:
    _core_coverage_mark("_regex_frame")
    t1 = {}
    t1["todo"] = todo
    t1["st"] = st
    return t1


def _regex_search(n: Any, u: Any, initial: Any, d: Any) -> Any:
    _core_coverage_mark("_regex_search")
    accept = _core_none()
    after = _core_none()
    at = _core_none()
    before = _core_none()
    begin = _core_none()
    caps = _core_none()
    capture = _core_none()
    capture_id = _core_none()
    clean = _core_none()
    copied = _core_none()
    count = _core_none()
    current = _core_none()
    end = _core_none()
    equal = _core_none()
    hi = _core_none()
    i = _core_none()
    k = _core_none()
    lo = _core_none()
    matched = _core_none()
    more = _core_none()
    moreframe = _core_none()
    next = _core_none()
    nextcount = _core_none()
    p = _core_none()
    pending = _core_none()
    repeat = _core_none()
    rest = _core_none()
    size = _core_none()
    st = _core_none()
    terms = _core_none()
    todo = _core_none()
    top = _core_none()
    yes = _core_none()
    t1 = {}
    t2 = _core_none()
    t3 = _regex_task(n, t2)
    t4 = _regex_frame(t3, initial)
    t1["0"] = t4
    pending = t1
    top = 1
    while True:
        t5 = _core_gt(top, 0)
        t6 = _core_not(t5)
        if t6:
            break
        else:
            pass
        t7 = _core_mul(-1, 1)
        t8 = _core_add(top, t7)
        t9 = _core_math_floor(t8)
        top = t9
        t10 = _core_string_format("{}", top)
        t11 = _core_get(pending, t10, None)
        current = t11
        t12 = _core_get(current, "todo", None)
        todo = t12
        t13 = _core_get(current, "st", None)
        st = t13
        t14 = _core_none()
        t15 = _core_eq(todo, t14)
        if t15:
            return st
        else:
            pass
        t16 = _core_get(todo, "node", None)
        n = t16
        t17 = _core_get(todo, "next", None)
        rest = t17
        t18 = _core_get(n, "k", None)
        k = t18
        t19 = _core_get(st, "pos", None)
        p = t19
        t20 = _core_get(st, "caps", None)
        caps = t20
        t21 = _core_eq(k, "seq")
        if t21:
            t22 = _core_get(n, "terms", None)
            terms = t22
            t23 = _core_len(terms)
            t24 = _core_mul(-1, 1)
            t25 = _core_add(t23, t24)
            t26 = _core_math_floor(t25)
            i = t26
            t27 = _core_lt(d, 0)
            if t27:
                i = 0
            else:
                pass
            while True:
                t28 = _core_gte(i, 0)
                t29 = t28
                if t29:
                    t30 = _core_len(terms)
                    t31 = _core_lt(i, t30)
                    t29 = t31
                else:
                    pass
                t32 = _core_not(t29)
                if t32:
                    break
                else:
                    pass
                t33 = _core_get(terms, i, None)
                t34 = _regex_task(t33, rest)
                rest = t34
                t35 = _core_mul(-1, d)
                t36 = _core_add(i, t35)
                t37 = _core_math_floor(t36)
                i = t37
            t38 = _regex_frame(rest, st)
            t39 = _regex_push(pending, top, t38)
            top = t39
            continue
        else:
            pass
        t40 = _core_eq(k, "alt")
        if t40:
            t41 = _core_get(n, "terms", None)
            t42 = _core_len(t41)
            t43 = _core_mul(-1, 1)
            t44 = _core_add(t42, t43)
            t45 = _core_math_floor(t44)
            i = t45
            while True:
                t46 = _core_gte(i, 0)
                t47 = _core_not(t46)
                if t47:
                    break
                else:
                    pass
                t48 = _core_get(n, "terms", None)
                t49 = _core_get(t48, i, None)
                t50 = _regex_task(t49, rest)
                t51 = _regex_frame(t50, st)
                t52 = _regex_push(pending, top, t51)
                top = t52
                t53 = _core_mul(-1, 1)
                t54 = _core_add(i, t53)
                t55 = _core_math_floor(t54)
                i = t55
            continue
        else:
            pass
        t56 = _core_eq(k, "group")
        if t56:
            t57 = _core_get(n, "child", None)
            t58 = _regex_task(t57, rest)
            t59 = _regex_frame(t58, st)
            t60 = _regex_push(pending, top, t59)
            top = t60
            continue
        else:
            pass
        t61 = _core_eq(k, "capture")
        if t61:
            t62 = {}
            t62["k"] = "capture_end"
            t63 = _core_get(n, "id", None)
            t62["id"] = t63
            t62["begin"] = p
            t64 = _regex_task(t62, rest)
            end = t64
            t65 = _core_get(n, "child", None)
            t66 = _regex_task(t65, end)
            t67 = _regex_frame(t66, st)
            t68 = _regex_push(pending, top, t67)
            top = t68
            continue
        else:
            pass
        t69 = _core_eq(k, "capture_end")
        if t69:
            t70 = _core_get(n, "begin", None)
            lo = t70
            hi = p
            t71 = _core_lt(d, 0)
            if t71:
                lo = p
                t72 = _core_get(n, "begin", None)
                hi = t72
            else:
                pass
            t73 = _regex_state(p, caps)
            copied = t73
            t74 = []
            t74.append(lo)
            t74.append(hi)
            t75 = _core_get(copied, "caps", None)
            t76 = _core_get(n, "id", None)
            t75[t76] = t74
            t77 = _regex_frame(rest, copied)
            t78 = _regex_push(pending, top, t77)
            top = t78
            continue
        else:
            pass
        t79 = _core_eq(k, "look")
        if t79:
            t80 = _core_get(n, "child", None)
            t81 = _core_get(n, "direction", None)
            t82 = _regex_search(t80, u, st, t81)
            matched = t82
            t83 = _core_get(n, "negative", None)
            if t83:
                t84 = _core_none()
                t85 = _core_eq(matched, t84)
                if t85:
                    t86 = _regex_frame(rest, st)
                    t87 = _regex_push(pending, top, t86)
                    top = t87
                else:
                    pass
            else:
                t88 = _core_none()
                t89 = _core_ne(matched, t88)
                if t89:
                    t90 = _core_get(matched, "caps", None)
                    t91 = _regex_state(p, t90)
                    t92 = _regex_frame(rest, t91)
                    t93 = _regex_push(pending, top, t92)
                    top = t93
                else:
                    pass
            continue
        else:
            pass
        t94 = _core_eq(k, "repeat")
        t95 = t94
        t96 = _core_not(t95)
        if t96:
            t97 = _core_eq(k, "repeat_step")
            t95 = t97
        else:
            pass
        if t95:
            count = 0
            repeat = n
            t98 = _core_eq(k, "repeat_step")
            if t98:
                t99 = _core_get(n, "count", None)
                count = t99
                t100 = _core_get(n, "repeat", None)
                repeat = t100
            else:
                pass
            t101 = _core_get(repeat, "lo", None)
            t102 = _core_gte(count, t101)
            accept = t102
            t103 = _core_get(repeat, "hi", None)
            t104 = _core_lt(t103, 0)
            t105 = t104
            t106 = _core_not(t105)
            if t106:
                t107 = _core_get(repeat, "hi", None)
                t108 = _core_lt(count, t107)
                t105 = t108
            else:
                pass
            more = t105
            t109 = _core_none()
            moreframe = t109
            if more:
                t110 = _regex_state(p, caps)
                clean = t110
                t111 = _core_get(repeat, "child", None)
                t112 = _regex_capture_ids(t111)
                for iter_113 in t112:
                    i = iter_113
                    t114 = _core_none()
                    t115 = _core_get(clean, "caps", None)
                    t115[i] = t114
                t116 = {}
                t116["k"] = "repeat_after"
                t116["repeat"] = repeat
                t116["count"] = count
                t116["begin"] = p
                t117 = _regex_task(t116, rest)
                after = t117
                t118 = _core_get(repeat, "child", None)
                t119 = _regex_task(t118, after)
                t120 = _regex_frame(t119, clean)
                moreframe = t120
            else:
                pass
            t121 = _core_get(repeat, "lazy", None)
            if t121:
                if more:
                    t122 = _regex_push(pending, top, moreframe)
                    top = t122
                else:
                    pass
                if accept:
                    t123 = _regex_frame(rest, st)
                    t124 = _regex_push(pending, top, t123)
                    top = t124
                else:
                    pass
            else:
                if accept:
                    t125 = _regex_frame(rest, st)
                    t126 = _regex_push(pending, top, t125)
                    top = t126
                else:
                    pass
                if more:
                    t127 = _regex_push(pending, top, moreframe)
                    top = t127
                else:
                    pass
            continue
        else:
            pass
        t128 = _core_eq(k, "repeat_after")
        if t128:
            t129 = _core_get(n, "count", None)
            count = t129
            t130 = _core_get(n, "repeat", None)
            repeat = t130
            t131 = _core_add(count, 1)
            nextcount = t131
            t132 = _core_get(n, "begin", None)
            t133 = _core_eq(p, t132)
            if t133:
                t134 = _core_get(repeat, "lo", None)
                t135 = _core_gte(count, t134)
                if t135:
                    continue
                else:
                    pass
                t136 = _core_get(repeat, "lo", None)
                nextcount = t136
            else:
                pass
            t137 = {}
            t137["k"] = "repeat_step"
            t137["repeat"] = repeat
            t137["count"] = nextcount
            t138 = _regex_task(t137, rest)
            next = t138
            t139 = _regex_frame(next, st)
            t140 = _regex_push(pending, top, t139)
            top = t140
            continue
        else:
            pass
        t141 = _core_eq(k, "start")
        if t141:
            t142 = _core_eq(p, 0)
            if t142:
                t143 = _regex_frame(rest, st)
                t144 = _regex_push(pending, top, t143)
                top = t144
            else:
                pass
            continue
        else:
            pass
        t145 = _core_eq(k, "end")
        if t145:
            t146 = _core_len(u)
            t147 = _core_eq(p, t146)
            if t147:
                t148 = _regex_frame(rest, st)
                t149 = _regex_push(pending, top, t148)
                top = t149
            else:
                pass
            continue
        else:
            pass
        t150 = _core_eq(k, "boundary")
        if t150:
            before = False
            after = False
            t151 = _core_gt(p, 0)
            if t151:
                t152 = _core_mul(-1, 1)
                t153 = _core_add(p, t152)
                t154 = _core_math_floor(t153)
                t155 = _core_get(u, t154, None)
                t156 = _regex_word(t155)
                before = t156
            else:
                pass
            t157 = _core_len(u)
            t158 = _core_lt(p, t157)
            if t158:
                t159 = _core_get(u, p, None)
                t160 = _regex_word(t159)
                after = t160
            else:
                pass
            t161 = _core_ne(before, after)
            yes = t161
            t162 = _core_get(n, "negative", None)
            if t162:
                t163 = _core_not(yes)
                yes = t163
            else:
                pass
            if yes:
                t164 = _regex_frame(rest, st)
                t165 = _regex_push(pending, top, t164)
                top = t165
            else:
                pass
            continue
        else:
            pass
        t166 = _core_eq(k, "ref")
        if t166:
            t167 = _core_none()
            capture = t167
            t168 = _core_get(n, "ids", None)
            for iter_169 in t168:
                capture_id = iter_169
                t170 = _core_get(caps, capture_id, None)
                t171 = _core_none()
                t172 = _core_ne(t170, t171)
                if t172:
                    t173 = _core_get(caps, capture_id, None)
                    capture = t173
                else:
                    pass
            t174 = _core_none()
            t175 = _core_eq(capture, t174)
            if t175:
                t176 = _regex_frame(rest, st)
                t177 = _regex_push(pending, top, t176)
                top = t177
                continue
            else:
                pass
            t178 = 1
            t179 = _core_get(capture, t178, None)
            t180 = 0
            t181 = _core_get(capture, t180, None)
            t182 = _core_mul(-1, t181)
            t183 = _core_add(t179, t182)
            t184 = _core_math_floor(t183)
            size = t184
            begin = p
            t185 = _core_lt(d, 0)
            if t185:
                t186 = _core_mul(-1, size)
                t187 = _core_add(p, t186)
                t188 = _core_math_floor(t187)
                begin = t188
            else:
                pass
            t189 = _core_lt(begin, 0)
            t190 = t189
            t191 = _core_not(t190)
            if t191:
                t192 = _core_add(begin, size)
                t193 = _core_len(u)
                t194 = _core_gt(t192, t193)
                t190 = t194
            else:
                pass
            if t190:
                continue
            else:
                pass
            i = 0
            equal = True
            while True:
                t195 = _core_lt(i, size)
                t196 = _core_not(t195)
                if t196:
                    break
                else:
                    pass
                t197 = _core_add(begin, i)
                t198 = _core_get(u, t197, None)
                t199 = 0
                t200 = _core_get(capture, t199, None)
                t201 = _core_add(t200, i)
                t202 = _core_get(u, t201, None)
                t203 = _core_ne(t198, t202)
                if t203:
                    equal = False
                    break
                else:
                    pass
                t204 = _core_add(i, 1)
                i = t204
            if equal:
                t205 = _core_mul(d, size)
                t206 = _core_math_floor(t205)
                t207 = _core_add(p, t206)
                t208 = _regex_state(t207, caps)
                t209 = _regex_frame(rest, t208)
                t210 = _regex_push(pending, top, t209)
                top = t210
            else:
                pass
            continue
        else:
            pass
        at = p
        t211 = _core_lt(d, 0)
        if t211:
            t212 = _core_mul(-1, 1)
            t213 = _core_add(p, t212)
            t214 = _core_math_floor(t213)
            at = t214
        else:
            pass
        t215 = _core_gte(at, 0)
        t216 = t215
        if t216:
            t217 = _core_len(u)
            t218 = _core_lt(at, t217)
            t216 = t218
        else:
            pass
        if t216:
            t219 = _core_get(u, at, None)
            t220 = _regex_member(n, t219)
            t216 = t220
        else:
            pass
        if t216:
            t221 = _core_add(p, d)
            t222 = _regex_state(t221, caps)
            t223 = _regex_frame(rest, t222)
            t224 = _regex_push(pending, top, t223)
            top = t224
        else:
            pass
    t225 = _core_none()
    return t225


def _regex_compile(u: Any, unicode: bool) -> Any:
    _core_coverage_mark("_regex_compile")
    groups = _core_none()
    s = _core_none()
    tree = _core_none()
    t2 = _regex_scan_groups(u)
    groups = t2
    t3 = {}
    t3["u"] = u
    t3["p"] = 0
    t3["unicode"] = unicode
    t4 = _core_get(groups, "count", None)
    t3["total"] = t4
    t5 = _core_get(groups, "names", None)
    t3["names"] = t5
    t3["next"] = 0
    s = t3
    t6 = _regex_alternative(s)
    tree = t6
    t7 = _core_get(s, "p", None)
    t8 = _core_len(u)
    t9 = _core_ne(t7, t8)
    if t9:
        t10 = _core_string_format("Invalid regular expression: {}", "Unmatched group")
        t11 = _core_validation_error(t10)
        raise t11
    else:
        pass
    t12 = {}
    t13 = {}
    t14 = {}
    t14["next"] = 0
    t15 = _regex_validate_names(tree, t12, t13, t14)
    return tree


def _regex_match_tree(tree: Any, text: Any) -> bool:
    _core_coverage_mark("_regex_match_tree")
    i = 0
    while True:
        t17 = _core_len(text)
        t18 = _core_lte(i, t17)
        t19 = _core_not(t18)
        if t19:
            break
        else:
            pass
        t20 = {}
        t21 = _regex_state(i, t20)
        t22 = _regex_search(tree, text, t21, 1)
        t23 = _core_none()
        t24 = _core_ne(t22, t23)
        if t24:
            return True
        else:
            pass
        t25 = _core_add(i, 1)
        i = t25
    return False


def _regex_test(pattern: Any, value: Any) -> bool:
    _core_coverage_mark("_regex_test")
    units = _core_string_utf16_units(pattern)
    property_escape = _regex_has_property_escape(units)
    text = _core_string_utf16_units(value)
    if property_escape:
        unicode_pattern = _regex_code_points(units)
        unicode_tree = _core_none()
        try:
            unicode_tree = _regex_compile(unicode_pattern, True)
        except Exception as error:
            invalid_pattern = _core_exception_is_validation(error)
            if invalid_pattern:
                pass
            else:
                raise error
        compiled = _core_is_not_none(unicode_tree)
        if compiled:
            unicode_text = _regex_code_points(text)
            matched = _regex_match_tree(unicode_tree, unicode_text)
            return matched
        else:
            pass
    else:
        pass
    tree = _regex_compile(units, False)
    matched = _regex_match_tree(tree, text)
    return matched


def _regex_range_contains(ranges: Any, code: Any) -> bool:
    _core_coverage_mark("_regex_range_contains")
    lo = 0
    hi = _core_len(ranges)
    start_index = 0
    end_index = 1
    while True:
        remaining = _core_lt(lo, hi)
        if remaining:
            pass
        else:
            break
        sum = _core_add(lo, hi)
        half = _core_div(sum, 2)
        mid = _core_math_floor(half)
        interval = _core_get(ranges, mid, None)
        start = _core_get(interval, start_index, None)
        before = _core_lt(code, start)
        if before:
            hi = mid
        else:
            end = _core_get(interval, end_index, None)
            after = _core_gt(code, end)
            if after:
                lo = _core_add(mid, 1)
            else:
                return True
    return False


def _regex_identifier(c: Any, first: Any) -> Any:
    _core_coverage_mark("_regex_identifier")
    ranges = _core_none()
    t1 = _core_eq(c, 36)
    t2 = t1
    t3 = _core_not(t2)
    if t3:
        t4 = _core_eq(c, 95)
        t2 = t4
    else:
        pass
    if t2:
        return True
    else:
        pass
    t5 = _core_not(first)
    t6 = t5
    if t6:
        t7 = _core_eq(c, 8204)
        t8 = t7
        t9 = _core_not(t8)
        if t9:
            t10 = _core_eq(c, 8205)
            t8 = t10
        else:
            pass
        t6 = t8
    else:
        pass
    if t6:
        return True
    else:
        pass
    t11 = _regex_id_continue_ranges()
    ranges = t11
    if first:
        t12 = _regex_id_start_ranges()
        ranges = t12
    else:
        pass
    member = _regex_range_contains(ranges, c)
    return member


def _regex_read_name(s: Any) -> Any:
    _core_coverage_mark("_regex_read_name")
    c = _core_none()
    i = _core_none()
    n = _core_none()
    name = _core_none()
    values = _core_none()
    t1 = []
    values = t1
    while True:
        t2 = _regex_peek(s)
        t3 = _core_ne(t2, 62)
        t4 = t3
        if t4:
            t5 = _regex_peek(s)
            t6 = _core_gte(t5, 0)
            t4 = t6
        else:
            pass
        t7 = _core_not(t4)
        if t7:
            break
        else:
            pass
        t8 = _regex_take(s)
        c = t8
        t9 = _core_eq(c, 92)
        if t9:
            t10 = _regex_take(s)
            t11 = _core_ne(t10, 117)
            if t11:
                t12 = _core_string_format("Invalid regular expression: {}", "Invalid capture name escape")
                t13 = _core_validation_error(t12)
                raise t13
            else:
                pass
            c = 0
            n = 0
            t14 = _regex_peek(s)
            t15 = _core_eq(t14, 123)
            if t15:
                t16 = _regex_take(s)
                while True:
                    t17 = _regex_peek(s)
                    t18 = _regex_hexdigit(t17)
                    t19 = _core_gte(t18, 0)
                    t20 = _core_not(t19)
                    if t20:
                        break
                    else:
                        pass
                    t21 = _core_mul(c, 16)
                    t22 = _core_math_floor(t21)
                    t23 = _regex_take(s)
                    t24 = _regex_hexdigit(t23)
                    t25 = _core_add(t22, t24)
                    c = t25
                    t26 = _core_add(n, 1)
                    n = t26
                t27 = _core_eq(n, 0)
                t28 = t27
                t29 = _core_not(t28)
                if t29:
                    t30 = _regex_take(s)
                    t31 = _core_ne(t30, 125)
                    t28 = t31
                else:
                    pass
                t32 = _core_not(t28)
                if t32:
                    t33 = _core_gt(c, 1114111)
                    t28 = t33
                else:
                    pass
                if t28:
                    t34 = _core_string_format("Invalid regular expression: {}", "Invalid Unicode capture name")
                    t35 = _core_validation_error(t34)
                    raise t35
                else:
                    pass
            else:
                while True:
                    t36 = _core_lt(n, 4)
                    t37 = t36
                    if t37:
                        t38 = _regex_peek(s)
                        t39 = _regex_hexdigit(t38)
                        t40 = _core_gte(t39, 0)
                        t37 = t40
                    else:
                        pass
                    t41 = _core_not(t37)
                    if t41:
                        break
                    else:
                        pass
                    t42 = _core_mul(c, 16)
                    t43 = _core_math_floor(t42)
                    t44 = _regex_take(s)
                    t45 = _regex_hexdigit(t44)
                    t46 = _core_add(t43, t45)
                    c = t46
                    t47 = _core_add(n, 1)
                    n = t47
                t48 = _core_ne(n, 4)
                if t48:
                    t49 = _core_string_format("Invalid regular expression: {}", "Invalid Unicode capture name")
                    t50 = _core_validation_error(t49)
                    raise t50
                else:
                    pass
        else:
            pass
        values.append(c)
    t51 = _regex_take(s)
    t52 = _core_ne(t51, 62)
    t53 = t52
    t54 = _core_not(t53)
    if t54:
        t55 = _core_len(values)
        t56 = _core_eq(t55, 0)
        t53 = t56
    else:
        pass
    if t53:
        t57 = _core_string_format("Invalid regular expression: {}", "Invalid capture name")
        t58 = _core_validation_error(t57)
        raise t58
    else:
        pass
    name = ""
    i = 0
    while True:
        t59 = _core_len(values)
        t60 = _core_lt(i, t59)
        t61 = _core_not(t60)
        if t61:
            break
        else:
            pass
        t62 = _core_get(values, i, None)
        c = t62
        t63 = _core_add(i, 1)
        i = t63
        following = _core_get(values, i, -1)
        pair = _regex_surrogate_pair(c, following)
        paired = _core_is_not_none(pair)
        if paired:
            c = pair
            i = _core_add(i, 1)
        else:
            pass
        t85 = _core_eq(name, "")
        t86 = _regex_identifier(c, t85)
        t87 = _core_not(t86)
        if t87:
            t88 = _core_string_format("Invalid regular expression: {}", "Invalid capture identifier")
            t89 = _core_validation_error(t88)
            raise t89
        else:
            pass
        t90 = _core_string_format("{}", c)
        t91 = _core_add(t90, ",")
        t92 = _core_add(name, t91)
        name = t92
    return name


def _regex_validate_names(n: Any, path: Any, seen: Any, counter: Any) -> Any:
    _core_coverage_mark("_regex_validate_names")
    branch = _core_none()
    exclusive = _core_none()
    index = _core_none()
    k = _core_none()
    key = _core_none()
    name = _core_none()
    other = _core_none()
    previous = _core_none()
    term = _core_none()
    t1 = _core_get(n, "k", None)
    k = t1
    t2 = _core_eq(k, "capture")
    t3 = t2
    if t3:
        t4 = _core_get(n, "name", None)
        t5 = _core_none()
        t6 = _core_ne(t4, t5)
        t3 = t6
    else:
        pass
    if t3:
        t7 = _core_get(n, "name", None)
        name = t7
        t8 = _core_get(seen, name, None)
        previous = t8
        t9 = _core_none()
        t10 = _core_eq(previous, t9)
        if t10:
            t11 = []
            previous = t11
        else:
            pass
        for iter_12 in previous:
            other = iter_12
            exclusive = False
            t13 = _core_map_keys(path)
            for iter_14 in t13:
                key = iter_14
                t15 = _core_get(other, key, None)
                t16 = _core_none()
                t17 = _core_ne(t15, t16)
                t18 = t17
                if t18:
                    t19 = _core_get(other, key, None)
                    t20 = _core_get(path, key, None)
                    t21 = _core_ne(t19, t20)
                    t18 = t21
                else:
                    pass
                if t18:
                    exclusive = True
                else:
                    pass
            t22 = _core_not(exclusive)
            if t22:
                t23 = _core_string_format("Invalid regular expression: {}", "Duplicate capture name")
                t24 = _core_validation_error(t23)
                raise t24
            else:
                pass
        t25 = _regex_copy_map(path)
        previous.append(t25)
        seen[name] = previous
    else:
        pass
    t26 = _core_eq(k, "alt")
    if t26:
        t27 = _core_get(counter, "next", None)
        t28 = _core_add(t27, 1)
        counter["next"] = t28
        t29 = _core_get(counter, "next", None)
        key = t29
        index = 0
        t30 = _core_get(n, "terms", None)
        for iter_31 in t30:
            term = iter_31
            t32 = _regex_copy_map(path)
            branch = t32
            branch[key] = index
            t33 = _core_add(index, 1)
            index = t33
            t34 = _regex_validate_names(term, branch, seen, counter)
    else:
        t35 = _core_eq(k, "seq")
        if t35:
            t36 = _core_get(n, "terms", None)
            for iter_37 in t36:
                term = iter_37
                t38 = _regex_validate_names(term, path, seen, counter)
        else:
            t39 = _core_get(n, "child", None)
            t40 = _core_none()
            t41 = _core_ne(t39, t40)
            if t41:
                t42 = _core_get(n, "child", None)
                t43 = _regex_validate_names(t42, path, seen, counter)
            else:
                pass
    return None


def _regex_id_start_ranges() -> Any:
    _core_coverage_mark("_regex_id_start_ranges")
    t1 = _core_json_parse("[[65,90],[97,122],[170,170],[181,181],[186,186],[192,214],[216,246],[248,705],[710,721],[736,740],[748,748],[750,750],[880,884],[886,887],[890,893],[895,895],[902,902],[904,906],[908,908],[910,929],[931,1013],[1015,1153],[1162,1327],[1329,1366],[1369,1369],[1376,1416],[1488,1514],[1519,1522],[1568,1610],[1646,1647],[1649,1747],[1749,1749],[1765,1766],[1774,1775],[1786,1788],[1791,1791],[1808,1808],[1810,1839],[1869,1957],[1969,1969],[1994,2026],[2036,2037],[2042,2042],[2048,2069],[2074,2074],[2084,2084],[2088,2088],[2112,2136],[2144,2154],[2160,2183],[2185,2191],[2208,2249],[2308,2361],[2365,2365],[2384,2384],[2392,2401],[2417,2432],[2437,2444],[2447,2448],[2451,2472],[2474,2480],[2482,2482],[2486,2489],[2493,2493],[2510,2510],[2524,2525],[2527,2529],[2544,2545],[2556,2556],[2565,2570],[2575,2576],[2579,2600],[2602,2608],[2610,2611],[2613,2614],[2616,2617],[2649,2652],[2654,2654],[2674,2676],[2693,2701],[2703,2705],[2707,2728],[2730,2736],[2738,2739],[2741,2745],[2749,2749],[2768,2768],[2784,2785],[2809,2809],[2821,2828],[2831,2832],[2835,2856],[2858,2864],[2866,2867],[2869,2873],[2877,2877],[2908,2909],[2911,2913],[2929,2929],[2947,2947],[2949,2954],[2958,2960],[2962,2965],[2969,2970],[2972,2972],[2974,2975],[2979,2980],[2984,2986],[2990,3001],[3024,3024],[3077,3084],[3086,3088],[3090,3112],[3114,3129],[3133,3133],[3160,3162],[3164,3165],[3168,3169],[3200,3200],[3205,3212],[3214,3216],[3218,3240],[3242,3251],[3253,3257],[3261,3261],[3292,3294],[3296,3297],[3313,3314],[3332,3340],[3342,3344],[3346,3386],[3389,3389],[3406,3406],[3412,3414],[3423,3425],[3450,3455],[3461,3478],[3482,3505],[3507,3515],[3517,3517],[3520,3526],[3585,3632],[3634,3635],[3648,3654],[3713,3714],[3716,3716],[3718,3722],[3724,3747],[3749,3749],[3751,3760],[3762,3763],[3773,3773],[3776,3780],[3782,3782],[3804,3807],[3840,3840],[3904,3911],[3913,3948],[3976,3980],[4096,4138],[4159,4159],[4176,4181],[4186,4189],[4193,4193],[4197,4198],[4206,4208],[4213,4225],[4238,4238],[4256,4293],[4295,4295],[4301,4301],[4304,4346],[4348,4680],[4682,4685],[4688,4694],[4696,4696],[4698,4701],[4704,4744],[4746,4749],[4752,4784],[4786,4789],[4792,4798],[4800,4800],[4802,4805],[4808,4822],[4824,4880],[4882,4885],[4888,4954],[4992,5007],[5024,5109],[5112,5117],[5121,5740],[5743,5759],[5761,5786],[5792,5866],[5870,5880],[5888,5905],[5919,5937],[5952,5969],[5984,5996],[5998,6000],[6016,6067],[6103,6103],[6108,6108],[6176,6264],[6272,6312],[6314,6314],[6320,6389],[6400,6430],[6480,6509],[6512,6516],[6528,6571],[6576,6601],[6656,6678],[6688,6740],[6823,6823],[6917,6963],[6981,6988],[7043,7072],[7086,7087],[7098,7141],[7168,7203],[7245,7247],[7258,7293],[7296,7306],[7312,7354],[7357,7359],[7401,7404],[7406,7411],[7413,7414],[7418,7418],[7424,7615],[7680,7957],[7960,7965],[7968,8005],[8008,8013],[8016,8023],[8025,8025],[8027,8027],[8029,8029],[8031,8061],[8064,8116],[8118,8124],[8126,8126],[8130,8132],[8134,8140],[8144,8147],[8150,8155],[8160,8172],[8178,8180],[8182,8188],[8305,8305],[8319,8319],[8336,8348],[8450,8450],[8455,8455],[8458,8467],[8469,8469],[8472,8477],[8484,8484],[8486,8486],[8488,8488],[8490,8505],[8508,8511],[8517,8521],[8526,8526],[8544,8584],[11264,11492],[11499,11502],[11506,11507],[11520,11557],[11559,11559],[11565,11565],[11568,11623],[11631,11631],[11648,11670],[11680,11686],[11688,11694],[11696,11702],[11704,11710],[11712,11718],[11720,11726],[11728,11734],[11736,11742],[12293,12295],[12321,12329],[12337,12341],[12344,12348],[12353,12438],[12443,12447],[12449,12538],[12540,12543],[12549,12591],[12593,12686],[12704,12735],[12784,12799],[13312,19903],[19968,42124],[42192,42237],[42240,42508],[42512,42527],[42538,42539],[42560,42606],[42623,42653],[42656,42735],[42775,42783],[42786,42888],[42891,42972],[42993,43009],[43011,43013],[43015,43018],[43020,43042],[43072,43123],[43138,43187],[43250,43255],[43259,43259],[43261,43262],[43274,43301],[43312,43334],[43360,43388],[43396,43442],[43471,43471],[43488,43492],[43494,43503],[43514,43518],[43520,43560],[43584,43586],[43588,43595],[43616,43638],[43642,43642],[43646,43695],[43697,43697],[43701,43702],[43705,43709],[43712,43712],[43714,43714],[43739,43741],[43744,43754],[43762,43764],[43777,43782],[43785,43790],[43793,43798],[43808,43814],[43816,43822],[43824,43866],[43868,43881],[43888,44002],[44032,55203],[55216,55238],[55243,55291],[63744,64109],[64112,64217],[64256,64262],[64275,64279],[64285,64285],[64287,64296],[64298,64310],[64312,64316],[64318,64318],[64320,64321],[64323,64324],[64326,64433],[64467,64829],[64848,64911],[64914,64967],[65008,65019],[65136,65140],[65142,65276],[65313,65338],[65345,65370],[65382,65470],[65474,65479],[65482,65487],[65490,65495],[65498,65500],[65536,65547],[65549,65574],[65576,65594],[65596,65597],[65599,65613],[65616,65629],[65664,65786],[65856,65908],[66176,66204],[66208,66256],[66304,66335],[66349,66378],[66384,66421],[66432,66461],[66464,66499],[66504,66511],[66513,66517],[66560,66717],[66736,66771],[66776,66811],[66816,66855],[66864,66915],[66928,66938],[66940,66954],[66956,66962],[66964,66965],[66967,66977],[66979,66993],[66995,67001],[67003,67004],[67008,67059],[67072,67382],[67392,67413],[67424,67431],[67456,67461],[67463,67504],[67506,67514],[67584,67589],[67592,67592],[67594,67637],[67639,67640],[67644,67644],[67647,67669],[67680,67702],[67712,67742],[67808,67826],[67828,67829],[67840,67861],[67872,67897],[67904,67929],[67968,68023],[68030,68031],[68096,68096],[68112,68115],[68117,68119],[68121,68149],[68192,68220],[68224,68252],[68288,68295],[68297,68324],[68352,68405],[68416,68437],[68448,68466],[68480,68497],[68608,68680],[68736,68786],[68800,68850],[68864,68899],[68938,68965],[68975,68997],[69248,69289],[69296,69297],[69314,69319],[69376,69404],[69415,69415],[69424,69445],[69488,69505],[69552,69572],[69600,69622],[69635,69687],[69745,69746],[69749,69749],[69763,69807],[69840,69864],[69891,69926],[69956,69956],[69959,69959],[69968,70002],[70006,70006],[70019,70066],[70081,70084],[70106,70106],[70108,70108],[70144,70161],[70163,70187],[70207,70208],[70272,70278],[70280,70280],[70282,70285],[70287,70301],[70303,70312],[70320,70366],[70405,70412],[70415,70416],[70419,70440],[70442,70448],[70450,70451],[70453,70457],[70461,70461],[70480,70480],[70493,70497],[70528,70537],[70539,70539],[70542,70542],[70544,70581],[70583,70583],[70609,70609],[70611,70611],[70656,70708],[70727,70730],[70751,70753],[70784,70831],[70852,70853],[70855,70855],[71040,71086],[71128,71131],[71168,71215],[71236,71236],[71296,71338],[71352,71352],[71424,71450],[71488,71494],[71680,71723],[71840,71903],[71935,71942],[71945,71945],[71948,71955],[71957,71958],[71960,71983],[71999,71999],[72001,72001],[72096,72103],[72106,72144],[72161,72161],[72163,72163],[72192,72192],[72203,72242],[72250,72250],[72272,72272],[72284,72329],[72349,72349],[72368,72440],[72640,72672],[72704,72712],[72714,72750],[72768,72768],[72818,72847],[72960,72966],[72968,72969],[72971,73008],[73030,73030],[73056,73061],[73063,73064],[73066,73097],[73112,73112],[73136,73179],[73440,73458],[73474,73474],[73476,73488],[73490,73523],[73648,73648],[73728,74649],[74752,74862],[74880,75075],[77712,77808],[77824,78895],[78913,78918],[78944,82938],[82944,83526],[90368,90397],[92160,92728],[92736,92766],[92784,92862],[92880,92909],[92928,92975],[92992,92995],[93027,93047],[93053,93071],[93504,93548],[93760,93823],[93856,93880],[93883,93907],[93952,94026],[94032,94032],[94099,94111],[94176,94177],[94179,94179],[94194,94198],[94208,101589],[101631,101662],[101760,101874],[110576,110579],[110581,110587],[110589,110590],[110592,110882],[110898,110898],[110928,110930],[110933,110933],[110948,110951],[110960,111355],[113664,113770],[113776,113788],[113792,113800],[113808,113817],[119808,119892],[119894,119964],[119966,119967],[119970,119970],[119973,119974],[119977,119980],[119982,119993],[119995,119995],[119997,120003],[120005,120069],[120071,120074],[120077,120084],[120086,120092],[120094,120121],[120123,120126],[120128,120132],[120134,120134],[120138,120144],[120146,120485],[120488,120512],[120514,120538],[120540,120570],[120572,120596],[120598,120628],[120630,120654],[120656,120686],[120688,120712],[120714,120744],[120746,120770],[120772,120779],[122624,122654],[122661,122666],[122928,122989],[123136,123180],[123191,123197],[123214,123214],[123536,123565],[123584,123627],[124112,124139],[124368,124397],[124400,124400],[124608,124638],[124640,124642],[124644,124645],[124647,124653],[124656,124660],[124670,124671],[124896,124902],[124904,124907],[124909,124910],[124912,124926],[124928,125124],[125184,125251],[125259,125259],[126464,126467],[126469,126495],[126497,126498],[126500,126500],[126503,126503],[126505,126514],[126516,126519],[126521,126521],[126523,126523],[126530,126530],[126535,126535],[126537,126537],[126539,126539],[126541,126543],[126545,126546],[126548,126548],[126551,126551],[126553,126553],[126555,126555],[126557,126557],[126559,126559],[126561,126562],[126564,126564],[126567,126570],[126572,126578],[126580,126583],[126585,126588],[126590,126590],[126592,126601],[126603,126619],[126625,126627],[126629,126633],[126635,126651],[131072,173791],[173824,178205],[178208,183981],[183984,191456],[191472,192093],[194560,195101],[196608,201546],[201552,210041]]")
    return t1


def _regex_id_continue_ranges() -> Any:
    _core_coverage_mark("_regex_id_continue_ranges")
    t1 = _core_json_parse("[[48,57],[65,90],[95,95],[97,122],[170,170],[181,181],[183,183],[186,186],[192,214],[216,246],[248,705],[710,721],[736,740],[748,748],[750,750],[768,884],[886,887],[890,893],[895,895],[902,906],[908,908],[910,929],[931,1013],[1015,1153],[1155,1159],[1162,1327],[1329,1366],[1369,1369],[1376,1416],[1425,1469],[1471,1471],[1473,1474],[1476,1477],[1479,1479],[1488,1514],[1519,1522],[1552,1562],[1568,1641],[1646,1747],[1749,1756],[1759,1768],[1770,1788],[1791,1791],[1808,1866],[1869,1969],[1984,2037],[2042,2042],[2045,2045],[2048,2093],[2112,2139],[2144,2154],[2160,2183],[2185,2191],[2199,2273],[2275,2403],[2406,2415],[2417,2435],[2437,2444],[2447,2448],[2451,2472],[2474,2480],[2482,2482],[2486,2489],[2492,2500],[2503,2504],[2507,2510],[2519,2519],[2524,2525],[2527,2531],[2534,2545],[2556,2556],[2558,2558],[2561,2563],[2565,2570],[2575,2576],[2579,2600],[2602,2608],[2610,2611],[2613,2614],[2616,2617],[2620,2620],[2622,2626],[2631,2632],[2635,2637],[2641,2641],[2649,2652],[2654,2654],[2662,2677],[2689,2691],[2693,2701],[2703,2705],[2707,2728],[2730,2736],[2738,2739],[2741,2745],[2748,2757],[2759,2761],[2763,2765],[2768,2768],[2784,2787],[2790,2799],[2809,2815],[2817,2819],[2821,2828],[2831,2832],[2835,2856],[2858,2864],[2866,2867],[2869,2873],[2876,2884],[2887,2888],[2891,2893],[2901,2903],[2908,2909],[2911,2915],[2918,2927],[2929,2929],[2946,2947],[2949,2954],[2958,2960],[2962,2965],[2969,2970],[2972,2972],[2974,2975],[2979,2980],[2984,2986],[2990,3001],[3006,3010],[3014,3016],[3018,3021],[3024,3024],[3031,3031],[3046,3055],[3072,3084],[3086,3088],[3090,3112],[3114,3129],[3132,3140],[3142,3144],[3146,3149],[3157,3158],[3160,3162],[3164,3165],[3168,3171],[3174,3183],[3200,3203],[3205,3212],[3214,3216],[3218,3240],[3242,3251],[3253,3257],[3260,3268],[3270,3272],[3274,3277],[3285,3286],[3292,3294],[3296,3299],[3302,3311],[3313,3315],[3328,3340],[3342,3344],[3346,3396],[3398,3400],[3402,3406],[3412,3415],[3423,3427],[3430,3439],[3450,3455],[3457,3459],[3461,3478],[3482,3505],[3507,3515],[3517,3517],[3520,3526],[3530,3530],[3535,3540],[3542,3542],[3544,3551],[3558,3567],[3570,3571],[3585,3642],[3648,3662],[3664,3673],[3713,3714],[3716,3716],[3718,3722],[3724,3747],[3749,3749],[3751,3773],[3776,3780],[3782,3782],[3784,3790],[3792,3801],[3804,3807],[3840,3840],[3864,3865],[3872,3881],[3893,3893],[3895,3895],[3897,3897],[3902,3911],[3913,3948],[3953,3972],[3974,3991],[3993,4028],[4038,4038],[4096,4169],[4176,4253],[4256,4293],[4295,4295],[4301,4301],[4304,4346],[4348,4680],[4682,4685],[4688,4694],[4696,4696],[4698,4701],[4704,4744],[4746,4749],[4752,4784],[4786,4789],[4792,4798],[4800,4800],[4802,4805],[4808,4822],[4824,4880],[4882,4885],[4888,4954],[4957,4959],[4969,4977],[4992,5007],[5024,5109],[5112,5117],[5121,5740],[5743,5759],[5761,5786],[5792,5866],[5870,5880],[5888,5909],[5919,5940],[5952,5971],[5984,5996],[5998,6000],[6002,6003],[6016,6099],[6103,6103],[6108,6109],[6112,6121],[6155,6157],[6159,6169],[6176,6264],[6272,6314],[6320,6389],[6400,6430],[6432,6443],[6448,6459],[6470,6509],[6512,6516],[6528,6571],[6576,6601],[6608,6618],[6656,6683],[6688,6750],[6752,6780],[6783,6793],[6800,6809],[6823,6823],[6832,6845],[6847,6877],[6880,6891],[6912,6988],[6992,7001],[7019,7027],[7040,7155],[7168,7223],[7232,7241],[7245,7293],[7296,7306],[7312,7354],[7357,7359],[7376,7378],[7380,7418],[7424,7957],[7960,7965],[7968,8005],[8008,8013],[8016,8023],[8025,8025],[8027,8027],[8029,8029],[8031,8061],[8064,8116],[8118,8124],[8126,8126],[8130,8132],[8134,8140],[8144,8147],[8150,8155],[8160,8172],[8178,8180],[8182,8188],[8204,8205],[8255,8256],[8276,8276],[8305,8305],[8319,8319],[8336,8348],[8400,8412],[8417,8417],[8421,8432],[8450,8450],[8455,8455],[8458,8467],[8469,8469],[8472,8477],[8484,8484],[8486,8486],[8488,8488],[8490,8505],[8508,8511],[8517,8521],[8526,8526],[8544,8584],[11264,11492],[11499,11507],[11520,11557],[11559,11559],[11565,11565],[11568,11623],[11631,11631],[11647,11670],[11680,11686],[11688,11694],[11696,11702],[11704,11710],[11712,11718],[11720,11726],[11728,11734],[11736,11742],[11744,11775],[12293,12295],[12321,12335],[12337,12341],[12344,12348],[12353,12438],[12441,12447],[12449,12543],[12549,12591],[12593,12686],[12704,12735],[12784,12799],[13312,19903],[19968,42124],[42192,42237],[42240,42508],[42512,42539],[42560,42607],[42612,42621],[42623,42737],[42775,42783],[42786,42888],[42891,42972],[42993,43047],[43052,43052],[43072,43123],[43136,43205],[43216,43225],[43232,43255],[43259,43259],[43261,43309],[43312,43347],[43360,43388],[43392,43456],[43471,43481],[43488,43518],[43520,43574],[43584,43597],[43600,43609],[43616,43638],[43642,43714],[43739,43741],[43744,43759],[43762,43766],[43777,43782],[43785,43790],[43793,43798],[43808,43814],[43816,43822],[43824,43866],[43868,43881],[43888,44010],[44012,44013],[44016,44025],[44032,55203],[55216,55238],[55243,55291],[63744,64109],[64112,64217],[64256,64262],[64275,64279],[64285,64296],[64298,64310],[64312,64316],[64318,64318],[64320,64321],[64323,64324],[64326,64433],[64467,64829],[64848,64911],[64914,64967],[65008,65019],[65024,65039],[65056,65071],[65075,65076],[65101,65103],[65136,65140],[65142,65276],[65296,65305],[65313,65338],[65343,65343],[65345,65370],[65381,65470],[65474,65479],[65482,65487],[65490,65495],[65498,65500],[65536,65547],[65549,65574],[65576,65594],[65596,65597],[65599,65613],[65616,65629],[65664,65786],[65856,65908],[66045,66045],[66176,66204],[66208,66256],[66272,66272],[66304,66335],[66349,66378],[66384,66426],[66432,66461],[66464,66499],[66504,66511],[66513,66517],[66560,66717],[66720,66729],[66736,66771],[66776,66811],[66816,66855],[66864,66915],[66928,66938],[66940,66954],[66956,66962],[66964,66965],[66967,66977],[66979,66993],[66995,67001],[67003,67004],[67008,67059],[67072,67382],[67392,67413],[67424,67431],[67456,67461],[67463,67504],[67506,67514],[67584,67589],[67592,67592],[67594,67637],[67639,67640],[67644,67644],[67647,67669],[67680,67702],[67712,67742],[67808,67826],[67828,67829],[67840,67861],[67872,67897],[67904,67929],[67968,68023],[68030,68031],[68096,68099],[68101,68102],[68108,68115],[68117,68119],[68121,68149],[68152,68154],[68159,68159],[68192,68220],[68224,68252],[68288,68295],[68297,68326],[68352,68405],[68416,68437],[68448,68466],[68480,68497],[68608,68680],[68736,68786],[68800,68850],[68864,68903],[68912,68921],[68928,68965],[68969,68973],[68975,68997],[69248,69289],[69291,69292],[69296,69297],[69314,69319],[69370,69404],[69415,69415],[69424,69456],[69488,69509],[69552,69572],[69600,69622],[69632,69702],[69734,69749],[69759,69818],[69826,69826],[69840,69864],[69872,69881],[69888,69940],[69942,69951],[69956,69959],[69968,70003],[70006,70006],[70016,70084],[70089,70092],[70094,70106],[70108,70108],[70144,70161],[70163,70199],[70206,70209],[70272,70278],[70280,70280],[70282,70285],[70287,70301],[70303,70312],[70320,70378],[70384,70393],[70400,70403],[70405,70412],[70415,70416],[70419,70440],[70442,70448],[70450,70451],[70453,70457],[70459,70468],[70471,70472],[70475,70477],[70480,70480],[70487,70487],[70493,70499],[70502,70508],[70512,70516],[70528,70537],[70539,70539],[70542,70542],[70544,70581],[70583,70592],[70594,70594],[70597,70597],[70599,70602],[70604,70611],[70625,70626],[70656,70730],[70736,70745],[70750,70753],[70784,70853],[70855,70855],[70864,70873],[71040,71093],[71096,71104],[71128,71133],[71168,71232],[71236,71236],[71248,71257],[71296,71352],[71360,71369],[71376,71395],[71424,71450],[71453,71467],[71472,71481],[71488,71494],[71680,71738],[71840,71913],[71935,71942],[71945,71945],[71948,71955],[71957,71958],[71960,71989],[71991,71992],[71995,72003],[72016,72025],[72096,72103],[72106,72151],[72154,72161],[72163,72164],[72192,72254],[72263,72263],[72272,72345],[72349,72349],[72368,72440],[72544,72551],[72640,72672],[72688,72697],[72704,72712],[72714,72758],[72760,72768],[72784,72793],[72818,72847],[72850,72871],[72873,72886],[72960,72966],[72968,72969],[72971,73014],[73018,73018],[73020,73021],[73023,73031],[73040,73049],[73056,73061],[73063,73064],[73066,73102],[73104,73105],[73107,73112],[73120,73129],[73136,73179],[73184,73193],[73440,73462],[73472,73488],[73490,73530],[73534,73538],[73552,73562],[73648,73648],[73728,74649],[74752,74862],[74880,75075],[77712,77808],[77824,78895],[78912,78933],[78944,82938],[82944,83526],[90368,90425],[92160,92728],[92736,92766],[92768,92777],[92784,92862],[92864,92873],[92880,92909],[92912,92916],[92928,92982],[92992,92995],[93008,93017],[93027,93047],[93053,93071],[93504,93548],[93552,93561],[93760,93823],[93856,93880],[93883,93907],[93952,94026],[94031,94087],[94095,94111],[94176,94177],[94179,94180],[94192,94198],[94208,101589],[101631,101662],[101760,101874],[110576,110579],[110581,110587],[110589,110590],[110592,110882],[110898,110898],[110928,110930],[110933,110933],[110948,110951],[110960,111355],[113664,113770],[113776,113788],[113792,113800],[113808,113817],[113821,113822],[118000,118009],[118528,118573],[118576,118598],[119141,119145],[119149,119154],[119163,119170],[119173,119179],[119210,119213],[119362,119364],[119808,119892],[119894,119964],[119966,119967],[119970,119970],[119973,119974],[119977,119980],[119982,119993],[119995,119995],[119997,120003],[120005,120069],[120071,120074],[120077,120084],[120086,120092],[120094,120121],[120123,120126],[120128,120132],[120134,120134],[120138,120144],[120146,120485],[120488,120512],[120514,120538],[120540,120570],[120572,120596],[120598,120628],[120630,120654],[120656,120686],[120688,120712],[120714,120744],[120746,120770],[120772,120779],[120782,120831],[121344,121398],[121403,121452],[121461,121461],[121476,121476],[121499,121503],[121505,121519],[122624,122654],[122661,122666],[122880,122886],[122888,122904],[122907,122913],[122915,122916],[122918,122922],[122928,122989],[123023,123023],[123136,123180],[123184,123197],[123200,123209],[123214,123214],[123536,123566],[123584,123641],[124112,124153],[124368,124410],[124608,124638],[124640,124661],[124670,124671],[124896,124902],[124904,124907],[124909,124910],[124912,124926],[124928,125124],[125136,125142],[125184,125259],[125264,125273],[126464,126467],[126469,126495],[126497,126498],[126500,126500],[126503,126503],[126505,126514],[126516,126519],[126521,126521],[126523,126523],[126530,126530],[126535,126535],[126537,126537],[126539,126539],[126541,126543],[126545,126546],[126548,126548],[126551,126551],[126553,126553],[126555,126555],[126557,126557],[126559,126559],[126561,126562],[126564,126564],[126567,126570],[126572,126578],[126580,126583],[126585,126588],[126590,126590],[126592,126601],[126603,126619],[126625,126627],[126629,126633],[126635,126651],[130032,130041],[131072,173791],[173824,178205],[178208,183981],[183984,191456],[191472,192093],[194560,195101],[196608,201546],[201552,210041],[917760,917999]]")
    return t1


def _regex_clear_capture(caps: Any, key: Any) -> Any:
    _core_coverage_mark("_regex_clear_capture")
    t1 = _core_none()
    caps[key] = t1
    return None


def _regex_copy_map(value: Any) -> Any:
    _core_coverage_mark("_regex_copy_map")
    key = _core_none()
    out = _core_none()
    t1 = {}
    out = t1
    t2 = _core_map_keys(value)
    for iter_3 in t2:
        key = iter_3
        t4 = _core_get(value, key, None)
        out[key] = t4
    return out

# END AXIR CORE EMITTED FUNCTIONS


def _core_math_is_finite(value):
    return math.isfinite(value)


def _core_add(a, b): return a + b
