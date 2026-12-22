import { NextResponse } from "next/server"
import { and, asc, eq, gt, ilike, or } from "drizzle-orm"
import { db } from "@/lib/db"
import { products } from "@/lib/db/schema"
import { CONDITIONS } from "@/lib/product-options"
import { formatPKR } from "@/lib/store-data"
import { likeEscape, requireSupportKey, siteUrl } from "@/lib/support-api"

/**
 * GET /api/support/products?q=nike&size=42&condition=Premium
 * In-stock product search for the support agent. `q` matches name, brand or colour; `size` and
 * `condition` (one of CONDITIONS, case-insensitive) are optional filters.
 */
export async function GET(request: Request) {
  const denied = requireSupportKey(request)
  if (denied) return denied

  const params = new URL(request.url).searchParams
  const q = (params.get("q") ?? "").trim().slice(0, 80)
  const size = (params.get("size") ?? "").trim().slice(0, 10)
  const conditionRaw = (params.get("condition") ?? "").trim().toLowerCase()
  const condition = CONDITIONS.find((c) => c.toLowerCase() === conditionRaw)
  if (conditionRaw && !condition) {
    return NextResponse.json({ error: `Unknown condition. Use one of: ${CONDITIONS.join(", ")}` }, { status: 400 })
  }
  if (!q && !size && !condition) {
    return NextResponse.json({ error: "Give q (name, brand or colour), size and/or condition" }, { status: 400 })
  }

  const filters = [eq(products.isActive, true), gt(products.stock, 0)]
  if (q) {
    const pattern = `%${likeEscape(q)}%`
    filters.push(or(ilike(products.name, pattern), ilike(products.brand, pattern), ilike(products.color, pattern))!)
  }
  if (size) filters.push(eq(products.size, size))
  if (condition) filters.push(eq(products.condition, condition))

  const rows = await db
    .select({
      name: products.name,
      brand: products.brand,
      size: products.size,
      condition: products.condition,
      color: products.color,
      price: products.price,
      compareAtPrice: products.compareAtPrice,
      slug: products.slug,
    })
    .from(products)
    .where(and(...filters))
    .orderBy(asc(products.price))
    .limit(8)

  return NextResponse.json({
    count: rows.length,
    note: rows.length ? "Each pair is one-of-one: only the listed size is available." : "No matching pairs in stock.",
    products: rows.map((p) => ({
      name: p.name,
      brand: p.brand,
      size: p.size,
      condition: p.condition,
      color: p.color,
      price: formatPKR(p.price),
      was: p.compareAtPrice && p.compareAtPrice > p.price ? formatPKR(p.compareAtPrice) : undefined,
      url: `${siteUrl()}/shop/${p.slug}`,
    })),
  })
}
