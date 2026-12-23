// Deployed to the "firstbelltrades" Pages project; SITE is a service binding to the first-bell Worker.
export default { fetch: (req, env) => env.SITE.fetch(req) };
