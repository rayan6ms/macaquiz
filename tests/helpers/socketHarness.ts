type Listener = (...args: unknown[]) => void;
type EmitHandler = (payload: unknown, ack?: (value: unknown) => void) => void;

function createListenerMap() {
  return new Map<string, Set<Listener>>();
}

function addListener(store: Map<string, Set<Listener>>, event: string, listener: Listener) {
  const listeners = store.get(event) ?? new Set<Listener>();
  listeners.add(listener);
  store.set(event, listeners);
}

function removeListener(
  store: Map<string, Set<Listener>>,
  event: string,
  listener?: Listener
) {
  if (!listener) {
    store.delete(event);
    return;
  }

  const listeners = store.get(event);
  if (!listeners) return;
  listeners.delete(listener);
  if (listeners.size === 0) {
    store.delete(event);
  }
}

function emitToListeners(
  store: Map<string, Set<Listener>>,
  event: string,
  ...args: unknown[]
) {
  const listeners = Array.from(store.get(event) ?? []);
  listeners.forEach((listener) => listener(...args));
}

export function createSocketHarness() {
  const socketListeners = createListenerMap();
  const managerListeners = createListenerMap();
  const emitHandlers = new Map<string, EmitHandler>();
  const emitted: Array<{
    event: string;
    payload: unknown;
    ack?: (value: unknown) => void;
  }> = [];

  const socket = {
    connected: false,
    io: {
      on(event: string, listener: Listener) {
        addListener(managerListeners, event, listener);
        return socket.io;
      },
      off(event: string, listener?: Listener) {
        removeListener(managerListeners, event, listener);
        return socket.io;
      },
    },
    on(event: string, listener: Listener) {
      addListener(socketListeners, event, listener);
      return socket;
    },
    off(event: string, listener?: Listener) {
      removeListener(socketListeners, event, listener);
      return socket;
    },
    once(event: string, listener: Listener) {
      const onceListener: Listener = (...args) => {
        removeListener(socketListeners, event, onceListener);
        listener(...args);
      };
      addListener(socketListeners, event, onceListener);
      return socket;
    },
    emit(event: string, payload: unknown, ack?: (value: unknown) => void) {
      emitted.push({ event, payload, ack });
      emitHandlers.get(event)?.(payload, ack);
      return socket;
    },
    connect() {
      socket.connected = true;
      emitToListeners(socketListeners, "connect");
      return socket;
    },
    disconnect(reason = "io client disconnect") {
      socket.connected = false;
      emitToListeners(socketListeners, "disconnect", reason);
      return socket;
    },
  };

  return {
    socket,
    emitted,
    setEmitHandler(event: string, handler: EmitHandler) {
      emitHandlers.set(event, handler);
    },
    emitServer(event: string, payload?: unknown) {
      emitToListeners(socketListeners, event, payload);
    },
    emitManager(event: string, payload?: unknown) {
      emitToListeners(managerListeners, event, payload);
    },
    reset() {
      emitted.length = 0;
      emitHandlers.clear();
      socket.connected = false;
      socketListeners.clear();
      managerListeners.clear();
    },
  };
}
