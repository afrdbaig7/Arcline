import Header from "@/components/header";
import HealthMonitor from "./monitor";

export const metadata = { title: "Exchange health" };
export default function Status() {
  return (
    <>
      <Header />
      <HealthMonitor />
    </>
  );
}
