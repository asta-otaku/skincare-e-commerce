import { NextResponse } from "next/server"
import { State } from "country-state-city"

/**
 * States/provinces of a country (?country=<ISO2>, default NG). Static data. Browser cache
 * only, for the reason given in ../cities/route.ts.
 */
export async function GET(request: Request) {
  const country = (new URL(request.url).searchParams.get("country") || "NG").toUpperCase()
  const states = State.getStatesOfCountry(country).map(s => ({ code: s.isoCode, name: s.name }))
  return NextResponse.json(
    { states },
    { headers: { "Cache-Control": "private, max-age=86400" } },
  )
}
