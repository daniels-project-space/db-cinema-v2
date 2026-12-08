import { LEGAL_DOCS, type LegalDoc } from "./legalDocuments";
import { CURRENT_PRIVACY_NOTICE_VERSION } from "./privacyNoticeVersion";

export { CURRENT_PRIVACY_NOTICE_VERSION };

const COOKIES_SECTION = {
  h: "Cookies and analytics",
  p: "Until you choose, Google Analytics 4 runs in Consent Mode with advertising and analytics storage denied, and we do not send analytics events. Accept all stores that choice in this browser and allows measurement of page views, kit and checkout activity, enquiries and contact clicks. Reject stores that choice and keeps those events off. You can change it later from Cookie settings in the footer. The basket and this choice use browser storage that is not sold and is not used for advertising. Details of how Google processes analytics data are in Google’s own notice. This does not change the Didit or Stripe processing described above.",
};

export const PRIVACY_NOTICE_2026_11_28: LegalDoc = {
  ...LEGAL_DOCS.privacy,
  updated: "November 2026",
  sections: LEGAL_DOCS.privacy.sections.map((section) => {
    if (section.h === "1. What we collect") return {
      ...section,
      p: "We collect contact, booking, billing and delivery details, acceptance records, payment and hold references, and verification results. Didit processes identity, selfie or liveness, and proof-of-address submissions. We keep private copies of identity and proof-of-address documents and verification images, including selfie and face-match images, in file storage for verification, rental security and potential claims. If you separately opt in, and have not added a profile photo, our team may privately view your approved verification selfie beside your account after 24 hours. This optional use is not needed to rent, is never published, and you can withdraw permission in Account Security. The selfie stays subject to the verification-document retention rules below. Stripe processes payments; we do not store your full card number.",
    };
    if (section.h === "5. Retention") return {
      ...section,
      p: "We keep verification documents while any linked rental is active. After the last linked rental is returned or cancelled, we normally delete the copies after 90 days. If a related damage or insurance case is open, we keep them until it closes, then delete them after 90 days. When we place an account on the identity-safety blacklist after a manual review, we retain its existing verification archive indefinitely for repeat-identity checks. The archive is restricted to administrators; a possible match only raises an alert for human review and never blocks a new renter automatically. This retention marker remains if access is later restored. You may still exercise your data-protection rights, and we assess requests against the reason for keeping the archive and any legal obligations. A documented case or legal hold can pause deletion of affected documents. Dates that need checking can also pause deletion until reviewed. Other booking records are kept only as long as needed for legal, accounting and operational purposes.",
    };
    return { ...section };
  }).concat(LEGAL_DOCS.privacy.sections.some((section) => /cookie|analytics/i.test(section.h)) ? [] : [COOKIES_SECTION]),
};

export const CURRENT_PRIVACY_NOTICE: LegalDoc = {
  ...PRIVACY_NOTICE_2026_11_28,
  updated: "December 2026",
  sections: [
    PRIVACY_NOTICE_2026_11_28.sections[0],
    {
      h: "Profile photos",
      p: "We use the photo you upload to help identify you at collection and to display on your renter profile and in rental chat. It appears alongside a published review only if you choose to show it when submitting that review. The checkout photo is separate from your verification selfie. A photo provided during checkout for a new account is added to your profile after you verify your email. You can change or remove it in your account.",
    },
    ...PRIVACY_NOTICE_2026_11_28.sections.slice(1),
  ],
};
