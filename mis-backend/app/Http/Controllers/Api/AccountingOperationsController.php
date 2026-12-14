<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Services\AccountingEvidenceService;
use App\Services\AccountingOperationsService;
use App\Services\AccountingService;
use App\Support\AccountingMoney as Money;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Validation\Rule;

class AccountingOperationsController extends Controller
{
    public function evidence(Request $request, AccountingEvidenceService $files)
    {
        $data = $request->validate(['uuid' => ['required', 'uuid'], 'file' => ['required', 'file', 'max:20480', 'mimes:pdf,jpg,jpeg,png,webp,doc,docx,xls,xlsx,csv,txt']]);
        $row = $files->upload($data['uuid'], $request->file('file'), $request->user()->id);

        return response()->json(['data' => ['uuid' => $row->uuid, 'file_name' => $row->file_name]], 201);
    }

    public function download(string $uuid)
    {
        $row = DB::table('accounting_evidence')->where('uuid', $uuid)->first();
        abort_unless($row && Storage::disk('local')->exists($row->file_path), 404);

        return Storage::disk('local')->download($row->file_path, $row->file_name, ['Cache-Control' => 'private, no-store', 'X-Content-Type-Options' => 'nosniff', 'Content-Type' => $row->mime_type ?: 'application/octet-stream']);
    }

    public function store(Request $request, AccountingOperationsService $operations)
    {
        $data = $request->validate(['uuid' => ['required', 'uuid'], 'kind' => ['required', Rule::in(AccountingOperationsService::KINDS)],
            'entry_date' => ['required', 'date_format:Y-m-d', 'before_or_equal:today'], 'reference' => ['required', 'string', 'max:255'],
            'description' => ['required', 'string', 'max:2000'], 'evidence_uuid' => ['required', 'uuid'], 'payload' => ['required', 'array'],
            'payload.amount_usd' => ['nullable', 'numeric', 'gt:0'], 'payload.project_id' => ['nullable', 'integer', 'exists:projects,id'],
            'payload.township_id' => ['nullable', 'integer', 'exists:townships,id'], 'payload.apartment_id' => ['nullable', 'integer', 'exists:apartments,id'],
            'payload.apartment_sale_id' => ['nullable', 'integer', 'exists:apartment_sales,id'], 'payload.contract_id' => ['nullable', 'integer', 'exists:project_contracts,id'],
            'payload.expense_id' => ['nullable', 'integer', 'exists:expenses,id'], 'payload.expense_account_id' => ['nullable', 'integer', 'exists:ledger_accounts,id'],
            'payload.account_id' => ['nullable', 'integer', 'exists:accounts,id'], 'payload.period_id' => ['nullable', 'integer', 'exists:accounting_periods,id'],
            'payload.source_operation_id' => ['nullable', 'integer', 'exists:accounting_operations,id'], 'payload.material_id' => ['nullable', 'integer', 'exists:materials,id'], 'payload.warehouse_id' => ['nullable', 'integer', 'exists:warehouses,id'],
            'payload.keys_returned' => ['nullable', 'boolean'], 'payload.phase' => ['nullable', 'string', 'max:80'], 'payload.building' => ['nullable', 'string', 'max:80'],
            'payload.block_name' => ['nullable', 'string', 'max:80'],
            'payload.cost_category' => ['nullable', Rule::in(['land', 'design', 'construction', 'materials', 'cement', 'steel', 'labor', 'subcontractors', 'equipment', 'marketing', 'utilities', 'municipality', 'other'])],
            'payload.lines' => ['nullable', 'array', 'min:2', 'max:100'], 'payload.lines.*.ledger_account_id' => ['required', 'integer', 'exists:ledger_accounts,id'],
            'payload.lines.*.debit' => ['nullable', 'numeric', 'min:0'], 'payload.lines.*.credit' => ['nullable', 'numeric', 'min:0']]);
        $required = match ($data['kind']) {
            'project_cost' => ['project_id', 'amount_usd'], 'apartment_cost' => ['project_id', 'apartment_id', 'amount_usd'],
            'project_cost_payment' => ['source_operation_id', 'account_id', 'amount_usd'], 'opening_inventory' => ['material_id', 'warehouse_id', 'amount_usd'],
            'resale_terms' => ['apartment_sale_id', 'amount_usd'], 'sale_cancellation' => ['apartment_sale_id'],
            'customer_refund', 'resale_seller_payment', 'seller_recovery' => ['apartment_sale_id', 'account_id', 'amount_usd'],
            'contractor_bill', 'retention_release' => ['contract_id', 'amount_usd'], 'contractor_payment', 'contractor_advance' => ['contract_id', 'account_id', 'amount_usd'],
            'expense_payment' => ['expense_id', 'expense_account_id'], 'adjustment' => ['lines'], 'fiscal_close' => ['period_id'],
        };
        foreach ($required as $key) {
            if (empty($data['payload'][$key])) {
                app(AccountingService::class)->fail('Complete the required request fields before submitting.');
            }
        }
        $data['payload'] = array_intersect_key($data['payload'], array_flip(['amount_usd', 'project_id', 'township_id', 'apartment_id', 'apartment_sale_id', 'contract_id', 'expense_id', 'expense_account_id', 'account_id', 'period_id', 'keys_returned', 'phase', 'building', 'cost_category', 'lines', 'source_operation_id', 'material_id', 'warehouse_id']));
        // Drop unvalidated arbitrary journal dimensions and identifiers.
        if (isset($data['payload']['lines'])) {
            $data['payload']['lines'] = array_map(fn ($line) => array_intersect_key($line, array_flip(['ledger_account_id', 'debit', 'credit'])), $data['payload']['lines']);
        }

        return response()->json(['data' => $operations->draft($data, $request->user()->id)], 201);
    }

    public function approve(Request $request, string $uuid, AccountingOperationsService $operations)
    {
        return response()->json(['data' => $operations->approve($uuid, $request->user()->id)]);
    }

    public function approveAndProcess(Request $request, string $uuid, AccountingOperationsService $operations): JsonResponse
    {
        if (DB::table('accounting_operations')->where('uuid', $uuid)->value('kind') === 'fiscal_close') {
            abort_unless($request->user()->hasRole('Admin') || $request->user()->can('accounting.close'), 403, 'Accounting period closing permission is required.');
        }

        return response()->json(['data' => $operations->approveAndProcess($uuid, $request->user()->id)]);
    }

    public function reject(Request $request, string $uuid, AccountingOperationsService $operations)
    {
        return response()->json(['data' => $operations->approve($uuid, $request->user()->id, true)]);
    }

    public function post(Request $request, string $uuid, AccountingOperationsService $operations)
    {
        $kind = DB::table('accounting_operations')->where('uuid', $uuid)->value('kind');
        if ($kind === 'fiscal_close') {
            abort_unless($request->user()->hasRole('Admin') || $request->user()->hasPermissionTo('accounting.close'), 403, 'Accounting period closing permission is required.');
        }

        return response()->json(['data' => $operations->post($uuid, $request->user()->id)]);
    }

    public function delete(Request $request, string $uuid)
    {
        DB::transaction(function () use ($request, $uuid) {
            $row = DB::table('accounting_operations')->where('uuid', $uuid)->lockForUpdate()->first();
            abort_unless($row, 404);
            abort_unless((int) $row->created_by === $request->user()->id && $row->status === 'draft', 403);
            DB::table('accounting_operations')->where('id', $row->id)->delete();
        });

        return response()->json(['message' => 'Draft removed.']);
    }

    public function statement(Request $request, AccountingEvidenceService $files)
    {
        $data = $request->validate(['evidence_uuid' => ['required', 'uuid'], 'account_id' => ['required', 'integer', 'exists:accounts,id'],
            'lines' => ['required', 'array', 'min:1', 'max:1000'], 'lines.*.uuid' => ['required', 'uuid'],
            'lines.*.transaction_date' => ['required', 'date_format:Y-m-d', 'before_or_equal:today'], 'lines.*.reference' => ['required', 'string', 'max:120'],
            'lines.*.direction' => ['required', 'in:in,out'], 'lines.*.amount' => ['required', 'numeric', 'gt:0']]);
        $files->assertOwned($data['evidence_uuid'], $request->user()->id);
        $account = DB::table('accounts')->where('id', $data['account_id'])->whereNull('deleted_at')->where('status', 'active')->first();
        if (! $account || $account->account_type !== 'bank') {
            app(AccountingService::class)->fail('Select an active bank account for statement matching.');
        }
        DB::transaction(function () use ($data, $request) {
            DB::table('ledger_accounts')->orderBy('id')->lockForUpdate()->first();
            foreach ($data['lines'] as $line) {
                $identity = ['account_id' => $data['account_id'], 'transaction_date' => $line['transaction_date'], 'reference' => $line['reference'], 'direction' => $line['direction'], 'amount' => Money::decimal(Money::cents($line['amount']))];
                if ($existing = DB::table('bank_statement_lines')->where('uuid', $line['uuid'])->first()) {
                    foreach ($identity as $key => $value) {
                        $same = $key === 'amount' ? Money::cents($existing->$key) === Money::cents($value) : (string) $existing->$key === (string) $value;
                        if (! $same) {
                            app(AccountingService::class)->fail('This statement row ID already belongs to different data.');
                        }
                    }

                    continue;
                }
                if (DB::table('bank_statement_lines')->where($identity)->exists()) {
                    continue;
                }
                DB::table('bank_statement_lines')->insert([...$identity, 'uuid' => $line['uuid'], 'evidence_uuid' => $data['evidence_uuid'], 'created_by' => $request->user()->id, 'created_at' => now(), 'updated_at' => now()]);
            }
        });

        return response()->json(['message' => 'Statement imported. No accounting transactions were created.']);
    }

    public function matchStatement(Request $request, string $uuid)
    {
        $data = $request->validate(['transaction_id' => ['required', 'integer', 'exists:account_transactions,id']]);
        DB::transaction(function () use ($data, $uuid, $request) {
            DB::table('ledger_accounts')->orderBy('id')->lockForUpdate()->first();
            $row = DB::table('bank_statement_lines')->where('uuid', $uuid)->lockForUpdate()->first();
            abort_unless($row, 404);
            if ($row->matched_transaction_id && (int) $row->matched_transaction_id !== (int) $data['transaction_id']) {
                app(AccountingService::class)->fail('This statement row has already been matched.');
            }
            $tx = DB::table('account_transactions')->where('id', $data['transaction_id'])->where('status', 'posted')->first();
            if (! $tx || (int) $tx->account_id !== (int) $row->account_id || $tx->direction !== $row->direction || substr($tx->transaction_date, 0, 10) !== $row->transaction_date || Money::cents($tx->amount) !== Money::cents($row->amount)) {
                app(AccountingService::class)->fail('Match a posted transaction with the same account, date, direction and native amount.');
            }
            if (DB::table('bank_statement_lines')->where('matched_transaction_id', $tx->id)->where('id', '!=', $row->id)->exists()) {
                app(AccountingService::class)->fail('This transaction has already been matched.');
            }
            DB::table('bank_statement_lines')->where('id', $row->id)->update(['matched_transaction_id' => $tx->id, 'matched_by' => $request->user()->id, 'updated_at' => now()]);
        });

        return response()->json(['message' => 'Statement row matched.']);
    }
}
