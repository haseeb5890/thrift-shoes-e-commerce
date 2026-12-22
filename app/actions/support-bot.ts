"use server"

import { createHmac } from "node:crypto"
import { createClient } from "@/lib/supabase/server"

export type SupportBotIdentity = {
  userId: string
  email?: string
  signature: string
}

/**
 * Returns a signed identity for the VEChat support widget, or null for guests.
 * The signature is HMAC-SHA256("userId|email") keyed with VECHAT_IDENTITY_SECRET, so it can only be
 * produced here on the server — the secret must never be exposed to the browser.
 */
export async function getSupportBotIdentity(): Promise<SupportBotIdentity | null> {
  const secret = process.env.VECHAT_IDENTITY_SECRET
  if (!secret) return null

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return null

  return {
    userId: user.id,
    email: user.email ?? undefined,
    // VEChat verifies HMAC-SHA256 over "userId|email" (email empty when absent).
    signature: createHmac("sha256", secret).update(`${user.id}|${user.email ?? ""}`).digest("hex"),
  }
}
