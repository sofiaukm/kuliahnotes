"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { deleteLectureVideos } from "@/lib/video-cache";

export default function DeleteLectureButton({
  lectureId,
}: {
  lectureId: string;
}) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleDelete() {
    setDeleting(true);
    setError(null);
    try {
      const supabase = createClient();
      const { error: deleteError } = await supabase
        .from("lectures")
        .delete()
        .eq("id", lectureId);

      if (deleteError) throw deleteError;

      // Also remove this device's cached videos for the lecture.

      await deleteLectureVideos(lectureId);

      router.replace("/lectures");
      router.refresh();
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      console.error("[lecture] delete failed:", detail);
      setError("Could not delete the lecture. Please try again.");
      setDeleting(false);
    }
  }

  return (
    <div className="flex flex-col gap-2">
      {confirming ? (
        <div className="flex flex-col gap-3">
          <p className="text-sm">
            This permanently deletes the lecture, its questions, your
            answers, your notes, and the saved videos on this device.
            Continue?
          </p>
          <div className="flex gap-3">
            <button
              type="button"
              onClick={() => setConfirming(false)}
              disabled={deleting}
              className="h-10 rounded-full border border-black/[.08] px-5 text-sm font-medium transition-colors hover:bg-neutral-100 disabled:opacity-50 dark:border-white/[.145] dark:hover:bg-neutral-800"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleDelete}
              disabled={deleting}
              className="h-10 rounded-full bg-red-600 px-5 text-sm font-medium text-white transition-colors hover:bg-red-700 disabled:opacity-50"
            >
              {deleting ? "Deleting..." : "Delete lecture"}
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setConfirming(true)}
          className="self-start text-sm text-neutral-500 underline underline-offset-4 transition-colors hover:text-red-500"
        >
          Delete lecture
        </button>
      )}
      {error && <p className="text-sm text-red-500">{error}</p>}
    </div>
  );
}
