const SUPABASE_URL = "https://wjzjnvwienwwegquwljc.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_jStkp4jqNX8TaLXfb3otsQ_K0bcTK2r";
const AUTH_FUNCTION_NAME = "exchange-google-token";

const SESSION_KEY = "supabase_session";
const USER_KEY = "auth_user";
const CACHE_KEY = "bookmarks_cache";

const MENU_SAVE_PAGE_ID = "qbm-save-page";
const MENU_SAVE_LINK_ID = "qbm-save-link";
const CMD_SAVE_PAGE = "save-current-page";

const HTTP_URL_PATTERNS = ["http://*/*", "https://*/*"];
const RESTRICTED_PREFIXES = [
    "chrome://",
    "edge://",
    "about:",
    "chrome-extension://",
    "devtools://",
    "view-source:"
];

const DEFAULT_ACTION_TITLE = "Quick Bookmarks";
const SAVED_ACTION_TITLE = "Saved in Quick Bookmarks";
const BADGE_DURATION_MS = 2500;
const BADGE_COLORS = {
    saved: "#10b981",
    exists: "#64748b",
    error: "#ef4444"
};

const badgeResetTimers = new Map();
let refreshPromise = null;

function createAuthExpiredError(message = "Session expired — please sign in again.") {
    const err = new Error(message);
    err.code = "AUTH_EXPIRED";
    return err;
}

async function refreshSession({ failedToken = null } = {}) {
    if (refreshPromise) return refreshPromise;

    refreshPromise = (async () => {
        const stored = await chrome.storage.local.get(SESSION_KEY);
        const session = stored[SESSION_KEY];

        if (!session) {
            throw createAuthExpiredError();
        }

        if (failedToken && session.access_token && session.access_token !== failedToken) {
            return session;
        }

        if (!session.refresh_token) {
            await chrome.storage.local.remove([SESSION_KEY, USER_KEY, CACHE_KEY]);
            throw createAuthExpiredError();
        }

        const res = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=refresh_token`, {
            method: "POST",
            headers: {
                apikey: SUPABASE_ANON_KEY,
                "Content-Type": "application/json"
            },
            body: JSON.stringify({ refresh_token: session.refresh_token })
        });

        if (res.status === 400 || res.status === 401) {
            const latest = await chrome.storage.local.get(SESSION_KEY);
            if (latest[SESSION_KEY]?.refresh_token === session.refresh_token) {
                await chrome.storage.local.remove([SESSION_KEY, USER_KEY, CACHE_KEY]);
            }
            throw createAuthExpiredError();
        }

        if (!res.ok) {
            let errText = `Token refresh failed (${res.status})`;
            try {
                const data = await res.json();
                errText = data.error_description || data.message || data.error || errText;
            } catch (_) { }
            throw new Error(errText);
        }

        const data = await res.json();
        if (!data?.access_token) {
            throw new Error("Token refresh returned an invalid session.");
        }

        const latest = await chrome.storage.local.get(SESSION_KEY);
        const latestSession = latest[SESSION_KEY];

        if (latestSession?.refresh_token === session.refresh_token) {
            await chrome.storage.local.set({ [SESSION_KEY]: data });
            return data;
        }

        if (latestSession?.access_token) {
            return latestSession;
        }

        throw createAuthExpiredError();
    })();

    try {
        return await refreshPromise;
    } finally {
        refreshPromise = null;
    }
}

async function fetchWithAuth(url, options = {}) {
    const stored = await chrome.storage.local.get(SESSION_KEY);
    const session = stored[SESSION_KEY];
    if (!session?.access_token) {
        throw createAuthExpiredError();
    }

    const buildHeaders = (accessToken) => ({
        ...(options.headers || {}),
        Authorization: `Bearer ${accessToken}`
    });

    const res = await fetch(url, {
        ...options,
        headers: buildHeaders(session.access_token)
    });

    if (res.status !== 401) {
        return res;
    }

    const refreshedSession = await refreshSession({ failedToken: session.access_token });
    return fetch(url, {
        ...options,
        headers: buildHeaders(refreshedSession.access_token)
    });
}

function normalizeUrl(url = "") {
    return url.trim();
}

function isBookmarkableUrl(url = "") {
    const normalized = normalizeUrl(url);
    if (!normalized) return false;
    if (RESTRICTED_PREFIXES.some((p) => normalized.toLowerCase().startsWith(p))) {
        return false;
    }
    try {
        const parsed = new URL(normalized);
        return parsed.protocol === "http:" || parsed.protocol === "https:";
    } catch (_) {
        return false;
    }
}

function deriveLinkTitle(linkUrl, selectionText) {
    const selected = (selectionText || "").trim();
    if (selected) return selected;

    try {
        const parsed = new URL(linkUrl);
        const host = parsed.hostname.replace(/^www\./, "");
        const path = parsed.pathname === "/" ? "" : parsed.pathname;
        return `${host}${path}` || linkUrl;
    } catch (_) {
        return linkUrl;
    }
}

function mapRowToLocal(row) {
    return {
        id: row.id,
        url: row.url,
        title: row.title,
        favIconUrl: row.favicon_url || "",
        pinnedAt: row.pinned_at ? new Date(row.pinned_at).getTime() : null,
        createdAt: new Date(row.created_at).getTime(),
        updatedAt: new Date(row.updated_at || row.created_at).getTime()
    };
}

function applyBadge(tabId, { text, color, title }) {
    const scope = typeof tabId === "number" ? { tabId } : {};

    if (color) {
        chrome.action.setBadgeBackgroundColor({ ...scope, color });
        chrome.action.setBadgeTextColor?.({ ...scope, color: "#ffffff" });
    }
    chrome.action.setBadgeText({ ...scope, text });
    chrome.action.setTitle({ ...scope, title });
}

function clearBadgeTimer(tabId) {
    const key = typeof tabId === "number" ? tabId : null;
    const existing = badgeResetTimers.get(key);
    if (existing) {
        clearTimeout(existing);
        badgeResetTimers.delete(key);
    }
}

function isUrlSavedInStorage(stored, url) {
    const session = stored[SESSION_KEY];
    const user = stored[USER_KEY];
    if (!session?.access_token || !user?.id) return false;

    const normalized = normalizeUrl(url);
    if (!isBookmarkableUrl(normalized)) return false;

    const cached = stored[CACHE_KEY];
    return Array.isArray(cached) && cached.some((item) => normalizeUrl(item?.url) === normalized);
}

async function updateTabBadge(tabId, { url, force = false } = {}) {
    if (typeof tabId !== "number") return;

    if (force) {
        clearBadgeTimer(tabId);
    } else if (badgeResetTimers.has(tabId)) {
        return;
    }

    let tabUrl = url;
    if (typeof tabUrl !== "string") {
        try {
            const tab = await chrome.tabs.get(tabId);
            tabUrl = tab?.url || "";
        } catch (_) {
            // Tab was closed before lookup finished.
            return;
        }
    }

    const stored = await chrome.storage.local.get([SESSION_KEY, USER_KEY, CACHE_KEY]);

    // Bail out if a flash started while we were awaiting storage/tab lookup.
    if (!force && badgeResetTimers.has(tabId)) {
        return;
    }

    if (isUrlSavedInStorage(stored, tabUrl)) {
        applyBadge(tabId, {
            text: "✓",
            color: BADGE_COLORS.saved,
            title: SAVED_ACTION_TITLE
        });
    } else {
        applyBadge(tabId, {
            text: "",
            title: DEFAULT_ACTION_TITLE
        });
    }
}

async function updateActiveTabBadge({ force = false } = {}) {
    try {
        const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
        if (typeof tab?.id === "number") {
            await updateTabBadge(tab.id, { url: tab.url, force });
        }
    } catch (_) { }
}

function flashBadge(text, color, title, tabId) {
    const key = typeof tabId === "number" ? tabId : null;
    clearBadgeTimer(tabId);

    applyBadge(tabId, { text, color, title });

    const timer = setTimeout(() => {
        badgeResetTimers.delete(key);
        if (typeof tabId === "number") {
            updateTabBadge(tabId, { force: true });
        } else {
            applyBadge(undefined, { text: "", title: DEFAULT_ACTION_TITLE });
        }
    }, BADGE_DURATION_MS);

    badgeResetTimers.set(key, timer);
}

async function cacheSavedBookmark(row) {
    const saved = mapRowToLocal(row);
    const normalizedUrl = normalizeUrl(saved.url);
    const latest = await chrome.storage.local.get(CACHE_KEY);
    const cached = Array.isArray(latest[CACHE_KEY]) ? latest[CACHE_KEY] : [];
    const nextCache = [
        saved,
        ...cached.filter((item) => normalizeUrl(item.url) !== normalizedUrl)
    ];
    await chrome.storage.local.set({ [CACHE_KEY]: nextCache });
}

async function fetchAndCacheExistingBookmark(user, normalizedUrl) {
    try {
        const res = await fetchWithAuth(
            `${SUPABASE_URL}/rest/v1/bookmarks?user_id=eq.${encodeURIComponent(user.id)}&url=eq.${encodeURIComponent(normalizedUrl)}&select=*&limit=1`,
            {
                method: "GET",
                headers: {
                    apikey: SUPABASE_ANON_KEY,
                    "Accept-Profile": "qbm"
                }
            }
        );
        if (!res.ok) return;

        const rows = await res.json();
        if (Array.isArray(rows) && rows.length > 0) {
            await cacheSavedBookmark(rows[0]);
        }
    } catch (_) { }
}

async function tryOpenPopup() {
    if (typeof chrome.action.openPopup !== "function") return;
    try {
        await chrome.action.openPopup();
    } catch (_) {
        // Older Chrome versions or missing user gesture; badge + tooltip still show.
    }
}

async function saveBookmarkBackground({ url, title, favIconUrl = "", tabId }) {
    const normalizedUrl = normalizeUrl(url);
    if (!isBookmarkableUrl(normalizedUrl)) {
        flashBadge("!", BADGE_COLORS.error, "Can't bookmark this page", tabId);
        return;
    }

    const stored = await chrome.storage.local.get([SESSION_KEY, USER_KEY]);
    const session = stored[SESSION_KEY];
    const user = stored[USER_KEY];

    if (!session?.access_token || !user?.id) {
        flashBadge("!", BADGE_COLORS.error, "Sign in to Quick Bookmarks to save", tabId);
        await tryOpenPopup();
        return;
    }

    const entry = {
        user_id: user.id,
        url: normalizedUrl,
        title: (title || "").trim() || normalizedUrl,
        favicon_url: favIconUrl || "",
        created_at: new Date().toISOString()
    };

    try {
        const res = await fetchWithAuth(
            `${SUPABASE_URL}/rest/v1/bookmarks?on_conflict=user_id,url`,
            {
                method: "POST",
                headers: {
                    apikey: SUPABASE_ANON_KEY,
                    "Content-Type": "application/json",
                    "Content-Profile": "qbm",
                    Prefer: "resolution=ignore-duplicates,return=representation"
                },
                body: JSON.stringify([entry])
            }
        );

        if (res.status === 401) {
            flashBadge("!", BADGE_COLORS.error, "Session expired — sign in to save", tabId);
            await tryOpenPopup();
            return;
        }

        if (!res.ok) {
            let errMsg = "Save failed — try again";
            try {
                const data = await res.json();
                if (data?.message || data?.error) {
                    errMsg = `Save failed: ${data.message || data.error}`;
                }
            } catch (_) { }
            flashBadge("!", BADGE_COLORS.error, errMsg, tabId);
            return;
        }

        const rows = await res.json();
        if (Array.isArray(rows) && rows.length > 0) {
            await cacheSavedBookmark(rows[0]);
            flashBadge("✓", BADGE_COLORS.saved, "Saved to Quick Bookmarks", tabId);
        } else {
            flashBadge("•", BADGE_COLORS.exists, "Already saved in Quick Bookmarks", tabId);
            await fetchAndCacheExistingBookmark(user, normalizedUrl);
        }
    } catch (err) {
        if (err?.code === "AUTH_EXPIRED") {
            flashBadge("!", BADGE_COLORS.error, "Session expired — sign in to save", tabId);
            await tryOpenPopup();
            return;
        }
        flashBadge("!", BADGE_COLORS.error, "Save failed — check connection", tabId);
    }
}

function setupContextMenus() {
    chrome.contextMenus.removeAll(() => {
        chrome.contextMenus.create(
            {
                id: MENU_SAVE_PAGE_ID,
                title: "Save page to Quick Bookmarks",
                contexts: ["page"],
                documentUrlPatterns: HTTP_URL_PATTERNS
            },
            () => {
                void chrome.runtime.lastError;
            }
        );
        chrome.contextMenus.create(
            {
                id: MENU_SAVE_LINK_ID,
                title: "Save link to Quick Bookmarks",
                contexts: ["link"],
                targetUrlPatterns: HTTP_URL_PATTERNS
            },
            () => {
                void chrome.runtime.lastError;
            }
        );
    });
}

chrome.runtime.onInstalled.addListener(() => {
    setupContextMenus();
    updateActiveTabBadge({ force: true });
});

chrome.runtime.onStartup.addListener(() => {
    updateActiveTabBadge({ force: true });
});

chrome.tabs.onActivated.addListener(({ tabId }) => {
    updateTabBadge(tabId);
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
    if (changeInfo.url) {
        updateTabBadge(tabId, { url: changeInfo.url, force: true });
    } else if (changeInfo.status === "complete") {
        updateTabBadge(tabId, { url: tab?.url });
    }
});

chrome.tabs.onRemoved.addListener((tabId) => {
    clearBadgeTimer(tabId);
});

chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== "local") return;
    if (changes[CACHE_KEY] || changes[SESSION_KEY] || changes[USER_KEY]) {
        updateActiveTabBadge();
    }
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
    if (info.menuItemId === MENU_SAVE_PAGE_ID) {
        const pageUrl = tab?.url || info.pageUrl || "";
        saveBookmarkBackground({
            url: pageUrl,
            title: tab?.title || pageUrl,
            favIconUrl: tab?.favIconUrl || "",
            tabId: tab?.id
        });
    } else if (info.menuItemId === MENU_SAVE_LINK_ID) {
        const linkUrl = info.linkUrl || "";
        saveBookmarkBackground({
            url: linkUrl,
            title: deriveLinkTitle(linkUrl, info.selectionText),
            favIconUrl: "",
            tabId: tab?.id
        });
    }
});

chrome.commands.onCommand.addListener(async (command) => {
    if (command !== CMD_SAVE_PAGE) return;

    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.url) {
        flashBadge("!", BADGE_COLORS.error, "Can't bookmark this page", tab?.id);
        return;
    }

    await saveBookmarkBackground({
        url: tab.url,
        title: tab.title || tab.url,
        favIconUrl: tab.favIconUrl || "",
        tabId: tab.id
    });
});

function getGoogleAuthToken(interactive = true) {
    return new Promise((resolve, reject) => {
        chrome.identity.getAuthToken({ interactive }, (token) => {
            if (chrome.runtime.lastError || !token) {
                reject(new Error(chrome.runtime.lastError?.message || "Could not get browser account token."));
                return;
            }
            resolve(token);
        });
    });
}

async function handleSignIn() {
    const accessToken = await getGoogleAuthToken(true);

    const res = await fetch(`${SUPABASE_URL}/functions/v1/${AUTH_FUNCTION_NAME}`, {
        method: "POST",
        headers: {
            apikey: SUPABASE_ANON_KEY,
            "Content-Type": "application/json"
        },
        body: JSON.stringify({ accessToken })
    });

    const data = await res.json();
    if (!res.ok) {
        throw new Error(data.error || "Sign-in failed.");
    }

    await chrome.storage.local.set({
        [SESSION_KEY]: data.session,
        [USER_KEY]: data.user
    });

    return { session: data.session, user: data.user };
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === "SIGN_IN") {
        handleSignIn()
            .then((result) => sendResponse({ ok: true, ...result }))
            .catch((err) => sendResponse({ ok: false, error: err.message }));
        return true; // keep message channel open for async response
    }

    if (message?.type === "REFRESH_SESSION") {
        refreshSession({ failedToken: message.failedToken || null })
            .then((session) => sendResponse({ ok: true, session }))
            .catch((err) => sendResponse({ ok: false, error: err.message, code: err.code }));
        return true;
    }
});