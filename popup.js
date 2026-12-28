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
const EDIT_ICON_SVG = `<svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M11.6 2.4a1.4 1.4 0 0 1 2 2L5.5 12.5 2.5 13.5l1-3L11.6 2.4Z" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>`;
const PIN_ICON_SVG = `<svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M5.5 2.5h5V4l-1 1v2.5l2 2v1h-7v-1l2-2V5l-1-1V2.5Z" stroke="currentColor" stroke-width="1.25" stroke-linejoin="round"/><path d="M8 10.5V14" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>`;
const PIN_FILLED_ICON_SVG = `<svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M5.5 2.5h5V4l-1 1v2.5l2 2v1h-7v-1l2-2V5l-1-1V2.5Z" fill="currentColor" stroke="currentColor" stroke-width="1.1" stroke-linejoin="round"/><path d="M8 10.5V14" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>`;

const TOAST_DURATION = {
    info: 2500,
    success: 2500,
    error: 4000,
    undo: 5000
};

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
const bookmarkCount = document.getElementById("bookmarkCount");
const syncBtn = document.getElementById("syncBtn");
const syncBtnLabel = document.getElementById("syncBtnLabel");
const pinnedSection = document.getElementById("pinnedSection");
const pinnedLabel = document.getElementById("pinnedLabel");
const pinnedList = document.getElementById("pinnedList");
const savedSection = document.getElementById("savedSection");
const savedLabel = document.getElementById("savedLabel");
const bookmarkList = document.getElementById("bookmarkList");
const emptyState = document.getElementById("emptyState");
const toast = document.getElementById("toast");
const toastMessage = document.getElementById("toastMessage");
const toastActionBtn = document.getElementById("toastActionBtn");
const toastDismissBtn = document.getElementById("toastDismissBtn");

let currentTab = null;
let currentSession = null;
let currentUser = null;
let allBookmarks = [];
let saveShortcut = "";
let openShortcut = "";
let editingUrl = null;
let isSyncing = false;

let toastTimer = null;
let toastRemainingMs = 0;
let toastStartedAt = 0;
let toastActionFn = null;
let toastUndoToken = null;
let deleteSeq = 0;
const undoneDeleteTokens = new Set();
let pinSeq = 0;
const latestPinTokenByUrl = new Map();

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

function clearToastTimer() {
    if (toastTimer) {
        clearTimeout(toastTimer);
        toastTimer = null;
    }
}

function startToastTimer(ms) {
    clearToastTimer();
    toastRemainingMs = ms;
    toastStartedAt = Date.now();
    toastTimer = setTimeout(() => {
        hideToast();
    }, ms);
}

function hideToast() {
    clearToastTimer();
    toastRemainingMs = 0;
    toastStartedAt = 0;
    toastActionFn = null;
    toastUndoToken = null;
    toast.hidden = true;
    toast.classList.remove("toast-success", "toast-error");
    toastActionBtn.hidden = true;
    toastActionBtn.textContent = "";
}

function showToast(message, options = {}) {
    const {
        variant = "info",
        duration = TOAST_DURATION[variant] || TOAST_DURATION.info,
        actionLabel = "",
        onAction = null,
        undoToken = null
    } = options;

    clearToastTimer();
    toast.classList.remove("toast-success", "toast-error");
    if (variant === "success") toast.classList.add("toast-success");
    if (variant === "error") toast.classList.add("toast-error");

    toastMessage.textContent = message;
    toastActionFn = typeof onAction === "function" ? onAction : null;
    toastUndoToken = undoToken;

    if (actionLabel && toastActionFn) {
        toastActionBtn.textContent = actionLabel;
        toastActionBtn.hidden = false;
    } else {
        toastActionBtn.textContent = "";
        toastActionBtn.hidden = true;
    }

    toast.hidden = false;
    toastRemainingMs = duration;
    toastStartedAt = 0;

    if (!toast.matches(":hover")) {
        startToastTimer(duration);
    }
}

function updateSyncButtonState() {
    syncBtn.disabled = isSyncing || editingUrl !== null;
    syncBtn.classList.toggle("syncing", isSyncing);
    syncBtnLabel.textContent = isSyncing ? "Syncing..." : "Sync";
}

function updateBookmarkCount(filteredCount) {
    const hasQuery = searchInput.value.trim().length > 0;
    if (hasQuery) {
        bookmarkCount.textContent = `${filteredCount} matching`;
    } else {
        const total = allBookmarks.length;
        bookmarkCount.textContent = `${total} ${total === 1 ? "bookmark" : "bookmarks"}`;
    }
}

function sortBookmarksLocal() {
    allBookmarks.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}

function restoreBookmarkLocal(entry) {
    const targetUrl = normalizeUrl(entry.url);
    allBookmarks = [
        entry,
        ...allBookmarks.filter((item) => normalizeUrl(item.url) !== targetUrl)
    ];
    sortBookmarksLocal();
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

function isAuthExpiredError(err) {
    return err?.code === "AUTH_EXPIRED";
}

function clearLocalSessionState() {
    currentSession = null;
    currentUser = null;
    allBookmarks = [];
    editingUrl = null;
    isSyncing = false;
    latestPinTokenByUrl.clear();
    hideToast();
    updateSyncButtonState();
    showSyncError("");
}

async function handleAuthExpired(message = "Your session expired — please sign in again.") {
    clearLocalSessionState();
    showAuthError(message);
    showAuthView();
    await chrome.storage.local.remove([SESSION_KEY, USER_KEY, CACHE_KEY]);
}

async function requestSessionRefresh(failedToken = null) {
    const response = await chrome.runtime.sendMessage({
        type: "REFRESH_SESSION",
        failedToken
    });

    if (!response?.ok) {
        const err = new Error(response?.error || "Session refresh failed.");
        if (response?.code) err.code = response.code;
        throw err;
    }

    currentSession = response.session;
    return response.session;
}

async function supabaseRequest(path, options = {}) {
    const token = currentSession?.access_token;
    const method = (options.method || "GET").toUpperCase();

    const makeRequest = (accessToken) =>
        fetch(`${SUPABASE_URL}${path}`, {
            ...options,
            headers: {
                apikey: SUPABASE_ANON_KEY,
                "Content-Type": "application/json",
                ...(method === "GET" || method === "HEAD"
                    ? { "Accept-Profile": "qbm" }
                    : { "Content-Profile": "qbm" }),
                ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
                ...(options.headers || {})
            }
        });

    let res = await makeRequest(token);

    if (res.status === 401 && token) {
        try {
            const refreshed = await requestSessionRefresh(token);
            res = await makeRequest(refreshed.access_token);
        } catch (err) {
            if (isAuthExpiredError(err)) {
                await handleAuthExpired(err.message);
            }
            throw err;
        }
    }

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
        pinnedAt: row.pinned_at ? new Date(row.pinned_at).getTime() : null,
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

async function syncFromCloud({ manual = false } = {}) {
    if (isSyncing) return;
    isSyncing = true;
    updateSyncButtonState();

    try {
        showSyncError("");
        const rows = await supabaseRequest(
            "/rest/v1/bookmarks?select=*&order=created_at.desc"
        );
        allBookmarks = (rows || []).map(mapRowToLocal);
        sortBookmarksLocal();
        await saveCache();
        updateSaveButton();
        renderBookmarks();
        if (manual) {
            showToast("Synced", { variant: "success", duration: TOAST_DURATION.success });
        }
    } catch (err) {
        if (isAuthExpiredError(err)) return;
        showSyncError(`Offline / sync failed: ${err.message}`);
        if (manual) {
            showToast(`Sync failed: ${err.message}`, { variant: "error", duration: TOAST_DURATION.error });
        }
    } finally {
        isSyncing = false;
        updateSyncButtonState();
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
                pinned_at: entry.pinnedAt ? new Date(entry.pinnedAt).toISOString() : null,
                created_at: new Date(entry.createdAt).toISOString()
            }
        ])
    });
    return rows?.[0] ? mapRowToLocal(rows[0]) : entry;
}

async function updateBookmarkTitleCloud(url, title) {
    const encodedUrl = encodeURIComponent(url);
    const rows = await supabaseRequest(
        `/rest/v1/bookmarks?user_id=eq.${currentUser.id}&url=eq.${encodedUrl}`,
        {
            method: "PATCH",
            headers: { Prefer: "return=representation" },
            body: JSON.stringify({ title })
        }
    );
    if (!Array.isArray(rows) || rows.length === 0) {
        throw new Error("Bookmark not found — sync to refresh");
    }
    return mapRowToLocal(rows[0]);
}

async function updateBookmarkPinCloud(url, pinnedAt) {
    const encodedUrl = encodeURIComponent(url);
    const rows = await supabaseRequest(
        `/rest/v1/bookmarks?user_id=eq.${currentUser.id}&url=eq.${encodedUrl}`,
        {
            method: "PATCH",
            headers: { Prefer: "return=representation" },
            body: JSON.stringify({
                pinned_at: pinnedAt ? new Date(pinnedAt).toISOString() : null
            })
        }
    );
    if (!Array.isArray(rows) || rows.length === 0) {
        throw new Error("Bookmark not found — sync to refresh");
    }
    return mapRowToLocal(rows[0]);
}

async function togglePinBookmark(item) {
    const targetUrl = normalizeUrl(item.url);
    const prevPinnedAt = item.pinnedAt || null;
    const prevUpdatedAt = item.updatedAt;
    const wasPinned = Boolean(prevPinnedAt);
    const nextPinnedAt = wasPinned ? null : Date.now();
    const token = ++pinSeq;

    latestPinTokenByUrl.set(targetUrl, token);

    allBookmarks = allBookmarks.map((b) =>
        normalizeUrl(b.url) === targetUrl
            ? { ...b, pinnedAt: nextPinnedAt, updatedAt: Date.now() }
            : b
    );
    await saveCache();
    renderBookmarks();

    try {
        showSyncError("");
        const updated = await updateBookmarkPinCloud(item.url, nextPinnedAt);
        if (latestPinTokenByUrl.get(targetUrl) !== token) return;
        allBookmarks = allBookmarks.map((b) =>
            normalizeUrl(b.url) === targetUrl ? updated : b
        );
        await saveCache();
        renderBookmarks();
        showToast(wasPinned ? "Unpinned" : "Pinned", {
            variant: "success",
            duration: TOAST_DURATION.success
        });
    } catch (err) {
        if (isAuthExpiredError(err)) return;
        if (latestPinTokenByUrl.get(targetUrl) !== token) return;
        allBookmarks = allBookmarks.map((b) =>
            normalizeUrl(b.url) === targetUrl
                ? { ...b, pinnedAt: prevPinnedAt, updatedAt: prevUpdatedAt }
                : b
        );
        await saveCache();
        renderBookmarks();
        showToast(`${wasPinned ? "Unpin" : "Pin"} failed: ${err.message}`, {
            variant: "error",
            duration: TOAST_DURATION.error
        });
    } finally {
        if (latestPinTokenByUrl.get(targetUrl) === token) {
            latestPinTokenByUrl.delete(targetUrl);
        }
    }
}

async function deleteBookmarkCloud(url) {
    const encodedUrl = encodeURIComponent(url);
    await supabaseRequest(
        `/rest/v1/bookmarks?user_id=eq.${currentUser.id}&url=eq.${encodedUrl}`,
        { method: "DELETE" }
    );
}

async function undoDeleteBookmark(deletedItem, token, pendingDeletePromise) {
    undoneDeleteTokens.add(token);
    restoreBookmarkLocal(deletedItem);
    await saveCache();
    updateSaveButton();
    renderBookmarks();

    try {
        showSyncError("");
        await pendingDeletePromise.catch(() => { });
        if (!currentSession?.access_token || !currentUser?.id) return;
        const saved = await upsertBookmarkCloud(deletedItem);
        const targetUrl = normalizeUrl(deletedItem.url);
        allBookmarks = allBookmarks.map((b) =>
            normalizeUrl(b.url) === targetUrl ? saved : b
        );
        sortBookmarksLocal();
        await saveCache();
        showToast("Bookmark restored", { variant: "success", duration: TOAST_DURATION.success });
    } catch (err) {
        if (isAuthExpiredError(err)) return;
        const targetUrl = normalizeUrl(deletedItem.url);
        allBookmarks = allBookmarks.filter((b) => normalizeUrl(b.url) !== targetUrl);
        await saveCache();
        updateSaveButton();
        renderBookmarks();
        showToast(`Undo failed: ${err.message}`, { variant: "error", duration: TOAST_DURATION.error });
    } finally {
        undoneDeleteTokens.delete(token);
    }
}

async function deleteBookmarkWithUndo(item) {
    const deletedItem = { ...item };
    const targetUrl = normalizeUrl(deletedItem.url);
    const token = ++deleteSeq;

    if (editingUrl !== null && normalizeUrl(editingUrl) === targetUrl) {
        editingUrl = null;
        updateSyncButtonState();
    }

    allBookmarks = allBookmarks.filter((b) => normalizeUrl(b.url) !== targetUrl);
    await saveCache();
    updateSaveButton();
    renderBookmarks();

    const deletePromise = deleteBookmarkCloud(deletedItem.url);

    showToast("Bookmark deleted", {
        duration: TOAST_DURATION.undo,
        actionLabel: "Undo",
        undoToken: token,
        onAction: () => undoDeleteBookmark(deletedItem, token, deletePromise)
    });

    try {
        showSyncError("");
        await deletePromise;
    } catch (err) {
        if (isAuthExpiredError(err) || undoneDeleteTokens.has(token)) return;
        restoreBookmarkLocal(deletedItem);
        await saveCache();
        updateSaveButton();
        renderBookmarks();
        showToast(`Delete failed: ${err.message}`, { variant: "error", duration: TOAST_DURATION.error });
    }
}

async function commitTitleEdit(item, rawTitle) {
    const nextTitle = rawTitle.trim();
    const prevTitle = item.title || item.url;
    const prevUpdatedAt = item.updatedAt;
    const targetUrl = normalizeUrl(item.url);

    editingUrl = null;
    updateSyncButtonState();

    if (!nextTitle || nextTitle === prevTitle) {
        renderBookmarks();
        return;
    }

    allBookmarks = allBookmarks.map((b) =>
        normalizeUrl(b.url) === targetUrl
            ? { ...b, title: nextTitle, updatedAt: Date.now() }
            : b
    );
    await saveCache();
    renderBookmarks();

    try {
        showSyncError("");
        const updated = await updateBookmarkTitleCloud(item.url, nextTitle);
        allBookmarks = allBookmarks.map((b) =>
            normalizeUrl(b.url) === targetUrl ? updated : b
        );
        await saveCache();
        showToast("Title updated", { variant: "success", duration: TOAST_DURATION.success });
    } catch (err) {
        if (isAuthExpiredError(err)) return;
        allBookmarks = allBookmarks.map((b) =>
            normalizeUrl(b.url) === targetUrl
                ? { ...b, title: prevTitle, updatedAt: prevUpdatedAt }
                : b
        );
        await saveCache();
        renderBookmarks();
        showToast(`Update failed: ${err.message}`, { variant: "error", duration: TOAST_DURATION.error });
    }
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
    updateSyncButtonState();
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

function createBookmarkItemElement(item) {
    const li = document.createElement("li");
    const isEditing = editingUrl !== null && normalizeUrl(editingUrl) === normalizeUrl(item.url);
    const isPinned = Boolean(item.pinnedAt);
    li.className = isEditing ? "bookmark-item editing" : "bookmark-item";

    const favWrap = createFaviconElement(item.favIconUrl);

    if (isEditing) {
        const editWrap = document.createElement("div");
        editWrap.className = "bookmark-edit-wrap";

        const fields = document.createElement("div");
        fields.className = "bookmark-edit-fields";

        const input = document.createElement("input");
        input.className = "bookmark-edit-input";
        input.type = "text";
        input.value = item.title || item.url;
        input.setAttribute("aria-label", "Edit bookmark title");

        const urlEl = document.createElement("span");
        urlEl.className = "bookmark-url";
        urlEl.textContent = item.url.replace(/^https?:\/\//, "");

        const editActions = document.createElement("div");
        editActions.className = "bookmark-edit-actions";

        const confirmBtn = document.createElement("button");
        confirmBtn.className = "icon-btn confirm-btn";
        confirmBtn.type = "button";
        confirmBtn.title = "Save title";
        confirmBtn.setAttribute("aria-label", "Save title");
        confirmBtn.textContent = "✓";

        const cancelBtn = document.createElement("button");
        cancelBtn.className = "icon-btn cancel-btn";
        cancelBtn.type = "button";
        cancelBtn.title = "Cancel edit";
        cancelBtn.setAttribute("aria-label", "Cancel edit");
        cancelBtn.textContent = "×";

        let finalized = false;
        const saveEdit = () => {
            if (finalized) return;
            finalized = true;
            commitTitleEdit(item, input.value);
        };
        const cancelEdit = () => {
            if (finalized) return;
            finalized = true;
            editingUrl = null;
            updateSyncButtonState();
            renderBookmarks();
        };

        input.addEventListener("keydown", (e) => {
            if (e.key === "Enter") {
                e.preventDefault();
                saveEdit();
            } else if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                cancelEdit();
            }
        });

        input.addEventListener("blur", () => {
            saveEdit();
        });

        // Prevent input blur before button click fires
        confirmBtn.addEventListener("mousedown", (e) => e.preventDefault());
        cancelBtn.addEventListener("mousedown", (e) => e.preventDefault());
        confirmBtn.addEventListener("click", saveEdit);
        cancelBtn.addEventListener("click", cancelEdit);

        fields.appendChild(input);
        fields.appendChild(urlEl);
        editWrap.appendChild(favWrap);
        editWrap.appendChild(fields);
        editActions.appendChild(confirmBtn);
        editActions.appendChild(cancelBtn);

        li.appendChild(editWrap);
        li.appendChild(editActions);

        queueMicrotask(() => {
            input.focus();
            input.select();
        });
        return li;
    }

    const linkBtn = document.createElement("button");
    linkBtn.className = "bookmark-link";
    linkBtn.type = "button";
    linkBtn.title = `${item.title || item.url}\n${item.url}`;
    linkBtn.addEventListener("click", () => {
        chrome.tabs.create({ url: item.url });
    });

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

    const actions = document.createElement("div");
    actions.className = "bookmark-actions";

    const editBtn = document.createElement("button");
    editBtn.className = "edit-btn";
    editBtn.type = "button";
    editBtn.title = "Edit title";
    editBtn.setAttribute("aria-label", `Edit title for ${item.title || item.url}`);
    editBtn.innerHTML = EDIT_ICON_SVG;
    editBtn.addEventListener("click", () => {
        editingUrl = item.url;
        updateSyncButtonState();
        renderBookmarks();
    });

    const deleteBtn = document.createElement("button");
    deleteBtn.className = "delete-btn";
    deleteBtn.type = "button";
    deleteBtn.title = "Delete bookmark";
    deleteBtn.setAttribute("aria-label", `Remove ${item.title || item.url}`);
    deleteBtn.textContent = "×";
    deleteBtn.addEventListener("click", () => {
        deleteBookmarkWithUndo(item);
    });

    const pinBtn = document.createElement("button");
    pinBtn.className = isPinned ? "pin-btn pinned" : "pin-btn";
    pinBtn.type = "button";
    pinBtn.title = isPinned ? "Unpin bookmark" : "Pin bookmark";
    pinBtn.setAttribute("aria-label", `${isPinned ? "Unpin" : "Pin"} ${item.title || item.url}`);
    pinBtn.setAttribute("aria-pressed", String(isPinned));
    pinBtn.innerHTML = isPinned ? PIN_FILLED_ICON_SVG : PIN_ICON_SVG;
    pinBtn.addEventListener("click", () => {
        togglePinBookmark(item);
    });

    actions.appendChild(editBtn);
    actions.appendChild(deleteBtn);
    actions.appendChild(pinBtn);

    li.appendChild(linkBtn);
    li.appendChild(actions);
    return li;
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

    const pinned = filtered
        .filter((item) => Boolean(item.pinnedAt))
        .sort((a, b) => (b.pinnedAt - a.pinnedAt) || ((b.createdAt || 0) - (a.createdAt || 0)));
    const saved = filtered.filter((item) => !item.pinnedAt);

    pinnedList.innerHTML = "";
    bookmarkList.innerHTML = "";
    updateBookmarkCount(filtered.length);

    if (allBookmarks.length === 0) {
        pinnedSection.hidden = true;
        savedSection.hidden = true;
        emptyState.hidden = false;
        emptyState.textContent = "No bookmarks yet.";
        return;
    }

    if (filtered.length === 0) {
        pinnedSection.hidden = true;
        savedSection.hidden = true;
        emptyState.hidden = false;
        emptyState.textContent = "No matching bookmarks.";
        return;
    }

    emptyState.hidden = true;

    const hasPinned = pinned.length > 0;
    const hasSaved = saved.length > 0;

    pinnedSection.hidden = !hasPinned;
    if (hasPinned) {
        pinnedLabel.textContent = `Pinned (${pinned.length})`;
        for (const item of pinned) {
            pinnedList.appendChild(createBookmarkItemElement(item));
        }
    }

    savedSection.hidden = !hasSaved;
    if (hasSaved) {
        savedLabel.hidden = !hasPinned;
        if (hasPinned) {
            savedLabel.textContent = `Saved (${saved.length})`;
        }
        for (const item of saved) {
            bookmarkList.appendChild(createBookmarkItemElement(item));
        }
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

    clearLocalSessionState();
    showAuthError("");
    showAuthView();
    await chrome.storage.local.remove([SESSION_KEY, USER_KEY, CACHE_KEY]);
});

toggleSaveBtn.addEventListener("click", async () => {
    if (!currentTab || isRestrictedUrl(currentTab.url)) return;

    const url = normalizeUrl(currentTab.url);
    const existingItem = allBookmarks.find((item) => normalizeUrl(item.url) === url);

    if (existingItem) {
        await deleteBookmarkWithUndo(existingItem);
    } else {
        const newEntry = {
            url,
            title: currentTab.title || url,
            favIconUrl: currentTab.favIconUrl || "",
            pinnedAt: null,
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
            allBookmarks = allBookmarks.map((b) => (normalizeUrl(b.url) === url ? saved : b));
            await saveCache();
        } catch (err) {
            if (isAuthExpiredError(err)) return;
            showSyncError(`Save sync failed: ${err.message}`);
        }
    }
});

syncBtn.addEventListener("click", () => {
    if (isSyncing || editingUrl !== null) return;
    syncFromCloud({ manual: true });
});

toastActionBtn.addEventListener("click", () => {
    const fn = toastActionFn;
    hideToast();
    if (fn) fn();
});

toastDismissBtn.addEventListener("click", () => {
    hideToast();
});

toast.addEventListener("mouseenter", () => {
    if (toastTimer) {
        const elapsed = Date.now() - toastStartedAt;
        toastRemainingMs = Math.max(0, toastRemainingMs - elapsed);
        clearToastTimer();
    }
});

toast.addEventListener("mouseleave", () => {
    if (!toast.hidden && toastRemainingMs > 0) {
        startToastTimer(toastRemainingMs);
    } else if (!toast.hidden && toastRemainingMs === 0) {
        hideToast();
    }
});

document.addEventListener("keydown", (e) => {
    const isUndoShortcut =
        (e.metaKey || e.ctrlKey) &&
        !e.shiftKey &&
        !e.altKey &&
        e.key.toLowerCase() === "z";
    if (!isUndoShortcut) return;

    const active = document.activeElement;
    const isTyping =
        active &&
        (active.tagName === "INPUT" ||
            active.tagName === "TEXTAREA" ||
            active.isContentEditable);
    if (isTyping || editingUrl !== null) return;

    if (!toast.hidden && toastUndoToken !== null && toastActionFn) {
        e.preventDefault();
        const fn = toastActionFn;
        hideToast();
        fn();
    }
});

searchInput.addEventListener("input", () => {
    if (editingUrl !== null) {
        editingUrl = null;
        updateSyncButtonState();
    }
    renderBookmarks();
});

chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== "local") return;
    if (changes[SESSION_KEY]) {
        currentSession = changes[SESSION_KEY].newValue || null;
    }
    if (changes[USER_KEY]) {
        currentUser = changes[USER_KEY].newValue || null;
    }
});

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