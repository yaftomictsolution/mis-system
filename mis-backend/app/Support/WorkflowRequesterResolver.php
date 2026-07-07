<?php

namespace App\Support;

use App\Models\Employee;
use App\Models\User;
use Illuminate\Validation\ValidationException;

final class WorkflowRequesterResolver
{
    public static function resolveRequesterEmployeeIdOrFail(
        ?User $user,
        ?int $existingEmployeeId = null,
        ?int $fallbackEmployeeId = null,
    ): int {
        if ($existingEmployeeId !== null && $existingEmployeeId > 0) {
            $existingEmployee = Employee::withTrashed()->find($existingEmployeeId);
            if ($existingEmployee) {
                return (int) $existingEmployee->id;
            }
        }

        $employee = self::findActiveEmployeeForUser($user, $fallbackEmployeeId);
        if ($employee) {
            return (int) $employee->id;
        }

        throw ValidationException::withMessages([
            'requested_by_employee_id' => [
                'The signed-in user is not linked to an active employee record. Match the user email to an employee before creating workflow requests.',
            ],
        ]);
    }

    public static function authUserEmployeePayload(?User $user): array
    {
        $employee = self::findActiveEmployeeForUser($user);
        $employeeName = $employee
            ? trim(implode(' ', array_filter([$employee->first_name, $employee->last_name])))
            : null;

        return [
            'employee_id' => $employee?->id,
            'employee_uuid' => $employee?->uuid,
            'employee_name' => $employeeName !== '' ? $employeeName : null,
        ];
    }

    private static function findActiveEmployeeForUser(?User $user, ?int $fallbackEmployeeId = null): ?Employee
    {
        if ($user instanceof User) {
            $email = trim((string) ($user->email ?? ''));
            if ($email !== '') {
                $employeeByEmail = Employee::query()->where('email', $email)->first();
                if ($employeeByEmail) {
                    return $employeeByEmail;
                }
            }

            $userId = (int) ($user->id ?? 0);
            if ($userId > 0) {
                $employeeByMatchingId = Employee::query()->find($userId);
                if ($employeeByMatchingId) {
                    return $employeeByMatchingId;
                }
            }
        }

        if ($fallbackEmployeeId !== null && $fallbackEmployeeId > 0) {
            return Employee::query()->find($fallbackEmployeeId);
        }

        return null;
    }
}
