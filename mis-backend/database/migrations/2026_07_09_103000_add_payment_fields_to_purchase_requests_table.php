<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('purchase_requests', function (Blueprint $table): void {
            if (! Schema::hasColumn('purchase_requests', 'payment_processed_by_user_id')) {
                $table->foreignId('payment_processed_by_user_id')->nullable()->after('approved_at')->constrained('users')->nullOnDelete();
            }
            if (! Schema::hasColumn('purchase_requests', 'payment_processed_at')) {
                $table->timestamp('payment_processed_at')->nullable()->after('payment_processed_by_user_id');
            }
            if (! Schema::hasColumn('purchase_requests', 'payment_account_id')) {
                $table->foreignId('payment_account_id')->nullable()->after('payment_processed_at')->constrained('accounts')->nullOnDelete();
            }
            if (! Schema::hasColumn('purchase_requests', 'payment_account_transaction_id')) {
                $table->foreignId('payment_account_transaction_id')->nullable()->after('payment_account_id')->constrained('account_transactions')->nullOnDelete();
            }
            if (! Schema::hasColumn('purchase_requests', 'payment_amount')) {
                $table->decimal('payment_amount', 14, 2)->nullable()->after('payment_account_transaction_id');
            }
            if (! Schema::hasColumn('purchase_requests', 'payment_currency_code')) {
                $table->string('payment_currency_code', 10)->nullable()->after('payment_amount');
            }
            if (! Schema::hasColumn('purchase_requests', 'payment_exchange_rate_snapshot')) {
                $table->decimal('payment_exchange_rate_snapshot', 16, 6)->nullable()->after('payment_currency_code');
            }
            if (! Schema::hasColumn('purchase_requests', 'payment_account_amount')) {
                $table->decimal('payment_account_amount', 14, 2)->nullable()->after('payment_exchange_rate_snapshot');
            }
            if (! Schema::hasColumn('purchase_requests', 'payment_slip_no')) {
                $table->string('payment_slip_no', 100)->nullable()->after('payment_account_amount');
            }
            if (! Schema::hasColumn('purchase_requests', 'payment_notes')) {
                $table->text('payment_notes')->nullable()->after('payment_slip_no');
            }
        });
    }

    public function down(): void
    {
        Schema::table('purchase_requests', function (Blueprint $table): void {
            $columns = [];
            foreach ([
                'payment_notes',
                'payment_slip_no',
                'payment_account_amount',
                'payment_exchange_rate_snapshot',
                'payment_currency_code',
                'payment_amount',
                'payment_account_transaction_id',
                'payment_account_id',
                'payment_processed_at',
                'payment_processed_by_user_id',
            ] as $column) {
                if (Schema::hasColumn('purchase_requests', $column)) {
                    $columns[] = $column;
                }
            }

            if ($columns !== []) {
                $table->dropColumn($columns);
            }
        });
    }
};
