<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('salary_advances', function (Blueprint $table): void {
            $table->foreignId('account_id')->nullable()->after('status')->constrained('accounts')->nullOnDelete();
            $table->foreignId('account_transaction_id')->nullable()->after('account_id')->constrained('account_transactions')->nullOnDelete();
            $table->string('payment_currency_code', 10)->nullable()->after('account_transaction_id');
            $table->decimal('exchange_rate_snapshot', 16, 6)->nullable()->after('payment_currency_code');
            $table->decimal('advance_account_amount', 14, 2)->nullable()->after('exchange_rate_snapshot');
            $table->timestamp('paid_at')->nullable()->after('advance_account_amount');
        });
    }

    public function down(): void
    {
        Schema::table('salary_advances', function (Blueprint $table): void {
            $table->dropConstrainedForeignId('account_transaction_id');
            $table->dropConstrainedForeignId('account_id');
            $table->dropColumn([
                'payment_currency_code',
                'exchange_rate_snapshot',
                'advance_account_amount',
                'paid_at',
            ]);
        });
    }
};
