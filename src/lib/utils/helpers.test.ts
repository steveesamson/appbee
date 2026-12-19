import { describe, expect, it } from "vitest";
import { v } from "$lib/common/valibot.js";
import { defineApp, defineBus, defineModel, definePolicy, defineSecret, defineStore, defineView } from "./helpers.js";

describe("helpers.js", () => {
	describe("defineModel", () => {
		it("returns the model config it was given", () => {
			const model = {
				collection: "accounts",
				schema: v.object({ id: v.string() }),
			};

			expect(defineModel(model)).toBe(model);
		});
	});

	describe("defineApp", () => {
		it("returns the app config it was given", () => {
			const app = {
				appName: "TestApp",
				port: 8000,
				host: "127.0.0.1",
				spa: true as const,
				ioTransport: ["websocket" as const, "polling" as const],
				useMultiTenant: false as const,
				uploadDir: "uploads",
			};

			expect(defineApp(app)).toEqual({
				appName: "TestApp",
				port: 8000,
				host: "127.0.0.1",
				spa: true,
				ioTransport: ["websocket", "polling"],
				useMultiTenant: false,
				uploadDir: "uploads",
			});
			expect(defineApp(app)).toBe(app);
		});
	});

	describe("defineBus", () => {
		it("returns the bus config it was given", () => {
			const bus = { host: "127.0.0.1", port: 6379, password: "foobar" };

			expect(defineBus(bus)).toEqual({ host: "127.0.0.1", port: 6379, password: "foobar" });
			expect(defineBus(bus)).toBe(bus);
		});
	});

	describe("definePolicy", () => {
		it("returns the policy config it was given", () => {
			const policies = {
				"*": true as const,
				get: { "/accounts/:id?": true as const },
			};

			expect(definePolicy(policies)).toEqual({
				"*": true,
				get: { "/accounts/:id?": true },
			});
			expect(definePolicy(policies)).toBe(policies);
		});
	});

	describe("defineStore", () => {
		it("returns the store config it was given", () => {
			const store = {
				core: { type: "mongodb" as const, host: "localhost", database: "core", port: 27017 },
			};

			expect(defineStore(store)).toEqual({
				core: { type: "mongodb", host: "localhost", database: "core", port: 27017 },
			});
			expect(defineStore(store)).toBe(store);
		});
	});

	describe("defineView", () => {
		it("returns the view config it was given", () => {
			const view = { engine: "stud", staticDir: "public", viewDir: "views", indexFile: "index" };

			expect(defineView(view)).toEqual({
				engine: "stud",
				staticDir: "public",
				viewDir: "views",
				indexFile: "index",
			});
			expect(defineView(view)).toBe(view);
		});
	});

	describe("defineSecret", () => {
		it("returns the secret config it was given", () => {
			const secret = { secret: "my53cr3t", ANY: "ANY" };

			expect(defineSecret(secret)).toEqual({ secret: "my53cr3t", ANY: "ANY" });
			expect(defineSecret(secret)).toBe(secret);
		});
	});
});
