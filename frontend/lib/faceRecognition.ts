"use client";

// Offline face recognition engine (audit 63). Loads face-api.js + tiny
// models ONLY from this shop server (/models/*, downloaded once by
// scripts/download-face-models.sh) — no CDN, no cloud, works offline.
// If the model files are missing, loadFaceEngine() rejects with
// FaceModelMissingError so the UI can show setup help instead of faking.

export class FaceModelMissingError extends Error {
  constructor() {
    super("Face recognition models are not installed on this shop computer yet.");
    this.name = "FaceModelMissingError";
  }
}

/* eslint-disable @typescript-eslint/no-explicit-any */
type FaceApi = any;

let enginePromise: Promise<FaceApi> | null = null;

async function loadScript(src: string): Promise<void> {
  const res = await fetch(src, { method: "HEAD" }).catch(() => null);
  if (!res || !res.ok) throw new FaceModelMissingError();
  await new Promise<void>((resolve, reject) => {
    const el = document.createElement("script");
    el.src = src;
    el.onload = () => resolve();
    el.onerror = () => reject(new FaceModelMissingError());
    document.head.appendChild(el);
  });
}

export function loadFaceEngine(): Promise<FaceApi> {
  if (!enginePromise) {
    enginePromise = (async () => {
      const w = window as unknown as { faceapi?: FaceApi };
      if (!w.faceapi) await loadScript("/models/face-api.min.js");
      const faceapi = w.faceapi;
      if (!faceapi) throw new FaceModelMissingError();
      try {
        await Promise.all([
          faceapi.nets.tinyFaceDetector.loadFromUri("/models"),
          faceapi.nets.faceLandmark68TinyNet.loadFromUri("/models"),
          faceapi.nets.faceRecognitionNet.loadFromUri("/models"),
        ]);
      } catch {
        throw new FaceModelMissingError();
      }
      return faceapi;
    })().catch((err) => {
      enginePromise = null; // allow retry after models are installed
      throw err;
    });
  }
  return enginePromise;
}

const detectorOptions = (faceapi: FaceApi) =>
  // Small input size = fast on low-end shop PCs.
  new faceapi.TinyFaceDetectorOptions({ inputSize: 224, scoreThreshold: 0.5 });

export interface DetectedFace {
  descriptor: number[];
  score: number;
}

/** All faces in a video/image/canvas frame with descriptors. */
export async function detectFaces(
  input: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement
): Promise<DetectedFace[]> {
  const faceapi = await loadFaceEngine();
  const results = await faceapi
    .detectAllFaces(input, detectorOptions(faceapi))
    .withFaceLandmarks(true)
    .withFaceDescriptors();
  return (results as FaceApi[]).map((r) => ({
    descriptor: Array.from(r.descriptor as Float32Array),
    score: r.detection?.score ?? 0,
  }));
}

/** Descriptor from a photo data URL (enrollment). Null = no face found.
 *  Multiple faces: returns the largest/highest-score one only when a
 *  single clear face dominates; otherwise null so staff retake. */
export async function descriptorFromPhoto(dataUrl: string): Promise<number[] | null> {
  const img = new Image();
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error("Could not read that photo"));
    img.src = dataUrl;
  });
  const faces = await detectFaces(img);
  if (faces.length === 0) return null;
  faces.sort((a, b) => b.score - a.score);
  if (faces.length > 1 && faces[1].score > faces[0].score - 0.15) return null;
  return faces[0].descriptor;
}
