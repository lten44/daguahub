import { useEffect } from "react";

/**
 * 给横向滚动行标记「这一侧还有内容」，配合 styles.css 里的
 * --dg-fade-start / --dg-fade-end 渐隐提示使用。
 *
 * 观察首尾子元素：任一个没完全露出来，说明那一侧还藏着东西。
 * 不挂 scroll 监听 —— 滚动事件在高刷屏上每秒几十次，IntersectionObserver
 * 只在穿越边界时回调一次。
 *
 * 另外维护 is-scrollable：渐隐长度由滚动驱动动画连续插值，而 scroll timeline
 * 在不可滚的容器上进度恒为 100%，会把渐隐按在满值。CSS 查不到「可不可滚」，
 * 所以由这里开关动画。
 */
export function useScrollableHints(ref: React.RefObject<HTMLElement | null>, itemCount: number): void {
  useEffect(() => {
    const element = ref.current;
    if (!element) return;

    const first = element.firstElementChild;
    const last = element.lastElementChild;
    // 只有一个子元素（或没有）就谈不上滚动提示。
    if (!first || !last || first === last) {
      element.classList.remove("is-scrollable");
      return;
    }

    const measureScrollable = (): boolean => {
      const scrollable = element.scrollWidth - element.clientWidth > 1;
      element.classList.toggle("is-scrollable", scrollable);
      return scrollable;
    };

    // IntersectionObserver 只在「穿越」时回调，首次渲染不穿越，先自己算一次。
    measureScrollable();

    const observer = new IntersectionObserver(
      (entries) => {
        // 内容没超出容器时两侧都不该提示。
        const scrollable = measureScrollable();
        for (const entry of entries) {
          // 只看水平方向：intersectionRatio 把竖直方向也算进去，容器一旦比子元素矮
          // （高度被 flex 压扁、行高不足）比率就永远小于 1，两侧会一直亮着。
          const root = entry.rootBounds;
          const box = entry.boundingClientRect;
          const edgeAligned = root
            ? box.left >= root.left - 0.5 && box.right <= root.right + 0.5
            : entry.intersectionRatio >= 1;
          element.classList.toggle(
            entry.target === first ? "is-more-start" : "is-more-end",
            scrollable && !edgeAligned,
          );
        }
      },
      { root: element, threshold: 1, rootMargin: "1px" },
    );

    observer.observe(first);
    observer.observe(last);

    return () => {
      observer.disconnect();
      element.classList.remove("is-scrollable", "is-more-start", "is-more-end");
    };
  }, [ref, itemCount]);
}
