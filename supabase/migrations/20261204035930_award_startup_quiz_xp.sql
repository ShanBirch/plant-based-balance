CREATE UNIQUE INDEX IF NOT EXISTS point_transactions_startup_quiz_round
ON public.point_transactions (user_id, reference_id)
WHERE transaction_type = 'earn_startup_quiz';

CREATE OR REPLACE FUNCTION public.award_startup_quiz_xp(
  p_expected_user_id UUID,
  p_round_id UUID,
  p_answers JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $function$
DECLARE
  v_user_id UUID := auth.uid();
  v_points CONSTANT INTEGER := 5;
  -- In bank order. Keep the question IDs and answers in sync with pbb-startup-quiz.js.
  v_answer_key CONSTANT JSONB := '{"Brain":"10000000000001000000000101000001000001010101000101001010100000001","Nutrition":"00000000000000000000000000001010100000000010010000011111111111111","Exercise":"01100001010001000000000000000010001101111101000100100001001101000"}'::jsonb;
  v_topics INTEGER;
  v_answer_count INTEGER;
  v_perfect BOOLEAN;
  v_transaction_id UUID;
BEGIN
  IF v_user_id IS NULL OR v_user_id IS DISTINCT FROM p_expected_user_id OR p_round_id IS NULL THEN
    RETURN jsonb_build_object('accepted', FALSE, 'pointsAwarded', 0);
  END IF;

  IF jsonb_typeof(p_answers) IS DISTINCT FROM 'object' THEN
    RETURN jsonb_build_object('accepted', FALSE, 'pointsAwarded', 0);
  END IF;

  SELECT count(*), count(DISTINCT split_part(key, ':', 1)),
    bool_and(CASE
      WHEN key ~ '^(Brain|Nutrition|Exercise):(0|[1-9]|[1-5][0-9]|6[0-4])$'
        AND jsonb_typeof(value) = 'boolean'
      THEN substr(v_answer_key ->> split_part(key, ':', 1), split_part(key, ':', 2)::integer + 1, 1)
        = CASE WHEN value = 'true'::jsonb THEN '1' ELSE '0' END
      ELSE FALSE
    END)
  INTO v_answer_count, v_topics, v_perfect
  FROM jsonb_each(p_answers);

  IF v_answer_count <> 5 OR v_topics <> 3 OR v_perfect IS DISTINCT FROM TRUE THEN
    RETURN jsonb_build_object('accepted', FALSE, 'pointsAwarded', 0);
  END IF;

  INSERT INTO public.point_transactions (
    user_id, transaction_type, points_amount, reference_id, reference_type,
    verification_method, description
  )
  VALUES (
    v_user_id, 'earn_startup_quiz', v_points, p_round_id, 'startup_quiz',
    'quiz_answers', 'Perfect opening quiz'
  )
  ON CONFLICT (user_id, reference_id) WHERE transaction_type = 'earn_startup_quiz'
  DO NOTHING
  RETURNING id INTO v_transaction_id;

  IF v_transaction_id IS NULL THEN
    RETURN jsonb_build_object('accepted', TRUE, 'alreadyAwarded', TRUE, 'pointsAwarded', 0);
  END IF;

  PERFORM public.increment_user_points(v_user_id, v_points);
  RETURN jsonb_build_object('accepted', TRUE, 'pointsAwarded', v_points);
END;
$function$;

REVOKE ALL ON FUNCTION public.award_startup_quiz_xp(UUID, UUID, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.award_startup_quiz_xp(UUID, UUID, JSONB) TO authenticated;

NOTIFY pgrst, 'reload schema';
