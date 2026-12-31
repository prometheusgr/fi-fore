// Loaded by .mocharc.json in every run and worker, so loading server.ts never binds ports 3000-3010 (#2461).
process.env.NODE_ENV = "test";
