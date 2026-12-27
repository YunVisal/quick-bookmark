const SUPABASE_URL = "https://wjzjnvwienwwegquwljc.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_jStkp4jqNX8TaLXfb3otsQ_K0bcTK2r";
const AUTH_FUNCTION_NAME = "exchange-google-token";

const SESSION_KEY = "supabase_session";
const USER_KEY = "auth_user";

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