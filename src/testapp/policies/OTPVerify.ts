/**
 * Created by steve Samson <stevee.samson@gmail.com> on 2/5/14.
 */
import { appState } from "$lib/index.js";
import type { Request, Response, NextFunction, PostContext } from "$lib/types.js";
import { StatusCodes } from "http-status-codes";


export default async (req: Request, res: Response, next: NextFunction) => {

    // req = <Request>req;
    const { data: { otp, payload, userId } } = req.context as PostContext<{otp: string; payload:string; userId: string;}>;
    if (!otp) {
        console.log("Access denied to %s", req.url);

        return res.status(StatusCodes.UNAUTHORIZED).json({ error: 'Invalid operation.' });
    }
    const { model } = appState()

    // const { otp, payload, userId } = req.context;

    let Otps = model.Accounts(req);
    const { data:rw } = await Otps.find({ query:{ id: otp, relax_exclude: true }});
    if (rw && rw.pin === payload) {

        await Otps.destroy({query:{ id: otp }});
        // delete req.context.userId;
        // req.context.id = userId;

        next();
    } else {
        return res.status(StatusCodes.BAD_REQUEST).json({ error: 'The entered URL is no more valid' });
    }


};