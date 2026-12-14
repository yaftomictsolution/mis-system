<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('ledger_accounts', function (Blueprint $table) {
            $table->date('opening_date')->nullable();
            $table->decimal('opening_amount_native', 18, 2)->nullable();
            $table->unsignedBigInteger('opening_last_transaction_id')->default(0);
        });
    }

    public function down(): void
    {
        Schema::table('ledger_accounts', fn (Blueprint $table) => $table->dropColumn(['opening_date', 'opening_amount_native', 'opening_last_transaction_id']));
    }
};
