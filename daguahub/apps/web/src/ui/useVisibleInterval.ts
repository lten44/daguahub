import { useEffect, useRef } from "react";

/**
 * 页面不可见（切到别的标签页、最小化、被别的窗口完全遮住）时暂停定时器，
 * 回到前台时先补执行一次再重启。
 *
 * 后台每秒 setState 会持续触发 React 重渲染，白烧 CPU 与电池，用户又看不见结果。
 * 和 `IntersectionObserver` 的分工：这里管的是「整页不可见」，元素级可见性用观察者。
 *
 * `enabled` 为 false 时不启动定时器（用于「有活才轮询」这类开关）。
 */
export function useVisibleInterval(callback: () => void, delay: number, enabled = true): void {
  const saved = useRef(callback);
  saved.current = callback;

  useEffect(() => {
    if (!enabled) return;
    let timer = 0;
    const start = () => {
      window.clearInterval(timer);
      timer = window.setInterval(() => saved.current(), delay);
    };
    const stop = () => {
      window.clearInterval(timer);
      timer = 0;
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        // 停在后台的那段时间里数据可能已经变了，先补一次再恢复节奏
        saved.current();
        start();
      } else {
        stop();
      }
    };
    if (document.visibilityState === "visible") start();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      stop();
    };
  }, [delay, enabled]);
}
