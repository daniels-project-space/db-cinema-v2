/** Returning signed-in renters: fill blank checkout contact fields from the
 * saved profile without overwriting anything already typed or restored. */
export type RenterContactFields = { email: string; name: string; phone: string; billingAddress: string; address: string };
type Partial_ = { [K in keyof RenterContactFields]?: string | null };
type Profile = { email?: string | null; name?: string | null; phone?: string | null; address?: string | null } | null | undefined;

const filled = (value: string | null | undefined) => typeof value === "string" && value.trim() ? value : undefined;

export function returningRenterPrefill(current: Partial_ | null | undefined, profile: Profile): RenterContactFields {
  const c = current ?? {};
  return {
    email: filled(c.email) ?? filled(profile?.email) ?? "",
    name: filled(c.name) ?? filled(profile?.name) ?? "",
    phone: filled(c.phone) ?? filled(profile?.phone) ?? "",
    billingAddress: filled(c.billingAddress) ?? filled(profile?.address) ?? "",
    address: filled(c.address) ?? filled(profile?.address) ?? "",
  };
}
