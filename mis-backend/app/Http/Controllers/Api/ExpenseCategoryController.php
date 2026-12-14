<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\ExpenseCategory;
use App\Services\ExpenseApprovalService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

class ExpenseCategoryController extends Controller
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
        $query = ExpenseCategory::query()->orderBy('name')->orderBy('id');
        if ($request->boolean('offline') || $since) {
            $query->withTrashed();
        }
        if ($since) {
            $query->where(function ($builder) use ($since): void {
                $builder->where('updated_at', '>', $since)->orWhere('deleted_at', '>', $since);
            });
        }

        $search = ExpenseCategory::normalizeName($validated['q'] ?? '');
        if ($search !== '') {
            $query->where(function ($builder) use ($search): void {
                $builder->where('name', 'like', "%{$search}%")->orWhere('description', 'like', "%{$search}%");
            });
        }

        $paginator = $query->paginate(
            (int) ($validated['per_page'] ?? 100),
            ['*'],
            'page',
            (int) ($validated['page'] ?? 1),
        );

        return response()->json([
            'data' => collect($paginator->items())->map(fn (ExpenseCategory $category): array => $this->payload($category))->values(),
            'ledger_accounts' => DB::table('ledger_accounts')->where('type', 'expense')->where('is_active', true)
                ->whereNotIn('id', DB::table('ledger_accounts')->whereNotNull('parent_id')->select('parent_id'))->get(['id', 'code', 'name']),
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
        $data = $this->validatePayload($request);
        $incomingUuid = trim((string) ($data['uuid'] ?? ''));
        $normalizedName = mb_strtolower(ExpenseCategory::normalizeName($data['name']));
        $created = false;

        $category = DB::transaction(function () use ($incomingUuid, $normalizedName, $data, $request, &$created): ExpenseCategory {
            $category = ExpenseCategory::withTrashed()
                ->where(function ($query) use ($incomingUuid, $normalizedName): void {
                    if ($incomingUuid !== '') {
                        $query->where('uuid', $incomingUuid)->orWhere('normalized_name', $normalizedName);
                    } else {
                        $query->where('normalized_name', $normalizedName);
                    }
                })
                ->lockForUpdate()
                ->first();

            if (! $category) {
                $category = new ExpenseCategory;
                $category->uuid = $incomingUuid !== '' ? $incomingUuid : (string) Str::uuid();
                $category->created_by_user_id = $request->user()?->id;
                $created = true;
            } elseif ($category->trashed()) {
                $category->restore();
            }

            $this->fillCategory($category, $data);
            $category->save();

            return $category;
        });

        return response()->json(['data' => $this->payload($category)], $created ? 201 : 200);
    }

    public function update(Request $request, string $uuid): JsonResponse
    {
        $category = ExpenseCategory::withTrashed()->where('uuid', $uuid)->firstOrFail();
        $data = $this->validatePayload($request, $category);

        $category = DB::transaction(function () use ($category, $data): ExpenseCategory {
            $category = ExpenseCategory::withTrashed()->where('id', $category->id)->lockForUpdate()->firstOrFail();
            if ($category->trashed()) {
                $category->restore();
            }
            $this->fillCategory($category, $data);
            $category->save();

            return $category;
        });

        return response()->json(['data' => $this->payload($category)]);
    }

    public function destroy(string $uuid): JsonResponse
    {
        $category = ExpenseCategory::withTrashed()->where('uuid', $uuid)->first();
        if ($category && ! $category->trashed()) {
            $category->delete();
        }

        return response()->json(['message' => 'Deleted']);
    }

    private function validatePayload(Request $request, ?ExpenseCategory $category = null): array
    {
        $incomingUuid = trim((string) $request->input('uuid', ''));
        if (! $category && $incomingUuid !== '') {
            $category = ExpenseCategory::withTrashed()->where('uuid', $incomingUuid)->first();
        }

        $normalizedName = mb_strtolower(ExpenseCategory::normalizeName($request->input('name')));
        app(ExpenseApprovalService::class)->assertCategoryLedger($request->input('ledger_account_code'));

        return $request->validate([
            'uuid' => ['nullable', 'uuid'],
            'name' => [
                'required',
                'string',
                'max:120',
                function (string $attribute, mixed $value, \Closure $fail) use ($normalizedName, $category): void {
                    if ($normalizedName === '') {
                        $fail('Expense category name is required.');

                        return;
                    }

                    $duplicate = ExpenseCategory::query()
                        ->where('normalized_name', $normalizedName)
                        ->when($category, fn ($query) => $query->where('id', '!=', $category->id))
                        ->exists();
                    if ($duplicate) {
                        $fail('An expense category with this name already exists.');
                    }
                },
            ],
            'description' => ['nullable', 'string', 'max:2000'],
            'is_active' => ['nullable', 'boolean'],
            'ledger_account_code' => ['nullable', 'string', 'regex:/^[0-9]{4,8}$/'],
        ]);
    }

    private function fillCategory(ExpenseCategory $category, array $data): void
    {
        $category->fill([
            'name' => ExpenseCategory::normalizeName($data['name']),
            'description' => filled($data['description'] ?? null) ? trim((string) $data['description']) : null,
            'is_active' => array_key_exists('is_active', $data) ? (bool) $data['is_active'] : true,
        ]);
        if (array_key_exists('ledger_account_code', $data)) {
            $category->ledger_account_code = $data['ledger_account_code'];
        }
    }

    private function payload(ExpenseCategory $category): array
    {
        return [
            'id' => $category->id,
            'uuid' => $category->uuid,
            'name' => $category->name,
            'description' => $category->description,
            'is_active' => (bool) $category->is_active,
            'ledger_account_code' => $category->ledger_account_code,
            'created_by_user_id' => $category->created_by_user_id,
            'created_at' => optional($category->created_at)->toISOString(),
            'updated_at' => optional($category->updated_at)->toISOString(),
            'deleted_at' => optional($category->deleted_at)->toISOString(),
        ];
    }
}
