import type { TranslationTree } from "@/i18n/types";

export const layoutMessages: Record<"en" | "dari", TranslationTree> = {
  en: {
    layout: {
      topNav: {
        operationsCommandCenter: "Operations Command Center",
        notifications: "Notifications",
        loadingNotifications: "Loading notifications...",
        noNotificationsYet: "No notifications yet.",
        markAllRead: "Mark all as read",
        clearRead: "Clear read",
        myProfile: "My Profile",
        accountSettings: "Account Settings",
        saleApprovalWaiting: {
          one: "{{count}} apartment sale is waiting for admin approval.",
          other: "{{count}} apartment sales are waiting for admin approval.",
        },
        deedApprovalReady: {
          one: "{{count}} sale is ready for deed approval.",
          other: "{{count}} sales are ready for deed approval.",
        },
        rentalFinanceReady: {
          one: "{{count}} rental payment is ready for finance processing.",
          other: "{{count}} rental payments are ready for finance processing.",
        },
      },
      sidebar: {
        brand: "MIS SYSTEM",
      },
    },
  },
  dari: {
    layout: {
      topNav: {
        operationsCommandCenter: "مرکز عملیات",
        notifications: "اطلاعیه‌ها",
        loadingNotifications: "اطلاعیه‌ها در حال بارگذاری است...",
        noNotificationsYet: "هنوز هیچ اطلاعیه‌ای وجود ندارد.",
        markAllRead: "همه را خوانده‌شده علامت بزن",
        clearRead: "پاک‌کردن خوانده‌شده‌ها",
        myProfile: "پروفایل من",
        accountSettings: "تنظیمات حساب",
        saleApprovalWaiting: {
          one: "{{count}} فروش آپارتمان در انتظار تأیید مدیر است.",
          other: "{{count}} فروش آپارتمان در انتظار تأیید مدیر است.",
        },
        deedApprovalReady: {
          one: "{{count}} فروش برای تأیید سند آماده است.",
          other: "{{count}} فروش برای تأیید سند آماده است.",
        },
        rentalFinanceReady: {
          one: "{{count}} پرداخت کرایه برای پردازش مالی آماده است.",
          other: "{{count}} پرداخت کرایه برای پردازش مالی آماده است.",
        },
      },
      sidebar: {
        brand: "سیستم MIS",
      },
    },
  },
};
