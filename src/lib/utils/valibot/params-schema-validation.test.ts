import { describe, it, expect, vi } from 'vitest';
import { validateParams } from './params-schema-validation.js';
import { v } from '$lib/common/valibot.js';
import type { Request, Response } from '$lib/types.js';
import type { ModelSchema } from './schema.js';

const capture = () => {
	const out: { status?: number; body?: unknown } = {};
	const res = {
		status(code: number) {
			out.status = code;
			return res;
		},
		json(body: unknown) {
			out.body = body;
			return res;
		}
	} as unknown as Response;
	return { res, out };
};

const run = (schema: unknown, context: Record<string, unknown>) => {
	const req = { context } as unknown as Request;
	const next = vi.fn();
	const { res, out } = capture();
	validateParams(schema as ModelSchema)(req, res, next);
	return { req, next, out };
};

describe('validateParams (exported as `schema`)', () => {
	const idSchema = v.object({ id: v.pipe(v.string(), v.digits(), v.transform(Number)) });

	it('passes a valid context on, replaced by the parsed output', () => {
		const { req, next, out } = run(idSchema, { id: '42' });
		expect(next).toHaveBeenCalledOnce();
		expect(req.context).toEqual({ id: 42 });
		expect(out.status).toBeUndefined();
	});

	it('validates a field written with an operator, and keeps the operator', () => {
		const schema = v.object({ age: v.pipe(v.string(), v.transform(Number)) });
		const { req, next } = run(schema, { 'age >': '18' });
		expect(next).toHaveBeenCalledOnce();
		expect(req.context).toEqual({ 'age >': 18 });
	});

	it('drops context fields the schema does not declare', () => {
		const { req } = run(idSchema, { id: '1', role: 'admin' });
		expect(req.context).toEqual({ id: 1 });
	});

	it('answers 400 naming each invalid field, and stops the request', () => {
		const schema = v.object({
			id: v.pipe(v.string(), v.digits('id must be digits')),
			name: v.string()
		});
		const { next, out } = run(schema, { id: 'abc' });
		expect(next).not.toHaveBeenCalled();
		expect(out.status).toBe(400);
		expect((out.body as { error: string }).error).toMatch(/^id: id must be digits; name: .+/);
	});

	it('reports a whole-context failure too', () => {
		const schema = v.pipe(
			v.object({ a: v.optional(v.string()) }),
			v.check((input) => !!input.a, 'a is required')
		);
		const { next, out } = run(schema, {});
		expect(next).not.toHaveBeenCalled();
		expect(out).toEqual({ status: 400, body: { error: 'a is required' } });
	});

	it('keeps the tenant, which the schema does not declare', () => {
		const schema = v.object({ a: v.optional(v.string()) });
		const { req, next } = run(schema, { a: 'x', tenant: 'acme' });
		expect(next).toHaveBeenCalled();
		expect(req.context).toEqual({ a: 'x', tenant: 'acme' });
	});
	it('adds no tenant when the request has none', () => {
		const schema = v.object({ a: v.optional(v.string()) });
		const { req } = run(schema, { a: 'x' });
		expect(req.context).toEqual({ a: 'x' });
	});
});
