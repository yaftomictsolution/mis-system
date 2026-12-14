<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Services\SystemDataResetService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Hash;
use RuntimeException;
use Throwable;

class SystemDataResetController extends Controller
{
    public function __construct(private readonly SystemDataResetService $resetService) {}

    public function state(): JsonResponse
    {
        return $this->noStoreResponse(['data' => $this->resetService->state()]);
    }

    public function status(Request $request, string $runId): JsonResponse
    {
        $statusToken = (string) ($request->header('X-Reset-Status-Token') ?: $request->query('token', ''));
        if (strlen($statusToken) < 40 || strlen($statusToken) > 160) {
            return $this->noStoreResponse(['message' => 'Reset status token is required.'], 422);
        }

        try {
            return $this->noStoreResponse([
                'data' => $this->resetService->status($runId, $statusToken),
            ]);
        } catch (RuntimeException $exception) {
            return $this->noStoreResponse(['message' => $exception->getMessage()], 404);
        }
    }

    public function preview(Request $request): JsonResponse
    {
        $this->authorizeReset($request);

        return $this->noStoreResponse(['data' => $this->resetService->preview()]);
    }

    public function prepare(Request $request): JsonResponse
    {
        $this->authorizeReset($request);

        $validated = $request->validate([
            'current_password' => ['required', 'string', 'max:255'],
            'confirmation' => ['required', 'string', 'in:'.SystemDataResetService::CONFIRMATION_TEXT],
        ]);

        if (! Hash::check((string) $validated['current_password'], (string) $request->user()?->password)) {
            return $this->noStoreResponse([
                'message' => 'The current password is incorrect.',
                'errors' => ['current_password' => ['The current password is incorrect.']],
            ], 422);
        }

        try {
            return $this->noStoreResponse([
                'message' => 'Reset confirmation accepted.',
                'data' => $this->resetService->prepare((int) $request->user()->id),
            ]);
        } catch (RuntimeException $exception) {
            return $this->noStoreResponse(['message' => $exception->getMessage()], 409);
        }
    }

    public function execute(Request $request, string $runId): JsonResponse
    {
        $this->authorizeReset($request);

        $validated = $request->validate([
            'status_token' => ['required', 'string', 'min:40', 'max:160'],
        ]);

        try {
            $result = $this->resetService->execute(
                $runId,
                (string) $validated['status_token'],
                (int) $request->user()->id
            );

            return $this->noStoreResponse([
                'message' => 'Full system reset completed.',
                'data' => $result,
            ])->withHeaders([
                'Clear-Site-Data' => '"cache", "cookies", "storage"',
            ]);
        } catch (RuntimeException $exception) {
            return $this->noStoreResponse(['message' => $exception->getMessage()], 409);
        } catch (Throwable $exception) {
            report($exception);

            return $this->noStoreResponse([
                'message' => 'The reset stopped because an unexpected server error occurred.',
            ], 500);
        }
    }

    private function authorizeReset(Request $request): void
    {
        abort_unless($request->user()?->can('system.data_reset'), 403, 'You do not have permission to reset system data.');
    }

    private function noStoreResponse(array $payload, int $status = 200): JsonResponse
    {
        return response()->json($payload, $status)->withHeaders([
            'Cache-Control' => 'no-store, no-cache, must-revalidate, max-age=0',
            'Pragma' => 'no-cache',
            'Expires' => '0',
        ]);
    }
}
