"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import PlayerAvatar from "../../components/profile/PlayerAvatar";
import { useI18n } from "../../lib/i18n/provider";
import { localeFromProfileLanguage } from "../../lib/i18n/localeSync";
import { getStoredToken, setStoredNickname } from "../../lib/socket/client";
import Button from "../../components/ui/Button";
import Card from "../../components/ui/Card";

type SessionPayload = {
  authenticated: boolean;
  session: {
    playerId: string;
    user: { id: string; email: string; lastLoginAt: number | null } | null;
    profile: { displayName: string; avatar: string; language: string };
    stats: {
      gamesPlayed: number;
      averageScore: number;
      correctAnswerRate: number;
      currentWinStreak: number;
      bestWinStreak: number;
    };
  } | null;
};

export default function AccountPage() {
  const router = useRouter();
  const { setLocale } = useI18n();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [mode, setMode] = useState<"register" | "login">("register");
  const [loading, setLoading] = useState(false);
  const [checkingSession, setCheckingSession] = useState(true);
  const [message, setMessage] = useState<string | null>(null);
  const [session, setSession] = useState<SessionPayload["session"]>(null);
  const isRegister = mode === "register";
  const trimmedEmail = email.trim();
  const trimmedDisplayName = displayName.trim();
  const passwordValidationMessage =
    isRegister && password && (password.length < 8 || password.length > 128)
      ? "Password must be between 8 and 128 characters."
      : null;

  const loadSession = useCallback(async () => {
    try {
      const response = await fetch("/api/player/session", { cache: "no-store" });
      const payload = (await response.json()) as SessionPayload;
      setSession(payload.session ?? null);
      const language = payload.session?.profile.language;
      if (language) {
        setLocale(localeFromProfileLanguage(language), { persistProfile: false });
      }
    } finally {
      setCheckingSession(false);
    }
  }, [setLocale]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadSession();
    }, 0);
    return () => clearTimeout(timer);
  }, [loadSession]);

  const title = useMemo(() => (mode === "register" ? "Create account" : "Sign in"), [mode]);

  async function submitAuth() {
    if (passwordValidationMessage) {
      setMessage(passwordValidationMessage);
      return;
    }

    setLoading(true);
    setMessage(null);

    const response = await fetch("/api/player/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mode,
        email: trimmedEmail,
        password,
        displayName: trimmedDisplayName,
        playerToken: getStoredToken(),
      }),
    });

    const payload = (await response.json()) as
      | ({ ok: true } & SessionPayload)
      | { ok: false; error?: string };

    setLoading(false);

    if (!response.ok || !payload.ok) {
      setMessage(payload && "error" in payload ? payload.error ?? "Request failed." : "Request failed.");
      return;
    }

    if (payload.session?.profile?.displayName) {
      setStoredNickname(payload.session.profile.displayName);
    }

    setSession(payload.session ?? null);
    if (payload.session?.profile?.language) {
      setLocale(localeFromProfileLanguage(payload.session.profile.language), {
        persistProfile: false,
      });
    }
    router.push(mode === "register" ? "/profile?welcome=account-created" : "/profile");
  }

  async function signOut() {
    setLoading(true);
    setMessage(null);
    await fetch("/api/player/session", { method: "DELETE" });
    setLoading(false);
    setSession(null);
    setMessage("Signed out.");
  }

  return (
    <main className="min-h-screen bg-[radial-gradient(circle_at_top,_#fff7ed,_#dbeafe,_#fde68a)] px-6 py-12 text-slate-900">
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
        <div className="flex items-center justify-between">
          <Link href="/" className="text-sm font-semibold text-slate-500 hover:text-slate-900">
            Back home
          </Link>
          <Link href="/profile" className="text-sm font-semibold text-sky-600 hover:text-sky-800">
            Open profile
          </Link>
        </div>

        <Card className="p-8">
          <p className="text-xs font-semibold uppercase tracking-[0.3em] text-sky-500">Player account</p>
          <h1 className="mt-4 text-title font-display text-slate-900">
            {session ? "You are signed in" : title}
          </h1>
          <p className="mt-2 text-body text-slate-600">
            {session
              ? "Your account is ready. Continue in your profile, or sign out if you want to switch identities."
              : "Accounts keep your profile and match history tied to a persistent identity."}
          </p>

          {checkingSession ? (
            <p className="mt-6 text-sm text-slate-600">Loading...</p>
          ) : session ? (
            <div className="mt-6 grid gap-4">
              <div className="flex items-center gap-4 rounded-[28px] border border-slate-200 bg-[radial-gradient(circle_at_top,_#fff,_#f8fafc,_#e2e8f0)] p-5 shadow-sm">
                <PlayerAvatar
                  avatar={session.profile.avatar}
                  name={session.profile.displayName}
                  size="lg"
                />
                <div className="min-w-0">
                  <p className="truncate text-lg font-semibold text-slate-900">
                    {session.profile.displayName}
                  </p>
                  <p className="truncate text-sm text-slate-600">
                    {session.user?.email ?? "Guest session"}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap gap-3">
                <Button onClick={() => router.push("/profile")}>Open profile</Button>
                <Button variant="secondary" onClick={signOut} disabled={loading}>
                  Sign out
                </Button>
              </div>
            </div>
          ) : (
            <>
              <div className="mt-6 flex gap-2">
                <Button
                  variant={mode === "register" ? "primary" : "secondary"}
                  onClick={() => setMode("register")}
                >
                  Register
                </Button>
                <Button
                  variant={mode === "login" ? "primary" : "secondary"}
                  onClick={() => setMode("login")}
                >
                  Sign in
                </Button>
              </div>

              <div className="mt-6 grid gap-4">
                <label className="grid gap-2 text-sm font-semibold text-slate-700">
                  Email
                  <input
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    placeholder="you@example.com"
                    className="rounded-2xl border border-slate-200 bg-white px-4 py-3 text-base text-slate-900 shadow-sm outline-none transition focus:border-slate-400"
                  />
                </label>
                <label className="grid gap-2 text-sm font-semibold text-slate-700">
                  Password
                  <input
                    type="password"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    placeholder="Minimum 8 characters"
                    minLength={isRegister ? 8 : undefined}
                    maxLength={128}
                    aria-invalid={passwordValidationMessage ? true : undefined}
                    className="rounded-2xl border border-slate-200 bg-white px-4 py-3 text-base text-slate-900 shadow-sm outline-none transition focus:border-slate-400"
                  />
                </label>
                {isRegister ? (
                  <p
                    className={passwordValidationMessage ? "text-sm text-rose-600" : "text-sm text-slate-500"}
                  >
                    Use 8 to 128 characters.
                  </p>
                ) : null}
                {mode === "register" ? (
                  <label className="grid gap-2 text-sm font-semibold text-slate-700">
                    Display name
                    <input
                      value={displayName}
                      onChange={(event) => setDisplayName(event.target.value)}
                      placeholder="How you appear in the game"
                      className="rounded-2xl border border-slate-200 bg-white px-4 py-3 text-base text-slate-900 shadow-sm outline-none transition focus:border-slate-400"
                    />
                  </label>
                ) : null}

                <Button
                  onClick={submitAuth}
                  disabled={loading || !trimmedEmail || !password || Boolean(passwordValidationMessage)}
                >
                  {loading ? "Please wait..." : mode === "register" ? "Create account" : "Sign in"}
                </Button>
              </div>
            </>
          )}

          {message ? (
            <div className="mt-4 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-700">
              {message}
            </div>
          ) : null}
        </Card>
      </div>
    </main>
  );
}
