import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
};

serve(async (req) => {
    if (req.method === "OPTIONS") {
        return new Response("ok", { headers: corsHeaders });
    }

    try {
        const { accessToken } = await req.json();
        if (!accessToken || typeof accessToken !== "string") {
            return new Response(
                JSON.stringify({ error: "Missing Google accessToken" }),
                { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
            );
        }

        // Verify access token directly with Google
        const googleRes = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
            headers: { Authorization: `Bearer ${accessToken}` },
        });

        if (!googleRes.ok) {
            return new Response(
                JSON.stringify({ error: "Invalid or expired Google token" }),
                { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
            );
        }

        const googleUser = await googleRes.json();
        if (!googleUser.email || !googleUser.email_verified) {
            return new Response(
                JSON.stringify({ error: "Verified Google email is required" }),
                { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
            );
        }

        const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
        const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
        const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;

        const adminClient = createClient(supabaseUrl, serviceRoleKey, {
            auth: { autoRefreshToken: false, persistSession: false },
        });

        // Ensure user exists in auth.users
        const { data: listData, error: listErr } = await adminClient.auth.admin.listUsers();
        if (listErr) throw listErr;

        let user = listData.users.find((u) => u.email === googleUser.email);

        if (!user) {
            const { data: created, error: createErr } = await adminClient.auth.admin.createUser({
                email: googleUser.email,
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
            email: googleUser.email,
        });
        if (linkErr) throw linkErr;

        const anonClient = createClient(supabaseUrl, anonKey, {
            auth: { autoRefreshToken: false, persistSession: false },
        });

        const { data: sessionData, error: verifyErr } = await anonClient.auth.verifyOtp({
            email: googleUser.email,
            token: linkData.properties.email_otp,
            type: "magiclink",
        });
        if (verifyErr || !sessionData.session) {
            throw verifyErr || new Error("Failed to issue Supabase session");
        }

        return new Response(
            JSON.stringify({
                session: sessionData.session,
                user: {
                    id: user.id,
                    email: googleUser.email,
                    name: googleUser.name || googleUser.email,
                    avatarUrl: googleUser.picture || "",
                },
            }),
            { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
    } catch (err) {
        return new Response(
            JSON.stringify({ error: err instanceof Error ? err.message : "Authentication failed" }),
            { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
    }
});