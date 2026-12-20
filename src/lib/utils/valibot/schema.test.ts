import { describe, expect, it, vi } from 'vitest';
import type { Request, Response } from '$lib/types.js';
import { v } from '$lib/common/valibot.js';
import { useSchema } from './schema.js';

const base = v.object({
	id: v.string(),
	name: v.string(),
	// Query strings arrive as text; the schema turns "30" into 30.
	age: v.pipe(v.union([v.number(), v.string()]), v.transform(Number), v.number())
});
const { readSchema, createSchema, updateSchema, deleteSchema, sanitizeRead } = useSchema(base);

describe('schema.js useSchema', () => {
	it('lets create leave out the id', () => {
		expect(v.safeParse(createSchema, { data: { name: 'Ann', age: 30 } }).success).toBe(true);
		expect(v.safeParse(createSchema, { data: { age: 30 } }).success).toBe(false);
	});

	it('requires params or query for update and delete', () => {
		expect(v.safeParse(updateSchema, { data: { name: 'B' }, query: { id: '1' } }).success).toBe(
			true
		);
		expect(v.safeParse(updateSchema, { data: { name: 'B' }, query: {} }).success).toBe(false);
		expect(v.safeParse(deleteSchema, { params: { id: '1' }, query: {} }).success).toBe(true);
		expect(v.safeParse(deleteSchema, { query: {} }).success).toBe(false);
	});

	it('only sorts on schema fields', () => {
		expect(v.safeParse(readSchema, { query: {}, params: {}, orderBy: 'age' }).success).toBe(true);
		expect(v.safeParse(readSchema, { query: {}, params: {}, orderBy: 'secret' }).success).toBe(
			false
		);
	});

	describe('sanitizeRead', () => {
		it('converts query and route parameters with the field schemas', () => {
			const req = {
				context: { query: { age: '30', other: 'kept' }, params: { age: '40' }, limit: 5 }
			} as unknown as Request;
			const next = vi.fn();
			sanitizeRead(req, {} as Response, next);
			expect(req.context).toEqual({
				query: { age: 30, other: 'kept' },
				params: { age: 40 },
				limit: 5
			});
			expect(next).toHaveBeenCalledOnce();
		});

		it('leaves values the schema rejects for the read guard to refuse', () => {
			const req = {
				context: { query: { age: 'old' }, params: { name: 7 } }
			} as unknown as Request;
			sanitizeRead(req, {} as Response, vi.fn());
			expect(req.context).toEqual({ query: { age: 'old' }, params: { name: 7 } });
		});
	});
});
