import { expect, describe, it, vi } from "vitest";
import logDebug from "./log-debug.js";

describe('log-debug.js', () => {

    describe('logDebug', () => {
        it('expects it to be defined', () => {
            expect(logDebug).toBeDefined();
        })

        it('should log out', async () => {
            const ol = console.info;
            const nl = vi.fn();
            console.info = nl;
            logDebug(true)("Should log out");
            expect(nl).toHaveBeenCalled();
            console.info = ol;
        })
        it('should not log out', async () => {
            const ol = console.info;
            const nl = vi.fn();
            console.info = nl;
            logDebug(false)("Should not log out")
            expect(nl).not.toHaveBeenCalled();
            console.info = ol;
        })
    })
});



