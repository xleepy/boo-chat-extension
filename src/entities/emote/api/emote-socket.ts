import { isRecord } from '@/shared/lib/validation';

const MAX_RETRY_MS = 60_000;

function parseMessage(data: unknown): Record<string, unknown> | undefined {
  if (typeof data !== 'string') {
    return;
  }
  try {
    const parsed: unknown = JSON.parse(data);
    if (isRecord(parsed)) {
      return parsed;
    }
  } catch {
    // Providers can send frames that do not contain a JSON object.
  }
}

export function watchEmoteSocket(
  url: string,
  {
    onOpen,
    onMessage,
  }: {
    onOpen?: (socket: WebSocket) => void;
    onMessage: (message: Record<string, unknown>, socket: WebSocket) => void;
  },
): () => void {
  let socket: WebSocket | undefined;
  let retryTimer: number | undefined;
  let retryDelay = 1000;

  function retry(): void {
    retryTimer = window.setTimeout(connect, retryDelay);
    retryDelay = Math.min(retryDelay * 2, MAX_RETRY_MS);
  }

  function connect(): void {
    let connection: WebSocket;
    try {
      connection = new WebSocket(url);
    } catch {
      retry();
      return;
    }
    socket = connection;
    let openedAt: number | undefined;
    connection.onopen = () => {
      if (socket !== connection) {
        return;
      }
      openedAt = Date.now();
      onOpen?.(connection);
    };
    connection.onmessage = ({ data }) => {
      if (socket !== connection) {
        return;
      }
      const message = parseMessage(data);
      if (message) {
        onMessage(message, connection);
      }
    };
    connection.onclose = () => {
      if (socket !== connection) {
        return;
      }
      socket = undefined;
      if (openedAt !== undefined && Date.now() - openedAt >= 30_000) {
        retryDelay = 1000;
      }
      retry();
    };
  }

  connect();
  return () => {
    window.clearTimeout(retryTimer);
    const connection = socket;
    socket = undefined;
    connection?.close();
  };
}
