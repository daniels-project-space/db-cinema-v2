"use client";

import { createContext, useContext } from "react";

export const AdminSessionContext = createContext<{
  token: string;
  fetchIdentityToken: () => Promise<string | null>;
} | null>(null);

export function useAdminDocumentIdentity() {
  return useContext(AdminSessionContext)?.fetchIdentityToken;
}
