import { monitor } from "@repo/redis/monitor";
import { startTracing } from "@repo/redis/trace";
import os from "os";
import cluster from "cluster";
import { app } from ".";

const port = Number(process.env.HTTP_PORT ?? 4000);
const cpus = os.cpus().length;
const listen = () => {
  monitor("api");
  startTracing("http");
  app.listen({ port, host: process.env.ARCLINE_BIND_HOST }, () =>
    console.log("Arcline API listening on port", port),
  );
};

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
