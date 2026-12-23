import { createRoot } from "react-dom/client";
import { HeroCinematic } from "../../src/components/HeroCinematic";
import { HyggloReviewRows, type VerifiedHyggloHighlight } from "../../src/components/HyggloReviewShowcase";
import { ViewfinderHUD } from "../../src/components/ViewfinderHUD";
import { HowItWorksSteps } from "../../src/components/HowItWorksSteps";

const categories = [
  { name: "Cameras", count: 3 },
  { name: "Lenses", count: 4 },
  { name: "Lighting", count: 2 },
  { name: "Audio", count: 5 },
];

const sampleReview: VerifiedHyggloHighlight = {
  _id: "mobile-fixture-review",
  author: "Jamie",
  authorImage: "data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=",
  rating: 5,
  text: "The kit was ready on time and the handover was easy.",
  product: "Sony FX3",
};
const manyReviews: VerifiedHyggloHighlight[] = Array.from({ length: 100 }, (_, index) => ({
  ...sampleReview,
  _id: `mobile-fixture-review-${index + 1}`,
  author: `Renter ${index + 1}`,
  product: index % 2 ? "ARRI Alexa Mini LF" : "Sony FX3",
}));

createRoot(document.getElementById("root")!).render(
  <>
    <section
      data-testid="mobile-landing-hero"
      className="section-window relative isolate overflow-hidden [@media(min-width:1024px)_and_(orientation:landscape)]:min-h-[calc(100vh-93px)]"
    >
      <HeroCinematic categories={categories} rating={{ ratingValue: 4.73, reviewCountLabel: "1,300+" }} />
      <ViewfinderHUD />
    </section>
    <main data-testid="mobile-next-section" className="px-4 py-8">
      <HyggloReviewRows reviews={new URLSearchParams(window.location.search).has("many") ? manyReviews : [sampleReview]} />
    </main>
    {new URLSearchParams(window.location.search).has("rental-steps") && <HowItWorksSteps />}
  </>,
);
