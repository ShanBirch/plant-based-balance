const { supabaseQuery } = require('./_lib/client-context');
const { reviewDueMediaRow, repairMissingInstagramMediaAlerts } = require('./_lib/ig-message-media');
const SITE_URL = process.env.URL || 'https://plantbased-balance.org';

const STALE_PROCESSING_MS = 10 * 60 * 1000;

exports.handler = async () => {
    const now = new Date().toISOString();
    const stale = new Date(Date.now() - STALE_PROCESSING_MS).toISOString();
    const rows = await supabaseQuery(
        `ig_message_media?select=id,ig_message_id,ig_thread_id,status,attempt_count,next_attempt_at,processing_started_at,updated_at&or=(and(status.in.(received,retry_wait),next_attempt_at.lte.${encodeURIComponent(now)}),and(status.eq.processing,processing_started_at.lte.${encodeURIComponent(stale)}))&order=created_at.asc&limit=12`
    );
    const messageIds = new Set();
    let recoveredStale = 0;
    let heldExhausted = 0;
    for (const row of rows) {
        if (!row.ig_message_id) continue;
        const outcome = await reviewDueMediaRow(row, { now, stale });
        if (outcome === 'recovered') recoveredStale++;
        if (outcome === 'ready' || outcome === 'recovered') messageIds.add(row.ig_message_id);
        if (outcome === 'held') heldExhausted++;
    }

    let dispatched = 0;
    let dispatchErrors = 0;
    for (const messageId of messageIds) {
        // The scheduled function has only 30 seconds. Transcription belongs in
        // the existing background worker, whose atomic media claims also guard
        // overlapping webhook/recovery invocations. Leave failed dispatches due
        // so the next minute can recover them without losing any work.
        try {
            const response = await fetch(`${SITE_URL}/.netlify/functions/ig-media-process-background`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ igMessageId: messageId }),
                signal: AbortSignal.timeout(1500),
            });
            if (!response.ok) throw new Error(`media recovery dispatch HTTP ${response.status}`);
            dispatched++;
        } catch (error) {
            dispatchErrors++;
            console.error('[ig-media-retry-worker] background dispatch failed:', error.message);
        }
    }
    const repairedAlerts = await repairMissingInstagramMediaAlerts();
    return {
        statusCode: 200,
        body: JSON.stringify({ dispatched, dispatchErrors, recoveredStale, heldExhausted, repairedAlerts }),
    };
};
