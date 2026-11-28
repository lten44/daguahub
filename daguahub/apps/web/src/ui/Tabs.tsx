import type { ReactNode } from "react";
import * as TabsPrimitive from "@radix-ui/react-tabs";

/** 无样式 Tabs 原语：键盘左右切换、aria-selected 由 Radix 负责，样式走 .ui-tabs* 与传入 className。 */
export const Tabs = TabsPrimitive.Root;

export function TabsList({ className = "", children, label }: { className?: string; children: ReactNode; label: string }) {
  return (
    <TabsPrimitive.List className={`ui-tabs ${className}`.trim()} aria-label={label}>
      {children}
    </TabsPrimitive.List>
  );
}

export function TabsTrigger({ value, className = "", children }: { value: string; className?: string; children: ReactNode }) {
  return (
    <TabsPrimitive.Trigger value={value} className={`ui-tab ${className}`.trim()}>
      {children}
    </TabsPrimitive.Trigger>
  );
}

export function TabsPanel({ value, children }: { value: string; children: ReactNode }) {
  return <TabsPrimitive.Content value={value}>{children}</TabsPrimitive.Content>;
}
