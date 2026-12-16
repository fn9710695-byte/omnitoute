"use client";

import { forwardRef, useImperativeHandle, useRef, useState } from "react";

const TYPES = ["image/jpeg", "image/png", "image/webp"];
const MAX = 8 * 1024 * 1024;

export interface UploadHandle {
  open(): void;
}

interface Props {
  busy: boolean;
  onFile: (f: File) => void;
}

export const UploadBox = forwardRef<UploadHandle, Props>(function UploadBox({ busy, onFile }, ref) {
  const input = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [drag, setDrag] = useState(false);

  useImperativeHandle(ref, () => ({ open: () => input.current?.click() }));

  function accept(f: File | undefined) {
    if (!f) return;
    const ext = f.name.split(".").pop()?.toLowerCase() ?? "";
    if (!TYPES.includes(f.type) && !["jpg", "jpeg", "png", "webp"].includes(ext)) return setError("Use a JPG, JPEG, PNG or WEBP image.");
    if (f.size > MAX) return setError("The image is larger than 8 MB. Crop it or take a smaller screenshot.");
    if (f.size === 0) return setError("The file is empty.");
    setError(null);
    if (preview) URL.revokeObjectURL(preview);
    setPreview(URL.createObjectURL(f));
    onFile(f);
  }

  return (
    <div>
      <label
        onDragOver={(e) => {
          e.preventDefault();
          setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDrag(false);
          accept(e.dataTransfer.files?.[0]);
        }}
        className={`flex min-h-36 cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed p-4 text-center transition-colors focus-within:ring-2 focus-within:ring-omni/30 ${
          drag ? "border-omni bg-omni/5" : "border-neutral-300 bg-neutral-50 hover:border-omni"
        }`}
      >
        <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" disabled={busy} onChange={(e) => accept(e.target.files?.[0])} />
        {preview ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={preview} alt="Uploaded screenshot" className="max-h-44 rounded-lg" />
        ) : (
          <>
            <span className="font-semibold text-omni">Choose a screenshot or drop it here</span>
            <span className="text-sm text-neutral-500">Google Maps, Apple Maps, WhatsApp, Zomato, Swiggy, Pidge, Uber, Ola and others. JPG, PNG or WEBP, up to 8 MB.</span>
          </>
        )}
      </label>
      {error && <p className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-700">{error}</p>}
      <p className="mt-2 text-xs text-neutral-500">
        Text is read on our server and the image is deleted straight away. Coordinates printed in the screenshot are used exactly; a pin with no text can only be approximate.
      </p>
    </div>
  );
});
