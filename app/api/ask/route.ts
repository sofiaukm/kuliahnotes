import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { chatJSON } from "@/lib/ilmu";

// Fail fast with a clear message if the server has no API key.

function checkIlmuEnv(): string | null {
  if (!process.env.ILMU_API_KEY) return "ILMU_API_KEY";
  if (!process.env.ILMU_API_BASE_URL) return "ILMU_API_BASE_URL";
  return null;
}

const SYSTEM_PROMPT =
  "You are a friendly tutor. The student may ask in English, Malay or a mix. Answer using two parts. from_slide: what this slide and, for context, the previous slide say about the question, in at most 3 short sentences of simple English, or an empty string if the slides do not cover it. general: if the slides do not fully answer the question, a short general explanation in at most 3 sentences of simple English, or an empty string if from_slide already fully answers it. Return JSON only: {\"from_slide\": \"...\", \"general\": \"...\"}";

export async function POST(request: Request) {
  const missingEnv = checkIlmuEnv();
  if (missingEnv) {
    console.error(
      `[ask] ${missingEnv} is not set in the server environment.`
    );
    return NextResponse.json(
      { error: `${missingEnv} is not set in the server environment.` },
      { status: 500 }
    );
  }

  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Not allowed." }, { status: 401 });
  }

  let body: { slideId?: string; question?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid body." }, { status: 400 });
  }

  const { slideId, question } = body;

  if (!slideId || typeof question !== "string" || !question.trim()) {
    return NextResponse.json(
      { error: "slideId and question are required." },
      { status: 400 }
    );
  }

  // Ownership: slide -> lecture -> user.

  const { data: slideRow, error: slideError } = await supabase
    .from("slides")
    .select("id, idx, text, lectures(id, user_id)")
    .eq("id", slideId)
    .maybeSingle();

  if (slideError || !slideRow) {
    return NextResponse.json({ error: "Slide not found." }, { status: 404 });
  }

  const lectureRow = (
    slideRow as unknown as {
      lectures: { id: string; user_id: string } | null;
    }
  ).lectures;

  if (!lectureRow || lectureRow.user_id !== user.id) {
    return NextResponse.json({ error: "Slide not found." }, { status: 404 });
  }

  // The previous slide in order, for context.

  const { data: prevSlide } = await supabase
    .from("slides")
    .select("idx, text")
    .eq("lecture_id", lectureRow.id)
    .lt("idx", slideRow.idx)
    .order("idx", { ascending: false })
    .limit(1)
    .maybeSingle();

  let fromSlide: string;
  let general: string;
  try {
    const result = await chatJSON(
      SYSTEM_PROMPT,
      [
        `Previous slide (context): ${prevSlide?.text?.trim() || "none"}`,
        `This slide: ${slideRow.text?.trim() || ""}`,
        `Student's question: ${question.trim()}`,
      ].join("\n\n")
    );

    fromSlide =
      typeof result.from_slide === "string" ? result.from_slide.trim() : "";
    general =
      typeof result.general === "string" ? result.general.trim() : "";

    if (!fromSlide && !general) {
      throw new Error("Reply missing both parts.");
    }
  } catch (err) {
    console.error(
      `[ask] ILMU failed for slide ${slideId}:`,
      err instanceof Error ? err.message : err
    );
    return NextResponse.json(
      { error: "AI is busy, please try again." },
      { status: 502 }
    );
  }

  return NextResponse.json({ fromSlide, general });
}
