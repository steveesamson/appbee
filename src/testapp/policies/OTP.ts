/**
 * Created by steve Samson <stevee.samson@gmail.com> on 2/5/14.
 */
import { appState } from "$lib/index.js";
import type { Request, Response, NextFunction, PostContext } from "$lib/types.js";
const otp = function () {
    return `${Math.floor(Math.random() * 89999 + 10000)}`;
};

export default (req: Request, res: Response, next: NextFunction) => {

    const { model } = appState()
    const { data:{ userId } } = req.context as PostContext;
    const Otp = model.Accounts(req);
    Otp.destroy({ query: { userId: userId } })
    req.context.pin = otp();
    next();
};