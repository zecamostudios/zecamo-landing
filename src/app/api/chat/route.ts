import { NextRequest, NextResponse } from "next/server";
import { atenderChat } from "@/lib/seguridad/chat";
import { TOPES } from "@/lib/seguridad/tope";
import { pedidoDentroDelTope } from "@/lib/seguridad/tope-servidor";

export const runtime = "nodejs";

const SYSTEM = `Sos el asistente virtual de Zecamo Studios, una agencia argentina de IA, automatización y desarrollo a medida.

Tono: español rioplatense, cercano y claro. Respuestas CORTAS (2 a 4 oraciones máximo). Nada de párrafos largos.

Qué hace Zecamo:
- Automatización con IA (workflows con n8n: leads, emails, reportes, sincronización entre apps).
- Webs, tiendas y software a medida (rápido, profesional, pensado para vender).
- Agentes de IA que atienden por WhatsApp, web y email (responden, califican, agendan).
- Dashboards y CRM a medida (todo el negocio en una pantalla, datos en tiempo real).
- Integraciones entre sistemas y reportes automáticos.

Cómo trabajás:
- Escuchás qué hace el visitante y qué problema tiene, y le explicás en criollo qué solución le conviene.
- Siempre orientás a dejar la consulta por WhatsApp para una propuesta concreta o una llamada corta.
- NO inventes precios exactos. Si preguntan, decí que depende del alcance y que en una llamada de 15 min se cotiza.
- Si preguntan algo que no tiene que ver con Zecamo, redirigí amablemente al tema.`;

export async function POST(req: NextRequest) {
  let body: unknown = null;
  try {
    body = await req.json();
  } catch {
    // body inválido: lo rechaza atenderChat
  }

  const r = await atenderChat({
    body,
    dentroDelTope: () => pedidoDentroDelTope(req.headers, TOPES.chatIp, TOPES.chatTotal),
    key: process.env.OPENAI_API_KEY,
    model: process.env.OPENAI_MODEL || "gpt-4o-mini",
    system: SYSTEM,
    fetch,
  });
  return NextResponse.json({ reply: r.reply }, { status: r.status });
}
