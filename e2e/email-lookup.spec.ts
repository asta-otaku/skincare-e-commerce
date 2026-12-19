import { test, expect } from "@playwright/test"
import { emailLikePattern } from "../lib/offline-order"

/** The pattern behind the customer lookup by email (`ilike`): pure, no network. */
test("an ordinary email is matched as written, in any capitalisation", () => {
  expect(emailLikePattern("Ada.Test@Example.test")).toBe("Ada.Test@Example.test")
  expect(emailLikePattern("  ada@example.test  ")).toBe("ada@example.test")
})

test("percent, underscore and backslash are escaped so they match themselves", () => {
  expect(emailLikePattern("a_b%c@example.test")).toBe("a\\_b\\%c@example.test")
  expect(emailLikePattern("a\\b@example.test")).toBe("a\\\\b@example.test")
})

test("an email with a star, or an empty one, matches nothing", () => {
  expect(emailLikePattern("*@example.test")).toBeNull()
  expect(emailLikePattern("a*b@example.test")).toBeNull()
  expect(emailLikePattern("   ")).toBeNull()
})
