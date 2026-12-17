import { z } from "zod";

import type { Answer, FormField, ToolInput } from "../../../../../shared/api";
import { isRecord, type JsonObject as Json } from "../../../../../shared/json";

// MCP tool forms ("elicitation") in Zane's terms. The phone only ever sees fields and sends back
// strings; Anchor reads the pending request again to check and convert each answer.

const length = z.int().nonnegative().optional();
const choices = z.array(z.string().min(1)).min(1);
const titledChoices = z.array(z.object({ const: z.string().min(1), title: z.string() })).min(1);
const described = { title: z.string().optional(), description: z.string().optional() };

const property = z.discriminatedUnion("type", [
  z.object({
    ...described,
    type: z.literal("string"),
    default: z.string().optional(),
    format: z.enum(["email", "uri", "date", "date-time"]).optional(),
    minLength: length,
    maxLength: length,
    enum: choices.optional(),
    enumNames: choices.optional(),
    oneOf: titledChoices.optional(),
  }),
  z.object({
    ...described,
    type: z.enum(["number", "integer"]),
    default: z.number().optional(),
    minimum: z.number().optional(),
    maximum: z.number().optional(),
  }),
  z.object({
    ...described,
    type: z.literal("boolean"),
    default: z.boolean().optional(),
  }),
  z.object({
    ...described,
    type: z.literal("array"),
    default: z.array(z.string()).optional(),
    minItems: length,
    maxItems: length,
    items: z.union([z.object({ type: z.literal("string"), enum: choices }), z.object({ anyOf: titledChoices })]),
  }),
  z.object({
    ...described,
    type: z.literal("openai/imagePicker"),
    default: z.string().optional(),
    items: z.array(z.object({ id: z.string().min(1), title: z.string() })).min(1),
  }),
]);

const formSchema = z.object({
  type: z.literal("object"),
  properties: z.record(z.string(), property),
  required: z.array(z.string()).default([]),
});

const FORM_MODES = [undefined, "form", "openai/form", "openaiForm"];
const NUMBER = /^-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i;
const FORMATS: Partial<Record<FormField["type"], z.ZodType>> = {
  email: z.email(),
  url: z.url(),
  date: z.iso.date(),
  "date-time": z.iso.datetime({ offset: true }),
};

function formField(name: string, prop: z.infer<typeof property>, required: boolean): FormField {
  const field = {
    name,
    required,
    label: prop.title || name,
    description: prop.description,
    initial: prop.default === undefined ? undefined : [prop.default].flat().map(String),
  };
  switch (prop.type) {
    case "string": {
      const options =
        prop.oneOf?.map(({ const: value, title }) => ({ value, label: title })) ??
        prop.enum?.map((value, i) => ({ value, label: prop.enumNames?.[i] ?? value }));
      if (options) return { ...field, type: "select", options };
      const type = prop.format === "uri" ? "url" : (prop.format ?? "text");
      return { ...field, type, min: prop.minLength, max: prop.maxLength };
    }
    case "openai/imagePicker":
      return { ...field, type: "select", options: prop.items.map(({ id, title }) => ({ value: id, label: title })) };
    case "array": {
      const options = "anyOf" in prop.items
        ? prop.items.anyOf.map(({ const: value, title }) => ({ value, label: title }))
        : prop.items.enum.map((value) => ({ value, label: value }));
      return { ...field, type: "multiple", options, min: prop.minItems, max: prop.maxItems };
    }
    case "boolean":
      return { ...field, type: "boolean", options: [{ value: "true", label: "Yes" }, { value: "false", label: "No" }] };
    default:
      return { ...field, type: prop.type, min: prop.minimum, max: prop.maximum };
  }
}

/** What a pending tool request asks for. Anything Zane can't show safely is `unsupported`. */
export function toolInput(params: Json): ToolInput {
  const request = isRecord(params.request) ? params.request : params;
  const tool = typeof params.serverName === "string" ? params.serverName : "Tool";
  const message = typeof request.message === "string" ? request.message : "Input requested";

  if (request.mode === "url" && typeof request.url === "string" && URL.canParse(request.url)) {
    const url = new URL(request.url);
    if (url.protocol === "https:" && !url.username && !url.password) return { tool, message, kind: "link", url: url.href };
  }

  const raw = request.requestedSchema;
  const parsed = FORM_MODES.includes(request.mode as string | undefined) && isRecord(raw) && isRecord(raw.properties) &&
    !Object.hasOwn(raw.properties, "__proto__") ? formSchema.safeParse(raw) : null;
  if (!parsed?.success) return { tool, message, kind: "unsupported" };

  const { properties, required } = parsed.data;
  if (required.some((name) => !Object.hasOwn(properties, name))) return { tool, message, kind: "unsupported" };
  const fields = Object.entries(properties).map(([name, prop]) => formField(name, prop, required.includes(name)));
  return { tool, message, kind: "form", fields };
}

/** One answer converted to the type the tool asked for. Throws a message fit for the phone. */
function readField(field: FormField, values: string[]): Json[string] {
  const { label, type, options, min = -Infinity, max = Infinity } = field;
  if (options && values.some((value) => !options.some((option) => option.value === value))) {
    throw new Error(`Invalid choice for ${label}.`);
  }

  if (type === "multiple") {
    const fewest = Math.max(min, field.required ? 1 : 0);
    if (values.length < fewest || values.length > max || new Set(values).size !== values.length) {
      throw new Error(`Check the number of choices for ${label}.`);
    }
    return values;
  }

  const [value] = values;
  if (values.length !== 1 || !value.trim()) throw new Error(`Enter a value for ${label}.`);

  switch (type) {
    case "boolean":
      return value === "true";
    case "number":
    case "integer": {
      const number = Number(value);
      const valid = NUMBER.test(value) && Number.isFinite(number) && number >= min && number <= max &&
        (type === "number" || Number.isSafeInteger(number));
      if (!valid) throw new Error(`Invalid number for ${label}.`);
      return number;
    }
    default: {
      const length = [...value].length;
      if (length < min || length > max || FORMATS[type]?.safeParse(value).success === false) {
        throw new Error(`Invalid value for ${label}.`);
      }
      return value;
    }
  }
}

/** The reply Codex expects for `answer` to a tool request. */
export function toolResponse(params: Json, answer: Answer): Json {
  if ("decision" in answer && (answer.decision === "deny" || answer.decision === "stop")) {
    return { action: answer.decision === "stop" ? "cancel" : "decline", content: null, _meta: null };
  }

  const input = toolInput(params);
  if (input.kind === "link" && "decision" in answer && answer.decision === "allow") {
    return { action: "accept", content: null, _meta: null };
  }
  if (input.kind !== "form" || !("fields" in answer)) throw new Error("This request needs a different response.");

  const unexpected = Object.keys(answer.fields).some((name) => !input.fields.some((field) => field.name === name));
  if (unexpected) throw new Error("Unexpected form field.");

  const content: Json = Object.create(null);
  for (const field of input.fields) {
    if (Object.hasOwn(answer.fields, field.name)) content[field.name] = readField(field, answer.fields[field.name]);
    else if (field.required) throw new Error(`${field.label} is required.`);
  }
  return { action: "accept", content, _meta: null };
}
