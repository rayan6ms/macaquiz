"use client";

import Link from "next/link";
import clsx from "clsx";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import PlayerAvatar from "../../components/profile/PlayerAvatar";
import type { PlayerAvatar as PlayerAvatarId } from "../../lib/identity/avatars";
import { useI18n } from "../../lib/i18n/provider";
import { getPlayerAvatarOption, PLAYER_AVATAR_OPTIONS } from "../../lib/identity/avatars";
import { localeFromProfileLanguage } from "../../lib/i18n/localeSync";
import { getStoredToken, setStoredNickname } from "../../lib/socket/client";
import Button from "../../components/ui/Button";
import Card from "../../components/ui/Card";

type ProfileResponse = {
  ok: boolean;
  profile: {
    playerId: string;
    kind: "guest" | "authenticated";
    profile: {
      displayName: string;
      avatar: string;
      language: string;
    };
    stats: {
      gamesPlayed: number;
      averageScore: number;
      correctAnswerRate: number;
      currentWinStreak: number;
      bestWinStreak: number;
      highestScore: number;
      wins: number;
    };
    user: { id: string; email: string; lastLoginAt: number | null } | null;
  };
};

type HistoryResponse = {
  ok: boolean;
  matches: Array<{
    id: string;
    quizTitle: string | null;
    roomCode: string;
    completedAt: number;
    rank: number;
    totalPlayers: number;
    score: number;
    correctCount: number;
    answeredCount: number;
    accuracy: number;
    winner: boolean;
  }>;
};

const LANGUAGES = ["en-US", "pt-BR", "es-ES"];

export default function ProfilePage() {
  const { setLocale } = useI18n();
  const searchParams = useSearchParams();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [profile, setProfile] = useState<ProfileResponse["profile"] | null>(null);
  const [matches, setMatches] = useState<HistoryResponse["matches"]>([]);

  const [displayName, setDisplayName] = useState("");
  const [avatar, setAvatar] = useState<PlayerAvatarId>(PLAYER_AVATAR_OPTIONS[0].id);
  const [language, setLanguage] = useState(LANGUAGES[0]);
  const welcomeMessage =
    searchParams?.get("welcome") === "account-created"
      ? "Account created. Finish your profile and pick an avatar."
      : null;
  const selectedAvatar = getPlayerAvatarOption(avatar);

  const requestHeaders = useMemo(
    () => ({
      "Content-Type": "application/json",
      "x-player-token": getStoredToken(),
    }),
    []
  );

  const load = useCallback(async () => {
    setLoading(true);
    setMessage(null);

    const [profileResponse, historyResponse] = await Promise.all([
      fetch("/api/player/profile", {
        method: "GET",
        headers: { "x-player-token": getStoredToken() },
        cache: "no-store",
      }),
      fetch("/api/player/history?limit=25", {
        method: "GET",
        headers: { "x-player-token": getStoredToken() },
        cache: "no-store",
      }),
    ]);

    if (!profileResponse.ok) {
      setLoading(false);
      setMessage("Unable to load profile.");
      return;
    }

    const profilePayload = (await profileResponse.json()) as ProfileResponse;
    const historyPayload = historyResponse.ok
      ? ((await historyResponse.json()) as HistoryResponse)
      : { ok: false, matches: [] };

    setProfile(profilePayload.profile);
    setDisplayName(profilePayload.profile.profile.displayName);
    setAvatar(getPlayerAvatarOption(profilePayload.profile.profile.avatar).id);
    setLanguage(profilePayload.profile.profile.language);
    setLocale(localeFromProfileLanguage(profilePayload.profile.profile.language), {
      persistProfile: false,
    });
    setMatches(historyPayload.matches ?? []);

    setLoading(false);
  }, [setLocale]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void load();
    }, 0);
    return () => clearTimeout(timer);
  }, [load]);

  async function saveProfile() {
    setSaving(true);
    setMessage(null);

    const response = await fetch("/api/player/profile", {
      method: "PUT",
      headers: requestHeaders,
      body: JSON.stringify({ displayName, avatar, language }),
    });

    const payload = (await response.json()) as ProfileResponse | { ok: false; error?: string };

    setSaving(false);

    if (!response.ok || !payload.ok) {
      setMessage(payload && "error" in payload ? payload.error ?? "Update failed." : "Update failed.");
      return;
    }

    setProfile(payload.profile);
    setDisplayName(payload.profile.profile.displayName);
    setAvatar(getPlayerAvatarOption(payload.profile.profile.avatar).id);
    setLanguage(payload.profile.profile.language);
    setStoredNickname(payload.profile.profile.displayName);
    setLocale(localeFromProfileLanguage(payload.profile.profile.language), {
      persistProfile: false,
    });
    setMessage("Profile updated.");
  }

  return (
    <main className="min-h-screen bg-[radial-gradient(circle_at_top,_#e0f2fe,_#fef3c7,_#fecaca)] px-6 py-12 text-slate-900">
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-6">
        <div className="flex items-center justify-between">
          <Link href="/" className="text-sm font-semibold text-slate-500 hover:text-slate-900">
            Back home
          </Link>
          <Link href="/account" className="text-sm font-semibold text-sky-600 hover:text-sky-800">
            Account
          </Link>
        </div>

        <Card className="p-8">
          <p className="text-xs font-semibold uppercase tracking-[0.3em] text-sky-500">Profile</p>
          <h1 className="mt-4 text-title font-display text-slate-900">Identity and preferences</h1>
          <p className="mt-2 text-body text-slate-600">
            Update display name, avatar, and language. Stats and match history are persisted per identity.
          </p>
          {welcomeMessage ? (
            <div className="mt-6 rounded-3xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-900">
              {welcomeMessage}
            </div>
          ) : null}

          {loading ? (
            <p className="mt-6 text-sm text-slate-600">Loading...</p>
          ) : null}

          {profile ? (
            <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_18rem]">
              <div className="grid gap-5">
                <label className="grid gap-2 text-sm font-semibold text-slate-700">
                  Display name
                  <input
                    value={displayName}
                    onChange={(event) => setDisplayName(event.target.value)}
                    className="rounded-2xl border border-slate-200 bg-white px-4 py-3 text-base text-slate-900 shadow-sm outline-none transition focus:border-slate-400"
                  />
                </label>

                <div className="grid gap-2 text-sm font-semibold text-slate-700">
                  <span>Avatar</span>
                  <div
                    role="radiogroup"
                    aria-label="Avatar"
                    className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3"
                  >
                    {PLAYER_AVATAR_OPTIONS.map((option) => {
                      const selected = option.id === avatar;
                      return (
                        <button
                          key={option.id}
                          type="button"
                          role="radio"
                          aria-checked={selected}
                          aria-label={option.id}
                          onClick={() => setAvatar(option.id)}
                          className={clsx(
                            "flex items-center gap-3 rounded-3xl border px-4 py-3 text-left transition",
                            selected
                              ? "border-slate-900 bg-slate-900 text-white shadow-lg shadow-slate-900/15"
                              : "border-slate-200 bg-white text-slate-900 shadow-sm hover:border-slate-300"
                          )}
                        >
                          <PlayerAvatar avatar={option.id} name={option.label} size="md" />
                          <div className="min-w-0">
                            <div className="text-sm font-semibold">{option.label}</div>
                            <div
                              className={clsx(
                                "text-xs",
                                selected ? "text-slate-200" : "text-slate-500"
                              )}
                            >
                              {option.description}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <label className="grid gap-2 text-sm font-semibold text-slate-700">
                  Language
                  <select
                    value={language}
                    onChange={(event) => setLanguage(event.target.value)}
                    className="rounded-2xl border border-slate-200 bg-white px-4 py-3 text-base text-slate-900 shadow-sm outline-none transition focus:border-slate-400"
                  >
                    {LANGUAGES.map((value) => (
                      <option key={value} value={value}>
                        {value}
                      </option>
                    ))}
                  </select>
                </label>

                <Button onClick={saveProfile} disabled={saving || loading}>
                  {saving ? "Saving..." : "Save profile"}
                </Button>
              </div>

              <div className="grid gap-4">
                <div className="rounded-[28px] border border-slate-200 bg-[radial-gradient(circle_at_top,_#fff,_#f8fafc,_#e2e8f0)] p-5 shadow-sm">
                  <div className="flex items-center gap-4">
                    <PlayerAvatar
                      avatar={avatar}
                      name={displayName || profile.profile.displayName}
                      size="xl"
                    />
                    <div className="min-w-0">
                      <p className="text-xs font-semibold uppercase tracking-[0.25em] text-slate-500">
                        {selectedAvatar.label}
                      </p>
                      <h2 className="mt-1 truncate text-2xl font-semibold text-slate-900">
                        {displayName || profile.profile.displayName}
                      </h2>
                      <p className="mt-1 text-sm text-slate-600">
                        {profile.user?.email ?? "Guest profile"}
                      </p>
                    </div>
                  </div>
                  <p className="mt-4 text-sm text-slate-600">{selectedAvatar.description}</p>
                </div>

                <div className="grid gap-1 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-700">
                  <div>Identity type: {profile.kind}</div>
                  <div>Email: {profile.user?.email ?? "Guest"}</div>
                  <div>Games played: {profile.stats.gamesPlayed}</div>
                  <div>Average score: {profile.stats.averageScore}</div>
                  <div>Accuracy: {(profile.stats.correctAnswerRate * 100).toFixed(1)}%</div>
                  <div>Wins: {profile.stats.wins}</div>
                  <div>Best win streak: {profile.stats.bestWinStreak}</div>
                </div>
              </div>
            </div>
          ) : null}

          {message ? (
            <div className="mt-4 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-700">
              {message}
            </div>
          ) : null}
        </Card>

        <Card className="p-8">
          <h2 className="text-xl font-semibold text-slate-900">Recent matches</h2>
          {matches.length === 0 ? (
            <p className="mt-3 text-sm text-slate-600">No completed matches yet.</p>
          ) : (
            <div className="mt-4 overflow-x-auto">
              <table className="min-w-full text-left text-sm text-slate-700">
                <thead className="text-xs uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="px-3 py-2">Quiz</th>
                    <th className="px-3 py-2">Score</th>
                    <th className="px-3 py-2">Rank</th>
                    <th className="px-3 py-2">Accuracy</th>
                    <th className="px-3 py-2">When</th>
                  </tr>
                </thead>
                <tbody>
                  {matches.map((match) => (
                    <tr key={match.id} className="border-t border-slate-100">
                      <td className="px-3 py-2">{match.quizTitle ?? `Room ${match.roomCode}`}</td>
                      <td className="px-3 py-2">{match.score}</td>
                      <td className="px-3 py-2">
                        {match.rank}/{match.totalPlayers}
                      </td>
                      <td className="px-3 py-2">{(match.accuracy * 100).toFixed(0)}%</td>
                      <td className="px-3 py-2">{new Date(match.completedAt).toLocaleString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>
    </main>
  );
}
