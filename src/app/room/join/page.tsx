"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

export default function LegacyJoinRedirect() {
  const router = useRouter();

  useEffect(() => {
    router.replace("/join");
  }, [router]);

  return (
    <main className="min-h-screen bg-slate-950 text-white">
      <div className="mx-auto flex min-h-screen max-w-2xl items-center justify-center px-6">
        Redirecionando...
      </div>
    </main>
  );
}
