import type { PlanSpec } from "./sim";

export interface PracticePlan {
  id: string;
  spec: PlanSpec;
  size: number;
  /** Start time of the period the plan was opened after, in seconds. */
  startTime: number;
  levelLabel: string;
  /** Phoenix market the plan follows; plans saved before this field existed were SOL. */
  symbol?: string;
}

const KEY = "standing-exit.practice-plans.v1";

export function loadPlans(): PracticePlan[] {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "[]") as PracticePlan[];
  } catch {
    return [];
  }
}

export function savePlans(plans: PracticePlan[]): void {
  localStorage.setItem(KEY, JSON.stringify(plans));
}
