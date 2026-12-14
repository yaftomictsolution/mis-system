<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use Spatie\Permission\Models\Permission;
use Spatie\Permission\Models\Role;
use Spatie\Permission\PermissionRegistrar;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('ledger_accounts', function (Blueprint $table) {
            $table->id();
            $table->uuid('uuid')->unique();
            $table->string('code', 40)->unique();
            $table->string('name');
            $table->string('type', 20);
            $table->foreignId('parent_id')->nullable()->constrained('ledger_accounts')->restrictOnDelete();
            $table->foreignId('payment_account_id')->nullable()->unique()->constrained('accounts')->restrictOnDelete();
            $table->boolean('is_active')->default(true);
            $table->timestamps();
        });
        Schema::create('accounting_periods', function (Blueprint $table) {
            $table->id();
            $table->uuid('uuid')->unique();
            $table->string('name');
            $table->date('start_date');
            $table->date('end_date');
            $table->string('status', 20)->default('open');
            $table->foreignId('closed_by')->nullable()->constrained('users')->restrictOnDelete();
            $table->timestamp('closed_at')->nullable();
            $table->timestamps();
        });
        Schema::create('journal_entries', function (Blueprint $table) {
            $table->id();
            $table->uuid('uuid')->unique();
            $table->string('number', 80)->unique();
            $table->string('source_key', 160)->nullable()->unique();
            $table->string('request_hash', 64)->nullable();
            $table->string('source_type', 80)->default('manual');
            $table->string('source_reference', 255);
            $table->date('entry_date')->index();
            $table->text('description');
            $table->string('status', 20)->default('draft');
            $table->foreignId('created_by')->nullable()->constrained('users')->restrictOnDelete();
            $table->foreignId('posted_by')->nullable()->constrained('users')->restrictOnDelete();
            $table->timestamp('posted_at')->nullable();
            $table->foreignId('reversal_of_id')->nullable()->unique()->constrained('journal_entries')->restrictOnDelete();
            $table->timestamps();
        });
        Schema::create('journal_lines', function (Blueprint $table) {
            $table->id();
            $table->foreignId('journal_entry_id')->constrained('journal_entries')->cascadeOnDelete();
            $table->foreignId('ledger_account_id')->constrained('ledger_accounts')->restrictOnDelete();
            $table->decimal('debit', 18, 2)->default(0);
            $table->decimal('credit', 18, 2)->default(0);
            $table->foreignId('project_id')->nullable()->constrained('projects')->restrictOnDelete();
            $table->foreignId('township_id')->nullable()->constrained('townships')->restrictOnDelete();
            $table->foreignId('apartment_id')->nullable()->constrained('apartments')->restrictOnDelete();
            $table->string('cost_category', 80)->nullable();
            $table->string('phase', 80)->default('');
            $table->string('building', 80)->default('');
            $table->text('description')->nullable();
        });
        Schema::create('purchase_orders', function (Blueprint $table) {
            $table->id();
            $table->uuid('uuid')->unique();
            $table->string('request_hash', 64);
            $table->string('number', 80)->unique();
            $table->foreignId('purchase_request_id')->unique()->constrained('purchase_requests')->restrictOnDelete();
            $table->foreignId('vendor_id')->constrained('vendors')->restrictOnDelete();
            $table->foreignId('project_id')->nullable()->constrained('projects')->restrictOnDelete();
            $table->date('order_date');
            $table->decimal('total_usd', 18, 2);
            $table->json('items');
            $table->string('status', 20)->default('draft');
            $table->string('document_reference');
            $table->text('notes')->nullable();
            $table->foreignId('created_by')->constrained('users')->restrictOnDelete();
            $table->foreignId('approved_by')->nullable()->constrained('users')->restrictOnDelete();
            $table->timestamp('approved_at')->nullable();
            $table->timestamps();
        });
        Schema::create('supplier_invoices', function (Blueprint $table) {
            $table->id();
            $table->uuid('uuid')->unique();
            $table->string('request_hash', 64);
            $table->string('invoice_number', 120);
            $table->foreignId('purchase_order_id')->constrained('purchase_orders')->restrictOnDelete();
            $table->foreignId('vendor_id')->constrained('vendors')->restrictOnDelete();
            $table->foreignId('project_id')->nullable()->constrained('projects')->restrictOnDelete();
            $table->date('invoice_date');
            $table->date('due_date');
            $table->decimal('amount_usd', 18, 2);
            $table->decimal('paid_usd', 18, 2)->default(0);
            $table->string('status', 20)->default('draft');
            $table->string('document_reference');
            $table->foreignId('created_by')->constrained('users')->restrictOnDelete();
            $table->foreignId('approved_by')->nullable()->constrained('users')->restrictOnDelete();
            $table->timestamps();
            $table->unique(['vendor_id', 'invoice_number']);
        });
        Schema::create('supplier_invoice_payments', function (Blueprint $table) {
            $table->id();
            $table->uuid('uuid')->unique();
            $table->string('request_hash', 64);
            $table->foreignId('supplier_invoice_id')->constrained('supplier_invoices')->restrictOnDelete();
            $table->foreignId('account_transaction_id')->unique()->constrained('account_transactions')->restrictOnDelete();
            $table->decimal('amount_usd', 18, 2);
            $table->string('document_reference');
            $table->date('payment_date');
            $table->foreignId('created_by')->constrained('users')->restrictOnDelete();
            $table->timestamps();
        });
        Schema::create('project_budgets', function (Blueprint $table) {
            $table->id();
            $table->uuid('uuid')->unique();
            $table->foreignId('project_id')->constrained('projects')->restrictOnDelete();
            $table->foreignId('township_id')->nullable()->constrained('townships')->restrictOnDelete();
            $table->string('phase', 80)->default('');
            $table->string('building', 80)->default('');
            $table->string('cost_category', 80);
            $table->string('scope_key', 64)->unique();
            $table->decimal('amount_usd', 18, 2);
            $table->decimal('area_sqm', 18, 2)->nullable();
            $table->text('notes')->nullable();
            $table->foreignId('created_by')->constrained('users')->restrictOnDelete();
            $table->timestamps();
        });
        Schema::create('bank_reconciliations', function (Blueprint $table) {
            $table->id();
            $table->uuid('uuid')->unique();
            $table->foreignId('account_id')->constrained('accounts')->restrictOnDelete();
            $table->date('statement_date');
            $table->decimal('statement_balance', 18, 2);
            $table->decimal('outstanding_deposits', 18, 2)->default(0);
            $table->decimal('outstanding_payments', 18, 2)->default(0);
            $table->decimal('book_balance', 18, 2);
            $table->decimal('difference', 18, 2);
            $table->string('document_reference');
            $table->string('status', 20)->default('draft');
            $table->foreignId('created_by')->constrained('users')->restrictOnDelete();
            $table->timestamps();
        });

        $accounts = [
            '1100' => ['Cash', 'asset'], '1110' => ['Bank', 'asset'],
            '1200' => ['Customer Receivables', 'asset'], '1300' => ['Materials Inventory', 'asset'],
            '1400' => ['Land', 'asset'], '1500' => ['Construction Work in Progress', 'asset'],
            '1600' => ['Completed Apartments', 'asset'], '1700' => ['Equipment and Vehicles', 'asset'],
            '1800' => ['Supplier and Contractor Advances', 'asset'], '1900' => ['Employee Advances', 'asset'],
            '1950' => ['Unclassified Transactions - Review Required', 'asset'],
            '2100' => ['Supplier Payables', 'liability'], '2200' => ['Customer Advances', 'liability'],
            '2300' => ['Municipality Payable', 'liability'], '2400' => ['Employee Payable', 'liability'],
            '2500' => ['Taxes Payable', 'liability'], '2600' => ['Loans and Financing', 'liability'],
            '2700' => ['Goods Received Not Invoiced', 'liability'],
            '3100' => ['Owner Capital', 'equity'], '3200' => ['Retained Earnings', 'equity'],
            '3900' => ['Opening Balance Equity', 'equity'],
            '4100' => ['Apartment Sales Revenue', 'revenue'], '4200' => ['Shop Sales Revenue', 'revenue'],
            '4300' => ['Rental Income', 'revenue'], '4900' => ['Other Income', 'revenue'],
            '5100' => ['Apartment Cost of Sales', 'expense'], '5200' => ['Salaries', 'expense'],
            '5300' => ['Marketing', 'expense'], '5400' => ['Utilities', 'expense'],
            '5500' => ['Transportation', 'expense'], '5600' => ['Office Expenses', 'expense'],
            '5700' => ['Legal and Professional', 'expense'], '5800' => ['Maintenance', 'expense'],
            '5900' => ['Other Operating Expenses', 'expense'],
        ];
        foreach ($accounts as $code => [$name, $type]) {
            DB::table('ledger_accounts')->insert(['uuid' => (string) Str::uuid(), 'code' => $code, 'name' => $name, 'type' => $type, 'is_active' => true, 'created_at' => now(), 'updated_at' => now()]);
        }
        DB::table('accounting_periods')->insert(['uuid' => (string) Str::uuid(), 'name' => (string) now()->year, 'start_date' => now()->startOfYear()->toDateString(), 'end_date' => now()->endOfYear()->toDateString(), 'status' => 'open', 'created_at' => now(), 'updated_at' => now()]);

        foreach (['accounting.view', 'accounting.manage', 'accounting.post', 'accounting.close', 'purchase_orders.create', 'purchase_orders.approve', 'supplier_invoices.manage', 'supplier_invoices.approve', 'supplier_invoices.pay', 'project_budgets.manage'] as $name) {
            $permission = Permission::findOrCreate($name, 'web');
            foreach (Role::whereIn('name', ['Admin', 'Accountant', 'Finance', 'FinanceManager', 'Finance Manager'])->get() as $role) {
                if ($role->name === 'Admin' || ! in_array($name, ['accounting.close', 'purchase_orders.approve', 'supplier_invoices.approve'], true)) {
                    $role->givePermissionTo($permission);
                }
            }
            if ($name === 'purchase_orders.create') {
                foreach (Role::whereIn('name', ['ProcurementOfficer', 'Storekeeper'])->get() as $role) {
                    $role->givePermissionTo($permission);
                }
            }
        }
        app(PermissionRegistrar::class)->forgetCachedPermissions();
    }

    public function down(): void
    {
        foreach (['bank_reconciliations', 'project_budgets', 'supplier_invoice_payments', 'supplier_invoices', 'purchase_orders', 'journal_lines', 'journal_entries', 'accounting_periods', 'ledger_accounts'] as $table) {
            Schema::dropIfExists($table);
        }
    }
};
