import { defineLDAP } from "$lib/utils/helpers.js";

export default defineLDAP({
  host: 'localhost',
  port: 25,
  user: 'ldapuser',
  password: 'ldappassword'
});