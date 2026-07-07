<?php

use App\Models\Apartment;
use App\Models\Project;
use App\Models\Township;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

return new class extends Migration
{
    public function up(): void
    {
        DB::transaction(function (): void {
            $defaultTownshipIds = [];

            Apartment::query()
                ->whereNotNull('project_id')
                ->whereNull('township_id')
                ->orderBy('id')
                ->chunkById(200, function ($apartments) use (&$defaultTownshipIds): void {
                    foreach ($apartments as $apartment) {
                        $projectId = (int) $apartment->project_id;
                        if ($projectId <= 0) {
                            continue;
                        }

                        if (!isset($defaultTownshipIds[$projectId])) {
                            $project = Project::query()->find($projectId);
                            if (!$project) {
                                continue;
                            }

                            $township = Township::withTrashed()->firstOrCreate(
                                [
                                    'project_id' => $projectId,
                                    'code' => 'LEGACY',
                                ],
                                [
                                    'uuid' => (string) Str::uuid(),
                                    'name' => 'Legacy Township',
                                    'location' => $project->location,
                                    'status' => 'active',
                                    'notes' => 'Auto-created during township migration for existing apartments.',
                                ]
                            );

                            if ($township->trashed()) {
                                $township->restore();
                            }

                            $defaultTownshipIds[$projectId] = (int) $township->id;
                        }

                        $apartment->forceFill([
                            'township_id' => $defaultTownshipIds[$projectId] ?? null,
                        ])->save();
                    }
                });

            Apartment::query()
                ->with(['project:id,name', 'township:id,code,name'])
                ->orderBy('id')
                ->chunkById(200, function ($apartments): void {
                    foreach ($apartments as $apartment) {
                        $exists = DB::table('apartment_assignment_histories')
                            ->where('apartment_id', $apartment->id)
                            ->exists();

                        if ($exists) {
                            continue;
                        }

                        DB::table('apartment_assignment_histories')->insert([
                            'uuid' => (string) Str::uuid(),
                            'apartment_id' => $apartment->id,
                            'project_id' => $apartment->project_id,
                            'township_id' => $apartment->township_id,
                            'previous_project_id' => null,
                            'previous_township_id' => null,
                            'created_by_user_id' => null,
                            'change_type' => 'baseline_import',
                            'project_name_snapshot' => $apartment->project?->name,
                            'township_code_snapshot' => $apartment->township?->code,
                            'township_name_snapshot' => $apartment->township?->name,
                            'notes' => 'Baseline apartment assignment captured during township migration.',
                            'assigned_at' => $apartment->created_at ?? $apartment->updated_at ?? now(),
                            'created_at' => now(),
                            'updated_at' => now(),
                        ]);
                    }
                });
        });
    }

    public function down(): void
    {
        DB::transaction(function (): void {
            DB::table('apartment_assignment_histories')
                ->where('change_type', 'baseline_import')
                ->delete();

            $legacyTownshipIds = DB::table('townships')
                ->where('code', 'LEGACY')
                ->where('name', 'Legacy Township')
                ->pluck('id');

            if ($legacyTownshipIds->isNotEmpty()) {
                DB::table('apartments')
                    ->whereIn('township_id', $legacyTownshipIds->all())
                    ->update(['township_id' => null]);

                DB::table('townships')
                    ->whereIn('id', $legacyTownshipIds->all())
                    ->delete();
            }
        });
    }
};
