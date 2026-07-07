<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\ApartmentAssignmentHistory;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class ApartmentAssignmentHistoryController extends Controller
{
    public function index(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'apartment_uuid' => ['nullable', 'uuid'],
            'apartment_id' => ['nullable', 'integer', 'min:1'],
            'since' => ['nullable', 'date'],
            'offline' => ['nullable', 'boolean'],
            'page' => ['nullable', 'integer', 'min:1'],
            'per_page' => ['nullable', 'integer', 'min:1', 'max:300'],
        ]);

        $query = ApartmentAssignmentHistory::query()
            ->with([
                'apartment:id,uuid,apartment_code,unit_number',
                'project:id,uuid,name,location',
                'township:id,uuid,code,name,location',
                'actor:id,uuid,name',
            ])
            ->orderByDesc('assigned_at')
            ->orderByDesc('id');

        if (!empty($validated['apartment_id'])) {
            $query->where('apartment_id', (int) $validated['apartment_id']);
        } elseif (!empty($validated['apartment_uuid'])) {
            $query->whereHas('apartment', fn ($builder) => $builder->where('uuid', $validated['apartment_uuid']));
        }

        if (!empty($validated['since'])) {
            $query->where('updated_at', '>', $validated['since']);
        }

        $perPage = (int) ($validated['per_page'] ?? 200);
        $page = (int) ($validated['page'] ?? 1);
        $paginator = $query->paginate($perPage, ['*'], 'page', $page);

        $items = collect($paginator->items())
            ->map(function (ApartmentAssignmentHistory $history): array {
                return [
                    'id' => $history->id,
                    'uuid' => $history->uuid,
                    'apartment_id' => $history->apartment_id,
                    'apartment_uuid' => $history->apartment?->uuid,
                    'apartment_code' => $history->apartment?->apartment_code,
                    'unit_number' => $history->apartment?->unit_number,
                    'project_id' => $history->project_id,
                    'project_uuid' => $history->project?->uuid,
                    'project_name' => $history->project?->name ?? $history->project_name_snapshot,
                    'project_location' => $history->project?->location,
                    'township_id' => $history->township_id,
                    'township_uuid' => $history->township?->uuid,
                    'township_code' => $history->township?->code ?? $history->township_code_snapshot,
                    'township_name' => $history->township?->name ?? $history->township_name_snapshot,
                    'township_location' => $history->township?->location,
                    'previous_project_id' => $history->previous_project_id,
                    'previous_township_id' => $history->previous_township_id,
                    'created_by_user_id' => $history->created_by_user_id,
                    'created_by_user_uuid' => $history->actor?->uuid,
                    'created_by_user_name' => $history->actor?->name,
                    'change_type' => $history->change_type,
                    'notes' => $history->notes,
                    'assigned_at' => optional($history->assigned_at)->toISOString(),
                    'created_at' => optional($history->created_at)->toISOString(),
                    'updated_at' => optional($history->updated_at)->toISOString(),
                ];
            })
            ->values()
            ->all();

        return response()->json([
            'data' => $items,
            'meta' => [
                'page' => $paginator->currentPage(),
                'per_page' => $paginator->perPage(),
                'total' => $paginator->total(),
                'has_more' => $paginator->hasMorePages(),
                'server_time' => now()->toISOString(),
            ],
        ]);
    }
}
