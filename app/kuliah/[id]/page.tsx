"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { useLectureStore } from "@/lib/store";

export default function KuliahDetail() {
  const params = useParams<{ id: string }>();
  const lectureId = params.id;
  const slides = useLectureStore((s) => s.lectures[lectureId]);
  const [videoUrls, setVideoUrls] = useState<Record<number, string>>({});

  useEffect(() => {
    if (!slides) return;

    const urls: Record<number, string> = {};
    for (const slide of slides) {
      if (slide.video) {
        urls[slide.idx] = URL.createObjectURL(slide.video);
      }
    }
    setVideoUrls(urls);

    return () => {
      for (const url of Object.values(urls)) {
        URL.revokeObjectURL(url);
      }
    };
  }, [slides]);

  if (!slides) {
    return (
      <main className="mx-auto flex min-h-screen w-full max-w-2xl flex-col gap-8 p-8 sm:p-12">
        <p className="text-neutral-500 dark:text-neutral-400">
          Sila pilih semula fail PPTX.
        </p>
      </main>
    );
  }

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-2xl flex-col gap-8 p-8 sm:p-12">
      <h1 className="text-3xl font-bold tracking-tight">Slaid kuliah</h1>

      <ol className="flex flex-col gap-8">
        {slides.map((slide) => (
          <li key={slide.idx} className="flex flex-col gap-3">
            <h2 className="text-lg font-semibold">Slide {slide.idx}</h2>
            <p className="text-neutral-600 dark:text-neutral-400">
              {slide.text || "(tiada teks)"}
            </p>
            {slide.hasVideo && videoUrls[slide.idx] ? (
              <video
                controls
                src={videoUrls[slide.idx]}
                className="w-full rounded-2xl border border-black/[.08] dark:border-white/[.145]"
              />
            ) : (
              <p className="text-sm text-neutral-500 dark:text-neutral-400">
                {slide.hasVideo
                  ? "Video tidak tersedia."
                  : "Tiada video untuk slide ini."}
              </p>
            )}
          </li>
        ))}
      </ol>
    </main>
  );
}
