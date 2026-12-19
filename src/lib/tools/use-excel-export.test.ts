import { expect, describe, it, beforeAll, vi } from 'vitest';
import type { Request, Response } from "$lib/types.js";
import { appState } from '$lib/tools/app-state.js';
import { useExcelExport } from "./use-excel-export.js";
import { fixture } from '@testapp/index.js';


describe('use-excell-export.js', () => {
    beforeAll(() => {
        appState({ env: fixture({ APP_NAME: "test-app-name" }) })
    })
    describe('useExcelExport', async () => {
        it('should be defined', async () => {
            expect(useExcelExport).toBeDefined();
            expect(useExcelExport).toBeTypeOf('function');
        })
        it('should download excel file', async () => {

            const res = {
                json: () => {
                },
                setHeader: vi.fn(),
                end: vi.fn(),
                status: () => {
                    return res;
                }
            } as unknown as Response;

            const req = {
                context: {
                    data: {
                        storeName: 'test-store',
                        content: `<table>
                    <tr>
                    <td>Steve S. Samson</td>
                    </tr>
                    </table>` }
                }
            } as unknown as Request;


            useExcelExport()(req, res);
            expect(res.setHeader).toHaveBeenCalledWith('Content-Disposition', expect.stringMatching(/^attachment; filename=".*test-store\.xls"$/));
            expect(res.setHeader).toHaveBeenCalledWith('X-Content-Type-Options', 'nosniff');
            expect(res.end).toHaveBeenCalledTimes(1);

        })

    })
    describe('hardening', () => {
        const fakeRes = () => {
            const out: { status?: number; headers: Record<string, string>; body?: unknown } = { headers: {} };
            const res = {
                status: (n: number) => { out.status = n; return res; },
                json: (b: unknown) => { out.body = b; return res; },
                setHeader: (k: string, v: string) => { out.headers[k] = v; },
                end: vi.fn(),
            };
            return { res: res as unknown as Response, out };
        };

        it('reduces the file name to safe characters', () => {
            const { res, out } = fakeRes();
            useExcelExport()({ context: { data: { storeName: 'a"; b\r\nSet-Cookie: x=1/../c', content: 'x' } } } as unknown as Request, res);
            const disposition = out.headers['Content-Disposition'];
            expect(disposition).toMatch(/^attachment; filename="[A-Za-z0-9._-]+\.xls"$/);
            const name = disposition.slice('attachment; filename="'.length, -1);
            expect(name).not.toMatch(/[\r\n":;/\\ ]/);
        })

        it('rejects missing or non-string content with 400', () => {
            for (const content of [undefined, '', { a: 1 }]) {
                const { res, out } = fakeRes();
                useExcelExport()({ context: { data: { storeName: 's', content } } } as unknown as Request, res);
                expect(out.status).toBe(400);
            }
        })
    })
})
