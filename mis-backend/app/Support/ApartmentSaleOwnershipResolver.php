<?php

namespace App\Support;

use App\Models\Apartment;
use App\Models\ApartmentSale;
use Illuminate\Validation\ValidationException;

class ApartmentSaleOwnershipResolver
{
    public function prepareSalePayload(array $data, ?ApartmentSale $existingSale = null): array
    {
        $apartmentId = (int) ($data['apartment_id'] ?? ($existingSale?->apartment_id ?? 0));
        if ($apartmentId <= 0) {
            throw ValidationException::withMessages([
                'apartment_id' => 'Apartment is required.',
            ]);
        }

        $apartment = Apartment::query()->find($apartmentId);
        if (!$apartment) {
            throw ValidationException::withMessages([
                'apartment_id' => 'Selected apartment could not be resolved.',
            ]);
        }

        $saleKind = strtolower(trim((string) ($data['sale_kind'] ?? ($existingSale?->sale_kind ?? 'primary'))));
        $saleKind = $saleKind === 'resale' ? 'resale' : 'primary';

        $currentOwnerSale = $this->resolveCurrentOwnerSaleForApartment($apartment);
        $previousSale = $this->resolvePreviousSale($data, $existingSale, $saleKind, $currentOwnerSale);

        if ($saleKind === 'resale') {
            if (!$previousSale) {
                throw ValidationException::withMessages([
                    'sale_kind' => 'Resale requires a current deed owner for this apartment.',
                ]);
            }

            if ((int) $previousSale->apartment_id !== (int) $apartment->id) {
                throw ValidationException::withMessages([
                    'previous_sale_uuid' => 'Previous owner sale does not belong to the selected apartment.',
                ]);
            }

            if (strtolower(trim((string) ($previousSale->deed_status ?? 'not_issued'))) !== 'issued') {
                throw ValidationException::withMessages([
                    'previous_sale_uuid' => 'Only deed-issued owner sales can be used for resale.',
                ]);
            }

            if ($currentOwnerSale && (int) $currentOwnerSale->id !== (int) $previousSale->id) {
                throw ValidationException::withMessages([
                    'previous_sale_uuid' => 'Resale must start from the apartment\'s current owner.',
                ]);
            }

            $newBuyerId = (int) ($data['customer_id'] ?? ($existingSale?->customer_id ?? 0));
            if ($newBuyerId > 0 && $newBuyerId === (int) $previousSale->customer_id) {
                throw ValidationException::withMessages([
                    'customer_id' => 'The new buyer must be different from the current owner.',
                ]);
            }

            if ($this->hasOpenResaleTransfer($apartment->id, $previousSale->id, $existingSale?->id)) {
                throw ValidationException::withMessages([
                    'sale_kind' => 'This apartment already has a resale transfer in progress.',
                ]);
            }

            $data['sale_kind'] = 'resale';
            $data['previous_sale_id'] = (int) $previousSale->id;
            $data['seller_customer_id'] = (int) $previousSale->customer_id ?: null;
            $data['ownership_sequence'] = max(
                2,
                (int) (($existingSale?->ownership_sequence ?? 0) ?: ((int) ($previousSale->ownership_sequence ?? 1) + 1))
            );
        } else {
            if ($currentOwnerSale && (!$existingSale || (int) $existingSale->id !== (int) $currentOwnerSale->id)) {
                throw ValidationException::withMessages([
                    'sale_kind' => 'This apartment already has an owner. Use the resale flow instead.',
                ]);
            }

            $data['sale_kind'] = 'primary';
            $data['previous_sale_id'] = null;
            $data['seller_customer_id'] = null;
            $data['ownership_sequence'] = max(1, (int) (($existingSale?->ownership_sequence ?? 0) ?: 1));
        }

        $data['ownership_started_at'] = $existingSale?->ownership_started_at ?? ($data['ownership_started_at'] ?? null);
        $data['ownership_ended_at'] = $existingSale?->ownership_ended_at ?? ($data['ownership_ended_at'] ?? null);

        return $data;
    }

    public function resolveCurrentOwnerSaleForApartment(Apartment|int|null $apartment): ?ApartmentSale
    {
        $model = $apartment instanceof Apartment
            ? $apartment
            : (($apartment && (int) $apartment > 0) ? Apartment::query()->find((int) $apartment) : null);

        if (!$model) {
            return null;
        }

        $candidate = null;
        if ($model->relationLoaded('currentOwnerSale')) {
            $candidate = $model->currentOwnerSale;
        } elseif ((int) ($model->current_owner_sale_id ?? 0) > 0) {
            $candidate = ApartmentSale::query()
                ->with('customer:id,uuid,name')
                ->find((int) $model->current_owner_sale_id);
        }

        if ($candidate) {
            $candidate->loadMissing('customer:id,uuid,name');
            $candidateStatus = strtolower(trim((string) ($candidate->status ?? '')));
            $candidateDeedStatus = strtolower(trim((string) ($candidate->deed_status ?? 'not_issued')));
            if (!in_array($candidateStatus, ['cancelled', 'terminated', 'defaulted'], true) && $candidateDeedStatus === 'issued') {
                return $candidate;
            }
        }

        return ApartmentSale::query()
            ->with('customer:id,uuid,name')
            ->where('apartment_id', $model->id)
            ->where('deed_status', 'issued')
            ->whereNotIn('status', ['cancelled', 'terminated', 'defaulted'])
            ->orderByDesc('deed_issued_at')
            ->orderByDesc('updated_at')
            ->first();
    }

    public function transferOwnershipToSale(ApartmentSale $sale): void
    {
        $sale->loadMissing(['apartment', 'previousSale']);
        if (!$sale->apartment) {
            return;
        }

        $startedAt = $sale->deed_issued_at ?? now();
        $needsSave = false;

        if ((int) ($sale->ownership_sequence ?? 0) <= 0) {
            $sale->ownership_sequence = $sale->previousSale
                ? max(2, (int) ($sale->previousSale->ownership_sequence ?? 1) + 1)
                : 1;
            $needsSave = true;
        }

        if (!$sale->ownership_started_at) {
            $sale->ownership_started_at = $startedAt;
            $needsSave = true;
        }

        if ($needsSave) {
            $sale->save();
        }

        if ($sale->previousSale) {
            $previousSale = $sale->previousSale;
            if (!$previousSale->ownership_ended_at || $previousSale->ownership_ended_at != $startedAt) {
                $previousSale->ownership_ended_at = $startedAt;
                $previousSale->save();
            }
        }

        if ((int) ($sale->apartment->current_owner_sale_id ?? 0) !== (int) $sale->id || (string) $sale->apartment->status !== 'sold') {
            $sale->apartment->current_owner_sale_id = $sale->id;
            $sale->apartment->status = 'sold';
            $sale->apartment->save();
        }
    }

    private function resolvePreviousSale(
        array $data,
        ?ApartmentSale $existingSale,
        string $saleKind,
        ?ApartmentSale $currentOwnerSale
    ): ?ApartmentSale {
        $previousSaleId = (int) ($data['previous_sale_id'] ?? ($existingSale?->previous_sale_id ?? 0));
        $previousSaleUuid = trim((string) ($data['previous_sale_uuid'] ?? ($existingSale?->previousSale?->uuid ?? '')));

        $previousSale = null;
        if ($previousSaleId > 0) {
            $previousSale = ApartmentSale::query()
                ->with('customer:id,uuid,name')
                ->find($previousSaleId);
        }

        if (!$previousSale && $previousSaleUuid !== '') {
            $previousSale = ApartmentSale::query()
                ->with('customer:id,uuid,name')
                ->where('uuid', $previousSaleUuid)
                ->first();
        }

        if (!$previousSale && $saleKind === 'resale') {
            $previousSale = $currentOwnerSale;
        }

        return $previousSale;
    }

    private function hasOpenResaleTransfer(int $apartmentId, int $previousSaleId, ?int $ignoreId = null): bool
    {
        $query = ApartmentSale::query()
            ->where('sale_kind', 'resale')
            ->where('apartment_id', $apartmentId)
            ->where('previous_sale_id', $previousSaleId)
            ->whereNotIn('status', ['cancelled', 'terminated', 'defaulted']);

        if ($ignoreId && $ignoreId > 0) {
            $query->where('id', '!=', $ignoreId);
        }

        return $query->exists();
    }
}
