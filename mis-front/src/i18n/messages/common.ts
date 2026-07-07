import type { TranslationTree } from "@/i18n/types";

export const commonMessages: Record<"en" | "dari", TranslationTree> = {
  en: {
    common: {
      language: {
        label: "Language",
        english: "English",
        dari: "Dari",
      },
      actions: {
        search: "Search",
        searchPlaceholder: "Search...",
        view: "View",
        edit: "Edit",
        delete: "Delete",
        save: "Save",
        create: "Create",
        update: "Update",
        cancel: "Cancel",
        close: "Close",
        back: "Back",
        print: "Print",
        details: "Details",
        actions: "Actions",
        refresh: "Refresh",
        upload: "Upload",
        preview: "Preview",
        download: "Download",
        remove: "Remove",
        clear: "Clear",
        open: "Open",
      },
      table: {
        noRecords: "No records found",
        loadingData: "Loading data...",
        previous: "Previous",
        next: "Next",
        first: "First",
        last: "Last",
        previousPage: "Previous page",
        nextPage: "Next page",
        firstPage: "First page",
        lastPage: "Last page",
        showingEntries: {
          other: "Showing {{from}} to {{to}} of {{total}} entries",
        },
      },
      forms: {
        selectOption: "Select an option",
        on: "ON",
        off: "OFF",
      },
      notifications: {
        dismiss: "Dismiss notification",
        titleDefault: "Notification",
        unreadUpdates: {
          zero: "0 unread updates",
          one: "1 unread update",
          other: "{{count}} unread updates",
        },
        approvalAlerts: {
          zero: "0 approval alerts",
          one: "1 approval alert",
          other: "{{count}} approval alerts",
        },
      },
      time: {
        justNow: "just now",
        minutesAgo: {
          one: "{{count}} min ago",
          other: "{{count}} min ago",
        },
        hoursAgo: {
          one: "{{count}} hr ago",
          other: "{{count}} hr ago",
        },
        daysAgo: {
          one: "{{count}} day ago",
          other: "{{count}} days ago",
        },
      },
      theme: {
        toggle: "Toggle Theme",
      },
      navigation: {
        toggleSidebar: "Toggle sidebar",
      },
      session: {
        title: "Session",
      },
      account: {
        label: "account",
      },
      status: {
        onlineSystem: "ONLINE SYSTEM",
        offlineSystem: "OFFLINE SYSTEM",
      },
      modal: {
        closeDialog: "Close dialog",
      },
    },
  },
  dari: {
    common: {
      language: {
        label: "زبان",
        english: "انگلیسی",
        dari: "دری",
      },
      actions: {
        search: "جستجو",
        searchPlaceholder: "جستجو...",
        view: "نمایش",
        edit: "ویرایش",
        delete: "حذف",
        save: "ذخیره",
        create: "ایجاد",
        update: "به‌روزرسانی",
        cancel: "لغو",
        close: "بستن",
        back: "برگشت",
        print: "چاپ",
        details: "جزئیات",
        actions: "عملیات",
        refresh: "تازه‌سازی",
        upload: "بارگذاری",
        preview: "پیش‌نمایش",
        download: "دانلود",
        remove: "حذف",
        clear: "پاک‌کردن",
        open: "باز کردن",
      },
      table: {
        noRecords: "هیچ ریکوردی یافت نشد",
        loadingData: "داده‌ها در حال بارگذاری است...",
        previous: "قبلی",
        next: "بعدی",
        first: "اول",
        last: "آخر",
        previousPage: "صفحه قبلی",
        nextPage: "صفحه بعدی",
        firstPage: "صفحه اول",
        lastPage: "صفحه آخر",
        showingEntries: {
          other: "نمایش {{from}} تا {{to}} از {{total}} مورد",
        },
      },
      forms: {
        selectOption: "یک گزینه را انتخاب کنید",
        on: "روشن",
        off: "خاموش",
      },
      notifications: {
        dismiss: "بستن اطلاعیه",
        titleDefault: "اطلاعیه",
        unreadUpdates: {
          zero: "۰ به‌روزرسانی خوانده‌نشده",
          one: "۱ به‌روزرسانی خوانده‌نشده",
          other: "{{count}} به‌روزرسانی خوانده‌نشده",
        },
        approvalAlerts: {
          zero: "۰ هشدار تأیید",
          one: "۱ هشدار تأیید",
          other: "{{count}} هشدار تأیید",
        },
      },
      time: {
        justNow: "همین حالا",
        minutesAgo: {
          one: "{{count}} دقیقه پیش",
          other: "{{count}} دقیقه پیش",
        },
        hoursAgo: {
          one: "{{count}} ساعت پیش",
          other: "{{count}} ساعت پیش",
        },
        daysAgo: {
          one: "{{count}} روز پیش",
          other: "{{count}} روز پیش",
        },
      },
      theme: {
        toggle: "تغییر پوسته",
      },
      navigation: {
        toggleSidebar: "باز و بسته کردن سایدبار",
      },
      session: {
        title: "نشست",
      },
      account: {
        label: "حساب",
      },
      status: {
        onlineSystem: "سیستم آنلاین",
        offlineSystem: "سیستم آفلاین",
      },
      modal: {
        closeDialog: "بستن گفت‌وگو",
      },
    },
  },
};
