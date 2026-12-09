"use client";

import {
  Fragment,
  createContext,
  useContext,
  useEffect,
  useState,
  useCallback,
  useMemo,
  ReactNode,
} from "react";
import { useQuery, useAction, useMutation } from "convex/react";
import { api } from "@cvx/_generated/api";
import { LoyaltyCelebration } from "./LoyaltyCelebration";
import { useFreshVerification } from "./useFreshVerification";
import { PrivatePortraitOnboarding } from "./PrivatePortraitOnboarding";
import { PendingCheckoutPhoto } from "./PendingCheckoutPhoto";

type Me = {
  _id: string;
  email: string;
  name: string | null;
  phone: string | null;
  address: string | null;
  marketingEmails: boolean;
  favorites: string[];
  avatarUrl: string | null;
  hasUploadedAvatar?: boolean;
  canReuseCheckoutPhoto?: boolean;
  idVerified: boolean;
  verificationValidUntil: number | null;
  verificationReadyUntil: number | null;
  hasPassword: boolean;
  storeCredit: number | null;
  earnedCredit:number | null;refundCredit:number | null;creditBalanceStatus:"available" | "unavailable";referralCode:string|null;
  loyaltyLevel:number;loyaltyPercent:number;loyaltyCelebratedLevel:number;
  loyaltyHistoricalLevel:number;
  membershipTier: string | null;
  membershipActive: boolean;
  membershipAdminGranted?: boolean;
  membershipBillingTier?: string | null;
  membershipHasBillingSubscription?: boolean;
  membershipPerksPending: boolean;
  loyaltyEligible: boolean;
  loyaltyCompleted: number | null;
  loyaltyAdminAssigned?: boolean;
  loyaltyCelebrated: boolean;
  membershipStatus: string | null;
  membershipPaidThrough: number | null;
  membershipTrialEnd: number | null;
  membershipCancelAtPeriodEnd: boolean;
  membershipIntroUsed: boolean;
  freeAccessoryMonth: string | null;
  freeAccessoryUsed: number;
} | null;

type AccountCtx = {
  token: string | null;
  me: Me;
  loading: boolean;
  signUp: (email: string, password: string, name: string | undefined, next: "chat" | "review" | "verification" | undefined, bookingId: string | undefined, acceptance: AccountTermsAcceptance) => Promise<void>;
  signIn: (email: string, password: string) => Promise<void>;
  signInWithGoogle: (credential: string, acceptance?: AccountTermsAcceptance) => Promise<void>;
  signOut: () => Promise<void>;
  acceptSession: (token: string) => void;
  updateProfile: (patch: {
    name?: string;
    phone?: string;
    address?: string;
    marketingEmails?: boolean;
  }) => Promise<void>;
  toggleFavorite: (listingId: string) => Promise<void>;
};

export type AccountTermsAcceptance = { termsVersion: string; privacyNoticeVersion: string };

const Ctx = createContext<AccountCtx | null>(null);
const KEY = "dbc_acct";

export function AccountProvider({ children }: { children: ReactNode }) {
  const [{ token, sessionGeneration }, setSession] = useState<{ token: string | null; sessionGeneration: number }>({
    token: null,
    sessionGeneration: 0,
  });
  const setToken = useCallback((next: string | null) => {
    setSession(current => current.token === next ? current : {
      token: next,
      sessionGeneration: current.sessionGeneration + 1,
    });
  }, []);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    setToken(localStorage.getItem(KEY));
    setHydrated(true);
  }, [setToken]);

  const meRes = useQuery(api.accounts.me, token ? { token } : "skip");
  const verificationFresh=useFreshVerification(meRes?.verificationValidUntil);
  const me=useMemo(()=>meRes ? {...meRes,idVerified:meRes.idVerified&&verificationFresh} : null,[meRes,verificationFresh]);
  const signUpA = useAction(api.accounts.signUp);
  const signInA = useAction(api.accounts.signIn);
  const signInGoogleA = useAction(api.googleAuth.signInWithGoogle);
  const signOutM = useMutation(api.accounts.signOut);
  const updateM = useMutation(api.accounts.updateProfile);
  const favM = useMutation(api.accounts.toggleFavorite);
  const ensureReferral = useMutation(api.referrals.ensureMine);
  useEffect(()=>{if(token&&meRes?.email&&!meRes.referralCode)void ensureReferral({token}).catch(()=>{});},[token,meRes?.email,meRes?.referralCode,ensureReferral]);
  const acknowledgeLoyalty = useMutation(api.accounts.acknowledgeLoyalty);
  const claimFollowUpsM = useMutation(api.followUp.claimForAccount);
  const claimEmails = useMutation(api.emailInbox.claimForAccount);
  useEffect(() => { if (token && meRes?.email) void claimEmails({ token }).catch(() => {}); }, [token, meRes?.email, claimEmails]);
  useEffect(() => {
    // Email-link account creation completes after signup has returned. Claim
    // the renter's earlier Gaffer history only once ownership is authenticated.
    if (token && meRes?.email)
      void claimFollowUpsM({ token, email: meRes.email }).catch(() => {});
  }, [token, meRes?.email, claimFollowUpsM]);

  const persist = (t: string | null) => {
    setToken(t);
    if (t) localStorage.setItem(KEY, t);
    else localStorage.removeItem(KEY);
  };

  const signUp = useCallback(
    async (email: string, password: string, name: string | undefined, next: "chat" | "review" | "verification" | undefined, bookingId: string | undefined, acceptance: AccountTermsAcceptance) => {
      const { token } = await signUpA({ email, password, name, next, bookingId: bookingId as any, termsAndPrivacyAcknowledged: true, ...acceptance });
      if(!token)return;
      persist(token);
      // Someone who took a Gaffer call, got an email follow-up and only then
      // signed up is the same person — attach that history to the new account so
      // their chat continues the conversation rather than starting a blank one.
      try {
        await claimFollowUpsM({ token, email });
      } catch {
        /* continuity is a bonus, never a reason to fail a signup */
      }
    },
    [signUpA, claimFollowUpsM],
  );
  const signIn = useCallback(
    async (email: string, password: string) => {
      const { token } = await signInA({ email, password });
      persist(token);
    },
    [signInA],
  );
  const signInWithGoogle = useCallback(
    async (credential: string, acceptance?: AccountTermsAcceptance) => {
      const { token } = await signInGoogleA({ credential, ...(acceptance ? { termsAndPrivacyAcknowledged: true, ...acceptance } : {}) });
      persist(token);
    },
    [signInGoogleA],
  );
  const signOut = useCallback(async () => {
    window.dispatchEvent(new Event("dbc:chat-scope-changing"));
    if (token) await signOutM({ token });
    persist(null);
  }, [token, signOutM]);
  const updateProfile = useCallback(
    async (patch: any) => {
      if (token) await updateM({ token, ...patch });
    },
    [token, updateM],
  );
  const toggleFavorite = useCallback(
    async (listingId: string) => {
      if (token) await favM({ token, listingId });
    },
    [token, favM],
  );

  // invalid token (me === null) → clear it
  useEffect(() => {
    if (token && meRes === null) {
      window.dispatchEvent(new Event("dbc:chat-scope-changing"));
      persist(null);
    }
  }, [token, meRes]);

  return (
    <Ctx.Provider
      value={{
        token,
        me: me as Me,
        loading: !hydrated || (!!token && meRes === undefined),
        signUp,
        signIn,
        signInWithGoogle,
        signOut,
        acceptSession: persist,
        updateProfile,
        toggleFavorite,
      }}
    >
      {children}
      {token && meRes && <Fragment key={sessionGeneration}>
        <PendingCheckoutPhoto token={token} />
        <PrivatePortraitOnboarding token={token} />
      </Fragment>}
      {token && meRes?.loyaltyCompleted != null && meRes.loyaltyCompleted > 0 && !meRes.loyaltyCelebrated && <LoyaltyCelebration level={meRes.loyaltyCompleted} subscriptionActive={meRes.membershipActive} onAcknowledge={()=>acknowledgeLoyalty({token,level:meRes.loyaltyCompleted!})}/> }
    </Ctx.Provider>
  );
}

export function useAccount() {
  const c = useContext(Ctx);
  if (!c) throw new Error("useAccount must be used within AccountProvider");
  return c;
}
