import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import LectureView, {
  type NoteData,
  type SlideData,
} from "./lecture-view";

export default async function LectureDetail({
  params,
  searchParams,
}: {
  params: { id: string };
  searchParams: { slide?: string; t?: string };
}) {
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/start");
  }

  const { data: lecture } = await supabase
    .from("lectures")
    .select("id, title, course_code, file_name, file_size")
    .eq("id", params.id)
    .eq("user_id", user.id)
    .maybeSingle();

  if (!lecture) {
    // Lectures belong to the anonymous session that uploaded them, so
    // a missing lecture usually means the student switched browsers.

    return (
      <main className="mx-auto flex min-h-screen w-full max-w-2xl flex-col items-center justify-center gap-6 p-8 text-center">
        <h1 className="text-3xl font-bold tracking-tight">
          Lecture not found
        </h1>
        <p className="text-neutral-600 dark:text-neutral-400">
          We could not find this lecture on this device. Lectures are
          saved to the browser you uploaded them from. Open it in that
          browser, or upload the PPTX again here.
        </p>
        <Link
          href="/lectures"
          className="h-12 rounded-full bg-foreground px-8 text-lg font-medium text-background transition-colors hover:bg-neutral-700 dark:hover:bg-neutral-300"
        >
          Go to My lectures
        </Link>
      </main>
    );
  }

  // The student's nickname for the revision PDF title page.

  const { data: profileRow } = await supabase
    .from("profiles")
    .select("nickname")
    .eq("id", user.id)
    .maybeSingle();

  const nickname = profileRow?.nickname?.trim() ?? "";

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

  // Load the user's notes for this lecture, ordered by slide and time.

  const { data: notesRows, error: notesError } = await supabase
    .from("notes")
    .select("id, slide_id, t_seconds, text, image, created_at")
    .eq("lecture_id", lecture.id)
    .eq("user_id", user.id)
    .order("t_seconds", { ascending: true });

  if (notesError) {
    console.error(
      `[lecture] notes query failed for lecture ${lecture.id}:`,
      notesError.code,
      notesError.message
    );
  }

  const slideIdxById = new Map(slidesList.map((s) => [s.id, s.idx]));

  const notes: NoteData[] = (notesRows ?? [])
    .filter((note) => slideIdxById.has(note.slide_id))
    .map((note) => ({
      id: note.id,
      slideId: note.slide_id,
      slideIdx: slideIdxById.get(note.slide_id) ?? 0,
      tSeconds: note.t_seconds ?? 0,
      text: note.text ?? "",
      image: note.image ?? null,
    }))
    .sort((a, b) => a.slideIdx - b.slideIdx || a.tSeconds - b.tSeconds);

  // Deep link: /lectures/[id]?slide=4&t=72 opens that slide at that time
  // once the PPTX file has been selected.

  const deepLinkSlide = Number.parseInt(searchParams.slide ?? "", 10);
  const deepLinkT = Number.parseInt(searchParams.t ?? "", 10);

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

      <LectureView
        lecture={{
          id: lecture.id,
          title: lecture.title,
          courseCode: lecture.course_code,
          fileName: lecture.file_name ?? "",
          fileSize: lecture.file_size ?? 0,
        }}
        nickname={nickname}
        slides={slidesList}
        notes={notes}
        deepLink={{
          slide: Number.isFinite(deepLinkSlide) ? deepLinkSlide : null,
          t: Number.isFinite(deepLinkT) ? deepLinkT : null,
        }}
      />
    </main>
  );
}
