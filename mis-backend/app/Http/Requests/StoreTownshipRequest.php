<?php

namespace App\Http\Requests;

use App\Models\Project;
use App\Models\Township;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Rule;

class StoreTownshipRequest extends FormRequest
{
    public function authorize(): bool
    {
        return true;
    }

    protected function prepareForValidation(): void
    {
        $projectUuid = trim((string) $this->input('project_uuid', ''));
        $projectId = (int) ($this->input('project_id') ?? 0);

        if ($projectUuid !== '' && ($projectId <= 0 || ! Project::withTrashed()->where('id', $projectId)->exists())) {
            $resolvedProjectId = Project::withTrashed()->where('uuid', $projectUuid)->value('id');
            if ($resolvedProjectId) {
                $this->merge([
                    'project_id' => (int) $resolvedProjectId,
                ]);
            }
        }
    }

    public function rules(): array
    {
        $routeUuid = (string) ($this->route('uuid') ?: $this->input('uuid') ?: '');
        $existing = $routeUuid !== ''
            ? Township::withTrashed()->where('uuid', $routeUuid)->first()
            : null;
        $projectId = (int) ($this->input('project_id') ?? 0);

        return [
            'uuid' => ['nullable', 'uuid'],
            'project_uuid' => ['nullable', 'uuid'],
            'project_id' => ['required', 'integer', 'min:1', Rule::exists('projects', 'id')],
            'code' => [
                'required',
                'string',
                'max:100',
                Rule::unique('townships', 'code')
                    ->where(fn ($query) => $query->where('project_id', $projectId))
                    ->ignore($existing?->id),
            ],
            'name' => ['required', 'string', 'max:255'],
            'location' => ['nullable', 'string', 'max:255'],
            'status' => ['nullable', Rule::in(['active', 'inactive'])],
            'notes' => ['nullable', 'string'],
        ];
    }
}
