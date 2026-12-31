/** Which server the settings point at, without the user name or password. */
module.exports = (env = process.env) => (env.DATABASE_URL ? new URL(env.DATABASE_URL).hostname : env.DB_HOST || "localhost");
