"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useDispatch, useSelector } from "react-redux";
import { usePathname, useRouter } from "next/navigation";
import {
  AlertTriangle,
  Bell,
  ChevronDown,
  FileText,
  CheckCircle2,
  LogOut,
  Menu,
  Moon,
  Package,
  Search,
  Settings,
  Sun,
  Trash2,
  UserCircle,
  type LucideIcon,
} from "lucide-react";
import { logout } from "@/store/auth/authSlice";
import type { AppDispatch, RootState } from "@/store/store";
import { notifyInfo } from "@/lib/notify";
import { hasAnyRole } from "@/lib/permissions";
import { setSidebarOpen, toggleSidebar } from "@/store/uiSlice";
import { NAV_ITEMS } from "@/config/nav";
import { useTheme } from "../../../app/context/ThemeContext";
import { useLanguage } from "../../../app/context/LanguageContext";
import CacheStatus from "./CacheStatus";
import { useSyncWidget } from "@/sync/useSyncWidget";
import { subscribeAppEvent } from "@/lib/appEvents";
import {
  notificationDeleteAllRead,
  notificationDelete,
  notificationMarkAllRead,
  notificationMarkRead,
  notificationsListMine,
  type AdminNotificationRow,
} from "@/modules/notifications/notifications.repo";
import {
  getNotificationPreferences,
  notificationPreferencesEvent,
} from "@/modules/notifications/notification-preferences";

type NotificationTone = "success" | "warning" | "info";

type DashboardNotification = {
  id: string;
  title: string;
  description: string;
  time: string;
  tone: NotificationTone;
  unread: boolean;
  icon: LucideIcon;
  category: string;
  saleUuid?: string;
  actionUrl?: string;
};

const notificationToneStyles: Record<NotificationTone, { wrapper: string; icon: string }> = {
  success: {
    wrapper: "bg-emerald-100 dark:bg-emerald-500/10",
    icon: "text-emerald-600 dark:text-emerald-400",
  },
  warning: {
    wrapper: "bg-amber-100 dark:bg-amber-500/10",
    icon: "text-amber-600 dark:text-amber-400",
  },
  info: {
    wrapper: "bg-blue-100 dark:bg-blue-500/10",
    icon: "text-blue-600 dark:text-blue-400",
  },
};

function getInitials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return "U";
  if (words.length === 1) return words[0].slice(0, 1).toUpperCase();
  return (words[0].slice(0, 1) + words[1].slice(0, 1)).toUpperCase();
}

function formatRelativeTime(
  iso: string | null,
  t: (key: string, fallback?: string, options?: { count?: number; params?: Record<string, string | number | boolean | null | undefined> }) => string
): string {
  if (!iso) return "-";
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return "-";

  const diffSeconds = Math.max(0, Math.floor((Date.now() - time) / 1000));
  if (diffSeconds < 60) return t("common.time.justNow", "just now");
  if (diffSeconds < 3600) {
    const count = Math.floor(diffSeconds / 60);
    return t("common.time.minutesAgo", "{{count}} min ago", { count, params: { count } });
  }
  if (diffSeconds < 86400) {
    const count = Math.floor(diffSeconds / 3600);
    return t("common.time.hoursAgo", "{{count}} hr ago", { count, params: { count } });
  }

  const count = Math.floor(diffSeconds / 86400);
  return t("common.time.daysAgo", "{{count}} day ago", { count, params: { count } });
}

function mapApiNotification(
  item: AdminNotificationRow,
  t: (key: string, fallback?: string, options?: { count?: number; params?: Record<string, string | number | boolean | null | undefined> }) => string
): DashboardNotification {
  const category = String(item.category ?? "").trim().toLowerCase();
  const unread = !item.read_at;
  const actionUrl = typeof item.data?.action_url === "string" ? String(item.data.action_url).trim() : "";

  let tone: NotificationTone = unread ? "warning" : "info";
  let icon: LucideIcon = FileText;

  if (category === "sale_deed_eligible") {
    tone = unread ? "warning" : "success";
    icon = AlertTriangle;
  } else if (category === "sale_approval_required") {
    tone = unread ? "warning" : "info";
    icon = FileText;
  } else if (category === "sale_approved") {
    tone = unread ? "success" : "info";
    icon = CheckCircle2;
  } else if (category === "sale_rejected") {
    tone = unread ? "warning" : "info";
    icon = AlertTriangle;
  } else if (category === "sale_deed_issued") {
    tone = unread ? "success" : "info";
    icon = FileText;
  } else if (category === "sale_payment_received") {
    tone = unread ? "success" : "info";
    icon = CheckCircle2;
  } else if (category === "rental_approval_required" || category === "rental_bill_approval_required") {
    tone = unread ? "warning" : "info";
    icon = FileText;
  } else if (category === "rental_approved" || category === "rental_bill_created_finance") {
    tone = unread ? "success" : "info";
    icon = CheckCircle2;
  } else if (category === "rental_rejected") {
    tone = unread ? "warning" : "info";
    icon = AlertTriangle;
  } else if (category === "material_request_approval_required" || category === "asset_request_approval_required" || category === "purchase_request_approval_required") {
    tone = unread ? "warning" : "info";
    icon = FileText;
  } else if (category === "asset_request_allocation_required") {
    tone = unread ? "warning" : "info";
    icon = Package;
  } else if (category === "material_request_approved" || category === "asset_request_approved" || category === "purchase_request_approved") {
    tone = unread ? "success" : "info";
    icon = CheckCircle2;
  } else if (category === "material_request_rejected" || category === "asset_request_rejected" || category === "purchase_request_rejected") {
    tone = unread ? "warning" : "info";
    icon = AlertTriangle;
  }

  return {
    id: item.id,
    title: item.title || t("common.notifications.titleDefault", "Notification"),
    description: item.message || "",
    time: formatRelativeTime(item.created_at, t),
    tone,
    unread,
    icon,
    category,
    saleUuid: item.sale_uuid ?? undefined,
    actionUrl: actionUrl || undefined,
  };
}

function resolveNotificationTarget(actionUrl?: string): { appPath?: string; externalUrl?: string } {
  const normalized = String(actionUrl ?? "").trim();
  if (!normalized) return {};

  if (normalized.startsWith("/")) {
    return { appPath: normalized };
  }

  try {
    const base = typeof window !== "undefined" ? window.location.origin : "http://localhost";
    const parsed = new URL(normalized, base);
    if (typeof window !== "undefined" && parsed.origin === window.location.origin) {
      return { appPath: `${parsed.pathname}${parsed.search}${parsed.hash}` };
    }

    return { externalUrl: parsed.toString() };
  } catch {
    return {};
  }
}

export default function TopNav() {
  const router = useRouter();
  const pathname = usePathname();
  const dispatch = useDispatch<AppDispatch>();
  const user = useSelector((state: RootState) => state.auth.user);
  const sidebarOpen = useSelector((state: RootState) => state.ui.sidebarOpen);
  const { theme, toggleTheme } = useTheme();
  const { language, setLanguage, t, tr } = useLanguage();
  const { online } = useSyncWidget();
  const currentModule = NAV_ITEMS.flatMap(group => group.items).filter(item => item.path === "/" ? pathname === "/" : pathname === item.path || pathname.startsWith(item.path + "/")).sort((a, b) => b.path.length - a.path.length)[0];

  const [isNotificationsOpen, setIsNotificationsOpen] = useState(false);
  const [isProfileOpen, setIsProfileOpen] = useState(false);
  const [notifications, setNotifications] = useState<DashboardNotification[]>([]);
  const [notificationsLoading, setNotificationsLoading] = useState(false);
  const [notificationsEnabled, setNotificationsEnabled] = useState(true);

  const notificationMenuRef = useRef<HTMLDivElement>(null);
  const profileMenuRef = useRef<HTMLDivElement>(null);

  const canApproveSales = Boolean(
    user && (user.permissions?.includes("sales.approve") || hasAnyRole(user.roles ?? [], "Admin"))
  );
  const canProcessFinance = Boolean(
    user &&
      (
        user.permissions?.includes("rental_payments.process") ||
        user.permissions?.includes("installments.pay") ||
        user.permissions?.includes("accounts.view") ||
        hasAnyRole(user.roles ?? [], ["Admin", "Accountant", "Finance", "FinanceManager", "Finance Manager"])
      )
  );
  const displayName = user?.full_name?.trim() || "User";
  const firstRole = Array.isArray(user?.roles) ? String(user?.roles[0] ?? "").trim() : "";
  const displayRole = firstRole || (canApproveSales ? "Admin" : "User");
  const initials = getInitials(displayName);

  const unreadCount = useMemo(() => notifications.filter((item) => item.unread).length, [notifications]);
  const readCount = useMemo(() => notifications.filter((item) => !item.unread).length, [notifications]);
  const unreadApprovalCount = useMemo(
    () =>
      notifications.filter(
        (item) =>
          item.unread && (item.category === "sale_deed_eligible" || item.category === "sale_approval_required")
      ).length,
    [notifications]
  );

  const loadNotifications = useCallback(
    async (showAdminToast: boolean) => {
      if (!user) return;
      if (!notificationsEnabled) {
        setNotifications([]);
        setNotificationsLoading(false);
        return;
      }

      setNotificationsLoading(true);
      try {
        const page = await notificationsListMine({ page: 1, perPage: 20 });
        const mapped = page.items.map((item) => mapApiNotification(item, t));
        setNotifications(mapped);

        if (showAdminToast && canApproveSales) {
          const saleApprovalCount = mapped.filter(
            (item) => item.unread && item.category === "sale_approval_required"
          ).length;
          const deedCount = mapped.filter((item) => item.unread && item.category === "sale_deed_eligible").length;
          if (saleApprovalCount > 0) {
            const key = `sale-approval-alert-${user.id}-${new Date().toDateString()}`;
            if (!sessionStorage.getItem(key)) {
              notifyInfo(
                t("layout.topNav.saleApprovalWaiting", "{{count}} apartment sales are waiting for admin approval.", {
                  count: saleApprovalCount,
                  params: { count: saleApprovalCount },
                })
              );
              sessionStorage.setItem(key, "1");
            }
          }
          if (deedCount > 0) {
            const key = `deed-alert-${user.id}-${new Date().toDateString()}`;
            if (!sessionStorage.getItem(key)) {
              notifyInfo(
                t("layout.topNav.deedApprovalReady", "{{count}} sales are ready for deed approval.", {
                  count: deedCount,
                  params: { count: deedCount },
                })
              );
              sessionStorage.setItem(key, "1");
            }
          }
        }
        if (showAdminToast && canProcessFinance) {
          const rentalFinanceCount = mapped.filter(
            (item) => item.unread && item.category === "rental_bill_created_finance"
          ).length;
          if (rentalFinanceCount > 0) {
            const key = `rental-finance-alert-${user.id}-${new Date().toDateString()}`;
            if (!sessionStorage.getItem(key)) {
              notifyInfo(
                t("layout.topNav.rentalFinanceReady", "{{count}} rental payments are ready for finance processing.", {
                  count: rentalFinanceCount,
                  params: { count: rentalFinanceCount },
                })
              );
              sessionStorage.setItem(key, "1");
            }
          }
        }
      } catch {
        // Keep silent in top bar.
      } finally {
        setNotificationsLoading(false);
      }
    },
    [canApproveSales, canProcessFinance, notificationsEnabled, t, user]
  );

  useEffect(() => {
    setNotificationsEnabled(getNotificationPreferences().pushNotifications);
    const unsubscribe = subscribeAppEvent(notificationPreferencesEvent, (detail) => {
      const enabled =
        typeof detail?.pushNotifications === "boolean"
          ? detail.pushNotifications
          : getNotificationPreferences().pushNotifications;
      setNotificationsEnabled(enabled);
      if (!enabled) {
        setNotifications([]);
        setIsNotificationsOpen(false);
      }
    });

    return unsubscribe;
  }, []);

  useEffect(() => {
    if (!user) return;
    if (!notificationsEnabled) {
      setNotifications([]);
      return;
    }
    void loadNotifications(true);
  }, [loadNotifications, notificationsEnabled, user]);

  useEffect(() => {
    if (!user) return;
    if (!notificationsEnabled) return;

    const onSyncComplete = () => {
      void loadNotifications(false);
    };
    const unsubscribeNotifications = subscribeAppEvent("notifications:changed", () => {
      void loadNotifications(false);
    });

    window.addEventListener("sync:complete", onSyncComplete as EventListener);
    return () => {
      unsubscribeNotifications();
      window.removeEventListener("sync:complete", onSyncComplete as EventListener);
    };
  }, [loadNotifications, notificationsEnabled, user]);

  useEffect(() => {
    if (!isNotificationsOpen && !isProfileOpen) return;

    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as Node;
      if (notificationMenuRef.current && !notificationMenuRef.current.contains(target)) {
        setIsNotificationsOpen(false);
      }
      if (profileMenuRef.current && !profileMenuRef.current.contains(target)) {
        setIsProfileOpen(false);
      }
    };

    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setIsNotificationsOpen(false);
        setIsProfileOpen(false);
      }
    };

    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [isNotificationsOpen, isProfileOpen]);

  const toggleNotifications = () => {
    if (!notificationsEnabled) {
      notifyInfo(tr("In-app notifications are disabled in Settings."));
      return;
    }
    setIsNotificationsOpen((isOpen) => {
      const nextState = !isOpen;
      if (nextState) {
        setIsProfileOpen(false);
        void loadNotifications(false);
      }
      return nextState;
    });
  };

  const toggleProfileMenu = () => {
    setIsProfileOpen((isOpen) => {
      const nextState = !isOpen;
      if (nextState) setIsNotificationsOpen(false);
      return nextState;
    });
  };

  const handleNotificationClick = async (item: DashboardNotification) => {
    try {
      if (item.unread) {
        await notificationMarkRead(item.id);
        setNotifications((prev) =>
          prev.map((n) => (n.id === item.id ? { ...n, unread: false, tone: "success" } : n))
        );
      }
    } catch {
      // No-op
    }

    setIsNotificationsOpen(false);
    const target = resolveNotificationTarget(item.actionUrl);
    if (target.appPath) {
      router.push(target.appPath);
      return;
    }
    if (target.externalUrl && typeof window !== "undefined") {
      window.location.href = target.externalUrl;
      return;
    }
    if (item.category === "sale_approval_required") {
      router.push("/apartment-sales?tab=pending-approval");
      return;
    }
    if (item.category === "sale_deed_issued" && item.saleUuid) {
      router.push(`/apartment-sales/${item.saleUuid}/history`);
      return;
    }
    if (item.saleUuid) {
      router.push(`/apartment-sale-financial?uuid=${encodeURIComponent(item.saleUuid)}`);
    }
    if (item.category === "material_request_approval_required") {
      router.push("/inventory-requests?queue=waiting-approval");
      return;
    }
    if (item.category === "asset_request_approval_required") {
      router.push("/asset-requests?queue=waiting-approval");
      return;
    }
    if (item.category === "asset_request_allocation_required") {
      router.push("/asset-requests?queue=allocate-ready");
      return;
    }
    if (item.category === "purchase_request_approval_required") {
      router.push("/purchase-requests?queue=waiting-approval");
      return;
    }
  };

  const handleMarkAllRead = async () => {
    try {
      await notificationMarkAllRead();
      setNotifications((prev) => prev.map((item) => ({ ...item, unread: false, tone: "success" })));
    } catch {
      // No-op
    }
  };

  const handleNotificationDelete = async (id: string) => {
    const previous = notifications;
    setNotifications((prev) => prev.filter((item) => item.id !== id));

    try {
      await notificationDelete(id);
    } catch {
      setNotifications(previous);
    }
  };

  const handleDeleteAllRead = async () => {
    if (readCount <= 0) return;

    const previous = notifications;
    setNotifications((prev) => prev.filter((item) => item.unread));

    try {
      const removed = await notificationDeleteAllRead();
      if (removed <= 0) {
        setNotifications(previous);
      }
    } catch {
      setNotifications(previous);
    }
  };

  return (
    <div className="sticky top-0 z-30">
      <header className="topnav-shell flex items-center justify-between px-4 lg:px-8 transition-colors duration-300">
      <div className="flex min-w-0 items-center gap-3">
        <button
          onClick={() => dispatch(toggleSidebar())}
          className="p-1.5 hover:bg-slate-100 dark:hover:bg-[#1a1a2e] rounded-lg text-slate-500 dark:text-slate-400 lg:hidden transition-colors"
          type="button"
          aria-label={t("common.navigation.toggleSidebar", "Toggle sidebar")}
          aria-controls="workspace-navigation"
          aria-expanded={sidebarOpen}
        >
          <Menu size={24} />
        </button>
        <div className="flex min-w-0 items-center gap-4">
          <div className="hidden sm:block"><p className="topnav-workspace">{t("dashboardDesign.workspace")}</p><h2>{currentModule ? tr(currentModule.label) : t("operationsCommandCenter", "Operations Command Center")}</h2></div>
          <div className="h-6 w-px hidden sm:block" style={{ background: "var(--border-subtle)" }} />
          <div className="flex flex-col items-start gap-1">
            <span
              className={`topnav-online flex items-center gap-2 font-medium px-2 py-1 rounded border ${
                online
                  ? "text-emerald-600 bg-emerald-100 border-emerald-200 dark:text-emerald-400 dark:bg-emerald-500/10 dark:border-emerald-500/20"
                  : "text-red-600 bg-red-100 border-red-200 dark:text-red-400 dark:bg-red-500/10 dark:border-red-500/20"
              }`}
            >
              <span className="relative flex h-2 w-2">
                <span
                  className={`animate-ping absolute inline-flex h-full w-full rounded-full opacity-75 ${
                    online ? "bg-emerald-400" : "bg-red-400"
                  }`}
                />
                <span
                  className={`relative inline-flex rounded-full h-2 w-2 ${
                    online ? "bg-emerald-500" : "bg-red-500"
                  }`}
                />
              </span>
              {t(`dashboardDesign.${online ? "online" : "offline"}`)}
            </span>
          </div>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-2 sm:gap-4">
        
        {/* <div className="hidden xl:flex items-center gap-6 mr-4 border-r border-slate-200 dark:border-[#2a2a3e] pr-6">
          {!online ? <OfflineAccessTimer className="hidden lg:flex self-start" />: null}
          {!online ? <UnsyncedPurgeMetric />: null}
        </div> */}

        <div className="flex items-center gap-3">
          <div className="hidden xl:block">
            <CacheStatus />
          </div>
          <button
            onClick={toggleTheme}
            className="topnav-icon"
            type="button"
            title={tr("Toggle Theme")}
            aria-label={tr("Toggle Theme")}
            data-testid="theme-toggle"
          >
            {theme === "dark" ? <Sun size={16} /> : <Moon size={16} />}
          </button>
        </div>

        <div className="flex items-center gap-2 sm:gap-3">
          <button
            type="button"
            title={t("common.actions.search", "Search")}
            aria-label={t("common.actions.search", "Search")}
            onClick={() => { dispatch(setSidebarOpen(true)); requestAnimationFrame(() => document.getElementById("sidebar-search")?.focus()); }}
            className="topnav-icon topnav-search"
          >
            <Search className="w-4 h-4" />
          </button>

          <div ref={notificationMenuRef} className="relative">
            <button
              type="button"
              onClick={toggleNotifications}
              aria-expanded={isNotificationsOpen}
              aria-haspopup="menu"
              aria-label={t("layout.topNav.notifications", "Notifications")}
              title={t("layout.topNav.notifications", "Notifications")}
              className={`relative rounded-lg p-2 transition-colors ${
                notificationsEnabled
                  ? "text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-[#1a1a2e] dark:hover:text-white"
                  : "cursor-not-allowed text-slate-300 dark:text-slate-600"
              }`}
            >
              <Bell className="w-4 h-4" />
              {notificationsEnabled && unreadCount > 0 && (
                <span className="absolute top-1.5 right-1.5 w-1.5 h-1.5 bg-red-500 rounded-full animate-pulse" />
              )}
            </button>

            {isNotificationsOpen ? (
              <div className="topnav-notification-menu w-[min(92vw,360px)] rounded-xl border border-slate-200 dark:border-[#2a2a3e] bg-white dark:bg-[#12121a] shadow-xl dark:shadow-black/40 z-50 overflow-hidden">
                <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 dark:border-[#2a2a3e]">
                  <div>
                    <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">{t("notifications", "Notifications")}</p>
                    <p className="text-[10px] text-slate-500 mt-1">
                      {t("common.notifications.unreadUpdates", "{{count}} unread updates", {
                        count: unreadCount,
                        params: { count: unreadCount },
                      })}
                      {canApproveSales && unreadApprovalCount > 0
                        ? ` | ${t("common.notifications.approvalAlerts", "{{count}} approval alerts", {
                            count: unreadApprovalCount,
                            params: { count: unreadApprovalCount },
                          })}`
                        : ""}
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        void handleMarkAllRead();
                      }}
                      className="text-[10px] font-semibold uppercase tracking-wide text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300"
                    >
                      {t("markAllRead", "Mark all as read")}
                    </button>
                    <button
                      type="button"
                      disabled={readCount <= 0}
                      onClick={() => {
                        void handleDeleteAllRead();
                      }}
                      className="text-[10px] font-semibold uppercase tracking-wide text-rose-600 transition-colors hover:text-rose-700 disabled:cursor-not-allowed disabled:text-slate-300 dark:text-rose-400 dark:hover:text-rose-300 dark:disabled:text-slate-600"
                    >
                      {t("clearRead", "Clear read")}
                    </button>
                  </div>
                </div>
                <div className="p-2 max-h-80 overflow-y-auto space-y-1.5">
                  {notificationsLoading && (
                    <div className="px-3 py-2 text-xs text-slate-500 dark:text-slate-400">{t("loadingNotifications", "Loading notifications...")}</div>
                  )}
                  {!notificationsLoading && notifications.length === 0 && (
                    <div className="px-3 py-2 text-xs text-slate-500 dark:text-slate-400">{t("noNotificationsYet", "No notifications yet.")}</div>
                  )}
                  {notifications.map((notification) => {
                    const Icon = notification.icon;
                    const tone = notificationToneStyles[notification.tone];

                    return (
                      <div
                        key={notification.id}
                        className={`w-full flex items-start gap-3 rounded-lg border px-3 py-2.5 text-left transition-colors hover:bg-slate-50 dark:hover:bg-[#1a1a2e] ${
                          notification.unread
                            ? "border-blue-200 dark:border-blue-500/30 bg-blue-50/60 dark:bg-blue-500/5"
                            : "border-transparent"
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            void handleNotificationClick(notification);
                          }}
                          className="flex min-w-0 flex-1 items-start gap-3 text-left"
                        >
                          <span className={`mt-0.5 h-8 w-8 rounded-lg flex items-center justify-center ${tone.wrapper}`}>
                            <Icon className={`w-4 h-4 ${tone.icon}`} />
                          </span>
                          <span className="flex-1 min-w-0">
                            <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 block">
                              {tr(notification.title)}
                            </span>
                            <span className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 block">
                              {tr(notification.description)}
                            </span>
                          </span>
                          <span className="mt-0.5 text-[10px] text-slate-400 whitespace-nowrap">{tr(notification.time)}</span>
                        </button>

                        {!notification.unread ? (
                          <button
                            type="button"
                            onClick={() => {
                              void handleNotificationDelete(notification.id);
                            }}
                            className="ml-2 mt-0.5 rounded-md p-1 text-slate-400 transition-colors hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-500/10 dark:hover:text-rose-400"
                            title={tr("Remove notification")}
                            aria-label={`${tr("Remove notification")}: ${tr(notification.title)}`}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : null}
          </div>

          <div className="h-8 w-px bg-slate-200 dark:bg-[#2a2a3e] mx-1 hidden sm:block" />

          <div ref={profileMenuRef} className="relative">
            <button
              type="button"
              onClick={toggleProfileMenu}
              aria-expanded={isProfileOpen}
              aria-haspopup="menu"
              className="flex items-center gap-2 rounded-lg p-1 transition-colors"
              aria-label={t("myProfile", "My Profile")}
            >
              <div className="topnav-avatar">
                {initials}
              </div>
              <div className="hidden max-w-[180px] xl:block text-start">
                <p className="truncate text-[11px] font-semibold text-slate-700 dark:text-slate-200 leading-none">{displayName}</p>
                <p className="text-[10px] text-slate-500 mt-1 leading-none uppercase tracking-wide">{tr(displayRole)}</p>
              </div>
              <ChevronDown size={13} className="text-slate-500 hidden xl:block" />
            </button>

            {isProfileOpen ? (
              <div className="absolute end-0 top-[calc(100%+10px)] w-[min(88vw,250px)] rounded-xl border border-slate-200 dark:border-[#2a2a3e] bg-white dark:bg-[#12121a] shadow-xl dark:shadow-black/40 z-50 p-2">
                <div className="px-2 pt-2 pb-3 border-b border-slate-200 dark:border-[#2a2a3e]">
                  <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">{displayName}</p>
                  <p className="text-[10px] text-slate-500 mt-1 uppercase tracking-wide">{tr(displayRole)} {t("common.account.label", "account")}</p>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setIsProfileOpen(false);
                    router.push("/account-settings");
                  }}
                  className="mt-2 w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1a1a2e]"
                >
                  <UserCircle className="w-4 h-4 text-slate-500" />
                  {t("myProfile", "My Profile")}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setIsProfileOpen(false);
                    router.push("/account-settings");
                  }}
                  className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1a1a2e]"
                >
                  <Settings className="w-4 h-4 text-slate-500" />
                  {t("accountSettings", "Account Settings")}
                </button>
                <div className="mt-2 pt-2 border-t border-slate-200 dark:border-[#2a2a3e]">
                  <p className="px-2.5 pb-2 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    {t("language", "Language")}
                  </p>
                  <div className="grid grid-cols-2 gap-2 px-2.5">
                    <button
                      type="button"
                      onClick={() => {
                        setLanguage("en");
                        setIsProfileOpen(false);
                      }}
                      className={`rounded-lg border px-3 py-2 text-xs font-medium transition-colors ${
                        language === "en"
                          ? "border-blue-500 bg-blue-50 text-blue-700 dark:bg-blue-500/10 dark:text-blue-300"
                          : "border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-[#2a2a3e] dark:text-slate-300 dark:hover:bg-[#1a1a2e]"
                      }`}
                    >
                      {t("english", "English")}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setLanguage("dari");
                        setIsProfileOpen(false);
                      }}
                      className={`rounded-lg border px-3 py-2 text-xs font-medium transition-colors ${
                        language === "dari"
                          ? "border-blue-500 bg-blue-50 text-blue-700 dark:bg-blue-500/10 dark:text-blue-300"
                          : "border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-[#2a2a3e] dark:text-slate-300 dark:hover:bg-[#1a1a2e]"
                      }`}
                    >
                      {t("dari", "Dari")}
                    </button>
                  </div>
                </div>
                <div className="mt-2 pt-2 border-t border-slate-200 dark:border-[#2a2a3e]">
                  <p className="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">{t("session", "Session")}</p>
                  <button
                    type="button"
                    onClick={() => {
                      void dispatch(logout()).finally(() => {
                        router.replace("/login");
                      });
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10"
                  >
                    <LogOut className="w-4 h-4" />
                    {t("logout", "Logout")}
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </header>
    </div>
  );
}
