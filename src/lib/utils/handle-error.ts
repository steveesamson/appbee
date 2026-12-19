import { StatusCodes } from "http-status-codes";

export const errorMessage = (error: unknown): string | undefined => {
    if (error === undefined || error === null || error === "") return undefined;

    if (error instanceof Error) {
        return error?.message;
    }
    return String(error);
}

type DbError = { code?: string | number; errno?: number; status?: number; statusCode?: number };

/**
 * The HTTP status a thrown error stands for, when it says so: an explicit `status`, or a
 * database constraint error that is the client's fault. Anything else is left undefined,
 * which the REST handlers answer as 500.
 */
export const errorStatus = (error: unknown): number | undefined => {
    if (!error || typeof error !== "object") return undefined;
    const { code, errno, status, statusCode } = error as DbError;
    const explicit = Number(status ?? statusCode);
    if (Number.isInteger(explicit) && explicit >= 400 && explicit < 600) return explicit;

    // Duplicate key: pg 23505, MySQL 1062, SQL Server 2627/2601, Oracle ORA-00001, MongoDB 11000.
    if (code === "23505" || code === "ER_DUP_ENTRY" || errno === 1062 || code === 11000 || code === 11001
        || errno === 2627 || errno === 2601 || code === "ORA-00001"
        || (code === "SQLITE_CONSTRAINT" && /UNIQUE/i.test(`${(error as Error).message}`))) {
        return StatusCodes.CONFLICT;
    }
    // Other integrity violations (missing parent row, null in a required column, failed check).
    if (code === "23503" || code === "23502" || code === "23514"
        || code === "ER_NO_REFERENCED_ROW_2" || code === "ER_BAD_NULL_ERROR" || code === "SQLITE_CONSTRAINT") {
        return StatusCodes.BAD_REQUEST;
    }
    return undefined;
};

const handleError = (error: unknown): { error: string; status?: number } => {
    const status = errorStatus(error);
    const message = errorMessage(error) ?? "Unknown error";
    return status ? { error: message, status } : { error: message };
}

export default handleError;
