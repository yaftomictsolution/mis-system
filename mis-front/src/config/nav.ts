import {
  LayoutDashboard,
  Building2,
  User,
  ShieldCheck,
  UserCheck,
  BadgeDollarSign,
  CalendarCheck,
  Fingerprint,
  MessageSquareText,
  KeyRound,
  FolderOpen,
  Boxes,
  ClipboardList,
  PackageCheck,
  FolderKanban,
  ArrowLeftRight,
  ShoppingCart,
  BarChart3,
  Wallet,
  BriefcaseBusiness,
} from 'lucide-react'
import { REPORT_DEFINITIONS } from "@/config/report-nav";

export const NAV_ITEMS = [
  // { label: "Dashboard", href: "/", icon: Home },
  { title: 'Overview', items: [{ icon: LayoutDashboard, label: 'Dashboard', path: '/' }] },
  {
    title: 'User & Roles',
    items: [
      // { icon: Building2, label: 'Apartments',permission: "apartments.view", path: '/apartments' },
      { icon: User, label: 'Users', path: '/users', permission: ["users.view", "users.create", "users.update"] },
      { icon: ShieldCheck, label: 'User Roles', path: '/user-roles', permission: ["roles.view", "roles.create", "roles.update"] },
    ],
  },
  {
    title: 'HR & Employee',
    items: [
      { icon: Building2, label: 'Employees',permission: "employees.view", path: '/employees' },
      { icon: Fingerprint, label: 'Attendance', permission: "employees.view", path: '/attendance' },
      { icon: BadgeDollarSign, label: 'Payroll', permission: "payroll.view", path: '/payroll' },
    ],
  },
  {
    title: 'Finance',
    items: [
      { icon: BadgeDollarSign, label: 'Accounts', permission: "accounts.view", path: '/accounts' },
      { icon: Wallet, label: 'Expenses', permission: ["accounts.view", "accounts.create", "accounts.update", "accounting.view", "accounting.manage"], path: '/expenses' },
      { icon: ArrowLeftRight, label: 'Exchange Rates', permission: "exchange_rates.view", path: '/exchange-rates' },
      { icon: BarChart3, label: 'Accounting', permission: "accounting.view", path: '/accounting' },
    ],
  },
  {
    title: 'Apartment',
    items: [
      { icon: Building2, label: 'Apartments',permission: "apartments.view", path: '/apartments' },
      { icon: UserCheck, label: 'Customers',permission: "customers.view", path: '/customers' },
      { icon: BadgeDollarSign, label: 'Sales', permission: ["sales.create", "sales.approve"], path: '/apartment-sales' },
      { icon: CalendarCheck, label: 'Installments',permission: ["installments.pay", "sales.create", "sales.approve"], path: '/installments' },
      { icon: MessageSquareText, label: 'CRM', permission: "customers.view", path: '/crm' },
      { icon: FolderOpen, label: 'Documents', path: '/documents' },
    ],
  },
  {
    title: 'INVENTORY & ASSETS',
    items: [
      { icon: FolderKanban, label: 'Projects', permission: ["projects.view", "inventory.request"], path: '/projects' },
      { icon: BriefcaseBusiness, label: 'Project Contracts', permission: ["projects.view", "accounts.view"], path: '/project-contracts' },
      { icon: BarChart3, label: 'Project Budgets & Costs', permission: "accounting.view", path: '/project-costing' },
      { icon: Boxes, label: 'Master Data', permission: ["inventory_master.view", "inventory.request"], path: '/inventories' },
      {
        icon: Boxes,
        label: 'Warehouse Stock',
        permission: ["warehouse_stock.view", "inventory.request", "inventory.issue"],
        role: ["Admin", "Storekeeper", "Warehouse Manager", "WarehouseManager"],
        path: '/warehouse-stock'
      },
      {
        icon: ClipboardList,
        label: 'Material Requests',
        permission: ["material_requests.view", "inventory.request", "inventory.issue", "material_requests.issue", "inventory.approve", "material_requests.approve"],
        role: ["Admin", "ProjectManager", "Storekeeper", "Warehouse Manager", "WarehouseManager"],
        path: '/inventory-requests'
      },
      {
        icon: ShoppingCart,
        label: 'Purchase Requests',
        permission: ["purchase_requests.view", "purchase_requests.create", "inventory.request", "inventory.approve", "purchase_requests.approve", "purchase_requests.finance", "inventory.issue", "purchase_requests.receive", "accounting.view", "purchase_orders.create", "purchase_orders.approve", "supplier_invoices.manage", "supplier_invoices.approve", "supplier_invoices.pay"],
        role: ["Admin", "Storekeeper", "Warehouse Manager", "WarehouseManager", "Accountant", "Finance", "FinanceManager", "Finance Manager"],
        path: '/purchase-requests'
      },
      {
        icon: PackageCheck,
        label: 'Asset Requests',
        permission: ["asset_requests.view", "inventory.request", "inventory.issue", "asset_requests.issue", "inventory.approve", "asset_requests.approve"],
        role: ["Admin", "ProjectManager", "Storekeeper", "Warehouse Manager", "WarehouseManager"],
        path: '/asset-requests'
      },
      {
        icon: ArrowLeftRight,
        label: 'Movement History',
        permission: ["stock_movements.view", "inventory.request", "inventory.issue"],
        role: ["Admin", "Storekeeper", "Warehouse Manager", "WarehouseManager", "ProjectManager"],
        path: '/inventory-movements'
      },
    ],
  },

  {
    title: 'Rental Apartment',
    items: [
      { icon: KeyRound, label: 'Rentals', permission: ["rentals.view", "apartments.view"], path: '/rentals' },
      {
        icon: BadgeDollarSign,
        label: 'Rental Payments',
        permission: ["rental_payments.view", "rental_payments.process", "installments.pay", "sales.approve", "accounts.view", "apartments.view"],
        role: ["Admin", "Accountant", "Finance", "FinanceManager", "Finance Manager"],
        path: '/rental-payments'
      },
    ],
  },
  {
    title: 'MIS Reports',
    items: [
      { icon: BarChart3, label: 'Reports Hub', path: '/reports', permission: "reports.view" },
      ...REPORT_DEFINITIONS.map((definition) => ({
        icon: definition.icon,
        label: definition.label,
        path: definition.path,
        permission: definition.permission,
        role: definition.role,
      })),
    ],
  },
];
