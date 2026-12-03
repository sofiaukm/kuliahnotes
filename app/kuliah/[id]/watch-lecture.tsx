"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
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
};

type LectureInfo = {
  id: string;
  title: string;
  courseCode: string | null;
  fileName: string;
  fileSize: number;
};

export default function WatchLecture({
  lecture,
  slides,
}: {
  lecture: LectureInfo;
  slides: SlideData[];
}) {
  const router = useRouter();
  const storedSlides = useLectureStore((s) => s.lectures[lecture.id]);
  const setLecture = useLectureStore((s) => s.setLecture);

  const hasBlobs = Boolean(storedSlides?.length);
  const [checkingFile, setCheckingFile] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const [fileReady, setFileReady] = useState(hasBlobs);
  const [parseStatus, setParseStatus] = useState<string | null>(null);
  const [slidesState, setSlidesState] = useState<SlideData[]>(slides);

  const [currentIdx, setCurrentIdx] = useState(() => {
    const first = slides.find((s) => !s.answered);
    return first ? first.idx - 1 : Math.min(0, slides.length - 1);
  });
  const [showQuestion, setShowQuestion] = useState(false);
  const [answer, setAnswer] = useState("");
  const [savingAnswer, setSavingAnswer] = useState(false);
  const [answerSaved, setAnswerSaved] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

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

  const allDone = slidesState.every(
    (s) => s.answered || s.skipQuestion || (!s.question && !s.hasVideo)
  );

  const goToNextSlide = useCallback(
    (idx: number) => {
      const next = slidesState[idx + 1];
      if (!next) return;
      setCurrentIdx(idx + 1);
      setShowQuestion(false);
      setAnswer("");
      setAnswerSaved(false);
      setSaveError(null);
    },
    [slidesState]
  );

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

    goToNextSlide(currentSlide.idx - 1);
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

    const supabase = createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      router.replace("/mula");
      return;
    }

    setSavingAnswer(true);
    setSaveError(null);
    try {
      const { error: insertError } = await supabase.from("attempts").insert({
        question_id: currentSlide.question.id,
        user_id: user.id,
        answer: answer.trim(),
      });

      if (insertError) throw insertError;

      setSlidesState((prev) =>
        prev.map((s) =>
          s.id === currentSlide.id ? { ...s, answered: true } : s
        )
      );
      setAnswerSaved(true);
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      console.error("[watch] answer save failed:", detail);
      setSaveError("Could not save your answer. Please try again.");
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

  return (
    <div className="flex flex-col gap-6 lg:flex-row">
      <div className="flex min-w-0 flex-1 flex-col gap-4">
        {allDone && (
          <p className="rounded-2xl border border-black/[.08] p-4 text-center font-medium dark:border-white/[.145]">
            Lecture complete
          </p>
        )}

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

        <div className="flex items-center justify-between">
          <p className="text-xs text-neutral-500 dark:text-neutral-400">
            Slide {currentSlide?.idx} of {slidesState.length}
          </p>
          <button
            type="button"
            onClick={handleReplay}
            disabled={!currentBlob}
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
                placeholder="Explain in your own words (English, Malay or mixed is fine)"
                className="w-full rounded-2xl border border-black/[.08] bg-transparent p-4 text-sm outline-none transition-colors placeholder:text-neutral-400 focus:border-neutral-400 dark:border-white/[.145] dark:focus:border-neutral-400"
              />
              <button
                type="button"
                onClick={handleSubmitAnswer}
                disabled={savingAnswer || !answer.trim()}
                className="h-11 self-start rounded-full bg-foreground px-6 text-sm font-medium text-background transition-colors hover:bg-neutral-700 disabled:opacity-50 dark:hover:bg-neutral-300"
              >
                {savingAnswer ? "Saving..." : "Submit"}
              </button>
              {saveError && (
                <p role="alert" className="text-sm text-red-500">
                  {saveError}
                </p>
              )}
            </div>
          </div>
        )}

        {answerSaved && (
          <div className="flex flex-col gap-3 rounded-2xl border border-black/[.08] p-5 dark:border-white/[.145]">
            <p className="font-medium">Answer saved</p>
            <button
              type="button"
              onClick={() => goToNextSlide(currentSlide.idx - 1)}
              className="h-11 self-start rounded-full bg-foreground px-6 text-sm font-medium text-background transition-colors hover:bg-neutral-700 dark:hover:bg-neutral-300"
            >
              Next slide
            </button>
          </div>
        )}

        {!showQuestion && !answerSaved && currentSlide?.skipQuestion && (
          <p className="text-sm text-neutral-500 dark:text-neutral-400">
            Skipped slide: no question for this slide.
          </p>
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
                : "";

            return (
              <li
                key={slide.id}
                className={`flex items-center gap-2 rounded-xl px-3 py-2 text-sm ${
                  isCurrent
                    ? "bg-foreground text-background"
                    : "text-neutral-600 dark:text-neutral-400"
                }`}
              >
                <span className="w-4 text-center">{icon}</span>
                <span>Slide {slide.idx}</span>
              </li>
            );
          })}
        </ol>
      </aside>
    </div>
  );
}
