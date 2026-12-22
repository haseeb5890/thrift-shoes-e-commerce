import { NextResponse } from "next/server"
import { desc, eq, inArray } from "drizzle-orm"
import { db } from "@/lib/db"
import { orderItems, orders, profiles } from "@/lib/db/schema"
import { formatPKR, getCourierTrackingUrl, getDeliveryWindow } from "@/lib/store-data"
import { normalizePhone, requireSupportKey } from "@/lib/support-api"

/**
 * GET /api/support/orders — a customer's order status for the support agent. Two ways in:
 *
 * - Guest:      ?order_number=RLP-1234567&phone=03001234567
 *               The phone must match the one used at checkout, so an order number alone reveals nothing.
 * - Logged in:  ?user_id=<Supabase auth user id>[&order_number=…]
 *               user_id comes from the VEChat widget's signed identity (getSupportBotIdentity), never
 *               from the customer's own words. Without order_number it returns their 5 latest orders.
 *
 * A wrong phone and a missing order give the same 404, so the endpoint can't be used to probe order numbers.
 */
export async function GET(request: Request) {
  const denied = requireSupportKey(request)
  if (denied) return denied

  const params = new URL(request.url).searchParams
  const orderNumber = (params.get("order_number") ?? "").trim().toUpperCase()
  const phone = normalizePhone(params.get("phone") ?? "")
  const authUserId = (params.get("user_id") ?? "").trim()

  let found: (typeof orders.$inferSelect)[] = []

  if (authUserId) {
    const [profile] = await db.select({ id: profiles.id }).from(profiles).where(eq(profiles.authUserId, authUserId))
    if (profile) {
      const mine = await db.select().from(orders).where(eq(orders.userId, profile.id)).orderBy(desc(orders.createdAt)).limit(orderNumber ? 50 : 5)
      found = orderNumber ? mine.filter((o) => o.orderNumber === orderNumber) : mine
    }
  } else {
    if (!orderNumber || !phone) {
      return NextResponse.json({ error: "Ask the customer for their order number (e.g. RLP-1234567) and the phone number used at checkout" }, { status: 400 })
    }
    const [order] = await db.select().from(orders).where(eq(orders.orderNumber, orderNumber))
    if (order && normalizePhone(order.phone) === phone) found = [order]
  }

  if (!found.length) {
    return NextResponse.json({ error: "No matching order. Check the order number and phone number." }, { status: 404 })
  }

  const items = await db
    .select({ orderId: orderItems.orderId, name: orderItems.productName, size: orderItems.size, quantity: orderItems.quantity })
    .from(orderItems)
    .where(inArray(orderItems.orderId, found.map((o) => o.id)))

  return NextResponse.json({
    orders: found.map((o) => ({
      order_number: o.orderNumber,
      status: o.status,
      payment_status: o.paymentStatus,
      payment_method: o.paymentMethod,
      placed_at: o.createdAt,
      total: formatPKR(o.total),
      items: items.filter((i) => i.orderId === o.id).map(({ name, size, quantity }) => ({ name, size, quantity })),
      estimated_delivery: o.status === "delivered" || o.status === "cancelled" ? undefined : getDeliveryWindow(new Date(o.createdAt)),
      tracking: o.trackingNumber ? { courier: "Leopards", number: o.trackingNumber, url: getCourierTrackingUrl(o.trackingNumber) } : undefined,
    })),
  })
}
