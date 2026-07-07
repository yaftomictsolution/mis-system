<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('townships', function (Blueprint $table): void {
            $table->id();
            $table->uuid()->unique();
            $table->foreignId('project_id')->constrained('projects')->cascadeOnDelete();
            $table->string('code', 100);
            $table->string('name', 255);
            $table->string('location', 255)->nullable();
            $table->string('status', 50)->default('active');
            $table->text('notes')->nullable();
            $table->timestamps();
            $table->softDeletes();

            $table->unique(['project_id', 'code']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('townships');
    }
};
