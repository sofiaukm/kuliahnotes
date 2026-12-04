"use client";

import { useState } from "react";
import WatchLecture, { type SlideData } from "./watch-lecture";
import GenerateQuestionsButton from "./generate-questions-button";

export type { SlideData };

export type NoteData = {
  id: string;
  slideId: string;
  slideIdx: number;
  tSeconds: number;
  text: string;
  image: string | null;
};

type LectureInfo = {
  id: string;
  title: string;
  courseCode: string | null;
  fileName: string;
  fileSize: number;
};

export default function LectureView({
  lecture,
  nickname,
  slides,
  notes,
  deepLink,
}: {
  lecture: LectureInfo;
  nickname: string;
  slides: SlideData[];
  notes: NoteData[];
  deepLink: { slide: number | null; t: number | null };
}) {
  const [fileReady, setFileReady] = useState(false);

  return (
    <>
      <WatchLecture
        lecture={lecture}
        nickname={nickname}
        slides={slides}
        notes={notes}
        deepLink={deepLink}
        onFileReadyChange={setFileReady}
      />

      {fileReady && (
        <footer className="mt-4 border-t border-black/[.08] pt-4 dark:border-white/[.145]">
          <p className="mb-2 text-xs uppercase tracking-wide text-neutral-400 dark:text-neutral-500">
            More options
          </p>
          <GenerateQuestionsButton
            lectureId={lecture.id}
            hasQuestions={slides.some((slide) => slide.question !== null)}
          />
        </footer>
      )}
    </>
  );
}
