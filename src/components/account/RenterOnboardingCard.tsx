"use client";
import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "@cvx/_generated/api";
import { useAccount } from "@/components/account/AccountProvider";

const ROLES = [
  ["student", "Student"],
  ["professional", "Working Professional"],
  ["creator", "Independent Creator / Other"],
] as const;
const WORK = ["Commercial", "Music Video", "Documentary", "Narrative / Film", "Corporate / Events", "Social / Content", "Student Project", "Photography"];
const HEARD = ["Google Search", "Instagram", "TikTok", "YouTube", "Hygglo", "Crew / Friend Referral", "Film School", "Other"];

export function RenterOnboardingCard({ compact = false }: { compact?: boolean }) {
  const account = useAccount();
  const mine = useQuery(api.renterOnboarding.mine, account.token ? { token: account.token } : "skip");
  const save = useMutation(api.renterOnboarding.save);
  const [role, setRole] = useState<string>("");
  const [workType, setWorkType] = useState("");
  const [heard, setHeard] = useState("");
  const [customWork, setCustomWork] = useState("");
  const [customHeard, setCustomHeard] = useState("");
  const [hidden, setHidden] = useState(false);
  if (!account.token || hidden || mine === undefined) return null;
  if (!compact && mine?.onboardingCompletedAt) return null;

  async function submit(skip = false) {
    try {
      await save({
        token: account.token!,
        ...(skip ? { skip: true } : {}),
        ...(!skip && role ? { renterRole: role as "student" | "professional" | "creator" } : {}),
        ...(!skip && (customWork.trim() || workType) ? { workType: customWork.trim() || workType } : {}),
        ...(!skip && (customHeard.trim() || heard) ? { heardAboutUs: customHeard.trim() || heard } : {}),
      });
      setHidden(true);
    } catch {
      setHidden(false);
    }
  }

  const chip = (active: boolean) =>
    "rounded-full border px-3 py-1.5 text-xs " + (active ? "border-amber-300 bg-amber-300/15 text-amber-100" : "border-white/15 text-white/75");

  return (
    <section className="mb-5 rounded-2xl border border-white/10 bg-white/[0.025] p-4" data-testid="renter-onboarding">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="font-medium text-white">Tell us about your shoots</h2>
          <p className="mt-1 text-xs text-white/45">Optional. This never blocks checkout.</p>
        </div>
        {!compact && <button type="button" className="text-xs text-white/55 underline" onClick={() => void submit(true)}>Skip for now</button>}
      </div>
      <p className="mt-3 text-xs text-white/55">I am a</p>
      <div className="mt-2 flex flex-wrap gap-2">
        {ROLES.map(([value, label]) => (
          <button key={value} type="button" className={chip(role === value)} onClick={() => setRole(value)}>{label}</button>
        ))}
      </div>
      <p className="mt-3 text-xs text-white/55">Type of work</p>
      <div className="mt-2 flex flex-wrap gap-2">
        {WORK.map((value) => (
          <button key={value} type="button" className={chip(workType === value)} onClick={() => setWorkType(value)}>{value}</button>
        ))}
      </div>
      <input aria-label="Other type of work" className="input mt-2 text-sm" placeholder="Or type your own" value={customWork} onChange={(e) => setCustomWork(e.target.value)} />
      <p className="mt-3 text-xs text-white/55">How did you find us?</p>
      <div className="mt-2 flex flex-wrap gap-2">
        {HEARD.map((value) => (
          <button key={value} type="button" className={chip(heard === value)} onClick={() => setHeard(value)}>{value}</button>
        ))}
      </div>
      <input aria-label="Other source" className="input mt-2 text-sm" placeholder="Or type your own" value={customHeard} onChange={(e) => setCustomHeard(e.target.value)} />
      <button type="button" className="mt-4 rounded-full bg-accent-500 px-4 py-2 text-sm font-semibold text-white" onClick={() => void submit(false)}>Save</button>
    </section>
  );
}
