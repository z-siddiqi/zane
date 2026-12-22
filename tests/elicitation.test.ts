import { expect, test } from "bun:test";
import { answerResult, requestFrom } from "../services/anchor/src/engines/codex/requests";

const method = "mcpServer/elicitation/request";

test("form answers come back typed, and anything the form didn't allow is rejected", () => {
  const form = {
    mode: "form", serverName: "reports", message: "Configure the report",
    requestedSchema: {
      type: "object", required: ["name", "enabled"],
      properties: {
        name: { type: "string", title: "Name", minLength: 2 },
        enabled: { type: "boolean", default: false },
        copies: { type: "integer", minimum: 1, maximum: 5 },
        style: { type: "string", enum: ["a", "b"], enumNames: ["Short", "Long"] },
        date: { type: "string", format: "date" },
        tags: { type: "array", items: { anyOf: [{ const: "dev", title: "Dev" }, { const: "ops", title: "Ops" }] }, maxItems: 2 },
        template: { type: "openai/imagePicker", items: [{ id: "monthly", title: "Monthly" }] },
      },
    },
  };
  const input = requestFrom(method, 7, form)?.input;
  expect(input).toMatchObject({ kind: "form", tool: "reports", message: form.message });
  expect(input?.kind === "form" && input.fields).toContainEqual(expect.objectContaining({
    name: "style", type: "select", options: [{ value: "a", label: "Short" }, { value: "b", label: "Long" }],
  }));

  const required = { name: ["Report"], enabled: ["false"] };
  const fields = { ...required, copies: ["2"], tags: ["ops", "dev"], template: ["monthly"] };
  expect(answerResult(method, form, { fields })).toEqual({
    action: "accept", _meta: null,
    content: { name: "Report", enabled: false, copies: 2, tags: ["ops", "dev"], template: "monthly" },
  });

  for (const [key, values] of Object.entries({
    name: ["x"], enabled: ["yes"], copies: ["1.5"], style: ["Short"], date: ["2026-02-30"], tags: ["ops", "ops"], extra: ["foo"],
  })) {
    expect(() => answerResult(method, form, { fields: { ...required, [key]: values } })).toThrow();
  }
  expect(() => answerResult(method, form, { fields: {} })).toThrow("Name is required");
  expect(() => answerResult(method, form, { decision: "allow" })).toThrow();
});

test("links need an explicit continue, and requests Zane can't show can only be declined", () => {
  const link = { mode: "url", url: "https://example.org/verify", message: "Verify" };
  expect(requestFrom(method, 8, link)?.input).toMatchObject({ kind: "link", url: link.url });
  expect(answerResult(method, link, { decision: "allow" })).toEqual({ action: "accept", content: null, _meta: null });
  expect(() => answerResult(method, link, { fields: {} })).toThrow();

  for (const params of [
    { mode: "url", url: "javascript:alert(1)" },
    { mode: "url", url: "https://user:pass@example.org/" },
    { mode: "form", requestedSchema: { type: "object", properties: { nested: { type: "object" } } } },
  ]) {
    expect(requestFrom(method, 9, params)?.input?.kind).toBe("unsupported");
    expect(() => answerResult(method, params, { decision: "allow" })).toThrow();
    expect(answerResult(method, params, { decision: "deny" }).action).toBe("decline");
    expect(answerResult(method, params, { decision: "stop" }).action).toBe("cancel");
  }
});
