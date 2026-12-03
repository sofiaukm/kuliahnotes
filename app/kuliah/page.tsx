import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import KeluarButton from "./keluar-button";

export default async function Kuliah() {
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/mula");
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select("nickname")
    .eq("id", user.id)
    .maybeSingle();

  const nickname = profile?.nickname?.trim();
  if (!nickname) {
    redirect("/mula");
  }

  const { data: lectures } = await supabase
    .from("lectures")
    .select("id, title, course_code, created_at, slides(count)")
    .eq("user_id", user.id)
    .order("created_at", { ascending: false });

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-2xl flex-col gap-10 p-8 sm:p-12">
      <header className="flex items-center justify-between">
        <h1 className="text-3xl font-bold tracking-tight">Hai, {nickname}</h1>
        <KeluarButton />
      </header>

      <section className="flex flex-col gap-4">
        <div className="flex items-center justify-between">
          <h2 className="text-xl font-semibold">Kuliah saya</h2>
          <Link
            href="/kuliah/baru"
            className="rounded-full bg-foreground px-5 py-2 text-sm font-medium text-background transition-colors hover:bg-neutral-700 dark:hover:bg-neutral-300"
          >
            Tambah kuliah
          </Link>
        </div>

        {lectures && lectures.length > 0 ? (
          <ul className="flex flex-col gap-4">
            {lectures.map((lecture) => (
              <li key={lecture.id}>
                <Link
                  href={`/kuliah/${lecture.id}`}
                  className="block rounded-2xl border border-black/[.08] p-6 transition-colors hover:bg-neutral-50 dark:border-white/[.145] dark:hover:bg-neutral-900"
                >
                  <p className="text-lg font-semibold">
                    {lecture.title}
                  </p>
                  <p className="mt-1 text-sm text-neutral-600 dark:text-neutral-400">
                    {lecture.course_code
                      ? `${lecture.course_code} · `
                      : ""}
                    {lecture.slides[0]?.count ?? 0} slaid ·{" "}
                    {new Date(lecture.created_at).toLocaleDateString("ms-MY", {
                      day: "numeric",
                      month: "long",
                      year: "numeric",
                    })}
                  </p>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <div className="rounded-2xl border border-black/[.08] p-8 text-center text-neutral-500 dark:border-white/[.145] dark:text-neutral-400">
            Belum ada kuliah lagi.
          </div>
        )}
      </section>
    </main>
  );
}
