import { test, expect } from "@playwright/test"
import { isPublicTerminal, pricingTerminal, rankTerminals, terminalPoint } from "../lib/gig/terminals"
import type { GigServiceCentre } from "../lib/gig/types"

/** Names and coordinates as on GIG's production list (17 Dec 2026). */
const centre = (ServiceCentreId: number, ServiceCentreName: string, Latitude: number, Longitude: number): GigServiceCentre => ({
  StationId: 4,
  StationName: "LAGOS",
  StateId: 24,
  ServiceCentreId,
  ServiceCentreName,
  Latitude,
  Longitude,
  Address: "",
})
const AIRTEL = centre(540, "AIRTEL BULK WAREHOUSE", 6.608, 3.369)
const IKEJA = centre(17, "IKEJA (9 Medical Road)", 6.594, 3.338)
const EPE = centre(385, "EPE (Animashaun Plaza near Petrocam fuel station)", 6.587, 3.97)
const YABA = centre(29, "YABA (TEJUOSHO SHOPPING COMPLEX)", 6.509, 3.37)
const NOWHERE = centre(579, "VEGAS MALL", 0, 0)

test("company sites and test records are not offered", () => {
  for (const name of ["HUAWEI-KANO", "AIRTEL BULK WAREHOUSE", "ASFAAR MOROCCO LAGOS", "BOSCH", "ROYAL JEWELRY", "ZZTTEST1-HUB"])
    expect(isPublicTerminal(centre(1, name, 6, 3)), name).toBe(false)
  for (const name of ["IKEJA (9 Medical Road)", "KANO (1 Bompai Road)", "TOTAL ENERGIES EC1", "ECOBUS AJAH", "PHC WOJI"])
    expect(isPublicTerminal(centre(1, name, 6, 3)), name).toBe(true)
})

test("terminals in the shopper's town come first, then nearest; unknown locations last", () => {
  const names = (city: string, at: { Latitude: number; Longitude: number } | null) =>
    rankTerminals([NOWHERE, EPE, YABA, IKEJA], city, at).map(c => c.ServiceCentreId)
  expect(names("Ikeja", { Latitude: 6.596, Longitude: 3.343 })).toEqual([17, 29, 385, 579])
  // The name wins even when the coordinates point elsewhere.
  expect(names("Epe", { Latitude: 6.5, Longitude: 3.37 })).toEqual([385, 29, 17, 579])
  // A street name in brackets is not the town.
  const onitsha = centre(61, "ONITSHA ( NO 2 AWKA ROAD, BY DMGS JUNCTION)", 6.153, 6.83)
  const awka = centre(38, "AWKA", 6.224, 7.068)
  expect(rankTerminals([onitsha, awka], "Awka", null)[0]).toBe(awka)
})

test("a station is priced to a public terminal with a usable location", () => {
  expect(terminalPoint(centre(6, "MARARABA", -5.367, -49.123))).toBeNull()
  expect(pricingTerminal([AIRTEL, NOWHERE, IKEJA])).toBe(IKEJA)
  expect(pricingTerminal([AIRTEL])).toBe(AIRTEL)
})

test("state and city lookups differ per state and are never stored by a shared cache", async ({ request }) => {
  const cities = async (state: string) => {
    const res = await request.get(`/api/geo/cities?country=NG&state=${state}`)
    expect(res.headers()["cache-control"]).toMatch(/^private/)
    expect(res.headers()["cache-control"]).not.toContain("s-maxage")
    return res.json()
  }
  expect((await cities("LA")).cities).toContain("Badagry")
  const kano = await cities("KN")
  expect(kano.cities).toContain("Kano")
  expect(kano.cities).not.toContain("Badagry")
  expect((await cities("OY")).ibadanLgas.length).toBeGreaterThan(0)
  const states = await request.get("/api/geo/states?country=NG")
  expect(states.headers()["cache-control"]).toMatch(/^private/)
})
