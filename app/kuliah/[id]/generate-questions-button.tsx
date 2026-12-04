"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

type Summary = { created: number; skipped: number; failed: number };

export default function GenerateQuestionsButton({
  lectureId,
  hasQuestions,
}: {
  lectureId: string;
  hasQuestions: boolean;
}) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [errorDetail, setErrorDetail] = useState<string | null>(null);

  async function callApi() {
    setConfirming(false);
    setBusy(true);
    setError(null);
    setErrorDetail(null);
    setSummary(null);
    try {
      const response = await fetch("/api/questions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ lectureId, regenerate: hasQuestions }),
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
        throw new Error(message);
      }

      const result = parsed as Summary;
      setSummary(result);

      if (result.created > 0) {
        router.refresh();
      }
    } catch (err) {
      setError(
        hasQuestions
          ? "Could not regenerate the questions. Please try again."
          : "Could not generate questions. Please try again."
      );
      setErrorDetail(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  const allFailed =
    summary !== null &&
    summary.failed > 0 &&
    summary.created === 0 &&
    summary.skipped === 0;

  if (!hasQuestions) {
    // No questions yet: generation is not destructive, so it stays a
    // plain quiet action without the confirmation dialog.

    return (
      <div className="flex flex-col gap-2">
        <button
          type="button"
          onClick={callApi}
          disabled={busy}
          className="self-start text-sm text-neutral-500 underline underline-offset-4 transition-colors hover:text-neutral-700 disabled:opacity-50 dark:text-neutral-400 dark:hover:text-neutral-200"
        >
          {busy ? "Preparing questions..." : "Generate questions"}
        </button>

        {busy && (
          <p className="text-sm text-neutral-500 dark:text-neutral-400">
            This can take a while, one slide at a time.
          </p>
        )}

        {summary && !busy && (
          <p className="text-sm text-neutral-600 dark:text-neutral-400">
            {`${summary.created} question${summary.created === 1 ? "" : "s"} created, ${summary.skipped} slide${summary.skipped === 1 ? "" : "s"} skipped`}
            {summary.failed > 0 ? `, ${summary.failed} failed` : ""}.
          </p>
        )}

        {allFailed && !busy && (
          <p className="text-xs text-neutral-500 dark:text-neutral-400">
            No questions were generated. Check the server logs for details.
          </p>
        )}

        {error && <p className="text-sm text-red-500">{error}</p>}
        {errorDetail && (
          <p className="text-xs text-neutral-400">{errorDetail}</p>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <button
        type="button"
        onClick={() => setConfirming(true)}
        disabled={busy}
        className="self-start text-sm text-neutral-500 underline underline-offset-4 transition-colors hover:text-neutral-700 disabled:opacity-50 dark:text-neutral-400 dark:hover:text-neutral-200"
      >
        {busy ? "Preparing questions..." : "Regenerate questions"}
      </button>

      {busy && (
        <p className="text-sm text-neutral-500 dark:text-neutral-400">
          This can take a while, one slide at a time.
        </p>
      )}

      {summary && !busy && (
        <p className="text-sm text-neutral-600 dark:text-neutral-400">
          {`${summary.created} question${summary.created === 1 ? "" : "s"} created, ${summary.skipped} slide${summary.skipped === 1 ? "" : "s"} skipped`}
          {summary.failed > 0 ? `, ${summary.failed} failed` : ""}.
        </p>
      )}

      {allFailed && !busy && (
        <p className="text-xs text-neutral-500 dark:text-neutral-400">
          No questions were generated. Check the server logs for details.
        </p>
      )}

      {error && <p className="text-sm text-red-500">{error}</p>}
      {errorDetail && (
        <p className="text-xs text-neutral-400">{errorDetail}</p>
      )}

      {confirming && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="regenerate-confirm"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
        >
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl dark:bg-neutral-900">
            <p id="regenerate-confirm" className="text-base font-medium">
              This will delete all your answers for this lecture and create
              new questions. Continue?
            </p>
            <div className="mt-5 flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setConfirming(false)}
                className="h-11 rounded-full border border-black/[.08] px-6 text-sm font-medium transition-colors hover:bg-neutral-100 dark:border-white/[.145] dark:hover:bg-neutral-800"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={callApi}
                className="h-11 rounded-full bg-foreground px-6 text-sm font-medium text-background transition-colors hover:bg-neutral-700 dark:hover:bg-neutral-300"
              >
                Continue
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
