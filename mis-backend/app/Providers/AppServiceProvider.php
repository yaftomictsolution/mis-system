<?php

namespace App\Providers;

use App\Models\Account;
use App\Models\AccountTransaction;
use App\Models\ApartmentSale;
use App\Models\Expense;
use App\Models\PurchaseRequest;
use App\Models\StockMovement;
use App\Services\AccountingService;
use App\Services\InventoryValuationService;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\ServiceProvider;

class AppServiceProvider extends ServiceProvider
{
    /**
     * Register any application services.
     */
    public function register(): void
    {
        //
    }

    /**
     * Bootstrap any application services.
     */
    public function boot(): void
    {
        PurchaseRequest::creating(function ($request) {
            if (Schema::hasColumn('purchase_requests', 'procurement_review_required') && in_array($request->status, ['pending', 'pending_admin_approval'])) {
                $request->procurement_review_required = true;
            }
        });
        PurchaseRequest::updating(function ($request) {
            if ($request->isDirty('status') && $request->status === 'approved' && $request->procurement_review_required) {
                if (! $request->procurement_reviewed_at || $request->procurement_review_hash !== $request->procurementFingerprint()
                    || (int) $request->approved_by_user_id === (int) $request->procurement_reviewed_by) {
                    app(AccountingService::class)->fail('Procurement must check the current request first. A different approver must then approve it.');
                }
            }
        });
        Expense::creating(function ($expense) {
            if (Schema::hasColumn('expenses', 'approval_status')) {
                $expense->approval_status = 'pending';
            }
        });
        Expense::updating(function ($expense) {
            if ($expense->getOriginal('account_transaction_id') && $expense->isDirty(['amount', 'account_id', 'expense_date', 'currency_code', 'deleted_at', 'evidence_uuids', 'money_recipient', 'expense_description', 'expense_category_id', 'expense_category_uuid'])) {
                app(AccountingService::class)->fail('A paid expense cannot be edited. Use an approved accounting adjustment.');
            }
        });
        Expense::deleting(function ($expense) {
            if ($expense->account_transaction_id) {
                app(AccountingService::class)->fail('A paid expense must be reversed through a reviewed adjustment, not deleted.');
            }
        });
        ApartmentSale::creating(function ($sale) {
            if (Schema::hasColumn('apartment_sales', 'salesperson_id')) {
                $sale->salesperson_id = $sale->user_id ?: auth()->id();
            }
        });
        Account::created(function ($account) {
            if (Schema::hasTable('ledger_accounts')) {
                app(AccountingService::class)->opening($account);
            }
        });
        Account::updating(function ($account) {
            if (Schema::hasTable('ledger_accounts') && $account->isDirty(['opening_balance', 'currency']) && DB::table('ledger_accounts')->where('payment_account_id', $account->id)->exists()) {
                app(AccountingService::class)->fail('Opening balance and currency cannot be changed after accounting setup. Use a documented adjustment instead.');
            }
        });
        AccountTransaction::created(function ($transaction) {
            if (Schema::hasTable('journal_entries')) {
                app(AccountingService::class)->cashTransaction($transaction);
            }
        });
        StockMovement::created(function ($movement) {
            if (Schema::hasTable('inventory_valuations')) {
                app(InventoryValuationService::class)->movement($movement);
            }
        });
        ApartmentSale::updating(function ($sale) {
            if ($sale->isDirty('salesperson_id')) {
                app(AccountingService::class)->fail('The original salesperson cannot be changed by approval or editing.');
            }
            if (! $sale->getOriginal('revenue_journal_id') && ! DB::table('apartment_sales')->where('id', $sale->id)->whereNotNull('revenue_journal_id')->exists()) {
                return;
            }
            if ($sale->isDirty(['total_price', 'discount', 'net_price', 'customer_id', 'apartment_id', 'sale_kind', 'seller_customer_id', 'commission_amount', 'approved_at', 'key_handover_at', 'key_handover_status', 'deleted_at'])
                || ($sale->isDirty('status') && in_array($sale->status, ['pending', 'cancelled', 'terminated', 'defaulted', 'closed'], true))) {
                app(AccountingService::class)->fail('This handed-over sale has posted accounting. Ask an accountant to review a documented adjustment or cancellation.');
            }
        });
        ApartmentSale::deleting(function ($sale) {
            if ($sale->revenue_journal_id) {
                app(AccountingService::class)->fail('A sale with recognized revenue cannot be deleted. Use an accountant-reviewed cancellation.');
            }
        });
    }
}
