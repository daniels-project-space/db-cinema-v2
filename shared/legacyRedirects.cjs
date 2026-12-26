/**
 * Old public URLs that search engines still list. Each goes to the live page for the same listing,
 * or to its category when that listing is no longer in the public catalogue (1025970).
 */
const legacyRedirects = {
  "/gear/sony-90mm-f2-8-macro-lens-966791": "/gear/sony-90mm-90-mm-f2-8-g-macro-lens-e-mount-oss-966791",
  "/gear/sony-full-frame-28-70mm-zoom-lens-970863": "/gear/sony-28-70mm-28-70-fe-full-frame-zoom-lens-f3-5-5-6-mirrorle-970863",
  "/gear/sony-ultimate-lens-set-g-master-16-35-24-70-70-200mm-1025970": "/hire/lens-hire-london",
};

/** @param {string} pathname @returns {string | null} */
function legacyRedirect(pathname) {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  return Object.prototype.hasOwnProperty.call(legacyRedirects, path) ? legacyRedirects[path] : null;
}

module.exports = { legacyRedirects, legacyRedirect };
