import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import SignOutButton from "./sign-out-button";

export default async function Lectures() {
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/start");
  }

  const { data: profileRow } = await supabase
    .from("profiles")
    .select("nickname")
    .eq("id", user.id)
    .maybeSingle();

  const nickname = profileRow?.nickname?.trim();
  if (!nickname) {
    redirect("/start");
  }

  const { data: lectures } = await supabase
    .from("lectures")
    .select("id, title, course_code, created_at, slides(count)")
    .eq("user_id", user.id)
    .order("created_at", { ascending: false });

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-2xl flex-col gap-10 p-6 sm:p-12">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="break-words text-2xl font-bold tracking-tight sm:text-3xl">
          Hi, {nickname}
        </h1>
        <SignOutButton />
      </header>

      <section className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-xl font-semibold">My lectures</h2>
          <Link
            href="/lectures/new"
            className="min-h-11 rounded-full bg-foreground px-5 py-2.5 text-sm font-medium text-background transition-colors hover:bg-neutral-700 dark:hover:bg-neutral-300"
          >
            Add lecture
          </Link>
        </div>

        {lectures && lectures.length > 0 ? (
          <ul className="flex flex-col gap-4">
            {lectures.map((lecture) => (
              <li key={lecture.id}>
                <Link
                  href={`/lectures/${lecture.id}`}
                  className="block rounded-2xl border border-black/[.08] p-6 transition-colors hover:bg-neutral-50 dark:border-white/[.145] dark:hover:bg-neutral-900"
                >
                  <p className="text-lg font-semibold">
                    {lecture.title}
                  </p>
                  <p className="mt-1 text-sm text-neutral-600 dark:text-neutral-400">
                    {lecture.course_code ? `${lecture.course_code} · ` : ""}
                    {lecture.slides[0]?.count ?? 0} slides ·{" "}
                    {new Date(lecture.created_at).toLocaleDateString("en-GB", {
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
            No lectures yet.
          </div>
        )}
      </section>
    </main>
  );
}
