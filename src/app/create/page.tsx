"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useToast } from "../../components/ToastProvider";
import {
  connectSocket,
  getStoredNickname,
  setStoredNickname,
  setStoredRoomCode,
} from "../../lib/socket/client";
import type { RoomAck } from "../../lib/realtime/events";
import Button from "../../components/ui/Button";
import Card from "../../components/ui/Card";
import { useI18n } from "../../lib/i18n/provider";
import { useUiPreferences } from "../../lib/preferences/provider";

export default function CreatePage() {
  const router = useRouter();
  const { pushToast } = useToast();
  const { t } = useI18n();
  const { hostTipsDismissed, dismissHostTips } = useUiPreferences();
  const [nickname, setNickname] = useState(() => getStoredNickname());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleCreate() {
    setError(null);
    const name = nickname.trim();
    if (!name) {
      const message = t("create.error.nickname");
      setError(message);
      pushToast(message, "error");
      return;
    }
    setStoredNickname(name);

    setLoading(true);
    try {
      const s = await connectSocket({ nickname: name });
      s.emit("room:create", { nickname: name }, (res: RoomAck) => {
        setLoading(false);
        if (!res.ok) {
          setError(res.error.message);
          pushToast(res.error.message, "error");
          return;
        }
        setStoredRoomCode(res.room.code);
        pushToast(t("create.success"), "success");
        router.push(`/room/${res.room.code}?host=1`);
      });
    } catch (err) {
      setLoading(false);
      const message = err instanceof Error ? err.message : t("create.error.connectionFailed");
      setError(message);
      pushToast(message, "error");
    }
  }

  return (
    <main
      id="main-content"
      className="min-h-screen bg-[radial-gradient(circle_at_top,_#fff7ed,_#fbcfe8,_#c7d2fe)] px-6 py-12 text-slate-900"
    >
      <div className="mx-auto flex max-w-2xl flex-col gap-6">
        <button
          type="button"
          onClick={() => router.push("/")}
          className="text-sm font-semibold text-slate-500 hover:text-slate-900"
        >
          {`← ${t("common.back")}`}
        </button>

        {!hostTipsDismissed ? (
          <Card className="p-6">
            <h2 className="text-lg font-semibold text-slate-900">{t("create.onboarding.title")}</h2>
            <ul className="mt-3 grid gap-2 text-sm text-slate-700">
              <li>• {t("create.onboarding.item1")}</li>
              <li>• {t("create.onboarding.item2")}</li>
              <li>• {t("create.onboarding.item3")}</li>
            </ul>
            <Button variant="secondary" size="sm" className="mt-4" onClick={dismissHostTips}>
              {t("create.onboarding.dismiss")}
            </Button>
          </Card>
        ) : null}

        <Card className="p-8">
          <p className="text-xs font-semibold uppercase tracking-[0.3em] text-rose-500">
            {t("create.badge")}
          </p>
          <h1 className="mt-4 text-title font-display text-slate-900">
            {t("create.title")}
          </h1>
          <p className="mt-2 text-body text-slate-600">
            {t("create.subtitle")}
          </p>

          <div className="mt-8 grid gap-4">
            <label className="grid gap-2 text-sm font-semibold text-slate-700">
              {t("create.nickname")}
              <input
                value={nickname}
                onChange={(event) => setNickname(event.target.value)}
                placeholder={t("create.nickname.placeholder")}
                className="rounded-2xl border border-slate-200 bg-white px-4 py-3 text-base text-slate-900 shadow-sm outline-none transition focus:border-slate-400"
              />
            </label>

            {error ? (
              <div
                className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700"
                role="alert"
              >
                {error}
              </div>
            ) : null}

            <Button onClick={handleCreate} disabled={loading} className="w-full">
              {loading ? t("create.creating") : t("create.action")}
            </Button>
          </div>
        </Card>
      </div>
    </main>
  );
}
