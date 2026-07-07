<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('apartment_assignment_histories', function (Blueprint $table): void {
            $table->id();
            $table->uuid()->unique();
            $table->foreignId('apartment_id')->constrained('apartments')->cascadeOnDelete();
            $table->foreignId('project_id')->nullable()->constrained('projects')->nullOnDelete();
            $table->foreignId('township_id')->nullable()->constrained('townships')->nullOnDelete();
            $table->foreignId('previous_project_id')->nullable()->constrained('projects')->nullOnDelete();
            $table->foreignId('previous_township_id')->nullable()->constrained('townships')->nullOnDelete();
            $table->foreignId('created_by_user_id')->nullable()->constrained('users')->nullOnDelete();
            $table->string('change_type', 50)->default('assigned');
            $table->string('project_name_snapshot', 255)->nullable();
            $table->string('township_code_snapshot', 100)->nullable();
            $table->string('township_name_snapshot', 255)->nullable();
            $table->text('notes')->nullable();
            $table->timestamp('assigned_at');
            $table->timestamps();

            $table->index(['apartment_id', 'assigned_at']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('apartment_assignment_histories');
    }
};
