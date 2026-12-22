import { createHash, timingSafeEqual } from "node:crypto"
import { NextResponse } from "next/server"

/**
 * Shared bits for the /api/support/* endpoints, which are called server-to-server by the VEChat
 * support agent (never by the browser). Every request must carry the X-Support-Key header set to
 * SUPPORT_API_KEY; responses only ever include what the agent needs to answer a customer — no
 * addresses, emails, phone numbers or payment details.
 */
export function requireSupportKey(request: Request): NextResponse | null {
  const expected = process.env.SUPPORT_API_KEY
  if (!expected) return NextResponse.json({ error: "Support API is not configured" }, { status: 503 })
  const given = request.headers.get("x-support-key") ?? ""
  // Hash both sides so the comparison is constant-time regardless of length.
  const a = createHash("sha256").update(given).digest()
  const b = createHash("sha256").update(expected).digest()
  if (!timingSafeEqual(a, b)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  return null
}

/** "+92 300-1234567", "923001234567" and "03001234567" all become "03001234567". */
export function normalizePhone(raw: string): string {
  const digits = raw.replace(/\D/g, "")
  if (digits.startsWith("92") && digits.length === 12) return `0${digits.slice(2)}`
  if (digits.length === 10 && digits.startsWith("3")) return `0${digits}`
  return digits
}

/** Escapes LIKE wildcards so customer text is matched literally. */
export const likeEscape = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`)

export const siteUrl = () => (process.env.NEXT_PUBLIC_SITE_URL ?? "https://primesoles.pk").replace(/\/$/, "")
