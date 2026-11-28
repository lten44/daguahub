import * as SelectPrimitive from "@radix-ui/react-select";
import { Check, ChevronDown } from "lucide-react";

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface SelectGroup {
  label?: string;
  options: SelectOption[];
}

export interface SelectProps {
  value: string;
  onValueChange: (value: string) => void;
  /** 平铺选项；为命令式下拉（选完即触发动作、不保留值）时可传空数组，只用 placeholder 显示提示。 */
  options?: SelectOption[];
  /** 分组选项，渲染在平铺选项之后；label 为空则不画组标题。 */
  groups?: SelectGroup[];
  ariaLabel: string;
  className?: string;
  placeholder?: string;
  disabled?: boolean;
}

/**
 * 统一的下拉选择：Radix 原语提供键盘/无障碍，视觉走令牌层（.ui-select-*）。
 * 用法：<Select ariaLabel="网格大小" value={String(v)} options={...} onValueChange={...} />
 */
export function Select({
  value,
  onValueChange,
  options = [],
  groups = [],
  ariaLabel,
  className = "",
  placeholder = "请选择",
  disabled,
}: SelectProps) {
  return (
    <SelectPrimitive.Root value={value} onValueChange={onValueChange} disabled={disabled}>
      <SelectPrimitive.Trigger className={"ui-select-trigger " + className} aria-label={ariaLabel}>
        <SelectPrimitive.Value placeholder={placeholder} />
        <SelectPrimitive.Icon className="ui-select-icon">
          <ChevronDown size={14} aria-hidden="true" />
        </SelectPrimitive.Icon>
      </SelectPrimitive.Trigger>
      <SelectPrimitive.Portal>
        <SelectPrimitive.Content className="ui-select-content" position="popper" sideOffset={4} collisionPadding={8}>
          <SelectPrimitive.Viewport className="ui-select-viewport">
            {options.map(option => (
              <SelectPrimitive.Item
                key={option.value}
                value={option.value}
                disabled={option.disabled}
                className="ui-select-item"
              >
                <SelectPrimitive.ItemText>{option.label}</SelectPrimitive.ItemText>
                <SelectPrimitive.ItemIndicator className="ui-select-check">
                  <Check size={14} aria-hidden="true" />
                </SelectPrimitive.ItemIndicator>
              </SelectPrimitive.Item>
            ))}
            {groups.map((group, index) => (
              <SelectPrimitive.Group key={(group.label ?? "group") + index}>
                {group.label ? (
                  <SelectPrimitive.Label className="ui-select-label">{group.label}</SelectPrimitive.Label>
                ) : null}
                {group.options.map(option => (
                  <SelectPrimitive.Item
                    key={option.value}
                    value={option.value}
                    disabled={option.disabled}
                    className="ui-select-item"
                  >
                    <SelectPrimitive.ItemText>{option.label}</SelectPrimitive.ItemText>
                    <SelectPrimitive.ItemIndicator className="ui-select-check">
                      <Check size={14} aria-hidden="true" />
                    </SelectPrimitive.ItemIndicator>
                  </SelectPrimitive.Item>
                ))}
              </SelectPrimitive.Group>
            ))}
          </SelectPrimitive.Viewport>
        </SelectPrimitive.Content>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  );
}
