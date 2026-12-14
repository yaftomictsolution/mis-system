<?php

namespace App\Services;

use App\Models\User;
use Carbon\CarbonImmutable;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

class AccountingPeriodService
{
    public function __construct(private AccountingService $ledger) {}

    public function periods(): Collection
    {
        $periods = DB::table('accounting_periods')->orderByDesc('start_date')->get();
        $lastTransferDate = DB::table('journal_entries')->where('source_type', 'fiscal_close')->where('status', 'posted')->max('entry_date');
        $transferredIds = DB::table('accounting_operations')->where('kind', 'fiscal_close')->where('status', 'posted')
            ->pluck('payload')->map(fn ($payload) => (int) (json_decode($payload, true)['period_id'] ?? 0))->all();
        $lastClosedStart = $periods->where('status', 'closed')->max('start_date');

        return $periods->map(function ($period) use ($lastTransferDate, $transferredIds, $lastClosedStart) {
            $period->reopening_history = json_decode($period->reopening_history ?? '[]', true) ?: [];
            $period->calendar_history = json_decode($period->calendar_history ?? '[]', true) ?: [];
            $period->reopen_block = null;
            if ($period->status === 'closed') {
                if (in_array((int) $period->id, $transferredIds, true) || ($lastTransferDate && $lastTransferDate >= $period->start_date)) {
                    $period->reopen_block = 'earningsAlreadyTransferred';
                } elseif ($lastClosedStart > $period->end_date) {
                    $period->reopen_block = 'laterPeriodClosed';
                }
            }
            $period->can_reopen = $period->status === 'closed' && ! $period->reopen_block;

            return $period;
        });
    }

    public function reopen(string $uuid, string $reason, int $actor): object
    {
        return DB::transaction(function () use ($uuid, $reason, $actor) {
            DB::table('ledger_accounts')->orderBy('id')->lockForUpdate()->first();
            $period = DB::table('accounting_periods')->where('uuid', $uuid)->lockForUpdate()->first();
            abort_unless($period, 404);
            if ($period->status !== 'closed') {
                $this->ledger->fail('Only a closed accounting period can be reopened.');
            }
            $state = $this->periods()->firstWhere('id', $period->id);
            if ($state->reopen_block === 'earningsAlreadyTransferred') {
                $this->ledger->fail('Earnings have already been transferred for this or a later period. Reopening requires an accountant-reviewed correction.');
            }
            if ($state->reopen_block === 'laterPeriodClosed') {
                $this->ledger->fail('Reopen the later locked period first.');
            }
            $history = $state->reopening_history;
            $history[] = [
                'reason' => $reason,
                'reopened_by' => $actor,
                'reopened_by_name' => User::query()->whereKey($actor)->value('name'),
                'reopened_at' => now()->toISOString(),
                'previous_closed_by' => $period->closed_by,
                'previous_closed_at' => $period->closed_at,
            ];
            DB::table('accounting_periods')->where('id', $period->id)->update([
                'status' => 'open', 'closed_by' => null, 'closed_at' => null,
                'reopening_history' => json_encode($history), 'updated_at' => now(),
            ]);

            return $this->periods()->firstWhere('id', $period->id);
        }, 3);
    }

    /** @param array{request_uuid: string, confirmation: string, end_date: string, reason: string} $data */
    public function split(string $uuid, array $data, int $actor): array
    {
        return DB::transaction(function () use ($uuid, $data, $actor) {
            DB::table('ledger_accounts')->orderBy('id')->lockForUpdate()->first();
            $period = DB::table('accounting_periods')->where('uuid', $uuid)->lockForUpdate()->first();
            abort_unless($period, 404);
            $history = json_decode($period->calendar_history ?? '[]', true) ?: [];
            $hash = hash('sha256', json_encode([$actor, $data['end_date'], $data['reason']]));
            foreach ($history as $event) {
                if ($event['request_uuid'] === $data['request_uuid']) {
                    if ($event['request_hash'] !== $hash) {
                        $this->ledger->fail('This calendar request ID was already used for different data or a different user.');
                    }

                    return ['period' => DB::table('accounting_periods')->where('id', $period->id)->first(),
                        'remaining_period' => DB::table('accounting_periods')->where('uuid', $event['remaining_period_uuid'])->first()];
                }
            }
            if ($period->status !== 'open') {
                $this->ledger->fail('Reopen the locked period before changing its calendar.');
            }
            if ($data['end_date'] < $period->start_date || $data['end_date'] >= $period->end_date || $data['end_date'] > now()->toDateString()) {
                $this->ledger->fail('Choose an end date within this open period, before its current end date, and no later than today.');
            }
            if (DB::table('journal_entries')->where('source_type', 'fiscal_close')->where('status', 'posted')->where('entry_date', '>=', $period->start_date)->exists()) {
                $this->ledger->fail('An earnings transfer already covers this calendar. An accountant-reviewed correction is required.');
            }
            if (DB::table('journal_entries')->where('status', 'posted')->where('entry_date', '>', $data['end_date'])->where('entry_date', '<=', $period->end_date)->exists()) {
                $this->ledger->fail('Posted entries exist after the proposed end date. Choose a later cutoff or have an accountant review those entries.');
            }
            foreach (DB::table('accounting_operations')->where('kind', 'fiscal_close')->whereIn('status', ['draft', 'approved'])->get() as $operation) {
                if ((int) (json_decode($operation->payload, true)['period_id'] ?? 0) === (int) $period->id) {
                    $this->ledger->fail('Resolve pending closing requests before changing this calendar.');
                }
            }
            if (DB::table('accounting_periods')->where('id', '!=', $period->id)->where('start_date', '<=', $period->end_date)->where('end_date', '>=', $period->start_date)->exists()) {
                $this->ledger->fail('Accounting periods cannot overlap.');
            }
            $remainingUuid = (string) Str::uuid();
            $remainingStart = CarbonImmutable::parse($data['end_date'])->addDay()->toDateString();
            $history[] = ['request_uuid' => $data['request_uuid'], 'request_hash' => $hash, 'reason' => $data['reason'],
                'changed_by' => $actor, 'changed_at' => now()->toISOString(), 'previous_end_date' => $period->end_date,
                'new_end_date' => $data['end_date'], 'remaining_period_uuid' => $remainingUuid];
            DB::table('accounting_periods')->where('id', $period->id)->update([
                'end_date' => $data['end_date'], 'calendar_history' => json_encode($history), 'updated_at' => now(),
            ]);
            DB::table('accounting_periods')->insert(['uuid' => $remainingUuid,
                'name' => $period->name.' ('.$remainingStart.' - '.$period->end_date.')',
                'start_date' => $remainingStart, 'end_date' => $period->end_date, 'status' => 'open', 'created_at' => now(), 'updated_at' => now()]);

            return ['period' => DB::table('accounting_periods')->where('id', $period->id)->first(),
                'remaining_period' => DB::table('accounting_periods')->where('uuid', $remainingUuid)->first()];
        }, 3);
    }
}
