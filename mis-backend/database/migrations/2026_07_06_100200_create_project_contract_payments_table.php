<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('project_contract_payments', function (Blueprint $table): void {
            $table->id();
            $table->uuid('uuid')->unique();
            $table->string('payment_number', 80)->unique();
            $table->foreignId('project_contract_id')->constrained('project_contracts')->restrictOnDelete();
            $table->foreignId('project_id')->nullable()->constrained('projects')->nullOnDelete();
            $table->foreignId('account_id')->nullable()->constrained('accounts')->nullOnDelete();
            $table->foreignId('account_transaction_id')->nullable()->constrained('account_transactions')->nullOnDelete();
            $table->string('contractor_name')->nullable();
            $table->decimal('amount', 14, 2)->default(0);
            $table->string('currency_code', 10)->default('USD');
            $table->dateTime('payment_date')->nullable()->index();
            $table->string('payment_method', 100)->nullable();
            $table->text('notes')->nullable();
            $table->string('status', 40)->default('posted')->index();
            $table->timestamps();
            $table->softDeletes();

            $table->index(['project_contract_id', 'status']);
            $table->index(['project_id', 'status']);
            $table->index(['account_id', 'payment_date']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('project_contract_payments');
    }
};
