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
  "You are a friendly tutor. The student may ask in English, Malay or a mix. You are given the text of every slide in one lecture, and the slide the student is currently on. Answer using two parts. from_slides: answer the question using ideas that are explicitly explained in the slide text, in at most 3 short sentences of simple English, or an empty string if the slides do not explain it. from_slides must directly answer the student's question. Never put a slide sentence in from_slides just because it exists; if no slide sentence answers the question, from_slides must be empty and evidence must be []. Every idea in from_slides must be backed by an evidence quote. If a slide only mentions a word without explaining it, that does NOT count; put the explanation in general instead. evidence: for each idea in from_slides, an object with the slide number it comes from and a quote of 5 to 25 words copied EXACTLY from that slide's text. If from_slides is empty, evidence must be []. general: if the slides do not fully answer the question, a short general explanation in at most 3 sentences of simple English, or an empty string. If from_slides already answers the question, general must be an empty string. Only fill general with NEW information that is not in from_slides. Return JSON only: {\"from_slides\": \"...\", \"evidence\": [{\"slide\": 3, \"quote\": \"exact words from that slide\"}], \"general\": \"...\"}";

const RELEVANCE_SYSTEM_PROMPT =
  "You check whether quotes from lecture slides are relevant to a student's question. The student may ask in English, Malay or a mix. For each quote, true means the quote directly helps answer the question; false means it is real slide text but does not answer the question. Return JSON only: {\"relevant\": [true or false for each quote, in order]}";

type SlideText = { idx: number; text: string };

// Aggressive normalisation for quote verification: lowercase, replace
// every non-letter and non-digit character (hyphens, punctuation,
// quotes, non-breaking spaces) with a space, then collapse whitespace.
// So "Internet- based" and "Internet-based" both become "internet based".

function normaliseHard(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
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
  // A quote passes when, after aggressive normalisation, it either
  // appears in the slide text exactly, or at least 85% of its words
  // appear in the slide in the same order (allowing small gaps), with
  // a minimum of 5 matching words. Evidence that fails is dropped; if
  // no evidence survives, from_slides becomes general knowledge.

  const slideTextByIdx = new Map(
    slides.map((s) => [s.idx, normaliseHard(s.text)])
  );

  const quoteWords = (quote: string) =>
    quote.trim().split(/\s+/).filter(Boolean).length;

  function quoteMatchesSlide(quote: string, slideIdx: number): boolean {
    const slideText = slideTextByIdx.get(slideIdx);
    if (!slideText) return false;

    // Exact normalised match first.

    if (slideText.includes(normaliseHard(quote))) {
      return true;
    }

    // Tolerant fallback: the quote's words appear in the slide in the
    // same order, allowing gaps in both directions.

    const quoteWordList = normaliseHard(quote).split(" ").filter(Boolean);
    const slideWordList = slideText.split(" ").filter(Boolean);

    if (quoteWordList.length < 5) return false;

    let matched = 0;
    let slidePos = 0;
    for (const word of quoteWordList) {
      let found = -1;
      for (let i = slidePos; i < slideWordList.length; i++) {
        if (slideWordList[i] === word) {
          found = i;
          break;
        }
      }
      if (found !== -1) {
        matched++;
        slidePos = found + 1;
      }
    }

    const ratio = matched / quoteWordList.length;
    return matched >= 5 && ratio >= 0.85;
  }

  let verifiedEvidence = evidence.filter((item) => {
    // The prompt asks for 5-25 words; allow 3-40 to tolerate slight
    // miscounts, but drop anything far outside real quote lengths.

    if (quoteWords(item.quote) < 3 || quoteWords(item.quote) > 40) {
      console.log(
        `[ask] evidence rejected (length ${quoteWords(item.quote)} words) for slide ${item.slide}: ${JSON.stringify(item.quote.slice(0, 60))}`
      );
      return false;
    }

    const ok = quoteMatchesSlide(item.quote, item.slide);
    console.log(
      `[ask] evidence ${ok ? "PASSED" : "FAILED"} for slide ${item.slide}: ${JSON.stringify(item.quote.slice(0, 60))}`
    );
    return ok;
  });

  // Relevance check: a quote may be real slide text without answering
  // the question. One small extra call (temperature 0) asks which
  // quotes directly help answer; the rest are dropped.

  if (fromSlides && verifiedEvidence.length > 0) {
    try {
      const quotesListed = verifiedEvidence
        .map((item, i) => `Quote ${i + 1}: ${item.quote}`)
        .join("\n");

      const relevanceResult = await chatJSON(
        RELEVANCE_SYSTEM_PROMPT,
        [
          `Student's question: ${question.trim()}`,
          quotesListed,
        ].join("\n\n"),
        { temperature: 0 }
      );

      const relevantFlags = Array.isArray(relevanceResult.relevant)
        ? relevanceResult.relevant.map(
            (v) => v === true || v === "true"
          )
        : [];

      const before = verifiedEvidence.length;
      verifiedEvidence = verifiedEvidence.filter(
        (_, i) => relevantFlags[i] !== false
      );

      console.log(
        `[ask] relevance check: ${verifiedEvidence.length}/${before} quotes relevant`
      );
    } catch (err) {
      // If the relevance call fails, keep the quote-verified evidence
      // rather than dropping everything.

      console.warn(
        "[ask] relevance check failed, keeping quote-verified evidence:",
        err instanceof Error ? err.message : err
      );
    }
  }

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

  // General must add NEW information: if it mostly repeats
  // from_slides (more than 60% shared words), clear it.

  if (fromSlides && general) {
    const fromWords = new Set(normaliseHard(fromSlides).split(" "));
    const generalWords = normaliseHard(general)
      .split(" ")
      .filter(Boolean);
    if (generalWords.length > 0) {
      const shared = generalWords.filter((w) => fromWords.has(w)).length;
      const overlap = shared / generalWords.length;
      if (overlap > 0.6) {
        console.log(
          `[ask] general cleared: ${Math.round(overlap * 100)}% word overlap with from_slides`
        );
        general = "";
      }
    }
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
