import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { base, clearMocks, mockModules } from "@testapp/index.js";
import { serve } from "./rest-server.js";
import { closeRestServer } from "./server.js";
import { appState } from "../tools/app-state.js";
import { pendingShutdowns } from "../tools/shutdown.js";
import { utils } from "$lib/index.js";

const { useFetch } = utils;
describe("rest-server.js", async () => {
	beforeAll(async () => {
		mockModules();
	})

	afterAll(async () => {
		clearMocks();
	})
	describe("success check with bus enabled", async () => {

		it("expects app to be defined ", async () => {
			const app = await serve(base, { port: 0 });
			expect(app).toBeDefined();
			const { useRedis } = appState();
			expect(useFetch).toBeDefined();
			expect(useRedis).toBeDefined();
			const { configure } = useFetch();
			expect(configure).toBeDefined();
			// The bus opened Redis clients (main, subscriber, socket adapter) to close later.
			expect(pendingShutdowns()).toBeGreaterThan(0);
			const redis = useRedis!();
			await closeRestServer(app);
			expect(app.server!.listening).toBe(false);
			expect(pendingShutdowns()).toBe(0);
			expect(redis.isOpen).toBe(false);
		});

	})

	describe("error check with bad app directory", async () => {

		it("expects to throw error ", async () => {
			await expect(async () => await serve('non-existent-dir')).rejects.toThrowError();
		});

	})

});
