const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const banner = fs.readFileSync(path.join(root, "src/components/LoopingBannerVideo.tsx"), "utf8");
const hero = fs.readFileSync(path.join(root, "src/components/HeroCinematic.tsx"), "utf8");
const professionals = fs.readFileSync(path.join(root, "src/components/HireProfessionals.tsx"), "utf8");
const components = `${banner}\n${hero}`;

assert.doesNotMatch(components, /play\s+the\s+film|play\s+film/i,
  "the homepage and looping banner never render a manual film-play prompt");

const bannerJsx = banner.slice(banner.lastIndexOf("return ("));
assert.match(bannerJsx, /<video\b[^>]*\bmuted\b[^>]*\bloop\b[^>]*\bplaysInline\b/s,
  "the looping banner video is muted, looping and inline-playable by default");
assert.doesNotMatch(bannerJsx, /<button\b/i,
  "the looping banner renders no manual-play button");

const visiblePlayback = banner.match(/const playVisibleVideo = \(\) => \{([\s\S]*?)\n    \};/);
assert(visiblePlayback, "the looping banner has an automatic visible-play handler");
assert.match(visiblePlayback[1], /video\.muted\s*=\s*true/,
  "the banner mutes before requesting playback");
assert.match(visiblePlayback[1], /video\.autoplay\s*=\s*true/,
  "the banner enables automatic playback when visible");
assert.match(visiblePlayback[1], /video\.play\(\)/,
  "the banner starts playback without requiring a renter action");

assert.match(hero, /<video[\s\S]*?muted[\s\S]*?playsInline[\s\S]*?preload="auto"/,
  "the homepage hero's opening film is muted and inline-playable by default");
assert.match(hero, /autoPlay=\{motionPreferenceReady && !reduce && phase === "c1"\}/,
  "the homepage hero automatically starts its opening clip when motion is allowed");
assert.match(hero, /void c1\.play\(\)/,
  "the homepage hero requests automatic playback without a renter action");
const heroRecovery = hero.match(/const resumeActivePlayback = \(\) => \{([\s\S]*?)const onMotionChange/);
assert(heroRecovery, "the homepage hero has an automatic source-ready retry");
assert.match(heroRecovery[1], /c1\.addEventListener\("canplay", onCanPlay\)/,
  "the homepage hero retries automatically after its source becomes playable");
assert.match(heroRecovery[1], /document\.addEventListener\("visibilitychange", resumeActivePlayback\)/,
  "the homepage hero retries automatically when a background tab becomes visible");
assert.match(heroRecovery[1], /motion\.matches/,
  "automatic retries still respect the operating system's reduced-motion preference");
assert.doesNotMatch(heroRecovery[1], /\bmobile\b/,
  "autoplay recovery is not limited to phones");
assert.doesNotMatch(hero, /<button\b[^>]*>[\s\S]{0,180}(?:play|film)/i,
  "the homepage hero has no manual film-play button");

const crewVideo = professionals.slice(professionals.indexOf("function CrewVideo("), professionals.indexOf("function RoleTile("));
assert.match(crewVideo, /<video\b[^>]*\bposter=.+\bmuted\b[^>]*\bloop\b[^>]*\bplaysInline\b[^>]*preload="none"/,
  "crew clips show their poster before muted, inline playback without eager video loading");
assert.match(crewVideo, /<source[^>]*\.webm[^>]*type="video\/webm"[^>]*>\s*<source[^>]*\.mp4[^>]*type="video\/mp4"/,
  "crew clips prefer the WebM source, which Opera can decode, and retain the MP4 fallback");
assert.match(crewVideo, /visible && !document\.hidden && !motion\.matches/,
  "crew playback respects visibility and reduced motion");

const crewDirectory = path.join(root, "public/crew");
const posters = fs.readdirSync(crewDirectory).filter(file => file.endsWith(".jpg"));
assert.ok(posters.length > 0, "crew posters are present");
for (const poster of posters) {
  const role = path.basename(poster, ".jpg");
  assert.ok(fs.statSync(path.join(crewDirectory, `${role}.mp4`)).size > 0, `${role} has an MP4 fallback`);
  const webmPath = path.join(crewDirectory, `${role}.webm`);
  const file = fs.openSync(webmPath, "r");
  const header = Buffer.alloc(64);
  try {
    assert.ok(fs.readSync(file, header, 0, header.length, 0) > 4, `${role} has a WebM payload`);
  } finally {
    fs.closeSync(file);
  }
  assert.equal(header.readUInt32BE(), 0x1a45dfa3, `${role} has an EBML container header`);
  assert.ok(header.includes("webm"), `${role} declares WebM as its container type`);
}

console.log("PASS homepage, banner and crew playback wiring, including WebM sources and MP4 fallbacks.");
