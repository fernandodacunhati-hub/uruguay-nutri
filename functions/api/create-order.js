const PRODUCTS = {
  creatina: { name: "Creatina Monohidratada 300 g", retail: 370, wholesale: 340 },
  comdor: { name: "Comdor · 60 cápsulas", retail: 559, wholesale: 490 },
  magnesio: { name: "Tri Magnesio · 120 cápsulas", retail: 463, wholesale: 420 },
  omega: { name: "Omega 3 · 60 cápsulas", retail: 279, wholesale: 220 },
  cogumelo: { name: "Cogumelo do Sol + Geleia Real", retail: 790, wholesale: 550 }
};
const json = (data, status = 200) => Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
const clean = (value, max = 160) => String(value || "").trim().slice(0, max);

export async function onRequestPost({ request, env }) {
  if (!env.DB) return json({ error: "La tienda todavía no está conectada a la base de datos." }, 503);
  if (!env.MERCADOPAGO_ACCESS_TOKEN) return json({ error: "El pago online todavía no está configurado." }, 503);

  let body;
  try { body = await request.json(); } catch { return json({ error: "Solicitud inválida." }, 400); }

  const customer = {
    name: clean(body.customer?.name, 100),
    email: clean(body.customer?.email, 128).toLowerCase(),
    phone: clean(body.customer?.phone, 30),
    department: clean(body.customer?.department, 80),
    locality: clean(body.customer?.locality, 100),
    address: clean(body.customer?.address, 180),
    notes: clean(body.customer?.notes, 300)
  };
  if (!customer.name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customer.email) || !customer.phone || !customer.department || !customer.locality) {
    return json({ error: "Completá nombre, email, teléfono, departamento y localidad." }, 400);
  }
  if (!Array.isArray(body.items) || body.items.length < 1 || body.items.length > 20) return json({ error: "El carrito no es válido." }, 400);

  const quantities = new Map();
  for (const item of body.items) {
    const id = clean(item?.id, 30);
    const quantity = Number(item?.quantity);
    if (!PRODUCTS[id] || !Number.isInteger(quantity) || quantity < 1 || quantity > 30) return json({ error: "Hay un producto o cantidad inválida en el carrito." }, 400);
    quantities.set(id, (quantities.get(id) || 0) + quantity);
  }
  const totalUnits = [...quantities.values()].reduce((sum, qty) => sum + qty, 0);
  if (totalUnits > 60) return json({ error: "El pedido supera el máximo permitido de 60 unidades." }, 400);

  const wholesale = totalUnits >= 5;
  const items = [...quantities.entries()].map(([id, quantity]) => {
    const p = PRODUCTS[id];
    return { id, title: p.name, quantity, unit_price: wholesale ? p.wholesale : p.retail };
  });
  const total = items.reduce((sum, item) => sum + item.unit_price * item.quantity, 0);
  const orderId = crypto.randomUUID();
  const externalReference = "UN-" + orderId.replaceAll("-", "").slice(0, 24);

  await env.DB.prepare(`INSERT INTO orders
    (id, external_reference, customer_name, customer_email, customer_phone, department, locality, address, notes, items_json, total_amount, currency, status, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'UYU', 'pending_payment', datetime('now'))`)
    .bind(orderId, externalReference, customer.name, customer.email, customer.phone, customer.department, customer.locality, customer.address, customer.notes, JSON.stringify(items), total).run();

  const origin = new URL(request.url).origin;
  const mpPayload = {
    type: "online",
    processing_mode: "manual",
    capture_mode: "automatic_async",
    total_amount: String(total),
    external_reference: externalReference,
    description: "Compra Uruguay Nutri",
    payer: { email: customer.email, first_name: customer.name.split(" ")[0] },
    items: items.map(item => ({ title: item.title, quantity: item.quantity, unit_price: String(item.unit_price), currency_id: "UYU", external_code: item.id })),
    config: { online: {
      success_url: origin + "/pedido.html?estado=exito&pedido=" + encodeURIComponent(orderId),
      failure_url: origin + "/pedido.html?estado=error&pedido=" + encodeURIComponent(orderId),
      pending_url: origin + "/pedido.html?estado=pendiente&pedido=" + encodeURIComponent(orderId)
    } }
  };

  let mpResponse, mpData;
  try {
    mpResponse = await fetch("https://api.mercadopago.com/v1/orders", {
      method: "POST",
      headers: {
        "Authorization": "Bearer " + env.MERCADOPAGO_ACCESS_TOKEN,
        "Content-Type": "application/json",
        "X-Idempotency-Key": orderId
      },
      body: JSON.stringify(mpPayload)
    });
    mpData = await mpResponse.json();
  } catch {
    await env.DB.prepare("UPDATE orders SET status='payment_setup_error' WHERE id=?").bind(orderId).run();
    return json({ error: "No pudimos conectar con Mercado Pago. Intentá nuevamente." }, 502);
  }

  if (!mpResponse.ok || !mpData.checkout_url || !mpData.id) {
    await env.DB.prepare("UPDATE orders SET status='payment_setup_error', mp_response=? WHERE id=?")
      .bind(JSON.stringify(mpData).slice(0, 4000), orderId).run();
    return json({ error: "Mercado Pago no pudo crear el pago. Revisá la configuración de la aplicación." }, 502);
  }

  await env.DB.prepare("UPDATE orders SET mp_order_id=?, status='awaiting_payment' WHERE id=?")
    .bind(mpData.id, orderId).run();
  return json({ checkoutUrl: mpData.checkout_url, orderId, total, currency: "UYU" }, 201);
}
