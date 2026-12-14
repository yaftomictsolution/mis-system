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
        Schema::create('accounting_evidence', function (Blueprint $t) {
            $t->id();
            $t->uuid('uuid')->unique();
            $t->string('file_name');
            $t->string('file_path');
            $t->string('sha256', 64);
            $t->string('mime_type');
            $t->unsignedBigInteger('size');
            $t->unsignedBigInteger('uploaded_by');
            $t->timestamps();
        });
        Schema::create('accounting_operations', function (Blueprint $t) {
            $t->id();
            $t->uuid('uuid')->unique();
            $t->string('request_hash', 64);
            $t->string('kind', 50);
            $t->date('entry_date');
            $t->string('reference');
            $t->text('description');
            $t->json('payload');
            $t->uuid('evidence_uuid');
            $t->string('status')->default('draft');
            $t->unsignedBigInteger('created_by');
            $t->unsignedBigInteger('approved_by')->nullable();
            $t->timestamp('approved_at')->nullable();
            $t->unsignedBigInteger('posted_by')->nullable();
            $t->timestamp('posted_at')->nullable();
            $t->unsignedBigInteger('journal_id')->nullable();
            $t->timestamps();
        });
        Schema::create('inventory_valuations', function (Blueprint $t) {
            $t->id();
            $t->string('source_key', 160)->unique();
            $t->unsignedBigInteger('material_id');
            $t->unsignedBigInteger('warehouse_id');
            $t->unsignedBigInteger('project_id')->nullable();
            $t->unsignedBigInteger('request_item_id')->nullable();
            $t->date('entry_date');
            $t->decimal('quantity', 18, 4);
            $t->decimal('value_usd', 18, 2);
            $t->timestamps();
        });
        Schema::create('bank_statement_lines', function (Blueprint $t) {
            $t->id();
            $t->uuid('uuid')->unique();
            $t->unsignedBigInteger('account_id');
            $t->date('transaction_date');
            $t->string('reference');
            $t->string('direction', 3);
            $t->decimal('amount', 18, 2);
            $t->uuid('evidence_uuid');
            $t->unsignedBigInteger('matched_transaction_id')->nullable()->unique();
            $t->unsignedBigInteger('created_by');
            $t->unsignedBigInteger('matched_by')->nullable();
            $t->timestamps();
            $t->unique(['account_id', 'transaction_date', 'reference', 'direction', 'amount'], 'statement_line_identity');
        });
        Schema::table('apartments', function (Blueprint $t) {
            $t->string('building_number', 40)->nullable();
            $t->string('phase', 80)->default('');
            $t->decimal('book_cost_usd', 18, 2)->default(0);
            $t->boolean('cost_finalized')->default(false);
        });
        DB::table('apartments')->update(['building_number' => DB::raw('block_number')]);
        Schema::table('apartment_sales', function (Blueprint $t) {
            $t->unsignedBigInteger('salesperson_id')->nullable();
            $t->decimal('commission_amount', 18, 2)->nullable();
            $t->timestamp('accounting_cancelled_at')->nullable();
            $t->unsignedBigInteger('cancellation_operation_id')->nullable();
        });
        DB::table('apartment_sales')->update(['salesperson_id' => DB::raw('user_id')]);
        Schema::table('expenses', function (Blueprint $t) {
            $t->string('approval_status', 30)->default('legacy');
            $t->unsignedBigInteger('approved_by')->nullable();
            $t->unsignedBigInteger('ledger_account_id')->nullable();
            $t->unsignedBigInteger('project_id')->nullable();
            $t->uuid('evidence_uuid')->nullable();
        });
        Schema::table('purchase_requests', function (Blueprint $t) {
            $t->boolean('procurement_review_required')->default(false);
            $t->unsignedBigInteger('procurement_reviewed_by')->nullable();
            $t->timestamp('procurement_reviewed_at')->nullable();
            $t->string('procurement_review_hash', 64)->nullable();
        });
        $permission = Permission::findOrCreate('purchase_requests.review', 'web');
        foreach (Role::whereIn('name', ['Admin', 'ProcurementOfficer'])->get() as $role) {
            $role->givePermissionTo($permission);
        }
        foreach (Role::whereIn('name', ['Admin', 'ProcurementOfficer'])->get() as $role) {
            $role->givePermissionTo(Permission::findOrCreate('purchase_requests.view', 'web'));
        }
        app(PermissionRegistrar::class)->forgetCachedPermissions();
        foreach (['journal_entries', 'purchase_orders', 'supplier_invoices', 'supplier_invoice_payments'] as $table) {
            Schema::table($table, fn (Blueprint $t) => $t->uuid('evidence_uuid')->nullable());
        }
        foreach (['1210' => ['Seller Recoveries', 'asset'], '2800' => ['Resale Seller Payable', 'liability'],
            '2900' => ['Customer Refunds Payable', 'liability'], '2810' => ['Contractor Retention Payable', 'liability'], '4400' => ['Sales Commission Income', 'revenue'],
            '5150' => ['Construction Expense', 'expense'], '5850' => ['Depreciation Expense', 'expense'],
            '1750' => ['Accumulated Depreciation', 'asset'], '4950' => ['Foreign Exchange Gain', 'revenue'],
            '5950' => ['Foreign Exchange Loss', 'expense']] as $code => [$name, $type]) {
            DB::table('ledger_accounts')->insertOrIgnore(['uuid' => (string) Str::uuid(), 'code' => $code, 'name' => $name, 'type' => $type, 'is_active' => true, 'created_at' => now(), 'updated_at' => now()]);
        }
    }

    public function down(): void
    {
        foreach (['bank_statement_lines', 'inventory_valuations', 'accounting_operations', 'accounting_evidence'] as $table) {
            Schema::dropIfExists($table);
        }
        Schema::table('apartments', fn (Blueprint $t) => $t->dropColumn(['building_number', 'phase', 'book_cost_usd', 'cost_finalized']));
        Schema::table('apartment_sales', fn (Blueprint $t) => $t->dropColumn(['salesperson_id', 'commission_amount', 'accounting_cancelled_at', 'cancellation_operation_id']));
        Schema::table('expenses', fn (Blueprint $t) => $t->dropColumn(['approval_status', 'approved_by', 'ledger_account_id', 'project_id', 'evidence_uuid']));
        Schema::table('purchase_requests', fn (Blueprint $t) => $t->dropColumn(['procurement_review_required', 'procurement_reviewed_by', 'procurement_reviewed_at', 'procurement_review_hash']));
        foreach (['journal_entries', 'purchase_orders', 'supplier_invoices', 'supplier_invoice_payments'] as $table) {
            Schema::table($table, fn (Blueprint $t) => $t->dropColumn('evidence_uuid'));
        }
    }
};
