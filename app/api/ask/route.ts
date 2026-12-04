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
  "You are a friendly tutor. Answer the student's question in at most 4 short sentences of simple English, using only the given slide text and, for context, the previous slide's text. The student may ask in English, Malay or a mix. If the slide text does not cover the question, say honestly that the slide does not cover it and suggest what to look for. Return JSON only: {\"answer\": \"...\"}";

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

  let answer: string;
  try {
    const result = await chatJSON(
      SYSTEM_PROMPT,
      [
        `Previous slide (context): ${prevSlide?.text?.trim() || "none"}`,
        `This slide: ${slideRow.text?.trim() || ""}`,
        `Student's question: ${question.trim()}`,
      ].join("\n\n")
    );

    if (typeof result.answer !== "string" || !result.answer.trim()) {
      throw new Error("Reply missing answer.");
    }
    answer = result.answer.trim();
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

  return NextResponse.json({ answer });
}
