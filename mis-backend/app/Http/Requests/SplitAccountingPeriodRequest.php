<?php

namespace App\Http\Requests;

use Illuminate\Foundation\Http\FormRequest;

class SplitAccountingPeriodRequest extends FormRequest
{
    /**
     * Determine if the user is authorized to make this request.
     */
    public function authorize(): bool
    {
        return $this->user() && ($this->user()->hasRole('Admin') || $this->user()->can('accounting.close'));
    }

    /**
     * Get the validation rules that apply to the request.
     *
     * @return array<string, ValidationRule|array<mixed>|string>
     */
    public function rules(): array
    {
        return [
            'request_uuid' => ['required', 'uuid'],
            'confirmation' => ['required', 'in:SPLIT PERIOD'],
            'end_date' => ['required', 'date_format:Y-m-d', 'before_or_equal:today'],
            'reason' => ['required', 'string', 'min:5', 'max:1000'],
        ];
    }

    protected function prepareForValidation(): void
    {
        if (is_string($this->input('reason'))) {
            $this->merge(['reason' => trim($this->input('reason'))]);
        }
    }

    /** @return array<string, string> */
    public function messages(): array
    {
        return [
            'end_date.before_or_equal' => 'The shortened period must end today or earlier.',
            'reason.required' => 'Enter a reason for changing the accounting calendar.',
            'reason.min' => 'The calendar change reason must contain at least 5 characters.',
            'reason.max' => 'The calendar change reason must not exceed 1000 characters.',
        ];
    }
}
