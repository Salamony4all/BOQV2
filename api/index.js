import app from '../server/server.js';

// The hosted function may run up to 300 s (the Hobby plan's limit with fluid compute): a plan or
// table read by a slower model (Claude) needs more than a minute.
export const config = { maxDuration: 300 };

export default app;
