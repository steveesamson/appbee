import { defineSecret } from "$lib/utils/helpers.js";

type SecType = {
    secret:string;
    ANY:string;
    PEP: string;
}
export default defineSecret<SecType>({
    secret: 'my53cr3t',
    ANY: 'ANY',
    PEP: 'PEP'
});
