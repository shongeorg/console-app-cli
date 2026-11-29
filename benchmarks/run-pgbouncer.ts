const directUrl = process.env.LAB_DATABASE_URL ?? "postgres://lab:lab@127.0.0.1:5432/lab_dev";

process.env.LAB_BENCH_ADMIN_DATABASE_URL = directUrl;
process.env.LAB_DATABASE_URL = "postgres://lab:lab@127.0.0.1:6432/lab_dev";
process.env.LAB_BENCH_POOLER_PORT ??= "6432";
process.env.LAB_BENCH_POOLER_MODE ??= "transaction";

await import("./run");

export {};
