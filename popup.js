const { SUPABASE_URL, SUPABASE_ANON_KEY, AUTH_FUNCTION_NAME } = window.APP_CONFIG;

const LEGACY_STORAGE_KEY = "bookmarks";
const CACHE_KEY = "bookmarks_cache";
const SESSION_KEY = "supabase_session";
const USER_KEY = "auth_user";

const RESTRICTED_PREFIXES = [
    "chrome://",
    "edge://",
    "about:",
    "chrome-extension://",
    "devtools://",
    "view-source:"
];

const FALLBACK_FAVICON_SVG = `<div class="favicon-fallback" aria-hidden="true"><svg width="11" height="11" viewBox="0 0 16 16" fill="none"><circle cx="8" cy="8" r="6" stroke="currentColor" stroke-width="1.4"/><path d="M2.5 8H13.5M8 2C9.7 3.8 10.5 5.8 10.5 8C10.5 10.2 9.7 12.2 8 14C6.3 12.2 5.5 10.2 5.5 8C5.5 5.8 6.3 3.8 8 2Z" stroke="currentColor" stroke-width="1.2"/></svg></div>`;

// DOM
const authView = document.getElementById("authView");
const appView = document.getElementById("appView");
const signInBtn = document.getElementById("signInBtn");
const authError = document.getElementById("authError");
const userInfo = document.getElementById("userInfo");
const userAvatar = document.getElementById("userAvatar");
const userInitial = document.getElementById("userInitial");
const userEmail = document.getElementById("userEmail");
const signOutBtn = document.getElementById("signOutBtn");
const toggleSaveBtn = document.getElementById("toggleSaveBtn");
const shortcutHint = document.getElementById("shortcutHint");
const statusHint = document.getElementById("statusHint");
const syncError = document.getElementById("syncError");
const searchInput = document.getElementById("searchInput");
const bookmarkList = document.getElementById("bookmarkList");
const emptyState = document.getElementById("emptyState");

let currentTab = null;
let currentSession = null;
let currentUser = null;
let allBookmarks = [];
let saveShortcut = "";
let openShortcut = "";

function normalizeUrl(url = "") {
    return url.trim();
}

function isRestrictedUrl(url = "") {
    return !url || RESTRICTED_PREFIXES.some((p) => url.toLowerCase().startsWith(p));
}

function showAuthError(message) {
    authError.textContent = message;
    authError.hidden = !message;
}

function showSyncError(message) {
    syncError.textContent = message;
    syncError.hidden = !message;
}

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

function removeCachedGoogleToken(token) {
    return new Promise((resolve) => {
        chrome.identity.removeCachedAuthToken({ token }, () => resolve());
    });
}

async function supabaseRequest(path, options = {}) {
    const token = currentSession?.access_token;
    const method = (options.method || "GET").toUpperCase();

    const headers = {
        apikey: SUPABASE_ANON_KEY,
        "Content-Type": "application/json",
        ...(method === "GET" || method === "HEAD"
            ? { "Accept-Profile": "qbm" }
            : { "Content-Profile": "qbm" }),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(options.headers || {})
    };

    const res = await fetch(`${SUPABASE_URL}${path}`, {
        ...options,
        headers
    });

    if (!res.ok) {
        let errText = `Sync error (${res.status})`;
        try {
            const data = await res.json();
            errText = data.message || data.error || errText;
        } catch (_) { }
        throw new Error(errText);
    }

    if (res.status === 204) return null;
    const text = await res.text();
    return text ? JSON.parse(text) : null;
}

function mapRowToLocal(row) {
    return {
        id: row.id,
        url: row.url,
        title: row.title,
        favIconUrl: row.favicon_url || "",
        createdAt: new Date(row.created_at).getTime(),
        updatedAt: new Date(row.updated_at || row.created_at).getTime()
    };
}

async function saveCache() {
    await chrome.storage.local.set({ [CACHE_KEY]: allBookmarks });
}

async function migrateLegacyBookmarksIfPresent() {
    const data = await chrome.storage.local.get(LEGACY_STORAGE_KEY);
    const legacy = data[LEGACY_STORAGE_KEY];
    if (!Array.isArray(legacy) || legacy.length === 0) return;

    const payload = legacy.map((item) => ({
        user_id: currentUser.id,
        url: normalizeUrl(item.url),
        title: item.title || item.url,
        favicon_url: item.favIconUrl || "",
        created_at: new Date(item.createdAt || Date.now()).toISOString()
    }));

    await supabaseRequest("/rest/v1/bookmarks?on_conflict=user_id,url", {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify(payload)
    });

    await chrome.storage.local.remove(LEGACY_STORAGE_KEY);
}

async function syncFromCloud() {
    try {
        showSyncError("");
        const rows = await supabaseRequest(
            "/rest/v1/bookmarks?select=*&order=created_at.desc"
        );
        allBookmarks = (rows || []).map(mapRowToLocal);
        await saveCache();
        updateSaveButton();
        renderBookmarks();
    } catch (err) {
        showSyncError(`Offline / sync failed: ${err.message}`);
    }
}

async function upsertBookmarkCloud(entry) {
    const rows = await supabaseRequest("/rest/v1/bookmarks?on_conflict=user_id,url", {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates,return=representation" },
        body: JSON.stringify([
            {
                user_id: currentUser.id,
                url: entry.url,
                title: entry.title,
                favicon_url: entry.favIconUrl || "",
                created_at: new Date(entry.createdAt).toISOString()
            }
        ])
    });
    return rows?.[0] ? mapRowToLocal(rows[0]) : entry;
}

async function deleteBookmarkCloud(url) {
    const encodedUrl = encodeURIComponent(url);
    await supabaseRequest(
        `/rest/v1/bookmarks?user_id=eq.${currentUser.id}&url=eq.${encodedUrl}`,
        { method: "DELETE" }
    );
}

function renderUserHeader() {
    userEmail.textContent = currentUser.email;
    userInfo.title = currentUser.name ? `${currentUser.name} (${currentUser.email})` : currentUser.email;

    if (currentUser.avatarUrl) {
        userAvatar.src = currentUser.avatarUrl;
        userAvatar.hidden = false;
        userInitial.hidden = true;
        userAvatar.addEventListener("error", () => {
            userAvatar.hidden = true;
            userInitial.hidden = false;
            userInitial.textContent = (currentUser.email || "?")[0].toUpperCase();
        });
    } else {
        userAvatar.hidden = true;
        userInitial.hidden = false;
        userInitial.textContent = (currentUser.email || "?")[0].toUpperCase();
    }
}

function showAppView() {
    authView.hidden = true;
    appView.hidden = false;
    renderUserHeader();
    updateSaveButton();
    renderBookmarks();
}

function showAuthView() {
    appView.hidden = true;
    authView.hidden = false;
}

function isCurrentPageSaved() {
    if (!currentTab || isRestrictedUrl(currentTab.url)) return false;
    const target = normalizeUrl(currentTab.url);
    return allBookmarks.some((item) => normalizeUrl(item.url) === target);
}

function updateSaveButton() {
    if (!currentTab || isRestrictedUrl(currentTab.url)) {
        toggleSaveBtn.disabled = true;
        toggleSaveBtn.classList.remove("saved");
        toggleSaveBtn.textContent = "Save this page";
        toggleSaveBtn.title = "";
        statusHint.hidden = false;
        statusHint.textContent = "Can't bookmark internal pages";
        return;
    }

    toggleSaveBtn.disabled = false;
    statusHint.hidden = true;

    if (isCurrentPageSaved()) {
        toggleSaveBtn.classList.add("saved");
        toggleSaveBtn.textContent = "Saved ✓ — Remove";
        toggleSaveBtn.title = "Remove this page from Quick Bookmarks";
    } else {
        toggleSaveBtn.classList.remove("saved");
        toggleSaveBtn.textContent = "Save this page";
        toggleSaveBtn.title = saveShortcut ? `Save this page (${saveShortcut})` : "Save this page";
    }
}

function renderShortcutHint() {
    shortcutHint.innerHTML = "";
    const parts = [];
    if (saveShortcut) parts.push({ label: "Save", key: saveShortcut });
    if (openShortcut) parts.push({ label: "Open", key: openShortcut });

    if (parts.length === 0) {
        shortcutHint.hidden = true;
        return;
    }

    parts.forEach((part, index) => {
        if (index > 0) {
            const sep = document.createElement("span");
            sep.className = "shortcut-hint-sep";
            sep.setAttribute("aria-hidden", "true");
            sep.textContent = "·";
            shortcutHint.appendChild(sep);
        }

        const item = document.createElement("span");
        item.className = "shortcut-hint-item";

        const label = document.createElement("span");
        label.textContent = part.label;

        const kbd = document.createElement("kbd");
        kbd.textContent = part.key;

        item.appendChild(label);
        item.appendChild(kbd);
        shortcutHint.appendChild(item);
    });

    shortcutHint.hidden = false;
}

async function loadShortcuts() {
    if (!chrome.commands?.getAll) return;
    try {
        const commands = await chrome.commands.getAll();
        const saveCmd = commands.find((c) => c.name === "save-current-page");
        const openCmd = commands.find((c) => c.name === "_execute_action");
        saveShortcut = saveCmd?.shortcut || "";
        openShortcut = openCmd?.shortcut || "";
        renderShortcutHint();
        updateSaveButton();
    } catch (_) { }
}

function createFaviconElement(favIconUrl) {
    const favWrap = document.createElement("span");
    favWrap.className = "favicon-wrap";

    if (!favIconUrl || isRestrictedUrl(favIconUrl)) {
        favWrap.innerHTML = FALLBACK_FAVICON_SVG;
        return favWrap;
    }

    const img = document.createElement("img");
    img.className = "favicon";
    img.src = favIconUrl;
    img.alt = "";
    img.addEventListener("error", () => {
        favWrap.innerHTML = FALLBACK_FAVICON_SVG;
    });
    favWrap.appendChild(img);
    return favWrap;
}

function renderBookmarks() {
    const query = searchInput.value.trim().toLowerCase();
    const filtered = query
        ? allBookmarks.filter(
            (item) =>
                (item.title || "").toLowerCase().includes(query) ||
                (item.url || "").toLowerCase().includes(query)
        )
        : allBookmarks;

    bookmarkList.innerHTML = "";

    if (allBookmarks.length === 0) {
        emptyState.hidden = false;
        emptyState.textContent = "No bookmarks yet.";
        return;
    }

    if (filtered.length === 0) {
        emptyState.hidden = false;
        emptyState.textContent = "No matching bookmarks.";
        return;
    }

    emptyState.hidden = true;

    for (const item of filtered) {
        const li = document.createElement("li");
        li.className = "bookmark-item";

        const linkBtn = document.createElement("button");
        linkBtn.className = "bookmark-link";
        linkBtn.type = "button";
        linkBtn.title = `${item.title || item.url}\n${item.url}`;
        linkBtn.addEventListener("click", () => {
            chrome.tabs.create({ url: item.url });
        });

        const favWrap = createFaviconElement(item.favIconUrl);

        const meta = document.createElement("span");
        meta.className = "bookmark-meta";

        const titleEl = document.createElement("span");
        titleEl.className = "bookmark-title";
        titleEl.textContent = item.title || item.url;

        const urlEl = document.createElement("span");
        urlEl.className = "bookmark-url";
        urlEl.textContent = item.url.replace(/^https?:\/\//, "");

        meta.appendChild(titleEl);
        meta.appendChild(urlEl);
        linkBtn.appendChild(favWrap);
        linkBtn.appendChild(meta);

        const deleteBtn = document.createElement("button");
        deleteBtn.className = "delete-btn";
        deleteBtn.type = "button";
        deleteBtn.title = "Delete bookmark";
        deleteBtn.setAttribute("aria-label", `Remove ${item.title || item.url}`);
        deleteBtn.textContent = "×";
        deleteBtn.addEventListener("click", async () => {
            allBookmarks = allBookmarks.filter((b) => b.url !== item.url);
            await saveCache();
            updateSaveButton();
            renderBookmarks();
            try {
                showSyncError("");
                await deleteBookmarkCloud(item.url);
            } catch (err) {
                showSyncError(`Delete sync failed: ${err.message}`);
            }
        });

        li.appendChild(linkBtn);
        li.appendChild(deleteBtn);
        bookmarkList.appendChild(li);
    }
}

signInBtn.addEventListener("click", async () => {
    signInBtn.disabled = true;
    signInBtn.textContent = "Signing in...";
    showAuthError("");

    try {
        const response = await chrome.runtime.sendMessage({ type: "SIGN_IN" });
        if (!response?.ok) {
            throw new Error(response?.error || "Sign-in failed.");
        }

        currentSession = response.session;
        currentUser = response.user;

        await migrateLegacyBookmarksIfPresent();
        showAppView();
        await syncFromCloud();
    } catch (err) {
        // If the popup closed during OAuth, background.js still finishes
        // saving the session to chrome.storage.local for the next open.
        showAuthError(err.message || "Could not sign in with browser account.");
    } finally {
        signInBtn.disabled = false;
        signInBtn.textContent = "Continue with browser account";
    }
});

signOutBtn.addEventListener("click", async () => {
    try {
        const token = await getGoogleAuthToken(false);
        await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(token)}`, {
            method: "POST"
        }).catch(() => { });
        await removeCachedGoogleToken(token);
    } catch (_) { }

    currentSession = null;
    currentUser = null;
    allBookmarks = [];

    await chrome.storage.local.remove([SESSION_KEY, USER_KEY, CACHE_KEY]);
    showSyncError("");
    showAuthView();
});

toggleSaveBtn.addEventListener("click", async () => {
    if (!currentTab || isRestrictedUrl(currentTab.url)) return;

    const url = normalizeUrl(currentTab.url);
    const existingIndex = allBookmarks.findIndex((item) => normalizeUrl(item.url) === url);

    if (existingIndex !== -1) {
        allBookmarks.splice(existingIndex, 1);
        await saveCache();
        updateSaveButton();
        renderBookmarks();

        try {
            showSyncError("");
            await deleteBookmarkCloud(url);
        } catch (err) {
            showSyncError(`Remove sync failed: ${err.message}`);
        }
    } else {
        const newEntry = {
            url,
            title: currentTab.title || url,
            favIconUrl: currentTab.favIconUrl || "",
            createdAt: Date.now(),
            updatedAt: Date.now()
        };
        allBookmarks.unshift(newEntry);
        await saveCache();
        updateSaveButton();
        renderBookmarks();

        try {
            showSyncError("");
            const saved = await upsertBookmarkCloud(newEntry);
            allBookmarks = allBookmarks.map((b) => (b.url === url ? saved : b));
            await saveCache();
        } catch (err) {
            showSyncError(`Save sync failed: ${err.message}`);
        }
    }
});

searchInput.addEventListener("input", renderBookmarks);

(async function init() {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    currentTab = tab || null;
    loadShortcuts();

    const stored = await chrome.storage.local.get([SESSION_KEY, USER_KEY, CACHE_KEY]);
    currentSession = stored[SESSION_KEY] || null;
    currentUser = stored[USER_KEY] || null;
    allBookmarks = Array.isArray(stored[CACHE_KEY]) ? stored[CACHE_KEY] : [];
    allBookmarks.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

    if (currentSession?.access_token && currentUser?.id) {
        showAppView();
        syncFromCloud();
    } else {
        showAuthView();
    }
})();