<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('expenses', function (Blueprint $table): void {
            $table->foreignId('account_id')->nullable()->after('payment_status')->constrained('accounts')->nullOnDelete();
            $table->foreignId('account_transaction_id')->nullable()->after('account_id')->constrained('account_transactions')->nullOnDelete();
            $table->char('payment_currency_code', 3)->nullable()->after('account_transaction_id');
            $table->decimal('exchange_rate_snapshot', 18, 6)->nullable()->after('payment_currency_code');
            $table->decimal('account_amount', 18, 2)->nullable()->after('exchange_rate_snapshot');
        });
    }

    public function down(): void
    {
        Schema::table('expenses', function (Blueprint $table): void {
            $table->dropConstrainedForeignId('account_transaction_id');
            $table->dropConstrainedForeignId('account_id');
            $table->dropColumn(['payment_currency_code', 'exchange_rate_snapshot', 'account_amount']);
        });
    }
};
