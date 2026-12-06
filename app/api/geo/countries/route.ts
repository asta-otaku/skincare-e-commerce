import { NextResponse } from "next/server"
import { Country } from "country-state-city"

/** All countries (ISO code + name) for the checkout country dropdown. Static data. */
export async function GET() {
  const countries = Country.getAllCountries().map(c => ({ code: c.isoCode, name: c.name }))
  return NextResponse.json(
    { countries },
    { headers: { "Cache-Control": "public, max-age=86400, s-maxage=86400" } },
  )
}
