"use client";

import { useQuery } from "convex/react";
import { api } from "@cvx/_generated/api";
import { rentalUsesTrafalgarMeetingPoint } from "../../../shared/pickupLocation";
import { AdminHandoverSummary, type HandoverBooking } from "./AdminHandoverSummary";

export function RentalFulfilmentDetails({ booking, token }: { booking: HandoverBooking; token: string }) {
  const settings = useQuery(api.settings.adminGet, rentalUsesTrafalgarMeetingPoint(booking) ? { token } : "skip");
  return <AdminHandoverSummary
    booking={booking}
    pickupAddress={settings?.authorized ? settings.pickupAddress : undefined}
    pickupInstructions={settings?.authorized ? settings.pickupInstructions : undefined}
  />;
}
