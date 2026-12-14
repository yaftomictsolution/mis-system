<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Services\AccountingClientReportsService;
use Illuminate\Http\Request;

class AccountingClientReportsController extends Controller
{
    public function __invoke(Request $request, AccountingClientReportsService $reports)
    {
        $data = $request->validate(['from' => ['required', 'date_format:Y-m-d'], 'to' => ['required', 'date_format:Y-m-d', 'after_or_equal:from'],
            'project_id' => ['nullable', 'integer', 'exists:projects,id'], 'township_id' => ['nullable', 'integer', 'exists:townships,id'],
            'phase' => ['nullable', 'string', 'max:80'], 'block_name' => ['nullable', 'string', 'max:80'], 'building' => ['nullable', 'string', 'max:80']]);
        $scope = array_diff_key($data, array_flip(['from', 'to']));

        return response()->json(['data' => $reports->report($data['from'], $data['to'], $scope)])->header('Cache-Control', 'private, no-store');
    }
}
