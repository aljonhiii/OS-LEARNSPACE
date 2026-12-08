/**
 * Lightweight in-memory Server-Sent Events (SSE) real-time broker for LearnSpace.
 * Supports:
 * - Multi-tab connections per userId
 * - Live online presence notifications (`presence`)
 * - Instant push events (`message:new`, `typing`, `message:read`, `achievement:unlocked`, `notification:new`)
 * - Monotonic SSE `id:` + bounded replay buffer for `Last-Event-ID` reconnect resilience
 */

const REPLAY_LIMIT = 100;
const HEARTBEAT_MS = 25000;

let globalSeq = 1;
const userClients = new Map(); // userId -> Set<res>
const userReplayBuffers = new Map(); // userId -> Array<{ id, event, payload }>

function formatSseFrame(id, event, payload) {
  const dataStr = JSON.stringify(payload ?? {});
  const lines = [];
  if (id !== null && id !== undefined) lines.push(`id: ${id}`);
  if (event) lines.push(`event: ${event}`);
  // Split multiline data safely per WHATWG SSE spec
  for (const line of dataStr.split('\n')) {
    lines.push(`data: ${line}`);
  }
  return `${lines.join('\n')}\n\n`;
}

function recordReplay(userId, entry) {
  const uid = Number(userId);
  if (!userReplayBuffers.has(uid)) {
    userReplayBuffers.set(uid, []);
  }
  const buf = userReplayBuffers.get(uid);
  buf.push(entry);
  if (buf.length > REPLAY_LIMIT) {
    buf.splice(0, buf.length - REPLAY_LIMIT);
  }
}

export function isUserOnline(userId) {
  const set = userClients.get(Number(userId));
  return Boolean(set && set.size > 0);
}

export function getOnlineUserIds() {
  const ids = [];
  for (const [uid, set] of userClients.entries()) {
    if (set && set.size > 0) ids.push(uid);
  }
  return ids;
}

/**
 * Push a real-time event to a specific user (across all their open tabs).
 */
export function emitToUser(userId, event, payload, { replayable = true } = {}) {
  const uid = Number(userId);
  const id = replayable ? String(globalSeq++) : null;
  if (replayable) {
    recordReplay(uid, { id, event, payload });
  }
  const clients = userClients.get(uid);
  if (!clients || clients.size === 0) return false;

  const frame = formatSseFrame(id, event, payload);
  for (const res of [...clients]) {
    try {
      res.write(frame);
    } catch {
      clients.delete(res);
    }
  }
  return true;
}

/**
 * Push a real-time event to multiple userIds (deduplicated).
 */
export function emitToUsers(userIds, event, payload, options = {}) {
  const unique = [...new Set(userIds.map((u) => Number(u)).filter(Boolean))];
  unique.forEach((uid) => emitToUser(uid, event, payload, options));
}

/**
 * Broadcast presence change to all currently connected users.
 */
function broadcastPresence(userId, online) {
  const frame = formatSseFrame(null, 'presence', {
    userId: Number(userId),
    online: Boolean(online),
    onlineUserIds: getOnlineUserIds(),
    at: new Date().toISOString()
  });
  for (const clients of userClients.values()) {
    for (const res of [...clients]) {
      try {
        res.write(frame);
      } catch {
        clients.delete(res);
      }
    }
  }
}

/**
 * Registers an Express HTTP response as a live SSE stream for `userId`.
 * Handles `Last-Event-ID` replay, retry hint, keepalive heartbeat, and clean disconnect.
 */
export function registerSseClient(req, res, userId) {
  const uid = Number(userId);

  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  if (typeof res.flushHeaders === 'function') {
    res.flushHeaders();
  }

  const wasOffline = !isUserOnline(uid);
  if (!userClients.has(uid)) {
    userClients.set(uid, new Set());
  }
  userClients.get(uid).add(res);

  // Advise client to reconnect cleanly after 3s on transient drops
  res.write('retry: 3000\n\n');

  // Send initial connected snapshot with current online users
  res.write(
    formatSseFrame(null, 'connected', {
      userId: uid,
      onlineUserIds: getOnlineUserIds(),
      serverTime: new Date().toISOString()
    })
  );

  // Replay missed events if client supplied Last-Event-ID
  const lastEventId = String(req.headers['last-event-id'] || req.query.lastEventId || '').trim();
  if (lastEventId) {
    const buf = userReplayBuffers.get(uid) || [];
    const cursorNum = parseInt(lastEventId, 10);
    if (Number.isFinite(cursorNum) && buf.length > 0) {
      const oldestNum = parseInt(buf[0].id, 10);
      if (cursorNum < oldestNum - 1) {
        // Cursor expired from replay window: signal explicit resync before streaming retained events
        res.write(formatSseFrame(null, 'resync', { reason: 'cursor_expired', lastEventId }));
      }
      for (const entry of buf) {
        if (parseInt(entry.id, 10) > cursorNum) {
          res.write(formatSseFrame(entry.id, entry.event, entry.payload));
        }
      }
    }
  }

  if (wasOffline) {
    broadcastPresence(uid, true);
  }

  const heartbeat = setInterval(() => {
    try {
      res.write(`: ping ${Date.now()}\n\n`);
    } catch {
      clearInterval(heartbeat);
    }
  }, HEARTBEAT_MS);

  req.on('close', () => {
    clearInterval(heartbeat);
    const set = userClients.get(uid);
    if (set) {
      set.delete(res);
      if (set.size === 0) {
        userClients.delete(uid);
        broadcastPresence(uid, false);
      }
    }
  });
}
