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
const BADGE_DURATION_MS = 2500;
const BADGE_COLORS = {
    saved: "#10b981",
    exists: "#64748b",
    error: "#ef4444"
};

let badgeResetTimer = null;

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
        createdAt: new Date(row.created_at).getTime(),
        updatedAt: new Date(row.updated_at || row.created_at).getTime()
    };
}

function flashBadge(text, color, title) {
    if (badgeResetTimer) {
        clearTimeout(badgeResetTimer);
        badgeResetTimer = null;
    }

    chrome.action.setBadgeBackgroundColor({ color });
    chrome.action.setBadgeTextColor?.({ color: "#ffffff" });
    chrome.action.setBadgeText({ text });
    chrome.action.setTitle({ title });

    badgeResetTimer = setTimeout(() => {
        chrome.action.setBadgeText({ text: "" });
        chrome.action.setTitle({ title: DEFAULT_ACTION_TITLE });
        badgeResetTimer = null;
    }, BADGE_DURATION_MS);
}

async function tryOpenPopup() {
    if (typeof chrome.action.openPopup !== "function") return;
    try {
        await chrome.action.openPopup();
    } catch (_) {
        // Older Chrome versions or missing user gesture; badge + tooltip still show.
    }
}

async function saveBookmarkBackground({ url, title, favIconUrl = "" }) {
    const normalizedUrl = normalizeUrl(url);
    if (!isBookmarkableUrl(normalizedUrl)) {
        flashBadge("!", BADGE_COLORS.error, "Can't bookmark this page");
        return;
    }

    const stored = await chrome.storage.local.get([SESSION_KEY, USER_KEY, CACHE_KEY]);
    const session = stored[SESSION_KEY];
    const user = stored[USER_KEY];

    if (!session?.access_token || !user?.id) {
        flashBadge("!", BADGE_COLORS.error, "Sign in to Quick Bookmarks to save");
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
        const res = await fetch(
            `${SUPABASE_URL}/rest/v1/bookmarks?on_conflict=user_id,url`,
            {
                method: "POST",
                headers: {
                    apikey: SUPABASE_ANON_KEY,
                    "Content-Type": "application/json",
                    "Content-Profile": "qbm",
                    Authorization: `Bearer ${session.access_token}`,
                    Prefer: "resolution=ignore-duplicates,return=representation"
                },
                body: JSON.stringify([entry])
            }
        );

        if (res.status === 401) {
            flashBadge("!", BADGE_COLORS.error, "Session expired — sign in to save");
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
            flashBadge("!", BADGE_COLORS.error, errMsg);
            return;
        }

        const rows = await res.json();
        if (Array.isArray(rows) && rows.length > 0) {
            const saved = mapRowToLocal(rows[0]);
            const cached = Array.isArray(stored[CACHE_KEY]) ? stored[CACHE_KEY] : [];
            const nextCache = [
                saved,
                ...cached.filter((item) => normalizeUrl(item.url) !== normalizedUrl)
            ];
            await chrome.storage.local.set({ [CACHE_KEY]: nextCache });
            flashBadge("✓", BADGE_COLORS.saved, "Saved to Quick Bookmarks");
        } else {
            flashBadge("•", BADGE_COLORS.exists, "Already saved in Quick Bookmarks");
        }
    } catch (_) {
        flashBadge("!", BADGE_COLORS.error, "Save failed — check connection");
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
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
    if (info.menuItemId === MENU_SAVE_PAGE_ID) {
        const pageUrl = tab?.url || info.pageUrl || "";
        saveBookmarkBackground({
            url: pageUrl,
            title: tab?.title || pageUrl,
            favIconUrl: tab?.favIconUrl || ""
        });
    } else if (info.menuItemId === MENU_SAVE_LINK_ID) {
        const linkUrl = info.linkUrl || "";
        saveBookmarkBackground({
            url: linkUrl,
            title: deriveLinkTitle(linkUrl, info.selectionText),
            favIconUrl: ""
        });
    }
});

chrome.commands.onCommand.addListener(async (command) => {
    if (command !== CMD_SAVE_PAGE) return;

    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.url) {
        flashBadge("!", BADGE_COLORS.error, "Can't bookmark this page");
        return;
    }

    await saveBookmarkBackground({
        url: tab.url,
        title: tab.title || tab.url,
        favIconUrl: tab.favIconUrl || ""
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
});