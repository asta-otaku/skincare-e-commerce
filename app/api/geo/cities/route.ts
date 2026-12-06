import { NextResponse } from "next/server"
import { City } from "country-state-city"
import { IBADAN_METRO_CITIES } from "@/lib/delivery/zones"

/** The sentinel appended so a shopper whose town is missing isn't forced into free text. */
export const OTHER_CITY = "Other (not listed)"

/**
 * Cities of a state (?country=<ISO2>&state=<ISO2>, default NG). Static data.
 * Oyo (NG/OY) is augmented with the Ibadan-metro LGAs (the base dataset lists only
 * "Ibadan"), so those map to the flat-rate zone. "Other (not listed)" is always last.
 */
export async function GET(request: Request) {
  const sp = new URL(request.url).searchParams
  const country = (sp.get("country") || "NG").toUpperCase()
  const state = (sp.get("state") || "").toUpperCase()

  let names = City.getCitiesOfState(country, state).map(c => c.name)
  if (country === "NG" && state === "OY") {
    names = Array.from(new Set([...names, ...IBADAN_METRO_CITIES]))
  }
  names.sort((a, b) => a.localeCompare(b))
  names.push(OTHER_CITY)

  return NextResponse.json(
    { cities: names },
    { headers: { "Cache-Control": "public, max-age=86400, s-maxage=86400" } },
  )
}
