package runner

import (
	"context"
	"slices"
)

type JobRunner interface {
	JobType() string
	Run(ctx context.Context, input map[string]any) (map[string]any, error)
}

type Registry struct {
	byType map[string]JobRunner
}

func NewRegistry(runners ...JobRunner) *Registry {
	r := &Registry{byType: make(map[string]JobRunner, len(runners))}
	for _, jr := range runners {
		r.byType[jr.JobType()] = jr
	}
	return r
}

func (r *Registry) Get(jobType string) (JobRunner, bool) {
	if r == nil {
		return nil, false
	}
	jr, ok := r.byType[jobType]
	return jr, ok
}

func (r *Registry) Types() []string {
	if r == nil {
		return nil
	}
	out := make([]string, 0, len(r.byType))
	for name := range r.byType {
		out = append(out, name)
	}
	slices.Sort(out)
	return out
}
