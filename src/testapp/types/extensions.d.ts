
  export { };
	import type { AppModel, DBAware, Server, Socket, HTTPServer, Context, Source, Params, MultiPartFile } from "appbee";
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

	  export interface Models {
		
	  }
    export interface Jobs { }
	}
	