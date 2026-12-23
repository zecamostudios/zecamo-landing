// M2 (auditoría «como atacante» 22/12): el chat ya no confía en lo que manda el navegador.
// Sin imports a propósito: las pruebas (node --test) lo cargan tal cual.

export const CHAT_MAX_MENSAJES = 10;
export const CHAT_MAX_CARACTERES = 1000;

export type MensajeChat = { role: "user" | "assistant"; content: string };

export type ResultadoLimpieza =
  | { ok: true; mensajes: MensajeChat[] }
  | { ok: false; motivo: string };

// Solo user y assistant. Un `system` (o cualquier otro rol) es un intento de pisar las instrucciones
// del bot: se rechaza entero, no se descarta en silencio.
export function limpiarMensajes(body: unknown): ResultadoLimpieza {
  const crudos = (body as { messages?: unknown } | null)?.messages;
  if (!Array.isArray(crudos) || crudos.length === 0) return { ok: false, motivo: "sin_mensajes" };
  // El navegador manda los últimos 10; si llegan más, se toman los últimos 10 (como antes).
  const ultimos = crudos.slice(-CHAT_MAX_MENSAJES);
  const mensajes: MensajeChat[] = [];
  for (const m of ultimos) {
    if (!m || typeof m !== "object") return { ok: false, motivo: "mensaje_invalido" };
    const { role, content } = m as { role?: unknown; content?: unknown };
    if (role !== "user" && role !== "assistant") return { ok: false, motivo: "rol_invalido" };
    if (typeof content !== "string") return { ok: false, motivo: "contenido_invalido" };
    const texto = content.trim().slice(0, CHAT_MAX_CARACTERES);
    if (!texto) continue;
    mensajes.push({ role, content: texto });
  }
  if (mensajes.length === 0 || mensajes[mensajes.length - 1].role !== "user") {
    return { ok: false, motivo: "falta_pregunta" };
  }
  return { ok: true, mensajes };
}

export type RespuestaChat = { status: number; reply: string };

export type DependenciasChat = {
  body: unknown;
  // Se fija el tope solo después de validar, para no gastar cupo con basura.
  dentroDelTope: () => Promise<boolean>;
  key: string | undefined;
  model: string;
  system: string;
  fetch: typeof fetch;
};

export const RESPUESTAS = {
  invalido: "No te entendí, ¿lo repetís?",
  tope: "Por hoy ya charlamos bastante 🙂 Si querés seguir, escribinos por WhatsApp y te respondemos al toque.",
  sinClave:
    "El chat con IA todavía no está conectado (falta cargar la API key). Mientras tanto, escribinos por WhatsApp y te respondemos al toque 🙌",
  errorOpenAI: "Uy, tuve un problema para responder. Probá de nuevo o escribinos por WhatsApp 🙏",
  error: "Uy, se me cruzaron los cables. Escribinos por WhatsApp y lo vemos 🙌",
};

export async function atenderChat(d: DependenciasChat): Promise<RespuestaChat> {
  const limpio = limpiarMensajes(d.body);
  if (!limpio.ok) return { status: 400, reply: RESPUESTAS.invalido };
  if (!(await d.dentroDelTope())) return { status: 429, reply: RESPUESTAS.tope };
  if (!d.key) return { status: 200, reply: RESPUESTAS.sinClave };

  try {
    const r = await d.fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${d.key}` },
      body: JSON.stringify({
        model: d.model,
        temperature: 0.6,
        max_tokens: 320,
        messages: [{ role: "system", content: d.system }, ...limpio.mensajes],
      }),
    });
    if (!r.ok) {
      console.error("[chat] OpenAI error:", await r.text());
      return { status: 200, reply: RESPUESTAS.errorOpenAI };
    }
    const data = await r.json();
    const reply: string = data?.choices?.[0]?.message?.content?.trim() || "…";
    return { status: 200, reply };
  } catch (err) {
    console.error("[chat] error:", err);
    return { status: 200, reply: RESPUESTAS.error };
  }
}
