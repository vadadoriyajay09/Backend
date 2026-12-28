const sharp = require("sharp");
const { GetObjectCommand } = require("@aws-sdk/client-s3");
const { getRailwayS3, getRailwayBucket } = require("./s3");
const widths = new Set([160, 480, 800, 1200, 1920]);
const cached = new Map();
const pending = new Map();
const maxBytes = 24 * 1024 * 1024;
let bytes = 0;
sharp.cache({ memory: 16, files: 0, items: 32 });

async function resize(buffer, width) {
  if (!widths.has(width)) throw new Error("Unsupported size");
  const image = sharp(buffer, { limitInputPixels: 32000000 });
  const { format } = await image.metadata();
  if (!["jpeg", "png", "webp", "avif", "heif"].includes(format)) throw new Error("Unsupported format");
  return image.rotate().resize({ width, withoutEnlargement: true }).webp({ quality: 81 }).toBuffer();
}

async function load(key, width) {
  const object = await getRailwayS3().send(new GetObjectCommand({
    Bucket: getRailwayBucket(), Key: key
  }), { abortSignal: AbortSignal.timeout(10000) });
  if (!object.ContentLength || object.ContentLength > 10 * 1024 * 1024) {
    object.Body.destroy();
    throw new Error("Oversize image");
  }
  return resize(await object.Body.transformToByteArray(), width);
}

async function variant(key, width) {
  if (!widths.has(width)) return null;
  const id = width + ":" + key;
  const hit = cached.get(id);
  if (hit?.expires > Date.now()) return hit.buffer;
  if (hit) { cached.delete(id); bytes -= hit.buffer.length; }
  if (pending.has(id)) return pending.get(id);
  if (pending.size >= 4) return null;
  const job = load(key, width).then(buffer => {
    if (buffer.length <= maxBytes) {
      while (cached.size >= 200 || bytes + buffer.length > maxBytes) {
        const first = cached.keys().next().value;
        bytes -= cached.get(first).buffer.length;
        cached.delete(first);
      }
      cached.set(id, { buffer, expires: Date.now() + 3600000 });
      bytes += buffer.length;
    }
    return buffer;
  }).finally(() => pending.delete(id));
  pending.set(id, job);
  return job;
}
module.exports = { variant, resize };
