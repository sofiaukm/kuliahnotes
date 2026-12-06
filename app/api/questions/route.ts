import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { chatJSON } from "@/lib/ilmu";

// Fail fast with a clear message if the server has no API key,
// instead of processing every slide and reporting failed: N.

function checkIlmuEnv(): string | null {
  if (!process.env.ILMU_API_KEY) return "ILMU_API_KEY";
  if (!process.env.ILMU_API_BASE_URL) return "ILMU_API_BASE_URL";
  return null;
}

const SYSTEM_PROMPT =
  'You are a tutor asking a university student in Malaysia one question after they watch one lecture slide. Write ONE short question (maximum 25 words) about the main concept of THIS SLIDE ONLY. The previous slide\'s text is only context; never ask about the previous slide. The question must ask the student to explain in their own words, about one thing only. No yes/no questions and no pure definition recall. Only ask about ideas that are written in this slide\'s text. Never ask about anything that is not in the slide text. Use simple, natural English. If this slide is only the lecture title, a list of topics, an agenda, or has nothing to teach, return {"skip": true}. Otherwise return JSON only: {"skip": false, "question": "...", "expected_points": ["2 to 4 key points a good answer should include"], "common_mistake": "one common misconception"}';

// Fixed skip rule: the first slide (in presentation order) is skipped
// only when it is a short title slide, and early slides whose first
// characters look like a topic list / agenda have nothing to test.
// Lecturers split lectures into parts, so a later part's first slide
// can be real content - a long first slide gets a question.

const SKIP_PREFIXES = [
  "topics covered",
  "outline",
  "agenda",
  "contents",
  "learning outcomes",
];

const TITLE_SLIDE_MAX_WORDS = 15;

function normaliseSlideText(text: string | null): string {
  return (text ?? "")
    .replace(/\u00A0/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function isFixedSkipSlide(idx: number, text: string | null): boolean {
  // The first slide is skipped only when it is a title slide: at most
  // 15 words after normalising whitespace.

  if (idx === 1) {
    const words = normaliseSlideText(text).split(" ").filter(Boolean);
    return words.length <= TITLE_SLIDE_MAX_WORDS;
  }

  const head = normaliseSlideText(text).slice(0, 40).toLowerCase();

  return SKIP_PREFIXES.some(
    (prefix) => head.includes(prefix)
  );
}

type SlideRow = {
  id: string;
  idx: number;
  text: string | null;
  skip_question: boolean;
  question_id?: string;
};

export async function POST(request: Request) {
  const missingEnv = checkIlmuEnv();
  if (missingEnv) {
    console.error(
      `[questions] ${missingEnv} is not set in the server environment.`
    );
    return NextResponse.json(
      {
        error: `${missingEnv} is not set in the server environment.`,
      },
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

  let body: { lectureId?: string; regenerate?: boolean };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid body." }, { status: 400 });
  }

  const lectureId = body.lectureId;
  if (!lectureId) {
    return NextResponse.json(
      { error: "lectureId is required." },
      { status: 400 }
    );
  }

  const regenerate = body.regenerate === true;

  const { data: lecture, error: lectureError } = await supabase
    .from("lectures")
    .select("id")
    .eq("id", lectureId)
    .eq("user_id", user.id)
    .maybeSingle();

  if (lectureError || !lecture) {
    return NextResponse.json(
      { error: "Lecture not found." },
      { status: 404 }
    );
  }

  if (regenerate) {
    // Delete this lecture's questions and clear the skip flags so
    // every slide is considered again.

    const { data: slidesForDelete, error: selectError } = await supabase
      .from("slides")
      .select("id")
      .eq("lecture_id", lectureId);

    if (selectError) {
      return NextResponse.json(
        { error: "Could not load slides." },
        { status: 500 }
      );
    }

    if (slidesForDelete && slidesForDelete.length > 0) {
      const slideIds = slidesForDelete.map((slide) => slide.id);

      const { error: deleteError } = await supabase
        .from("questions")
        .delete()
        .in("slide_id", slideIds);

      if (deleteError) {
        console.error(
          `[questions] delete failed for lecture ${lectureId}:`,
          deleteError.message
        );
        return NextResponse.json(
          { error: "Could not delete the existing questions." },
          { status: 500 }
        );
      }

      const { error: resetError } = await supabase
        .from("slides")
        .update({ skip_question: false })
        .eq("lecture_id", lectureId);

      if (resetError) {
        console.error(
          `[questions] reset skip flags failed for lecture ${lectureId}:`,
          resetError.message
        );
        return NextResponse.json(
          { error: "Could not reset the slides." },
          { status: 500 }
        );
      }
    }
  }

  const { data: slides, error: slidesError } = await supabase
    .from("slides")
    .select("id, idx, text, skip_question, questions(id)")
    .eq("lecture_id", lectureId)
    .order("idx", { ascending: true });

  if (slidesError || !slides) {
    return NextResponse.json(
      { error: "Could not load slides." },
      { status: 500 }
    );
  }

  // Flatten the nested questions aggregate into a plain id.

  const flatSlides: SlideRow[] = (slides as Array<
    Omit<SlideRow, "question_id"> & { questions: Array<{ id: string }> }
  >).map((slide) => ({
    id: slide.id,
    idx: slide.idx,
    text: slide.text,
    skip_question: slide.skip_question,
    question_id: slide.questions?.[0]?.id,
  }));

  const toProcess = flatSlides.filter(
    (slide) => !slide.skip_question && !slide.question_id
  );

  let created = 0;
  let skipped = 0;
  let failed = 0;

  // Fixed-rule skips happen before any ILMU call.

  for (const slide of toProcess) {
    if (isFixedSkipSlide(slide.idx, slide.text)) {
      const { error: updateError } = await supabase
        .from("slides")
        .update({ skip_question: true })
        .eq("id", slide.id);

      if (updateError) {
        failed++;
        console.error(
          `[questions] fixed skip update failed for slide ${slide.idx} (lecture ${lectureId}):`,
          updateError.message
        );
        continue;
      }
      skipped++;
    }
  }

  const toAskIlmu = toProcess.filter(
    (slide) => !isFixedSkipSlide(slide.idx, slide.text)
  );

  for (const slide of toAskIlmu) {
    const orderedIndex = flatSlides.findIndex((s) => s.id === slide.id);
    const previousSlide =
      orderedIndex > 0 ? flatSlides[orderedIndex - 1] : null;
    const previousText = previousSlide?.text?.trim() || "none";

    try {
      const result = await chatJSON(
        SYSTEM_PROMPT,
        `Previous slide (context only): ${previousText}\n\nThis slide: ${
          slide.text?.trim() || ""
        }`
      );

      if (result.skip === true) {
        skipped++;
        const { error: updateError } = await supabase
          .from("slides")
          .update({ skip_question: true })
          .eq("id", slide.id);

        if (updateError) throw updateError;
        continue;
      }

      const question = result.question;
      const expectedPoints = result.expected_points;
      const commonMistake = result.common_mistake;

      if (typeof question !== "string" || !question.trim()) {
        throw new Error("Reply missing question.");
      }

      const { error: insertError } = await supabase.from("questions").insert({
        slide_id: slide.id,
        prompt: question.trim(),
        expected_points: expectedPoints ?? null,
        common_mistake:
          typeof commonMistake === "string" ? commonMistake : null,
      });

      if (insertError) throw insertError;
      created++;
    } catch (err) {
      failed++;
      console.error(
        `[questions] slide ${slide.idx} (lecture ${lectureId}) failed:`,
        err instanceof Error ? err.message : err
      );
    }
  }

  return NextResponse.json({ created, skipped, failed });
}
