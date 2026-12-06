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
  "You are a friendly tutor. The student may ask in English, Malay or a mix. You are given the text of every slide in one lecture, and the slide the student is currently on. Answer using two parts. from_slides: answer the question using any slide in the lecture, preferring the current slide the student is on, in at most 3 short sentences of simple English, or an empty string if no slide covers it. slides: the slide numbers you used for the answer, as an array of integers (empty if from_slides is empty). general: if the slides do not fully answer the question, a short general explanation in at most 3 sentences of simple English, or an empty string if the slides already fully answer it. Return JSON only: {\"from_slides\": \"...\", \"slides\": [3], \"general\": \"...\"}";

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

  const slideTexts = (allSlides as Array<{ idx: number; text: string | null }>)
    .map((s) => `Slide ${s.idx}: ${(s.text ?? "").trim()}`)
    .join("\n");

  let fromSlides: string;
  let usedSlides: number[];
  let general: string;
  try {
    const result = await chatJSON(
      SYSTEM_PROMPT,
      [
        `All slides of this lecture:\n${slideTexts}`,
        `The student is currently on slide ${slideRow.idx}.`,
        `Student's question: ${question.trim()}`,
      ].join("\n\n")
    );

    fromSlides =
      typeof result.from_slides === "string" ? result.from_slides.trim() : "";

    usedSlides = Array.isArray(result.slides)
      ? result.slides.filter(
          (n): n is number => typeof n === "number" && Number.isInteger(n)
        )
      : [];

    general =
      typeof result.general === "string" ? result.general.trim() : "";

    if (!fromSlides && !general) {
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

  return NextResponse.json({ fromSlides, slides: usedSlides, general });
}
