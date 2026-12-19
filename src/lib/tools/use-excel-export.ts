import { StatusCodes } from "http-status-codes";
import { appState } from "./app-state.js";
import type { Params, PostContext, Request, Response } from "$lib/types.js";

/** Keeps a download name to safe characters: no quotes, separators or line breaks. */
const safeFileName = (name: unknown) =>
    `${name ?? ""}`.replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^[._]+/, "").slice(0, 100);

/**
 * Sends the posted `content` back as an .xls download named `<APP_NAME>_<storeName>.xls`.
 *
 * The content comes from the client, so the response is locked down: the file name is
 * reduced to safe characters (a raw name could inject header text or fail with a 500), and the
 * file is always an attachment the browser may not sniff or render as a page.
 */
export const useExcelExport = () => (req: Request, res: Response) => {
    const { env: { APP_NAME } = {} as Params } = appState();
    const { data } = (req.context ?? {}) as PostContext;
    const { storeName, content } = (data ?? {}) as Params;
    if (typeof content !== "string" || !content) {
        return res.status(StatusCodes.BAD_REQUEST).json({ error: "content must be a non-empty string." });
    }
    const fileName = [safeFileName(APP_NAME), safeFileName(storeName)].filter(Boolean).join("_") || "export";
    res.setHeader("Content-Type", "application/vnd.ms-excel");
    res.setHeader("Content-Disposition", `attachment; filename="${fileName}.xls"`);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
    res.setHeader("Cache-Control", "no-store");
    res.end(content, "binary");
};
