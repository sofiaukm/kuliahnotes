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
  'You are a friendly tutor checking a university student\'s answer. The student may write in English, Malay or a mix (Manglish), with short forms or analogies. Judge whether they UNDERSTAND THE CONCEPT, not their grammar or exact wording. Judge the answer ONLY against what the question actually asks. Do not require examples, numbers or extra details unless the question asks for them. If the student explains the main idea correctly in their own words, the verdict is \'correct\' even if it is short. \'missing\' must only list points the question asked for. verdict: \'correct\' if all key points are there, \'partial\' if some are, \'incorrect\' if none or the idea is wrong. feedback: 1-2 short, encouraging sentences in simple English. First say what they got right, then what is missing. If the verdict is not \'correct\', also write \'explain\': re-explain the concept in at most 5 sentences of simple English with ONE everyday analogy, using only ideas from the slide text. Return JSON only: {"verdict":"correct|partial|incorrect","feedback":"...","missing":["..."],"explain":"..."}';

function isVerdict(value: unknown): value is "correct" | "partial" | "incorrect" {
  return (
    value === "correct" || value === "partial" || value === "incorrect"
  );
}

export async function POST(request: Request) {
  const missingEnv = checkIlmuEnv();
  if (missingEnv) {
    console.error(
      `[grade] ${missingEnv} is not set in the server environment.`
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

  let body: { questionId?: string; answer?: string; isReview?: boolean };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid body." }, { status: 400 });
  }

  const { questionId, answer, isReview } = body;

  if (!questionId || typeof answer !== "string" || !answer.trim()) {
    return NextResponse.json(
      { error: "questionId and answer are required." },
      { status: 400 }
    );
  }

  // Ownership: question -> slide -> lecture -> user.

  const { data: question, error: questionError } = await supabase
    .from("questions")
    .select(
      "id, prompt, expected_points, slides(id, text, lectures(id, user_id))"
    )
    .eq("id", questionId)
    .maybeSingle();

  if (questionError || !question) {
    return NextResponse.json(
      { error: "Question not found." },
      { status: 404 }
    );
  }

  // Many-to-one embeds return a single object (not an array), but the
  // generated types describe an array; cast through unknown to the shape
  // PostgREST actually returns.

  const slideRow = question.slides as unknown as {
    id: string;
    text: string | null;
    lectures: { id: string; user_id: string } | null;
  } | null;
  const lectureRow = slideRow?.lectures ?? null;

  if (!slideRow || !lectureRow || lectureRow.user_id !== user.id) {
    return NextResponse.json(
      { error: "Question not found." },
      { status: 404 }
    );
  }

  let result: Record<string, unknown>;
  try {
    result = await chatJSON(
      SYSTEM_PROMPT,
      [
        `Question: ${question.prompt ?? ""}`,
        `Expected points: ${JSON.stringify(question.expected_points ?? [])}`,
        `Slide text: ${slideRow.text ?? ""}`,
        `Student's answer: ${answer.trim()}`,
      ].join("\n\n")
    );
  } catch (err) {
    console.error(
      `[grade] ILMU failed for question ${questionId}:`,
      err instanceof Error ? err.message : err
    );
    return NextResponse.json(
      { error: "AI is busy, please try again." },
      { status: 502 }
    );
  }

  const verdict = result.verdict;
  if (!isVerdict(verdict)) {
    console.error(
      `[grade] invalid verdict for question ${questionId}:`,
      JSON.stringify(result).slice(0, 300)
    );
    return NextResponse.json(
      { error: "AI is busy, please try again." },
      { status: 502 }
    );
  }

  const feedback = typeof result.feedback === "string" ? result.feedback : "";
  const missing = Array.isArray(result.missing)
    ? result.missing.filter((p): p is string => typeof p === "string")
    : [];
  const explain =
    verdict !== "correct" && typeof result.explain === "string"
      ? result.explain
      : null;

  const { data: attempt, error: insertError } = await supabase
    .from("attempts")
    .insert({
      question_id: questionId,
      user_id: user.id,
      answer: answer.trim(),
      verdict,
      feedback,
      missing,
      explain,
      is_review: isReview === true,
    })
    .select("id")
    .single();

  // If the explain column has not been migrated yet (SQLSTATE 42703, or
  // PostgREST's schema-cache miss for it), save without that column so
  // grading still works.

  const explainMissing =
    insertError?.code === "42703" ||
    (insertError?.message?.includes("Could not find the 'explain' column") ??
      false);

  if (explainMissing) {
    console.warn(
      "[grade] attempts.explain is missing (migration not run); saving without it."
    );
    const { data: retry, error: retryError } = await supabase
      .from("attempts")
      .insert({
        question_id: questionId,
        user_id: user.id,
        answer: answer.trim(),
        verdict,
        feedback,
        missing,
        is_review: isReview === true,
      })
      .select("id")
      .single();

    if (retryError) {
      console.error(
        `[grade] attempt insert failed for question ${questionId}:`,
        retryError.code,
        retryError.message
      );
      return NextResponse.json(
        { error: "Could not save your answer." },
        { status: 500 }
      );
    }

    return NextResponse.json({
      attemptId: retry.id,
      verdict,
      feedback,
      missing,
      explain,
    });
  }

  if (insertError) {
    console.error(
      `[grade] attempt insert failed for question ${questionId}:`,
      insertError.message
    );
    return NextResponse.json(
      { error: "Could not save your answer." },
      { status: 500 }
    );
  }

  // Partial or incorrect answers come back for review tomorrow.

  if (verdict === "partial" || verdict === "incorrect") {
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);

    const { error: reviewError } = await supabase.from("reviews").upsert(
      {
        question_id: questionId,
        user_id: user.id,
        step: 1,
        due_on: tomorrow.toISOString().slice(0, 10),
      },
      { onConflict: "question_id, user_id, step" }
    );

    if (reviewError) {
      console.error(
        `[grade] review upsert failed for question ${questionId}:`,
        reviewError.message
      );
      // The attempt itself is saved; the review is best-effort.
    }
  }

  return NextResponse.json({
    attemptId: attempt.id,
    verdict,
    feedback,
    missing,
    explain,
  });
}
