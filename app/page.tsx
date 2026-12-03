import Link from "next/link";

export default function Home() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-8 p-8">
      <div className="flex flex-col items-center gap-4 text-center">
        <h1 className="text-5xl font-bold tracking-tight sm:text-6xl">
          KuliahNotes
        </h1>
        <p className="max-w-md text-lg text-neutral-600 dark:text-neutral-400">
          Muat Naik Kuliah. Jawab. Fahamkan!
        </p>
      </div>
      <Link
        href="/mula"
        className="rounded-full bg-foreground px-8 py-3 text-lg font-medium text-background transition-colors hover:bg-neutral-700 dark:hover:bg-neutral-300"
      >
        Mula
      </Link>
    </main>
  );
}
