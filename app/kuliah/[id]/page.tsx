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

  const { data: slides, error: slidesError } = await supabase
    .from("slides")
    .select(
      "id, idx, text, has_video, skip_question, questions(id, prompt, expected_points, common_mistake, attempts(id))"
    )
    .eq("lecture_id", lecture.id)
    .order("idx", { ascending: true });

  if (slidesError) {
    console.error(
      `[lecture] slides query failed for lecture ${lecture.id}:`,
      slidesError.code,
      slidesError.message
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
      attempts: Array<{ id: string }> | null;
    }> | null;
  }>;

  const slidesList: SlideData[] = rawSlides.map((slide) => {
    const question = slide.questions?.[0] ?? null;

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
      answered: (question?.attempts?.length ?? 0) > 0,
    };
  });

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
