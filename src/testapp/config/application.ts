
import { defineApp} from "$lib/utils/helpers.js";


export default defineApp({
    appName: "TestApp",
    port: 8000,
    spa: true,
    host: '127.0.0.1',
    useMultiTenant: false,
    ioTransport: ['websocket', 'polling'],
    uploadDir: 'uploads',
});
