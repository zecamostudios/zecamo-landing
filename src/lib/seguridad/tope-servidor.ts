import { createServiceClient } from "@/lib/supabase/server";
import { claveDeIp, dentroDelTope, ipDelPedido, type LlamarTope, type Tope } from "./tope";

// Une el tope con la base real (service role, del lado del servidor). Si no hay service role
// cargada, queda el respaldo en memoria.
function llamarConServiceRole(): LlamarTope | null {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return null;
  const sb = createServiceClient();
  return async (args) => {
    const { data, error } = await sb.rpc("tope_pedidos", args);
    return { data, error };
  };
}

export async function pedidoDentroDelTope(headers: Headers, ...topes: Tope[]): Promise<boolean> {
  const llamar = llamarConServiceRole();
  const sal = process.env.TOPE_SAL || process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  const clave = await claveDeIp(ipDelPedido(headers), sal);
  for (const t of topes) {
    // El total del chat es una sola cuenta para todos.
    const k = t.ruta.endsWith("-total") ? "todos" : clave;
    if (!(await dentroDelTope(llamar, k, t))) return false;
  }
  return true;
}
