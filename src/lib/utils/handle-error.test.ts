import { expect, describe, it, vi } from 'vitest';
import handleError, { errorMessage, errorStatus } from "./handle-error.js";



describe('handle-error.js', () => {


    describe('handleError', async () => {
        it('should be defined', async () => {
            expect(handleError).toBeDefined();
            expect(handleError).toBeTypeOf('function');
        })
        it('should return toString() value', async () => {

            const error = {
                toString: vi.fn(() => 'error.tostring')
            } as unknown;

            const resp = handleError(error);
            expect(resp).toEqual({ error: 'error.tostring' });
            expect(resp.error).toBe('error.tostring');
        })

    })

    describe('errorMessage', async () => {
        it('should be defined', async () => {
            expect(errorMessage).toBeDefined();
            expect(errorMessage).toBeTypeOf('function');
        })
        it('should return toString() value', async () => {

            const error = {
                toString: vi.fn(() => 'error.tostring')
            } as unknown;

            const resp = errorMessage(error);
            expect(resp).toBe('error.tostring');
        })

    })


    describe('errorStatus', () => {
        it('maps duplicate keys to 409', () => {
            expect(errorStatus({ code: '23505' })).toBe(409);
            expect(errorStatus({ code: 'ER_DUP_ENTRY', errno: 1062 })).toBe(409);
            expect(errorStatus({ code: 11000 })).toBe(409);
            expect(errorStatus(Object.assign(new Error('UNIQUE constraint failed: users.email'), { code: 'SQLITE_CONSTRAINT' }))).toBe(409);
        })
        it('maps other integrity violations to 400', () => {
            expect(errorStatus({ code: '23503' })).toBe(400);
            expect(errorStatus({ code: 'ER_BAD_NULL_ERROR' })).toBe(400);
        })
        it('keeps an explicit status and ignores everything else', () => {
            expect(errorStatus({ status: 422 })).toBe(422);
            expect(errorStatus({ status: 200 })).toBeUndefined();
            expect(errorStatus(new Error('connection lost'))).toBeUndefined();
            expect(errorStatus(null)).toBeUndefined();
        })
        it('handleError adds the status only when known, and copes with null', () => {
            expect(handleError({ code: '23505', toString: () => 'dup' })).toEqual({ error: 'dup', status: 409 });
            expect(handleError(new Error('boom'))).toEqual({ error: 'boom' });
            expect(handleError(null)).toEqual({ error: 'Unknown error' });
        })
    })
})
