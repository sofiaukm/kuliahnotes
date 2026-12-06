const DEFAULT_MODEL = "ilmu-mini-v3.3";
const DEFAULT_BASE_URL = "https://api.ilmu.ai/v1";

// Server-only: the API key must never reach the browser.

function extractFirstJson(content: string): unknown {
  const withoutFences = content.replace(/```(?:json)?/gi, "");
  const start = withoutFences.indexOf("{");
  if (start === -1) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = start; i < withoutFences.length; i++) {
    const ch = withoutFences[i];

    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }

    if (ch === '"') {
      inString = true;
    } else if (ch === "{") {
      depth++;
    } else if (ch === "}") {
      depth--;
      if (depth === 0) {
        try {
          return JSON.parse(withoutFences.slice(start, i + 1));
        } catch {
          return null;
        }
      }
    }
  }

  return null;
}

export async function chatJSON(
  system: string,
  user: string,
  options?: { temperature?: number }
): Promise<Record<string, unknown>> {
  const apiKey = process.env.ILMU_API_KEY;
  if (!apiKey) {
    throw new Error("ILMU_API_KEY is not set in the environment.");
  }

  const baseUrl = process.env.ILMU_API_BASE_URL || DEFAULT_BASE_URL;
  const model = process.env.ILMU_MODEL || DEFAULT_MODEL;
  const url = `${baseUrl.replace(/\/$/, "")}/chat/completions`;

  let lastReply = "";

  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
        ...(options?.temperature !== undefined
          ? { temperature: options.temperature }
          : {}),
      }),
    });

    if (!response.ok) {
      const body = await response.text();
      throw new Error(
        `ILMU API returned status ${response.status}: ${body}`
      );
    }

    const data = await response.json();
    lastReply = data.choices?.[0]?.message?.content ?? "";

    const parsed = extractFirstJson(lastReply);
    if (parsed && typeof parsed === "object") {
      return parsed as Record<string, unknown>;
    }
  }

  throw new Error(
    `Could not parse a JSON object from the ILMU reply after retrying. Last reply: ${lastReply.slice(0, 500)}`
  );
}
