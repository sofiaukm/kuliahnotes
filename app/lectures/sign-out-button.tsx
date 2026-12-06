"use client";

import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

export default function SignOutButton() {
  const router = useRouter();

  async function handleSignOut() {
    const supabase = createClient();
    await supabase.auth.signOut();
    router.replace("/");
    router.refresh();
  }

  return (
    <button
      type="button"
      onClick={handleSignOut}
      className="rounded-full border border-black/[.08] px-5 py-2 text-sm font-medium transition-colors hover:bg-neutral-100 dark:border-white/[.145] dark:hover:bg-neutral-800"
    >
      Sign out
    </button>
  );
}
