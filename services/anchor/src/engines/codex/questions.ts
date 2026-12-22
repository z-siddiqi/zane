import type { Form } from "../../../../../shared/api";
import { list, str, type JsonObject as Json } from "../../../../../shared/json";

type Fields = Record<string, string[]>;

// Blocking: an `item/tool/requestUserInput` RPC, answered by its response

export function blockingForm(params: Json): Form | null {
  return form(list(params.questions).map((question) => ({
    id: str(question.id),
    header: str(question.header),
    text: str(question.question),
    options: list(question.options).map(({ label, description }) => ({ value: str(label), label: str(label), description: str(description) })),
    other: question.isOther === true,
    secret: question.isSecret === true,
  })));
}

export function blockingAnswer(fields: Fields): Json {
  return { answers: Object.fromEntries(Object.entries(fields).map(([id, answers]) => [id, { answers }])) };
}

// Async: an agent message with `questions`, answered by the user's next message

export function asyncForm(item: Json): Form | null {
  return form(list(item.questions).map((question, index) => ({
    id: JSON.stringify(["request_user_input_async", item.id, index]),
    text: str(question.title),
    options: [question.options ?? []].flat().map((option) => ({ value: str(option), label: str(option) })),
    other: true,
  })));
}

export function asyncAnswer({ message, fields: questions }: Form, fields: Fields): string {
  const replies = questions.map(({ name, label }) => ({
    questionItemId: name,
    question: questions.length === 1 ? message : label,
    answer: fields[name]?.join("\n") ?? "",
  }));
  return `<send_user_message_question_reply>\n${JSON.stringify(replies)}\n</send_user_message_question_reply>`;
}

export function readAsyncAnswer(text: string): string {
  const replies = text.match(/^\s*<send_user_message_question_reply>(.*)<\/send_user_message_question_reply>\s*$/s)?.[1];
  if (!replies) return text;
  try {
    return [JSON.parse(replies)].flat().map((reply) => str(reply.answer)).join("\n") || text;
  } catch {
    return text;
  }
}

interface Question {
  id: string;
  header?: string;
  text: string;
  options: { value: string; label: string; description?: string }[];
  other: boolean;
  secret?: boolean;
}

function form(questions: Question[]): Form | null {
  if (!questions.length) return null;
  const single = questions.length === 1;
  return {
    tool: "Codex",
    message: single ? questions[0].text : "has some questions",
    kind: "form",
    fields: questions.map(({ id, header, text, options, other, secret }) => ({
      name: id,
      label: header || (single ? "Answer" : text),
      description: header && !single ? text : undefined,
      required: true,
      ...(options.length ? { type: "select", options, other } : { type: secret ? "password" : "text" }),
    })),
  };
}
