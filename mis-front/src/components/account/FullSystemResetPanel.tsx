"use client";

import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, DatabaseZap, LoaderCircle, ShieldAlert, X } from "lucide-react";
import { useLanguage } from "../../../app/context/LanguageContext";
import {
  purgeBrowserApplicationData,
  releaseSystemResetAuthGuard,
  systemResetExecute,
  systemResetPrepare,
  systemResetPreview,
  systemResetStatus,
  type PreparedSystemReset,
  type SystemResetPreview,
  type SystemResetProgress,
} from "@/modules/system-reset/system-reset";

function formatCount(value: number): string {
  return new Intl.NumberFormat("en-US").format(Math.max(0, value));
}

function formatElapsed(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(remainder).padStart(2, "0")}`;
}

function errorMessage(error: unknown): string {
  return error instanceof Error && error.message ? error.message : "The full system reset failed.";
}

export default function FullSystemResetPanel() {
  const { tr } = useLanguage();
  const [open, setOpen] = useState(false);
  const [preview, setPreview] = useState<SystemResetPreview | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [preparing, setPreparing] = useState(false);
  const [prepared, setPrepared] = useState<PreparedSystemReset | null>(null);
  const [progress, setProgress] = useState<SystemResetProgress | null>(null);
  const [executing, setExecuting] = useState(false);
  const [countdown, setCountdown] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const confirmationText = preview?.confirmation_text || "FULL RESET";
  const canPrepare = password.length > 0 && confirmation === confirmationText && !preparing;
  const canExecute =
    Boolean(prepared) &&
    countdown <= 0 &&
    !executing &&
    progress?.status !== "failed" &&
    progress?.status !== "completed";
  const displayProgress = Math.min(100, Math.max(0, Number(progress?.progress ?? 0)));

  const phaseLabel = useMemo(() => {
    const phase = progress?.phase || (prepared ? "confirmation" : "preview");
    const labels: Record<string, string> = {
      preview: "Review reset scope",
      confirmation: "Safety confirmation",
      preflight: "Validating system",
      database: "Clearing database",
      uploads: "Deleting uploaded files",
      server_cache: "Clearing server cache",
      verification: "Verifying reset",
      completed: "Reset completed",
      failed: "Reset failed",
    };
    return tr(labels[phase] || phase);
  }, [prepared, progress?.phase, tr]);

  useEffect(() => {
    if (!prepared) {
      setCountdown(0);
      return;
    }

    const update = () => {
      const remaining = Math.max(0, Math.ceil((Date.parse(prepared.not_before) - Date.now()) / 1000));
      setCountdown(remaining);
    };
    update();
    const timer = window.setInterval(update, 250);
    return () => window.clearInterval(timer);
  }, [prepared]);

  useEffect(() => {
    if (!executing || !startedAt) return;
    const update = () => setElapsed(Math.max(0, Math.floor((Date.now() - startedAt) / 1000)));
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [executing, startedAt]);

  useEffect(() => {
    if (!executing || !prepared) return;
    let cancelled = false;

    const poll = async () => {
      try {
        const next = await systemResetStatus(prepared);
        if (!cancelled) {
          setProgress(next);
          if (next.status === "failed") {
            releaseSystemResetAuthGuard();
            setExecuting(false);
            setError(next.error || next.message || "The full system reset failed.");
          }
        }
      } catch {
        // The execute request remains authoritative while transient polling fails.
      }
    };

    void poll();
    const timer = window.setInterval(() => void poll(), 500);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [executing, prepared]);

  useEffect(() => {
    if (!executing || progress?.status !== "completed" || !progress.epoch) return;

    const timer = window.setTimeout(() => {
      void purgeBrowserApplicationData(progress.epoch as string);
    }, 3000);

    return () => window.clearTimeout(timer);
  }, [executing, progress?.epoch, progress?.status]);

  const openReset = async () => {
    setOpen(true);
    setLoadingPreview(true);
    setError(null);
    try {
      setPreview(await systemResetPreview());
    } catch (nextError) {
      setError(errorMessage(nextError));
    } finally {
      setLoadingPreview(false);
    }
  };

  const closeReset = () => {
    if (executing) return;
    setOpen(false);
    setPreview(null);
    setPassword("");
    setConfirmation("");
    setPrepared(null);
    setProgress(null);
    setError(null);
    setElapsed(0);
    setStartedAt(null);
  };

  const prepareReset = async () => {
    if (!canPrepare) return;
    setPreparing(true);
    setError(null);
    try {
      const next = await systemResetPrepare({
        currentPassword: password,
        confirmation,
      });
      setPrepared(next);
      setProgress({
        run_id: next.run_id,
        status: "prepared",
        phase: "confirmation",
        progress: 0,
        message: "Confirmation accepted. Waiting for the safety countdown.",
        current_item: null,
        completed_items: 0,
        total_items: 0,
        prepared_at: new Date().toISOString(),
        not_before: next.not_before,
        expires_at: next.expires_at,
        started_at: null,
        completed_at: null,
        epoch: null,
        error: null,
      });
      setPassword("");
    } catch (nextError) {
      setError(errorMessage(nextError));
    } finally {
      setPreparing(false);
    }
  };

  const executeReset = async () => {
    if (!prepared || !canExecute) return;
    setExecuting(true);
    setStartedAt(Date.now());
    setElapsed(0);
    setError(null);

    try {
      const completed = await systemResetExecute(prepared);
      setProgress(completed);
      if (!completed.epoch) {
        throw new Error("The server did not return the new reset epoch.");
      }
    } catch (nextError) {
      setError(errorMessage(nextError));
      try {
        const latest = await systemResetStatus(prepared);
        setProgress(latest);
        if (latest.status === "failed" || latest.status === "prepared") {
          releaseSystemResetAuthGuard();
          setExecuting(false);
        }
      } catch {
        // The reset may still be running after a transient network failure.
        // Keep polling and keep auth redirects suspended until its state is known.
      }
    }
  };

  return (
    <>
      <section className="overflow-hidden rounded-2xl border border-rose-300 bg-gradient-to-br from-rose-50 via-white to-amber-50 shadow-sm dark:border-rose-500/35 dark:from-rose-950/25 dark:via-[#12121a] dark:to-amber-950/15">
        <div className="flex flex-col gap-5 p-5 md:flex-row md:items-center md:justify-between md:p-6">
          <div className="flex items-start gap-4">
            <div className="rounded-2xl bg-rose-600 p-3 text-white shadow-lg shadow-rose-600/20">
              <DatabaseZap className="h-6 w-6" />
            </div>
            <div>
              <div className="text-xs font-bold uppercase tracking-[0.18em] text-rose-600 dark:text-rose-300">
                {tr("Danger Zone")}
              </div>
              <h3 className="mt-1 text-xl font-semibold text-slate-950 dark:text-white">{tr("Full System Reset")}</h3>
              <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-600 dark:text-slate-300">
                {tr("Permanently remove every business record, uploaded file, session, token, server cache, offline queue, and PWA cache. Users, roles, permissions, and their assignments are preserved.")}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void openReset()}
            className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-rose-600 px-5 py-3 text-sm font-semibold text-white shadow-lg shadow-rose-600/20 transition hover:bg-rose-700 focus:outline-none focus:ring-4 focus:ring-rose-500/20"
          >
            <ShieldAlert className="h-4 w-4" />
            {tr("Reset All System Data")}
          </button>
        </div>
      </section>

      {open ? (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-sm">
          <div className="max-h-[92vh] w-full max-w-3xl overflow-y-auto rounded-3xl border border-rose-200 bg-white shadow-2xl dark:border-rose-500/30 dark:bg-[#101018]">
            <div className="sticky top-0 z-10 flex items-start justify-between gap-4 border-b border-slate-200 bg-white/95 px-6 py-5 backdrop-blur dark:border-[#2a2a3e] dark:bg-[#101018]/95">
              <div>
                <div className="text-xs font-bold uppercase tracking-[0.18em] text-rose-600 dark:text-rose-300">
                  {tr("Irreversible operation")}
                </div>
                <h2 className="mt-1 text-2xl font-semibold text-slate-950 dark:text-white">{tr("Full System Reset")}</h2>
              </div>
              <button
                type="button"
                onClick={closeReset}
                disabled={executing}
                className="rounded-xl p-2 text-slate-500 transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40 dark:hover:bg-[#1a1a2e]"
                aria-label={tr("Close")}
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-6 p-6">
              {loadingPreview ? (
                <div className="flex min-h-48 items-center justify-center gap-3 text-slate-600 dark:text-slate-300">
                  <LoaderCircle className="h-5 w-5 animate-spin" />
                  {tr("Inspecting system data...")}
                </div>
              ) : null}

              {!loadingPreview && preview ? (
                <>
                  <div className="grid gap-3 sm:grid-cols-3">
                    {[
                      ["Database records", formatCount(preview.records_to_clear)],
                      ["Database tables", formatCount(preview.tables_to_clear)],
                      ["Uploaded files", formatCount(preview.files_to_clear)],
                    ].map(([label, value]) => (
                      <div key={label} className="rounded-2xl border border-slate-200 bg-slate-50 p-4 dark:border-[#2a2a3e] dark:bg-[#0a0a0f]">
                        <div className="text-2xl font-semibold text-slate-950 dark:text-white">{value}</div>
                        <div className="mt-1 text-xs font-medium uppercase tracking-wide text-slate-500">{tr(label)}</div>
                      </div>
                    ))}
                  </div>

                  <div className="rounded-2xl border border-rose-200 bg-rose-50 p-4 dark:border-rose-500/30 dark:bg-rose-500/10">
                    <div className="flex items-start gap-3">
                      <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600 dark:text-rose-300" />
                      <div className="space-y-2 text-sm leading-6 text-rose-900 dark:text-rose-100">
                        <p className="font-semibold">{tr("No backup will be created. This reset cannot be undone.")}</p>
                        <p>{tr("All current users will be signed out. Every connected PWA will erase its local database and caches when it detects the new reset version.")}</p>
                        <p>{tr("A device that is currently offline will be erased automatically when it reconnects, before it is allowed to synchronize.")}</p>
                      </div>
                    </div>
                  </div>

                  {!prepared ? (
                    <div className="space-y-5 rounded-2xl border border-slate-200 p-5 dark:border-[#2a2a3e]">
                      <label className="block space-y-2">
                        <span className="text-sm font-semibold text-slate-800 dark:text-slate-200">{tr("Current Password")}</span>
                        <input
                          type="password"
                          autoComplete="current-password"
                          value={password}
                          onChange={(event) => setPassword(event.target.value)}
                          className="w-full rounded-xl border border-slate-300 bg-white px-4 py-3 text-slate-950 outline-none transition focus:border-rose-400 focus:ring-4 focus:ring-rose-500/10 dark:border-[#2a2a3e] dark:bg-[#0a0a0f] dark:text-white"
                        />
                      </label>

                      <label className="block space-y-2">
                        <span className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                          {tr("Type")} <span className="font-mono text-rose-600 dark:text-rose-300">{confirmationText}</span> {tr("to continue")}
                        </span>
                        <input
                          type="text"
                          value={confirmation}
                          onChange={(event) => setConfirmation(event.target.value)}
                          className="w-full rounded-xl border border-slate-300 bg-white px-4 py-3 font-mono text-slate-950 outline-none transition focus:border-rose-400 focus:ring-4 focus:ring-rose-500/10 dark:border-[#2a2a3e] dark:bg-[#0a0a0f] dark:text-white"
                        />
                      </label>

                      <button
                        type="button"
                        disabled={!canPrepare}
                        onClick={() => void prepareReset()}
                        className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-slate-950 px-5 py-3 text-sm font-semibold text-white transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40 dark:bg-white dark:text-slate-950 dark:hover:bg-slate-200"
                      >
                        {preparing ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <ShieldAlert className="h-4 w-4" />}
                        {preparing ? tr("Verifying...") : tr("Verify and Start Safety Countdown")}
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-5 rounded-2xl border border-slate-200 p-5 dark:border-[#2a2a3e]">
                      <div className="flex items-center justify-between gap-4">
                        <div>
                          <div className="text-sm font-semibold text-slate-950 dark:text-white">{phaseLabel}</div>
                          <div className="mt-1 text-sm text-slate-500 dark:text-slate-400">{tr(progress?.message || "Ready for final confirmation.")}</div>
                        </div>
                        <div className="font-mono text-sm font-semibold text-slate-700 dark:text-slate-200">
                          {executing ? formatElapsed(elapsed) : countdown > 0 ? `${countdown}s` : `${displayProgress}%`}
                        </div>
                      </div>

                      <div className="h-3 overflow-hidden rounded-full bg-slate-200 dark:bg-[#262638]">
                        <div
                          className={`h-full rounded-full transition-[width] duration-500 ${progress?.status === "failed" ? "bg-rose-600" : progress?.status === "completed" ? "bg-emerald-500" : "bg-gradient-to-r from-rose-600 via-orange-500 to-amber-400"}`}
                          style={{ width: `${executing ? Math.max(3, displayProgress) : countdown > 0 ? ((prepared.countdown_seconds - countdown) / prepared.countdown_seconds) * 100 : displayProgress}%` }}
                        />
                      </div>

                      {progress?.current_item ? (
                        <div className="truncate rounded-xl bg-slate-100 px-3 py-2 font-mono text-xs text-slate-600 dark:bg-[#0a0a0f] dark:text-slate-300">
                          {progress.current_item}
                        </div>
                      ) : null}

                      {executing && progress?.total_items ? (
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                          {tr("Completed items")}: {formatCount(progress.completed_items)} / {formatCount(progress.total_items)}
                        </div>
                      ) : null}

                      <button
                        type="button"
                        disabled={!canExecute}
                        onClick={() => void executeReset()}
                        className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-rose-600 px-5 py-3 text-sm font-semibold text-white shadow-lg shadow-rose-600/20 transition hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        {executing ? (
                          <LoaderCircle className="h-4 w-4 animate-spin" />
                        ) : progress?.status === "completed" ? (
                          <CheckCircle2 className="h-4 w-4" />
                        ) : (
                          <DatabaseZap className="h-4 w-4" />
                        )}
                        {executing
                          ? progress?.status === "completed"
                            ? tr("Reset complete. Signing out safely...")
                            : tr("Resetting system...")
                          : countdown > 0
                            ? `${tr("Final reset available in")} ${countdown}s`
                            : tr("Permanently Reset Everything")}
                      </button>
                    </div>
                  )}
                </>
              ) : null}

              {error ? (
                <div className="rounded-2xl border border-rose-300 bg-rose-50 p-4 text-sm text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-100">
                  <div className="font-semibold">{tr("Reset error")}</div>
                  <div className="mt-1">{tr(error)}</div>
                </div>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
