import { test, expect } from "@playwright/test"
import type { SupabaseClient } from "@supabase/supabase-js"
import { fulfillPaidOrder } from "../lib/supabase/orders"
import { settlePaid } from "../lib/offline-order-server"
import { hasTrustedOfflineRecord } from "../lib/offline-order"

/** Settling an order paid outside the website, no browser. Synthetic data only. */

function fakeDb(rpcAnswer: { data?: unknown; error?: { message: string } | null }, read: { data?: unknown; error?: { message: string } | null }) {
  return {
    rpc: async () => ({ data: rpcAnswer.data ?? null, error: rpcAnswer.error ?? null }),
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: read.data ?? null, error: read.error ?? null }) }) }) }),
  } as unknown as SupabaseClient
}

test.describe("fulfillPaidOrder", () => {
  test("a failed call is transient; a refusal the database returns is not", async () => {
    const failed = await fulfillPaidOrder(fakeDb({ error: { message: "synthetic" } }, {}), "HAY-TEST-1")
    expect(failed).toEqual({ ok: false, message: "synthetic", transient: true })
    const refused = await fulfillPaidOrder(fakeDb({ data: { ok: false, message: "Order not found" } }, {}), "HAY-TEST-1")
    expect(refused.ok).toBe(false)
    expect(refused.transient).toBeUndefined()
    expect((await fulfillPaidOrder(fakeDb({ data: { ok: true } }, {}), "HAY-TEST-1")).ok).toBe(true)
  })
})

test.describe("settlePaid", () => {
  const failing = { error: { message: "synthetic" } }

  test("an error on the call with the order paid is recovered", async () => {
    const result = await settlePaid(fakeDb(failing, { data: { payment_status: "paid" } }), "HAY-TEST-1")
    expect(result).toEqual({ ok: true, recovered: true })
  })

  test("an error on the call with the order unpaid is a failure", async () => {
    const result = await settlePaid(fakeDb(failing, { data: { payment_status: "unpaid" } }), "HAY-TEST-1")
    expect(result).toMatchObject({ ok: false })
    expect(result).not.toHaveProperty("unknown")
  })

  test("an error on the re-read is unknown, not unpaid", async () => {
    const result = await settlePaid(fakeDb(failing, { error: { message: "synthetic read" } }), "HAY-TEST-1")
    expect(result).toMatchObject({ ok: false, unknown: true })
  })
})

test("an owner's payment record counts on a checkout order only once it is settled", () => {
  expect(hasTrustedOfflineRecord("admin", { receivedAt: "2026-12-01T10:00:00.000Z" })).toBe(true)
  expect(hasTrustedOfflineRecord("checkout", { recordedAt: "2026-12-01T10:00:00.000Z" })).toBe(false)
  expect(hasTrustedOfflineRecord("checkout", { recordedAt: "2026-12-01T10:00:00.000Z", settledAt: "2026-12-01T10:00:01.000Z" })).toBe(true)
  expect(hasTrustedOfflineRecord("checkout", null)).toBe(false)
  expect(hasTrustedOfflineRecord(undefined, undefined)).toBe(false)
})
