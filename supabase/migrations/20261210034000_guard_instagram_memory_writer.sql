-- One writer for the existing shan_n_sunny Instagram memory lane.
-- Installing the guard preserves hosted ownership. Windows uses read-only review until handoff.
CREATE TABLE IF NOT EXISTS public.instagram_memory_write_owner (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    writer text NOT NULL CHECK (writer IN ('hosted', 'windows'))
);

INSERT INTO public.instagram_memory_write_owner(singleton, writer)
VALUES (true, 'hosted') ON CONFLICT (singleton) DO NOTHING;

REVOKE ALL ON TABLE public.instagram_memory_write_owner FROM PUBLIC, anon, authenticated;
ALTER TABLE public.instagram_memory_write_owner ENABLE ROW LEVEL SECURITY;
GRANT SELECT, UPDATE (singleton) ON TABLE public.instagram_memory_write_owner TO service_role;

CREATE OR REPLACE FUNCTION public.ig_memory_writer_owner(p_channel text, p_account text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, public
AS $$
    SELECT to_jsonb(owner) FROM (
        SELECT writer, xmin::text AS writer_version
        FROM public.instagram_memory_write_owner
        WHERE singleton AND p_channel='instagram' AND p_account='shan_n_sunny'
    ) owner
$$;

CREATE OR REPLACE FUNCTION public.ig_memory_job_snapshot(p_thread uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, public
AS $$
    SELECT jsonb_build_object(
        'writer', g.writer, 'writer_version', g.xmin::text, 'thread_row_version', t.xmin::text,
        'client_memory_row_version', cm.xmin::text,
        'client_memory', jsonb_build_object('goals',cm.goals,'communication_style',cm.communication_style,
            'running_notes',cm.running_notes,'injuries_limits',cm.injuries_limits,'personal_context',cm.personal_context),
        'thread', jsonb_build_object('id',t.id,'channel',t.channel,'profile_name',t.profile_name,'ig_username',t.ig_username,
            'lead_stage',t.lead_stage,'goals',t.goals,'communication_style',t.communication_style,
            'running_notes',t.running_notes,'injuries_limits',t.injuries_limits,'personal_context',t.personal_context,
            'last_memory_extracted_at',t.last_memory_extracted_at,'last_inbound_at',t.last_inbound_at,
            'linked_user_id',t.linked_user_id,'coach_id',t.coach_id,'custom_data',t.custom_data))
    FROM public.instagram_memory_write_owner g
    JOIN public.ig_threads t ON t.id=p_thread AND t.channel='instagram' AND t.custom_data->>'bot_account'='shan_n_sunny'
    LEFT JOIN public.client_memory cm ON cm.client_id=t.linked_user_id AND cm.coach_id=t.coach_id
    WHERE g.singleton
$$;

CREATE OR REPLACE FUNCTION public.apply_local_instagram_memory(p_job jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public
AS $$
DECLARE
    owner text;
    owner_version text;
    t record;
    cm record;
    last_event record;
    new_memory jsonb := p_job->'memory';
    new_checkpoint jsonb := p_job->'compaction';
    checkpoint_key text;
    checkpoint_at timestamptz;
    next_extracted_at timestamptz;
    current_checkpoint jsonb;
    names text[] := ARRAY['goals','communication_style','running_notes','injuries_limits','personal_context'];
    touch_memory boolean := false;
BEGIN
    SELECT g.writer, g.xmin::text INTO owner, owner_version
      FROM public.instagram_memory_write_owner g WHERE singleton FOR SHARE;
    IF owner IS NULL OR owner IS DISTINCT FROM p_job->>'writer'
        OR owner_version IS DISTINCT FROM p_job->>'writer_version' THEN
        RETURN '{"status":"writer_changed"}'::jsonb;
    END IF;

    SELECT i.*, i.xmin::text AS row_version INTO t
      FROM public.ig_threads i
      WHERE i.id=(p_job->>'thread_id')::uuid AND i.channel='instagram'
        AND i.custom_data->>'bot_account'='shan_n_sunny' FOR UPDATE;
    IF NOT FOUND OR t.row_version IS DISTINCT FROM p_job->>'thread_row_version' THEN
        RETURN '{"status":"thread_changed"}'::jsonb;
    END IF;
    IF owner='windows' AND (
        EXISTS (SELECT 1 FROM public.ig_personal_contacts pc WHERE lower(pc.ig_username)=lower(t.ig_username))
        OR EXISTS (
            SELECT 1 FROM unnest(ARRAY['manual_only','friend_manual_only','human_takeover','do_not_contact',
                'opt_out','opted_out','codex_ai_opt_out','auto_reply_paused_by_shannon','automation_disabled']) AS held(name)
            WHERE lower(coalesce(t.custom_data->>held.name,'')) IN ('true','yes','1','on')
        )
    ) THEN
        RETURN '{"status":"existing_thread_hold"}'::jsonb;
    END IF;

    SELECT c.*, c.xmin::text AS row_version INTO cm FROM public.client_memory c
      WHERE c.coach_id=t.coach_id AND c.client_id=t.linked_user_id FOR UPDATE;
    IF t.linked_user_id IS NOT NULL THEN
        IF t.coach_id IS NULL OR cm.row_version IS DISTINCT FROM p_job->>'client_memory_row_version' THEN
            RETURN '{"status":"shared_client_memory_changed"}'::jsonb;
        END IF;
    END IF;

    SELECT e.* INTO last_event FROM (
        (SELECT m.created_at, m.id, 'ig'::text AS source FROM public.ig_messages m
          WHERE m.thread_id=t.id ORDER BY m.created_at DESC, m.id DESC LIMIT 1)
        UNION ALL
        (SELECT n.created_at, n.id, 'app'::text AS source FROM public.nudges n
          WHERE (n.sender_id=t.linked_user_id AND n.receiver_id=t.coach_id)
             OR (n.receiver_id=t.linked_user_id AND n.sender_id=t.coach_id)
          ORDER BY n.created_at DESC, n.id DESC LIMIT 1)
    ) e ORDER BY e.created_at DESC, e.source DESC, e.id DESC LIMIT 1;

    current_checkpoint := t.custom_data->'relationship_memory_compaction';
    IF new_checkpoint IS NULL OR new_checkpoint='null'::jsonb THEN
        IF owner<>'hosted' THEN
            RETURN '{"status":"checkpoint_required"}'::jsonb;
        END IF;
        checkpoint_key := current_checkpoint->>'last_compacted_event_key';
        checkpoint_at := (current_checkpoint->>'last_compacted_at')::timestamptz;
    ELSE
        checkpoint_key := new_checkpoint->>'last_compacted_event_key';
        checkpoint_at := (new_checkpoint->>'last_compacted_at')::timestamptz;
    END IF;
    IF checkpoint_key IS DISTINCT FROM (last_event.source || ':' || last_event.id::text)
        OR checkpoint_at IS DISTINCT FROM last_event.created_at THEN
        RETURN '{"status":"canonical_checkpoint_changed"}'::jsonb;
    END IF;

    IF new_checkpoint IS NOT NULL AND new_checkpoint<>'null'::jsonb THEN
        IF jsonb_typeof(new_checkpoint)<>'object' OR new_checkpoint->>'version' IS DISTINCT FROM '2'
            OR new_checkpoint->>'source' IS DISTINCT FROM
                (CASE WHEN t.linked_user_id IS NULL THEN 'full_ig_history' ELSE 'full_ig_and_app_history' END)
            OR jsonb_typeof(new_checkpoint->'summary') IS DISTINCT FROM 'string'
            OR char_length(new_checkpoint->>'summary')>3000
            OR (current_checkpoint->>'last_compacted_at')::timestamptz > checkpoint_at
            OR jsonb_typeof(new_memory) IS DISTINCT FROM 'object'
            OR NOT (new_memory ?& names) OR new_memory - names <> '{}'::jsonb
            OR EXISTS (SELECT 1 FROM jsonb_each(new_memory) kv WHERE jsonb_typeof(kv.value) NOT IN ('string','null'))
        THEN
            RETURN '{"status":"invalid_memory_proposal"}'::jsonb;
        END IF;
        touch_memory := true;
    END IF;

    IF touch_memory AND t.linked_user_id IS NOT NULL AND (
        cm.goals IS DISTINCT FROM new_memory->>'goals'
        OR cm.communication_style IS DISTINCT FROM new_memory->>'communication_style'
        OR cm.running_notes IS DISTINCT FROM new_memory->>'running_notes'
        OR cm.injuries_limits IS DISTINCT FROM new_memory->>'injuries_limits'
        OR cm.personal_context IS DISTINCT FROM new_memory->>'personal_context'
    ) THEN
        IF cm.row_version IS NULL THEN
            INSERT INTO public.client_memory(coach_id, client_id, goals, communication_style, running_notes,
                injuries_limits, personal_context)
            VALUES (t.coach_id,t.linked_user_id,new_memory->>'goals',new_memory->>'communication_style',
                    new_memory->>'running_notes',new_memory->>'injuries_limits',new_memory->>'personal_context')
            ON CONFLICT (coach_id, client_id) DO NOTHING;
            IF NOT FOUND THEN
                RETURN '{"status":"shared_client_memory_changed"}'::jsonb;
            END IF;
        ELSE
            UPDATE public.client_memory SET
                goals=new_memory->>'goals', communication_style=new_memory->>'communication_style',
                running_notes=new_memory->>'running_notes', injuries_limits=new_memory->>'injuries_limits',
                personal_context=new_memory->>'personal_context'
            WHERE id=cm.id;
        END IF;
    END IF;

    next_extracted_at := now();
    UPDATE public.ig_threads SET
        last_memory_extracted_at=next_extracted_at,
        custom_data=CASE WHEN touch_memory THEN jsonb_set(coalesce(custom_data,'{}'::jsonb),
                            '{relationship_memory_compaction}',new_checkpoint,true) ELSE custom_data END,
        goals=CASE WHEN touch_memory AND t.linked_user_id IS NULL THEN new_memory->>'goals' ELSE goals END,
        communication_style=CASE WHEN touch_memory AND t.linked_user_id IS NULL
                                 THEN new_memory->>'communication_style' ELSE communication_style END,
        running_notes=CASE WHEN touch_memory AND t.linked_user_id IS NULL THEN new_memory->>'running_notes' ELSE running_notes END,
        injuries_limits=CASE WHEN touch_memory AND t.linked_user_id IS NULL THEN new_memory->>'injuries_limits' ELSE injuries_limits END,
        personal_context=CASE WHEN touch_memory AND t.linked_user_id IS NULL
                              THEN new_memory->>'personal_context' ELSE personal_context END
    WHERE id=t.id;
    RETURN jsonb_build_object('status','committed','last_memory_extracted_at',next_extracted_at);
END
$$;

REVOKE ALL ON FUNCTION public.ig_memory_writer_owner(text,text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ig_memory_job_snapshot(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.apply_local_instagram_memory(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ig_memory_writer_owner(text,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.ig_memory_job_snapshot(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.apply_local_instagram_memory(jsonb) TO service_role;
