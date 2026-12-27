const STORAGE_KEY = "bookmarks";
const RESTRICTED_PREFIXES = [
    "chrome://",
    "edge://",
    "about:",
    "chrome-extension://",
    "devtools://",
    "view-source:"
];

const FALLBACK_FAVICON_SVG = `<div class="favicon-fallback" aria-hidden="true"><svg width="11" height="11" viewBox="0 0 16 16" fill="none"><circle cx="8" cy="8" r="6" stroke="currentColor" stroke-width="1.4"/><path d="M2.5 8H13.5M8 2C9.7 3.8 10.5 5.8 10.5 8C10.5 10.2 9.7 12.2 8 14C6.3 12.2 5.5 10.2 5.5 8C5.5 5.8 6.3 3.8 8 2Z" stroke="currentColor" stroke-width="1.2"/></svg></div>`;

const toggleSaveBtn = document.getElementById("toggleSaveBtn");
const statusHint = document.getElementById("statusHint");
const searchInput = document.getElementById("searchInput");
const bookmarkList = document.getElementById("bookmarkList");
const emptyState = document.getElementById("emptyState");

let currentTab = null;
let allBookmarks = [];

function normalizeUrl(url = "") {
    return url.trim();
}

function isRestrictedUrl(url = "") {
    return (
        !url ||
        RESTRICTED_PREFIXES.some((prefix) => url.toLowerCase().startsWith(prefix))
    );
}

async function loadBookmarks() {
    const result = await chrome.storage.local.get(STORAGE_KEY);
    allBookmarks = Array.isArray(result[STORAGE_KEY]) ? result[STORAGE_KEY] : [];
    allBookmarks.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}

async function saveBookmarks() {
    await chrome.storage.local.set({ [STORAGE_KEY]: allBookmarks });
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
        statusHint.hidden = false;
        statusHint.textContent = "Can't bookmark internal pages";
        return;
    }

    toggleSaveBtn.disabled = false;
    statusHint.hidden = true;

    if (isCurrentPageSaved()) {
        toggleSaveBtn.classList.add("saved");
        toggleSaveBtn.textContent = "Saved ✓ — Remove";
    } else {
        toggleSaveBtn.classList.remove("saved");
        toggleSaveBtn.textContent = "Save this page";
    }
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
            await saveBookmarks();
            updateSaveButton();
            renderBookmarks();
        });

        li.appendChild(linkBtn);
        li.appendChild(deleteBtn);
        bookmarkList.appendChild(li);
    }
}

toggleSaveBtn.addEventListener("click", async () => {
    if (!currentTab || isRestrictedUrl(currentTab.url)) return;

    const url = normalizeUrl(currentTab.url);
    const existingIndex = allBookmarks.findIndex(
        (item) => normalizeUrl(item.url) === url
    );

    if (existingIndex !== -1) {
        allBookmarks.splice(existingIndex, 1);
    } else {
        const newEntry = {
            url,
            title: currentTab.title || url,
            favIconUrl: currentTab.favIconUrl || "",
            createdAt: Date.now()
        };
        allBookmarks.unshift(newEntry);
    }

    await saveBookmarks();
    updateSaveButton();
    renderBookmarks();
});

searchInput.addEventListener("input", renderBookmarks);

(async function init() {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    currentTab = tab || null;

    await loadBookmarks();
    updateSaveButton();
    renderBookmarks();
})();