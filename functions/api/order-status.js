export async function onRequestGet({ request, env }) {
  if (!env.DB) return Response.json({ error: "Servicio no disponible" }, { status: 503 });
  const id = new URL(request.url).searchParams.get("id") || "";
  if (!/^[0-9a-f-]{36}$/i.test(id)) return Response.json({ error: "Pedido no encontrado" }, { status: 404 });
  const order = await env.DB.prepare("SELECT id, status, total_amount, total_paid_amount, currency, created_at FROM orders WHERE id=?").bind(id).first();
  if (!order) return Response.json({ error: "Pedido no encontrado" }, { status: 404 });
  return Response.json(order, { headers: { "Cache-Control": "no-store" } });
}
