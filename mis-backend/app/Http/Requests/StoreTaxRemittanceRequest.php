<?php

namespace App\Http\Requests;

use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Rule;

class StoreTaxRemittanceRequest extends FormRequest
{
    public function authorize(): bool
    {
        return (bool) $this->user()?->can('accounting.post');
    }

    public function rules(): array
    {
        return [
            'uuid' => ['required', 'uuid'],
            'tax_type' => ['required', Rule::in(['brt', 'purchase_withholding', 'rental_company_tax', 'salary_withholding', 'profit_tax'])],
            'fiscal_year' => ['required', 'string', 'regex:/^\d{4}$/'],
            'account_id' => ['required', 'integer', 'exists:accounts,id'],
            'amount_usd' => ['required_without:amount_afn', 'prohibits:amount_afn', 'numeric', 'min:0.01', 'decimal:0,2'],
            'amount_afn' => ['required_without:amount_usd', 'numeric', 'gt:0'],
            'payment_date' => ['required', 'date_format:Y-m-d', 'before_or_equal:today'],
            'document_reference' => ['required', 'string', 'max:160'],
            'notes' => ['nullable', 'string', 'max:2000'],
        ];
    }
}
