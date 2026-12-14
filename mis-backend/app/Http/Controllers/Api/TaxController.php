<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Http\Requests\AssessProfitTaxRequest;
use App\Http\Requests\StoreTaxRemittanceRequest;
use App\Http\Requests\UpdateTaxSettingsRequest;
use App\Services\TaxManagementService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class TaxController extends Controller
{
    public function __construct(private readonly TaxManagementService $taxes) {}

    public function index(Request $request): JsonResponse
    {
        $data = $request->validate([
            'from' => ['required', 'date_format:Y-m-d'],
            'to' => ['required', 'date_format:Y-m-d', 'after_or_equal:from'],
            'project_id' => ['nullable', 'integer', 'exists:projects,id'],
        ]);

        return response()->json(['data' => $this->taxes->report(
            $data['from'], $data['to'], isset($data['project_id']) ? (int) $data['project_id'] : null
        )]);
    }

    public function exchangeRate(Request $request): JsonResponse
    {
        $data = $request->validate(['date' => ['required', 'date_format:Y-m-d']]);

        return response()->json(['data' => [
            'date' => $data['date'], 'currency' => 'USD', 'rate' => $this->taxes->usdToAfnRate($data['date']),
        ]]);
    }

    public function missingSaleBrt(Request $request): JsonResponse
    {
        $data = $request->validate([
            'from' => ['required', 'date_format:Y-m-d'],
            'to' => ['required', 'date_format:Y-m-d', 'after_or_equal:from'],
            'project_id' => ['nullable', 'integer', 'exists:projects,id'],
        ]);

        return response()->json(['data' => $this->taxes->missingSaleBrt(
            $data['from'], $data['to'], isset($data['project_id']) ? (int) $data['project_id'] : null
        )]);
    }

    public function assessMissingSaleBrt(Request $request): JsonResponse
    {
        $data = $request->validate([
            'sale_id' => ['required', 'integer', 'exists:apartment_sales,id'],
            'confirmation' => ['required', 'in:ASSESS MISSED BRT'],
        ]);
        $assessment = $this->taxes->assessMissingSaleBrt((int) $data['sale_id'], (int) $request->user()->id);

        return response()->json(['message' => 'Missed BRT assessment posted.', 'data' => $assessment], 201);
    }

    public function updateSettings(UpdateTaxSettingsRequest $request): JsonResponse
    {
        $data = $request->validated();
        $settings = $this->taxes->saveSettings(
            $data['rules'], $data['effective_from'], (bool) $data['is_active'], (int) $request->user()->id
        );

        return response()->json(['message' => 'Tax rules saved.', 'data' => $settings]);
    }

    public function assessProfitTax(AssessProfitTaxRequest $request): JsonResponse
    {
        $data = $request->validated();
        $assessment = $this->taxes->assessProfitTax(
            (int) $data['fiscal_year'],
            (float) ($data['opening_loss_carryforward_usd'] ?? $data['opening_loss_carryforward_afn'] ?? 0),
            (int) $request->user()->id,
            isset($data['opening_loss_carryforward_usd']) ? 'USD' : 'AFN'
        );

        return response()->json(['message' => 'Profit tax assessment finalized.', 'data' => $assessment]);
    }

    public function remit(StoreTaxRemittanceRequest $request): JsonResponse
    {
        $remittance = $this->taxes->remit($request->validated(), (int) $request->user()->id);

        return response()->json(['message' => 'Tax remittance posted.', 'data' => $remittance], 201);
    }
}
