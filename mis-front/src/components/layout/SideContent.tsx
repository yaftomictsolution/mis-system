"use client";
import { NAV_ITEMS } from "@/config/nav";
import { hasAnyPermission, hasAnyRole, type PermissionRequirement, type RoleRequirement } from "@/lib/permissions";
import { RootState } from "@/store/store";
import { AnimatePresence, motion } from "framer-motion";
import { useDispatch, useSelector } from "react-redux";
import { usePathname } from "next/navigation";
import Link from "next/link";
import { setSidebarOpen } from "@/store/uiSlice";
import { useLanguage } from "../../../app/context/LanguageContext";

const GROUP_TITLE_CLASS = "text-sm  tracking-[0.14em] text-slate-500 dark:text-slate-400 font-bold";
const NAV_ITEM_BASE_CLASS =
  "w-full flex items-center gap-3 px-6 py-2.5 text-sm font-medium transition-all duration-200 group relative border-r-2 rounded-l-2xl";
const NAV_ITEM_ACTIVE_CLASS = "bg-white/90 dark:bg-[#1a1a2e] text-slate-900 dark:text-white border-blue-500 shadow-[0_18px_35px_-28px_rgba(37,99,235,0.55)] dark:shadow-none";
const NAV_ITEM_IDLE_CLASS =
  "text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-white/70 dark:hover:bg-[#1a1a2e]/50 border-transparent";

function navItemClass(isActive: boolean): string {
  return `${NAV_ITEM_BASE_CLASS} ${isActive ? NAV_ITEM_ACTIVE_CLASS : NAV_ITEM_IDLE_CLASS}`;
}

function navIconClass(isActive: boolean): string {
  return isActive
    ? "text-blue-500 dark:text-blue-400"
    : "text-slate-400 dark:text-slate-500 group-hover:text-slate-600 dark:group-hover:text-slate-300";
}

export default function SideContent(){

  const pathname = usePathname();
  const perms: string[] = useSelector((s: RootState) => s.auth.user?.permissions || []);
  const roles: string[] = useSelector((s: RootState) => s.auth.user?.roles || []);
  const { sidebarOpen, isMobile } = useSelector((state: RootState) => state.ui);
  const { tr } = useLanguage();
  const dispatch = useDispatch();

  const groups = NAV_ITEMS.map((group) => ({
      ...group,
      items: group.items.filter((item) => {
      if (hasAnyRole(roles, "Admin")) {
        return true;
      }

      const permission = ("permission" in item ? item.permission : undefined) as PermissionRequirement | undefined;
      const role = ("role" in item ? item.role : undefined) as RoleRequirement | undefined;
      const matchesPermission = hasAnyPermission(perms, permission);
      const matchesRole = hasAnyRole(roles, role);
      const hasPermissionRule = typeof permission !== "undefined";
      const hasRoleRule = typeof role !== "undefined";

      if (hasPermissionRule && hasRoleRule) {
        return matchesPermission || matchesRole;
      }

      return matchesPermission && matchesRole;
      }),
  })).filter((group) => group.items.length > 0);

    return(
         <div className="flex-1 overflow-y-auto py-6 flex flex-col gap-1 scrollbar-thin scrollbar-thumb-slate-200 dark:scrollbar-thumb-[#2a2a3e]">
          {groups.map((group) => {
            return (
              <div key={group.title} className="mb-8">
                {sidebarOpen ? (
                  <div className="mb-2 px-6">
                    <p className={GROUP_TITLE_CLASS}>{tr(group.title)}</p>
                  </div>
                ) : null}

                <AnimatePresence initial={false}>
                  <motion.div
                    initial={sidebarOpen ? { height: 0, opacity: 0 } : false}
                    animate={{ height: "auto", opacity: 1 }}
                    exit={sidebarOpen ? { height: 0, opacity: 0 } : undefined}
                    transition={{ duration: 0.2, ease: "easeOut" }}
                    className="space-y-0.5 overflow-hidden"
                  >
                    {group.items.map((item) => {
                      const isActive = pathname === item.path;
                      return (
                        <Link
                          key={item.path}
                          href={item.path}
                          prefetch={false}
                          onClick={() => {
                            if (isMobile) dispatch(setSidebarOpen(false));
                          }}
                          title={!sidebarOpen ? tr(item.label) : ""}
                          className={navItemClass(isActive)}
                        >
                          <item.icon size={18} className={navIconClass(isActive)} />
                          {sidebarOpen && <span className="truncate">{tr(item.label)}</span>}
                          {isActive && sidebarOpen && <div className="ml-auto h-1.5 w-1.5 rounded-full bg-blue-500 shadow-[0_0_5px_#3b82f6]" />}
                        </Link>
                      );
                    })}
                  </motion.div>
                </AnimatePresence>
              </div>
            );
          })}
        </div>
    )

}
