"use client";

import {
  type KeyboardEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import Image from "next/image";
import { useParams, useRouter } from "next/navigation";
import clsx from "clsx";
import { QRCodeSVG } from "qrcode.react";
import PlayerAvatar from "../../../components/profile/PlayerAvatar";
import RoomCodeInput from "../../../components/RoomCodeInput";
import QuizPicker from "../../../components/QuizPicker";
import { useToast } from "../../../components/ToastProvider";
import { useDialogFocusTrap } from "../../../lib/a11y/useDialogFocusTrap";
import { useI18n } from "../../../lib/i18n/provider";
import {
  getStoredNickname,
  setStoredNickname,
} from "../../../lib/socket/client";
import { useRoomSocket } from "../../../lib/socket/useRoomSocket";
import type {
  LateJoinPolicy,
  RoomState,
  RoomPrivacy,
  ScoringMode,
  TeamId,
} from "../../../lib/realtime/events";
import type { QuizPreview, TopicPreview } from "../../../lib/quizzes/types";
import { describeRecoveredRoomState } from "../../../lib/rooms/recovery";
import Button from "../../../components/ui/Button";
import Card from "../../../components/ui/Card";
import { useUiPreferences } from "../../../lib/preferences/provider";

function ScoreRow({
  rank,
  nickname,
  avatar,
  score,
  highlight,
}: {
  rank: number;
  nickname: string;
  avatar?: string;
  score: number;
  highlight?: boolean;
}) {
  return (
    <div
      className={clsx(
        "flex items-center justify-between rounded-2xl border border-slate-100 bg-white px-4 py-3 text-sm font-semibold text-slate-900 transition",
        highlight && "border-slate-300 bg-slate-50"
      )}
    >
      <div className="flex items-center gap-3">
        <span className="text-xs font-semibold uppercase text-slate-400">{rank}</span>
        <PlayerAvatar avatar={avatar} name={nickname} size="sm" />
        <span>{nickname}</span>
      </div>

      <span key={score} className="tabular-nums text-slate-700 score-bump">
        {score}
      </span>
    </div>
  );
}

type RoomSettingsDraft = {
  questionDurationSec: number;
  revealDurationSec: number;
  scoringMode: ScoringMode;
  minPlayersToStart: number;
  lateJoinPolicy: LateJoinPolicy;
  roomPrivacy: RoomPrivacy;
  hostApprovalRequired: boolean;
  inviteCode: string;
  teamModeEnabled: boolean;
  teamCount: number;
};

function buildSettingsDraft(room: RoomState): RoomSettingsDraft {
  return {
    questionDurationSec: room.game.questionDurationSec,
    revealDurationSec: room.game.revealDurationSec,
    scoringMode: room.game.scoringMode,
    minPlayersToStart: room.game.minPlayersToStart,
    lateJoinPolicy: room.game.lateJoinPolicy,
    roomPrivacy: room.game.roomPrivacy,
    hostApprovalRequired: room.game.hostApprovalRequired,
    inviteCode: room.game.inviteCode ?? "",
    teamModeEnabled: room.game.teamModeEnabled,
    teamCount: room.game.teamCount,
  };
}

function settingsDraftEquals(a: RoomSettingsDraft, b: RoomSettingsDraft) {
  return (
    a.questionDurationSec === b.questionDurationSec &&
    a.revealDurationSec === b.revealDurationSec &&
    a.scoringMode === b.scoringMode &&
    a.minPlayersToStart === b.minPlayersToStart &&
    a.lateJoinPolicy === b.lateJoinPolicy &&
    a.roomPrivacy === b.roomPrivacy &&
    a.hostApprovalRequired === b.hostApprovalRequired &&
    a.inviteCode === b.inviteCode &&
    a.teamModeEnabled === b.teamModeEnabled &&
    a.teamCount === b.teamCount
  );
}

const DEFAULT_SITE_URL = "https://macaquiz.com";

function resolveConfiguredSiteOrigin() {
  const configuredUrl = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (!configuredUrl) return null;

  try {
    return new URL(configuredUrl).origin;
  } catch {
    return null;
  }
}

function isLocalHostname(hostname: string) {
  return (
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname === "127.0.0.1" ||
    hostname === "0.0.0.0" ||
    hostname === "::1" ||
    hostname === "[::1]"
  );
}

function resolveShareOrigin() {
  const configuredOrigin = resolveConfiguredSiteOrigin();

  if (typeof window === "undefined") {
    return configuredOrigin ?? DEFAULT_SITE_URL;
  }

  if (!isLocalHostname(window.location.hostname)) {
    return window.location.origin;
  }

  return configuredOrigin ?? window.location.origin;
}

export default function RoomPage() {
  const params = useParams<{ code: string }>();
  const router = useRouter();
  const { pushToast } = useToast();
  const { t } = useI18n();
  const {
    playSfx,
    hostTipsDismissed,
    dismissHostTips,
    playerTipsDismissed,
    dismissPlayerTips,
  } = useUiPreferences();

  const roomCode = useMemo(
    () => (params?.code ?? "").toString().toUpperCase(),
    [params]
  );

  const { state, me, isHost, connectionStatus, bootstrapped, actions } = useRoomSocket(roomCode);
  const room = state.room;
  const phase = room?.game.phase ?? "lobby";
  const activePhaseDuration = room
    ? (() => {
      switch (phase) {
        case "countdown":
          return room.game.countdownDurationSec * 1000;
        case "question":
          return room.game.questionDurationSec * 1000;
        case "locked":
          return room.game.lockDurationSec * 1000;
        case "reveal":
          return room.game.revealDurationSec * 1000;
        case "leaderboard":
          return room.game.leaderboardDurationSec * 1000;
        default:
          return 0;
      }
    })()
    : 0;
  const phaseLabels = useMemo(
    () => ({
      lobby: t("room.phase.lobby"),
      countdown: t("room.phase.countdown"),
      question: t("room.phase.question"),
      locked: t("room.phase.locked"),
      reveal: t("room.phase.reveal"),
      leaderboard: t("room.phase.leaderboard"),
      finished: t("room.phase.finished"),
    }),
    [t]
  );
  const getPhaseLabel = useCallback(
    (phase: string) => phaseLabels[phase as keyof typeof phaseLabels] ?? phase,
    [phaseLabels]
  );

  const [nickname, setNickname] = useState(() => getStoredNickname());
  const nicknameValue = nickname.trim() ? nickname : (me?.nickname ?? "");
  const [joinError, setJoinError] = useState<string | null>(null);
  const [joinAsSpectator, setJoinAsSpectator] = useState(false);
  const [inviteCodeInput, setInviteCodeInput] = useState("");
  const [joinInviteCodeVisible, setJoinInviteCodeVisible] = useState(false);
  const [joinLoading, setJoinLoading] = useState(false);
  const [topicPreview, setTopicPreview] = useState<TopicPreview | null>(null);
  const [quizPickerOpen, setQuizPickerOpen] = useState(false);
  const [nicknameModalOpen, setNicknameModalOpen] = useState(false);
  const [answerSubmitting, setAnswerSubmitting] = useState(false);
  const [liveMessage, setLiveMessage] = useState("");
  const [hostNotice, setHostNotice] = useState<string | null>(null);
  const [recoveryNotice, setRecoveryNotice] = useState<string | null>(null);
  const [rankDelta, setRankDelta] = useState<number | null>(null);
  const [reconnectLoading, setReconnectLoading] = useState(false);
  const [settingsDraft, setSettingsDraft] = useState<RoomSettingsDraft | null>(null);
  const [settingsDirty, setSettingsDirty] = useState(false);
  const [settingsSaving, setSettingsSaving] = useState(false);
  const [displayTimeRemainingMs, setDisplayTimeRemainingMs] = useState(0);

  const hasRequestedJoin = useRef(false);
  const previousHostId = useRef<string | null>(null);
  const previousPhase = useRef<string | null>(null);
  const previousAnnouncedSecond = useRef<number | null>(null);
  const previousRank = useRef<number | null>(null);
  const pendingRecoverySnapshotVersion = useRef<number | null>(null);
  const answerOptionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const latestQuestionStateRef = useRef<{
    phase: RoomState["game"]["phase"];
    questionIndex: number;
  } | null>(null);

  const isJoined = Boolean(
    room && state.playerId && room.players.some((player) => player.id === state.playerId)
  );
  const storedNickname = getStoredNickname().trim();
  const autoJoinPending = Boolean(
    bootstrapped &&
      state.playerId &&
      storedNickname &&
      !hasRequestedJoin.current &&
      !isJoined &&
      !state.roomError
  );
  const showJoinOverlay = Boolean(
    bootstrapped && !autoJoinPending && !isJoined && !state.roomError
  );
  const joinRequiresInvite =
    room?.game.roomPrivacy === "invite_only" || joinInviteCodeVisible;
  const joinNeedsHostApproval = room?.game.hostApprovalRequired ?? false;
  const joinDialogRef = useDialogFocusTrap(showJoinOverlay);
  const nicknameDialogRef = useDialogFocusTrap(nicknameModalOpen);

  const joinUrl = useMemo(() => {
    return new URL(`/room/${roomCode}`, resolveShareOrigin()).toString();
  }, [roomCode]);

  useEffect(() => {
    hasRequestedJoin.current = false;
    setJoinError(null);
    setJoinInviteCodeVisible(false);
  }, [roomCode]);

  useEffect(() => {
    if (
      !roomCode ||
      hasRequestedJoin.current ||
      !bootstrapped ||
      !state.playerId ||
      isJoined ||
      state.roomError
    ) {
      return;
    }
    if (!storedNickname) return;
    hasRequestedJoin.current = true;
    void (async () => {
      const res = await actions.joinRoom(storedNickname);
      if (!res.ok) {
        if (res.error.code === "INVITE_REQUIRED") {
          setJoinInviteCodeVisible(true);
        }
        setJoinError(res.error.message);
      }
    })();
  }, [roomCode, bootstrapped, state.playerId, storedNickname, isJoined, state.roomError, actions]);

  useEffect(() => {
    if (!room) return;
    const nextDraft = buildSettingsDraft(room);
    setSettingsDraft((current) => {
      if (!current || !settingsDirty) {
        return nextDraft;
      }
      return current;
    });
  }, [room, settingsDirty]);

  useEffect(() => {
    if (!room) return;
    if (!previousHostId.current) {
      previousHostId.current = room.hostId;
      return;
    }
    if (previousHostId.current !== room.hostId) {
      const nextHostName =
        room.players.find((player) => player.id === room.hostId)?.nickname ??
        t("room.notice.unknownPlayer");
      const notice =
        room.hostId === state.playerId
          ? t("room.notice.youAreHost")
          : t("room.notice.playerIsHost", { name: nextHostName });
      setHostNotice(notice);
      pushToast(notice, "info");
      playSfx("soft");
    }
    previousHostId.current = room.hostId;
  }, [room, state.playerId, pushToast, t, playSfx]);

  useEffect(() => {
    if (connectionStatus === "reconnecting") {
      setRecoveryNotice(t("room.notice.reconnecting"));
      pendingRecoverySnapshotVersion.current = state.snapshotVersion + 1;
      return;
    }
    if (connectionStatus !== "connected") return;

    const pendingVersion = pendingRecoverySnapshotVersion.current;
    if (pendingVersion === null || state.snapshotVersion < pendingVersion) return;

    const notice =
      describeRecoveredRoomState({
        room,
        playerId: state.playerId,
        timeRemainingMs: state.timeRemainingMs,
      }) ?? { key: "room.notice.recovered" };
    const message = t(notice.key, notice.vars);
    setRecoveryNotice(message);
    setLiveMessage(message);
    playSfx("success");
    pendingRecoverySnapshotVersion.current = null;
  }, [
    connectionStatus,
    playSfx,
    room,
    state.playerId,
    state.snapshotVersion,
    state.timeRemainingMs,
    t,
  ]);

  useEffect(() => {
    latestQuestionStateRef.current = room
      ? {
        phase: room.game.phase,
        questionIndex: room.game.currentQuestionIndex,
      }
      : null;
  }, [room]);

  useEffect(() => {
    if (!room) return;
    const phase = room.game.phase;
    if (previousPhase.current !== phase) {
      const label = getPhaseLabel(phase);
      setLiveMessage(t("room.notice.phaseChanged", { phase: label }));
      previousAnnouncedSecond.current = null;
      setAnswerSubmitting(false);
      if (phase === "lobby" || phase === "finished") {
        previousRank.current = null;
        setRankDelta(null);
      }
      previousPhase.current = phase;
      if (phase !== "lobby") playSfx("soft");
    }
  }, [room, t, getPhaseLabel, playSfx]);

  useEffect(() => {
    let active = true;

    async function load() {
      const topicId = room?.game.selectedTopicId;
      const legacyQuizId = topicId ? null : room?.game.selectedQuizId;
      const id = topicId ?? legacyQuizId;

      if (!id) {
        await Promise.resolve();
        if (active) setTopicPreview(null);
        return;
      }

      try {
        const res = await fetch(
          topicId
            ? `/api/topics/${encodeURIComponent(id)}`
            : `/api/quizzes/${encodeURIComponent(id)}`
        );
        if (!res.ok) throw new Error(t("room.error.loadQuiz"));
        if (topicId) {
          const data = (await res.json()) as TopicPreview;
          if (active) setTopicPreview(data);
        } else {
          const data = (await res.json()) as QuizPreview;
          if (active) {
            setTopicPreview({
              id: data.id,
              title: data.title,
              categoryId: data.group ?? "legacy",
              categoryTitle: data.group ?? t("room.quiz.legacyPack"),
              description: t("room.quiz.legacyPackHint"),
              questionCount: data.questionCount,
              packCount: 1,
              questionCountOptions: [data.questionCount],
              hasImages: data.hasImages,
              catalogKind: data.catalogKind ?? "system",
              sampleQuestionPrompt: data.firstQuestionPrompt,
              sampleQuestionImage: data.firstQuestionImage,
            });
          }
        }
      } catch {
        if (active) setTopicPreview(null);
      }
    }

    void load();
    return () => {
      active = false;
    };
  }, [room?.game.selectedQuizId, room?.game.selectedTopicId, t]);

  async function handleJoin() {
    setJoinError(null);
    if (!nickname.trim()) {
      const message = t("room.error.enterNickname");
      setJoinError(message);
      pushToast(message, "error");
      return;
    }
    if (joinRequiresInvite && !inviteCodeInput.trim()) {
      const message = t("room.error.enterInvite");
      setJoinError(message);
      pushToast(message, "error");
      return;
    }
    setJoinLoading(true);
    const res = await actions.joinRoom(nickname.trim(), {
      asSpectator: joinAsSpectator,
      inviteCode: inviteCodeInput.trim() || undefined,
    });
    setJoinLoading(false);
    if (!res.ok) {
      if (res.error.code === "INVITE_REQUIRED") {
        setJoinInviteCodeVisible(true);
      }
      setJoinError(res.error.message);
      pushToast(
        res.error.code === "JOIN_APPROVAL_PENDING" ? res.error.message : res.error.message,
        res.error.code === "JOIN_APPROVAL_PENDING" ? "info" : "error"
      );
      return;
    }
    pushToast(t("join.success"), "success");
    playSfx("success");
  }

  async function handleCopy(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      pushToast(t("room.toast.copied", { label }), "success");
    } catch {
      pushToast(t("room.error.copyFailed"), "error");
    }
  }

  async function handleUpdateNickname() {
    if (!nickname.trim()) {
      pushToast(t("room.error.enterNicknameShort"), "error");
      return;
    }
    const res = await actions.updateNickname(nickname.trim());
    if (!res?.ok) {
      if (res) pushToast(res.error.message, "error");
      return;
    }
    setStoredNickname(nickname.trim());
    pushToast(t("room.toast.nicknameUpdated"), "success");
    setNicknameModalOpen(false);
  }

  async function handleSelectTopic(topicId: string, questionCount: number) {
    const res = await actions.selectTopic(topicId, questionCount);
    if (!res.ok) {
      pushToast(res.error.message, "error");
      return false;
    }
    pushToast(t("room.toast.quizSelected"), "success");
    return true;
  }

  async function handleStartGame() {
    const res = await actions.startGame();
    if (!res.ok) {
      pushToast(res.error.message, "error");
    }
  }

  async function handleKick(playerId: string) {
    const res = await actions.kickPlayer(playerId);
    if (!res.ok) {
      pushToast(res.error.message, "error");
    }
  }

  async function handleBan(playerId: string) {
    const res = await actions.banPlayer(playerId);
    if (!res.ok) {
      pushToast(res.error.message, "error");
    }
  }

  async function handleReviewJoinRequest(playerId: string, approve: boolean) {
    const res = await actions.reviewJoinRequest(playerId, approve);
    if (!res.ok) {
      pushToast(res.error.message, "error");
      return;
    }
    pushToast(
      approve ? t("room.toast.joinApproved") : t("room.toast.joinRejected"),
      "success"
    );
  }

  async function handleAssignTeam(playerId: string, teamId: TeamId | null) {
    const res = await actions.assignTeam(playerId, teamId);
    if (!res.ok) {
      pushToast(res.error.message, "error");
    }
  }

  async function handleVoteRematch(vote: boolean) {
    const res = await actions.voteRematch(vote);
    if (!res.ok) {
      pushToast(res.error.message, "error");
      return;
    }
    if (vote) {
      pushToast(t("room.toast.rematchVote"), "success");
    }
  }

  async function updateSettings(next: Partial<{
    questionDurationSec: number;
    revealDurationSec: number;
    scoringMode: ScoringMode;
    minPlayersToStart: number;
    lateJoinPolicy: LateJoinPolicy;
    roomPrivacy: RoomPrivacy;
    hostApprovalRequired: boolean;
    inviteCode: string;
    teamModeEnabled: boolean;
    teamCount: number;
  }>) {
    if (!settingsDraft) return;
    setSettingsDirty(true);
    setSettingsDraft((current) => {
      if (!current) return current;
      const updated = {
        ...current,
        ...next,
      };
      if (!updated.teamModeEnabled) {
        updated.teamCount = 2;
      }
      if (updated.roomPrivacy !== "invite_only") {
        updated.inviteCode = "";
      }
      return updated;
    });
  }

  async function handleSaveSettings() {
    if (!room || !isHost || !settingsDraft) return;

    const normalizedDraft: RoomSettingsDraft = {
      ...settingsDraft,
      inviteCode: settingsDraft.inviteCode.trim().toUpperCase(),
    };
    const current = buildSettingsDraft(room);

    if (settingsDraftEquals(normalizedDraft, current)) {
      setSettingsDirty(false);
      return;
    }

    setSettingsSaving(true);
    const res = await actions.updateSettings({
      ...normalizedDraft,
      inviteCode:
        normalizedDraft.roomPrivacy === "invite_only"
          ? normalizedDraft.inviteCode || undefined
          : undefined,
    });
    setSettingsSaving(false);

    if (!res.ok) {
      pushToast(res.error.message, "error");
      return;
    }

    setSettingsDraft(buildSettingsDraft(res.room));
    setSettingsDirty(false);
  }

  function handleResetSettings() {
    if (!room) return;
    setSettingsDraft(buildSettingsDraft(room));
    setSettingsDirty(false);
  }

  async function handleSubmitAnswer(questionIndex: number, optionId: string) {
    if (answerSubmitting) return;
    setAnswerSubmitting(true);
    const res = await actions.submitAnswer(questionIndex, optionId);
    setAnswerSubmitting(false);
    if (!res.ok) {
      const latestQuestionState = latestQuestionStateRef.current;
      const questionStillOpen =
        latestQuestionState?.phase === "question" &&
        latestQuestionState.questionIndex === questionIndex;
      if (res.error.code === "QUESTION_CLOSED" && !questionStillOpen) {
        return;
      }
      pushToast(res.error.message, "error");
      return;
    }
    playSfx("soft");
    setLiveMessage(t("room.notice.answerSubmitted"));
  }

  async function handleClearAnswer(questionIndex: number) {
    if (answerSubmitting) return;
    setAnswerSubmitting(true);
    const res = await actions.clearAnswer(questionIndex);
    setAnswerSubmitting(false);
    if (!res.ok) {
      const latestQuestionState = latestQuestionStateRef.current;
      const questionStillOpen =
        latestQuestionState?.phase === "question" &&
        latestQuestionState.questionIndex === questionIndex;
      if (res.error.code === "QUESTION_CLOSED" && !questionStillOpen) {
        return;
      }
      pushToast(res.error.message, "error");
      return;
    }
    setLiveMessage(t("room.notice.answerCleared"));
  }

  function handleAnswerOptionKeyDown(
    index: number,
    event: KeyboardEvent<HTMLButtonElement>
  ) {
    const { key } = event;
    if (key === "ArrowDown" || key === "ArrowRight") {
      const next = Math.min(index + 1, answerOptionRefs.current.length - 1);
      answerOptionRefs.current[next]?.focus();
      event.preventDefault();
    } else if (key === "ArrowUp" || key === "ArrowLeft") {
      const prev = Math.max(index - 1, 0);
      answerOptionRefs.current[prev]?.focus();
      event.preventDefault();
    }
  }

  const scoreboard = useMemo(() => {
    if (!room) return [];
    const scores = room.game.scores;
    return room.players
      .filter((player) => player.role === "player")
      .map((player) => ({
        id: player.id,
        nickname: player.nickname,
        avatar: player.avatar,
        score: scores[player.id] ?? 0,
      }))
      .sort((a, b) => b.score - a.score);
  }, [room]);

  const rankedPlayers = useMemo(
    () =>
      state.leaderboard?.full?.map((entry) => ({
        id: entry.playerId,
        nickname: entry.nickname,
        avatar: entry.avatar,
        score: entry.score,
      })) ?? scoreboard,
    [scoreboard, state.leaderboard?.full]
  );

  useEffect(() => {
    if (!hostNotice) return;
    const timer = window.setTimeout(() => setHostNotice(null), 5000);
    return () => window.clearTimeout(timer);
  }, [hostNotice]);

  useEffect(() => {
    if (!recoveryNotice || connectionStatus !== "connected") return;
    const timer = window.setTimeout(() => setRecoveryNotice(null), 4500);
    return () => window.clearTimeout(timer);
  }, [recoveryNotice, connectionStatus]);

  useEffect(() => {
    if (!room || !state.playerId) return;
    if (!["reveal", "leaderboard"].includes(room.game.phase)) return;
    const currentRankIndex = rankedPlayers.findIndex((entry) => entry.id === state.playerId);
    if (currentRankIndex < 0) return;
    const currentRank = currentRankIndex + 1;
    const previous = previousRank.current;
    if (previous !== null) {
      const delta = previous - currentRank;
      setRankDelta(delta);
      if (delta > 0) {
        setLiveMessage(
          t("room.notice.rankUp", { count: delta, suffix: delta === 1 ? "" : "s" })
        );
        playSfx("success");
      } else if (delta < 0) {
        const dropped = Math.abs(delta);
        setLiveMessage(
          t("room.notice.rankDown", {
            count: dropped,
            suffix: dropped === 1 ? "" : "s",
          })
        );
      }
    } else {
      setRankDelta(null);
    }
    if (room.game.phase === "leaderboard") {
      previousRank.current = currentRank;
    }
  }, [room, rankedPlayers, state.playerId, t, playSfx]);

  useEffect(() => {
    if (!room) return;
    if (!["countdown", "question"].includes(room.game.phase)) return;
    const seconds = Math.ceil(state.timeRemainingMs / 1000);
    if (seconds <= 0 || seconds === previousAnnouncedSecond.current) return;
    previousAnnouncedSecond.current = seconds;
    if ([10, 5, 3, 2, 1].includes(seconds)) {
      const label = getPhaseLabel(room.game.phase);
      setLiveMessage(t("room.notice.secondsRemaining", { phase: label, seconds }));
    }
  }, [room?.game.phase, state.timeRemainingMs, room, getPhaseLabel, t]);

  useEffect(() => {
    if (!room) {
      setDisplayTimeRemainingMs(0);
      return;
    }

    if (room.game.paused) {
      setDisplayTimeRemainingMs(room.game.pauseRemainingMs ?? state.timeRemainingMs);
      return;
    }

    if (!room.game.phaseEndsAt || activePhaseDuration === 0) {
      setDisplayTimeRemainingMs(0);
      return;
    }

    let frameId = 0;

    const update = () => {
      const next = Math.max(0, room.game.phaseEndsAt! - Date.now());
      setDisplayTimeRemainingMs(next);
      if (next > 0) {
        frameId = window.requestAnimationFrame(update);
      }
    };

    update();

    return () => {
      if (frameId) {
        window.cancelAnimationFrame(frameId);
      }
    };
  }, [
    activePhaseDuration,
    room,
    room?.game.pauseRemainingMs,
    room?.game.paused,
    room?.game.phaseChangeId,
    room?.game.phaseEndsAt,
    state.timeRemainingMs,
  ]);

  if (state.roomErrorCode === "ROOM_NOT_FOUND") {
    return <RoomNotFoundView roomCode={roomCode} />;
  }

  function RoomNotFoundView({ roomCode }: { roomCode: string }) {
    const router = useRouter();
    const { pushToast } = useToast();
    const { t } = useI18n();

    const [nextCode, setNextCode] = useState(roomCode);

    function normalize(code: string) {
      return code.replace(/\s+/g, "").toUpperCase();
    }

    function goToRoom() {
      const code = normalize(nextCode);
      if (!code) {
        pushToast(t("room.notFound.enterCode"), "error");
        return;
      }
      router.replace(`/room/${encodeURIComponent(code)}`);
    }

    return (
      <main
        id="main-content"
        className="min-h-screen bg-[radial-gradient(circle_at_top,_#f8fafc,_#e0f2fe,_#fee2e2)] px-6 py-12 text-slate-900"
      >
        <div className="mx-auto flex max-w-2xl flex-col gap-6">
          <Card>
            <p className="text-xs font-semibold uppercase tracking-[0.3em] text-amber-500">
              {t("room.notFound.badge")}
            </p>

            <h1 className="mt-4 text-title font-display text-slate-900">
              {t("room.notFound.title", { code: roomCode })}{" "}
              <span className="rounded-full bg-white px-3 py-1 text-base font-semibold tracking-widest">
                {roomCode}
              </span>
            </h1>

            <p className="mt-2 text-body text-slate-600">
              {t("room.notFound.subtitle")}
            </p>

            <div className="mt-6 grid gap-3">
              <label className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-500">
                {t("room.notFound.tryAnother")}
              </label>

              <div className="flex flex-col gap-3 sm:flex-row">
                <input
                  value={nextCode}
                  onChange={(e) => setNextCode(normalize(e.target.value))}
                  placeholder={t("room.notFound.placeholder")}
                  className="flex-1 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-base font-semibold tracking-widest shadow-sm outline-none transition focus:border-slate-400"
                  inputMode="text"
                  autoCapitalize="characters"
                />

                <Button onClick={goToRoom} className="sm:w-40">
                  {t("room.notFound.join")}
                </Button>
              </div>

              <div className="mt-2 flex flex-wrap gap-3">
                <Button variant="secondary" onClick={() => router.refresh()}>
                  {t("room.notFound.retry")}
                </Button>

                <Button variant="secondary" onClick={() => router.replace("/create")}>
                  {t("room.notFound.create")}
                </Button>

                <Button variant="secondary" onClick={() => router.replace("/")}>
                  {t("room.notFound.back")}
                </Button>
              </div>

              <p className="mt-2 text-xs text-slate-500">
                {t("room.notFound.tip")}
              </p>
            </div>
          </Card>
        </div>
      </main>
    );
  }

  if (!room) {
    return (
      <main
        id="main-content"
        className="min-h-screen bg-[radial-gradient(circle_at_top,_#ecfeff,_#fef9c3,_#fce7f3)] px-6 py-10 text-slate-900"
      >
        <div className="mx-auto flex max-w-2xl flex-col gap-6">
          <Card>
            {showJoinOverlay ? (
              <>
                <p className="text-xs font-semibold uppercase tracking-[0.3em] text-slate-500">
                  {t("room.joinOverlay.title")}
                </p>
                <h1 className="mt-2 text-title font-display text-slate-900">Room {roomCode}</h1>
                <p className="mt-2 text-body text-slate-600">
                  {t("room.joinOverlay.subtitle")}
                </p>
              </>
            ) : (
              <>
                <h1 className="text-title font-display">{t("room.connecting.title")}</h1>
                <p className="mt-2 text-body text-slate-600">{t("room.connecting.subtitle")}</p>
              </>
            )}
          </Card>
        </div>

        {showJoinOverlay ? (
          <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/60 px-4 py-6 backdrop-blur sm:items-center">
            <div
              ref={joinDialogRef}
              tabIndex={-1}
              className="max-h-[90vh] w-full max-w-lg overflow-auto rounded-[32px] bg-white p-6 shadow-2xl"
              role="dialog"
              aria-modal="true"
              aria-labelledby="join-room-title"
            >
              <p className="text-xs font-semibold uppercase tracking-[0.3em] text-slate-500">
                {t("room.joinOverlay.title")}
              </p>
              <h2 id="join-room-title" className="mt-2 text-2xl font-semibold text-slate-900">
                Room {roomCode}
              </h2>
              <p className="mt-1 text-sm text-slate-500">{t("room.joinOverlay.subtitle")}</p>
              <div className="mt-5 grid gap-4">
                <RoomCodeInput
                  value={roomCode}
                  onChange={() => {}}
                  disabled
                  label={t("room.joinOverlay.code")}
                />
                <input
                  value={nicknameValue}
                  onChange={(event) => setNickname(event.target.value)}
                  placeholder={t("room.joinOverlay.nickname.placeholder")}
                  className="min-h-12 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-base shadow-sm outline-none transition focus:border-slate-400"
                />
                {joinRequiresInvite ? (
                  <input
                    value={inviteCodeInput}
                    onChange={(event) => setInviteCodeInput(event.target.value.toUpperCase())}
                    placeholder={t("room.joinOverlay.invite.placeholder")}
                    className="min-h-12 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-base tracking-widest shadow-sm outline-none transition focus:border-slate-400"
                  />
                ) : null}
                <label className="inline-flex items-center gap-2 text-sm text-slate-700">
                  <input
                    type="checkbox"
                    checked={joinAsSpectator}
                    onChange={(event) => setJoinAsSpectator(event.target.checked)}
                  />
                  {t("room.joinOverlay.spectator")}
                </label>
                {joinNeedsHostApproval ? (
                  <div className="rounded-2xl border border-indigo-200 bg-indigo-50 px-4 py-3 text-xs text-indigo-900">
                    {t("room.joinOverlay.hostApproval")}
                  </div>
                ) : null}
                {joinError ? (
                  <div
                    className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700"
                    role="alert"
                  >
                    {joinError}
                  </div>
                ) : null}
                <div className="flex flex-wrap gap-3">
                  <Button variant="secondary" onClick={() => router.push("/")}>
                    {t("room.joinOverlay.back")}
                  </Button>
                  <Button onClick={handleJoin} disabled={joinLoading} className="flex-1">
                    {joinLoading ? t("join.joining") : t("common.join")}
                  </Button>
                </div>
              </div>
            </div>
          </div>
        ) : null}
      </main>
    );
  }

  const question = room.game.question;
  const answered = room.game.answeredBy.includes(state.playerId ?? "");
  const questionIndex = room.game.currentQuestionIndex;
  const questionCount = room.game.questionCount;
  const isPaused = room.game.paused;
  const connectedPlayers = room.players.filter((player) => player.connected).length;
  const connectedActivePlayers = room.players.filter(
    (player) => player.connected && player.role === "player"
  ).length;
  const minPlayersToStart = room.game.minPlayersToStart;
  const hasMinPlayers = connectedActivePlayers >= minPlayersToStart;
  const meIsSpectator = me?.role === "spectator";
  const settingsForm = settingsDraft ?? buildSettingsDraft(room);
  const settingsControlClass =
    "grid min-w-0 gap-2 rounded-[24px] border border-slate-200 bg-white px-4 py-3 text-sm font-semibold text-slate-700 shadow-sm";
  const settingsSelectClass =
    "min-h-10 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-800 outline-none transition focus:border-slate-400";
  const settingsRangeClass = "w-full min-w-0 accent-slate-900";

  const timerProgress = activePhaseDuration
    ? Math.max(0, Math.min(1, displayTimeRemainingMs / activePhaseDuration))
    : 0;

  const leaderboardEntries =
    state.leaderboard?.full ??
    rankedPlayers.map((entry) => ({
      playerId: entry.id,
      nickname: entry.nickname,
      avatar: entry.avatar,
      score: entry.score,
    }));

  const yourRank =
    state.leaderboard?.you?.rank ??
    (state.playerId
      ? rankedPlayers.findIndex((entry) => entry.id === state.playerId) + 1
      : 0);
  const yourScore =
    state.leaderboard?.you?.score ??
    (state.playerId
      ? rankedPlayers.find((entry) => entry.id === state.playerId)?.score ?? 0
      : 0);

  const waitingForNextQuestion = Boolean(
    state.playerId && room.game.waitingForNextQuestionBy.includes(state.playerId)
  );
  const waitingPlayersCount = room.game.waitingForNextQuestionBy.length;
  const pendingJoinRequests = room.game.pendingJoinRequests;
  const teamStandings = room.game.teamStandings;
  const rematchVotes = room.game.rematchVotes;
  const rematchVotesRequired = room.game.rematchVotesRequired;
  const hasVotedRematch = Boolean(state.playerId && rematchVotes.includes(state.playerId));
  const currentAnswer = answered ? state.yourAnswer : null;
  const answerTargetCount = Math.max(
    room.game.answeredBy.length,
    room.players.filter(
      (player) =>
        player.connected &&
        player.role === "player" &&
        !room.game.waitingForNextQuestionBy.includes(player.id)
    ).length
  );

  const showMidGameBanner =
    !isHost &&
    !meIsSpectator &&
    phase !== "lobby" &&
    phase !== "countdown" &&
    !answered &&
    !waitingForNextQuestion &&
    phase !== "question";

  const showAnswerNowBanner =
    !isHost && !meIsSpectator && phase === "question" && !answered && !waitingForNextQuestion;
  const connectionLabel =
    connectionStatus === "connected"
      ? t("room.connection.connected")
      : connectionStatus === "reconnecting"
        ? t("room.connection.reconnecting")
        : t("room.connection.offline");
  const rankChangeText =
    rankDelta === null
      ? null
      : rankDelta > 0
        ? `+${rankDelta}`
        : rankDelta < 0
          ? `-${Math.abs(rankDelta)}`
          : "0";

  return (
    <main
      id="main-content"
      className="min-h-screen bg-[radial-gradient(circle_at_top,_#f8fafc,_#e0f2fe_35%,_#fde68a_75%,_#fecaca)] px-6 py-10 text-slate-900"
    >
      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {liveMessage}
      </div>
      <div className="mx-auto flex max-w-6xl flex-col gap-6">
        {connectionStatus !== "connected" ? (
          <div
            className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800"
            role="status"
          >
            <p>
              {connectionStatus === "reconnecting"
                ? t("room.notice.reconnecting")
                : t("room.connection.offlineNotice")}
            </p>
            <div className="mt-3">
              <Button
                variant="secondary"
                size="sm"
                disabled={reconnectLoading}
                onClick={async () => {
                  setReconnectLoading(true);
                  await actions.reconnect();
                  setReconnectLoading(false);
                }}
              >
                {reconnectLoading ? t("common.loading") : t("room.connection.retryNow")}
              </Button>
            </div>
          </div>
        ) : null}
        {recoveryNotice && connectionStatus === "connected" ? (
          <div className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
            {recoveryNotice}
          </div>
        ) : null}
        {hostNotice ? (
          <div className="rounded-2xl border border-indigo-200 bg-indigo-50 px-4 py-3 text-sm text-indigo-900">
            {hostNotice}
          </div>
        ) : null}

        {phase === "lobby" ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.3em] text-indigo-500">
                  {t("room.phase.lobby")}
                </p>
                <h1 className="text-title font-display text-slate-900">Room {roomCode}</h1>
                <p className="mt-2 text-body text-slate-600">
                  {t("room.lobby.subtitle")}
                </p>
              </div>
              <div className="flex items-center gap-3">
                <span
                  className={clsx(
                    "rounded-full px-3 py-1 text-xs font-semibold uppercase tracking-widest",
                    connectionStatus === "connected"
                      ? "bg-emerald-100 text-emerald-700"
                      : connectionStatus === "reconnecting"
                        ? "bg-amber-100 text-amber-700"
                        : "bg-slate-200 text-slate-600"
                  )}
                >
                  {connectionLabel}
                </span>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={async () => {
                    await actions.leaveRoom();
                    router.replace("/");
                  }}
                >
                  {t("common.leave")}
                </Button>
              </div>
            </div>

            {(isHost && !hostTipsDismissed) || (!isHost && !playerTipsDismissed) ? (
              <Card>
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <h2 className="text-lg font-semibold text-slate-900">
                      {isHost ? t("room.onboarding.host.title") : t("room.onboarding.player.title")}
                    </h2>
                    <ul className="mt-3 grid gap-2 text-sm text-slate-700">
                      {isHost ? (
                        <>
                          <li>• {t("room.onboarding.host.item1")}</li>
                          <li>• {t("room.onboarding.host.item2")}</li>
                          <li>• {t("room.onboarding.host.item3")}</li>
                        </>
                      ) : (
                        <>
                          <li>• {t("room.onboarding.player.item1")}</li>
                          <li>• {t("room.onboarding.player.item2")}</li>
                          <li>• {t("room.onboarding.player.item3")}</li>
                        </>
                      )}
                    </ul>
                  </div>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={isHost ? dismissHostTips : dismissPlayerTips}
                  >
                    {t("room.onboarding.dismiss")}
                  </Button>
                </div>
              </Card>
            ) : null}

            <div className="grid gap-6 lg:grid-cols-[1.28fr_0.92fr]">
              <div className="grid gap-6">
                <Card className="overflow-hidden">
                  <div className="grid gap-5">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <p className="text-xs font-semibold uppercase tracking-[0.3em] text-slate-500">
                        {t("room.quiz.label")}
                      </p>
                      <span
                        className={clsx(
                          "rounded-full px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.24em]",
                          topicPreview
                            ? "bg-emerald-100 text-emerald-700"
                            : "bg-amber-100 text-amber-800"
                        )}
                      >
                        {topicPreview ? t("room.quiz.ready") : t("room.quiz.waiting")}
                      </span>
                    </div>

                    <div className="grid gap-4">
                      <div>
                        <h2 className="max-w-4xl text-2xl font-semibold text-slate-900 sm:text-3xl">
                          {topicPreview?.title ?? t("room.quiz.none")}
                        </h2>
                        <p className="mt-2 max-w-3xl text-sm text-slate-600">
                          {topicPreview ? t("room.quiz.ready") : t("room.quiz.pick")}
                        </p>
                      </div>

                      <div className="flex flex-wrap gap-2 text-xs font-semibold text-slate-600">
                        {topicPreview ? (
                          <>
                            <span className="rounded-full bg-slate-100 px-3 py-1.5">
                              {t("room.quiz.count", {
                                count: room.game.selectedTopicId
                                  ? room.game.selectedQuestionCount
                                  : topicPreview.questionCount,
                              })}
                            </span>
                            <span className="rounded-full bg-white px-3 py-1.5 text-slate-700 ring-1 ring-slate-200">
                              {topicPreview.categoryTitle}
                            </span>
                            <span className="rounded-full bg-white px-3 py-1.5 text-slate-700 ring-1 ring-slate-200">
                              {t("room.quiz.pool", { count: topicPreview.questionCount })}
                            </span>
                            {topicPreview.hasImages ? (
                              <span className="rounded-full bg-amber-100 px-3 py-1.5 text-amber-800">
                                {t("room.quizPicker.includesImages")}
                              </span>
                            ) : null}
                          </>
                        ) : null}
                      </div>

                      {topicPreview?.sampleQuestionImage ? (
                        <div className="relative min-h-[240px] overflow-hidden rounded-[24px] border border-slate-200 bg-[linear-gradient(145deg,#dbeafe,#fef3c7,#fde68a)]">
                          <Image
                            src={topicPreview.sampleQuestionImage}
                            alt={topicPreview.title}
                            fill
                            className="object-cover"
                            sizes="(max-width: 1024px) 100vw, 720px"
                            priority={false}
                          />
                          <div className="absolute inset-0 bg-gradient-to-t from-slate-950/70 via-slate-950/20 to-transparent" />
                          <div className="absolute inset-x-0 bottom-0 p-4 text-white">
                            <p className="text-[11px] font-semibold uppercase tracking-[0.3em] text-white/70">
                              {t("room.quiz.label")}
                            </p>
                            <p className="mt-2 text-base font-semibold leading-tight">
                              {topicPreview.title}
                            </p>
                          </div>
                        </div>
                      ) : null}

                      {topicPreview?.sampleQuestionPrompt ? (
                        <div className="rounded-[20px] border border-slate-200 bg-white px-4 py-3 text-sm text-slate-600">
                          “{topicPreview.sampleQuestionPrompt}”
                        </div>
                      ) : null}
                    </div>

                    {isHost ? (
                      <div className="grid gap-3">
                        <div className="flex flex-col gap-3 sm:flex-row">
                          <Button
                            variant="secondary"
                            className="sm:flex-1"
                            onClick={() => setQuizPickerOpen(true)}
                          >
                            {t("room.quiz.choose")}
                          </Button>
                          <Button
                            className="sm:flex-1"
                            onClick={handleStartGame}
                            disabled={
                              (!room.game.selectedTopicId && !room.game.selectedQuizId) ||
                              !hasMinPlayers
                            }
                          >
                            {t("room.quiz.start")}
                          </Button>
                        </div>
                        <p className="text-xs text-slate-500">
                          {t("room.quiz.startRule", {
                            min: minPlayersToStart,
                            suffix: minPlayersToStart === 1 ? "" : "s",
                            connected: connectedActivePlayers,
                          })}
                        </p>
                      </div>
                    ) : (
                      <div className="rounded-[24px] border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600">
                        {t("room.quiz.waitHost")}
                      </div>
                    )}
                  </div>
                </Card>

                <Card>
                  <div className="flex items-center justify-between">
                    <h2 className="text-lg font-semibold">{t("room.players.title")}</h2>
                    <span className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-500">
                      {t("room.players.connected", {
                        connected: connectedPlayers,
                        total: room.players.length,
                        capacity: room.capacity,
                      })}
                    </span>
                  </div>
                  <div className="mt-6 grid gap-3">
                    {room.players.map((player) => {
                      const isRoomHost = player.id === room.hostId;
                      const isYou = player.id === state.playerId;
                      return (
                        <div
                          key={player.id}
                          className={clsx(
                            "fade-in flex items-center justify-between rounded-2xl border border-slate-100 bg-white px-4 py-3 shadow-sm",
                            isYou && "border-slate-300 bg-slate-50"
                          )}
                        >
                          <div className="flex items-center gap-3">
                            <PlayerAvatar avatar={player.avatar} name={player.nickname} size="md" />
                            <div>
                              <p className="text-sm font-semibold text-slate-900">
                                {player.nickname}
                                {isYou ? ` · ${t("room.players.you")}` : ""}
                              </p>
                              <p className="text-xs text-slate-500">
                                {isRoomHost
                                  ? t("room.players.host")
                                  : player.role === "spectator"
                                    ? t("room.players.spectator")
                                    : t("room.players.player")}
                                {player.teamId
                                  ? ` · ${t("room.players.team", { team: player.teamId })}`
                                  : ""}
                                {!player.connected ? ` · ${t("room.players.offline")}` : ""}
                              </p>
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            {isRoomHost ? (
                              <span className="rounded-full bg-indigo-100 px-3 py-1 text-xs font-semibold text-indigo-700">
                                {t("room.players.host")}
                              </span>
                            ) : null}
                            {isHost && room.game.teamModeEnabled && player.role === "player" ? (
                              <select
                                aria-label={t("room.players.assignTeam", {
                                  name: player.nickname,
                                })}
                                value={player.teamId ?? ""}
                                onChange={(event) =>
                                  handleAssignTeam(
                                    player.id,
                                    (event.target.value || null) as TeamId | null
                                  )
                                }
                                className="rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-semibold"
                              >
                                <option value="">{t("room.players.noTeam")}</option>
                                {Array.from({ length: room.game.teamCount }, (_, idx) =>
                                  String.fromCharCode(65 + idx)
                                ).map((team) => (
                                  <option key={team} value={team}>
                                    {t("room.players.team", { team })}
                                  </option>
                                ))}
                              </select>
                            ) : null}
                            {isHost && !isRoomHost ? (
                              <div className="flex flex-wrap items-center justify-end gap-2">
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="secondary"
                                  onClick={() => handleKick(player.id)}
                                  className="min-h-9 rounded-full border-amber-200 bg-amber-50 px-3 py-1.5 text-[11px] uppercase tracking-[0.2em] text-amber-800 shadow-sm hover:border-amber-300 hover:bg-amber-100"
                                >
                                  {t("room.players.kick")}
                                </Button>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="destructive"
                                  onClick={() => handleBan(player.id)}
                                  className="min-h-9 rounded-full px-3 py-1.5 text-[11px] uppercase tracking-[0.2em] hover:border-rose-300 hover:bg-rose-100"
                                >
                                  {t("room.players.ban")}
                                </Button>
                              </div>
                            ) : null}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </Card>
              </div>

              <div className="grid gap-6">
                <Card>
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-[0.3em] text-slate-500">
                        {t("room.share")}
                      </p>
                      <h2 className="mt-2 text-3xl font-semibold text-slate-900">{roomCode}</h2>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleCopy(roomCode, t("room.codeInput.label"))}
                      className="rounded-full border border-slate-200 bg-white px-4 py-2 text-xs font-semibold uppercase tracking-[0.3em] text-slate-700"
                    >
                      {t("room.share.tapCopy")}
                    </button>
                  </div>
                  <div className="mt-5 grid gap-3 sm:grid-cols-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => handleCopy(joinUrl, t("room.share.linkLabel"))}
                    >
                      {t("room.share.copyLink")}
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => handleCopy(roomCode, t("room.codeInput.label"))}
                    >
                      {t("room.share.copyCode")}
                    </Button>
                  </div>
                  <div className="mt-5 flex flex-col items-center gap-3 rounded-[24px] border border-slate-200 bg-white px-4 py-4">
                    <QRCodeSVG value={joinUrl} size={116} bgColor="#ffffff" fgColor="#0f172a" />
                    <p className="text-center text-xs text-slate-500">{t("room.share.scan")}</p>
                  </div>
                </Card>

                {isHost ? (
                  <>
                    <Card className="overflow-hidden">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <h2 className="text-lg font-semibold">{t("room.settings.title")}</h2>
                          <p className="mt-1 text-sm text-slate-600">
                            {t("room.settings.subtitle")}
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <div className="rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600">
                            {settingsForm.questionDurationSec}s question · {settingsForm.revealDurationSec}s reveal
                          </div>
                          <div
                            className={clsx(
                              "rounded-full px-3 py-1.5 text-xs font-semibold",
                              settingsDirty
                                ? "bg-amber-100 text-amber-800"
                                : "bg-emerald-100 text-emerald-700"
                            )}
                          >
                            {settingsDirty ? t("room.settings.unsaved") : t("room.settings.synced")}
                          </div>
                        </div>
                      </div>

                      <div className="mt-5 grid gap-3 md:grid-cols-2">
                        <label className={settingsControlClass}>
                          <div className="flex items-center justify-between gap-3">
                            <span>{t("room.settings.questionTime")}</span>
                            <span className="text-xs font-semibold tabular-nums text-slate-500">
                              {settingsForm.questionDurationSec}s
                            </span>
                          </div>
                          <input
                            type="range"
                            min={5}
                            max={60}
                            value={settingsForm.questionDurationSec}
                            onChange={(event) =>
                              updateSettings({ questionDurationSec: Number(event.target.value) })
                            }
                            className={settingsRangeClass}
                          />
                        </label>
                        <label className={settingsControlClass}>
                          <div className="flex items-center justify-between gap-3">
                            <span>{t("room.settings.revealTime")}</span>
                            <span className="text-xs font-semibold tabular-nums text-slate-500">
                              {settingsForm.revealDurationSec}s
                            </span>
                          </div>
                          <input
                            type="range"
                            min={3}
                            max={15}
                            value={settingsForm.revealDurationSec}
                            onChange={(event) =>
                              updateSettings({ revealDurationSec: Number(event.target.value) })
                            }
                            className={settingsRangeClass}
                          />
                        </label>
                        <label className={settingsControlClass}>
                          <span>{t("room.settings.scoring")}</span>
                          <select
                            value={settingsForm.scoringMode}
                            onChange={(event) =>
                              updateSettings({ scoringMode: event.target.value as ScoringMode })
                            }
                            className={settingsSelectClass}
                          >
                            <option value="speed">{t("room.settings.scoring.speed")}</option>
                            <option value="flat">{t("room.settings.scoring.flat")}</option>
                            <option value="none">{t("room.settings.scoring.none")}</option>
                          </select>
                        </label>
                        <label className={settingsControlClass}>
                          <div className="flex items-center justify-between gap-3">
                            <span>{t("room.settings.minPlayers")}</span>
                            <span className="text-xs font-semibold tabular-nums text-slate-500">
                              {settingsForm.minPlayersToStart}
                            </span>
                          </div>
                          <input
                            type="range"
                            min={1}
                            max={Math.max(1, Math.min(room.capacity, 12))}
                            value={settingsForm.minPlayersToStart}
                            onChange={(event) =>
                              updateSettings({ minPlayersToStart: Number(event.target.value) })
                            }
                            className={settingsRangeClass}
                          />
                        </label>
                        <label className={settingsControlClass}>
                          <span>{t("room.settings.lateJoinPolicy")}</span>
                          <select
                            value={settingsForm.lateJoinPolicy}
                            onChange={(event) =>
                              updateSettings({ lateJoinPolicy: event.target.value as LateJoinPolicy })
                            }
                            className={settingsSelectClass}
                          >
                            <option value="next_question">
                              {t("room.settings.lateJoin.next_question")}
                            </option>
                            <option value="spectator">
                              {t("room.settings.lateJoin.spectator")}
                            </option>
                            <option value="blocked">{t("room.settings.lateJoin.blocked")}</option>
                          </select>
                        </label>
                        <label className={settingsControlClass}>
                          <span>{t("room.settings.roomPrivacy")}</span>
                          <select
                            value={settingsForm.roomPrivacy}
                            onChange={(event) =>
                              updateSettings({ roomPrivacy: event.target.value as RoomPrivacy })
                            }
                            className={settingsSelectClass}
                          >
                            <option value="public">{t("room.settings.privacy.public")}</option>
                            <option value="private">{t("room.settings.privacy.private")}</option>
                            <option value="invite_only">
                              {t("room.settings.privacy.invite_only")}
                            </option>
                          </select>
                        </label>
                        <label className={settingsControlClass}>
                          <span>{t("room.settings.teamMode")}</span>
                          <select
                            value={settingsForm.teamModeEnabled ? "on" : "off"}
                            onChange={(event) =>
                              updateSettings({ teamModeEnabled: event.target.value === "on" })
                            }
                            className={settingsSelectClass}
                          >
                            <option value="off">{t("room.settings.disabled")}</option>
                            <option value="on">{t("room.settings.enabled")}</option>
                          </select>
                        </label>
                        <label className={settingsControlClass}>
                          <span>{t("room.settings.teamCount")}</span>
                          <select
                            value={settingsForm.teamCount}
                            onChange={(event) =>
                              updateSettings({ teamCount: Number(event.target.value) })
                            }
                            disabled={!settingsForm.teamModeEnabled}
                            className={`${settingsSelectClass} disabled:opacity-60`}
                          >
                            <option value={2}>{t("room.settings.teams2")}</option>
                            <option value={3}>{t("room.settings.teams3")}</option>
                            <option value={4}>{t("room.settings.teams4")}</option>
                          </select>
                        </label>
                      </div>

                      <div className="mt-3 grid gap-3 rounded-[24px] border border-slate-200 bg-white px-4 py-4 shadow-sm">
                        <label className="inline-flex items-center gap-3 text-sm font-semibold text-slate-700">
                          <input
                            type="checkbox"
                            checked={settingsForm.hostApprovalRequired}
                            onChange={(event) =>
                              updateSettings({ hostApprovalRequired: event.target.checked })
                            }
                            className="size-4 rounded border-slate-300 text-slate-900 focus:ring-slate-400"
                          />
                          {t("room.settings.hostApproval")}
                        </label>
                        {settingsForm.roomPrivacy === "invite_only" ? (
                          <label className="grid gap-2 text-sm font-semibold text-slate-700">
                            {t("room.settings.inviteCode")}
                            <input
                              value={settingsForm.inviteCode}
                              onChange={(event) =>
                                updateSettings({ inviteCode: event.target.value.toUpperCase() })
                              }
                              className="min-h-10 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm tracking-wider text-slate-800 outline-none transition focus:border-slate-400"
                              maxLength={12}
                            />
                          </label>
                        ) : null}
                      </div>

                      <div className="mt-4 grid gap-3">
                        <p className="text-xs text-slate-500">
                          {t("room.settings.serverEnforced")}
                        </p>
                        <div className="flex flex-wrap items-center gap-2 sm:justify-end">
                          <Button
                            variant="secondary"
                            size="sm"
                            className="min-w-[7.5rem]"
                            onClick={handleResetSettings}
                            disabled={!settingsDirty || settingsSaving}
                          >
                            {t("room.settings.reset")}
                          </Button>
                          <Button
                            size="sm"
                            className="min-w-[8.5rem]"
                            onClick={handleSaveSettings}
                            disabled={!settingsDirty || settingsSaving}
                          >
                            {settingsSaving ? t("room.settings.saving") : t("room.settings.save")}
                          </Button>
                        </div>
                      </div>
                    </Card>
                    {pendingJoinRequests.length > 0 ? (
                      <Card>
                        <h2 className="text-lg font-semibold">{t("room.joinRequests.title")}</h2>
                        <p className="mt-1 text-sm text-slate-600">
                          {t("room.joinRequests.subtitle")}
                        </p>
                        <div className="mt-4 grid gap-3">
                          {pendingJoinRequests.map((request) => (
                            <div
                              key={request.playerId}
                              className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3"
                            >
                              <div className="flex items-center gap-3">
                                <PlayerAvatar
                                  avatar={request.avatar}
                                  name={request.nickname}
                                  size="md"
                                />
                                <div>
                                  <p className="text-sm font-semibold text-slate-900">{request.nickname}</p>
                                  <p className="text-xs text-slate-500">
                                    {t("room.joinRequests.requested", {
                                      time: new Date(request.requestedAt).toLocaleTimeString(),
                                    })}
                                  </p>
                                </div>
                              </div>
                              <div className="flex gap-2">
                                <Button
                                  size="sm"
                                  variant="secondary"
                                  onClick={() => handleReviewJoinRequest(request.playerId, false)}
                                >
                                  {t("room.joinRequests.reject")}
                                </Button>
                                <Button
                                  size="sm"
                                  onClick={() => handleReviewJoinRequest(request.playerId, true)}
                                >
                                  {t("room.joinRequests.approve")}
                                </Button>
                              </div>
                            </div>
                          ))}
                        </div>
                      </Card>
                    ) : null}
                  </>
                ) : (
                  <Card>
                    <h2 className="text-lg font-semibold">{t("room.ready.title")}</h2>
                    <p className="mt-2 text-sm text-slate-600">
                      {t("room.ready.subtitle")}
                    </p>
                    <div className="mt-4 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-600">
                      {t("room.ready.policy", {
                        lateJoin: t(`room.settings.lateJoin.${room.game.lateJoinPolicy}`),
                        privacy: t(`room.settings.privacy.${room.game.roomPrivacy}`),
                      })}
                    </div>
                    <Button
                      variant="secondary"
                      className="mt-4"
                      onClick={() => setNicknameModalOpen(true)}
                    >
                      {t("room.ready.changeNickname")}
                    </Button>
                  </Card>
                )}
              </div>
            </div>
          </>
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.3em] text-rose-500">
                  {getPhaseLabel(phase)}
                </p>
                <h1 className="text-title font-display text-slate-900">Room {roomCode}</h1>
                <p className="mt-2 text-body text-slate-600">
                  {t("room.progress.questionOf", {
                    current: Math.min(questionIndex + 1, questionCount),
                    total: questionCount || "—",
                  })}
                </p>
              </div>
              <div className="flex items-center gap-3">
                {activePhaseDuration ? (
                  <span
                    className="rounded-full bg-slate-900 px-3 py-1 text-xs font-semibold uppercase tracking-widest text-white"
                    aria-live="off"
                    aria-label={t("room.progress.timerAria", {
                      seconds: Math.ceil(displayTimeRemainingMs / 1000),
                    })}
                  >
                    {Math.ceil(displayTimeRemainingMs / 1000)}s
                  </span>
                ) : null}
                <span
                  className={clsx(
                    "rounded-full px-3 py-1 text-xs font-semibold uppercase tracking-widest",
                    connectionStatus === "connected"
                      ? "bg-emerald-100 text-emerald-700"
                      : connectionStatus === "reconnecting"
                        ? "bg-amber-100 text-amber-700"
                        : "bg-slate-200 text-slate-600"
                  )}
                >
                  {connectionLabel}
                </span>
              </div>
            </div>

            <div
              className="h-2 overflow-hidden rounded-full bg-white/70"
              role="progressbar"
              aria-label={t("room.progress.timer")}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(timerProgress * 100)}
            >
              <div
                className="h-full origin-left rounded-full bg-slate-900 transition-transform duration-200 ease-linear will-change-transform motion-reduce:transition-none"
                style={{ transform: `scaleX(${timerProgress})` }}
              />
            </div>

            {state.gameError ? (
              <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
                {state.gameError}
              </div>
            ) : null}

            {meIsSpectator ? (
              <div className="rounded-2xl border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-sky-900">
                {t("room.banner.spectating")}
              </div>
            ) : null}

            {waitingForNextQuestion ? (
              <div className="rounded-2xl border border-indigo-200 bg-indigo-50 px-4 py-3 text-sm text-indigo-900">
                {t("room.banner.waitNextQuestion")}
              </div>
            ) : null}

            {isHost && waitingPlayersCount > 0 ? (
              <div className="rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-700">
                {t("room.banner.waitingPlayers", {
                  count: waitingPlayersCount,
                  suffix: waitingPlayersCount === 1 ? "" : "s",
                })}
              </div>
            ) : null}

            {showMidGameBanner ? (
              <div className="rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-600">
                {t("room.banner.midGame")}
              </div>
            ) : null}

            {showAnswerNowBanner ? (
              <div className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
                {t("room.banner.answerNow")}
              </div>
            ) : null}

            {phase === "countdown" ? (
              <Card className="text-center">
                <p className="text-xs font-semibold uppercase tracking-[0.3em] text-slate-500">
                  {t("room.countdown.title")}
                </p>
                <h2 className="mt-4 text-5xl font-semibold text-slate-900">
                  {Math.max(1, Math.ceil(state.timeRemainingMs / 1000))}
                </h2>
                <p className="mt-2 text-sm text-slate-600">
                  {t("room.countdown.subtitle")}
                </p>
              </Card>
            ) : null}

            {(phase === "question" || phase === "locked") && question ? (
              <div className="grid gap-6 lg:grid-cols-[1.2fr_1fr]">
                <Card>
                  <div className="flex items-center justify-between">
                    <h2 className="text-lg font-semibold">{t("room.question.title")}</h2>
                    <span className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-500">
                      {t("room.question.answers", {
                        count: room.game.answeredBy.length,
                        target: answerTargetCount,
                      })}
                    </span>
                  </div>
                  <p className="mt-4 text-xl font-semibold text-slate-900">
                    {question.prompt}
                  </p>
                  {question.image ? (
                    <div className="mt-4 overflow-hidden rounded-2xl border border-slate-100">
                      <Image
                        src={question.image}
                        alt={t("room.question.imageAlt")}
                        width={1280}
                        height={720}
                        quality={75}
                        loading="eager"
                        sizes="(max-width: 1024px) 100vw, 60vw"
                        className="h-64 w-full object-cover"
                      />
                    </div>
                  ) : null}
                  {isPaused ? (
                    <div className="mt-4 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
                      {t("room.question.paused")}
                    </div>
                  ) : null}
                  {phase === "locked" ? (
                    <div className="mt-4 rounded-2xl border border-indigo-200 bg-indigo-50 px-4 py-3 text-sm text-indigo-900">
                      <p>{t("room.locked.subtitle")}</p>
                      {currentAnswer ? (
                        <p className="mt-2 font-semibold">
                          {t("room.locked.choice", { choice: currentAnswer })}
                        </p>
                      ) : (
                        <p className="mt-2 font-semibold">{t("room.locked.none")}</p>
                      )}
                    </div>
                  ) : null}
                </Card>

                <Card>
                  <h2 className="text-lg font-semibold">{t("room.answers.title")}</h2>
                  <div
                    className="mt-4 grid gap-3"
                    role="radiogroup"
                    aria-label={t("room.answers.groupLabel")}
                  >
                    {question.options.map((option, index) => {
                      const isSelected = currentAnswer === option.id;
                      const disabled =
                        phase !== "question" ||
                        isPaused ||
                        answerSubmitting ||
                        waitingForNextQuestion ||
                        meIsSpectator;
                      return (
                        <button
                          key={option.id}
                          data-click-sfx="off"
                          ref={(el) => {
                            answerOptionRefs.current[index] = el;
                          }}
                          type="button"
                          role="radio"
                          aria-checked={isSelected}
                          onClick={() =>
                            isSelected
                              ? handleClearAnswer(questionIndex)
                              : handleSubmitAnswer(questionIndex, option.id)
                          }
                          onKeyDown={(event) => handleAnswerOptionKeyDown(index, event)}
                          disabled={disabled}
                          className={clsx(
                            "min-h-14 rounded-2xl border px-4 py-4 text-left text-base font-semibold shadow-sm transition motion-reduce:transition-none",
                            isSelected
                              ? "border-slate-950 bg-slate-950 text-slate-50 shadow-[0_18px_40px_-22px_rgba(15,23,42,0.95)]"
                              : disabled
                                ? "cursor-not-allowed border-slate-200 bg-slate-100 text-slate-500"
                                : "border-slate-200 bg-white text-slate-900 hover:-translate-y-0.5 active:translate-y-0"
                          )}
                        >
                          <div
                            className={clsx(
                              "text-xs uppercase tracking-[0.3em]",
                              isSelected ? "text-slate-300" : "text-slate-500"
                            )}
                          >
                            {option.id}
                          </div>
                          <div
                            className={clsx(
                              "mt-2 text-lg",
                              isSelected ? "text-white" : "text-slate-900"
                            )}
                          >
                            {option.text}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                  {answerSubmitting ? (
                    <div className="mt-4 rounded-2xl border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-sky-800">
                      {t("room.answers.submitting")}
                    </div>
                  ) : null}
                  {phase === "question" && currentAnswer ? (
                    <div className="mt-4 rounded-2xl border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-sky-900">
                      <p>{t("room.answers.submitted")}</p>
                      {!isPaused && !waitingForNextQuestion && !meIsSpectator ? (
                        <button
                          type="button"
                          onClick={() => handleClearAnswer(questionIndex)}
                          className="mt-3 text-xs font-semibold uppercase tracking-[0.2em] text-sky-950 underline underline-offset-4"
                        >
                          {t("room.answers.clear")}
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                </Card>
              </div>
            ) : null}

            {phase === "reveal" && question ? (
              <div className="grid gap-6 lg:grid-cols-[1.2fr_1fr]">
                <Card>
                  <h2 className="text-lg font-semibold">{t("room.reveal.title")}</h2>
                  <p className="mt-4 text-xl font-semibold text-slate-900">
                    {question.prompt}
                  </p>
                  <div className="mt-4 grid gap-2">
                    {question.options.map((option) => {
                      const isCorrect = option.id === room.game.correctOptionId;
                      const isChoice =
                        option.id === (state.answerResult?.yourChoice ?? currentAnswer);
                      return (
                        <div
                          key={option.id}
                          className={clsx(
                            "rounded-2xl border px-4 py-3 text-sm font-semibold",
                            isCorrect
                              ? "border-emerald-300 bg-emerald-50 text-emerald-900"
                              : isChoice
                                ? "border-amber-200 bg-amber-50 text-amber-900"
                                : "border-slate-200 bg-slate-50 text-slate-600"
                          )}
                        >
                          {option.id} · {option.text}
                        </div>
                      );
                    })}
                  </div>
                  <div className="mt-4 rounded-2xl border border-indigo-200 bg-indigo-50 px-4 py-3 text-sm text-indigo-900">
                    {state.answerResult
                      ? state.answerResult.isCorrect
                        ? t("room.reveal.correct", {
                            points: state.answerResult.pointsEarned,
                          })
                        : t("room.reveal.try", {
                            points: state.answerResult.pointsEarned,
                          })
                      : t("room.reveal.earned", {
                          points: room.game.lastPoints[state.playerId ?? ""] ?? 0,
                        })}
                  </div>
                </Card>

                <Card>
                  <h2 className="text-lg font-semibold">{t("room.leaderboard.title")}</h2>
                  <div className="mt-4 grid gap-3">
                    {leaderboardEntries.map((entry, idx) => (
                      <ScoreRow
                        key={entry.playerId}
                        rank={idx + 1}
                        nickname={entry.nickname}
                        avatar={entry.avatar}
                        score={entry.score}
                        highlight={entry.playerId === state.playerId}
                      />
                    ))}
                  </div>
                  {state.playerId ? (
                    <div className="mt-4 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-700">
                      {t("room.leaderboard.yourRank", {
                        rank: yourRank || "—",
                        score: yourScore,
                        change: rankChangeText ? ` · ${rankChangeText}` : "",
                      })}
                    </div>
                  ) : null}
                  {room.game.teamModeEnabled && teamStandings.length > 0 ? (
                    <div className="mt-4">
                      <p className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-500">
                        {t("room.leaderboard.teamStandings")}
                      </p>
                      <div className="mt-3 grid gap-2">
                        {teamStandings.map((team, idx) => (
                          <div
                            key={team.teamId}
                            className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-700"
                          >
                            {t("room.leaderboard.teamLine", {
                              rank: idx + 1,
                              team: team.teamName,
                              score: team.score,
                            })}
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : null}
                </Card>
              </div>
            ) : null}

            {phase === "leaderboard" ? (
              <Card>
                <h2 className="text-lg font-semibold">{t("room.leaderboard.title")}</h2>
                <p className="mt-2 text-sm text-slate-600">{t("room.leaderboard.roundScores")}</p>
                <div className="mt-4 grid gap-3 sm:grid-cols-2">
                  {leaderboardEntries.map((entry, idx) => (
                    <ScoreRow
                      key={entry.playerId}
                      rank={idx + 1}
                      nickname={entry.nickname}
                      avatar={entry.avatar}
                      score={entry.score}
                      highlight={entry.playerId === state.playerId}
                    />
                  ))}
                </div>
                {state.playerId ? (
                  <div className="mt-4 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-700">
                    {t("room.leaderboard.yourRank", {
                      rank: yourRank || "—",
                      score: yourScore,
                      change: rankChangeText ? ` · ${rankChangeText}` : "",
                    })}
                  </div>
                ) : null}
                {room.game.teamModeEnabled && teamStandings.length > 0 ? (
                  <div className="mt-4 grid gap-2">
                    {teamStandings.map((team, idx) => (
                      <div
                        key={team.teamId}
                        className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-700"
                      >
                        {t("room.leaderboard.teamLineVerbose", {
                          rank: idx + 1,
                          team: team.teamName,
                          score: team.score,
                        })}
                      </div>
                    ))}
                  </div>
                ) : null}
              </Card>
            ) : null}

            {phase === "finished" ? (
              <Card>
                <h2 className="text-lg font-semibold">{t("room.finished.title")}</h2>
                <p className="mt-2 text-sm text-slate-600">{t("room.finished.scores")}</p>
                <div className="mt-4 grid gap-3 sm:grid-cols-2">
                  {scoreboard.map((entry, idx) => (
                    <ScoreRow
                      key={entry.id}
                      rank={idx + 1}
                      nickname={entry.nickname}
                      avatar={entry.avatar}
                      score={entry.score}
                      highlight={entry.id === state.playerId}
                    />
                  ))}
                </div>
                {room.game.teamModeEnabled && teamStandings.length > 0 ? (
                  <div className="mt-4 grid gap-2">
                    <p className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-500">
                      {t("room.finished.teamPodium")}
                    </p>
                    {teamStandings.map((team, idx) => (
                      <div
                        key={team.teamId}
                        className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-700"
                      >
                        {t("room.leaderboard.teamLine", {
                          rank: idx + 1,
                          team: team.teamName,
                          score: team.score,
                        })}
                      </div>
                    ))}
                  </div>
                ) : null}
                {!meIsSpectator ? (
                  <div className="mt-4 rounded-2xl border border-indigo-200 bg-indigo-50 px-4 py-3 text-sm text-indigo-900">
                    {t("room.finished.rematchVotes", {
                      votes: rematchVotes.length,
                      required: rematchVotesRequired,
                    })}
                    <div className="mt-3 flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        onClick={() => handleVoteRematch(true)}
                        disabled={hasVotedRematch}
                      >
                        {hasVotedRematch ? t("room.finished.voted") : t("room.finished.vote")}
                      </Button>
                      {hasVotedRematch ? (
                        <Button size="sm" variant="secondary" onClick={() => handleVoteRematch(false)}>
                          {t("room.finished.removeVote")}
                        </Button>
                      ) : null}
                    </div>
                  </div>
                ) : null}
              </Card>
            ) : null}

            {isHost ? (
              <Card>
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <h2 className="text-lg font-semibold">{t("room.hostControls.title")}</h2>
                    <p className="mt-1 text-sm text-slate-600">
                      {t("room.hostControls.answers", {
                        count: room.game.answeredBy.length,
                        target: answerTargetCount,
                      })}
                    </p>
                  </div>
                  {phase !== "finished" ? (
                    <div className="flex flex-wrap gap-3">
                      {isPaused ? (
                        <Button variant="secondary" onClick={actions.resumeGame} className="min-h-12">
                          {t("room.hostControls.resume")}
                        </Button>
                      ) : (
                        <Button variant="secondary" onClick={actions.pauseGame} className="min-h-12">
                          {t("room.hostControls.pause")}
                        </Button>
                      )}
                      <Button onClick={actions.nextPhase} className="min-h-12">
                        {t("room.hostControls.next")}
                      </Button>
                      <Button variant="destructive" onClick={actions.endGame} className="min-h-12">
                        {t("room.hostControls.end")}
                      </Button>
                    </div>
                  ) : null}
                </div>

                {phase === "finished" ? (
                  <div className="mt-4 flex flex-wrap gap-3">
                    <Button variant="secondary" onClick={actions.quickResetGame}>
                      {t("room.hostControls.quickReset")}
                    </Button>
                    <Button onClick={actions.startGame}>{t("room.hostControls.restart")}</Button>
                  </div>
                ) : null}
              </Card>
            ) : null}
          </>
        )}
      </div>

      <QuizPicker
        open={quizPickerOpen}
        selectedTopicId={room.game.selectedTopicId}
        selectedQuestionCount={room.game.selectedQuestionCount}
        onClose={() => setQuizPickerOpen(false)}
        onSelect={handleSelectTopic}
      />

      {showJoinOverlay ? (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/60 px-4 py-6 backdrop-blur sm:items-center">
          <div
            ref={joinDialogRef}
            tabIndex={-1}
            className="max-h-[90vh] w-full max-w-lg overflow-auto rounded-[32px] bg-white p-6 shadow-2xl"
            role="dialog"
            aria-modal="true"
            aria-labelledby="join-room-title"
          >
            <p className="text-xs font-semibold uppercase tracking-[0.3em] text-slate-500">
              {t("room.joinOverlay.title")}
            </p>
            <h2 id="join-room-title" className="mt-2 text-2xl font-semibold text-slate-900">
              Room {roomCode}
            </h2>
            <p className="mt-1 text-sm text-slate-500">{t("room.joinOverlay.subtitle")}</p>
            <div className="mt-5 grid gap-4">
              <RoomCodeInput
                value={roomCode}
                onChange={() => {}}
                disabled
                label={t("room.joinOverlay.code")}
              />
              <input
                value={nicknameValue}
                onChange={(event) => setNickname(event.target.value)}
                placeholder={t("room.joinOverlay.nickname.placeholder")}
                className="min-h-12 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-base shadow-sm outline-none transition focus:border-slate-400"
              />
              {joinRequiresInvite ? (
                <input
                  value={inviteCodeInput}
                  onChange={(event) => setInviteCodeInput(event.target.value.toUpperCase())}
                  placeholder={t("room.joinOverlay.invite.placeholder")}
                  className="min-h-12 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-base tracking-widest shadow-sm outline-none transition focus:border-slate-400"
                />
              ) : null}
              <label className="inline-flex items-center gap-2 text-sm text-slate-700">
                <input
                  type="checkbox"
                  checked={joinAsSpectator}
                  onChange={(event) => setJoinAsSpectator(event.target.checked)}
                />
                {t("room.joinOverlay.spectator")}
              </label>
              {joinNeedsHostApproval ? (
                <div className="rounded-2xl border border-indigo-200 bg-indigo-50 px-4 py-3 text-xs text-indigo-900">
                  {t("room.joinOverlay.hostApproval")}
                </div>
              ) : null}
              {joinError ? (
                <div
                  className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700"
                  role="alert"
                >
                  {joinError}
                </div>
              ) : null}
              <div className="flex flex-wrap gap-3">
                <Button variant="secondary" onClick={() => router.push("/")}
                >
                  {t("room.joinOverlay.back")}
                </Button>
                <Button onClick={handleJoin} disabled={joinLoading} className="flex-1">
                  {joinLoading ? t("join.joining") : t("common.join")}
                </Button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {nicknameModalOpen ? (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/60 px-4 py-6 backdrop-blur sm:items-center">
          <div
            ref={nicknameDialogRef}
            tabIndex={-1}
            className="max-h-[90vh] w-full max-w-md overflow-auto rounded-[32px] bg-white p-6 shadow-2xl"
            role="dialog"
            aria-modal="true"
            aria-labelledby="nickname-modal-title"
          >
            <p className="text-xs font-semibold uppercase tracking-[0.3em] text-slate-500">
              {t("room.nicknameModal.title")}
            </p>
            <h2 id="nickname-modal-title" className="mt-2 text-2xl font-semibold text-slate-900">
              {t("room.nicknameModal.heading")}
            </h2>
            <p className="mt-1 text-sm text-slate-500">{t("room.nicknameModal.subtitle")}</p>
            <div className="mt-5 grid gap-4">
              <input
                value={nicknameValue}
                onChange={(event) => setNickname(event.target.value)}
                placeholder={t("room.joinOverlay.nickname.placeholder")}
                className="min-h-12 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-base shadow-sm outline-none transition focus:border-slate-400"
              />
              <div className="flex flex-wrap gap-3">
                <Button variant="secondary" onClick={() => setNicknameModalOpen(false)}>
                  {t("common.cancel")}
                </Button>
                <Button onClick={handleUpdateNickname} className="flex-1">
                  {t("common.save")}
                </Button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </main>
  );
}
