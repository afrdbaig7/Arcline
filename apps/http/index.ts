import { metrics, readiness, status } from "./routes/health";
import { timeline } from "./routes/timeline";
import { getLedger } from "./routes/get-ledger";
import express from "express";
import cors from "cors";
import { signup } from "./routes/signup";
import { signin } from "./routes/signin";
import { auth } from "./auth";
import { createOrder, previewOrder } from "./routes/create-order";
import { deleteSingleOrder } from "./routes/delete-single-order";
import { getSingleOrder } from "./routes/get-single-order";
import { getSymbolDepth } from "./routes/get-symbol-depth";
import { getOrders } from "./routes/get-orders";
import { getFills } from "./routes/get-fills";
import { getBalance, getAccount, getPerformance } from "./routes/get-balance";
import { getTrades } from "./routes/get-trades";
import { addBalance } from "./routes/add-balance";
import { getKlines } from "./routes/get-klines";
import { profile } from "./routes/get-profile";

export const app = express();

// middlewares
app.use(express.json());
app.use(
  cors({
    origin: (
      process.env.WEB_ORIGINS ?? "http://localhost:3000,http://127.0.0.1:3000"
    )
      .split(",")
      .map((s) => s.trim()),
    credentials: true,
    exposedHeaders: ["X-Trace-Id"],
  }),
);

app.get("/", (_req, res) => {
  res.send("ok");
});

app.get("/health/live", (_req, res) => res.json({ live: true }));
app.get("/health/ready", readiness);
app.get("/status", status);
app.get("/metrics", metrics);
app.get("/order/:orderId/timeline", auth, timeline);

app.post("/signup", signup);

app.post("/signin", signin);

app.get("/profile", auth, profile);

app.post("/order/preview", auth, previewOrder);
app.post("/order", auth, createOrder);
app.patch("/order/:orderId", auth, createOrder);

app.get("/order/:orderId", auth, getSingleOrder);

app.get("/trades", getTrades);

app.delete("/order/:orderId", auth, deleteSingleOrder);

app.get("/depth/:symbol", getSymbolDepth);

app.get("/orders", auth, getOrders);

app.get("/fills", auth, getFills);

app.get("/balance", auth, getBalance);
app.get("/account", auth, getAccount);
app.get("/performance", auth, getPerformance);
app.get("/ledger", auth, getLedger);

app.get("/klines", getKlines);

app.post("/balance", auth, addBalance);
