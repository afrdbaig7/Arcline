import os from "os";
import cluster from "cluster";
import { app } from ".";

const cpus = os.cpus().length;
const listen = () =>
  app.listen({ port: 4000, host: process.env.CEX_BIND_HOST }, () =>
    console.log("CEX API listening on port 4000"),
  );

if (process.env.NODE_ENV === "production") {
  if (cluster.isPrimary) {
    for (let i = 0; i < cpus; i++) {
      cluster.fork();
    }
    cluster.on("exit", () => cluster.fork());
  } else {
    listen();
  }
} else {
  listen();
}
