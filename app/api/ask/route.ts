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
  "You are a friendly tutor. The student may ask in English, Malay or a mix. You are given the text of every slide in one lecture, and the slide the student is currently on. Answer the question in at most 4 short sentences of simple English. Prefer what the slides say; if the slides do not cover the question, give a short general explanation. Never make up dates, marks or university rules; for those, tell the student to check with the lecturer. Return JSON only: {\"answer\": \"...\"}";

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

  // The whole lecture's slides, each labelled, for the AI's context.

  const { data: allSlides, error: allSlidesError } = await supabase
    .from("slides")
    .select("idx, text")
    .eq("lecture_id", lectureRow.id)
    .order("idx", { ascending: true });

  if (allSlidesError || !allSlides) {
    return NextResponse.json(
      { error: "Could not load the lecture slides." },
      { status: 500 }
    );
  }

  const slideTexts = (
    allSlides as Array<{ idx: number; text: string | null }>
  )
    .map((s) => `Slide ${s.idx}: ${(s.text ?? "").trim()}`)
    .join("\n");

  let answer: string;
  try {
    const result = await chatJSON(
      SYSTEM_PROMPT,
      [
        `All slides of this lecture:\n${slideTexts}`,
        `The student is currently on slide ${slideRow.idx}.`,
        `Student's question: ${question.trim()}`,
      ].join("\n\n"),
      { temperature: 0.3 }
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
