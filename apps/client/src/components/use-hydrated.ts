import { useSyncExternalStore } from "react";

const subscribe = () => () => {};
const client = () => true;
const server = () => false;

// The session is browser-local. Match the server's guest controls on first paint.
export function useHydrated() {
  return useSyncExternalStore(subscribe, client, server);
}
