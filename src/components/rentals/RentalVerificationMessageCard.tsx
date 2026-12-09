import { useId, type ReactNode } from "react";
import styles from "./RentalVerificationMessageCard.module.css";

const documentChecks = [
  ["identity", "Photo ID"],
  ["selfie", "Selfie & face match"],
  ["address", "Proof of address"],
] as const;

const checkLabels = {
  waiting: "Waiting",
  processing: "Checking",
  approved: "Passed",
  requires_input: "Upload needed",
  review: "Needs review",
  rejected: "Failed",
} as const;

type VerificationStatus = "processing" | "verified" | "manual_review" | "requires_input" | "rejected";
type CheckState = keyof typeof checkLabels;
type Checks = Partial<Record<(typeof documentChecks)[number][0], CheckState>>;

type Props = {
  bookingId: string;
  status: VerificationStatus;
  windowClosed: boolean;
  pickupAttention: boolean;
  checks?: Checks;
  detail: ReactNode;
  onReply: () => void;
  handoverActions?: ReactNode;
  approval?: { approvedAt: number; expiresAt: number };
};

const londonDate = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Europe/London" });

function VerificationShield({ approved }: { approved: boolean }) {
  const gradient = useId();
  return <svg className={styles.shield} viewBox="0 0 100 100" fill="none" aria-hidden="true">
    <defs>
      <linearGradient id={gradient} x1="25" y1="18" x2="77" y2="79" gradientUnits="userSpaceOnUse">
        <stop stopColor="#fff5dc" />
        <stop offset=".38" stopColor="currentColor" />
        <stop offset=".72" stopColor="currentColor" stopOpacity=".4" />
        <stop offset="1" stopColor="#fff5dc" stopOpacity=".85" />
      </linearGradient>
      <linearGradient id={`${gradient}-iris`} x1="33" y1="31" x2="65" y2="64" gradientUnits="userSpaceOnUse">
        <stop stopColor="#fbe8b6" />
        <stop offset=".35" stopColor="#c49555" />
        <stop offset=".67" stopColor="#3a2a19" />
        <stop offset="1" stopColor="#efcd89" />
      </linearGradient>
      <linearGradient id={`${gradient}-beam`}>
        <stop stopColor="#ffdc97" stopOpacity="0" />
        <stop offset=".48" stopColor="#ffe4a8" />
        <stop offset="1" stopColor="#ffdc97" stopOpacity="0" />
      </linearGradient>
    </defs>
    <g className={styles.orbit}>
      <circle cx="50" cy="50" r="46" stroke="currentColor" strokeOpacity=".10" />
      <path className={styles.lightStroke} d="M4 57a46 46 0 0 1 43-53M96 45a46 46 0 0 1-41 51" stroke={`url(#${gradient}-beam)`} strokeWidth=".8" />
      <circle cx="95.7" cy="45" r=".65" fill="#ffe1a3" />
    </g>
    <g className={styles.counterOrbit}>
      <path d="M6 57c1 15 13 29 24 33m56-57A41 41 0 0 0 68 13" stroke="currentColor" strokeOpacity=".36" strokeLinecap="round" />
      <circle cx="12" cy="43" r=".65" fill="currentColor" />
      <circle cx="84" cy="63" r=".55" fill="currentColor" />
    </g>
    <path className={styles.lightStroke} d="M50 20c6.7 5.2 14.8 8.3 24 10v13c0 17-9.3 29-24 38-14.7-9-24-21-24-38V30c9.2-1.7 17.3-4.8 24-10Z" fill="#20201f" stroke={`url(#${gradient})`} strokeWidth="1.55" />
    <path d="M50 23c6 4.7 13.2 7.3 21 9v12c0 14-8 26-21 34-13-8-21-20-21-34V32c7.8-1.7 15-4.3 21-9Z" stroke="currentColor" strokeOpacity=".38" />
    <g className={styles.iris}>
      <circle cx="50" cy="49" r="18" fill="#17181a" stroke="#f4d28d" strokeOpacity=".6" strokeWidth=".45" />
      {Array.from({ length: 6 }, (_, index) => <path key={index} transform={`rotate(${index * 60} 50 49)`} d="M50 31A18 18 0 0 1 65.59 40L57.39 50.3L54.82 43.25Z" fill={`url(#${gradient}-iris)`} stroke="#e9c282" strokeOpacity=".56" strokeWidth=".43" />)}
    </g>
    {approved ? <g className={styles.lightStroke} stroke={`url(#${gradient})`}>
      <circle cx="50" cy="73" r="10.8" fill="#253b2d" strokeWidth="1.35" />
      <path d="m45 73 3.3 3.6 6.7-7.3" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" />
    </g> : <g className={styles.scan} strokeLinecap="round">
      <path className={styles.lightStroke} d="M18 31v-4h7m50 0h7v4M18 66v6h7m50 0h7v-6" stroke="currentColor" strokeWidth="1.1" />
      <path className={styles.lightStroke} d="M7 53h86" stroke={`url(#${gradient}-beam)`} strokeWidth="1.2" />
      <circle cx="83" cy="34" r=".55" fill="currentColor" />
      <circle cx="22" cy="65" r=".65" fill="currentColor" />
    </g>}
  </svg>;
}

export function RentalVerificationMessageCard({ bookingId, status, windowClosed, pickupAttention, checks, detail, onReply, handoverActions, approval }: Props) {
  const href = `/account/verification/${encodeURIComponent(bookingId)}`;
  const passed = status === "verified" && !pickupAttention;
  const actionClosed = windowClosed && (status === "processing" || status === "requires_input");
  const checkRows = documentChecks.flatMap(([key, label]) => {
    const state = checks?.[key];
    return state && Object.hasOwn(checkLabels, state) ? [{ key, label, state }] : [];
  });
  const replacementRequested = status === "requires_input" && checkRows.some(row => row.state === "requires_input");
  const processing = checkRows.some(row => row.state === "processing");
  const display = actionClosed ? { title: "Window passed", badge: "Closed", description: "Online verification is closed for this rental. Message the team for next steps." }
    : pickupAttention ? { title: "Verification needs attention", badge: "Check before pickup", description: detail }
    : passed ? { title: "Verification approved", badge: "Approved", description: approval ? "You can reuse this verification while it’s valid at pickup." : "Your verification checks have passed." }
    : status === "manual_review" ? { title: "Verification under review", badge: "In review", description: "We’ll update you here." }
    : status === "rejected" ? { title: "Not approved", badge: "Verification", description: "Message the team in this chat to discuss next steps." }
    : replacementRequested ? { title: "Replacement document needed", badge: "Action needed", description: "Didit needs a replacement document." }
    : status === "requires_input" ? { title: "Verification needs another step", badge: "Action needed", description: detail || "Open your verification to see what Didit needs." }
    : { title: "Verification in progress", badge: processing ? "Checking documents" : "In progress", description: processing ? "Didit is checking your documents." : "Open your secure verification to see the next step." };

  const link = (testId: string, label: string) => <a data-testid={testId} className={styles.primary} href={href}>{label}<span aria-hidden="true">↗</span></a>;
  const reply = (testId: string, label: string) => <button type="button" className={styles.secondary} data-testid={testId} onClick={onReply}>{label}</button>;
  const action = actionClosed
    ? reply(status === "processing" ? "verification-window-closed-reply" : "verification-expired-reply", "Message the team")
    : pickupAttention ? link("verification-pickup-attention-link", "View verification")
    : status === "processing" ? link("verification-continue-link", "Open verification")
    : status === "requires_input" ? link("verification-resubmit-link", "Continue verification")
    : status === "rejected" ? reply("verification-rejected-reply", "Reply in this chat") : null;

  const testId = status === "processing" ? actionClosed ? "verification-window-closed-card" : "verification-continue-card" : `verification-${status}-card`;

  return <section className={styles.card} data-tone={passed ? "approved" : "gold"} data-testid={testId} aria-label={display.title}>
    <header className={styles.header}>
      <div className={styles.heading}>
        <h4>{display.title}</h4>
        <span className={styles.badge}>{display.badge}</span>
      </div>
      <div className={styles.description}>{display.description}</div>
      <VerificationShield approved={passed} />
    </header>
    {passed && approval && <ol className={styles.timeline} aria-label="Verification validity">
      <li><span>Approved</span><time dateTime={new Date(approval.approvedAt).toISOString()}>{londonDate.format(approval.approvedAt)}</time></li>
      <li><span>Verify again by</span><time dateTime={new Date(approval.expiresAt).toISOString()}>{londonDate.format(approval.expiresAt)}</time></li>
    </ol>}
    {checkRows.length > 0 && !actionClosed && !passed && <ul aria-label="Current document checks" data-testid="chat-verification-checks" className={styles.checks}>
      {checkRows.map(({ key, label, state }) => <li key={key} data-check={state}>
        <span className={styles.checkIcon} aria-hidden="true">{state === "approved" ? "✓" : state === "requires_input" || state === "rejected" ? "!" : "·"}</span>
        <span>{label}</span><strong>{checkLabels[state]}</strong>
      </li>)}
    </ul>}
    {status === "rejected" && <details className={styles.details} data-testid="verification-rejected-details"><summary>Read full message</summary>{detail}</details>}
    {status === "manual_review" && !windowClosed && <details className={styles.details} data-testid="verification-update-details"><summary>Read update</summary>{detail}</details>}
    {(action || handoverActions) && <footer className={styles.footer}>{handoverActions}{action}</footer>}
  </section>;
}
