<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Http\Requests\StoreTownshipRequest;
use App\Models\Township;
use App\Support\PermanentDeleteDependencyInspector;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Str;

class TownshipController extends Controller
{
    public function index(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'q' => ['nullable', 'string', 'max:255'],
            'since' => ['nullable', 'date'],
            'offline' => ['nullable', 'boolean'],
            'project_id' => ['nullable', 'integer', 'min:1'],
            'project_uuid' => ['nullable', 'uuid'],
            'page' => ['nullable', 'integer', 'min:1'],
            'per_page' => ['nullable', 'integer', 'min:1', 'max:200'],
        ]);

        $offline = $request->boolean('offline');
        $since = $validated['since'] ?? null;
        $includeDeleted = $offline || ! is_null($since);

        $query = Township::query()
            ->with([
                'project:id,uuid,name,location',
                'apartments:id,township_id',
            ])
            ->orderBy('project_id')
            ->orderBy('code');

        if ($includeDeleted) {
            $query->withTrashed();
        }

        if (!empty($validated['project_id'])) {
            $query->where('project_id', (int) $validated['project_id']);
        } elseif (!empty($validated['project_uuid'])) {
            $query->whereHas('project', fn ($builder) => $builder->where('uuid', $validated['project_uuid']));
        }

        $search = trim((string) ($validated['q'] ?? ''));
        if ($search !== '') {
            $query->where(function ($builder) use ($search): void {
                $builder
                    ->where('code', 'like', "%{$search}%")
                    ->orWhere('name', 'like', "%{$search}%")
                    ->orWhere('location', 'like', "%{$search}%")
                    ->orWhere('status', 'like', "%{$search}%")
                    ->orWhere('notes', 'like', "%{$search}%")
                    ->orWhereHas('project', function ($projectQuery) use ($search): void {
                        $projectQuery
                            ->where('name', 'like', "%{$search}%")
                            ->orWhere('location', 'like', "%{$search}%");
                    });
            });
        }

        if ($since) {
            $query->where(function ($builder) use ($since): void {
                $builder
                    ->where('updated_at', '>', $since)
                    ->orWhere('deleted_at', '>', $since);
            });
        }

        $perPage = (int) ($validated['per_page'] ?? 100);
        $page = (int) ($validated['page'] ?? 1);
        $paginator = $query->paginate($perPage, ['*'], 'page', $page);

        $items = collect($paginator->items())
            ->map(fn (Township $township): array => $this->payload($township))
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

    public function store(StoreTownshipRequest $request): JsonResponse
    {
        $data = $request->validated();
        $incomingUuid = (string) ($data['uuid'] ?? '');

        $township = $incomingUuid !== ''
            ? Township::withTrashed()->where('uuid', $incomingUuid)->first()
            : null;

        $created = false;
        if (! $township) {
            $township = new Township();
            $township->uuid = $incomingUuid !== '' ? $incomingUuid : (string) Str::uuid();
            $created = true;
        } elseif ($township->trashed()) {
            $township->restore();
        }

        $township->fill([
            'project_id' => (int) $data['project_id'],
            'code' => strtoupper(trim((string) $data['code'])),
            'name' => trim((string) $data['name']),
            'location' => isset($data['location']) ? trim((string) $data['location']) ?: null : null,
            'status' => $this->normalizeStatus((string) ($data['status'] ?? 'active')),
            'notes' => isset($data['notes']) ? trim((string) $data['notes']) ?: null : null,
        ]);
        $township->save();

        return response()->json([
            'data' => $this->payload($township->fresh(['project', 'apartments'])),
        ], $created ? 201 : 200);
    }

    public function update(StoreTownshipRequest $request, string $uuid): JsonResponse
    {
        $township = Township::withTrashed()->where('uuid', $uuid)->firstOrFail();
        if ($township->trashed()) {
            $township->restore();
        }

        $data = $request->validated();
        $township->fill([
            'project_id' => (int) $data['project_id'],
            'code' => strtoupper(trim((string) $data['code'])),
            'name' => trim((string) $data['name']),
            'location' => isset($data['location']) ? trim((string) $data['location']) ?: null : null,
            'status' => $this->normalizeStatus((string) ($data['status'] ?? $township->status)),
            'notes' => isset($data['notes']) ? trim((string) $data['notes']) ?: null : null,
        ]);
        $township->save();

        return response()->json([
            'data' => $this->payload($township->fresh(['project', 'apartments'])),
        ]);
    }

    public function destroy(string $uuid): JsonResponse
    {
        $township = Township::withTrashed()->where('uuid', $uuid)->first();
        if ($township && ! $township->trashed()) {
            $township->delete();
        }

        return response()->json([
            'message' => 'Deleted',
        ]);
    }

    public function forceDestroy(string $uuid): JsonResponse
    {
        $township = Township::withTrashed()->where('uuid', $uuid)->firstOrFail();
        if (! $township->trashed()) {
            return response()->json([
                'message' => 'Township must be soft-deleted before permanent delete.',
            ], 409);
        }

        try {
            $township->forceDelete();
        } catch (\Throwable $e) {
            report($e);

            return response()->json(
                PermanentDeleteDependencyInspector::buildBlockedDeletePayload('Township', $township),
                409
            );
        }

        return response()->json([
            'message' => 'Permanently deleted',
        ]);
    }

    private function payload(Township $township): array
    {
        $township->loadMissing(['project', 'apartments']);

        return [
            'id' => $township->id,
            'uuid' => $township->uuid,
            'project_id' => $township->project_id,
            'project_uuid' => $township->project?->uuid,
            'project_name' => $township->project?->name,
            'project_location' => $township->project?->location,
            'code' => $township->code,
            'name' => $township->name,
            'location' => $township->location,
            'status' => $township->status,
            'notes' => $township->notes,
            'apartment_count' => $township->relationLoaded('apartments') ? $township->apartments->count() : 0,
            'created_at' => optional($township->created_at)->toISOString(),
            'updated_at' => optional($township->updated_at)->toISOString(),
            'deleted_at' => optional($township->deleted_at)->toISOString(),
        ];
    }

    private function normalizeStatus(string $value): string
    {
        return strtolower(trim($value)) === 'inactive' ? 'inactive' : 'active';
    }
}
