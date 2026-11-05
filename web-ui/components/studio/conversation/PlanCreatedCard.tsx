"use client";

/** Ported from OMP Studio (MIT) — see THIRD-PARTY-NOTICES.txt. */

import { useRef, type RefObject } from "react";
import { Icon } from "@/components/studio/primitives/icons";

export type PlanCreatedLink = {
  readonly title?: string;
  /** Review / preview gallery: pin the card on the last assistant row even without a proposal. */
  readonly attachEvenWithoutPropose?: boolean;
  readonly onOpen: (origin: HTMLElement) => void;
};

/** Entry card for the plan Zeta wrote through `POST /api/plan` and the review sheet. */
export function PlanCreatedCard({
  title,
  cardRef,
  onOpen,
}: {
  title: string;
  cardRef?: RefObject<HTMLButtonElement | null>;
  onOpen: (origin: HTMLElement) => void;
}) {
  const localRef = useRef<HTMLButtonElement>(null);
  const originRef = cardRef ?? localRef;
  return (
    <button
      ref={originRef}
      type="button"
      className="plan-created"
      aria-label={`打开计划：${title}`}
      onClick={() => {
        const origin = originRef.current;
        if (origin) onOpen(origin);
      }}
    >
      <span className="plan-created-copy">
        <span className="plan-created-label">已创建计划</span>
        <span className="plan-created-title">{title}</span>
      </span>
      <Icon name="chevron-r" extra="sm plan-created-chev" />
    </button>
  );
}
