const STEPS = [
  {
    title: "Apply with your Instagram",
    body: "Tell us your Instagram handle and the content you make. Students can add a Student ID for the higher rate.",
  },
  {
    title: "Get approved by our team",
    body: "We review every application by hand and email you with the decision.",
  },
  {
    title: "Post 5 times a month",
    body: "Share 5 DB Cinema Rentals posts, reels or videos each month tagging @dbcinemarentals, and upload proof in your creator hub.",
  },
  {
    title: "Unlock your discount",
    body: "From the following month, 20% off gear (30% with a verified Student ID) applies automatically, plus your own 10% off affiliate link (10 uses max, first come first served).",
  },
];

export function CreatorSteps() {
  return (
    <ol className="mt-9 grid gap-4 sm:grid-cols-2">
      {STEPS.map((step, index) => (
        <li key={step.title} className="spot gradient-border rounded-2xl p-5">
          <span className="hud-label !text-accent-400/80">Step {index + 1}</span>
          <h2 className="mt-2 font-display text-xl font-semibold text-white/90">{step.title}</h2>
          <p className="mt-2 text-sm leading-relaxed text-white/55">{step.body}</p>
        </li>
      ))}
    </ol>
  );
}
