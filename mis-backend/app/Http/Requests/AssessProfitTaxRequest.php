<?php

namespace App\Http\Requests;

use Illuminate\Foundation\Http\FormRequest;

class AssessProfitTaxRequest extends FormRequest
{
    public function authorize(): bool
    {
        return (bool) $this->user()?->can('accounting.manage');
    }

    public function rules(): array
    {
        return [
            'fiscal_year' => ['required', 'integer', 'min:2000', 'max:'.now()->year],
            'opening_loss_carryforward_afn' => ['nullable', 'numeric', 'min:0'],
            'opening_loss_carryforward_usd' => ['nullable', 'numeric', 'min:0', 'prohibits:opening_loss_carryforward_afn'],
            'confirmation' => ['required', 'in:ASSESS PROFIT TAX'],
        ];
    }
}
