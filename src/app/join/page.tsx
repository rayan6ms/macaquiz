"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import RoomCodeInput from "../../components/RoomCodeInput";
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
import PublicRoomBrowser from "../../components/PublicRoomBrowser";
import { useI18n } from "../../lib/i18n/provider";
import { useUiPreferences } from "../../lib/preferences/provider";

function normalizeCode(value: string) {
  return value.replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
}

export default function JoinPage() {
  const router = useRouter();
  const { pushToast } = useToast();
  const { t } = useI18n();
  const { playerTipsDismissed, dismissPlayerTips } = useUiPreferences();
  const [step, setStep] = useState<1 | 2>(1);
  const [code, setCode] = useState("");
  const [nickname, setNickname] = useState(() => getStoredNickname());
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const normalizedCode = useMemo(() => normalizeCode(code), [code]);
  const isValidCode = normalizedCode.length >= 4 && normalizedCode.length <= 6;
  const canJoin = isValidCode && nickname.trim().length > 0 && !loading;

  function handleOpenPublicRoom(roomCode: string) {
    const name = nickname.trim();
    if (name) {
      setStoredNickname(name);
    }
    setStoredRoomCode(roomCode);
    router.push(`/room/${roomCode}`);
  }

  function handleAdvance() {
    setError(null);
    if (!isValidCode) {
      const message = t("join.error.invalidCode");
      setError(message);
      pushToast(message, "error");
      return;
    }
    setStep(2);
  }

  async function handleJoin() {
    setError(null);
    if (!canJoin) return;
    const name = nickname.trim();
    setStoredNickname(name);
    setStoredRoomCode(normalizedCode);

    setLoading(true);
    try {
      const s = await connectSocket({ nickname: name, code: normalizedCode });
      s.emit("room:join", { code: normalizedCode, nickname: name }, (res: RoomAck) => {
        setLoading(false);
        if (!res.ok) {
          setError(res.error.message);
          pushToast(res.error.message, "error");
          return;
        }
        setStoredRoomCode(res.room.code);
        pushToast(t("join.success"), "success");
         
        console.log("join_room_success", { code: res.room.code });
        router.push(`/room/${res.room.code}`);
      });
    } catch (err) {
      setLoading(false);
      const message = err instanceof Error ? err.message : t("join.error.connectionFailed");
      setError(message);
      pushToast(message, "error");
    }
  }

  return (
    <main
      id="main-content"
      className="min-h-screen bg-[radial-gradient(circle_at_top,_#f8fafc,_#fee2e2,_#c7d2fe)] px-6 py-12 text-slate-900"
    >
      <div className="mx-auto flex max-w-6xl flex-col gap-8">
        <button
          type="button"
          onClick={() => router.push("/")}
          className="text-sm font-semibold text-slate-500 hover:text-slate-900"
        >
          {`← ${t("common.back")}`}
        </button>

        <div className="grid gap-8 xl:grid-cols-[minmax(0,24rem)_minmax(0,1fr)] xl:items-start">
          <div className="grid gap-6">
            {!playerTipsDismissed ? (
              <Card className="p-6">
                <h2 className="text-lg font-semibold text-slate-900">{t("join.onboarding.title")}</h2>
                <ul className="mt-3 grid gap-2 text-sm text-slate-700">
                  <li>• {t("join.onboarding.item1")}</li>
                  <li>• {t("join.onboarding.item2")}</li>
                  <li>• {t("join.onboarding.item3")}</li>
                </ul>
                <Button
                  variant="secondary"
                  size="sm"
                  className="mt-4"
                  onClick={dismissPlayerTips}
                >
                  {t("join.onboarding.dismiss")}
                </Button>
              </Card>
            ) : null}

            <Card className="p-6 sm:p-8">
              <p className="text-xs font-semibold uppercase tracking-[0.3em] text-sky-500">
                {t("join.badge")}
              </p>
              <h1 className="mt-4 text-title font-display text-slate-900">
                {t("join.title")}
              </h1>
              <p className="mt-2 text-body text-slate-600">
                {step === 1
                  ? t("join.subtitle.step1")
                  : t("join.subtitle.step2")}
              </p>

              <div className="mt-8 grid gap-4">
                <RoomCodeInput
                  value={normalizedCode}
                  onChange={(value) => setCode(normalizeCode(value))}
                  length={6}
                  autoFocus
                />

                {step === 2 ? (
                  <label className="grid gap-2 text-sm font-semibold text-slate-700">
                    {t("join.nickname")}
                    <input
                      value={nickname}
                      onChange={(event) => setNickname(event.target.value)}
                      placeholder={t("join.nickname.placeholder")}
                      className="w-full rounded-2xl border border-slate-200 bg-white px-4 py-3 text-base text-slate-900 shadow-sm outline-none transition focus:border-slate-400"
                    />
                  </label>
                ) : null}

                {error ? (
                  <div
                    className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700"
                    role="alert"
                  >
                    {error}
                  </div>
                ) : null}

                <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
                  {step === 2 ? (
                    <Button variant="secondary" onClick={() => setStep(1)} className="w-full sm:w-auto">
                      {t("join.changeCode")}
                    </Button>
                  ) : null}
                  {step === 1 ? (
                    <Button onClick={handleAdvance} className="w-full sm:flex-1">
                      {t("common.continue")}
                    </Button>
                  ) : (
                    <Button onClick={handleJoin} disabled={!canJoin} className="w-full sm:flex-1">
                      {loading ? t("join.joining") : t("common.join")}
                    </Button>
                  )}
                </div>
              </div>
            </Card>
          </div>

          <PublicRoomBrowser nickname={nickname} onOpenRoom={handleOpenPublicRoom} />
        </div>
      </div>
    </main>
  );
}
