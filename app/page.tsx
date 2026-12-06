import Link from "next/link";
import TryDemoButton from "./try-demo-button";

export default function Home() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-10 p-6 sm:p-8">
      <div className="flex flex-col items-center gap-4 text-center">
        <h1 className="text-4xl font-bold tracking-tight sm:text-6xl">
          KuliahNotes
        </h1>
        <p className="max-w-md text-lg text-neutral-600 dark:text-neutral-400">
          Upload. Answer. Understand.
        </p>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row">
        <Link
          href="/start"
          className="rounded-full bg-foreground px-8 py-3 text-center text-lg font-medium text-background transition-colors hover:bg-neutral-700 dark:hover:bg-neutral-300"
        >
          Start
        </Link>
        <TryDemoButton />
      </div>

      <section className="w-full max-w-2xl">
        <ol className="flex flex-col gap-4 sm:flex-row sm:gap-6">
          {[
            "Upload your lecturer's PPTX",
            "The video pauses after each slide and asks you a question",
            "Get instant feedback, take notes, and download your revision PDF",
          ].map((step, i) => (
            <li
              key={step}
              className="flex flex-1 items-start gap-3 rounded-2xl border border-black/[.08] p-4 text-sm text-neutral-600 dark:border-white/[.145] dark:text-neutral-400"
            >
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-foreground text-xs font-semibold text-background">
                {i + 1}
              </span>
              <span>{step}</span>
            </li>
          ))}
        </ol>
      </section>
    </main>
  );
}
