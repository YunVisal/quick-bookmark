(function () {
    const STORAGE_KEYS = {
        LEGACY: "bookmarks",
        CACHE: "bookmarks_cache",
        SESSION: "supabase_session",
        USER: "auth_user"
    };

    const RESTRICTED_PREFIXES = [
        "chrome://",
        "edge://",
        "about:",
        "chrome-extension://",
        "devtools://",
        "view-source:"
    ];

    function normalizeUrl(url = "") {
        return url.trim();
    }

    function isRestrictedUrl(url = "") {
        const normalized = normalizeUrl(url).toLowerCase();
        return !normalized || RESTRICTED_PREFIXES.some((prefix) => normalized.startsWith(prefix));
    }

    function isBookmarkableUrl(url = "") {
        const normalized = normalizeUrl(url);
        if (isRestrictedUrl(normalized)) return false;
        try {
            const parsed = new URL(normalized);
            return parsed.protocol === "http:" || parsed.protocol === "https:";
        } catch (_) {
            return false;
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

    function createAuthExpiredError(message = "Session expired — please sign in again.") {
        const err = new Error(message);
        err.code = "AUTH_EXPIRED";
        return err;
    }

    function isAuthExpiredError(err) {
        return err?.code === "AUTH_EXPIRED";
    }

    async function extractApiErrorMessage(res, fallback = "") {
        try {
            const data = await res.json();
            return data?.error_description || data?.message || data?.error || fallback;
        } catch (_) {
            return fallback;
        }
    }

    function getGoogleAuthToken(interactive = true) {
        return new Promise((resolve, reject) => {
            chrome.identity.getAuthToken({ interactive }, (token) => {
                if (chrome.runtime.lastError || !token) {
                    reject(
                        new Error(
                            chrome.runtime.lastError?.message || "Could not get browser account token."
                        )
                    );
                    return;
                }
                resolve(token);
            });
        });
    }

    globalThis.QBM_SHARED = {
        STORAGE_KEYS,
        RESTRICTED_PREFIXES,
        normalizeUrl,
        isRestrictedUrl,
        isBookmarkableUrl,
        mapRowToLocal,
        createAuthExpiredError,
        isAuthExpiredError,
        extractApiErrorMessage,
        getGoogleAuthToken
    };
})();
