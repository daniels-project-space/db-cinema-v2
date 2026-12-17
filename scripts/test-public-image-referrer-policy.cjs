const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const esbuild = require("esbuild");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");

const root = path.resolve(__dirname, "..");

function loadComponent(relativePath, stubs = {}) {
  const source = fs.readFileSync(path.join(root, relativePath), "utf8");
  const { code } = esbuild.transformSync(source, {
    loader: "tsx",
    format: "cjs",
    jsx: "automatic",
    target: "node18",
  });
  const module = { exports: {} };
  const localRequire = name => {
    if (Object.hasOwn(stubs, name)) return stubs[name];
    return require(name);
  };
  new Function("require", "module", "exports", code)(localRequire, module, module.exports);
  return module.exports;
}

const photoHook = loadComponent("src/components/account/useRecoverablePhoto.ts");
const { SmartImage } = loadComponent("src/components/SmartImage.tsx");
const { ChatAvatar } = loadComponent("src/components/rentals/ChatIdentity.tsx", {
  "next/image": props => React.createElement("img", props),
  "@/components/account/useRecoverablePhoto": photoHook,
});
const { AccountAvatarPhoto } = loadComponent("src/components/admin/AccountAvatarPhoto.tsx", {
  "@/components/account/useRecoverablePhoto": photoHook,
});
const { HyggloReviewRows } = loadComponent("src/components/HyggloReviewShowcase.tsx", {
  "next/image": ({ fill: _fill, ...props }) => React.createElement("img", props),
  "next/link": props => React.createElement("a", props),
  "./ReviewEye": { ReviewEye: () => React.createElement("span", { "aria-hidden": true }) },
  "@/components/account/useRecoverablePhoto": photoHook,
});

const listingImage = renderToStaticMarkup(React.createElement(SmartImage, {
  src: "https://hygglo.imgix.net/listing.jpg",
  alt: "Sony FX3 camera",
  loading: "eager",
}));
const reviewAvatar = renderToStaticMarkup(React.createElement(ChatAvatar, {
  sender: "renter",
  name: "Review fixture",
  photo: "https://hygglo.imgix.net/profile.jpg",
}));
const reviewCards = renderToStaticMarkup(React.createElement(HyggloReviewRows, {
  reviews: [{
    _id: "review-fixture",
    author: "Review fixture",
    authorImage: "https://hygglo.imgix.net/review-profile.jpg",
    rating: 5,
    text: "A synthetic review image for the public carousel privacy test.",
    product: "Sony FX3",
  }],
}));
const adminAvatar = renderToStaticMarkup(React.createElement(AccountAvatarPhoto, {
  src: "https://storage.example.invalid/uploaded-profile.jpg",
  name: "Jordan Blake",
  imageClassName: "profile-avatar-image",
  fallbackClassName: "profile-avatar-initial",
}));

assert.match(listingImage, /referrerPolicy="no-referrer"/, "Listing images never send the renter's site URL to third-party image hosts");
assert.match(reviewAvatar, /referrerPolicy="no-referrer"/, "Public reviewer photos never send the renter's site URL to third-party image hosts");
assert.match(reviewAvatar, /loading="lazy"/, "Review avatars load lazily");
assert.match(reviewCards, /src="https:\/\/hygglo\.imgix\.net\/review-profile\.jpg"/, "The real public review carousel renders its supplied reviewer photo");
assert.match(reviewCards, /referrerPolicy="no-referrer"/, "Public review cards never send the renter's site URL to the photo host");
assert.match(reviewCards, /loading="lazy"/, "Public review card avatars load lazily");
assert.match(adminAvatar, />J<\/span>/, "The admin profile avatar shows initials while its uploaded photo is loading");
assert.match(adminAvatar, /src="https:\/\/storage\.example\.invalid\/uploaded-profile\.jpg"/, "The admin profile photo remains available to load");
assert.match(adminAvatar, /opacity-0/, "The uploaded image fades in only after it has loaded");

console.log("PASS profile/review images: admin photo has an initials loading fallback; public review images suppress referrers and load lazily.");
