import type { Block } from "@refinery/contracts";
import type { ReactNode } from "react";
/** One kind of chat block. index.ts re-exports it as default from a .tsx file. Data and callbacks come in; nothing is fetched. */
export interface BlockView<T extends Block["type"] = Block["type"]> {
  type: T;
  View(props: { block: Extract<Block, { type: T }>; onOpen(path: string): void }): ReactNode;
}
