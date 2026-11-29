const { createHash, randomBytes } = require("node:crypto");

function stagePhoto(harness, email) {
  const capability = randomBytes(32).toString("base64url");
  const capabilityHash = createHash("sha256").update(capability).digest("hex");
  const storage = harness.put("_storage", { contentType: "image/png", size: 12 });
  harness.put("checkout_profile_photos", { capabilityHash, email: email.trim().toLowerCase(), storageId: storage._id, contentType: "image/png", size: 12, expiresAt: Date.now() + 3600000 });
  return { capability, capabilityHash };
}

module.exports = { stagePhoto };
