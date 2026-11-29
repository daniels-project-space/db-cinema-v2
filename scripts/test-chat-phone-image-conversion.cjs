const assert = require("node:assert/strict");
const { load } = require("./lib/rentalTestHarness.cjs");
const { createCleanChatImage } = load("src/lib/chatImageCopy.ts");

class TestFile extends Blob {
  constructor(parts, name, options = {}) {
    super(parts, options);
    this.name = name;
    this.lastModified = Date.now();
  }
}

(async () => {
  const originalFile = global.File;
  const originalBitmap = global.createImageBitmap;
  const originalDocument = global.document;
  global.File = TestFile;
  let decodedSource;
  let bitmapClosed = false;
  let drawnSource;
  let drawnSize;
  const canvas = {
    width: 0,
    height: 0,
    getContext: () => ({ drawImage: (image, x, y, width, height) => { drawnSource = image; drawnSize = { width, height }; } }),
    toBlob: callback => callback(new Blob(["normalized pixels"], { type: "image/png" })),
  };
  global.document = { createElement: name => {
    assert.equal(name, "canvas");
    return canvas;
  } };
  global.createImageBitmap = async (file, options) => {
    decodedSource = { type: file.type, name: file.name, options };
    const bitmap = { width: 2400, height: 1600, close: () => { bitmapClosed = true; } };
    return bitmap;
  };

  try {
    for (const [type, name] of [
      ["image/heic", "phone-photo.heic"],
      ["image/heif", "phone-photo.heif"],
      ["image/avif", "phone-photo.avif"],
      ["", "phone-photo.heic"],
      ["application/octet-stream", "phone-photo.heif"],
    ]) {
      const source = new TestFile(["synthetic source bytes"], name, { type });
      const normalized = await createCleanChatImage(source, "converted");
      assert.equal(normalized.type, "image/png", "The server receives a scanner-allowlisted normalized image");
      assert.equal(normalized.name, "phone-photo-converted.png");
      assert.equal(await normalized.text(), "normalized pixels", "The original container bytes and metadata are not copied");
      assert.deepEqual(decodedSource, { type, name, options: { imageOrientation: "from-image" } });
      assert.equal(drawnSource.width, 2400);
      assert.equal(drawnSource.height, 1600);
      assert.equal(bitmapClosed, true, "Decoded phone-image memory is released after conversion");
      bitmapClosed = false;
    }

    await assert.rejects(
      createCleanChatImage(new TestFile(["%PDF-1.7"], "document.pdf", { type: "application/pdf" })),
      /supported phone photo/,
      "PDFs cannot enter the image conversion path",
    );

    global.createImageBitmap = async () => ({
      width: 5000,
      height: 5000,
      close: () => { bitmapClosed = true; },
    });
    const largePhoto = await createCleanChatImage(new TestFile(["source"], "large.heic", { type: "image/heic" }), "converted");
    assert.equal(largePhoto.type, "image/png");
    assert(drawnSize.width * drawnSize.height <= 12_000_000, "Common high-resolution photos are safely resized for the scanner");
    assert(drawnSize.width <= 4096 && drawnSize.height <= 4096);
    assert.equal(canvas.width, 0, "Canvas memory is released after encoding");
    bitmapClosed = false;
    const encodings = [];
    canvas.toBlob = (callback, type, quality) => {
      encodings.push([type, quality]);
      callback(type === "image/png" ? new Blob([new Uint8Array(10 * 1024 * 1024 + 1)], { type }) : new Blob(["jpeg pixels"], { type }));
    };
    const compactPhoto = await createCleanChatImage(new TestFile(["source"], "large.heic", { type: "image/heic" }), "converted");
    assert.equal(compactPhoto.type, "image/jpeg");
    assert.equal(compactPhoto.name, "large-converted.jpg");
    assert.deepEqual(encodings, [["image/png", undefined], ["image/jpeg", 0.88]], "Only clean canvas pixels are re-encoded as JPEG when PNG exceeds the limit");
    encodings.length = 0;
    canvas.toBlob = (callback, type, quality) => {
      encodings.push([type, quality]);
      callback(type === "image/png" ? new Blob([new Uint8Array(5 * 1024 * 1024 + 1)], { type }) : new Blob(["jpeg pixels"], { type }));
    };
    const checkoutPhoto = await createCleanChatImage(new TestFile(["source"], "profile.heic", { type: "image/heic" }), "profile", 5 * 1024 * 1024);
    assert.equal(checkoutPhoto.type, "image/jpeg", "Checkout's smaller limit gets a compact image");
    assert.deepEqual(encodings, [["image/png", undefined], ["image/jpeg", 0.88]]);
    canvas.toBlob = (callback, type, quality) => {
      encodings.push([type, quality]);
      callback(type === "image/png" ? new Blob([new Uint8Array(10 * 1024 * 1024 + 1)], { type }) : new Blob(["jpeg pixels"], { type }));
    };
    encodings.length = 0;
    const cleanedJpeg = await createCleanChatImage(new TestFile(["source"], "photo.jpg", { type: "image/jpeg" }));
    assert.equal(cleanedJpeg.type, "image/jpeg");
    assert.equal(cleanedJpeg.name, "photo-cleaned.jpg");
    assert.deepEqual(encodings, [["image/png", undefined], ["image/jpeg", 0.88]], "A cleaned JPEG can use a compact JPEG when lossless PNG exceeds the limit");
    encodings.length = 0;
    canvas.toBlob = (callback, type, quality) => {
      encodings.push([type, quality]);
      callback(type === "image/png" ? new Blob([], { type }) : new Blob(["jpeg pixels"], { type }));
    };
    const emptyPng = await createCleanChatImage(new TestFile(["source"], "phone.heic", { type: "image/heic" }), "converted");
    assert.equal(emptyPng.type, "image/jpeg", "A zero-byte PNG encoding can fall back to a nonempty clean JPEG");
    assert.deepEqual(encodings, [["image/png", undefined], ["image/jpeg", 0.88]]);
    canvas.toBlob = (callback, type, quality) => {
      encodings.push([type, quality]);
      callback(type === "image/png" ? new Blob([new Uint8Array(10 * 1024 * 1024 + 1)], { type }) : new Blob(["jpeg pixels"], { type }));
    };
    encodings.length = 0;
    await assert.rejects(createCleanChatImage(new TestFile(["source"], "graphic.png", { type: "image/png" })), /too large to send/);
    assert.deepEqual(encodings, [["image/png", undefined]], "A transparent PNG is not silently flattened into JPEG");
    assert.equal(canvas.width, 0, "Canvas memory is released after an encoding failure");
    global.createImageBitmap = async () => ({ width: 20000, height: 10000, close: () => { bitmapClosed = true; } });
    bitmapClosed = false;
    await assert.rejects(
      createCleanChatImage(new TestFile(["synthetic source bytes"], "large.heic", { type: "image/heic" }), "converted"),
      /too large to prepare safely/,
    );
    assert.equal(bitmapClosed, true, "Oversized decoded images also release browser memory");

    console.log("PASS HEIC/HEIF/AVIF normalization: high-resolution photos resize and use a clean JPEG fallback when needed; unsafe inputs remain blocked.");
  } finally {
    if (originalFile === undefined) delete global.File;
    else global.File = originalFile;
    if (originalBitmap === undefined) delete global.createImageBitmap;
    else global.createImageBitmap = originalBitmap;
    if (originalDocument === undefined) delete global.document;
    else global.document = originalDocument;
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
