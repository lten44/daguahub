/**
 * 把 CSS 的 `:user-invalid` 视觉状态同步到 ARIA，并按需播报错误。
 *
 * 依据 modern-web-guidance 的 `accessible-error-announcement`：
 * - `:user-invalid` 只有在用户交互过之后才生效，但它不会自动写 `aria-invalid`；
 *   屏幕阅读器读的是 `aria-invalid`，两者必须同一时刻切换。
 * - 一开始就写 `aria-invalid="false"`（而不是不写）：Firefox/Safari 会把「页面刚加载的空必填项」
 *   当作 invalid，属性缺失时会被提前播报「无效条目」。
 * - 错误文案元素常驻页面，但**不要**预先写进 `aria-describedby`：
 *   被 `aria-describedby` 引用的文本即使视觉隐藏也会被读出来，用户还没交互就先听到错误。
 *   只在真的无效期间把 `data-error` 指向的 id 挂进去。
 * - 播报用页面级唯一一个 polite live region，并且延迟一点，避免盖过下一个获得焦点的字段。
 */

type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

const FIELD_SELECTOR = "input, select, textarea";

let announcer: HTMLElement | null = null;
let announceTimer: number | undefined;
let announcedField: Field | null = null;

/** 由本模块写过 `aria-invalid="true"` 的字段，用于判断该不该由我们负责清除。 */
const flagged = new WeakSet<Field>();
/** 当前错误已经播报过的字段（用户可能边打字边让它重新无效）。 */
const announced = new WeakSet<Field>();

function ensureAnnouncer(): HTMLElement {
  if (announcer?.isConnected) return announcer;
  const el = document.createElement("div");
  el.className = "dg-sr-only";
  el.setAttribute("aria-live", "polite");
  el.setAttribute("aria-atomic", "true");
  document.body.append(el);
  announcer = el;
  return el;
}

/** 按屏幕阅读器的方式取文本：去掉 aria-hidden 的内容，把 role="img" 的标签补成文本。 */
function spokenText(node: Node): string {
  const copy = node.cloneNode(true) as HTMLElement;
  copy.querySelectorAll('[aria-hidden="true"]').forEach(n => n.remove());
  copy.querySelectorAll('[role="img"][aria-label]').forEach(n => {
    n.replaceWith(`${n.getAttribute("aria-label")}: `);
  });
  return (copy.textContent ?? "").replace(/\s+/g, " ").trim();
}

function linkError(el: Field, shown: boolean): void {
  const errorId = el.dataset.error;
  if (!errorId) return;
  const ids = (el.getAttribute("aria-describedby") ?? "")
    .split(/\s+/)
    .filter(id => id && id !== errorId);
  if (shown) ids.push(errorId);
  if (ids.length) el.setAttribute("aria-describedby", ids.join(" "));
  else el.removeAttribute("aria-describedby");
}

function announceError(el: Field): void {
  const errorId = el.dataset.error;
  if (!errorId) return;
  const error = document.getElementById(errorId);
  if (!error) return;
  window.clearTimeout(announceTimer);
  const region = ensureAnnouncer();
  region.textContent = "";
  announcedField = el;
  // 等屏幕阅读器念完即将获得焦点的字段，再播报错误。
  announceTimer = window.setTimeout(() => {
    const label = el.labels?.[0] ? `${spokenText(el.labels[0])}: ` : "";
    region.textContent = label + spokenText(error);
  }, 500);
}

function syncField(el: Field, announce = false): void {
  const invalid = el.matches(":user-invalid");
  if (invalid) {
    if (announce && !announced.has(el)) {
      announceError(el);
      announced.add(el);
    }
    el.setAttribute("aria-invalid", "true");
    linkError(el, true);
    flagged.add(el);
    return;
  }
  // 只有我们标记过、或者调用方自己设了 invalid 的字段才需要收尾；
  // 服务端校验留下的 aria-invalid="true" 不被本模块覆盖。
  if (!flagged.has(el) && el.getAttribute("aria-invalid") !== "true") return;
  el.setAttribute("aria-invalid", "false");
  linkError(el, false);
  flagged.delete(el);
  announced.delete(el);
  if (announcedField === el) {
    window.clearTimeout(announceTimer);
    if (announcer) announcer.textContent = "";
    announcedField = null;
  }
}

function asField(target: EventTarget | null): Field | null {
  if (!(target instanceof HTMLElement)) return null;
  if (!target.matches(FIELD_SELECTOR)) return null;
  return target as Field;
}

/**
 * 给字段一个明确的初始状态。
 * 不要留空：Firefox/Safari 会把「页面刚加载时的空必填项」当作 invalid，
 * 属性缺失时会在用户还没交互前就播报「无效条目」。
 */
function markClean(el: Field): void {
  if (!el.hasAttribute("aria-invalid")) el.setAttribute("aria-invalid", "false");
}

/**
 * 手动标注字段无效（提交点使用）：等价于「提交失败后把焦点送到第一个无效字段」，
 * 屏幕阅读器在焦点落上去时会读它的 label 与 aria-describedby 里的错误文案。
 */
export function setFieldInvalid(el: Field | null, invalid: boolean): void {
  if (!el) return;
  if (invalid) {
    el.setAttribute("aria-invalid", "true");
    linkError(el, true);
    flagged.add(el);
    el.focus({ preventScroll: false });
    return;
  }
  syncField(el);
}

/** 播报一条字段之外的错误（例如服务连通性失败）。 */
export function announceFieldError(message: string): void {
  const region = ensureAnnouncer();
  window.clearTimeout(announceTimer);
  region.textContent = "";
  announceTimer = window.setTimeout(() => {
    region.textContent = message;
  }, 120);
}

/**
 * 挂载全局同步。返回卸载函数。
 * 单页应用只需要调用一次（`main.tsx`），内部用事件委托，后渲染的字段同样生效。
 */
export function initFieldValidity(): () => void {
  const onBlur = (event: FocusEvent) => {
    const el = asField(event.target);
    if (el) syncField(el, true);
  };
  const onInput = (event: Event) => {
    const el = asField(event.target);
    if (el?.hasAttribute("aria-invalid")) syncField(el);
  };
  // 复选框/单选框这类在 change 时提交的控件可能不丢焦点就变无效。
  const onChange = (event: Event) => {
    const el = asField(event.target);
    if (el) syncField(el, true);
  };
  // invalid 不冒泡，必须用捕获；提交失败时浏览器会把焦点送到第一个无效字段，
  // 由焦点触发播报，这里只同步状态、不重复播报。
  const onInvalid = (event: Event) => {
    const el = asField(event.target);
    if (!el) return;
    announced.add(el);
    syncField(el);
  };
  const onReset = (event: Event) => {
    const form = event.target;
    if (!(form instanceof HTMLFormElement)) return;
    // reset 事件之后 :user-invalid 才复位。
    window.setTimeout(() => {
      for (const el of Array.from(form.elements)) {
        if (el instanceof HTMLElement && el.matches(FIELD_SELECTOR)) syncField(el as Field);
      }
    }, 0);
  };

  // 页面已有字段先归零到 aria-invalid="false"，避免 Firefox/Safari 提前播报。
  for (const el of Array.from(document.querySelectorAll<Field>(FIELD_SELECTOR))) markClean(el);

  // React 后渲染的字段：新插入的控件同样要给初始状态。
  const observer = new MutationObserver(records => {
    for (const record of records) {
      for (const node of Array.from(record.addedNodes)) {
        if (!(node instanceof HTMLElement)) continue;
        if (node.matches(FIELD_SELECTOR)) markClean(node as Field);
        node.querySelectorAll<Field>(FIELD_SELECTOR).forEach(markClean);
      }
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });

  document.addEventListener("blur", onBlur, true);
  document.addEventListener("input", onInput);
  document.addEventListener("change", onChange, true);
  document.addEventListener("invalid", onInvalid, true);
  document.addEventListener("reset", onReset, true);

  return () => {
    observer.disconnect();
    document.removeEventListener("blur", onBlur, true);
    document.removeEventListener("input", onInput);
    document.removeEventListener("change", onChange, true);
    document.removeEventListener("invalid", onInvalid, true);
    document.removeEventListener("reset", onReset, true);
    window.clearTimeout(announceTimer);
    announcer?.remove();
    announcer = null;
  };
}
