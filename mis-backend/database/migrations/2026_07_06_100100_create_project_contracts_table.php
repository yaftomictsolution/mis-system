<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('project_contracts', function (Blueprint $table): void {
            $table->id();
            $table->uuid('uuid')->unique();
            $table->string('contract_number', 80)->unique();
            $table->string('contract_role', 40)->default('main_contractor')->index();
            $table->foreignId('parent_contract_id')->nullable()->constrained('project_contracts')->nullOnDelete();
            $table->foreignId('project_id')->constrained('projects')->restrictOnDelete();
            $table->foreignId('township_id')->nullable()->constrained('townships')->nullOnDelete();
            $table->foreignId('apartment_id')->nullable()->constrained('apartments')->nullOnDelete();
            $table->foreignId('contractor_id')->nullable()->constrained('vendors')->nullOnDelete();
            $table->string('contractor_name')->nullable();
            $table->string('scope_type', 40)->default('project')->index();
            $table->text('scope_description');
            $table->decimal('contract_amount', 14, 2)->default(0);
            $table->string('currency_code', 10)->default('USD');
            $table->decimal('retention_percent', 5, 2)->default(0);
            $table->decimal('advance_amount', 14, 2)->default(0);
            $table->decimal('paid_amount', 14, 2)->default(0);
            $table->decimal('payable_amount', 14, 2)->default(0);
            $table->decimal('progress_percent', 5, 2)->default(0);
            $table->string('status', 40)->default('draft')->index();
            $table->date('start_date')->nullable()->index();
            $table->date('end_date')->nullable();
            $table->text('notes')->nullable();
            $table->json('attachments')->nullable();
            $table->timestamps();
            $table->softDeletes();

            $table->index(['project_id', 'status']);
            $table->index(['township_id', 'status']);
            $table->index(['contractor_id', 'status']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('project_contracts');
    }
};
