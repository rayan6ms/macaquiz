"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "../../../lib/i18n/provider";

export default function LegacyCreateRedirect() {
  const router = useRouter();
  const { t } = useI18n();

  useEffect(() => {
    router.replace("/create");
  }, [router]);

  return (
    <main id="main-content" className="min-h-screen bg-slate-950 text-white">
      <div className="mx-auto flex min-h-screen max-w-2xl items-center justify-center px-6">
        {t("common.loading")}
      </div>
    </main>
  );
}
