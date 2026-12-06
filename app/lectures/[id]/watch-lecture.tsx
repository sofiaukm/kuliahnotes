"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { parsePptx } from "@/lib/parse-pptx";
import { downloadRevisionPdf } from "@/lib/revision-pdf";
import {
  loadLectureVideos,
  saveLectureVideos,
} from "@/lib/video-cache";
import { useLectureStore } from "@/lib/store";

export type SlideData = {
  id: string;
  idx: number;
  text: string;
  hasVideo: boolean;
  skipQuestion: boolean;
  question: {
    id: string;
    prompt: string;
    expectedPoints: unknown;
    commonMistake: string | null;
  } | null;
  answered: boolean;
  lastAttempt: {
    answer: string;
    verdict: "correct" | "partial" | "incorrect" | null;
    feedback: string;
    explain: string | null;
  } | null;
};

type LectureInfo = {
  id: string;
  title: string;
  courseCode: string | null;
  fileName: string;
  fileSize: number;
};

type NoteData = {
  id: string;
  slideId: string;
  slideIdx: number;
  tSeconds: number;
  text: string;
  image: string | null;
};

type Grade = {
  verdict: "correct" | "partial" | "incorrect";
  feedback: string;
  missing: string[];
  explain: string | null;
};

function formatTime(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

export default function WatchLecture({
  lecture,
  nickname,
  slides,
  notes,
  deepLink,
  onFileReadyChange,
}: {
  lecture: LectureInfo;
  nickname: string;
  slides: SlideData[];
  notes: NoteData[];
  deepLink: { slide: number | null; t: number | null };
  onFileReadyChange?: (ready: boolean) => void;
}) {
  const storedSlides = useLectureStore((s) => s.lectures[lecture.id]);
  const setLecture = useLectureStore((s) => s.setLecture);

  const hasBlobs = Boolean(storedSlides?.length);
  const [checkingFile, setCheckingFile] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const [fileReady, setFileReady] = useState(hasBlobs);
  const [cacheLoading, setCacheLoading] = useState(!hasBlobs);
  const [parseStatus, setParseStatus] = useState<string | null>(null);
  const [slidesState, setSlidesState] = useState<SlideData[]>(slides);
  const [notesState, setNotesState] = useState<NoteData[]>(notes);

  // Try the IndexedDB video cache before showing the file picker, so
  // the student only selects the PPTX once per device. A miss or a
  // storage error falls back to the picker without breaking anything.

  useEffect(() => {
    if (hasBlobs) {
      setCacheLoading(false);
      return;
    }

    let cancelled = false;

    (async () => {
      const cached = await loadLectureVideos(lecture.id, slides.length);

      if (cancelled) return;
      setCacheLoading(false);

      if (!cached) return;

      setLecture(
        lecture.id,
        cached.map((slide) => ({
          idx: slide.idx,
          text: "",
          hasVideo: slide.video !== null,
          video: slide.video,
        }))
      );
      setFileReady(true);
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lecture.id, hasBlobs]);

  // Keep the local notes copy in sync when the server re-renders
  // (e.g. after router.refresh()).

  useEffect(() => {
    setNotesState(notes);
  }, [notes]);

  // When the server re-renders with fresh slides (e.g. after the
  // questions were regenerated and router.refresh() ran), replace the
  // local copy and reset the current slide's answer state. The video
  // Blobs in the store are keyed by slide index, so they survive.

  useEffect(() => {
    setSlidesState(slides);

    // Only reset the current position and answer state when the
    // questions actually changed (regenerated), not on unrelated
    // re-renders after grading an answer.

    const questionIds = slides
      .map((s) => s.question?.id ?? null)
      .filter(Boolean)
      .join(",");
    const prevQuestionIds = slidesState
      .map((s) => s.question?.id ?? null)
      .filter(Boolean)
      .join(",");

    if (questionIds !== prevQuestionIds) {
      const firstUnanswered = slides.find((s) => !s.answered);
      setCurrentIdx(
        firstUnanswered ? firstUnanswered.idx - 1 : Math.min(currentIdx, slides.length - 1)
      );
      setShowQuestion(false);
      setAnswerAgain(false);
      setAnswer("");
      setAnswerSaved(false);
      setGrade(null);
      setGradeFailed(false);
      setStaleQuestion(false);
      setGradeErrorDetail(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slides]);

  // Report the initial file state (blobs may already be in the store
  // from the upload flow) and every later change to the parent.

  useEffect(() => {
    onFileReadyChange?.(fileReady);
  }, [fileReady, onFileReadyChange]);

  const [currentIdx, setCurrentIdx] = useState(() => {
    const first = slides.find((s) => !s.answered);
    return first ? first.idx - 1 : Math.min(0, slides.length - 1);
  });
  const [showQuestion, setShowQuestion] = useState(false);
  const [answerAgain, setAnswerAgain] = useState(false);
  const [answer, setAnswer] = useState("");
  const [savingAnswer, setSavingAnswer] = useState(false);
  const [answerSaved, setAnswerSaved] = useState(false);
  const [gradeFailed, setGradeFailed] = useState(false);
  const [gradeErrorDetail, setGradeErrorDetail] = useState<string | null>(
    null
  );
  const [staleQuestion, setStaleQuestion] = useState(false);
  const [grade, setGrade] = useState<Grade | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Notes: capture box state (the notes list lives above, synced with
  // the server-provided notes prop).

  const [noteBox, setNoteBox] = useState<{
    slideId: string;
    slideIdx: number;
    tSeconds: number;
    image: string;
  } | null>(null);
  const [noteText, setNoteText] = useState("");
  const [savingNote, setSavingNote] = useState(false);
  const [noteError, setNoteError] = useState<string | null>(null);
  const [pdfBusy, setPdfBusy] = useState(false);

  // Ask-about-this-slide state.

  const [askInput, setAskInput] = useState("");
  const [asking, setAsking] = useState(false);
  const [askResult, setAskResult] = useState<{
    question: string;
    fromSlides: string;
    slides: number[];
    general: string;
  } | null>(null);
  const [askError, setAskError] = useState<string | null>(null);
  const [askErrorDetail, setAskErrorDetail] = useState<string | null>(null);
  const [askSavedNote, setAskSavedNote] = useState(false);
  const [askSaveError, setAskSaveError] = useState<string | null>(null);

  // Pending seek: applied as soon as the target slide's video element
  // exists (used by note clicks and the ?slide=&t= deep link).

  const pendingSeekRef = useRef<number | null>(null);

  const currentSlide = slidesState[currentIdx];
  const currentBlob = useMemo(
    () => storedSlides?.find((s) => s.idx === currentSlide?.idx)?.video ?? null,
    [storedSlides, currentSlide?.idx]
  );

  const [videoUrl, setVideoUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!currentBlob) {
      setVideoUrl(null);
      return;
    }
    const url = URL.createObjectURL(currentBlob);
    setVideoUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [currentBlob]);

  const questionsTotal = slidesState.filter((s) => s.question).length;
  const questionsAnswered = slidesState.filter(
    (s) => s.question && s.answered
  ).length;
  const allAnswered = questionsTotal > 0 && questionsAnswered === questionsTotal;

  function goToSlide(index: number) {
    if (index < 0 || index >= slidesState.length) return;
    setCurrentIdx(index);
    setShowQuestion(false);
    setNoQuestionCard(false);
    setAnswerAgain(false);
    setAnswer("");
    setAnswerSaved(false);
    setGrade(null);
    setGradeFailed(false);
    setStaleQuestion(false);
    setGradeErrorDetail(null);
    setAskInput("");
    setAskResult(null);
    setAskError(null);
    setAskErrorDetail(null);
    setAskSavedNote(false);
    setAskSaveError(null);
  }

  // When a slide becomes current (or its object URL changes), start
  // playback: from the pending seek time if one is waiting (note click
  // or deep link), otherwise from the beginning. Autoplay may be
  // blocked by the browser, in which case the student presses play.

  useEffect(() => {
    if (!currentSlide || !videoUrl) return;
    const video = videoRef.current;
    if (!video) return;

    if (pendingSeekRef.current !== null) {
      const target = pendingSeekRef.current;
      pendingSeekRef.current = null;

      const seekAndPlay = () => {
        try {
          video.currentTime = target;
        } catch {
          // Seeking before metadata is ready throws; retry on the
          // next loadedmetadata event handled below.
        }
        void video.play().catch(() => {});
      };

      if (video.readyState >= 1) {
        seekAndPlay();
      } else {
        video.addEventListener("loadedmetadata", seekAndPlay, {
          once: true,
        });
      }
      return;
    }

    video.currentTime = 0;
    void video.play().catch(() => {});
  }, [currentSlide, videoUrl]);

  // Deep link: once the file is ready, open the requested slide and
  // seek to the requested time.

  useEffect(() => {
    if (!fileReady) return;
    if (deepLink.slide === null) return;

    const targetIdx = deepLink.slide - 1;
    if (targetIdx < 0 || targetIdx >= slidesState.length) return;

    pendingSeekRef.current = deepLink.t ?? 0;
    if (targetIdx !== currentIdx) {
      goToSlide(targetIdx);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fileReady]);

  function seekToSlideAndTime(slideIdx: number, tSeconds: number) {
    const targetIdx = slideIdx - 1;
    if (targetIdx < 0 || targetIdx >= slidesState.length) return;

    pendingSeekRef.current = tSeconds;
    if (targetIdx !== currentIdx) {
      goToSlide(targetIdx);
    } else {
      const video = videoRef.current;
      if (video) {
        video.currentTime = tSeconds;
        void video.play().catch(() => {});
      }
      pendingSeekRef.current = null;
    }
  }

  function handleTakeNote() {
    if (!currentSlide) return;

    const video = videoRef.current;

    // Slides without a video: open the same box without a screenshot,
    // labelled "Slide N", saving with t_seconds = 0 and no image.

    if (!video || !videoUrl) {
      setNoteBox({
        slideId: currentSlide.id,
        slideIdx: currentSlide.idx,
        tSeconds: 0,
        image: "",
      });
      setNoteText("");
      setNoteError(null);
      return;
    }

    video.pause();

    // Capture the current frame, scaled to max 640px wide, JPEG 0.7.

    const scale = Math.min(1, 640 / (video.videoWidth || 640));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

    setNoteBox({
      slideId: currentSlide.id,
      slideIdx: currentSlide.idx,
      tSeconds: Math.floor(video.currentTime),
      image: canvas.toDataURL("image/jpeg", 0.7),
    });
    setNoteText("");
    setNoteError(null);
  }

  async function handleSaveNote() {
    if (!noteBox) return;

    const supabase = createClient();
    setSavingNote(true);
    setNoteError(null);
    try {
      const { data: saved, error: insertError } = await supabase
        .from("notes")
        .insert({
          lecture_id: lecture.id,
          slide_id: noteBox.slideId,
          t_seconds: noteBox.tSeconds,
          text: noteText.trim() || null,
          image: noteBox.image || null,
        })
        .select("id")
        .single();

      if (insertError) throw insertError;

      setNotesState((prev) =>
        [
          ...prev,
          {
            id: saved.id,
            slideId: noteBox.slideId,
            slideIdx: noteBox.slideIdx,
            tSeconds: noteBox.tSeconds,
            text: noteText.trim(),
            image: noteBox.image || null,
          },
        ].sort((a, b) => a.slideIdx - b.slideIdx || a.tSeconds - b.tSeconds)
      );
      setNoteBox(null);
      setNoteText("");
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      console.error("[watch] note save failed:", detail);
      setNoteError("Could not save the note. Please try again.");
    } finally {
      setSavingNote(false);
    }
  }

  async function handleDeleteNote(noteId: string) {
    const supabase = createClient();
    try {
      const { error: deleteError } = await supabase
        .from("notes")
        .delete()
        .eq("id", noteId);

      if (deleteError) throw deleteError;

      setNotesState((prev) => prev.filter((n) => n.id !== noteId));
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      console.error("[watch] note delete failed:", detail);
    }
  }

  // Ask about this slide: never pauses the video or touches the
  // question flow, so the student can ask while watching.

  async function handleAsk() {
    if (!currentSlide || !askInput.trim()) return;

    setAsking(true);
    setAskError(null);
    setAskErrorDetail(null);
    setAskResult(null);
    setAskSavedNote(false);
    setAskSaveError(null);
    try {
      const response = await fetch("/api/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          slideId: currentSlide.id,
          question: askInput.trim(),
        }),
      });

      const text = await response.text();
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        throw new Error(text || `HTTP ${response.status}`);
      }

      if (!response.ok) {
        const message =
          typeof parsed === "object" && parsed !== null && "error" in parsed
            ? String((parsed as { error: unknown }).error)
            : `HTTP ${response.status}`;
        throw new Error(message);
      }

      const result = parsed as {
        fromSlides: string;
        slides: number[];
        general: string;
      };
      setAskResult({
        question: askInput.trim(),
        fromSlides: result.fromSlides ?? "",
        slides: Array.isArray(result.slides) ? result.slides : [],
        general: result.general ?? "",
      });
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      console.error("[watch] ask failed:", detail);
      setAskError("AI is busy, please try again");
      setAskErrorDetail(detail);
    } finally {
      setAsking(false);
    }
  }

  async function handleSaveAskToNotes() {
    if (!currentSlide || !askResult) return;

    const video = videoRef.current;
    const tSeconds = videoUrl && video ? Math.floor(video.currentTime) : 0;

    // Both parts are saved: the slide-grounded answer and, when
    // present, the general explanation.

    const parts: string[] = [`Q: ${askResult.question}`];
    if (askResult.fromSlides) {
      const refs =
        askResult.slides.length > 0
          ? ` (slide ${askResult.slides.join(", ")})`
          : "";
      parts.push(`A: ${askResult.fromSlides}${refs}`);
    }
    if (askResult.general) {
      parts.push(`General: ${askResult.general}`);
    }
    const noteText = parts.join(" ");

    const supabase = createClient();
    setAskSaveError(null);
    try {
      const { data: saved, error: insertError } = await supabase
        .from("notes")
        .insert({
          lecture_id: lecture.id,
          slide_id: currentSlide.id,
          t_seconds: tSeconds,
          text: noteText,
          image: null,
        })
        .select("id")
        .single();

      if (insertError) throw insertError;

      setNotesState((prev) =>
        [
          ...prev,
          {
            id: saved.id,
            slideId: currentSlide.id,
            slideIdx: currentSlide.idx,
            tSeconds,
            text: noteText,
            image: null,
          },
        ].sort((a, b) => a.slideIdx - b.slideIdx || a.tSeconds - b.tSeconds)
      );
      setAskSavedNote(true);
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      console.error("[watch] save ask to notes failed:", detail);
      setAskSaveError("Could not save the note. Please try again.");
    }
  }

  async function handleDownloadRevision() {    setPdfBusy(true);
    try {
      await downloadRevisionPdf({
        lecture: {
          id: lecture.id,
          title: lecture.title,
          courseCode: lecture.courseCode,
          nickname,
        },
        slides: slidesState.map((s) => ({
          idx: s.idx,
          text: s.text,
          question: s.question
            ? {
                id: s.question.id,
                prompt: s.question.prompt,
                expectedPoints: s.question.expectedPoints,
              }
            : null,
          answered: s.answered,
          lastAttempt: s.lastAttempt,
        })),
        notes: notesState.map((n) => ({
          slideIdx: n.slideIdx,
          tSeconds: n.tSeconds,
          text: n.text,
          image: n.image,
        })),
      });
    } catch (err) {
      console.error(
        "[watch] revision pdf failed:",
        err instanceof Error ? err.message : err
      );
    } finally {
      setPdfBusy(false);
    }
  }

  // Slides without a question: when their video ends, show a small
  // "No question for this slide." card instead of auto-advancing.

  const [noQuestionCard, setNoQuestionCard] = useState(false);

  function handleVideoEnded() {
    if (!currentSlide) return;

    if (currentSlide.question && !currentSlide.answered) {
      setShowQuestion(true);
      const video = videoRef.current;
      if (video) video.pause();
      return;
    }

    if (currentSlide.skipQuestion || !currentSlide.question) {
      setNoQuestionCard(true);
      return;
    }

    goToSlide(Math.min(currentSlide.idx, slidesState.length - 1));
  }

  async function handleFileSelected() {
    const file = fileInputRef.current?.files?.[0];
    if (!file) return;

    setFileError(null);

    if (file.name !== lecture.fileName || file.size !== lecture.fileSize) {
      setFileError("This is not the same file.");
      return;
    }

    setCheckingFile(true);
    setParseStatus("Reading the PPTX file...");
    try {
      const parsed = await parsePptx(file, (current, total) => {
        setParseStatus(`Reading slide ${current} of ${total}...`);
      });

      const storeSlides = parsed.map((slide) => ({
        idx: slide.idx,
        text: slide.text,
        hasVideo: slide.video !== null,
        video: slide.video,
      }));

      setLecture(lecture.id, storeSlides);

      // Persist the videos so this device can skip the file picker
      // next time. Best-effort: a storage failure (quota, private
      // mode) keeps everything working via the in-memory store.

      try {
        await saveLectureVideos(
          lecture.id,
          parsed.map((slide) => ({ idx: slide.idx, video: slide.video }))
        );
      } catch (err) {
        console.warn(
          "[watch] could not save videos to this device:",
          err instanceof Error ? err.message : err
        );
      }

      setParseStatus(null);
      setFileReady(true);
    } catch (err) {
      console.error("[watch] re-parse failed:", err);
      setParseStatus(null);
      setFileError("Could not read the file. Please try again.");
    } finally {
      setCheckingFile(false);
    }
  }

  async function handleSubmitAnswer() {
    if (!currentSlide?.question) return;

    setSavingAnswer(true);
    setGradeFailed(false);
    setStaleQuestion(false);
    setGradeErrorDetail(null);
    setGrade(null);
    try {
      const response = await fetch("/api/grade", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          questionId: currentSlide.question.id,
          answer: answer.trim(),
          isReview: currentSlide.answered,
        }),
      });

      const text = await response.text();
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        throw new Error(text || `HTTP ${response.status}`);
      }

      if (!response.ok) {
        const message =
          typeof parsed === "object" && parsed !== null && "error" in parsed
            ? String((parsed as { error: unknown }).error)
            : `HTTP ${response.status}`;
        // 404 means the page holds a question that no longer exists
        // (e.g. questions were regenerated); reloading fetches fresh ids.
        if (response.status === 404) {
          setStaleQuestion(true);
        }
        throw new Error(message);
      }

      const result = parsed as Grade;

      setGrade(result);
      setSlidesState((prev) =>
        prev.map((s) =>
          s.id === currentSlide.id
            ? {
                ...s,
                answered: true,
                lastAttempt: {
                  answer: answer.trim(),
                  verdict: result.verdict,
                  feedback: result.feedback,
                  explain: result.explain,
                },
              }
            : s
        )
      );
      setAnswerSaved(true);
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      console.error("[watch] grading failed:", detail);
      setGradeErrorDetail(detail);
      setGradeFailed(true);
    } finally {
      setSavingAnswer(false);
    }
  }

  function handleReplay() {
    const video = videoRef.current;
    if (!video) return;
    setShowQuestion(false);
    video.currentTime = 0;
    void video.play().catch(() => {});
  }

  if (slidesState.length === 0) {
    return (
      <p className="text-neutral-500 dark:text-neutral-400">
        This lecture has no slides.
      </p>
    );
  }

  if (cacheLoading) {
    return (
      <div className="flex flex-col items-center gap-4 rounded-2xl border border-black/[.08] p-8 dark:border-white/[.145]">
        <p className="text-center text-neutral-600 dark:text-neutral-400">
          Checking this device for saved videos...
        </p>
      </div>
    );
  }

  if (!fileReady) {
    return (
      <div className="flex flex-col items-center gap-4 rounded-2xl border border-black/[.08] p-8 dark:border-white/[.145]">
        <p className="text-center text-neutral-600 dark:text-neutral-400">
          Select the same PPTX file to start watching
        </p>
        <input
          ref={fileInputRef}
          type="file"
          accept=".pptx"
          onChange={handleFileSelected}
          disabled={checkingFile}
          className="file:mr-4 file:rounded-full file:border-0 file:bg-neutral-100 file:px-4 file:py-2 file:text-sm file:font-medium hover:file:bg-neutral-200 disabled:opacity-50 dark:file:bg-neutral-800 dark:hover:file:bg-neutral-700"
        />
        {parseStatus && (
          <p className="text-sm text-neutral-500 dark:text-neutral-400">
            {parseStatus}
          </p>
        )}
        {fileError && (
          <p role="alert" className="text-sm text-red-500">
            {fileError}
          </p>
        )}
        <p className="text-xs text-neutral-500 dark:text-neutral-400">
          The file is checked in your browser only: it must have the same name
          and size as the uploaded one.
        </p>
      </div>
    );
  }

  // Show the result card after a fresh grading, or when visiting a slide
  // that was already answered (previous attempt), unless the student
  // chose to answer again.

  const showResultCard =
    (answerSaved && grade !== null) ||
    (currentSlide?.answered && !answerAgain && currentSlide.lastAttempt);
  return (
    <div className="flex flex-col gap-6 lg:flex-row">
      <div className="flex min-w-0 flex-1 flex-col gap-4">
        <p className="text-sm text-neutral-500 dark:text-neutral-400">
          {allAnswered ? (
            <span className="font-medium text-neutral-700 dark:text-neutral-300">
              Lecture complete
            </span>
          ) : (
            `${questionsAnswered} of ${questionsTotal} questions answered`
          )}
        </p>

        {videoUrl ? (
          <video
            ref={videoRef}
            controls
            onEnded={handleVideoEnded}
            src={videoUrl}
            className="w-full rounded-2xl border border-black/[.08] bg-black dark:border-white/[.145]"
          />
        ) : (
          <div className="flex aspect-video w-full items-center justify-center rounded-2xl border border-black/[.08] text-sm text-neutral-500 dark:border-white/[.145] dark:text-neutral-400">
            {currentSlide?.hasVideo
              ? "No video in the selected file for this slide."
              : "This slide has no video."}
          </div>
        )}

        <div className="flex items-center justify-between gap-3">
          <div className="flex gap-3">
            <button
              type="button"
              onClick={() => goToSlide(currentIdx - 1)}
              disabled={currentIdx === 0}
              className="rounded-full border border-black/[.08] px-4 py-1.5 text-sm font-medium transition-colors hover:bg-neutral-100 disabled:opacity-50 dark:border-white/[.145] dark:hover:bg-neutral-800"
            >
              Previous slide
            </button>
            <button
              type="button"
              onClick={() => goToSlide(currentIdx + 1)}
              disabled={currentIdx === slidesState.length - 1}
              className="rounded-full border border-black/[.08] px-4 py-1.5 text-sm font-medium transition-colors hover:bg-neutral-100 disabled:opacity-50 dark:border-white/[.145] dark:hover:bg-neutral-800"
            >
              Next slide
            </button>
          </div>
          <div className="flex gap-3">
            <button
              type="button"
              onClick={handleReplay}
              disabled={!videoUrl}
              className="rounded-full border border-black/[.08] px-4 py-1.5 text-sm font-medium transition-colors hover:bg-neutral-100 disabled:opacity-50 dark:border-white/[.145] dark:hover:bg-neutral-800"
            >
              Replay this slide
            </button>
            <button
              type="button"
              onClick={handleTakeNote}
              className="rounded-full border border-black/[.08] px-4 py-1.5 text-sm font-medium transition-colors hover:bg-neutral-100 dark:border-white/[.145] dark:hover:bg-neutral-800"
            >
              Take note
            </button>
          </div>
        </div>

        <p className="text-neutral-600 dark:text-neutral-400">
          {currentSlide?.text || "(no text)"}
        </p>

        {currentSlide &&
          (currentSlide.skipQuestion || !currentSlide.question) && (
            <p className="text-sm text-neutral-500 dark:text-neutral-400">
              No question for this slide.
            </p>
          )}

        {noQuestionCard && currentSlide && (
          <div className="flex flex-col gap-3 rounded-2xl border border-black/[.08] p-5 dark:border-white/[.145]">
            <p className="text-sm font-medium">No question for this slide.</p>
            <button
              type="button"
              onClick={() => goToSlide(currentIdx + 1)}
              disabled={currentIdx === slidesState.length - 1}
              className="h-11 self-start rounded-full bg-foreground px-6 text-sm font-medium text-background transition-colors hover:bg-neutral-700 disabled:opacity-50 dark:hover:bg-neutral-300"
            >
              Next slide
            </button>
          </div>
        )}

        {/* Ask about this slide */}

        <div className="flex flex-col gap-3 rounded-2xl border border-black/[.08] p-5 dark:border-white/[.145]">
          <div className="flex gap-3">
            <input
              type="text"
              value={askInput}
              onChange={(e) => setAskInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && askInput.trim()) {
                  e.preventDefault();
                  handleAsk();
                }
              }}
              disabled={asking}
              placeholder="Ask anything about this slide..."
              className="h-11 min-w-0 flex-1 rounded-full border border-black/[.08] bg-transparent px-5 text-sm outline-none transition-colors placeholder:text-neutral-400 focus:border-neutral-400 disabled:opacity-50 dark:border-white/[.145] dark:focus:border-neutral-400"
            />
            <button
              type="button"
              onClick={handleAsk}
              disabled={asking || !askInput.trim()}
              className="h-11 shrink-0 rounded-full bg-foreground px-6 text-sm font-medium text-background transition-colors hover:bg-neutral-700 disabled:opacity-50 dark:hover:bg-neutral-300"
            >
              {asking ? "Thinking..." : "Ask"}
            </button>
          </div>

          {asking && (
            <p className="text-sm text-neutral-500 dark:text-neutral-400">
              Thinking...
            </p>
          )}

          {askError && (
            <div className="flex flex-col gap-1">
              <p role="alert" className="text-sm text-red-500">
                {askError}
              </p>
              {askErrorDetail && (
                <p className="text-xs text-neutral-400">{askErrorDetail}</p>
              )}
            </div>
          )}

          {askResult && !asking && (
            <div className="flex flex-col gap-3">
              {askResult.fromSlides && (
                <div className="flex flex-col gap-1">
                  <p className="text-sm font-medium text-neutral-500 dark:text-neutral-400">
                    {askResult.slides.length === 0 ? (
                      "From your slides"
                    ) : askResult.slides.length === 1 ? (
                      <>
                        From slide{" "}
                        <button
                          type="button"
                          onClick={() => goToSlide(askResult.slides[0] - 1)}
                          className="underline underline-offset-2"
                        >
                          {askResult.slides[0]}
                        </button>
                      </>
                    ) : (
                      <>
                        From slides{" "}
                        {askResult.slides.map((slideNum, i) => (
                          <span key={slideNum}>
                            {i > 0 && (i === askResult.slides.length - 1 ? " and " : ", ")}
                            <button
                              type="button"
                              onClick={() => goToSlide(slideNum - 1)}
                              className="underline underline-offset-2"
                            >
                              {slideNum}
                            </button>
                          </span>
                        ))}
                      </>
                    )}
                  </p>
                  <p className="text-sm">{askResult.fromSlides}</p>
                </div>
              )}
              {askResult.general && (
                <div className="flex flex-col gap-1">
                  <p className="text-sm font-medium text-neutral-400 dark:text-neutral-500">
                    Not from your slides (general explanation)
                  </p>
                  <p className="text-sm text-neutral-500 dark:text-neutral-400">
                    {askResult.general}
                  </p>
                </div>
              )}
              {askSavedNote ? (
                <p className="text-xs text-neutral-500 dark:text-neutral-400">
                  Saved to my notes.
                </p>
              ) : (
                <div className="flex flex-col gap-1">
                  <button
                    type="button"
                    onClick={handleSaveAskToNotes}
                    className="self-start text-sm text-neutral-500 underline underline-offset-4 transition-colors hover:text-neutral-700 dark:text-neutral-400 dark:hover:text-neutral-200"
                  >
                    Save to my notes
                  </button>
                  {askSaveError && (
                    <p role="alert" className="text-sm text-red-500">
                      {askSaveError}
                    </p>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {noteBox && (
          <div className="flex flex-col gap-4 rounded-2xl border border-black/[.08] p-5 dark:border-white/[.145]">
            {noteBox.image && (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img
                src={noteBox.image}
                alt={`Slide ${noteBox.slideIdx} snapshot`}
                className="w-full max-w-sm rounded-xl"
              />
            )}
            <p className="text-sm font-medium text-neutral-600 dark:text-neutral-400">
              {noteBox.image
                ? `Slide ${noteBox.slideIdx} · ${formatTime(noteBox.tSeconds)}`
                : `Slide ${noteBox.slideIdx}`}
            </p>
            <textarea
              value={noteText}
              onChange={(e) => setNoteText(e.target.value)}
              rows={2}
              placeholder="Your note (optional)"
              className="w-full rounded-2xl border border-black/[.08] bg-transparent p-3 text-sm outline-none transition-colors placeholder:text-neutral-400 focus:border-neutral-400 dark:border-white/[.145] dark:focus:border-neutral-400"
            />
            {noteError && (
              <p role="alert" className="text-sm text-red-500">
                {noteError}
              </p>
            )}
            <div className="flex gap-3">
              <button
                type="button"
                onClick={() => setNoteBox(null)}
                className="h-10 rounded-full border border-black/[.08] px-5 text-sm font-medium transition-colors hover:bg-neutral-100 dark:border-white/[.145] dark:hover:bg-neutral-800"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveNote}
                disabled={savingNote}
                className="h-10 rounded-full bg-foreground px-5 text-sm font-medium text-background transition-colors hover:bg-neutral-700 disabled:opacity-50 dark:hover:bg-neutral-300"
              >
                {savingNote ? "Saving..." : "Save note"}
              </button>
            </div>
          </div>
        )}

        <section className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-semibold">My notes</h2>
            <button
              type="button"
              onClick={handleDownloadRevision}
              disabled={pdfBusy}
              className={
                allAnswered
                  ? "h-11 rounded-full bg-foreground px-6 text-sm font-medium text-background shadow-sm transition-colors hover:bg-neutral-700 disabled:opacity-50 dark:hover:bg-neutral-300"
                  : "h-11 rounded-full border border-black/[.08] px-6 text-sm font-medium transition-colors hover:bg-neutral-100 disabled:opacity-50 dark:border-white/[.145] dark:hover:bg-neutral-800"
              }
            >
              {pdfBusy ? "Preparing PDF..." : "Download revision PDF"}
            </button>
          </div>
          {notesState.length === 0 ? (
            <p className="text-sm text-neutral-500 dark:text-neutral-400">
              No notes yet. Press Take note while watching.
            </p>
          ) : (
            <ul className="flex flex-col gap-3">
              {notesState.map((note) => (
                <li
                  key={note.id}
                  className="flex items-start gap-4 rounded-2xl border border-black/[.08] p-4 dark:border-white/[.145]"
                >
                  <button
                    type="button"
                    onClick={() =>
                      seekToSlideAndTime(note.slideIdx, note.tSeconds)
                    }
                    className="flex min-w-0 flex-1 items-start gap-4 text-left"
                  >
                    {note.image && (
                      /* eslint-disable-next-line @next/next/no-img-element */
                      <img
                        src={note.image}
                        alt={`Slide ${note.slideIdx} snapshot`}
                        className="h-16 w-28 shrink-0 rounded-lg object-cover"
                      />
                    )}
                    <span className="flex min-w-0 flex-col gap-1">
                      <span className="text-sm font-medium text-neutral-600 dark:text-neutral-400">
                        {`Slide ${note.slideIdx} · ${formatTime(note.tSeconds)}`}
                      </span>
                      {note.text && (
                        <span className="text-sm">{note.text}</span>
                      )}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteNote(note.id)}
                    className="shrink-0 text-xs text-neutral-400 underline underline-offset-2 transition-colors hover:text-red-500"
                  >
                    Delete
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        {showQuestion && currentSlide?.question && !answerSaved && (
          <div className="rounded-2xl border border-black/[.08] p-5 dark:border-white/[.145]">
            <p className="font-medium">{currentSlide.question.prompt}</p>
            <div className="mt-4 flex flex-col gap-3">
              <textarea
                value={answer}
                onChange={(e) => setAnswer(e.target.value)}
                rows={4}
                disabled={savingAnswer}
                placeholder="Explain in your own words (English, Malay or mixed is fine)"
                className="w-full rounded-2xl border border-black/[.08] bg-transparent p-4 text-sm outline-none transition-colors placeholder:text-neutral-400 focus:border-neutral-400 disabled:opacity-50 dark:border-white/[.145] dark:focus:border-neutral-400"
              />
              <button
                type="button"
                onClick={handleSubmitAnswer}
                disabled={savingAnswer || !answer.trim()}
                className="h-11 self-start rounded-full bg-foreground px-6 text-sm font-medium text-background transition-colors hover:bg-neutral-700 disabled:opacity-50 dark:hover:bg-neutral-300"
              >
                {savingAnswer ? "Checking your answer..." : "Submit"}
              </button>
              {gradeFailed && (
                <div className="flex flex-col gap-1">
                  <div className="flex items-center gap-3">
                    <p role="alert" className="text-sm text-red-500">
                      {staleQuestion
                        ? "This question has changed. Reload the page to get the new question."
                        : "AI is busy, please try again"}
                    </p>
                    {staleQuestion ? (
                      <button
                        type="button"
                        onClick={() => window.location.reload()}
                        className="rounded-full border border-black/[.08] px-4 py-1.5 text-sm font-medium transition-colors hover:bg-neutral-100 dark:border-white/[.145] dark:hover:bg-neutral-800"
                      >
                        Reload
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={handleSubmitAnswer}
                        className="rounded-full border border-black/[.08] px-4 py-1.5 text-sm font-medium transition-colors hover:bg-neutral-100 dark:border-white/[.145] dark:hover:bg-neutral-800"
                      >
                        Retry
                      </button>
                    )}
                  </div>
                  {gradeErrorDetail && (
                    <p className="text-xs text-neutral-400">
                      {gradeErrorDetail}
                    </p>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {showResultCard && currentSlide?.question && (
          <div className="flex flex-col gap-4 rounded-2xl border border-black/[.08] p-5 dark:border-white/[.145]">
            <p className="font-medium">{currentSlide.question.prompt}</p>

            <p className="text-sm">
              <span className="text-neutral-500 dark:text-neutral-400">
                Your answer:{" "}
              </span>
              {currentSlide.lastAttempt?.answer}
            </p>

            {(() => {
              const shown =
                grade ??
                (currentSlide.lastAttempt?.verdict
                  ? {
                      verdict: currentSlide.lastAttempt.verdict,
                      feedback: currentSlide.lastAttempt.feedback,
                      explain: currentSlide.lastAttempt.explain,
                    }
                  : null);
              if (!shown) return null;
              return (
                <>
                  <div className="flex flex-wrap items-center gap-3">
                    <span
                      className={`rounded-full px-3 py-1 text-xs font-semibold ${
                        shown.verdict === "correct"
                          ? "bg-green-100 text-green-700"
                          : shown.verdict === "partial"
                            ? "bg-yellow-100 text-yellow-700"
                            : "bg-red-100 text-red-700"
                      }`}
                    >
                      {shown.verdict === "correct"
                        ? "Correct"
                        : shown.verdict === "partial"
                          ? "Partial"
                          : "Incorrect"}
                    </span>
                  </div>

                  {shown.feedback && (
                    <p className="text-sm">{shown.feedback}</p>
                  )}

                  {shown.explain && (
                    <p className="rounded-xl bg-neutral-50 p-4 text-sm text-neutral-700 dark:bg-neutral-900 dark:text-neutral-300">
                      {shown.explain}
                    </p>
                  )}
                </>
              );
            })()}

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => {
                  setAnswerAgain(true);
                  setShowQuestion(true);
                  setAnswer("");
                  setGrade(null);
                  setAnswerSaved(false);
                }}
                className="text-sm font-medium underline underline-offset-4"
              >
                Answer again
              </button>
              <button
                type="button"
                onClick={handleReplay}
                className="h-11 rounded-full border border-black/[.08] px-6 text-sm font-medium transition-colors hover:bg-neutral-100 dark:border-white/[.145] dark:hover:bg-neutral-800"
              >
                Replay this slide
              </button>
              <button
                type="button"
                onClick={() => goToSlide(currentIdx + 1)}
                disabled={currentIdx === slidesState.length - 1}
                className="h-11 rounded-full bg-foreground px-6 text-sm font-medium text-background transition-colors hover:bg-neutral-700 disabled:opacity-50 dark:hover:bg-neutral-300"
              >
                Next slide
              </button>
            </div>
          </div>
        )}
      </div>

      <aside className="w-full shrink-0 lg:w-72">
        <ol className="flex flex-row flex-wrap gap-2 lg:flex-col lg:gap-1">
          {slidesState.map((slide, i) => {
            const isCurrent = i === currentIdx;
            const icon = slide.answered
              ? "✓"
              : slide.skipQuestion || !slide.question
                ? "–"
                : "○";

            return (
              <li key={slide.id}>
                <button
                  type="button"
                  onClick={() => goToSlide(i)}
                  className={`flex w-full items-center gap-2 rounded-xl px-3 py-2 text-sm transition-colors ${
                    isCurrent
                      ? "bg-foreground text-background"
                      : "text-neutral-600 hover:bg-neutral-100 dark:text-neutral-400 dark:hover:bg-neutral-800"
                  }`}
                >
                  <span className="w-4 text-center">{icon}</span>
                  <span>Slide {slide.idx}</span>
                </button>
              </li>
            );
          })}
        </ol>
      </aside>
    </div>
  );
}
