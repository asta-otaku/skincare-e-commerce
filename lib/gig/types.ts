/**
 * GIG Logistics API types. Field names are PascalCase to match the API exactly.
 * Verified against staging (dev-thirdpartynode.theagilitysystems.com) in Nov 2026.
 */

/** PickUpOptions enum — verified via price probe (pickup is cheaper than home). */
export const GigPickUpOption = {
  HomeDelivery: 0,
  TerminalPickup: 1,
} as const
export type GigPickUpOption = (typeof GigPickUpOption)[keyof typeof GigPickUpOption]

/** ShipmentType 1 = weight-based regular item (needs Weight + IsVolumetric). */
export const GigShipmentType = {
  SpecialPackage: 0, // requires SpecialPackageId
  WeightBased: 1, // requires Weight + IsVolumetric
} as const

export type GigLatLng = { Latitude: number; Longitude: number }

export type GigStation = {
  StationId: number
  StationName: string
  StationCode: string
  StateId: number
  StateName: string
  CountryId: number
  CountryName?: string
  SuperServiceCentreId?: number
  StationPickupPrice?: number
  IsPublic?: boolean
  IsDeleted?: boolean
  GiggoActive?: boolean
}

export type GigServiceCentre = {
  StationId: number
  StationName: string
  StationCode?: string
  StateId: number
  ServiceCentreId: number
  ServiceCentreName: string
  ServiceCentreCode?: string
  Latitude: number
  Longitude: number
  Address: string
}

export type GigPriceItem = {
  Quantity: number
  ShipmentType: number
  ItemName?: string
  Description?: string
  Value?: number
  Weight?: number
  IsVolumetric?: boolean
  SpecialPackageId?: number
  Length?: number
  Width?: number
  Height?: number
}

export type GigPriceV3Request = {
  SenderStationId?: number
  ReceiverStationId?: number
  SenderLocation: GigLatLng
  ReceiverLocation: GigLatLng
  SenderAddress?: string
  ReceiverAddress?: string
  PickUpOptions: number
  VehicleType?: number
  IsPriorityShipment?: boolean
  ShipmentItems: GigPriceItem[]
}

export type GigPriceV3Response = {
  GrandTotal: number
  DeliveryPrice?: number
  DeliveryOptionPrice?: number
  Vat?: number
  Discount?: number
  InsurancePrice?: number
  SurchargeFee?: number
}

/** Capture (booking) — verified field names from the schema; nested objects. */
export type GigCaptureRequest = {
  SenderDetails?: {
    SenderName: string
    SenderPhoneNumber: string
    SenderAddress: string
    InputtedSenderAddress: string
    SenderLocality: string
    SenderStationId?: number
    SenderLocation: GigLatLng & { FormattedAddress?: string; Name?: string; LGA?: string }
  }
  ReceiverDetails?: {
    ReceiverName: string
    ReceiverPhoneNumber: string
    ReceiverAddress: string
    InputtedReceiverAddress: string
    ReceiverStationId?: number
    DestinationServiceCenterId?: number
    ReceiverLocation: GigLatLng & { FormattedAddress?: string; Name?: string; LGA?: string }
  }
  ShipmentDetails?: {
    VehicleType: number
    IsPriorityShipment?: boolean
    IsCashOnDelivery?: boolean
    CashOnDeliveryAmount?: number
  }
  ShipmentItems: GigPriceItem[]
}

export type GigCaptureResponse = {
  Waybill: string
}

export type GigTrackingEvent = {
  Status: string
  DateTime?: string
  DateTimeUtc?: string
  ServiceCentreId?: number
  ScanStatusReason?: string
  ScanStatusComment?: string
  Location?: string
}

export type GigTrackingResult = {
  Waybill: string
  WaybillLabel?: string
  Amount?: number
  MobileShipmentTrackings: GigTrackingEvent[]
}
