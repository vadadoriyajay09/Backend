const express = require("express");
const { GetObjectCommand } = require("@aws-sdk/client-s3");
const { getSignedUrl } = require("@aws-sdk/s3-request-presigner");
const { getRailwayS3, getRailwayBucket } = require("../utils/s3");

const { variant } = require("../utils/imageVariants");
const router = express.Router();
router.use(require("../middleware/storefront").limit(300));

const PRESIGN_EXPIRES_SECONDS = 3600;

// GET /media/Nutrajun/<folder>/<file>
// Public image variants use a bounded cache. Originals use short-lived signed redirects.
router.get("/*", async (req, res) => {
  const key = req.params[0];

  if (!key || !key.startsWith("Nutrajun/") || key.split("/").includes("..")) {
    return res.status(404).json({ success: false, message: "Not found" });
  }

  if (!/^Nutrajun\/(products?|banners?|category-banner|offer-banner|blog-photo|gallery|reviews)\//.test(key))
    return res.sendStatus(404);
  res.set("Cross-Origin-Resource-Policy", "cross-origin");
  if (req.query.w) {
    try {
      const buffer = await variant(key, Number(req.query.w));
      if (buffer) {
        const immutable = /\/\d{13}-/.test(key);
        return res.set("Cache-Control", immutable ? "public, max-age=2592000, immutable" : "public, max-age=3600")
          .type("image/webp").send(buffer);
      }
    } catch { /* Serve the original when a source image cannot be converted. */ }
  }
  try {
    const url = await getSignedUrl(
      getRailwayS3(),
      new GetObjectCommand({ Bucket: getRailwayBucket(), Key: key }),
      { expiresIn: PRESIGN_EXPIRES_SECONDS }
    );
    // helmet's default same-origin CORP would block cross-origin <img>/<video>
    res.set("Cross-Origin-Resource-Policy", "cross-origin");
    // cache the redirect for less than the presigned URL lifetime
    res.set("Cache-Control", "public, max-age=600");
    return res.redirect(302, url);
  } catch (error) {
    console.error("Media presign failed:", error.message);
    return res.status(500).json({ success: false, message: "Unable to load media" });
  }
});

module.exports = router;
