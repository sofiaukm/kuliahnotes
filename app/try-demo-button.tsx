"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { parsePptx } from "@/lib/parse-pptx";
import { saveLectureVideos } from "@/lib/video-cache";
import { useLectureStore } from "@/lib/store";

const DEMO_TITLE = "Demo: Class and Object in Java";
const DEMO_FILE_NAME = "demo.pptx";

export default function TryDemoButton() {
  const router = useRouter();
  const setLecture = useLectureStore((s) => s.setLecture);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  async function handleTryDemo() {
    setBusy(true);
    setError(null);
    setStatus("Loading the demo lecture...");
    try {
      const supabase = createClient();

      // Anonymous sign-in with nickname "Guest" unless already signed
      // in (then keep the current user).

      const {
        data: { session },
      } = await supabase.auth.getSession();

      let userId = session?.user.id;

      if (!userId) {
        const { data, error: signInError } =
          await supabase.auth.signInAnonymously();
        if (signInError) throw signInError;
        userId = data.user?.id;
      }

      if (!userId) throw new Error("Could not start a demo session.");

      // If this user already has the demo lecture, open it.

      const { data: existing } = await supabase
        .from("lectures")
        .select("id")
        .eq("user_id", userId)
        .eq("title", DEMO_TITLE)
        .maybeSingle();

      if (existing) {
        router.push(`/lectures/${existing.id}`);
        return;
      }

      // Fetch the demo PPTX and run the normal upload flow.

      setStatus("Downloading demo.pptx...");
      const response = await fetch("/demo.pptx");
      if (!response.ok) {
        throw new Error(`Could not load the demo file (${response.status}).`);
      }

      const file = new File([await response.blob()], DEMO_FILE_NAME, {
        type: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      });

      setStatus("Reading the demo slides...");
      const slides = await parsePptx(file, (current, total) => {
        setStatus(`Reading slide ${current} of ${total}...`);
      });

      setStatus("Saving the demo lecture...");

      const { data: lecture, error: lectureError } = await supabase
        .from("lectures")
        .insert({
          user_id: userId,
          title: DEMO_TITLE,
          course_code: "TTTK1233",
          file_name: DEMO_FILE_NAME,
          file_size: file.size,
        })
        .select("id")
        .single();

      if (lectureError) throw lectureError;

      const lectureId = lecture.id;

      const { error: slidesError } = await supabase.from("slides").insert(
        slides.map((slide) => ({
          lecture_id: lectureId,
          idx: slide.idx,
          text: slide.text,
          has_video: slide.video !== null,
        }))
      );

      if (slidesError) throw slidesError;

      // Keep the videos in memory and on this device, like a normal
      // upload, so the watch page opens straight into playback.

      setLecture(
        lectureId,
        slides.map((slide) => ({
          idx: slide.idx,
          text: slide.text,
          hasVideo: slide.video !== null,
          video: slide.video,
        }))
      );

      try {
        await saveLectureVideos(
          lectureId,
          slides.map((slide) => ({ idx: slide.idx, video: slide.video }))
        );
      } catch {
        // Best-effort: the in-memory store still works.
      }

      setStatus("Preparing questions...");

      try {
        await fetch("/api/questions", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ lectureId }),
        });
      } catch {
        // Questions can be generated later from the lecture page.
      }

      router.push(`/lectures/${lectureId}`);
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      console.error("[demo]", detail);
      setStatus(null);
      setError("Could not start the demo. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col items-center gap-2">
      <button
        type="button"
        onClick={handleTryDemo}
        disabled={busy}
        className="min-h-11 rounded-full border border-black/[.08] px-8 py-3 text-center text-lg font-medium transition-colors hover:bg-neutral-100 disabled:opacity-50 dark:border-white/[.145] dark:hover:bg-neutral-800"
      >
        {busy ? "Preparing demo..." : "Try demo"}
      </button>
      {busy && status && (
        <p className="text-sm text-neutral-500 dark:text-neutral-400" role="status">
          {status}
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-red-500">
          {error}
        </p>
      )}
    </div>
  );
}
