-- ============================================================
-- Migración 00003 — auditoría «como un atacante» del 22/12/2026
--   B-L4: la clave pública ya no puede insertar en leads.
--   M2 / B-L5: tope de pedidos por IP que no se reinicia con cada arranque en frío.
-- SIN APLICAR. Se aplica una vez, en el SQL Editor del proyecto de la landing, ANTES o JUNTO con
-- el deploy de la rama fix/ataque-22-12 (el código funciona igual sin ella, con el tope en memoria).
-- ============================================================

-- ── B-L4 ─────────────────────────────────────────────────────
-- /api/contact inserta con createServiceClient() (service_role, que pasa por encima de RLS).
-- Nadie usa la anon para escribir leads: la política quedaba como puerta abierta.
DROP POLICY IF EXISTS leads_insert_public ON public.leads;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.leads FROM anon, authenticated;

-- ── M2 / B-L5: tope por IP ───────────────────────────────────
-- clave = HMAC de la IP (nunca la IP), o 'todos' para el techo general del chat.
CREATE TABLE IF NOT EXISTS public.tope_pedidos (
  clave          TEXT        NOT NULL CHECK (char_length(clave) BETWEEN 1 AND 64),
  ruta           TEXT        NOT NULL CHECK (char_length(ruta) BETWEEN 1 AND 40),
  ventana_inicio TIMESTAMPTZ NOT NULL DEFAULT now(),
  cuenta         INTEGER     NOT NULL DEFAULT 1,
  PRIMARY KEY (clave, ruta)
);
COMMENT ON TABLE public.tope_pedidos IS 'Cuenta de pedidos por IP (en HMAC) y ruta, para /api/chat y /api/contact. Auditoría 22/12, M2 y B-L5';

ALTER TABLE public.tope_pedidos ENABLE ROW LEVEL SECURITY;  -- sin políticas: anon y authenticated no ven nada
REVOKE ALL ON public.tope_pedidos FROM anon, authenticated;

-- Suma y compara en una sola sentencia: 50 pedidos a la vez no leen todos «van 0».
-- Devuelve true si el pedido entra.
CREATE OR REPLACE FUNCTION public.tope_pedidos(p_clave TEXT, p_ruta TEXT, p_max INTEGER, p_ventana_seg INTEGER)
RETURNS BOOLEAN
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_cuenta INTEGER;
BEGIN
  INSERT INTO public.tope_pedidos AS t (clave, ruta, ventana_inicio, cuenta)
  VALUES (p_clave, p_ruta, now(), 1)
  ON CONFLICT (clave, ruta) DO UPDATE
    SET cuenta = CASE WHEN t.ventana_inicio < now() - make_interval(secs => p_ventana_seg) THEN 1 ELSE t.cuenta + 1 END,
        ventana_inicio = CASE WHEN t.ventana_inicio < now() - make_interval(secs => p_ventana_seg) THEN now() ELSE t.ventana_inicio END
  RETURNING cuenta INTO v_cuenta;

  -- Limpieza de a poco: no deja crecer la tabla.
  IF random() < 0.01 THEN
    DELETE FROM public.tope_pedidos WHERE ventana_inicio < now() - interval '2 days';
  END IF;

  RETURN v_cuenta <= p_max;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.tope_pedidos(TEXT, TEXT, INTEGER, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tope_pedidos(TEXT, TEXT, INTEGER, INTEGER) TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.tope_pedidos TO service_role;
