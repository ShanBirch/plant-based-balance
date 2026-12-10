-- Let the Windows successor claim a prepared timed service action through the existing native inbox lease.
CREATE FUNCTION public.claim_ig_exact_native_timed_service(
    p_service_lane text,
    p_event_id uuid,
    p_action_id uuid,
    p_action_version integer,
    p_expected_message_id uuid,
    p_run_id text,
    p_tab_id text,
    p_final_text text
) RETURNS public.ig_next_actions
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO pg_catalog, public
AS $function$
DECLARE
    a public.ig_next_actions;
    claimed public.ig_next_actions;
    workout public.workout_accountability_events;
    onboarding public.client_onboarding_support_events;
    lease_end timestamptz;
    lease_seconds integer;
BEGIN
    IF p_run_id IS NULL OR p_run_id !~ '^balance-inbox-windows-[0-9a-f]{32}$'
       OR p_tab_id IS NULL OR p_tab_id !~ '^[A-Za-z0-9_-]{1,180}$'
       OR p_expected_message_id IS NULL OR p_action_version IS NULL OR p_action_version < 1
       OR nullif(btrim(p_final_text), '') IS NULL THEN
        RAISE EXCEPTION 'exact native timed service identity is required';
    END IF;

    SELECT r.lease_expires_at INTO lease_end
    FROM public.ig_browser_shift_runs r
    WHERE r.run_id=p_run_id AND r.lane='missed_dm_audit' AND r.browser_surface='instagram'
      AND r.browser_binding->>'kind'='instagram' AND r.browser_binding->>'account'='shan_n_sunny'
      AND r.browser_binding->>'tab_id'=p_tab_id
      AND public.ig_browser_surface_owned(r.run_id, 'instagram');
    lease_seconds := floor(extract(epoch FROM (lease_end-now())))::integer;
    IF lease_seconds IS NULL OR lease_seconds < 60 THEN
        RAISE EXCEPTION 'native timed service shift is not owned with time remaining';
    END IF;

    -- Match the order used by the existing event preparation and reservation functions.
    IF p_service_lane='workout' THEN
        SELECT * INTO workout FROM public.workout_accountability_events WHERE id=p_event_id FOR UPDATE;
        IF NOT FOUND OR workout.status IS DISTINCT FROM 'queued'
           OR workout.action_id IS DISTINCT FROM p_action_id OR workout.action_version IS DISTINCT FROM p_action_version
           OR workout.expected_message_id IS DISTINCT FROM p_expected_message_id OR workout.attempted_at IS NOT NULL
           OR workout.claim_token IS NOT NULL OR workout.receipt->>'final_text' IS DISTINCT FROM p_final_text THEN
            RAISE EXCEPTION 'exact workout event is not awaiting a claim';
        END IF;
    ELSIF p_service_lane='onboarding' THEN
        SELECT * INTO onboarding FROM public.client_onboarding_support_events WHERE id=p_event_id FOR UPDATE;
        IF NOT FOUND OR onboarding.status IS DISTINCT FROM 'queued'
           OR onboarding.action_id IS DISTINCT FROM p_action_id OR onboarding.action_version IS DISTINCT FROM p_action_version
           OR onboarding.expected_message_id IS DISTINCT FROM p_expected_message_id OR onboarding.attempted_at IS NOT NULL
           OR onboarding.claim_token IS NOT NULL OR onboarding.receipt->>'final_text' IS DISTINCT FROM p_final_text THEN
            RAISE EXCEPTION 'exact onboarding event is not awaiting a claim';
        END IF;
    ELSE
        RAISE EXCEPTION 'unknown native timed service lane';
    END IF;

    SELECT * INTO a FROM public.ig_next_actions WHERE id=p_action_id FOR UPDATE;
    IF NOT FOUND OR a.action_version IS DISTINCT FROM p_action_version OR a.status IS DISTINCT FROM 'ready'
       OR a.thread_id IS NULL OR a.owner IS DISTINCT FROM 'manual' OR a.action_type IS DISTINCT FROM 'reactivation'
       OR a.claim_token IS NOT NULL OR a.claim_run_id IS NOT NULL OR a.claim_expires_at IS NOT NULL
       OR a.claim_owner IS NOT NULL OR coalesce(a.receipt, '{}'::jsonb)<>'{}'::jsonb
       OR a.reason->>'event_id' IS DISTINCT FROM p_event_id::text
       OR a.reason->>'expected_latest_message_id' IS DISTINCT FROM p_expected_message_id::text
       OR a.reason->>'final_text' IS DISTINCT FROM p_final_text
       OR NOT coalesce(public.ig_native_reactive_action_eligible(a), false)
       OR EXISTS (SELECT 1 FROM public.ig_next_action_receipts r
                  WHERE r.action_id=a.id AND r.action_version=a.action_version) THEN
        RAISE EXCEPTION 'exact timed service action is not freshly eligible';
    END IF;

    IF p_service_lane='workout' THEN
        IF (a.source_message_id IS NOT NULL AND a.source_message_id<>p_expected_message_id)
           OR NOT coalesce(public.ig_workout_accountability_action_eligible(a), false) THEN
            RAISE EXCEPTION 'workout action policy or source changed';
        END IF;
    ELSIF a.source_message_id IS DISTINCT FROM p_expected_message_id
       OR NOT coalesce(public.ig_client_onboarding_support_eligible(a), false) THEN
        RAISE EXCEPTION 'onboarding action policy or source changed';
    END IF;

    -- The existing queue claim applies its remaining eligibility and pacing rules.
    SELECT * INTO claimed FROM public.claim_ig_next_actions(
        'manual', 1, least(lease_seconds, 300), p_run_id, ARRAY[a.thread_id]);
    IF NOT FOUND OR claimed.id IS DISTINCT FROM a.id OR claimed.action_version IS DISTINCT FROM a.action_version
       OR claimed.thread_id IS DISTINCT FROM a.thread_id OR claimed.source_message_id IS DISTINCT FROM a.source_message_id
       OR claimed.status IS DISTINCT FROM 'claimed' OR claimed.claim_owner IS DISTINCT FROM 'manual'
       OR claimed.claim_run_id IS DISTINCT FROM p_run_id OR claimed.claim_token IS NULL
       OR claimed.claim_expires_at IS NULL OR claimed.claim_expires_at>lease_end THEN
        RAISE EXCEPTION 'controller did not claim the exact timed service action';
    END IF;
    RETURN claimed;
END;
$function$;

REVOKE ALL ON FUNCTION public.claim_ig_exact_native_timed_service(text, uuid, uuid, integer, uuid, text, text, text)
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_ig_exact_native_timed_service(text, uuid, uuid, integer, uuid, text, text, text)
TO service_role;
