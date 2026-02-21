
import type { CronConfig } from "$lib/types.js";

const RateUpdater: CronConfig = {
    key: "jsdkadjad",
    name: 'RateUpdater',
    schedule: '*/15 * * * *',
    enabled: true,
    immediate: true,
    task: () => {
        console.log(new Date().toDateString())

    }
}

export default RateUpdater;