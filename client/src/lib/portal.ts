// §28 — the supplier portal's address: /supplier-portal/<token>, opened without an account (App.tsx).
import { PORTAL_PATH } from '@qc/shared/suppliers'

/** The token of a supplier portal's address, or null for any other. */
export function portalToken(pathname: string): string | null {
  const m = new RegExp(`^${PORTAL_PATH}/([A-Za-z0-9_-]{10,100})/?$`).exec(pathname)
  return m ? m[1] : null
}
