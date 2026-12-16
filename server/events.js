const HEARTBEAT_MS = 25_000;

const write = (res, event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);

/**
 * Per-document Server-Sent Events hub. Tracks who has each document open,
 * broadcasts presence, and pushes change notifications to collaborators.
 */
export function createHub() {
  const rooms = new Map(); // documentId -> Map<res, user>

  function broadcastPresence(documentId) {
    const room = rooms.get(documentId);
    if (!room) return;
    const users = [...new Map([...room.values()].map((u) => [u.id, u])).values()];
    for (const res of room.keys()) write(res, 'presence', { users });
  }

  return {
    subscribe(documentId, user, req, res) {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      res.write('retry: 3000\n\n');

      if (!rooms.has(documentId)) rooms.set(documentId, new Map());
      rooms.get(documentId).set(res, user);
      broadcastPresence(documentId);

      const heartbeat = setInterval(() => res.write(': ping\n\n'), HEARTBEAT_MS);
      req.on('close', () => {
        clearInterval(heartbeat);
        const room = rooms.get(documentId);
        if (!room) return;
        room.delete(res);
        if (room.size === 0) rooms.delete(documentId);
        else broadcastPresence(documentId);
      });
    },

    publish(documentId, event, data, { onlyUserId } = {}) {
      const room = rooms.get(documentId);
      if (!room) return;
      for (const [res, user] of room) {
        if (onlyUserId === undefined || user.id === onlyUserId) write(res, event, data);
      }
    },

    /** Ends every stream a user holds on a document, e.g. after access is revoked. */
    disconnect(documentId, userId) {
      const room = rooms.get(documentId);
      if (!room) return;
      for (const [res, user] of room) {
        if (user.id === userId) { write(res, 'access', { role: null }); res.end(); }
      }
    },

    closeAll() {
      for (const room of rooms.values()) for (const res of room.keys()) res.end();
      rooms.clear();
    },
  };
}
