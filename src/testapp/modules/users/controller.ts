import { Route } from "$lib/rest/route.js";
import type {  MultiPartFile, Params, PostContext, PutContext, DeleteContext, GetContext } from "$lib/types.js";
import { appState } from "$lib/index.js";
import { StatusCodes } from "http-status-codes";

const { get, post, put, patch, destroy } = Route("Users", "/users");

let users: Params[] = [
    {
        id: 1,
        username: 'admin',
    },
    {
        id: 2,
        username: 'pepper',
    },
    {
        id: 3,
        username: 'helpd',
    }
];

get(`/:id?`, (req, res) => {
    const { search = '', params = {}, query: { ROW_COUNT } } = req.context as GetContext;

    if (search) {
        return res.status(StatusCodes.OK).json({ data: users.filter((u: Params) => u.username.indexOf(search) !== -1) });
    }
    if (ROW_COUNT) {
        return res.status(StatusCodes.OK).json({ data: { count: users.length } });
    }
    if (params.id) {
        return res.status(StatusCodes.OK).json({ data: users.find((u: Params) => u.id == params.id) })
    }
    res.status(StatusCodes.OK).json({ data: users });
})

post(`/users`, (req, res) => {
    const { data }  = req.context as PostContext;
    data.id = 4;
    users = [...users, data];
    const { model } = appState();
    const Users = model.Users(req);
    Users.publishCreate(req.aware(), data);
    res.status(StatusCodes.OK).json({ data });
});

post(`/users/upload`, async (req, res) => {
    const { context , files } = req;
    const { data: { withError } } = context as PostContext;
    if (files && files.length) {
        const firstFile: MultiPartFile = files[0];
        const tempDir = withError ? '/tmpppp' : '/tmp';
        await firstFile.renameTo(tempDir, `renamedFileName${firstFile.ext}`);
        const data = { ...firstFile, withError };
        return res.status(StatusCodes.OK).json({ data });
    }
    res.status(StatusCodes.BAD_REQUEST).json({ error: 'upload failed' });
});

put(`/users/:id?`, (req, res) => {
    const { query, params, data } = req.context as PutContext; 
    if (!params.id && !query.id) {
        return res.status(StatusCodes.BAD_REQUEST).json({ error: "You need a query object to update any model" });
    }
    const id = params.id || query.id;
    users = users.map((u: Params) => u.id == id ? ({ ...u, ...data }) : (u));
    const target = users.find((u: Params) => u.id == id);
    res.status(StatusCodes.OK).json({ data: target });
});

destroy(`/users/:id?`, (req, res) => {
    const { params, query } = req.context as DeleteContext;
    if (!params.id && !query.id) {

        return res.status(StatusCodes.BAD_REQUEST).json({ error: "You need a query object to delete any model" });
    }
    const id = params.id || query.id;
    const user = users.find((u: Params) => u.id == id);
    users = users.filter((u: Params) => u.id != id);
    res.status(StatusCodes.OK).json({ data: user });
});

patch(`/users/:id?`, (req, res) => {
    const { params, query, data } = req.context as PutContext;

    if (!params.id && !query.id) {
        return res.status(StatusCodes.BAD_REQUEST).json({ error: "You need a query object to update any model" });
    }
    const id = params.id || query.id;
    users = users.map((u: Params) => u.id == id ? ({ ...u, ...data }) : (u));
    res.status(StatusCodes.OK).json({ data: users.find((u: Params) => u.id == id) });
});


