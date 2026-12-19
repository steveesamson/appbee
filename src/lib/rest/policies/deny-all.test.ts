import { it, expect, describe, vi } from 'vitest';
import denyAll from './deny-all.js';
import type { Params, Request, Response  } from '$lib/types.js';
import { StatusCodes } from 'http-status-codes';

const json = vi.fn();
const status = vi.fn();

const mockRes = () => {
    const res = {} as Response;
    res.status = (stat: number) => {
        status(stat);
        return res;
    }
    res.json = (data: Params) => {
        json(data);
        return res;
    }
    return res;
};

describe('deny-all.js', () => {
    it('should answer 403 Forbidden', () => {
        denyAll({ url: '/some-path' } as Request, mockRes())
        expect(status).toBeCalled();
        expect(json).toBeCalled();
        expect(status).toHaveBeenCalledWith(StatusCodes.FORBIDDEN);
        expect(json).toHaveBeenCalledWith({ error: "Forbidden" });
    })
})