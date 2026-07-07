<?php

namespace App\Http\Requests;

use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Rule;

class StoreExchangeRateRequest extends FormRequest
{
    public function authorize(): bool
    {
        return true;
    }

    public function rules(): array
    {
        return [
            'uuid' => ['nullable', 'string', 'size:36'],
            'base_currency' => ['nullable', Rule::in(['USD'])],
            'quote_currency' => ['nullable', Rule::in(['AFN'])],
            'rate' => ['required', 'numeric', 'gt:1'],
            'source' => ['nullable', Rule::in(['manual', 'api'])],
            'effective_date' => ['nullable', 'date'],
            'is_active' => ['nullable', 'boolean'],
            'notes' => ['nullable', 'string'],
        ];
    }

    public function messages(): array
    {
        return [
            'rate.gt' => 'Exchange rate must be AFN per 1 USD, for example 70.50. Do not enter the inverse rate like 0.016.',
        ];
    }
}
