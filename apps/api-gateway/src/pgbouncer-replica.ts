process.env.LAB_DATABASE_URL = "postgres://lab:lab@127.0.0.1:6432/lab_dev";

const { startApi } = await import("./index");

startApi();

export {};
