"use client";

import { useEffect } from "react";
import { useParams, useRouter } from "next/navigation";
import { useI18n } from "../../../../lib/i18n/provider";

export default function RoomPlayRedirect() {
  const params = useParams<{ code: string }>();
  const router = useRouter();
  const { t } = useI18n();
  const roomCode = (params?.code ?? "").toString().toUpperCase();

  useEffect(() => {
    if (!roomCode) return;
    router.replace(`/room/${roomCode}`);
  }, [roomCode, router]);

  return (
    <main id="main-content" className="min-h-screen bg-slate-950 text-white">
      <div className="mx-auto flex min-h-screen max-w-2xl items-center justify-center px-6">
        {t("common.loading")}
      </div>
    </main>
  );
}
