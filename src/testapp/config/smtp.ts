import { defineSmtp } from "$lib/utils/helpers.js";

export default defineSmtp({
    sender: 'Domain Supports <support@domain.net>',
    // templateFile: 'mail.html',
    host: 'localhost',
    port: 465,
    // secure: false,
    // auth: {
    //     user: 'support@domain.net',
    //     pass: 'qqhlnmgjvbglzjni'
    // },
    // tls: {
    //     // do not fail on invalid certs
    //     rejectUnauthorized: false,
    // },
    maxConnections: 5,
    maxMessages: 10
});
