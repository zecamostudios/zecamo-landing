#!/usr/bin/env bash
# Prueba la migración 00003 en un Postgres descartable (docker), NUNCA contra la base real.
#   antes: con 00001+00002 la anon inserta en leads.
#   después: con 00003, permiso denegado; tope_pedidos corta en el 9.º aun con 50 pedidos a la vez.
# Uso: bash tests/sql/probar-00003.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
N=landing-t41-pg
docker rm -f "$N" >/dev/null 2>&1 || true
docker run -d --rm --name "$N" -e POSTGRES_PASSWORD=x postgres:17-alpine >/dev/null
trap 'docker rm -f "$N" >/dev/null 2>&1 || true' EXIT
for _ in $(seq 1 30); do docker exec "$N" pg_isready -U postgres -q && break; sleep 1; done
sleep 1
q() { docker exec -i "$N" psql -U postgres -v ON_ERROR_STOP=1 -qtA "$@"; }

# Roles como en Supabase: la anon recibe permisos de tabla por defecto y la frena solo RLS.
q <<'SQL'
CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
SQL
q < supabase/migrations/00001_initial.sql
q < supabase/migrations/00002_add_lead_fields.sql
q -c "GRANT ALL ON ALL TABLES IN SCHEMA public TO anon, authenticated, service_role;"

INS="SET ROLE anon; INSERT INTO public.leads (name,email,company,message) VALUES ('Spam','a@b.co','x','mensaje de prueba');"
echo "ANTES (00001+00002): anon inserta en leads →"
q -c "$INS" && echo "  ok, entró (es el agujero de B-L4)"

q < supabase/migrations/00003_topes_y_sin_insert_anon.sql
echo "DESPUÉS (00003): anon inserta en leads →"
if q -c "$INS" 2>/tmp/t41-err; then echo "  FALLA: entró"; exit 1; else echo "  rechazado: $(grep -o 'ERROR.*' /tmp/t41-err | head -1)"; fi
echo "DESPUÉS: service_role (lo que usa /api/contact) inserta →"
q -c "SET ROLE service_role; INSERT INTO public.leads (name,email,company,message) VALUES ('Real','a@b.co','x','mensaje de prueba');" && echo "  ok"

echo "DESPUÉS: anon llama a tope_pedidos →"
if q -c "SET ROLE anon; SELECT public.tope_pedidos('x','chat',8,600);" 2>/tmp/t41-err; then echo "  FALLA: la anon la ejecuta"; exit 1; else echo "  rechazado: $(grep -o 'ERROR.*' /tmp/t41-err | head -1)"; fi

echo "DESPUÉS: 50 pedidos a la vez contra un tope de 8 →"
seq 1 50 | xargs -P 50 -I{} docker exec "$N" psql -U postgres -qtA -c "SET ROLE service_role; SELECT public.tope_pedidos('ip-hash','chat',8,600);" > /tmp/t41-res
SI=$(grep -c '^t$' /tmp/t41-res || true); NO=$(grep -c '^f$' /tmp/t41-res || true)
echo "  entraron $SI, frenados $NO"
[ "$SI" = 8 ] && [ "$NO" = 42 ] || { echo "  FALLA: tenían que entrar 8"; exit 1; }
echo "DESPUÉS: otra IP no comparte la cuenta →"
[ "$(q -c "SET ROLE service_role; SELECT public.tope_pedidos('otra-ip','chat',8,600);")" = t ] && echo "  ok, entra"
echo "DESPUÉS: pasada la ventana vuelve a 1 →"
q -c "UPDATE public.tope_pedidos SET ventana_inicio = now() - interval '11 minutes' WHERE clave='ip-hash';"
[ "$(q -c "SET ROLE service_role; SELECT public.tope_pedidos('ip-hash','chat',8,600);")" = t ] && echo "  ok, entra"
echo "TODO BIEN"
