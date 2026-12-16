-- Run in Supabase SQL Editor AFTER schema.sql (or on existing GMakers database).
--Tracks changes to completed orders and deletes one PDF snapshot atomically.

ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();
CREATE OR REPLACE FUNCTION public.set_order_updated_at()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN NEW.updated_at=clock_timestamp(); RETURN NEW; END $$;
DROP TRIGGER IF EXISTS gm_order_updated_at ON public.orders;
CREATE TRIGGER gm_order_updated_at BEFORE UPDATE ON public.orders
FOR EACH ROW EXECUTE FUNCTION public.set_order_updated_at();

CREATE OR REPLACE FUNCTION public.delete_reported_orders (p_month text, p_orders jsonb)
RETURNS text[] LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
DECLARE requested_count int; matched_count int; paths text[];
BEGIN
IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sign in required'; END IF;
IF p_month !~'^[0-9]{4}-(0[1-9]|1[0-2])$' THEN RAISE EXCEPTION 'Invalid report month'; END IF;
IF jsonb_typeof(p_orders) <> 'array' OR jsonb_array_length(p_orders)=0 THEN RAISE EXCEPTION 'Empty report snapshot'; END IF;
requested_count:=jsonb_array_length(p_orders);
IF (SELECT count(DISTINCT (x->>'id')) FROM jsonb_array_elements (p_orders) x) <> requested_count THEN RAISE EXCEPTION 'Duplicate order IDs in snapshot'; END IF;

--Lock the exact rows and verify their timestamps, month, status, and team.
PERFORM 1 FROM public.orders o
JOIN jsonb_array_elements(p_orders) x ON o.id::text=x->>'id'
WHERE o.team_id=public.my_team() FOR UPDATE OF 0;
SELECT count(*) INTO matched_count FROM public.orders o
JOIN jsonb_array_elements(p_orders) x ON o.id::text=x->>'id'
WHERE o.team_id=public.my_team() AND o.status='completed'
AND to_char(o.completed_at AT TIME ZONE 'UTC', 'YYYY-MM')=p_month
AND o.completed_at=(x->>'completed_at')::timestamptz
AND o.updated_at=(x->>'updated_at')::timestamptz
AND coalesce(o.order_photo_path, '')=coalesce(x->>'order_photo_path','');

IF matched_count<>requested_count THEN RAISE EXCEPTION 'Report snapshot is stale. Generate a fresh PDF before deleting.'; END IF;
WITH deleted AS (
DELETE FROM public.orders o USING jsonb_array_elements(p_orders) x
WHERE o.id::text=x->>'id' AND o.team_id=public.my_team()
RETURNING o.order_photo_path
) SELECT coalesce(array_agg(order_photo_path) FILTER (WHERE order_photo_path<>''), ARRAY[]::text[]) INTO paths FROM deleted;
RETURN paths;
END $$;

REVOKE ALL ON FUNCTION public.delete_reported_orders (text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.delete_reported_orders(text, jsonb) TO authenticated;