import React, { createContext, useContext, useEffect, useState, useRef, useCallback } from 'react';
import { useAuth } from './AuthContext';

const RealtimeContext = createContext({
  connected: false,
  onlineUserIds: [],
  unreadMessagesCount: 0,
  notificationPulse: 0,
  pendingAchievementQueue: [],
  enqueueAchievements: () => {},
  dismissTopAchievement: () => {},
  subscribeMessageEvent: () => () => {},
  refreshUnreadCount: () => {}
});

export function RealtimeProvider({ children }) {
  const { currentUser } = useAuth();
  const [connected, setConnected] = useState(false);
  const [onlineUserIds, setOnlineUserIds] = useState([]);
  const [unreadMessagesCount, setUnreadMessagesCount] = useState(0);
  const [notificationPulse, setNotificationPulse] = useState(0);
  const [pendingAchievementQueue, setPendingAchievementQueue] = useState([]);

  const listenersRef = useRef(new Set());

  const subscribeMessageEvent = useCallback((fn) => {
    listenersRef.current.add(fn);
    return () => {
      listenersRef.current.delete(fn);
    };
  }, []);

  const broadcastLocal = useCallback((type, payload) => {
    for (const fn of listenersRef.current) {
      try {
        fn(type, payload);
      } catch (err) {
        console.error('Realtime subscriber error:', err);
      }
    }
  }, []);

  const enqueueAchievements = useCallback((items) => {
    if (!Array.isArray(items) || items.length === 0) return;
    setPendingAchievementQueue((prev) => {
      const existingIds = new Set(prev.map((a) => Number(a.id)));
      const fresh = items.filter((item) => item && !existingIds.has(Number(item.id)));
      return fresh.length > 0 ? [...prev, ...fresh] : prev;
    });
  }, []);

  const dismissTopAchievement = useCallback(async () => {
    setPendingAchievementQueue((prev) => {
      const [first, ...rest] = prev;
      if (first?.id) {
        const token = localStorage.getItem('learnspace_token');
        if (token) {
          fetch(`/api/achievements/${first.id}/ack`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}` }
          }).catch(() => {});
        }
      }
      return rest;
    });
  }, []);

  const refreshUnreadCount = useCallback(async () => {
    const token = localStorage.getItem('learnspace_token');
    if (!token) return;
    try {
      const res = await fetch('/api/messages/unread-count', {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.ok) {
        const data = await res.json();
        setUnreadMessagesCount(Number(data.unreadCount) || 0);
        if (Array.isArray(data.onlineUserIds)) {
          setOnlineUserIds(data.onlineUserIds);
        }
      }
    } catch {
      // ignore transient network glitches
    }
  }, []);

  // Connect persistent EventSource while user is authenticated
  useEffect(() => {
    if (!currentUser?.id) {
      setConnected(false);
      setOnlineUserIds([]);
      setUnreadMessagesCount(0);
      setPendingAchievementQueue([]);
      return undefined;
    }

    const token = localStorage.getItem('learnspace_token');
    if (!token) return undefined;

    refreshUnreadCount();

    // Check if student has any unseen newly-awarded certificate popups (e.g. graded while offline)
    if (currentUser.role === 'student') {
      fetch('/api/achievements/my', {
        headers: { Authorization: `Bearer ${token}` }
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (data?.pendingPopups?.length > 0) {
            enqueueAchievements(data.pendingPopups);
          }
        })
        .catch(() => {});
    }

    const es = new EventSource(`/api/messages/stream?token=${encodeURIComponent(token)}`);

    es.addEventListener('connected', (e) => {
      setConnected(true);
      try {
        const data = JSON.parse(e.data);
        if (Array.isArray(data.onlineUserIds)) setOnlineUserIds(data.onlineUserIds);
      } catch {
        // ignore
      }
    });

    es.addEventListener('presence', (e) => {
      try {
        const data = JSON.parse(e.data);
        if (Array.isArray(data.onlineUserIds)) {
          setOnlineUserIds(data.onlineUserIds);
        }
        broadcastLocal('presence', data);
      } catch {
        // ignore
      }
    });

    es.addEventListener('message:new', (e) => {
      try {
        const msg = JSON.parse(e.data);
        broadcastLocal('message:new', msg);
      } catch {
        // ignore
      }
    });

    es.addEventListener('typing', (e) => {
      try {
        const data = JSON.parse(e.data);
        broadcastLocal('typing', data);
      } catch {
        // ignore
      }
    });

    es.addEventListener('message:read', (e) => {
      try {
        const data = JSON.parse(e.data);
        broadcastLocal('message:read', data);
      } catch {
        // ignore
      }
    });

    es.addEventListener('unread:count', (e) => {
      try {
        const data = JSON.parse(e.data);
        setUnreadMessagesCount(Number(data.unreadCount) || 0);
      } catch {
        // ignore
      }
    });

    es.addEventListener('achievement:unlocked', (e) => {
      try {
        const ach = JSON.parse(e.data);
        enqueueAchievements([ach]);
        setNotificationPulse((p) => p + 1);
      } catch {
        // ignore
      }
    });

    es.addEventListener('notification:new', () => {
      setNotificationPulse((p) => p + 1);
    });

    es.addEventListener('resync', () => {
      refreshUnreadCount();
      broadcastLocal('resync', {});
    });

    es.onerror = () => {
      setConnected(false);
    };

    return () => {
      es.close();
      setConnected(false);
    };
  }, [currentUser?.id, currentUser?.role, refreshUnreadCount, enqueueAchievements, broadcastLocal]);

  return (
    <RealtimeContext.Provider
      value={{
        connected,
        onlineUserIds,
        unreadMessagesCount,
        notificationPulse,
        pendingAchievementQueue,
        enqueueAchievements,
        dismissTopAchievement,
        subscribeMessageEvent,
        refreshUnreadCount
      }}
    >
      {children}
    </RealtimeContext.Provider>
  );
}

export function useRealtime() {
  return useContext(RealtimeContext);
}
