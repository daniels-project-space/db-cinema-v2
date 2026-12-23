import Link from "next/link";
import type { ReactNode } from "react";
import styles from "@/app/checkout/checkout.module.css";

export function CheckoutHeader({ progress, resumeControl }: { progress?: ReactNode; resumeControl?: ReactNode }) {
  return (
    <header data-testid="checkout-site-header" className="contents bg-[#060608] lg:sticky lg:top-0 lg:z-40 lg:block">
      <div className={`contents lg:mx-auto lg:block lg:w-[90%] lg:max-w-[94rem] lg:px-6 ${styles.checkoutHeaderLayout}`}>
        <div className={`sticky top-0 z-40 flex min-h-11 items-center justify-center border-b border-white/[.08] bg-[#060608] sm:min-h-12 lg:static lg:min-h-16 lg:justify-start lg:bg-transparent ${styles.checkoutBrandRow}`}>
          <Link href="/" aria-label="DB Cinema Rentals home" data-testid="checkout-brand" className="inline-flex min-h-11 items-center gap-2.5 rounded-lg px-2 text-[#f0c797] transition-colors hover:text-[#ffe0bb] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">
            <svg viewBox="0 0 32 28" className="h-6 w-7 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="10" width="19" height="14" rx="2" /><path d="M22 14h4l3 3v5h-7M8 10l2.4-6h5.2l2.4 6M18 10l2-5h4l1.5 5" /><circle cx="11" cy="17" r="3.5" /></svg>
            <span className="font-display text-sm font-semibold tracking-[.02em] sm:text-base min-[1120px]:font-[Georgia] min-[1120px]:font-normal">DB Cinema Rentals</span>
          </Link>
        </div>
        {resumeControl}
        <div className={styles.checkoutHeaderProgress}>{progress}</div>
      </div>
    </header>
  );
}
