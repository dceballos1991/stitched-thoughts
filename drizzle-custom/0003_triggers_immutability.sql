-- 02b 0003: invariant triggers (E18, S6/R7, S18 shape, S24).
-- Thread-row locking and counter upkeep stay plan 05 transaction duties;
-- these triggers are the database backstop inside that transaction.

-- Stitch insert guard: open thread, room on the parent path, no
-- twice-in-row along the path, no third stitch by one hand in the
-- thread, signature locked per hand in a thread. Counts read the
-- actual stitch rows through parent links, so the guard agrees with
-- the publish transaction regardless of counter-update order.
-- Strands (plan 19): caps are per strand (path from the opening to
-- NEW.parent_stitch_id); the opening (null parent) has an empty path.
CREATE OR REPLACE FUNCTION public.guard_stitch_insert()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, restricted, pg_temp
AS $$
DECLARE
  v_knotted timestamp with time zone;
  v_hidden timestamp with time zone;
  v_stitch_count integer := 0;
  v_path_length integer := 0;
  v_path_word integer := 0;
  v_path_char integer := 0;
  v_parent_hand uuid;
  v_hand_count integer;
  v_other_signature boolean;
BEGIN
  SELECT t.knotted_at, t.hidden_at, t.stitch_count
    INTO v_knotted, v_hidden, v_stitch_count
  FROM public.threads t WHERE t.id = NEW.thread_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'stitch thread not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_knotted IS NOT NULL THEN
    RAISE EXCEPTION 'thread is knotted' USING ERRCODE = '22023';
  END IF;
  -- Plan 20 integrator exemption: a quarantined opening inserts its
  -- thread hidden_at-set together with the hidden+quarantined stitch,
  -- so no empty thread is ever visible. Exempt exactly that shape
  -- (review fix F-16): the seq=1 opening with no parent into a
  -- just-created thread (stitch_count still 0); every other stitch
  -- into a hidden thread still refuses.
  IF v_hidden IS NOT NULL
     AND NOT (NEW.seq = 1 AND NEW.parent_stitch_id IS NULL
              AND v_stitch_count = 0
              AND NEW.hidden_at IS NOT NULL
              AND NEW.quarantined_at IS NOT NULL) THEN
    RAISE EXCEPTION 'thread is hidden' USING ERRCODE = '22023';
  END IF;
  IF NEW.parent_stitch_id IS NOT NULL THEN
    SELECT s.hand_id INTO v_parent_hand FROM public.stitches s
    WHERE s.id = NEW.parent_stitch_id AND s.thread_id = NEW.thread_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'stitch parent not found in thread' USING ERRCODE = 'P0002';
    END IF;
    WITH RECURSIVE path AS (
      SELECT s.id, s.parent_stitch_id, s.word_count, s.grapheme_count, s.count_unit
      FROM public.stitches s
      WHERE s.id = NEW.parent_stitch_id AND s.thread_id = NEW.thread_id
      UNION ALL
      SELECT p.id, p.parent_stitch_id, p.word_count, p.grapheme_count, p.count_unit
      FROM public.stitches p
      JOIN path ON p.id = path.parent_stitch_id AND p.thread_id = NEW.thread_id
    )
    SELECT count(*)::integer,
           coalesce(sum(word_count) FILTER (WHERE count_unit = 'word'), 0)::integer,
           coalesce(sum(grapheme_count) FILTER (WHERE count_unit = 'char'), 0)::integer
    INTO v_path_length, v_path_word, v_path_char
    FROM path;
    IF v_path_length >= 8 OR v_path_word >= 500 OR v_path_char >= 1500 THEN
      RAISE EXCEPTION 'strand path is full' USING ERRCODE = '22023';
    END IF;
    IF v_parent_hand = NEW.hand_id THEN
      RAISE EXCEPTION 'twice in a row' USING ERRCODE = '22023';
    END IF;
  END IF;
  SELECT count(*) INTO v_hand_count FROM public.stitches s
  WHERE s.thread_id = NEW.thread_id AND s.hand_id = NEW.hand_id;
  IF v_hand_count >= 2 THEN
    RAISE EXCEPTION 'third stitch by the same hand' USING ERRCODE = '22023';
  END IF;
  SELECT EXISTS (SELECT 1 FROM public.stitches s
                 WHERE s.thread_id = NEW.thread_id AND s.hand_id = NEW.hand_id
                   AND s.signature <> NEW.signature) INTO v_other_signature;
  IF v_other_signature THEN
    RAISE EXCEPTION 'hand signature is locked in this thread' USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS stitches_insert_guard ON public.stitches;
CREATE TRIGGER stitches_insert_guard
BEFORE INSERT ON public.stitches
FOR EACH ROW EXECUTE FUNCTION public.guard_stitch_insert();

-- Stitch immutability: only hidden_at, hand_mark_id, display_pen_name and
-- signature may change; signature only named -> anonymous in the same
-- update that nulls display_pen_name and hand_mark_id (deletion flip).
CREATE OR REPLACE FUNCTION public.guard_stitch_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, restricted, pg_temp
AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.thread_id IS DISTINCT FROM OLD.thread_id
     OR NEW.hand_id IS DISTINCT FROM OLD.hand_id
     OR NEW.parent_stitch_id IS DISTINCT FROM OLD.parent_stitch_id
     OR NEW.seq IS DISTINCT FROM OLD.seq
     OR NEW.text IS DISTINCT FROM OLD.text
     OR NEW.word_count IS DISTINCT FROM OLD.word_count
     OR NEW.grapheme_count IS DISTINCT FROM OLD.grapheme_count
     OR NEW.count_unit IS DISTINCT FROM OLD.count_unit
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'stitch columns are immutable' USING ERRCODE = '22023';
  END IF;
  IF NEW.signature IS DISTINCT FROM OLD.signature THEN
    IF NOT (OLD.signature = 'named' AND NEW.signature = 'anonymous'
            AND NEW.display_pen_name IS NULL AND NEW.hand_mark_id IS NULL) THEN
      RAISE EXCEPTION 'signature may only flip named to anonymous with the deletion nulls' USING ERRCODE = '22023';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS stitches_immutability ON public.stitches;
CREATE TRIGGER stitches_immutability
BEFORE UPDATE ON public.stitches
FOR EACH ROW EXECUTE FUNCTION public.guard_stitch_update();

-- Thread immutability: form, title and lang freeze at the first stitch.
CREATE OR REPLACE FUNCTION public.guard_thread_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, restricted, pg_temp
AS $$
BEGIN
  IF OLD.stitch_count > 0
     AND (NEW.form IS DISTINCT FROM OLD.form
          OR NEW.title IS DISTINCT FROM OLD.title
          OR NEW.lang IS DISTINCT FROM OLD.lang) THEN
    RAISE EXCEPTION 'thread form, title and lang freeze at the first stitch' USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS threads_immutability ON public.threads;
CREATE TRIGGER threads_immutability
BEFORE UPDATE ON public.threads
FOR EACH ROW EXECUTE FUNCTION public.guard_thread_update();

-- thread_tags freeze once the parent thread has a stitch (E18).
CREATE OR REPLACE FUNCTION public.guard_thread_tags()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, restricted, pg_temp
AS $$
DECLARE
  v_count integer;
BEGIN
  SELECT t.stitch_count INTO v_count FROM public.threads t WHERE t.id = OLD.thread_id;
  IF v_count > 0 THEN
    RAISE EXCEPTION 'thread tags freeze at the first stitch' USING ERRCODE = '22023';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.thread_id IS DISTINCT FROM OLD.thread_id THEN
    SELECT t.stitch_count INTO v_count FROM public.threads t WHERE t.id = NEW.thread_id;
    IF v_count > 0 THEN
      RAISE EXCEPTION 'thread tags freeze at the first stitch' USING ERRCODE = '22023';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS thread_tags_guard ON public.thread_tags;
CREATE TRIGGER thread_tags_guard
BEFORE UPDATE OR DELETE ON public.thread_tags
FOR EACH ROW EXECUTE FUNCTION public.guard_thread_tags();

-- Timezone guard (S24): at most one change per 30 days unless the GUC
-- session resolves to an owner. The tombstone shape (status deleted,
-- timezone null) always passes so tombstone_self can run (D-07).
CREATE OR REPLACE FUNCTION public.guard_timezone_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, restricted, pg_temp
AS $$
DECLARE
  v_writer text;
  v_role text;
BEGIN
  IF NEW.timezone IS NOT DISTINCT FROM OLD.timezone THEN RETURN NEW; END IF;
  IF NEW.status = 'deleted' AND NEW.timezone IS NULL THEN RETURN NEW; END IF;
  IF OLD.tz_changed_at IS NOT NULL AND OLD.tz_changed_at > now() - interval '30 days' THEN
    SELECT s.user_id INTO v_writer FROM public."session" s
    WHERE s.token = current_setting('app.session_token_hash', true)
      AND s.expires_at > now();
    IF v_writer IS NOT NULL THEN
      SELECT wp.role INTO v_role FROM public.writer_profiles wp WHERE wp.user_id = v_writer;
      IF v_role = 'owner' THEN RETURN NEW; END IF;
    END IF;
    RAISE EXCEPTION 'timezone can only change once a month' USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS writer_profiles_timezone_guard ON public.writer_profiles;
CREATE TRIGGER writer_profiles_timezone_guard
BEFORE UPDATE OF timezone ON public.writer_profiles
FOR EACH ROW EXECUTE FUNCTION public.guard_timezone_update();

-- Snapshot immutability: nightly rows and the reveal audit never change.
CREATE OR REPLACE FUNCTION public.guard_snapshot_immutable()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, restricted, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'row in % is immutable', TG_TABLE_NAME USING ERRCODE = '42501';
END;
$$;

DROP TRIGGER IF EXISTS public_stats_snapshots_immutable ON public.public_stats_snapshots;
CREATE TRIGGER public_stats_snapshots_immutable
BEFORE UPDATE OR DELETE ON public.public_stats_snapshots
FOR EACH ROW EXECUTE FUNCTION public.guard_snapshot_immutable();

DROP TRIGGER IF EXISTS reveal_audit_immutable ON restricted.reveal_audit;
CREATE TRIGGER reveal_audit_immutable
BEFORE UPDATE OR DELETE ON restricted.reveal_audit
FOR EACH ROW EXECUTE FUNCTION public.guard_snapshot_immutable();
