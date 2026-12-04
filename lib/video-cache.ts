import { get, set, del } from "idb-keyval";

// Slide videos are cached in IndexedDB so the student only picks the
// PPTX once per device. Nothing is ever uploaded anywhere.

const keyFor = (lectureId: string) => `lecture-videos:${lectureId}`;

export type CachedSlide = {
  idx: number;
  video: Blob | null;
};

export async function saveLectureVideos(
  lectureId: string,
  slides: CachedSlide[]
): Promise<void> {
  await set(keyFor(lectureId), slides);
}

export async function loadLectureVideos(
  lectureId: string,
  expectedSlideCount: number
): Promise<CachedSlide[] | null> {
  try {
    const cached = (await get(keyFor(lectureId))) as
      | CachedSlide[]
      | undefined;

    if (!Array.isArray(cached) || cached.length !== expectedSlideCount) {
      return null;
    }

    // Every entry must carry a Blob to accept the cache; a partial
    // cache falls back to the file picker.

    for (const slide of cached) {
      if (!slide || typeof slide.idx !== "number") return null;
      if (slide.video !== null && !(slide.video instanceof Blob)) {
        return null;
      }
    }

    return cached;
  } catch {
    return null;
  }
}

export async function deleteLectureVideos(
  lectureId: string
): Promise<void> {
  try {
    await del(keyFor(lectureId));
  } catch {
    // Best-effort: the cache entry may not exist or storage is blocked.
  }
}
