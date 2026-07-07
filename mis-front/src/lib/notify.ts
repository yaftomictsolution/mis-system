"use client";

import type { TranslationParams } from "@/i18n/types";

export type ToastType = "success" | "error" | "info";

export type ToastPayload = {
  id?: string;
  type: ToastType;
  message: string;
  duration_ms?: number;
  translation_key?: string;
  translation_fallback?: string;
  translation_params?: TranslationParams;
  translation_count?: number;
};

export const TOAST_EVENT_NAME = "app:toast";

function dispatchToast(payload: ToastPayload) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<ToastPayload>(TOAST_EVENT_NAME, { detail: payload }));
}

export function notify(type: ToastType, message: string, duration_ms?: number) {
  dispatchToast({
    id: typeof crypto !== "undefined" ? crypto.randomUUID() : String(Date.now()),
    type,
    message,
    duration_ms,
  });
}

export function notifySuccess(message: string, duration_ms?: number) {
  notify("success", message, duration_ms);
}

export function notifyError(message: string, duration_ms?: number) {
  notify("error", message, duration_ms);
}

export function notifyInfo(message: string, duration_ms?: number) {
  notify("info", message, duration_ms);
}

export function notifyTranslated(
  type: ToastType,
  translationKey: string,
  translationFallback: string,
  options?: {
    params?: TranslationParams;
    count?: number;
    duration_ms?: number;
  }
) {
  dispatchToast({
    id: typeof crypto !== "undefined" ? crypto.randomUUID() : String(Date.now()),
    type,
    message: translationFallback,
    duration_ms: options?.duration_ms,
    translation_key: translationKey,
    translation_fallback: translationFallback,
    translation_params: options?.params,
    translation_count: options?.count,
  });
}

