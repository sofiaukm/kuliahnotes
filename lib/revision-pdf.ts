import { jsPDF } from "jspdf";

// Data shapes mirroring the watch page's slide/note state.

export type PdfSlide = {
  idx: number;
  text: string;
  question: {
    id: string;
    prompt: string;
    expectedPoints: unknown;
  } | null;
  answered: boolean;
  lastAttempt: {
    answer: string;
    verdict: "correct" | "partial" | "incorrect" | null;
    feedback: string;
    explain: string | null;
  } | null;
};

export type PdfNote = {
  slideIdx: number;
  tSeconds: number;
  text: string;
  image: string | null;
};

export type PdfLecture = {
  id: string;
  title: string;
  courseCode: string | null;
  nickname: string;
};

// A4 in jsPDF units (pt): 595.28 x 841.89. 20mm = 56.7pt.

const PAGE = { width: 595.28, height: 841.89 };
const MARGIN = 56.7;
const CONTENT_WIDTH = PAGE.width - MARGIN * 2;

function expectedPointsList(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.filter((p): p is string => typeof p === "string");
  }
  return [];
}

function formatTime(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

export async function downloadRevisionPdf(input: {
  lecture: PdfLecture;
  slides: PdfSlide[];
  notes: PdfNote[];
}) {
  const { lecture, slides, notes } = input;
  const doc = new jsPDF({ unit: "pt", format: "a4" });

  let y = MARGIN;

  const totalPages = { count: 1 };

  function footer(pageNumber: number, total: number) {
    doc.setFontSize(9);
    doc.setTextColor(120);
    const label = `${pageNumber} / ${total}`;
    doc.text(
      label,
      PAGE.width / 2,
      PAGE.height - MARGIN / 2,
      { align: "center" }
    );
    doc.setTextColor(0);
  }

  // Page numbers are stamped at the end (the total is only known then),
  // so every newPage() records a page and we re-walk them at the finish.

  function newPage() {
    doc.addPage();
    totalPages.count++;
    y = MARGIN;
  }

  function ensureSpace(needed: number) {
    if (y + needed > PAGE.height - MARGIN) {
      newPage();
    }
  }

  function heading(text: string) {
    ensureSpace(40);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(16);
    const lines = doc.splitTextToSize(text, CONTENT_WIDTH) as string[];
    for (const line of lines) {
      ensureSpace(22);
      doc.text(line, MARGIN, y);
      y += 22;
    }
    y += 6;
    doc.setFont("helvetica", "normal");
  }

  function paragraph(
    text: string,
    options?: {
      size?: number;
      style?: "normal" | "bold" | "italic";
      indent?: number;
      gapAfter?: number;
    }
  ) {
    const size = options?.size ?? 11;
    const indent = options?.indent ?? 0;
    doc.setFont("helvetica", options?.style ?? "normal");
    doc.setFontSize(size);
    const lines = doc.splitTextToSize(text, CONTENT_WIDTH - indent) as string[];
    for (const line of lines) {
      ensureSpace(size + 5);
      doc.text(line, MARGIN + indent, y);
      y += size + 5;
    }
    y += options?.gapAfter ?? 4;
    doc.setFont("helvetica", "normal");
  }

  function bullet(text: string) {
    doc.setFontSize(11);
    const lines = doc.splitTextToSize(text, CONTENT_WIDTH - 14) as string[];
    ensureSpace(16);
    doc.text("•", MARGIN + 4, y);
    doc.text(lines[0], MARGIN + 14, y);
    y += 16;
    for (const line of lines.slice(1)) {
      ensureSpace(16);
      doc.text(line, MARGIN + 14, y);
      y += 16;
    }
    y += 2;
  }

  function link(text: string, url: string) {
    doc.setFontSize(11);
    doc.setTextColor(0, 102, 204);
    const lines = doc.splitTextToSize(text, CONTENT_WIDTH) as string[];
    for (const line of lines) {
      ensureSpace(16);
      doc.textWithLink(line, MARGIN, y, { url });
      y += 16;
    }
    doc.setTextColor(0);
    y += 2;
  }

  // Pre-load note images so we know their sizes before layout.

  const imageCache = new Map<string, { w: number; h: number }>();
  async function loadImage(dataUrl: string): Promise<{ w: number; h: number } | null> {
    if (imageCache.has(dataUrl)) return imageCache.get(dataUrl)!;
    try {
      const img = new Image();
      img.src = dataUrl;
      await img.decode();
      const size = { w: img.naturalWidth || 640, h: img.naturalHeight || 360 };
      imageCache.set(dataUrl, size);
      return size;
    } catch {
      return null;
    }
  }

  const noteImages: (string | null)[] = [];
  for (const note of notes) {
    noteImages.push(note.image ? await loadImage(note.image) ? note.image : null : null);
  }

  // ================ 1. Title page ================

  y = MARGIN + 60;

  doc.setFont("helvetica", "bold");
  doc.setFontSize(26);
  doc.text("KuliahNotes revision", PAGE.width / 2, y, { align: "center" });
  y += 40;

  doc.setFont("helvetica", "normal");
  doc.setFontSize(16);
  const titleLines = doc.splitTextToSize(lecture.title, CONTENT_WIDTH) as string[];
  for (const line of titleLines) {
    y += 20;
    doc.text(line, PAGE.width / 2, y, { align: "center" });
  }

  if (lecture.courseCode) {
    y += 24;
    doc.setFontSize(13);
    doc.text(lecture.courseCode, PAGE.width / 2, y, { align: "center" });
  }

  y += 30;
  doc.setFontSize(12);
  const today = new Date().toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
  doc.text(today, PAGE.width / 2, y, { align: "center" });
  y += 20;
  doc.text(lecture.nickname, PAGE.width / 2, y, { align: "center" });

  // Understanding score from each question's latest attempt.

  const questions = slides.filter((s) => s.question);
  const answered = questions.filter((s) => s.answered);
  const score =
    answered.length === questions.length && questions.length > 0
      ? (answered.filter((s) => s.lastAttempt?.verdict === "correct").length +
          0.5 * answered.filter((s) => s.lastAttempt?.verdict === "partial").length) /
        questions.length
      : null;

  y += 60;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(14);
  if (score !== null) {
    doc.text(
      `Understanding score: ${(score * 100).toFixed(0)}%`,
      PAGE.width / 2,
      y,
      { align: "center" }
    );
  } else {
    doc.text(
      `${answered.length} of ${questions.length} questions answered`,
      PAGE.width / 2,
      y,
      { align: "center" }
    );
  }
  doc.setFont("helvetica", "normal");

  // ================ 2. Topics to review ================

  newPage();
  heading("Topics to review");

  const toReview = slides.filter(
    (s) =>
      s.question &&
      s.answered &&
      (s.lastAttempt?.verdict === "partial" ||
        s.lastAttempt?.verdict === "incorrect")
  );

  if (toReview.length === 0) {
    paragraph("Great job, nothing to review!", { gapAfter: 8 });
  }

  for (const slide of toReview) {
    ensureSpace(60);
    paragraph(`Slide ${slide.idx}`, { style: "bold", size: 13, gapAfter: 2 });
    paragraph(slide.question!.prompt, { gapAfter: 2 });
    if (slide.lastAttempt) {
      paragraph(`Your answer: ${slide.lastAttempt.answer}`, {
        size: 10,
        gapAfter: 2,
      });
      if (slide.lastAttempt.feedback) {
        paragraph(`Feedback: ${slide.lastAttempt.feedback}`, {
          size: 10,
          gapAfter: 2,
        });
      }
      if (slide.lastAttempt.explain) {
        paragraph(slide.lastAttempt.explain, { size: 10, gapAfter: 6 });
      }
    }
    y += 8;
  }

  // ================ 3. Slide by slide ================

  newPage();
  heading("Slide by slide");

  for (const slide of slides) {
    if (!slide.question) continue;

    ensureSpace(60);
    const firstLine = (slide.text.split("\n")[0] || slide.text).slice(0, 80);
    paragraph(`Slide ${slide.idx}: ${firstLine}`, {
      style: "bold",
      size: 13,
      gapAfter: 4,
    });

    for (const point of expectedPointsList(slide.question.expectedPoints)) {
      bullet(point);
    }

    const verdict = slide.lastAttempt?.verdict;
    paragraph(
      slide.answered && verdict
        ? `Verdict: ${verdict[0].toUpperCase()}${verdict.slice(1)}`
        : "Not answered yet",
      { size: 10, style: "italic", gapAfter: 10 }
    );
  }

  // ================ 4. My notes ================

  newPage();
  heading("My notes");

  if (notes.length === 0) {
    paragraph("No notes yet.", { gapAfter: 8 });
  }

  for (let i = 0; i < notes.length; i++) {
    const note = notes[i];
    const image = noteImages[i];

    if (image) {
      const size = imageCache.get(image)!;
      const scale = Math.min(CONTENT_WIDTH / size.w, 200 / size.h, 1);
      const w = size.w * scale;
      const h = size.h * scale;
      ensureSpace(h + 20);
      try {
        doc.addImage(image, "JPEG", MARGIN, y, w, h);
        y += h + 10;
      } catch {
        // Corrupt image data: skip the thumbnail, keep the text.
      }
    } else {
      ensureSpace(30);
    }

    const timeLabel = image
      ? `Slide ${note.slideIdx} · ${formatTime(note.tSeconds)}`
      : `Slide ${note.slideIdx}`;
    // Link to the site the PDF was generated from, so localhost PDFs
    // link to localhost and production PDFs to production.
    const origin =
      typeof window !== "undefined" ? window.location.origin : "";
    const url = `${origin}/lectures/${lecture.id}?slide=${note.slideIdx}&t=${note.tSeconds}`;
    link(timeLabel, url);

    if (note.text) {
      paragraph(note.text, { size: 10, gapAfter: 8 });
    }
    y += 6;
  }

  // Stamp page numbers on every page now that the total is known.

  for (let p = 1; p <= totalPages.count; p++) {
    doc.setPage(p);
    footer(p, totalPages.count);
  }

  doc.save(`${lecture.title} - revision.pdf`);
}
