<?php

namespace App\Support;

use App\Models\Apartment;
use App\Models\ApartmentAssignmentHistory;
use Illuminate\Support\Str;

final class ApartmentAssignmentHistoryRecorder
{
    public static function record(
        Apartment $apartment,
        ?int $actorId = null,
        string $changeType = 'assigned',
        ?int $previousProjectId = null,
        ?int $previousTownshipId = null,
        ?string $notes = null,
    ): ApartmentAssignmentHistory {
        $apartment->loadMissing([
            'project:id,name',
            'township:id,code,name',
        ]);

        return ApartmentAssignmentHistory::query()->create([
            'uuid' => (string) Str::uuid(),
            'apartment_id' => $apartment->id,
            'project_id' => $apartment->project_id ? (int) $apartment->project_id : null,
            'township_id' => $apartment->township_id ? (int) $apartment->township_id : null,
            'previous_project_id' => $previousProjectId,
            'previous_township_id' => $previousTownshipId,
            'created_by_user_id' => $actorId && $actorId > 0 ? $actorId : null,
            'change_type' => $changeType,
            'project_name_snapshot' => $apartment->project?->name,
            'township_code_snapshot' => $apartment->township?->code,
            'township_name_snapshot' => $apartment->township?->name,
            'notes' => $notes,
            'assigned_at' => now(),
        ]);
    }
}
