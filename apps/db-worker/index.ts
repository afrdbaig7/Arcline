import { prisma } from "@repo/db/db";
import { consume } from "@repo/redis/redis";
import {
  COMMON_STREAM_CONFIGS,
  type RedisDbQueueData,
} from "@repo/common/common";

// Only acknowledge the stream after the whole execution has committed.
await consume<RedisDbQueueData>(COMMON_STREAM_CONFIGS, async (event) => {
  if (event.type === "cancel_order") {
    await prisma.order.update({
      where: { id: event.data.orderId, userId: event.data.userId },
      data: { status: "CANCELLED" },
    });
    return;
  }
  if (event.type !== "create_order_fills_position") return;
  const { order, makerOrders = [], fills, replaced, positions } = event.data;
  await prisma.$transaction(async (tx) => {
    if (replaced)
      await tx.order.update({
        where: { id: replaced.id },
        data: { status: "CANCELLED", updatedAt: replaced.updatedAt },
      });
    const { averagePrice: _average, ...row } = order;
    await tx.order.upsert({
      where: { id: row.id },
      create: row,
      update: {
        triggeredAt: row.triggeredAt,
        status: row.status,
        filledQty: row.filledQty,
        updatedAt: row.updatedAt,
      },
    });
    for (const maker of makerOrders)
      await tx.order.update({
        where: { id: maker.id },
        data: {
          filledQty: maker.filledQty,
          status: maker.status,
          updatedAt: maker.updatedAt,
        },
      });
    if (fills.length)
      await tx.fill.createMany({ data: fills, skipDuplicates: true });
    if (positions.length) await tx.position.createMany({ data: positions });
  });
});
