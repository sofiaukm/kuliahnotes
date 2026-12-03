import { create } from "zustand";

export type StoredSlide = {
  idx: number;
  text: string;
  hasVideo: boolean;
  video: Blob | null;
};

type LectureStore = {
  lectures: Record<string, StoredSlide[]>;
  setLecture: (lectureId: string, slides: StoredSlide[]) => void;
};

export const useLectureStore = create<LectureStore>((set) => ({
  lectures: {},
  setLecture: (lectureId, slides) =>
    set((state) => ({
      lectures: { ...state.lectures, [lectureId]: slides },
    })),
}));
