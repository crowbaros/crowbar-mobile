import { useLayoutEffect, useRef, type ComponentProps } from "react";
import { clipboard } from "../components/ui";
import { useAction, useMachineValue } from "../layout/session";
import { usePaneOpen } from "../layout/workspace";
import { Conversation } from "./Conversation";

type Around = Omit<
  ComponentProps<typeof Conversation>,
  "thread" | "auto" | "suppressSeenRef" | "action" | "beside" | "underParent" | "onEngage"
>;

/** A delegate's whole live conversation, in the column beside the thread that gave it its work. */
export function DelegatePane(around: Around) {
  const { id } = around;
  const thread = useMachineValue((state) => state.snapshot.threads.find((t) => t.id === id));
  const action = useAction();
  const open = usePaneOpen();
  const suppressSeenRef = useRef(false);
  /** Not once it slides out, though all of it is still there. */
  const openRef = useRef(false);

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- tell replies and a copy to the clipboard that outlive UIKit's column that this delegate is no longer in it
  useLayoutEffect(() => {
    openRef.current = open;
    return () => {
      openRef.current = false;
      clipboard.drop(id);
    };
  }, [id, open]);

  return (
    <Conversation
      {...around}
      focused={open && around.focused}
      inFront={() => openRef.current && around.inFront()}
      thread={thread}
      suppressSeenRef={suppressSeenRef}
      action={action}
      beside
      underParent
      onEngage={noEngage}
    />
  );
}

/** Whoever opened it chose to. */
function noEngage() {}
