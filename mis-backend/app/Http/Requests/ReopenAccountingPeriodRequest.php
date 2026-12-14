<?php

namespace App\Http\Requests;

use Illuminate\Foundation\Http\FormRequest;

class ReopenAccountingPeriodRequest extends FormRequest
{
    public function authorize(): bool
    {
        return $this->user() && ($this->user()->hasRole('Admin') || $this->user()->can('accounting.close'));
    }

    protected function prepareForValidation(): void
    {
        if (is_string($this->input('reason'))) {
            $this->merge(['reason' => trim($this->input('reason'))]);
        }
    }

    /** @return array<string, array<string>> */
    public function rules(): array
    {
        return [
            'confirmation' => ['required', 'in:REOPEN PERIOD'],
            'reason' => ['required', 'string', 'min:5', 'max:1000'],
        ];
    }

    /** @return array<string, string> */
    public function messages(): array
    {
        return [
            'confirmation.required' => 'Confirm reopening the accounting period.',
            'confirmation.in' => 'Confirm reopening the accounting period.',
            'reason.required' => 'Enter a reason for reopening this period.',
            'reason.string' => 'Enter a reason for reopening this period.',
            'reason.min' => 'The reopening reason must contain at least 5 characters.',
            'reason.max' => 'The reopening reason must not exceed 1000 characters.',
        ];
    }
}
