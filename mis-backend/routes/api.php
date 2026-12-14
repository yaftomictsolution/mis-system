<?php

use App\Http\Controllers\Api\AccountController;
use App\Http\Controllers\Api\AccountingClientReportsController;
use App\Http\Controllers\Api\AccountingController;
use App\Http\Controllers\Api\AccountingOperationsController;
use App\Http\Controllers\Api\AccountTransactionController;
use App\Http\Controllers\Api\ApartmentAssignmentHistoryController;
use App\Http\Controllers\Api\ApartmentController;
use App\Http\Controllers\Api\ApartmentRentalController;
use App\Http\Controllers\Api\ApartmentSaleController;
use App\Http\Controllers\Api\ApprovalController;
use App\Http\Controllers\Api\AssetRequestController;
use App\Http\Controllers\Api\AttendanceController;
use App\Http\Controllers\Api\AuthController;
use App\Http\Controllers\Api\BiometricAttendanceController;
use App\Http\Controllers\Api\CompanyAssetController;
use App\Http\Controllers\Api\CrmMessageController;
use App\Http\Controllers\Api\CustomerController;
use App\Http\Controllers\Api\CustomerPortalController;
use App\Http\Controllers\Api\DashboardSummaryController;
use App\Http\Controllers\Api\DocumentController;
use App\Http\Controllers\Api\DocumentTypeController;
use App\Http\Controllers\Api\EmployeeController;
use App\Http\Controllers\Api\EmployeeSalaryHistoryController;
use App\Http\Controllers\Api\ExchangeRateController;
use App\Http\Controllers\Api\ExpenseCategoryController;
use App\Http\Controllers\Api\ExpenseController;
use App\Http\Controllers\Api\InstallmentController;
use App\Http\Controllers\Api\MaterialController;
use App\Http\Controllers\Api\MaterialRequestController;
use App\Http\Controllers\Api\MunicipalityWorkflowController;
use App\Http\Controllers\Api\NotificationController;
use App\Http\Controllers\Api\OfflinePolicyController;
use App\Http\Controllers\Api\ProjectContractController;
use App\Http\Controllers\Api\ProjectController;
use App\Http\Controllers\Api\ProjectMaterialStockController;
use App\Http\Controllers\Api\PurchaseRequestController;
use App\Http\Controllers\Api\QrAccessController;
use App\Http\Controllers\Api\ReceivablePayableController;
use App\Http\Controllers\Api\SalaryAdvanceController;
use App\Http\Controllers\Api\SalaryPaymentController;
use App\Http\Controllers\Api\StockMovementController;
use App\Http\Controllers\Api\TaxController;
use App\Http\Controllers\Api\SyncController;
use App\Http\Controllers\Api\SystemDataResetController;
use App\Http\Controllers\Api\TownshipController;
use App\Http\Controllers\Api\UserController;
use App\Http\Controllers\Api\UserRoleController;
use App\Http\Controllers\Api\VendorController;
use App\Http\Controllers\Api\WarehouseController;
use App\Http\Controllers\Api\WarehouseMaterialStockController;
use Illuminate\Support\Facades\Route;

Route::post('/auth/login', [AuthController::class, 'login']);
Route::post('/attendance/bridge/punches', [BiometricAttendanceController::class, 'ingestBridgePunches']);
Route::get('/system-reset/state', [SystemDataResetController::class, 'state']);
Route::get('/system-reset/status/{runId}', [SystemDataResetController::class, 'status']);

Route::middleware('auth:sanctum')->group(function () {

    Route::get('/auth/me', [AuthController::class, 'me']);
    Route::post('/auth/logout', [AuthController::class, 'logout']);
    Route::put('/auth/profile', [AuthController::class, 'updateProfile']);
    Route::put('/auth/password', [AuthController::class, 'updatePassword']);

    Route::get('/qr-access/{token}', [QrAccessController::class, 'show']);
    Route::get('/customer-portal/apartments', [CustomerPortalController::class, 'index']);

    Route::middleware('internal.user.only')->group(function () {
        Route::prefix('accounting')->group(function () {
            Route::get('/client-reports', AccountingClientReportsController::class)->middleware('any.permission:accounting.view');
            Route::get('/taxes', [TaxController::class, 'index'])->middleware('any.permission:accounting.view');
            Route::get('/taxes/exchange-rate', [TaxController::class, 'exchangeRate'])->middleware('any.permission:accounting.view');
            Route::get('/taxes/missing-brt', [TaxController::class, 'missingSaleBrt'])->middleware('any.permission:accounting.view');
            Route::put('/taxes/settings', [TaxController::class, 'updateSettings'])->middleware('any.permission:accounting.manage');
            Route::post('/taxes/profit-assessment', [TaxController::class, 'assessProfitTax'])->middleware('any.permission:accounting.manage');
            Route::post('/taxes/missing-brt', [TaxController::class, 'assessMissingSaleBrt'])->middleware('any.permission:accounting.manage');
            Route::post('/taxes/remittances', [TaxController::class, 'remit'])->middleware('any.permission:accounting.post');
            $controller = AccountingController::class;
            $operations = AccountingOperationsController::class;
            Route::post('/evidence', [$operations, 'evidence'])->middleware('any.permission:accounting.manage,accounts.create,accounts.update,purchase_orders.create,supplier_invoices.manage,supplier_invoices.pay');
            Route::get('/evidence/{uuid}', [$operations, 'download'])->middleware('any.permission:accounting.view,accounts.view,accounts.create,accounts.update,purchase_orders.create,purchase_orders.approve,supplier_invoices.manage,supplier_invoices.approve,supplier_invoices.pay');
            Route::post('/operations/{uuid}/approve-and-process', [$operations, 'approveAndProcess'])->middleware('any.permission:accounting.post');
            Route::post('/expense-requests/{uuid}/approve', [ExpenseController::class, 'approve'])->middleware('any.permission:accounting.post');
            Route::post('/expense-requests/{uuid}/reject', [ExpenseController::class, 'reject'])->middleware('any.permission:accounting.post');
            Route::post('/operations', [$operations, 'store'])->middleware('any.permission:accounting.manage');
            Route::post('/operations/{uuid}/approve', [$operations, 'approve'])->middleware('any.permission:accounting.post');
            Route::post('/operations/{uuid}/reject', [$operations, 'reject'])->middleware('any.permission:accounting.post');
            Route::post('/operations/{uuid}/post', [$operations, 'post'])->middleware('any.permission:accounting.manage');
            Route::delete('/operations/{uuid}', [$operations, 'delete'])->middleware('any.permission:accounting.manage');
            Route::post('/statement-lines', [$operations, 'statement'])->middleware('any.permission:accounting.manage');
            Route::post('/statement-lines/{uuid}/match', [$operations, 'matchStatement'])->middleware('any.permission:accounting.manage');
            Route::post('/initialize', [$controller, 'initialize'])->middleware('any.permission:accounting.close');
            Route::get('/workspace', [$controller, 'workspace'])->middleware('any.permission:accounting.view,purchase_orders.create,purchase_orders.approve,supplier_invoices.manage,supplier_invoices.approve,supplier_invoices.pay');
            Route::post('/accounts', [$controller, 'account'])->middleware('any.permission:accounting.manage');
            Route::post('/journals', [$controller, 'journal'])->middleware('any.permission:accounting.manage');
            Route::post('/journals/{uuid}/post', [$controller, 'postJournal'])->middleware('any.permission:accounting.post');
            Route::post('/journals/{uuid}/reverse', [$controller, 'reverseJournal'])->middleware('any.permission:accounting.post');
            Route::delete('/journals/{uuid}', [$controller, 'deleteDraft'])->middleware('any.permission:accounting.manage');
            Route::post('/periods', [$controller, 'period'])->middleware('any.permission:accounting.close');
            Route::post('/periods/{uuid}/close', [$controller, 'closePeriod'])->middleware('any.permission:accounting.close');
            Route::post('/periods/{uuid}/reopen', [$controller, 'reopenPeriod'])->middleware('any.permission:accounting.close');
            Route::post('/periods/{uuid}/split', [$controller, 'splitPeriod'])->middleware('any.permission:accounting.close');
            Route::post('/orders', [$controller, 'order'])->middleware('any.permission:purchase_orders.create');
            Route::post('/orders/{uuid}/approve', [$controller, 'approveOrder'])->middleware('any.permission:purchase_orders.approve');
            Route::delete('/orders/{uuid}', [$controller, 'deleteOrder'])->middleware('any.permission:purchase_orders.create');
            Route::post('/invoices', [$controller, 'invoice'])->middleware('any.permission:supplier_invoices.manage');
            Route::post('/invoices/{uuid}/approve', [$controller, 'approveInvoice'])->middleware('any.permission:supplier_invoices.approve');
            Route::delete('/invoices/{uuid}', [$controller, 'deleteInvoice'])->middleware('any.permission:supplier_invoices.manage');
            Route::post('/invoices/{uuid}/pay', [$controller, 'payInvoice'])->middleware('any.permission:supplier_invoices.pay');
            Route::post('/budgets', [$controller, 'budget'])->middleware('any.permission:project_budgets.manage');
            Route::delete('/budgets/{uuid}', [$controller, 'deleteBudget'])->middleware('any.permission:project_budgets.manage');
            Route::post('/reconciliations', [$controller, 'reconciliation'])->middleware('any.permission:accounting.manage');
        });
        Route::get('/settings/system-reset/preview', [SystemDataResetController::class, 'preview']);
        Route::post('/settings/system-reset/prepare', [SystemDataResetController::class, 'prepare']);
        Route::post('/settings/system-reset/{runId}/execute', [SystemDataResetController::class, 'execute']);
        Route::get('/settings/offline-policy', [OfflinePolicyController::class, 'show']);
        Route::put('/settings/offline-policy', [OfflinePolicyController::class, 'update'])->middleware('any.permission:roles.update');
        Route::get('/settings/biometric-attendance', [BiometricAttendanceController::class, 'show'])->middleware('any.permission:employees.view,employees.update');
        Route::put('/settings/biometric-attendance', [BiometricAttendanceController::class, 'update'])->middleware('any.permission:employees.update');
        Route::post('/settings/biometric-attendance/validate', [BiometricAttendanceController::class, 'validateConnection'])->middleware('any.permission:employees.update');
        Route::post('/settings/biometric-attendance/sync', [BiometricAttendanceController::class, 'syncNow'])->middleware('any.permission:employees.update');
        Route::delete('/settings/biometric-attendance/demo-punches', [BiometricAttendanceController::class, 'clearDemoPunches'])->middleware('any.permission:employees.update');

        Route::get('/approvals', [ApprovalController::class, 'index'])->middleware('any.permission:inventory.approve,purchase_requests.approve,asset_requests.approve,sales.approve,payroll.approve,rental_payments.approve');
        Route::post('/approvals/{approval}/approve', [ApprovalController::class, 'approve'])->middleware('any.permission:inventory.approve,purchase_requests.approve,asset_requests.approve,sales.approve,payroll.approve,rental_payments.approve');
        Route::post('/approvals/{approval}/reject', [ApprovalController::class, 'reject'])->middleware('any.permission:inventory.approve,purchase_requests.approve,asset_requests.approve,sales.approve,payroll.approve,rental_payments.approve');
        Route::get('/dashboard/summary', [DashboardSummaryController::class, 'show']);
        Route::get('/attendance', [AttendanceController::class, 'index'])->middleware('any.permission:employees.view');

        Route::get('/customers', [CustomerController::class, 'index'])->middleware('can:customers.view');
        Route::post('/customers', [CustomerController::class, 'store'])->middleware('can:customers.create');
        Route::put('/customers/{uuid}', [CustomerController::class, 'update'])->middleware('can:customers.update');
        Route::delete('/customers/{uuid}', [CustomerController::class, 'destroy'])->middleware('can:customers.update');
        Route::delete('/customers/{uuid}/force', [CustomerController::class, 'forceDestroy'])->middleware('can:customers.update');
        Route::post('/customers/{uuid}/attachments', [CustomerController::class, 'storeAttachmentOnly'])->middleware('can:customers.update');

        Route::get('/roles/permission-options', [UserRoleController::class, 'permissionOptions'])->middleware('any.permission:roles.view,roles.create,roles.update');
        Route::get('/roles', [UserRoleController::class, 'index'])->middleware('any.permission:roles.view,roles.create,roles.update');
        Route::post('/roles', [UserRoleController::class, 'store'])->middleware('any.permission:roles.create');
        Route::put('/roles/{uuid}', [UserRoleController::class, 'update'])->middleware('any.permission:roles.update');
        Route::delete('/roles/{uuid}', [UserRoleController::class, 'destroy'])->middleware('any.permission:roles.update');
        Route::delete('/roles/{uuid}/force', [UserRoleController::class, 'forceDestroy'])->middleware('any.permission:roles.update');

        Route::get('/users', [UserController::class, 'index'])->middleware('any.permission:users.view,users.create,users.update');
        Route::post('/users', [UserController::class, 'store'])->middleware('any.permission:users.create');
        Route::put('/users/{uuid}', [UserController::class, 'update'])->middleware('any.permission:users.update');
        Route::delete('/users/{uuid}', [UserController::class, 'destroy'])->middleware('any.permission:users.update');
        Route::delete('/users/{uuid}/force', [UserController::class, 'forceDestroy'])->middleware('any.permission:users.update');
        Route::get('/users/role-options', [UserController::class, 'roleOptions'])->middleware('any.permission:users.view,users.create,users.update');

        Route::get('/apartments', [ApartmentController::class, 'index'])->middleware('can:apartments.view');
        Route::get('/apartments/{uuid}', [ApartmentController::class, 'show'])->middleware('can:apartments.view');
        Route::get('/apartment-assignment-histories', [ApartmentAssignmentHistoryController::class, 'index'])->middleware('can:apartments.view');
        Route::post('/apartments', [ApartmentController::class, 'store'])->middleware('can:apartments.create');
        Route::put('/apartments/{uuid}', [ApartmentController::class, 'update'])->middleware('can:apartments.update');
        Route::delete('/apartments/{uuid}', [ApartmentController::class, 'destroy'])->middleware('can:apartments.update');
        Route::delete('/apartments/{uuid}/force', [ApartmentController::class, 'forceDestroy'])->middleware('can:apartments.update');

        Route::get('/employees', [EmployeeController::class, 'index'])->middleware('any.permission:employees.view,employees.create,employees.update,payroll.view,payroll.pay,payroll.advance');
        Route::post('/employees', [EmployeeController::class, 'store'])->middleware('any.permission:employees.create');
        Route::put('/employees/{uuid}', [EmployeeController::class, 'update'])->middleware('any.permission:employees.update');
        Route::delete('/employees/{uuid}', [EmployeeController::class, 'destroy'])->middleware('any.permission:employees.update');
        Route::delete('/employees/{uuid}/force', [EmployeeController::class, 'forceDestroy'])->middleware('any.permission:employees.update');
        Route::get('/employee-salary-histories', [EmployeeSalaryHistoryController::class, 'index'])->middleware('any.permission:employees.view,payroll.view');

        Route::get('/salary-advances', [SalaryAdvanceController::class, 'index'])->middleware('any.permission:payroll.view,payroll.advance,payroll.approve');
        Route::post('/salary-advances', [SalaryAdvanceController::class, 'store'])->middleware('any.permission:payroll.advance');
        Route::put('/salary-advances/{uuid}', [SalaryAdvanceController::class, 'update'])->middleware('any.permission:payroll.advance');
        Route::delete('/salary-advances/{uuid}', [SalaryAdvanceController::class, 'destroy'])->middleware('any.permission:payroll.advance');
        Route::delete('/salary-advances/{uuid}/force', [SalaryAdvanceController::class, 'forceDestroy'])->middleware('any.permission:payroll.advance');

        Route::get('/salary-payments', [SalaryPaymentController::class, 'index'])->middleware('any.permission:payroll.view,payroll.pay,payroll.approve');
        Route::post('/salary-payments', [SalaryPaymentController::class, 'store'])->middleware('any.permission:payroll.pay');
        Route::put('/salary-payments/{uuid}', [SalaryPaymentController::class, 'update'])->middleware('any.permission:payroll.pay');
        Route::delete('/salary-payments/{uuid}', [SalaryPaymentController::class, 'destroy'])->middleware('any.permission:payroll.pay');
        Route::delete('/salary-payments/{uuid}/force', [SalaryPaymentController::class, 'forceDestroy'])->middleware('any.permission:payroll.pay');

        Route::get('/accounts', [AccountController::class, 'index'])->middleware('any.permission:accounts.view,accounts.create,accounts.update,accounting.view,accounting.manage,account_transactions.view,installments.pay,municipality.record_receipt,rental_payments.process,purchase_requests.finance,payroll.pay,payments.approve');
        Route::post('/accounts', [AccountController::class, 'store'])->middleware('any.permission:accounts.create');
        Route::put('/accounts/{uuid}', [AccountController::class, 'update'])->middleware('any.permission:accounts.update');
        Route::delete('/accounts/{uuid}', [AccountController::class, 'destroy'])->middleware('any.permission:accounts.update');
        Route::delete('/accounts/{uuid}/force', [AccountController::class, 'forceDestroy'])->middleware('any.permission:accounts.update');
        Route::get('/account-transactions', [AccountTransactionController::class, 'index'])->middleware('any.permission:account_transactions.view,accounts.view,installments.pay,municipality.record_receipt,rental_payments.process,purchase_requests.finance,payroll.pay,payments.approve,reports.view');
        Route::get('/exchange-rates', [ExchangeRateController::class, 'index'])->middleware('any.permission:exchange_rates.view,exchange_rates.create,exchange_rates.update,payroll.view,payroll.pay');
        Route::post('/exchange-rates', [ExchangeRateController::class, 'store'])->middleware('any.permission:exchange_rates.create');
        Route::put('/exchange-rates/{uuid}', [ExchangeRateController::class, 'update'])->middleware('any.permission:exchange_rates.update');
        Route::delete('/exchange-rates/{uuid}', [ExchangeRateController::class, 'destroy'])->middleware('any.permission:exchange_rates.update');
        Route::delete('/exchange-rates/{uuid}/force', [ExchangeRateController::class, 'forceDestroy'])->middleware('any.permission:exchange_rates.update');
        Route::get('/expense-categories', [ExpenseCategoryController::class, 'index'])->middleware('any.permission:accounts.view,accounts.create,accounts.update,accounting.view,accounting.manage');
        Route::post('/expense-categories', [ExpenseCategoryController::class, 'store'])->middleware('any.permission:accounts.create,accounting.manage');
        Route::put('/expense-categories/{uuid}', [ExpenseCategoryController::class, 'update'])->middleware('any.permission:accounts.update,accounting.manage');
        Route::delete('/expense-categories/{uuid}', [ExpenseCategoryController::class, 'destroy'])->middleware('any.permission:accounts.update,accounting.manage');
        Route::get('/expenses', [ExpenseController::class, 'index'])->middleware('any.permission:accounts.view,accounts.create,accounts.update,accounting.view,accounting.manage,reports.view');
        Route::post('/expenses', [ExpenseController::class, 'store'])->middleware('any.permission:accounts.create,accounting.manage');
        Route::post('/expenses/{uuid}/approve', [ExpenseController::class, 'approve'])->middleware('any.permission:accounting.post');
        Route::post('/expenses/{uuid}/reject', [ExpenseController::class, 'reject'])->middleware('any.permission:accounting.post');
        Route::put('/expenses/{uuid}', [ExpenseController::class, 'update'])->middleware('any.permission:accounts.update,accounting.manage');
        Route::delete('/expenses/{uuid}', [ExpenseController::class, 'destroy'])->middleware('any.permission:accounts.update,accounting.manage');
        Route::get('/receivable-payables', [ReceivablePayableController::class, 'index'])->middleware('any.permission:accounts.view,accounts.create,accounts.update,accounting.view,accounting.manage,reports.view');
        Route::post('/receivable-payables', [ReceivablePayableController::class, 'store'])->middleware('any.permission:accounts.create,accounting.manage');
        Route::put('/receivable-payables/{uuid}', [ReceivablePayableController::class, 'update'])->middleware('any.permission:accounts.update,accounting.manage');
        Route::delete('/receivable-payables/{uuid}', [ReceivablePayableController::class, 'destroy'])->middleware('any.permission:accounts.update,accounting.manage');

        Route::get('/projects', [ProjectController::class, 'index'])->middleware('any.permission:projects.view,projects.create,projects.update,apartments.view,apartments.create,apartments.update,sales.create,rentals.create,inventory.request');
        Route::post('/projects', [ProjectController::class, 'store'])->middleware('any.permission:projects.create');
        Route::put('/projects/{uuid}', [ProjectController::class, 'update'])->middleware('any.permission:projects.update');
        Route::delete('/projects/{uuid}', [ProjectController::class, 'destroy'])->middleware('any.permission:projects.update');
        Route::delete('/projects/{uuid}/force', [ProjectController::class, 'forceDestroy'])->middleware('any.permission:projects.update');
        Route::get('/project-contracts', [ProjectContractController::class, 'index'])->middleware('any.permission:contracts.manage,payments.approve,projects.view,accounts.view,reports.view');
        Route::post('/project-contracts', [ProjectContractController::class, 'store'])->middleware('any.permission:contracts.manage');
        Route::put('/project-contracts/{uuid}', [ProjectContractController::class, 'update'])->middleware('any.permission:contracts.manage');
        Route::delete('/project-contracts/{uuid}', [ProjectContractController::class, 'destroy'])->middleware('any.permission:contracts.manage');
        Route::get('/project-contract-payments', [ProjectContractController::class, 'paymentsIndex'])->middleware('any.permission:contracts.manage,payments.approve,accounts.view,account_transactions.view,reports.view');
        Route::post('/project-contracts/{uuid}/payments', [ProjectContractController::class, 'storePayment'])->middleware('any.permission:payments.approve');
        Route::post('/project-contract-payments/{uuid}/void', [ProjectContractController::class, 'voidPayment'])->middleware('any.permission:payments.approve');
        Route::get('/townships', [TownshipController::class, 'index'])->middleware('any.permission:projects.view,projects.create,projects.update,apartments.view,apartments.create,apartments.update,sales.create,rentals.create');
        Route::post('/townships', [TownshipController::class, 'store'])->middleware('any.permission:projects.create');
        Route::put('/townships/{uuid}', [TownshipController::class, 'update'])->middleware('any.permission:projects.update');
        Route::delete('/townships/{uuid}', [TownshipController::class, 'destroy'])->middleware('any.permission:projects.update');
        Route::delete('/townships/{uuid}/force', [TownshipController::class, 'forceDestroy'])->middleware('any.permission:projects.update');

        Route::get('/vendors', [VendorController::class, 'index'])->middleware('any.permission:vendors.view,vendors.create,vendors.update,vendors.manage,contracts.manage,purchase_requests.view,purchase_requests.create,purchase_requests.update,inventory.issue');
        Route::post('/vendors', [VendorController::class, 'store'])->middleware('any.permission:vendors.create,vendors.manage');
        Route::put('/vendors/{uuid}', [VendorController::class, 'update'])->middleware('any.permission:vendors.update,vendors.manage');
        Route::delete('/vendors/{uuid}', [VendorController::class, 'destroy'])->middleware('any.permission:vendors.update,vendors.manage');
        Route::delete('/vendors/{uuid}/force', [VendorController::class, 'forceDestroy'])->middleware('any.permission:vendors.update,vendors.manage');

        Route::get('/warehouses', [WarehouseController::class, 'index'])->middleware('any.permission:warehouses.view,warehouses.create,warehouses.update,warehouse_stock.view,material_requests.view,material_requests.create,material_requests.issue,purchase_requests.view,purchase_requests.create,purchase_requests.receive,asset_requests.view,asset_requests.create,asset_requests.issue,inventory.request,inventory.issue');
        Route::post('/warehouses', [WarehouseController::class, 'store'])->middleware('any.permission:warehouses.create');
        Route::put('/warehouses/{uuid}', [WarehouseController::class, 'update'])->middleware('any.permission:warehouses.update');
        Route::delete('/warehouses/{uuid}', [WarehouseController::class, 'destroy'])->middleware('any.permission:warehouses.update');
        Route::delete('/warehouses/{uuid}/force', [WarehouseController::class, 'forceDestroy'])->middleware('any.permission:warehouses.update');

        Route::get('/materials', [MaterialController::class, 'index'])->middleware('any.permission:materials.view,materials.create,materials.update,warehouse_stock.view,material_requests.view,material_requests.create,material_requests.issue,purchase_requests.view,purchase_requests.create,purchase_requests.receive,inventory.request,inventory.issue');
        Route::post('/materials', [MaterialController::class, 'store'])->middleware('any.permission:materials.create');
        Route::put('/materials/{uuid}', [MaterialController::class, 'update'])->middleware('any.permission:materials.update');
        Route::delete('/materials/{uuid}', [MaterialController::class, 'destroy'])->middleware('any.permission:materials.update');
        Route::delete('/materials/{uuid}/force', [MaterialController::class, 'forceDestroy'])->middleware('any.permission:materials.update');
        Route::post('/materials/{uuid}/assign-stock', [MaterialController::class, 'assignLegacyStock'])->middleware('any.permission:materials.update,inventory.issue');

        Route::get('/company-assets', [CompanyAssetController::class, 'index'])->middleware('any.permission:company_assets.view,company_assets.create,company_assets.update,asset_requests.view,asset_requests.create,asset_requests.issue,purchase_requests.view,purchase_requests.create,purchase_requests.receive,inventory.request,inventory.issue');
        Route::post('/company-assets', [CompanyAssetController::class, 'store'])->middleware('any.permission:company_assets.create');
        Route::put('/company-assets/{uuid}', [CompanyAssetController::class, 'update'])->middleware('any.permission:company_assets.update');
        Route::delete('/company-assets/{uuid}', [CompanyAssetController::class, 'destroy'])->middleware('any.permission:company_assets.update');
        Route::delete('/company-assets/{uuid}/force', [CompanyAssetController::class, 'forceDestroy'])->middleware('any.permission:company_assets.update');

        Route::get('/material-requests', [MaterialRequestController::class, 'index'])->middleware('any.permission:material_requests.view,material_requests.create,material_requests.update,material_requests.issue,inventory.request,inventory.approve,inventory.issue');
        Route::post('/material-requests', [MaterialRequestController::class, 'store'])->middleware('any.permission:material_requests.create,inventory.request');
        Route::put('/material-requests/{uuid}', [MaterialRequestController::class, 'update'])->middleware('any.permission:material_requests.update,material_requests.create,inventory.request');
        Route::delete('/material-requests/{uuid}', [MaterialRequestController::class, 'destroy'])->middleware('any.permission:material_requests.update,material_requests.create,inventory.request');
        Route::delete('/material-requests/{uuid}/force', [MaterialRequestController::class, 'forceDestroy'])->middleware('any.permission:material_requests.update,inventory.approve');
        Route::post('/material-requests/{uuid}/approve', [MaterialRequestController::class, 'approve'])->middleware('any.permission:inventory.approve');
        Route::post('/material-requests/{uuid}/reject', [MaterialRequestController::class, 'reject'])->middleware('any.permission:inventory.approve');
        Route::post('/material-requests/{uuid}/issue', [MaterialRequestController::class, 'issue'])->middleware('any.permission:material_requests.issue,inventory.issue');
        Route::post('/material-requests/{uuid}/return', [MaterialRequestController::class, 'returnMaterials'])->middleware('any.permission:material_requests.create,material_requests.issue,inventory.request,inventory.issue');

        Route::get('/purchase-requests', [PurchaseRequestController::class, 'index'])->middleware('any.permission:purchase_requests.view,purchase_requests.create,purchase_requests.update,purchase_requests.approve,purchase_requests.finance,purchase_requests.receive,inventory.request,inventory.approve,inventory.issue');
        Route::post('/purchase-requests', [PurchaseRequestController::class, 'store'])->middleware('any.permission:purchase_requests.create,inventory.issue');
        Route::put('/purchase-requests/{uuid}', [PurchaseRequestController::class, 'update'])->middleware('any.permission:purchase_requests.update,purchase_requests.create,inventory.issue');
        Route::delete('/purchase-requests/{uuid}', [PurchaseRequestController::class, 'destroy'])->middleware('any.permission:purchase_requests.update,purchase_requests.create,inventory.issue');
        Route::delete('/purchase-requests/{uuid}/force', [PurchaseRequestController::class, 'forceDestroy'])->middleware('any.permission:purchase_requests.update,purchase_requests.approve,inventory.approve');
        Route::post('/purchase-requests/{uuid}/approve', [PurchaseRequestController::class, 'approve'])->middleware('any.permission:purchase_requests.approve,inventory.approve');
        Route::post('/purchase-requests/{uuid}/review', [PurchaseRequestController::class, 'review'])->middleware('any.permission:purchase_requests.review');
        Route::post('/purchase-requests/{uuid}/reject', [PurchaseRequestController::class, 'reject'])->middleware('any.permission:purchase_requests.approve,inventory.approve');
        Route::post('/purchase-requests/{uuid}/process-payment', [PurchaseRequestController::class, 'processPayment'])->middleware('any.permission:purchase_requests.finance');
        Route::post('/purchase-requests/{uuid}/receive', [PurchaseRequestController::class, 'receive'])->middleware('any.permission:purchase_requests.receive,inventory.issue');

        Route::get('/asset-requests', [AssetRequestController::class, 'index'])->middleware('any.permission:asset_requests.view,asset_requests.create,asset_requests.update,asset_requests.approve,asset_requests.issue,inventory.request,inventory.approve,inventory.issue');
        Route::post('/asset-requests', [AssetRequestController::class, 'store'])->middleware('any.permission:asset_requests.create,inventory.request');
        Route::put('/asset-requests/{uuid}', [AssetRequestController::class, 'update'])->middleware('any.permission:asset_requests.update,asset_requests.create,inventory.request');
        Route::delete('/asset-requests/{uuid}', [AssetRequestController::class, 'destroy'])->middleware('any.permission:asset_requests.update,asset_requests.create,inventory.request');
        Route::delete('/asset-requests/{uuid}/force', [AssetRequestController::class, 'forceDestroy'])->middleware('any.permission:asset_requests.update,asset_requests.approve,inventory.approve');
        Route::post('/asset-requests/{uuid}/approve', [AssetRequestController::class, 'approve'])->middleware('any.permission:asset_requests.approve,inventory.approve');
        Route::post('/asset-requests/{uuid}/reject', [AssetRequestController::class, 'reject'])->middleware('any.permission:asset_requests.approve,inventory.approve');
        Route::post('/asset-requests/{uuid}/allocate', [AssetRequestController::class, 'allocate'])->middleware('any.permission:asset_requests.issue,inventory.issue');
        Route::post('/asset-requests/{uuid}/return', [AssetRequestController::class, 'returnAsset'])->middleware('any.permission:asset_requests.create,asset_requests.issue,inventory.request,inventory.issue');

        Route::get('/stock-movements', [StockMovementController::class, 'index'])->middleware('any.permission:stock_movements.view,warehouse_stock.view,material_requests.view,purchase_requests.view,inventory.request,inventory.issue,reports.view');
        Route::get('/warehouse-material-stocks', [WarehouseMaterialStockController::class, 'index'])->middleware('any.permission:warehouse_stock.view,material_requests.view,purchase_requests.view,inventory.request,inventory.issue,reports.view');
        Route::get('/project-material-stocks', [ProjectMaterialStockController::class, 'index'])->middleware('any.permission:warehouse_stock.view,material_requests.view,inventory.request,inventory.issue,reports.view');

        Route::get('/apartment-sales', [ApartmentSaleController::class, 'index'])->middleware('any.permission:sales.create,sales.approve,sales.cancel,installments.pay,municipality.view,reports.view');
        Route::post('/apartment-sales', [ApartmentSaleController::class, 'store'])->middleware('can:sales.create');
        Route::put('/apartment-sales/{uuid}', [ApartmentSaleController::class, 'update'])->middleware('can:sales.create');
        Route::delete('/apartment-sales/{uuid}', [ApartmentSaleController::class, 'destroy'])->middleware('can:sales.cancel');
        Route::delete('/apartment-sales/{uuid}/force', [ApartmentSaleController::class, 'forceDestroy'])->middleware('can:sales.cancel');
        Route::post('/apartment-sales/{uuid}/approve', [ApartmentSaleController::class, 'approve'])->middleware('can:sales.approve');
        Route::post('/apartment-sales/{uuid}/reject', [ApartmentSaleController::class, 'reject'])->middleware('can:sales.approve');
        Route::post('/apartment-sales/{uuid}/handover-key', [ApartmentSaleController::class, 'handoverKey'])->middleware('can:sales.create');
        Route::post('/apartment-sales/{uuid}/terminate', [ApartmentSaleController::class, 'terminate'])->middleware('can:sales.create');
        Route::post('/apartment-sales/{uuid}/issue-deed', [ApartmentSaleController::class, 'issueDeed'])->middleware('can:sales.approve');
        Route::get('/apartment-sales/{uuid}/installment-payments', [ApartmentSaleController::class, 'installmentPayments'])->middleware('any.permission:sales.create,sales.approve,installments.pay,municipality.view,reports.view');
        Route::get('/apartment-sales/{uuid}/possession-logs', [ApartmentSaleController::class, 'possessionLogs'])->middleware('any.permission:sales.create,sales.approve,municipality.view,reports.view');
        Route::get('/apartment-sales/{uuid}/municipality-letter', [MunicipalityWorkflowController::class, 'showLetter'])->middleware('can:municipality.view');
        Route::post('/apartment-sales/{uuid}/municipality-letter', [MunicipalityWorkflowController::class, 'generateLetter'])->middleware('can:municipality.view');
        Route::get('/apartment-sales/{uuid}/municipality-receipts', [MunicipalityWorkflowController::class, 'receiptList'])->middleware('can:municipality.view');
        Route::post('/apartment-sales/{uuid}/municipality-receipts', [MunicipalityWorkflowController::class, 'storeReceipt'])->middleware('can:municipality.record_receipt');

        Route::get('/installments', [InstallmentController::class, 'index'])->middleware('any.permission:installments.pay,sales.create,sales.approve,municipality.view,reports.view');
        Route::post('/installments/{uuid}/pay', [InstallmentController::class, 'pay'])->middleware('can:installments.pay');

        Route::get('/rentals', [ApartmentRentalController::class, 'index'])->middleware('can:rentals.view');
        Route::post('/rentals', [ApartmentRentalController::class, 'store'])->middleware('can:rentals.create');
        Route::put('/rentals/{uuid}', [ApartmentRentalController::class, 'update'])->middleware('can:rentals.update');
        Route::delete('/rentals/{uuid}', [ApartmentRentalController::class, 'destroy'])->middleware('can:rentals.update');
        Route::post('/rentals/{uuid}/bills', [ApartmentRentalController::class, 'generateBill'])->middleware('can:rental_payments.process');
        Route::post('/rentals/{uuid}/payments', [ApartmentRentalController::class, 'addPayment'])->middleware('can:rental_payments.process');
        Route::post('/rentals/{uuid}/handover-key', [ApartmentRentalController::class, 'handoverKey'])->middleware('can:rentals.approve');
        Route::post('/rentals/{uuid}/close', [ApartmentRentalController::class, 'close'])->middleware('can:rentals.close');

        Route::get('/rental-payments', [ApartmentRentalController::class, 'paymentsIndex'])->middleware('can:rental_payments.view');
        Route::post('/rental-payments/{uuid}/approve', [ApartmentRentalController::class, 'approvePayment'])->middleware('can:rental_payments.approve');
        Route::post('/rental-payments/{uuid}/reject', [ApartmentRentalController::class, 'rejectPayment'])->middleware('can:rental_payments.approve');
        Route::post('/rental-payments/{uuid}/process', [ApartmentRentalController::class, 'processPayment'])->middleware('can:rental_payments.process');

        Route::get('/notifications', [NotificationController::class, 'index']);
        Route::post('/notifications/read-all', [NotificationController::class, 'markAllRead']);
        Route::post('/notifications/{id}/read', [NotificationController::class, 'markRead']);
        Route::delete('/notifications/read', [NotificationController::class, 'destroyRead']);
        Route::delete('/notifications/{id}', [NotificationController::class, 'destroy']);

        Route::get('/crm/messages', [CrmMessageController::class, 'index'])->middleware('any.permission:customers.view');
        Route::post('/crm/messages', [CrmMessageController::class, 'store'])->middleware('any.permission:customers.view');
        Route::post('/crm/messages/{id}/retry', [CrmMessageController::class, 'retry'])->middleware('any.permission:customers.view');
        Route::post('/crm/reminders/run', [CrmMessageController::class, 'runInstallmentReminders'])->middleware('any.permission:customers.view');

        Route::get('/documents', [DocumentController::class, 'index']);
        Route::get('/documents/reference-options', [DocumentController::class, 'referenceOptions']);
        Route::post('/documents', [DocumentController::class, 'store']);
        Route::delete('/documents/{id}', [DocumentController::class, 'destroy']);

        Route::get('/document-types', [DocumentTypeController::class, 'index']);
        Route::post('/document-types', [DocumentTypeController::class, 'store'])->middleware('any.permission:roles.update');
        Route::put('/document-types/{uuid}', [DocumentTypeController::class, 'update'])->middleware('any.permission:roles.update');
        Route::delete('/document-types/{uuid}', [DocumentTypeController::class, 'destroy'])->middleware('any.permission:roles.update');

        Route::post('/sync/push', [SyncController::class, 'push']);
        Route::get('/sync/pull', [SyncController::class, 'pull']);
    });
});
