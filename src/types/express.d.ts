export { };
import type { Server, Socket, HTTPServer, Context, Source, MultiPartFile } from "$lib/common/types.js";

declare global {
    namespace Express {
        export interface Request {
            context: Context;
            files?: MultiPartFile[];
            source?: Source;
            io?: Socket;
            _query: { sid: string };
            currentUser?: Params;
            aware: () => ({ io?: Socket; source?: Source; context: Context });
        }

        export interface Application {
            io?: Server;
            server?: HTTPServer;
        }
    }
}

