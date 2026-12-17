-- Prevent overlapping Tweed holds under concurrent checkouts, including
-- overlaps against the existing call flow. Existing legacy rows are untouched.
CREATE OR REPLACE FUNCTION public.prevent_tweed_booking_overlap()
RETURNS TRIGGER LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.status <> 'confirmed' THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD.starts_at = NEW.starts_at AND OLD.ends_at = NEW.ends_at
        AND OLD.status = NEW.status AND (OLD.metadata ->> 'source') IS NOT DISTINCT FROM (NEW.metadata ->> 'source')
    THEN RETURN NEW; END IF;
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(1742138315, 375011117);
  IF EXISTS (
    SELECT 1 FROM public.balance_bookings booked
    WHERE booked.id <> NEW.id AND booked.status = 'confirmed'
      AND booked.starts_at < NEW.ends_at AND booked.ends_at > NEW.starts_at
      AND (NEW.metadata ->> 'source' = 'tweed_south_pt' OR booked.metadata ->> 'source' = 'tweed_south_pt')
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '23505', MESSAGE = 'Overlapping Tweed South booking';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.prevent_tweed_booking_overlap() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prevent_tweed_booking_overlap() TO service_role;

DROP TRIGGER IF EXISTS balance_bookings_tweed_overlap_guard ON public.balance_bookings;
CREATE TRIGGER balance_bookings_tweed_overlap_guard
BEFORE INSERT OR UPDATE OF starts_at, ends_at, status, metadata ON public.balance_bookings
FOR EACH ROW EXECUTE FUNCTION public.prevent_tweed_booking_overlap();

CREATE OR REPLACE FUNCTION public.tweed_booking_reservation_guard_ready()
RETURNS BOOLEAN LANGUAGE SQL STABLE
SET search_path = pg_catalog
AS $$
  SELECT EXISTS (
    SELECT 1 FROM pg_catalog.pg_trigger t
    JOIN pg_catalog.pg_class c ON c.oid = t.tgrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = 'balance_bookings'
      AND t.tgname = 'balance_bookings_tweed_overlap_guard' AND t.tgenabled IN ('O','A')
  )
$$;
REVOKE ALL ON FUNCTION public.tweed_booking_reservation_guard_ready() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tweed_booking_reservation_guard_ready() TO service_role;
NOTIFY pgrst, 'reload schema';
