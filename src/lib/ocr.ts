import "server-only";
import path from "node:path";
import sharp from "sharp";
import { createWorker, type Worker } from "tesseract.js";

// OCR runs inside the app (Tesseract, open source) with bundled English data:
// no outside OCR service and no extra API key.

const LANG_PATH = path.join(process.cwd(), "node_modules", "@tesseract.js-data", "eng", "4.0.0_best_int");
let workerPromise: Promise<Worker> | null = null;

function worker(): Promise<Worker> {
  workerPromise ??= createWorker("eng", 1, { langPath: LANG_PATH, gzip: true, cachePath: "/tmp/omni-tesseract" }).catch((e) => {
    workerPromise = null;
    throw e;
  });
  return workerPromise;
}

export const MAX_BYTES = 8 * 1024 * 1024;
export const ALLOWED = ["image/jpeg", "image/png", "image/webp"] as const;

/** Check the real file type from its first bytes, not just the name or the browser's claim. */
export function sniffImageType(buf: Buffer): (typeof ALLOWED)[number] | null {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (buf.subarray(0, 4).toString("ascii") === "RIFF" && buf.subarray(8, 12).toString("ascii") === "WEBP") return "image/webp";
  return null;
}

export interface OcrResult {
  text: string;
  width: number;
  height: number;
  ms: number;
}

/** Prepare a screenshot for OCR: fix rotation, greyscale, enlarge small images, stretch contrast. */
async function prepare(buf: Buffer, invert: boolean): Promise<{ png: Buffer; width: number; height: number }> {
  const img = sharp(buf, { limitInputPixels: 40_000_000 }).rotate();
  const meta = await img.metadata();
  const w = meta.width ?? 0;
  const h = meta.height ?? 0;
  if (!w || !h) throw new Error("Could not read the image size");
  let p = img.greyscale();
  if (Math.max(w, h) < 1400) p = p.resize({ width: Math.round(w * 2), kernel: "lanczos3" });
  else if (Math.max(w, h) > 4000) p = p.resize({ width: Math.round((w * 4000) / Math.max(w, h)) });
  p = p.normalise();
  if (invert) p = p.negate({ alpha: false });
  return { png: await p.png().toBuffer(), width: w, height: h };
}

export async function ocr(buf: Buffer): Promise<OcrResult> {
  const t0 = Date.now();
  const w = await worker();
  const first = await prepare(buf, false);
  let text = (await w.recognize(first.png)).data.text ?? "";
  // Light text on dark backgrounds (night-mode apps) can read better inverted.
  if ((text.match(/[a-z]/gi)?.length ?? 0) < 25) {
    const inv = await prepare(buf, true);
    const t2 = (await w.recognize(inv.png)).data.text ?? "";
    if ((t2.match(/[a-z0-9]/gi)?.length ?? 0) > (text.match(/[a-z0-9]/gi)?.length ?? 0)) text = t2;
  }
  return { text: text.trim(), width: first.width, height: first.height, ms: Date.now() - t0 };
}
