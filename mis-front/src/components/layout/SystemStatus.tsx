"use client";
import { useState } from "react";
import { HardDrive, RefreshCw } from "lucide-react";
import { useSyncWidget } from "@/sync/useSyncWidget";
import { formatBytes } from "@/storage/storageMonitor";
import { runQueueSyncOnce } from "@/sync/syncEngine";
import { useLanguage } from "../../../app/context/LanguageContext";

export default function SystemStatus() {
  const { online, queueCount, queueFailed, queueError, syncing, storage, refreshStorage, refreshQueue } = useSyncWidget();
  const [refreshing, setRefreshing] = useState(false);
  const { t, tr } = useLanguage();
  const text = (key: string) => t(`dashboardDesign.${key}`);
  const percent = storage.quota > 0 ? Math.min(100, storage.usage / storage.quota * 100) : 0;
  return <div className="sidebar-system-status">
    <div className="sidebar-system-title"><span className="flex items-center gap-1.5"><HardDrive size={12} />{text("deviceStorage")}</span><button type="button" aria-label={text("refreshStorage")} disabled={refreshing} onClick={() => { setRefreshing(true); void refreshStorage({ aggressive: true }).finally(() => setRefreshing(false)); }}><RefreshCw size={11} className={refreshing ? "animate-spin" : ""} /></button></div>
    <div className="sidebar-storage-bar" aria-hidden="true"><span style={{ width: `${percent}%`, background: storage.critical ? "#c97160" : undefined }} /></div>
    <p>{storage.supported ? `${formatBytes(storage.usage)} / ${formatBytes(storage.quota)}` : text("storageUnavailable")}</p>
    <div className="sidebar-sync-row"><span>{text("queue")}</span><button type="button" disabled={!online || syncing || queueCount === 0} title={queueError ? tr(queueError) : text("retrySync")} onClick={() => { void runQueueSyncOnce().finally(() => refreshQueue()); }}>{syncing ? text("syncing") : queueCount > 0 ? queueCount : text("noQueue")}</button></div>
    {queueFailed > 0 && <p className="mt-2 text-red-500" title={queueError || undefined}>{text("syncIssues")}: {queueFailed}</p>}
  </div>;
}
