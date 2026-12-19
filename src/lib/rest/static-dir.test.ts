import { describe, expect, it } from "vitest";
import { join, resolve } from "node:path";
import { resolvePublicDir } from "./static-dir.js";

describe("resolvePublicDir", () => {
	const base = resolve("/srv/app");

	it("serves nothing when no staticDir is configured", () => {
		expect(resolvePublicDir(base)).toBeUndefined();
		expect(resolvePublicDir(base, "")).toBeUndefined();
		expect(resolvePublicDir(base, "  ")).toBeUndefined();
	});

	it("resolves a folder inside the app", () => {
		expect(resolvePublicDir(base, "public")).toBe(join(base, "public"));
		expect(resolvePublicDir(base, "./assets/www")).toBe(join(base, "assets", "www"));
	});

	it("refuses the app folder itself and anything outside it", () => {
		for (const bad of [".", "./", "public/..", "..", "../other", "/etc"]) {
			expect(() => resolvePublicDir(base, bad), bad).toThrowError(/inside the app/);
		}
	});
});
