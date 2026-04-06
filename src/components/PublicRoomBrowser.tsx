"use client";

import clsx from "clsx";
import { useEffect, useMemo, useState } from "react";
import type {
  PublicRoomSnapshot,
  PublicRoomsResponse,
  PublicRoomStatus,
} from "../lib/rooms/discovery";
import { useI18n } from "../lib/i18n/provider";
import Button from "./ui/Button";
import Card from "./ui/Card";

type PlayerRangeFilter = "any" | "small" | "medium" | "large";
type AnswerTimeFilter = "any" | "fast" | "standard" | "long";
type RoomSort = "recommended" | "most_players" | "fewest_players" | "newest";

type PublicRoomBrowserProps = {
  nickname: string;
  onOpenRoom: (code: string) => void;
};

function matchesPlayerRange(room: PublicRoomSnapshot, range: PlayerRangeFilter) {
  switch (range) {
    case "small":
      return room.playerCount <= 2;
    case "medium":
      return room.playerCount >= 3 && room.playerCount <= 5;
    case "large":
      return room.playerCount >= 6;
    default:
      return true;
  }
}

function matchesAnswerTime(room: PublicRoomSnapshot, filter: AnswerTimeFilter) {
  switch (filter) {
    case "fast":
      return room.questionDurationSec <= 15;
    case "standard":
      return room.questionDurationSec >= 16 && room.questionDurationSec <= 30;
    case "long":
      return room.questionDurationSec >= 31;
    default:
      return true;
  }
}

function sortRooms(rooms: PublicRoomSnapshot[], sort: RoomSort) {
  const next = [...rooms];

  if (sort === "most_players") {
    next.sort((a, b) => b.playerCount - a.playerCount || b.connectedPlayerCount - a.connectedPlayerCount);
    return next;
  }

  if (sort === "fewest_players") {
    next.sort((a, b) => a.playerCount - b.playerCount || a.createdAt - b.createdAt);
    return next;
  }

  if (sort === "newest") {
    next.sort((a, b) => b.createdAt - a.createdAt);
    return next;
  }

  return next;
}

export default function PublicRoomBrowser({
  nickname,
  onOpenRoom,
}: PublicRoomBrowserProps) {
  const { t, locale } = useI18n();
  const [rooms, setRooms] = useState<PublicRoomSnapshot[]>([]);
  const [snapshotTakenAt, setSnapshotTakenAt] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<"all" | PublicRoomStatus>("all");
  const [topic, setTopic] = useState("all");
  const [playerRange, setPlayerRange] = useState<PlayerRangeFilter>("any");
  const [answerTime, setAnswerTime] = useState<AnswerTimeFilter>("any");
  const [sort, setSort] = useState<RoomSort>("recommended");

  async function loadRooms(loadErrorMessage: string, showRefreshing = false) {
    if (showRefreshing) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setError(null);

    try {
      const response = await fetch("/api/rooms/public", { cache: "no-store" });
      if (!response.ok) {
        throw new Error("failed");
      }

      const payload = (await response.json()) as PublicRoomsResponse;
      setRooms(payload.rooms);
      setSnapshotTakenAt(payload.snapshotTakenAt);
    } catch {
      setError(loadErrorMessage);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }

  useEffect(() => {
    void loadRooms(t("join.public.loadFailed"));
  }, [t]);

  const topicOptions = useMemo(() => {
    return Array.from(
      new Set(rooms.map((room) => room.quiz?.topic).filter((value): value is string => Boolean(value)))
    ).sort((a, b) => a.localeCompare(b));
  }, [rooms]);

  const filteredRooms = useMemo(() => {
    const normalizedSearch = search.trim().toLowerCase();

    const next = rooms.filter((room) => {
      if (status !== "all" && room.status !== status) return false;
      if (topic !== "all" && room.quiz?.topic !== topic) return false;
      if (!matchesPlayerRange(room, playerRange)) return false;
      if (!matchesAnswerTime(room, answerTime)) return false;

      if (!normalizedSearch) return true;

      const haystack = [
        room.name,
        room.hostName,
        room.code,
        room.quiz?.title ?? "",
        room.quiz?.topic ?? "",
      ]
        .join(" ")
        .toLowerCase();

      return haystack.includes(normalizedSearch);
    });

    return sortRooms(next, sort);
  }, [answerTime, playerRange, rooms, search, sort, status, topic]);

  const snapshotLabel = useMemo(() => {
    if (!snapshotTakenAt) return null;
    return new Intl.DateTimeFormat(locale === "pt" ? "pt-BR" : "en-US", {
      hour: "numeric",
      minute: "2-digit",
      second: "2-digit",
    }).format(snapshotTakenAt);
  }, [locale, snapshotTakenAt]);

  return (
    <Card className="p-6 sm:p-8">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.3em] text-emerald-600">
            {t("join.public.badge")}
          </p>
          <h2 className="mt-3 text-2xl font-display text-slate-900">
            {t("join.public.title")}
          </h2>
          <p className="mt-2 max-w-2xl text-sm text-slate-600">
            {t("join.public.subtitle")}
          </p>
        </div>

        <div className="flex flex-col items-start gap-2 sm:items-end">
          <span className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-500">
            {snapshotLabel
              ? t("join.public.snapshotAt", { time: snapshotLabel })
              : t("join.public.snapshotPending")}
          </span>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => void loadRooms(t("join.public.loadFailed"), true)}
            disabled={loading || refreshing}
          >
            {refreshing ? t("join.public.refreshing") : t("join.public.refresh")}
          </Button>
        </div>
      </div>

      <div className="mt-6 grid gap-3 lg:grid-cols-5">
        <label className="grid gap-2 text-sm font-semibold text-slate-700 lg:col-span-2">
          {t("join.public.filters.search")}
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={t("join.public.filters.searchPlaceholder")}
            className="w-full rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-900 shadow-sm outline-none transition focus:border-slate-400"
          />
        </label>

        <label className="grid gap-2 text-sm font-semibold text-slate-700">
          {t("join.public.filters.status")}
          <select
            value={status}
            onChange={(event) => setStatus(event.target.value as "all" | PublicRoomStatus)}
            className="w-full rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-900 shadow-sm outline-none transition focus:border-slate-400"
          >
            <option value="all">{t("join.public.filters.status.all")}</option>
            <option value="waiting">{t("join.public.filters.status.waiting")}</option>
            <option value="in_game">{t("join.public.filters.status.in_game")}</option>
            <option value="finished">{t("join.public.filters.status.finished")}</option>
          </select>
        </label>

        <label className="grid gap-2 text-sm font-semibold text-slate-700">
          {t("join.public.filters.topic")}
          <select
            value={topic}
            onChange={(event) => setTopic(event.target.value)}
            className="w-full rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-900 shadow-sm outline-none transition focus:border-slate-400"
          >
            <option value="all">{t("join.public.filters.topic.all")}</option>
            {topicOptions.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
        </label>

        <label className="grid gap-2 text-sm font-semibold text-slate-700">
          {t("join.public.filters.sort")}
          <select
            value={sort}
            onChange={(event) => setSort(event.target.value as RoomSort)}
            className="w-full rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-900 shadow-sm outline-none transition focus:border-slate-400"
          >
            <option value="recommended">{t("join.public.filters.sort.recommended")}</option>
            <option value="most_players">{t("join.public.filters.sort.most_players")}</option>
            <option value="fewest_players">{t("join.public.filters.sort.fewest_players")}</option>
            <option value="newest">{t("join.public.filters.sort.newest")}</option>
          </select>
        </label>
      </div>

      <div className="mt-3 grid gap-3 md:grid-cols-2">
        <label className="grid gap-2 text-sm font-semibold text-slate-700">
          {t("join.public.filters.players")}
          <select
            value={playerRange}
            onChange={(event) => setPlayerRange(event.target.value as PlayerRangeFilter)}
            className="w-full rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-900 shadow-sm outline-none transition focus:border-slate-400"
          >
            <option value="any">{t("join.public.filters.players.any")}</option>
            <option value="small">{t("join.public.filters.players.small")}</option>
            <option value="medium">{t("join.public.filters.players.medium")}</option>
            <option value="large">{t("join.public.filters.players.large")}</option>
          </select>
        </label>

        <label className="grid gap-2 text-sm font-semibold text-slate-700">
          {t("join.public.filters.answerTime")}
          <select
            value={answerTime}
            onChange={(event) => setAnswerTime(event.target.value as AnswerTimeFilter)}
            className="w-full rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-900 shadow-sm outline-none transition focus:border-slate-400"
          >
            <option value="any">{t("join.public.filters.answerTime.any")}</option>
            <option value="fast">{t("join.public.filters.answerTime.fast")}</option>
            <option value="standard">{t("join.public.filters.answerTime.standard")}</option>
            <option value="long">{t("join.public.filters.answerTime.long")}</option>
          </select>
        </label>
      </div>

      <div className="mt-4 flex flex-col gap-2 text-sm text-slate-600 sm:flex-row sm:items-center sm:justify-between">
        <p>
          {t("join.public.results", {
            count: filteredRooms.length,
            total: rooms.length,
          })}
        </p>
        {!nickname.trim() ? (
          <p className="text-slate-500">{t("join.public.nicknameHint")}</p>
        ) : null}
      </div>

      {error ? (
        <div
          className="mt-6 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700"
          role="alert"
        >
          {error}
        </div>
      ) : null}

      {loading ? (
        <div className="mt-6 rounded-3xl border border-dashed border-slate-200 bg-slate-50 px-6 py-12 text-center text-sm font-semibold text-slate-500">
          {t("join.public.loading")}
        </div>
      ) : filteredRooms.length === 0 ? (
        <div className="mt-6 rounded-3xl border border-dashed border-slate-200 bg-slate-50 px-6 py-12 text-center">
          <h3 className="text-lg font-semibold text-slate-900">{t("join.public.empty.title")}</h3>
          <p className="mt-2 text-sm text-slate-600">{t("join.public.empty.body")}</p>
        </div>
      ) : (
        <div className="mt-6 grid gap-4">
          {filteredRooms.map((room) => {
            const phaseLabel = t(`room.phase.${room.phase}`);
            const statusLabel = t(`join.public.status.${room.status}`);
            const progressLabel =
              room.status === "waiting"
                ? t("join.public.card.progress.waiting")
                : room.questionCount > 0
                  ? t("join.public.card.progress.questions", {
                      current: Math.min(room.currentQuestionIndex + 1, room.questionCount),
                      total: room.questionCount,
                    })
                  : t("join.public.card.progress.noQuiz");

            return (
              <article
                key={room.code}
                className="rounded-[28px] border border-slate-200/80 bg-white px-5 py-5 shadow-sm transition hover:border-slate-300 hover:shadow-md"
              >
                <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={clsx(
                          "rounded-full px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.25em]",
                          room.status === "waiting" && "bg-emerald-100 text-emerald-800",
                          room.status === "in_game" && "bg-amber-100 text-amber-800",
                          room.status === "finished" && "bg-slate-200 text-slate-700"
                        )}
                      >
                        {statusLabel}
                      </span>
                      <span className="rounded-full bg-slate-100 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.25em] text-slate-600">
                        {phaseLabel}
                      </span>
                      <span className="rounded-full bg-sky-100 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.25em] text-sky-700">
                        {room.code}
                      </span>
                      {room.hostApprovalRequired ? (
                        <span className="rounded-full bg-rose-100 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.2em] text-rose-700">
                          {t("join.public.card.approval")}
                        </span>
                      ) : null}
                    </div>

                    <h3 className="mt-4 text-xl font-display text-slate-900">{room.name}</h3>
                    <p className="mt-1 text-sm text-slate-600">
                      {t("join.public.card.hostLine", {
                        host: room.hostName,
                        hostStatus: room.hostConnected
                          ? t("join.public.card.hostOnline")
                          : t("join.public.card.hostOffline"),
                      })}
                    </p>

                    <div className="mt-4 flex flex-wrap gap-2 text-sm text-slate-700">
                      <span className="rounded-full bg-slate-100 px-3 py-2 font-semibold">
                        {t("join.public.card.players", {
                          count: room.playerCount,
                          connected: room.connectedPlayerCount,
                        })}
                      </span>
                      <span className="rounded-full bg-slate-100 px-3 py-2 font-semibold">
                        {t("join.public.card.answerTime", { seconds: room.questionDurationSec })}
                      </span>
                      <span className="rounded-full bg-slate-100 px-3 py-2 font-semibold">
                        {t(`room.settings.lateJoin.${room.lateJoinPolicy}`)}
                      </span>
                      {room.spectatorCount > 0 ? (
                        <span className="rounded-full bg-slate-100 px-3 py-2 font-semibold">
                          {t("join.public.card.spectators", { count: room.spectatorCount })}
                        </span>
                      ) : null}
                    </div>

                    <div className="mt-4 rounded-3xl border border-slate-200 bg-slate-50 px-4 py-4">
                      <p className="text-xs font-semibold uppercase tracking-[0.25em] text-slate-500">
                        {t("join.public.card.quizLabel")}
                      </p>
                      {room.quiz ? (
                        <>
                          {room.quiz.topic ? (
                            <p className="mt-2 text-sm font-semibold text-emerald-700">
                              {room.quiz.topic}
                            </p>
                          ) : null}
                          <h4 className="mt-1 text-lg font-semibold text-slate-900">
                            {room.quiz.title}
                          </h4>
                          <p className="mt-2 text-sm text-slate-600">
                            {progressLabel}
                          </p>
                        </>
                      ) : (
                        <>
                          <h4 className="mt-2 text-lg font-semibold text-slate-900">
                            {t("join.public.card.noQuiz")}
                          </h4>
                          <p className="mt-2 text-sm text-slate-600">{progressLabel}</p>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="flex w-full flex-col gap-3 lg:w-auto lg:min-w-48">
                    <Button type="button" onClick={() => onOpenRoom(room.code)} className="w-full">
                      {t("join.public.card.open")}
                    </Button>
                    <p className="text-xs text-slate-500">
                      {t("join.public.card.openHint")}
                    </p>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </Card>
  );
}
