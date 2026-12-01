"use client"

import { useEffect } from "react"
import Script from "next/script"
import { createClient } from "@/lib/supabase/client"
import { getSupportBotIdentity } from "@/app/actions/support-bot"

const TENANT_KEY = process.env.NEXT_PUBLIC_VECHAT_TENANT_KEY
const API_URL = process.env.NEXT_PUBLIC_VECHAT_API_URL ?? "https://vechat.onrender.com"

type SupportBotApi = {
  q?: unknown[][]
  identify: (identity: { userId: string; email?: string; metadata?: Record<string, unknown>; signature: string }) => void
  open: () => void
  close: () => void
  reset: () => void
}

declare global {
  interface Window {
    SupportBot?: SupportBotApi
  }
}

// Queue stub: lets us call SupportBot.* before widget.js has loaded; the widget drains `q` on boot.
function ensureStub(): SupportBotApi {
  const w = window as Window
  const bot = (w.SupportBot ??= { q: [] } as unknown as SupportBotApi)
  for (const m of ["identify", "open", "close", "reset"] as const) {
    bot[m] ??= ((...args: unknown[]) => bot.q!.push([m, ...args])) as never
  }
  return bot
}

export function SupportBot() {
  useEffect(() => {
    if (!TENANT_KEY) return
    ensureStub()

    const supabase = createClient()
    let identifiedAs: string | null = null

    async function syncIdentity(userId: string | null) {
      if (userId === identifiedAs) return
      if (!userId) {
        if (identifiedAs) window.SupportBot?.reset()
        identifiedAs = null
        return
      }
      const identity = await getSupportBotIdentity().catch(() => null)
      if (!identity) return
      identifiedAs = identity.userId
      window.SupportBot?.identify(identity)
    }

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      // Defer out of the auth callback (Supabase warns against awaiting other calls inside it).
      setTimeout(() => void syncIdentity(session?.user.id ?? null), 0)
    })
    return () => subscription.unsubscribe()
  }, [])

  if (!TENANT_KEY) return null

  return (
    <Script
      id="vechat-widget"
      src="https://ve-chat-two.vercel.app/widget.js"
      strategy="lazyOnload"
      data-tenant-key={TENANT_KEY}
      data-api-url={API_URL}
    />
  )
}
