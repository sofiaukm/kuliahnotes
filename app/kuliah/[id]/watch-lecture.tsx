"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { parsePptx } from "@/lib/parse-pptx";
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

type Grade = {
  verdict: "correct" | "partial" | "incorrect";
  feedback: string;
  missing: string[];
  explain: string | null;
};

export default function WatchLecture({
  lecture,
  slides,
  onFileReadyChange,
}: {
  lecture: LectureInfo;
  slides: SlideData[];
  onFileReadyChange?: (ready: boolean) => void;
}) {
  const storedSlides = useLectureStore((s) => s.lectures[lecture.id]);
  const setLecture = useLectureStore((s) => s.setLecture);

  const hasBlobs = Boolean(storedSlides?.length);
  const [checkingFile, setCheckingFile] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const [fileReady, setFileReady] = useState(hasBlobs);
  const [parseStatus, setParseStatus] = useState<string | null>(null);
  const [slidesState, setSlidesState] = useState<SlideData[]>(slides);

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
    setAnswerAgain(false);
    setAnswer("");
    setAnswerSaved(false);
    setGrade(null);
    setGradeFailed(false);
    setStaleQuestion(false);
    setGradeErrorDetail(null);
  }

  // When a slide becomes current (or its object URL changes), start
  // playback from the beginning; autoplay may be blocked by the browser,
  // in which case the student presses play manually.

  useEffect(() => {
    if (!currentSlide || !videoUrl) return;
    const video = videoRef.current;
    if (!video) return;

    video.currentTime = 0;
    void video.play().catch(() => {});
  }, [currentSlide, videoUrl]);

  function handleVideoEnded() {
    if (!currentSlide) return;

    if (currentSlide.question && !currentSlide.answered) {
      setShowQuestion(true);
      const video = videoRef.current;
      if (video) video.pause();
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

      setLecture(
        lecture.id,
        parsed.map((slide) => ({
          idx: slide.idx,
          text: slide.text,
          hasVideo: slide.video !== null,
          video: slide.video,
        }))
      );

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
          <button
            type="button"
            onClick={handleReplay}
            disabled={!videoUrl}
            className="rounded-full border border-black/[.08] px-4 py-1.5 text-sm font-medium transition-colors hover:bg-neutral-100 disabled:opacity-50 dark:border-white/[.145] dark:hover:bg-neutral-800"
          >
            Replay this slide
          </button>
        </div>

        <p className="text-neutral-600 dark:text-neutral-400">
          {currentSlide?.text || "(no text)"}
        </p>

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
