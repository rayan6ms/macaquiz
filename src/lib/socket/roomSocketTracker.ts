export type RoomSocketTracker = ReturnType<typeof createRoomSocketTracker>;

export function createRoomSocketTracker() {
  const roomBySocketId = new Map<string, string>();
  const socketCountByRoom = new Map<string, number>();

  function decrementRoom(code: string) {
    const next = (socketCountByRoom.get(code) ?? 0) - 1;
    if (next > 0) {
      socketCountByRoom.set(code, next);
    } else {
      socketCountByRoom.delete(code);
    }
  }

  function incrementRoom(code: string) {
    socketCountByRoom.set(code, (socketCountByRoom.get(code) ?? 0) + 1);
  }

  return {
    setSocketRoom(socketId: string, roomCode?: string | null) {
      const nextRoomCode = roomCode ?? null;
      const previousRoomCode = roomBySocketId.get(socketId) ?? null;

      if (previousRoomCode === nextRoomCode) {
        return;
      }

      if (previousRoomCode) {
        decrementRoom(previousRoomCode);
        roomBySocketId.delete(socketId);
      }

      if (nextRoomCode) {
        roomBySocketId.set(socketId, nextRoomCode);
        incrementRoom(nextRoomCode);
      }
    },

    clearSocket(socketId: string) {
      const previousRoomCode = roomBySocketId.get(socketId);
      if (!previousRoomCode) return;
      decrementRoom(previousRoomCode);
      roomBySocketId.delete(socketId);
    },

    getRoomSocketCount(roomCode: string) {
      return socketCountByRoom.get(roomCode) ?? 0;
    },

    getTrackedRoomCodes() {
      return Array.from(socketCountByRoom.keys());
    },
  };
}
