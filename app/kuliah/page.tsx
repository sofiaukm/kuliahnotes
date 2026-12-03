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

  return (
    <main className="flex min-h-screen flex-col gap-10 p-8 sm:p-12">
      <header className="flex items-center justify-between">
        <h1 className="text-3xl font-bold tracking-tight">Hai, {nickname}</h1>
        <KeluarButton />
      </header>

      <section className="flex flex-col gap-4">
        <h2 className="text-xl font-semibold">Kuliah saya</h2>
        <div className="rounded-2xl border border-black/[.08] p-8 text-center text-neutral-500 dark:border-white/[.145] dark:text-neutral-400">
          Belum ada kuliah lagi.
        </div>
      </section>
    </main>
  );
}
