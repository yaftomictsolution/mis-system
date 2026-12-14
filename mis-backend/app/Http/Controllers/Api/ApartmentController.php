<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Http\Requests\StoreApartmentRequest;
use App\Models\Apartment;
use App\Models\ApartmentQrAccessToken;
use App\Models\Document;
use App\Models\Township;
use App\Support\ApartmentAssignmentHistoryRecorder;
use App\Support\ApartmentCodeGenerator;
use App\Support\PermanentDeleteDependencyInspector;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;

class ApartmentController extends Controller
{
    public function show(string $identifier): JsonResponse
    {
        $normalizedIdentifier = trim((string) $identifier);
        $numericId = is_numeric($normalizedIdentifier) ? (int) $normalizedIdentifier : 0;
        $normalizedCode = ApartmentCodeGenerator::normalize($normalizedIdentifier);

        $apartment = Apartment::query()
            ->with([
                'project:id,uuid,name,location',
                'township:id,uuid,project_id,code,name,location,status',
                'currentOwnerSale:id,uuid,sale_id,apartment_id,customer_id,ownership_sequence,deed_status,status',
                'currentOwnerSale.customer:id,uuid,name',
                'documents:id,module,document_type,reference_id,file_path,expiry_date,created_at',
                'qrAccessToken:id,apartment_id,token,status',
            ])
            ->where(function ($query) use ($normalizedIdentifier, $normalizedCode, $numericId): void {
                $query->where('uuid', $normalizedIdentifier);

                if ($normalizedCode !== '') {
                    $query->orWhere('apartment_code', $normalizedCode);
                }

                if ($numericId > 0) {
                    $query->orWhere('id', $numericId);
                }
            })
            ->firstOrFail();

        return response()->json([
            'data' => $this->apartmentPayload($apartment),
        ]);
    }

    public function index(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'q' => ['nullable', 'string', 'max:255'],
            'project_id' => ['nullable', 'integer', 'min:1', 'exists:projects,id'],
            'project_uuid' => ['nullable', 'uuid', 'exists:projects,uuid'],
            'township_id' => ['nullable', 'integer', 'min:1', 'exists:townships,id'],
            'township_uuid' => ['nullable', 'uuid', 'exists:townships,uuid'],
            'status' => ['nullable', 'string', 'max:50'],
            'since' => ['nullable', 'date'],
            'offline' => ['nullable', 'boolean'],
            'page' => ['nullable', 'integer', 'min:1'],
            'per_page' => ['nullable', 'integer', 'min:1', 'max:200'],
        ]);

        $offline = $request->boolean('offline');
        $since = $validated['since'] ?? null;
        $includeDeleted = $offline || ! is_null($since);

        $query = Apartment::query()
            ->select([
                'id',
                'uuid',
                'project_id',
                'township_id',
                'current_owner_sale_id',
                'apartment_code',
                'total_price',
                'usage_type',
                'block_number',
                'building_number',
                'block_name',
                'phase',
                'unit_number',
                'floor_number',
                'bedrooms',
                'halls',
                'bathrooms',
                'kitchens',
                'balcony',
                'area_sqm',
                'apartment_shape',
                'corridor',
                'north_boundary',
                'south_boundary',
                'east_boundary',
                'west_boundary',
                'status',
                'qr_code',
                'additional_info',
                'updated_at',
                'deleted_at',
            ])
            ->with([
                'project:id,uuid,name,location',
                'township:id,uuid,project_id,code,name,location,status',
                'currentOwnerSale:id,uuid,sale_id,apartment_id,customer_id,ownership_sequence,deed_status,status',
                'currentOwnerSale.customer:id,uuid,name',
                'documents:id,module,document_type,reference_id,file_path,expiry_date,created_at',
                'qrAccessToken:id,apartment_id,token,status',
            ])
            ->orderByDesc('updated_at');

        if ($includeDeleted) {
            $query->withTrashed();
        }

        $search = trim((string) ($validated['q'] ?? ''));
        if ($search !== '') {
            $query->where(function ($builder) use ($search) {
                $builder
                    ->where('apartment_code', 'like', "%{$search}%")
                    ->orWhere('usage_type', 'like', "%{$search}%")
                    ->orWhere('block_number', 'like', "%{$search}%")
                    ->orWhere('unit_number', 'like', "%{$search}%")
                    ->orWhere('floor_number', 'like', "%{$search}%")
                    ->orWhere('status', 'like', "%{$search}%")
                    ->orWhere('apartment_shape', 'like', "%{$search}%")
                    ->orWhere('corridor', 'like', "%{$search}%")
                    ->orWhere('north_boundary', 'like', "%{$search}%")
                    ->orWhere('south_boundary', 'like', "%{$search}%")
                    ->orWhere('east_boundary', 'like', "%{$search}%")
                    ->orWhere('west_boundary', 'like', "%{$search}%")
                    ->orWhere('additional_info', 'like', "%{$search}%")
                    ->orWhereHas('project', function ($projectQuery) use ($search) {
                        $projectQuery
                            ->where('name', 'like', "%{$search}%")
                            ->orWhere('location', 'like', "%{$search}%");
                    });
            });
        }

        if (! empty($validated['project_id'])) {
            $query->where('project_id', (int) $validated['project_id']);
        }

        if (! empty($validated['project_uuid'])) {
            $query->whereHas('project', fn ($project) => $project->where('uuid', (string) $validated['project_uuid']));
        }

        if (! empty($validated['township_id'])) {
            $query->where('township_id', (int) $validated['township_id']);
        }

        if (! empty($validated['township_uuid'])) {
            $query->whereHas('township', fn ($township) => $township->where('uuid', (string) $validated['township_uuid']));
        }

        if (! empty($validated['status'])) {
            $query->where('status', (string) $validated['status']);
        }

        if (! empty($validated['since'])) {
            $query->where(function ($builder) use ($validated) {
                $builder
                    ->where('updated_at', '>', $validated['since'])
                    ->orWhere('deleted_at', '>', $validated['since']);
            });
        }

        if (! empty($validated['offline'])) {
            $windowStart = now()->subMonths(6);
            $query->where(function ($builder) use ($windowStart) {
                $builder
                    ->where('updated_at', '>=', $windowStart)
                    ->orWhere(function ($deleted) use ($windowStart) {
                        $deleted
                            ->whereNotNull('deleted_at')
                            ->where('deleted_at', '>=', $windowStart);
                    });
            });
        }

        $perPage = (int) ($validated['per_page'] ?? 100);
        $page = (int) ($validated['page'] ?? 1);
        $paginator = $query->paginate($perPage, ['*'], 'page', $page);
        $items = collect($paginator->items())
            ->map(fn (Apartment $apartment) => $this->apartmentPayload($apartment))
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

    public function store(StoreApartmentRequest $request): JsonResponse
    {
        $data = $request->validated();
        $data = $this->normalizeAssignmentData($data);

        $incomingUuid = (string) ($data['uuid'] ?? '');
        $apartmentCode = ApartmentCodeGenerator::normalize((string) ($data['apartment_code'] ?? ''));
        $matchByUuid = $incomingUuid !== '' ? Apartment::withTrashed()->where('uuid', $incomingUuid)->first() : null;
        $matchByCode = $apartmentCode !== '' ? Apartment::withTrashed()->where('apartment_code', $apartmentCode)->first() : null;

        if ($matchByUuid && $matchByCode && $matchByUuid->id !== $matchByCode->id) {
            return response()->json([
                'message' => 'Conflicting identifiers for apartment create request.',
            ], 409);
        }

        if ($matchByUuid && ! $matchByUuid->trashed()) {
            return response()->json([
                'data' => $this->apartmentPayload($matchByUuid->fresh(['project', 'township', 'currentOwnerSale.customer', 'documents', 'qrAccessToken'])),
                'restored' => false,
            ]);
        }

        $apartment = $matchByUuid;
        if (! $apartment && $matchByCode && $incomingUuid !== '' && $matchByCode->uuid === $incomingUuid) {
            $apartment = $matchByCode;
        }

        $created = false;
        $restored = false;

        if (! $apartment) {
            $apartment = new Apartment;
            $apartment->uuid = $incomingUuid !== '' ? $incomingUuid : (string) Str::uuid();
            $created = true;
        } elseif ($apartment->trashed()) {
            $apartment->restore();
            $restored = true;
        } elseif ($incomingUuid !== '' && $apartment->uuid === $incomingUuid) {
        } else {
            return response()->json([
                'message' => 'Apartment already exists.',
                'data' => $this->apartmentPayload($apartment),
            ], 409);
        }

        $previousProjectId = $apartment->exists ? (int) ($apartment->project_id ?? 0) : null;
        $previousTownshipId = $apartment->exists ? (int) ($apartment->township_id ?? 0) : null;

        $updateData = $data;
        unset($updateData['uuid'], $updateData['project_uuid'], $updateData['township_uuid']);
        $updateData['apartment_code'] = ApartmentCodeGenerator::ensureUnique($apartmentCode, $apartment->uuid);
        $apartment->fill($updateData);
        $apartment->save();

        if ($created || $restored || $previousProjectId !== (int) ($apartment->project_id ?? 0) || $previousTownshipId !== (int) ($apartment->township_id ?? 0)) {
            ApartmentAssignmentHistoryRecorder::record(
                $apartment->fresh(['project', 'township']),
                optional($request->user())->id,
                $created ? 'created' : ($restored ? 'restored' : 'reassigned'),
                $previousProjectId ?: null,
                $previousTownshipId ?: null,
                $created ? 'Apartment created with township assignment.' : null,
            );
        }

        $this->ensureQrAccessToken($apartment, $request);

        return response()->json([
            'data' => $this->apartmentPayload($apartment->fresh(['project', 'township', 'currentOwnerSale.customer', 'documents', 'qrAccessToken'])),
            'restored' => $restored,
        ], $created ? 201 : 200);
    }

    public function update(StoreApartmentRequest $request, string $uuid): JsonResponse
    {
        $apartment = Apartment::withTrashed()->where('uuid', $uuid)->firstOrFail();
        if ($apartment->trashed()) {
            $apartment->restore();
        }

        $data = $request->validated();
        $data = $this->normalizeAssignmentData($data);
        $previousProjectId = (int) ($apartment->project_id ?? 0);
        $previousTownshipId = (int) ($apartment->township_id ?? 0);

        unset($data['uuid'], $data['project_uuid'], $data['township_uuid']);
        $apartment->fill($data);
        $apartment->save();

        if ($previousProjectId !== (int) ($apartment->project_id ?? 0) || $previousTownshipId !== (int) ($apartment->township_id ?? 0)) {
            ApartmentAssignmentHistoryRecorder::record(
                $apartment->fresh(['project', 'township']),
                optional($request->user())->id,
                'reassigned',
                $previousProjectId ?: null,
                $previousTownshipId ?: null,
                'Apartment township assignment updated.',
            );
        }

        $this->ensureQrAccessToken($apartment, $request);

        return response()->json([
            'data' => $this->apartmentPayload($apartment->fresh(['project', 'township', 'currentOwnerSale.customer', 'documents', 'qrAccessToken'])),
        ]);
    }

    public function destroy(string $uuid): JsonResponse
    {
        $apartment = Apartment::withTrashed()->where('uuid', $uuid)->first();
        if ($apartment && ! $apartment->trashed()) {
            $apartment->delete();
        }

        return response()->json([
            'message' => 'Deleted',
        ]);
    }

    public function forceDestroy(string $uuid): JsonResponse
    {
        $apartment = Apartment::withTrashed()->where('uuid', $uuid)->firstOrFail();
        if (! $apartment->trashed()) {
            return response()->json([
                'message' => 'Apartment must be soft-deleted before permanent delete.',
            ], 409);
        }

        try {
            DB::transaction(function () use ($apartment): void {
                $documents = Document::query()
                    ->where('module', 'apartment')
                    ->where('reference_id', $apartment->id)
                    ->get();

                foreach ($documents as $document) {
                    if (trim((string) $document->file_path) !== '') {
                        Storage::disk('public')->delete($document->file_path);
                    }
                }

                Document::query()
                    ->where('module', 'apartment')
                    ->where('reference_id', $apartment->id)
                    ->delete();

                $apartment->forceDelete();
            });
        } catch (\Throwable $e) {
            report($e);

            return response()->json(
                PermanentDeleteDependencyInspector::buildBlockedDeletePayload('Apartment', $apartment),
                409
            );
        }

        return response()->json([
            'message' => 'Permanently deleted',
        ]);
    }

    private function apartmentPayload(Apartment $apartment): array
    {
        $apartment->loadMissing('project', 'qrAccessToken', 'township', 'currentOwnerSale.customer');

        $base = $apartment->only([
            'id',
            'uuid',
            'project_id',
            'township_id',
            'current_owner_sale_id',
            'apartment_code',
            'total_price',
            'usage_type',
            'block_number',
            'building_number',
            'block_name',
            'phase',
            'unit_number',
            'floor_number',
            'bedrooms',
            'halls',
            'bathrooms',
            'kitchens',
            'balcony',
            'area_sqm',
            'apartment_shape',
            'corridor',
            'north_boundary',
            'south_boundary',
            'east_boundary',
            'west_boundary',
            'status',
            'qr_code',
            'additional_info',
            'updated_at',
            'deleted_at',
        ]);

        $base['project_uuid'] = $apartment->project?->uuid;
        $base['project_name'] = $apartment->project?->name;
        $base['project_location'] = $apartment->project?->location;
        $base['township_uuid'] = $apartment->township?->uuid;
        $base['township_code'] = $apartment->township?->code;
        $base['township_name'] = $apartment->township?->name;
        $base['township_location'] = $apartment->township?->location;
        $base['current_owner_sale_uuid'] = $apartment->currentOwnerSale?->uuid;
        $base['current_owner_sale_id'] = $apartment->currentOwnerSale?->id ?? $apartment->current_owner_sale_id;
        $base['current_owner_sale_sale_id'] = $apartment->currentOwnerSale?->sale_id;
        $base['current_owner_ownership_sequence'] = $apartment->currentOwnerSale?->ownership_sequence;
        $base['current_owner_customer_id'] = $apartment->currentOwnerSale?->customer?->id ?? $apartment->currentOwnerSale?->customer_id;
        $base['current_owner_customer_uuid'] = $apartment->currentOwnerSale?->customer?->uuid;
        $base['current_owner_customer_name'] = $apartment->currentOwnerSale?->customer?->name;

        $documents = $apartment->relationLoaded('documents')
            ? $apartment->documents->sortByDesc(fn (Document $document) => $document->created_at?->getTimestamp() ?? 0)->values()
            : collect();

        $base['documents'] = $documents
            ->map(function (Document $document): array {
                return [
                    'id' => $document->id,
                    'module' => $document->module,
                    'document_type' => $this->inferApartmentDocumentType(
                        (string) ($document->document_type ?? ''),
                        (string) $document->file_path,
                    ),
                    'reference_id' => $document->reference_id,
                    'file_path' => $document->file_path,
                    'file_url' => Storage::disk('public')->url($document->file_path),
                    'expiry_date' => $document->expiry_date?->toDateString(),
                    'created_at' => $document->created_at?->toISOString(),
                ];
            })
            ->values()
            ->all();

        $base['qr_access_token'] = $apartment->qrAccessToken?->status === 'active'
            ? $apartment->qrAccessToken?->token
            : null;
        $base['qr_access_status'] = $apartment->qrAccessToken?->status ?? null;

        return $base;
    }

    private function ensureQrAccessToken(Apartment $apartment, Request $request): void
    {
        ApartmentQrAccessToken::query()->firstOrCreate(
            ['apartment_id' => $apartment->id],
            [
                'uuid' => (string) Str::uuid(),
                'token' => Str::random(64),
                'status' => 'active',
                'created_by_user_id' => optional($request->user())->id,
            ]
        );
    }

    private function inferApartmentDocumentType(string $documentType, string $filePath): string
    {
        $normalized = trim(strtolower($documentType));
        if ($normalized !== '') {
            return $normalized;
        }

        $extension = strtolower((string) pathinfo($filePath, PATHINFO_EXTENSION));
        $imageExtensions = ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'svg'];

        return in_array($extension, $imageExtensions, true)
            ? 'apartment_image'
            : 'apartment_document';
    }

    private function normalizeAssignmentData(array $data): array
    {
        $townshipId = (int) ($data['township_id'] ?? 0);
        if ($townshipId > 0) {
            $township = Township::withTrashed()->find($townshipId);
            if ($township) {
                $data['project_id'] = (int) $township->project_id;
            }
        }

        return $data;
    }
}
