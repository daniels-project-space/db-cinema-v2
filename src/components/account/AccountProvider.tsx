"use client";

import type { AccountAccessSection } from "../../../shared/accountAccess";
import { ACCOUNT_SESSION_STORAGE_KEY as KEY } from "@/lib/accountSessionStorage";

import {
  Fragment,
  createContext,
  useContext,
  useEffect,
  useState,
  useCallback,
  useMemo,
  useRef,
  ReactNode,
} from "react";
import { useAction, useMutation } from "convex/react";
import { api } from "@cvx/_generated/api";
import { LoyaltyCelebration } from "./LoyaltyCelebration";
import { useFreshVerification } from "./useFreshVerification";
import { usePageVisible } from "@/lib/usePageVisible";
import { PrivatePortraitOnboarding } from "./PrivatePortraitOnboarding";
import { PendingCheckoutPhoto } from "./PendingCheckoutPhoto";
import { withActionDeadline } from "@/lib/withActionDeadline";
import { useOptionalConvexQuery } from "@/lib/useOptionalConvexQuery";
import { useChatReadTimeout } from "@/lib/useChatReadTimeout";

type Me = {
  _id: string;
  email: string;
  emailVerified: boolean;
  name: string | null;
  phone: string | null;
  address: string | null;
  marketingEmails: boolean;
  profileWriteRevision?: number;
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
  profileReadFailed: boolean;
  retryProfileRead: () => void;
  signUp: (email: string, password: string, name: string | undefined, next: AccountAccessSection | undefined, bookingId: string | undefined, acceptance: AccountTermsAcceptance) => Promise<void>;
  signIn: (email: string, password: string) => Promise<void>;
  signInWithGoogle: (credential: string, acceptance?: AccountTermsAcceptance) => Promise<boolean>;
  finishSignIn: <T extends { token: string }>(authenticate: () => Promise<T>, timeoutMessage: string, isCurrent?: () => boolean) => Promise<T | null>;
  signOut: () => Promise<boolean>;
  acceptSession: (token: string) => void;
  updateProfile: (patch: {
    name?: string;
    phone?: string;
    address?: string;
    marketingEmails?: boolean;
    expectedRevision?: number;
    expected?: { name: string; phone: string; address: string; marketingEmails: boolean };
  }) => Promise<void>;
  toggleFavorite: (listingId: string) => Promise<void>;
};

export type AccountTermsAcceptance = { termsVersion: string; privacyNoticeVersion: string };

const Ctx = createContext<AccountCtx | null>(null);

export function AccountProvider({ children }: { children: ReactNode }) {
  const sessionRevision = useRef(0);
  const signInAttempt = useRef(0);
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
    function syncSession(event: StorageEvent) {
      if (event.storageArea !== localStorage || (event.key !== KEY && event.key !== null)) return;
      sessionRevision.current += 1;
      window.dispatchEvent(new Event("dbc:chat-scope-changing"));
      setToken(localStorage.getItem(KEY));
    }

    window.addEventListener("storage", syncSession);
    setToken(localStorage.getItem(KEY));
    setHydrated(true);
    return () => window.removeEventListener("storage", syncSession);
  }, [setToken]);

  const [profileRetry, setProfileRetry] = useState<{ generation: number; count: number } | null>(null);
  const readAttempt = profileRetry?.generation === sessionGeneration ? profileRetry.count : 0;
  const pageVisible = usePageVisible();
  const { data: meQuery, failed: profileQueryFailed } = useOptionalConvexQuery(
    api.accounts.me, token && pageVisible ? { token, ...(readAttempt ? { readAttempt } : {}) } : "skip",
  );
  const [meSticky, setMeSticky] = useState<typeof meQuery>(undefined);
  useEffect(() => { setMeSticky(undefined); }, [token, sessionGeneration]);
  useEffect(() => { if (meQuery !== undefined) setMeSticky(meQuery); }, [meQuery]);
  const meRes = meQuery !== undefined ? meQuery : meSticky;
  const profileReadTimedOut = useChatReadTimeout(token && meRes === undefined && !profileQueryFailed
    ? `${sessionGeneration}:${readAttempt}` : null);
  const profileReadFailed = !!token && (profileQueryFailed || profileReadTimedOut);
  const retryProfileRead = useCallback(() => {
    if (!profileReadFailed) return;
    setProfileRetry(previous => ({ generation: sessionGeneration, count: previous?.generation === sessionGeneration ? previous.count + 1 : 1 }));
  }, [profileReadFailed, sessionGeneration]);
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
  const recoverContact = useMutation(api.accountClaims.recoverMyConfirmedRentalContact);
  const contactRecoverySession = useRef<number | null>(null);
  useEffect(() => {
    // Paid guest checkout data can populate the profile only after the renter
    // proves control of that email. Do not consume the once-per-session
    // recovery attempt before verification; email verification can complete
    // later in the same signed-in session.
    if (!token || !meRes || !meRes.emailVerified || (meRes.phone?.trim() && meRes.address?.trim()) || contactRecoverySession.current === sessionGeneration) return;
    contactRecoverySession.current = sessionGeneration;
    void recoverContact({ token }).catch(() => {});
  }, [token, meRes, meRes?.emailVerified, sessionGeneration, recoverContact]);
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

  const persist = useCallback((t: string | null) => {
    if (localStorage.getItem(KEY) !== t) {
      sessionRevision.current += 1;
      window.dispatchEvent(new Event("dbc:chat-scope-changing"));
    }
    setToken(t);
    if (t) localStorage.setItem(KEY, t);
    else localStorage.removeItem(KEY);
  }, [setToken]);

  const signUp = useCallback(
    async (email: string, password: string, name: string | undefined, next: AccountAccessSection | undefined, bookingId: string | undefined, acceptance: AccountTermsAcceptance) => {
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
    [signUpA, claimFollowUpsM, persist],
  );
  const finishSignIn = useCallback(
    async <T extends { token: string }>(authenticate: () => Promise<T>, timeoutMessage: string, isCurrent?: () => boolean) => {
      const request = ++signInAttempt.current;
      const revision = sessionRevision.current;
      const previousToken = localStorage.getItem(KEY);
      const result = await withActionDeadline(authenticate(), timeoutMessage);
      if (request !== signInAttempt.current || revision !== sessionRevision.current ||
          localStorage.getItem(KEY) !== previousToken || isCurrent?.() === false) return null;
      persist(result.token);
      return result;
    },
    [persist],
  );
  const signIn = useCallback(
    async (email: string, password: string) => {
      await finishSignIn(() => signInA({ email, password }), "Password sign-in didn’t respond.");
    },
    [signInA, finishSignIn],
  );
  const signInWithGoogle = useCallback(
    async (credential: string, acceptance?: AccountTermsAcceptance) => !!(await finishSignIn(
      () => signInGoogleA({ credential, ...(acceptance ? { termsAndPrivacyAcknowledged: true, ...acceptance } : {}) }),
      "Google sign-in didn’t respond.",
    )),
    [signInGoogleA, finishSignIn],
  );
  const signOut = useCallback(async () => {
    sessionRevision.current += 1;
    window.dispatchEvent(new Event("dbc:chat-scope-changing"));
    if (token) await signOutM({ token });
    if (localStorage.getItem(KEY) !== token) return false;
    persist(null);
    return true;
  }, [token, signOutM, persist]);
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
    if (token && meRes === null && localStorage.getItem(KEY) === token) persist(null);
  }, [token, meRes, persist]);

  return (
    <Ctx.Provider
      value={{
        token,
        me: me as Me,
        loading: !hydrated || (!!token && meRes === undefined),
        profileReadFailed,
        retryProfileRead,
        signUp,
        signIn,
        signInWithGoogle,
        finishSignIn,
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
