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

const ROOM_CREATE_TIMEOUT_MS = 5_000;
const ROOM_CREATE_MAX_ATTEMPTS = 2;
const ROOM_CREATE_TIMEOUT_ERROR = "ROOM_CREATE_TIMEOUT";

function createRequestId() {
  if (typeof window !== "undefined" && window.crypto?.randomUUID) {
    return window.crypto.randomUUID();
  }
  return `room-create-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

type ConnectedSocket = Awaited<ReturnType<typeof connectSocket>>;

function emitCreateRoom(
  socket: ConnectedSocket,
  nickname: string,
  requestId: string
) {
  return new Promise<{ code: string } | RoomAck>((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      settled = true;
      clearTimeout(timeoutId);
      socket.off("room:created", handleCreated);
    };
    const handleCreated = (payload: { code: string }) => {
      if (settled || !payload.code) return;
      cleanup();
      resolve({ code: payload.code });
    };
    const timeoutId = window.setTimeout(() => {
      if (settled) return;
      cleanup();
      reject(new Error(ROOM_CREATE_TIMEOUT_ERROR));
    }, ROOM_CREATE_TIMEOUT_MS);

    socket.on("room:created", handleCreated);
    socket.emit("room:create", { nickname, requestId }, (res: RoomAck) => {
      if (settled) return;
      cleanup();
      resolve(res);
    });
  });
}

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
      const requestId = createRequestId();

      for (let attempt = 0; attempt < ROOM_CREATE_MAX_ATTEMPTS; attempt += 1) {
        const socket = await connectSocket({ nickname: name });

        try {
          const result = await emitCreateRoom(socket, name, requestId);
          const roomCode = "code" in result ? result.code : result.ok ? result.room.code : null;

          if (!roomCode) {
            if ("ok" in result && !result.ok) {
              setError(result.error.message);
              pushToast(result.error.message, "error");
              return;
            }
            break;
          }

          setStoredRoomCode(roomCode);
          pushToast(t("create.success"), "success");
          router.push(`/room/${roomCode}?host=1`);
          return;
        } catch (err) {
          const isTimeout =
            err instanceof Error && err.message === ROOM_CREATE_TIMEOUT_ERROR;
          if (isTimeout && attempt + 1 < ROOM_CREATE_MAX_ATTEMPTS) {
            continue;
          }
          throw err;
        }
      }

      throw new Error(ROOM_CREATE_TIMEOUT_ERROR);
    } catch (err) {
      const message =
        err instanceof Error && err.message !== ROOM_CREATE_TIMEOUT_ERROR
          ? err.message
          : t("create.error.connectionFailed");
      setError(message);
      pushToast(message, "error");
    } finally {
      setLoading(false);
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
