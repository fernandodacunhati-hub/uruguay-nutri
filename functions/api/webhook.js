async function verifySignature(request, dataId, secret) {
  const signature = request.headers.get("x-signature") || "";
  const requestId = request.headers.get("x-request-id") || "";
  const parts = Object.fromEntries(signature.split(",").map(part => {
    const [key, ...value] = part.trim().split("=");
    return [key, value.join("=")];
  }));
  if (!parts.ts || !parts.v1 || !requestId || !dataId) return false;
  const manifest = `id:${String(dataId).toLowerCase()};request-id:${requestId};ts:${parts.ts};`;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const digest = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(manifest)));
  const expected = [...digest].map(byte => byte.toString(16).padStart(2, "0")).join("");
  if (expected.length !== parts.v1.length) return false;
  let mismatch = 0;
  for (let i = 0; i < expected.length; i++) mismatch |= expected.charCodeAt(i) ^ parts.v1.charCodeAt(i);
  return mismatch === 0;
}

export async function onRequestPost({ request, env }) {
  if (!env.DB || !env.MERCADOPAGO_ACCESS_TOKEN || !env.MERCADOPAGO_WEBHOOK_SECRET) {
    return new Response("Webhook no configurado", { status: 503 });
  }
  const url = new URL(request.url);
  const dataId = url.searchParams.get("data.id") || url.searchParams.get("id");
  if (!await verifySignature(request, dataId, env.MERCADOPAGO_WEBHOOK_SECRET)) {
    return new Response("Firma inválida", { status: 401 });
  }

  let notice;
  try { notice = await request.json(); } catch { return new Response("JSON inválido", { status: 400 }); }
  const orderId = dataId || notice?.data?.id;
  if (!orderId || notice?.type !== "order") return new Response("Evento ignorado", { status: 200 });

  const response = await fetch("https://api.mercadopago.com/v1/orders/" + encodeURIComponent(orderId), {
    headers: { "Authorization": "Bearer " + env.MERCADOPAGO_ACCESS_TOKEN }
  });
  if (!response.ok) return new Response("No se pudo consultar la orden", { status: 502 });
  const mpOrder = await response.json();
  const statusMap = { processed: "paid", action_required: "action_required", created: "awaiting_payment", processing: "payment_review", canceled: "cancelled", failed: "payment_failed", refunded: "refunded" };
  const status = statusMap[mpOrder.status] || "payment_review";
  await env.DB.prepare("UPDATE orders SET status=?, mp_status=?, total_paid_amount=?, updated_at=datetime('now') WHERE mp_order_id=?")
    .bind(status, String(mpOrder.status || ""), Number(mpOrder.total_paid_amount || 0), orderId).run();
  return new Response("OK", { status: 200 });
}
