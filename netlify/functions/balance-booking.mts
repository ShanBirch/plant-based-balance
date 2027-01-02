import { snapSessions } from './_lib/snap-sessions.mts';
import { paidStart } from './_lib/paid-coaching-start.mts';
import { createTweedCheckout } from "./_lib/tweed-checkout.mts";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { normalizeSmsPhone, sendBookingSms, smsConfigured } from "./_lib/booking-sms.mts";
import previewRefs from "./_lib/meta-app-preview-ref.js";

type TimeRange = { start: string; end: string };
type WeeklyHours = Record<string, TimeRange[]>;

type BookingSettings = {
    booking_enabled: boolean;
    event_name: string;
    duration_minutes: number;
    minimum_notice_hours: number;
    booking_window_days: number;
    timezone: string;
    calendar_id: string;
    location: string;
    weekly_hours: WeeklyHours;
};

type BusyRange = { start: string; end: string };

export function prospectBookingSettings(settings: BookingSettings, source: unknown): BookingSettings {
    if (normalizeBookingSource(source) !== "plant_based_challenge") return settings;
    return {
        ...settings,
        minimum_notice_hours: 2,
        weekly_hours: Object.fromEntries(Object.entries(settings.weekly_hours).map(([day, ranges]) => [
            day, ranges.filter(range => range.start < "19:00").map(range => ({
                ...range, end: range.end > "19:00" ? "19:00" : range.end,
            })),
        ])),
    };
}
type CallType = "phone" | "video" | "whatsapp";
type BookingMode = "standard" | "outside_hours";
type CalendarEventResult = { id: string; meetingUrl: string };
type GoogleCalendarCheck = {
    connected: boolean;
    busy: BusyRange[];
    reconnectRequired: boolean;
    connectionIssue: boolean;
};

class GoogleCalendarReconnectRequired extends Error {
    override name = "GoogleCalendarReconnectRequired";
}

const BRISBANE_TIMEZONE = "Australia/Brisbane";
const ADMIN_EMAILS = new Set([
    "shannonbirch@cocospersonaltraining.com",
    "shannonrhysbirch@gmail.com",
]);
const GOOGLE_REFRESH_TOKEN_KEY = "balance_booking_google_refresh_token";
const GOOGLE_OAUTH_STATE_KEY = "balance_booking_google_oauth_state";
const DEFAULT_PUBLIC_ORIGIN = "https://balanceneurosciencefitness.com";
const DEFAULT_BOOKING_URL = `${DEFAULT_PUBLIC_ORIGIN}/book`;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const OUTSIDE_HOURS_DURATION_MINUTES = 60;
const PUBLIC_BOOKING_WINDOW_DAYS = 7;
const AVAILABILITY_LOOKAHEAD_DAYS = PUBLIC_BOOKING_WINDOW_DAYS + 1;

function getEnv(name: string): string {
    const netlifyValue = globalThis.Netlify?.env?.get?.(name);
    const processValue = globalThis.process?.env?.[name];
    return String(netlifyValue || processValue || "").trim();
}

export function currentBookingDomain(value: string): string {
    const legacy = 'https://plantbased-balance.org';
    return value === legacy || value.startsWith(legacy + '/')
        ? DEFAULT_PUBLIC_ORIGIN + value.slice(legacy.length)
        : value;
}

function publicOrigin(): string {
    return currentBookingDomain(getEnv("BALANCE_BOOKING_PUBLIC_ORIGIN") || DEFAULT_PUBLIC_ORIGIN).replace(/\/+$/, "");
}

function bookingUrl(): string {
    return currentBookingDomain(getEnv("BALANCE_BOOKING_URL") || `${publicOrigin()}/book` || DEFAULT_BOOKING_URL);
}

function json(status: number, body: Record<string, unknown>, headers: Record<string, string> = {}): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: {
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": "no-store",
            ...headers,
        },
    });
}

function redirect(location: string): Response {
    return new Response(null, {
        status: 302,
        headers: { Location: location, "Cache-Control": "no-store" },
    });
}

function trimText(value: unknown, max = 500): string {
    return String(value || "").replace(/\s+/g, " ").trim().slice(0, max);
}

function normalizeCallType(value: unknown): CallType {
    const callType = trimText(value, 20).toLowerCase();
    return callType === "video" || callType === "whatsapp" ? callType : "phone";
}

function normalizeBookingMode(value: unknown): BookingMode {
    return trimText(value, 30).toLowerCase() === "outside_hours" ? "outside_hours" : "standard";
}

export function normalizeBookingSource(value: unknown): "public_booking_page" | "zoom_pt" | "weekly_checkin_pt" | "member_local_first" | "member_zoom_first" | "member_local_pt" | "member_zoom_pt" | "first_pt_session" | "pt_accountability" | "signed_checkin" | "learn_call" | "plant_based_challenge" | "home_pt" | "client_coaching" {
    const source = trimText(value, 40).toLowerCase();
    if (source === "member_local_first" || source === "member_zoom_first" || source === "signed_checkin" || source === "learn_call") return source;
    if (source === "plant_based_challenge" || source === "home_pt") return source;
    if (source === "zoom_pt" || source === "weekly_checkin_pt" || source === "member_local_pt" || source === "member_zoom_pt" || source === "first_pt_session" || source === "pt_accountability" || source === "client_coaching") return source;
    return "public_booking_page";
}

// Store only bounded campaign fields, never arbitrary client metadata or form answers.
export function normalizeBookingAttribution(value: unknown): Record<string, unknown> {
    const input = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
    const keys = ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "fbclid", "gclid", "campaign_id", "adset_id", "ad_id", "creative_id", "placement", "site_source_name", "meta_ad_name", "visitor_id", "session_id"];
    const clean = (raw: unknown) => {
        const source = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
        return Object.fromEntries(keys.filter(key => typeof source[key] === "string" && source[key]).map(key => [key, trimText(source[key], 500)]));
    };
    return { ...clean(input), first_touch: clean(input.first_touch), last_touch: clean(input.last_touch) };
}

function applyPtDuration(settings: BookingSettings, source: unknown) {
    const type = normalizeBookingSource(source);
    if (type === "weekly_checkin_pt" || type === "member_local_pt" || type === "member_zoom_pt" || type === "first_pt_session") settings.duration_minutes = 45;
    if (type === "pt_accountability" || type==="signed_checkin") settings.duration_minutes = 20;
    if (type==="member_local_first"||type==="member_zoom_first") settings.duration_minutes=65;
    if (type==="learn_call") settings.duration_minutes=60;
}

function normalizePtAddonType(value: unknown): "zoom_pt_1_upgrade" | "extra_zoom_pt" | null {
    const addon = trimText(value, 40).toLowerCase();
    return addon === "zoom_pt_1_upgrade" || addon === "extra_zoom_pt" ? addon : null;
}

function normalizePtSessionsPerWeek(value: unknown): number | null {
    const sessions = Number(value);
    return sessions === 1 || sessions === 3 || sessions === 5 ? sessions : null;
}

function normalizeTimeZone(value: unknown): string {
    const candidate = trimText(value, 120);
    if (!candidate) return BRISBANE_TIMEZONE;
    try {
        new Intl.DateTimeFormat("en-AU", { timeZone: candidate }).format();
        return candidate;
    } catch {
        return BRISBANE_TIMEZONE;
    }
}

function timeZoneLabel(value: unknown): string {
    return normalizeTimeZone(value).replace(/_/g, " ");
}

function callTypeLabel(callType: CallType): string {
    if (callType === "video") return "video call";
    if (callType === "whatsapp") return "WhatsApp call";
    return "phone call";
}

function callTypeLocation(_settings: BookingSettings, callType: CallType): string {
    if (callType === "video") return "Google Meet";
    if (callType === "whatsapp") return "WhatsApp call";
    return "Phone call";
}

function videoMeetingUrl(value: unknown): string {
    const data = value && typeof value === "object" ? value as Record<string, unknown> : {};
    const hangoutLink = trimText(data.hangoutLink, 500);
    if (hangoutLink) return hangoutLink;
    const conferenceData = data.conferenceData && typeof data.conferenceData === "object"
        ? data.conferenceData as Record<string, unknown>
        : {};
    const entryPoints = Array.isArray(conferenceData.entryPoints) ? conferenceData.entryPoints : [];
    for (const entryPoint of entryPoints) {
        const point = entryPoint && typeof entryPoint === "object" ? entryPoint as Record<string, unknown> : {};
        if (trimText(point.entryPointType, 30) !== "video") continue;
        const url = trimText(point.uri, 500);
        if (url) return url;
    }
    return "";
}

function confirmationCallNote(callType: CallType, meetingUrl: string): { html: string; text: string } {
    if (callType === "video") {
        if (meetingUrl) {
            return {
                html: `Your Google Meet link: <a href="${safeHtml(meetingUrl)}" style="color:#f5d98a;font-weight:800">Join your video call</a>.`,
                text: `Your Google Meet link: ${meetingUrl}`,
            };
        }
        return {
            html: "Your video link will follow shortly.",
            text: "Your video link will follow shortly.",
        };
    }
    if (callType === "whatsapp") {
        return { html: "Shannon will give you a WhatsApp call on the number you entered.", text: "Shannon will give you a WhatsApp call on the number you entered." };
    }
    return { html: "Shannon will call you on the number you entered.", text: "Shannon will call you on the number you entered." };
}

function confirmationEmailContent({ name, prettyDate, goal, callType, meetingUrl, timezone }: {
    name: string;
    prettyDate: string;
    goal: string;
    callType: CallType;
    meetingUrl: string;
    timezone: string;
}): { subject: string; html: string; text: string } {
    const callNote = confirmationCallNote(callType, meetingUrl);
    const method = callTypeLabel(callType);
    return {
        subject: `You’re booked in for a Balance ${method}, ${prettyDate}`,
        html: `<!doctype html><html><body style="margin:0;background:#f6f3ec;padding:32px 16px;font-family:Inter,Arial,sans-serif;color:#171717"><table role="presentation" style="width:100%;max-width:620px;margin:0 auto;background:#111111;border-radius:24px;overflow:hidden"><tr><td style="padding:34px 32px 18px;text-align:center"><img src="${publicOrigin()}/balance_logo_transparent.png" width="64" height="64" alt="Balance" style="display:inline-block;border-radius:16px"><p style="margin:18px 0 0;color:#f5d98a;font-size:12px;font-weight:800;letter-spacing:1.7px;text-transform:uppercase">Call confirmed</p><h1 style="margin:10px 0 0;color:#fff;font-size:30px;line-height:1.1">You’re in, ${safeHtml(name)}.</h1></td></tr><tr><td style="padding:16px 32px 34px"><div style="background:#f5d98a;border-radius:18px;padding:22px;color:#151515"><p style="margin:0 0 7px;font-size:12px;font-weight:800;letter-spacing:1.2px;text-transform:uppercase">Your Balance ${safeHtml(method)}</p><p style="margin:0;font-size:21px;font-weight:800;line-height:1.3">${safeHtml(prettyDate)}<br><span style="font-size:15px;font-weight:600">Brisbane time</span></p></div><p style="margin:24px 0 0;color:#ded8cc;font-size:16px;line-height:1.65">I’m looking forward to hearing where you’re at and what would make things feel easier from here.</p><p style="margin:18px 0 0;padding:16px;border:1px solid #36332e;border-radius:14px;color:#ded8cc;font-size:14px;line-height:1.55">${callNote.html}</p>${goal ? `<p style="margin:18px 0 0;padding:16px;border:1px solid #36332e;border-radius:14px;color:#ded8cc;font-size:14px;line-height:1.55"><strong style="display:block;margin-bottom:5px;color:#f5d98a">You want to cover</strong>${safeHtml(goal)}</p>` : ""}<p style="margin:24px 0 0;color:#aaa396;font-size:13px;line-height:1.55">A calendar invitation is on its way too. If anything changes, reply to this email and we’ll sort it.</p><p style="margin:24px 0 0;color:#f5d98a;font-size:15px;font-weight:800">Shannon<br><span style="color:#aaa396;font-size:13px;font-weight:500">Balance</span></p></td></tr></table></body></html>`,
        text: `You’re booked in with Balance, ${name}.\n\nYour ${method}: ${prettyDate} (Brisbane time).\n\n${callNote.text}\n\n${goal ? `You want to cover: ${goal}\n\n` : ""}A calendar invitation is on its way too. If anything changes, reply to this email and we’ll sort it.\n\nShannon, Balance`,
    };
}

function localizedConfirmationEmailContent({ name, prettyDate, goal, callType, meetingUrl, timezone }: {
    name: string;
    prettyDate: string;
    goal: string;
    callType: CallType;
    meetingUrl: string;
    timezone: string;
}): { subject: string; html: string; text: string } {
    const callNote = confirmationCallNote(callType, meetingUrl);
    const method = callTypeLabel(callType);
    const zone = timeZoneLabel(timezone);
    return {
        subject: `Your Balance ${method} is booked, ${prettyDate}`,
        html: `<!doctype html><html><body style="margin:0;background:#f6f3ec;padding:32px 16px;font-family:Inter,Arial,sans-serif;color:#171717"><table role="presentation" style="width:100%;max-width:620px;margin:0 auto;background:#111111;border-radius:24px;overflow:hidden"><tr><td style="padding:34px 32px 18px;text-align:center"><img src="${publicOrigin()}/balance_logo_transparent.png" width="64" height="64" alt="Balance" style="display:inline-block;border-radius:16px"><p style="margin:18px 0 0;color:#f5d98a;font-size:12px;font-weight:800;letter-spacing:1.7px;text-transform:uppercase">Call confirmed</p><h1 style="margin:10px 0 0;color:#fff;font-size:30px;line-height:1.1">You're in, ${safeHtml(name)}.</h1></td></tr><tr><td style="padding:16px 32px 34px"><div style="background:#f5d98a;border-radius:18px;padding:22px;color:#151515"><p style="margin:0 0 7px;font-size:12px;font-weight:800;letter-spacing:1.2px;text-transform:uppercase">Your Balance ${safeHtml(method)}</p><p style="margin:0;font-size:21px;font-weight:800;line-height:1.3">${safeHtml(prettyDate)}<br><span style="font-size:15px;font-weight:600">Your time: ${safeHtml(zone)}</span></p></div><p style="margin:24px 0 0;color:#ded8cc;font-size:16px;line-height:1.65">Looking forward to hearing where you're at and what would make things feel easier from here.</p><p style="margin:18px 0 0;padding:16px;border:1px solid #36332e;border-radius:14px;color:#ded8cc;font-size:14px;line-height:1.55">${callNote.html}</p>${goal ? `<p style="margin:18px 0 0;padding:16px;border:1px solid #36332e;border-radius:14px;color:#ded8cc;font-size:14px;line-height:1.55"><strong style="display:block;margin-bottom:5px;color:#f5d98a">You want to cover</strong>${safeHtml(goal)}</p>` : ""}<p style="margin:24px 0 0;color:#aaa396;font-size:13px;line-height:1.55">A calendar invitation is on its way too. If anything changes, reply to this email and we'll sort it.</p><p style="margin:24px 0 0;color:#f5d98a;font-size:15px;font-weight:800">Shannon<br><span style="color:#aaa396;font-size:13px;font-weight:500">Balance</span></p></td></tr></table></body></html>`,
        text: `You're booked in with Balance, ${name}.\n\nYour ${method}: ${prettyDate} (${zone}).\n\n${callNote.text}\n\n${goal ? `You want to cover: ${goal}\n\n` : ""}A calendar invitation is on its way too. If anything changes, reply to this email and we'll sort it.\n\nShannon, Balance`,
    };
}

export function preCallConfirmationEmailContent(details: Parameters<typeof localizedConfirmationEmailContent>[0]) {
    const content = localizedConfirmationEmailContent(details);
    const menopauseContext = /\b(?:peri[- ]?menopaus\w*|post[- ]?menopaus\w*|menopaus\w*|HRT|hormone replacement therapy)\b/i.test(details.goal);
    const formUrl = `${publicOrigin()}/${menopauseContext ? 'menopause-pre-call' : 'pre-call'}.html`;
    const alternate = menopauseContext ? '' : `<p style="color:#ded8cc;font-size:14px;line-height:1.55">If you’d prefer to focus on menopause-related changes, you can use <a href="${publicOrigin()}/menopause-pre-call.html" style="color:#f5d98a">the menopause form instead</a>. You only need to fill in one.</p>`;
    const invitation = `<p style="margin:24px 0 0;color:#ded8cc;font-size:16px;line-height:1.65">Before our call, could you please fill in this quick form? It’ll help me prepare and focus on what matters most to you. Brief answers are fine, and you can skip anything you’d rather discuss on the call.</p><p><a href="${formUrl}" style="color:#f5d98a;font-weight:800">Fill in your pre-call form</a></p>${alternate}<p style="color:#ded8cc">Thanks so much!</p>`;
    return {
        ...content,
        html: content.html.replace('</td></tr></table>', `${invitation}</td></tr></table>`),
        text: `${content.text}\n\nBefore our call, could you please fill in this quick form? ${formUrl}\n\nBrief answers are fine, and you can skip anything you’d rather discuss on the call.${menopauseContext ? '' : `\nIf you’d prefer to focus on menopause-related changes, use ${publicOrigin()}/menopause-pre-call.html instead. You only need to fill in one.`}\n\nThanks so much!`,
    };
}

function safeHtml(value: unknown): string {
    return String(value || "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");
}

function isIsoDate(value: string): boolean {
    return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T12:00:00Z`));
}

function dateAtBrisbaneTime(date: string, time: string): Date {
    // Queensland does not observe daylight saving. Keeping appointment hours in
    // Brisbane time prevents an overseas visitor's browser timezone changing a slot.
    return new Date(`${date}T${time}:00+10:00`);
}

function dateKeyForOffset(fromDate: string, offset: number): string {
    const date = new Date(`${fromDate}T12:00:00Z`);
    date.setUTCDate(date.getUTCDate() + offset);
    return date.toISOString().slice(0, 10);
}

function brisbaneDateKey(value = new Date()): string {
    const parts = new Intl.DateTimeFormat("en-AU", {
        timeZone: BRISBANE_TIMEZONE,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
    }).formatToParts(value);
    const get = (type: string) => parts.find(part => part.type === type)?.value || "";
    return `${get("year")}-${get("month")}-${get("day")}`;
}

function weekdayForDate(date: string): string {
    return String(new Date(`${date}T12:00:00Z`).getUTCDay());
}

function dateTimeLabel(value: string, timezone: string = BRISBANE_TIMEZONE): string {
    return new Intl.DateTimeFormat("en-AU", {
        timeZone: normalizeTimeZone(timezone),
        weekday: "long",
        day: "numeric",
        month: "long",
        hour: "numeric",
        minute: "2-digit",
        hour12: true,
    }).format(new Date(value));
}

function dateLabel(value: string): string {
    return new Intl.DateTimeFormat("en-AU", {
        timeZone: BRISBANE_TIMEZONE,
        weekday: "short",
        day: "numeric",
        month: "short",
    }).format(new Date(`${value}T12:00:00+10:00`));
}

function timeLabel(value: string): string {
    return new Intl.DateTimeFormat("en-AU", {
        timeZone: BRISBANE_TIMEZONE,
        hour: "numeric",
        minute: "2-digit",
        hour12: true,
    }).format(new Date(value));
}

function defaultSettings(): BookingSettings {
    return {
        booking_enabled: false,
        event_name: "Balance call",
        duration_minutes: 60,
        minimum_notice_hours: 24,
        booking_window_days: PUBLIC_BOOKING_WINDOW_DAYS,
        timezone: BRISBANE_TIMEZONE,
        calendar_id: "primary",
        location: "Online, link sent after booking",
        weekly_hours: {
            "1": [{ start: "07:00", end: "15:00" }],
            "2": [{ start: "07:00", end: "15:00" }],
            "3": [{ start: "07:00", end: "15:00" }],
            "4": [{ start: "07:00", end: "15:00" }],
            "5": [{ start: "07:00", end: "15:00" }],
            "6": [],
            "0": [],
        },
    };
}

function normalizeWeeklyHours(value: unknown): WeeklyHours {
    const source = value && typeof value === "object" && !Array.isArray(value)
        ? value as Record<string, unknown>
        : {};
    const normalized: WeeklyHours = {};

    for (let day = 0; day <= 6; day += 1) {
        const rawRanges = Array.isArray(source[String(day)]) ? source[String(day)] : [];
        const ranges: TimeRange[] = [];
        for (const rawRange of rawRanges.slice(0, 2)) {
            const range = rawRange && typeof rawRange === "object" ? rawRange as Record<string, unknown> : {};
            const start = trimText(range.start, 5);
            const end = trimText(range.end, 5);
            if (!TIME_RE.test(start) || !TIME_RE.test(end) || start >= end) continue;
            ranges.push({ start, end });
        }
        normalized[String(day)] = ranges.sort((a, b) => a.start.localeCompare(b.start));
    }
    return normalized;
}

function normalizeSettings(value: unknown): BookingSettings {
    const raw = value && typeof value === "object" ? value as Record<string, unknown> : {};
    const fallback = defaultSettings();
    const numberInRange = (input: unknown, fallbackValue: number, min: number, max: number) => {
        const parsed = Number(input);
        return Number.isInteger(parsed) && parsed >= min && parsed <= max ? parsed : fallbackValue;
    };

    return {
        booking_enabled: raw.booking_enabled === true,
        event_name: trimText(raw.event_name, 80) || fallback.event_name,
        duration_minutes: numberInRange(raw.duration_minutes, fallback.duration_minutes, 15, 90),
        minimum_notice_hours: numberInRange(raw.minimum_notice_hours, fallback.minimum_notice_hours, 1, 168),
        booking_window_days: PUBLIC_BOOKING_WINDOW_DAYS,
        timezone: BRISBANE_TIMEZONE,
        calendar_id: trimText(raw.calendar_id, 180) || "primary",
        location: trimText(raw.location, 200) || fallback.location,
        weekly_hours: normalizeWeeklyHours(raw.weekly_hours || fallback.weekly_hours),
    };
}

function serviceConfig(): { url: string; key: string } {
    const url = (getEnv("SUPABASE_URL") || getEnv("VITE_SUPABASE_URL")).replace(/\/+$/, "");
    const key = getEnv("SUPABASE_SERVICE_ROLE_KEY") || getEnv("SUPABASE_SERVICE_KEY");
    if (!url || !key) throw new Error("Supabase service credentials are not configured");
    return { url, key };
}

async function supabaseRequest(path: string, init: RequestInit = {}): Promise<unknown> {
    const { url, key } = serviceConfig();
    const headers = new Headers(init.headers || {});
    headers.set("apikey", key);
    headers.set("Authorization", `Bearer ${key}`);
    if (init.body) headers.set("Content-Type", "application/json");
    if (!headers.has("Prefer")) headers.set("Prefer", "return=representation");

    const response = await fetch(`${url}/rest/v1/${path}`, { ...init, headers });
    const text = await response.text();
    if (!response.ok) {
        const error = new Error(`Supabase ${response.status}: ${text.slice(0, 500)}`) as Error & { status?: number };
        error.status = response.status;
        throw error;
    }
    if (!text.trim()) return [];
    try { return JSON.parse(text); } catch { return []; }
}

async function getSettings(): Promise<BookingSettings> {
    const rows = await supabaseRequest("balance_booking_settings?select=*&id=eq.true&limit=1") as Record<string, unknown>[];
    return normalizeSettings(rows[0]);
}

async function saveSettings(value: unknown): Promise<BookingSettings> {
    const settings = normalizeSettings(value);
    const rows = await supabaseRequest("balance_booking_settings?on_conflict=id", {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates,return=representation" },
        body: JSON.stringify([{ id: true, ...settings }]),
    }) as Record<string, unknown>[];
    return normalizeSettings(rows[0] || settings);
}

async function getPrivateSecret(key: string): Promise<string> {
    const rows = await supabaseRequest(`app_private_secrets?select=value&key=eq.${encodeURIComponent(key)}&limit=1`) as Array<{ value?: unknown }>;
    return trimText(rows[0]?.value, 8000);
}

async function setPrivateSecret(key: string, value: string): Promise<void> {
    await supabaseRequest("app_private_secrets?on_conflict=key", {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify([{ key, value }]),
    });
}

async function deletePrivateSecret(key: string): Promise<void> {
    await supabaseRequest(`app_private_secrets?key=eq.${encodeURIComponent(key)}`, {
        method: "DELETE",
        headers: { Prefer: "return=minimal" },
    });
}

async function requireAdmin(req: Request): Promise<{ ok: true } | { ok: false; response: Response }> {
    const token = String(req.headers.get("authorization") || "").match(/^Bearer\s+(.+)$/i)?.[1] || "";
    if (!token) return { ok: false, response: json(401, { ok: false, error: "sign_in_required" }) };

    const { url, key } = serviceConfig();
    const response = await fetch(`${url}/auth/v1/user`, {
        headers: { apikey: key, Authorization: `Bearer ${token}` },
    });
    if (!response.ok) return { ok: false, response: json(401, { ok: false, error: "sign_in_required" }) };

    const user = await response.json() as { email?: unknown };
    if (!ADMIN_EMAILS.has(trimText(user.email, 320).toLowerCase())) {
        return { ok: false, response: json(403, { ok: false, error: "forbidden" }) };
    }
    return { ok: true };
}

async function getGoogleAccessToken(): Promise<string> {
    const refreshToken = await getPrivateSecret(GOOGLE_REFRESH_TOKEN_KEY);
    const clientId = getEnv("GOOGLE_CALENDAR_CLIENT_ID");
    const clientSecret = getEnv("GOOGLE_CALENDAR_CLIENT_SECRET");
    if (!refreshToken) return "";
    if (!clientId || !clientSecret) throw new Error("Google Calendar OAuth is not configured");

    const response = await fetch("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
            client_id: clientId,
            client_secret: clientSecret,
            refresh_token: refreshToken,
            grant_type: "refresh_token",
        }),
    });
    const data = await response.json().catch(() => ({})) as { access_token?: unknown; error?: unknown };
    if (!response.ok || !data.access_token) {
        const errorCode = trimText(data.error, 80).toLowerCase();
        if (response.status === 400 || response.status === 401 || errorCode === "invalid_grant" || errorCode === "invalid_client") {
            throw new GoogleCalendarReconnectRequired("Google Calendar connection needs to be reconnected");
        }
        throw new Error("Google Calendar access token could not be refreshed");
    }
    return String(data.access_token);
}

async function googleBusyRanges(settings: BookingSettings, timeMin: string, timeMax: string): Promise<GoogleCalendarCheck> {
    const refreshToken = await getPrivateSecret(GOOGLE_REFRESH_TOKEN_KEY);
    if (!refreshToken) return { connected: false, busy: [], reconnectRequired: false, connectionIssue: false };

    try {
        const [accessToken, extra] = await Promise.all([getGoogleAccessToken(), getPrivateSecret("balance_booking_extra_calendar_ids")]);
        const secondary: string[] = extra ? JSON.parse(extra) : [];
        if (!Array.isArray(secondary) || secondary.some(id => typeof id !== "string" || !id)) throw Error("Invalid calendar configuration");
        const ids = [...new Set([settings.calendar_id || "primary", ...secondary])];
        if (!accessToken) return { connected: false, busy: [], reconnectRequired: false, connectionIssue: false };

        const response = await fetch("https://www.googleapis.com/calendar/v3/freeBusy", {
            method: "POST",
            headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
            body: JSON.stringify({ timeMin, timeMax, items: ids.map(id => ({ id })) }),
        });
        const data = await response.json().catch(() => ({})) as { calendars?: Record<string, { busy?: BusyRange[]; errors?: unknown[] }> };
        const busy: BusyRange[] = [];
        if (response.status === 401 || response.status === 403) {
            throw new GoogleCalendarReconnectRequired("Google Calendar permission needs to be renewed");
        }
        for (const id of ids) {
            const calendar = data.calendars?.[id];
            if (!response.ok || !Array.isArray(calendar?.busy) || calendar.errors?.length || calendar.busy.some(range => !range || !Number.isFinite(Date.parse(range.start)) || !Number.isFinite(Date.parse(range.end)) || Date.parse(range.start) >= Date.parse(range.end))) throw new Error("Google Calendar availability could not be read");
            busy.push(...calendar.busy);
        }
        return {
            connected: true,
            busy,
            reconnectRequired: false,
            connectionIssue: false,
        };
    } catch (error) {
        console.error("[balance-booking] Google Calendar availability check failed", error);
        return {
            connected: false,
            busy: [],
            reconnectRequired: error instanceof GoogleCalendarReconnectRequired,
            connectionIssue: true,
        };
    }
}

function overlaps(slotStart: Date, slotEnd: Date, busy: BusyRange): boolean {
    const busyStart = Date.parse(busy.start);
    const busyEnd = Date.parse(busy.end);
    return Number.isFinite(busyStart) && Number.isFinite(busyEnd)
        && slotStart.getTime() < busyEnd && slotEnd.getTime() > busyStart;
}

async function databaseBusyRanges(timeMin: string, timeMax: string): Promise<BusyRange[]> {
    const rows = await supabaseRequest(
        `balance_bookings_busy?select=starts_at,ends_at&status=eq.confirmed&starts_at=lt.${encodeURIComponent(timeMax)}&ends_at=gt.${encodeURIComponent(timeMin)}`
    ) as Array<{ starts_at?: unknown; ends_at?: unknown }>;
    return rows
        .map(row => ({ start: trimText(row.starts_at, 50), end: trimText(row.ends_at, 50) }))
        .filter(row => row.start && row.end);
}

export function buildSlotsForDate(settingsInput: BookingSettings, date: string, busyRanges: BusyRange[], now = new Date()): Array<{ start: string; end: string; label: string }> {
    const settings = normalizeSettings(settingsInput);
    const ranges = settings.weekly_hours[weekdayForDate(date)] || [];
    const noticeCutoff = now.getTime() + settings.minimum_notice_hours * 60 * 60 * 1000;
    const slots: Array<{ start: string; end: string; label: string }> = [];

    for (const range of ranges) {
        const rangeStart = dateAtBrisbaneTime(date, range.start);
        const rangeEnd = dateAtBrisbaneTime(date, range.end);
        for (let current = rangeStart.getTime(); current + settings.duration_minutes * 60 * 1000 <= rangeEnd.getTime(); current += settings.duration_minutes * 60 * 1000) {
            const start = new Date(current);
            const end = new Date(current + settings.duration_minutes * 60 * 1000);
            if (start.getTime() < noticeCutoff) continue;
            if (busyRanges.some(range => overlaps(start, end, range))) continue;
            slots.push({ start: start.toISOString(), end: end.toISOString(), label: timeLabel(start.toISOString()) });
        }
    }
    return slots;
}

export function buildAvailableDates(settings: BookingSettings, busy: BusyRange[], now = new Date()) {
    const firstDate = brisbaneDateKey(now);
    const dates = [];
    const until = now.getTime() + PUBLIC_BOOKING_WINDOW_DAYS * 86400000;
    for (let offset = 0; offset < AVAILABILITY_LOOKAHEAD_DAYS; offset += 1) {
        const date = dateKeyForOffset(firstDate, offset);
        if (["0", "6"].includes(weekdayForDate(date))) continue;
        const slots = buildSlotsForDate(settings, date, busy, now).filter(slot => Date.parse(slot.end) <= until);
        if (slots.length) dates.push({ date, label: dateLabel(date), slots });
    }
    return dates;
}

const TWEED_SOUTH_AVAILABILITY_SOURCE = "tweed_south_pt";
const TWEED_SOUTH_START_DATE = "2027-01-04";
const TWEED_EARLIER_DAYS = new Set(["1", "3", "5"]);
const TWEED_LOCAL_OFFSET = new Intl.DateTimeFormat("en-AU", { timeZone: "Australia/Sydney", timeZoneName: "longOffset" });

function tweedSouthDateWindow(now: Date) {
    const today = brisbaneDateKey(now);
    const firstDate = today < TWEED_SOUTH_START_DATE ? TWEED_SOUTH_START_DATE : today;
    return { firstDate, endDate: dateKeyForOffset(firstDate, AVAILABILITY_LOOKAHEAD_DAYS) };
}

export function buildTweedSouthSlots(busy: BusyRange[], noticeHours: number, now = new Date(), weeklyHours: WeeklyHours = {}, durationMinutes = 45) {
    const { firstDate } = tweedSouthDateWindow(now);
    const cutoff = now.getTime() + Math.max(0, noticeHours) * 60 * 60 * 1000;
    const until = Math.max(now.getTime(), Date.parse(TWEED_SOUTH_START_DATE+"T00:00:00+11:00")) + PUBLIC_BOOKING_WINDOW_DAYS * 86400000;
    const minute = 60000;
    const slots: Array<{ start: string; end: string }> = [];
    for (let offset = 0; offset < AVAILABILITY_LOOKAHEAD_DAYS; offset += 1) {
        const date = dateKeyForOffset(firstDate, offset);
        const weekday = weekdayForDate(date);
        if (weekday === "0" || weekday === "6") continue;
        const earlyOpening = TWEED_EARLIER_DAYS.has(weekday);
        const regularRanges = weeklyHours[weekday] || [];
        const dayRanges = earlyOpening ? regularRanges : [{ start: "05:00", end: "06:00" }, ...regularRanges];
        const sydneyOffset = TWEED_LOCAL_OFFSET.formatToParts(new Date(date + "T00:00:00Z"))
            .find(part => part.type === "timeZoneName")?.value.slice(3);
        const tweedOpening = earlyOpening ? Date.parse(date + "T07:30:00" + sydneyOffset) : 0;
        const starts = new Set<number>();
        for (const range of dayRanges) {
            const scheduledStart = dateAtBrisbaneTime(date, range.start).getTime();
            // Move the usual 7 am Brisbane opening to 7:30 am NSW, while respecting later custom windows.
            const begin = earlyOpening && range.start === "07:00" ? tweedOpening : Math.max(scheduledStart, tweedOpening);
            const finish = dateAtBrisbaneTime(date, range.end).getTime();
            for (let t = begin; t + (durationMinutes + 15) * minute <= finish; t += 15 * minute) starts.add(t);
        }
        for (const t of [...starts].sort((a, b) => a - b)) {
            const start = new Date(t);
            const end = new Date(t + durationMinutes * minute);
            const bufferEnd = new Date(end.getTime() + 15 * minute);
            if (t < cutoff || bufferEnd.getTime() > until || busy.some(range => overlaps(start, bufferEnd, range))) continue;
            slots.push({ start: start.toISOString(), end: end.toISOString() });
        }
    }
    return slots;
}

const tweedOffer = (value: string | null) => value === "weekly" ? "full" : value === "full" || value === "followup" ? value : "intro";

async function readTweedSouthAvailability(settings: BookingSettings, offer = "intro") {
    if (!settings.booking_enabled) return { calendarConnected: false, slots: [] };
    const now = new Date();
    const { firstDate, endDate } = tweedSouthDateWindow(now);
    const timeMin = dateAtBrisbaneTime(firstDate, "00:00").toISOString();
    const timeMax = dateAtBrisbaneTime(endDate, "00:00").toISOString();
    const [database, google] = await Promise.all([
        databaseBusyRanges(timeMin, timeMax),
        googleBusyRanges(settings, timeMin, timeMax),
    ]);
    return {
        calendarConnected: google.connected,
        slots: google.connected ? buildTweedSouthSlots([...database, ...google.busy], Math.max(1, settings.minimum_notice_hours), now, settings.weekly_hours, offer === "first65" ? 65 : offer === "legacy_main" ? 60 : 45) : [],
    };
}

const tweedCheckout = createTweedCheckout({
    env: getEnv, origin: publicOrigin, store: supabaseRequest,
    async freeBeforeInvite(start, end, eventId) {
        const settings = await getSettings();
        const result = await googleBusyRanges(settings, start, end);
        if (!result.connected) return false;
        if (!result.busy.length) return true;
        // On a retry our own buffer may already exist. Only ignore our deterministic IDs.
        const token = await getGoogleAccessToken();
        if (!token) return false;
        const secondary = JSON.parse(await getPrivateSecret("balance_booking_extra_calendar_ids") || "[]");
        let own = false;
        for (const id of [settings.calendar_id || "primary", ...secondary]) {
            const query = new URLSearchParams({timeMin:start,timeMax:end,singleEvents:"true",fields:"nextPageToken,items(id,status,transparency)"});
            const response = await fetch("https://www.googleapis.com/calendar/v3/calendars/"+encodeURIComponent(id)+"/events?"+query,{headers:{Authorization:"Bearer "+token}});
            if (!response.ok) return false;
            const data = await response.json() as {items?: {id:string,status:string,transparency?:string}[],nextPageToken?:string};
            if (data.nextPageToken || !Array.isArray(data.items)) return false;
            for (const item of data.items) {
                if (item.status === "cancelled" || item.transparency === "transparent") continue;
                if (id !== settings.calendar_id || ![eventId,eventId+"b"].includes(item.id)) return false;
                own = true;
            }
        }
        return own;
    },
    slots: async (offer, legacyMain) => readTweedSouthAvailability(await getSettings(), legacyMain ? "legacy_main" : offer),
    calendar: async () => ({ token: await getGoogleAccessToken(), id: (await getSettings()).calendar_id || "primary" }),
});
const snap = snapSessions({
    push:async event=>{
        const webPush=await import('../modern-runtime/vendor/web-push.bundle.cjs');
        globalThis.__PBB_WEB_PUSH_DEPENDENCY__=webPush.default;
        const legacy=await import('./send-dm-notification.js');
        return legacy.default.handler(event);
    },
    store:supabaseRequest, auth:serviceConfig, write:tweedCheckout.writeCalendarEvent,
    calendar:async()=>({token:await getGoogleAccessToken(),id:(await getSettings()).calendar_id||'primary'}),
    availability:async minutes=>readTweedSouthAvailability(await getSettings(), minutes===65?'first65':minutes===60?'legacy_main':'full')
});
export async function reconcileTweedCheckouts() {
    await Promise.all([tweedCheckout.recover(),snap.sync(),snap.notify()]);
}
export async function handleTweedCheckout(req: Request) {
    try {
        if (new URL(req.url).searchParams.get("action") === "weekly") return await tweedCheckout.memberBooking(req);
        if (req.method === "POST") {
            if ((await req.clone().json().catch(() => null))?.frequency === "weekly") return json(409, {error:"signed_agreement_required"});
            return await tweedCheckout.start(req);
        }
        if (req.method === "GET") return await tweedCheckout.status(new URL(req.url).searchParams.get("receipt") || "");
        return json(405, { ok: false, error: "method_not_allowed" });
    } catch {
        console.error("[tweed] checkout request failed");
        return json(503, { ok: false, error: "checkout_unavailable" });
    }
}


async function getAvailability(_fromDate: string, settings: BookingSettings): Promise<{
    dates: Array<{ date: string; label: string; slots: Array<{ start: string; end: string; label: string }> }>;
    calendarConnected: boolean;
    calendarReconnectRequired: boolean;
    calendarConnectionIssue: boolean;
}> {
    const days = AVAILABILITY_LOOKAHEAD_DAYS;
    const firstDate = brisbaneDateKey();
    const lastDate = dateKeyForOffset(firstDate, days - 1);
    const timeMin = dateAtBrisbaneTime(firstDate, "00:00").toISOString();
    const timeMax = dateAtBrisbaneTime(dateKeyForOffset(lastDate, 1), "00:00").toISOString();
    const databaseBusy = await databaseBusyRanges(timeMin, timeMax);
    const google = await googleBusyRanges(settings, timeMin, timeMax);
    if (!google.connected) {
        return {
            dates: [],
            calendarConnected: false,
            calendarReconnectRequired: google.reconnectRequired,
            calendarConnectionIssue: google.connectionIssue,
        };
    }
    const busy = [...databaseBusy, ...google.busy];
    const dates = buildAvailableDates(settings, busy);
    return {
        dates,
        calendarConnected: true,
        calendarReconnectRequired: false,
        calendarConnectionIssue: false,
    };
}

async function getOutsideHoursSlot(settings: BookingSettings, startsAt: string, now = new Date()): Promise<{ start: string; end: string; label: string } | null> {
    const start = new Date(startsAt);
    if (Number.isNaN(start.getTime())) return null;
    const end = new Date(start.getTime() + OUTSIDE_HOURS_DURATION_MINUTES * 60 * 1000);
    const noticeCutoff = now.getTime() + settings.minimum_notice_hours * 60 * 60 * 1000;
    const bookingCutoff = now.getTime() + PUBLIC_BOOKING_WINDOW_DAYS * 86400000;
    if (["0","6"].includes(weekdayForDate(brisbaneDateKey(start)))) return null;
    if (start.getTime() < noticeCutoff || end.getTime() > bookingCutoff) return null;

    const [databaseBusy, google] = await Promise.all([
        databaseBusyRanges(start.toISOString(), end.toISOString()),
        googleBusyRanges(settings, start.toISOString(), end.toISOString()),
    ]);
    if (!google.connected) return null;
    if ([...databaseBusy, ...google.busy].some(range => overlaps(start, end, range))) return null;
    return { start: start.toISOString(), end: end.toISOString(), label: timeLabel(start.toISOString()) };
}

function hmac(input: string): string {
    return createHmac("sha256", getEnv("SUPABASE_SERVICE_ROLE_KEY") || getEnv("SUPABASE_SERVICE_KEY"))
        .update(input)
        .digest("base64url");
}

function makeOAuthState(): string {
    const payload = Buffer.from(JSON.stringify({ exp: Date.now() + 10 * 60 * 1000, nonce: randomBytes(18).toString("base64url") })).toString("base64url");
    return `${payload}.${hmac(payload)}`;
}

function isValidOAuthState(state: string): boolean {
    const [payload, signature] = String(state || "").split(".");
    if (!payload || !signature) return false;
    const expected = hmac(payload);
    const expectedBuffer = Buffer.from(expected);
    const actualBuffer = Buffer.from(signature);
    if (expectedBuffer.length !== actualBuffer.length || !timingSafeEqual(expectedBuffer, actualBuffer)) return false;
    try {
        const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { exp?: unknown; nonce?: unknown };
        return Number(parsed.exp) > Date.now() && Boolean(parsed.nonce);
    } catch {
        return false;
    }
}

async function startGoogleConnect(req: Request): Promise<Response> {
    const admin = await requireAdmin(req);
    if (!admin.ok) return admin.response;
    const clientId = getEnv("GOOGLE_CALENDAR_CLIENT_ID");
    const clientSecret = getEnv("GOOGLE_CALENDAR_CLIENT_SECRET");
    if (!clientId || !clientSecret) {
        return json(409, { ok: false, error: "google_oauth_not_configured", message: "Add the Google Calendar OAuth client ID and secret in Netlify first." });
    }
    const state = makeOAuthState();
    await setPrivateSecret(GOOGLE_OAUTH_STATE_KEY, state);
    const callback = `${publicOrigin()}/api/booking/google/callback`;
    const params = new URLSearchParams({
        client_id: clientId,
        redirect_uri: callback,
        response_type: "code",
        access_type: "offline",
        prompt: "consent",
        scope: "https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.freebusy",
        state,
    });
    return json(200, { ok: true, authorizeUrl: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}` });
}

async function completeGoogleConnect(url: URL): Promise<Response> {
    const error = trimText(url.searchParams.get("error"), 120);
    const code = trimText(url.searchParams.get("code"), 5000);
    const state = trimText(url.searchParams.get("state"), 6000);
    const expectedState = await getPrivateSecret(GOOGLE_OAUTH_STATE_KEY);

    if (error || !code || !state || state !== expectedState || !isValidOAuthState(state)) {
        return redirect(`${publicOrigin()}/booking-settings.html?calendar=failed`);
    }
    await deletePrivateSecret(GOOGLE_OAUTH_STATE_KEY);

    const response = await fetch("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
            code,
            client_id: getEnv("GOOGLE_CALENDAR_CLIENT_ID"),
            client_secret: getEnv("GOOGLE_CALENDAR_CLIENT_SECRET"),
            redirect_uri: `${publicOrigin()}/api/booking/google/callback`,
            grant_type: "authorization_code",
        }),
    });
    const data = await response.json().catch(() => ({})) as { refresh_token?: unknown };
    if (!response.ok || !data.refresh_token) return redirect(`${publicOrigin()}/booking-settings.html?calendar=failed`);

    await setPrivateSecret(GOOGLE_REFRESH_TOKEN_KEY, String(data.refresh_token));
    return redirect(`${publicOrigin()}/booking-settings.html?calendar=connected`);
}

async function createCalendarEvent(settings: BookingSettings, booking: Record<string, unknown>): Promise<CalendarEventResult> {
    const accessToken = await getGoogleAccessToken();
    if (!accessToken) return { id: "", meetingUrl: "" };
    const name = trimText(booking.name, 120);
    const email = trimText(booking.email, 320);
    const goal = trimText(booking.goal, 1000);
    const callType = normalizeCallType(booking.call_type);
    const metadata = booking.metadata && typeof booking.metadata === "object"
        ? booking.metadata as Record<string, unknown>
        : {};
    const bookingSource = normalizeBookingSource(metadata.source);
    const ptAddonType = normalizePtAddonType(metadata.addon_type);
    const ptSessionsPerWeek = normalizePtSessionsPerWeek(metadata.pt_sessions_per_week);
    const eventPrefix = bookingSource === 'member_zoom_first'?'65-minute Zoom session · 20 min accountability check-in then 45 min PT':bookingSource==='learn_call'?'Balance Learn · 60-minute coaching call':bookingSource==='signed_checkin'?'20-minute PT accountability check-in':bookingSource === "member_zoom_pt" ? "45-minute Zoom PT" : bookingSource === "pt_accountability" ? "20-minute PT accountability check-in" : bookingSource === "first_pt_session" ? "First PT training session" : bookingSource === "weekly_checkin_pt"
        ? (ptAddonType === "extra_zoom_pt" ? "Extra weekly Zoom PT" : "Weekly Zoom PT")
        : bookingSource === "zoom_pt" && ptSessionsPerWeek
        ? `Zoom PT ${ptSessionsPerWeek} fit call`
        : bookingSource === "home_pt" ? "At-home personal training consultation"
        : bookingSource === "plant_based_challenge" ? "Summer Ready Shred consultation" : settings.event_name;
    const createMeet = callType === "video";
    const query = new URLSearchParams({ sendUpdates: "all" });
    if (createMeet) query.set("conferenceDataVersion", "1");
    const response = await fetch(`https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(settings.calendar_id || "primary")}/events?${query.toString()}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({
            ...(metadata.signed_agreement_id?{id:'ba1c'+String(booking.id).replaceAll('-','')}:{}),
            summary: `${eventPrefix} (${callTypeLabel(callType)}) with ${name}`,
            description: [
                `Booked through Balance`,
                `Call type: ${callTypeLabel(callType)}`,
                callType === "phone" ? `Call this number: ${trimText(booking.phone, 40)}` : "",
                bookingSource === "zoom_pt" && ptSessionsPerWeek ? `Requested Zoom PT sessions each week: ${ptSessionsPerWeek}` : "",
                bookingSource === "home_pt" ? `Requested package: ${metadata.home_pt_package === "balance" ? "Home PT + Balance (one home session, app and three independent workouts)" : "Home personal training session"}` : "",
                bookingSource === "weekly_checkin_pt" ? "Recurring weekly time selected before payment" : "",
                metadata.pt_terms === "pt45_check20" && ptAddonType === "zoom_pt_1_upgrade"
                    ? `After signing up, book your separate 20-minute weekly check-in: ${publicOrigin()}/book?source=pt_accountability` : "",
                goal ? `What they want to cover: ${goal}` : "",
                `Booking: ${bookingUrl()}`,
            ].filter(Boolean).join("\n\n"),
            location: callTypeLocation(settings, callType),
            start: { dateTime: booking.starts_at, timeZone: BRISBANE_TIMEZONE },
            end: { dateTime: booking.ends_at, timeZone: BRISBANE_TIMEZONE },
            attendees: email ? [{ email, displayName: name }] : [],
            reminders: { useDefault: false, overrides: [
                { method: "popup", minutes: 120 },
                { method: "popup", minutes: 10 },
            ] },
            ...(createMeet ? {
                conferenceData: {
                    createRequest: {
                        requestId: `balance-${trimText(booking.id, 120) || randomBytes(12).toString("hex")}`,
                        conferenceSolutionKey: { type: "hangoutsMeet" },
                    },
                },
            } : {}),
        }),
    });
    const data = await response.json().catch(() => ({}));
    if(response.status===409&&metadata.signed_agreement_id){
        const eventId='ba1c'+String(booking.id).replaceAll('-','');
        const prior=await fetch('https://www.googleapis.com/calendar/v3/calendars/'+encodeURIComponent(settings.calendar_id||'primary')+'/events/'+eventId,{headers:{Authorization:'Bearer '+accessToken}});
        if(prior.ok)return {id:eventId,meetingUrl:videoMeetingUrl(await prior.json() as any)};
    }
    if (!response.ok) throw new Error("Google Calendar event could not be created");
    return { id: trimText((data as Record<string, unknown>).id, 300), meetingUrl: createMeet ? videoMeetingUrl(data) : "" };
}

async function sendConfirmationEmail(settings: BookingSettings, booking: Record<string, unknown>): Promise<boolean> {
    const apiKey = getEnv("RESEND_API_KEY");
    const from = getEnv("BOOKING_EMAIL_FROM");
    if (!apiKey || !from) return false;

    const name = trimText(booking.name, 120);
    const email = trimText(booking.email, 320);
    const startsAt = trimText(booking.starts_at, 80);
    const timezone = normalizeTimeZone(booking.timezone);
    const prettyDate = dateTimeLabel(startsAt, timezone);
    const goal = trimText(booking.goal, 1000);
    const callType = normalizeCallType(booking.call_type);
    const meetingUrl = trimText(booking.meeting_url, 500);
    const first=(booking.metadata as any)?.source==='member_zoom_first';
    const appointment=first?'65-minute Zoom appointment · 20-minute accountability check-in then 45 minutes of PT':'';
    const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json",
            "Idempotency-Key": `booking-confirmation-${trimText(booking.id, 120)}` },
        body: JSON.stringify({
            from,
            to: [email],
            subject: `You’re booked in with Balance, ${prettyDate}`,
            html: `<!doctype html><html><body style="margin:0;background:#f6f3ec;padding:32px 16px;font-family:Inter,Arial,sans-serif;color:#171717"><table role="presentation" style="width:100%;max-width:620px;margin:0 auto;background:#111111;border-radius:24px;overflow:hidden"><tr><td style="padding:34px 32px 18px;text-align:center"><img src="${publicOrigin()}/balance_logo_transparent.png" width="64" height="64" alt="Balance" style="display:inline-block;border-radius:16px"><p style="margin:18px 0 0;color:#f5d98a;font-size:12px;font-weight:800;letter-spacing:1.7px;text-transform:uppercase">Call confirmed</p><h1 style="margin:10px 0 0;color:#fff;font-size:30px;line-height:1.1">You’re in, ${safeHtml(name)}.</h1></td></tr><tr><td style="padding:16px 32px 34px"><div style="background:#f5d98a;border-radius:18px;padding:22px;color:#151515"><p style="margin:0 0 7px;font-size:12px;font-weight:800;letter-spacing:1.2px;text-transform:uppercase">Your Balance call</p><p style="margin:0;font-size:21px;font-weight:800;line-height:1.3">${safeHtml(prettyDate)}<br><span style="font-size:15px;font-weight:600">Brisbane time</span></p></div><p style="margin:24px 0 0;color:#ded8cc;font-size:16px;line-height:1.65">I’m looking forward to hearing where you’re at and what would make things feel easier from here.</p>${goal ? `<p style="margin:18px 0 0;padding:16px;border:1px solid #36332e;border-radius:14px;color:#ded8cc;font-size:14px;line-height:1.55"><strong style="display:block;margin-bottom:5px;color:#f5d98a">You want to cover</strong>${safeHtml(goal)}</p>` : ""}<p style="margin:24px 0 0;color:#aaa396;font-size:13px;line-height:1.55">A calendar invitation is on its way too. If anything changes, reply to this email and we’ll sort it.</p><p style="margin:24px 0 0;color:#f5d98a;font-size:15px;font-weight:800">Shannon<br><span style="color:#aaa396;font-size:13px;font-weight:500">Balance</span></p></td></tr></table></body></html>`,
            text: `You’re booked in with Balance, ${name}.\n\nYour call: ${prettyDate} (Brisbane time).\n\n${goal ? `You want to cover: ${goal}\n\n` : ""}A calendar invitation is on its way too. If anything changes, reply to this email and we’ll sort it.\n\nShannon, Balance`,
            ...(first?{
                subject:appointment,
                text:appointment+' · '+prettyDate+' ('+timezone+'). Check your calendar invitation for the video link. Reply to this email if you need to change your time.',
                html:'<h2>'+appointment+'</h2><p>'+safeHtml(prettyDate)+' ('+safeHtml(timezone)+')</p><p>Check your calendar invitation for the video link. Reply to this email if you need to change your time.</p>'
            }:preCallConfirmationEmailContent({ name, prettyDate, goal, callType, meetingUrl, timezone })),
        }),
    });
    return response.ok;
}

export async function sendCoachBookingNotification(booking: Record<string, unknown>): Promise<boolean> {
    const apiKey = getEnv("RESEND_API_KEY");
    const from = getEnv("BOOKING_EMAIL_FROM");
    const recipient = getEnv("BOOKING_NOTIFY_EMAIL");
    if (!apiKey || !from || !EMAIL_RE.test(recipient)) return false;
    const name = trimText(booking.name, 120);
    const when = dateTimeLabel(trimText(booking.starts_at, 80), BRISBANE_TIMEZONE);
    const method = (booking.metadata as any)?.source === "member_local_pt" ? "Snap Fitness Tweed South PT" : callTypeLabel(normalizeCallType(booking.call_type));
    const text = [
        `New Balance booking: ${name}`,
        `${when} (Brisbane time), ${method}`,
        `Email: ${trimText(booking.email, 320)}`,
        `Mobile: ${trimText(booking.phone, 40)}`,
        booking.meeting_url ? `Join: ${trimText(booking.meeting_url, 500)}` : "",
        booking.goal ? `Goals: ${trimText(booking.goal, 1000)}` : "",
        `Calendar event: ${trimText(booking.calendar_event_id, 300) || "pending"}`,
    ].filter(Boolean).join("\n\n");
    const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json",
            "Idempotency-Key": `booking-coach-${trimText(booking.id, 120)}` },
        body: JSON.stringify({ from, to: [recipient], subject: `New Balance booking, ${when}`, text }),
    });
    return response.ok;
}

export async function recoverRequestedBookingNotifications(): Promise<Record<string, unknown>[]> {
    const candidates = await supabaseRequest(
        "balance_bookings?status=eq.confirmed&metadata->notification_recovery->>state=eq.requested&limit=5"
    ) as Record<string, unknown>[];
    const outcomes: Record<string, unknown>[] = [];
    for (const candidate of candidates) {
        const metadata = candidate.metadata as Record<string, unknown> || {};
        const requested = metadata.notification_recovery as Record<string, unknown> || {};
        if (requested.deliveryReconciled !== true || !candidate.updated_at
            || Date.parse(String(requested.expiresAt || "")) <= Date.now()
            || Date.parse(String(requested.expiresAt || "")) > Date.now() + 24 * 60 * 60 * 1000
            || !Number.isFinite(Date.parse(String(requested.expiresAt || "")))
            || Date.parse(String(candidate.starts_at)) <= Date.now()) continue;
        const processing = { ...requested, state: "processing", claimedAt: new Date().toISOString() };
        const claimed = await supabaseRequest(
            `balance_bookings?id=eq.${encodeURIComponent(String(candidate.id))}&status=eq.confirmed&updated_at=eq.${encodeURIComponent(String(candidate.updated_at))}&metadata->notification_recovery->>state=eq.requested`,
            { method: "PATCH", body: JSON.stringify({ metadata: { ...metadata, notification_recovery: processing } }) }
        ) as Record<string, unknown>[];
        if (!claimed[0]) continue;
        const booking = claimed[0];
        const nextMetadata = { ...booking.metadata as Record<string, unknown> };
        let confirmationSentAt = booking.confirmation_email_sent_at;
        let state = "completed";
        try {
            if (!confirmationSentAt && await sendConfirmationEmail(await getSettings(), booking)) {
                confirmationSentAt = new Date().toISOString();
                nextMetadata.pre_call_form_email_sent_at = confirmationSentAt;
            }
            if (!nextMetadata.coach_notification_email_sent_at && await sendCoachBookingNotification(booking)) {
                nextMetadata.coach_notification_email_sent_at = new Date().toISOString();
            }
            if (!confirmationSentAt || !nextMetadata.coach_notification_email_sent_at) state = "failed";
        } catch {
            state = "uncertain_no_repeat";
        }
        nextMetadata.notification_recovery = { ...processing, state, finishedAt: new Date().toISOString() };
        const completed = await supabaseRequest(
            `balance_bookings?id=eq.${encodeURIComponent(String(booking.id))}&updated_at=eq.${encodeURIComponent(String(booking.updated_at))}`,
            { method: "PATCH", body: JSON.stringify({ metadata: nextMetadata,
                confirmation_email_sent_at: confirmationSentAt || null }) }
        ) as Record<string, unknown>[];
        if (!completed[0]) throw new Error("Booking notification receipt requires reconciliation; do not resend");
        outcomes.push({ bookingId: booking.id, state, confirmationEmailSent: Boolean(confirmationSentAt),
            coachNotificationSent: Boolean(nextMetadata.coach_notification_email_sent_at) });
    }
    return outcomes;
}

function bookingConfirmationSms(booking: Record<string, unknown>): string {
    const startsAt = trimText(booking.starts_at, 80);
    const timezone = normalizeTimeZone(booking.timezone);
    const method = (booking.metadata as any)?.source==='member_zoom_first'?'65-minute Zoom session (20 min check-in then 45 min PT)':callTypeLabel(normalizeCallType(booking.call_type));
    return `Balance: You're booked for a ${method} with Shannon, ${dateTimeLabel(startsAt, timezone)}. Check your email and calendar invite for details. We'll text you a reminder about 2 hours before.`;
}

async function getOwnerSelectedSlot(settings: BookingSettings, startsAt: string) {
    const start = new Date(startsAt);
    const end = new Date(start.getTime() + settings.duration_minutes * 60 * 1000);
    const [databaseBusy, google] = await Promise.all([
        databaseBusyRanges(start.toISOString(), end.toISOString()),
        googleBusyRanges(settings, start.toISOString(), end.toISOString()),
    ]);
    if (!google.connected) return null;
    return buildSlotsForDate(settings, brisbaneDateKey(start), [...databaseBusy, ...google.busy])
        .find(slot => slot.start === start.toISOString()) || null;
}

async function signedPt(req: Request, email: string, local: boolean, start: Date,kind:string) {
    const Authorization = req.headers.get("authorization") || "";
    if (!/^Bearer \S+$/i.test(Authorization)) return null;
    const { url, key } = serviceConfig();
    const response = await fetch(url + "/auth/v1/user", { headers: { apikey: key, Authorization } });
    if (!response.ok) return null;
    const user = await response.json();
    if (!user.id || !user.email_confirmed_at || user.email?.toLowerCase() !== email) return null;
    const support=kind==='signed_checkin'||kind==='learn_call';
    const tier = local ? "local" : "zoom";
    const links = await supabaseRequest("stripe_subscription_links?select=raw_summary,current_period_end&user_id=eq." + user.id
        + (support?'&subscription_plan=in.(standard_local_coaching_weekly,standard_zoom_coaching_weekly,standard_voice_coaching_weekly)':"&subscription_plan=eq.standard_" + tier + "_coaching_weekly")+"&subscription_status=eq.active&limit=1") as any[];
    const link = links[0], id = link?.raw_summary?.agreement_id;
    if (!id || !(Date.parse(link.current_period_end) > Math.max(Date.now(), start.getTime()))) return null;
    const docs = await supabaseRequest("balance_signed_coaching?select=id,document,signed_at&user_id=eq." + user.id
        + (support?"":"&document->>tier=eq." + tier) + "&id=eq." + encodeURIComponent(id)) as any[];
    const doc=docs[0]?.document;
    if (!doc || docs[0].id !== id) return null;
    if(kind==='learn_call')return doc.learn==='call'&&Math.max(Date.now(),start.getTime())<Date.parse(doc.learnWeeks===12&&link.raw_summary.learn_start||docs[0].signed_at)+(doc.learnWeeks===12?84:70)*86400000?{id,count:1,suffix:':learn'}:null;
    if(kind==='signed_checkin')return doc.firstMinutes!==65&&['local','zoom'].includes(doc.tier)?{id,count:1,suffix:':checkin'}:null;
    const extras=doc.extras ?? 0;
    if (!Number.isInteger(extras) || extras < 0 || extras > 4 || doc.weekly !== 125 + extras * 90) return null;
    if(doc.firstMinutes===65){
        if(start.getTime()+((kind.endsWith('_first')?65:45)+(local?15:0))*60000>Date.parse(link.current_period_end))return null;
        if(kind.endsWith('_first'))return {id,count:1,suffix:'',combined:true};
        if(!extras)return null;
        return {id,count:1+extras,suffix:'',combined:true};
    }
    if(kind.endsWith('_first'))return null;
    return {id,count:1+extras,suffix:''};
}

async function createBooking(req: Request, ownerSelectedDate = false, paid?:{id:string,count:number,suffix:string,seat:number,combined?:boolean}): Promise<Response> {
    let body: Record<string, unknown>;
    try { body = await req.json() as Record<string, unknown>; }
    catch { return json(400, { ok: false, error: "invalid_json" }); }

    if (trimText(body.company || body.website, 200)) return json(400, { ok: false, error: "invalid_request" });
    if (trimText(body.source, 80).toLowerCase() === TWEED_SOUTH_AVAILABILITY_SOURCE) {
        return json(409, { ok: false, error: "booking_not_open" });
    }
    const settings = prospectBookingSettings(await getSettings(), body.source);
    applyPtDuration(settings, body.source);
    if (normalizeBookingSource(body.source) === "client_coaching") {
        settings.duration_minutes = 45;
        settings.booking_window_days = PUBLIC_BOOKING_WINDOW_DAYS;
    }
    if (!settings.booking_enabled) return json(409, { ok: false, error: "booking_not_open" });

    const name = trimText(body.name, 120);
    const email = trimText(body.email, 320).toLowerCase();
    const phone = normalizeSmsPhone(body.phone);
    const goal = trimText(body.goal, 1000);
    const startsAt = trimText(body.startsAt, 80);
    const requestedCallType = trimText(body.callType || "video", 20).toLowerCase();
    const isConsultation = ["plant_based_challenge", "home_pt"].includes(normalizeBookingSource(body.source));
    if (isConsultation && !["phone", "video"].includes(requestedCallType)) {
        return json(400, { ok: false, error: "invalid_call_type" });
    }
    const callType: CallType = isConsultation && requestedCallType === "phone" ? "phone" : "video";
    const bookingMode = normalizeBookingMode(body.bookingMode);
    if (bookingMode === "outside_hours") return json(400, { ok: false, error: "outside_hours_unavailable" });
    const bookingSource = normalizeBookingSource(body.source);
    const ptAddonType = bookingSource === "weekly_checkin_pt" ? normalizePtAddonType(body.addonType) : null;
    const ptSessionsPerWeek = bookingSource === "zoom_pt"
        ? normalizePtSessionsPerWeek(body.ptSessionsPerWeek)
        : null;
    const visitorTimeZone = normalizeTimeZone(body.visitorTimeZone);
    if (!name || !EMAIL_RE.test(email) || !startsAt || Number.isNaN(Date.parse(startsAt))) {
        return json(400, { ok: false, error: "check_your_details" });
    }
    if (bookingSource === "weekly_checkin_pt" && !ptAddonType) {
        return json(400, { ok: false, error: "invalid_pt_option" });
    }
    if (!phone && !paid) {
        return json(400, { ok: false, error: "mobile_required_for_booking_updates" });
    }

    const start = new Date(startsAt);
    const localPt = bookingSource === "member_local_pt" || bookingSource==="member_local_first";
    const memberPt = localPt || bookingSource==="member_zoom_first" || bookingSource === "member_zoom_pt" || bookingSource==="signed_checkin" || bookingSource==="learn_call";
    const agreement = paid ?? (memberPt ? await signedPt(req, email, localPt, start,bookingSource) : null);
    if (memberPt && !agreement) return json(403, {ok:false,error:"active_paid_week_required"});
    const selectedSlot = localPt
        ? (await readTweedSouthAvailability(settings,bookingSource==="member_local_first"?"first65":"full")).slots.find(slot => slot.start === start.toISOString())
        : ownerSelectedDate
        ? await getOwnerSelectedSlot(settings, start.toISOString())
        : bookingMode === "outside_hours"
        ? await getOutsideHoursSlot(settings, start.toISOString())
        : (await getAvailability("", settings))
            .dates.flatMap(date => date.slots)
            .find(slot => slot.start === start.toISOString());
    if (!selectedSlot) return json(409, { ok: false, error: "slot_no_longer_available" });

    const verifiedDmRef = previewRefs.verifyMetaAppPreviewRef(trimText(body.metaRef, 700));
    // The existing Sydney-week unique index atomically reserves each paid session.
    // Keep the first key unchanged so existing bookings and forfeits still count.
    let inserted: Record<string, unknown> = {};
    for(let seat=paid?.seat??(agreement?.combined&&!bookingSource.endsWith("_first")?2:1);seat<=(paid?.seat??agreement?.count??1);seat++) {
    try {
        const rows = await supabaseRequest("balance_bookings", {
            method: "POST",
            body: JSON.stringify([{
                starts_at: selectedSlot.start,
                ends_at: localPt ? new Date(Date.parse(selectedSlot.end) + 900000).toISOString() : selectedSlot.end,
                name,
                email,
                phone: phone || null,
                goal: goal || null,
                call_type: callType,
                timezone: visitorTimeZone,
                metadata: {
                    source: bookingSource,
                    ...(agreement ? {[agreement.suffix?'signed_support':'signed_pt']: seat===1 ? agreement.id+agreement.suffix : agreement.id+':'+seat, signed_agreement_id: agreement.id, pt_terms:agreement.combined?"first65":"pt45_check20"} : {}),
                    ...(localPt ? {tweed_offer:"full"} : {}),
                    ...(paid ? {initial_seat:paid.id+':'+bookingSource+':'+paid.seat} : {}),
                    ...(bookingSource === "home_pt" ? { home_pt_package: body.homePtPackage === "balance" ? "balance" : "session" } : {}),
                    ...(["plant_based_challenge", "home_pt", "public_booking_page"].includes(bookingSource) ? { attribution: normalizeBookingAttribution(body.attribution) } : {}),
                    ...(verifiedDmRef ? { ig_thread_id: verifiedDmRef.threadId } : {}),
                    booking_mode: bookingMode,
                    call_type: callType,
                    pt_sessions_per_week: ptSessionsPerWeek,
                    addon_type: ptAddonType,
                    ...(ptAddonType ? { pt_terms: "pt45_check20" } : {}),
                    user_agent: trimText(req.headers.get("user-agent"), 300) || null,
                },
            }]),
        }) as Record<string, unknown>[];
        inserted = rows[0] || {};
        break;
    } catch (error) {
        if(agreement?.combined&&String(error).includes("first_session_required"))return json(409,{ok:false,error:"first_session_required"});
        if(agreement && (error as any).status===409 && /balance_signed_(pt|support)_week/.test(String(error))){
            if(seat<agreement.count)continue;
            return json(409,{ok:false,error:'pt_week_full'});
        }
        if ((error as { status?: number }).status === 409) return json(409, { ok: false, error: "slot_no_longer_available" });
        throw error;
    }

    }
    if (localPt) {
        let sent = true;
        try { await tweedCheckout.writeCalendarEvent(inserted); }
        catch { sent = false; }
        if (!sent) await sendCoachBookingNotification(inserted).catch(() => false);
        return json(201,{ok:true,calendarEventCreated:sent,booking:{id:inserted.id,startsAt:selectedSlot.start,endsAt:selectedSlot.end}});
    }
    let calendarEventId = "";
    let meetingUrl = "";
    let emailSent = false;
    let smsConfirmationSent = false;
    const outcome: string[] = [];
    try {
        const calendarEvent = await createCalendarEvent(settings, inserted);
        calendarEventId = calendarEvent.id;
        meetingUrl = calendarEvent.meetingUrl;
        if (calendarEventId) {
            await supabaseRequest(`balance_bookings?id=eq.${encodeURIComponent(String(inserted.id || ""))}`, {
                method: "PATCH",
                headers: { Prefer: "return=minimal" },
                body: JSON.stringify({ calendar_event_id: calendarEventId, meeting_url: meetingUrl || null }),
            });
        }
    } catch (error) {
        console.error("[balance-booking] calendar event failed", error);
        outcome.push("calendar_invite_pending");
    }
    if(paid)return json(201,{ok:true,calendarEventCreated:!!calendarEventId});
    try {
        inserted.meeting_url = meetingUrl || null;
        emailSent = await sendConfirmationEmail(settings, inserted);
        if (emailSent) {
            await supabaseRequest(`balance_bookings?id=eq.${encodeURIComponent(String(inserted.id || ""))}`, {
                method: "PATCH",
                headers: { Prefer: "return=minimal" },
                body: JSON.stringify({ confirmation_email_sent_at: new Date().toISOString(), metadata: {
                    ...(inserted.metadata as Record<string, unknown> || {}),
                    pre_call_form_email_sent_at: new Date().toISOString(),
                } }),
            });
        }
    } catch (error) {
        console.error("[balance-booking] confirmation email failed", error);
        outcome.push("confirmation_email_pending");
    }
    try {
        smsConfirmationSent = await sendBookingSms({ to: phone, body: bookingConfirmationSms(inserted) });
        if (smsConfirmationSent) {
            await supabaseRequest(`balance_bookings?id=eq.${encodeURIComponent(String(inserted.id || ""))}`, {
                method: "PATCH",
                headers: { Prefer: "return=minimal" },
                body: JSON.stringify({ sms_confirmation_sent_at: new Date().toISOString() }),
            });
        } else if (smsConfigured()) {
            outcome.push("sms_confirmation_pending");
        }
    } catch (error) {
        console.error("[balance-booking] SMS confirmation failed", error);
        outcome.push("sms_confirmation_pending");
    }

    let coachNotificationSent = false;
    try {
        coachNotificationSent = await sendCoachBookingNotification({ ...inserted,
            meeting_url: meetingUrl || null, calendar_event_id: calendarEventId || null });
        if (coachNotificationSent) {
            await supabaseRequest(`balance_bookings?id=eq.${encodeURIComponent(String(inserted.id || ""))}`, {
                method: "PATCH", headers: { Prefer: "return=minimal" },
                body: JSON.stringify({ metadata: {
                    ...(inserted.metadata as Record<string, unknown> || {}),
                    ...(emailSent ? { pre_call_form_email_sent_at: new Date().toISOString() } : {}),
                    coach_notification_email_sent_at: new Date().toISOString(),
                } }),
            });
        } else if (getEnv("BOOKING_NOTIFY_EMAIL")) outcome.push("coach_notification_pending");
    } catch (error) {
        console.error("[balance-booking] coach notification failed", error);
        outcome.push("coach_notification_pending");
    }

    return json(201, {
        ok: true,
        booking: {
            id: inserted.id || null,
            startsAt: selectedSlot.start,
            endsAt: selectedSlot.end,
            label: dateTimeLabel(selectedSlot.start, visitorTimeZone),
            timezone: visitorTimeZone,
            callType,
            meetingUrl: meetingUrl || null,
        },
        calendarEventCreated: Boolean(calendarEventId),
        confirmationEmailSent: emailSent,
        smsConfirmationSent,
        coachNotificationSent,
        notices: outcome,
    });
}

function publicSettings(settings: BookingSettings): Record<string, unknown> {
    return {
        bookingEnabled: settings.booking_enabled,
        eventName: settings.event_name,
        durationMinutes: settings.duration_minutes,
        timezone: BRISBANE_TIMEZONE,
        minimumNoticeHours: settings.minimum_notice_hours,
        bookingWindowDays: settings.booking_window_days,
    };
}

async function handleSettings(req: Request): Promise<Response> {
    const admin = await requireAdmin(req);
    if (!admin.ok) return admin.response;
    if (req.method === "GET") {
        const settings = await getSettings();
        const calendarCheckStartedAt = new Date();
        const calendarCheck = await googleBusyRanges(
            settings,
            calendarCheckStartedAt.toISOString(),
            new Date(calendarCheckStartedAt.getTime() + 60 * 60 * 1000).toISOString(),
        );
        return json(200, {
            ok: true,
            settings,
            bookingUrl: bookingUrl(),
            googleCalendarConnected: calendarCheck.connected,
            googleCalendarReconnectRequired: calendarCheck.reconnectRequired,
            googleCalendarConnectionIssue: calendarCheck.connectionIssue,
            googleOAuthConfigured: Boolean(getEnv("GOOGLE_CALENDAR_CLIENT_ID") && getEnv("GOOGLE_CALENDAR_CLIENT_SECRET")),
            confirmationEmailConfigured: Boolean(getEnv("RESEND_API_KEY") && getEnv("BOOKING_EMAIL_FROM")),
            smsConfigured: smsConfigured(),
            smsReminderLeadMinutes: 120,
        });
    }
    if (req.method !== "POST") return json(405, { ok: false, error: "method_not_allowed" });
    let body: Record<string, unknown>;
    try { body = await req.json() as Record<string, unknown>; }
    catch { return json(400, { ok: false, error: "invalid_json" }); }
    const settings = await saveSettings(body.settings || body);
    return json(200, { ok: true, settings });
}

async function confirmPackage(req:Request){
    const {id,stamp,proof}=await req.json() as any;
    if(!/^[0-9a-f-]{36}$/.test(id)||!/^\d{13}$/.test(stamp)||Math.abs(Date.now()-Number(stamp))>120000||
       !/^[0-9a-f]{64}$/.test(proof)||!timingSafeEqual(Buffer.from(proof,'hex'),createHmac('sha256',serviceConfig().key).update('confirm:'+id+':'+stamp).digest()))return json(403,{ok:false});
    const holds=await supabaseRequest('coaching_slot_holds?agreement_id=eq.'+id) as any[];
    if(!holds.length)return json(200,{ok:true});
    const [owner]=await supabaseRequest('balance_signed_coaching?select=signer,email,document&id=eq.'+id) as any[];
    const client=owner||(await supabaseRequest('balance_guest_coaching?select=signer,email,document&paid_at=not.is.null&review=eq.false&id=eq.'+id) as any[])[0];
    if(!client?.document?.appointments)return json(409,{ok:false});
    const settings=await getSettings();
    const google=await googleBusyRanges(settings,new Date(Math.min(...holds.map(h=>Date.parse(h.starts_at)))).toISOString(),new Date(Math.max(...holds.map(h=>Date.parse(h.ends_at)))).toISOString());
    if(!google.connected)return json(503,{ok:false});
    for(const h of holds.sort((a,b)=>Date.parse(a.starts_at)-Date.parse(b.starts_at))){
        const a=client.document.appointments.find((x:any)=>x.kind===h.kind&&x.seat===h.seat&&Date.parse(x.start)===Date.parse(h.starts_at));
        if(!a)return json(409,{ok:false});
        const local=h.kind==='member_local_pt'||h.kind==='member_local_first';
        const existing=await supabaseRequest('balance_bookings?id=eq.'+h.id) as any[];
        let b=existing[0];
        if(!b&&Date.parse(h.expires_at)>Date.now()&&Date.parse(h.starts_at)>Date.now()&&settings.booking_enabled&&
           !google.busy.some(r=>overlaps(new Date(h.starts_at),new Date(h.ends_at),r))){
            const suffix=h.kind==='signed_checkin'?':checkin':h.kind==='learn_call'?':learn':h.seat>1?':'+h.seat:'';
            try{
                b=(await supabaseRequest('balance_bookings',{method:'POST',body:JSON.stringify([{
                    id:h.id,name:client.signer,email:client.email,starts_at:h.starts_at,ends_at:h.ends_at,
                    call_type:local?'phone':'video',status:'confirmed',timezone:'Australia/Sydney',
                    metadata:{source:h.kind,[h.kind==='learn_call'||h.kind==='signed_checkin'?'signed_support':'signed_pt']:id+suffix,signed_agreement_id:id,pt_terms:client.document.firstMinutes===65&&h.kind.startsWith('member_')?'first65':'pt45_check20',...(local?{tweed_offer:'full'}:{})}
                }])}) as any[])[0];
            }catch(e){
                if((e as any).status!==409)throw e;
                b=(await supabaseRequest('balance_bookings?id=eq.'+h.id) as any[])[0];
            }
        }
        if(b?.status==='confirmed'&&!b.calendar_event_id){
            if(local)await tweedCheckout.writeCalendarEvent(b);
            else{
                const event=await createCalendarEvent(settings,b);
                if(!event.id)throw Error('Calendar needs retry');
                await supabaseRequest('balance_bookings?id=eq.'+h.id,{method:'PATCH',body:JSON.stringify({calendar_event_id:event.id,meeting_url:event.meetingUrl||null})});
            }
        }
        await supabaseRequest('coaching_slot_holds?id=eq.'+h.id,{method:'DELETE'});
    }
    return json(200,{ok:true});
}

export default async function handler(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const path = url.pathname;
    try {
        if(req.method==='POST'&&url.searchParams.get('mode')==='snap-sessions') return snap.handle(req);
        if(req.method==='POST'&&url.searchParams.get('mode')==='paid-start'){
            try{
                return await paidStart(req,getEnv('STRIPE_SECRET_KEY'),supabaseRequest,createBooking,json);
            }catch{return json(503,{waiting:true})}
        }
        if(req.method==='POST'&&url.searchParams.get('mode')==='confirm-package')return await confirmPackage(req);
        if (path === "/api/booking/tweed-webhook" && req.method === "POST") return await tweedCheckout.webhook(req);
        if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: { Allow: "GET, POST, OPTIONS" } });
        if (path.endsWith("/google/connect")) return startGoogleConnect(req);
        if (path.endsWith("/google/callback")) return completeGoogleConnect(url);
        if (path.endsWith("/google/disconnect")) {
            const admin = await requireAdmin(req);
            if (!admin.ok) return admin.response;
            if (req.method !== "POST") return json(405, { ok: false, error: "method_not_allowed" });
            await deletePrivateSecret(GOOGLE_REFRESH_TOKEN_KEY);
            return json(200, { ok: true });
        }
        if (url.searchParams.get("mode") === "settings") return handleSettings(req);
        if (url.searchParams.get("mode") === "owner_booking") {
            const admin = await requireAdmin(req);
            if (!admin.ok) return admin.response;
            if (req.method !== "POST") return json(405, { ok: false, error: "method_not_allowed" });
            return createBooking(req, true);
        }
        if (req.method === "GET") {
            if (url.searchParams.get("source") === TWEED_SOUTH_AVAILABILITY_SOURCE) {
                return json(200, { ok: true, checkoutEnabled: url.searchParams.get("offer") === "weekly" ? false : await tweedCheckout.enabled(tweedOffer(url.searchParams.get("offer"))), ...(await readTweedSouthAvailability(await getSettings(), url.searchParams.get("offer") === "weekly" ? "first65" : url.searchParams.get("offer") === "legacy_main" ? "legacy_main" : tweedOffer(url.searchParams.get("offer")))) });
            }
            const settings = prospectBookingSettings(await getSettings(), url.searchParams.get("source"));
            applyPtDuration(settings, url.searchParams.get("source"));
            if (["member_local_first","member_local_pt"].includes(normalizeBookingSource(url.searchParams.get("source")))) {
                const {calendarConnected,slots} = await readTweedSouthAvailability(settings,settings.duration_minutes===65?"first65":"full");
                return json(200,{...publicSettings(settings),ok:true,calendarConnected,dates:[{slots}]});
            }
            if (normalizeBookingSource(url.searchParams.get("source")) === "client_coaching") {
                settings.duration_minutes = 45;
                settings.booking_window_days = PUBLIC_BOOKING_WINDOW_DAYS;
            }
            if (!settings.booking_enabled) return json(200, {
                ok: true,
                ...publicSettings(settings),
                dates: [],
                calendarConnected: false,
                calendarReconnectRequired: false,
                calendarConnectionIssue: false,
            });
            const availability = await getAvailability(url.searchParams.get("from") || "", settings);
            return json(200, { ok: true, ...publicSettings(settings), ...availability });
        }
        if (req.method === "POST") return createBooking(req);
        return json(405, { ok: false, error: "method_not_allowed" });
    } catch (error) {
        console.error("[balance-booking] failed", error);
        return json(500, { ok: false, error: "booking_unavailable" });
    }
}

export const config = {
    path: ["/api/booking", "/api/booking/google/connect", "/api/booking/google/callback", "/api/booking/google/disconnect", "/api/booking/tweed-webhook"],
};
