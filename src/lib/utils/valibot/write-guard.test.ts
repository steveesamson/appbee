import { describe, expect, it } from 'vitest';
import { ObjectId } from 'mongodb';
import { guardWriteFilter } from './write-guard.js';

describe('guardWriteFilter', () => {
	it('accepts equality and list conditions, optionally narrowed by others', () => {
		expect(guardWriteFilter({ id: 3 })).toBeUndefined();
		expect(guardWriteFilter({ id: [3, 4] })).toBeUndefined();
		expect(guardWriteFilter({ status: 'draft', 'age>': 30 })).toBeUndefined();
		expect(guardWriteFilter({ owner: 1, 'id~': [5] })).toBeUndefined();
	});

	it('refuses filters made only of ranges or negations', () => {
		for (const q of [
			{ 'id!=': 1 },
			{ 'id~': [1] },
			{ 'age>': 0 },
			{ 'id<>': 2, 'age<': 9 },
			{ id: [] },
			{}
		]) {
			expect(guardWriteFilter(q), JSON.stringify(q)).toMatch(/equality condition/);
		}
	});

	it('refuses object values that would act as database operators', () => {
		expect(guardWriteFilter({ email: { $ne: 'x' } })).toMatch(/Invalid filter value for 'email'/);
		expect(guardWriteFilter({ id: [{ $gt: 0 }] })).toMatch(/Invalid filter value/);
	});
	it('accepts ObjectId and Date values, which schemas produce for ids and dates', () => {
		const id = new ObjectId();
		expect(guardWriteFilter({ id })).toBeUndefined();
		expect(guardWriteFilter({ id: [id, new ObjectId()] })).toBeUndefined();
		expect(guardWriteFilter({ createdAt: new Date() })).toBeUndefined();
		expect(guardWriteFilter({ id: Object.create(null) })).toMatch(/Invalid filter value/);
	});
});
