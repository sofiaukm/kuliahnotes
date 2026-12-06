"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

function logToServer(payload: unknown) {
  console.error("[profiles upsert]", payload);
  fetch("/api/log", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ source: "profiles upsert", payload }),
  }).catch(() => {});
}

export default function Start() {
  const router = useRouter();
  const [nickname, setNickname] = useState("");
  const [checking, setChecking] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorDetail, setErrorDetail] = useState<string | null>(null);

  useEffect(() => {
    const checkSession = async () => {
      const supabase = createClient();
      const {
        data: { session },
      } = await supabase.auth.getSession();

      if (session) {
        const { data, error: profileError } = await supabase
          .from("profiles")
          .select("nickname")
          .eq("id", session.user.id)
          .maybeSingle();

        if (profileError) {
          logToServer(profileError);
        }

        if (!profileError && data?.nickname?.trim()) {
          router.replace("/lectures");
          return;
        }
      }

      setChecking(false);
    };
    checkSession();
  }, [router]);

  async function handleContinue(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setErrorDetail(null);
    setLoading(true);
    try {
      const supabase = createClient();

      const {
        data: { session },
      } = await supabase.auth.getSession();

      let userId = session?.user.id;

      if (!userId) {
        const { data, error: signInError } =
          await supabase.auth.signInAnonymously();
        if (signInError) throw signInError;
        userId = data.user?.id;
      }

      if (!userId) throw new Error("Could not create a session.");

      const { error: profileError } = await supabase
        .from("profiles")
        .upsert({ id: userId, nickname: nickname.trim() });

      if (profileError) {
        logToServer(profileError);
        setError("Could not save your nickname. Please try again.");
        setErrorDetail(
          `${profileError.message} (code: ${profileError.code ?? "n/a"})`
        );
        return;
      }

      router.replace("/lectures");
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      console.error("[start]", detail);
      fetch("/api/log", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ source: "start submit", detail }),
      }).catch(() => {});
      setError("Something went wrong. Please try again.");
      setErrorDetail(detail);
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-8 p-8">
      <div className="flex flex-col items-center gap-2 text-center">
        <h1 className="text-3xl font-bold tracking-tight">KuliahNotes</h1>
        <p className="text-neutral-600 dark:text-neutral-400">
          What should we call you?
        </p>
      </div>

      {checking ? (
        <p className="text-neutral-500 dark:text-neutral-400">Loading...</p>
      ) : (
        <form
          onSubmit={handleContinue}
          className="flex w-full max-w-sm flex-col gap-4"
        >
          <label htmlFor="nickname" className="sr-only">
            Nickname
          </label>
          <input
            id="nickname"
            name="nickname"
            type="text"
            value={nickname}
            onChange={(e) => setNickname(e.target.value)}
            placeholder="Nickname"
            required
            maxLength={50}
            className="h-12 rounded-full border border-black/[.08] bg-transparent px-5 text-base outline-none transition-colors placeholder:text-neutral-400 focus:border-neutral-400 dark:border-white/[.145] dark:focus:border-neutral-400"
          />
          <button
            type="submit"
            disabled={loading}
            className="h-12 rounded-full bg-foreground px-8 text-lg font-medium text-background transition-colors hover:bg-neutral-700 disabled:opacity-50 dark:hover:bg-neutral-300"
          >
            {loading ? "Please wait..." : "Continue"}
          </button>
          {error && (
            <p role="alert" className="text-center text-sm text-red-500">
              {error}
            </p>
          )}
          {errorDetail && (
            <p className="text-center text-xs text-neutral-400">
              {errorDetail}
            </p>
          )}
        </form>
      )}
    </main>
  );
}
