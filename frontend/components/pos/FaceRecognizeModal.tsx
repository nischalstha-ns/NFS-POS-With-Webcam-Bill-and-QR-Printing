"use client";

// POS "Recognize customer" (audit 63): live camera preview, on-device
// detection (throttled for low-end PCs), conservative match, candidate
// card — cashier must Confirm to attach, never auto-attached. Camera
// stops on close/match. Fully offline (local models only).
import { useEffect, useRef, useState } from "react";
import { ScanFace, X } from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { EntityAvatar, customerPhotoSrc } from "@/components/EntityAvatar";
import { useTranslation } from "@/components/I18nProvider";
import { tx } from "@/lib/advanced";
import { api, describeApiError } from "@/lib/api";
// faceRecognition (and the face-api script it loads) is dynamically
// imported in the effect below, only when recognition is opened —
// audit 66 problem 8. Nothing face-related ships in the POS bundle.
import { matchFaces, type FaceCandidate, type FaceMatch } from "@/lib/faceMatch";
import type { Customer } from "@/lib/types";

type Phase = "loading" | "missing" | "camera" | "nomatch" | "candidates" | "error";

export function FaceRecognizeModal({
  money,
  onConfirm,
  onClose,
}: {
  money: (n: number) => string;
  onConfirm: (customer: Customer) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<number | null>(null);
  const busyRef = useRef(false);
  const [phase, setPhase] = useState<Phase>("loading");
  const [matches, setMatches] = useState<FaceMatch[]>([]);
  const [faceCount, setFaceCount] = useState(0);
  const [error, setError] = useState("");

  function stopCamera() {
    if (timerRef.current) window.clearInterval(timerRef.current);
    timerRef.current = null;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
  }

  useEffect(() => {
    let cancelled = false;
    (async () => {
      let face: typeof import("@/lib/faceRecognition");
      try {
        face = await import("@/lib/faceRecognition");
      } catch {
        if (!cancelled) {
          setError(tx(t, "face.cameraError", "Camera could not be opened. Allow camera permission and try again."));
          setPhase("error");
        }
        return;
      }
      try {
        const [, enrolled] = await Promise.all([
          face.loadFaceEngine(),
          api.get<{ customers: FaceCandidate[] }>("/customers/face-descriptors"),
        ]);
        if (cancelled) return;
        if (!navigator.mediaDevices?.getUserMedia) throw new Error("camera");
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 } },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        streamRef.current = stream;
        setPhase("camera");
        requestAnimationFrame(() => {
          if (videoRef.current) {
            videoRef.current.srcObject = stream;
            void videoRef.current.play().catch(() => {});
          }
        });
        // Throttled detection (~2 fps) — kind to low-end shop PCs.
        timerRef.current = window.setInterval(async () => {
          if (busyRef.current || !videoRef.current || videoRef.current.readyState < 2) return;
          busyRef.current = true;
          try {
            const faces = await face.detectFaces(videoRef.current);
            if (cancelled) return;
            setFaceCount(faces.length);
            if (faces.length === 0) return;
            // Multiple faces: use the clearest; candidate card still
            // needs cashier Confirm, so no silent wrong attach.
            const best = [...faces].sort((a, b) => b.score - a.score)[0];
            const found = matchFaces(best.descriptor, enrolled.customers);
            if (found.length > 0) {
              stopCamera();
              setMatches(found);
              setPhase("candidates");
            }
          } catch {
            /* transient frame errors: keep scanning */
          } finally {
            busyRef.current = false;
          }
        }, 500);
      } catch (err) {
        if (cancelled) return;
        if (err instanceof face.FaceModelMissingError) setPhase("missing");
        else {
          setError(describeApiError(err, tx(t, "face.cameraError", "Camera could not be opened. Allow camera permission and try again.")));
          setPhase("error");
        }
      }
    })();
    return () => {
      cancelled = true;
      stopCamera();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function confirm(match: FaceMatch) {
    try {
      const customer = await api.post<Customer>(`/customers/${match.id}/face-recognize-confirm`, {});
      onConfirm(customer);
      onClose();
    } catch (err) {
      setError(describeApiError(err, tx(t, "face.confirmFailed", "Could not attach that customer.")));
      setPhase("error");
    }
  }

  return (
    <Modal title={tx(t, "face.title", "Recognize customer")} onClose={onClose} size="md">
      <div className="flex flex-col gap-4">
        {phase === "loading" && (
          <p className="py-8 text-center text-sm text-foreground-muted">
            {tx(t, "face.loading", "Loading offline face model…")}
          </p>
        )}
        {phase === "missing" && (
          <div className="rounded-xl bg-warning/10 p-4 text-sm text-foreground">
            <p className="font-semibold">{tx(t, "face.missingTitle", "Face models not installed yet")}</p>
            <p className="mt-1 text-foreground-muted">
              {tx(t, "face.missingHint", "On the shop computer run scripts/download-face-models.sh once (internet needed that one time), then restart. Recognition then works fully offline.")}
            </p>
          </div>
        )}
        {phase === "error" && <p role="alert" className="py-6 text-center text-sm text-danger">{error}</p>}
        {(phase === "camera" || phase === "nomatch") && (
          <>
            <div className="relative overflow-hidden rounded-xl bg-black">
              <video ref={videoRef} playsInline muted className="aspect-[4/3] w-full object-cover" />
              <p className="absolute inset-x-0 bottom-0 bg-black/60 px-3 py-2 text-center text-sm text-white">
                {faceCount === 0
                  ? tx(t, "face.lookAtCamera", "Customer le camera tira hernu — looking for a face…")
                  : faceCount > 1
                    ? tx(t, "face.multipleFaces", "{count} faces seen — matching the clearest one", { count: faceCount })
                    : tx(t, "face.matching", "Face seen — matching…")}
              </p>
            </div>
            <div className="flex gap-2">
              <Button type="button" variant="secondary" className="flex-1" onClick={() => { stopCamera(); setPhase("nomatch"); }}>
                {tx(t, "face.noMatchButton", "No match / stop")}
              </Button>
              <Button type="button" variant="ghost" onClick={onClose}>
                <X className="h-4 w-4" aria-hidden="true" /> {tx(t, "face.cancel", "Cancel")}
              </Button>
            </div>
          </>
        )}
        {phase === "nomatch" && (
          <p className="py-4 text-center text-sm text-foreground-muted">
            {tx(t, "face.noMatch", "No enrolled customer matched. Search by phone/name, or enroll the customer first (Customers → Edit → Face recognition).")}
          </p>
        )}
        {phase === "candidates" && (
          <div className="flex flex-col gap-3">
            <p className="flex items-center gap-2 text-sm font-medium text-foreground">
              <ScanFace className="h-5 w-5 text-brand" aria-hidden="true" />
              {tx(t, "face.candidateTitle", "Is this the customer? Confirm to attach — never automatic.")}
            </p>
            {matches.map((m) => (
              <div key={m.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-border p-3">
                <EntityAvatar name={m.name} src={customerPhotoSrc(m.imageFile)} size={56} />
                <div className="min-w-0 flex-1">
                  <p className="font-semibold text-foreground">{m.name}</p>
                  <p className="text-sm text-foreground-muted">{m.phone}</p>
                  <p className="text-sm">
                    {m.totalDue > 0 && <span className="font-semibold text-danger">{tx(t, "face.udharo", "Udharo: {amount}", { amount: money(m.totalDue) })} </span>}
                    {m.creditBalance > 0 && <span className="font-semibold text-success">{tx(t, "face.denaBaki", "Dena baki: {amount}", { amount: money(m.creditBalance) })}</span>}
                    {m.totalDue <= 0 && m.creditBalance <= 0 && <span className="text-foreground-muted">{tx(t, "face.noBalance", "No udharo / dena baki")}</span>}
                  </p>
                </div>
                <Button type="button" onClick={() => confirm(m)}>
                  {tx(t, "face.confirm", "Yes, this customer")}
                </Button>
              </div>
            ))}
            <Button type="button" variant="ghost" onClick={onClose}>
              {tx(t, "face.notThem", "Not them — cancel")}
            </Button>
          </div>
        )}
      </div>
    </Modal>
  );
}
