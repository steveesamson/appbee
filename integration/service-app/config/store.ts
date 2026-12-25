import { defineStore } from '$lib/utils/helpers.js';
import { connection } from '../env.js';

export default defineStore({ core: connection(), acme: connection(), globex: connection() });
