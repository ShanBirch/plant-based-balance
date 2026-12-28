import {finishLearnSchedule} from './lib/coaching-learn.js';
import { createClient } from "@supabase/supabase-js";

const ACTIVE_STATUSES = new Set(["active", "trialing", "past_due", "unpaid"]);
const NOTICE_DAYS = 30;
const PAUSE_DAY_OPTIONS = new Set([30, 60, 90]);
const DAY_SECONDS = 24 * 60 * 60;

function json(body, status = 200) {
    return new Response(JSON.stringify(body), {
        status,
        headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
    });
}

function getEnv(name) {
    return globalThis.Netlify?.env?.get?.(name) || Deno.env.get(name);
}

async function stripeRequest(secretKey, method, path, params = null) {
    const url = new URL(path, "https://api.stripe.com");
    const options = {
        method,
        headers: {
            Authorization: `Bearer ${secretKey}`,
            "Stripe-Version": "2026-07-29.dahlia",
        },
    };
    if (method === "GET" && params) {
        for (const [key, value] of params.entries()) url.searchParams.set(key, value);
    } else if (params) {
        options.headers["Content-Type"] = "application/x-www-form-urlencoded";
        options.body = params;
    }
    const response = await fetch(url.toString(), options);
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data?.error?.message || "Stripe request failed");
    return data;
}

function cleanInteger(value) {
    const parsed = Number.parseInt(String(value || ""), 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function cancellationTiming(subscription, nowSeconds) {
    const metadata = subscription.metadata || {};
    const commitmentWeeks = cleanInteger(metadata.commitment_weeks);
    const commitmentEnd = commitmentWeeks
        ? cleanInteger(metadata.commitment_start || subscription.start_date || subscription.created) + (commitmentWeeks * 7 * DAY_SECONDS)
        : 0;
    const hasNoticePolicy = cleanInteger(metadata.cancellation_notice_days) === NOTICE_DAYS;
    const policyEnd = hasNoticePolicy
        ? nowSeconds + (NOTICE_DAYS * DAY_SECONDS)
        : cleanInteger(subscription.current_period_end || subscription.items?.data?.[0]?.current_period_end) || nowSeconds;
    return {
        noticeDays: hasNoticePolicy ? NOTICE_DAYS : 0,
        commitmentWeeks,
        effectiveAt: Math.max(policyEnd, commitmentEnd, nowSeconds + 60),
    };
}

function subscriptionSummary(subscription, nowSeconds = Math.floor(Date.now() / 1000)) {
    const timing = cancellationTiming(subscription, nowSeconds);
    const scheduledAt = cleanInteger(subscription.cancel_at)
        || (subscription.cancel_at_period_end ? cleanInteger(subscription.current_period_end || subscription.items?.data?.[0]?.current_period_end) : 0);
    const pauseUntil = cleanInteger(subscription.pause_collection?.resumes_at);
    const pauseUsedAt = subscription.metadata?.retention_pause_used_at || null;
    return {
        id: subscription.id,
        status: subscription.status,
        plan: subscription.metadata?.balance_plan || subscription.metadata?.balance_product || "Balance subscription",
        noticeDays: timing.noticeDays,
        commitmentWeeks: timing.commitmentWeeks,
        currentPeriodEnd: cleanInteger(subscription.current_period_end || subscription.items?.data?.[0]?.current_period_end) || null,
        cancellationScheduledAt: scheduledAt || null,
        estimatedCancellationAt: scheduledAt || timing.effectiveAt,
        pauseUntil: pauseUntil > nowSeconds ? pauseUntil : null,
        pauseUsedAt,
        pauseAvailable: subscription.metadata?.balance_plan !== 'standard_local_coaching_weekly' && subscription.metadata?.paid_agreement !== 'zoom_pt_existing_change_12w' && !['balance_learn_weekly','standard_text_coaching_weekly','standard_voice_coaching_weekly','standard_zoom_coaching_weekly'].includes(subscription.metadata?.balance_plan) && !pauseUsedAt && !scheduledAt && !(pauseUntil > nowSeconds),
    };
}

async function listSubscriptions(secretKey, customerId) {
    const params = new URLSearchParams({ customer: customerId, status: "all", limit: "100" });
    const result = await stripeRequest(secretKey, "GET", "/v1/subscriptions", params);
    return (result.data || []).filter(subscription => ACTIVE_STATUSES.has(subscription.status));
}

export default async (request) => {
    if (request.method !== "GET" && request.method !== "POST") {
        return json({ error: "Method Not Allowed" }, 405);
    }

    try {
        const supabaseUrl = getEnv("SUPABASE_URL");
        const serviceKey = getEnv("SUPABASE_SERVICE_ROLE_KEY") || getEnv("SUPABASE_SERVICE_KEY");
        const stripeKey = getEnv("STRIPE_SECRET_KEY");
        if (!supabaseUrl || !serviceKey || !stripeKey) return json({ error: "Server configuration error" }, 500);

        const token = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
        if (!token) return json({ error: "Please log in to continue" }, 401);

        const supabase = createClient(supabaseUrl, serviceKey);
        const { data: authData, error: authError } = await supabase.auth.getUser(token);
        if (authError || !authData?.user?.id) return json({ error: "Please log in again" }, 401);

        const { data: user, error: userError } = await supabase
            .from("users")
            .select("id,stripe_customer_id")
            .eq("id", authData.user.id)
            .single();
        if (userError) return json({ error: "Could not load your subscription" }, 500);
        if (!user?.stripe_customer_id) {
            return json({ subscriptions: [], storeManaged: true, message: "No direct Balance subscription was found. If you paid through Apple or Google, cancel through that store." });
        }

        const subscriptions = (await listSubscriptions(stripeKey, user.stripe_customer_id)).filter(s=>!s.metadata?.user_id||s.metadata.user_id===authData.user.id);
        if (request.method === "GET") {
            for(const s of subscriptions){
                if(!s.metadata?.coaching_learn||!s.schedule)continue;
                const schedule=await stripeRequest(stripeKey,'GET','/v1/subscription_schedules/'+encodeURIComponent(s.schedule.id||s.schedule));
                if(schedule.metadata?.learn_agreement===s.metadata.agreement_id&&schedule.end_behavior==='cancel')s.cancel_at=schedule.phases.at(-1).end_date;
            }
            return json({ subscriptions: subscriptions.map(item => subscriptionSummary(item)) });
        }

        const body = await request.json().catch(() => ({}));
        const action = String(body.action || "cancel").trim().toLowerCase();
        if (!new Set(["cancel", "pause"]).has(action)) {
            return json({ error: "Unsupported subscription action" }, 400);
        }
        const expectedConfirmation = action === "pause" ? "PAUSE" : "CANCEL";
        if (String(body.confirmation || "").trim().toUpperCase() !== expectedConfirmation) {
            return json({ error: `Type ${expectedConfirmation} to confirm` }, 400);
        }

        const requestedAt = new Date().toISOString();
        const nowSeconds = Math.floor(Date.now() / 1000);
        const requestedPauseDays = cleanInteger(body.pauseDays);
        if (action === "pause" && !PAUSE_DAY_OPTIONS.has(requestedPauseDays)) {
            return json({ error: "Choose a 30, 60 or 90 day pause" }, 400);
        }
        const updated = [];
        for (const subscription of subscriptions) {
            // Release our scheduled upgrade before cancelling or pausing; retain the active plan.
            if (subscription.schedule) {
                const id = typeof subscription.schedule === 'string' ? subscription.schedule : subscription.schedule.id;
                const schedule = await stripeRequest(stripeKey, 'GET', '/v1/subscription_schedules/' + encodeURIComponent(id));
                if(schedule.metadata?.learn_agreement && action==='cancel'){
                    const timing=cancellationTiming(subscription,nowSeconds);
                    const effective=schedule.end_behavior==='cancel'?schedule.phases.at(-1).end_date:timing.effectiveAt;
                    if(schedule.end_behavior!=='cancel'){
                        const result=await stripeRequest(stripeKey,'POST','/v1/subscription_schedules/'+encodeURIComponent(id),finishLearnSchedule(schedule,subscription,effective));
                        if(result.end_behavior!=='cancel')throw Error('Cancellation needs review');
                    }
                    updated.push(subscriptionSummary({...subscription,cancel_at:effective},nowSeconds));
                    continue;
                }
                if (schedule.metadata?.balance_membership_change === 'website_v1') {
                    await stripeRequest(stripeKey, 'POST', '/v1/subscription_schedules/' + encodeURIComponent(id) + '/release', new URLSearchParams({preserve_cancel_date:'true'}));
                    subscription.schedule = null;
                }
            }
            const existing = subscriptionSummary(subscription, nowSeconds);
            if (action === "pause") {
                if (!existing.pauseAvailable) {
                    updated.push(existing);
                    continue;
                }
                const resumesAt = nowSeconds + (requestedPauseDays * DAY_SECONDS);
                const pauseParams = new URLSearchParams();
                pauseParams.set("pause_collection[behavior]", "void");
                pauseParams.set("pause_collection[resumes_at]", String(resumesAt));
                pauseParams.set("metadata[retention_pause_used_at]", requestedAt);
                pauseParams.set("metadata[retention_pause_days]", String(requestedPauseDays));
                pauseParams.set("metadata[retention_pause_source]", "balance_self_service");
                const paused = await stripeRequest(stripeKey, "POST", `/v1/subscriptions/${encodeURIComponent(subscription.id)}`, pauseParams);
                updated.push(subscriptionSummary(paused, nowSeconds));
                continue;
            }
            if (existing.cancellationScheduledAt) {
                updated.push(existing);
                continue;
            }

            const timing = cancellationTiming(subscription, nowSeconds);
            const params = new URLSearchParams();
            if (subscription.metadata?.balance_plan === "organic_coaching_continuation_weekly") {
                params.set("cancel_at_period_end", "true");
            } else if(['standard_text_coaching_weekly','standard_voice_coaching_weekly','standard_zoom_coaching_weekly'].includes(subscription.metadata?.balance_plan)) {
                const periodEnd=cleanInteger(subscription.current_period_end||subscription.items?.data?.[0]?.current_period_end);
                if(timing.effectiveAt>periodEnd)params.set('cancel_at',String(timing.effectiveAt));else params.set('cancel_at_period_end','true');
            } else if (subscription.metadata?.balance_plan === "balance_learn_weekly") {
                // Remove future phase changes before cancelling at the paid boundary.
                if (subscription.schedule) {
                    const scheduleId = typeof subscription.schedule === "string" ? subscription.schedule : subscription.schedule.id;
                    await stripeRequest(stripeKey, "POST", `/v1/subscription_schedules/${encodeURIComponent(scheduleId)}/release`, new URLSearchParams({ preserve_cancel_date: "true" }));
                }
                const periodEnd = cleanInteger(subscription.current_period_end || subscription.items?.data?.[0]?.current_period_end);
                if (timing.commitmentWeeks && timing.effectiveAt > periodEnd) {
                    params.set("cancel_at", String(timing.effectiveAt));
                } else {
                    params.set("cancel_at_period_end", "true");
                }
            } else {
                params.set("cancel_at", String(timing.effectiveAt));
            }
            // New weekly agreements end on the paid boundary without a partial-week charge.
            params.set("proration_behavior", timing.commitmentWeeks === 12 &&
                (subscription.metadata?.onboarding_minor === "9900" || subscription.metadata?.paid_agreement === "zoom_pt_existing_change_12w")
                ? "none" : "create_prorations");
            params.set("metadata[cancellation_requested_at]", requestedAt);
            params.set("metadata[cancellation_request_source]", "balance_self_service");
            params.set("metadata[cancellation_effective_at]", new Date(timing.effectiveAt * 1000).toISOString());
            const result = await stripeRequest(stripeKey, "POST", `/v1/subscriptions/${encodeURIComponent(subscription.id)}`, params);
            updated.push(subscriptionSummary(result, nowSeconds));
        }

        return json({
            success: true,
            action,
            requestedAt,
            subscriptions: updated,
            message: updated.length
                ? action === "pause"
                    ? `Your subscription payments are paused for ${requestedPauseDays} days. Access continues and billing resumes automatically.`
                    : "Your cancellation has been scheduled."
                : "No active direct Balance subscription was found.",
        });
    } catch (error) {
        console.error("[cancel-subscription] failed:", error?.message || error);
        return json({ error: "We could not schedule the cancellation yet. Please contact support." }, 500);
    }
};

export const _test = { cancellationTiming, subscriptionSummary, PAUSE_DAY_OPTIONS };
