/* eslint-disable @typescript-eslint/no-explicit-any -- Public types: `any` defaults keep them easy to use without type arguments. */
export type { Socket, Server } from "socket.io";
export type { Server as HTTPServer } from "http";
export type Params<K = any> = Record<string, K>;
// export 
export type DBType =
    | "pg"
    | "mysql"
    | "mysql2"
    | "oracledb"
    | "mssql"
    | "sqlite3"
    | "mongodb"
    | "redis"
    | "kafka"
    | "rabbitmq";
export type Source = {
    db: any,
    storeType: DBType
}

export type FileRenameTo = {
    renameTo: (dir: string, fileName: string) => Promise<{
        data?: {
            src: string;
            text: string;
        }, error?: string;
    }>
}
export type MultiPartFile = FileRenameTo & {
    fieldname: string;
    filename: string;
    encoding: string;
    path: string;
    ext: string;
    mimetype: string;
}

//local
type BaseContext = {
    tenant?: string;
    pin?:string;
    __client_time?: string;
    params: Params;
    //  includes?: string | string[] | 1;
    includes?: string;
}

export type GetContext<T = any> = BaseContext & {
    query: Partial<T>;
    offset?: number;
    limit?: number;
    orderBy?: string;
    search?: string;
    orderDirection?: "ASC" | "DESC" | "asc" | "desc";
}
export type PostContext<T = any> = BaseContext & {
    data: T;
};
export type PutContext<T = any> = BaseContext & {
    data: Partial<T>;
    query: Partial<T>;
};
export type DeleteContext<T = any> = BaseContext & {
    query: Partial<T>;
};

export type Context<T = any> = (GetContext<T> | PostContext<T> | PutContext<T> | DeleteContext<T>);
