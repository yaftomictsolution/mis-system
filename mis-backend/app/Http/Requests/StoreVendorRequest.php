<?php

namespace App\Http\Requests;

use App\Models\Vendor;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Rule;

class StoreVendorRequest extends FormRequest
{
    public function authorize(): bool
    {
        return true;
    }

    public function rules(): array
    {
        $routeUuid = trim((string) ($this->route('uuid') ?? $this->input('uuid') ?? ''));
        $vendorId = null;

        if ($routeUuid !== '') {
            $vendorId = Vendor::withTrashed()->where('uuid', $routeUuid)->value('id');
        }

        return [
            'uuid' => ['nullable', 'string', 'size:36'],
            'name' => ['required', 'string', 'max:255'],
            'partner_type' => ['nullable', Rule::in(['supplier', 'contractor', 'subcontractor', 'service_provider', 'other'])],
            'phone' => ['nullable', 'string', 'max:50'],
            'email' => ['nullable', 'email', 'max:255', Rule::unique('vendors', 'email')->ignore($vendorId)],
            'taxpayer_id' => ['nullable', 'string', 'max:80'],
            'has_valid_business_license' => ['nullable', 'boolean'],
            'business_license_expires_at' => ['nullable', 'date_format:Y-m-d'],
            'tax_purchase_category' => ['nullable', Rule::in(['goods', 'services', 'contractor', 'other'])],
            'address' => ['nullable', 'string'],
            'status' => ['nullable', Rule::in(['active', 'inactive'])],
        ];
    }
}
