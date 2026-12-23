// Tope de pedidos por IP que sobrevive a los arranques en frío de Vercel (M2 y B-L5, auditoría 22/12).
// Cuenta en la base con public.tope_pedidos (migración 00003), que suma y compara en un solo
// INSERT … ON CONFLICT, así 50 pedidos a la vez no leen todos «van 0».
// Sin imports a propósito: las pruebas (node --test) lo cargan tal cual.

export type Tope = { ruta: string; max: number; ventanaSeg: number };

// Llama a la RPC; devuelve true si el pedido entra. Se inyecta para poder probarlo sin base.
export type LlamarTope = (args: { p_clave: string; p_ruta: string; p_max: number; p_ventana_seg: number }) =>
  Promise<{ data: unknown; error: unknown }>;

export const TOPES = {
  // Por IP: un visitante real no manda 20 mensajes en 10 minutos.
  chatIp: { ruta: "chat", max: 20, ventanaSeg: 10 * 60 },
  // Para todos juntos: techo diario de pedidos a OpenAI aunque el ataque venga de muchas IP.
  chatTotal: { ruta: "chat-total", max: 600, ventanaSeg: 24 * 60 * 60 },
  // El mismo número que tenía el formulario en memoria.
  contactoIp: { ruta: "contacto", max: 5, ventanaSeg: 10 * 60 },
} satisfies Record<string, Tope>;

export function ipDelPedido(headers: Headers): string {
  // En Vercel, x-real-ip y el primer x-forwarded-for los pone la plataforma.
  return (
    headers.get("x-real-ip")?.trim() ||
    headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "anonymous"
  );
}

// No se guarda la IP en la tabla de topes: se guarda un HMAC con una sal del servidor.
export async function claveDeIp(ip: string, sal: string): Promise<string> {
  const enc = new TextEncoder();
  const k = await crypto.subtle.importKey("raw", enc.encode(sal || "zecamo-tope"), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const firma = await crypto.subtle.sign("HMAC", k, enc.encode(ip));
  return Array.from(new Uint8Array(firma), (b) => b.toString(16).padStart(2, "0")).join("").slice(0, 32);
}

// Respaldo en memoria, solo si la base no contesta (por ejemplo, antes de aplicar la 00003).
const memoria = new Map<string, { cuenta: number; vence: number }>();
function topeEnMemoria(clave: string, t: Tope, ahora: number): boolean {
  const k = `${t.ruta}:${clave}`;
  const e = memoria.get(k);
  if (!e || ahora >= e.vence) {
    memoria.set(k, { cuenta: 1, vence: ahora + t.ventanaSeg * 1000 });
    return true;
  }
  e.cuenta++;
  return e.cuenta <= t.max;
}

export async function dentroDelTope(llamar: LlamarTope | null, clave: string, t: Tope, ahora = Date.now()): Promise<boolean> {
  if (llamar) {
    try {
      const { data, error } = await llamar({ p_clave: clave, p_ruta: t.ruta, p_max: t.max, p_ventana_seg: t.ventanaSeg });
      if (!error && typeof data === "boolean") return data;
      console.error("[tope] la base no contestó, uso el tope en memoria:", error);
    } catch (err) {
      console.error("[tope] la base no contestó, uso el tope en memoria:", err);
    }
  }
  return topeEnMemoria(clave, t, ahora);
}
