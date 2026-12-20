import { describe, expect, it } from 'vitest';
import type { AppModel, GetContext } from '$lib/types.js';
import { v } from '$lib/common/valibot.js';
import { guardRead, MAX_READ_LIMIT, MAX_SEARCH_LENGTH } from './read-guard.js';

const model = {
	schema: v.object({ name: v.string(), age: v.number(), password: v.string() }),
	insertKey: 'id',
	uniqueKeys: ['email'],
	excludes: ['password']
} as unknown as AppModel;

const read = (context: Partial<GetContext>, on: AppModel = model) =>
	guardRead(on, { query: {}, params: {}, ...context } as GetContext);

describe('read-guard.js', () => {
	describe('filters', () => {
		it('allows schema fields, unique keys and the insert key, with any supported operator', () => {
			const { options, error } = read({
				query: { name: 'Ann', 'age >=': 18, email: 'a@x.com', 'id ~': [1, 2] },
				params: { 'age <': 65 }
			});
			expect(error).toBeUndefined();
			expect(options!.query).toEqual({
				name: 'Ann',
				'age >=': 18,
				email: 'a@x.com',
				'id ~': [1, 2],
				'age <': 65
			});
		});

		it('ignores undefined values', () => {
			expect(read({ query: { name: undefined, unknown: undefined } }).error).toBeUndefined();
		});

		it('refuses an unsupported operator', () => {
			expect(read({ query: { 'age =>': 1 } }).error).toBe("Unsupported operator on 'age'.");
		});

		it('refuses fields outside the schema and excluded fields', () => {
			expect(read({ query: { role: 'admin' } }).error).toBe("Filtering on 'role' is not allowed.");
			expect(read({ params: { password: 'x' } }).error).toBe(
				"Filtering on 'password' is not allowed."
			);
		});

		it('allows any field but excluded ones when the model has no schema', () => {
			const loose = { excludes: ['password'] } as unknown as AppModel;
			expect(read({ query: { role: 'admin' } }, loose).error).toBeUndefined();
			expect(read({ query: { password: 'x' } }, loose).error).toBe(
				"Filtering on 'password' is not allowed."
			);
		});

		it('refuses object values, which carry operator injection', () => {
			expect(read({ query: { name: { $ne: '' } } }).error).toBe("Invalid value for 'name'.");
			expect(read({ query: { 'name ~': [{ $gt: '' }] } }).error).toBe("Invalid value for 'name'.");
			expect(read({ query: { 'name ~': [['a']] } }).error).toBe("Invalid value for 'name'.");
		});

		it('accepts class instances such as dates', () => {
			expect(read({ query: { age: new Date(0) } }).error).toBeUndefined();
		});
	});

	describe('sorting', () => {
		it('allows sorting on allowed fields in either direction', () => {
			const { options } = read({ orderBy: 'age', orderDirection: 'DESC' as 'desc' });
			expect(options).toMatchObject({ orderBy: 'age', orderDirection: 'DESC' });
		});

		it('refuses sorting on excluded, unknown or non-string fields', () => {
			expect(read({ orderBy: 'password' }).error).toBe("Sorting on 'password' is not allowed.");
			expect(read({ orderBy: 'role' }).error).toBe("Sorting on 'role' is not allowed.");
			expect(read({ orderBy: 5 as unknown as string }).error).toBe(
				"Sorting on '5' is not allowed."
			);
		});

		it('refuses an unknown direction', () => {
			expect(read({ orderDirection: 'up' as 'asc' }).error).toBe(
				"orderDirection must be 'asc' or 'desc'."
			);
		});
	});

	describe('paging, search and includes', () => {
		it(`caps limit at ${MAX_READ_LIMIT}, and uses the cap for 0 or no limit`, () => {
			expect(read({ limit: 50, offset: '10' as unknown as number }).options).toMatchObject({
				limit: 50,
				offset: 10
			});
			expect(read({ limit: 5000 }).options!.limit).toBe(MAX_READ_LIMIT);
			expect(read({ limit: 0 }).options!.limit).toBe(MAX_READ_LIMIT);
			expect(read({}).options).toMatchObject({ limit: MAX_READ_LIMIT, offset: undefined });
		});

		it('refuses negative or fractional paging', () => {
			const message = 'limit and offset must be non-negative integers.';
			expect(read({ limit: -1 }).error).toBe(message);
			expect(read({ offset: 1.5 }).error).toBe(message);
		});

		it(`refuses a search that is not a string of at most ${MAX_SEARCH_LENGTH} characters`, () => {
			const message = `search must be a string of at most ${MAX_SEARCH_LENGTH} characters.`;
			expect(read({ search: 'x'.repeat(MAX_SEARCH_LENGTH + 1) }).error).toBe(message);
			expect(read({ search: 5 as unknown as string }).error).toBe(message);
			expect(read({ search: '' }).options!.search).toBeUndefined();
		});

		it('accepts includes as a string or 1, nothing else', () => {
			expect(read({ includes: 'name,age' }).options!.includes).toBe('name,age');
			expect(read({ includes: 1 as unknown as string }).options!.includes).toBe(1);
			expect(read({ includes: ['name'] as unknown as string }).error).toBe(
				'includes must be a string.'
			);
		});
	});
});
