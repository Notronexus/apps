"use client";

import { useEffect } from "react";

// Meldet den Service Worker an, der die App für den Offline-Betrieb zwischenspeichert.
// Nur in der gebauten Version, damit beim Entwickeln nichts veraltet aus dem Zwischenspeicher kommt.
export function ServiceWorkerRegistration() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
    navigator.serviceWorker.register(`${basePath}/sw.js`, { scope: `${basePath}/` }).catch(() => {});
  }, []);

  return null;
}
