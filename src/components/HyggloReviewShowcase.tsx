"use client";

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import Image from "next/image";
import Link from "next/link";
import { ReviewEye } from "./ReviewEye";
import { useRecoverablePhoto } from "@/components/account/useRecoverablePhoto";

export type VerifiedHyggloHighlight = {
  _id: string;
  author: string;
  authorImage: string;
  rating: 5;
  text: string;
  product: string | null;
};

function Rating({ label = "5 out of 5 stars" }: { label?: string }) {
  return (
    <span className="text-sm tracking-[0.16em] text-accent-300" aria-label={label}>
      <span aria-hidden="true">★★★★★</span>
    </span>
  );
}

function Reviewer({ review }: { review: VerifiedHyggloHighlight }) {
  const { imageRef, loaded, failed, onLoad, onError } = useRecoverablePhoto(review.authorImage);
  const initials = review.author.trim().slice(0, 1).toUpperCase() || "R";
  return (
    <div className="flex h-6 min-w-0 items-center gap-2 overflow-hidden sm:h-10 sm:gap-3">
      <span data-testid={!loaded ? "reviewer-avatar-fallback" : undefined} aria-hidden="true" className="relative grid h-6 w-6 shrink-0 place-items-center overflow-hidden rounded-full border border-white/15 bg-white/10 text-[10px] font-semibold text-white/75 sm:h-10 sm:w-10 sm:text-xs">
        {!loaded && initials}
        {!failed && !!review.authorImage && (
        <img
          key={review.authorImage}
          ref={imageRef}
          src={review.authorImage}
          alt=""
          width={40}
          height={40}
          loading="lazy"
          referrerPolicy="no-referrer"
          onLoad={onLoad}
          onError={onError}
          className={`absolute inset-0 h-full w-full rounded-full object-cover ${loaded ? "opacity-100" : "opacity-0"}`}
        />
        )}
      </span>
      <div className="min-w-0">
        <div className="truncate text-[10px] leading-[10px] font-medium text-white/85 sm:text-sm sm:leading-normal">{review.author}</div>
        <div className="truncate text-[9px] leading-[9px] text-white/45 sm:text-xs sm:leading-normal">Renter{review.product ? ` · ${review.product}` : ""}</div>
      </div>
    </div>
  );
}

export function HyggloTrustTile({ reviews }: { reviews: VerifiedHyggloHighlight[] }) {
  const [currentIndex, setCurrentIndex] = useState(0);
  const [previousIndex, setPreviousIndex] = useState<number | null>(null);
  const [transitionPhase, setTransitionPhase] = useState<"idle" | "start" | "animate">("idle");
  const currentIndexRef = useRef(0);

  useEffect(() => {
    if (reviews.length < 2 || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let transitionTimer: number | null = null;
    let animationFrame: number | null = null;
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "visible" || transitionTimer !== null) return;
      const previous = currentIndexRef.current % reviews.length;
      const next = (previous + 1) % reviews.length;
      currentIndexRef.current = next;
      setPreviousIndex(previous);
      setCurrentIndex(next);
      setTransitionPhase("start");
      animationFrame = window.requestAnimationFrame(() => setTransitionPhase("animate"));
      transitionTimer = window.setTimeout(() => {
        setPreviousIndex(null);
        setTransitionPhase("idle");
        transitionTimer = null;
      }, 850);
    }, 4000);
    return () => {
      window.clearInterval(timer);
      if (transitionTimer !== null) window.clearTimeout(transitionTimer);
      if (animationFrame !== null) window.cancelAnimationFrame(animationFrame);
    };
  }, [reviews.length]);

  const review = reviews.length > 0 ? reviews[currentIndex % reviews.length] : null;
  const previousReview = previousIndex === null ? null : reviews[previousIndex % reviews.length] ?? null;
  const labelledReviewIndex = transitionPhase === "start" && previousIndex !== null ? previousIndex : currentIndex;
  if (!review) {
    return (
      <Link
        href="/#reviews"
        data-testid="hygglo-trust-card"
        aria-label="Explore renter reviews"
        className="spot trust-card relative isolate block h-[148px] overflow-hidden rounded-2xl border border-white/10 bg-[radial-gradient(ellipse_at_top_right,rgba(212,172,107,.14),transparent_58%),#101013] p-2 shadow-[0_20px_60px_-32px_rgba(0,0,0,.9)] max-[359px]:h-[140px] min-[420px]:h-[188px] sm:h-[304px] sm:p-6"
      >
        <Image
          src="/images/home/maintained-cinema-gear-20261028.webp"
          alt=""
          fill
          sizes="(max-width: 640px) 50vw, 420px"
          className="trust-card-image object-cover"
        />
        <div aria-hidden="true" className="absolute inset-0 bg-gradient-to-br from-black/55 via-black/55 to-black/80" />
        <div className="relative z-10 flex h-full flex-col justify-between">
          <div className="flex items-center justify-between gap-1 sm:gap-3">
            <span className="inline-flex min-w-0 items-center rounded-full border border-white/20 bg-black/35 px-1.5 py-1 font-sans text-[10px] font-semibold uppercase leading-[1.1] tracking-[.02em] text-white/85 sm:px-2 sm:text-[11px] xl:text-[12px]">
              Trust that is earned
            </span>
            <ReviewEye />
          </div>
          <div className="hygglo-trust-review-panel rounded-2xl border border-white/15 p-2 backdrop-blur-xl sm:p-5">
            <p className="text-[10px] leading-4 text-white/80 sm:text-sm sm:leading-6">Real stories from London crews.</p>
            <span className="mt-2 inline-flex items-center gap-2 text-[9px] font-medium text-accent-200 sm:mt-4 sm:text-xs">
              Explore renter reviews <span aria-hidden="true">↗</span>
            </span>
          </div>
        </div>
      </Link>
    );
  }
  return (
    <Link
      href="/#reviews"
      data-testid="hygglo-trust-card"
      aria-roledescription="featured review"
      aria-label={`Featured renter review ${labelledReviewIndex + 1} of ${reviews.length}. Read all renter reviews.`}
      className="spot trust-card relative isolate block h-[148px] overflow-hidden rounded-2xl border border-white/10 bg-[radial-gradient(ellipse_at_top_right,rgba(212,172,107,.14),transparent_58%),#101013] p-2 shadow-[0_20px_60px_-32px_rgba(0,0,0,.9)] max-[359px]:h-[140px] min-[420px]:h-[188px] sm:h-[304px] sm:p-6"
    >
      <Image
        src="/images/home/maintained-cinema-gear-20261028.webp"
        alt=""
        fill
        sizes="(max-width: 640px) 50vw, 420px"
        className="trust-card-image object-cover"
      />
      <div aria-hidden="true" className="absolute inset-0 bg-gradient-to-br from-black/55 via-black/55 to-black/80" />
      <div className="relative z-10 flex h-full flex-col justify-between">
      <div className="flex items-center justify-between gap-1 sm:gap-3">
        <span className="inline-flex min-w-0 items-center rounded-full border border-white/20 bg-black/35 px-1.5 py-1 font-sans text-[10px] font-semibold uppercase leading-[1.1] tracking-[0.02em] text-white/85 sm:px-2 sm:text-[11px] xl:text-[12px]">
          Trust that is earned
        </span>
        <ReviewEye />
      </div>
      <div className="hygglo-trust-review-panel min-w-0 rounded-2xl border border-white/15 p-1 sm:p-5">
        <div className="hygglo-trust-review-stack" data-phase={transitionPhase} aria-live="off">
          <FeaturedReviewContent review={review} layer="active" ariaHidden={transitionPhase === "start"} />
          {previousReview && (
            <FeaturedReviewContent review={previousReview} layer="previous" ariaHidden={transitionPhase !== "start"} />
          )}
        </div>
      </div>
      </div>
    </Link>
  );
}

function FeaturedReviewContent({
  review,
  layer,
  ariaHidden,
}: {
  review: VerifiedHyggloHighlight;
  layer: "active" | "previous";
  ariaHidden: boolean;
}) {
  return (
    <div
      data-review-layer={layer}
      aria-hidden={ariaHidden}
      className={`hygglo-trust-review-layer hygglo-trust-review-layer--${layer}`}
    >
      <div className="min-w-0">
        <span className="text-[10px] tracking-[0.1em] text-accent-300 sm:text-sm sm:tracking-[0.16em]" aria-label="5 out of 5 stars"><span aria-hidden="true">★★★★★</span></span>
        <blockquote className="hygglo-trust-review-quote mt-1 text-[9px] leading-3 text-white/90 min-[360px]:text-[10px] min-[360px]:leading-[14px] sm:mt-3 sm:text-[12px] sm:leading-[18px]">
          “{review.text}”
        </blockquote>
      </div>
      <div className="mt-1 flex items-center gap-1 border-t border-white/10 pt-1 sm:mt-4 sm:gap-3 sm:pt-3">
        <Reviewer key={review._id} review={review} />
      </div>
    </div>
  );
}

function ReviewCard({ review }: { review: VerifiedHyggloHighlight }) {
  return (
    <figure
      data-testid="hygglo-review-card"
      className="spot flex h-[176px] w-[min(82vw,320px)] shrink-0 flex-col justify-between rounded-2xl border border-white/10 bg-[#101013]/95 p-4 sm:w-[320px]"
    >
      <div>
        <Rating />
        <blockquote className="hygglo-review-quote mt-2 text-sm leading-relaxed text-white/75">
          “{review.text}”
        </blockquote>
      </div>
      <figcaption className="mt-3"><Reviewer key={review.authorImage} review={review} /></figcaption>
    </figure>
  );
}

function ReviewRow({
  reviews,
  row,
  reverse = false,
}: {
  reviews: VerifiedHyggloHighlight[];
  row: number;
  reverse?: boolean;
}) {
  const rowReviews = reviews.filter((_, index) => index % 3 === row);
  const items = rowReviews.length ? rowReviews : reviews;
  const railRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const browseOffset = useRef<number | null>(null);
  const resumeTimer = useRef<number | null>(null);
  const [browsing, setBrowsing] = useState(false);
  const [resumeDelay, setResumeDelay] = useState(0);
  const duration = Math.max(64, Math.round(items.length * 3.4));

  function scheduleResume() {
    if (resumeTimer.current !== null) window.clearTimeout(resumeTimer.current);
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    resumeTimer.current = window.setTimeout(() => {
      const rail = railRef.current;
      const firstGroup = trackRef.current?.firstElementChild;
      if (!rail || !firstGroup || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      const progress = rail.scrollLeft / firstGroup.getBoundingClientRect().width;
      setResumeDelay(-duration * (reverse ? 1 - progress : progress));
      setBrowsing(false);
    }, 8000);
  }

  useEffect(() => () => {
    if (resumeTimer.current !== null) window.clearTimeout(resumeTimer.current);
  }, []);

  function browse(offset: number) {
    const track = trackRef.current;
    if (!track || browseOffset.current !== null) return;
    const transform = getComputedStyle(track).transform;
    // Keep the visible reviews in place as the animated track becomes scrollable.
    const displacement = transform === "none" ? 0 : -new DOMMatrixReadOnly(transform).m41;
    browseOffset.current = displacement + offset;
    setBrowsing(true);
    scheduleResume();
  }

  useLayoutEffect(() => {
    if (!railRef.current) return;
    if (!browsing) railRef.current.scrollLeft = 0;
    else if (browseOffset.current !== null) railRef.current.scrollLeft = browseOffset.current;
    browseOffset.current = null;
  }, [browsing]);

  function handleKey(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    const rail = railRef.current;
    const firstItem = trackRef.current?.querySelector("figure");
    if (!rail || !firstItem || items.length < 2) return;
    event.preventDefault();
    const step = (firstItem.getBoundingClientRect().width + 16) * (event.key === "ArrowRight" ? 1 : -1);
    if (browsing) {
      rail.scrollLeft += step;
      scheduleResume();
    }
    else browse(rail.scrollLeft + step);
  }
  return (
    <div
      ref={railRef}
      className="hygglo-review-marquee"
      data-testid="hygglo-review-row"
      data-browsing={browsing || undefined}
      role="group"
      tabIndex={items.length > 1 ? 0 : undefined}
      aria-roledescription="review carousel"
      aria-label={`Verified five-star reviews, row ${row + 1}.${items.length > 1 ? " Swipe, scroll horizontally, or use the arrow keys to browse." : ""}`}
      onScroll={event => {
        if (browsing) scheduleResume();
        else if (items.length > 1 && event.currentTarget.scrollLeft > 0) browse(event.currentTarget.scrollLeft);
      }}
      onKeyDown={handleKey}
    >
      <div
        ref={trackRef}
        className="hygglo-review-track"
        data-direction={reverse ? "reverse" : "forward"}
        style={{ "--review-speed": `${duration}s`, "--review-resume-delay": `${resumeDelay}s` } as CSSProperties}
      >
        <div className="hygglo-review-group">
          {items.map((review) => <ReviewCard key={review._id} review={review} />)}
        </div>
        <div className="hygglo-review-group" aria-hidden="true">
          {items.map((review) => <ReviewCard key={`${review._id}-duplicate`} review={review} />)}
        </div>
      </div>
    </div>
  );
}

export function HyggloReviewRows({ reviews }: { reviews: VerifiedHyggloHighlight[] }) {
  if (reviews.length === 0) return null;
  const rowCount = Math.min(3, reviews.length);
  return (
    <div data-testid="hygglo-review-rows" className="mt-7 space-y-4 sm:mt-10">
      {Array.from({ length: rowCount }, (_, row) => (
        <ReviewRow key={row} reviews={reviews} row={row} reverse={row === 1} />
      ))}
    </div>
  );
}

