
import { definePolicy } from "$lib/utils/helpers.js";
 

export default definePolicy({
    '*': true,//Global
    post: {
        '*': ['allowAll'],
        '/login': ['allowAll'],
    },
    put: {
        '*': 'allowAll'
    },
    get: {
        '/accounts/:id?': true,
        '/deadend': false
    },
});
