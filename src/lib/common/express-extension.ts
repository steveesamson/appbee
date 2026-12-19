/* eslint-disable @typescript-eslint/no-explicit-any -- Mirrors Express's own request and response types, which use `any`. */
import type { Application as ExpressApplication, NextFunction as ExpressNextFunction, Request as ExpressRequest, Response as ExpressResponse } from "express";
import type { Context, MultiPartFile, Params, Server, Socket, Source, HTTPServer } from "./base-types.js";

/**
 * Augmented express Request. Inlines the properties consumers actually use
 * so that no "express" import appears in the emitted .d.ts file.
 *
 * The `context` field is added here directly — no namespace merging needed,
 * no dependency on the augmentation being in scope.
 */
export interface Request extends ExpressRequest {
    // ── Core express Request properties ──
    params: Record<string, string>;
    query: Record<string, string | string[] | undefined>;
    body: any;
    headers: Record<string, string | undefined>;
    method: string;
    path: string;
    url: string;
    originalUrl: string;
    baseUrl: string;
    hostname: string;
    ip: string;
    ips: string[];
    protocol: string;
    secure: boolean;
    xhr: boolean;
    cookies: Record<string, string>;
    signedCookies: Record<string, string>;
    // --- Express Core ---
    app: any;                         // Reference to Express application instance
    route: any;                       // The currently-matched route
    res?: any;                        // Reference to the corresponding Response object
    next?: any;                       // The next function in the stack
    // --- Helpers & Validation ---
    fresh: boolean;                   // True if response is still fresh in client cache
    stale: boolean;
    get(name: string): string | undefined;
    get(name: "set-cookie"): string[] | undefined;
    header(name: "set-cookie"): string[] | undefined;
    header(name: string): string | undefined;
    accepts(): string[];
    accepts(type: string): string | false;
    accepts(type: string[]): string | false;
    accepts(...types: string[]): string | string[] | false;
    range(size: number, options?: any): any;
    is(type: string): string | false | null;
    is(type: string): string | false;
    on(event: string, fn: (...args: any[]) => void): this;

    // ── Augmented field ──
    context: Context;
    files?: MultiPartFile[];
    source?: Source;
    io?: Socket;
    _query: { sid: string };
    currentUser?: Params;
    aware: () => ({ io?: Socket; source?: Source; context: Context });
}

export interface Response extends ExpressResponse {
    // --- Data & State ---
    headersSent: boolean;       // Boolean indicating if headers were sent to the client
    statusCode: number;         // The HTTP status code
    statusMessage: string;      // The HTTP status message
    app: any;                   // Reference to the Express application instance
    req: any;                   // Reference to the corresponding Request object
    locals: Record<string, unknown>;
    status(code: number): this;
    json(body: unknown): this;
    jsonp(obj?: unknown): this;
    send(body?: unknown): this;
    sendStatus(code: number): this;
    set(field: string, value: string | string[]): this;
    set(fields: Record<string, string | string[]>): this;
    get(field: string): string | undefined;
    type(type: string): this;
    redirect(url: string): void;
    redirect(status: number, url: string): void;
    end(data?: unknown): this;
    writeHead(status: number, headers?: unknown): this;
    setTimeout(timeOut: number): this;
    links(links: any): this;
    // --- Header Methods ---
    set(object: object): this;
    header(field: string, value?: string | string[]): this;
    header(object: object): this;
    append(field: string, value?: string | string[]): this;
    vary(field: string): this;

    // --- Cookie Methods ---
    cookie(name: string, value: any, options?: any): this;
    clearCookie(name: string, options?: any): this;

    // --- Redirect & Attachment ---
    location(url: string): this;
    redirect(url: string): void;
    redirect(status: number, url: string): void;
    attachment(filename?: string): this;

    // --- File & Template Rendering ---
    download(path: string, fn?: (err?: any) => void): void;
    download(path: string, filename: string, fn?: (err?: any) => void): void;
    download(path: string, filename: string, options: any, fn?: (err?: any) => void): void;
    sendFile(path: string, options?: any, callback?: (err?: any) => void): void;
    render(view: string, options?: object, callback?: (err: Error, html: string) => void): void;

    // --- Stream & Finalization ---
    end(cb?: () => void): this;
    end(chunk: any, cb?: () => void): this;
    end(chunk: any, encoding: BufferEncoding, cb?: () => void): this;
    format(obj: any): this;
}

export interface NextFunction extends ExpressNextFunction {
    (err?: unknown): void;
}

export interface Application extends ExpressApplication {
    io?: Server;
    server?: HTTPServer;
}