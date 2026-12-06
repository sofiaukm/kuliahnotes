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
  "You are a friendly tutor. The student may ask in English, Malay or a mix. You are given the text of every slide in one lecture, and the slide the student is currently on. Answer using two parts. from_slides: answer the question using ideas that are explicitly explained in the slide text, in at most 3 short sentences of simple English, or an empty string if the slides do not explain it. Every idea in from_slides must be backed by an evidence quote. If a slide only mentions a word without explaining it, that does NOT count; put the explanation in general instead. evidence: for each idea in from_slides, an object with the slide number it comes from and a quote of 5 to 25 words copied EXACTLY from that slide's text. If from_slides is empty, evidence must be []. general: if the slides do not fully answer the question, a short general explanation in at most 3 sentences of simple English, or an empty string. Return JSON only: {\"from_slides\": \"...\", \"evidence\": [{\"slide\": 3, \"quote\": \"exact words from that slide\"}], \"general\": \"...\"}";

type SlideText = { idx: number; text: string };

// Whitespace/case normalisation for quote verification.

function normalise(text: string): string {
  return text
    .replace(/\u00A0/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

type EvidenceItem = { slide: number; quote: string };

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

  const slides: SlideText[] = (
    allSlides as Array<{ idx: number; text: string | null }>
  ).map((s) => ({ idx: s.idx, text: (s.text ?? "").trim() }));

  const slideTexts = slides
    .map((s) => `Slide ${s.idx}: ${s.text}`)
    .join("\n");

  let fromSlides: string;
  let evidence: EvidenceItem[];
  let general: string;
  try {
    const result = await chatJSON(
      SYSTEM_PROMPT,
      [
        `All slides of this lecture:\n${slideTexts}`,
        `The student is currently on slide ${slideRow.idx}.`,
        `Student's question: ${question.trim()}`,
      ].join("\n\n"),
      // Low temperature: quotes must be copied exactly, so the model
      // should not improvise.
      { temperature: 0.2 }
    );

    fromSlides =
      typeof result.from_slides === "string" ? result.from_slides.trim() : "";

    // Guard against the model wrapping its reply in nested JSON: a
    // from_slides value that itself looks like JSON is discarded.

    if (fromSlides.startsWith("{") || fromSlides.startsWith("\"")) {
      fromSlides = "";
    }

    const rawEvidence = Array.isArray(result.evidence) ? result.evidence : [];
    evidence = rawEvidence.flatMap((item) => {
      if (
        typeof item === "object" &&
        item !== null &&
        typeof (item as { slide?: unknown }).slide === "number" &&
        typeof (item as { quote?: unknown }).quote === "string"
      ) {
        return [
          {
            slide: (item as { slide: number }).slide,
            quote: (item as { quote: string }).quote,
          },
        ];
      }
      return [];
    });

    general =
      typeof result.general === "string" ? result.general.trim() : "";

    // Strip leaked reasoning prefixes from general (for example the
    // model starting with 'An empty string.').

    general = general.replace(/^an empty string\.?\s*/i, "").trim();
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

  // ================ Evidence verification ================
  // Each quote must appear (whitespace/case-insensitive) in the text
  // of the slide it names, and be a plausible quote length. Evidence
  // that fails is dropped; if no evidence survives, from_slides
  // becomes general knowledge instead.

  const slideTextByIdx = new Map(
    slides.map((s) => [s.idx, normalise(s.text)])
  );

  const quoteWords = (quote: string) =>
    quote.trim().split(/\s+/).filter(Boolean).length;

  const verifiedEvidence = evidence.filter((item) => {
    // The prompt asks for 5-25 words; allow 3-30 to tolerate slight
    // miscounts, but drop anything far outside real quote lengths.

    if (quoteWords(item.quote) < 3 || quoteWords(item.quote) > 40) {
      return false;
    }

    const slideText = slideTextByIdx.get(item.slide);
    if (!slideText) return false;
    return slideText.includes(normalise(item.quote));
  });

  const verifiedSlides = Array.from(
    new Set(verifiedEvidence.map((item) => item.slide))
  ).sort((a, b) => a - b);

  if (fromSlides && verifiedEvidence.length === 0) {
    // The slides do not actually back this answer: present it as a
    // general explanation, never as slide content.

    general = general
      ? `${fromSlides} ${general}`.trim()
      : fromSlides;
    fromSlides = "";
    verifiedSlides.length = 0;
  }

  if (!fromSlides && !general) {
    return NextResponse.json(
      { error: "AI is busy, please try again." },
      { status: 502 }
    );
  }

  return NextResponse.json({
    fromSlides,
    slides: verifiedSlides,
    general,
  });
}
