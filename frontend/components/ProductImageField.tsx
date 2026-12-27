"use client";

import { useEffect, useRef, useState } from "react";
import { Camera, FolderOpen, ImagePlus, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { useTranslation } from "@/components/I18nProvider";
import { useToast } from "@/components/Toast";
import { compressImage } from "@/lib/productImage";

// Photo picker for the product form (audit 46): two explicit sources —
// "Take photo" (device camera via getUserMedia, capture still) and
// "Select from file" (file picker). Both go through the same
// compressImage validation/resize as before. `src` is whatever should be
// previewed; choosing reports a compressed data URL, remove reports null.
export function ProductImageField({ src, onChange }: { src: string | null; onChange: (dataUrl: string | null) => void }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [cameraOpen, setCameraOpen] = useState(false);
  const { show } = useToast();
  const { t } = useTranslation();

  function stopCamera() {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    setCameraOpen(false);
  }

  // Always release the camera when the form unmounts.
  useEffect(() => () => streamRef.current?.getTracks().forEach((track) => track.stop()), []);

  async function openCamera() {
    if (!navigator.mediaDevices?.getUserMedia) {
      show(t("productImage.cameraUnavailable"), "error");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment" },
        audio: false,
      });
      streamRef.current = stream;
      setCameraOpen(true);
      // Video element mounts after state change; attach next frame.
      requestAnimationFrame(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play().catch(() => {});
        }
      });
    } catch {
      show(t("productImage.cameraUnavailable"), "error");
    }
  }

  async function capturePhoto() {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0) return;
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(video, 0, 0);
    stopCamera();
    try {
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.92));
      if (!blob) throw new Error(t("productImage.errUse"));
      onChange(await compressImage(new File([blob], "photo.jpg", { type: "image/jpeg" })));
    } catch (err) {
      show(err instanceof Error ? err.message : t("productImage.errUse"), "error");
    }
  }

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      onChange(await compressImage(file));
    } catch (err) {
      show(err instanceof Error ? err.message : t("productImage.errUse"), "error");
    }
  }

  return (
    <section aria-label={t("productImage.aria")} className="flex flex-col gap-3">
      <div className="flex items-center gap-4">
        <div className="flex h-24 w-24 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-border bg-surface-muted">
          {src ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={src} alt={t("productImage.alt")} className="h-full w-full object-cover" />
          ) : (
            <ImagePlus className="h-7 w-7 text-foreground/30" aria-hidden="true" />
          )}
        </div>
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="secondary" onClick={openCamera}>
              <Camera className="h-4 w-4" aria-hidden="true" />
              {src ? t("productImage.retakePhoto") : t("productImage.takePhoto")}
            </Button>
            <Button type="button" variant="secondary" onClick={() => inputRef.current?.click()}>
              <FolderOpen className="h-4 w-4" aria-hidden="true" />
              {t("productImage.selectFromFile")}
            </Button>
            {src && (
              <Button type="button" variant="ghost" onClick={() => onChange(null)}>
                <Trash2 className="h-4 w-4" aria-hidden="true" /> {t("productImage.remove")}
              </Button>
            )}
          </div>
          <p className="text-xs text-foreground-muted">{t("productImage.hint")}</p>
          <input ref={inputRef} tabIndex={-1} type="file" accept="image/*" className="sr-only" aria-label={t("productImage.fileAria")} onChange={onFile} />
        </div>
      </div>

      {cameraOpen && (
        <div className="flex flex-col gap-2 rounded-xl border border-border bg-surface-muted p-3" role="dialog" aria-label={t("productImage.takePhoto")}>
          <video ref={videoRef} playsInline muted className="max-h-72 w-full rounded-lg bg-black object-contain" />
          <div className="flex flex-wrap gap-2">
            <Button type="button" onClick={capturePhoto}>
              <Camera className="h-4 w-4" aria-hidden="true" /> {t("productImage.capture")}
            </Button>
            <Button type="button" variant="ghost" onClick={stopCamera}>
              <X className="h-4 w-4" aria-hidden="true" /> {t("productImage.cancelCamera")}
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
