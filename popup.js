const STORAGE_KEY = "bookmarks";
const RESTRICTED_PREFIXES = [
    "chrome://",
    "edge://",
    "about:",
    "chrome-extension://",
    "devtools://",
    "view-source:"
];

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

    if (filtered.length === 0) {
        emptyState.hidden = false;
        emptyState.textContent = query
            ? "No matching bookmarks."
            : "No bookmarks yet.";
        return;
    }

    emptyState.hidden = true;

    for (const item of filtered) {
        const li = document.createElement("li");
        li.className = "bookmark-item";

        const linkBtn = document.createElement("button");
        linkBtn.className = "bookmark-link";
        linkBtn.type = "button";
        linkBtn.title = item.url;
        linkBtn.addEventListener("click", () => {
            chrome.tabs.create({ url: item.url });
        });

        if (item.favIconUrl && !isRestrictedUrl(item.favIconUrl)) {
            const img = document.createElement("img");
            img.className = "favicon";
            img.src = item.favIconUrl;
            img.alt = "";
            img.addEventListener("error", () => {
                img.style.visibility = "hidden";
            });
            linkBtn.appendChild(img);
        }

        const meta = document.createElement("div");
        meta.className = "bookmark-meta";

        const titleEl = document.createElement("span");
        titleEl.className = "bookmark-title";
        titleEl.textContent = item.title || item.url;

        const urlEl = document.createElement("span");
        urlEl.className = "bookmark-url";
        urlEl.textContent = item.url;

        meta.appendChild(titleEl);
        meta.appendChild(urlEl);
        linkBtn.appendChild(meta);

        const deleteBtn = document.createElement("button");
        deleteBtn.className = "delete-btn";
        deleteBtn.type = "button";
        deleteBtn.title = "Delete bookmark";
        deleteBtn.setAttribute("aria-label", `Delete ${item.title || item.url}`);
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