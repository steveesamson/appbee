import { appState } from "./app-state.js";
import type { PostContext, Request, Response } from "$lib/types.js";

export const useExcelExport = () => (req: Request, res: Response) => {
    const { env: { APP_NAME } } = appState();
    const { data:{storeName, content} } = req.context as PostContext;
    const fileName = `${APP_NAME}_` + storeName;
    res.setHeader("Content-Type", "application/vnd.ms-excel");
    res.setHeader("Content-Disposition", "attachment; filename=" + fileName + ".xls");
    res.setHeader("Pragma", "no-cache");
    res.setHeader("Expires", "0");
    res.end(content, "binary");
};
