const crypto = require('crypto');
const { shannonInstagramOperatorOwnsDm } = require('./codex-dm-operator');
const {
    SUPABASE_URL,
    SUPABASE_SERVICE_KEY,
    supabaseQuery,
    insertCoachAlert,
    transcribeAudioInlineData,
    verifyAudioTranscriptInlineData,
} = require('./client-context');

const BUCKET = 'ig-message-media';
const MAX_MEDIA_BYTES = 25 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 15000;
const MAX_ATTEMPTS = 5;
const RETRY_DELAYS_MS = [10000, 60000, 5 * 60000, 20 * 60000, 60 * 60000];
const MEDIA_RE = /\[(PHOTO|AUDIO|VIDEO):\s*(https?:\/\/[^\s\]]+)\]/gi;

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

function extensionFor(kind, mimeType = '') {
    const clean = String(mimeType || '').split(';')[0].trim().toLowerCase();
    if (kind === 'audio') {
        if (clean.includes('mpeg')) return 'mp3';
        if (clean.includes('ogg')) return 'ogg';
        if (clean.includes('wav')) return 'wav';
        if (clean.includes('webm')) return 'webm';
        if (clean.includes('amr')) return 'amr';
        return 'm4a';
    }
    if (kind === 'photo') {
        if (clean.includes('png')) return 'png';
        if (clean.includes('webp')) return 'webp';
        if (clean.includes('gif')) return 'gif';
        return 'jpg';
    }
    if (clean.includes('webm')) return 'webm';
    if (clean.includes('quicktime')) return 'mov';
    return 'mp4';
}

function normalizedMimeType(kind, contentType = '') {
    const clean = String(contentType || '').split(';')[0].trim().toLowerCase();
    if (kind === 'audio') {
        if (clean === 'application/ogg') return 'audio/ogg';
        if (clean === 'video/mp4') return 'audio/mp4';
        if (clean === 'video/webm') return 'audio/webm';
        return clean.startsWith('audio/') ? clean : 'audio/mp4';
    }
    if (kind === 'photo') return clean.startsWith('image/') ? clean : 'image/jpeg';
    return clean.startsWith('video/') ? clean : 'video/mp4';
}

function extractMediaReferences(messageText = '') {
    const refs = [];
    const re = new RegExp(MEDIA_RE.source, MEDIA_RE.flags);
    let match;
    while ((match = re.exec(String(messageText || ''))) !== null) {
        refs.push({
            ordinal: refs.length + 1,
            kind: String(match[1] || '').toLowerCase() === 'photo' ? 'photo' : String(match[1] || '').toLowerCase(),
            sourceUrl: match[2],
        });
    }
    return refs;
}

async function registerInboundMedia({ igMessageId, threadId, graphMessageId = null, messageText = '' }) {
    const refs = extractMediaReferences(messageText);
    if (!igMessageId || !threadId || refs.length === 0) return [];
    const rows = refs.map(ref => ({
        ig_message_id: igMessageId,
        ig_thread_id: threadId,
        graph_message_id: graphMessageId || null,
        ordinal: ref.ordinal,
        media_kind: ref.kind,
        source_url: ref.sourceUrl,
        status: 'received',
        next_attempt_at: new Date().toISOString(),
    }));
    return supabaseQuery('ig_message_media?on_conflict=ig_message_id,ordinal', {
        method: 'POST',
        body: rows,
        prefer: 'resolution=ignore-duplicates,return=representation',
    });
}

async function fetchMediaBytes(url, kind) {
    let lastError = '';
    for (let attempt = 0; attempt < 3; attempt++) {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
        try {
            const response = await fetch(url, {
                signal: controller.signal,
                redirect: 'follow',
                headers: {
                    'User-Agent': 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/124 Mobile Safari/537.36',
                    'Accept': '*/*',
                    'Accept-Language': 'en-US,en;q=0.9',
                },
            });
            if (!response.ok) throw new Error(`media download HTTP ${response.status}`);
            const bytes = Buffer.from(await response.arrayBuffer());
            if (!bytes.length) throw new Error('media download was empty');
            if (bytes.length > MAX_MEDIA_BYTES) throw new Error(`media exceeds ${MAX_MEDIA_BYTES} bytes`);
            return {
                bytes,
                mimeType: normalizedMimeType(kind, response.headers.get('content-type') || ''),
            };
        } catch (error) {
            lastError = String(error.message || error);
            if (attempt < 2) await sleep([500, 1500][attempt]);
        } finally {
            clearTimeout(timeout);
        }
    }
    throw new Error(lastError || 'media download failed');
}

async function uploadPrivateObject(path, bytes, mimeType) {
    const response = await fetch(`${SUPABASE_URL}/storage/v1/object/${BUCKET}/${path}`, {
        method: 'POST',
        headers: {
            apikey: SUPABASE_SERVICE_KEY,
            Authorization: `Bearer ${SUPABASE_SERVICE_KEY}`,
            'Content-Type': mimeType,
            'x-upsert': 'true',
        },
        body: bytes,
    });
    if (!response.ok) {
        throw new Error(`private media upload HTTP ${response.status}: ${(await response.text()).slice(0, 240)}`);
    }
}

async function downloadPrivateObject(row) {
    const response = await fetch(`${SUPABASE_URL}/storage/v1/object/authenticated/${row.storage_bucket}/${row.storage_path}`, {
        headers: {
            apikey: SUPABASE_SERVICE_KEY,
            Authorization: `Bearer ${SUPABASE_SERVICE_KEY}`,
        },
    });
    if (!response.ok) throw new Error(`private media read HTTP ${response.status}`);
    return Buffer.from(await response.arrayBuffer());
}

async function createSignedObjectUrl(row, expiresIn = 3600) {
    const response = await fetch(`${SUPABASE_URL}/storage/v1/object/sign/${row.storage_bucket}/${row.storage_path}`, {
        method: 'POST',
        headers: {
            apikey: SUPABASE_SERVICE_KEY,
            Authorization: `Bearer ${SUPABASE_SERVICE_KEY}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({ expiresIn }),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok || !body.signedURL) throw new Error(`private media signing HTTP ${response.status}`);
    return body.signedURL.startsWith('http') ? body.signedURL : `${SUPABASE_URL}/storage/v1${body.signedURL}`;
}

function transcriptLooksUsable(text = '') {
    const clean = String(text || '').replace(/\s+/g, ' ').trim();
    if (!clean || clean.length > 4000) return false;
    if (/^(?:audio|music|silence|inaudible|unintelligible|no speech)(?: detected)?[.!]?$/i.test(clean)) return false;
    if (/\b(?:cannot|can't|unable to) transcribe\b/i.test(clean)) return false;
    const repeated = clean.match(/\b(\w{2,})\b(?:\s+\1\b){5,}/i);
    return !repeated;
}

function mediaLeaseFilter(row) {
    return `ig_message_media?id=eq.${encodeURIComponent(row.id)}&status=eq.${encodeURIComponent(row.status)}`
        + `&updated_at=eq.${encodeURIComponent(row.updated_at)}`;
}

async function holdExhaustedMedia(row, reason) {
    const held = await supabaseQuery(mediaLeaseFilter(row), {
        method: 'PATCH',
        body: {
            status: 'manual_review',
            processing_token: null,
            processing_started_at: null,
            last_error: reason,
        },
        prefer: 'return=representation',
    });
    if (!held.length) return false;
    await ensureManualReviewAlert(held[0], reason);
    return true;
}

async function reviewDueMediaRow(row, { now, stale }) {
    const processing = row.status === 'processing';
    const cutoff = processing ? stale : now;
    const dueAt = processing ? row.processing_started_at : row.next_attempt_at;
    if (!row.updated_at || !dueAt || !(Date.parse(dueAt) <= Date.parse(cutoff))) {
        return 'unchanged';
    }
    if (Number(row.attempt_count || 0) >= MAX_ATTEMPTS) {
        const reason = processing ? 'media-processing lease expired at retry limit' : 'media retry limit reached';
        return await holdExhaustedMedia(row, reason) ? 'held' : 'unchanged';
    }
    if (!processing) return 'ready';
    const recovered = await supabaseQuery(mediaLeaseFilter(row), {
        method: 'PATCH',
        body: {
            status: 'retry_wait',
            next_attempt_at: now,
            processing_token: null,
            processing_started_at: null,
            last_error: 'stale media-processing lease recovered',
        },
        prefer: 'return=representation',
    });
    return recovered.length ? 'recovered' : 'unchanged';
}

async function claimMediaRow(row) {
    if (Number(row.attempt_count || 0) >= MAX_ATTEMPTS) {
        await holdExhaustedMedia(row, 'media retry limit reached before another claim');
        return null;
    }
    const token = crypto.randomUUID();
    const claimed = await supabaseQuery(
        mediaLeaseFilter(row),
        {
            method: 'PATCH',
            body: {
                status: 'processing',
                processing_token: token,
                processing_started_at: new Date().toISOString(),
                attempt_count: Number(row.attempt_count || 0) + 1,
                last_error: null,
            },
        }
    );
    return claimed[0] || null;
}

async function markRetry(row, error) {
    const attempts = Number(row.attempt_count || 0);
    const exhausted = attempts >= MAX_ATTEMPTS;
    const delay = RETRY_DELAYS_MS[Math.min(Math.max(0, attempts - 1), RETRY_DELAYS_MS.length - 1)];
    const updated = await supabaseQuery(mediaLeaseFilter(row), {
        method: 'PATCH',
        body: {
            status: exhausted ? 'manual_review' : 'retry_wait',
            next_attempt_at: new Date(Date.now() + delay).toISOString(),
            processing_token: null,
            processing_started_at: null,
            last_error: String(error?.message || error || 'media processing failed').slice(0, 800),
        },
    });
    if (exhausted && updated.length) await ensureManualReviewAlert(updated[0], error);
}

async function ensureManualReviewAlert(row, error) {
    const [threads, messages] = await Promise.all([
        supabaseQuery(`ig_threads?select=id,coach_id,linked_user_id,ig_username,profile_name&id=eq.${encodeURIComponent(row.ig_thread_id)}&limit=1`),
        supabaseQuery(`ig_messages?select=id,text&id=eq.${encodeURIComponent(row.ig_message_id)}&limit=1`),
    ]);
    const thread = threads[0] || {};
    const message = messages[0] || {};
    const leadName = thread.profile_name || thread.ig_username || 'Instagram lead';
    const result = await insertCoachAlert({
        client_id: thread.linked_user_id || null,
        client_name: leadName,
        coach_id: thread.coach_id || null,
        alert_type: 'ig_media_review_needed',
        priority: 'high',
        title: `${leadName}'s ${row.media_kind} needs manual review`,
        description: 'The original media was preserved when possible, but automated analysis did not verify after five attempts.',
        suggested_message: null,
        status: 'pending',
        data: {
            channel: 'instagram',
            ig_thread_id: row.ig_thread_id,
            ig_message_id: row.ig_message_id,
            ig_message_media_id: row.id,
            media_kind: row.media_kind,
            media_processing_status: 'manual_review',
            media_attempt_count: Number(row.attempt_count || 0),
            media_last_error: String(error?.message || error || '').slice(0, 800),
            media_source_preview: String(message.text || '').replace(MEDIA_RE, (_, kind) => `[${kind.toUpperCase()}]`).slice(0, 400),
            operator_queue: 'needs_you',
            needs_you_required: true,
            client_manager_review_required: true,
            needs_you_reason: 'media_analysis_retries_exhausted',
            public_reply_blocked: true,
        },
    }, `ig_media_review:${row.id}`);
    if (result.alertId) {
        const updated = await supabaseQuery(mediaLeaseFilter(row), {
            method: 'PATCH',
            body: {
                analysis: {
                    ...(row.analysis || {}),
                    manual_review_alert_id: result.alertId,
                    manual_review_alerted_at: new Date().toISOString(),
                },
            },
        });
        return updated.length > 0;
    }
    return false;
}

async function repairMissingInstagramMediaAlerts() {
    const rows = await supabaseQuery(
        'ig_message_media?select=*,ig_threads!inner(channel)&ig_threads.channel=eq.instagram'
        + '&status=eq.manual_review&analysis->>manual_review_alert_id=is.null'
        + '&last_error=in.(media-processing%20lease%20expired%20at%20retry%20limit,media%20retry%20limit%20reached,media%20retry%20limit%20reached%20before%20another%20claim)'
        + '&order=updated_at.asc,id.asc&limit=4'
    );
    let repaired = 0;
    for (const row of rows) {
        try {
            if (await ensureManualReviewAlert(row, row.last_error)) repaired++;
        } catch (error) {
            console.warn('[ig-message-media] manual alert still requires repair', error.sqlstate || 'unknown');
        }
    }
    return repaired;
}

async function instagramMediaOperatorThread(media) {
    if (!media.length || !media.every(row => row.graph_message_id && row.ig_thread_id === media[0].ig_thread_id)) return null;
    const [thread] = await supabaseQuery(
        `ig_threads?select=id,coach_id,channel,ig_username,linked_user_id,custom_data&id=eq.${encodeURIComponent(media[0].ig_thread_id)}&limit=1`
    );
    return shannonInstagramOperatorOwnsDm(thread) ? thread : null;
}

async function windowsVoiceOwnsReview(igMessageId, media, thread) {
    if (process.env.INSTAGRAM_WINDOWS_VOICE_REVIEW !== 'true' || !thread || media.length !== 1) return false;
    const [row] = media;
    if (row.ordinal !== 1 || row.media_kind !== 'audio') return false;
    const [source] = await supabaseQuery(
        `ig_messages?select=id,direction,manychat_message_id&thread_id=eq.${encodeURIComponent(thread.id)}&order=created_at.desc,id.desc&limit=1`
    );
    const flags = thread.custom_data || {};
    const paidMeta = flags.acquisition_mode === 'paid_meta'
        || [flags.meta_ad_attribution?.source, flags.latest_paid_acquisition, flags.acquisition_source]
            .some(value => String(value || '').toLowerCase() === 'meta_ads');
    if (!thread.ig_username || thread.id === '77929dab-2ae2-4bd5-898d-cf0cae566023'
        || thread.linked_user_id || paidMeta || flags.internal_test_auto_reply_enabled
        || ['personal_outreach','manual_review_only','no_ai_send','no_ai_schedule','codex_ai_opt_out',
            'permanent_needs_you_draft_only','operator_lock'].some(key => flags[key])
        || source?.id !== igMessageId || source.direction !== 'in'
        || source.manychat_message_id !== `ig_graph:${row.graph_message_id}`) return false;
    const contacts = await supabaseQuery(
        `ig_personal_contacts?select=ig_username&ig_username=ilike.${encodeURIComponent(thread.ig_username)}&limit=1`
    );
    return contacts.length === 0;
}

async function processClaimedMedia(row, { windowsVoiceReview = false } = {}) {
    try {
        let bytes;
        let mimeType = row.source_mime_type || '';
        let storagePath = row.storage_path || '';
        if (storagePath) {
            bytes = await downloadPrivateObject(row);
        } else {
            const fetched = await fetchMediaBytes(row.source_url, row.media_kind);
            bytes = fetched.bytes;
            mimeType = fetched.mimeType;
            storagePath = `${row.ig_thread_id}/${row.ig_message_id}/${row.ordinal}.${extensionFor(row.media_kind, mimeType)}`;
            await uploadPrivateObject(storagePath, bytes, mimeType);
        }

        const patch = {
            storage_bucket: BUCKET,
            storage_path: storagePath,
            source_mime_type: mimeType || normalizedMimeType(row.media_kind),
            byte_size: bytes.length,
            sha256: crypto.createHash('sha256').update(bytes).digest('hex'),
            status: 'preserved',
            processing_token: null,
            last_error: null,
            analysis: {
                ...(row.analysis || {}),
                preserved_at: new Date().toISOString(),
            },
        };

        if (row.media_kind === 'audio' && windowsVoiceReview) {
            patch.analysis.private_voice_review_provider = 'windows';
        } else if (row.media_kind === 'audio') {
            const transcript = await transcribeAudioInlineData({
                mimeType: patch.source_mime_type,
                data: bytes.toString('base64'),
            }, Math.max(0, Number(row.ordinal || 1) - 1));
            if (!transcriptLooksUsable(transcript.text)) {
                throw new Error(transcript.error || 'voice-note transcript failed verification');
            }
            const verification = await verifyAudioTranscriptInlineData({
                mimeType: patch.source_mime_type,
                data: bytes.toString('base64'),
            }, transcript.text);
            const verifiedText = transcriptLooksUsable(verification.text)
                ? verification.text
                : transcript.text;
            patch.status = 'verified';
            patch.transcript = verifiedText;
            patch.transcript_model = verification.verified
                ? `${transcript.model || 'primary'}+${verification.model || 'verifier'}`
                : (transcript.model || null);
            patch.transcript_verified = true;
            patch.analysis.transcript_verified_at = new Date().toISOString();
            patch.analysis.transcript_verification = {
                independent_check_completed: verification.verified === true,
                verifier_model: verification.model || null,
                verifier_error: verification.error || null,
                candidate_changed: verifiedText !== transcript.text,
            };
        }

        const updated = await supabaseQuery(mediaLeaseFilter(row), {
            method: 'PATCH',
            body: patch,
        });
        return updated[0] || null;
    } catch (error) {
        await markRetry(row, error);
        return null;
    }
}

async function loadMediaForMessage(igMessageId) {
    return supabaseQuery(
        `ig_message_media?select=*&ig_message_id=eq.${encodeURIComponent(igMessageId)}&order=ordinal.asc`
    );
}

async function buildDurableDraftPayload(igMessageId) {
    const messages = await supabaseQuery(
        `ig_messages?select=id,thread_id,text,manychat_message_id&id=eq.${encodeURIComponent(igMessageId)}&limit=1`
    );
    const message = messages[0];
    if (!message) throw new Error('IG message no longer exists');
    const media = await loadMediaForMessage(igMessageId);
    if (!media.length) return null;
    if (media.some(row => !row.storage_path || !['preserved', 'verified'].includes(row.status))) return null;

    let text = String(message.text || '');
    const transcriptOverrides = [];
    for (const row of media) {
        const signedUrl = await createSignedObjectUrl(row);
        text = text.replace(row.source_url, signedUrl);
        if (row.media_kind === 'audio') transcriptOverrides.push({
            text: row.transcript || '',
            model: row.transcript_model || 'durable-media-transcript',
            verified: row.transcript_verified === true,
        });
    }
    return {
        threadId: message.thread_id,
        messageText: text,
        manychatMessageId: message.manychat_message_id,
        durableMediaIds: media.map(row => row.id),
        audioTranscriptOverrides: transcriptOverrides,
    };
}

async function markDraftDispatchStarted(mediaIds = [], { operatorHandoff = false } = {}) {
    const token = crypto.randomUUID();
    for (const id of mediaIds) {
        const fields = operatorHandoff ? 'id,status,updated_at,analysis' : 'analysis';
        const [row] = await supabaseQuery(
            `ig_message_media?select=${fields}&id=eq.${encodeURIComponent(id)}&limit=1`
        );
        if (operatorHandoff && row?.status !== 'preserved' && row?.status !== 'verified') continue;
        const target = operatorHandoff ? mediaLeaseFilter(row)
            : `ig_message_media?id=eq.${encodeURIComponent(id)}&status=in.(preserved,verified)`;
        await supabaseQuery(target, {
            method: 'PATCH',
            body: {
                status: 'processing',
                processing_token: token,
                processing_started_at: new Date().toISOString(),
                analysis: {
                    ...(row?.analysis || {}),
                    draft_dispatch_started_at: new Date().toISOString(),
                    ...(operatorHandoff ? { draft_dispatch_previous_status: row.status } : {}),
                },
            },
        });
    }
    return token;
}

async function completeInstagramOperatorMediaHandoff(thread, messageId, transportId, ids, dispatchToken) {
    const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
    if (!shannonInstagramOperatorOwnsDm(thread) || !uuid.test(messageId || '') || !uuid.test(dispatchToken || '')
        || !Array.isArray(ids) || !ids.length || ids.length > 25 || ids.some(id => !uuid.test(id))) return 0;
    const [source] = await supabaseQuery(
        `ig_messages?select=id,direction,manychat_message_id&thread_id=eq.${encodeURIComponent(thread.id)}&id=eq.${messageId}&limit=1`
    );
    if (source?.direction !== 'in' || !transportId || source.manychat_message_id !== transportId) return 0;
    const rows = await loadMediaForMessage(messageId);
    let released = 0;
    for (const row of rows) {
        const previous = row.analysis?.draft_dispatch_previous_status;
        if (!ids.includes(row.id) || row.ig_thread_id !== thread.id || row.status !== 'processing'
            || row.processing_token !== dispatchToken || !['verified', 'preserved'].includes(previous)) continue;
        const updated = await supabaseQuery(mediaLeaseFilter(row), {
            method: 'PATCH',
            body: {
                status: previous,
                processing_token: null,
                processing_started_at: null,
                analysis: { ...row.analysis, operator_handoff_processed_at: new Date().toISOString() },
            },
        });
        released += updated.length;
    }
    return released;
}

async function markDraftDispatchFailed(mediaIds = [], error = '', dispatchToken = null) {
    for (const id of mediaIds) {
        const rows = await supabaseQuery(`ig_message_media?select=*&id=eq.${encodeURIComponent(id)}&limit=1`);
        if (rows[0]?.status === 'processing' && (!dispatchToken || rows[0].processing_token === dispatchToken)) {
            await markRetry(rows[0], error || 'durable draft dispatch failed');
        }
    }
}

async function markDraftAnalysis(mediaIds = [], mediaDecode = {}, error = '') {
    const ids = (Array.isArray(mediaIds) ? mediaIds : []).filter(Boolean);
    if (!ids.length) return;
    const analyzedKinds = new Set((mediaDecode.analyzed_kinds || []).map(value => String(value).toLowerCase()));
    for (const id of ids) {
        const rows = await supabaseQuery(`ig_message_media?select=*&id=eq.${encodeURIComponent(id)}&limit=1`);
        const row = rows[0];
        if (row?.status !== 'processing') continue;
        const analyzed = row.media_kind === 'audio'
            ? row.transcript_verified === true && analyzedKinds.has('audio')
            : analyzedKinds.has(row.media_kind);
        if (analyzed) {
            await supabaseQuery(mediaLeaseFilter(row), {
                method: 'PATCH',
                body: {
                    status: 'verified',
                    next_attempt_at: new Date().toISOString(),
                    last_error: null,
                    analysis: {
                        ...(row.analysis || {}),
                        draft_analysis_verified_at: new Date().toISOString(),
                        analysis_model: mediaDecode.analysis_model || null,
                        media_summary: mediaDecode.media_summary || null,
                    },
                },
            });
        } else {
            await markRetry(row, error || 'draft media analysis did not verify this attachment');
        }
    }
}

module.exports = {
    BUCKET,
    MAX_ATTEMPTS,
    extractMediaReferences,
    transcriptLooksUsable,
    registerInboundMedia,
    claimMediaRow,
    reviewDueMediaRow,
    repairMissingInstagramMediaAlerts,
    processClaimedMedia,
    windowsVoiceOwnsReview,
    instagramMediaOperatorThread,
    completeInstagramOperatorMediaHandoff,
    loadMediaForMessage,
    buildDurableDraftPayload,
    markDraftDispatchStarted,
    markDraftDispatchFailed,
    markDraftAnalysis,
};
