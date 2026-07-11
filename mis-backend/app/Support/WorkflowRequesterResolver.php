<?php

namespace App\Support;

use App\Models\Employee;
use App\Models\Project;
use App\Models\User;
use Illuminate\Validation\ValidationException;
use Illuminate\Support\Str;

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

    public static function resolveRequesterEmployeeIdOrCreate(
        ?User $user,
        ?int $existingEmployeeId = null,
        ?int $fallbackEmployeeId = null,
        ?int $projectId = null,
    ): int {
        if ($existingEmployeeId !== null && $existingEmployeeId > 0) {
            $existingEmployee = Employee::withTrashed()->find($existingEmployeeId);
            if ($existingEmployee) {
                if ($existingEmployee->trashed()) {
                    $existingEmployee->restore();
                }
                self::attachEmployeeToProject($existingEmployee, $projectId);

                return (int) $existingEmployee->id;
            }
        }

        $employee = self::findActiveEmployeeForUser($user, $fallbackEmployeeId);
        if (! $employee) {
            $employee = self::createEmployeeForUser($user);
        }

        self::attachEmployeeToProject($employee, $projectId);

        return (int) $employee->id;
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

    private static function createEmployeeForUser(?User $user): Employee
    {
        if (! $user instanceof User) {
            throw ValidationException::withMessages([
                'requested_by_employee_id' => [
                    'A signed-in user is required before creating workflow requests.',
                ],
            ]);
        }

        $email = trim((string) ($user->email ?? ''));
        if ($email === '') {
            throw ValidationException::withMessages([
                'requested_by_employee_id' => [
                    'The signed-in user must have an email address before creating workflow requests.',
                ],
            ]);
        }

        $existing = Employee::withTrashed()->where('email', $email)->first();
        if ($existing) {
            if ($existing->trashed()) {
                $existing->restore();
            }

            return $existing;
        }

        $name = trim((string) ($user->full_name ?: $user->name ?: Str::before($email, '@')));
        $parts = preg_split('/\s+/', $name, 2) ?: [];
        $firstName = trim((string) ($parts[0] ?? 'Project'));
        $lastName = trim((string) ($parts[1] ?? 'Manager'));

        return Employee::query()->create([
            'uuid' => (string) Str::uuid(),
            'first_name' => $firstName !== '' ? $firstName : 'Project',
            'last_name' => $lastName !== '' ? $lastName : 'Manager',
            'job_title' => $user->hasRole('ProjectManager') ? 'Project Manager' : 'Workflow User',
            'salary_type' => 'monthly',
            'base_salary' => 0,
            'salary_currency_code' => 'USD',
            'email' => $email,
            'phone' => $user->phone,
            'status' => 'active',
            'hire_date' => now()->toDateString(),
        ]);
    }

    private static function attachEmployeeToProject(Employee $employee, ?int $projectId): void
    {
        if ($projectId === null || $projectId <= 0) {
            return;
        }

        if (! Project::query()->whereKey($projectId)->exists()) {
            return;
        }

        $employee->projects()->syncWithoutDetaching([$projectId]);
    }
}
