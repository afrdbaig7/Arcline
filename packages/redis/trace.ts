import {
  ROOT_CONTEXT,
  trace,
  SpanKind,
  SpanStatusCode,
  type Span,
} from "@opentelemetry/api";
import {
  BasicTracerProvider,
  BatchSpanProcessor,
} from "@opentelemetry/sdk-trace-base";
import { resourceFromAttributes } from "@opentelemetry/resources";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";

export { SpanKind };
export type { Span };
type Tracer = ReturnType<BasicTracerProvider["getTracer"]>;
let tracer: Tracer | undefined;

// No endpoint means no exporter or attempts to reach a local collector.
export function startTracing(service: string) {
  const url = process.env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT;
  if (!url || process.env.OTEL_SDK_DISABLED === "true") return;
  try {
    const exporter = new OTLPTraceExporter({ url, timeoutMillis: 2500 });
    const provider = new BasicTracerProvider({
      resource: resourceFromAttributes({
        "service.name": "arcline-" + service,
      }),
      spanProcessors: [
        new BatchSpanProcessor(exporter, {
          scheduledDelayMillis: 500,
          maxQueueSize: 2048,
        }),
      ],
    });
    tracer = provider.getTracer("arcline.exchange");
  } catch {
    console.error("Trace exporter unavailable. Check the OTLP HTTP endpoint.");
  }
}
export function traceparent(span?: Span) {
  if (!span) return;
  const { traceId, spanId, traceFlags } = span.spanContext();
  return "00-" + traceId + "-" + spanId + "-" + (traceFlags & 1 ? "01" : "00");
}
export function begin(name: string, kind: SpanKind, parent?: Span | string) {
  if (!tracer) return;
  let ctx = ROOT_CONTEXT;
  if (typeof parent === "string") {
    const match = /^00-([a-f0-9]{32})-([a-f0-9]{16})-(0[01])$/.exec(parent);
    if (match)
      ctx = trace.setSpanContext(ctx, {
        traceId: match[1]!,
        spanId: match[2]!,
        traceFlags: Number(match[3]),
        isRemote: true,
      });
  } else if (parent) ctx = trace.setSpan(ctx, parent);
  return tracer.startSpan(name, { kind }, ctx);
}
export function end(span?: Span, failed = false) {
  if (failed) span?.setStatus({ code: SpanStatusCode.ERROR });
  span?.end();
}
