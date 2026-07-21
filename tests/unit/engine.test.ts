import { randomUUID } from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { QuizV2 } from "../../src/lib/quizzes/types";
import { ALL_ANSWERED_GRACE_MS, DISCONNECT_GRACE_MS } from "../../src/lib/rooms/config";
import {
  assignPlayerTeam,
  banPlayer,
  clearAnswer,
  createRoom,
  getRevealResults,
  getRoomSnapshot,
  getRoomState,
  getSession,
  joinRoom,
  kickPlayer,
  pauseGame,
  reconnectSession,
  reviewJoinRequest,
  resumeGame,
  setPlayerConnection,
  setSelectedQuiz,
  setSelectedTopic,
  startGame,
  submitAnswer,
  tickRooms,
  updateSettings,
  voteRematch,
} from "../../src/lib/rooms/engine";
import { resetIdentityStoreForTests } from "../../src/lib/identity/service";
import { roomStore } from "../../src/lib/rooms/store";

type TestRoom = {
  code: string;
  hostId: string;
  hostToken: string;
  playerIds: string[];
  playerTokens: string[];
};

async function clearRooms() {
  const codes = await roomStore.listRoomCodes();
  await Promise.all(codes.map((code) => roomStore.deleteRoom(code)));
}

function buildQuiz(id: string, questionCount = 1): QuizV2 {
  return {
    id,
    title: `quiz-${id}`,
    version: 2,
    questions: Array.from({ length: questionCount }, (_, index) => ({
      id: `q${index + 1}`,
      prompt: `Pergunta ${index + 1}`,
      options: [
        { id: "A", text: "A" },
        { id: "B", text: "B" },
      ],
      correctOptionId: "A",
      image: null,
    })),
  };
}

function buildSettings(
  overrides: Partial<{
    questionDurationSec: number;
    revealDurationSec: number;
    scoringMode: "none" | "flat" | "speed";
    minPlayersToStart: number;
    lateJoinPolicy: "spectator" | "next_question" | "blocked";
    roomPrivacy: "public" | "private" | "invite_only";
    hostApprovalRequired: boolean;
    inviteCode?: string;
    teamModeEnabled: boolean;
    teamCount: number;
  }> = {}
) {
  return {
    questionDurationSec: 20,
    revealDurationSec: 5,
    scoringMode: "speed" as const,
    minPlayersToStart: 2,
    lateJoinPolicy: "next_question" as const,
    roomPrivacy: "public" as const,
    hostApprovalRequired: false,
    teamModeEnabled: false,
    teamCount: 2,
    ...overrides,
  };
}

async function createRoomWithPlayers(totalPlayers = 2): Promise<TestRoom> {
  const tokens = Array.from({ length: totalPlayers }, () => randomUUID());
  const hostToken = tokens[0];
  const hostCreate = await createRoom(hostToken, "Host");
  if (!hostCreate.ok) {
    throw new Error(`createRoom failed: ${hostCreate.error.code}`);
  }

  const { code } = hostCreate.room;
  for (let i = 1; i < totalPlayers; i += 1) {
    const joined = await joinRoom(code, tokens[i], `Player ${i}`);
    if (!joined.ok) {
      throw new Error(`joinRoom failed: ${joined.error.code}`);
    }
  }

  const sessions = await Promise.all(tokens.map((token) => getSession(token)));
  return {
    code,
    hostId: sessions[0].playerId,
    hostToken,
    playerIds: sessions.map((session) => session.playerId),
    playerTokens: tokens,
  };
}

beforeEach(async () => {
  await clearRooms();
  await resetIdentityStoreForTests();
});

afterEach(async () => {
  vi.useRealTimers();
  await clearRooms();
  await resetIdentityStoreForTests();
});

describe("room engine correctness", () => {
  it("stores a host topic selection and its game length", async () => {
    const room = await createRoomWithPlayers(2);

    const selected = await setSelectedTopic(room.code, room.hostId, "universo", 15);
    expect(selected.ok).toBe(true);
    expect(selected.ok && selected.room.game.selectedTopicId).toBe("universo");
    expect(selected.ok && selected.room.game.selectedQuestionCount).toBe(15);
    expect(selected.ok && selected.room.game.selectedQuizId).toBeNull();

    const denied = await setSelectedTopic(room.code, room.playerIds[1], "ciencia", 10);
    expect(denied.ok).toBe(false);
  });

  it("enforces canonical phase order from countdown to finished", async () => {
    vi.useFakeTimers();
    let now = 1_700_000_000_000;
    vi.setSystemTime(now);

    const room = await createRoomWithPlayers(2);
    const quiz = buildQuiz("phase-order", 1);

    const selected = await setSelectedQuiz(room.code, room.hostId, quiz.id);
    expect(selected.ok).toBe(true);

    const started = await startGame(room.code, room.hostId, quiz);
    expect(started.ok).toBe(true);
    expect(started.ok && started.room.game.phase).toBe("countdown");

    const countdownMs = started.ok ? started.room.game.countdownDurationSec * 1000 + 1 : 0;
    now += countdownMs;
    vi.setSystemTime(now);
    await tickRooms(now);

    let state = await getRoomState(room.code);
    expect(state?.game.phase).toBe("question");

    const hostAnswer = await submitAnswer(room.code, room.playerIds[0], "A");
    const playerAnswer = await submitAnswer(room.code, room.playerIds[1], "B");
    expect(hostAnswer.ok).toBe(true);
    expect(playerAnswer.ok).toBe(true);

    state = await getRoomState(room.code);
    expect(state?.game.phase).toBe("question");
    expect(state?.game.phaseEndsAt).toBe(now + ALL_ANSWERED_GRACE_MS);

    now += ALL_ANSWERED_GRACE_MS + 1;
    vi.setSystemTime(now);
    await tickRooms(now);
    state = await getRoomState(room.code);
    expect(state?.game.phase).toBe("locked");

    const lockMs = (state?.game.lockDurationSec ?? 0) * 1000 + 1;
    now += lockMs;
    vi.setSystemTime(now);
    await tickRooms(now);
    state = await getRoomState(room.code);
    expect(state?.game.phase).toBe("reveal");

    const revealMs = (state?.game.revealDurationSec ?? 0) * 1000 + 1;
    now += revealMs;
    vi.setSystemTime(now);
    await tickRooms(now);
    state = await getRoomState(room.code);
    expect(state?.game.phase).toBe("leaderboard");

    const leaderboardMs = (state?.game.leaderboardDurationSec ?? 0) * 1000 + 1;
    now += leaderboardMs;
    vi.setSystemTime(now);
    await tickRooms(now);
    state = await getRoomState(room.code);
    expect(state?.game.phase).toBe("finished");
  });

  it.each([
    { mode: "none", expectedFirst: 0, expectedSecond: 0 },
    { mode: "flat", expectedFirst: 1000, expectedSecond: 1000 },
    { mode: "speed", expectedFirst: 1475, expectedSecond: 1425 },
  ] as const)(
    "applies %s scoring rules deterministically",
    async ({ mode, expectedFirst, expectedSecond }) => {
      vi.useFakeTimers();
      let now = 1_700_000_000_000;
      vi.setSystemTime(now);

      const room = await createRoomWithPlayers(2);
      const quiz = buildQuiz(`score-${mode}`, 1);

      const selected = await setSelectedQuiz(room.code, room.hostId, quiz.id);
      expect(selected.ok).toBe(true);

      const settings = await updateSettings(
        room.code,
        room.hostId,
        buildSettings({
          questionDurationSec: 20,
          revealDurationSec: 5,
          scoringMode: mode,
          minPlayersToStart: 2,
        })
      );
      expect(settings.ok).toBe(true);

      const started = await startGame(room.code, room.hostId, quiz);
      expect(started.ok).toBe(true);
      now += (started.ok ? started.room.game.countdownDurationSec * 1000 : 0) + 1;
      vi.setSystemTime(now);
      await tickRooms(now);

      const questionStart = now;
      now = questionStart + 1000;
      vi.setSystemTime(now);
      const firstAnswer = await submitAnswer(room.code, room.playerIds[0], "A");
      expect(firstAnswer.ok).toBe(true);

      now = questionStart + 3000;
      vi.setSystemTime(now);
      const secondAnswer = await submitAnswer(room.code, room.playerIds[1], "A");
      expect(secondAnswer.ok).toBe(true);

      const locked = await getRoomState(room.code);
      expect(locked?.game.phase).toBe("question");

      now += ALL_ANSWERED_GRACE_MS + 1;
      vi.setSystemTime(now);
      await tickRooms(now);

      const lockedState = await getRoomState(room.code);
      expect(lockedState?.game.phase).toBe("locked");

      now += (lockedState?.game.lockDurationSec ?? 0) * 1000 + 1;
      vi.setSystemTime(now);
      await tickRooms(now);

      const revealed = await getRoomState(room.code);
      expect(revealed?.game.phase).toBe("reveal");
      expect(revealed?.game.scores[room.playerIds[0]] ?? 0).toBe(expectedFirst);
      expect(revealed?.game.scores[room.playerIds[1]] ?? 0).toBe(expectedSecond);

      if (mode === "speed") {
        expect((revealed?.game.scores[room.playerIds[0]] ?? 0)).toBeGreaterThan(
          revealed?.game.scores[room.playerIds[1]] ?? 0
        );
      }
    }
  );

  it("builds reveal results in one read for all players", async () => {
    vi.useFakeTimers();
    let now = 1_700_000_000_000;
    vi.setSystemTime(now);

    const room = await createRoomWithPlayers(2);
    const quiz = buildQuiz("reveal-results", 1);

    const selected = await setSelectedQuiz(room.code, room.hostId, quiz.id);
    expect(selected.ok).toBe(true);

    const started = await startGame(room.code, room.hostId, quiz);
    expect(started.ok).toBe(true);
    now += (started.ok ? started.room.game.countdownDurationSec * 1000 : 0) + 1;
    vi.setSystemTime(now);
    await tickRooms(now);

    const hostAnswer = await submitAnswer(room.code, room.playerIds[0], "A");
    const playerAnswer = await submitAnswer(room.code, room.playerIds[1], "B");
    expect(hostAnswer.ok).toBe(true);
    expect(playerAnswer.ok).toBe(true);

    now += ALL_ANSWERED_GRACE_MS + 1;
    vi.setSystemTime(now);
    await tickRooms(now);

    const locked = await getRoomState(room.code);
    now += (locked?.game.lockDurationSec ?? 0) * 1000 + 1;
    vi.setSystemTime(now);
    await tickRooms(now);

    const revealResults = await getRevealResults(room.code);
    expect(revealResults).toBeTruthy();
    expect(revealResults?.correctKey).toBe("A");
    expect(revealResults?.byPlayer[room.playerIds[0]]?.isCorrect).toBe(true);
    expect(revealResults?.byPlayer[room.playerIds[0]]?.pointsEarned).toBeGreaterThan(0);
    expect(revealResults?.byPlayer[room.playerIds[1]]?.isCorrect).toBe(false);
    expect(revealResults?.byPlayer[room.playerIds[1]]?.pointsEarned).toBe(0);
  });

  it("allows kicked players to rejoin with the same token", async () => {
    const room = await createRoomWithPlayers(2);

    const kicked = await kickPlayer(room.code, room.hostId, room.playerIds[1]);
    expect(kicked.ok).toBe(true);

    const rejoin = await joinRoom(room.code, room.playerTokens[1], "Player 1");
    expect(rejoin.ok).toBe(true);
  });

  it("blocks banned players from rejoining with the same token", async () => {
    const room = await createRoomWithPlayers(2);

    const banned = await banPlayer(room.code, room.hostId, room.playerIds[1]);
    expect(banned.ok).toBe(true);

    const rejoin = await joinRoom(room.code, room.playerTokens[1], "Player 1");
    expect(rejoin.ok).toBe(false);
    if (rejoin.ok) {
      throw new Error("Expected banned player rejoin to fail");
    }
    expect(rejoin.error).toMatchObject({
      code: "FORBIDDEN",
      message: "You have been banned from this room.",
    });
  });

  it("rejects answers after question timeout", async () => {
    vi.useFakeTimers();
    let now = 1_700_000_000_000;
    vi.setSystemTime(now);

    const room = await createRoomWithPlayers(2);
    const quiz = buildQuiz("late-answer", 1);

    const selected = await setSelectedQuiz(room.code, room.hostId, quiz.id);
    expect(selected.ok).toBe(true);

    const settings = await updateSettings(
      room.code,
      room.hostId,
      buildSettings({
        questionDurationSec: 5,
        revealDurationSec: 5,
        scoringMode: "flat",
        minPlayersToStart: 2,
      })
    );
    expect(settings.ok).toBe(true);

    const started = await startGame(room.code, room.hostId, quiz);
    expect(started.ok).toBe(true);

    now += (started.ok ? started.room.game.countdownDurationSec * 1000 : 0) + 1;
    vi.setSystemTime(now);
    await tickRooms(now);

    const state = await getRoomState(room.code);
    const questionDurationMs = (state?.game.questionDurationSec ?? 0) * 1000;
    now += questionDurationMs + 1;
    vi.setSystemTime(now);

    const result = await submitAnswer(room.code, room.playerIds[0], "A");
    expect(result.ok).toBe(false);
    expect(!result.ok && result.error.code).toBe("QUESTION_CLOSED");
  });

  it("restores reconnecting player mid-question", async () => {
    vi.useFakeTimers();
    let now = 1_700_000_000_000;
    vi.setSystemTime(now);

    const room = await createRoomWithPlayers(2);
    const quiz = buildQuiz("reconnect", 1);

    const selected = await setSelectedQuiz(room.code, room.hostId, quiz.id);
    expect(selected.ok).toBe(true);

    const started = await startGame(room.code, room.hostId, quiz);
    expect(started.ok).toBe(true);
    now += (started.ok ? started.room.game.countdownDurationSec * 1000 : 0) + 1;
    vi.setSystemTime(now);
    await tickRooms(now);

    const reconnectingPlayerId = room.playerIds[1];
    const reconnectingToken = room.playerTokens[1];

    await setPlayerConnection(room.code, reconnectingPlayerId, false);
    const disconnectedState = await getRoomState(room.code);
    expect(disconnectedState?.players.find((player) => player.id === reconnectingPlayerId)?.connected).toBe(false);

    const reconnected = await reconnectSession(reconnectingToken, room.code);
    expect(reconnected.ok).toBe(true);
    expect(reconnected.room?.players.find((player) => player.id === reconnectingPlayerId)?.connected).toBe(true);

    const answer = await submitAnswer(room.code, reconnectingPlayerId, "A");
    expect(answer.ok).toBe(true);
  });

  it("lets players clear an answer during the all-answered grace window", async () => {
    vi.useFakeTimers();
    let now = 1_700_000_000_000;
    vi.setSystemTime(now);

    const room = await createRoomWithPlayers(2);
    const quiz = buildQuiz("clear-answer", 1);

    await setSelectedQuiz(room.code, room.hostId, quiz.id);
    const started = await startGame(room.code, room.hostId, quiz);
    expect(started.ok).toBe(true);

    now += (started.ok ? started.room.game.countdownDurationSec * 1000 : 0) + 1;
    vi.setSystemTime(now);
    await tickRooms(now);

    await submitAnswer(room.code, room.playerIds[0], "A");
    await submitAnswer(room.code, room.playerIds[1], "B");

    let state = await getRoomState(room.code);
    expect(state?.game.phase).toBe("question");
    expect(state?.game.answeredBy).toHaveLength(2);
    expect(state?.game.phaseEndsAt).toBe(now + ALL_ANSWERED_GRACE_MS);

    now += 1000;
    vi.setSystemTime(now);
    const cleared = await clearAnswer(room.code, room.playerIds[1]);
    expect(cleared.ok).toBe(true);

    state = await getRoomState(room.code);
    expect(state?.game.phase).toBe("question");
    expect(state?.game.answeredBy).toEqual([room.playerIds[0]]);
    expect(state?.game.phaseEndsAt).toBeGreaterThan(now + ALL_ANSWERED_GRACE_MS);
  });

  it("preserves and reapplies timer values across pause/resume", async () => {
    vi.useFakeTimers();
    let now = 1_700_000_000_000;
    vi.setSystemTime(now);

    const room = await createRoomWithPlayers(2);
    const quiz = buildQuiz("pause-resume", 1);

    const selected = await setSelectedQuiz(room.code, room.hostId, quiz.id);
    expect(selected.ok).toBe(true);
    const settings = await updateSettings(
      room.code,
      room.hostId,
      buildSettings({
        questionDurationSec: 10,
        revealDurationSec: 5,
        scoringMode: "flat",
        minPlayersToStart: 2,
      })
    );
    expect(settings.ok).toBe(true);

    const started = await startGame(room.code, room.hostId, quiz);
    expect(started.ok).toBe(true);
    now += (started.ok ? started.room.game.countdownDurationSec * 1000 : 0) + 1;
    vi.setSystemTime(now);
    await tickRooms(now);

    now += 2000;
    vi.setSystemTime(now);
    const paused = await pauseGame(room.code, room.hostId);
    expect(paused.ok).toBe(true);

    const pausedSnapshot = await getRoomSnapshot(room.code, room.hostId);
    expect(pausedSnapshot?.room.game.paused).toBe(true);
    const remainingWhilePaused = pausedSnapshot?.room.game.pauseRemainingMs ?? 0;
    expect(remainingWhilePaused).toBeGreaterThan(0);

    now += 50_000;
    vi.setSystemTime(now);
    await tickRooms(now);
    const stillPaused = await getRoomState(room.code);
    expect(stillPaused?.game.phase).toBe("question");
    expect(stillPaused?.game.paused).toBe(true);

    const resumed = await resumeGame(room.code, room.hostId);
    expect(resumed.ok).toBe(true);
    const resumedSnapshot = await getRoomSnapshot(room.code, room.hostId);
    expect(resumedSnapshot?.room.game.paused).toBe(false);

    now += remainingWhilePaused + 1;
    vi.setSystemTime(now);
    await tickRooms(now);

    const locked = await getRoomState(room.code);
    expect(locked?.game.phase).toBe("locked");
  });

  it("requires the configured minimum connected players before game start", async () => {
    const room = await createRoomWithPlayers(2);
    const quiz = buildQuiz("min-players", 1);

    const selected = await setSelectedQuiz(room.code, room.hostId, quiz.id);
    expect(selected.ok).toBe(true);

    const settings = await updateSettings(
      room.code,
      room.hostId,
      buildSettings({
        questionDurationSec: 20,
        revealDurationSec: 5,
        scoringMode: "speed",
        minPlayersToStart: 2,
      })
    );
    expect(settings.ok).toBe(true);

    await setPlayerConnection(room.code, room.playerIds[1], false);
    const tooEarly = await startGame(room.code, room.hostId, quiz);
    expect(tooEarly.ok).toBe(false);
    expect(!tooEarly.ok && tooEarly.error.code).toBe("TOO_EARLY");

    await setPlayerConnection(room.code, room.playerIds[1], true);
    const started = await startGame(room.code, room.hostId, quiz);
    expect(started.ok).toBe(true);
  });

  it("keeps late joiners out of the current question and enrolls them on the next one", async () => {
    vi.useFakeTimers();
    let now = 1_700_000_000_000;
    vi.setSystemTime(now);

    const room = await createRoomWithPlayers(2);
    const quiz = buildQuiz("late-join-next-question", 2);

    const selected = await setSelectedQuiz(room.code, room.hostId, quiz.id);
    expect(selected.ok).toBe(true);
    const started = await startGame(room.code, room.hostId, quiz);
    expect(started.ok).toBe(true);

    now += (started.ok ? started.room.game.countdownDurationSec * 1000 : 0) + 1;
    vi.setSystemTime(now);
    await tickRooms(now);

    const lateToken = randomUUID();
    const lateJoin = await joinRoom(room.code, lateToken, "Late Player");
    expect(lateJoin.ok).toBe(true);
    if (!lateJoin.ok) return;

    const latePlayerId = (await getSession(lateToken)).playerId;
    const midQuestionAttempt = await submitAnswer(room.code, latePlayerId, "A");
    expect(midQuestionAttempt.ok).toBe(false);
    expect(!midQuestionAttempt.ok && midQuestionAttempt.error.code).toBe("QUESTION_CLOSED");

    const snapshot = await getRoomSnapshot(room.code, latePlayerId);
    expect(snapshot?.room.game.waitingForNextQuestionBy.includes(latePlayerId)).toBe(true);

    await submitAnswer(room.code, room.playerIds[0], "A");
    await submitAnswer(room.code, room.playerIds[1], "B");

    let state = await getRoomState(room.code);
    now += ALL_ANSWERED_GRACE_MS + 1;
    vi.setSystemTime(now);
    await tickRooms(now);

    state = await getRoomState(room.code);
    now += (state?.game.lockDurationSec ?? 0) * 1000 + 1;
    vi.setSystemTime(now);
    await tickRooms(now);

    state = await getRoomState(room.code);
    now += (state?.game.revealDurationSec ?? 0) * 1000 + 1;
    vi.setSystemTime(now);
    await tickRooms(now);

    state = await getRoomState(room.code);
    now += (state?.game.leaderboardDurationSec ?? 0) * 1000 + 1;
    vi.setSystemTime(now);
    await tickRooms(now);

    state = await getRoomState(room.code);
    now += (state?.game.countdownDurationSec ?? 0) * 1000 + 1;
    vi.setSystemTime(now);
    await tickRooms(now);

    const nextQuestionAnswer = await submitAnswer(room.code, latePlayerId, "A");
    expect(nextQuestionAnswer.ok).toBe(true);
  });

  it("supports spectator late-join policy and blocks spectator answers", async () => {
    vi.useFakeTimers();
    let now = 1_700_000_000_000;
    vi.setSystemTime(now);

    const room = await createRoomWithPlayers(2);
    const quiz = buildQuiz("late-join-spectator", 2);

    await setSelectedQuiz(room.code, room.hostId, quiz.id);
    await updateSettings(
      room.code,
      room.hostId,
      buildSettings({ lateJoinPolicy: "spectator" })
    );
    const started = await startGame(room.code, room.hostId, quiz);
    expect(started.ok).toBe(true);

    now += (started.ok ? started.room.game.countdownDurationSec * 1000 : 0) + 1;
    vi.setSystemTime(now);
    await tickRooms(now);

    const lateToken = randomUUID();
    const lateJoin = await joinRoom(room.code, lateToken, "Spectator Late");
    expect(lateJoin.ok).toBe(true);
    if (!lateJoin.ok) return;

    const latePlayerId = (await getSession(lateToken)).playerId;
    const state = await getRoomState(room.code);
    const latePlayer = state?.players.find((player) => player.id === latePlayerId);
    expect(latePlayer?.role).toBe("spectator");

    const answerAttempt = await submitAnswer(room.code, latePlayerId, "A");
    expect(answerAttempt.ok).toBe(false);
    expect(!answerAttempt.ok && answerAttempt.error.code).toBe("FORBIDDEN");
  });

  it("blocks late joins when late-join policy is blocked", async () => {
    vi.useFakeTimers();
    let now = 1_700_000_000_000;
    vi.setSystemTime(now);

    const room = await createRoomWithPlayers(2);
    const quiz = buildQuiz("late-join-blocked", 1);

    await setSelectedQuiz(room.code, room.hostId, quiz.id);
    await updateSettings(
      room.code,
      room.hostId,
      buildSettings({ lateJoinPolicy: "blocked" })
    );
    const started = await startGame(room.code, room.hostId, quiz);
    expect(started.ok).toBe(true);

    now += (started.ok ? started.room.game.countdownDurationSec * 1000 : 0) + 1;
    vi.setSystemTime(now);
    await tickRooms(now);

    const lateJoin = await joinRoom(room.code, randomUUID(), "Blocked Late");
    expect(lateJoin.ok).toBe(false);
    expect(!lateJoin.ok && lateJoin.error.code).toBe("LATE_JOIN_BLOCKED");
  });

  it("tracks team standings when team mode is enabled", async () => {
    vi.useFakeTimers();
    let now = 1_700_000_000_000;
    vi.setSystemTime(now);

    const room = await createRoomWithPlayers(3);
    const quiz = buildQuiz("team-mode", 1);
    await setSelectedQuiz(room.code, room.hostId, quiz.id);
    await updateSettings(
      room.code,
      room.hostId,
      buildSettings({ teamModeEnabled: true, teamCount: 2, scoringMode: "flat" })
    );

    await assignPlayerTeam(room.code, room.hostId, room.playerIds[0], "A");
    await assignPlayerTeam(room.code, room.hostId, room.playerIds[1], "A");
    await assignPlayerTeam(room.code, room.hostId, room.playerIds[2], "B");

    const started = await startGame(room.code, room.hostId, quiz);
    expect(started.ok).toBe(true);

    now += (started.ok ? started.room.game.countdownDurationSec * 1000 : 0) + 1;
    vi.setSystemTime(now);
    await tickRooms(now);

    await submitAnswer(room.code, room.playerIds[0], "A");
    await submitAnswer(room.code, room.playerIds[1], "A");
    await submitAnswer(room.code, room.playerIds[2], "B");

    let state = await getRoomState(room.code);
    now += ALL_ANSWERED_GRACE_MS + 1;
    vi.setSystemTime(now);
    await tickRooms(now);

    state = await getRoomState(room.code);
    now += (state?.game.lockDurationSec ?? 0) * 1000 + 1;
    vi.setSystemTime(now);
    await tickRooms(now);
    state = await getRoomState(room.code);

    const teamA = state?.game.teamStandings.find((entry) => entry.teamId === "A");
    const teamB = state?.game.teamStandings.find((entry) => entry.teamId === "B");
    expect(teamA?.score).toBe(2000);
    expect(teamB?.score).toBe(0);
  });

  it("supports host approval flow and rematch voting", async () => {
    vi.useFakeTimers();
    let now = 1_700_000_000_000;
    vi.setSystemTime(now);

    const room = await createRoomWithPlayers(2);
    const quiz = buildQuiz("approval-rematch", 1);

    await setSelectedQuiz(room.code, room.hostId, quiz.id);
    await updateSettings(
      room.code,
      room.hostId,
      buildSettings({ hostApprovalRequired: true })
    );

    const pendingToken = randomUUID();
    const pendingJoin = await joinRoom(room.code, pendingToken, "Needs Approval");
    expect(pendingJoin.ok).toBe(false);
    expect(!pendingJoin.ok && pendingJoin.error.code).toBe("JOIN_APPROVAL_PENDING");

    const pendingPlayerId = (await getSession(pendingToken)).playerId;
    const approved = await reviewJoinRequest(room.code, room.hostId, pendingPlayerId, true);
    expect(approved.ok).toBe(true);

    const started = await startGame(room.code, room.hostId, quiz);
    expect(started.ok).toBe(true);
    now += (started.ok ? started.room.game.countdownDurationSec * 1000 : 0) + 1;
    vi.setSystemTime(now);
    await tickRooms(now);

    await submitAnswer(room.code, room.playerIds[0], "A");
    await submitAnswer(room.code, room.playerIds[1], "A");
    await submitAnswer(room.code, pendingPlayerId, "A");

    let state = await getRoomState(room.code);
    now += ALL_ANSWERED_GRACE_MS + 1;
    vi.setSystemTime(now);
    await tickRooms(now);

    state = await getRoomState(room.code);
    now += (state?.game.lockDurationSec ?? 0) * 1000 + 1;
    vi.setSystemTime(now);
    await tickRooms(now);
    state = await getRoomState(room.code);
    now += (state?.game.revealDurationSec ?? 0) * 1000 + 1;
    vi.setSystemTime(now);
    await tickRooms(now);
    state = await getRoomState(room.code);
    now += (state?.game.leaderboardDurationSec ?? 0) * 1000 + 1;
    vi.setSystemTime(now);
    await tickRooms(now);

    const finished = await getRoomState(room.code);
    expect(finished?.game.phase).toBe("finished");

    const vote1 = await voteRematch(room.code, room.playerIds[0], true);
    expect(vote1.ok).toBe(true);
    const vote2 = await voteRematch(room.code, room.playerIds[1], true);
    expect(vote2.ok).toBe(true);
    const freshQuiz = buildQuiz("fresh-rematch", 1);
    freshQuiz.questions[0].prompt = "Fresh rematch question";
    const vote3 = await voteRematch(room.code, pendingPlayerId, true, freshQuiz);
    expect(vote3.ok).toBe(true);
    if (vote3.ok) {
      expect(vote3.room.game.phase).toBe("countdown");
      now += vote3.room.game.countdownDurationSec * 1000 + 1;
      vi.setSystemTime(now);
      await tickRooms(now);
      const rematch = await getRoomState(room.code);
      expect(rematch?.game.question?.prompt).toBe("Fresh rematch question");
    }
  });

  it("hands host role to next connected player after disconnect grace", async () => {
    vi.useFakeTimers();
    let now = 1_700_000_000_000;
    vi.setSystemTime(now);

    const room = await createRoomWithPlayers(3);
    const originalHost = room.playerIds[0];
    const expectedNewHost = room.playerIds[1];

    await setPlayerConnection(room.code, originalHost, false);
    const disconnectedState = await getRoomState(room.code);
    expect(disconnectedState?.players.find((player) => player.id === originalHost)?.connected).toBe(false);

    now += DISCONNECT_GRACE_MS + 1;
    vi.setSystemTime(now);
    await tickRooms(now);

    const state = await getRoomState(room.code);
    expect(state?.hostId).toBe(expectedNewHost);
    expect(state?.players.some((player) => player.id === originalHost)).toBe(false);
  });
});
