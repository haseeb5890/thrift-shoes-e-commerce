import { SupportBotClient } from "@/components/support-bot-client"

export function SupportBot() {
  const tenantKey = process.env.VECHAT_TENANT_KEY
  if (!tenantKey) return null

  const apiUrl = process.env.NEXT_PUBLIC_VECHAT_API_URL ?? "https://vechat.onrender.com"

  return <SupportBotClient tenantKey={tenantKey} apiUrl={apiUrl} />
}
