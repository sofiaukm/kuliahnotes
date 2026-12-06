"use client";

import { useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { parsePptx } from "@/lib/parse-pptx";
import { useLectureStore } from "@/lib/store";

export default function NewLecture() {
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const setLecture = useLectureStore((s) => s.setLecture);
  const [title, setTitle] = useState("");
  const [courseCode, setCourseCode] = useState("");
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [errorDetail, setErrorDetail] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleUpload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setErrorDetail(null);

    const file = fileInputRef.current?.files?.[0];
    if (!file) {
      setError("Please choose a PPTX file first.");
      return;
    }

    setBusy(true);
    try {
      setStatus("Reading the PPTX file...");
      const slides = await parsePptx(file, (current, total) => {
        setStatus(`Reading slide ${current} of ${total}...`);
      });

      if (slides.length === 0) {
        throw new Error("No slides found in this file.");
      }

      setStatus("Saving the lecture...");

      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();

      if (!user) {
        router.replace("/start");
        return;
      }

      const { data: lecture, error: lectureError } = await supabase
        .from("lectures")
        .insert({
          user_id: user.id,
          title: title.trim(),
          course_code: courseCode.trim() || null,
          file_name: file.name,
          file_size: file.size,
        })
        .select("id")
        .single();

      if (lectureError) throw lectureError;

      const lectureId = lecture.id;

      setStatus("Saving slides...");

      const { error: slidesError } = await supabase.from("slides").insert(
        slides.map((slide) => ({
          lecture_id: lectureId,
          idx: slide.idx,
          text: slide.text,
          has_video: slide.video !== null,
        }))
      );

      if (slidesError) throw slidesError;

      setLecture(
        lectureId,
        slides.map((slide) => ({
          idx: slide.idx,
          text: slide.text,
          hasVideo: slide.video !== null,
          video: slide.video,
        }))
      );

      setStatus("Preparing questions...");

      try {
        const response = await fetch("/api/questions", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ lectureId }),
        });

        if (!response.ok) {
          const detail = await response.text();
          throw new Error(detail);
        }
      } catch (err) {
        // Questions can be generated later from the lecture page.

        const detail = err instanceof Error ? err.message : String(err);
        console.error("[questions]", detail);
      }

      router.replace(`/lectures/${lectureId}`);
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      console.error("[upload]", detail);
      setError("Could not save the lecture. Please try again.");
      setErrorDetail(detail);
      setStatus(null);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-xl flex-col gap-8 p-8 sm:p-12">
      <header className="flex items-center justify-between">
        <h1 className="text-3xl font-bold tracking-tight">Add lecture</h1>
      </header>

      <form onSubmit={handleUpload} className="flex flex-col gap-6">
        <div className="flex flex-col gap-2">
          <label htmlFor="file" className="text-sm font-medium">
            PPTX file
          </label>
          <input
            id="file"
            ref={fileInputRef}
            type="file"
            accept=".pptx"
            required
            className="file:mr-4 file:rounded-full file:border-0 file:bg-neutral-100 file:px-4 file:py-2 file:text-sm file:font-medium hover:file:bg-neutral-200 dark:file:bg-neutral-800 dark:hover:file:bg-neutral-700"
          />
          <p className="text-xs text-neutral-500 dark:text-neutral-400">
            The file is never uploaded to any server. Everything is processed
            in your browser.
          </p>
        </div>

        <div className="flex flex-col gap-2">
          <label htmlFor="title" className="text-sm font-medium">
            Lecture title
          </label>
          <input
            id="title"
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            required
            maxLength={200}
            className="h-12 rounded-2xl border border-black/[.08] bg-transparent px-4 text-base outline-none transition-colors placeholder:text-neutral-400 focus:border-neutral-400 dark:border-white/[.145] dark:focus:border-neutral-400"
            placeholder="e.g. Introduction to Data Structures"
          />
        </div>

        <div className="flex flex-col gap-2">
          <label htmlFor="courseCode" className="text-sm font-medium">
            Course code (optional)
          </label>
          <input
            id="courseCode"
            type="text"
            value={courseCode}
            onChange={(e) => setCourseCode(e.target.value)}
            maxLength={20}
            className="h-12 rounded-2xl border border-black/[.08] bg-transparent px-4 text-base outline-none transition-colors placeholder:text-neutral-400 focus:border-neutral-400 dark:border-white/[.145] dark:focus:border-neutral-400"
            placeholder="e.g. TTTH3103"
          />
        </div>

        <button
          type="submit"
          disabled={busy}
          className="h-12 rounded-full bg-foreground px-8 text-lg font-medium text-background transition-colors hover:bg-neutral-700 disabled:opacity-50 dark:hover:bg-neutral-300"
        >
          {busy ? "Please wait..." : "Upload"}
        </button>

        {status && (
          <p className="text-sm text-neutral-500 dark:text-neutral-400">
            {status}
          </p>
        )}

        {error && (
          <p role="alert" className="text-sm text-red-500">
            {error}
          </p>
        )}
        {errorDetail && (
          <p className="text-xs text-neutral-400">{errorDetail}</p>
        )}
      </form>
    </main>
  );
}
