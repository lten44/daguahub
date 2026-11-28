import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import type { LucideIcon } from "lucide-react";
import { useEffect, useState } from "react";

export interface ContextMenuItem {
  label: string;
  icon?: LucideIcon;
  shortcut?: string;
  danger?: boolean;
  disabled?: boolean;
  onClick: () => void;
}

interface Props {
  x: number;
  y: number;
  items: ContextMenuItem[];
  onClose: () => void;
}

/** 菜单最小宽度（与 .dg-menu 的 min-width 保持一致，这里只用于注释性对齐）。 */
const MIN_WIDTH = 224;

/**
 * 画布右键菜单：受控的 Radix DropdownMenu。
 *
 * 为什么要一个 0×0 的「锚点」：Radix 用浮动元素做定位与夹取（floating-ui），
 * 必须有触发元素；右键菜单没有按钮，就用鼠标坐标放一个不可见锚点，
 * 定位、贴边翻转、视口内夹取全交给它，不再自己算 left/top。
 *
 * 键盘行为（方向键 / Home-End / typeahead / Esc / 焦点回还）由 Radix 提供，
 * 与全站其它 Radix 弹出层同一套语义。
 */
export function ContextMenu({ x, y, items, onClose }: Props) {
  // 进入菜单前焦点在画布容器上；面板关闭后要还回去，否则键盘用户按 Esc
  // 之后焦点掉到 body，Tab 又要从头数起。必须在 Radix 接管焦点之前取样，
  // 所以放在 state 初始化函数里（首次 render 同步执行）。
  const [restoreTo] = useState<HTMLElement | null>(() =>
    typeof document === "undefined" ? null : (document.activeElement as HTMLElement | null),
  );

  useEffect(() => {
    return () => {
      if (document.activeElement === document.body && restoreTo?.isConnected) {
        restoreTo.focus({ preventScroll: true });
      }
    };
  }, [restoreTo]);

  return (
    <DropdownMenu.Root
      open
      modal={false}
      onOpenChange={(next) => {
        // 反向只可能是关闭（组件本身没有「收起再展开」的形态）。
        if (!next) onClose();
      }}
    >
      <DropdownMenu.Trigger asChild>
        <div
          aria-hidden
          className="dg-menu-anchor"
          style={{ position: "fixed", left: x, top: y, width: 0, height: 0, pointerEvents: "none" }}
        />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          className="dg-menu"
          aria-label="画布操作"
          side="bottom"
          align="start"
          sideOffset={0}
          collisionPadding={8}
          style={{ minWidth: MIN_WIDTH }}
          loop
        >
          {items.map((item, index) => {
            const Icon = item.icon;
            return (
              <DropdownMenu.Item
                key={`${item.label}-${index}`}
                className={item.danger ? "dg-menu-item is-danger" : "dg-menu-item"}
                disabled={item.disabled}
                onSelect={() => {
                  // onSelect 之后 Radix 会自行关闭并触发 onOpenChange(false)；
                  // 这里只做业务动作，不再重复调 onClose。
                  item.onClick();
                }}
              >
                {Icon ? <Icon size={14} className="dg-menu-icon" /> : <span className="dg-menu-icon" />}
                <span className="dg-menu-label">{item.label}</span>
                {item.shortcut ? <span className="dg-menu-shortcut">{item.shortcut}</span> : null}
              </DropdownMenu.Item>
            );
          })}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
