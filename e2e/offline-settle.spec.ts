import { test, expect } from "@playwright/test"
import type { SupabaseClient } from "@supabase/supabase-js"
import { fulfillPaidOrder, fulfilAction } from "../lib/supabase/orders"
import { settlePaid } from "../lib/offline-order-server"
import { UNSETTLED_RECORD_WAIT_MS, hasTrustedOfflineRecord, offlineRecordNotice } from "../lib/offline-order"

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

test.describe("the webhook's answer to fulfilling an order", () => {
  test("a failed call is retried; a stock shortfall and a refusal are final", async () => {
    const failed = await fulfillPaidOrder(fakeDb({ error: { message: "synthetic" } }, {}), "HAY-TEST-1")
    expect(fulfilAction(failed)).toBe("retry")
    // The database raises a stock shortfall as an error, but retrying cannot fix it.
    const shortfall = await fulfillPaidOrder(fakeDb({ error: { message: "Insufficient stock for Test Serum" } }, {}), "HAY-TEST-1")
    expect(fulfilAction(shortfall)).toBe("refused")
    const refused = await fulfillPaidOrder(fakeDb({ data: { ok: false, message: "Order not found" } }, {}), "HAY-TEST-1")
    expect(fulfilAction(refused)).toBe("refused")
    const paid = await fulfillPaidOrder(fakeDb({ data: { ok: true } }, {}), "HAY-TEST-1")
    expect(fulfilAction(paid)).toBe("done")
  })
})

test.describe("the paid-twice notice for the owner's payment record", () => {
  const now = Date.parse("2026-12-10T12:00:00.000Z")
  const at = (msAgo: number) => new Date(now - msAgo).toISOString()

  test("a settled record, or one on an order the owner created, is notified", () => {
    expect(offlineRecordNotice("checkout", { recordedAt: at(1_000), settledAt: at(500) }, now)).toBe("notify")
    expect(offlineRecordNotice("admin", { receivedAt: at(1_000) }, now)).toBe("notify")
  })

  test("an unsettled record is retried while it is fresh and notified once it is old", () => {
    expect(offlineRecordNotice("checkout", { recordedAt: at(60_000) }, now)).toBe("retry")
    expect(offlineRecordNotice("checkout", { recordedAt: at(UNSETTLED_RECORD_WAIT_MS + 1) }, now)).toBe("notify")
    expect(offlineRecordNotice("checkout", { recordedAt: "not a time" }, now)).toBe("notify")
  })

  test("no record, or an owner already told, is ignored", () => {
    expect(offlineRecordNotice("checkout", null, now)).toBe("ignore")
    expect(offlineRecordNotice("admin", undefined, now)).toBe("ignore")
    expect(offlineRecordNotice("checkout", { settledAt: at(500), doublePaidNotifiedAt: at(100) }, now)).toBe("ignore")
    expect(offlineRecordNotice("checkout", { recordedAt: at(60_000), doublePaidNotifiedAt: at(100) }, now)).toBe("ignore")
  })
})
