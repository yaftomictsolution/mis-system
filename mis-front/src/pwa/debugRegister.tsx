"use client";

import { useEffect } from "react";

const SW_ENABLED =
  process.env.NEXT_PUBLIC_ENABLE_SW === "true" &&
  (process.env.NODE_ENV === "production" || process.env.NEXT_PUBLIC_ENABLE_SW_IN_DEV === "true");
const SW_CONTROLLED_RELOAD_KEY = "mis_sw_controlled_reload_v1";
const SW_SCRIPT_VERSION = process.env.NEXT_PUBLIC_APP_CACHE_VERSION?.trim() || "dev";
const SW_SCRIPT_URL = `/sw.js?v=${encodeURIComponent(SW_SCRIPT_VERSION)}`;

async function hasReachableWorkboxScript(): Promise<boolean> {
  try {
    const swRes = await fetch(SW_SCRIPT_URL, { cache: "no-store" });
    if (!swRes.ok) return false;

    const swText = await swRes.text();
    const match = swText.match(/workbox-[a-z0-9]+\.js/i);
    if (!match) return true;

    const workboxRes = await fetch(`/${match[0]}`, { cache: "no-store" });
    return workboxRes.ok;
  } catch {
    return false;
  }
}

async function unregisterAllServiceWorkers(): Promise<void> {
  if (!("serviceWorker" in navigator)) return;
  const regs = await navigator.serviceWorker.getRegistrations();
  await Promise.all(regs.map((reg) => reg.unregister()));
}

async function clearAllCaches(): Promise<void> {
  if (!("caches" in window)) return;
  const names = await caches.keys();
  await Promise.all(names.map((name) => caches.delete(name)));
}

async function waitForReadyRegistration(): Promise<ServiceWorkerRegistration | null> {
  if (!("serviceWorker" in navigator)) return null;
  try {
    return await navigator.serviceWorker.ready;
  } catch {
    return null;
  }
}

export default function DebugRegister() {
  useEffect(() => {
    if (!SW_ENABLED) {
      void (async () => {
        await unregisterAllServiceWorkers();
        await clearAllCaches();
        sessionStorage.removeItem(SW_CONTROLLED_RELOAD_KEY);
      })();
      return;
    }

    if (!('serviceWorker' in navigator)) {
      console.warn('DebugRegister: serviceWorker not available in navigator');
      return;
    }

    void (async () => {
      try {
        const isOnline = typeof navigator === "undefined" ? true : navigator.onLine;
        const existing = await navigator.serviceWorker.getRegistration();

        if (isOnline) {
          const healthy = await hasReachableWorkboxScript();
          if (!healthy) {
            console.warn("DebugRegister: broken SW bundle detected, resetting SW + caches");
            await unregisterAllServiceWorkers();
            await clearAllCaches();
          }
        }

        const reg = await navigator.serviceWorker.register(SW_SCRIPT_URL, {
          scope: "/",
          updateViaCache: "none",
        });
        await reg.update().catch(() => undefined);
        const readyReg = (await waitForReadyRegistration()) ?? reg;

        // An active worker does not always control the current tab until the next load.
        // Force a one-time reload so offline navigation/refresh runs under SW control.
        if (!navigator.serviceWorker.controller) {
          const hasActiveWorker = Boolean(readyReg.active || readyReg.waiting || existing?.active);
          if (hasActiveWorker && sessionStorage.getItem(SW_CONTROLLED_RELOAD_KEY) !== "1") {
            sessionStorage.setItem(SW_CONTROLLED_RELOAD_KEY, "1");
            window.location.reload();
            return;
          }
        } else {
          sessionStorage.setItem(SW_CONTROLLED_RELOAD_KEY, "1");
        }

        console.info("DebugRegister: service worker ready", readyReg);
      } catch (err) {
        console.error("DebugRegister: registration failed", err);
      }
    })();
  }, []);

  return null;
}
