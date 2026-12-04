import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import WatchLecture, { type SlideData } from "./watch-lecture";
import GenerateQuestionsButton from "./generate-questions-button";

export default async function KuliahDetail({
  params,
}: {
  params: { id: string };
}) {
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/mula");
  }

  const { data: lecture } = await supabase
    .from("lectures")
    .select("id, title, course_code, file_name, file_size")
    .eq("id", params.id)
    .eq("user_id", user.id)
    .maybeSingle();

  if (!lecture) {
    notFound();
  }

  // Load slides and questions in one query, and attempts separately.
  // Embedding attempts with an explicit column list breaks the whole
  // query when the schema is ahead of the database (e.g. the explain
  // column before its migration runs), so attempts use a separate
  // query with a resilient column list.

  const { data: slides, error: slidesError } = await supabase
    .from("slides")
    .select(
      "id, idx, text, has_video, skip_question, questions(id, prompt, expected_points, common_mistake)"
    )
    .eq("lecture_id", lecture.id)
    .order("idx", { ascending: true });

  const slidesRowCount = (slides ?? []).length;

  if (slidesError) {
    console.error(
      `[lecture] slides query failed for lecture ${lecture.id}:`,
      slidesError.code,
      slidesError.message,
      `(returned ${slidesRowCount} rows)`
    );
  }

  const rawSlides = (slides ?? []) as Array<{
    id: string;
    idx: number;
    text: string | null;
    has_video: boolean | null;
    skip_question: boolean | null;
    questions: Array<{
      id: string;
      prompt: string | null;
      expected_points: unknown;
      common_mistake: string | null;
    }> | null;
  }>;

  const questionIds = rawSlides
    .flatMap((slide) => slide.questions ?? [])
    .map((question) => question.id);

  // Fetch this user's attempts for these questions in a separate query
  // (not embedded in the slides query), so a schema mismatch on one
  // column cannot break the whole page.

  type AttemptRow = {
    id: string;
    question_id: string;
    answer: string | null;
    verdict: string | null;
    feedback: string | null;
    explain: string | null;
    created_at: string;
  };

  const attemptsByQuestion = new Map<string, AttemptRow[]>();

  if (questionIds.length > 0) {
    const withExplain = await supabase
      .from("attempts")
      .select("id, question_id, answer, verdict, feedback, explain, created_at")
      .in("question_id", questionIds)
      .eq("user_id", user.id);

    let attempts: AttemptRow[] | null = null;
    let attemptsError: { code?: string; message: string } | null =
      withExplain.error;

    // If the explain column has not been migrated yet (SQLSTATE 42703),
    // retry without it and show explanations as absent.

    if (withExplain.error?.code === "42703") {
      console.warn(
        `[lecture] attempts.explain is missing (migration not run); retrying without it.`
      );
      const withoutExplain = await supabase
        .from("attempts")
        .select("id, question_id, answer, verdict, feedback, created_at")
        .in("question_id", questionIds)
        .eq("user_id", user.id);
      attempts = (withoutExplain.data ?? []).map((row: Record<string, unknown>) => ({
        ...(row as unknown as AttemptRow),
        explain: null,
      }));
      attemptsError = withoutExplain.error;
    } else {
      attempts = withExplain.data as AttemptRow[] | null;
    }

    if (attemptsError) {
      console.error(
        `[lecture] attempts query failed for lecture ${lecture.id}:`,
        attemptsError.code,
        attemptsError.message,
        `(${attempts?.length ?? 0} rows)`
      );
    }

    for (const attempt of attempts ?? []) {
      const list = attemptsByQuestion.get(attempt.question_id) ?? [];
      list.push(attempt);
      attemptsByQuestion.set(attempt.question_id, list);
    }
  }

  const slidesList: SlideData[] = rawSlides.map((slide) => {
    const question = slide.questions?.[0] ?? null;

    // Sort by created_at descending so the newest attempt wins,
    // regardless of the order the query returned.

    const attempts = question
      ? [...(attemptsByQuestion.get(question.id) ?? [])].sort(
          (a, b) =>
            new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
        )
      : [];

    const latestAttempt = attempts[0] ?? null;

    return {
      id: slide.id,
      idx: slide.idx,
      text: slide.text ?? "",
      hasVideo: slide.has_video ?? false,
      skipQuestion: slide.skip_question ?? false,
      question: question
        ? {
            id: question.id,
            prompt: question.prompt ?? "",
            expectedPoints: question.expected_points ?? null,
            commonMistake: question.common_mistake ?? null,
          }
        : null,
      answered: attempts.length > 0,
      lastAttempt: latestAttempt
        ? {
            answer: latestAttempt.answer ?? "",
            verdict:
              latestAttempt.verdict === "correct" ||
              latestAttempt.verdict === "partial" ||
              latestAttempt.verdict === "incorrect"
                ? latestAttempt.verdict
                : null,
            feedback: latestAttempt.feedback ?? "",
            explain: latestAttempt.explain ?? null,
          }
        : null,
    };
  });

  if (slidesError || slidesRowCount === 0) {
    return (
      <main className="mx-auto flex min-h-screen w-full max-w-2xl flex-col gap-6 p-8 sm:p-12">
        <h1 className="text-3xl font-bold tracking-tight">{lecture.title}</h1>
        <p className="text-red-500">
          {slidesError
            ? `Could not load slides (${slidesError.code}): ${slidesError.message}`
            : "This lecture has no slides."}
        </p>
      </main>
    );
  }

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-4xl flex-col gap-8 p-4 sm:p-8">
      <header className="flex flex-col gap-1">
        <h1 className="text-3xl font-bold tracking-tight">{lecture.title}</h1>
        {lecture.course_code && (
          <p className="text-sm text-neutral-500 dark:text-neutral-400">
            {lecture.course_code}
          </p>
        )}
      </header>

      <WatchLecture
        lecture={{
          id: lecture.id,
          title: lecture.title,
          courseCode: lecture.course_code,
          fileName: lecture.file_name ?? "",
          fileSize: lecture.file_size ?? 0,
        }}
        slides={slidesList}
      />

      <footer className="mt-4 border-t border-black/[.08] pt-6 dark:border-white/[.145]">
        <GenerateQuestionsButton
          lectureId={lecture.id}
          hasQuestions={slidesList.some((slide) => slide.question !== null)}
        />
      </footer>
    </main>
  );
}
