import { NextResponse } from "next/server"
import { City } from "country-state-city"
import { getDeliverySettings } from "@/lib/delivery/settings-server"
import { normPlace } from "@/lib/delivery/rules"

/** The sentinel appended so a shopper whose town is missing isn't forced into free text. */
export const OTHER_CITY = "Other (not listed)"

/**
 * Cities of a state (?country=<ISO2>&state=<ISO2>, default NG). Static data, except Oyo:
 *
 * For Oyo (NG/OY) the response also carries `ibadanLgas`, the owner's editable Ibadan
 * LGA -> areas list (Admin → Delivery). Checkout shows an LGA dropdown, then an area
 * dropdown; `cities` then holds the rest of Oyo State (Ibadan removed) for the
 * "Elsewhere in Oyo State" choice. "Other (not listed)" is always last.
 *
 * Browser cache only (`private`): the live site's CDN (Netlify) leaves the query string out
 * of its cache key, so a shared copy gave every state Lagos's cities (Dec 2026).
 */
export async function GET(request: Request) {
  const sp = new URL(request.url).searchParams
  const country = (sp.get("country") || "NG").toUpperCase()
  const state = (sp.get("state") || "").toUpperCase()

  let names = City.getCitiesOfState(country, state).map(c => c.name)

  if (country === "NG" && state === "OY") {
    const { ibadanAreas } = await getDeliverySettings()
    const ibadan = new Set(["ibadan", ...ibadanAreas.map(e => normPlace(e.lga))])
    names = names.filter(n => !ibadan.has(normPlace(n))).sort((a, b) => a.localeCompare(b))
    names.push(OTHER_CITY)
    return NextResponse.json(
      { cities: names, ibadanLgas: ibadanAreas },
      // The LGA list is owner-editable: keep the browser copy short.
      { headers: { "Cache-Control": "private, max-age=60" } },
    )
  }

  names.sort((a, b) => a.localeCompare(b))
  names.push(OTHER_CITY)

  return NextResponse.json(
    { cities: names },
    { headers: { "Cache-Control": "private, max-age=86400" } },
  )
}
