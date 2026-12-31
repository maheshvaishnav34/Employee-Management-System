import { useState, useEffect, useRef, useCallback } from 'react';
import { notifyServiceUnavailable } from '../utils/api';

const BASE_URL = import.meta.env.VITE_API_URL || '/api';

/**
 * useRealtimeNotifications
 * 
 * Uses Server-Sent Events (SSE) for push-based real-time updates from the backend.
 * Falls back to polling if SSE is not available or connection drops.
 * 
 * @param {object} user  - Current user from AuthContext
 * @returns {{ data, connected, lastUpdated, newAlert, clearNewAlert, refresh, connectionStatus }}
 */
const INITIAL_NOTIF_DATA = {
  scope: 'employee',
  pendingLeaves: 0,
  pendingLeaveList: [],
  newLeaveRequests: [],
  pendingCorrections: 0,
  pendingCorrectionList: [],
  blockedTasks: 0,
  blockedTaskList: [],
  reviewTasks: 0,
  reviewTaskList: [],
  myTaskAlerts: [],
  unreadChatCount: 0,
  unreadChatMessages: [],
  attendanceRate: 0,
  todayPresent: 0,
  todayAbsent: 0,
  totalEmployees: 0,
  activeEmployees: 0,
  upcomingBirthdays: [],
  workAnniversaries: [],
  timestamp: null,
};

const useRealtimeNotifications = (user) => {
  const [data, setData] = useState(INITIAL_NOTIF_DATA);

  const [connected, setConnected] = useState(false);
  const [connectionStatus, setConnectionStatus] = useState('connecting'); // 'connecting' | 'live' | 'polling' | 'error'
  const [lastUpdated, setLastUpdated] = useState(null);
  const [newAlert, setNewAlert] = useState(false);

  const prevActionCount = useRef(0);
  const esRef = useRef(null);   // EventSource reference
  const pollRef = useRef(null); // polling interval fallback
  const retryRef = useRef(null);
  const retryCount = useRef(0);

  const isAuthorized = !!user;

  const applyData = useCallback((incoming) => {
    setData(incoming);
    setLastUpdated(Date.now());

    const totalActionable =
      (incoming.pendingLeaves || 0) +
      (incoming.pendingCorrections || 0) +
      (incoming.blockedTasks || 0) +
      (incoming.reviewTasks || 0) +
      (incoming.unreadChatCount || 0) +
      (incoming.myTaskAlerts?.length || 0);

    if (prevActionCount.current !== 0 && totalActionable > prevActionCount.current) {
      setNewAlert(true);
    }
    prevActionCount.current = totalActionable;
  }, []);

  /* ── REST fetch (used as initial load + polling fallback) ─── */
  const fetchRest = useCallback(async () => {
    const token = localStorage.getItem('ems_token');
    if (!token) return;
    try {
      const res = await fetch(`${BASE_URL}/notifications/data`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.status === 401) {
        localStorage.removeItem('ems_token');
        if (window.location.pathname !== '/login') {
          window.location.href = '/login';
        }
        return;
      }
      if (res.status === 502 || res.status === 503 || res.status === 504) {
        const errJson = await res.json().catch(() => ({}));
        notifyServiceUnavailable({ status: res.status, reason: errJson?.reason, message: errJson?.message });
        return;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      if (json.success) applyData(json.data);
    } catch (err) {
      if (
        err?.name === 'TypeError' ||
        err?.message?.includes('Failed to fetch') ||
        err?.message?.includes('NetworkError')
      ) {
        notifyServiceUnavailable({ status: 503, reason: 'network_error' });
      }
      console.error('[Notifications REST]', err.message);
    }
  }, [applyData]);

  /* ── SSE connection ─────────────────────────────────────────── */
  const connectSSE = useCallback(() => {
    const token = localStorage.getItem('ems_token');
    if (!token || !isAuthorized) return;

    // Close any existing connection
    if (esRef.current) {
      esRef.current.close();
      esRef.current = null;
    }

    setConnectionStatus('connecting');

    const url = `${BASE_URL}/notifications/stream?token=${encodeURIComponent(token)}`;
    const es = new EventSource(url);
    esRef.current = es;

    es.addEventListener('notification', (e) => {
      try {
        const payload = JSON.parse(e.data);
        applyData(payload);
        setConnected(true);
        setConnectionStatus('live');
        retryCount.current = 0;

        // Stop polling fallback if SSE is now live
        if (pollRef.current) {
          clearInterval(pollRef.current);
          pollRef.current = null;
        }
      } catch (err) {
        console.error('[SSE parse error]', err);
      }
    });

    es.onerror = () => {
      console.warn('[SSE] Connection dropped — switching to polling fallback');
      setConnected(false);
      setConnectionStatus('polling');
      es.close();
      esRef.current = null;

      // Start polling fallback at 10s if not already
      if (!pollRef.current) {
        fetchRest(); // immediate
        pollRef.current = setInterval(fetchRest, 10000);
      }

      // Retry SSE after exponential backoff (max 60s)
      const delay = Math.min(5000 * Math.pow(1.5, retryCount.current), 60000);
      retryCount.current += 1;
      retryRef.current = setTimeout(connectSSE, delay);
    };

    es.onopen = () => {
      setConnected(true);
      setConnectionStatus('live');
    };
  }, [isAuthorized, applyData, fetchRest]);

  /* ── Mount / unmount & strict reset when authenticated user changes ── */
  useEffect(() => {
    setData(INITIAL_NOTIF_DATA);
    setNewAlert(false);
    setLastUpdated(null);
    prevActionCount.current = 0;

    if (!user || !isAuthorized) return undefined;

    // Initial REST fetch so scoped data appears cleanly
    fetchRest();

    // Start per-user SSE stream
    connectSSE();

    return () => {
      if (esRef.current) { esRef.current.close(); esRef.current = null; }
      if (pollRef.current) { clearInterval(pollRef.current); pollRef.current = null; }
      if (retryRef.current) { clearTimeout(retryRef.current); retryRef.current = null; }
    };
  }, [user?._id, user?.role, isAuthorized]);

  /* ── Manual refresh ─────────────────────────────────────────── */
  const refresh = useCallback(async () => {
    await fetchRest();
  }, [fetchRest]);

  const clearNewAlert = useCallback(() => setNewAlert(false), []);

  return { data, connected, connectionStatus, lastUpdated, newAlert, clearNewAlert, refresh };
};

export default useRealtimeNotifications;
