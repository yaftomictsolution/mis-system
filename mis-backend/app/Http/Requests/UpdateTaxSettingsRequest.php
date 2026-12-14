<?php

namespace App\Http\Requests;

use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Validator;

class UpdateTaxSettingsRequest extends FormRequest
{
    public function authorize(): bool
    {
        return (bool) $this->user()?->can('accounting.manage');
    }

    public function rules(): array
    {
        return [
            'effective_from' => ['required', 'date_format:Y-m-d'],
            'is_active' => ['required', 'boolean'],
            'activation_confirmation' => ['nullable', 'string', 'in:CONFIRM TAX RULES'],
            'rules' => ['required', 'array'],
            'rules.fiscal_calendar.start_month' => ['required', 'integer', 'between:1,12'],
            'rules.fiscal_calendar.start_day' => ['required', 'integer', 'between:1,31'],
            'rules.brt.rate_percent' => ['required', 'numeric', 'between:0,100'],
            'rules.purchase_withholding.annual_threshold_afn' => ['required', 'numeric', 'gt:0'],
            'rules.purchase_withholding.licensed_rate_percent' => ['required', 'numeric', 'between:0,100'],
            'rules.purchase_withholding.unlicensed_rate_percent' => ['required', 'numeric', 'between:0,100'],
            'rules.rental_withholding.exempt_through_afn' => ['required', 'numeric', 'gte:0'],
            'rules.rental_withholding.middle_from_afn' => ['required', 'numeric', 'gt:0'],
            'rules.rental_withholding.middle_limit_afn' => ['required', 'numeric', 'gt:0'],
            'rules.rental_withholding.middle_rate_percent' => ['required', 'numeric', 'between:0,100'],
            'rules.rental_withholding.upper_threshold_afn' => ['required', 'numeric', 'gt:0'],
            'rules.rental_withholding.upper_fixed_afn' => ['required', 'numeric', 'gte:0'],
            'rules.rental_withholding.upper_rate_percent' => ['required', 'numeric', 'between:0,100'],
            'rules.salary_withholding.exempt_through_afn' => ['required', 'numeric', 'gte:0'],
            'rules.salary_withholding.second_limit_afn' => ['required', 'numeric', 'gt:0'],
            'rules.salary_withholding.second_rate_percent' => ['required', 'numeric', 'between:0,100'],
            'rules.salary_withholding.third_limit_afn' => ['required', 'numeric', 'gt:0'],
            'rules.salary_withholding.third_fixed_afn' => ['required', 'numeric', 'gte:0'],
            'rules.salary_withholding.third_rate_percent' => ['required', 'numeric', 'between:0,100'],
            'rules.salary_withholding.top_fixed_afn' => ['required', 'numeric', 'gte:0'],
            'rules.salary_withholding.top_rate_percent' => ['required', 'numeric', 'between:0,100'],
            'rules.profit_tax.rate_percent' => ['required', 'numeric', 'between:0,100'],
        ];
    }

    public function after(): array
    {
        return [function (Validator $validator): void {
            $rules = $this->input('rules', []);
            if (($rules['rental_withholding']['middle_limit_afn'] ?? 0) > 0
                && ($rules['rental_withholding']['upper_threshold_afn'] ?? 0) < ($rules['rental_withholding']['middle_limit_afn'] ?? 0)) {
                $validator->errors()->add('rules.rental_withholding.upper_threshold_afn', 'The upper rental band must begin at or after the middle band limit.');
            }
            if (($rules['rental_withholding']['middle_from_afn'] ?? 0) <= ($rules['rental_withholding']['exempt_through_afn'] ?? 0)
                || ($rules['rental_withholding']['middle_limit_afn'] ?? 0) < ($rules['rental_withholding']['middle_from_afn'] ?? 0)) {
                $validator->errors()->add('rules.rental_withholding.middle_from_afn', 'The taxable rental band must start above the exempt band and not exceed its upper limit.');
            }
            if (($rules['salary_withholding']['second_limit_afn'] ?? 0) <= ($rules['salary_withholding']['exempt_through_afn'] ?? 0)
                || ($rules['salary_withholding']['third_limit_afn'] ?? 0) <= ($rules['salary_withholding']['second_limit_afn'] ?? 0)) {
                $validator->errors()->add('rules.salary_withholding', 'Salary tax limits must increase from the exempt band through the top band.');
            }
            if ($this->boolean('is_active') && $this->date('effective_from')?->isFuture()) {
                $validator->errors()->add('effective_from', 'Tax rules cannot be activated before their effective date.');
            }
            if ($this->boolean('is_active') && $this->input('activation_confirmation') !== 'CONFIRM TAX RULES') {
                $validator->errors()->add('activation_confirmation', 'Type CONFIRM TAX RULES to activate tax calculations.');
            }
        }];
    }
}
