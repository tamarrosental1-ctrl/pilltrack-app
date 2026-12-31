/* Google Calendar connection for the browser-only PillTrack app.
   The client ID and calendar ID are local settings; short-lived access tokens stay in memory. */
(() => {
  const SCOPE = "https://www.googleapis.com/auth/calendar.app.created";
  const CLIENT_KEY = "pilltrack-google-client-id";
  const ENABLED_KEY = "pilltrack-google-enabled-at";
  const CALENDAR_KEY = "pilltrack-google-calendar-id";
  const DELETE_QUEUE_KEY = "pilltrack-google-delete-queue";
  const CALENDAR_API = "https://www.googleapis.com/calendar/v3";
  let accessToken = null;
  let tokenExpiresAt = 0;
  let tokenClient = null;
  let tokenClientId = null;
  let tokenPending = null;
  let gisLoad = null;
  let hasReceivedToken = false;

  function readJSON(key, fallback) {
    try { return JSON.parse(localStorage.getItem(key)) ?? fallback; }
    catch { return fallback; }
  }
  function enabledAt() { return Number(localStorage.getItem(ENABLED_KEY)) || 0; }
  function isConnected() { return !!accessToken && Date.now() < tokenExpiresAt - 30000; }
  function eventIdFor(value) {
    const hex = Array.from(String(value), ch => ch.codePointAt(0).toString(16).padStart(2, "0")).join("");
    return `pt${hex}`;
  }
  function loadGoogleLibrary() {
    if (window.google?.accounts?.oauth2) return Promise.resolve();
    if (gisLoad) return gisLoad;
    gisLoad = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "https://accounts.google.com/gsi/client";
      script.async = true;
      script.onload = resolve;
      script.onerror = () => reject(new Error("לא הצלחתי לטעון את שירות החיבור של Google. בדקי את החיבור לאינטרנט ונסי שוב."));
      document.head.append(script);
    });
    return gisLoad;
  }
  function translatedError(error) {
    const message = String(error?.message || error || "");
    if (/popup|closed|cancel/i.test(message)) return "חלון ההרשאה נסגר לפני סיום החיבור.";
    if (/401|invalid.*token|unauthorized/i.test(message)) return "ההרשאה פגה. התחברי שוב כדי לסנכרן את התיעודים הממתינים.";
    if (/403|accessNotConfigured|disabled/i.test(message)) return "צריך להפעיל את Google Calendar API בפרויקט Google Cloud של האפליקציה.";
    if (/404|notFound/i.test(message)) return "לוח PillTrack לא נמצא. התחברי מחדש כדי ליצור לוח חדש.";
    return message || "החיבור ליומן Google לא הושלם. אפשר לנסות שוב.";
  }
  async function requestToken(clientId) {
    await loadGoogleLibrary();
    if (tokenClientId && tokenClientId !== clientId) {
      accessToken = null;
      tokenExpiresAt = 0;
      tokenClient = null;
      hasReceivedToken = false;
    }
    if (!tokenClient) {
      tokenClient = window.google.accounts.oauth2.initTokenClient({
        client_id: clientId,
        scope: SCOPE,
        callback: response => {
          if (!tokenPending) return;
          const pending = tokenPending;
          tokenPending = null;
          if (response?.access_token) {
            accessToken = response.access_token;
            tokenExpiresAt = Date.now() + Number(response.expires_in || 3600) * 1000;
            hasReceivedToken = true;
            pending.resolve();
          } else pending.reject(new Error(response?.error_description || response?.error || "Google לא החזיר הרשאה."));
        },
        error_callback: error => {
          if (!tokenPending) return;
          const pending = tokenPending;
          tokenPending = null;
          pending.reject(new Error(error?.type || "ההרשאה לא הושלמה."));
        }
      });
      tokenClientId = clientId;
    }
    if (isConnected()) return;
    if (tokenPending) throw new Error("כבר מתבצע ניסיון חיבור.");
    await new Promise((resolve, reject) => {
      tokenPending = { resolve, reject };
      try { tokenClient.requestAccessToken({ prompt: hasReceivedToken ? "" : "consent" }); }
      catch (error) { tokenPending = null; reject(error); }
    });
  }
  async function api(path, options = {}) {
    if (!isConnected()) throw new Error("401: token expired");
    const response = await fetch(`${CALENDAR_API}${path}`, {
      method: options.method || "GET",
      headers: { Authorization: `Bearer ${accessToken}`, ...(options.body ? { "Content-Type": "application/json" } : {}) },
      ...(options.body ? { body: JSON.stringify(options.body) } : {})
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      throw new Error(`${response.status} ${detail}`);
    }
    if (response.status === 204) return null;
    return response.json();
  }
  async function ensureCalendar() {
    let calendarId = localStorage.getItem(CALENDAR_KEY);
    if (calendarId) return calendarId;
    const calendar = await api("/calendars", {
      method: "POST",
      body: {
        summary: "PillTrack · תיעוד תרופות",
        description: "תיעודים שנשלחו מאפליקציית PillTrack",
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Jerusalem"
      }
    });
    calendarId = calendar.id;
    localStorage.setItem(CALENDAR_KEY, calendarId);
    return calendarId;
  }
  function makeEvent(log, med, kind, id) {
    const at = Number(log.at);
    const status = kind === "late" ? "נלקחה באיחור" : "נלקחה";
    const dose = log.dose ? ` · ${log.dose}` : "";
    return {
      id,
      summary: `PillTrack · ${med?.name || "תרופה"}${dose}`,
      description: `תיעוד מאפליקציית PillTrack\nמצב: ${status}`,
      start: { dateTime: new Date(at).toISOString() },
      end: { dateTime: new Date(at + 5 * 60 * 1000).toISOString() },
      extendedProperties: { private: { pilltrackLogId: String(log.id), pilltrackStatus: kind } }
    };
  }
  async function deleteEvent(eventId) {
    if (!isConnected()) return false;
    try {
      await api(`/calendars/${encodeURIComponent(localStorage.getItem(CALENDAR_KEY) || "")}/events/${encodeURIComponent(eventId)}`, { method: "DELETE" });
      return true;
    } catch (error) {
      if (/404/.test(String(error.message))) return true;
      throw error;
    }
  }
  async function flushDeletes() {
    const queue = readJSON(DELETE_QUEUE_KEY, []);
    const remaining = [];
    for (const eventId of queue) {
      try { if (!(await deleteEvent(eventId))) remaining.push(eventId); }
      catch { remaining.push(eventId); }
    }
    localStorage.setItem(DELETE_QUEUE_KEY, JSON.stringify([...new Set(remaining)]));
  }
  function queueDelete(eventId) {
    const queue = readJSON(DELETE_QUEUE_KEY, []);
    if (!queue.includes(eventId)) queue.push(eventId);
    localStorage.setItem(DELETE_QUEUE_KEY, JSON.stringify(queue));
  }
  async function syncLog(log, med, kind) {
    if (!enabledAt() || Number(log.at) < enabledAt()) return;
    log.calendarSyncStatus = "pending";
    if (!isConnected()) return;
    const calendarId = localStorage.getItem(CALENDAR_KEY);
    if (!calendarId) return;
    const eventId = eventIdFor(`log:${log.id}`);
    try {
      await api(`/calendars/${encodeURIComponent(calendarId)}/events`, { method: "POST", body: makeEvent(log, med, kind, eventId) });
      log.calendarEventId = eventId;
      log.calendarSyncStatus = "synced";
    } catch (error) {
      if (/409/.test(String(error.message))) {
        try {
          await api(`/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`);
          log.calendarEventId = eventId;
          log.calendarSyncStatus = "synced";
          return;
        } catch {}
      }
      log.calendarSyncStatus = "pending";
      if (/401/.test(String(error.message))) { accessToken = null; tokenExpiresAt = 0; }
    }
  }
  async function syncMissed(entries, registry, rangeStart, rangeEnd) {
    if (!enabledAt()) return;
    if (isConnected()) await ensureCalendar();
    const current = new Map();
    for (const item of entries) {
      const plannedAt = new Date(item.planned).getTime();
      if (plannedAt < enabledAt()) continue;
      const key = `${item.med.id}|${plannedAt}`;
      current.set(key, item);
    }
    for (const [key, item] of current) {
      const eventId = eventIdFor(`missed:${key}`);
      const saved = registry[key];
      if (saved?.status === "synced") continue;
      registry[key] = { eventId, status: "pending" };
      if (!isConnected()) continue;
      const plannedAt = new Date(item.planned).getTime();
      const body = {
        id: eventId,
        summary: `PillTrack · ${item.med.name} · לא נלקחה`,
        description: "מנה שהוחמצה לפי לוח הזמנים באפליקציית PillTrack",
        start: { dateTime: new Date(plannedAt).toISOString() },
        end: { dateTime: new Date(plannedAt + 5 * 60 * 1000).toISOString() },
        extendedProperties: { private: { pilltrackMissedSlot: key } }
      };
      try {
        await api(`/calendars/${encodeURIComponent(localStorage.getItem(CALENDAR_KEY))}/events`, { method: "POST", body });
        registry[key] = { eventId, status: "synced" };
      } catch (error) {
        if (/409/.test(String(error.message))) {
          try {
            await api(`/calendars/${encodeURIComponent(localStorage.getItem(CALENDAR_KEY))}/events/${encodeURIComponent(eventId)}`);
            registry[key] = { eventId, status: "synced" };
            continue;
          } catch {}
        }
        if (/401/.test(String(error.message))) { accessToken = null; tokenExpiresAt = 0; }
      }
    }
    for (const [key, saved] of Object.entries(registry)) {
      const separator = key.lastIndexOf("|");
      const plannedAt = Number(key.slice(separator + 1));
      if (separator < 0 || plannedAt < rangeStart || plannedAt >= rangeEnd || current.has(key)) continue;
      const eventId = saved?.eventId || eventIdFor(`missed:${key}`);
      if (isConnected()) {
        try { if (!(await deleteEvent(eventId))) queueDelete(eventId); }
        catch { queueDelete(eventId); }
      } else queueDelete(eventId);
      delete registry[key];
    }
    await flushDeletes();
  }
  async function syncAll(logs, medById, missedEntries = [], missedRegistry = {}, rangeStart = 0, rangeEnd = Date.now()) {
    await ensureCalendar();
    for (const log of logs) {
      if (Number(log.at) >= enabledAt() && log.calendarSyncStatus !== "synced") {
        const entries = window.PillTrackEntriesForLog?.(log) || [];
        await syncLog(log, medById(log.medId), entries.includes("late") ? "late" : "taken");
      }
    }
    await syncMissed(missedEntries, missedRegistry, rangeStart, rangeEnd);
    await flushDeletes();
  }
  async function connect(clientId) {
    const value = String(clientId || "").trim();
    if (!value) throw new Error("צריך להזין קודם את מזהה הלקוח של Google.");
    if (!/^[^\s]+\.apps\.googleusercontent\.com$/.test(value)) throw new Error("מזהה הלקוח לא נראה תקין. בדקי שהעתקת את המזהה המלא של אפליקציית Web.");
    localStorage.setItem(CLIENT_KEY, value);
    if (!enabledAt()) localStorage.setItem(ENABLED_KEY, String(Date.now()));
    await requestToken(value);
    await ensureCalendar();
  }
  function disconnect() {
    const token = accessToken;
    accessToken = null;
    tokenExpiresAt = 0;
    tokenClient = null;
    tokenClientId = null;
    hasReceivedToken = false;
    if (token && window.google?.accounts?.oauth2?.revoke) {
      try { window.google.accounts.oauth2.revoke(token, () => {}); } catch {}
    }
  }
  async function removeLog(log) {
    if (!enabledAt() || Number(log.at) < enabledAt()) return;
    const eventId = log.calendarEventId || eventIdFor(`log:${log.id}`);
    queueDelete(eventId);
    await flushDeletes();
  }
  window.PillTrackCalendar = {
    connect,
    disconnect,
    syncAll,
    syncMissed,
    syncLog,
    removeLog,
    isConnected,
    getClientId: () => localStorage.getItem(CLIENT_KEY) || "",
    pendingDeletes: () => readJSON(DELETE_QUEUE_KEY, []).length
  };
})();
