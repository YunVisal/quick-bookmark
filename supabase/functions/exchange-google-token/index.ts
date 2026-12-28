import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function jsonResponse(body: unknown, status = 200) {
    return new Response(JSON.stringify(body), {
        status,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
}

async function findUserByEmail(
    adminClient: ReturnType<typeof createClient>,
    email: string,
) {
    const normalizedEmail = email.trim().toLowerCase();
    const perPage = 1000;
    let page = 1;

    while (true) {
        const { data, error } = await adminClient.auth.admin.listUsers({ page, perPage });
        if (error) throw error;

        const users = data?.users || [];
        const match = users.find((u) => u.email?.toLowerCase() === normalizedEmail);
        if (match) return match;

        if (users.length < perPage) {
            return null;
        }
        page += 1;
    }
}

serve(async (req) => {
    if (req.method === "OPTIONS") {
        return new Response("ok", { headers: corsHeaders });
    }

    try {
        const { accessToken } = await req.json();
        if (!accessToken || typeof accessToken !== "string") {
            return jsonResponse({ error: "Missing Google accessToken" }, 400);
        }

        // Verify access token directly with Google
        const googleRes = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
            headers: { Authorization: `Bearer ${accessToken}` },
        });

        if (!googleRes.ok) {
            return jsonResponse({ error: "Invalid or expired Google token" }, 401);
        }

        const googleUser = await googleRes.json();
        if (!googleUser.email || !googleUser.email_verified) {
            return jsonResponse({ error: "Verified Google email is required" }, 403);
        }

        const email = googleUser.email.trim().toLowerCase();
        const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
        const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
        const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;

        const adminClient = createClient(supabaseUrl, serviceRoleKey, {
            auth: { autoRefreshToken: false, persistSession: false },
        });

        // Ensure user exists in auth.users
        let user = await findUserByEmail(adminClient, email);

        if (!user) {
            const { data: created, error: createErr } = await adminClient.auth.admin.createUser({
                email,
                email_confirm: true,
                user_metadata: {
                    full_name: googleUser.name || "",
                    avatar_url: googleUser.picture || "",
                    google_sub: googleUser.sub,
                },
            });
            if (createErr) throw createErr;
            user = created.user;
        }

        // Generate a one-time magiclink token and exchange it for a real scoped session JWT
        const { data: linkData, error: linkErr } = await adminClient.auth.admin.generateLink({
            type: "magiclink",
            email,
        });
        if (linkErr) throw linkErr;

        const anonClient = createClient(supabaseUrl, anonKey, {
            auth: { autoRefreshToken: false, persistSession: false },
        });

        const { data: sessionData, error: verifyErr } = await anonClient.auth.verifyOtp({
            email,
            token: linkData.properties.email_otp,
            type: "magiclink",
        });
        if (verifyErr || !sessionData.session) {
            throw verifyErr || new Error("Failed to issue Supabase session");
        }

        return jsonResponse({
            session: sessionData.session,
            user: {
                id: user.id,
                email,
                name: googleUser.name || email,
                avatarUrl: googleUser.picture || "",
            },
        });
    } catch (err) {
        return jsonResponse(
            { error: err instanceof Error ? err.message : "Authentication failed" },
            500,
        );
    }
});