"use client";

import { useState } from "react";
import { deleteLectureVideos } from "@/lib/video-cache";

export default function RemoveSavedVideosButton({
  lectureId,
}: {
  lectureId: string;
}) {
  const [removed, setRemoved] = useState(false);

  async function handleRemove() {
    await deleteLectureVideos(lectureId);
    setRemoved(true);
  }

  if (removed) {
    return (
      <p className="text-xs text-neutral-500 dark:text-neutral-400">
        Saved videos removed from this device. You will need to select the
        PPTX file next time.
      </p>
    );
  }

  return (
    <button
      type="button"
      onClick={handleRemove}
      className="self-start text-sm text-neutral-500 underline underline-offset-4 transition-colors hover:text-neutral-700 dark:text-neutral-400 dark:hover:text-neutral-200"
    >
      Remove saved videos from this device
    </button>
  );
}
