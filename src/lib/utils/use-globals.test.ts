import { afterAll, describe, expect, it } from "vitest";
import fs from "fs-extra";
import os from "node:os";
import path from "node:path";
import { useGlobals } from "./use-globals.js";

describe("useGlobals", () => {
	const base = fs.mkdtempSync(path.join(os.tmpdir(), "appbee-globals-"));
	const file = path.join(base, "types", "extensions.d.ts");
	const models = { Users: () => ({}), Posts: () => ({}) } as unknown as Models;
	afterAll(() => fs.removeSync(base));

	it("writes every model, every time it configures", async () => {
		await useGlobals(true, base, models);
		const first = fs.readFileSync(file, "utf8");
		expect(first).toContain("Users: (req: DBAware) => AppModel;");
		expect(first).toContain("Posts: (req: DBAware) => AppModel;");

		await useGlobals(true, base, models);
		expect(fs.readFileSync(file, "utf8")).toBe(first);
	});

	it("leaves the file alone when nothing changed", async () => {
		await useGlobals(true, base, models);
		const before = fs.statSync(file).mtimeMs;
		await new Promise((r) => setTimeout(r, 20));
		await useGlobals(true, base, models);
		expect(fs.statSync(file).mtimeMs).toBe(before);
	});

	it("writes nothing outside development", async () => {
		const other = fs.mkdtempSync(path.join(os.tmpdir(), "appbee-globals-"));
		await useGlobals(false, other, models);
		expect(fs.existsSync(path.join(other, "types", "extensions.d.ts"))).toBe(false);
		fs.removeSync(other);
	});
});
