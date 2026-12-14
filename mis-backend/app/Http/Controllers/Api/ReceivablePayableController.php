<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\ReceivablePayable;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;

class ReceivablePayableController extends Controller
{
    public function index(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'q' => ['nullable', 'string', 'max:255'],
            'since' => ['nullable', 'date'],
            'offline' => ['nullable', 'boolean'],
            'page' => ['nullable', 'integer', 'min:1'],
            'per_page' => ['nullable', 'integer', 'min:1', 'max:200'],
        ]);

        $since = $validated['since'] ?? null;
        $query = ReceivablePayable::query()->orderBy('due_date')->orderByDesc('id');
        if ($request->boolean('offline') || $since) {
            $query->withTrashed();
        }
        if ($since) {
            $query->where(fn ($builder) => $builder
                ->where('updated_at', '>', $since)
                ->orWhere('deleted_at', '>', $since));
        }
        $search = trim((string) ($validated['q'] ?? ''));
        if ($search !== '') {
            $query->where(fn ($builder) => $builder
                ->where('entry_number', 'like', "%{$search}%")
                ->orWhere('person_company_name', 'like', "%{$search}%")
                ->orWhere('entry_type', 'like', "%{$search}%")
                ->orWhere('payment_status', 'like', "%{$search}%")
                ->orWhere('notes', 'like', "%{$search}%"));
        }
        $paginator = $query->paginate(
            (int) ($validated['per_page'] ?? 100),
            ['*'],
            'page',
            (int) ($validated['page'] ?? 1),
        );

        return response()->json([
            'data' => collect($paginator->items())->map(fn (ReceivablePayable $entry): array => $this->payload($entry))->values(),
            'meta' => [
                'page' => $paginator->currentPage(),
                'per_page' => $paginator->perPage(),
                'total' => $paginator->total(),
                'has_more' => $paginator->hasMorePages(),
                'server_time' => now()->toISOString(),
            ],
        ]);
    }

    public function store(Request $request): JsonResponse
    {
        $incomingUuid = trim((string) $request->input('uuid', ''));
        $entry = $incomingUuid !== '' ? ReceivablePayable::withTrashed()->where('uuid', $incomingUuid)->first() : null;
        $data = $this->validatePayload($request, $entry);
        $created = false;
        if (! $entry) {
            $entry = new ReceivablePayable;
            $entry->uuid = $incomingUuid !== '' ? $incomingUuid : (string) Str::uuid();
            $entry->created_by_user_id = $request->user()?->id;
            $created = true;
        } elseif ($entry->trashed()) {
            $entry->restore();
        }
        $this->fillEntry($entry, $data);
        $entry->save();

        return response()->json(['data' => $this->payload($entry)], $created ? 201 : 200);
    }

    public function update(Request $request, string $uuid): JsonResponse
    {
        $entry = ReceivablePayable::withTrashed()->where('uuid', $uuid)->firstOrFail();
        $data = $this->validatePayload($request, $entry);
        if ($entry->trashed()) {
            $entry->restore();
        }
        $this->fillEntry($entry, $data);
        $entry->save();

        return response()->json(['data' => $this->payload($entry)]);
    }

    public function destroy(string $uuid): JsonResponse
    {
        $entry = ReceivablePayable::withTrashed()->where('uuid', $uuid)->first();
        if ($entry && ! $entry->trashed()) {
            $entry->delete();
        }

        return response()->json(['message' => 'Deleted']);
    }

    private function validatePayload(Request $request, ?ReceivablePayable $entry = null): array
    {
        return $request->validate([
            'uuid' => ['nullable', 'uuid'],
            'entry_number' => ['nullable', 'string', 'max:120', Rule::unique('receivable_payables', 'entry_number')->ignore($entry?->id)],
            'entry_type' => ['required', Rule::in(['receivable', 'payable'])],
            'person_company_name' => ['required', 'string', 'max:255'],
            'amount' => ['required', 'numeric', 'gt:0', 'max:9999999999999999.99'],
            'currency_code' => ['required', Rule::in(['USD', 'AFN'])],
            'due_date' => ['required', 'date'],
            'payment_status' => ['required', 'string', 'max:50'],
            'notes' => ['nullable', 'string', 'max:5000'],
        ]);
    }

    private function fillEntry(ReceivablePayable $entry, array $data): void
    {
        $entry->entry_number = trim((string) ($data['entry_number'] ?? '')) ?: $this->nextNumber((string) $data['entry_type']);
        $entry->entry_type = $data['entry_type'];
        $entry->person_company_name = trim((string) $data['person_company_name']);
        $entry->amount = round((float) $data['amount'], 2);
        $entry->currency_code = strtoupper((string) $data['currency_code']);
        $entry->due_date = $data['due_date'];
        $entry->payment_status = strtolower(trim((string) $data['payment_status']));
        $entry->notes = filled($data['notes'] ?? null) ? trim((string) $data['notes']) : null;
    }

    private function nextNumber(string $type): string
    {
        $prefix = $type === 'receivable' ? 'REC' : 'PAY';
        do {
            $number = $prefix.'-'.now()->format('Ymd').'-'.random_int(1000, 9999);
        } while (ReceivablePayable::withTrashed()->where('entry_number', $number)->exists());

        return $number;
    }

    private function payload(ReceivablePayable $entry): array
    {
        return [
            'id' => $entry->id,
            'uuid' => $entry->uuid,
            'entry_number' => $entry->entry_number,
            'entry_type' => $entry->entry_type,
            'person_company_name' => $entry->person_company_name,
            'amount' => (float) $entry->amount,
            'currency_code' => $entry->currency_code,
            'due_date' => optional($entry->due_date)->toDateString(),
            'payment_status' => $entry->payment_status,
            'notes' => $entry->notes,
            'created_by_user_id' => $entry->created_by_user_id,
            'created_at' => optional($entry->created_at)->toISOString(),
            'updated_at' => optional($entry->updated_at)->toISOString(),
            'deleted_at' => optional($entry->deleted_at)->toISOString(),
        ];
    }
}
