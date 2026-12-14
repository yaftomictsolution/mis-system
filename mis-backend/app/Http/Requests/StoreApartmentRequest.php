<?php

namespace App\Http\Requests;

use App\Models\Apartment;
use App\Models\Project;
use App\Models\Township;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Rule;

class StoreApartmentRequest extends FormRequest
{
    public function authorize(): bool
    {
        return true;
    }

    protected function prepareForValidation(): void
    {
        $projectUuid = trim((string) $this->input('project_uuid', ''));
        $projectId = (int) ($this->input('project_id') ?? 0);
        $townshipUuid = trim((string) $this->input('township_uuid', ''));
        $townshipId = (int) ($this->input('township_id') ?? 0);

        if ($projectUuid !== '' && ($projectId <= 0 || ! Project::query()->where('id', $projectId)->exists())) {
            $resolvedProjectId = Project::query()->where('uuid', $projectUuid)->value('id');
            if ($resolvedProjectId) {
                $this->merge([
                    'project_id' => (int) $resolvedProjectId,
                ]);
            }
        }

        if ($townshipUuid !== '' && ($townshipId <= 0 || ! Township::withTrashed()->where('id', $townshipId)->exists())) {
            $resolvedTownship = Township::withTrashed()->where('uuid', $townshipUuid)->first();
            if ($resolvedTownship) {
                $this->merge([
                    'township_id' => (int) $resolvedTownship->id,
                    'project_id' => (int) $resolvedTownship->project_id,
                ]);
            }
        } elseif ($townshipId > 0) {
            $resolvedTownship = Township::withTrashed()->find($townshipId);
            if ($resolvedTownship) {
                $this->merge([
                    'project_id' => (int) $resolvedTownship->project_id,
                ]);
            }
        }
    }

    public function rules(): array
    {
        $routeUuid = (string) ($this->route('uuid') ?: '');
        $apartmentCode = trim((string) $this->input('apartment_code', ''));
        $isUpdate = $routeUuid !== '';

        $existing = null;
        if ($isUpdate) {
            $existing = Apartment::withTrashed()->where('uuid', $routeUuid)->first();
        }
        if ($isUpdate && ! $existing && $apartmentCode !== '') {
            $existing = Apartment::withTrashed()->where('apartment_code', $apartmentCode)->first();
        }

        return [
            'uuid' => ['nullable', 'uuid'],
            'project_uuid' => ['nullable', 'uuid'],
            'township_uuid' => ['nullable', 'uuid'],
            'project_id' => ['required', 'integer', 'min:1', Rule::exists('projects', 'id')],
            'township_id' => ['required', 'integer', 'min:1', Rule::exists('townships', 'id')],
            'apartment_code' => [
                $isUpdate ? 'required' : 'nullable',
                'string',
                'max:100',
                ...($isUpdate
                    ? [
                        Rule::unique('apartments', 'apartment_code')
                            ->ignore($existing?->id),
                    ]
                    : []),
            ],
            'total_price' => ['nullable', 'numeric', 'min:0'],
            'usage_type' => ['required', Rule::in(['residential', 'commercial'])],
            'block_number' => ['required', 'string', 'max:50'],
            'building_number' => ['nullable', 'string', 'max:40'],
            'block_name' => ['nullable', 'string', 'max:80'],
            'phase' => ['nullable', 'string', 'max:80'],
            'unit_number' => ['required', 'string', 'max:50'],
            'floor_number' => ['nullable', 'string', 'max:50'],
            'bedrooms' => ['nullable', 'integer', 'min:0'],
            'halls' => ['nullable', 'integer', 'min:0'],
            'bathrooms' => ['nullable', 'integer', 'min:0'],
            'kitchens' => ['nullable', 'integer', 'min:0'],
            'balcony' => ['nullable', 'boolean'],
            'area_sqm' => ['nullable', 'numeric', 'min:0'],
            'apartment_shape' => ['nullable', 'string', 'max:100'],
            'corridor' => ['nullable', 'string', 'max:100'],
            'north_boundary' => ['nullable', 'string', 'max:255'],
            'south_boundary' => ['nullable', 'string', 'max:255'],
            'east_boundary' => ['nullable', 'string', 'max:255'],
            'west_boundary' => ['nullable', 'string', 'max:255'],
            'status' => ['nullable', Rule::in(['available', 'reserved', 'handed_over', 'sold', 'rented', 'company_use'])],
            'qr_code' => ['nullable', 'string', 'max:255'],
            'additional_info' => ['nullable', 'string'],
        ];
    }

    public function withValidator($validator): void
    {
        $validator->after(function ($validator): void {
            $projectId = (int) ($this->input('project_id') ?? 0);
            $townshipId = (int) ($this->input('township_id') ?? 0);
            if ($projectId <= 0 || $townshipId <= 0) {
                return;
            }

            $townshipProjectId = Township::withTrashed()->where('id', $townshipId)->value('project_id');
            if ((int) $townshipProjectId !== $projectId) {
                $validator->errors()->add('township_id', 'The selected township does not belong to the selected project.');
            }
        });
    }
}
