import { useEffect } from "react";
import { observeCore } from "./connection";
export function CoreSync() {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follow Core while the shell and its sidebar are mounted
  useEffect(observeCore, []);
  return null;
}
