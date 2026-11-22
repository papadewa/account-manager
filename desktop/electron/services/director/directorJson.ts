/**
 * Browser LLMs (Dola, Gemini, ChatGPT) often answer with JSON that `JSON.parse`
 * rejects: unescaped double quotes inside Indonesian prose, raw newlines inside
 * a string, a trailing comma, a cut-off payload, or the chat action bar
 * ("Today 17:14") pasted after the object. A strict parse used to throw here,
 * which silently moved the whole blueprint to the local rule engine.
 *
 * `parseDirectorJson` returns the payload as parsed plus whether it needed
 * repair, so the caller can log a recovered answer instead of dropping it.
 */

export interface DirectorJsonParseResult {
  ok: boolean;
  value?: any;
  /** The exact text handed to JSON.parse (after any repair). */
  text: string;
  repaired: boolean;
  error?: string;
  position?: number;
  /** True when no `{` was found in the answer at all. */
  empty?: boolean;
}

function extractPayloads(raw: string): string[] {
  const text = String(raw ?? "");
  const start = text.indexOf("{");
  if (start < 0) return [];
  const end = text.lastIndexOf("}");
  const payloads: string[] = [];
  // Complete object, dropping trailing chat chrome.
  if (end > start) payloads.push(text.slice(start, end + 1));
  // Cut-off or unterminated object: keep the remainder and close it later.
  const rest = text.slice(start);
  if (end <= start || rest.length !== end - start + 1) payloads.push(rest);
  return payloads;
}

function stripTrailingCommas(value: string): string {
  return value.replace(/,(\s*[}\]])/g, "$1");
}

function nextMeaningful(value: string, index: number): string {
  let i = index;
  while (i < value.length && /\s/.test(value[i])) i += 1;
  return value[i] ?? "";
}

/** A `,` only ends a value when a new key/value can actually follow it. */
function startsValueOrKey(value: string, index: number): boolean {
  let i = index;
  while (i < value.length && /\s/.test(value[i])) i += 1;
  const ch = value[i] ?? "";
  if (!ch) return false;
  if (ch === '"' || ch === "{" || ch === "[" || ch === "-" || /[0-9]/.test(ch)) return true;
  return /^(true|false|null)\b/.test(value.slice(i));
}

/**
 * Re-encode unsafe inner quotes and control characters while keeping the
 * structure. Keys close on `:`, prose values close only where valid JSON could
 * continue with a separator.
 */
function repairStrings(input: string): string {
  const stack: ("object" | "array")[] = [];
  let expectingKey = false;
  let inString = false;
  let isKey = false;
  let out = "";

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];

    if (!inString) {
      out += ch;
      if (ch === '"') {
        inString = true;
        isKey = stack[stack.length - 1] === "object" && expectingKey;
      } else if (ch === "{") {
        stack.push("object");
        expectingKey = true;
      } else if (ch === "[") {
        stack.push("array");
        expectingKey = false;
      } else if (ch === "}") {
        stack.pop();
        expectingKey = false;
      } else if (ch === "]") {
        stack.pop();
        expectingKey = false;
      } else if (ch === ",") {
        if (stack[stack.length - 1] === "object") expectingKey = true;
      } else if (ch === ":") {
        expectingKey = false;
      }
      continue;
    }

    if (ch === "\\") {
      out += ch + (input[i + 1] ?? "");
      i += 1;
      continue;
    }
    if (ch === "\n") {
      out += "\\n";
      continue;
    }
    if (ch === "\r") {
      continue;
    }
    if (ch === "\t") {
      out += "\\t";
      continue;
    }
    if (ch === '"') {
      const next = nextMeaningful(input, i + 1);
      let closes: boolean;
      if (next === "") {
        closes = true;
      } else if (isKey) {
        closes = next === ":";
      } else if (next === ",") {
        // `"Dia bilang "halo", lalu pergi"` — the comma belongs to the prose,
        // not to the object, so only accept it when a member can follow.
        closes = startsValueOrKey(input, input.indexOf(",", i + 1) + 1);
      } else {
        closes = next === "}" || next === "]";
      }
      if (closes) {
        out += '"';
        inString = false;
      } else {
        out += '\\"';
      }
      continue;
    }
    out += ch;
  }

  if (inString) out += '"';
  return out;
}

/** Close strings/objects/arrays left open by a truncated answer. */
function closeOpenContainers(input: string): string {
  const stack: string[] = [];
  let inString = false;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (inString) {
      if (ch === "\\") {
        i += 1;
        continue;
      }
      if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "{" || ch === "[") stack.push(ch);
    else if (ch === "}" || ch === "]") stack.pop();
  }
  let out = input;
  if (inString) out += '"';
  for (let i = stack.length - 1; i >= 0; i -= 1) out += stack[i] === "{" ? "}" : "]";
  return out;
}

function positionFromError(message: string): number | undefined {
  const match = message.match(/position\s+(\d+)/i);
  if (match) return Number(match[1]);
  return undefined;
}

/** Short window around a parse failure so the log shows the offending text. */
export function jsonErrorContext(text: string, position?: number, radius = 90): string {
  const value = String(text ?? "");
  if (!value) return "(kosong)";
  if (position === undefined || !Number.isFinite(position)) {
    return value.length > radius * 2 ? `${value.slice(0, radius * 2)}…` : value;
  }
  const start = Math.max(0, position - radius);
  const end = Math.min(value.length, position + radius);
  return `${start > 0 ? "…" : ""}${value.slice(start, end)}${end < value.length ? "…" : ""}`;
}

export function parseDirectorJson(raw: string): DirectorJsonParseResult {
  const payloads = extractPayloads(raw);
  if (!payloads.length) {
    return {
      ok: false,
      text: "",
      repaired: false,
      empty: true,
      error: "Jawaban tidak memuat objek JSON sama sekali.",
    };
  }

  let firstError = "";
  let firstPosition: number | undefined;
  let firstText = "";

  for (const candidate of payloads) {
    const repairedStrings = repairStrings(candidate);
    const attempts = [
      { text: candidate, repaired: false },
      { text: repairedStrings, repaired: true },
      { text: closeOpenContainers(repairedStrings), repaired: true },
      { text: stripTrailingCommas(closeOpenContainers(repairedStrings)), repaired: true },
    ];
    for (const attempt of attempts) {
      try {
        return { ok: true, value: JSON.parse(attempt.text), text: attempt.text, repaired: attempt.repaired };
      } catch (error: any) {
        if (!firstError) {
          firstError = error?.message || String(error);
          firstPosition = positionFromError(firstError);
          firstText = attempt.text;
        }
      }
    }
  }

  return {
    ok: false,
    text: firstText,
    repaired: false,
    error: firstError,
    position: firstPosition,
  };
}
