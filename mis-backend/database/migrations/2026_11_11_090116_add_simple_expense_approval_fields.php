<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * Run the migrations.
     */
    public function up(): void
    {
        Schema::table('expense_categories', function (Blueprint $table): void {
            $table->string('ledger_account_code', 8)->nullable();
        });
        Schema::table('expenses', function (Blueprint $table): void {
            $table->json('evidence_uuids')->nullable();
            $table->unsignedBigInteger('submitted_by_user_id')->nullable();
            $table->timestamp('reviewed_at')->nullable();
            $table->unsignedBigInteger('rejected_by_user_id')->nullable();
            $table->text('rejection_reason')->nullable();
        });
    }

    /**
     * Reverse the migrations.
     */
    public function down(): void
    {
        Schema::table('expenses', function (Blueprint $table): void {
            $table->dropColumn(['evidence_uuids', 'submitted_by_user_id', 'reviewed_at', 'rejected_by_user_id', 'rejection_reason']);
        });
        Schema::table('expense_categories', function (Blueprint $table): void {
            $table->dropColumn('ledger_account_code');
        });
    }
};
