<?php

use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

// Isolated SQLite fixtures avoid the legacy MySQL-only migrations and all local/live data.
Schema::create('users', function (Blueprint $t) {
    $t->id();
    $t->uuid('uuid');
    $t->string('name');
    $t->string('full_name')->nullable();
    $t->string('email');
    $t->string('password');
    $t->string('status')->default('active');
    $t->unsignedBigInteger('customer_id')->nullable();
    $t->timestamps();
    $t->softDeletes();
});
Schema::create('accounts', function (Blueprint $t) {
    $t->id();
    $t->uuid('uuid');
    $t->string('name');
    $t->string('account_type');
    $t->string('bank_name')->nullable();
    $t->string('currency');
    $t->decimal('opening_balance', 18, 2);
    $t->decimal('current_balance', 18, 2);
    $t->string('status');
    $t->timestamps();
    $t->softDeletes();
});
Schema::create('account_transactions', function (Blueprint $t) {
    $t->id();
    $t->uuid('uuid')->unique();
    $t->unsignedBigInteger('account_id');
    $t->string('direction');
    $t->decimal('amount', 18, 2);
    $t->string('currency_code');
    $t->decimal('exchange_rate_snapshot', 18, 6);
    $t->decimal('amount_usd', 18, 2);
    $t->string('module');
    $t->string('reference_type');
    $t->string('reference_uuid');
    $t->text('description');
    $t->string('payment_method')->nullable();
    $t->dateTime('transaction_date');
    $t->unsignedBigInteger('created_by_user_id')->nullable();
    $t->string('status');
    $t->unsignedBigInteger('reversal_of_id')->nullable();
    $t->json('metadata')->nullable();
    $t->timestamps();
});
foreach (['projects', 'vendors', 'materials', 'warehouses'] as $name) {
    Schema::create($name, function (Blueprint $t) {
        $t->id();
        $t->uuid('uuid')->nullable();
        $t->string('name');
        $t->timestamps();
        $t->softDeletes();
    });
}
Schema::create('townships', function (Blueprint $t) {
    $t->id();
    $t->unsignedBigInteger('project_id');
    $t->string('name');
    $t->softDeletes();
});
Schema::create('apartments', function (Blueprint $t) {
    $t->id();
    $t->unsignedBigInteger('project_id');
    $t->unsignedBigInteger('township_id')->nullable();
    $t->uuid('uuid')->nullable();
    $t->string('apartment_code')->nullable();
    $t->string('unit_number')->nullable();
    $t->string('block_number')->nullable();
    $t->decimal('area_sqm', 18, 2)->default(0);
    $t->string('status')->default('available');
    $t->timestamps();
    $t->softDeletes();
});
Schema::create('customers', function (Blueprint $t) {
    $t->id();
    $t->uuid('uuid');
    $t->string('name');
    $t->timestamps();
    $t->softDeletes();
});
Schema::create('apartment_sales', function (Blueprint $t) {
    $t->id();
    $t->uuid('uuid')->unique();
    $t->string('sale_id')->unique();
    $t->unsignedBigInteger('apartment_id');
    $t->unsignedBigInteger('customer_id');
    $t->unsignedBigInteger('user_id')->nullable();
    $t->unsignedBigInteger('previous_sale_id')->nullable();
    $t->unsignedBigInteger('seller_customer_id')->nullable();
    $t->string('sale_kind')->default('primary');
    $t->date('sale_date')->nullable();
    $t->date('first_due_date')->nullable();
    $t->string('payment_type')->default('installment');
    $t->string('status')->default('approved');
    $t->timestamp('approved_at')->nullable();
    $t->decimal('total_price', 18, 2);
    $t->decimal('net_price', 18, 2);
    $t->decimal('discount', 18, 2)->default(0);
    $t->decimal('actual_net_revenue', 18, 2)->default(0);
    $t->string('deed_status')->default('not_issued');
    $t->string('key_handover_status')->default('not_handed_over');
    $t->timestamp('key_handover_at')->nullable();
    $t->unsignedBigInteger('key_handover_by')->nullable();
    $t->date('possession_start_date')->nullable();
    $t->timestamps();
    $t->softDeletes();
});
Schema::create('installments', function (Blueprint $t) {
    $t->id();
    $t->uuid('uuid');
    $t->unsignedBigInteger('apartment_sale_id');
    $t->integer('installment_no')->default(1);
    $t->decimal('amount', 18, 2);
    $t->decimal('paid_amount', 18, 2)->default(0);
    $t->string('status')->default('pending');
    $t->date('due_date')->nullable();
    $t->timestamps();
});
Schema::create('apartment_sale_terminations', function (Blueprint $t) {
    $t->id();
    $t->unsignedBigInteger('apartment_sale_id');
    $t->decimal('refund_amount', 18, 2)->default(0);
    $t->timestamps();
});
Schema::create('apartment_sale_financials', function (Blueprint $t) {
    $t->id();
    $t->uuid('uuid');
    $t->unsignedBigInteger('apartment_sale_id')->unique();
    $t->string('accounts_status')->default('open');
    foreach (['municipality_share_15', 'delivered_to_municipality', 'remaining_municipality', 'company_share_85', 'delivered_to_company', 'rahnama_fee_1', 'customer_debt', 'discount_or_contractor_deduction'] as $column) {
        $t->decimal($column, 18, 2)->default(0);
    }
    $t->timestamps();
});
Schema::create('apartment_rentals', function (Blueprint $t) {
    $t->id();
    $t->unsignedBigInteger('apartment_id');
    $t->decimal('monthly_rent', 14, 2)->default(0);
    $t->string('status');
    $t->timestamps();
    $t->softDeletes();
});
Schema::create('rental_payments', function (Blueprint $t) {
    $t->id();
    $t->timestamps();
});
Schema::create('purchase_requests', function (Blueprint $t) {
    $t->unsignedBigInteger('approved_by_user_id')->nullable();
    $t->id();
    $t->uuid('uuid');
    $t->string('request_no');
    $t->string('request_type')->default('material');
    $t->unsignedBigInteger('vendor_id');
    $t->unsignedBigInteger('warehouse_id')->nullable();
    $t->unsignedBigInteger('project_id')->nullable();
    $t->unsignedBigInteger('payment_account_transaction_id')->nullable();
    $t->string('status');
    $t->timestamps();
    $t->softDeletes();
});
Schema::create('purchase_request_items', function (Blueprint $t) {
    $t->id();
    $t->uuid('uuid');
    $t->unsignedBigInteger('purchase_request_id');
    $t->unsignedBigInteger('material_id')->nullable();
    $t->string('asset_name')->nullable();
    $t->string('item_kind');
    $t->decimal('quantity_approved', 18, 2);
    $t->decimal('quantity_requested', 18, 2)->default(0);
    $t->decimal('quantity_received', 18, 2)->default(0);
    $t->decimal('estimated_unit_price', 18, 2);
    $t->timestamps();
});
Schema::create('notifications', function (Blueprint $t) {
    $t->uuid('id')->primary();
    $t->string('type');
    $t->string('notifiable_type');
    $t->unsignedBigInteger('notifiable_id');
    $t->text('data');
    $t->timestamp('read_at')->nullable();
    $t->timestamps();
});
Schema::create('sync_inbox', function (Blueprint $t) {
    $t->id();
    $t->unsignedBigInteger('user_id')->nullable();
    $t->string('idempotency_key')->unique();
    $t->string('entity');
    $t->uuid('entity_uuid');
    $t->string('action');
    $t->timestamp('processed_at')->nullable();
    $t->timestamps();
});
Schema::create('salary_payments', function (Blueprint $t) {
    $t->id();
    $t->uuid('uuid');
    foreach (['gross_salary_usd', 'advance_deducted_usd', 'tax_deducted_usd'] as $column) {
        $t->decimal($column, 18, 2);
    } $t->timestamps();
    $t->softDeletes();
});
Schema::create('expenses', function (Blueprint $t) {
    $t->id();
    $t->uuid('uuid');
    $t->string('expense_number')->nullable();
    $t->decimal('amount', 18, 2)->default(0);
    $t->string('currency_code')->default('USD');
    $t->date('expense_date')->nullable();
    $t->string('money_recipient')->nullable();
    $t->text('expense_description')->nullable();
    $t->unsignedBigInteger('account_id')->nullable();
    $t->uuid('expense_category_uuid')->nullable();
    $t->unsignedBigInteger('expense_category_id')->nullable();
    $t->string('expense_category_name')->nullable();
    $t->string('payment_status')->nullable();
    $t->unsignedBigInteger('created_by_user_id')->nullable();
    $t->unsignedBigInteger('account_transaction_id')->nullable();
    $t->string('payment_currency_code')->nullable();
    $t->decimal('exchange_rate_snapshot', 18, 6)->nullable();
    $t->decimal('account_amount', 18, 2)->nullable();
    $t->timestamps();
    $t->softDeletes();
});
Schema::create('project_contracts', function (Blueprint $t) {
    $t->id();
    $t->unsignedBigInteger('project_id');
    $t->unsignedBigInteger('township_id')->nullable();
    $t->string('contract_number');
    $t->string('contractor_name');
    $t->string('status')->default('active');
    $t->string('currency_code')->default('USD');
    $t->decimal('contract_amount', 18, 2);
    $t->decimal('retention_percent', 18, 2)->default(0);
    $t->decimal('advance_amount', 18, 2)->default(0);
    $t->decimal('paid_amount', 18, 2)->default(0);
    $t->decimal('payable_amount', 18, 2)->default(0);
    $t->timestamps();
    $t->softDeletes();
});
Schema::create('project_contract_payments', function (Blueprint $t) {
    $t->id();
    $t->uuid('uuid')->unique();
    $t->string('payment_number');
    $t->unsignedBigInteger('project_contract_id');
    $t->unsignedBigInteger('project_id');
    $t->unsignedBigInteger('account_id');
    $t->unsignedBigInteger('account_transaction_id');
    $t->string('contractor_name');
    $t->decimal('amount', 18, 2);
    $t->string('currency_code');
    $t->dateTime('payment_date');
    $t->string('payment_method');
    $t->text('notes')->nullable();
    $t->string('status');
    $t->timestamps();
    $t->softDeletes();
});
Schema::create('warehouse_material_stocks', function (Blueprint $t) {
    $t->id();
    $t->unsignedBigInteger('warehouse_id');
    $t->unsignedBigInteger('material_id');
    $t->decimal('qty_on_hand', 18, 2);
});
Schema::create('stock_movements', function (Blueprint $t) {
    $t->id();
    $t->uuid('uuid');
    $t->unsignedBigInteger('material_id');
    $t->unsignedBigInteger('warehouse_id');
    $t->unsignedBigInteger('project_id')->nullable();
    $t->unsignedBigInteger('material_request_item_id')->nullable();
    $t->decimal('quantity', 18, 2);
    $t->string('movement_type');
    $t->string('reference_type');
    $t->string('reference_no')->nullable();
    $t->unsignedBigInteger('issued_by_user_id')->nullable();
    $t->dateTime('movement_date');
    $t->timestamps();
});
(require database_path('migrations/2026_02_12_073751_create_permission_tables.php'))->up();
(require database_path('migrations/2026_04_05_130000_create_exchange_rates_table.php'))->up();
(require database_path('migrations/2026_10_12_100000_create_accounting_tables.php'))->up();
(require database_path('migrations/2026_10_12_100100_add_accounting_cutover_fields.php'))->up();
(require database_path('migrations/2026_03_02_141000_create_municipality_payment_letters_table.php'))->up();
(require database_path('migrations/2026_03_02_141100_create_municipality_receipts_table.php'))->up();
Schema::table('municipality_receipts', function (Blueprint $t) {
    $t->unsignedBigInteger('account_id')->nullable();
    $t->unsignedBigInteger('account_transaction_id')->nullable();
});
(require database_path('migrations/2026_10_13_090000_add_sale_revenue_policy.php'))->up();
(require database_path('migrations/2026_10_13_100000_complete_accounting_workflows.php'))->up();
(require database_path('migrations/2026_10_13_110000_add_accounting_block_dimensions.php'))->up();
(require database_path('migrations/2026_10_14_094240_add_reopening_history_to_accounting_periods_table.php'))->up();
(require database_path('migrations/2026_10_14_103706_add_calendar_history_to_accounting_periods_table.php'))->up();
(require database_path('migrations/2026_07_13_120000_create_expense_categories_table.php'))->up();
(require database_path('migrations/2026_11_11_090116_add_simple_expense_approval_fields.php'))->up();
(require database_path('migrations/2026_03_08_090200_create_rental_payment_receipts_table.php'))->up();
(require database_path('migrations/2026_12_01_090000_create_tax_management_tables.php'))->up();
(require database_path('migrations/2026_12_01_100000_add_tax_source_details.php'))->up();
