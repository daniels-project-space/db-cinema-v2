"use client";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useAction, useMutation, useQuery } from "convex/react";
import { api } from "@cvx/_generated/api";
import { useAccount } from "@/components/account/AccountProvider";
import { FILM_FUND_CHALLENGE_CRITERIA, challengeApplicationErrors } from "../../../shared/filmFundChallenge";
import { ChallengeShowcase } from "./ChallengeShowcase";

const IG = "https://www.instagram.com/dbcinemarentalslondon/";

export function FilmFundChallengeSection() {
  const { token } = useAccount();
  const eligibility = useQuery(api.filmFundChallenge.eligibility, token ? { token } : {});
  const mine = useQuery(api.filmFundChallenge.mine, token ? { token } : "skip");
  const uploadUrl = useMutation(api.filmFundChallenge.uploadUrl);
  const saveApplication = useMutation(api.filmFundChallenge.saveApplication);
  const submit = useMutation(api.filmFundChallenge.submit);
  const checkStudentId = useAction(api.filmFundChallengeChecks.checkStudentId);
  const checkInstagram = useAction(api.filmFundChallengeChecks.checkInstagram);
  const startCheckout = useAction(api.filmFundChallengePayments.startCheckout);
  const finalize = useAction(api.filmFundChallengePayments.finalize);

  const [criteria, setCriteria] = useState<string[]>([]);
  const [student, setStudent] = useState(false);
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [projectTitle, setProjectTitle] = useState("");
  const [logline, setLogline] = useState("");
  const [synopsis, setSynopsis] = useState("");
  const [roleCredits, setRoleCredits] = useState("");
  const [portfolioUrl, setPortfolioUrl] = useState("");
  const [instagramHandle, setInstagramHandle] = useState("");
  const [instagramProofUrl, setInstagramProofUrl] = useState("");
  const [profileImageId, setProfileImageId] = useState<string>();
  const [profilePreview, setProfilePreview] = useState<string>();
  const [studentIdImageId, setStudentIdImageId] = useState<string>();
  const [instagramProofImageId, setInstagramProofImageId] = useState<string>();
  const [rulesAccepted, setRulesAccepted] = useState(false);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (!mine || loaded) return;
    setLoaded(true);
    setFullName(mine.fullName ?? "");
    setEmail(mine.email ?? "");
    setProjectTitle(mine.projectTitle ?? "");
    setLogline(mine.logline ?? "");
    setSynopsis(mine.synopsis ?? "");
    setCriteria(mine.criteria ?? []);
    setRoleCredits(mine.roleCredits ?? "");
    setPortfolioUrl(mine.portfolioUrl ?? "");
    setInstagramHandle(mine.instagramHandle ?? "");
    setInstagramProofUrl(mine.instagramProofUrl ?? "");
    setProfileImageId(mine.profileImageId);
    setProfilePreview(mine.profileImageUrl ?? undefined);
    setStudent(!!mine.student);
    setStudentIdImageId(mine.studentIdImageId);
    setInstagramProofImageId(mine.instagramProofImageId);
    setRulesAccepted(!!mine.rulesAccepted);
  }, [mine, loaded]);

  useEffect(() => {
    const session = new URLSearchParams(window.location.search).get("challenge_session");
    if (!session) return;
    finalize({ sessionId: session }).then((r) => setMessage(r.paid ? "Ticket payment confirmed." : "Ticket payment is not complete yet.")).catch((e) => setMessage(e.message));
  }, [finalize]);

  const errors = useMemo(() => challengeApplicationErrors({
    fullName, email, projectTitle, logline, synopsis, criteria, roleCredits, portfolioUrl,
    instagramHandle, instagramProofUrl, instagramProofImageId, profileImageId, rulesAccepted,
  }), [fullName, email, projectTitle, logline, synopsis, criteria, roleCredits, portfolioUrl, instagramHandle, instagramProofUrl, instagramProofImageId, profileImageId, rulesAccepted]);

  async function upload(file: File) {
    if (!token) throw Error("Sign in to upload files.");
    const url = await uploadUrl({ token });
    const response = await fetch(url, { method: "POST", headers: { "Content-Type": file.type }, body: file });
    if (!response.ok) throw Error("Upload failed.");
    const { storageId } = await response.json();
    return storageId as string;
  }

  async function onProfile(file?: File) {
    if (!file) return;
    setBusy(true); setMessage("");
    try { const id = await upload(file); setProfileImageId(id); setProfilePreview(URL.createObjectURL(file)); }
    catch (e: any) { setMessage(e.message); }
    finally { setBusy(false); }
  }

  async function persist() {
    if (!token) throw Error("Sign in to save your application.");
    if (!profileImageId) throw Error("Upload a profile photo.");
    return await saveApplication({
      token, fullName, email, projectTitle, logline, synopsis, criteria, roleCredits, portfolioUrl,
      instagramHandle, instagramProofUrl: instagramProofUrl || undefined,
      instagramProofImageId: instagramProofImageId as any, profileImageId: profileImageId as any,
      rulesAccepted, student, studentIdImageId: studentIdImageId as any,
    });
  }

  const open = eligibility?.submissionsOpen;
  const signedIn = !!token && eligibility?.signedIn;
  const eligible = !!eligibility?.eligible;
  const locked = !!mine?.submittedAt;

  return (
    <section id="challenge" className="fund-section" aria-labelledby="challenge-title">
      <div className="fund-section-heading">
        <div>
          <p className="fund-eyebrow"><span className="fund-status-dot" /> Film Fund Challenge <span className="fund-status">{open ? "Submissions open" : "Closed"}</span></p>
          <h2 id="challenge-title" className="fund-section-title">Film Fund Challenge<br /><em>is live and open.</em></h2>
        </div>
        <p>Open to active subscribers and renters who have rented at least once. Choose the £8 student ticket only with a valid Student ID.</p>
      </div>

      <div className="mt-8 grid gap-6 lg:grid-cols-2">
        <div className="rounded-3xl border border-white/10 bg-white/[.02] p-5">
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-lg text-white">Submission criteria</h3>
            <button type="button" className="rounded-full border border-white/15 px-3 py-1 text-xs text-white/70" onClick={() => setCriteria(FILM_FUND_CHALLENGE_CRITERIA.map((c) => c.id))}>Select all</button>
          </div>
          <ul className="mt-4 space-y-2">
            {FILM_FUND_CHALLENGE_CRITERIA.map((c) => (
              <li key={c.id}>
                <label className="flex gap-2 text-sm text-white/75">
                  <input type="checkbox" checked={criteria.includes(c.id)} onChange={(e) => setCriteria(e.target.checked ? [...criteria, c.id] : criteria.filter((id) => id !== c.id))} />
                  <span>{c.label}</span>
                </label>
              </li>
            ))}
          </ul>
        </div>
        <div className="rounded-3xl border border-white/10 bg-white/[.02] p-5">
          <h3 className="text-lg text-white">Submission timeline</h3>
          <ol className="mt-4 space-y-3">
            {(eligibility?.timeline ?? []).map((t: any, i: number) => (
              <li key={t.stage} className="text-sm text-white/75"><span className="text-accent-200">0{i + 1}</span> <strong className="text-white">{t.stage}</strong><p className="text-white/55">{t.detail}</p></li>
            ))}
          </ol>
        </div>
      </div>

      <div className="mt-6 rounded-3xl border border-white/10 bg-white/[.02] p-5 sm:p-8">
        <h3 className="text-lg text-white">Challenge onboarding</h3>
        {!signedIn && <p className="mt-3 text-sm text-white/60">Sign in to check eligibility and start your application. <Link href="/account" className="text-accent-300 underline">Sign in</Link></p>}
        {signedIn && !eligible && <p className="mt-3 text-sm text-amber-100/80">Film Fund Challenge entry needs an active subscription or at least one rental. <Link href="/membership" className="underline">View membership</Link> · <Link href="/gear" className="underline">Rent gear</Link></p>}
        {signedIn && eligible && <p className="mt-3 text-sm text-emerald-100/80">Eligible as {eligibility?.eligibilityBasis === "subscriber" ? "an active subscriber" : "a renter"}.</p>}

        <div className="mt-5 grid gap-3 sm:grid-cols-2">
          <label className="text-xs text-white/60">Full name<input className="mt-1 w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-sm text-white" value={fullName} onChange={(e) => setFullName(e.target.value)} disabled={locked} /></label>
          <label className="text-xs text-white/60">Email<input className="mt-1 w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-sm text-white" value={email} onChange={(e) => setEmail(e.target.value)} disabled={locked} /></label>
          <label className="text-xs text-white/60">Project title<input className="mt-1 w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-sm text-white" value={projectTitle} onChange={(e) => setProjectTitle(e.target.value)} disabled={locked} /></label>
          <label className="text-xs text-white/60">Portfolio or reel link<input className="mt-1 w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-sm text-white" value={portfolioUrl} onChange={(e) => setPortfolioUrl(e.target.value)} disabled={locked} /></label>
        </div>
        <label className="mt-3 block text-xs text-white/60">Logline<textarea className="mt-1 w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-sm text-white" value={logline} onChange={(e) => setLogline(e.target.value)} disabled={locked} /></label>
        <label className="mt-3 block text-xs text-white/60">Synopsis<textarea className="mt-1 min-h-28 w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-sm text-white" value={synopsis} onChange={(e) => setSynopsis(e.target.value)} disabled={locked} /></label>
        <label className="mt-3 block text-xs text-white/60">Crew roles and credits<input className="mt-1 w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-sm text-white" value={roleCredits} onChange={(e) => setRoleCredits(e.target.value)} disabled={locked} /></label>

        <div className="mt-4">
          <p className="text-xs text-white/60">Profile photo (required)</p>
          <input type="file" accept="image/jpeg,image/png,image/webp" disabled={locked || !token} onChange={(e) => void onProfile(e.target.files?.[0])} />
          {profilePreview && <img src={profilePreview} alt="Profile preview" className="mt-2 h-20 w-20 rounded-full object-cover" />}
        </div>

        <div className="mt-5 rounded-2xl border border-white/10 p-4">
          <h4 className="text-sm text-white">Entry ticket</h4>
          {eligibility?.subscriptionIncludesTicket ? <p className="mt-2 text-sm text-emerald-100/80">Included with your subscription · £0</p> : (
            <div className="mt-2 flex flex-wrap gap-3 text-sm text-white/75">
              <span>Standard £{((eligibility?.standardPence ?? 3000) / 100).toFixed(0)}</span>
              <label className="flex items-center gap-2"><input type="checkbox" checked={student} onChange={(e) => setStudent(e.target.checked)} disabled={locked} /> £8 student ticket</label>
            </div>
          )}
          {student && !eligibility?.subscriptionIncludesTicket && (
            <div className="mt-3">
              <p className="text-xs text-white/55">Upload your Student ID now. We check it with AI against your account name. Didit identity verification is required later to qualify.</p>
              <input type="file" accept="image/jpeg,image/png,image/webp" disabled={locked || !token} onChange={async (e) => {
                const file = e.target.files?.[0]; if (!file) return;
                setBusy(true);
                try { setStudentIdImageId(await upload(file)); setMessage("Student ID uploaded. Save, then run the Student ID check."); }
                catch (err: any) { setMessage(err.message); }
                finally { setBusy(false); }
              }} />
              {mine?.studentIdCheck && <p className="mt-2 text-xs text-white/70">Student ID: {mine.studentIdCheck.verdict}. Didit: {mine.diditNameMatchStatus ?? "pending"}{mine.diditNameMatchStatus === "pending_didit_verification" ? " — Didit identity verification is required to qualify." : ""}</p>}
              <button type="button" className="mt-2 rounded-full border border-white/15 px-3 py-1 text-xs text-white" disabled={!mine?._id || busy} onClick={async () => {
                if (!token || !mine?._id) return;
                setBusy(true);
                try { const r = await checkStudentId({ token, applicationId: mine._id }); setMessage(`Student ID check: ${r.verdict}. ${r.details ?? ""}`); }
                catch (err: any) { setMessage(err.message); }
                finally { setBusy(false); }
              }}>Check Student ID</button>
            </div>
          )}
          <button type="button" className="btn-primary mt-3 px-4 py-2 text-sm disabled:opacity-40" disabled={!signedIn || !eligible || busy || locked || mine?.ticketStatus === "paid" || mine?.ticketStatus === "covered"} onClick={async () => {
            setBusy(true); setMessage("");
            try {
              const id = await persist();
              const r = await startCheckout({ token: token!, applicationId: id });
              if (r.included) setMessage("Entry is included with your subscription.");
              else if (r.paid) setMessage("Ticket already paid.");
              else if (r.url) window.location.assign(r.url);
            } catch (err: any) { setMessage(err.message); }
            finally { setBusy(false); }
          }}>{mine?.ticketStatus === "paid" || mine?.ticketStatus === "covered" ? "Ticket confirmed" : "Pay ticket"}</button>
          {mine && <p className="mt-2 text-xs text-white/50">Ticket status: {mine.ticketStatus} · {mine.ticketType}</p>}
        </div>

        <div className="mt-5 rounded-2xl border border-white/10 p-4">
          <h4 className="text-sm text-white">Instagram</h4>
          <p className="mt-1 text-xs text-white/55">Add your handle and proof that you reposted or shared the challenge post, tagged @dbcinemarentals, and liked and followed <a className="underline" href={IG} target="_blank" rel="noreferrer">instagram.com/dbcinemarentalslondon</a>.</p>
          <input className="mt-2 w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-sm text-white" placeholder="@yourhandle" value={instagramHandle} onChange={(e) => setInstagramHandle(e.target.value)} disabled={locked} />
          <input className="mt-2 w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-sm text-white" placeholder="https://www.instagram.com/p/..." value={instagramProofUrl} onChange={(e) => setInstagramProofUrl(e.target.value)} disabled={locked} />
          <input className="mt-2" type="file" accept="image/jpeg,image/png,image/webp" disabled={locked || !token} onChange={async (e) => {
            const file = e.target.files?.[0]; if (!file) return;
            setBusy(true);
            try { setInstagramProofImageId(await upload(file)); setMessage("Instagram screenshot uploaded."); }
            catch (err: any) { setMessage(err.message); }
            finally { setBusy(false); }
          }} />
          {mine?.instagramCheck && <p className="mt-2 text-xs text-white/70">Instagram check: {mine.instagramCheck.verdict}. {mine.instagramCheck.details}</p>}
          <button type="button" className="mt-2 rounded-full border border-white/15 px-3 py-1 text-xs text-white" disabled={!mine?._id || busy} onClick={async () => {
            if (!token || !mine?._id) return;
            setBusy(true);
            try { const r = await checkInstagram({ token, applicationId: mine._id }); setMessage(`Instagram check: ${r.verdict}. ${r.details}`); }
            catch (err: any) { setMessage(err.message); }
            finally { setBusy(false); }
          }}>Run Instagram check</button>
        </div>

        <label className="mt-4 flex gap-2 text-xs text-white/55"><input type="checkbox" checked={rulesAccepted} onChange={(e) => setRulesAccepted(e.target.checked)} disabled={locked} /><span>I accept the <Link href="/legal/film-fund" className="text-accent-300 underline">Film Fund rules</Link>.</span></label>
        {errors.length > 0 && !locked && <ul className="mt-3 list-disc pl-5 text-xs text-amber-100/80">{errors.map((e) => <li key={e}>{e}</li>)}</ul>}
        <div className="mt-4 flex flex-wrap gap-3">
          <button type="button" className="rounded-full border border-white/15 px-4 py-2 text-sm text-white disabled:opacity-40" disabled={!signedIn || !eligible || busy || locked} onClick={async () => {
            setBusy(true); setMessage("");
            try { await persist(); setMessage("Application saved."); }
            catch (err: any) { setMessage(err.message); }
            finally { setBusy(false); }
          }}>Save application</button>
          <button type="button" className="btn-primary px-4 py-2 text-sm disabled:opacity-40" disabled={!signedIn || !eligible || busy || locked || !mine?._id || errors.length > 0} onClick={async () => {
            if (!token || !mine?._id) return;
            setBusy(true); setMessage("");
            try { await persist(); await submit({ token, applicationId: mine._id }); setMessage("Application submitted. A confirmation email is on its way."); }
            catch (err: any) { setMessage(err.message); }
            finally { setBusy(false); }
          }}>{locked ? "Submitted" : "Submit application"}</button>
        </div>
        <p role="status" className="mt-3 text-xs text-accent-200">{busy ? "Working…" : message}</p>
      </div>
      <ChallengeShowcase />
    </section>
  );
}
