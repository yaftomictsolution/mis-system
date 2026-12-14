"use client";

import { useEffect, useRef } from "react";
import { runQueueSyncOnce, runSyncOnce } from "./syncEngine";

const QUEUE_POLL_MS = 10_000;
const VISIBLE_SYNC_COOLDOWN_MS = 30000;

export function useAutoSync() {
  const lastVisibleSyncAtRef = useRef(0);

  useEffect(() => {
    const triggerSync = (reason: "mount" | "online" | "queue" | "visible" | "poll") => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") {
        return;
      }

      if (reason === "visible" || reason === "poll") {
        const now = Date.now();
        if (now - lastVisibleSyncAtRef.current < VISIBLE_SYNC_COOLDOWN_MS) {
          return;
        }
        lastVisibleSyncAtRef.current = now;
      }

      void runSyncOnce();
    };

    const onOnline = () => {
      console.log("Back online -> syncing...");
      triggerSync("online");
    };

    const onVisible = () => {
      if (document.visibilityState === "visible") {
        triggerSync("visible");
      }
    };

    const onQueueChanged = () => {
      if (document.visibilityState !== "hidden") {
        void runQueueSyncOnce();
      }
    };

    window.addEventListener("online", onOnline);
    window.addEventListener("sync:queue:changed", onQueueChanged as EventListener);
    document.addEventListener("visibilitychange", onVisible);

    // Try once on mount.
    triggerSync("mount");

    // Keep writes moving without repeatedly starting the much heavier cache pull.
    const interval = window.setInterval(() => {
      if (document.visibilityState !== "hidden") {
        void runQueueSyncOnce();
      }
    }, QUEUE_POLL_MS);

    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("sync:queue:changed", onQueueChanged as EventListener);
      document.removeEventListener("visibilitychange", onVisible);
      window.clearInterval(interval);
    };
  }, []);
}

