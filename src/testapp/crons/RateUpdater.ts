
import { defineCron } from "$lib/utils/helpers.js";

export default defineCron({
    key: "jsdkadjad",
    name: 'RateUpdater',
    schedule: '*/15 * * * *',
    timeZone: 'Africa/Lagos',
    enabled: true,
    immediate: true,
    task: () => {
        console.log(new Date().toDateString())
    }
});
