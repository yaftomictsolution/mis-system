<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('expenses', function (Blueprint $table): void {
            $table->id();
            $table->uuid('uuid')->unique();
            $table->string('expense_number', 120)->unique();
            $table->date('expense_date')->index();
            $table->decimal('amount', 18, 2);
            $table->char('currency_code', 3)->default('USD');
            $table->foreignId('expense_category_id')->nullable()->constrained('expense_categories')->nullOnDelete();
            $table->uuid('expense_category_uuid')->nullable()->index();
            $table->string('expense_category_name', 160)->nullable();
            $table->text('expense_description')->nullable();
            $table->string('money_recipient');
            $table->string('payment_status', 50)->default('recorded')->index();
            $table->foreignId('created_by_user_id')->nullable()->constrained('users')->nullOnDelete();
            $table->timestamps();
            $table->softDeletes();
        });

        Schema::create('receivable_payables', function (Blueprint $table): void {
            $table->id();
            $table->uuid('uuid')->unique();
            $table->string('entry_number', 120)->unique();
            $table->string('entry_type', 20)->index();
            $table->string('person_company_name');
            $table->decimal('amount', 18, 2);
            $table->char('currency_code', 3)->default('USD');
            $table->date('due_date')->index();
            $table->string('payment_status', 50)->default('pending')->index();
            $table->text('notes')->nullable();
            $table->foreignId('created_by_user_id')->nullable()->constrained('users')->nullOnDelete();
            $table->timestamps();
            $table->softDeletes();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('receivable_payables');
        Schema::dropIfExists('expenses');
    }
};
