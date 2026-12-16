import { NextResponse } from "next/server";
import { analyzeText } from "@/lib/analyze";
import { MAX_BYTES, ocr, sniffImageType } from "@/lib/ocr";
import { badRequest, limited } from "@/lib/server/http";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(req: Request) {
  const tooMany = limited(req, "screenshot", 10);
  if (tooMany) return tooMany;
  const form = await req.formData().catch(() => null);
  const file = form?.get("image");
  if (!(file instanceof File)) return badRequest("Attach the screenshot as the form field “image”.");
  if (file.size === 0) return badRequest("The file is empty.");
  if (file.size > MAX_BYTES) return NextResponse.json({ error: "The image is larger than 8 MB.", code: "TOO_LARGE" }, { status: 413 });

  const buf = Buffer.from(await file.arrayBuffer());
  const type = sniffImageType(buf);
  if (!type) return NextResponse.json({ error: "Upload a JPG, JPEG, PNG or WEBP image.", code: "UNSUPPORTED_TYPE" }, { status: 415 });

  const lat = Number(form!.get("lat"));
  const lng = Number(form!.get("lng"));
  const bias = Number.isFinite(lat) && Number.isFinite(lng) && (lat || lng) ? { lat, lng } : null;

  let text: string;
  let ocrMs: number;
  try {
    const r = await ocr(buf);
    text = r.text;
    ocrMs = r.ms;
  } catch (e) {
    console.error("ocr failed", e);
    return NextResponse.json({ error: "Couldn't read text from this image. Try a clearer screenshot.", code: "OCR_FAILED" }, { status: 422 });
  } finally {
    buf.fill(0); // the image is not stored
  }

  const analysis = await analyzeText(text, bias);
  return NextResponse.json({
    ...analysis,
    ocrMs,
    status: analysis.primary ? "OK" : analysis.serviceErrors.length ? "SERVICE_ERROR" : "NO_LOCATION_FOUND",
  });
}
