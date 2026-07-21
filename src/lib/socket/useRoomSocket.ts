"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  LateJoinPolicy,
  RoomAck,
  RoomPrivacy,
  RoomState,
  ScoringMode,
  TeamId,
} from "../realtime/events";
import {
  connectSocket,
  getSocket,
  getStoredNickname,
  peekStoredToken,
  requestAuth,
  setStoredNickname,
  setStoredRoomCode,
  subscribe,
  subscribeConnectionStatus,
} from "./client";

type ConnectionStatus = "connected" | "reconnecting" | "disconnected";

export type LeaderboardSnapshot = {
  topN: Array<{ playerId: string; nickname: string; avatar: string; score: number }>;
  full: Array<{ playerId: string; nickname: string; avatar: string; score: number }>;
  you: { rank: number; score: number } | null;
  teamTopN: Array<{ teamId: TeamId; teamName: string; score: number }>;
  yourTeam: { teamId: TeamId; teamName: string; rank: number; score: number } | null;
};

export type AnswerResult = {
  correctKey: string | null;
  yourChoice: string | null;
  pointsEarned: number;
  isCorrect: boolean;
};

export type RoomSocketState = {
  room: RoomState | null;
  playerId: string | null;
  timeRemainingMs: number;
  snapshotVersion: number;
  yourAnswer: string | null;
  answerResult: AnswerResult | null;
  leaderboard: LeaderboardSnapshot | null;
  roomError: string | null;
  roomErrorCode?: string;
  gameError: string | null;
};

const ROOM_SOCKET_TIMEOUT_MS = 15_000;

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string) {
  return new Promise<T>((resolve, reject) => {
    const timeoutId = window.setTimeout(() => reject(new Error(message)), timeoutMs);

    promise.then(
      (value) => {
        window.clearTimeout(timeoutId);
        resolve(value);
      },
      (error: unknown) => {
        window.clearTimeout(timeoutId);
        reject(error);
      }
    );
  });
}

export function useRoomSocket(code: string) {
  const [bootstrapped, setBootstrapped] = useState(false);
  const [state, setState] = useState<RoomSocketState>({
    room: null,
    playerId: null,
    timeRemainingMs: 0,
    snapshotVersion: 0,
    yourAnswer: null,
    answerResult: null,
    leaderboard: null,
    roomError: null,
    roomErrorCode: undefined,
    gameError: null,
  });
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>(
    "disconnected"
  );

  const lastPhaseChangeRef = useRef<number | null>(null);
  const playerIdRef = useRef<string | null>(null);

  useEffect(() => {
    playerIdRef.current = state.playerId;
  }, [state.playerId]);

  useEffect(() => {
    let active = true;

    async function restoreSession() {
      setBootstrapped(false);
      let roomExists = true;
      try {
        try {
          const res = await fetch(`/api/rooms/${encodeURIComponent(code)}/exists`);
          if (res.ok) {
            const data = (await res.json()) as { exists: boolean };

            if (!active) return;

            if (!data.exists) {
              setState((prev) => ({
                ...prev,
                room: null,
                roomError: "This room no longer exists.",
                roomErrorCode: "ROOM_NOT_FOUND",
              }));
              roomExists = false;
              return;
            }
          }
        } catch {
          // Allow the websocket bootstrap path to continue when the probe route
          // is temporarily unavailable in development.
        }
        if (!roomExists || !active) {
          return;
        }

        const storedToken = peekStoredToken();
        if (!storedToken) {
          setState((prev) => ({ ...prev, playerId: null }));
          return;
        }

        await connectSocket({ code, nickname: getStoredNickname() || undefined });
        const auth = await requestAuth({ code });

        if (!active) return;

        setState((prev) => ({ ...prev, playerId: auth.playerId ?? null }));
      } catch {
        // Keep the manual join flow available when automatic auth fails.
      } finally {
        if (active) {
          setBootstrapped(true);
        }
      }
    }

    void restoreSession();

    return () => {
      active = false;
    };
  }, [code]);

  useEffect(() => {
    const offSnapshot = subscribe("room:snapshot", (payload) => {
      if (payload.room.code !== code) return;
      setState((prev) => {
        const phaseChanged = payload.room.game.phaseChangeId !== lastPhaseChangeRef.current;
        if (phaseChanged) {
          lastPhaseChangeRef.current = payload.room.game.phaseChangeId;
        }
        const shouldResetAnswer =
          phaseChanged &&
          (payload.room.game.phase === "countdown" ||
            payload.room.game.phase === "question");
        const shouldResetLeaderboard =
          phaseChanged &&
          (payload.room.game.phase === "countdown" ||
            payload.room.game.phase === "question" ||
            payload.room.game.phase === "locked");
        const isAnswered = payload.room.game.answeredBy.includes(
          playerIdRef.current ?? ""
        );
        return {
          ...prev,
          room: payload.room,
          timeRemainingMs: payload.timeRemainingMs ?? 0,
          snapshotVersion: prev.snapshotVersion + 1,
          roomError: null,
          roomErrorCode: undefined,
          gameError: null,
          yourAnswer:
            payload.yourAnswer !== undefined
              ? payload.yourAnswer.submitted
                ? payload.yourAnswer.optionKey
                : null
              : shouldResetAnswer && !isAnswered
                ? null
                : prev.yourAnswer,
          answerResult: shouldResetAnswer ? null : prev.answerResult,
          leaderboard: shouldResetLeaderboard ? null : prev.leaderboard,
        };
      });
    });
    const offRoomError = subscribe("room:error", (payload) => {
      setState((prev) => ({
        ...prev,
        roomError: payload.message,
        roomErrorCode: payload.code,
      }));
    });
    const offGameError = subscribe("game:error", (payload) => {
      setState((prev) => {
        if (payload.code === "QUESTION_CLOSED" && prev.room?.game.phase !== "question") {
          return prev;
        }
        return { ...prev, gameError: payload.message };
      });
    });
    const offTick = subscribe("game:tick", (payload) => {
      setState((prev) => ({ ...prev, timeRemainingMs: payload.timeRemainingMs ?? 0 }));
    });
    const offAnswerResult = subscribe("answer:result", (payload) => {
      setState((prev) => ({ ...prev, answerResult: payload }));
    });
    const offLeaderboard = subscribe("leaderboard:update", (payload) => {
      setState((prev) => ({
        ...prev,
        leaderboard: {
          topN: payload.topN,
          full: payload.full ?? payload.topN,
          you: payload.you ?? null,
          teamTopN: payload.teamTopN ?? [],
          yourTeam: payload.yourTeam ?? null,
        },
      }));
    });
    const offStatus = subscribeConnectionStatus(setConnectionStatus);

    return () => {
      offSnapshot();
      offRoomError();
      offGameError();
      offTick();
      offAnswerResult();
      offLeaderboard();
      offStatus();
    };
  }, [code]);

  const me = useMemo(() => {
    if (!state.room || !state.playerId) return null;
    return state.room.players.find((player) => player.id === state.playerId) ?? null;
  }, [state.room, state.playerId]);

  const isHost = Boolean(
    state.room?.hostId && state.playerId && state.room.hostId === state.playerId
  );

  const applyRoomAck = useCallback((res: RoomAck) => {
    if (!res.ok) return res;
    setState((prev) => ({ ...prev, room: res.room }));
    return res;
  }, []);

  const joinRoom = useCallback(
    async (nickname: string, options?: { inviteCode?: string; asSpectator?: boolean }) => {
      const trimmed = nickname.trim();
      if (!trimmed) {
        return {
          ok: false,
          error: { code: "NICKNAME_REQUIRED", message: "Enter a nickname." },
        } satisfies RoomAck;
      }
      setStoredNickname(trimmed);
      try {
        const s = await withTimeout(
          connectSocket({ code, nickname: trimmed }),
          ROOM_SOCKET_TIMEOUT_MS,
          "ROOM_JOIN_CONNECT_TIMEOUT"
        );
        const auth = await withTimeout(
          requestAuth({ code, nickname: trimmed }),
          ROOM_SOCKET_TIMEOUT_MS,
          "ROOM_JOIN_AUTH_TIMEOUT"
        );
        setState((prev) => ({ ...prev, playerId: auth.playerId ?? prev.playerId }));
        return await new Promise<RoomAck>((resolve) => {
          s.emit("room:join", { code, nickname: trimmed, ...options }, (res) => {
            if (res.ok) {
              setStoredRoomCode(res.room.code);
              setState((prev) => ({ ...prev, room: res.room }));
            }
            resolve(res);
          });
        });
      } catch {
        return {
          ok: false,
          error: { code: "SERVER_ERROR", message: "Failed to connect. Please try again." },
        } satisfies RoomAck;
      }
    },
    [code]
  );

  const leaveRoom = useCallback(async () => {
    const s = getSocket();

    await new Promise<void>((resolve) => {
      s.emit("room:leave", { code }, () => resolve());
    });

    setStoredRoomCode("");

    setState((prev) => ({
      ...prev,
      room: null,
      roomError: null,
      roomErrorCode: undefined,
      gameError: null,
      timeRemainingMs: 0,
      yourAnswer: null,
      answerResult: null,
      leaderboard: null,
    }));
  }, [code]);

  const updateNickname = useCallback(
    async (nickname: string) => {
      const trimmed = nickname.trim();
      if (!trimmed) return null;
      const s = getSocket();
      return new Promise<RoomAck>((resolve) => {
        s.emit(
          "player:updateNickname",
          { code, nickname: trimmed },
          (res) => {
            if (res.ok) {
              setStoredNickname(trimmed);
              setState((prev) => ({ ...prev, room: res.room }));
            }
            resolve(res);
          }
        );
      });
    },
    [code]
  );

  const kickPlayer = useCallback(
    async (playerId: string) => {
      const s = getSocket();
      return new Promise<RoomAck>((resolve) => {
        s.emit("room:kick", { code, playerId }, (res) => resolve(applyRoomAck(res)));
      });
    },
    [applyRoomAck, code]
  );

  const banPlayer = useCallback(
    async (playerId: string) => {
      const s = getSocket();
      return new Promise<RoomAck>((resolve) => {
        s.emit("room:ban", { code, playerId }, (res) => resolve(applyRoomAck(res)));
      });
    },
    [applyRoomAck, code]
  );

  const selectQuiz = useCallback(
    async (quizId: string) => {
      const s = getSocket();
      return new Promise<RoomAck>((resolve) => {
        s.emit("quiz:select", { code, quizId }, (res) => resolve(applyRoomAck(res)));
      });
    },
    [applyRoomAck, code]
  );

  const selectTopic = useCallback(
    async (topicId: string, questionCount: number) => {
      const s = getSocket();
      return new Promise<RoomAck>((resolve) => {
        s.emit(
          "topic:select",
          { code, topicId, questionCount },
          (res) => resolve(applyRoomAck(res))
        );
      });
    },
    [applyRoomAck, code]
  );

  const updateSettings = useCallback(
    async (settings: {
      questionDurationSec: number;
      revealDurationSec: number;
      scoringMode: ScoringMode;
      minPlayersToStart: number;
      lateJoinPolicy: LateJoinPolicy;
      roomPrivacy: RoomPrivacy;
      hostApprovalRequired: boolean;
      inviteCode?: string;
      teamModeEnabled: boolean;
      teamCount: number;
    }) => {
      const s = getSocket();
      return new Promise<RoomAck>((resolve) => {
        s.emit("game:updateSettings", { code, ...settings }, (res) => {
          if (res.ok) {
            setState((prev) => ({ ...prev, room: res.room }));
          }
          resolve(res);
        });
      });
    },
    [code]
  );

  const reviewJoinRequest = useCallback(
    async (playerId: string, approve: boolean) => {
      const s = getSocket();
      return new Promise<RoomAck>((resolve) => {
        s.emit("room:reviewJoinRequest", { code, playerId, approve }, (res) =>
          resolve(applyRoomAck(res))
        );
      });
    },
    [applyRoomAck, code]
  );

  const assignTeam = useCallback(
    async (playerId: string, teamId: TeamId | null) => {
      const s = getSocket();
      return new Promise<RoomAck>((resolve) => {
        s.emit("team:assign", { code, playerId, teamId }, (res) => resolve(applyRoomAck(res)));
      });
    },
    [applyRoomAck, code]
  );

  const startGame = useCallback(async () => {
    const s = getSocket();
    return new Promise<RoomAck>((resolve) => {
      s.emit("game:start", { code }, (res) => resolve(applyRoomAck(res)));
    });
  }, [applyRoomAck, code]);

  const submitAnswer = useCallback(
    async (questionIndex: number, optionKey: string) => {
      const s = getSocket();
      return new Promise<RoomAck>((resolve) => {
        s.emit("answer:submit", { code, questionIndex, optionKey }, (res) => {
          if (res.ok) {
            setState((prev) => ({
              ...prev,
              room: res.room,
              yourAnswer: optionKey,
            }));
          }
          resolve(res);
        });
      });
    },
    [code]
  );

  const clearAnswer = useCallback(
    async (questionIndex: number) => {
      const s = getSocket();
      return new Promise<RoomAck>((resolve) => {
        s.emit("answer:clear", { code, questionIndex }, (res) => {
          if (res.ok) {
            setState((prev) => ({
              ...prev,
              room: res.room,
              yourAnswer: null,
            }));
          }
          resolve(res);
        });
      });
    },
    [code]
  );

  const nextPhase = useCallback(async () => {
    const s = getSocket();
    return new Promise<RoomAck>((resolve) => {
      s.emit("game:next", { code }, (res) => resolve(applyRoomAck(res)));
    });
  }, [applyRoomAck, code]);

  const pauseGame = useCallback(async () => {
    const s = getSocket();
    return new Promise<RoomAck>((resolve) => {
      s.emit("game:pause", { code }, (res) => resolve(applyRoomAck(res)));
    });
  }, [applyRoomAck, code]);

  const resumeGame = useCallback(async () => {
    const s = getSocket();
    return new Promise<RoomAck>((resolve) => {
      s.emit("game:resume", { code }, (res) => resolve(applyRoomAck(res)));
    });
  }, [applyRoomAck, code]);

  const endGame = useCallback(async () => {
    const s = getSocket();
    return new Promise<RoomAck>((resolve) => {
      s.emit("game:end", { code }, (res) => resolve(applyRoomAck(res)));
    });
  }, [applyRoomAck, code]);

  const restartGame = useCallback(async () => {
    const s = getSocket();
    return new Promise<RoomAck>((resolve) => {
      s.emit("game:restart", { code }, (res) => resolve(applyRoomAck(res)));
    });
  }, [applyRoomAck, code]);

  const quickResetGame = useCallback(async () => {
    const s = getSocket();
    return new Promise<RoomAck>((resolve) => {
      s.emit("game:quickReset", { code }, (res) => resolve(applyRoomAck(res)));
    });
  }, [applyRoomAck, code]);

  const voteRematch = useCallback(async (vote: boolean) => {
    const s = getSocket();
    return new Promise<RoomAck>((resolve) => {
      s.emit("game:rematchVote", { code, vote }, (res) => resolve(applyRoomAck(res)));
    });
  }, [applyRoomAck, code]);

  const reconnect = useCallback(async () => {
    await withTimeout(
      connectSocket({ code, nickname: getStoredNickname() || undefined }),
      ROOM_SOCKET_TIMEOUT_MS,
      "ROOM_RECONNECT_TIMEOUT"
    );
    await withTimeout(requestAuth({ code }), ROOM_SOCKET_TIMEOUT_MS, "ROOM_REAUTH_TIMEOUT");
  }, [code]);

  return {
    state,
    me,
    isHost,
    connectionStatus,
    bootstrapped,
    actions: {
      joinRoom,
      leaveRoom,
      updateNickname,
      kickPlayer,
      banPlayer,
      reviewJoinRequest,
      assignTeam,
      selectQuiz,
      selectTopic,
      updateSettings,
      startGame,
      submitAnswer,
      clearAnswer,
      nextPhase,
      pauseGame,
      resumeGame,
      endGame,
      restartGame,
      quickResetGame,
      voteRematch,
      reconnect,
    },
  };
}
