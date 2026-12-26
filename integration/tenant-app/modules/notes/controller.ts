import { Route } from '$lib/rest/route.js';
import { useSecurity } from '$lib/tools/security.js';
import { StatusCodes } from 'http-status-codes';

const { get } = Route('Notes', '/notes');

get('/settings', (req, res) => {
	res.status(StatusCodes.OK).json({ data: useSecurity(req.context.tenant) });
});
get('/mine', (req, res) => {
	res.status(StatusCodes.OK).json({ data: { user: req.currentUser, tenant: req.context.tenant } });
});
get('/pro', (_req, res) => {
	res.status(StatusCodes.OK).json({ data: 'for pro tenants' });
});
get('/');
